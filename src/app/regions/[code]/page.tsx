"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ActivityChart } from "@/components/ActivityChart";
import { FeedRow } from "@/components/Feed";
import { fetchJson, useLive } from "@/components/live";
import { EmptyState, ErrorState, Panel, Skeleton, Time, btn, relativeTime } from "@/components/ui";
import type { ActivityIndexResult } from "@/lib/domain/activity-index";
import { countryName } from "@/lib/domain/geo";
import type { Category, EventSummary } from "@/lib/domain/types";

interface Overview {
  code: string; kind: "country" | "region"; name: string; region: string; periodDays: number;
  recent: EventSummary[]; timeline: { day: string; category: Category; n: number }[];
  actors: { name: string; actor_type: string; n: number }[];
  index: ActivityIndexResult;
  coverage: { documents: number; publishers: number; sources: string[]; lastDocumentAt: string | null };
}

function IndexCard({ index }: { index: ActivityIndexResult }) {
  return (
    <Panel title={<span>Activity index <span className="ml-1 rounded border border-warn/50 px-1 text-[10px] font-semibold uppercase text-warn">experimental</span></span>}>
      {index.status === "insufficient_data" ? (
        <div>
          <p className="text-2xl font-semibold text-muted">Insufficient data</p>
          <p className="mt-1 text-xs text-muted">{index.reason}</p>
        </div>
      ) : (
        <div>
          <p className="flex items-baseline gap-2"><span className="font-mono text-4xl font-semibold tabular-nums">{index.score}</span><span className="text-sm text-muted">/ 100</span></p>
          <p className="mt-0.5 text-xs text-muted">Reported activity, last {index.windowDays} days vs. preceding {index.baselineDays}-day baseline.</p>
          <ul className="mt-3 space-y-2" aria-label="Index components">
            {index.components.map((c) => (
              <li key={c.key}>
                <div className="flex justify-between text-xs"><span>{c.label} <span className="text-faint">(weight {c.weight})</span></span><span className="font-mono text-fg">+{c.points}</span></div>
                <div className="mt-1 h-1.5 rounded bg-panel-2" aria-hidden><div className="h-1.5 rounded bg-[#3987e5]" style={{ width: `${(c.points / (c.weight * 100)) * 100}%` }} /></div>
                <p className="mt-0.5 text-[11px] text-faint">{c.explanation}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 border-t border-line pt-2 text-[11px] text-faint">
        Method {index.version} · calculated <Time iso={index.calculatedAt} /> · {index.coverage.windowEvents} window / {index.coverage.baselineEvents} baseline events, {index.coverage.documents} documents.
        A descriptive measure of reporting, not a probability of conflict or escalation. Full method: <span className="font-mono">docs/activity-index.md</span>.
      </p>
    </Panel>
  );
}

export default function RegionPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const { version } = useLive();
  const [period, setPeriod] = useState(30);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [watching, setWatching] = useState<boolean | null>(null);

  useEffect(() => {
    setError(null);
    fetchJson<Overview>(`/api/regions/${code}?period=${period}`).then(setData).catch((e) => setError((e as Error).message));
  }, [code, period, version]);
  useEffect(() => {
    if (!data) return;
    fetchJson<{ items: { kind: string; value: string }[] }>("/api/watchlist")
      .then((r) => setWatching(r.items.some((i) => i.kind === data.kind && i.value === (data.kind === "country" ? data.code : data.name))))
      .catch(() => {});
  }, [data]);

  if (error) return <div className="p-4"><ErrorState message={error} /></div>;
  if (!data) return <Skeleton lines={8} />;
  const stale = !data.coverage.lastDocumentAt || Date.now() - Date.parse(data.coverage.lastDocumentAt) > 2 * 86_400_000;

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-4 p-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs text-faint"><Link href="/" className="text-accent hover:underline">Dashboard</Link> / {data.kind === "country" ? data.region : "Region"}</p>
            <h1 className="text-2xl font-semibold">{data.name}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className={btn} disabled={watching === null} onClick={async () => {
              if (watching) { router.push("/watchlist"); return; }
              await fetchJson("/api/watchlist", { method: "POST", body: JSON.stringify({ kind: data.kind, value: data.kind === "country" ? data.code : data.name }) });
              setWatching(true);
            }}>{watching ? "✓ Following — manage" : `+ Follow ${data.name}`}</button>
            <Link className={btn} href={data.kind === "country" ? `/?country=${data.code}&window=7d` : `/?region=${encodeURIComponent(data.name)}&window=7d`}>Open on map</Link>
            <Link className={btn} href={`/analyst?q=${encodeURIComponent(`What changed in ${data.name} over the last 24 hours?`)}`}>Ask the analyst</Link>
          </div>
        </header>

        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <Panel title="Activity over time" actions={
            <div className="flex gap-1" role="group" aria-label="Period">
              {[7, 30, 90].map((p) => <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)} className={`rounded px-2 py-0.5 font-mono text-xs ${period === p ? "bg-panel-2 text-fg" : "text-muted"}`}>{p}d</button>)}
            </div>}>
            {data.timeline.length ? <ActivityChart rows={data.timeline} days={period} /> : <EmptyState title="No events in this period">This may reflect limited source coverage rather than an absence of activity.</EmptyState>}
          </Panel>
          <IndexCard index={data.index} />
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <Panel title={`Recent events (${data.recent.length})`} className="overflow-hidden">
            {data.recent.length ? (
              <ul className="-m-4">{data.recent.map((e) => <FeedRow key={e.id} e={e} selected={false} onSelect={() => router.push(`/?${data.kind === "country" ? `country=${data.code}` : `region=${encodeURIComponent(data.name)}`}&window=30d&event=${e.id}`)} />)}</ul>
            ) : <EmptyState title="No recent events" />}
          </Panel>
          <div className="space-y-4">
            <Panel title="Data coverage & freshness">
              <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-xs">
                <dt className="text-muted">Documents ({period}d)</dt><dd className="font-mono">{data.coverage.documents}</dd>
                <dt className="text-muted">Distinct publishers</dt><dd className="font-mono">{data.coverage.publishers}</dd>
                <dt className="text-muted">Providers</dt><dd className="font-mono">{data.coverage.sources.join(", ") || "—"}</dd>
                <dt className="text-muted">Latest report</dt><dd className="font-mono">{relativeTime(data.coverage.lastDocumentAt)}</dd>
              </dl>
              {stale && <p className="mt-2 rounded border border-warn/40 bg-warn/10 px-2 py-1 text-xs">No reports in the last 48 hours — coverage may be thin or providers may be lagging.</p>}
              {data.coverage.publishers < 3 && <p className="mt-2 text-xs text-warn">Fewer than 3 publishers: treat trends with caution.</p>}
            </Panel>
            <Panel title="Actors named in reporting">
              {data.actors.length ? (
                <ul className="space-y-1 text-sm">{data.actors.map((a) => <li key={a.name} className="flex justify-between gap-2"><span className="text-muted">{a.name}</span><span className="font-mono text-xs text-faint">{a.n}</span></li>)}</ul>
              ) : <p className="text-xs text-muted">No actors extracted for this period.</p>}
            </Panel>
            <Panel title="Background context">
              <p className="text-xs text-muted">
                {data.kind === "country" ? `${countryName(data.code)} · ${data.region}. ` : ""}
                Curated background profiles are not bundled. Connect a reference source (for example, an encyclopedic or institutional country-profile API) to show history and context here.
              </p>
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}
