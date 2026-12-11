import { describe, it, expect } from "vitest";
import { recoverTypedDataAddress, keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHECK_IDS, signVerdict, verdictTypes, hashArtifact, targetHashOf, type Verdict } from "./verdict";

const pk = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;
const domain = { chainId: 31337, verifyingContract: "0x5FbDB2315678afecb367f032d93F642f64180aa3" as const };

describe("verdict EIP-712", () => {
  it("check ids are keccak of names", () => {
    expect(CHECK_IDS.a11y).toBe(keccak256(toBytes("a11y-axe-v1")));
    expect(CHECK_IDS.deps).toBe(keccak256(toBytes("deps-audit-v1")));
    expect(hashArtifact("x")).toBe(keccak256(toBytes("x")));
    expect(targetHashOf("x")).toBe(hashArtifact("x"));
  });

  it("signature recovers to signer", async () => {
    const v: Verdict = {
      bountyId: 1n,
      checkId: CHECK_IDS.a11y,
      targetHash: hashArtifact("<html></html>"),
      artifactHash: hashArtifact("<html lang='en'></html>"),
      beforeCount: 12,
      afterCount: 0,
      newViolations: 0,
      issuedAt: 1765400000n,
    };
    const sig = await signVerdict(pk, domain, v);
    const addr = await recoverTypedDataAddress({
      domain: { name: "Fixproof", version: "1", ...domain },
      types: verdictTypes,
      primaryType: "Verdict",
      message: v,
      signature: sig,
    });
    expect(addr).toBe(privateKeyToAccount(pk).address);
  });
});
