import { runAgent } from "@/lib/server/agent";
import { explain } from "@/lib/server/chain";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// One agent run at a time, at most one start per 20 s: each run spends gas and model tokens.
let busy = false;
let lastStart = 0;

/** Streams each agent step as a Server-Sent Event. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { bountyId?: number; mode?: string };
  const id = Number(body.bountyId);
  const mode = body.mode === "lazy" ? "lazy" : "honest";
  if (busy || Date.now() - lastStart < 20_000) {
    return Response.json({ error: "An agent run is already in progress. Try again in a few seconds." }, { status: 429 });
  }
  busy = true;
  lastStart = Date.now();
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
      try {
        if (!Number.isInteger(id) || id < 1) throw new Error("Pick a bounty first.");
        for await (const step of runAgent(id, mode)) send(step);
      } catch (e) {
        send({ stage: "error", message: explain(e) });
      } finally {
        busy = false;
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" },
  });
}
