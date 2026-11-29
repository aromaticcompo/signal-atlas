// DEMO adapter: deterministic SYNTHETIC reports for local development.
// Everything here is fictional: outlets use the reserved `.example` TLD,
// actors are generic, and every title/excerpt is generated from templates.
// Synthetic documents are written to dataset='demo' only.
import { CITIES, COUNTRY_BY_ISO2, type City } from "@/lib/domain/geo";
import type { Category } from "@/lib/domain/types";
import type { FetchContext, FetchResult, NormalizedDocument, RawRecord, SourceAdapter, TimeWindow } from "../types";

const DAY = 86_400_000;
const HOUR = 3_600_000;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type R = () => number;
const pick = <T,>(r: R, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
function weighted<T>(r: R, xs: [T, number][]): T {
  const total = xs.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [v, w] of xs) if ((x -= w) <= 0) return v;
  return xs[xs.length - 1][0];
}

const OUTLETS = [
  { name: "Meridian Wire", domain: "meridianwire.example", type: "wire" as const },
  { name: "Harbor Post", domain: "harborpost.example", type: "news" as const },
  { name: "Northgate Times", domain: "northgate.example", type: "news" as const },
  { name: "Atlas Ledger", domain: "atlasledger.example", type: "news" as const },
  { name: "Civic Bulletin", domain: "civicbulletin.example", type: "news" as const },
  { name: "Lantern Daily", domain: "lanterndaily.example", type: "news" as const },
  { name: "Relief Monitor", domain: "reliefmonitor.example", type: "humanitarian_report" as const },
];
const OFFICIAL = { name: "Official Statements Desk", domain: "statements.example", type: "official_statement" as const };
export const DEMO_WIRES = ["Meridian Wire"];

const HOTSPOTS: [string, number][] = [
  ["UA", 10], ["SD", 8], ["PS", 7], ["MM", 6], ["CD", 6], ["SY", 5], ["YE", 4], ["LB", 3], ["ML", 3], ["BF", 3],
  ["SO", 3], ["HT", 3], ["ET", 2], ["NG", 2], ["PK", 2], ["AF", 2], ["IQ", 2], ["SS", 2], ["IR", 1], ["US", 1],
  ["CN", 1], ["TW", 1], ["KP", 1], ["RS", 1], ["AM", 1], ["AZ", 1], ["VE", 1], ["CO", 1], ["LY", 1],
];
const DIPLOMATIC = new Set(["US", "CN", "TW", "KP", "IR", "RS", "AM", "AZ", "VE"]);

/** City places look like "Kharkiv, Ukraine"; country-level places get "in". */
const near = (p: string) => (p.includes(",") ? `near ${p}` : `in ${p}`);

const ACTORS = {
  state: "State security forces (unnamed)",
  armed: "Non-state armed group (unnamed)",
  militia: "Local militia (unnamed)",
  un: "UN humanitarian agency (generic)",
  bloc: "Regional organization (generic)",
  civil: "Civil society organizers (unnamed)",
};

interface Template {
  title: (p: string) => string;
  variants: ((p: string) => string)[];
  lead: (p: string, n: number) => string;
  actors: string[];
}
const T: Record<Exclude<Category, "other">, Template> = {
  armed_clash: {
    title: (p) => `Clashes reported between security forces and armed group ${near(p)}`,
    variants: [(p) => `Fighting erupts ${near(p)} between troops and armed group`, (p) => `Armed group and security forces exchange fire ${near(p)}`],
    lead: (p, n) => `Fighting between state security forces and a non-state armed group was reported ${near(p)}.${n ? ` At least ${n} people were killed, according to local sources.` : " No casualty figures were given."}`,
    actors: [ACTORS.state, ACTORS.armed],
  },
  strike: {
    title: (p) => `Drone strike reported on infrastructure site ${near(p)}`,
    variants: [(p) => `Strike hits facility ${near(p)}, local officials say`, (p) => `Missile and drone attack reported in ${p} area`],
    lead: (p, n) => `A drone strike hit an infrastructure site ${near(p)} overnight.${n ? ` ${n} people were killed and others injured, officials said.` : " Damage was reported; no casualties were confirmed."}`,
    actors: [ACTORS.state, ACTORS.armed],
  },
  protest: {
    title: (p) => `Thousands join protest over living costs in ${p}`,
    variants: [(p) => `Demonstrators rally in ${p} over prices and wages`, (p) => `Large protest held in ${p} over cost of living`],
    lead: (p, n) => `Demonstrators gathered in ${p} to protest rising prices.${n ? ` ${n} people were injured when police dispersed the crowd.` : " The rally was reported to be largely peaceful."}`,
    actors: [ACTORS.civil, ACTORS.state],
  },
  diplomacy: {
    title: (p) => `Envoys hold ceasefire talks involving ${p}`,
    variants: [(p) => `Negotiators meet for talks on ${p} truce`, (p) => `Mediated talks on ${p} resume, diplomats say`],
    lead: (p) => `Envoys met for mediated talks on a possible ceasefire involving ${p}. Diplomats described the session as preliminary.`,
    actors: [ACTORS.bloc],
  },
  sanctions: {
    title: (p) => `New sanctions package announced targeting entities in ${p}`,
    variants: [(p) => `Asset freezes and export controls announced over ${p}`, (p) => `Sanctions expanded against ${p} entities`],
    lead: (p) => `A new sanctions package including asset freezes and export controls was announced against entities in ${p}.`,
    actors: [ACTORS.bloc],
  },
  humanitarian: {
    title: (p) => `Aid agencies warn of displacement and food insecurity in ${p}`,
    variants: [(p) => `Humanitarian access constrained in ${p}, agencies say`, (p) => `Displacement rises in ${p} as aid convoys delayed`],
    lead: (p, n) => `Humanitarian agencies reported worsening conditions in ${p}.${n ? ` An estimated ${n * 1000} people were displaced in recent days.` : " Access for aid convoys remains limited."}`,
    actors: [ACTORS.un],
  },
  infrastructure: {
    title: (p) => `Power outage and internet disruption reported in ${p}`,
    variants: [(p) => `Blackout hits ${p} after damage to substation`, (p) => `Internet shutdown and power cuts reported across ${p}`],
    lead: (p) => `Residents in ${p} reported a widespread power outage and internet disruption. The cause was not immediately clear.`,
    actors: [],
  },
};

interface DemoRecord {
  externalId: string;
  publishedAt: string;
  outlet: { name: string; domain: string; type: NormalizedDocument["sourceType"] };
  title: string;
  excerpt: string;
  url: string;
  eventTime?: { start: string; precision: "hour" | "day" };
  syndicatedFrom?: string;
  retracts?: { url: string; note: string };
  actors: string[];
  scenario: string;
}

/** All synthetic documents for one calendar day (UTC), deterministic per day. */
export function scenariosForDay(dayIndex: number): DemoRecord[] {
  const r = rng(dayIndex * 7919 + 17);
  const dayStart = dayIndex * DAY;
  const out: DemoRecord[] = [];
  const count = 6 + Math.floor(r() * 4);
  // Deterministic per-country waves so regions rise and fall over weeks.
  const weights = HOTSPOTS.map(([c, w], k) => [c, w * (1 + 0.85 * Math.sin(dayIndex / 6 + k * 1.7))] as [string, number]);

  for (let i = 0; i < count; i++) {
    const sid = `${dayIndex}-${i}`;
    const unknownCountry = r() < 0.03;
    const iso2 = weighted(r, weights);
    const country = COUNTRY_BY_ISO2.get(iso2)!;
    const category: Exclude<Category, "other"> = DIPLOMATIC.has(iso2)
      ? weighted(r, [["diplomacy", 4], ["sanctions", 3], ["protest", 1], ["strike", 1]])
      : weighted(r, [["armed_clash", 5], ["strike", 4], ["humanitarian", 3], ["protest", 2], ["infrastructure", 1.5], ["diplomacy", 1]]);
    const cities = CITIES.filter((c) => c.iso2 === iso2);
    const city: City | null = cities.length && r() < 0.7 && category !== "diplomacy" && category !== "sanctions" ? pick(r, cities) : null;
    const place = unknownCountry ? "an unspecified location" : city ? `${city.name}, ${country.name}` : country.name;
    const kinetic = category === "armed_clash" || category === "strike";
    const baseN = kinetic ? weighted(r, [[0, 3], [2, 2], [4, 2], [8, 2], [15, 1], [32, 0.6]]) : category === "protest" || category === "humanitarian" ? weighted(r, [[0, 3], [3, 1], [12, 1]]) : 0;
    const tmpl = T[category];
    const eventStart = dayStart + Math.floor(r() * 20) * HOUR;
    const structuredTime = r() < 0.6;
    const nOrigins = weighted(r, [[1, 45], [2, 30], [3, 15], [4, 10]]);
    const outlets: (typeof OUTLETS)[number][] = [...OUTLETS.filter((o) => o.type !== "humanitarian_report")].sort(() => r() - 0.5);
    if (category === "humanitarian") outlets.unshift(OUTLETS[6]);
    const disputed = kinetic && r() < 0.1;
    const retracted = nOrigins === 1 && r() < 0.06;
    const corrected = kinetic && baseN > 0 && r() < 0.12;
    let t = eventStart + (1 + Math.floor(r() * 3)) * HOUR;

    for (let j = 0; j < nOrigins; j++) {
      const o = outlets[j % outlets.length];
      const n = baseN && j > 0 ? baseN + Math.floor(r() * 3) : baseN;
      const title = j === 0 ? tmpl.title(place) : tmpl.variants[(j - 1) % tmpl.variants.length](place);
      const lead = tmpl.lead(place, n);
      const extra = pick(r, ["Details could not be independently confirmed.", "The report cited residents and local officials.", "Further information was expected later in the day.", "The circumstances remain unclear."]);
      const url = `https://${o.domain}/${new Date(t).toISOString().slice(0, 10)}/${sid}-${j}`;
      out.push({
        externalId: `demo-${sid}-o${j}`,
        publishedAt: new Date(t).toISOString(),
        outlet: o,
        title: `${title} (synthetic)`,
        excerpt: `${lead} ${extra}`,
        url,
        eventTime: structuredTime ? { start: new Date(eventStart).toISOString(), precision: r() < 0.5 ? "hour" : "day" } : undefined,
        actors: tmpl.actors,
        scenario: sid,
      });
      // syndicated copies of the wire story: same copy, different outlets
      if (o.type === "wire") {
        const copies = Math.floor(r() * 3) + 1;
        for (let k = 0; k < copies; k++) {
          const s = OUTLETS[1 + ((j + k + i) % 5)];
          if (s.name === o.name) continue;
          const ct = t + (k + 1) * 25 * 60_000;
          out.push({
            externalId: `demo-${sid}-o${j}-syn${k}`,
            publishedAt: new Date(ct).toISOString(),
            outlet: s,
            title: `${title} (synthetic)`,
            excerpt: `${lead} ${extra} (Meridian Wire)`,
            url: `https://${s.domain}/wire/${sid}-${j}-${k}`,
            syndicatedFrom: "Meridian Wire",
            eventTime: structuredTime ? { start: new Date(eventStart).toISOString(), precision: "day" } : undefined,
            actors: tmpl.actors,
            scenario: sid,
          });
        }
      }
      t += (1 + Math.floor(r() * 5)) * HOUR;
    }

    if (disputed) {
      out.push({
        externalId: `demo-${sid}-official`,
        publishedAt: new Date(t).toISOString(),
        outlet: OFFICIAL,
        title: `Officials deny reports of ${category === "strike" ? "strike" : "clashes"} ${near(place)} (synthetic)`,
        excerpt: `A government spokesperson denied reports of ${category === "strike" ? "a strike" : "fighting"} ${near(place)}, calling casualty claims false. The statement did not provide supporting evidence.`,
        url: `https://${OFFICIAL.domain}/${sid}`,
        actors: [ACTORS.state],
        scenario: sid,
      });
      t += 2 * HOUR;
    }
    if (corrected) {
      const n2 = baseN + 3 + Math.floor(r() * 10);
      const o = outlets[0];
      out.push({
        externalId: `demo-${sid}-update`,
        publishedAt: new Date(t + 6 * HOUR).toISOString(),
        outlet: o,
        title: `Update: toll rises after ${category === "strike" ? "strike" : "clashes"} ${near(place)} (synthetic)`,
        excerpt: `${tmpl.lead(place, 0).split(".")[0]}. At least ${n2} people were killed, according to an updated count from local officials.`,
        url: `https://${o.domain}/update/${sid}`,
        actors: tmpl.actors,
        scenario: sid,
      });
    }
    if (retracted) {
      const first = out.find((d) => d.externalId === `demo-${sid}-o0`)!;
      out.push({
        externalId: `demo-${sid}-retraction`,
        publishedAt: new Date(t + 10 * HOUR).toISOString(),
        outlet: first.outlet,
        title: `Editor's note: report on ${place} withdrawn (synthetic)`,
        excerpt: `Correction: an earlier report about ${place} has been withdrawn because it could not be verified.`,
        url: `https://${first.outlet.domain}/notes/${sid}`,
        retracts: { url: first.url, note: "Publisher withdrew the report: could not be verified." },
        actors: [],
        scenario: sid,
      });
    }
  }
  return out;
}

/** Demo checkpoint: last emitted publication time. Overlap re-emits are deduplicated downstream. */
interface DemoCursor { emittedUntil?: string }

export const demoAdapter: SourceAdapter = {
  id: "demo-synthetic",
  name: "Synthetic demo fixtures",
  kind: "synthetic",
  dataset: "demo",
  homepage: "https://example.com/",
  async fetchUpdates(cursor: unknown, window: TimeWindow, ctx: FetchContext): Promise<FetchResult> {
    const c = (cursor ?? {}) as DemoCursor;
    const from = c.emittedUntil ? new Date(new Date(c.emittedUntil).getTime() - 6 * HOUR) : window.from; // overlapping lookback
    const records: RawRecord[] = [];
    for (let d = Math.floor(from.getTime() / DAY) - 1; d <= Math.floor(ctx.now.getTime() / DAY); d++) {
      for (const rec of scenariosForDay(d)) {
        const p = Date.parse(rec.publishedAt);
        if (p >= from.getTime() && p <= ctx.now.getTime()) records.push({ externalId: rec.externalId, payload: rec });
      }
    }
    records.sort((a, b) => Date.parse((a.payload as DemoRecord).publishedAt) - Date.parse((b.payload as DemoRecord).publishedAt));
    return { records, nextCursor: { emittedUntil: ctx.now.toISOString() } satisfies DemoCursor };
  },
  normalize(raw: RawRecord): NormalizedDocument | null {
    const d = raw.payload as DemoRecord;
    return {
      externalId: d.externalId,
      url: d.url,
      title: d.title,
      excerpt: d.excerpt,
      publisher: d.outlet.name,
      publisherDomain: d.outlet.domain,
      language: "en",
      sourceType: d.outlet.type,
      publishedAt: new Date(d.publishedAt),
      eventTime: d.eventTime ? { start: new Date(d.eventTime.start), precision: d.eventTime.precision } : undefined,
      syndicatedFrom: d.syndicatedFrom ?? null,
      retracts: d.retracts ?? null,
      metadata: { synthetic: true, scenario: d.scenario, actors: d.actors },
    };
  },
  getHealth: () => ({ configured: true, missingConfig: [] }),
  getAttribution: () => "Synthetic demonstration data generated by SignalAtlas. Not real reporting.",
  getUsagePolicy: () => ({
    documentationUrl: "docs/providers.md#demo-synthetic",
    authRequired: "None",
    allowedUses: "Local development and demonstrations only",
    redistribution: "Synthetic; freely reusable, but must stay labeled as synthetic",
    attribution: "Label as synthetic demo data",
    rateLimit: "n/a",
    refreshSeconds: 120,
    minRefreshSeconds: 60,
    mode: "poll",
    expectedDelay: "n/a",
    retention: "Unlimited",
    storeRawContent: true,
    exportAllowed: true,
  }),
};
