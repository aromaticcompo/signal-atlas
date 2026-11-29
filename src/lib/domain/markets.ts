import type { Category } from "./types";

export const SECTORS = ["defense", "medical", "tech", "education", "finance", "hardware"] as const;
export type Sector = (typeof SECTORS)[number];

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
    watchCountries: ["UA", "IL", "TW", "US", "SY", "YE"],
  },
  medical: {
    id: "medical",
    label: "Medical & Biotech",
    shortLabel: "Medical",
    color: "#199e70",
    description: "Pharmaceuticals, healthcare systems, medical devices, and diagnostics.",
    relatedCategories: ["humanitarian", "infrastructure"],
    watchCountries: ["US", "SD", "PS", "CD", "ET", "HT"],
  },
  tech: {
    id: "tech",
    label: "Technology & Software",
    shortLabel: "Tech",
    color: "#3987e5",
    description: "Cloud platforms, enterprise software, AI, and cybersecurity.",
    relatedCategories: ["infrastructure", "sanctions", "diplomacy"],
    watchCountries: ["US", "CN", "UA", "TW", "IR"],
  },
  education: {
    id: "education",
    label: "Education & EdTech",
    shortLabel: "Education",
    color: "#c98500",
    description: "Digital learning platforms, publishing, and institutional education services.",
    relatedCategories: ["protest", "diplomacy", "humanitarian"],
    watchCountries: ["US", "CN", "GB", "FR", "NG"],
  },
  finance: {
    id: "finance",
    label: "Finance & Banking",
    shortLabel: "Finance",
    color: "#d55181",
    description: "Global banks, asset managers, payment networks, and capital markets.",
    relatedCategories: ["sanctions", "diplomacy", "protest"],
    watchCountries: ["US", "CN", "UA", "IR", "VE", "LB"],
  },
  hardware: {
    id: "hardware",
    label: "Hardware & Semiconductors",
    shortLabel: "Hardware",
    color: "#9085e9",
    description: "Semiconductors, foundry equipment, compute silicon, and critical hardware.",
    relatedCategories: ["sanctions", "infrastructure", "diplomacy"],
    watchCountries: ["TW", "CN", "US", "KR", "JP"],
  },
};

export interface TickerDef {
  symbol: string;
  name: string;
  sector: Sector;
  exchange: "NYSE" | "NASDAQ";
  basePrice: number;
  marketCapB: number;
  volatility: number;
}

export const TICKERS: readonly TickerDef[] = [
  // Defense
  { symbol: "LMT", name: "Lockheed Martin", sector: "defense", exchange: "NYSE", basePrice: 518.4, marketCapB: 123, volatility: 0.013 },
  { symbol: "RTX", name: "RTX Corporation", sector: "defense", exchange: "NYSE", basePrice: 124.8, marketCapB: 166, volatility: 0.014 },
  { symbol: "NOC", name: "Northrop Grumman", sector: "defense", exchange: "NYSE", basePrice: 492.1, marketCapB: 72, volatility: 0.013 },
  { symbol: "GD", name: "General Dynamics", sector: "defense", exchange: "NYSE", basePrice: 286.5, marketCapB: 78, volatility: 0.012 },
  { symbol: "LHX", name: "L3Harris Technologies", sector: "defense", exchange: "NYSE", basePrice: 238.2, marketCapB: 45, volatility: 0.015 },
  { symbol: "BA", name: "Boeing", sector: "defense", exchange: "NYSE", basePrice: 174.6, marketCapB: 128, volatility: 0.022 },

  // Medical
  { symbol: "LLY", name: "Eli Lilly", sector: "medical", exchange: "NYSE", basePrice: 842.0, marketCapB: 798, volatility: 0.018 },
  { symbol: "UNH", name: "UnitedHealth Group", sector: "medical", exchange: "NYSE", basePrice: 564.3, marketCapB: 519, volatility: 0.013 },
  { symbol: "JNJ", name: "Johnson & Johnson", sector: "medical", exchange: "NYSE", basePrice: 158.9, marketCapB: 382, volatility: 0.01 },
  { symbol: "ISRG", name: "Intuitive Surgical", sector: "medical", exchange: "NASDAQ", basePrice: 526.7, marketCapB: 187, volatility: 0.019 },
  { symbol: "TMO", name: "Thermo Fisher Scientific", sector: "medical", exchange: "NYSE", basePrice: 548.2, marketCapB: 209, volatility: 0.014 },
  { symbol: "PFE", name: "Pfizer", sector: "medical", exchange: "NYSE", basePrice: 27.4, marketCapB: 155, volatility: 0.016 },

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
  { symbol: "PSO", name: "Pearson", sector: "education", exchange: "NYSE", basePrice: 15.8, marketCapB: 10.6, volatility: 0.014 },
  { symbol: "PRDO", name: "Perdoceo Education", sector: "education", exchange: "NASDAQ", basePrice: 26.9, marketCapB: 1.8, volatility: 0.02 },
  { symbol: "CHGG", name: "Chegg", sector: "education", exchange: "NYSE", basePrice: 2.35, marketCapB: 0.25, volatility: 0.038 },

  // Finance
  { symbol: "JPM", name: "JPMorgan Chase", sector: "finance", exchange: "NYSE", basePrice: 242.7, marketCapB: 685, volatility: 0.014 },
  { symbol: "GS", name: "Goldman Sachs", sector: "finance", exchange: "NYSE", basePrice: 586.4, marketCapB: 185, volatility: 0.017 },
  { symbol: "BLK", name: "BlackRock", sector: "finance", exchange: "NYSE", basePrice: 1018.5, marketCapB: 151, volatility: 0.015 },
  { symbol: "V", name: "Visa", sector: "finance", exchange: "NYSE", basePrice: 312.8, marketCapB: 618, volatility: 0.012 },
  { symbol: "MS", name: "Morgan Stanley", sector: "finance", exchange: "NYSE", basePrice: 129.6, marketCapB: 209, volatility: 0.016 },
  { symbol: "BAC", name: "Bank of America", sector: "finance", exchange: "NYSE", basePrice: 46.2, marketCapB: 355, volatility: 0.016 },

  // Hardware
  { symbol: "NVDA", name: "NVIDIA", sector: "hardware", exchange: "NASDAQ", basePrice: 142.8, marketCapB: 3490, volatility: 0.029 },
  { symbol: "TSM", name: "TSMC", sector: "hardware", exchange: "NYSE", basePrice: 194.5, marketCapB: 1010, volatility: 0.022 },
  { symbol: "AVGO", name: "Broadcom", sector: "hardware", exchange: "NASDAQ", basePrice: 176.2, marketCapB: 822, volatility: 0.024 },
  { symbol: "ASML", name: "ASML Holding", sector: "hardware", exchange: "NASDAQ", basePrice: 714.0, marketCapB: 281, volatility: 0.023 },
  { symbol: "AMD", name: "Advanced Micro Devices", sector: "hardware", exchange: "NASDAQ", basePrice: 146.9, marketCapB: 238, volatility: 0.027 },
  { symbol: "INTC", name: "Intel", sector: "hardware", exchange: "NASDAQ", basePrice: 24.3, marketCapB: 104, volatility: 0.028 },
];

export interface StockQuote {
  symbol: string;
  name: string;
  sector: Sector;
  exchange: "NYSE" | "NASDAQ";
  price: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  volumeM: number;
  marketCapB: number;
  history30d: { day: string; close: number }[];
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

export interface MarketsPayload {
  mode: "live" | "synthetic";
  provider: string;
  asOf: string;
  marketOpen: boolean;
  window: string;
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

/** Returns whether US equity regular trading hours (Mon-Fri 09:30-16:00 ET) are open. */
export function isUsMarketOpen(now = new Date()): boolean {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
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
    return mins >= 9 * 60 + 30 && mins < 16 * 60;
  } catch {
    return false;
  }
}

/** Deterministic synthetic quote & 30-day history generator for demo/offline mode. */
export function generateSyntheticQuote(def: TickerDef, now = new Date()): StockQuote {
  const dayBucket = Math.floor(now.getTime() / 86_400_000);
  const minuteBucket = Math.floor(now.getTime() / 300_000); // 5-minute deterministic drift
  const histRand = prng(hashSeed(`${def.symbol}:${dayBucket}`));
  const intradayRand = prng(hashSeed(`${def.symbol}:${minuteBucket}`));

  // Build 30-day daily close series ending today.
  const history30d: { day: string; close: number }[] = [];
  let px = def.basePrice * (0.94 + histRand() * 0.12);
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)).toISOString().slice(0, 10);
    const step = (histRand() - 0.485) * 2 * def.volatility;
    px = Math.max(def.basePrice * 0.5, px * (1 + step));
    history30d.push({ day: d, close: round2(px) });
  }

  const prevClose = history30d[history30d.length - 2]?.close ?? def.basePrice;
  const intradayShift = (intradayRand() - 0.49) * 1.4 * def.volatility;
  const price = round2(Math.max(0.5, history30d[history30d.length - 1].close * (1 + intradayShift)));
  history30d[history30d.length - 1].close = price;

  const change = round2(price - prevClose);
  const changePct = prevClose > 0 ? round2((change / prevClose) * 100) : 0;
  const spread = Math.max(0.004, def.volatility * 0.65);
  const dayHigh = round2(Math.max(price, prevClose) * (1 + intradayRand() * spread));
  const dayLow = round2(Math.min(price, prevClose) * (1 - intradayRand() * spread));
  const volumeM = round2(Math.max(0.4, (def.marketCapB / 45) * (0.65 + intradayRand() * 0.9)));

  return {
    symbol: def.symbol,
    name: def.name,
    sector: def.sector,
    exchange: def.exchange,
    price,
    change,
    changePct,
    dayHigh,
    dayLow,
    volumeM,
    marketCapB: def.marketCapB,
    history30d,
  };
}

export function isSector(v: string | null | undefined): v is Sector {
  return !!v && (SECTORS as readonly string[]).includes(v);
}
