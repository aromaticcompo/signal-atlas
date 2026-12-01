import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { handler, rateLimit } from "@/lib/server/api";
import { opsSnapshot } from "@/lib/server/ops";
import { mode, sourceHealth } from "@/lib/server/queries";

export const GET = handler(async (req: Request) => {
  rateLimit(req, "source-health", 60);
  const sql = db();
  const runs = await sql`SELECT source_id, started_at, finished_at,
      CASE WHEN status = 'running' AND finished_at IS NULL AND started_at < now() - interval '15 minutes' THEN 'interrupted' ELSE status END AS status,
      fetched, inserted, duplicates, events_created, events_updated, failed, max_lag_seconds,
      p50_ingest_delay_seconds, p95_ingest_delay_seconds, error
    FROM ingestion_runs WHERE dataset = ${mode()} ORDER BY started_at DESC LIMIT 25`;
  const [metrics] = await sql`SELECT
      (SELECT count(*)::int FROM dead_letters d JOIN sources s ON s.id = d.source_id WHERE s.dataset = ${mode()} AND d.retried_at IS NULL) AS dead_letters,
      (SELECT coalesce(sum(duplicates), 0)::int FROM ingestion_runs WHERE dataset = ${mode()} AND started_at > now() - interval '24 hours') AS duplicates_24h,
      (SELECT coalesce(sum(fetched), 0)::int FROM ingestion_runs WHERE dataset = ${mode()} AND started_at > now() - interval '24 hours') AS fetched_24h,
      (SELECT max(max_lag_seconds) FROM ingestion_runs WHERE dataset = ${mode()} AND started_at > now() - interval '24 hours') AS max_lag_24h,
      (SELECT coalesce(sum(cost_usd), 0)::float FROM ai_usage WHERE created_at > now() - interval '24 hours') AS ai_cost_24h,
      (SELECT count(*)::int FROM ai_usage WHERE created_at > now() - interval '24 hours') AS ai_calls_24h`;
  return NextResponse.json({ sources: await sourceHealth(), runs, metrics, ops: await opsSnapshot() });
});
