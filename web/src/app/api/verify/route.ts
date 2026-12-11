import { loadArtifact, type CheckKind } from "@/lib/server/fixtures";
import { runCheck } from "@/lib/server/verifier";
import { explain } from "@/lib/server/chain";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Re-run a check on any published artifact. Same inputs → same numbers, which is the whole point. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { check?: CheckKind; targetHash?: string; artifact?: string; artifactHash?: string };
  try {
    if (body.check !== "a11y" && body.check !== "deps") throw new Error("check must be a11y or deps.");
    const original = body.targetHash ? await loadArtifact(body.targetHash) : null;
    if (!original) throw new Error("Original not found for that target hash.");
    const fixed = body.artifact ?? (body.artifactHash ? await loadArtifact(body.artifactHash) : null);
    if (!fixed) throw new Error("Fixed artifact not found. Paste it, or give an artifact hash from the audit trail.");
    const r = await runCheck(body.check, original, fixed);
    return Response.json({ beforeCount: r.beforeCount, afterCount: r.afterCount, newViolations: r.newViolations, guardOk: r.guardOk, artifactHash: r.artifactHash });
  } catch (e) {
    return Response.json({ error: explain(e) }, { status: 400 });
  }
}
