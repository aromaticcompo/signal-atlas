// Durable Postgres-backed job queue.
// - enqueue() is idempotent per dedupe_key while a job is queued/running
// - lease() claims ready jobs with FOR UPDATE SKIP LOCKED and a lease timeout,
//   so several workers can share the queue and a crashed worker's jobs return
// - fail() retries with exponential backoff + jitter (or a provider-given
//   delay) and moves the job to `dead` + dead_letters after max_attempts
import type postgres from "postgres";

type Sql = postgres.Sql | postgres.TransactionSql;
export type JobKind = "poll" | "enrich" | "briefings" | "maintenance";

export interface Job {
  id: number;
  kind: JobKind;
  source_id: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

export async function enqueue(sql: Sql, kind: JobKind, opts: { sourceId?: string; payload?: Record<string, unknown>; dedupeKey?: string; runAfter?: Date; maxAttempts?: number; priority?: number; once?: boolean } = {}) {
  // once: the key may never run twice (e.g. "briefings:2026-11-29"), even after the first job finished.
  if (opts.once && opts.dedupeKey) {
    const [seen] = await sql`SELECT 1 FROM jobs WHERE dedupe_key = ${opts.dedupeKey} LIMIT 1`;
    if (seen) return null;
  }
  const rows = await sql<{ id: number }[]>`
    INSERT INTO jobs (kind, source_id, payload, dedupe_key, run_after, max_attempts, priority)
    VALUES (${kind}, ${opts.sourceId ?? null}, ${sql.json((opts.payload ?? {}) as never)}, ${opts.dedupeKey ?? null},
      ${opts.runAfter ?? new Date()}, ${opts.maxAttempts ?? 5}, ${opts.priority ?? 5})
    ON CONFLICT (dedupe_key) WHERE state IN ('queued','running') DO NOTHING
    RETURNING id`;
  return rows[0]?.id ?? null; // null = an identical job is already pending
}

export async function lease(sql: Sql, workerId: string, n = 1, leaseSeconds = 300): Promise<Job[]> {
  return sql<Job[]>`
    UPDATE jobs SET state = 'running', attempts = attempts + 1, locked_by = ${workerId},
      locked_until = now() + make_interval(secs => ${leaseSeconds}), started_at = now()
    WHERE id IN (
      SELECT id FROM jobs WHERE state = 'queued' AND run_after <= now()
      ORDER BY priority, run_after LIMIT ${n} FOR UPDATE SKIP LOCKED)
    RETURNING id, kind, source_id, payload, attempts, max_attempts`;
}

export async function complete(sql: Sql, id: number) {
  await sql`UPDATE jobs SET state = 'done', finished_at = now(), locked_by = NULL, locked_until = NULL, last_error = NULL WHERE id = ${id}`;
}

export function retryDelayMs(attempt: number, providerDelayMs?: number | null) {
  const base = Math.min(3_600_000, 30_000 * 2 ** Math.max(0, attempt - 1));
  const jittered = base / 2 + Math.random() * (base / 2);
  return Math.max(jittered, providerDelayMs ?? 0);
}

export async function fail(sql: Sql, job: Job, error: string, providerDelayMs?: number | null) {
  if (job.attempts >= job.max_attempts) {
    await sql`UPDATE jobs SET state = 'dead', finished_at = now(), locked_by = NULL, locked_until = NULL, last_error = ${error} WHERE id = ${job.id}`;
    await sql`INSERT INTO dead_letters (source_id, stage, payload, error, job_id)
      VALUES (${job.source_id ?? job.kind}, ${`job:${job.kind}`}, ${sql.json(job.payload as never)}, ${error}, ${job.id})`;
    return "dead" as const;
  }
  const delay = retryDelayMs(job.attempts, providerDelayMs);
  await sql`UPDATE jobs SET state = 'queued', run_after = ${new Date(Date.now() + delay)}, locked_by = NULL, locked_until = NULL, last_error = ${error} WHERE id = ${job.id}`;
  return "retry" as const;
}

/** Return expired leases (crashed/killed workers) to the queue. */
export async function reapExpiredLeases(sql: Sql) {
  const r = await sql`UPDATE jobs SET state = 'queued', locked_by = NULL, locked_until = NULL,
      last_error = coalesce(last_error, '') || ' [lease expired]'
    WHERE state = 'running' AND locked_until < now()`;
  return r.count;
}

/** Drop finished jobs older than N days (dead jobs are kept for inspection). */
export async function pruneJobs(sql: Sql, days = 7) {
  await sql`DELETE FROM jobs WHERE state = 'done' AND finished_at < now() - make_interval(days => ${days})`;
}

export async function queueDepth(sql: Sql) {
  return sql<{ kind: string; state: string; n: number; oldest_seconds: number | null }[]>`
    SELECT kind, state, count(*)::int AS n,
      extract(epoch FROM now() - min(run_after) FILTER (WHERE state = 'queued'))::int AS oldest_seconds
    FROM jobs WHERE state IN ('queued','running','dead') GROUP BY kind, state ORDER BY kind, state`;
}
