// Rule-based enrichment: category, candidate claims, severity, verification.
// Deliberately transparent and conservative. Every output carries a rationale
// and falls back to "unknown"/null rather than guessing.
import type { Category, SeverityLevel, Verification } from "./types";

const CATEGORY_RULES: [Category, RegExp][] = [
  ["protest", /\b(general strike|strike action|workers'? strike|labou?r strike|hunger strike)\b/i],
  ["strike", /\b(strikes?|air ?strikes?|drone (attack|strike)s?|missile(s)?|shelling|bombard\w*|artillery|rocket(s)? (fire|attack)|struck)\b/i],
  ["armed_clash", /\b(clash\w*|fighting|firefight|gunfight|offensive|ambush\w*|insurgent\w*|militant\w*|troops|battle\w*|exchange of fire|armed group)\b/i],
  ["protest", /\b(protest\w*|demonstrat\w*|rall(y|ies)|march\w*|riot\w*|strike action|walkout|sit-in)\b/i],
  ["sanctions", /\b(sanction\w*|embargo\w*|export controls?|asset freeze|blacklist\w*|tariff\w*)\b/i],
  ["diplomacy", /\b(talks|ceasefire|truce|negotiat\w*|summit|envoy|diplomat\w*|foreign minister|agreement|accord|mediat\w*|peace (deal|process)|security council)\b/i],
  ["humanitarian", /\b(humanitarian|displac\w*|refugee\w*|famine|aid (convoy|access|delivery)|food insecurity|cholera|outbreak|evacuat\w*|shelter\w*)\b/i],
  ["infrastructure", /\b(power (outage|grid|cut)|blackout|internet (shutdown|outage)|pipeline|dam|port closure|rail|bridge|water supply|cyber ?attack|substation)\b/i],
];

/** First matching category in priority order; "other" when nothing matches. */
export function classifyCategory(text: string): Category {
  for (const [cat, re] of CATEGORY_RULES) if (re.test(text)) return cat;
  return "other";
}

export interface CasualtyClaim {
  kind: "killed" | "injured" | "displaced";
  min: number;
  /** null = open-ended ("at least N") */
  max: number | null;
  phrase: string;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, dozen: 12, dozens: 24, scores: 40, hundreds: 200, thousands: 2000,
};

/**
 * Extract reported casualty figures ("at least 12 killed", "dozens injured").
 * These are always stored as *attributed* claims with the document as source
 * and the publication time as the as-of timestamp; they are never summed.
 */
export function extractCasualties(text: string): CasualtyClaim[] {
  const out: CasualtyClaim[] = [];
  const re = /\b(at least |more than |over |nearly |up to |some )?(\d{1,3}(?:,\d{3})*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozens?|scores|hundreds|thousands)( people| civilians| soldiers| fighters| others| persons)?( were| have been| had been)? (killed|dead|died|injured|wounded|hurt|displaced)\b/gi;
  for (const m of text.matchAll(re)) {
    const raw = m[2].toLowerCase().replace(/,/g, "");
    const n = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
    if (!n) continue;
    const verb = m[5].toLowerCase();
    const kind = /killed|dead|died/.test(verb) ? "killed" : /displaced/.test(verb) ? "displaced" : "injured";
    const qualifier = (m[1] ?? "").trim().toLowerCase();
    const vague = !/^\d+$/.test(raw); // "dozens", "hundreds": keep a wide range
    const openEnded = ["at least", "more than", "over"].includes(qualifier);
    const min = qualifier === "up to" ? 0 : vague ? Math.round(n / 2) : n;
    const max = openEnded ? null : vague ? n * 2 : n;
    out.push({ kind, min, max, phrase: m[0].trim() });
  }
  return out;
}

const OFFICIAL_RE = /\b(ministry|minister|government|spokes(person|man|woman)|military said|army said|officials? said|president|council|united nations|UN\b|statement)\b/i;
export const looksOfficial = (text: string) => OFFICIAL_RE.test(text);

const DISPUTE_RE = /\b(den(y|ies|ied)|disput\w*|rejects? (the )?(claim|report)s?|false|fabricat\w*|disinformation|contradict\w*)\b/i;
export const looksDisputing = (text: string) => DISPUTE_RE.test(text);

const RETRACT_RE = /\b(retract\w*|withdrawn|correction:|we (have )?removed|story has been (removed|withdrawn))\b/i;
export const looksRetraction = (text: string) => RETRACT_RE.test(text);

export interface SeverityInput {
  category: Category;
  text: string;
  casualties: CasualtyClaim[];
}

export interface SeverityResult {
  level: SeverityLevel | null;
  rationale: string;
}

/**
 * Severity = reported impact (not confidence, not volume). Callers pass the
 * *current* casualty figures (latest report per publisher), so corrections
 * revise severity. Single-source events are capped at High by the pipeline.
 */
export function assessSeverity({ category, text, casualties }: SeverityInput): SeverityResult {
  const killed = casualties.filter((c) => c.kind === "killed").map((c) => c.min);
  const displaced = casualties.filter((c) => c.kind === "displaced").map((c) => c.min);
  const minKilled = killed.length ? Math.max(...killed) : 0; // highest current lower-bound figure
  const minDisplaced = displaced.length ? Math.max(...displaced) : 0;
  const reasons: string[] = [];
  let level: SeverityLevel;

  if (minKilled >= 25) { level = 4; reasons.push(`highest current reported fatality figure is at least ${minKilled}`); }
  else if (minKilled >= 5) { level = 3; reasons.push(`highest current reported fatality figure is at least ${minKilled}`); }
  else if (minKilled >= 1) { level = 3; reasons.push("fatalities reported"); }
  else if (minDisplaced >= 10000) { level = 3; reasons.push(`displacement of at least ${minDisplaced} reported`); }
  else if (category === "strike" || category === "armed_clash") { level = 2; reasons.push("kinetic activity reported without casualty figures"); }
  else if (category === "infrastructure" && /\b(blackout|outage|shutdown)\b/i.test(text)) { level = 2; reasons.push("service disruption reported"); }
  else if (category === "humanitarian") { level = 2; reasons.push("humanitarian impact reported"); }
  else if (category === "other") return { level: null, rationale: "Not assessed: event type could not be classified." };
  else { level = 1; reasons.push(`${category} development without reported physical harm`); }

  if (/\b(mass casualty|massacre|hospital|school|camp)\b/i.test(text) && level < 4 && minKilled >= 1) {
    level = (level + 1) as SeverityLevel;
    reasons.push("reported impact on protected sites or mass-casualty language");
  }
  return { level, rationale: `Rule-based (v1): ${reasons.join("; ")}.` };
}

export interface EvidenceForVerification {
  publisher: string;
  originGroup: string;
  stance: "supports" | "disputes" | "retracts";
  isRetracted: boolean;
}

/**
 * Independent origins: syndicated copies share an origin group, and several
 * reports by the same publisher are not independent of each other either.
 * Origin groups and publishers are merged with union-find; each resulting
 * component counts once.
 */
export function countIndependent(evidence: { publisher: string; originGroup: string }[]): number {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x);
    const p = parent.get(x)!;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  for (const e of evidence) {
    const a = find(`o:${e.originGroup}`);
    const b = find(`p:${e.publisher}`);
    if (a !== b) parent.set(a, b);
  }
  return new Set(evidence.map((e) => find(`o:${e.originGroup}`))).size;
}

/**
 * Verification is derived from *independent origins*, not raw document
 * counts: syndicated copies share an origin group and count once. Official
 * statements are attributed claims and count as one origin like any other.
 */
export function assessVerification(evidence: EvidenceForVerification[]): {
  status: Verification;
  independentOrigins: number;
  publishers: number;
  notes: string;
} {
  const live = evidence.filter((e) => !e.isRetracted && e.stance !== "retracts");
  const publishers = new Set(evidence.map((e) => e.publisher)).size;
  const supporting = live.filter((e) => e.stance === "supports");
  const independentOrigins = countIndependent(supporting);

  if (!live.length && evidence.length) {
    return { status: "retracted", independentOrigins: 0, publishers, notes: "All supporting reports have been retracted or withdrawn." };
  }
  if (live.some((e) => e.stance === "disputes")) {
    return {
      status: "disputed",
      independentOrigins,
      publishers,
      notes: "At least one source disputes the core claim; competing accounts are listed with attribution.",
    };
  }
  if (independentOrigins >= 2) {
    const dup = supporting.length - independentOrigins;
    return {
      status: "corroborated",
      independentOrigins,
      publishers,
      notes: `${independentOrigins} independent originating reports${dup > 0 ? `; ${dup} additional syndicated or repeated copies were not counted` : ""}.`,
    };
  }
  const dup = supporting.length - 1;
  return {
    status: "single_source",
    independentOrigins,
    publishers,
    notes: dup > 0
      ? `Reported by ${publishers} outlet(s), but all coverage traces to a single originating report.`
      : "Only one originating report so far.",
  };
}
