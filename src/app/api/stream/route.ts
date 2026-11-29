import { connection } from "next/server";
import { db } from "@/lib/db/client";
import { mode } from "@/lib/server/queries";
import { clientConnected, realtimeMode, recordPushLag, subscribe } from "@/lib/server/realtime";

// Server-Sent Events. The worker POLLS providers on a schedule; this endpoint
// only tells browsers that newly *stored* data exists, so they can refetch.
// - Real Postgres: woken by LISTEN/NOTIFY within ~1 s of a write, plus a 15 s
//   watermark check as a safety net.
// - Embedded local DB: watermark check every 5 s.
// Each message carries `storedAt` (DB watermark) and `sentAt`, so delivery
// delay can be measured. Nothing is sent just because time passes.
export async function GET(req: Request) {
  await connection();
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let closed = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    clearInterval(beat);
    unsubscribe?.();
    clientConnected(-1);
  };
  const stream = new ReadableStream({
    async start(controller) {
      clientConnected(1);
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          stop();
        }
      };
      let last = "";
      let lastEv = 0;
      let checking = false;
      const check = async () => {
        if (checking || closed) return;
        checking = true;
        try {
          const [w] = await db()<{ ev: Date | null; run: Date | null; health: string | null }[]>`
            SELECT (SELECT max(updated_at) FROM events WHERE dataset = ${mode()} AND publication_state = 'published') AS ev,
              (SELECT max(finished_at) FROM ingestion_runs WHERE dataset = ${mode()}) AS run,
              (SELECT string_agg(h.source_id || ':' || h.status, ',' ORDER BY h.source_id)
                 FROM source_health h JOIN sources s ON s.id = h.source_id WHERE s.dataset = ${mode()}) AS health`;
          const sig = `${w.ev?.toISOString()}|${w.run?.toISOString()}|${w.health}`;
          if (sig !== last) {
            const first = last === "";
            last = sig;
            const sentAt = new Date();
            // sample delivery lag only when newly stored data is what triggered this message
            if (!first && w.ev && w.ev.getTime() > lastEv) recordPushLag((sentAt.getTime() - w.ev.getTime()) / 1000);
            if (w.ev) lastEv = Math.max(lastEv, w.ev.getTime());
            send(first ? "hello" : "changed", { storedAt: w.ev, lastIngestionAt: w.run, sentAt, transport: realtimeMode(), mode: mode() });
          }
        } catch {
          send("db_error", { message: "database unavailable" });
        } finally {
          checking = false;
        }
      };
      controller.enqueue(encoder.encode("retry: 10000\n\n"));
      unsubscribe = await subscribe(() => void check());
      await check();
      timer = setInterval(check, realtimeMode() === "notify" ? 15_000 : 5_000);
      beat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keep-alive\n\n"));
        } catch {
          stop();
        }
      }, 20_000);
      req.signal.addEventListener("abort", () => {
        stop();
        try { controller.close(); } catch {}
      });
    },
    cancel: stop,
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
