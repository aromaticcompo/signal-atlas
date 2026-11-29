// Decides whether a document needs LLM help. Deterministic adapters and rules
// handle everything else; the LLM is used only for these gaps.
import type { DocMeta } from "@/lib/ingest/pipeline";
import type { NormalizedDocument } from "@/lib/ingest/types";

export type EnrichReason = "translation" | "classification" | "location_extraction" | "summary";

export function needsEnrichment(doc: Pick<NormalizedDocument, "language" | "excerpt" | "metadata">, meta?: Pick<DocMeta, "category" | "countries"> | null): EnrichReason[] {
  if (!meta || doc.metadata?.synthetic) return []; // never send synthetic demo data to a model
  const reasons: EnrichReason[] = [];
  if (doc.language && !/^en\b/i.test(doc.language)) reasons.push("translation");
  if (meta.category === "other") reasons.push("classification");
  if (!meta.countries.length) reasons.push("location_extraction");
  if (reasons.length && !doc.excerpt) reasons.push("summary"); // headline-only items get a neutral one-line summary
  return reasons;
}
