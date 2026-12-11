import { loadFixtures } from "@/lib/server/fixtures";
import { runA11y } from "@/lib/checks/a11y";
import { runDepsAudit } from "@/lib/checks/deps";
import { hashArtifact } from "@/lib/verdict";
import { unpackDeps } from "@/lib/server/fixtures";
import { explain } from "@/lib/server/chain";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

let cache: unknown;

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
            baseline: (f.check === "a11y" ? await runA11y(f.content) : await runDepsAudit(unpackDeps(f.content))).count,
          })),
        ),
      };
    }
    return Response.json(cache);
  } catch (e) {
    return Response.json({ error: explain(e) }, { status: 500 });
  }
}
