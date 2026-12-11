import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { runA11y, a11yVerdict } from "./a11y";

const fx = (f: string) => readFileSync(path.resolve(__dirname, "../../../public/fixtures", f), "utf8");
const original = fx("civic-form.html");
const fixed = fx("civic-form.fixed.html");

describe("a11y-axe-v1", () => {
  it("is deterministic and finds many violations", async () => {
    const a = await runA11y(original);
    const b = await runA11y(original);
    expect(a.keys).toEqual(b.keys);
    expect(a.count).toBe(a.keys.length);
    expect(a.count).toBeGreaterThanOrEqual(8);
  });

  it("known-good fix has zero violations", async () => {
    const r = await runA11y(fixed);
    expect(r.keys).toEqual([]);
  });

  it("verdict on real fix passes", async () => {
    const v = await a11yVerdict(original, fixed);
    expect(v.afterCount).toBeLessThan(v.beforeCount);
    expect(v.newViolations).toBe(0);
    expect(v.guardOk).toBe(true);
  });

  it("guard rejects deleting the content", async () => {
    const v = await a11yVerdict(original, "<html lang='en'><body></body></html>");
    expect(v.guardOk).toBe(false);
    expect(v.newViolations).toBeGreaterThanOrEqual(1);
  });
});
