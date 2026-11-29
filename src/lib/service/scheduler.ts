// Scheduler: decides WHEN work happens; workers do it. State is in Postgres
// (source_health.next_run_at, jobs), so restarts lose nothing.
import type postgres from "postgres";
import type { SourceAdapter } from "@/lib/ingest/types";
import { enqueue } from "./queue";
import { effectiveIntervalSeconds, jitter, nextRunDelaySeconds } from "./schedule-policy";

type Sql = postgres.Sql;

export async function sourceSettings(sql: Sql, id: string) {
  const [s] = await sql<{ enabled: boolean; interval_seconds: number | null }[]>`SELECT enabled, interval_seconds FROM source_settings WHERE source_id = ${id}`;
  return s ?? { enabled: true, interval_seconds: null };
}

export async function effectiveInterval(sql: Sql, a: SourceAdapter) {
  const p = a.getUsagePolicy();
  const s = await sourceSettings(sql, a.id);
  const [h] = await sql<{ provider_min_interval_seconds: number | null }[]>`SELECT provider_min_interval_seconds FROM source_health WHERE source_id = ${a.id}`;
  return {
    enabled: s.enabled,
    seconds: effectiveIntervalSeconds({ defaultSeconds: p.refreshSeconds, minSeconds: p.minRefreshSeconds, overrideSeconds: s.interval_seconds, providerMinSeconds: h?.provider_min_interval_seconds }),
  };
}

/** Enqueue polls that are due. Returns number of jobs enqueued. */
export async function scheduleDue(sql: Sql, adapters: SourceAdapter[], dataset: string, now = new Date()) {
  let n = 0;
  for (const a of adapters) {
    if (a.getUsagePolicy().mode !== "poll") continue;
    const { enabled, seconds } = await effectiveInterval(sql, a);
    const [h] = await sql<{ next_run_at: Date | null; status: string }[]>`SELECT next_run_at, status FROM source_health WHERE source_id = ${a.id}`;
    if (!enabled) {
      await sql`UPDATE source_health SET status = 'disabled', effective_interval_seconds = ${seconds} WHERE source_id = ${a.id} AND status <> 'disabled'`;
      continue;
    }
    await sql`UPDATE source_health SET effective_interval_seconds = ${seconds},
      status = CASE WHEN status = 'disabled' THEN 'unknown' ELSE status END WHERE source_id = ${a.id}`;
    if (h?.next_run_at && h.next_run_at > now) continue;
    const id = await enqueue(sql, "poll", { sourceId: a.id, dedupeKey: `poll:${a.id}`, maxAttempts: 1, priority: 3 });
    if (id) {
      n++;
      // provisional; the poll handler sets the real next run (with backoff) when it finishes
      await sql`UPDATE source_health SET next_run_at = ${new Date(now.getTime() + seconds * 1000)} WHERE source_id = ${a.id}`;
    }
  }
  const day = now.toISOString().slice(0, 10);
  if (await enqueue(sql, "briefings", { payload: { dataset }, dedupeKey: `briefings:${dataset}:${day}`, priority: 8, once: true })) n++;
  const slot = Math.floor(now.getTime() / 600_000);
  if (await enqueue(sql, "maintenance", { dedupeKey: `maintenance:${slot}`, priority: 9, maxAttempts: 1, once: true })) n++;
  return n;
}

/** After a poll: next run = interval, or exponential backoff after failures / provider Retry-After. */
export async function scheduleAfterPoll(sql: Sql, a: SourceAdapter, retryAfterSeconds: number | null) {
  const { seconds } = await effectiveInterval(sql, a);
  const [h] = await sql<{ consecutive_failures: number }[]>`SELECT consecutive_failures FROM source_health WHERE source_id = ${a.id}`;
  const delay = jitter(nextRunDelaySeconds(seconds, h?.consecutive_failures ?? 0, retryAfterSeconds));
  const next = new Date(Date.now() + delay * 1000);
  await sql`UPDATE source_health SET next_run_at = ${next}, effective_interval_seconds = ${seconds} WHERE source_id = ${a.id}`;
  return next;
}

/** Single active scheduler per database (session advisory lock on a reserved connection). */
export async function acquireSchedulerLock(sql: Sql) {
  const conn = await sql.reserve();
  const [r] = await conn<{ ok: boolean }[]>`SELECT pg_try_advisory_lock(727001) AS ok`;
  if (!r.ok) conn.release();
  return r.ok ? conn : null;
}

/** Sources removed from the registry keep their documents (provenance) but are disabled. */
export async function retireUnregistered(sql: Sql, registeredIds: string[]) {
  const r = await sql`UPDATE sources SET enabled = false WHERE id <> ALL(${registeredIds}) AND enabled`;
  await sql`UPDATE source_health SET status = 'disabled', missing_config = ${["removed from source registry"]}, next_run_at = NULL
    WHERE source_id <> ALL(${registeredIds}) AND status <> 'disabled'`;
  return r.count;
}
