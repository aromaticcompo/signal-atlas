import "server-only";
import { serverConfig } from "./config";

// Secondary modules (Phase 5) sit behind feature flags AND provider
// credentials. None is wired to a live provider in this build; this status is
// what the UI shows, so nothing is presented as working when it isn't.
export interface ModuleStatus {
  id: "aircraft" | "maritime" | "markets" | "forecasts";
  name: string;
  flag: string;
  enabled: boolean;
  configured: boolean;
  implemented: boolean;
  missingConfig: string[];
  candidateProviders: string[];
  caveats: string[];
}

export function moduleStatus(): ModuleStatus[] {
  const f = serverConfig().features;
  const mk = (m: Omit<ModuleStatus, "configured" | "missingConfig" | "implemented"> & { required: string[]; implemented?: boolean }): ModuleStatus => {
    const missingConfig = m.required.filter((k) => !process.env[k]);
    return {
      id: m.id, name: m.name, flag: m.flag, enabled: m.enabled, candidateProviders: m.candidateProviders, caveats: m.caveats,
      configured: missingConfig.length === 0, missingConfig, implemented: m.implemented ?? false,
    };
  };
  return [
    mk({
      id: "aircraft", name: "Aircraft observations", flag: "FEATURE_AIRCRAFT", enabled: f.aircraft, required: ["AIRCRAFT_PROVIDER", "AIRCRAFT_API_KEY"],
      candidateProviders: ["OpenSky Network (registered, terms-compliant use)", "ADS-B Exchange (commercial licence)"],
      caveats: ["Show observation time and provenance", "Label coverage gaps and stale positions", "Classify role only from reliable registry metadata"],
    }),
    mk({
      id: "maritime", name: "Maritime (AIS) observations", flag: "FEATURE_MARITIME", enabled: f.maritime, required: ["AIS_PROVIDER", "AIS_API_KEY"],
      candidateProviders: ["AISStream.io", "Spire Maritime", "MarineTraffic (commercial)"],
      caveats: ["AIS is self-reported and incomplete; many naval vessels do not broadcast", "Vessel identity is distinct from role classification"],
    }),
    mk({
      id: "markets", name: "Market context & sector stocks", flag: "FEATURE_MARKETS", enabled: true, implemented: true, required: ["MARKET_DATA_PROVIDER", "MARKET_DATA_API_KEY"],
      candidateProviders: ["Finnhub (set MARKET_DATA_PROVIDER=finnhub & MARKET_DATA_API_KEY)", "Built-in synthetic demo quotes (default when unconfigured)"],
      caveats: ["Label delayed/synthetic quotes and market-closed periods", "Co-occurrence with events is not causation", "Covers Defense, Medical, Tech, Education, Finance, and Hardware sectors"],
    }),
    mk({
      id: "forecasts", name: "Community forecasts", flag: "FEATURE_FORECASTS", enabled: f.forecasts, required: [],
      candidateProviders: ["Built-in (not implemented in this build)"],
      caveats: ["Requires explicit resolution criteria", "Votes are opinions, not event probabilities", "Kept separate from verified reporting"],
    }),
  ];
}
