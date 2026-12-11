"use client";

import { useState, type FormEvent } from "react";
import type { Hex } from "viem";
import { clock, countdown, fmt, plain, responseError, toRaw, type AppState } from "@/lib/fixproof";
import { AddrLink, Note, Panel, TxLink } from "./bits";

export function MandatePanel({ state, now, onChange }: { state: AppState | null; now: number; onChange: () => void }) {
  const [budget, setBudget] = useState("0.30");
  const [maxBond, setMaxBond] = useState("0.10");
  const [minutes, setMinutes] = useState("60");
  const [busy, setBusy] = useState<"open" | "revoke" | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [result, setResult] = useState<{ action: "open" | "revoke"; hash: Hex } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const m = state?.mandate;
  const expired = Boolean(m && m.active && now > 0 && m.expiry <= now);
  const live = Boolean(m && m.active && !expired);

  async function call(body: object, action: "open" | "revoke") {
    setBusy(action);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/operator/mandate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { txHash?: Hex; error?: string };
      if (!res.ok || data.error || !data.txHash) throw new Error(data.error ? plain(data.error, "The mandate change") : await responseError(res, action === "open" ? "Opening the mandate" : "Revoking the mandate"));
      setResult({ action, hash: data.txHash });
      onChange();
    } catch (e) {
      setError(e instanceof TypeError ? "Can't reach the Fixproof server. Nothing was sent." : (e as Error).message);
    } finally {
      setBusy(null);
      setConfirmRevoke(false);
    }
  }

  function open(e: FormEvent) {
    e.preventDefault();
    const b = toRaw(budget);
    const mb = toRaw(maxBond);
    const min = Number(minutes);
    if (!b || b <= 0n) return setError("Enter a budget above zero, like 0.30.");
    if (!mb || mb <= 0n) return setError("Enter a per-claim bond cap above zero, like 0.10.");
    if (mb > b) return setError("The per-claim cap can't be larger than the whole budget.");
    if (!Number.isInteger(min) || min < 1 || min > 1440) return setError("Choose a lifetime between 1 and 1,440 minutes.");
    void call({ action: "open", budget: b.toString(), maxBondPerClaim: mb.toString(), minutes: min }, "open");
  }

  return (
    <Panel
      id="mandate"
      title="Agent mandate"
      desc="The agent signs with a session key that can only post bonds inside these limits. Revoke it at any time."
      className="panel-mandate"
    >
      {!state ? (
        <p className="muted">Reading the mandate…</p>
      ) : (
        <>
          <div className={`mandate-status ${live ? "is-live" : "is-off"}`} role="status">
            <span className="dot" aria-hidden="true" />
            {live && m
              ? `Active. Expires at ${clock(m.expiry)}, in ${countdown(m.expiry - now)}.`
              : expired && m
                ? `Expired at ${clock(m.expiry)}. The agent can't claim until you open a new mandate.`
                : "No active mandate. The agent can't claim bounties."}
          </div>
          <dl className="facts">
            <div>
              <dt>Worst-case loss</dt>
              <dd className="big">{fmt(state.maxLoss)} tUSD8</dd>
            </div>
            <div>
              <dt>Budget</dt>
              <dd>{fmt(m?.budget)} tUSD8</dd>
            </div>
            <div>
              <dt>Max bond per claim</dt>
              <dd>{fmt(m?.maxBondPerClaim)} tUSD8</dd>
            </div>
            <div>
              <dt>Session key</dt>
              <dd>{state.sessionKey ? <AddrLink addr={state.sessionKey} /> : "–"}</dd>
            </div>
            <div>
              <dt>Operator (gets paid)</dt>
              <dd>{state.operator ? <AddrLink addr={state.operator} /> : "–"}</dd>
            </div>
          </dl>
          <p className="muted small">Worst-case loss is the most the agent can lose in bonds before the mandate stops it.</p>
        </>
      )}

      {error && <Note tone="error">{error}</Note>}
      {result && (
        <Note tone="ok">
          {result.action === "open" ? "Mandate opened." : "Mandate revoked. The agent can no longer claim."} <TxLink hash={result.hash} />
        </Note>
      )}

      {live || expired ? (
        <div className="revoke">
          {!confirmRevoke ? (
            <button type="button" className="btn danger" onClick={() => setConfirmRevoke(true)} disabled={busy !== null}>
              Revoke mandate
            </button>
          ) : (
            <div className="confirm" role="group" aria-label="Confirm revoke">
              <p>Stop the agent now? Claims already in progress still settle.</p>
              <button type="button" className="btn danger" onClick={() => void call({ action: "revoke" }, "revoke")} disabled={busy !== null} autoFocus>
                {busy === "revoke" ? "Revoking…" : "Yes, revoke now"}
              </button>
              <button type="button" className="btn ghost" onClick={() => setConfirmRevoke(false)} disabled={busy !== null}>
                Keep it open
              </button>
            </div>
          )}
        </div>
      ) : (
        <form className="form" onSubmit={open} noValidate>
          <div className="grid3">
            <div className="field">
              <label htmlFor="m-budget">Budget</label>
              <div className="input-unit">
                <input id="m-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
                <span aria-hidden="true">tUSD8</span>
              </div>
            </div>
            <div className="field">
              <label htmlFor="m-bond">Max bond per claim</label>
              <div className="input-unit">
                <input id="m-bond" inputMode="decimal" value={maxBond} onChange={(e) => setMaxBond(e.target.value)} />
                <span aria-hidden="true">tUSD8</span>
              </div>
            </div>
            <div className="field">
              <label htmlFor="m-min">Expires after</label>
              <div className="input-unit">
                <input id="m-min" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
                <span aria-hidden="true">min</span>
              </div>
            </div>
          </div>
          <button className="btn primary" type="submit" disabled={busy !== null}>
            {busy === "open" ? "Opening mandate…" : "Open mandate"}
          </button>
        </form>
      )}
    </Panel>
  );
}
