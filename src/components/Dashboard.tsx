"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { filtersFromSearch, filtersToSearch, type EventFilters } from "@/lib/domain/filters";
import type { EventSummary } from "@/lib/domain/types";
import { EventDetail } from "./EventDetail";
import { Feed } from "./Feed";
import { FilterPanel } from "./FilterPanel";
import { fetchJson, useLive } from "./live";
import { GeoView } from "./map/GeoView";
import { MarketStrip } from "./MarketStrip";

// All dashboard state lives in the URL (?country=UA&event=<id>), so the map,
// feed and detail panel always read the same filters and selection, and any
// view can be bookmarked or shared.
export function Dashboard() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { version } = useLive();
  const spString = sp.toString();
  const filters = useMemo(() => filtersFromSearch(new URLSearchParams(spString)), [spString]);
  const selectedId = sp.get("event");
  const [tab, setTab] = useState<"map" | "feed">("map");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [bookmarkVersion, setBookmarkVersion] = useState(0);
  const [mapEvents, setMapEvents] = useState<EventSummary[]>([]);
  const [mapLoading, setMapLoading] = useState(true);
  const [mapError, setMapError] = useState<string | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const filtersTriggerRef = useRef<HTMLButtonElement>(null);
  const filtersDrawerRef = useRef<HTMLDivElement>(null);
  const filtersDoneRef = useRef<HTMLButtonElement>(null);
  const mapTabRef = useRef<HTMLButtonElement>(null);
  const feedTabRef = useRef<HTMLButtonElement>(null);
  const [desktop, setDesktop] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setDesktop(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const qs = filtersToSearch(filters).toString();
  const activeFilters =
    filters.country.length + filters.category.length + filters.verification.length + filters.source.length + (filters.region ? 1 : 0) + (filters.minSeverity ? 1 : 0) + (filters.q ? 1 : 0) + (filters.bookmarked ? 1 : 0);

  const navigate = useCallback((f: EventFilters, event: string | null) => {
    const p = filtersToSearch(f);
    if (event) p.set("event", event);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  }, [pathname, router]);

  const setFilters = useCallback((patch: Partial<EventFilters>) => navigate({ ...filters, ...patch }, selectedId), [filters, navigate, selectedId]);
  const clearAllFilters = useCallback(
    () => setFilters({ q: undefined, country: [], region: undefined, category: [], verification: [], source: [], minSeverity: undefined, bookmarked: false }),
    [setFilters],
  );
  const select = useCallback((id: string | null) => {
    if (id) lastFocus.current = document.activeElement as HTMLElement;
    navigate(filters, id);
  }, [filters, navigate]);
  const close = useCallback(() => {
    select(null);
    setTimeout(() => lastFocus.current?.focus(), 0);
  }, [select]);
  const toggleCountry = useCallback((iso2: string) => {
    setFilters({ country: filters.country.includes(iso2) ? filters.country.filter((c) => c !== iso2) : [...filters.country, iso2] });
  }, [filters.country, setFilters]);

  const onBookmarkOptimistic = useCallback((eventId: string, bookmarked: boolean) => {
    if (!bookmarked && filters.bookmarked) {
      setMapEvents((prev) => prev.filter((ev) => ev.id !== eventId));
    } else {
      setMapEvents((prev) => prev.map((ev) => (ev.id === eventId ? { ...ev, bookmarked } : ev)));
    }
  }, [filters.bookmarked]);
  const onBookmarkChange = useCallback(() => setBookmarkVersion((v) => v + 1), []);
  const closeFilters = useCallback(() => {
    setFiltersOpen(false);
    setTimeout(() => filtersTriggerRef.current?.focus(), 0);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setMapLoading(true);
    fetchJson<{ items: EventSummary[] }>(`/api/events?view=map&${qs}`, { cache: "no-store" })
      .then((r) => { if (!cancelled) { setMapEvents(r.items); setMapError(null); } })
      .catch((e) => { if (!cancelled) setMapError((e as Error).message); })
      .finally(() => { if (!cancelled) setMapLoading(false); });
    return () => { cancelled = true; };
  }, [qs, version, bookmarkVersion]);

  useEffect(() => {
    if (filtersOpen) {
      setTimeout(() => filtersDoneRef.current?.focus(), 0);
    }
  }, [filtersOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (filtersOpen) closeFilters();
        else if (selectedId) close();
        return;
      }
      if (e.key === "Tab" && filtersOpen && filtersDrawerRef.current) {
        const focusables = filtersDrawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || !filtersDrawerRef.current.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !filtersDrawerRef.current.contains(document.activeElement))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, closeFilters, filtersOpen, selectedId]);

  const onTabKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next = e.key === "Home" ? "map" : e.key === "End" ? "feed" : tab === "map" ? "feed" : "map";
      setTab(next);
      (next === "map" ? mapTabRef : feedTabRef).current?.focus();
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <MarketStrip />
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
      {/* Left: filters (desktop) */}
      <aside aria-label="Filters" className="scroll-thin hidden w-64 shrink-0 overflow-y-auto border-r border-line bg-panel lg:block">
        <FilterPanel filters={filters} setFilters={setFilters} />
      </aside>

      {/* Center */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-1 border-b border-line bg-panel px-2 py-1.5 lg:hidden" role="tablist" aria-label="Dashboard view" onKeyDown={onTabKeyDown}>
          <button ref={mapTabRef} role="tab" aria-selected={tab === "map"} tabIndex={tab === "map" ? 0 : -1} onClick={() => setTab("map")} className={`flex-1 rounded px-3 py-2 text-sm ${tab === "map" ? "bg-panel-2 text-fg" : "text-muted"}`}>Map</button>
          <button ref={feedTabRef} role="tab" aria-selected={tab === "feed"} tabIndex={tab === "feed" ? 0 : -1} onClick={() => setTab("feed")} className={`flex-1 rounded px-3 py-2 text-sm ${tab === "feed" ? "bg-panel-2 text-fg" : "text-muted"}`}>Feed</button>
          <button ref={filtersTriggerRef} onClick={() => setFiltersOpen(true)} className="inline-flex items-center gap-1 rounded border border-line px-3 py-2 text-sm text-muted" aria-haspopup="dialog">
            Filters{activeFilters > 0 && <span className="rounded bg-accent/20 px-1.5 font-mono text-[11px] text-accent">{activeFilters}</span>}
          </button>
        </div>
        <div className={`relative min-h-0 flex-1 ${tab === "map" ? "block" : "hidden"} lg:block`}>
          <GeoView events={mapEvents} loading={mapLoading} error={mapError} selectedId={selectedId} selectedCountries={filters.country}
            onSelect={(id) => select(id)} onToggleCountry={toggleCountry} />
        </div>
        {desktop === false && (
          <div className={`min-h-0 flex-1 bg-panel ${tab === "feed" ? "block" : "hidden"}`}>
            <Feed filters={filters} setFilters={setFilters} selectedId={selectedId} onSelect={(id) => select(id)} bookmarkVersion={bookmarkVersion} onBookmarkOptimistic={onBookmarkOptimistic} onBookmarkChange={onBookmarkChange} />
          </div>
        )}
      </div>

      {/* Right: feed (desktop) */}
      {desktop && (
        <aside aria-label="Event feed" className="w-[380px] shrink-0 border-l border-line bg-panel">
          <Feed filters={filters} setFilters={setFilters} selectedId={selectedId} onSelect={(id) => select(id)} bookmarkVersion={bookmarkVersion} onBookmarkOptimistic={onBookmarkOptimistic} onBookmarkChange={onBookmarkChange} />
        </aside>
      )}

      {/* Detail: drawer on desktop, bottom sheet on mobile */}
      {selectedId && (
        <div role="dialog" aria-modal="false" aria-labelledby="event-detail-title"
          className="scroll-thin fixed inset-x-0 bottom-0 z-30 max-h-[85vh] overflow-y-auto rounded-t-xl border-t border-line bg-panel shadow-2xl lg:absolute lg:inset-y-0 lg:left-auto lg:right-0 lg:max-h-none lg:w-[480px] lg:rounded-none lg:border-l lg:border-t-0">
          <div className="mx-auto mt-2 h-1 w-10 rounded bg-line-strong lg:hidden" aria-hidden />
          <EventDetail id={selectedId} onClose={close} onSelect={(id) => select(id)} headingId="event-detail-title" />
        </div>
      )}

      {/* Mobile filters drawer */}
      {filtersOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Filters">
          <button className="absolute inset-0 bg-black/60" aria-label="Close filters" tabIndex={-1} onClick={closeFilters} />
          <div ref={filtersDrawerRef} className="scroll-thin absolute inset-y-0 left-0 w-[85%] max-w-sm overflow-y-auto border-r border-line bg-panel">
            <div className="flex items-center justify-between border-b border-line px-3 py-2">
              {activeFilters > 0 ? (
                <button onClick={clearAllFilters} className="text-xs text-accent hover:underline">Clear all ({activeFilters})</button>
              ) : <span />}
              <button ref={filtersDoneRef} onClick={closeFilters} className="rounded px-3 py-1.5 text-sm text-muted hover:text-fg">Done</button>
            </div>
            <FilterPanel filters={filters} setFilters={setFilters} />
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
