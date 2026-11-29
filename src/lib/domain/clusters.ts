// Client-safe map aggregation. Only events with real coordinates (city or
// finer precision) become point markers. Country-level events are counted per
// country and drawn as shaded polygons, never as pins at the centroid.
import type { EventSummary, SeverityLevel } from "./types";

export interface PointCluster {
  key: string;
  lat: number;
  lng: number;
  label: string;
  events: EventSummary[];
  maxSeverity: SeverityLevel | null;
  precision: string;
}

export interface MapAggregation {
  points: PointCluster[];
  countryCounts: Map<string, { count: number; maxSeverity: SeverityLevel | null; ids: string[] }>;
  unlocated: number;
}

export function aggregateForMap(events: EventSummary[], cellDegrees = 0.5): MapAggregation {
  const points = new Map<string, PointCluster>();
  const countryCounts = new Map<string, { count: number; maxSeverity: SeverityLevel | null; ids: string[] }>();
  let unlocated = 0;
  for (const e of events) {
    const loc = e.location;
    if (loc && loc.latitude !== null && loc.longitude !== null) {
      const key = `${Math.round(loc.latitude / cellDegrees)}:${Math.round(loc.longitude / cellDegrees)}`;
      const c = points.get(key) ?? { key, lat: loc.latitude, lng: loc.longitude, label: loc.locationName ?? "", events: [], maxSeverity: null, precision: loc.precision };
      c.events.push(e);
      if ((e.severityLevel ?? 0) > (c.maxSeverity ?? 0)) c.maxSeverity = e.severityLevel;
      points.set(key, c);
    } else if (e.countryCodes.length) {
      for (const cc of e.countryCodes) {
        const c = countryCounts.get(cc) ?? { count: 0, maxSeverity: null, ids: [] };
        c.count++;
        c.ids.push(e.id);
        if ((e.severityLevel ?? 0) > (c.maxSeverity ?? 0)) c.maxSeverity = e.severityLevel;
        countryCounts.set(cc, c);
      }
    } else {
      unlocated++;
    }
  }
  return { points: [...points.values()], countryCounts, unlocated };
}
