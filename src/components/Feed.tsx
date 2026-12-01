"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { filtersToSearch, type EventFilters } from "@/lib/domain/filters";
import { countryName } from "@/lib/domain/geo";
import { CATEGORY_LABEL, type EventSummary, type FeedPage } from "@/lib/domain/types";
import { fetchJson, useLive } from "./live";
import { EmptyState, ErrorState, SeverityBadge, Skeleton, Tag, Time, VerificationBadge, btn } from "./ui";

const PRECISION_LABEL: Record<string, string> = { exact: "exact", city: "city-level", admin1: "province-level", country: "country only", region: "region only", unknown: "location unknown" };

export function locationText(e: EventSummary) {
  if (e.location?.locationName) return e.location.locationName;
  if (e.countryCodes.length) return e.countryCodes.map(countryName).join(", ");
  return "Location unknown";
}

export function FeedRow({ e, selected, onSelect, onBookmark }: { e: EventSummary; selected: boolean; onSelect(): void; onBookmark?(): void }) {
  return (
    <li className={`feed-row border-b border-line ${selected ? "bg-accent/10" : "hover:bg-panel-2/60"}`}>
      <div className="flex gap-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <button onClick={onSelect} aria-current={selected ? "true" : undefined}
            className="block w-full text-left text-sm font-medium leading-snug text-fg hover:text-accent focus-visible:text-accent">
            <span className={e.verificationStatus === "retracted" ? "line-through decoration-bad/70" : ""}>{e.title}</span>
          </button>
          <p className="mt-1 truncate text-xs text-muted">
            {CATEGORY_LABEL[e.category]} · {locationText(e)}
            {e.location && <span className="text-faint"> ({PRECISION_LABEL[e.location.precision]})</span>}
          </p>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-[11px] text-faint">
            <dt>Event</dt>
            <dd>{e.eventTimeStart ? <><Time iso={e.eventTimeStart} className="text-muted" /> <span>({e.eventTimePrecision})</span></> : <span>time not stated</span>}</dd>
            <dt>Reported</dt>
            <dd><Time iso={e.lastPublishedAt} className="text-muted" /> <span>· latest of {e.documentCount}</span></dd>
          </dl>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <SeverityBadge level={e.severityLevel} />
            <VerificationBadge status={e.verificationStatus} />
            <span className="font-mono text-[11px] text-faint" title={`${e.documentCount} reports from ${e.publisherCount} publishers tracing to ${e.independentOriginCount} independent originating report(s)`}>
              {e.publisherCount} src · {e.independentOriginCount} indep.
            </span>
            {e.hasCorrection && <Tag tone="warn">updated</Tag>}
          </div>
        </div>
        {onBookmark && (
          <button onClick={onBookmark} aria-pressed={e.bookmarked} aria-label={e.bookmarked ? "Remove bookmark" : "Bookmark event"}
            className={`h-7 w-7 shrink-0 rounded text-base ${e.bookmarked ? "text-accent" : "text-faint hover:text-fg"}`}>
            {e.bookmarked ? "★" : "☆"}
          </button>
        )}
      </div>
    </li>
  );
}

export function Feed({ filters, setFilters, selectedId, onSelect, bookmarkVersion = 0, onBookmarkOptimistic, onBookmarkChange }: {
  filters: EventFilters;
  setFilters: (p: Partial<EventFilters>) => void;
  selectedId: string | null;
  onSelect(id: string): void;
  bookmarkVersion?: number;
  onBookmarkOptimistic?: (eventId: string, bookmarked: boolean) => void;
  onBookmarkChange?: () => void;
}) {
  const { version } = useLive();
  const [items, setItems] = useState<EventSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(filters.q ?? "");
  const seenVersion = useRef(version);
  const sentinel = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDetailsElement>(null);
  const qs = filtersToSearch(filters).toString();
  const hasActiveFilters = Boolean(
    filters.country.length || filters.category.length || filters.verification.length || filters.source.length || filters.region || filters.minSeverity || filters.q || filters.bookmarked,
  );

  useEffect(() => { setSearchInput(filters.q ?? ""); }, [filters.q]);
  useEffect(() => {
    const trimmed = searchInput.trim() || undefined;
    if (trimmed === (filters.q ?? undefined)) return;
    const id = setTimeout(() => setFilters({ q: trimmed }), 300);
    return () => clearTimeout(id);
  }, [searchInput, filters.q, setFilters]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchJson<FeedPage>(`/api/events?${qs}`, { cache: "no-store" });
      setItems(page.items);
      setCursor(page.nextCursor);
      setTotal(page.total);
      setPending(false);
      seenVersion.current = version;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qs, bookmarkVersion]);

  useEffect(() => { load(); }, [load]);
  // New data never reorders the list under the reader; offer a refresh instead.
  useEffect(() => { if (version !== seenVersion.current) setPending(true); }, [version]);

  const more = useCallback(async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchJson<FeedPage>(`/api/events?${qs}&cursor=${encodeURIComponent(cursor)}`);
      setItems((xs) => [...xs, ...page.items.filter((p) => !xs.some((x) => x.id === p.id))]);
      setCursor(page.nextCursor);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore, qs]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && more(), { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more]);

  const toggleBookmark = async (e: EventSummary) => {
    const removing = e.bookmarked;
    const prevItems = items;
    const prevTotal = total;
    if (removing && filters.bookmarked) {
      setItems((xs) => xs.filter((x) => x.id !== e.id));
      setTotal((t) => Math.max(0, t - 1));
    } else {
      setItems((xs) => xs.map((x) => (x.id === e.id ? { ...x, bookmarked: !x.bookmarked } : x)));
    }
    onBookmarkOptimistic?.(e.id, !removing);
    try {
      await fetchJson(`/api/events/${e.id}/bookmark`, { method: removing ? "DELETE" : "POST" });
      onBookmarkChange?.();
    } catch {
      setItems(prevItems);
      setTotal(prevTotal);
      onBookmarkChange?.();
    }
  };

  const doExport = async (format: "csv" | "markdown" | "pdf") => {
    if (exportMenuRef.current) exportMenuRef.current.open = false;
    setExporting(format);
    try {
      const res = await fetch("/api/exports", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ format, filters: Object.fromEntries(filtersToSearch(filters)) }) });
      if (!res.ok) throw new Error((await res.json()).error ?? "Export failed");
      const blob = await res.blob();
      const name = res.headers.get("content-disposition")?.match(/filename="(.+)"/)?.[1] ?? `signalatlas.${format}`;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 space-y-2 border-b border-line px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Event feed <span className="font-mono text-xs font-normal text-faint">{loading ? "…" : `${total} ${total === 1 ? "event" : "events"}`}</span></h2>
          <div className="flex items-center gap-1" role="group" aria-label="Sort order">
            <button aria-pressed={filters.sort === "reported"} onClick={() => setFilters({ sort: "reported" })}
              className={`rounded px-2 py-0.5 text-xs ${filters.sort === "reported" ? "bg-panel-2 text-fg" : "text-muted"}`} title="Order by most recent report">Latest reports</button>
            <button aria-pressed={filters.sort === "occurred"} onClick={() => setFilters({ sort: "occurred" })}
              className={`rounded px-2 py-0.5 text-xs ${filters.sort === "occurred" ? "bg-panel-2 text-fg" : "text-muted"}`} title="Order by when the event happened (if known)">Latest events</button>
          </div>
        </div>
        <div className="flex gap-1">
          <label htmlFor="feed-search" className="sr-only">Search feed</label>
          <div className="relative min-w-0 flex-1">
            <input id="feed-search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search headlines…"
              onKeyDown={(e) => { if (e.key === "Enter") setFilters({ q: searchInput.trim() || undefined }); }}
              className="w-full rounded-md border border-line bg-bg py-1 pl-2 pr-6 text-xs placeholder:text-faint focus:border-accent focus:outline-none" />
            {searchInput && (
              <button type="button" aria-label="Clear search" onClick={() => { setSearchInput(""); setFilters({ q: undefined }); }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-faint hover:text-fg">✕</button>
            )}
          </div>
          <button aria-pressed={filters.bookmarked} onClick={() => setFilters({ bookmarked: !filters.bookmarked })} className={btn} title="Show only bookmarked events">
            {filters.bookmarked ? "★ Saved" : "☆ Saved"}
          </button>
          <details ref={exportMenuRef} className="relative">
            <summary className={`${btn} cursor-pointer list-none`} aria-label="Export current results">{exporting ? "Exporting…" : "Export"}</summary>
            <div className="absolute right-0 z-20 mt-1 w-40 rounded-md border border-line bg-panel p-1 shadow-xl">
              {(["csv", "markdown", "pdf"] as const).map((f) => (
                <button key={f} onClick={() => doExport(f)} className="block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-panel-2">{f === "markdown" ? "Markdown" : f.toUpperCase()} (current filters)</button>
              ))}
            </div>
          </details>
        </div>
      </div>
      {pending && (
        <button onClick={load} className="shrink-0 border-b border-accent/30 bg-accent/10 px-3 py-1.5 text-left text-xs text-accent hover:bg-accent/20" aria-live="polite">
          New data ingested — refresh feed
        </button>
      )}
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {error && <ErrorState message={error} onRetry={load} />}
        {loading && items.length === 0 ? (
          <Skeleton lines={8} />
        ) : items.length === 0 && !error ? (
          <EmptyState title="No events match these filters">
            <p>Try a longer time window or clear some filters. Few results can also mean limited source coverage.</p>
            {hasActiveFilters && (
              <button className={`${btn} mt-2`} onClick={() => setFilters({ q: undefined, country: [], region: undefined, category: [], verification: [], source: [], minSeverity: undefined, bookmarked: false })}>
                Clear filters
              </button>
            )}
          </EmptyState>
        ) : (
          <ul aria-label="Events">
            {items.map((e) => (
              <FeedRow key={e.id} e={e} selected={e.id === selectedId} onSelect={() => onSelect(e.id)} onBookmark={() => toggleBookmark(e)} />
            ))}
          </ul>
        )}
        <div ref={sentinel} />
        {cursor && (
          <div className="p-3 text-center">
            <button className={btn} onClick={more} disabled={loadingMore}>{loadingMore ? "Loading…" : "Load more"}</button>
          </div>
        )}
      </div>
    </div>
  );
}
