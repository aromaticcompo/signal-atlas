"use client";
import { useEffect, useState } from "react";
import { fetchJson, useLive } from "@/components/live";
import { OpsPanels, type Ops } from "@/components/OpsPanels";
import { ErrorState, Panel, Skeleton, Time, relativeTime } from "@/components/ui";
import type { SourceHealth } from "@/lib/domain/types";

interface Run { source_id: string; started_at: string; finished_at: string | null; status: string; fetched: number; inserted: number; duplicates: number; events_created: number; events_updated: number; failed: number; max_lag_seconds: number | null; error: string | null }
interface Metrics { dead_letters: number; duplicates_24h: number; fetched_24h: number; max_lag_24h: number | null; ai_cost_24h: number; ai_calls_24h: number }

const STATUS_STYLE: Record<string, string> = { ok: "text-ok", degraded: "text-warn", down: "text-bad", unconfigured: "text-muted", disabled: "text-muted", unknown: "text-muted" };
const STATUS_ICON: Record<string, string> = { ok: "●", degraded: "▲", down: "✕", unconfigured: "○", disabled: "○", unknown: "?" };

export default function SourcesPage() {
  const { version } = useLive();
  const [data, setData] = useState<{ sources: SourceHealth[]; runs: Run[]; metrics: Metrics; ops: Ops } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { fetchJson<typeof data>("/api/source-health").then(setData).catch((e) => setError(e.message)); }, [version]);

  if (error) return <div className="p-4"><ErrorState message={error} /></div>;
  if (!data) return <Skeleton lines={8} />;
  const m = data.metrics;
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-4 p-4">
        <h1 className="text-xl font-semibold">Sources & ingestion operations</h1>
        <OpsPanels ops={data.ops} />
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ["Fetched (24h)", m.fetched_24h], ["Duplicates (24h)", m.duplicates_24h],
            ["Duplicate rate", m.fetched_24h ? `${Math.round((m.duplicates_24h / m.fetched_24h) * 100)}%` : "—"],
            ["Max provider lag", m.max_lag_24h ? `${Math.round(m.max_lag_24h / 60)} min` : "—"],
            ["Dead letters", m.dead_letters], ["AI cost (24h)", `$${m.ai_cost_24h.toFixed(3)} · ${m.ai_calls_24h} calls`],
          ].map(([k, v]) => (
            <div key={k as string} className="rounded-lg border border-line bg-panel px-3 py-2">
              <dt className="text-[11px] text-faint">{k}</dt><dd className="mt-0.5 font-mono text-lg">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="grid gap-4 lg:grid-cols-2">
          {data.sources.map((s) => (
            <Panel key={s.id} title={s.name} actions={
              <span className={`font-mono text-xs ${STATUS_STYLE[s.stale && s.status === "ok" ? "degraded" : s.status]}`}>
                {STATUS_ICON[s.stale && s.status === "ok" ? "degraded" : s.status]} {s.stale && s.status !== "unconfigured" ? `${s.status} · stale` : s.status}
              </span>}>
              {s.missingConfig.length > 0 && (
                <p className="mb-2 rounded border border-line bg-bg/40 px-2 py-1.5 text-xs">Disabled until configured: <span className="font-mono text-warn">{s.missingConfig.join(", ")}</span></p>
              )}
              <dl className="grid grid-cols-[9rem_1fr] gap-y-1 text-xs">
                <dt className="text-faint">Last success</dt><dd>{s.lastSuccessAt ? <><Time iso={s.lastSuccessAt} /> ({relativeTime(s.lastSuccessAt)})</> : "never"}</dd>
                <dt className="text-faint">Last attempt</dt><dd><Time iso={s.lastAttemptAt} /></dd>
                <dt className="text-faint">Consecutive failures</dt><dd className="font-mono">{s.consecutiveFailures}</dd>
                {s.lastError && <><dt className="text-faint">Last error</dt><dd className="break-words font-mono text-bad">{s.lastError}</dd></>}
                {s.policy && <>
                  <dt className="text-faint">Documentation</dt><dd className="break-all">{s.policy.documentationUrl.startsWith("http") ? <a className="text-accent hover:underline" href={s.policy.documentationUrl} target="_blank" rel="noopener noreferrer">{s.policy.documentationUrl}</a> : s.policy.documentationUrl}</dd>
                  <dt className="text-faint">Authentication</dt><dd>{s.policy.authRequired}</dd>
                  <dt className="text-faint">Allowed uses</dt><dd>{s.policy.allowedUses}</dd>
                  <dt className="text-faint">Redistribution</dt><dd>{s.policy.redistribution}</dd>
                  <dt className="text-faint">Attribution</dt><dd>{s.policy.attribution}</dd>
                  <dt className="text-faint">Rate limit</dt><dd>{s.policy.rateLimit}</dd>
                  <dt className="text-faint">Refresh</dt><dd>every {Math.round(s.policy.refreshSeconds / 60)} min</dd>
                  <dt className="text-faint">Expected delay</dt><dd>{s.policy.expectedDelay}</dd>
                  <dt className="text-faint">Retention</dt><dd>{s.policy.retention} {s.policy.storeRawContent ? "(raw content stored)" : "(no raw content stored)"}</dd>
                  <dt className="text-faint">Export</dt><dd>{s.policy.exportAllowed ? "permitted with attribution" : "titles withheld from exports"}</dd>
                </>}
              </dl>
            </Panel>
          ))}
        </div>
        <Panel title="Recent ingestion runs">
          <div className="-m-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-faint"><tr>{["Source", "Started", "Status", "Fetched", "New", "Dupes", "Events +/~", "Failed", "Max lag", "Error"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody className="font-mono">
                {data.runs.map((r, i) => (
                  <tr key={i} className="border-t border-line/60">
                    <td className="px-3 py-1.5">{r.source_id}</td><td className="px-3"><Time iso={r.started_at} /></td>
                    <td className={`px-3 ${STATUS_STYLE[r.status === "failed" ? "down" : r.status === "partial" ? "degraded" : r.status === "ok" ? "ok" : "unknown"]}`}>{r.status}</td>
                    <td className="px-3">{r.fetched}</td><td className="px-3">{r.inserted}</td><td className="px-3">{r.duplicates}</td>
                    <td className="px-3">{r.events_created}/{r.events_updated}</td><td className="px-3">{r.failed}</td>
                    <td className="px-3">{r.max_lag_seconds ? `${Math.round(r.max_lag_seconds / 60)}m` : "—"}</td>
                    <td className="max-w-xs truncate px-3 text-bad" title={r.error ?? ""}>{r.error ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}
