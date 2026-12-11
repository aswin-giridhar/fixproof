import { accounts, explain, fixproofAddress, fixproofServerAbi, erc20ServerAbi, publicClient, sendAndWait, tusd8, withRetry } from "@/lib/server/chain";

export const dynamic = "force-dynamic";

/** Operator console: open or revoke the agent's mandate. The operator key lives only on the server. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: string; budget?: string; maxBondPerClaim?: string; minutes?: number;
  };
  try {
    const { operator, session } = accounts();
    const address = fixproofAddress();
    if (body.action === "revoke") {
      const txHash = await sendAndWait(operator, { address, abi: fixproofServerAbi, functionName: "revokeMandate", args: [session.address] });
      return Response.json({ txHash });
    }
    if (body.action === "open") {
      const budget = BigInt(body.budget ?? "300000");
      const maxBond = BigInt(body.maxBondPerClaim ?? "100000");
      const minutes = Math.min(Math.max(Number(body.minutes ?? 60), 5), 24 * 60);
      // Public demo: hard server-side caps so no visitor can lock more than the demo needs.
      if (budget <= 0n || budget > 1_000_000n || maxBond <= 0n || maxBond > 200_000n) {
        return Response.json({ error: "Demo limits: budget up to 1.00 tUSD8, per-claim cap up to 0.20 tUSD8." }, { status: 400 });
      }
      if (maxBond > budget) return Response.json({ error: "The per-claim cap cannot be larger than the budget." }, { status: 400 });
      const allowance = await withRetry(() => publicClient.readContract({ address: tusd8, abi: erc20ServerAbi, functionName: "allowance", args: [operator.address, address] }), 3, "allowance");
      let approveTx: string | undefined;
      if (allowance < budget) {
        approveTx = await sendAndWait(operator, { address: tusd8, abi: erc20ServerAbi, functionName: "approve", args: [address, budget] });
      }
      const expiry = BigInt(Math.floor(Date.now() / 1000) + minutes * 60);
      const txHash = await sendAndWait(operator, { address, abi: fixproofServerAbi, functionName: "openMandate", args: [session.address, budget, maxBond, expiry] });
      return Response.json({ txHash, approveTx });
    }
    return Response.json({ error: "Unknown action. Use open or revoke." }, { status: 400 });
  } catch (e) {
    return Response.json({ error: explain(e) }, { status: 500 });
  }
}
