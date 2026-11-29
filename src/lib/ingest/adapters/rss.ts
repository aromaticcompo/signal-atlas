// Publisher RSS/Atom feeds. One adapter instance per registered feed
// (config/sources.json), so each feed has its own schedule, health and policy.
// Uses conditional requests and honours the feed's <ttl> and HTTP
// Cache-Control max-age as a minimum polling interval. Stores headline,
// short excerpt, link and time; never full articles.
import { sanitizeText } from "@/lib/domain/text";
import type { SourceType } from "@/lib/domain/types";
import { safeFetch } from "../safe-fetch";
import type { FetchContext, FetchResult, NormalizedDocument, RawRecord, SourceAdapter, TimeWindow } from "../types";

export interface RssFeedConfig {
  id: string;
  name: string;
  url: string;
  kind: SourceAdapter["kind"];
  sourceType: SourceType;
  enabled: boolean;
  refreshSeconds: number;
  minRefreshSeconds: number;
  expectedDelay: string;
  allowedUses: string;
  redistribution: string;
  attribution: string;
  exportAllowed: boolean;
}

interface Item { title: string; link: string; guid: string; pubDate: string | null; description: string | null; source: string }

function tag(xml: string, name: string): string | null {
  const open = xml.search(new RegExp("<" + name + "(\\s[^>]*)?>", "i"));
  if (open < 0) return null;
  const start = xml.indexOf(">", open) + 1;
  const end = xml.toLowerCase().indexOf("</" + name.toLowerCase() + ">", start);
  if (end < 0) return null;
  let v = xml.slice(start, end).trim();
  if (v.startsWith("<![CDATA[")) v = v.slice(9, v.lastIndexOf("]]>"));
  return v.trim();
}

export function parseFeed(xml: string, fallbackName: string): { items: Item[]; ttlSeconds: number | null } {
  const head = xml.split(/<item[\s>]|<entry[\s>]/i)[0];
  const channelTitle = sanitizeText(tag(head, "title"), 120) ?? fallbackName;
  const ttl = Number(tag(head, "ttl"));
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) ?? [];
  const items = blocks.slice(0, 200).map((b) => {
    const atomLink = b.match(/<link[^>]*href="([^"]+)"/i)?.[1];
    const link = (tag(b, "link") || atomLink || "").trim();
    return {
      title: tag(b, "title") ?? "",
      link,
      guid: tag(b, "guid") ?? tag(b, "id") ?? link,
      pubDate: tag(b, "pubDate") ?? tag(b, "published") ?? tag(b, "updated") ?? tag(b, "dc:date"),
      description: tag(b, "description") ?? tag(b, "summary"),
      source: channelTitle,
    };
  });
  return { items, ttlSeconds: Number.isFinite(ttl) && ttl > 0 ? ttl * 60 : null };
}

export function maxAgeSeconds(cacheControl: string | null): number | null {
  const m = cacheControl?.match(/max-age=(\d+)/i);
  return m ? Number(m[1]) : null;
}

export function createRssAdapter(cfg: RssFeedConfig): SourceAdapter {
  const host = new URL(cfg.url).hostname;
  return {
    id: cfg.id,
    name: cfg.name,
    kind: cfg.kind,
    dataset: "connected",
    homepage: `https://${host}/`,
    async fetchUpdates(cursor: unknown, window: TimeWindow, ctx: FetchContext): Promise<FetchResult> {
      const res = await safeFetch(cfg.url, {
        allowedHosts: [host],
        accept: ["application/rss+xml", "application/atom+xml", "application/xml", "text/xml", "text/"],
        etag: ctx.etag, lastModified: ctx.lastModified, timeoutMs: 20_000, maxBytes: 3_000_000, signal: ctx.signal,
      });
      const providerMin = maxAgeSeconds(res.cacheControl);
      if (res.notModified) {
        return { records: [], nextCursor: cursor ?? null, notModified: true, etag: res.etag, lastModified: res.lastModified, providerMinIntervalSeconds: providerMin };
      }
      const { items, ttlSeconds } = parseFeed(res.body, cfg.name);
      const records: RawRecord[] = [];
      for (const it of items) {
        const t = it.pubDate ? Date.parse(it.pubDate) : NaN;
        if (Number.isFinite(t) && t < window.from.getTime()) continue; // overlapping window handled by caller
        records.push({ externalId: `${host}:${it.guid}`.slice(0, 480), payload: it });
      }
      return {
        records, nextCursor: { lastFetch: ctx.now.toISOString() }, etag: res.etag, lastModified: res.lastModified,
        providerMinIntervalSeconds: Math.max(providerMin ?? 0, ttlSeconds ?? 0) || null,
      };
    },
    normalize(raw: RawRecord): NormalizedDocument | null {
      const it = raw.payload as Item;
      const title = sanitizeText(it.title, 400);
      if (!title || !/^https?:\/\//.test(it.link)) return null;
      const t = it.pubDate ? new Date(it.pubDate) : null;
      return {
        externalId: raw.externalId, url: it.link, title, excerpt: sanitizeText(it.description, 400),
        publisher: it.source, publisherDomain: new URL(it.link).hostname, language: null, sourceType: cfg.sourceType,
        publishedAt: t && !Number.isNaN(t.getTime()) ? t : null, metadata: { feed: cfg.url },
      };
    },
    getHealth: () => ({ configured: cfg.enabled, missingConfig: cfg.enabled ? [] : ["enable in config/sources.json"] }),
    getAttribution: () => cfg.attribution,
    getUsagePolicy: () => ({
      documentationUrl: cfg.url, authRequired: "None (public feed)", allowedUses: cfg.allowedUses, redistribution: cfg.redistribution,
      attribution: cfg.attribution, rateLimit: `No published limit; polled no faster than every ${cfg.minRefreshSeconds}s, honouring <ttl> and Cache-Control`,
      refreshSeconds: cfg.refreshSeconds, minRefreshSeconds: cfg.minRefreshSeconds, mode: "poll", expectedDelay: cfg.expectedDelay,
      retention: "Headline, short excerpt, link, timestamps", storeRawContent: false, exportAllowed: cfg.exportAllowed,
    }),
  };
}
