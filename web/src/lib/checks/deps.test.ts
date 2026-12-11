import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { depsVerdict } from "./deps";

const load = (dir: string) => {
  const base = path.resolve(__dirname, "../../../public/fixtures", dir);
  return {
    packageJson: readFileSync(path.join(base, "package.json"), "utf8"),
    packageLock: readFileSync(path.join(base, "package-lock.json"), "utf8"),
  };
};

describe("deps-audit-v1", () => {
  it("upgrade reduces high/critical and keeps deps", async () => {
    const v = await depsVerdict(load("vuln-app"), load("vuln-app-fixed"));
    expect(v.beforeCount).toBeGreaterThan(0);
    expect(v.afterCount).toBeLessThan(v.beforeCount);
    expect(v.guardOk).toBe(true);
    expect(v.newViolations).toBe(0);
  }, 60_000);

  it("guard rejects removing a direct dependency", async () => {
    const vuln = load("vuln-app");
    const fixed = load("vuln-app-fixed");
    const pj = JSON.parse(fixed.packageJson);
    delete pj.dependencies.lodash;
    const v = await depsVerdict(vuln, { ...fixed, packageJson: JSON.stringify(pj) });
    expect(v.guardOk).toBe(false);
    expect(v.newViolations).toBeGreaterThanOrEqual(1);
  }, 60_000);
});
