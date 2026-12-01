// Pure retrieval planning for the analyst (no I/O), shared by tests.
import { DEFAULT_FILTERS, type EventFilters } from "@/lib/domain/filters";
import { findCountries, REGIONS } from "@/lib/domain/geo";
import type { Category } from "@/lib/domain/types";

/** Derive retrieval filters from the question plus the dashboard's current filters. */
export function planRetrieval(question: string, base: Partial<EventFilters> = {}) {
  const q = question.toLowerCase();
  const f: EventFilters = { ...DEFAULT_FILTERS, ...base, q: undefined, bookmarked: false };
  let explicitWindow = false;
  if (/\b(6 ?h|6 hours|six hours)\b/.test(q)) {
    f.window = "6h";
    explicitWindow = true;
  } else if (/\b(24 ?h|24 hours|last day|today|past day|1 day)\b/.test(q)) {
    f.window = "24h";
    explicitWindow = true;
  } else if (/\b(72 ?h|72 hours|3 days|three days)\b/.test(q)) {
    f.window = "72h";
    explicitWindow = true;
  } else if (/\b(14 ?d|14 days|fourteen days|two weeks|2 weeks)\b/.test(q)) {
    f.window = "14d";
    explicitWindow = true;
  } else if (/\b(7 ?d|7 days|seven days|week)\b/.test(q)) {
    f.window = "7d";
    explicitWindow = true;
  } else if (/\b(month|30 ?d|30 days)\b/.test(q)) {
    f.window = "30d";
    explicitWindow = true;
  }
  const countries = findCountries(question);
  if (countries.length) f.country = countries;
  const region = REGIONS.find((r) => q.includes(r.toLowerCase()) || q.includes(r.split(" ")[0].toLowerCase() + " region"));
  if (region && !countries.length) f.region = region;
  const cats: Category[] = [];
  if (/diplomat|talks|ceasefire|negotiat/.test(q)) cats.push("diplomacy");
  if (/sanction/.test(q)) cats.push("sanctions");
  if (/humanitarian|aid|displace|refugee/.test(q)) cats.push("humanitarian");
  if (/protest|demonstrat/.test(q)) cats.push("protest");
  if (/strike|drone|missile|shelling/.test(q)) cats.push("strike");
  if (/clash|fighting|battle/.test(q)) cats.push("armed_clash");
  if (/infrastructure|outage|blackout|internet/.test(q)) cats.push("infrastructure");
  if (cats.length) f.category = cats;
  const compare = /\b(compare|comparison|previous|versus|vs\.?|change[sd]?|changed)\b/.test(q);
  if (compare && !explicitWindow && f.window === DEFAULT_FILTERS.window) f.window = "7d";
  return { filters: f, compare };
}

