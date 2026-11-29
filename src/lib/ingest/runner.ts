// Runs one poll of one adapter: checkpointed fetch with an overlapping window,
// per-document transactional processing, dead letters, health, delay metrics.
import type postgres from "postgres";
import { knownSecretValues } from "@/lib/service/credentials";
import { needsEnrichment } from "@/lib/service/enrich-policy";
import { enqueue } from "@/lib/service/queue";
import { notifyWatchers, processDocument, upsertSourceRegistry, ValidationError, type TouchedEvent } from "./pipeline";
import { FetchError } from "./safe-fetch";
import type { SourceAdapter } from "./types";

type Sql = postgres.Sql;

const SECRET_ENV = ["ANTHROPIC_API_KEY", "SESSION_SECRET", "WORKER_TOKEN", "RELIEFWEB_APPNAME", "SMTP_URL", "DATABASE_URL", "CREDENTIALS_KEY", "METRICS_TOKEN"];

/** Remove secret values and credential-looking query params from log/error text. */
export function redact(s: string): string {
  let out = s;
  const values = [...SECRET_ENV.map((k) => process.env[k] ?? ""), ...knownSecretValues()].filter((v) => v.length >= 6);
  for (const v of values) out = out.split(v).join("[secret]");
  return out
    .replace(/([?&](appname|api[_-]?key|key|token|access_token|password)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, "[redacted-key]")
    .replace(/postgres(ql)?:\/\/[^@\s]+@/g, "postgres://[redacted]@");
}

export function log(level: "info" | "warn" | "error", msg: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg: redact(msg), ...JSON.parse(redact(JSON.stringify(fields))) });
  (level === "error" ? console.error : console.log)(line);
}

export interface RunSummary {
  sourceId: string;
  status: "ok" | "partial" | "failed" | "skipped";
  fetched: number;
  inserted: number;
  duplicates: number;
  eventsCreated: number;
  eventsUpdated: number;
  failed: number;
  notifications: number;
  enrichQueued: number;
  p50IngestDelaySeconds: number | null;
  p95IngestDelaySeconds: number | null;
  providerMinIntervalSeconds: number | null;
  retryAfterSeconds: number | null;
  error?: string;
}

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/** Overlap re-fetches a slice of the previous window to catch late-published or late-indexed items. */
export const OVERLAP_HOURS = 2;

export async function runSource(sql: Sql, adapter: SourceAdapter, opts: { now?: Date; lookbackHours?: number; signal?: AbortSignal; enrich?: boolean } = {}): Promise<RunSummary> {
  const now = opts.now ?? new Date();
  await upsertSourceRegistry(sql, [adapter]);
  const health = adapter.getHealth();
  const base: RunSummary = {
    sourceId: adapter.id, status: "skipped", fetched: 0, inserted: 0, duplicates: 0, eventsCreated: 0, eventsUpdated: 0, failed: 0,
    notifications: 0, enrichQueued: 0, p50IngestDelaySeconds: null, p95IngestDelaySeconds: null, providerMinIntervalSeconds: null, retryAfterSeconds: null,
  };
  if (!health.configured) {
    await sql`UPDATE source_health SET status = 'unconfigured', missing_config = ${health.missingConfig}, last_attempt_at = ${now} WHERE source_id = ${adapter.id}`;
    log("warn", "source not configured; skipping", { source: adapter.id, missing: health.missingConfig });
    return base;
  }

  const [h] = await sql<{ checkpoint: unknown; etag: string | null; last_modified: string | null; last_success_at: Date | null }[]>`
    SELECT checkpoint, etag, last_modified, last_success_at FROM source_health WHERE source_id = ${adapter.id}`;
  const [run] = await sql<{ id: number }[]>`INSERT INTO ingestion_runs (source_id, dataset) VALUES (${adapter.id}, ${adapter.dataset}) RETURNING id`;
  // Incremental window: from (last success - overlap) to now; first run uses the lookback.
  const fromMs = h?.last_success_at
    ? h.last_success_at.getTime() - OVERLAP_HOURS * 3_600_000
    : now.getTime() - (opts.lookbackHours ?? 24) * 3_600_000;
  const window = { from: new Date(fromMs), to: now };
  const isBackfill = !h?.last_success_at; // first run: historical catch-up, excluded from delay metrics
  const started = Date.now();
  const summary: RunSummary = { ...base, status: "ok" };
  const touched: TouchedEvent[] = [];
  const delays: number[] = [];

  try {
    const res = await adapter.fetchUpdates(h?.checkpoint ?? null, window, { now, etag: h?.etag, lastModified: h?.last_modified, signal: opts.signal });
    summary.fetched = res.records.length;
    summary.providerMinIntervalSeconds = res.providerMinIntervalSeconds ?? null;
    for (const raw of res.records) {
      let doc;
      try {
        doc = adapter.normalize(raw);
        if (!doc) throw new ValidationError("normalize() rejected record");
        if (isBackfill) doc.metadata = { ...(doc.metadata ?? {}), backfill: true };
      } catch (e) {
        summary.failed++;
        await sql`INSERT INTO dead_letters (source_id, run_id, stage, payload, error) VALUES (${adapter.id}, ${run.id}, 'normalize', ${sql.json(raw as never)}, ${redact(String(e))})`;
        continue;
      }
      try {
        const r = await sql.begin((tx) => processDocument(tx, adapter, doc!, now));
        if (r.outcome === "duplicate") summary.duplicates++;
        else {
          summary.inserted++;
          // ingestion delay: source publication (or provider index time) -> stored
          const ref = doc.publishedAt ?? doc.providerIndexedAt ?? null;
          if (ref && !isBackfill) delays.push(Math.max(0, Math.round((Date.now() - ref.getTime()) / 1000)));
          if (opts.enrich && r.outcome === "inserted") {
            const reasons = needsEnrichment(doc, r.meta);
            if (reasons.length && (await enqueue(sql, "enrich", { sourceId: adapter.id, payload: { documentId: r.documentId, reasons }, dedupeKey: `enrich:${r.documentId}`, maxAttempts: 3, priority: 7 }))) {
              summary.enrichQueued++;
            }
          }
        }
        for (const t of r.touchedEvents) {
          touched.push(t);
          if (t.created) summary.eventsCreated++;
          else summary.eventsUpdated++;
        }
      } catch (e) {
        summary.failed++;
        await sql`INSERT INTO dead_letters (source_id, run_id, stage, payload, error) VALUES (${adapter.id}, ${run.id}, 'process', ${sql.json({ externalId: raw.externalId, url: doc.url, title: doc.title } as never)}, ${redact(String(e))})`;
        log("error", "document failed", { source: adapter.id, externalId: raw.externalId, error: String(e) });
      }
    }
    summary.notifications = await notifyWatchers(sql, touched, now);
    if (summary.failed && summary.failed >= summary.fetched / 2) summary.status = "partial";
    await sql`UPDATE source_health SET status = ${summary.status === "ok" ? "ok" : "degraded"}, last_attempt_at = ${now}, last_success_at = ${now},
      last_error = ${summary.status === "ok" ? null : `${summary.failed} record(s) failed`}, consecutive_failures = 0, last_latency_ms = ${Date.now() - started},
      checkpoint = ${sql.json((res.nextCursor ?? null) as never)}, etag = ${res.etag ?? h?.etag ?? null}, last_modified = ${res.lastModified ?? h?.last_modified ?? null},
      provider_min_interval_seconds = ${summary.providerMinIntervalSeconds}
      WHERE source_id = ${adapter.id}`;
  } catch (e) {
    summary.status = "failed";
    summary.error = redact(e instanceof Error ? e.message : String(e));
    if (e instanceof FetchError && e.retryAfterMs) summary.retryAfterSeconds = Math.ceil(e.retryAfterMs / 1000);
    await sql`UPDATE source_health SET last_attempt_at = ${now}, last_error = ${summary.error}, last_latency_ms = ${Date.now() - started},
      consecutive_failures = consecutive_failures + 1,
      status = CASE WHEN consecutive_failures + 1 >= 3 THEN 'down' ELSE 'degraded' END
      WHERE source_id = ${adapter.id}`;
    log("error", "source run failed", { source: adapter.id, error: summary.error });
  }

  summary.p50IngestDelaySeconds = quantile(delays, 0.5);
  summary.p95IngestDelaySeconds = quantile(delays, 0.95);
  await sql`UPDATE ingestion_runs SET finished_at = now(), status = ${summary.status}, fetched = ${summary.fetched}, inserted = ${summary.inserted},
    duplicates = ${summary.duplicates}, events_created = ${summary.eventsCreated}, events_updated = ${summary.eventsUpdated}, failed = ${summary.failed},
    max_lag_seconds = ${delays.length ? Math.max(...delays) : null}, p50_ingest_delay_seconds = ${summary.p50IngestDelaySeconds},
    p95_ingest_delay_seconds = ${summary.p95IngestDelaySeconds}, error = ${summary.error ?? null} WHERE id = ${run.id}`;
  if (touched.length) await notifyChange(sql, adapter.dataset, "ingest");
  log("info", "source run finished", { ...summary });
  return summary;
}

/** Wake SSE handlers immediately on real Postgres (LISTEN/NOTIFY); they also poll as a fallback. */
export async function notifyChange(sql: Sql | postgres.TransactionSql, dataset: string, reason: string) {
  if (process.env.DB_PREPARE === "false") return; // embedded local DB: single session, SSE polls instead
  try {
    await sql`SELECT pg_notify('signalatlas_changes', ${JSON.stringify({ dataset, reason, at: new Date().toISOString() })})`;
  } catch {
    /* notification is an optimisation; polling still delivers */
  }
}
