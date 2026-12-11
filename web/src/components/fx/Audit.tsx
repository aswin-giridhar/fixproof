"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { artifactCache, checkLabel, fmt, responseError, settledByBounty, short, noun, type AppState, type ChainEvent } from "@/lib/fixproof";
import { Note, Panel, TxLink } from "./bits";

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

function describe(e: ChainEvent): string {
  const a = e.args ?? {};
  switch (e.name) {
    case "BountyCreated":
      return `Bounty posted with ${fmt(str(a.reward))} tUSD8 reward and ${fmt(str(a.bond))} tUSD8 bond.`;
    case "MandateOpened":
      return `Mandate opened: ${fmt(str(a.budget))} tUSD8 budget, ${fmt(str(a.maxBondPerClaim))} tUSD8 max bond per claim.`;
    case "MandateRevoked":
      return "Mandate revoked. The session key can no longer claim.";
    case "Claimed":
      return `Agent claimed it and posted a ${fmt(str(a.bond))} tUSD8 bond.`;
    case "Settled":
      return a.passed === true || a.passed === "true"
        ? `Fix proven (${str(a.beforeCount)} → ${str(a.afterCount)}). Paid ${fmt(str(a.paidToOperator))} tUSD8 to the operator.`
        : `Fix rejected (${str(a.beforeCount)} → ${str(a.afterCount)}, ${str(a.newViolations)} new). Bond slashed to the owner.`;
    case "ClaimExpired":
      return "Claim window ran out. Bond slashed and bounty reopened.";
    case "Reclaimed":
      return "Owner reclaimed the reward after the deadline.";
    default:
      return Object.entries(a)
        .slice(0, 3)
        .map(([k, v]) => `${k}: ${short(str(v), 10, 4)}`)
        .join(", ");
  }
}

export function AuditTrail({ state }: { state: AppState | null }) {
  const events = state ? [...state.events].sort((x, y) => Number(y.blockNumber) - Number(x.blockNumber)) : [];
  return (
    <Panel id="audit" title="Audit trail" desc="Every event the Fixproof contract has emitted, newest first.">
      {!state ? (
        <p className="muted">Reading contract events…</p>
      ) : events.length === 0 ? (
        <div className="empty">
          <p>No on-chain events yet.</p>
          <p className="muted">Opening a mandate or posting a bounty records the first one.</p>
        </div>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Audit trail events">
          <table className="audit">
            <thead>
              <tr>
                <th scope="col">Event</th>
                <th scope="col">Bounty</th>
                <th scope="col">What happened</th>
                <th scope="col">Block</th>
                <th scope="col">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e, i) => (
                <tr key={`${e.txHash}-${i}`}>
                  <td>
                    <span className={`ev ev-${e.name}`}>{e.name}</span>
                  </td>
                  <td>{e.bountyId !== undefined && e.bountyId !== null ? `#${e.bountyId}` : "–"}</td>
                  <td>{describe(e)}</td>
                  <td className="num">{str(e.blockNumber)}</td>
                  <td>
                    <TxLink hash={e.txHash} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

interface VerifyResult {
  beforeCount: number;
  afterCount: number;
  newViolations: number;
  guardOk: boolean;
  artifactHash: string;
}

export function Reverify({ state, preselect }: { state: AppState | null; preselect?: string }) {
  const settled = useMemo(() => (state ? settledByBounty(state.events) : new Map()), [state]);
  const options = [...settled.entries()].filter(([, s]) => s.artifactHash);
  const [hash, setHash] = useState("");
  const [bountyId, setBountyId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ r: VerifyResult; id: number } | null>(null);

  useEffect(() => {
    if (preselect) setHash(preselect);
  }, [preselect]);

  // Pick the bounty that published this artifact, when we know it.
  useEffect(() => {
    const match = options.find(([, s]) => s.artifactHash.toLowerCase() === hash.trim().toLowerCase());
    if (match) setBountyId(String(match[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, state]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    const h = hash.trim();
    if (!/^(0x)?[0-9a-fA-F]{64}$/.test(h)) return setError("Paste a 64-character artifact hash, or choose a settled fix from the list.");
    const b = state?.bounties.find((x) => String(x.id) === bountyId);
    if (!b) return setError("Choose which bounty this fix was submitted for, so the right check runs.");
    setBusy(true);
    try {
      const ext = b.check === "a11y" ? "html" : "json";
      const key = (h.startsWith("0x") ? h : `0x${h}`).toLowerCase();
      let artifact = artifactCache.get(key);
      if (artifact === undefined) {
        const art = await fetch(`/artifacts/${h}.${ext}`, { cache: "no-store" });
        if (!art.ok) throw new Error(art.status === 404 ? `No published fix with that hash was found at /artifacts/${short(h, 10, 6)}.${ext}.` : `Downloading the fix failed with HTTP ${art.status}.`);
        artifact = await art.text();
      }
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ check: b.check, targetHash: b.targetHash, artifact }),
      });
      if (!res.ok) throw new Error(await responseError(res, "Re-running the check"));
      const r = (await res.json()) as VerifyResult;
      if (typeof r.afterCount !== "number") throw new Error("The verifier returned no counts.");
      setResult({ r, id: b.id });
    } catch (err) {
      setError(err instanceof TypeError ? "Can't reach the Fixproof server to re-run the check." : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const onchain = result ? settled.get(result.id) : undefined;
  const same =
    result && onchain
      ? onchain.beforeCount === result.r.beforeCount &&
        onchain.afterCount === result.r.afterCount &&
        onchain.newViolations === result.r.newViolations &&
        onchain.artifactHash.toLowerCase().replace(/^0x/, "") === result.r.artifactHash.toLowerCase().replace(/^0x/, "")
      : null;
  const bounty = result ? state?.bounties.find((x) => x.id === result.id) : undefined;

  return (
    <Panel id="reverify" title="Re-verify a fix" desc="Don't trust the verifier. Download the published fix and run the same check again.">
      <form className="form" onSubmit={submit} noValidate>
        {options.length > 0 && (
          <div className="field">
            <label htmlFor="rv-pick">Settled fixes</label>
            <select id="rv-pick" value={options.some(([, s]) => s.artifactHash === hash) ? hash : ""} onChange={(e) => setHash(e.target.value)}>
              <option value="">Choose a settled fix…</option>
              {options.map(([id, s]) => (
                <option key={id} value={s.artifactHash}>
                  Bounty #{id}: {s.passed ? "paid" : "slashed"}, {short(s.artifactHash, 10, 6)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="rv-hash">Artifact hash</label>
          <input id="rv-hash" className="mono" autoComplete="off" spellCheck={false} value={hash} onChange={(e) => setHash(e.target.value)} placeholder="0x…" />
        </div>
        <div className="field">
          <label htmlFor="rv-bounty">Bounty it was submitted for</label>
          <select id="rv-bounty" value={bountyId} onChange={(e) => setBountyId(e.target.value)}>
            <option value="">Choose a bounty…</option>
            {state?.bounties.map((b) => (
              <option key={b.id} value={b.id}>
                #{b.id}: {checkLabel(b.check)}
              </option>
            ))}
          </select>
        </div>
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? "Running the check…" : "Re-run the check"}
        </button>
      </form>
      {error && <Note tone="error">{error}</Note>}
      {result && (
        <div className="compare" role="status">
          <table>
            <caption className="sr-only">Re-run results compared with the on-chain verdict</caption>
            <thead>
              <tr>
                <th scope="col">{bounty ? noun(bounty.check) : "Issues"}</th>
                <th scope="col">On-chain verdict</th>
                <th scope="col">Your re-run</th>
              </tr>
            </thead>
            <tbody>
              {(["beforeCount", "afterCount", "newViolations"] as const).map((k) => (
                <tr key={k}>
                  <th scope="row">{{ beforeCount: "Before", afterCount: "After", newViolations: "New" }[k]}</th>
                  <td className="num">{onchain ? onchain[k] : "–"}</td>
                  <td className="num">{result.r[k]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {same === true && <Note tone="ok">Identical. The published fix produces exactly the numbers the contract settled on.</Note>}
          {same === false && <Note tone="error">The numbers differ from the on-chain verdict. Treat this verdict as disputed.</Note>}
          {same === null && <Note tone="info">This bounty has no on-chain verdict to compare against yet.</Note>}
          {!result.r.guardOk && <Note tone="warn">The fix changed parts of the target it wasn&apos;t allowed to touch.</Note>}
        </div>
      )}
    </Panel>
  );
}
