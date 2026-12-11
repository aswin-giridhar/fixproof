"use client";

import { erc20Abi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useEffect, useState, type FormEvent } from "react";
import type { Address, Hex } from "viem";
import { useAccount, usePublicClient, useReadContract, useWriteContract } from "wagmi";
import { fixproofAbi } from "@/lib/fixproofAbi";
import { CHECK_IDS, checkLabel, explainTx, fmt, toRaw, noun, type Fixture } from "@/lib/fixproof";
import { useNetwork } from "@/lib/network";
import { Note, Panel, TxLink } from "./bits";
import { useFixtures } from "./hooks";

type StepState = "idle" | "wallet" | "pending" | "done" | "skipped";

export function PostBounty({ fixproof, onPosted }: { fixproof?: Address; onPosted: () => void }) {
  const { fixtures, error: fixturesError } = useFixtures();
  const { address, isConnected, chainId } = useAccount();
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();

  const [fixtureId, setFixtureId] = useState("");
  const [reward, setReward] = useState("1.00");
  const [bond, setBond] = useState("0.10");
  const [targetMax, setTargetMax] = useState("0");
  const [hours, setHours] = useState("24");
  const [approve, setApprove] = useState<{ s: StepState; hash?: Hex }>({ s: "idle" });
  const [create, setCreate] = useState<{ s: StepState; hash?: Hex; id?: string }>({ s: "idle" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (fixtures?.length && !fixtureId) setFixtureId(fixtures[0].id);
  }, [fixtures, fixtureId]);

  const fixture: Fixture | undefined = fixtures?.find((f) => f.id === fixtureId);
  const allowance = useReadContract({
    address: TUSD8_ADDRESS,
    abi: erc20Abi,
    functionName: "allowance",
    args: address && fixproof ? [address, fixproof] : undefined,
    chainId: net.chain.id,
    query: { enabled: Boolean(address && fixproof) },
  });
  const balance = useReadContract({
    address: TUSD8_ADDRESS,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: net.chain.id,
    query: { enabled: Boolean(address) },
  });

  const busy = approve.s === "wallet" || approve.s === "pending" || create.s === "wallet" || create.s === "pending";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!fixproof) return setError("The Fixproof contract address isn't configured yet, so bounties can't be posted.");
    if (!fixture) return setError("Choose what the bounty should fix.");
    const rewardRaw = toRaw(reward);
    const bondRaw = toRaw(bond);
    const max = Number(targetMax);
    const h = Number(hours);
    if (!rewardRaw || rewardRaw <= 0n) return setError("Enter a reward above zero, like 1.00.");
    if (!bondRaw || bondRaw <= 0n) return setError("Enter a bond above zero, like 0.10.");
    if (!Number.isInteger(max) || max < 0) return setError("Target max must be a whole number, 0 or more.");
    if (max >= fixture.baseline)
      return setError(`Target max must be below today's count of ${fixture.baseline} ${noun(fixture.check)}, or there is nothing to fix.`);
    if (!Number.isFinite(h) || h <= 0) return setError("The deadline must be at least a few minutes away. Enter hours above zero.");
    if (chainId !== net.chain.id) return setError(`Switch your wallet to ${net.chain.name} first.`);
    if (balance.data !== undefined && balance.data < rewardRaw)
      return setError(`Your wallet holds ${fmt(balance.data)} tUSD8, less than the ${fmt(rewardRaw)} reward.`);
    if (!client) return setError("No connection to the network. Reload the page.");

    setApprove({ s: "idle" });
    setCreate({ s: "idle" });
    try {
      // Step 1: approve the reward, unless enough is already approved.
      const current = (await allowance.refetch()).data ?? 0n;
      if (current >= rewardRaw) {
        setApprove({ s: "skipped" });
      } else {
        setApprove({ s: "wallet" });
        const hash = await writeContractAsync({
          address: TUSD8_ADDRESS,
          abi: erc20Abi,
          functionName: "approve",
          args: [fixproof, rewardRaw],
          chainId: net.chain.id,
        });
        setApprove({ s: "pending", hash });
        const r = await client.waitForTransactionReceipt({ hash });
        if (r.status !== "success") throw new Error("The approval transaction reverted. Nothing was posted.");
        setApprove({ s: "done", hash });
      }

      // Step 2: post the bounty. The contract pulls the reward into escrow.
      setCreate({ s: "wallet" });
      const deadline = BigInt(Math.floor(Date.now() / 1000) + Math.round(h * 3600));
      const hash = await writeContractAsync({
        address: fixproof,
        abi: fixproofAbi,
        functionName: "createBounty",
        args: [CHECK_IDS[fixture.check], fixture.targetHash, fixture.baseline, max, rewardRaw, bondRaw, deadline],
        chainId: net.chain.id,
      });
      setCreate({ s: "pending", hash });
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("The bounty transaction reverted. Your reward stays in your wallet.");
      setCreate({ s: "done", hash });
      void balance.refetch();
      onPosted();
    } catch (err) {
      setError(explainTx(err));
      setApprove((a) => (a.s === "wallet" || a.s === "pending" ? { ...a, s: "idle" } : a));
      setCreate((c) => (c.s === "wallet" || c.s === "pending" ? { ...c, s: "idle" } : c));
    }
  }

  const stepText = (s: StepState, verb: string) =>
    ({ idle: "Not started", wallet: "Confirm in your wallet…", pending: "Waiting for the block…", done: `${verb}`, skipped: "Already approved" })[s];

  return (
    <Panel id="post" title="Post a bounty" desc="Escrow a reward for a fix. It is paid only if the check proves the fix.">
      {fixturesError && <Note tone="error">{fixturesError}</Note>}
      <form className="form" onSubmit={submit} noValidate>
        <fieldset className="choice">
          <legend>What needs fixing</legend>
          {!fixtures && !fixturesError && <p className="muted">Loading targets…</p>}
          {fixtures?.map((f) => (
            <label key={f.id} className="choice-opt">
              <input type="radio" name="fixture" value={f.id} checked={fixtureId === f.id} onChange={() => setFixtureId(f.id)} />
              <span>
                <strong>{f.title}</strong>
                <span className="muted">
                  {checkLabel(f.check)}: {f.baseline} {noun(f.check)} today
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid2">
          <Field id="reward" label="Reward" unit="tUSD8" value={reward} onChange={setReward} hint="Paid to the agent's operator on a proven fix." />
          <Field id="bond" label="Agent bond" unit="tUSD8" value={bond} onChange={setBond} hint="Paid to you if the fix fails the check." />
          <Field id="tmax" label="Target max" unit={fixture ? noun(fixture.check) : "issues"} value={targetMax} onChange={setTargetMax} hint="Most issues allowed after the fix." inputMode="numeric" />
          <Field id="hours" label="Deadline" unit="hours" value={hours} onChange={setHours} hint="Reclaim your reward after this if unclaimed." inputMode="decimal" />
        </div>

        {error && <Note tone="error">{error}</Note>}

        {isConnected ? (
          <button className="btn primary" type="submit" disabled={busy || !fixtures}>
            {busy ? "Posting…" : `Approve and post ${toRaw(reward) ? fmt(toRaw(reward)!) : ""} tUSD8 bounty`}
          </button>
        ) : (
          <div className="connect-cta">
            <p className="muted">Connect the owner&apos;s wallet to post a bounty.</p>
            <ConnectButton showBalance={false} chainStatus="none" />
          </div>
        )}
        {isConnected && balance.data !== undefined && <p className="muted small">Wallet balance: {fmt(balance.data)} tUSD8</p>}

        {(approve.s !== "idle" || create.s !== "idle") && (
          <ol className="steps" aria-label="Posting progress" aria-live="polite">
            <li data-state={approve.s}>
              <span className="step-name">1. Approve tUSD8</span>
              <span className="step-state">{stepText(approve.s, "Approved")}</span>
              {approve.hash && <TxLink hash={approve.hash} />}
            </li>
            <li data-state={create.s}>
              <span className="step-name">2. Post bounty</span>
              <span className="step-state">{stepText(create.s, "Posted. It appears under Bounties.")}</span>
              {create.hash && <TxLink hash={create.hash} />}
            </li>
          </ol>
        )}
      </form>
    </Panel>
  );
}

function Field(props: {
  id: string;
  label: string;
  unit: string;
  value: string;
  hint: string;
  onChange: (v: string) => void;
  inputMode?: "decimal" | "numeric";
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <div className="input-unit">
        <input
          id={props.id}
          inputMode={props.inputMode ?? "decimal"}
          autoComplete="off"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          aria-describedby={`${props.id}-hint`}
        />
        <span aria-hidden="true">{props.unit}</span>
      </div>
      <p className="hint" id={`${props.id}-hint`}>
        {props.hint}
      </p>
    </div>
  );
}
