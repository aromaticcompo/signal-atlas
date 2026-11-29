// One filter definition shared by the feed, the map, exports and the analyst,
// so every view of the same filters shows the same events.
import { z } from "zod";
import { REGIONS } from "./geo";
import { CATEGORIES, TIME_WINDOWS, VERIFICATION } from "./types";

const csv = <T extends z.ZodTypeAny>(item: T) =>
  z.preprocess((v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : v ?? []), z.array(item).max(50));

export const filterSchema = z.object({
  q: z.string().trim().max(200).optional(),
  country: csv(z.string().regex(/^[A-Z]{2}$/)).default([]),
  region: z.enum(REGIONS).optional(),
  category: csv(z.enum(CATEGORIES)).default([]),
  minSeverity: z.coerce.number().int().min(1).max(4).optional(),
  verification: csv(z.enum(VERIFICATION)).default([]),
  source: csv(z.string().max(64)).default([]),
  window: z.enum(Object.keys(TIME_WINDOWS) as [keyof typeof TIME_WINDOWS, ...(keyof typeof TIME_WINDOWS)[]]).default("72h"),
  sort: z.enum(["reported", "occurred"]).default("reported"),
  bookmarked: z.preprocess((v) => v === "1" || v === "true" || v === true, z.boolean()).default(false),
});
export type EventFilters = z.infer<typeof filterSchema>;

export const DEFAULT_FILTERS: EventFilters = filterSchema.parse({});

export function filtersFromSearch(sp: URLSearchParams | Record<string, string | undefined>): EventFilters {
  const obj = sp instanceof URLSearchParams ? Object.fromEntries(sp.entries()) : sp;
  const r = filterSchema.safeParse(obj);
  return r.success ? r.data : DEFAULT_FILTERS;
}

export function filtersToSearch(f: Partial<EventFilters>): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.country?.length) p.set("country", f.country.join(","));
  if (f.region) p.set("region", f.region);
  if (f.category?.length) p.set("category", f.category.join(","));
  if (f.minSeverity) p.set("minSeverity", String(f.minSeverity));
  if (f.verification?.length) p.set("verification", f.verification.join(","));
  if (f.source?.length) p.set("source", f.source.join(","));
  if (f.window && f.window !== DEFAULT_FILTERS.window) p.set("window", f.window);
  if (f.sort && f.sort !== "reported") p.set("sort", f.sort);
  if (f.bookmarked) p.set("bookmarked", "1");
  return p;
}
