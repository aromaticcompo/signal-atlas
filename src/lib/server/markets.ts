import "server-only";
import { db } from "@/lib/db/client";
import {
  EXCHANGE_META,
  EXCHANGES,
  generateSyntheticQuote,
  googleFinanceSymbol,
  isExchangeOpen,
  isUsMarketOpen,
  SECTOR_META,
  SECTORS,
  TICKERS,
  type Exchange,
  type ExchangeOverview,
  type MarketsPayload,
  type MarketTick,
  type MarketTicksPayload,
  type QuoteSource,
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

interface LiveQuoteData {
  price: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  volumeM?: number;
  source: Exclude<QuoteSource, "synthetic">;
  fetchedAt: number;
}

const quoteCache = new Map<string, LiveQuoteData>();
const CACHE_TTL_MS = 8_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** Fetch batched live quotes from Yahoo Finance v7 quote endpoint. */
async function fetchYahooBatch(symbols: string[]): Promise<Map<string, LiveQuoteData>> {
  const out = new Map<string, LiveQuoteData>();
  const chunkSize = 35;
  const chunks: string[][] = [];
  for (let i = 0; i < symbols.length; i += chunkSize) chunks.push(symbols.slice(i, i + chunkSize));

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(chunk.join(","))}`;
        const res = await fetch(url, {
          headers: { "user-agent": UA, accept: "application/json" },
          signal: AbortSignal.timeout(3500),
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          quoteResponse?: {
            result?: {
              symbol?: string;
              regularMarketPrice?: number;
              regularMarketChange?: number;
              regularMarketChangePercent?: number;
              regularMarketDayHigh?: number;
              regularMarketDayLow?: number;
              regularMarketVolume?: number;
            }[];
          };
        };
        const now = Date.now();
        for (const r of json.quoteResponse?.result ?? []) {
          if (!r.symbol || typeof r.regularMarketPrice !== "number" || r.regularMarketPrice <= 0) continue;
          const q: LiveQuoteData = {
            price: round2(r.regularMarketPrice),
            change: round2(r.regularMarketChange ?? 0),
            changePct: round2(r.regularMarketChangePercent ?? 0),
            dayHigh: round2(r.regularMarketDayHigh ?? r.regularMarketPrice),
            dayLow: round2(r.regularMarketDayLow ?? r.regularMarketPrice),
            volumeM: typeof r.regularMarketVolume === "number" ? round2(r.regularMarketVolume / 1_000_000) : undefined,
            source: "yahoo",
            fetchedAt: now,
          };
          out.set(r.symbol, q);
          quoteCache.set(r.symbol, q);
        }
      } catch {
        // Yahoo batch unavailable or rate-limited; fallback providers handle remaining symbols.
      }
    }),
  );
  return out;
}

/** Fallback live quote from Yahoo Finance v8 chart endpoint (no crumb required). */
async function fetchYahooChartQuote(symbol: string): Promise<LiveQuoteData | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=2d`;
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "application/json" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      chart?: {
        result?: {
          meta?: {
            regularMarketPrice?: number;
            chartPreviousClose?: number;
            previousClose?: number;
            regularMarketDayHigh?: number;
            regularMarketDayLow?: number;
            regularMarketVolume?: number;
          };
        }[];
      };
    };
    const meta = json.chart?.result?.[0]?.meta;
    if (!meta || typeof meta.regularMarketPrice !== "number" || meta.regularMarketPrice <= 0) return null;
    const prev = meta.previousClose ?? meta.chartPreviousClose ?? meta.regularMarketPrice;
    const change = round2(meta.regularMarketPrice - prev);
    const changePct = prev > 0 ? round2((change / prev) * 100) : 0;
    const q: LiveQuoteData = {
      price: round2(meta.regularMarketPrice),
      change,
      changePct,
      dayHigh: round2(meta.regularMarketDayHigh ?? Math.max(meta.regularMarketPrice, prev)),
      dayLow: round2(meta.regularMarketDayLow ?? Math.min(meta.regularMarketPrice, prev)),
      volumeM: typeof meta.regularMarketVolume === "number" ? round2(meta.regularMarketVolume / 1_000_000) : undefined,
      source: "yahoo",
      fetchedAt: Date.now(),
    };
    quoteCache.set(symbol, q);
    return q;
  } catch {
    return null;
  }
}

/** Fetch live quote from Google Finance quote page metadata attributes. */
async function fetchGoogleFinanceQuote(symbol: string, exchange: Exchange): Promise<LiveQuoteData | null> {
  try {
    const gSym = googleFinanceSymbol(symbol, exchange);
    const url = `https://www.google.com/finance/quote/${encodeURIComponent(gSym)}`;
    const res = await fetch(url, {
      headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const priceMatch = html.match(/data-last-price="([0-9.]+)"/);
    if (!priceMatch) return null;
    const price = Number(priceMatch[1]);
    if (!Number.isFinite(price) || price <= 0) return null;
    const prevMatch = html.match(/data-previous-close="([0-9.]+)"/) ?? html.match(/Previous close<\/div>[^<]*<div[^>]*>[^0-9]*([0-9,]+(?:\.[0-9]+)?)/i);
    const prevClose = prevMatch ? Number(prevMatch[1].replace(/,/g, "")) : price;
    const change = round2(price - prevClose);
    const changePct = prevClose > 0 ? round2((change / prevClose) * 100) : 0;
    const q: LiveQuoteData = {
      price: round2(price),
      change,
      changePct,
      dayHigh: round2(Math.max(price, prevClose)),
      dayLow: round2(Math.min(price, prevClose)),
      source: "google",
      fetchedAt: Date.now(),
    };
    quoteCache.set(symbol, q);
    return q;
  } catch {
    return null;
  }
}

/** Optional Finnhub adapter when MARKET_DATA_PROVIDER=finnhub and MARKET_DATA_API_KEY are set. */
async function fetchFinnhubQuote(symbol: string, apiKey: string): Promise<LiveQuoteData | null> {
  try {
    const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(apiKey)}`, {
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const d = (await res.json()) as { c?: number; d?: number; dp?: number; h?: number; l?: number };
    if (typeof d.c !== "number" || d.c <= 0) return null;
    const q: LiveQuoteData = {
      price: round2(d.c),
      change: round2(d.d ?? 0),
      changePct: round2(d.dp ?? 0),
      dayHigh: round2(d.h ?? d.c),
      dayLow: round2(d.l ?? d.c),
      source: "finnhub",
      fetchedAt: Date.now(),
    };
    quoteCache.set(symbol, q);
    return q;
  } catch {
    return null;
  }
}

interface LoadedQuotes {
  quotes: StockQuote[];
  mode: "live" | "mixed" | "synthetic";
  provider: string;
}

let inflightQuotes: Promise<LoadedQuotes> | null = null;
let lastLoaded: { data: LoadedQuotes; at: number } | null = null;

async function loadQuotesUncached(now: Date): Promise<LoadedQuotes> {
  const providerPref = process.env.MARKET_DATA_PROVIDER?.trim().toLowerCase() ?? "yahoo+google";
  const apiKey = process.env.MARKET_DATA_API_KEY?.trim() ?? "";

  const synthetic = TICKERS.map((t) => generateSyntheticQuote(t, now));
  const freshMap = new Map<string, LiveQuoteData>();
  const staleDefs: typeof TICKERS[number][] = [];

  for (const def of TICKERS) {
    const cached = quoteCache.get(def.symbol);
    if (cached && now.getTime() - cached.fetchedAt < CACHE_TTL_MS) {
      freshMap.set(def.symbol, cached);
    } else {
      staleDefs.push(def);
    }
  }

  if (staleDefs.length > 0 && providerPref !== "synthetic") {
    if (providerPref === "finnhub" && apiKey) {
      const usDefs = staleDefs.filter((d) => d.exchange === "NASDAQ" || d.exchange === "NYSE");
      await Promise.all(
        usDefs.map(async (d) => {
          const q = await fetchFinnhubQuote(d.symbol, apiKey);
          if (q) freshMap.set(d.symbol, q);
        }),
      );
    }

    // Primary global batch via Yahoo Finance v7
    const remainingAfterFinnhub = staleDefs.filter((d) => !freshMap.has(d.symbol));
    if (remainingAfterFinnhub.length > 0) {
      const yahooBatch = await fetchYahooBatch(remainingAfterFinnhub.map((d) => d.symbol));
      for (const [sym, q] of yahooBatch) freshMap.set(sym, q);
    }

    // Fallback for any still-missing symbols: alternate Yahoo v8 chart + Google Finance (bounded concurrency)
    const stillMissing = staleDefs.filter((d) => !freshMap.has(d.symbol));
    if (stillMissing.length > 0) {
      const batchLimit = stillMissing.slice(0, 24); // keep serverless response well under 4s
      const concurrency = 8;
      for (let i = 0; i < batchLimit.length; i += concurrency) {
        const slice = batchLimit.slice(i, i + concurrency);
        await Promise.all(
          slice.map(async (d) => {
            const q = (await fetchGoogleFinanceQuote(d.symbol, d.exchange)) ?? (await fetchYahooChartQuote(d.symbol));
            if (q) freshMap.set(d.symbol, q);
          }),
        );
      }
    }
  }

  const sourcesUsed = new Set<QuoteSource>();
  const quotes: StockQuote[] = synthetic.map((base) => {
    const live = freshMap.get(base.symbol) ?? quoteCache.get(base.symbol);
    if (!live) {
      sourcesUsed.add("synthetic");
      return base;
    }
    sourcesUsed.add(live.source);
    const history30d = base.history30d.map((pt, idx) =>
      idx === base.history30d.length - 1 ? { ...pt, close: live.price } : pt,
    );
    return {
      ...base,
      price: live.price,
      change: live.change,
      changePct: live.changePct,
      dayHigh: live.dayHigh,
      dayLow: live.dayLow,
      volumeM: live.volumeM ?? base.volumeM,
      quoteSource: live.source,
      history30d,
    };
  });

  const liveCount = quotes.filter((q) => q.quoteSource !== "synthetic").length;
  const marketMode: LoadedQuotes["mode"] =
    liveCount === quotes.length ? "live" : liveCount > 0 ? "mixed" : "synthetic";

  const labels: string[] = [];
  if (sourcesUsed.has("yahoo")) labels.push("Yahoo Finance");
  if (sourcesUsed.has("google")) labels.push("Google Finance");
  if (sourcesUsed.has("finnhub")) labels.push("Finnhub");
  if (sourcesUsed.has("synthetic") && labels.length === 0) labels.push("SignalAtlas synthetic feed");

  return {
    quotes,
    mode: marketMode,
    provider: labels.join(" + "),
  };
}

async function loadQuotes(now: Date): Promise<LoadedQuotes> {
  if (lastLoaded && now.getTime() - lastLoaded.at < CACHE_TTL_MS) {
    return lastLoaded.data;
  }
  if (!inflightQuotes) {
    inflightQuotes = loadQuotesUncached(now)
      .then((data) => {
        lastLoaded = { data, at: Date.now() };
        return data;
      })
      .finally(() => {
        inflightQuotes = null;
      });
  }
  return inflightQuotes;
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

function buildExchanges(allQuotes: StockQuote[], now: Date): ExchangeOverview[] {
  return EXCHANGES.map((exchangeId) => {
    const meta = EXCHANGE_META[exchangeId];
    const eq = allQuotes.filter((q) => q.exchange === exchangeId);
    const avgChangePct = eq.length ? round2(eq.reduce((s, x) => s + x.changePct, 0) / eq.length) : 0;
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
}

/** Lightweight real-time ticks endpoint (no DB query, no 30d history arrays). */
export async function getMarketTicks(): Promise<MarketTicksPayload> {
  const now = new Date();
  const { quotes, mode: marketMode, provider } = await loadQuotes(now);
  const exchanges = buildExchanges(quotes, now);
  const sectors = SECTORS.map((sectorId) => {
    const sq = quotes.filter((q) => q.sector === sectorId);
    const avgChangePct = sq.length ? round2(sq.reduce((s, x) => s + x.changePct, 0) / sq.length) : 0;
    const sortedMovers = [...sq].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    return {
      sector: sectorId,
      avgChangePct,
      gainers: sq.filter((x) => x.changePct > 0).length,
      losers: sq.filter((x) => x.changePct < 0).length,
      topMover: sortedMovers[0] ? { symbol: sortedMovers[0].symbol, changePct: sortedMovers[0].changePct } : null,
    };
  });
  const ticks: MarketTick[] = quotes.map((q) => ({
    symbol: q.symbol,
    price: q.price,
    change: q.change,
    changePct: q.changePct,
    dayHigh: q.dayHigh,
    dayLow: q.dayLow,
    volumeM: q.volumeM,
    quoteSource: q.quoteSource,
  }));
  return {
    mode: marketMode,
    provider,
    asOf: now.toISOString(),
    marketOpen: isUsMarketOpen(now),
    exchanges,
    sectors,
    ticks,
  };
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

  const exchanges = buildExchanges(allQuotes, now);

  const sectors: SectorOverview[] = SECTORS.map((sectorId) => {
    const meta = SECTOR_META[sectorId];
    const sq = allQuotes.filter((q) => q.sector === sectorId);
    const avgChangePct = sq.length ? round2(sq.reduce((s, x) => s + x.changePct, 0) / sq.length) : 0;
    const gainers = sq.filter((x) => x.changePct > 0).length;
    const losers = sq.filter((x) => x.changePct < 0).length;
    const sortedMovers = [...sq].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    const topMover = sortedMovers[0] ? { symbol: sortedMovers[0].symbol, changePct: sortedMovers[0].changePct } : null;

    const days = sq[0]?.history30d.length ?? 0;
    const sparkline: number[] = [];
    for (let i = 0; i < days; i++) {
      let sum = 0;
      for (const q of sq) {
        const start = q.history30d[0]?.close || 1;
        sum += (q.history30d[i].close / start) * 100;
      }
      sparkline.push(round2(sum / Math.max(1, sq.length)));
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
