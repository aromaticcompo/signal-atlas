"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchJson, useLive } from "@/components/live";
import { EmptyState, ErrorState, Skeleton, Tag, Time, btn, btnPrimary } from "@/components/ui";
import { REGIONS } from "@/lib/domain/geo";
import type { BriefingContent } from "@/lib/server/briefings-core";

interface Item { id: string; scope: string; scope_value: string | null; period_start: string; period_end: string; generated_at: string; generator: string; title: string; overview: string }
interface Full { revisedSince: { id: string; title: string; change: string; reason: string }[]; id: string; content: BriefingContent; generatedAt: string; generator: string; snapshotHash: string; reproducible: boolean; evidenceCount: number; periodStart: string; periodEnd: string }

export default function BriefingsPage() {
  const { version, status } = useLive();
  const [items, setItems] = useState<Item[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [full, setFull] = useState<Full | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState("global");
  const [busy, setBusy] = useState(false);

  const load = () => fetchJson<{ items: Item[] }>("/api/briefings").then((r) => { setItems(r.items); setSelected((s) => s ?? r.items[0]?.id ?? null); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [version]);
  useEffect(() => {
    if (!selected) return;
    setFull(null);
    fetchJson<Full>(`/api/briefings/${selected}`).then(setFull).catch((e) => setError(e.message));
  }, [selected]);

  const generate = async () => {
    setBusy(true);
    try {
      const body = scope === "global" ? { scope: "global" } : { scope: "region", value: scope };
      const r = await fetchJson<{ id: string }>("/api/briefings", { method: "POST", body: JSON.stringify(body) });
      await load();
      setSelected(r.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="scroll-thin max-h-64 shrink-0 overflow-y-auto border-b border-line bg-panel md:max-h-none md:w-80 md:border-b-0 md:border-r" aria-label="Briefings">
        <div className="space-y-2 border-b border-line p-3">
          <label htmlFor="b-scope" className="text-xs text-muted">Generate a briefing for the last 24 hours</label>
          <div className="flex gap-1">
            <select id="b-scope" value={scope} onChange={(e) => setScope(e.target.value)} className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1.5 text-sm">
              <option value="global">Global</option>
              {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <button className={btnPrimary} onClick={generate} disabled={busy}>{busy ? "…" : "Generate"}</button>
          </div>
          <p className="text-[11px] text-faint">Daily global and regional briefings are generated automatically by the worker at 00:00 UTC.</p>
        </div>
        {!items ? <Skeleton /> : items.length === 0 ? <EmptyState title="No briefings yet">Run the worker or generate one above.</EmptyState> : (
          <ul>
            {items.map((b) => (
              <li key={b.id}>
                <button onClick={() => setSelected(b.id)} className={`w-full border-b border-line/60 px-3 py-2 text-left ${selected === b.id ? "bg-panel-2" : "hover:bg-panel-2/50"}`}>
                  <p className="text-sm font-medium">{b.title}</p>
                  <p className="text-[11px] text-faint">Period ending <Time iso={b.period_end} /></p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {error && <ErrorState message={error} />}
        {!full ? (selected ? <Skeleton lines={10} /> : null) : (
          <article className="mx-auto max-w-3xl space-y-5 p-5">
            <header>
              <div className="flex flex-wrap gap-1.5">
                {status?.mode === "demo" && <Tag tone="demo">synthetic demo data</Tag>}
                <Tag>{full.generator}</Tag>
                <Tag tone={full.reproducible ? "accent" : "warn"}>{full.reproducible ? "✓ reproducible from stored snapshot" : "snapshot mismatch"}</Tag>
              </div>
              <h1 className="mt-2 text-2xl font-semibold">{full.content.title}</h1>
              <p className="mt-1 font-mono text-xs text-muted">Reporting period: {full.content.periodLabel}</p>
              <p className="font-mono text-xs text-faint">Generated <Time iso={full.generatedAt} /> · {full.evidenceCount} {full.evidenceCount === 1 ? "event" : "events"} in evidence snapshot · sha256 {full.snapshotHash.slice(0, 12)}…</p>
            </header>
            {full.revisedSince.length > 0 && (
              <div role="status" className="rounded-md border border-warn/40 bg-warn/10 p-3 text-sm">
                <p className="font-semibold text-warn">{full.revisedSince.length} event(s) in this briefing changed after it was generated</p>
                <p className="text-xs text-muted">The briefing text is a fixed snapshot; current status is below.</p>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {full.revisedSince.map((r) => <li key={r.id}><Link href={`/?event=${r.id}&window=30d`} className="text-accent hover:underline">{r.title}</Link> — <span className={r.change === "retraction" ? "text-bad" : "text-warn"}>{r.change}</span>{r.reason ? `: ${r.reason}` : ""}</li>)}
                </ul>
              </div>
            )}
            <p className="text-sm leading-relaxed">{full.content.overview}</p>
            {full.content.sections.map((s) => (
              <section key={s.heading}>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-faint">{s.heading}</h2>
                <ul className="space-y-2">
                  {s.items.map((it, i) => (
                    <li key={i} className="rounded-md border border-line bg-panel px-3 py-2 text-sm">
                      {it.label && <Tag tone="warn">{it.label}</Tag>}{" "}
                      {it.eventId ? <Link href={`/?event=${it.eventId}&window=30d`} className="hover:text-accent">{it.text}</Link> : it.text}
                      {it.sources.length > 0 && (
                        <p className="mt-1 text-xs">{it.sources.map((src, k) => <a key={k} href={src.url} target="_blank" rel="noopener noreferrer nofollow" className="mr-2 text-accent hover:underline">{src.publisher}</a>)}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <footer className="border-t border-line pt-3 text-xs text-faint">
              <ul className="list-disc space-y-0.5 pl-4">{full.content.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
              <button className={`${btn} mt-3`} onClick={() => window.print()}>Print / save as PDF</button>
            </footer>
          </article>
        )}
      </div>
    </div>
  );
}
