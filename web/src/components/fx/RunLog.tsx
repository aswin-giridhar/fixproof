"use client";

import { fmt, type Bounty, type RunEvent } from "@/lib/fixproof";
import { Note, Panel, TxLink } from "./bits";
import type { RunMode } from "./Bounties";

const STAGE_LABEL: Record<RunEvent["stage"], string> = {
  claim: "Claim",
  fetch: "Fetch",
  analyse: "Analyse",
  fix: "Fix",
  selfcheck: "Self-check",
  verify: "Verify",
  settle: "Settle",
  done: "Done",
  error: "Stopped",
};

export interface Run {
  bountyId: number;
  mode: RunMode;
  events: RunEvent[];
  status: "running" | "done" | "error";
  error?: string;
}

export function RunLog({ run, bounty }: { run: Run | null; bounty?: Bounty }) {
  const verdictEvent = run ? [...run.events].reverse().find((e) => e.verdict) : undefined;
  const v = verdictEvent?.verdict;
  const artifact = run ? [...run.events].reverse().find((e) => e.artifactHash)?.artifactHash : undefined;

  return (
    <Panel id="runlog" title="Agent run log" desc="Every step the agent takes, live, with the transactions it sends.">
      {!run ? (
        <div className="empty">
          <p>No run yet.</p>
          <p className="muted">Choose Run agent on an open bounty to watch it claim, fix, and get verified.</p>
        </div>
      ) : (
        <>
          <p className="run-head" role="status" aria-live="polite">
            {run.status === "running"
              ? `Running ${run.mode === "lazy" ? "the lazy agent" : "the agent"} on bounty #${run.bountyId}…`
              : run.status === "done"
                ? `Run on bounty #${run.bountyId} finished.`
                : `Run on bounty #${run.bountyId} stopped.`}
          </p>
          <ol className="timeline" aria-label={`Steps for bounty #${run.bountyId}`}>
            {run.events.map((e, i) => (
              <li key={i} data-stage={e.stage} data-last={i === run.events.length - 1 && run.status === "running" ? "true" : undefined}>
                <span className="tl-stage">{STAGE_LABEL[e.stage] ?? e.stage}</span>
                <span className="tl-msg">
                  {e.message}
                  {e.txHash && (
                    <>
                      {" "}
                      <TxLink hash={e.txHash} />
                    </>
                  )}
                </span>
              </li>
            ))}
          </ol>
          {run.error && <Note tone="error">{run.error}</Note>}
          {v && (
            <div className={`verdict ${v.passed ? "pass" : "fail"}`} role="status">
              <div className="verdict-nums" aria-hidden="true">
                <span>{v.beforeCount}</span>
                <svg viewBox="0 0 24 12">
                  <path d="M0 6h21M16 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                </svg>
                <span>{v.afterCount}</span>
              </div>
              <div className="verdict-text">
                <p className="verdict-title">
                  {v.passed
                    ? `Fix proven. Paid ${bounty ? fmt(bounty.reward) : ""} tUSD8 to the operator.`
                    : `Fix rejected. Bond of ${bounty ? fmt(bounty.bond) : ""} tUSD8 slashed to the owner.`}
                </p>
                <p>
                  {v.beforeCount} issues before, {v.afterCount} after, {v.newViolations} new.
                  {!v.passed && v.newViolations > 0 && " A fix may not introduce new issues."}
                  {!v.passed && v.newViolations === 0 && " The count did not fall far enough."}
                </p>
                {artifact && (
                  <p className="small">
                    Published fix: <span className="mono">{artifact.slice(0, 18)}…</span>{" "}
                    <a href="#reverify">Re-verify it yourself</a>
                  </p>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
