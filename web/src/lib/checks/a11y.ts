import { JSDOM } from "jsdom";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// a11y-axe-v1: axe-core inside jsdom, WCAG 2 A/AA, color-contrast disabled (jsdom has no layout).
const require_ = createRequire(import.meta.url);
let axeSource: string | null = null;
function getAxeSource(): string {
  if (!axeSource) {
    // Bundlers rewrite require.resolve; fall back to the installed file on disk (also traced for Vercel).
    const direct = path.join(process.cwd(), "node_modules", "axe-core", "axe.min.js");
    let file = direct;
    if (!existsSync(direct)) file = require_.resolve("axe-core/axe.min.js");
    axeSource = readFileSync(file, "utf8");
  }
  return axeSource;
}

export type CheckResult = { count: number; keys: string[] };
export type VerdictResult = {
  beforeCount: number;
  afterCount: number;
  newViolations: number;
  guardOk: boolean;
  keysBefore: string[];
  keysAfter: string[];
};

export async function runA11y(html: string): Promise<CheckResult> {
  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true });
  try {
    const win = dom.window as unknown as { eval(src: string): void; axe: any; document: Document };
    win.eval(getAxeSource());
    const results = await win.axe.run(win.document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
      rules: { "color-contrast": { enabled: false } },
      resultTypes: ["violations"],
    });
    const keys = new Set<string>();
    for (const v of results.violations as { id: string; nodes: { target: unknown[] }[] }[]) {
      for (const n of v.nodes) keys.add(`${v.id}|${n.target.map(String).join(" ")}`);
    }
    const sorted = [...keys].sort();
    return { count: sorted.length, keys: sorted };
  } finally {
    dom.window.close();
  }
}

function contentFingerprint(html: string) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const text = (doc.body?.textContent ?? "").toLowerCase();
  const tokens = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const fp = {
    tokens,
    links: doc.querySelectorAll("a[href]").length,
    hrefs: [...doc.querySelectorAll("a[href]")].map((a) => a.getAttribute("href") ?? "").sort().join("\n"),
    active: [...doc.querySelectorAll("script, iframe, object, embed, form, base, meta[http-equiv]")]
      .map((el) => `${el.tagName}|${el.getAttribute("src") ?? ""}|${el.getAttribute("action") ?? ""}|${el.tagName === "SCRIPT" ? (el.textContent ?? "") : ""}`)
      .sort()
      .join("\n"),
    controls: doc.querySelectorAll("input, select, textarea, button").length,
  };
  dom.window.close();
  return fp;
}

/** Anti-gaming guard: fixed page must keep >=95% of original visible-text tokens, and the same links/controls. */
export function a11yGuard(original: string, fixed: string): boolean {
  const a = contentFingerprint(original);
  const b = contentFingerprint(fixed);
  const remaining = new Map<string, number>();
  for (const t of b.tokens) remaining.set(t, (remaining.get(t) ?? 0) + 1);
  let kept = 0;
  for (const t of a.tokens) {
    const n = remaining.get(t) ?? 0;
    if (n > 0) {
      kept++;
      remaining.set(t, n - 1);
    }
  }
  const ratio = a.tokens.length === 0 ? 1 : kept / a.tokens.length;
  // Same links pointing to the same places, and no added or altered scripts/frames/form targets:
  // an injected page cannot get a model to redirect users and still be paid.
  return ratio >= 0.95 && a.links === b.links && a.hrefs === b.hrefs && a.controls === b.controls && a.active === b.active;
}

export async function a11yVerdict(original: string, fixed: string): Promise<VerdictResult> {
  const before = await runA11y(original);
  const after = await runA11y(fixed);
  const beforeSet = new Set(before.keys);
  let newViolations = after.keys.filter((k) => !beforeSet.has(k)).length;
  const guardOk = a11yGuard(original, fixed);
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
