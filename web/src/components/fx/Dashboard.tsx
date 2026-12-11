"use client";

import { useRef, useState } from "react";
import { addressLink, FIXPROOF_ENV, plain, short, type RunEvent, artifactCache } from "@/lib/fixproof";
import { AuditTrail, Reverify } from "./Audit";
import { Bounties, claimBlocker, type RunMode } from "./Bounties";
import { useAppState, useNow } from "./hooks";
import { MandatePanel } from "./MandatePanel";
import { PostBounty } from "./PostBounty";
import { RunLog, type Run } from "./RunLog";

const STAGES = new Set(["claim", "fetch", "analyse", "fix", "selfcheck", "verify", "settle", "done", "error"]);

export function Dashboard() {
  const { state, error, updatedAt, refresh } = useAppState();
  const now = useNow();
  const [run, setRun] = useState<Run | null>(null);
  const runRef = useRef<HTMLDivElement>(null);
  const fixproof = FIXPROOF_ENV ?? state?.fixproof;

  async function startRun(bountyId: number, mode: RunMode) {
    const b = state?.bounties.find((x) => x.id === bountyId);
    const blocker = state && b ? claimBlocker(state, b, now) : null;
    if (blocker) {
      setRun({ bountyId, mode, events: [], status: "error", error: blocker });
      return;
    }
    setRun({ bountyId, mode, events: [], status: "running" });
    runRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    const push = (e: RunEvent) =>
      setRun((r) => (r && r.bountyId === bountyId ? { ...r, events: [...r.events, e], status: e.stage === "done" ? "done" : e.stage === "error" ? "error" : r.status } : r));
    try {
      const res = await fetch("/api/agent/run", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ bountyId, mode }),
      });
      if (!res.ok || !res.body) {
        let msg = `The agent couldn't start (HTTP ${res.status}).`;
        try {
          const j = (await res.json()) as { error?: string };
          if (j.error) msg = plain(j.error, "Starting the agent");
        } catch {
          // not JSON
        }
        throw new Error(msg);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split(/\r?\n\r?\n/);
        buf = parts.pop() ?? "";
        for (const part of parts) {
          const data = part
            .split(/\r?\n/)
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trimStart())
            .join("\n");
          if (!data) continue;
          try {
            const ev = JSON.parse(data) as RunEvent & { artifact?: string };
            if (ev.artifact && ev.artifactHash) {
              artifactCache.set(ev.artifactHash.toLowerCase(), ev.artifact);
              delete ev.artifact;
            }
            if (ev && STAGES.has(ev.stage)) push(ev);
          } catch {
            // Ignore keep-alives and partial lines.
          }
        }
      }
      setRun((r) => (r && r.status === "running" ? { ...r, status: "error", error: "The agent's stream ended before a verdict. Check the audit trail for what reached the chain." } : r));
    } catch (e) {
      const msg = e instanceof TypeError ? "Lost the connection to the agent. Check the audit trail for what reached the chain." : (e as Error).message;
      setRun((r) => (r ? { ...r, status: "error", error: msg } : r));
    } finally {
      void refresh();
    }
  }

  const runBounty = run ? state?.bounties.find((b) => b.id === run.bountyId) : undefined;

  return (
    <>
      <main id="main" className="shell main">
        <div className="intro">
          <h1>Pay AI agents only for fixes a check can prove.</h1>
          <p className="lede">
            Post a bounty on a page that fails accessibility checks or a project with vulnerable dependencies. An agent posts a bond, submits a fix, and a
            deterministic check decides: fewer issues and none new pays the agent; anything else pays you its bond.
          </p>
          <p className="judge-note">
            <strong>Live testnet demo.</strong> Everything here sends real transactions on QDay Aevum testnet with test tUSD8. The
            lazy-agent (slash) demo only runs on the demo wallet&apos;s bounties; your own bounties get the honest agent. Every
            transaction from the reference run is listed in the{" "}
            <a href="https://github.com/aswin-giridhar/fixproof#aevum-integration" target="_blank" rel="noreferrer">
              README<span className="sr-only"> (opens in a new tab)</span>
            </a>
            . <a href="/deck/index.html">Pitch deck</a>.
          </p>
          <p className="sync" role="status" aria-live="polite">
            {error ? (
              <span className="sync-err">{state ? `Showing the last good state. ${error}` : error}</span>
            ) : updatedAt ? (
              <span>Live. Contract state refreshes every 5 seconds.</span>
            ) : (
              <span>Connecting to the contract…</span>
            )}
          </p>
        </div>

        <div className="row row-a">
          <PostBounty fixproof={fixproof} onPosted={() => void refresh()} />
          <MandatePanel state={state} now={now} onChange={() => void refresh()} />
        </div>
        <div className="row row-b">
          <Bounties state={state} now={now} running={run?.status === "running" ? run.bountyId : null} onRun={(id, m) => void startRun(id, m)} onChange={() => void refresh()} />
          <div ref={runRef} className="sticky">
            <RunLog run={run} bounty={runBounty} />
          </div>
        </div>
        <div className="row row-c">
          <AuditTrail state={state} />
          <Reverify state={state} preselect={run ? [...run.events].reverse().find((e) => e.artifactHash)?.artifactHash : undefined} />
        </div>
      </main>

      <footer className="footer">
        <div className="shell footer-in">
          <section aria-labelledby="how-h">
            <h2 id="how-h">How it works</h2>
            <ol className="how">
              <li>
                <strong>An owner posts a bounty.</strong> The reward sits in the contract, tied to a check and a target count.
              </li>
              <li>
                <strong>An agent claims it with a bond.</strong> It can only bond inside a capped, expiring mandate you can revoke.
              </li>
              <li>
                <strong>The check decides who gets paid.</strong> Fixed: the reward goes to the agent. Not fixed: its bond goes to the owner. Anyone can re-run it.
              </li>
            </ol>
          </section>
          <p className="contract">
            Fixproof contract:{" "}
            {fixproof ? (
              <a href={addressLink(fixproof)} target="_blank" rel="noreferrer" className="mono">
                {short(fixproof, 10, 8)}
                <span className="sr-only"> (opens in the Aevum explorer, new tab)</span>
              </a>
            ) : (
              "not configured"
            )}{" "}
            on QDay Aevum testnet (chain 44005).
          </p>
        </div>
      </footer>
    </>
  );
}
