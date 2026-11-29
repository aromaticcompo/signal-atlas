import "server-only";
import { db } from "@/lib/db/client";
import {
  EXCHANGE_META,
  EXCHANGES,
  generateSyntheticQuote,
  isExchangeOpen,
  isUsMarketOpen,
  SECTOR_META,
  SECTORS,
  TICKERS,
  type Exchange,
  type ExchangeOverview,
  type MarketsPayload,
  type Sector,
  type SectorEventSummary,
  type SectorOverview,
  type StockQuote,
} from "@/lib/domain/markets";
import type { Category } from "@/lib/domain/types";
import { mode } from "./queries";

const WINDOW_HOURS: Record<string, number> = {
  "24h": 24,
  "72h": 72,
  "7d": 168,
  "30d": 720,
};

interface CachedLiveQuote {
  price: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  fetchedAt: number;
}

const liveCache = new Map<string, CachedLiveQuote>();
const CACHE_TTL_MS = 60_000;

async function fetchFinnhubQuote(symbol: string, apiKey: string): Promise<CachedLiveQuote | null> {
  const cached = liveCache.get(symbol);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached;
  try {
    const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(apiKey)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const d = (await res.json()) as { c?: number; d?: number; dp?: number; h?: number; l?: number };
    if (typeof d.c !== "number" || d.c <= 0) return null;
    const q: CachedLiveQuote = {
      price: Math.round(d.c * 100) / 100,
      change: Math.round((d.d ?? 0) * 100) / 100,
      changePct: Math.round((d.dp ?? 0) * 100) / 100,
      dayHigh: Math.round((d.h ?? d.c) * 100) / 100,
      dayLow: Math.round((d.l ?? d.c) * 100) / 100,
      fetchedAt: Date.now(),
    };
    liveCache.set(symbol, q);
    return q;
  } catch {
    return null;
  }
}

async function loadQuotes(now: Date): Promise<{ quotes: StockQuote[]; mode: "live" | "synthetic"; provider: string }> {
  const provider = process.env.MARKET_DATA_PROVIDER?.trim().toLowerCase() ?? "";
  const apiKey = process.env.MARKET_DATA_API_KEY?.trim() ?? "";

  const synthetic = TICKERS.map((t) => generateSyntheticQuote(t, now));

  if (provider === "finnhub" && apiKey) {
    const liveResults = await Promise.all(
      synthetic.map(async (base) => {
        const live = await fetchFinnhubQuote(base.symbol, apiKey);
        if (!live) return null;
        const history30d = base.history30d.map((pt, idx) =>
          idx === base.history30d.length - 1 ? { ...pt, close: live.price } : pt,
        );
        return { ...base, price: live.price, change: live.change, changePct: live.changePct, dayHigh: live.dayHigh, dayLow: live.dayLow, history30d };
      }),
    );
    const anyLive = liveResults.some(Boolean);
    if (anyLive) {
      return {
        quotes: synthetic.map((s, i) => liveResults[i] ?? s),
        mode: "live",
        provider: "Finnhub",
      };
    }
  }

  return {
    quotes: synthetic,
    mode: "synthetic",
    provider: "SignalAtlas synthetic market feed",
  };
}

interface RecentEventRow {
  id: string;
  title: string;
  category: Category;
  severity_level: number | null;
  country_codes: string[];
  last_published_at: Date | null;
}

async function loadRecentWorldEvents(hours: number): Promise<RecentEventRow[]> {
  try {
    const cutoff = new Date(Date.now() - hours * 3_600_000);
    return await db()<RecentEventRow[]>`
      SELECT id, title, category, severity_level, country_codes, last_published_at
      FROM events
      WHERE dataset = ${mode()}
        AND publication_state = 'published'
        AND verification_status <> 'retracted'
        AND coalesce(last_published_at, first_seen_at) >= ${cutoff}
      ORDER BY coalesce(severity_level, 0) DESC, last_published_at DESC NULLS LAST
      LIMIT 200`;
  } catch {
    return [];
  }
}

export async function getMarketsOverview(opts: { sector?: Sector; exchange?: Exchange; q?: string; window?: string } = {}): Promise<MarketsPayload> {
  const now = new Date();
  const windowKey = opts.window && WINDOW_HOURS[opts.window] ? opts.window : "72h";
  const hours = WINDOW_HOURS[windowKey];

  const [{ quotes: allQuotes, mode: marketMode, provider }, worldEvents] = await Promise.all([
    loadQuotes(now),
    loadRecentWorldEvents(hours),
  ]);

  const activeCountries = new Set<string>();
  let highSeverityEvents = 0;
  for (const e of worldEvents) {
    if ((e.severity_level ?? 0) >= 3) highSeverityEvents++;
    for (const c of e.country_codes ?? []) activeCountries.add(c);
  }

  const exchanges: ExchangeOverview[] = EXCHANGES.map((exchangeId) => {
    const meta = EXCHANGE_META[exchangeId];
    const eq = allQuotes.filter((q) => q.exchange === exchangeId);
    const avgChangePct = eq.length ? Math.round((eq.reduce((s, x) => s + x.changePct, 0) / eq.length) * 100) / 100 : 0;
    return {
      exchange: exchangeId,
      name: meta.name,
      shortName: meta.shortName,
      region: meta.region,
      currency: meta.currency,
      currencySymbol: meta.currencySymbol,
      isOpen: isExchangeOpen(exchangeId, now),
      avgChangePct,
      gainers: eq.filter((x) => x.changePct > 0).length,
      losers: eq.filter((x) => x.changePct < 0).length,
      tickerCount: eq.length,
    };
  });

  const sectors: SectorOverview[] = SECTORS.map((sectorId) => {
    const meta = SECTOR_META[sectorId];
    const sq = allQuotes.filter((q) => q.sector === sectorId);
    const avgChangePct = sq.length ? Math.round((sq.reduce((s, x) => s + x.changePct, 0) / sq.length) * 100) / 100 : 0;
    const gainers = sq.filter((x) => x.changePct > 0).length;
    const losers = sq.filter((x) => x.changePct < 0).length;
    const sortedMovers = [...sq].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    const topMover = sortedMovers[0] ? { symbol: sortedMovers[0].symbol, changePct: sortedMovers[0].changePct } : null;

    // Equal-weighted normalized index sparkline (base 100 at day 0).
    const days = sq[0]?.history30d.length ?? 0;
    const sparkline: number[] = [];
    for (let i = 0; i < days; i++) {
      let sum = 0;
      for (const q of sq) {
        const start = q.history30d[0]?.close || 1;
        sum += (q.history30d[i].close / start) * 100;
      }
      sparkline.push(Math.round((sum / Math.max(1, sq.length)) * 100) / 100);
    }

    const matchingEvents = worldEvents.filter(
      (e) => meta.relatedCategories.includes(e.category) || e.country_codes.some((c) => meta.watchCountries.includes(c)),
    );
    const relatedEvents: SectorEventSummary[] = matchingEvents.slice(0, 5).map((e) => ({
      id: e.id,
      title: e.title,
      category: e.category,
      severityLevel: e.severity_level,
      countryCodes: e.country_codes,
      lastPublishedAt: e.last_published_at?.toISOString() ?? null,
    }));

    return {
      sector: sectorId,
      label: meta.label,
      shortLabel: meta.shortLabel,
      color: meta.color,
      description: meta.description,
      avgChangePct,
      gainers,
      losers,
      tickerCount: sq.length,
      topMover,
      sparkline,
      relatedEventCount: matchingEvents.length,
      highSeverityEventCount: matchingEvents.filter((e) => (e.severity_level ?? 0) >= 3).length,
      relatedEvents,
    };
  });

  const qLower = opts.q?.trim().toLowerCase() ?? "";
  const quotes = allQuotes.filter((item) => {
    if (opts.sector && item.sector !== opts.sector) return false;
    if (opts.exchange && item.exchange !== opts.exchange) return false;
    if (qLower && !item.symbol.toLowerCase().includes(qLower) && !item.name.toLowerCase().includes(qLower)) return false;
    return true;
  });

  return {
    mode: marketMode,
    provider,
    asOf: now.toISOString(),
    marketOpen: isUsMarketOpen(now),
    window: windowKey,
    exchanges,
    sectors,
    quotes,
    worldActivity: {
      totalEvents: worldEvents.length,
      highSeverityEvents,
      activeCountries: activeCountries.size,
    },
  };
}
