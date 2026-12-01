import "server-only";
import { db } from "@/lib/db/client";
import { mode } from "./queries";
import { realtimeStats } from "./realtime";

// Three delays, never conflated:
//  1. source publication delay: published_at -> provider_indexed_at (only when
//     the provider exposes both; otherwise unknown)
//  2. ingestion delay: (published_at, else provider_indexed_at) -> ingested_at,
//     which includes the polling interval: polling is NOT instantaneous
//  3. dashboard delivery delay: stored -> SSE message sent (measured per web
//     process), plus the browser's refetch (not measured server-side)

export const WORKER_STALE_SECONDS = 90;

export async function workers() {
  return db()<{ worker_id: string; host: string; pid: number; mode: string; started_at: Date; last_beat_at: Date; is_scheduler: boolean; current_job: string | null; age_seconds: number }[]>`
    SELECT worker_id, host, pid, mode, started_at, last_beat_at, is_scheduler, current_job,
      extract(epoch FROM now() - last_beat_at)::int AS age_seconds
    FROM worker_heartbeats WHERE mode = ${mode()} ORDER BY last_beat_at DESC`;
}

export async function queueSummary() {
  return db()<{ kind: string; state: string; n: number; oldest_seconds: number | null }[]>`
    SELECT kind, state, count(*)::int AS n,
      extract(epoch FROM now() - min(run_after) FILTER (WHERE state = 'queued' AND run_after <= now()))::int AS oldest_seconds
    FROM jobs WHERE state IN ('queued','running','dead') GROUP BY kind, state ORDER BY kind, state`;
}

export async function delayStats(hours = 24) {
  return db()<{ source_id: string; docs: number; ingest_p50: number | null; ingest_p95: number | null; publication_p50: number | null; publication_known: number; backfill: number }[]>`
    SELECT d.source_id, count(*)::int AS docs,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM d.ingested_at - coalesce(d.published_at, d.provider_indexed_at)))
        FILTER (WHERE coalesce(d.published_at, d.provider_indexed_at) > d.ingested_at - interval '48 hours' AND d.metadata->>'backfill' IS DISTINCT FROM 'true') AS ingest_p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM d.ingested_at - coalesce(d.published_at, d.provider_indexed_at)))
        FILTER (WHERE coalesce(d.published_at, d.provider_indexed_at) > d.ingested_at - interval '48 hours' AND d.metadata->>'backfill' IS DISTINCT FROM 'true') AS ingest_p95,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM d.provider_indexed_at - d.published_at))
        FILTER (WHERE d.provider_indexed_at IS NOT NULL AND d.published_at IS NOT NULL) AS publication_p50,
      count(*) FILTER (WHERE d.provider_indexed_at IS NOT NULL AND d.published_at IS NOT NULL)::int AS publication_known,
      count(*) FILTER (WHERE d.metadata->>'backfill' = 'true' OR coalesce(d.published_at, d.provider_indexed_at) <= d.ingested_at - interval '48 hours')::int AS backfill
    FROM source_documents d
    WHERE d.dataset = ${mode()} AND d.ingested_at > now() - make_interval(hours => ${hours})
    GROUP BY d.source_id ORDER BY d.source_id`;
}

export async function opsSnapshot() {
  const sql = db();
  const [w, q, delays, [counts], schedule] = await Promise.all([
    workers(),
    queueSummary(),
    delayStats(),
    sql<{ quarantined: number; dead_letters: number; ai_cost_24h: number; ai_calls_24h: number; enrich_applied_24h: number; enrich_skipped_24h: number }[]>`SELECT
      (SELECT count(*)::int FROM events WHERE dataset = ${mode()} AND publication_state = 'quarantined') AS quarantined,
      (SELECT count(*)::int FROM dead_letters d JOIN sources s ON s.id = d.source_id WHERE s.dataset = ${mode()} AND d.retried_at IS NULL)
        + (SELECT count(*)::int FROM dead_letters WHERE job_id IS NOT NULL AND retried_at IS NULL AND source_id NOT IN (SELECT id FROM sources)) AS dead_letters,
      (SELECT coalesce(sum(cost_usd), 0)::float FROM ai_usage WHERE created_at > now() - interval '24 hours') AS ai_cost_24h,
      (SELECT count(*)::int FROM ai_usage WHERE created_at > now() - interval '24 hours') AS ai_calls_24h,
      (SELECT count(*)::int FROM llm_enrichments WHERE status = 'applied' AND created_at > now() - interval '24 hours') AS enrich_applied_24h,
      (SELECT count(*)::int FROM llm_enrichments WHERE status = 'skipped' AND created_at > now() - interval '24 hours') AS enrich_skipped_24h`,
    sql<{ source_id: string; effective_interval_seconds: number | null; min_refresh_seconds: number; refresh_seconds: number; override_seconds: number | null; provider_min_interval_seconds: number | null; next_run_at: Date | null; mode: string; enabled: boolean }[]>`
      SELECT s.id AS source_id, h.effective_interval_seconds, p.min_refresh_seconds, p.refresh_seconds, st.interval_seconds AS override_seconds,
        h.provider_min_interval_seconds, h.next_run_at, p.mode, (s.enabled AND coalesce(st.enabled, true)) AS enabled
      FROM sources s JOIN source_policies p ON p.source_id = s.id LEFT JOIN source_health h ON h.source_id = s.id LEFT JOIN source_settings st ON st.source_id = s.id
      WHERE s.dataset = ${mode()} ORDER BY s.id`,
  ]);
  const quarantined = counts.quarantined
    ? await sql<{ id: string; title: string; validation_errors: string[]; updated_at: Date }[]>`
        SELECT id, title, validation_errors, updated_at FROM events WHERE dataset = ${mode()} AND publication_state = 'quarantined' ORDER BY updated_at DESC LIMIT 20`
    : [];
  const live = w.filter((x) => x.age_seconds <= WORKER_STALE_SECONDS);
  const serverless = Boolean(process.env.VERCEL);
  const [latestRun] = serverless
    ? await sql<{ finished_at: Date | null }[]>`SELECT max(finished_at) AS finished_at FROM ingestion_runs WHERE dataset = ${mode()} AND status IN ('ok','partial')`
    : [{ finished_at: null }];
  const serverlessHealthy = serverless && !!latestRun?.finished_at && Date.now() - latestRun.finished_at.getTime() < 24 * 3_600_000;
  return {
    workers: w,
    executionMode: (serverless && live.length === 0 ? "serverless_cron" : "worker") as "worker" | "serverless_cron",
    lastCronRunAt: latestRun?.finished_at ? latestRun.finished_at.toISOString() : null,
    workerOnline: live.length > 0 || serverlessHealthy,
    schedulerOnline: live.some((x) => x.is_scheduler) || serverlessHealthy,
    queue: q,
    delays,
    delivery: realtimeStats(),
    schedule,
    counts,
    quarantined,
  };
}
