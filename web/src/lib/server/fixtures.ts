import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import type { Hex } from "viem";
import { hashArtifact } from "../verdict";

export type CheckKind = "a11y" | "deps";

export interface Fixture {
  id: string;
  check: CheckKind;
  title: string;
  /** The exact bytes the bounty is about; targetHash = keccak256(content). */
  content: string;
}

const root = () => path.join(process.cwd(), "public", "fixtures");

/** Deps artifacts are one JSON string so they hash the same way HTML does. */
export function packDeps(packageJson: string, packageLock: string): string {
  return JSON.stringify({ packageJson, packageLock });
}
export function unpackDeps(content: string): { packageJson: string; packageLock: string } {
  const o = JSON.parse(content) as { packageJson?: string; packageLock?: string };
  if (typeof o.packageJson !== "string" || typeof o.packageLock !== "string") {
    throw new Error("A dependency artifact must contain packageJson and packageLock.");
  }
  return { packageJson: o.packageJson, packageLock: o.packageLock };
}

export async function loadFixtures(): Promise<Fixture[]> {
  const html = await fs.readFile(path.join(root(), "civic-form.html"), "utf8");
  const pkg = await fs.readFile(path.join(root(), "vuln-app", "package.json"), "utf8");
  const lock = await fs.readFile(path.join(root(), "vuln-app", "package-lock.json"), "utf8");
  return [
    { id: "civic-form", check: "a11y", title: "Council parking-permit form (accessibility)", content: html },
    { id: "vuln-app", check: "deps", title: "Web app with vulnerable dependencies (security)", content: packDeps(pkg, lock) },
  ];
}

// ---------------------------------------------------------------- artifact store
// Originals and fixes, addressed by keccak256 of their content, so anyone can re-run a verdict.
// Lives in the OS temp dir: writable on a laptop and on serverless hosts.

const store = () => path.join(os.tmpdir(), "fixproof-artifacts");

export async function saveArtifact(content: string): Promise<Hex> {
  const hash = hashArtifact(content);
  await fs.mkdir(store(), { recursive: true });
  await fs.writeFile(path.join(store(), hash), content, "utf8");
  return hash;
}

export async function loadArtifact(hash: string): Promise<string | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return null;
  try {
    return await fs.readFile(path.join(store(), hash.toLowerCase()), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      // Fixtures are always resolvable even on a fresh instance.
      for (const f of await loadFixtures()) if (hashArtifact(f.content).toLowerCase() === hash.toLowerCase()) return f.content;
      return null;
    }
    throw e;
  }
}
