// ReliefWeb API v2 adapter (humanitarian reports, OCHA).
// Docs: https://apidoc.reliefweb.int/
// Requires RELIEFWEB_APPNAME: ReliefWeb requires a pre-approved appname for API access.
import { findCountries } from "@/lib/domain/geo";
import { sanitizeText } from "@/lib/domain/text";
import { credential } from "@/lib/service/credentials";
import { safeFetch } from "../safe-fetch";
import type { FetchContext, FetchResult, NormalizedDocument, RawRecord, SourceAdapter, TimeWindow } from "../types";

interface RwReport {
  id: string | number;
  fields: {
    title: string;
    url_alias?: string;
    url?: string;
    body?: string;
    date?: { created?: string; original?: string };
    source?: { name: string; shortname?: string; homepage?: string }[];
    primary_country?: { name: string };
    country?: { name: string }[];
    language?: { code: string }[];
    format?: { name: string }[];
  };
}

export const reliefwebAdapter: SourceAdapter = {
  id: "reliefweb",
  name: "ReliefWeb (humanitarian reports)",
  kind: "humanitarian",
  dataset: "connected",
  homepage: "https://reliefweb.int/",
  async fetchUpdates(cursor: unknown, window: TimeWindow, ctx: FetchContext): Promise<FetchResult> {
    const appname = credential("RELIEFWEB_APPNAME");
    if (!appname) throw new Error("RELIEFWEB_APPNAME is not configured");
    const c = (cursor ?? {}) as { until?: string };
    const from = c.until ? new Date(Date.parse(c.until) - 2 * 3_600_000) : window.from; // 2h overlap
    const res = await safeFetch(`https://api.reliefweb.int/v2/reports?appname=${encodeURIComponent(appname)}&preset=latest&limit=100&profile=full&filter[field]=date.created&filter[value][from]=${encodeURIComponent(from.toISOString())}`, {
      allowedHosts: ["api.reliefweb.int"],
      accept: ["application/json"],
      timeoutMs: 30_000,
      signal: ctx.signal,
    });
    const data = JSON.parse(res.body) as { data?: RwReport[] };
    return {
      records: (data.data ?? []).map((d) => ({ externalId: String(d.id), payload: d })),
      nextCursor: { until: ctx.now.toISOString() },
    };
  },
  normalize(raw: RawRecord): NormalizedDocument | null {
    const r = raw.payload as RwReport;
    const f = r.fields;
    const url = f.url_alias || f.url;
    const title = sanitizeText(f.title, 400);
    if (!url || !title) return null;
    const src = f.source?.[0];
    const countries = [f.primary_country?.name, ...(f.country ?? []).map((c) => c.name)].filter(Boolean).join(" ");
    return {
      externalId: String(r.id),
      url,
      title,
      excerpt: sanitizeText(f.body, 480),
      publisher: src?.shortname || src?.name || "ReliefWeb",
      publisherDomain: src?.homepage ? new URL(src.homepage).hostname : "reliefweb.int",
      language: f.language?.[0]?.code ?? null,
      sourceType: "humanitarian_report",
      publishedAt: f.date?.original ? new Date(f.date.original) : f.date?.created ? new Date(f.date.created) : null,
      countryHints: findCountries(countries),
      metadata: { format: f.format?.[0]?.name ?? null, via: "ReliefWeb" },
    };
  },
  getHealth: () => {
    const missing = credential("RELIEFWEB_APPNAME") ? [] : ["RELIEFWEB_APPNAME"];
    return { configured: missing.length === 0, missingConfig: missing, note: "Request an approved appname from ReliefWeb." };
  },
  getAttribution: () => "Humanitarian reports via ReliefWeb (OCHA). Each report is attributed to its original publishing organization.",
  getUsagePolicy: () => ({
    documentationUrl: "https://apidoc.reliefweb.int/",
    authRequired: "Pre-approved appname parameter",
    allowedUses: "Per ReliefWeb terms; content copyright remains with each source organization",
    redistribution: "Link to original reports; check each source organization's terms before redistributing text",
    attribution: "Credit the original source organization and ReliefWeb",
    rateLimit: "1000 calls/day per appname; SignalAtlas polls every 30 minutes",
    refreshSeconds: 1800,
    minRefreshSeconds: 900, // 1000 calls/day per appname
    mode: "poll",
    expectedDelay: "Minutes to hours after publication by source",
    retention: "Metadata and short excerpts only",
    storeRawContent: false,
    exportAllowed: false,
  }),
};
