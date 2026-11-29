"use client";
// Lightweight SVG map: fallback when WebGL is unavailable, and the keyboard-
// accessible map (each cluster is a focusable button).
import { geoNaturalEarth1, geoPath } from "d3-geo";
import { useEffect, useMemo, useState } from "react";
import type { MapAggregation, PointCluster } from "@/lib/domain/clusters";
import { SEVERITY_LABEL, type SeverityLevel } from "@/lib/domain/types";
import type { GeoApi } from "./GlobeCanvas";
import { worldCountries } from "./world";

const SEV_HEX: Record<number, string> = { 4: "#f05252", 3: "#f59e42", 2: "#e3c341", 1: "#6b8fb8", 0: "#9aa9bc" };

export default function MapView2D(props: {
  width: number;
  height: number;
  agg: MapAggregation;
  selectedId: string | null;
  selectedCountries: string[];
  onPoint(c: PointCluster): void;
  onCountry(iso2: string): void;
  onReady(api: GeoApi): void;
}) {
  const { width, height, agg, onReady } = props;
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const projection = useMemo(() => geoNaturalEarth1().fitExtent([[8, 8], [Math.max(16, width - 8), Math.max(16, height - 8)]], { type: "Sphere" }), [width, height]);
  const path = useMemo(() => geoPath(projection), [projection]);
  const countries = useMemo(() => worldCountries().features, []);

  useEffect(() => {
    onReady({
      zoom: (f) => setView((v) => {
        const k = Math.min(8, Math.max(1, v.k / f));
        const cx = width / 2, cy = height / 2;
        return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
      }),
      reset: () => setView({ k: 1, x: 0, y: 0 }),
      flyTo: (lat, lng) => {
        const p = projection([lng, lat]);
        if (!p) return;
        const k = 3;
        setView({ k, x: width / 2 - p[0] * k, y: height / 2 - p[1] * k });
      },
    });
  }, [onReady, projection, width, height]);

  const strokeScale = 1 / view.k;
  return (
    <svg width={width} height={height} role="group" aria-label="2D map of reported events. Use Tab to move between location markers." className="touch-none select-none">
      <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
        <path d={path({ type: "Sphere" }) ?? ""} fill="#0b1320" stroke="#253041" strokeWidth={strokeScale} />
        {countries.map((f, i) => {
          const iso2 = f.properties.iso2;
          const c = iso2 ? agg.countryCounts.get(iso2) : undefined;
          const selected = !!iso2 && props.selectedCountries.includes(iso2);
          return (
            <path key={i} d={path(f) ?? ""}
              fill={selected ? "rgba(34,211,238,0.35)" : c ? `rgba(34,211,238,${Math.min(0.32, 0.08 + c.count * 0.03)})` : "#172031"}
              stroke="#34435a" strokeWidth={0.5 * strokeScale}
              className={iso2 ? "cursor-pointer hover:brightness-125" : ""}
              onClick={() => iso2 && props.onCountry(iso2)}>
              <title>{f.properties.name}{c ? ` — ${c.count} country-level report(s)` : ""}</title>
            </path>
          );
        })}
        {agg.points.map((c) => {
          const p = projection([c.lng, c.lat]);
          if (!p) return null;
          const selected = c.events.some((e) => e.id === props.selectedId);
          const r = (3 + Math.min(9, Math.sqrt(c.events.length) * 2.2)) * strokeScale;
          const sev = c.maxSeverity ? SEVERITY_LABEL[c.maxSeverity as SeverityLevel] : "not assessed";
          return (
            <g key={c.key} role="button" tabIndex={0} aria-label={`${c.label}: ${c.events.length} event(s), highest severity ${sev}`}
              className="cursor-pointer focus:outline-none [&:focus>circle:last-child]:stroke-accent"
              onClick={() => props.onPoint(c)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); props.onPoint(c); } }}>
              {selected && <circle cx={p[0]} cy={p[1]} r={r + 4 * strokeScale} fill="none" stroke="#fff" strokeWidth={1.5 * strokeScale} />}
              <circle cx={p[0]} cy={p[1]} r={r} fill={SEV_HEX[c.maxSeverity ?? 0]} fillOpacity={0.85} stroke="#080c12" strokeWidth={1.5 * strokeScale} />
              <title>{`${c.label} — ${c.events.length} event(s)`}</title>
            </g>
          );
        })}
      </g>
    </svg>
  );
}
