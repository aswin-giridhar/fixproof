"use client";

import { useState } from "react";
import type { Address } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { fixproofAbi } from "@/lib/fixproofAbi";
import { checkLabel, dateTime, explainTx, fmt, settledByBounty, noun, type AppState, type Bounty } from "@/lib/fixproof";
import { useNetwork } from "@/lib/network";
import { AddrLink, Chip, Note, Panel, TxLink } from "./bits";

export type RunMode = "honest" | "lazy";

/** Why the agent can't claim this bounty right now, in plain words. Null when it can. */
export function claimBlocker(state: AppState, b: Bounty, now: number): string | null {
  const m = state.mandate;
  if (b.status !== "Open") return null;
  if (!m.active) return "The agent has no open mandate. Open one under Agent mandate to claim.";
  if (now > 0 && m.expiry <= now) {
    const t = new Date(m.expiry * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    return `The agent's mandate expired at ${t}. Open a new one to claim.`;
  }
  if (BigInt(b.bond) > BigInt(m.maxBondPerClaim))
    return `This bounty's bond (${fmt(b.bond)} tUSD8) is above the mandate's per-claim cap of ${fmt(m.maxBondPerClaim)} tUSD8.`;
  if (BigInt(b.bond) > BigInt(state.maxLoss || "0"))
    return `The mandate has ${fmt(state.maxLoss)} tUSD8 of budget left, less than this ${fmt(b.bond)} tUSD8 bond.`;
  if (now > 0 && b.deadline <= now) return "This bounty's deadline has passed. Only the owner can act on it now.";
  return null;
}

export function Bounties({
  state,
  now,
  running,
  onRun,
  onChange,
}: {
  state: AppState | null;
  now: number;
  running: number | null;
  onRun: (id: number, mode: RunMode) => void;
  onChange: () => void;
}) {
  const settled = state ? settledByBounty(state.events) : new Map();
  const bounties = state ? [...state.bounties].sort((a, b) => b.id - a.id) : [];

  return (
    <Panel id="bounties" title="Bounties" desc="Each one pays only when the re-run check shows fewer issues and none new.">
      {!state ? (
        <p className="muted">Reading bounties from the contract…</p>
      ) : bounties.length === 0 ? (
        <div className="empty">
          <p>No bounties yet.</p>
          <p className="muted">
            Post one with <a href="#post">Post a bounty</a>, then run the agent on it here.
          </p>
        </div>
      ) : (
        <ul className="bounty-list">
          {bounties.map((b) => (
            <BountyRow
              key={b.id}
              b={b}
              s={settled.get(b.id)}
              blocker={claimBlocker(state, b, now)}
              now={now}
              running={running}
              onRun={onRun}
              onChange={onChange}
              fixproof={state.fixproof}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function BountyRow({
  b,
  s,
  blocker,
  now,
  running,
  onRun,
  onChange,
  fixproof,
}: {
  b: Bounty;
  s?: ReturnType<typeof settledByBounty> extends Map<number, infer V> ? V : never;
  blocker: string | null;
  now: number;
  running: number | null;
  onRun: (id: number, mode: RunMode) => void;
  onChange: () => void;
  fixproof: Address;
}) {
  const { address } = useAccount();
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();
  const [reclaim, setReclaim] = useState<{ busy: boolean; hash?: `0x${string}`; error?: string }>({ busy: false });

  const unit = noun(b.check);
  const slashed = Boolean(s && !s.passed);
  const isOwner = address && address.toLowerCase() === b.owner.toLowerCase();
  const canReclaim = isOwner && b.status === "Open" && now > 0 && b.deadline <= now;
  const anyRunning = running !== null;
  const disabled = anyRunning || Boolean(blocker) || b.status !== "Open";

  async function doReclaim() {
    setReclaim({ busy: true });
    try {
      const hash = await writeContractAsync({ address: fixproof, abi: fixproofAbi, functionName: "reclaim", args: [BigInt(b.id)], chainId: net.chain.id });
      setReclaim({ busy: true, hash });
      await client?.waitForTransactionReceipt({ hash });
      setReclaim({ busy: false, hash });
      onChange();
    } catch (e) {
      setReclaim({ busy: false, error: explainTx(e) });
    }
  }

  return (
    <li className="bounty">
      <div className="bounty-top">
        <h3 id={`b-${b.id}`}>
          Bounty #{b.id} <span className="muted">· {checkLabel(b.check)}</span>
        </h3>
        <Chip status={b.status} slashed={slashed && b.status !== "Paid"} />
      </div>

      <div className="counts" role="group" aria-label={s ? `${s.beforeCount} ${unit} before, ${s.afterCount} after` : `${b.baseline} ${unit} now, target ${b.targetMax} or fewer`}>
        <span className="count">{s ? s.beforeCount : b.baseline}</span>
        <svg className="arrow" viewBox="0 0 24 12" aria-hidden="true">
          <path d="M0 6h21M16 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        <span className={`count ${s ? (s.passed ? "pass" : "fail") : "target"}`}>{s ? s.afterCount : `≤${b.targetMax}`}</span>
        <span className="count-label">{s ? `${unit} before → after${s.newViolations ? `, ${s.newViolations} new` : ""}` : `${unit} now → target`}</span>
      </div>

      <dl className="bounty-facts">
        <div>
          <dt>Reward</dt>
          <dd>{fmt(b.reward)} tUSD8</dd>
        </div>
        <div>
          <dt>Bond</dt>
          <dd>{fmt(b.bond)} tUSD8</dd>
        </div>
        <div>
          <dt>Deadline</dt>
          <dd>{dateTime(b.deadline)}</dd>
        </div>
        <div>
          <dt>Owner</dt>
          <dd>
            <AddrLink addr={b.owner} />
          </dd>
        </div>
      </dl>

      {s && (
        <p className={`outcome ${s.passed ? "pass" : "fail"}`}>
          {s.passed ? `Fix proven. Paid ${fmt(s.paidToOperator)} tUSD8 to the operator.` : `Fix failed the check. Bond of ${fmt(b.bond)} tUSD8 went to the owner.`}{" "}
          <TxLink hash={s.txHash} />
        </p>
      )}

      {b.status === "Open" && (
        <div className="actions">
          <button type="button" className="btn primary" disabled={disabled} onClick={() => onRun(b.id, "honest")}>
            {running === b.id ? "Agent running…" : "Run agent"}
          </button>
          <button type="button" className="btn ghost" disabled={disabled} onClick={() => onRun(b.id, "lazy")}>
            Run lazy agent <span className="muted">(demo: gets slashed)</span>
          </button>
          {canReclaim && (
            <button type="button" className="btn ghost" disabled={reclaim.busy} onClick={() => void doReclaim()}>
              {reclaim.busy ? "Reclaiming…" : "Reclaim reward"}
            </button>
          )}
        </div>
      )}
      {b.status === "Open" && blocker && <Note tone="warn">{blocker}</Note>}
      {reclaim.error && <Note tone="error">{reclaim.error}</Note>}
      {reclaim.hash && (
        <Note tone="info">
          Reclaim sent. <TxLink hash={reclaim.hash} />
        </Note>
      )}
    </li>
  );
}
