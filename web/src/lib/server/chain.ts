import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, getLogsChunked, TUSD8_ADDRESS } from "@aevum-kit/aevum";

/** Human-readable ABI for the server side (the UI generates its own from the Foundry artifact). */
export const fixproofServerAbi = parseAbi([
  "struct Verdict { uint256 bountyId; bytes32 checkId; bytes32 targetHash; bytes32 artifactHash; uint32 beforeCount; uint32 afterCount; uint32 newViolations; uint64 issuedAt; }",
  "function bountyCount() view returns (uint256)",
  "function bounties(uint256) view returns (address owner, bytes32 checkId, bytes32 targetHash, uint32 baseline, uint32 targetMax, uint256 reward, uint256 bond, uint64 deadline, uint8 status, address claimant, uint64 claimedAt)",
  "function mandates(address) view returns (address operator, uint256 budget, uint256 maxBondPerClaim, uint64 expiry, bool active)",
  "function maxLoss(address) view returns (uint256)",
  "function openMandate(address sessionKey, uint256 budget, uint256 maxBondPerClaim, uint64 expiry, bytes sessionSig)",
  "function revokeMandate(address sessionKey)",
  "function claim(uint256 id)",
  "function settle(uint256 id, Verdict v, bytes signature)",
  "event BountyCreated(uint256 indexed bountyId, address indexed owner, bytes32 indexed checkId, bytes32 targetHash, uint32 baseline, uint32 targetMax, uint256 reward, uint256 bond, uint64 deadline)",
  "event MandateOpened(address indexed sessionKey, address indexed operator, uint256 budget, uint256 maxBondPerClaim, uint64 expiry)",
  "event MandateRevoked(address indexed sessionKey, address indexed operator, uint256 refunded)",
  "event Claimed(uint256 indexed bountyId, address indexed sessionKey, uint256 bond)",
  "event Settled(uint256 indexed bountyId, bool passed, bytes32 artifactHash, uint32 beforeCount, uint32 afterCount, uint32 newViolations, address verifier, uint256 paidToOperator)",
  "event ClaimExpired(uint256 indexed bountyId, address indexed sessionKey, uint256 bondToOwner)",
  "event Reclaimed(uint256 indexed bountyId, uint256 amount)",
  "error MandateInactive()",
  "error BondTooHigh()",
  "error BudgetExhausted()",
  "error WrongStatus()",
  "error DeadlinePassed()",
  "error ClaimWindowClosed()",
  "error BadVerifier()",
  "error VerdictUsed()",
  "error WrongTarget()",
  "error MandateExists()",
  "error NotOperator()",
  "error BadSessionSig()",
]);

export const erc20ServerAbi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Server is missing ${name}. Set it in web/.env.local (see README).`);
  return v;
}

export const fixproofAddress = () => need("NEXT_PUBLIC_FIXPROOF_ADDRESS") as Address;
export const deployBlock = () => BigInt(process.env.NEXT_PUBLIC_FIXPROOF_DEPLOY_BLOCK ?? "0");
export const tusd8 = TUSD8_ADDRESS;

export const accounts = () => ({
  verifier: privateKeyToAccount(need("VERIFIER_PRIVATE_KEY") as Hex),
  operator: privateKeyToAccount(need("OPERATOR_PRIVATE_KEY") as Hex),
  session: privateKeyToAccount(need("AGENT_SESSION_PRIVATE_KEY") as Hex),
});

const transport = http(aevumTestnet.rpcUrls.default.http[0], { retryCount: 0, timeout: 20_000 });
export const publicClient = createPublicClient({ chain: aevumTestnet, transport }) as PublicClient;
export const walletFor = (account: ReturnType<typeof privateKeyToAccount>) =>
  createWalletClient({ chain: aevumTestnet, transport, account });

/**
 * Retries a flaky RPC call. The Aevum node was measured failing intermittently
 * ("connection refused" from its backend), so every read and write goes through this.
 */
export async function withRetry<T>(fn: () => Promise<T>, tries = 3, label = "network call"): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (isRevert(e)) throw e; // a revert is an answer, not a network blip
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
  const msg = last instanceof Error ? last.message.split("\n")[0] : String(last);
  throw new Error(`The Aevum network did not answer the ${label} after ${tries} tries (${msg}). Try again in a moment.`);
}

function isRevert(e: unknown): boolean {
  const s = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /revert|ContractFunctionExecutionError|execution reverted/i.test(s);
}

/** Plain-language text for the contract's custom errors. */
export function explain(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  const map: Record<string, string> = {
    MandateInactive: "The agent's mandate is revoked or expired, so it cannot claim. Open a new mandate.",
    BondTooHigh: "This bounty's bond is above the mandate's per-claim cap, so the agent is not allowed to claim it.",
    BudgetExhausted: "The mandate's bond budget is used up. Open a new mandate with more budget.",
    WrongStatus: "This bounty is not in the right state for that action (already claimed, paid or closed).",
    DeadlinePassed: "This bounty's deadline has passed.",
    ClaimWindowClosed: "The 15-minute claim window closed before the verdict arrived.",
    BadVerifier: "The verdict was not signed by a registered verifier.",
    VerdictUsed: "That verdict was already used.",
    WrongTarget: "The verdict is for a different page or project than this bounty.",
    MandateExists: "A mandate is already active for this agent key. Revoke it first.",
    NotOperator: "Only the agent's operator can do that.",
    BadSessionSig: "The agent key did not sign consent for this mandate.",
  };
  for (const [k, v] of Object.entries(map)) if (s.includes(k)) return v;
  return s.split("\n")[0];
}

/** Sends a contract write, waits for one confirmation, and returns the hash. */
export async function sendAndWait(
  account: ReturnType<typeof privateKeyToAccount>,
  req: { address: Address; abi: readonly unknown[]; functionName: string; args: readonly unknown[] },
): Promise<Hex> {
  const { request } = await withRetry(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => publicClient.simulateContract({ ...(req as any), account }),
    3,
    `${req.functionName} simulation`,
  );
  const hash = await withRetry(() => walletFor(account).writeContract(request), 2, `${req.functionName} send`);
  const receipt = await withRetry(
    () => publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 }),
    3,
    `${req.functionName} confirmation`,
  );
  if (receipt.status !== "success") throw new Error(`${req.functionName} reverted on chain (tx ${hash}).`);
  return hash;
}

export { getLogsChunked };
