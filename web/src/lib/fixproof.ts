import { BaseError, ContractFunctionRevertedError, formatUnits, isAddress, keccak256, parseUnits, toBytes, type Address, type Hex } from "viem";
import { explain } from "./errors";

export const EXPLORER = "https://explorer-test.qday.info";
export const txLink = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressLink = (addr: string) => `${EXPLORER}/address/${addr}`;

const envAddress = process.env.NEXT_PUBLIC_FIXPROOF_ADDRESS?.trim();
/** Fixproof contract from the build env. The server's /api/state value is used when this is unset. */
export const FIXPROOF_ENV: Address | undefined = envAddress && isAddress(envAddress) ? (envAddress as Address) : undefined;

export type CheckKind = "a11y" | "deps";
export const CHECK_IDS: Record<CheckKind, Hex> = {
  a11y: keccak256(toBytes("a11y-axe-v1")),
  deps: keccak256(toBytes("deps-audit-v1")),
};
export const CHECK_LABEL: Record<CheckKind, string> = {
  a11y: "Accessibility (axe-core)",
  deps: "Vulnerable dependencies (npm audit)",
};
export const VIOLATION_NOUN: Record<CheckKind, string> = { a11y: "violations", deps: "advisories" };

export type BountyStatus = "Open" | "Claimed" | "Paid" | "Reclaimed";

export interface Fixture {
  id: string;
  check: CheckKind;
  title: string;
  targetHash: Hex;
  baseline: number;
}

export interface Bounty {
  id: number;
  owner: Address;
  check: CheckKind;
  targetHash: Hex;
  baseline: number;
  targetMax: number;
  reward: string;
  bond: string;
  deadline: number;
  status: BountyStatus;
  claimant: Address;
}

export interface ChainEvent {
  name: string;
  bountyId?: number | string;
  txHash: Hex;
  blockNumber: number | string;
  args: Record<string, unknown>;
}

export interface Mandate {
  budget: string;
  maxBondPerClaim: string;
  expiry: number;
  active: boolean;
}

export interface AppState {
  fixproof: Address;
  sessionKey: Address;
  operator: Address;
  mandate: Mandate;
  maxLoss: string;
  bounties: Bounty[];
  events: ChainEvent[];
}

export interface Verdict {
  beforeCount: number;
  afterCount: number;
  newViolations: number;
  passed: boolean;
}

export type Stage = "claim" | "fetch" | "analyse" | "fix" | "selfcheck" | "verify" | "settle" | "done" | "error";

export interface RunEvent {
  stage: Stage;
  message: string;
  txHash?: Hex;
  verdict?: Verdict;
  artifactHash?: string;
}

export interface SettledInfo {
  passed: boolean;
  artifactHash: string;
  beforeCount: number;
  afterCount: number;
  newViolations: number;
  paidToOperator: string;
  txHash: Hex;
}

/** tUSD8 has 6 decimals. Shown with 2. */
export function fmt(raw: string | bigint | number | undefined | null): string {
  if (raw === undefined || raw === null || raw === "") return "–";
  try {
    const n = Number(formatUnits(BigInt(raw), 6));
    return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch {
    return "–";
  }
}

/** "1.00" → "1000000". Returns null when the input isn't a positive amount. */
export function toRaw(value: string): bigint | null {
  const v = value.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(v)) return null;
  try {
    return parseUnits(v, 6);
  } catch {
    return null;
  }
}

export const short = (s: string, head = 6, tail = 4) => (s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s);

export function clock(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function dateTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function countdown(seconds: number): string {
  if (seconds <= 0) return "expired";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

const num = (v: unknown): number => {
  const n = Number(typeof v === "bigint" ? v.toString() : v);
  return Number.isFinite(n) ? n : 0;
};

/** Latest Settled event per bounty id, read from the audit trail. */
/** Fixes produced in this browser session, by artifact hash: Re-verify works even if the
 *  server instance that stored the artifact is gone (serverless). */
export const artifactCache = new Map<string, string>();

export function settledByBounty(events: ChainEvent[]): Map<number, SettledInfo> {
  const map = new Map<number, SettledInfo>();
  for (const e of events) {
    if (e.name !== "Settled") continue;
    const a = e.args ?? {};
    const id = num(e.bountyId ?? a.bountyId);
    if (map.has(id)) continue; // events are newest first: keep the latest verdict
    map.set(id, {
      passed: a.passed === true || a.passed === "true",
      artifactHash: String(a.artifactHash ?? ""),
      beforeCount: num(a.beforeCount),
      afterCount: num(a.afterCount),
      newViolations: num(a.newViolations),
      paidToOperator: String(a.paidToOperator ?? "0"),
      txHash: e.txHash,
    });
  }
  return map;
}

/** Contract and wallet errors in one plain sentence. */
export function explainTx(error: unknown): string {
  if (error instanceof BaseError) {
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    const name = revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
    const known: Record<string, string> = {
      InvalidParams: "Those bounty settings aren't valid. Reward and bond must be above zero, the deadline in the future, and the target below the current count.",
      DeadlinePassed: "The bounty deadline has already passed.",
      DeadlineNotReached: "You can reclaim this bounty only after its deadline.",
      NotBountyOwner: "Only the wallet that posted this bounty can reclaim it.",
      WrongStatus: "This bounty is no longer in a state that allows that action. Refresh and try again.",
      EnforcedPause: "Fixproof is paused by its admin. Nothing was sent.",
      BondTooHigh: "The bond is above the agent's per-claim cap.",
      BudgetExhausted: "The agent's mandate doesn't have enough budget left for this bond.",
      MandateInactive: "The agent's mandate is closed or expired. Open a new one to claim.",
      SafeERC20FailedOperation: "The tUSD8 transfer failed. Check your balance and approval.",
    };
    if (name && known[name]) return known[name];
  }
  return explain(error);
}

/** Reads `{ error }` from a failed JSON response, or describes the HTTP status. */
export async function responseError(res: Response, what: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body?.error) return plain(body.error, what);
  } catch {
    // not JSON
  }
  if (res.status === 404) return `${what} isn't available on this server yet (404).`;
  return `${what} failed with HTTP ${res.status}.`;
}

export const checkLabel = (c: string | undefined) => (c && c in CHECK_LABEL ? CHECK_LABEL[c as CheckKind] : "Unknown check");
export const noun = (c: string | undefined) => (c && c in VIOLATION_NOUN ? VIOLATION_NOUN[c as CheckKind] : "issues");

/** Server internals (file paths, stack frames, errno codes) are not an explanation. Replace them with one. */
export function plain(message: string, what: string): string {
  if (/ENOENT|EACCES|ECONNREFUSED|node_modules|\\[a-z]|\bat \S+ \(|\.js:\d+/i.test(message))
    return `${what} failed because of a server-side problem. The operator can find the details in the server log.`;
  return message;
}
