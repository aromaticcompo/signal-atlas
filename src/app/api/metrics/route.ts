import { timingSafeEqual } from "node:crypto";
import { connection } from "next/server";
import { opsSnapshot } from "@/lib/server/ops";
import { mode, sourceHealth } from "@/lib/server/queries";

// Prometheus text exposition. Protected by `Authorization: Bearer $METRICS_TOKEN`
// when METRICS_TOKEN is set (set it in any shared deployment).
export async function GET(req: Request) {
  await connection();
  const token = process.env.METRICS_TOKEN;
  if (token) {
    const got = Buffer.from(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "");
    const want = Buffer.from(token);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response("unauthorized\n", { status: 401 });
  }
  const [ops, sources] = await Promise.all([opsSnapshot(), sourceHealth()]);
  const lines: string[] = [];
  const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const metric = (name: string, help: string, type: "gauge" | "counter", samples: [Record<string, string>, number | null][]) => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
    for (const [labels, v] of samples) {
      if (v === null || !Number.isFinite(v)) continue;
      const l = Object.entries({ mode: mode(), ...labels }).map(([k, x]) => `${k}="${esc(x)}"`).join(",");
      lines.push(`${name}{${l}} ${v}`);
    }
  };
  const now = Date.now();
  metric("signalatlas_source_up", "1 if the source's last poll succeeded, 0 if degraded/down", "gauge",
    sources.filter((s) => s.enabled && s.status !== "unconfigured").map((s) => [{ source: s.id }, s.status === "ok" && !s.stale ? 1 : 0]));
  metric("signalatlas_source_last_success_age_seconds", "Seconds since the last successful poll", "gauge",
    sources.map((s) => [{ source: s.id }, s.lastSuccessAt ? Math.round((now - Date.parse(s.lastSuccessAt)) / 1000) : null]));
  metric("signalatlas_source_consecutive_failures", "Consecutive failed polls", "gauge", sources.map((s) => [{ source: s.id }, s.consecutiveFailures]));
  metric("signalatlas_source_interval_seconds", "Effective polling interval (never below the provider minimum)", "gauge",
    ops.schedule.map((s) => [{ source: s.source_id }, s.effective_interval_seconds]));
  metric("signalatlas_ingest_delay_seconds", "Source publication (or provider index) time to stored, last 24h; includes the polling interval", "gauge",
    ops.delays.flatMap((d) => [[{ source: d.source_id, quantile: "0.5" }, d.ingest_p50], [{ source: d.source_id, quantile: "0.95" }, d.ingest_p95]] as [Record<string, string>, number | null][]));
  metric("signalatlas_publication_delay_seconds", "Source publication to provider index time (only where the provider exposes both)", "gauge",
    ops.delays.map((d) => [{ source: d.source_id, quantile: "0.5" }, d.publication_p50]));
  metric("signalatlas_delivery_push_lag_seconds", "Stored to SSE message sent, this web process", "gauge",
    [[{ quantile: "0.5" }, ops.delivery.pushLagP50], [{ quantile: "0.95" }, ops.delivery.pushLagP95]]);
  metric("signalatlas_sse_clients", "Connected SSE clients, this web process", "gauge", [[{ transport: ops.delivery.mode }, ops.delivery.clients]]);
  metric("signalatlas_queue_jobs", "Jobs by kind and state", "gauge", ops.queue.map((q) => [{ kind: q.kind, state: q.state }, q.n]));
  metric("signalatlas_queue_oldest_ready_seconds", "Age of the oldest ready-but-unstarted job", "gauge",
    ops.queue.filter((q) => q.state === "queued").map((q) => [{ kind: q.kind }, q.oldest_seconds ?? 0]));
  metric("signalatlas_dead_letters", "Unretried dead letters", "gauge", [[{}, ops.counts.dead_letters]]);
  metric("signalatlas_events_quarantined", "Events failing the publication schema gate", "gauge", [[{}, ops.counts.quarantined]]);
  metric("signalatlas_ai_cost_usd_24h", "LLM spend in the last 24h", "gauge", [[{}, ops.counts.ai_cost_24h]]);
  metric("signalatlas_ai_calls_24h", "LLM calls in the last 24h", "gauge", [[{}, ops.counts.ai_calls_24h]]);
  metric("signalatlas_worker_heartbeat_age_seconds", "Seconds since each worker's last heartbeat", "gauge",
    ops.workers.map((w) => [{ worker: w.worker_id, scheduler: String(w.is_scheduler) }, w.age_seconds]));
  metric("signalatlas_workers_online", "Workers with a heartbeat in the last 90s", "gauge", [[{}, ops.workers.filter((w) => w.age_seconds <= 90).length]]);
  return new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/plain; version=0.0.4; charset=utf-8", "cache-control": "no-store" } });
}
