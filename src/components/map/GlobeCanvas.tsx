"use client";
// WebGL globe. Loaded with next/dynamic(ssr:false) from GeoView.
import { useEffect, useMemo, useRef } from "react";
import Globe, { type GlobeMethods } from "react-globe.gl";
import { MeshPhongMaterial } from "three";
import type { MapAggregation, PointCluster } from "@/lib/domain/clusters";
import { SEVERITY_LABEL, type SeverityLevel } from "@/lib/domain/types";
import { worldCountries } from "./world";

export interface GeoApi {
  zoom(factor: number): void;
  reset(): void;
  flyTo(lat: number, lng: number, altitude?: number): void;
}

const SEV_HEX: Record<number, string> = { 4: "#f05252", 3: "#f59e42", 2: "#e3c341", 1: "#6b8fb8", 0: "#9aa9bc" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export default function GlobeCanvas(props: {
  width: number;
  height: number;
  agg: MapAggregation;
  selectedId: string | null;
  selectedCountries: string[];
  autoRotate: boolean;
  onPoint(c: PointCluster): void;
  onCountry(iso2: string): void;
  onReady(api: GeoApi): void;
}) {
  const ref = useRef<GlobeMethods | undefined>(undefined);
  const countries = useMemo(() => worldCountries().features, []);
  const material = useMemo(() => new MeshPhongMaterial({ color: "#0b1320", emissive: "#060a10", shininess: 4 }), []);
  const { agg, selectedId, selectedCountries, onReady, autoRotate } = props;

  useEffect(() => {
    const g = ref.current;
    if (!g) return;
    const controls = g.controls();
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 0.35;
  }, [autoRotate]);

  const handleReady = () => {
    const g = ref.current;
    if (!g) return;
    g.pointOfView({ lat: 25, lng: 30, altitude: 2.3 }, 0);
    onReady({
      zoom: (f) => {
        const cur = ref.current;
        if (!cur) return;
        const pov = cur.pointOfView();
        cur.pointOfView({ altitude: Math.min(4, Math.max(0.25, pov.altitude * f)) }, 400);
      },
      reset: () => ref.current?.pointOfView({ lat: 25, lng: 30, altitude: 2.3 }, 600),
      flyTo: (lat, lng, altitude = 0.9) => ref.current?.pointOfView({ lat, lng, altitude }, 800),
    });
  };

  return (
    <Globe
      ref={ref}
      width={props.width}
      height={props.height}
      backgroundColor="rgba(0,0,0,0)"
      globeMaterial={material}
      showAtmosphere
      atmosphereColor="#22d3ee"
      atmosphereAltitude={0.1}
      onGlobeReady={handleReady}
      polygonsData={countries}
      polygonAltitude={(f) => (selectedCountries.includes((f as { properties: { iso2: string | null } }).properties.iso2 ?? "") ? 0.012 : 0.004)}
      polygonCapColor={(f) => {
        const iso2 = (f as { properties: { iso2: string | null } }).properties.iso2;
        if (iso2 && selectedCountries.includes(iso2)) return "rgba(34,211,238,0.35)";
        const c = iso2 ? agg.countryCounts.get(iso2) : undefined;
        if (!c) return "rgba(23,32,49,0.95)";
        return `rgba(34,211,238,${Math.min(0.32, 0.08 + c.count * 0.03)})`;
      }}
      polygonSideColor={() => "rgba(37,48,65,0.6)"}
      polygonStrokeColor={() => "#34435a"}
      polygonLabel={(f) => {
        const p = (f as { properties: { name: string; iso2: string | null } }).properties;
        const c = p.iso2 ? agg.countryCounts.get(p.iso2) : undefined;
        return `<div style="background:#111823;border:1px solid #253041;padding:4px 8px;border-radius:6px;font:12px sans-serif;color:#e8edf4"><b>${esc(p.name)}</b>${c ? `<br/>${c.count} country-level report(s) without a finer location` : ""}<br/><span style="color:#9aa9bc">Click to filter by country</span></div>`;
      }}
      onPolygonClick={(f) => {
        const iso2 = (f as { properties: { iso2: string | null } }).properties.iso2;
        if (iso2) props.onCountry(iso2);
      }}
      polygonsTransitionDuration={0}
      pointsData={agg.points}
      pointLat={(p) => (p as PointCluster).lat}
      pointLng={(p) => (p as PointCluster).lng}
      pointColor={(p) => {
        const c = p as PointCluster;
        return c.events.some((e) => e.id === selectedId) ? "#ffffff" : SEV_HEX[c.maxSeverity ?? 0];
      }}
      pointAltitude={(p) => 0.01 + Math.min(0.12, (p as PointCluster).events.length * 0.012)}
      pointRadius={(p) => 0.28 + Math.min(0.6, Math.sqrt((p as PointCluster).events.length) * 0.16)}
      pointsMerge={false}
      pointsTransitionDuration={0}
      pointLabel={(p) => {
        const c = p as PointCluster;
        const sev = c.maxSeverity ? SEVERITY_LABEL[c.maxSeverity as SeverityLevel] : "Not assessed";
        return `<div style="background:#111823;border:1px solid #253041;padding:4px 8px;border-radius:6px;font:12px sans-serif;color:#e8edf4;max-width:260px"><b>${esc(c.label)}</b><br/>${c.events.length} event(s) · highest severity: ${sev}<br/><span style="color:#9aa9bc">City-level location, not an exact site</span></div>`;
      }}
      onPointClick={(p) => props.onPoint(p as PointCluster)}
    />
  );
}
