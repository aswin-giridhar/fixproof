import { formatUnits, type Address } from "viem";
import {
  accounts, deployBlock, explain, fixproofAddress, fixproofServerAbi, getLogsChunked, publicClient, withRetry,
} from "@/lib/server/chain";
import { CHECK_IDS } from "@/lib/verdict";

export const dynamic = "force-dynamic";

const STATUS = ["None", "Open", "Claimed", "Paid", "Reclaimed"] as const;
const EVENTS = ["BountyCreated", "MandateOpened", "MandateRevoked", "Claimed", "Settled", "ClaimExpired", "Reclaimed"] as const;

// Event scan is incremental: remember what we've read so each poll only asks for new blocks.
let scanned = { to: -1n, events: [] as unknown[] };

export async function GET() {
  try {
    const address = fixproofAddress();
    const { session, operator } = accounts();
    const [count, mandate, maxLoss, head] = await Promise.all([
      withRetry(() => publicClient.readContract({ address, abi: fixproofServerAbi, functionName: "bountyCount" }), 3, "bounty count"),
      withRetry(() => publicClient.readContract({ address, abi: fixproofServerAbi, functionName: "mandates", args: [session.address] }), 3, "mandate"),
      withRetry(() => publicClient.readContract({ address, abi: fixproofServerAbi, functionName: "maxLoss", args: [session.address] }), 3, "max loss"),
      withRetry(() => publicClient.getBlockNumber(), 3, "block number"),
    ]);

    const bounties = await Promise.all(
      Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1)).map(async (id) => {
        const b = await withRetry(() => publicClient.readContract({ address, abi: fixproofServerAbi, functionName: "bounties", args: [id] }), 3, "bounty");
        return {
          id: Number(id), owner: b[0], check: b[1] === CHECK_IDS.a11y ? "a11y" : b[1] === CHECK_IDS.deps ? "deps" : "unknown",
          targetHash: b[2], baseline: Number(b[3]), targetMax: Number(b[4]), reward: b[5].toString(), bond: b[6].toString(),
          deadline: Number(b[7]), status: STATUS[Number(b[8])], claimant: b[9], claimedAt: Number(b[10]),
        };
      }),
    );

    // Without a recorded deploy block, scan only recent history instead of the whole chain.
    const start = deployBlock() > 0n ? deployBlock() : head > 5000n ? head - 5000n : 0n;
    const from = scanned.to >= 0n ? scanned.to + 1n : start;
    if (from <= head) {
      for (const name of EVENTS) {
        const event = fixproofServerAbi.find((x) => x.type === "event" && x.name === name);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const logs = await withRetry(() => getLogsChunked(publicClient, { address, event: event as any, fromBlock: from, toBlock: head }), 3, "event scan");
        for (const l of logs as Array<{ args: Record<string, unknown>; transactionHash: string; blockNumber: bigint; logIndex: number }>) {
          scanned.events.push({
            name, txHash: l.transactionHash, blockNumber: Number(l.blockNumber), logIndex: l.logIndex,
            bountyId: l.args.bountyId !== undefined ? Number(l.args.bountyId) : undefined,
            args: JSON.parse(JSON.stringify(l.args, (_k, v) => (typeof v === "bigint" ? v.toString() : v))),
          });
        }
      }
      scanned = { to: head, events: (scanned.events as Array<{ blockNumber: number; logIndex: number }>).sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex) };
    }

    return Response.json({
      fixproof: address as Address, sessionKey: session.address, operator: operator.address,
      mandate: { budget: mandate[1].toString(), maxBondPerClaim: mandate[2].toString(), expiry: Number(mandate[3]), active: mandate[4] },
      maxLoss: maxLoss.toString(), maxLossFormatted: formatUnits(maxLoss, 6),
      bounties: bounties.reverse(), events: scanned.events, head: Number(head),
    });
  } catch (e) {
    return Response.json({ error: explain(e) }, { status: 500 });
  }
}
