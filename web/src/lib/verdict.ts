import { keccak256, toBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// Must match the Solidity EIP-712 struct exactly (field order and types).
export const verdictTypes = {
  Verdict: [
    { name: "bountyId", type: "uint256" },
    { name: "checkId", type: "bytes32" },
    { name: "targetHash", type: "bytes32" },
    { name: "artifactHash", type: "bytes32" },
    { name: "beforeCount", type: "uint32" },
    { name: "afterCount", type: "uint32" },
    { name: "newViolations", type: "uint32" },
    { name: "issuedAt", type: "uint64" },
  ],
} as const;

export type Verdict = {
  bountyId: bigint;
  checkId: Hex;
  targetHash: Hex;
  artifactHash: Hex;
  beforeCount: number;
  afterCount: number;
  newViolations: number;
  issuedAt: bigint;
};

export const CHECK_IDS = {
  a11y: keccak256(toBytes("a11y-axe-v1")),
  deps: keccak256(toBytes("deps-audit-v1")),
} as const;

export function hashArtifact(content: string): Hex {
  return keccak256(toBytes(content));
}

export const targetHashOf = hashArtifact;

export function verdictDomain(d: { chainId: number; verifyingContract: Address }) {
  return { name: "Fixproof", version: "1", chainId: d.chainId, verifyingContract: d.verifyingContract } as const;
}

export async function signVerdict(
  privateKey: Hex,
  domain: { chainId: number; verifyingContract: Address },
  v: Verdict,
): Promise<Hex> {
  return privateKeyToAccount(privateKey).signTypedData({
    domain: verdictDomain(domain),
    types: verdictTypes,
    primaryType: "Verdict",
    message: v,
  });
}
