import type { Dataset, Precision, SourceType, TimePrecision } from "@/lib/domain/types";

export interface TimeWindow {
  from: Date;
  to: Date;
}

export interface RawRecord {
  externalId: string;
  payload: unknown;
}

export interface FetchContext {
  now: Date;
  etag?: string | null;
  lastModified?: string | null;
  signal?: AbortSignal;
}

export interface FetchResult {
  records: RawRecord[];
  /** Opaque checkpoint persisted in source_health.checkpoint. */
  nextCursor: unknown;
  notModified?: boolean;
  /** Provider-signalled minimum seconds before the next poll (RSS ttl, Cache-Control, Retry-After). */
  providerMinIntervalSeconds?: number | null;
  etag?: string | null;
  lastModified?: string | null;
}

/** Provider-neutral document produced by adapter.normalize(). */
export interface NormalizedDocument {
  externalId: string;
  url: string;
  title: string;
  excerpt: string | null;
  rawContent?: string | null;
  publisher: string;
  publisherDomain: string;
  language: string | null;
  sourceType: SourceType;
  publishedAt: Date | null;
  /** When the provider says it indexed / first saw the item, if it exposes that. */
  providerIndexedAt?: Date | null;
  /** Structured providers may know when the event happened. */
  eventTime?: { start: Date | null; end?: Date | null; precision: TimePrecision };
  /** Structured providers may supply a location; text geocoding is used otherwise. */
  location?: { name: string | null; countryCode: string | null; lat: number | null; lng: number | null; precision: Precision; method: string };
  countryHints?: string[];
  syndicatedFrom?: string | null;
  /** This document retracts/corrects an earlier one. */
  retracts?: { url?: string; externalId?: string; note: string } | null;
  metadata?: Record<string, unknown>;
}

export interface UsagePolicy {
  documentationUrl: string;
  authRequired: string;
  allowedUses: string;
  redistribution: string;
  attribution: string;
  rateLimit: string;
  /** Default polling interval. Operators may raise or lower it, never below minRefreshSeconds. */
  refreshSeconds: number;
  /** Fastest polling the provider's terms/rate limits allow (our floor is never lower). */
  minRefreshSeconds: number;
  mode: "poll" | "stream";
  expectedDelay: string;
  retention: string;
  storeRawContent: boolean;
  exportAllowed: boolean;
}

export interface AdapterHealth {
  configured: boolean;
  missingConfig: string[];
  note?: string;
}

/** Long-lived push sources (e.g. WebSocket feeds). The worker supervises and reconnects. */
export interface StreamSubscription {
  subscribe(onRecord: (raw: RawRecord) => Promise<void>, signal: AbortSignal): Promise<void>;
}

export interface SourceAdapter {
  id: string;
  name: string;
  kind: "news_discovery" | "humanitarian" | "conflict_dataset" | "official" | "aircraft" | "maritime" | "markets" | "synthetic";
  dataset: Dataset;
  homepage: string;
  fetchUpdates(cursor: unknown, window: TimeWindow, ctx: FetchContext): Promise<FetchResult>;
  normalize(raw: RawRecord): NormalizedDocument | null;
  getHealth(): AdapterHealth;
  getAttribution(): string;
  getUsagePolicy(): UsagePolicy;
  /** Present only for mode "stream" adapters. */
  stream?: StreamSubscription;
}
