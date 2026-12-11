import { execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CheckResult, VerdictResult } from "./a11y";

// deps-audit-v1: `npm audit --json --package-lock-only`, counting unique high/critical advisories.
export type DepsInput = { packageJson: string; packageLock: string };

export class DepsAuditError extends Error {}

function runNpmAudit(cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "npm",
      ["audit", "--json", "--package-lock-only"],
      { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 55_000, shell: process.platform === "win32" },
      (err, stdout, stderr) => {
        // npm audit exits non-zero when vulnerabilities exist; only stdout content decides success.
        if (stdout && stdout.trim().startsWith("{")) return resolve(stdout);
        reject(new DepsAuditError(`npm audit produced no JSON: ${err?.message ?? ""} ${stderr}`.trim()));
      },
    );
  });
}

export async function runDepsAudit(input: DepsInput): Promise<CheckResult> {
  JSON.parse(input.packageJson);
  JSON.parse(input.packageLock);
  const dir = await mkdtemp(path.join(tmpdir(), "fixproof-deps-"));
  try {
    await writeFile(path.join(dir, "package.json"), input.packageJson);
    await writeFile(path.join(dir, "package-lock.json"), input.packageLock);
    const report = JSON.parse(await runNpmAudit(dir));
    if (report.error) throw new DepsAuditError(`npm audit error: ${JSON.stringify(report.error)}`);
    if (typeof report.vulnerabilities !== "object" || report.vulnerabilities === null) {
      throw new DepsAuditError("npm audit JSON missing `vulnerabilities`");
    }
    const ids = new Set<string>();
    for (const vuln of Object.values(report.vulnerabilities) as { via: unknown[] }[]) {
      for (const via of vuln.via ?? []) {
        if (typeof via !== "object" || via === null) continue;
        const v = via as { severity?: string; url?: string; source?: number };
        if (v.severity !== "high" && v.severity !== "critical") continue;
        ids.add(v.url ?? String(v.source));
      }
    }
    const keys = [...ids].sort();
    return { count: keys.length, keys };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function directDeps(packageJson: string): string[] {
  return Object.keys(JSON.parse(packageJson).dependencies ?? {});
}

export async function depsVerdict(original: DepsInput, fixed: DepsInput): Promise<VerdictResult> {
  const [before, after] = await Promise.all([runDepsAudit(original), runDepsAudit(fixed)]);
  const fixedDeps = new Set(directDeps(fixed.packageJson));
  const guardOk = directDeps(original.packageJson).every((d) => fixedDeps.has(d));
  const beforeSet = new Set(before.keys);
  let newViolations = after.keys.filter((k) => !beforeSet.has(k)).length;
  if (!guardOk) newViolations = Math.max(newViolations, 1);
  return {
    beforeCount: before.count,
    afterCount: after.count,
    newViolations,
    guardOk,
    keysBefore: before.keys,
    keysAfter: after.keys,
  };
}
