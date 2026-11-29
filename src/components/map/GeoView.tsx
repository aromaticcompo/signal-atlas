"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { aggregateForMap, type PointCluster } from "@/lib/domain/clusters";
import { COUNTRIES, COUNTRY_BY_ISO2 } from "@/lib/domain/geo";
import type { EventSummary } from "@/lib/domain/types";
import { SeverityBadge, SeverityIcon, VerificationBadge, btn } from "../ui";
import type { GeoApi } from "./GlobeCanvas";
import MapView2D from "./MapView2D";

const GlobeCanvas = dynamic(() => import("./GlobeCanvas"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-muted">Loading globe…</div>,
});

function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export function GeoView(props: {
  events: EventSummary[];
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  selectedCountries: string[];
  onSelect(id: string): void;
  onToggleCountry(iso2: string): void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const api = useRef<GeoApi | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [mode, setMode] = useState<"globe" | "map" | null>(null);
  const [webgl, setWebgl] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [rotate, setRotate] = useState(false);
  const [cluster, setCluster] = useState<PointCluster | null>(null);
  const [search, setSearch] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const agg = useMemo(() => aggregateForMap(props.events), [props.events]);

  useEffect(() => {
    const ok = webglAvailable();
    setWebgl(ok);
    const saved = localStorage.getItem("sa-geo-mode");
    setMode(!ok ? "map" : saved === "map" ? "map" : "globe");
    setReducedMotion(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onReady = useCallback((a: GeoApi) => { api.current = a; }, []);
  const onPoint = useCallback((c: PointCluster) => {
    if (c.events.length === 1) {
      setCluster(null);
      props.onSelect(c.events[0].id);
    } else setCluster(c);
  }, [props]);

  const setGeoMode = (m: "globe" | "map") => {
    setMode(m);
    localStorage.setItem("sa-geo-mode", m);
  };

  const goCountry = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = search.trim();
    if (!trimmed) { setSearchError("Enter a country name or ISO code."); return; }
    const c = COUNTRIES.find((x) => x.name.toLowerCase() === trimmed.toLowerCase() || x.iso2 === trimmed.toUpperCase());
    if (!c) { setSearchError(`No matching country for "${trimmed}".`); return; }
    setSearchError(null);
    api.current?.flyTo(c.centroid[0], c.centroid[1], 1.1);
    if (!props.selectedCountries.includes(c.iso2)) props.onToggleCountry(c.iso2);
    setSearch("");
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-bg">
      <div ref={wrap} className="absolute inset-0">
        {size.w > 0 && mode === "globe" && (
          <GlobeCanvas width={size.w} height={size.h} agg={agg} selectedId={props.selectedId} selectedCountries={props.selectedCountries}
            autoRotate={rotate && !reducedMotion} onPoint={onPoint} onCountry={props.onToggleCountry} onReady={onReady} />
        )}
        {size.w > 0 && mode === "map" && (
          <MapView2D width={size.w} height={size.h} agg={agg} selectedId={props.selectedId} selectedCountries={props.selectedCountries}
            onPoint={onPoint} onCountry={props.onToggleCountry} onReady={onReady} />
        )}
      </div>

      {/* controls */}
      <div className="absolute left-3 top-3 flex flex-col gap-2">
        <form onSubmit={goCountry} className="flex gap-1">
          <label htmlFor="country-search" className="sr-only">Find a country</label>
          <input id="country-search" list="country-list" value={search} onChange={(e) => { setSearch(e.target.value); if (searchError) setSearchError(null); }} placeholder="Find country…"
            aria-invalid={searchError ? true : undefined}
            className="w-40 rounded-md border border-line bg-panel/90 px-2 py-1 text-xs placeholder:text-faint focus:border-accent focus:outline-none" />
          <datalist id="country-list">{COUNTRIES.map((c) => <option key={c.iso2} value={c.name} />)}</datalist>
          <button className={btn} type="submit">Go</button>
        </form>
        {searchError && <p className="max-w-56 rounded border border-bad/40 bg-panel/95 px-2 py-1 text-[11px] text-bad" role="alert">{searchError}</p>}
        <div className="flex gap-1" role="toolbar" aria-label="Map controls">
          <button className={btn} onClick={() => api.current?.zoom(0.7)} aria-label="Zoom in">+</button>
          <button className={btn} onClick={() => api.current?.zoom(1.4)} aria-label="Zoom out">−</button>
          <button className={btn} onClick={() => { api.current?.reset(); setCluster(null); }}>Reset</button>
          {mode === "globe" && (
            <button className={btn} aria-pressed={rotate} disabled={reducedMotion} onClick={() => setRotate((r) => !r)}
              title={reducedMotion ? "Disabled: your system prefers reduced motion" : "Toggle slow rotation"}>
              {rotate ? "Stop rotation" : "Rotate"}
            </button>
          )}
          <button className={btn} onClick={() => setGeoMode(mode === "globe" ? "map" : "globe")} disabled={!webgl && mode === "map"}
            title={!webgl ? "WebGL is not available on this device" : undefined}>
            {mode === "globe" ? "2D map" : "Globe"}
          </button>
        </div>
        {!webgl && <p className="max-w-56 rounded bg-panel/90 px-2 py-1 text-[11px] text-muted">WebGL unavailable — showing the 2D map.</p>}
      </div>

      {/* legend */}
      <div className="absolute bottom-3 left-3 max-w-xs rounded-md border border-line bg-panel/90 px-3 py-2 text-[11px] text-muted backdrop-blur">
        <div className="mb-1 flex flex-wrap gap-x-3 gap-y-1">
          {([4, 3, 2, 1] as const).map((l) => <span key={l} className="inline-flex items-center gap-1"><SeverityIcon level={l} size={10} />{["", "Low", "Elevated", "High", "Critical"][l]}</span>)}
        </div>
        <p>Markers: city-level locations (not exact sites). Shaded countries: reports with only a country known.</p>
        <p className="mt-0.5 font-mono text-faint">
          {agg.points.reduce((s, p) => s + p.events.length, 0)} located · {[...agg.countryCounts.values()].reduce((s, c) => s + c.count, 0)} country-level · {agg.unlocated} location unknown (feed only)
        </p>
      </div>

      {props.loading && <div className="absolute right-3 top-3 rounded bg-panel/90 px-2 py-1 text-xs text-muted" role="status">Updating map…</div>}
      {props.error && <div className="absolute right-3 top-3 rounded border border-bad/40 bg-panel/95 px-2 py-1 text-xs text-fg" role="alert">Map data failed to load: {props.error}</div>}
      {!props.loading && !props.error && props.events.length === 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 mx-auto w-fit rounded bg-panel/90 px-3 py-2 text-sm text-muted">No events match the current filters.</div>
      )}

      {cluster && (
        <div className="absolute right-3 top-3 w-80 max-w-[calc(100%-1.5rem)] rounded-lg border border-line bg-panel shadow-xl" role="dialog" aria-label={`${cluster.events.length} events near ${cluster.label}`}>
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <p className="text-sm font-semibold">{cluster.events.length} events near {cluster.label}</p>
            <button className="text-muted hover:text-fg" onClick={() => setCluster(null)} aria-label="Close list">✕</button>
          </div>
          <ul className="scroll-thin max-h-72 overflow-y-auto">
            {cluster.events.map((e) => (
              <li key={e.id}>
                <button onClick={() => props.onSelect(e.id)} className="w-full border-b border-line/60 px-3 py-2 text-left hover:bg-panel-2">
                  <span className="line-clamp-2 text-sm">{e.title}</span>
                  <span className="mt-1 flex items-center gap-2"><SeverityBadge level={e.severityLevel} /><VerificationBadge status={e.verificationStatus} /></span>
                </button>
              </li>
            ))}
          </ul>
          <p className="px-3 py-1.5 text-[11px] text-faint">{COUNTRY_BY_ISO2.get(cluster.events[0]?.countryCodes[0] ?? "")?.region ?? ""}</p>
        </div>
      )}
    </div>
  );
}
