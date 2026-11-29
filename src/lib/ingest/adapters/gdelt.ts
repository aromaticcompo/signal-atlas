// GDELT DOC 2.0 API adapter (news discovery metadata).
// Docs: https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/
// GDELT provides article metadata (URL, title, domain, language, first-seen
// time, publisher country). It does NOT provide article text or event
// location; `sourcecountry` is the publisher's country and is never used as
// an incident location. We store metadata + links only.
import { sanitizeText } from "@/lib/domain/text";
import { safeFetch } from "../safe-fetch";
import type { FetchContext, FetchResult, NormalizedDocument, RawRecord, SourceAdapter, TimeWindow } from "../types";

interface GdeltArticle {
  url: string;
  title: string;
  seendate: string; // 20261129T121500Z
  domain: string;
  language?: string;
  sourcecountry?: string;
}

const DEFAULT_QUERY =
  '(airstrike OR "drone strike" OR shelling OR clashes OR ceasefire OR sanctions OR "humanitarian" OR protesters OR "power outage" OR militants) sourcelang:english';

const fmt = (d: Date) => d.toISOString().replace(/[-:T]/g, "").slice(0, 14);
const parseSeen = (s: string) => {
  const m = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
};

export const gdeltAdapter: SourceAdapter = {
  id: "gdelt-doc",
  name: "GDELT DOC 2.0 (news discovery)",
  kind: "news_discovery",
  dataset: "connected",
  homepage: "https://www.gdeltproject.org/",
  async fetchUpdates(cursor: unknown, window: TimeWindow, ctx: FetchContext): Promise<FetchResult> {
    const c = (cursor ?? {}) as { until?: string };
    // overlap 30 min with the previous run to catch late-indexed articles
    const from = c.until ? new Date(Math.max(window.from.getTime(), Date.parse(c.until) - 30 * 60_000)) : window.from;
    const to = ctx.now;
    const params = new URLSearchParams({
      query: process.env.GDELT_QUERY || DEFAULT_QUERY,
      mode: "ArtList",
      format: "json",
      maxrecords: "250",
      sort: "DateAsc",
      startdatetime: fmt(from),
      enddatetime: fmt(to),
    });
    const res = await safeFetch(`https://api.gdeltproject.org/api/v2/doc/doc?${params}`, {
      allowedHosts: ["api.gdeltproject.org"],
      accept: ["application/json", "text/"],
      timeoutMs: 30_000,
      maxBytes: 4_000_000,
      retries: 2,
      backoffBaseMs: 12_000, // GDELT asks for >= 5 s between requests; jitter halves the base
      signal: ctx.signal,
    });
    let articles: GdeltArticle[] = [];
    const body = res.body.trim();
    if (body.startsWith("{")) {
      articles = (JSON.parse(body) as { articles?: GdeltArticle[] }).articles ?? [];
    } else if (body) {
      // GDELT returns plain-text errors (e.g. rate limit, bad query) with 200 OK
      throw new Error(`GDELT returned a non-JSON response: ${body.slice(0, 160)}`);
    }
    return {
      records: articles.map((a) => ({ externalId: a.url, payload: a })),
      nextCursor: { until: to.toISOString() },
    };
  },
  normalize(raw: RawRecord): NormalizedDocument | null {
    const a = raw.payload as GdeltArticle;
    const title = sanitizeText(a.title, 400);
    if (!a.url || !title) return null;
    return {
      externalId: a.url,
      url: a.url,
      title,
      excerpt: null,
      publisher: a.domain,
      publisherDomain: a.domain,
      language: a.language ?? null,
      sourceType: "news",
      // GDELT exposes when *it* first saw the article, not when it was published.
      publishedAt: null,
      providerIndexedAt: parseSeen(a.seendate),
      metadata: { publisherCountry: a.sourcecountry ?? null, gdeltSeenDate: a.seendate },
    };
  },
  getHealth: () => ({ configured: process.env.GDELT_ENABLED !== "false", missingConfig: [] }),
  getAttribution: () => "News discovery metadata from The GDELT Project (gdeltproject.org). Headlines and articles belong to their publishers.",
  getUsagePolicy: () => ({
    documentationUrl: "https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/",
    authRequired: "None",
    allowedUses: "GDELT states its data is free and open for academic, commercial and governmental use; verify current terms at gdeltproject.org/about.html before commercial deployment.",
    redistribution: "GDELT metadata may be redistributed with attribution. Linked article content belongs to publishers and is not stored or redistributed.",
    attribution: "Cite The GDELT Project with a link to gdeltproject.org",
    rateLimit: "Roughly 1 request per 5 seconds; SignalAtlas polls every 15 minutes",
    refreshSeconds: 900,
    minRefreshSeconds: 300, // GDELT asks for >= 5 s between requests; we poll far less often
    mode: "poll",
    expectedDelay: "~15 minutes from publication to indexing",
    retention: "Metadata retained; no article bodies stored",
    storeRawContent: false,
    exportAllowed: true,
  }),
};
