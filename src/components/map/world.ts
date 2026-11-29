import { feature } from "topojson-client";
import type { FeatureCollection, Geometry } from "geojson";
import type { GeometryCollection, Topology } from "topojson-specification";
import topo from "world-atlas/countries-110m.json";
import { COUNTRY_BY_NUM } from "@/lib/domain/geo";

export interface CountryProps {
  name: string;
  iso2: string | null;
}

let cached: FeatureCollection<Geometry, CountryProps> | null = null;

/** Natural Earth 110m country polygons (bundled locally; no network). */
export function worldCountries(): FeatureCollection<Geometry, CountryProps> {
  if (cached) return cached;
  const t = topo as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
  const fc = feature(t, t.objects.countries) as unknown as FeatureCollection<Geometry, { name: string }>;
  cached = {
    type: "FeatureCollection",
    features: fc.features
      .filter((f) => f.properties.name !== "Antarctica")
      .map((f) => {
        const known = COUNTRY_BY_NUM.get(String(f.id ?? ""));
        const iso2 = known?.iso2 ?? (f.properties.name === "Kosovo" ? "XK" : null);
        return { ...f, properties: { name: known?.name ?? f.properties.name, iso2 } };
      }),
  };
  return cached;
}
