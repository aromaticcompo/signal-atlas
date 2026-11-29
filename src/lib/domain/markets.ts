import type { Category } from "./types";

export const SECTORS = ["defense", "medical", "tech", "education", "finance", "hardware"] as const;
export type Sector = (typeof SECTORS)[number];

export const EXCHANGES = ["NASDAQ", "NYSE", "NSE", "BSE", "EURONEXT", "SSE", "SGX"] as const;
export type Exchange = (typeof EXCHANGES)[number];

export type Currency = "USD" | "INR" | "EUR" | "CNY" | "SGD";

export interface ExchangeMeta {
  id: Exchange;
  name: string;
  shortName: string;
  region: string;
  currency: Currency;
  currencySymbol: string;
  timeZone: string;
  openMinutes: number; // minutes from midnight local time
  closeMinutes: number;
}

export const EXCHANGE_META: Record<Exchange, ExchangeMeta> = {
  NASDAQ: {
    id: "NASDAQ",
    name: "NASDAQ (US)",
    shortName: "NASDAQ",
    region: "United States",
    currency: "USD",
    currencySymbol: "$",
    timeZone: "America/New_York",
    openMinutes: 9 * 60 + 30,
    closeMinutes: 16 * 60,
  },
  NYSE: {
    id: "NYSE",
    name: "NYSE (US)",
    shortName: "NYSE",
    region: "United States",
    currency: "USD",
    currencySymbol: "$",
    timeZone: "America/New_York",
    openMinutes: 9 * 60 + 30,
    closeMinutes: 16 * 60,
  },
  NSE: {
    id: "NSE",
    name: "National Stock Exchange (India)",
    shortName: "NSE",
    region: "India",
    currency: "INR",
    currencySymbol: "₹",
    timeZone: "Asia/Kolkata",
    openMinutes: 9 * 60 + 15,
    closeMinutes: 15 * 60 + 30,
  },
  BSE: {
    id: "BSE",
    name: "Bombay Stock Exchange (India)",
    shortName: "BSE",
    region: "India",
    currency: "INR",
    currencySymbol: "₹",
    timeZone: "Asia/Kolkata",
    openMinutes: 9 * 60 + 15,
    closeMinutes: 15 * 60 + 30,
  },
  EURONEXT: {
    id: "EURONEXT",
    name: "European Exchanges (Euronext / Xetra)",
    shortName: "Europe",
    region: "Europe",
    currency: "EUR",
    currencySymbol: "€",
    timeZone: "Europe/Paris",
    openMinutes: 9 * 60,
    closeMinutes: 17 * 60 + 30,
  },
  SSE: {
    id: "SSE",
    name: "Shanghai Stock Exchange",
    shortName: "Shanghai",
    region: "China",
    currency: "CNY",
    currencySymbol: "¥",
    timeZone: "Asia/Shanghai",
    openMinutes: 9 * 60 + 30,
    closeMinutes: 15 * 60,
  },
  SGX: {
    id: "SGX",
    name: "Singapore Exchange (SGX)",
    shortName: "Singapore",
    region: "Singapore",
    currency: "SGD",
    currencySymbol: "S$",
    timeZone: "Asia/Singapore",
    openMinutes: 9 * 60,
    closeMinutes: 17 * 60,
  },
};

export interface SectorMeta {
  id: Sector;
  label: string;
  shortLabel: string;
  color: string;
  description: string;
  relatedCategories: Category[];
  watchCountries: string[];
}

export const SECTOR_META: Record<Sector, SectorMeta> = {
  defense: {
    id: "defense",
    label: "Defense & Aerospace",
    shortLabel: "Defense",
    color: "#d95926",
    description: "Aerospace, defense primes, missile systems, and intelligence contractors.",
    relatedCategories: ["armed_clash", "strike", "sanctions"],
    watchCountries: ["UA", "IL", "TW", "US", "SY", "YE", "IN", "CN"],
  },
  medical: {
    id: "medical",
    label: "Medical & Biotech",
    shortLabel: "Medical",
    color: "#199e70",
    description: "Pharmaceuticals, healthcare systems, medical devices, and diagnostics.",
    relatedCategories: ["humanitarian", "infrastructure"],
    watchCountries: ["US", "SD", "PS", "CD", "ET", "HT", "IN"],
  },
  tech: {
    id: "tech",
    label: "Technology & Software",
    shortLabel: "Tech",
    color: "#3987e5",
    description: "Cloud platforms, enterprise software, AI, and cybersecurity.",
    relatedCategories: ["infrastructure", "sanctions", "diplomacy"],
    watchCountries: ["US", "CN", "UA", "TW", "IR", "IN", "SG"],
  },
  education: {
    id: "education",
    label: "Education & EdTech",
    shortLabel: "Education",
    color: "#c98500",
    description: "Digital learning platforms, publishing, and institutional education services.",
    relatedCategories: ["protest", "diplomacy", "humanitarian"],
    watchCountries: ["US", "CN", "GB", "FR", "NG", "IN"],
  },
  finance: {
    id: "finance",
    label: "Finance & Banking",
    shortLabel: "Finance",
    color: "#d55181",
    description: "Global banks, asset managers, payment networks, and capital markets.",
    relatedCategories: ["sanctions", "diplomacy", "protest"],
    watchCountries: ["US", "CN", "UA", "IR", "VE", "LB", "IN", "SG"],
  },
  hardware: {
    id: "hardware",
    label: "Hardware & Semiconductors",
    shortLabel: "Hardware",
    color: "#9085e9",
    description: "Semiconductors, foundry equipment, compute silicon, and critical hardware.",
    relatedCategories: ["sanctions", "infrastructure", "diplomacy"],
    watchCountries: ["TW", "CN", "US", "KR", "JP", "SG", "IN"],
  },
};

export interface TickerDef {
  symbol: string;
  name: string;
  sector: Sector;
  exchange: Exchange;
  basePrice: number; // in exchange native currency
  marketCapB: number; // approximate USD billions for cross-market sorting
  volatility: number;
}

export const TICKERS: readonly TickerDef[] = [
  // ---- US (NASDAQ & NYSE) ----
  // Defense
  { symbol: "LMT", name: "Lockheed Martin", sector: "defense", exchange: "NYSE", basePrice: 518.4, marketCapB: 123, volatility: 0.013 },
  { symbol: "RTX", name: "RTX Corporation", sector: "defense", exchange: "NYSE", basePrice: 124.8, marketCapB: 166, volatility: 0.014 },
  { symbol: "NOC", name: "Northrop Grumman", sector: "defense", exchange: "NYSE", basePrice: 492.1, marketCapB: 72, volatility: 0.013 },
  { symbol: "GD", name: "General Dynamics", sector: "defense", exchange: "NYSE", basePrice: 286.5, marketCapB: 78, volatility: 0.012 },
  { symbol: "AVAV", name: "AeroVironment", sector: "defense", exchange: "NASDAQ", basePrice: 196.4, marketCapB: 5.5, volatility: 0.025 },
  { symbol: "KTOS", name: "Kratos Defense & Security", sector: "defense", exchange: "NASDAQ", basePrice: 27.8, marketCapB: 4.2, volatility: 0.026 },

  // Medical
  { symbol: "LLY", name: "Eli Lilly", sector: "medical", exchange: "NYSE", basePrice: 842.0, marketCapB: 798, volatility: 0.018 },
  { symbol: "UNH", name: "UnitedHealth Group", sector: "medical", exchange: "NYSE", basePrice: 564.3, marketCapB: 519, volatility: 0.013 },
  { symbol: "ISRG", name: "Intuitive Surgical", sector: "medical", exchange: "NASDAQ", basePrice: 526.7, marketCapB: 187, volatility: 0.019 },
  { symbol: "REGN", name: "Regeneron Pharmaceuticals", sector: "medical", exchange: "NASDAQ", basePrice: 782.5, marketCapB: 84, volatility: 0.017 },
  { symbol: "JNJ", name: "Johnson & Johnson", sector: "medical", exchange: "NYSE", basePrice: 158.9, marketCapB: 382, volatility: 0.01 },

  // Tech
  { symbol: "MSFT", name: "Microsoft", sector: "tech", exchange: "NASDAQ", basePrice: 438.6, marketCapB: 3260, volatility: 0.015 },
  { symbol: "GOOGL", name: "Alphabet", sector: "tech", exchange: "NASDAQ", basePrice: 182.4, marketCapB: 2240, volatility: 0.017 },
  { symbol: "META", name: "Meta Platforms", sector: "tech", exchange: "NASDAQ", basePrice: 594.2, marketCapB: 1500, volatility: 0.021 },
  { symbol: "AAPL", name: "Apple", sector: "tech", exchange: "NASDAQ", basePrice: 234.5, marketCapB: 3540, volatility: 0.014 },
  { symbol: "CRWD", name: "CrowdStrike", sector: "tech", exchange: "NASDAQ", basePrice: 358.9, marketCapB: 88, volatility: 0.026 },
  { symbol: "PLTR", name: "Palantir Technologies", sector: "tech", exchange: "NASDAQ", basePrice: 64.8, marketCapB: 147, volatility: 0.032 },

  // Education
  { symbol: "DUOL", name: "Duolingo", sector: "education", exchange: "NASDAQ", basePrice: 318.5, marketCapB: 14, volatility: 0.028 },
  { symbol: "LRN", name: "Stride", sector: "education", exchange: "NYSE", basePrice: 102.4, marketCapB: 4.4, volatility: 0.022 },
  { symbol: "COUR", name: "Coursera", sector: "education", exchange: "NYSE", basePrice: 8.65, marketCapB: 1.4, volatility: 0.029 },
  { symbol: "PRDO", name: "Perdoceo Education", sector: "education", exchange: "NASDAQ", basePrice: 26.9, marketCapB: 1.8, volatility: 0.02 },

  // Finance
  { symbol: "JPM", name: "JPMorgan Chase", sector: "finance", exchange: "NYSE", basePrice: 242.7, marketCapB: 685, volatility: 0.014 },
  { symbol: "GS", name: "Goldman Sachs", sector: "finance", exchange: "NYSE", basePrice: 586.4, marketCapB: 185, volatility: 0.017 },
  { symbol: "BLK", name: "BlackRock", sector: "finance", exchange: "NYSE", basePrice: 1018.5, marketCapB: 151, volatility: 0.015 },
  { symbol: "COIN", name: "Coinbase Global", sector: "finance", exchange: "NASDAQ", basePrice: 274.2, marketCapB: 68, volatility: 0.038 },
  { symbol: "PYPL", name: "PayPal Holdings", sector: "finance", exchange: "NASDAQ", basePrice: 86.4, marketCapB: 87, volatility: 0.022 },

  // Hardware
  { symbol: "NVDA", name: "NVIDIA", sector: "hardware", exchange: "NASDAQ", basePrice: 142.8, marketCapB: 3490, volatility: 0.029 },
  { symbol: "AVGO", name: "Broadcom", sector: "hardware", exchange: "NASDAQ", basePrice: 176.2, marketCapB: 822, volatility: 0.024 },
  { symbol: "AMD", name: "Advanced Micro Devices", sector: "hardware", exchange: "NASDAQ", basePrice: 146.9, marketCapB: 238, volatility: 0.027 },
  { symbol: "INTC", name: "Intel", sector: "hardware", exchange: "NASDAQ", basePrice: 24.3, marketCapB: 104, volatility: 0.028 },
  { symbol: "TSM", name: "TSMC (ADR)", sector: "hardware", exchange: "NYSE", basePrice: 194.5, marketCapB: 1010, volatility: 0.022 },

  // ---- NSE (India, INR) ----
  { symbol: "HAL.NS", name: "Hindustan Aeronautics", sector: "defense", exchange: "NSE", basePrice: 4380.0, marketCapB: 35, volatility: 0.021 },
  { symbol: "BEL.NS", name: "Bharat Electronics", sector: "defense", exchange: "NSE", basePrice: 304.5, marketCapB: 26, volatility: 0.019 },
  { symbol: "SUNPHARMA.NS", name: "Sun Pharmaceutical", sector: "medical", exchange: "NSE", basePrice: 1812.0, marketCapB: 52, volatility: 0.013 },
  { symbol: "TCS.NS", name: "Tata Consultancy Services", sector: "tech", exchange: "NSE", basePrice: 4165.0, marketCapB: 179, volatility: 0.014 },
  { symbol: "INFY.NS", name: "Infosys", sector: "tech", exchange: "NSE", basePrice: 1886.0, marketCapB: 93, volatility: 0.015 },
  { symbol: "NIITMTS.NS", name: "NIIT Learning Systems", sector: "education", exchange: "NSE", basePrice: 462.0, marketCapB: 0.75, volatility: 0.022 },
  { symbol: "HDFCBANK.NS", name: "HDFC Bank", sector: "finance", exchange: "NSE", basePrice: 1742.0, marketCapB: 158, volatility: 0.012 },
  { symbol: "DIXON.NS", name: "Dixon Technologies", sector: "hardware", exchange: "NSE", basePrice: 15420.0, marketCapB: 11, volatility: 0.024 },

  // ---- BSE (India, INR) ----
  { symbol: "MAZDOCK.BO", name: "Mazagon Dock Shipbuilders", sector: "defense", exchange: "BSE", basePrice: 4410.0, marketCapB: 10.6, volatility: 0.026 },
  { symbol: "DRREDDY.BO", name: "Dr. Reddy's Laboratories", sector: "medical", exchange: "BSE", basePrice: 1245.0, marketCapB: 12.4, volatility: 0.014 },
  { symbol: "WIPRO.BO", name: "Wipro", sector: "tech", exchange: "BSE", basePrice: 572.0, marketCapB: 35.5, volatility: 0.016 },
  { symbol: "APTECHT.BO", name: "Aptech", sector: "education", exchange: "BSE", basePrice: 218.5, marketCapB: 0.15, volatility: 0.025 },
  { symbol: "SBIN.BO", name: "State Bank of India", sector: "finance", exchange: "BSE", basePrice: 836.0, marketCapB: 89, volatility: 0.015 },
  { symbol: "TATAELXSI.BO", name: "Tata Elxsi", sector: "hardware", exchange: "BSE", basePrice: 7180.0, marketCapB: 5.3, volatility: 0.02 },

  // ---- European Exchanges (Euronext / Xetra, EUR) ----
  { symbol: "RHM.DE", name: "Rheinmetall", sector: "defense", exchange: "EURONEXT", basePrice: 612.0, marketCapB: 28, volatility: 0.024 },
  { symbol: "AIR.PA", name: "Airbus SE", sector: "defense", exchange: "EURONEXT", basePrice: 148.2, marketCapB: 124, volatility: 0.016 },
  { symbol: "SAN.PA", name: "Sanofi", sector: "medical", exchange: "EURONEXT", basePrice: 94.6, marketCapB: 126, volatility: 0.012 },
  { symbol: "SAP.DE", name: "SAP SE", sector: "tech", exchange: "EURONEXT", basePrice: 226.4, marketCapB: 284, volatility: 0.015 },
  { symbol: "WKL.AS", name: "Wolters Kluwer", sector: "education", exchange: "EURONEXT", basePrice: 158.9, marketCapB: 41, volatility: 0.012 },
  { symbol: "BNP.PA", name: "BNP Paribas", sector: "finance", exchange: "EURONEXT", basePrice: 61.8, marketCapB: 75, volatility: 0.015 },
  { symbol: "ASML.AS", name: "ASML Holding", sector: "hardware", exchange: "EURONEXT", basePrice: 668.0, marketCapB: 281, volatility: 0.023 },
  { symbol: "IFX.DE", name: "Infineon Technologies", sector: "hardware", exchange: "EURONEXT", basePrice: 31.4, marketCapB: 43, volatility: 0.021 },

  // ---- Shanghai Stock Exchange (SSE, CNY) ----
  { symbol: "600760.SS", name: "AVIC Shenyang Aircraft", sector: "defense", exchange: "SSE", basePrice: 49.8, marketCapB: 19, volatility: 0.023 },
  { symbol: "600276.SS", name: "Jiangsu Hengrui Pharma", sector: "medical", exchange: "SSE", basePrice: 48.2, marketCapB: 42, volatility: 0.018 },
  { symbol: "601360.SS", name: "360 Security Technology", sector: "tech", exchange: "SSE", basePrice: 11.4, marketCapB: 11, volatility: 0.029 },
  { symbol: "601928.SS", name: "Phoenix Publishing & Media", sector: "education", exchange: "SSE", basePrice: 11.1, marketCapB: 3.9, volatility: 0.016 },
  { symbol: "601398.SS", name: "ICBC", sector: "finance", exchange: "SSE", basePrice: 6.24, marketCapB: 306, volatility: 0.011 },
  { symbol: "688981.SS", name: "SMIC (Shanghai)", sector: "hardware", exchange: "SSE", basePrice: 92.6, marketCapB: 101, volatility: 0.031 },

  // ---- Singapore Exchange (SGX, SGD) ----
  { symbol: "S63.SI", name: "ST Engineering", sector: "defense", exchange: "SGX", basePrice: 4.62, marketCapB: 10.7, volatility: 0.012 },
  { symbol: "BSL.SI", name: "Raffles Medical Group", sector: "medical", exchange: "SGX", basePrice: 0.89, marketCapB: 1.2, volatility: 0.014 },
  { symbol: "Z74.SI", name: "Singtel", sector: "tech", exchange: "SGX", basePrice: 3.14, marketCapB: 38.5, volatility: 0.013 },
  { symbol: "O5RU.SI", name: "Aedge / SG Education Group", sector: "education", exchange: "SGX", basePrice: 0.28, marketCapB: 0.08, volatility: 0.02 },
  { symbol: "D05.SI", name: "DBS Group Holdings", sector: "finance", exchange: "SGX", basePrice: 42.8, marketCapB: 90, volatility: 0.012 },
  { symbol: "O39.SI", name: "OCBC Bank", sector: "finance", exchange: "SGX", basePrice: 16.45, marketCapB: 55, volatility: 0.012 },
  { symbol: "V03.SI", name: "Venture Corporation", sector: "hardware", exchange: "SGX", basePrice: 13.18, marketCapB: 2.8, volatility: 0.016 },
  { symbol: "AWX.SI", name: "AEM Holdings", sector: "hardware", exchange: "SGX", basePrice: 1.44, marketCapB: 0.34, volatility: 0.028 },
];

export type QuoteSource = "yahoo" | "google" | "finnhub" | "twelvedata" | "synthetic";

export interface StockQuote {
  symbol: string;
  name: string;
  sector: Sector;
  exchange: Exchange;
  currency: Currency;
  currencySymbol: string;
  price: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  volumeM: number;
  marketCapB: number;
  quoteSource: QuoteSource;
  history30d: { day: string; close: number }[];
}

export interface MarketTick {
  symbol: string;
  price: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  volumeM: number;
  quoteSource: QuoteSource;
}

export interface MarketTicksPayload {
  mode: "live" | "mixed" | "synthetic";
  provider: string;
  asOf: string;
  marketOpen: boolean;
  exchanges: ExchangeOverview[];
  sectors: Pick<SectorOverview, "sector" | "avgChangePct" | "gainers" | "losers" | "topMover">[];
  ticks: MarketTick[];
}

export interface SectorEventSummary {
  id: string;
  title: string;
  category: Category;
  severityLevel: number | null;
  countryCodes: string[];
  lastPublishedAt: string | null;
}

export interface SectorOverview {
  sector: Sector;
  label: string;
  shortLabel: string;
  color: string;
  description: string;
  avgChangePct: number;
  gainers: number;
  losers: number;
  tickerCount: number;
  topMover: { symbol: string; changePct: number } | null;
  sparkline: number[];
  relatedEventCount: number;
  highSeverityEventCount: number;
  relatedEvents: SectorEventSummary[];
}

export interface ExchangeOverview {
  exchange: Exchange;
  name: string;
  shortName: string;
  region: string;
  currency: Currency;
  currencySymbol: string;
  isOpen: boolean;
  avgChangePct: number;
  gainers: number;
  losers: number;
  tickerCount: number;
}

export interface MarketsPayload {
  mode: "live" | "mixed" | "synthetic";
  provider: string;
  asOf: string;
  marketOpen: boolean;
  window: string;
  exchanges: ExchangeOverview[];
  sectors: SectorOverview[];
  quotes: StockQuote[];
  worldActivity: {
    totalEvents: number;
    highSeverityEvents: number;
    activeCountries: number;
  };
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Returns whether a specific exchange's regular Mon-Fri trading session is open. */
export function isExchangeOpen(exchange: Exchange, now = new Date()): boolean {
  const meta = EXCHANGE_META[exchange];
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: meta.timeZone,
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    }).formatToParts(now);
    const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
    if (weekday === "Sat" || weekday === "Sun") return false;
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    const mins = hour * 60 + minute;
    return mins >= meta.openMinutes && mins < meta.closeMinutes;
  } catch {
    return false;
  }
}

/** Returns whether US equity regular trading hours (Mon-Fri 09:30-16:00 ET) are open. */
export function isUsMarketOpen(now = new Date()): boolean {
  return isExchangeOpen("NASDAQ", now);
}

/** Deterministic synthetic quote & 30-day history generator for demo/offline mode. */
export function generateSyntheticQuote(def: TickerDef, now = new Date()): StockQuote {
  const ex = EXCHANGE_META[def.exchange];
  const dayBucket = Math.floor(now.getTime() / 86_400_000);
  // 8-second tick bucket while exchange is open; steady while closed.
  const tickBucket = isExchangeOpen(def.exchange, now) ? Math.floor(now.getTime() / 8_000) : dayBucket;
  const histRand = prng(hashSeed(`${def.symbol}:${dayBucket}`));
  const intradayRand = prng(hashSeed(`${def.symbol}:${tickBucket}`));

  const history30d: { day: string; close: number }[] = [];
  let px = def.basePrice * (0.94 + histRand() * 0.12);
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)).toISOString().slice(0, 10);
    const step = (histRand() - 0.485) * 2 * def.volatility;
    px = Math.max(def.basePrice * 0.4, px * (1 + step));
    history30d.push({ day: d, close: round2(px) });
  }

  const prevClose = history30d[history30d.length - 2]?.close ?? def.basePrice;
  const intradayShift = (intradayRand() - 0.49) * 1.4 * def.volatility;
  const price = round2(Math.max(0.05, history30d[history30d.length - 1].close * (1 + intradayShift)));
  history30d[history30d.length - 1].close = price;

  const change = round2(price - prevClose);
  const changePct = prevClose > 0 ? round2((change / prevClose) * 100) : 0;
  const spread = Math.max(0.004, def.volatility * 0.65);
  const dayHigh = round2(Math.max(price, prevClose) * (1 + intradayRand() * spread));
  const dayLow = round2(Math.min(price, prevClose) * (1 - intradayRand() * spread));
  const volumeM = round2(Math.max(0.2, (def.marketCapB / 45) * (0.65 + intradayRand() * 0.9)));

  return {
    symbol: def.symbol,
    name: def.name,
    sector: def.sector,
    exchange: def.exchange,
    currency: ex.currency,
    currencySymbol: ex.currencySymbol,
    price,
    change,
    changePct,
    dayHigh,
    dayLow,
    volumeM,
    marketCapB: def.marketCapB,
    quoteSource: "synthetic",
    history30d,
  };
}

/** Map a Yahoo-style ticker (e.g. HAL.NS, RHM.DE, D05.SI) to a Google Finance symbol (e.g. HAL:NSE). */
export function googleFinanceSymbol(symbol: string, exchange: Exchange): string {
  const base = symbol.split(".")[0];
  switch (exchange) {
    case "NASDAQ":
      return `${base}:NASDAQ`;
    case "NYSE":
      return `${base}:NYSE`;
    case "NSE":
      return `${base}:NSE`;
    case "BSE":
      return `${base}:BOM`;
    case "SSE":
      return `${base}:SHA`;
    case "SGX":
      return `${base}:SGX`;
    case "EURONEXT": {
      const suffix = symbol.split(".")[1];
      if (suffix === "DE") return `${base}:ETR`;
      if (suffix === "AS") return `${base}:AMS`;
      return `${base}:EPA`;
    }
  }
}

export function googleFinanceUrl(symbol: string, exchange: Exchange): string {
  return `https://www.google.com/finance/quote/${encodeURIComponent(googleFinanceSymbol(symbol, exchange))}`;
}

export function yahooFinanceUrl(symbol: string): string {
  return `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`;
}

/** Merge a lightweight ticks payload into an existing full MarketsPayload without losing 30d history or world events. */
export function mergeMarketTicks(prev: MarketsPayload, ticksPayload: MarketTicksPayload): MarketsPayload {
  const bySymbol = new Map(ticksPayload.ticks.map((t) => [t.symbol, t]));
  const sectorMap = new Map(ticksPayload.sectors.map((s) => [s.sector, s]));
  const quotes = prev.quotes.map((q) => {
    const t = bySymbol.get(q.symbol);
    if (!t) return q;
    const history30d = q.history30d.length
      ? q.history30d.map((pt, idx) => (idx === q.history30d.length - 1 ? { ...pt, close: t.price } : pt))
      : q.history30d;
    return {
      ...q,
      price: t.price,
      change: t.change,
      changePct: t.changePct,
      dayHigh: t.dayHigh,
      dayLow: t.dayLow,
      volumeM: t.volumeM,
      quoteSource: t.quoteSource,
      history30d,
    };
  });
  const sectors = prev.sectors.map((s) => {
    const upd = sectorMap.get(s.sector);
    return upd ? { ...s, avgChangePct: upd.avgChangePct, gainers: upd.gainers, losers: upd.losers, topMover: upd.topMover } : s;
  });
  return {
    ...prev,
    mode: ticksPayload.mode,
    provider: ticksPayload.provider,
    asOf: ticksPayload.asOf,
    marketOpen: ticksPayload.marketOpen,
    exchanges: ticksPayload.exchanges,
    sectors,
    quotes,
  };
}

export function isSector(v: string | null | undefined): v is Sector {
  return !!v && (SECTORS as readonly string[]).includes(v);
}

export function isExchange(v: string | null | undefined): v is Exchange {
  return !!v && (EXCHANGES as readonly string[]).includes(v);
}
