import { loadArtifact } from "@/lib/server/fixtures";

export const dynamic = "force-dynamic";

/** Serves a published original or fix by its keccak256 hash, e.g. /artifacts/0xabc….html */
export async function GET(_req: Request, ctx: { params: Promise<{ hash: string }> }) {
  const { hash } = await ctx.params;
  const h = hash.replace(/\.(html|json)$/, "");
  const content = await loadArtifact(h);
  if (!content) return new Response("Not found", { status: 404 });
  const isHtml = content.trimStart().startsWith("<");
  return new Response(content, {
    headers: { "content-type": isHtml ? "text/plain; charset=utf-8" : "application/json; charset=utf-8" },
  });
}
