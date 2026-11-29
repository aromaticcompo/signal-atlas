// Publication gate: an event reaches dashboards, alerts, exports and the
// analyst only after this schema check passes. Failing events are kept but
// marked `quarantined` with their errors, visible on the Sources page.
import { z } from "zod";
import { COUNTRY_BY_ISO2 } from "@/lib/domain/geo";
import { CATEGORIES, VERIFICATION } from "@/lib/domain/types";

const iso = z.date().nullable();

export const publishableEventSchema = z
  .object({
    title: z.string().trim().min(8).max(300),
    category: z.enum(CATEGORIES),
    countries: z.array(z.string().refine((c) => COUNTRY_BY_ISO2.has(c), "unknown country code")).max(12),
    severity: z.number().int().min(1).max(4).nullable(),
    verification: z.enum(VERIFICATION),
    independentOrigins: z.number().int().min(0),
    publisherCount: z.number().int().min(1),
    documentCount: z.number().int().min(1),
    eventStart: iso,
    lastPublished: iso,
    location: z.object({
      lat: z.number().min(-90).max(90).nullable(),
      lng: z.number().min(-180).max(180).nullable(),
      precision: z.enum(["exact", "city", "admin1", "country", "region", "unknown"]),
    }),
    summary: z.string().min(20).max(2000),
    hasRationale: z.boolean(),
  })
  .superRefine((e, ctx) => {
    const now = Date.now() + 60 * 60_000; // allow 1 h clock skew
    if ((e.location.lat === null) !== (e.location.lng === null)) ctx.addIssue({ code: "custom", message: "partial coordinates" });
    if (e.location.lat !== null && !["exact", "city", "admin1"].includes(e.location.precision)) {
      ctx.addIssue({ code: "custom", message: `coordinates present with ${e.location.precision} precision (centroid not allowed)` });
    }
    if (e.eventStart && e.eventStart.getTime() > now) ctx.addIssue({ code: "custom", message: "event time in the future" });
    if (e.lastPublished && e.lastPublished.getTime() > now) ctx.addIssue({ code: "custom", message: "publication time in the future" });
    if (e.verification === "corroborated" && e.independentOrigins < 2) ctx.addIssue({ code: "custom", message: "corroborated with fewer than 2 independent origins" });
    if (e.independentOrigins > e.publisherCount) ctx.addIssue({ code: "custom", message: "more independent origins than publishers" });
    if (e.severity !== null && !e.hasRationale) ctx.addIssue({ code: "custom", message: "severity without rationale" });
  });

export type PublishableEvent = z.input<typeof publishableEventSchema>;

export function validateForPublication(e: PublishableEvent): string[] {
  const r = publishableEventSchema.safeParse(e);
  return r.success ? [] : r.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message));
}
