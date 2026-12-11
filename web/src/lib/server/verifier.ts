import type { Hex } from "viem";
import { a11yVerdict } from "../checks/a11y";
import { depsVerdict } from "../checks/deps";
import { CHECK_IDS, hashArtifact, signVerdict, type Verdict } from "../verdict";
import { aevumTestnet } from "@aevum-kit/aevum";
import { fixproofAddress } from "./chain";
import { saveArtifact, unpackDeps, type CheckKind } from "./fixtures";

export interface CheckResult {
  beforeCount: number;
  afterCount: number;
  newViolations: number;
  guardOk: boolean;
  artifactHash: Hex;
  passedRule: boolean;
}

/** Runs the deterministic check on original vs fix. Same inputs always give the same numbers. */
export async function runCheck(check: CheckKind, original: string, fixed: string, targetMax = 0): Promise<CheckResult> {
  const r =
    check === "a11y" ? await a11yVerdict(original, fixed) : await depsVerdict(unpackDeps(original), unpackDeps(fixed));
  const newViolations = r.guardOk ? r.newViolations : Math.max(r.newViolations, 1);
  const artifactHash = await saveArtifact(fixed);
  return {
    beforeCount: r.beforeCount,
    afterCount: r.afterCount,
    newViolations,
    guardOk: r.guardOk,
    artifactHash,
    passedRule: newViolations === 0 && r.afterCount < r.beforeCount && r.afterCount <= targetMax,
  };
}

/** Runs the check and signs an EIP-712 verdict the contract accepts. */
export async function verifyAndSign(args: {
  bountyId: bigint;
  check: CheckKind;
  original: string;
  fixed: string;
  targetMax: number;
}): Promise<{ verdict: Verdict; signature: Hex; result: CheckResult }> {
  const result = await runCheck(args.check, args.original, args.fixed, args.targetMax);
  const verdict: Verdict = {
    bountyId: args.bountyId,
    checkId: CHECK_IDS[args.check],
    targetHash: hashArtifact(args.original),
    artifactHash: result.artifactHash,
    beforeCount: result.beforeCount,
    afterCount: result.afterCount,
    newViolations: result.newViolations,
    issuedAt: BigInt(Math.floor(Date.now() / 1000)),
  };
  const key = process.env.VERIFIER_PRIVATE_KEY as Hex | undefined;
  if (!key) throw new Error("Server is missing VERIFIER_PRIVATE_KEY.");
  const signature = await signVerdict(key, { chainId: aevumTestnet.id, verifyingContract: fixproofAddress() }, verdict);
  return { verdict, signature, result };
}
