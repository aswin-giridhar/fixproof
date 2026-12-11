import { loadFixtures } from "@/lib/server/fixtures";
import { runA11y } from "@/lib/checks/a11y";
import { runDepsAudit } from "@/lib/checks/deps";
import { hashArtifact } from "@/lib/verdict";
import { unpackDeps } from "@/lib/server/fixtures";
import { explain } from "@/lib/server/chain";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

let cache: unknown;

// Measured locally on 2026-12-11 with the same checks. Used only if the live check cannot run
// on this host (e.g. no npm in a serverless function), so one failing check never blocks posting.
const RECORDED: Record<string, number> = { "civic-form": 13, "vuln-app": 15 };

async function baselineOf(f: { id: string; check: "a11y" | "deps"; content: string }) {
  try {
    const r = f.check === "a11y" ? await runA11y(f.content) : await runDepsAudit(unpackDeps(f.content));
    return { baseline: r.count, baselineSource: "live" as const };
  } catch (e) {
    console.error(`baseline for ${f.id} failed:`, e);
    return { baseline: RECORDED[f.id] ?? 0, baselineSource: "recorded" as const, warning: "Live check unavailable on this server; showing the recorded measurement." };
  }
}

export async function GET() {
  try {
    if (!cache) {
      const fx = await loadFixtures();
      cache = {
        fixtures: await Promise.all(
          fx.map(async (f) => ({
            id: f.id,
            check: f.check,
            title: f.title,
            targetHash: hashArtifact(f.content),
            ...(await baselineOf(f)),
          })),
        ),
      };
    }
    return Response.json(cache);
  } catch (e) {
    return Response.json({ error: explain(e) }, { status: 500 });
  }
}
