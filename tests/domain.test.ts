import { describe, expect, it } from "vitest";
import { computeActivityIndex, type IndexEventInput } from "@/lib/domain/activity-index";
import { assessSeverity, assessVerification, classifyCategory, extractCasualties } from "@/lib/domain/analysis";
import { aggregateForMap } from "@/lib/domain/clusters";
import { filtersFromSearch, filtersToSearch } from "@/lib/domain/filters";
import { findCity, findCountries } from "@/lib/domain/geo";
import { EXCHANGES, generateSyntheticQuote, googleFinanceSymbol, isExchange, isSector, mergeMarketTicks, SECTORS, TICKERS, type MarketsPayload } from "@/lib/domain/markets";
import { canonicalizeUrl, contentHash, jaccard, sanitizeText, shingles, tokens } from "@/lib/domain/text";
import type { EventSummary } from "@/lib/domain/types";
import { quietHoursEnd } from "@/lib/ingest/pipeline";
import { hashSnapshot, renderBriefing, type EvidenceSnapshot } from "@/lib/server/briefings-core";

describe("text normalization", () => {
  it("canonicalizes URLs and drops tracking params", () => {
    expect(canonicalizeUrl("http://www.Example.com/a/b/?utm_source=x&id=2&fbclid=y#frag"))
      .toBe("https://example.com/a/b?id=2");
    expect(canonicalizeUrl("https://example.com/story/amp/")).toBe("https://example.com/story");
  });
  it("hashes identical copy identically regardless of punctuation/case", () => {
    expect(contentHash("Strike hits depot", "Officials said.")).toBe(contentHash("strike HITS depot!", "officials said"));
  });
  it("measures near-duplicates with shingles", () => {
    const a = "A drone strike hit an infrastructure site near Kharkiv overnight. Damage was reported.";
    expect(jaccard(shingles(a), shingles(a + " (Meridian Wire)"))).toBeGreaterThan(0.8);
    expect(jaccard(tokens("Clashes near Kharkiv"), tokens("Protest in Lima"))).toBe(0);
  });
  it("strips markup from untrusted text", () => {
    expect(sanitizeText("<p>Hi <script>alert(1)</script><b>there</b> &amp; you</p>")).toBe("Hi there & you");
  });
});

describe("geography", () => {
  it("prefers the longer country name (South Sudan is not Sudan)", () => {
    expect(findCountries("Fighting near Juba, South Sudan")).toEqual(["SS"]);
    expect(findCountries("Talks between Sudan and South Sudan")).toEqual(["SD", "SS"]);
  });
  it("does not match substrings (Niger vs Nigeria)", () => {
    expect(findCountries("Protest in Abuja, Nigeria")).toEqual(["NG"]);
  });
  it("finds gazetteer cities", () => {
    expect(findCity("Shelling reported in Kharkiv on Tuesday")?.iso2).toBe("UA");
    expect(findCity("No place here")).toBeNull();
  });
});

describe("classification and claims", () => {
  it("classifies categories with labour strikes kept as protests", () => {
    expect(classifyCategory("Drone strike reported on depot")).toBe("strike");
    expect(classifyCategory("Dockworkers begin general strike over wages")).toBe("protest");
    expect(classifyCategory("Envoys hold ceasefire talks")).toBe("diplomacy");
    expect(classifyCategory("Weather report")).toBe("other");
  });
  it("extracts casualty figures with open-ended bounds", () => {
    const c = extractCasualties("At least 12 people were killed and dozens injured.");
    expect(c).toContainEqual(expect.objectContaining({ kind: "killed", min: 12, max: null }));
    expect(c).toContainEqual(expect.objectContaining({ kind: "injured", min: 12, max: 48 }));
  });
  it("assesses severity from reported impact and explains it", () => {
    expect(assessSeverity({ category: "strike", text: "", casualties: [] }).level).toBe(2);
    const s = assessSeverity({ category: "armed_clash", text: "", casualties: [{ kind: "killed", min: 30, max: null, phrase: "" }] });
    expect(s.level).toBe(4);
    expect(s.rationale).toMatch(/30/);
    expect(assessSeverity({ category: "other", text: "", casualties: [] }).level).toBeNull();
  });
});

describe("verification counts independent origins, not articles", () => {
  const ev = (publisher: string, originGroup: string, stance: "supports" | "disputes" | "retracts" = "supports", isRetracted = false) => ({ publisher, originGroup, stance, isRetracted });
  it("syndicated copies of one wire story stay single_source", () => {
    const r = assessVerification([ev("Wire", "o1"), ev("Paper A", "o1"), ev("Paper B", "o1"), ev("Paper C", "o1")]);
    expect(r.status).toBe("single_source");
    expect(r.independentOrigins).toBe(1);
    expect(r.publishers).toBe(4);
  });
  it("two reports by the same publisher are not independent", () => {
    const r = assessVerification([ev("Paper A", "o1"), ev("Paper A", "o2")]);
    expect(r.status).toBe("single_source");
    expect(r.independentOrigins).toBe(1);
  });
  it("two independent origins corroborate", () => {
    expect(assessVerification([ev("Wire", "o1"), ev("Paper A", "o1"), ev("Paper B", "o2")]).status).toBe("corroborated");
  });
  it("a dispute marks the claim disputed", () => {
    expect(assessVerification([ev("A", "o1"), ev("B", "o2"), ev("Ministry", "o3", "disputes")]).status).toBe("disputed");
  });
  it("retraction of the only report retracts", () => {
    expect(assessVerification([ev("A", "o1", "supports", true), ev("A", "o2", "retracts")]).status).toBe("retracted");
  });
});

describe("activity index (sai-1)", () => {
  const now = new Date("2026-11-29T00:00:00Z");
  const mk = (daysAgo: number, severity: 1 | 2 | 3 | 4 = 2): IndexEventInput => ({
    eventTime: new Date(now.getTime() - daysAgo * 86_400_000), severity, verification: "corroborated", category: "armed_clash", documentCount: 3, publisherCount: 2,
  });
  it("returns insufficient_data on thin coverage", () => {
    const r = computeActivityIndex([mk(1)], now);
    expect(r.status).toBe("insufficient_data");
  });
  it("scores 0-100 with component contributions that sum to the score", () => {
    const events = [...Array.from({ length: 10 }, (_, i) => mk(i % 7, 3)), ...Array.from({ length: 6 }, (_, i) => mk(10 + i * 3))];
    const r = computeActivityIndex(events, now);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(Math.abs(r.components.reduce((s, c) => s + c.points, 0) - r.score)).toBeLessThan(1);
    expect(r.components.find((c) => c.key === "change")!.value).toBeGreaterThan(0.5); // window busier than baseline
  });
  it("ignores retracted events", () => {
    const events = Array.from({ length: 12 }, (_, i) => ({ ...mk(i), verification: "retracted" as const }));
    expect(computeActivityIndex(events, now).status).toBe("insufficient_data");
  });
});

describe("map aggregation never fabricates coordinates", () => {
  const base = { title: "t", category: "strike", region: null, eventTimeStart: null, eventTimePrecision: "unknown", firstSeenAt: "", lastPublishedAt: null, updatedAt: "", severityLevel: 2, verificationStatus: "single_source", documentCount: 1, publisherCount: 1, independentOriginCount: 1, hasCorrection: false, revisionNumber: 1 } as const;
  it("puts country-level and unknown events outside the point layer", () => {
    const events: EventSummary[] = [
      { ...base, id: "a", countryCodes: ["UA"], location: { latitude: 49.99, longitude: 36.23, locationName: "Kharkiv", countryCode: "UA", precision: "city", provenance: "", geocodingMethod: "" } },
      { ...base, id: "b", countryCodes: ["SD"], location: { latitude: null, longitude: null, locationName: "Sudan", countryCode: "SD", precision: "country", provenance: "", geocodingMethod: "" } },
      { ...base, id: "c", countryCodes: [], location: { latitude: null, longitude: null, locationName: null, countryCode: null, precision: "unknown", provenance: "", geocodingMethod: "" } },
    ];
    const agg = aggregateForMap(events);
    expect(agg.points.map((p) => p.events[0].id)).toEqual(["a"]);
    expect(agg.countryCounts.get("SD")?.count).toBe(1);
    expect(agg.unlocated).toBe(1);
  });
});

describe("filters", () => {
  it("round-trips through the URL and rejects bad input", () => {
    const f = filtersFromSearch(new URLSearchParams("country=UA,SD&category=strike&window=7d&minSeverity=3"));
    expect(f.country).toEqual(["UA", "SD"]);
    expect(filtersFromSearch(filtersToSearch(f))).toEqual(f);
    expect(filtersFromSearch(new URLSearchParams("window=999y")).window).toBe("72h");
  });
});

describe("quiet hours", () => {
  it("defers inside quiet hours and passes through outside", () => {
    const at = (h: number) => new Date(Date.UTC(2026, 10, 29, h, 30));
    expect(quietHoursEnd(at(23), "UTC", 22, 7).toISOString()).toBe("2026-11-30T07:00:00.000Z");
    expect(quietHoursEnd(at(12), "UTC", 22, 7).toISOString()).toBe(at(12).toISOString());
    expect(quietHoursEnd(at(12), "UTC", null, null).toISOString()).toBe(at(12).toISOString());
  });
});

describe("briefings are reproducible", () => {
  const snap: EvidenceSnapshot = {
    dataset: "demo", scope: "global", scopeValue: null, periodStart: "2026-11-28T00:00:00.000Z", periodEnd: "2026-11-29T00:00:00.000Z", previousPeriodCount: 1,
    events: [{ id: "e1", revision: 2, title: "Strike near X", summary: null, category: "strike", countries: ["UA"], severity: 3, verification: "corroborated", independentOrigins: 2, hasCorrection: false, lastPublishedAt: null, sources: [{ publisher: "P", url: "https://p.example/1", title: "t" }] }],
  };
  it("renders identically from the same snapshot", () => {
    expect(JSON.stringify(renderBriefing(snap))).toBe(JSON.stringify(renderBriefing(structuredClone(snap))));
    expect(hashSnapshot(snap)).toBe(hashSnapshot(structuredClone(snap)));
    expect(renderBriefing(snap).caveats.join(" ")).toMatch(/synthetic/);
  });
  it("uses singular grammar for 1 event and separates infrastructure from humanitarian without duplicating key developments", () => {
    const single = renderBriefing(snap);
    expect(single.overview).toMatch(/^1 event was reported in this period; 1 is corroborated/);
    expect(single.sections.find((s) => s.heading === "Changes from the previous period")?.items[0].text).toMatch(/^1 distinct event reported/);
    const many: EvidenceSnapshot = {
      ...snap,
      events: [
        ...Array.from({ length: 6 }, (_, i) => ({ ...snap.events[0], id: `k${i}`, title: `Strike ${i}`, severity: 4 as const })),
        { ...snap.events[0], id: "infra1", title: "Power outage in Port-au-Prince", category: "infrastructure", severity: 1 as const },
        { ...snap.events[0], id: "hum1", title: "Aid convoy delayed", category: "humanitarian", severity: 1 as const },
      ],
    };
    const b = renderBriefing(many);
    expect(b.sections.find((s) => s.heading === "Humanitarian context")?.items.map((x) => x.eventId)).toEqual(["hum1"]);
    expect(b.sections.find((s) => s.heading === "Infrastructure disruptions")?.items.map((x) => x.eventId)).toEqual(["infra1"]);
  });
});

describe("market sector monitor", () => {
  it("covers all six sectors and all global exchanges with deterministic synthetic quotes and 30d history", () => {
    expect([...SECTORS]).toEqual(["defense", "medical", "tech", "education", "finance", "hardware"]);
    expect([...EXCHANGES]).toEqual(["NASDAQ", "NYSE", "NSE", "BSE", "EURONEXT", "SSE", "SGX"]);
    for (const s of SECTORS) {
      expect(isSector(s)).toBe(true);
      expect(TICKERS.filter((t) => t.sector === s).length).toBeGreaterThanOrEqual(6);
    }
    for (const ex of EXCHANGES) {
      expect(isExchange(ex)).toBe(true);
      expect(TICKERS.filter((t) => t.exchange === ex).length).toBeGreaterThanOrEqual(6);
    }
    expect(isSector("unknown")).toBe(false);
    expect(isExchange("MARS")).toBe(false);
    const now = new Date("2026-11-29T12:00:00Z");
    const q1 = generateSyntheticQuote(TICKERS[0], now);
    const q2 = generateSyntheticQuote(TICKERS[0], now);
    expect(q1).toEqual(q2);
    expect(q1.history30d).toHaveLength(30);
    expect(q1.price).toBeGreaterThan(0);
    expect(q1.dayHigh).toBeGreaterThanOrEqual(q1.dayLow);
    const nseQuote = generateSyntheticQuote(TICKERS.find((t) => t.exchange === "NSE")!, now);
    expect(nseQuote.currency).toBe("INR");
    expect(nseQuote.currencySymbol).toBe("₹");
    expect(googleFinanceSymbol("HAL.NS", "NSE")).toBe("HAL:NSE");
    expect(googleFinanceSymbol("MAZDOCK.BO", "BSE")).toBe("MAZDOCK:BOM");
    expect(googleFinanceSymbol("RHM.DE", "EURONEXT")).toBe("RHM:ETR");
    expect(googleFinanceSymbol("688981.SS", "SSE")).toBe("688981:SHA");
    expect(googleFinanceSymbol("D05.SI", "SGX")).toBe("D05:SGX");
  });
  it("merges lightweight real-time ticks into an existing markets payload", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    const q = generateSyntheticQuote(TICKERS[0], now);
    const prev: MarketsPayload = {
      mode: "synthetic", provider: "demo", asOf: now.toISOString(), marketOpen: false, window: "72h",
      exchanges: [], sectors: [{ sector: q.sector, label: "Defense", shortLabel: "Defense", color: "#fff", description: "", avgChangePct: 0, gainers: 0, losers: 0, tickerCount: 1, topMover: null, sparkline: [100], relatedEventCount: 2, highSeverityEventCount: 1, relatedEvents: [] }],
      quotes: [q], worldActivity: { totalEvents: 5, highSeverityEvents: 1, activeCountries: 2 },
    };
    const merged = mergeMarketTicks(prev, {
      mode: "live", provider: "Yahoo Finance", asOf: "2026-11-29T12:00:08.000Z", marketOpen: true,
      exchanges: [],
      sectors: [{ sector: q.sector, avgChangePct: 3.4, gainers: 1, losers: 0, topMover: { symbol: q.symbol, changePct: 3.4 } }],
      ticks: [{ symbol: q.symbol, price: 555.5, change: 18.2, changePct: 3.4, dayHigh: 560, dayLow: 535, volumeM: 2.1, quoteSource: "yahoo" }],
    });
    expect(merged.mode).toBe("live");
    expect(merged.quotes[0].price).toBe(555.5);
    expect(merged.quotes[0].quoteSource).toBe("yahoo");
    expect(merged.quotes[0].history30d[29].close).toBe(555.5);
    expect(merged.sectors[0].avgChangePct).toBe(3.4);
    expect(merged.sectors[0].relatedEventCount).toBe(2);
  });
});
