"use client";
import Link from "next/link";
import { useLive } from "./live";
import { Panel, Time, relativeTime } from "./ui";

export interface Ops {
  workers: { worker_id: string; host: string; pid: number; started_at: string; last_beat_at: string; is_scheduler: boolean; current_job: string | null; age_seconds: number }[];
  executionMode?: "worker" | "serverless_cron";
  lastCronRunAt?: string | null;
  workerOnline: boolean;
  schedulerOnline: boolean;
  queue: { kind: string; state: string; n: number; oldest_seconds: number | null }[];
  delays: { source_id: string; docs: number; ingest_p50: number | null; ingest_p95: number | null; publication_p50: number | null; publication_known: number; backfill: number }[];
  delivery: { clients: number; mode: string; pushLagP50: number | null; pushLagP95: number | null; samples: number };
  schedule: { source_id: string; effective_interval_seconds: number | null; min_refresh_seconds: number; refresh_seconds: number; override_seconds: number | null; provider_min_interval_seconds: number | null; next_run_at: string | null; mode: string; enabled: boolean }[];
  counts: { quarantined: number; dead_letters: number; ai_cost_24h: number; ai_calls_24h: number; enrich_applied_24h: number; enrich_skipped_24h: number };
  quarantined: { id: string; title: string; validation_errors: string[]; updated_at: string }[];
}

const dur = (s: number | null | undefined) => {
  if (s === null || s === undefined) return "unknown";
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${(s / 3600).toFixed(1)} h`;
  return `${Math.round(s / 86400)} d`;
};

export function OpsPanels({ ops }: { ops: Ops }) {
  const { lastDelivery } = useLive();
  const clientDelay = lastDelivery?.storedAt ? (Date.parse(lastDelivery.receivedAt) - Date.parse(lastDelivery.storedAt)) / 1000 : null;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel
        title="Workers & scheduler"
        actions={
          <span className={`text-xs ${ops.workerOnline ? "text-ok" : "text-bad"}`}>
            {ops.executionMode === "serverless_cron"
              ? ops.workerOnline
                ? "● serverless cron"
                : "✕ cron stale"
              : ops.workerOnline
                ? "● online"
                : "✕ offline"}
          </span>
        }
      >
        {ops.workers.length === 0 ? (
          ops.executionMode === "serverless_cron" ? (
            <div className="space-y-1 text-xs text-muted">
              <p>
                Running in <span className="font-mono text-fg">Vercel serverless cron</span> mode (scheduled daily at <span className="font-mono text-fg">00:00 UTC</span> via <code className="font-mono text-fg">/api/cron/ingest</code>). No persistent background worker heartbeat is used.
              </p>
              <p className="text-faint">
                Last completed ingestion run: {ops.lastCronRunAt ? <><Time iso={ops.lastCronRunAt} /> ({relativeTime(ops.lastCronRunAt)})</> : "none recorded yet"}.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted">No worker has reported a heartbeat. Collection only happens while a worker process runs: start one with <code className="font-mono text-fg">npm run worker</code> on a long-running host (see docs/operations.md).</p>
          )
        ) : (
          <ul className="space-y-1.5 text-xs">
            {ops.workers.map((w) => (
              <li key={w.worker_id} className="flex flex-wrap items-center gap-x-2">
                <span className={w.age_seconds <= 90 ? "text-ok" : "text-bad"}>{w.age_seconds <= 90 ? "●" : "✕"}</span>
                <span className="font-mono">{w.worker_id}</span>
                {w.is_scheduler && <span className="rounded border border-accent/40 px-1 text-[10px] text-accent">scheduler</span>}
                <span className="text-faint">heartbeat {relativeTime(w.last_beat_at)} · up since <Time iso={w.started_at} /> {w.current_job ? `· running ${w.current_job}` : "· idle"}</span>
              </li>
            ))}
          </ul>
        )}
        {ops.workerOnline && !ops.schedulerOnline && <p className="mt-2 text-xs text-warn">Workers are online but none holds the scheduler lock; polls will not be scheduled.</p>}
      </Panel>

      <Panel title="Job queue">
        {ops.queue.length === 0 ? <p className="text-sm text-muted">Queue empty.</p> : (
          <table className="w-full text-left text-xs">
            <thead className="text-faint"><tr><th className="py-1 font-medium">Kind</th><th className="font-medium">State</th><th className="font-medium">Jobs</th><th className="font-medium">Oldest ready</th></tr></thead>
            <tbody className="font-mono">
              {ops.queue.map((q) => (
                <tr key={q.kind + q.state} className="border-t border-line/60">
                  <td className="py-1">{q.kind}</td>
                  <td className={q.state === "dead" ? "text-bad" : q.state === "running" ? "text-accent" : ""}>{q.state}</td>
                  <td>{q.n}</td>
                  <td>{q.state === "queued" ? dur(q.oldest_seconds) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-[11px] text-faint">Dead jobs are kept for inspection and also recorded as dead letters ({ops.counts.dead_letters} unretried).</p>
      </Panel>

      <Panel title="Delays (measured, last 24 h)" className="lg:col-span-2">
        <div className="mb-3 grid gap-2 text-xs sm:grid-cols-3">
          <div className="rounded border border-line p-2"><p className="font-semibold text-fg">1 · Source publication delay</p><p className="text-muted">Publisher posts → provider indexes it. Known only when a provider exposes both times; otherwise reported as unknown.</p></div>
          <div className="rounded border border-line p-2"><p className="font-semibold text-fg">2 · Ingestion delay</p><p className="text-muted">Published (or indexed) → stored by SignalAtlas. Includes waiting for the next scheduled poll; polling is not instantaneous.</p></div>
          <div className="rounded border border-line p-2"><p className="font-semibold text-fg">3 · Dashboard delivery delay</p><p className="text-muted">Stored → pushed over SSE to open dashboards (server-measured), then the browser refetches.</p></div>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="text-faint"><tr><th className="py-1 font-medium">Source</th><th className="font-medium">Docs</th><th className="font-medium">1 · Publication (p50)</th><th className="font-medium">2 · Ingestion p50 / p95</th><th className="font-medium">Backfill excluded</th></tr></thead>
          <tbody className="font-mono">
            {ops.delays.map((d) => (
              <tr key={d.source_id} className="border-t border-line/60">
                <td className="py-1">{d.source_id}</td><td>{d.docs}</td>
                <td>{d.publication_known ? `${dur(d.publication_p50)} (${d.publication_known} docs)` : "unknown"}</td>
                <td>{dur(d.ingest_p50)} / {dur(d.ingest_p95)}</td>
                <td>{d.backfill}</td>
              </tr>
            ))}
            {!ops.delays.length && <tr><td colSpan={5} className="py-2 text-muted">No documents stored in the last 24 h.</td></tr>}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">
          3 · Delivery: server push lag p50 {dur(ops.delivery.pushLagP50)} / p95 {dur(ops.delivery.pushLagP95)} over {ops.delivery.samples} pushes ·
          transport <span className="font-mono">{ops.delivery.mode === "notify" ? "LISTEN/NOTIFY + 15 s check" : "5 s database check"}</span> · {ops.delivery.clients} connected dashboard(s).
          {clientDelay !== null && <> This browser received the last update ≈{dur(clientDelay)} after storage (approximate: device clock may differ).</>}
        </p>
      </Panel>

      <Panel title="Polling schedule" className="lg:col-span-2">
        <table className="w-full text-left text-xs">
          <thead className="text-faint"><tr><th className="py-1 font-medium">Source</th><th className="font-medium">Mode</th><th className="font-medium">Effective</th><th className="font-medium">Default</th><th className="font-medium">Provider floor</th><th className="font-medium">Provider-signalled</th><th className="font-medium">Override</th><th className="font-medium">Next poll</th></tr></thead>
          <tbody className="font-mono">
            {ops.schedule.map((s) => (
              <tr key={s.source_id} className={`border-t border-line/60 ${s.enabled ? "" : "text-faint"}`}>
                <td className="py-1">{s.source_id}</td><td>{s.enabled ? (ops.executionMode === "serverless_cron" ? "cron" : s.mode) : "disabled"}</td>
                <td className="text-fg">{s.effective_interval_seconds ? dur(s.effective_interval_seconds) : ops.executionMode === "serverless_cron" && s.enabled ? "24 h (cron)" : "unknown"}</td><td>{dur(s.refresh_seconds)}</td><td>{dur(s.min_refresh_seconds)}</td>
                <td>{s.provider_min_interval_seconds ? dur(s.provider_min_interval_seconds) : "—"}</td><td>{s.override_seconds ? dur(s.override_seconds) : "—"}</td>
                <td>{s.enabled ? (s.next_run_at ? <Time iso={s.next_run_at} /> : ops.executionMode === "serverless_cron" ? "00:00 UTC daily" : "—") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-faint">Effective = max(override or default, provider floor, provider-signalled minimum such as RSS &lt;ttl&gt;, Cache-Control or Retry-After). Failures back off exponentially up to 6 h. Change with <code className="font-mono">npm run sources -- set-interval &lt;id&gt; &lt;seconds&gt;</code>.</p>
      </Panel>

      <Panel title={`Publication gate · ${ops.counts.quarantined} quarantined`}>
        {ops.quarantined.length === 0 ? <p className="text-sm text-muted">All events passed schema validation.</p> : (
          <ul className="space-y-1.5 text-xs">
            {ops.quarantined.map((q) => <li key={q.id}><span className="text-fg">{q.title}</span><br /><span className="font-mono text-bad">{q.validation_errors.join("; ")}</span></li>)}
          </ul>
        )}
        <p className="mt-2 text-[11px] text-faint">Quarantined events are stored but hidden from dashboards, alerts, exports, briefings and the analyst until they pass.</p>
      </Panel>

      <Panel title="LLM usage (24 h)">
        <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-xs">
          <dt className="text-muted">Calls</dt><dd className="font-mono">{ops.counts.ai_calls_24h}</dd>
          <dt className="text-muted">Cost</dt><dd className="font-mono">${ops.counts.ai_cost_24h.toFixed(4)}</dd>
          <dt className="text-muted">Enrichments applied</dt><dd className="font-mono">{ops.counts.enrich_applied_24h}</dd>
          <dt className="text-muted">Enrichments skipped (no key / budget / unchanged)</dt><dd className="font-mono">{ops.counts.enrich_skipped_24h}</dd>
        </dl>
        <p className="mt-2 text-[11px] text-faint">The model is used only for translation, unclassified items, missing locations and headline-only summaries. Collection itself is deterministic. <Link className="text-accent hover:underline" href="/api/metrics">Prometheus metrics</Link></p>
      </Panel>
    </div>
  );
}
