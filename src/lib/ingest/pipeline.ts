// Ingestion pipeline:
// fetch -> validate -> normalize -> deduplicate -> detect syndication ->
// extract candidate claims -> identify locations -> correlate into events ->
// assess evidence -> store (+ revisions) -> notify watchers.
// Each document is processed in its own transaction, so the pipeline is
// idempotent and one bad record cannot block the rest (dead-letter queue).
import type postgres from "postgres";
import { z } from "zod";
import {
  assessSeverity, assessVerification, classifyCategory, extractCasualties, looksDisputing, looksOfficial, looksRetraction,
  type CasualtyClaim,
} from "@/lib/domain/analysis";
import { COUNTRY_BY_ISO2, countryName, findCity, findCountries } from "@/lib/domain/geo";
import { canonicalizeUrl, contentHash, jaccard, sha256, shingles, syndicationCredit, tokens } from "@/lib/domain/text";
import { CATEGORY_LABEL, type Category, type Dataset, type Precision, type SeverityLevel, type TimePrecision, type Verification } from "@/lib/domain/types";
import { validateForPublication } from "@/lib/service/publication";
import { DEMO_WIRES } from "./adapters/demo";
import type { NormalizedDocument, SourceAdapter } from "./types";

type Sql = postgres.Sql | postgres.TransactionSql;
const WIRES = [...DEMO_WIRES, "Associated Press", "AP", "Reuters", "AFP", "Agence France-Presse"];
const HOUR = 3_600_000;

const docSchema = z.object({
  externalId: z.string().min(1).max(500),
  url: z.string().url().max(2000),
  title: z.string().min(3).max(500),
  excerpt: z.string().max(4000).nullable(),
  publisher: z.string().min(1).max(200),
  publisherDomain: z.string().min(1).max(253),
  publishedAt: z.date().nullable(),
});

export class ValidationError extends Error {}

export interface DocMeta {
  countries: string[];
  city: { name: string; lat: number; lng: number; iso2: string } | null;
  structuredLocation: NormalizedDocument["location"] | null;
  eventTime: { start: string | null; precision: TimePrecision } | null;
  category: Category;
  casualties: CasualtyClaim[];
  stance: "supports" | "disputes" | "retracts";
  actors: string[];
  synthetic?: boolean;
  /** Machine enrichment output (see service/enrich.ts); original fields are never overwritten. */
  llm?: { englishTitle?: string | null; englishSummary?: string | null; model?: string; promptVersion?: string };
  [k: string]: unknown;
}

export interface ProcessResult {
  outcome: "inserted" | "duplicate" | "updated" | "retraction";
  documentId: string;
  meta?: DocMeta;
  touchedEvents: TouchedEvent[];
  lagSeconds: number | null;
}
export interface TouchedEvent {
  id: string;
  created: boolean;
  material: boolean;
  changeType: string;
}

// ------------------------------------------------------------------ helpers
const firstSentence = (s: string | null | undefined, max = 280) => {
  if (!s) return null;
  const m = s.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : s).trim().slice(0, max);
};
const stripSynthetic = (t: string) => t.replace(/\s*\(synthetic\)\s*$/i, "");

function locate(doc: NormalizedDocument, text: string) {
  const countries = new Set<string>([...(doc.countryHints ?? []), ...findCountries(text)]);
  if (doc.location?.countryCode) countries.add(doc.location.countryCode);
  let city = findCity(text);
  if (city && countries.size && !countries.has(city.iso2)) city = null; // ambiguous name in another country
  if (city) countries.add(city.iso2);
  return {
    countries: [...countries].filter((c) => COUNTRY_BY_ISO2.has(c)).sort(),
    city: city ? { name: city.name, lat: city.lat, lng: city.lng, iso2: city.iso2 } : null,
  };
}

// ------------------------------------------------------------------ registry
export async function upsertSourceRegistry(sql: Sql, adapters: SourceAdapter[]) {
  for (const a of adapters) {
    const p = a.getUsagePolicy();
    const h = a.getHealth();
    await sql`INSERT INTO sources (id, name, kind, dataset, homepage, enabled)
      VALUES (${a.id}, ${a.name}, ${a.kind}, ${a.dataset}, ${a.homepage}, ${h.configured})
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind, homepage = EXCLUDED.homepage, enabled = EXCLUDED.enabled`;
    await sql`INSERT INTO source_policies (source_id, documentation_url, auth_required, allowed_uses, redistribution, attribution,
        rate_limit, refresh_seconds, min_refresh_seconds, mode, expected_delay, retention, store_raw_content, export_allowed)
      VALUES (${a.id}, ${p.documentationUrl}, ${p.authRequired}, ${p.allowedUses}, ${p.redistribution}, ${a.getAttribution()},
        ${p.rateLimit}, ${p.refreshSeconds}, ${p.minRefreshSeconds}, ${p.mode}, ${p.expectedDelay}, ${p.retention}, ${p.storeRawContent}, ${p.exportAllowed})
      ON CONFLICT (source_id) DO UPDATE SET documentation_url = EXCLUDED.documentation_url, auth_required = EXCLUDED.auth_required,
        allowed_uses = EXCLUDED.allowed_uses, redistribution = EXCLUDED.redistribution, attribution = EXCLUDED.attribution,
        rate_limit = EXCLUDED.rate_limit, refresh_seconds = EXCLUDED.refresh_seconds,
        min_refresh_seconds = EXCLUDED.min_refresh_seconds, mode = EXCLUDED.mode, expected_delay = EXCLUDED.expected_delay,
        retention = EXCLUDED.retention, store_raw_content = EXCLUDED.store_raw_content, export_allowed = EXCLUDED.export_allowed, updated_at = now()`;
    await sql`INSERT INTO source_health (source_id, status, missing_config)
      VALUES (${a.id}, ${h.configured ? "unknown" : "unconfigured"}, ${h.missingConfig})
      ON CONFLICT (source_id) DO UPDATE SET missing_config = EXCLUDED.missing_config,
        status = CASE WHEN ${!h.configured} THEN 'unconfigured' WHEN source_health.status = 'unconfigured' THEN 'unknown' ELSE source_health.status END`;
  }
}

// ------------------------------------------------------------------ document
export async function processDocument(sql: Sql, adapter: SourceAdapter, doc: NormalizedDocument, now = new Date()): Promise<ProcessResult> {
  const v = docSchema.safeParse(doc);
  if (!v.success) throw new ValidationError(v.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const dataset = adapter.dataset;
  const canonical = canonicalizeUrl(doc.url);
  const urlHash = sha256(canonical);
  const cHash = contentHash(doc.title, doc.excerpt);
  const text = `${doc.title}. ${doc.excerpt ?? ""}`;
  const lagSeconds = doc.publishedAt ? Math.max(0, Math.round((now.getTime() - doc.publishedAt.getTime()) / 1000)) : null;
  const policy = adapter.getUsagePolicy();

  const [existing] = await sql<{ id: string; content_hash: string }[]>`
    SELECT id, content_hash FROM source_documents WHERE dataset = ${dataset} AND url_hash = ${urlHash}`;
  if (existing && existing.content_hash === cHash) {
    return { outcome: "duplicate", documentId: existing.id, touchedEvents: [], lagSeconds };
  }

  const loc = locate(doc, text);
  const stance: DocMeta["stance"] = doc.retracts || looksRetraction(doc.title) ? "retracts" : looksDisputing(text) ? "disputes" : "supports";
  const meta: DocMeta = {
    ...(doc.metadata ?? {}),
    countries: loc.countries,
    city: loc.city,
    structuredLocation: doc.location ?? null,
    eventTime: doc.eventTime ? { start: doc.eventTime.start?.toISOString() ?? null, precision: doc.eventTime.precision } : null,
    category: classifyCategory(text),
    casualties: stance === "supports" ? extractCasualties(text) : [],
    stance,
    actors: Array.isArray(doc.metadata?.actors) ? (doc.metadata!.actors as string[]) : [],
  };

  // ---- late update of a document we already hold (content changed) --------
  if (existing) {
    await sql`UPDATE source_documents SET title = ${doc.title}, excerpt = ${doc.excerpt}, content_hash = ${cHash},
      metadata = ${sql.json(meta as never)}, updated_at = now(), published_at = coalesce(${doc.publishedAt}, published_at)
      WHERE id = ${existing.id}`;
    const evs = await sql<{ event_id: string }[]>`SELECT event_id FROM event_documents WHERE document_id = ${existing.id}`;
    const touched: TouchedEvent[] = [];
    for (const e of evs) {
      await sql`UPDATE event_documents SET relation = 'updates' WHERE event_id = ${e.event_id} AND document_id = ${existing.id}`;
      await attachClaims(sql, e.event_id, existing.id, doc, meta);
      touched.push(await recomputeEvent(sql, e.event_id, "correction", `${doc.publisher} updated its report`));
    }
    return { outcome: "updated", documentId: existing.id, meta, touchedEvents: touched, lagSeconds };
  }

  // ---- syndication: does this copy share an originating report? ----------
  const t = doc.publishedAt ?? now;
  const credit = doc.syndicatedFrom ?? syndicationCredit(text, WIRES);
  const nearby = await sql<{ id: string; origin_group: string; publisher: string; title: string; excerpt: string | null; content_hash: string; syndicated_from: string | null; countries: string[] | null }[]>`
    SELECT id, origin_group, publisher, title, excerpt, content_hash, syndicated_from, metadata->'countries' AS countries FROM source_documents
    WHERE dataset = ${dataset} AND published_at BETWEEN ${new Date(t.getTime() - 24 * HOUR)} AND ${new Date(t.getTime() + 24 * HOUR)}
    ORDER BY published_at LIMIT 800`;
  const mySh = shingles(text);
  const myTok = tokens(doc.title);
  let origin: (typeof nearby)[number] | null = null;
  for (const n of nearby) {
    if (n.publisher === doc.publisher) continue;
    // A copy of the same report describes the same place.
    const theirs = n.countries ?? [];
    if (theirs.length && loc.countries.length && !theirs.some((c) => loc.countries.includes(c))) continue;
    const sameCopy = n.content_hash === cHash;
    const nearCopy = (doc.excerpt?.length ?? 0) > 60 && (n.excerpt?.length ?? 0) > 60 && jaccard(mySh, shingles(`${n.title}. ${n.excerpt}`)) >= 0.6;
    const titleOnlyCopy = !doc.excerpt && !n.excerpt && tokens(n.title).join(" ") === myTok.join(" ") && myTok.length >= 5;
    const credited = credit && (n.publisher === credit || n.syndicated_from === credit) && jaccard(myTok, tokens(n.title)) >= 0.6;
    if (sameCopy || nearCopy || titleOnlyCopy || credited) { origin = n; break; }
  }

  const [ins] = await sql<{ id: string }[]>`
    INSERT INTO source_documents (source_id, dataset, external_id, url, canonical_url, url_hash, content_hash, title, excerpt, raw_content,
      publisher, publisher_domain, language, source_type, published_at, provider_indexed_at, retrieved_at, updated_at, syndicated_from, metadata)
    VALUES (${adapter.id}, ${dataset}, ${doc.externalId}, ${doc.url}, ${canonical}, ${urlHash}, ${cHash}, ${doc.title}, ${doc.excerpt?.slice(0, 500) ?? null},
      ${policy.storeRawContent ? doc.rawContent ?? null : null}, ${doc.publisher}, ${doc.publisherDomain}, ${doc.language}, ${doc.sourceType},
      ${doc.publishedAt}, ${doc.providerIndexedAt ?? null}, ${now}, ${now}, ${credit ?? null}, ${sql.json(meta as never)})
    ON CONFLICT (source_id, external_id) DO UPDATE SET updated_at = now()
    RETURNING id`;
  const docId = ins.id;
  await sql`UPDATE source_documents SET origin_group = ${origin?.origin_group ?? docId} WHERE id = ${docId}`;

  // ---- retraction / withdrawal of an earlier document ---------------------
  if (doc.retracts) {
    const targetHash = doc.retracts.url ? sha256(canonicalizeUrl(doc.retracts.url)) : null;
    const targets = await sql<{ id: string }[]>`SELECT id FROM source_documents WHERE dataset = ${dataset}
      AND (url_hash = ${targetHash} OR (source_id = ${adapter.id} AND external_id = ${doc.retracts.externalId ?? ""}))`;
    const touched: TouchedEvent[] = [];
    for (const target of targets) {
      await sql`UPDATE source_documents SET is_retracted = true, retraction_note = ${doc.retracts.note}, updated_at = now() WHERE id = ${target.id}`;
      const evs = await sql<{ event_id: string }[]>`SELECT event_id FROM event_documents WHERE document_id = ${target.id}`;
      for (const e of evs) {
        await sql`INSERT INTO event_documents (event_id, document_id, relation) VALUES (${e.event_id}, ${docId}, 'retracts') ON CONFLICT DO NOTHING`;
        await attachClaims(sql, e.event_id, docId, doc, meta);
        touched.push(await recomputeEvent(sql, e.event_id, "retraction", `${doc.publisher}: ${doc.retracts.note}`));
      }
    }
    return { outcome: "retraction", documentId: docId, meta, touchedEvents: touched, lagSeconds };
  }

  // ---- correlate into events -------------------------------------------
  let eventIds: string[] = [];
  if (origin) {
    eventIds = (await sql<{ event_id: string }[]>`SELECT event_id FROM event_documents WHERE document_id = ${origin.id}`).map((r) => r.event_id);
  }
  if (!eventIds.length) {
    const match = await correlate(sql, dataset, doc, meta, t);
    if (match) eventIds = [match];
  }
  const touched: TouchedEvent[] = [];
  if (!eventIds.length) {
    if (stance !== "supports") {
      // A denial or note with nothing to attach to: keep the document, create no event.
      return { outcome: "inserted", documentId: docId, meta, touchedEvents: [], lagSeconds };
    }
    const key = `${meta.category}:${loc.countries.join(",") || "xx"}:${t.toISOString().slice(0, 10)}`;
    const region = loc.countries.length ? COUNTRY_BY_ISO2.get(loc.countries[0])!.region : null;
    const [e] = await sql<{ id: string }[]>`
      INSERT INTO events (dataset, title, category, country_codes, region, first_seen_at, last_published_at, correlation_key, revision_number)
      VALUES (${dataset}, ${stripSynthetic(doc.title)}, ${meta.category}, ${loc.countries}, ${region}, ${now}, ${doc.publishedAt}, ${key}, 0)
      RETURNING id`;
    eventIds = [e.id];
  }
  for (const eventId of eventIds) {
    await sql`INSERT INTO event_documents (event_id, document_id, relation) VALUES (${eventId}, ${docId}, 'reports') ON CONFLICT DO NOTHING`;
    await attachClaims(sql, eventId, docId, doc, meta);
    const r = await recomputeEvent(sql, eventId, "update", `New report from ${doc.publisher}`);
    touched.push(r);
  }
  return { outcome: "inserted", documentId: docId, meta, touchedEvents: touched, lagSeconds };
}

/** Find an existing event this document most likely describes. */
async function correlate(sql: Sql, dataset: Dataset, doc: NormalizedDocument, meta: DocMeta, t: Date): Promise<string | null> {
  const cands = await sql<{ id: string; category: Category; country_codes: string[]; location_name: string | null; precision: Precision | null; titles: string[]; heads: string[]; ref: Date; event_time_start: Date | null }[]>`
    SELECT e.id, e.category, e.country_codes, l.location_name, l.geographic_precision AS precision,
      array(SELECT d.title || '. ' || coalesce(d.excerpt, '') FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id WHERE ed.event_id = e.id LIMIT 12) AS titles,
      array(SELECT d.title FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id WHERE ed.event_id = e.id LIMIT 12) AS heads,
      coalesce(e.event_time_start,
        (SELECT min(d.published_at) FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id WHERE ed.event_id = e.id),
        e.first_seen_at) AS ref,
      e.event_time_start
    FROM events e LEFT JOIN event_locations l ON l.event_id = e.id AND l.is_primary
    WHERE e.dataset = ${dataset} AND e.canonical_event_id IS NULL
      AND coalesce(e.last_published_at, e.first_seen_at) BETWEEN ${new Date(t.getTime() - 48 * HOUR)} AND ${new Date(t.getTime() + 48 * HOUR)}
      AND (e.country_codes && ${meta.countries}::text[] OR (cardinality(e.country_codes) = 0 AND ${meta.countries.length} = 0))
    LIMIT 300`;
  const myTok = tokens(`${stripSynthetic(doc.title)}. ${doc.excerpt ?? ""}`);
  const myHead = tokens(stripSynthetic(doc.title));
  const clean = (x: string) => x.replace(/\(synthetic\)/gi, "");
  let best: { id: string; score: number } | null = null;
  for (const c of cands) {
    const compatible = c.category === meta.category || c.category === "other" || meta.category === "other" || meta.stance !== "supports";
    if (!compatible) continue;
    // anchor on the event's first report (not its latest), so events don't chain across days
    if (Math.abs(c.ref.getTime() - t.getTime()) > 36 * HOUR) continue;
    const docStart = meta.eventTime?.start ? Date.parse(meta.eventTime.start) : null;
    if (docStart && c.event_time_start && Math.abs(c.event_time_start.getTime() - docStart) > 12 * HOUR) continue;
    let score = Math.max(0, ...c.titles.map((x) => jaccard(myTok, tokens(clean(x)))), ...c.heads.map((x) => jaccard(myHead, tokens(clean(x)))));
    const cityName = meta.city?.name ?? null;
    if (cityName && c.precision === "city") {
      if (c.location_name?.split(",")[0].trim() !== cityName) continue;
      score += 0.25;
    }
    if (c.category === meta.category && Math.abs(c.ref.getTime() - t.getTime()) < 24 * HOUR) score += 0.1;
    if (docStart && c.event_time_start && Math.abs(c.event_time_start.getTime() - docStart) <= 2 * HOUR) score += 0.15;
    if (score >= 0.34 && (!best || score > best.score)) best = { id: c.id, score };
  }
  return best?.id ?? null;
}

/** Candidate claims for one (event, document) pair, with evidence links. */
async function attachClaims(sql: Sql, eventId: string, docId: string, doc: NormalizedDocument, meta: DocMeta) {
  await sql`DELETE FROM claim_evidence WHERE document_id = ${docId} AND claim_id IN (SELECT id FROM event_claims WHERE event_id = ${eventId})`;
  const excerpt = firstSentence(doc.excerpt) ?? doc.title.slice(0, 280);
  const upsertClaim = async (key: string, type: string, textValue: string, attributedTo: string | null, extra: { kind?: string; min?: number | null; max?: number | null; asOf?: Date | null } = {}) => {
    const [c] = await sql<{ id: string }[]>`
      INSERT INTO event_claims (event_id, claim_key, claim_type, text, attributed_to, casualty_kind, casualty_min, casualty_max, as_of)
      VALUES (${eventId}, ${key}, ${type}, ${textValue}, ${attributedTo}, ${extra.kind ?? null}, ${extra.min ?? null}, ${extra.max ?? null}, ${extra.asOf ?? null})
      ON CONFLICT (event_id, claim_key) DO UPDATE SET updated_at = now(),
        as_of = GREATEST(event_claims.as_of, EXCLUDED.as_of)
      RETURNING id`;
    return c.id;
  };
  const place = meta.city ? `${meta.city.name}, ${countryName(meta.city.iso2)}` : meta.countries.length ? meta.countries.map(countryName).join(", ") : "an unspecified location";
  const [ev] = await sql<{ category: Category }[]>`SELECT category FROM events WHERE id = ${eventId}`;
  const occurrenceText = `${CATEGORY_LABEL[ev.category]} reported in or near ${place}.`;
  const occId = await upsertClaim("occurrence", "occurrence", occurrenceText, null);
  await sql`INSERT INTO claim_evidence (claim_id, document_id, stance, excerpt) VALUES (${occId}, ${docId}, ${meta.stance}, ${excerpt})
    ON CONFLICT (claim_id, document_id) DO UPDATE SET stance = EXCLUDED.stance, excerpt = EXCLUDED.excerpt`;

  for (const c of meta.casualties) {
    const range = c.max === null ? `at least ${c.min}` : c.min === c.max ? `${c.min}` : `${c.min}–${c.max}`;
    const id = await upsertClaim(`casualty:${c.kind}:${c.min}:${c.max ?? "plus"}`, "casualty", `${range} people ${c.kind}`, doc.publisher,
      { kind: c.kind, min: c.min, max: c.max, asOf: doc.publishedAt });
    await sql`INSERT INTO claim_evidence (claim_id, document_id, stance, excerpt) VALUES (${id}, ${docId}, 'supports', ${c.phrase})
      ON CONFLICT (claim_id, document_id) DO NOTHING`;
  }
  if (doc.sourceType === "official_statement" || (meta.stance === "disputes" && looksOfficial(doc.excerpt ?? doc.title))) {
    const id = await upsertClaim(`official:${doc.publisher}:${sha256(doc.title).slice(0, 10)}`, "official_position", excerpt, doc.publisher, { asOf: doc.publishedAt });
    await sql`INSERT INTO claim_evidence (claim_id, document_id, stance, excerpt) VALUES (${id}, ${docId}, 'supports', ${excerpt})
      ON CONFLICT (claim_id, document_id) DO NOTHING`;
  }
}

interface EvDocRow {
  id: string; title: string; excerpt: string | null; publisher: string; source_type: string; origin_group: string | null;
  is_retracted: boolean; published_at: Date | null; relation: string; metadata: DocMeta; updated: boolean;
}

/** Recompute all derived event fields from its documents; write a revision on material change. */
export async function recomputeEvent(sql: Sql, eventId: string, changeType: "update" | "correction" | "retraction", reason: string): Promise<TouchedEvent> {
  const [prev] = await sql<{ revision_number: number; snapshot: Record<string, unknown> | null; category: Category }[]>`
    SELECT e.revision_number, e.category, r.snapshot FROM events e
    LEFT JOIN event_revisions r ON r.event_id = e.id AND r.revision_number = e.revision_number WHERE e.id = ${eventId}`;
  const docs = await sql<EvDocRow[]>`
    SELECT d.id, d.title, d.excerpt, d.publisher, d.source_type, d.origin_group, d.is_retracted, d.published_at, ed.relation, d.metadata,
      (d.updated_at > d.retrieved_at + interval '1 second') AS updated
    FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id WHERE ed.event_id = ${eventId}
    ORDER BY d.published_at NULLS LAST`;
  const live = docs.filter((d) => !d.is_retracted && d.metadata.stance === "supports");

  // claims: per-claim verification from independent origins
  type ClaimRow = { id: string; claim_key: string; claim_type: string; document_id: string; stance: "supports" | "disputes" | "retracts" };
  const claimRows: ClaimRow[] = await sql<ClaimRow[]>`
    SELECT c.id, c.claim_key, c.claim_type, ce.document_id, ce.stance FROM event_claims c JOIN claim_evidence ce ON ce.claim_id = c.id WHERE c.event_id = ${eventId}`;
  const byDoc = new Map(docs.map((d) => [d.id, d]));
  const byClaim = new Map<string, ClaimRow[]>();
  for (const r of claimRows) byClaim.set(r.id, [...(byClaim.get(r.id) ?? []), r]);
  let occurrence: ReturnType<typeof assessVerification> | null = null;
  for (const [claimId, rows] of byClaim) {
    const ev = rows.filter((r) => byDoc.has(r.document_id)).map((r) => {
      const d = byDoc.get(r.document_id)!;
      return { publisher: d.publisher, originGroup: d.origin_group ?? d.id, stance: r.stance, isRetracted: d.is_retracted };
    });
    const res = assessVerification(ev);
    if (rows[0].claim_key === "occurrence") occurrence = res;
    // casualty / official claims are attributed: they can be corroborated or retracted, never "proven"
    await sql`UPDATE event_claims SET status = ${res.status}, updated_at = now() WHERE id = ${claimId} AND status <> ${res.status}`;
  }
  const verification: Verification = occurrence?.status ?? "single_source";

  // category: majority of live supporting docs (excluding "other")
  const counts = new Map<Category, number>();
  for (const d of live) if (d.metadata.category !== "other") counts.set(d.metadata.category, (counts.get(d.metadata.category) ?? 0) + 1);
  const category = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? prev.category;

  // geography
  const countries = [...new Set(docs.flatMap((d) => d.metadata.countries ?? []))].sort();
  const region = countries.length ? COUNTRY_BY_ISO2.get(countries[0])?.region ?? null : null;
  const structured = docs.map((d) => d.metadata.structuredLocation).find((l) => l && l.lat !== null);
  const cityVotes = new Map<string, { n: number; city: NonNullable<DocMeta["city"]> }>();
  for (const d of docs) if (d.metadata.city) {
    const k = d.metadata.city.name;
    cityVotes.set(k, { n: (cityVotes.get(k)?.n ?? 0) + 1, city: d.metadata.city });
  }
  const topCity = [...cityVotes.values()].sort((a, b) => b.n - a.n)[0]?.city;
  const location = structured
    ? { lat: structured.lat, lng: structured.lng, name: structured.name, cc: structured.countryCode, precision: structured.precision, provenance: "Structured provider location", method: structured.method }
    : topCity
      ? { lat: topCity.lat, lng: topCity.lng, name: `${topCity.name}, ${countryName(topCity.iso2)}`, cc: topCity.iso2, precision: "city" as Precision, provenance: `Place name mentioned in ${cityVotes.get(topCity.name)!.n} report(s); city-level coordinates, not the exact site`, method: "gazetteer:city-name-match" }
      : countries.length
        ? { lat: null, lng: null, name: countries.map(countryName).join(", "), cc: countries[0], precision: "country" as Precision, provenance: "Country named in reporting; no finer location stated", method: "gazetteer:country-name-match" }
        : { lat: null, lng: null, name: null, cc: null, precision: "unknown" as Precision, provenance: "No location stated in reporting", method: "none" };
  await sql`DELETE FROM event_locations WHERE event_id = ${eventId} AND is_primary`;
  await sql`INSERT INTO event_locations (event_id, latitude, longitude, location_name, country_code, geographic_precision, provenance, geocoding_method, is_primary)
    VALUES (${eventId}, ${location.lat}, ${location.lng}, ${location.name}, ${location.cc}, ${location.precision}, ${location.provenance}, ${location.method}, true)`;

  // time
  const hints = docs.map((d) => d.metadata.eventTime).filter((h): h is NonNullable<DocMeta["eventTime"]> => !!h?.start).sort((a, b) => Date.parse(a.start!) - Date.parse(b.start!));
  const eventStart = hints[0]?.start ? new Date(hints[0].start) : null;
  const timePrecision: TimePrecision = hints[0]?.precision ?? "unknown";
  const published = docs.map((d) => d.published_at).filter((x): x is Date => !!x);
  const lastPublished = published.length ? new Date(Math.max(...published.map((d) => d.getTime()))) : null;
  const firstPublished = published.length ? new Date(Math.min(...published.map((d) => d.getTime()))) : null;

  // severity from current figures: latest live report per publisher
  const latestByPublisher = new Map<string, EvDocRow>();
  for (const d of live) latestByPublisher.set(d.publisher, d); // docs are ordered by published_at
  const casualties = [...latestByPublisher.values()].flatMap((d) => d.metadata.casualties ?? []);
  const sev = verification === "retracted"
    ? { level: null, rationale: "Not assessed: all supporting reports were retracted." }
    : assessSeverity({ category, text: live.map((d) => `${d.title} ${d.excerpt ?? ""}`).join(" "), casualties });
  let severity = sev.level as SeverityLevel | null;
  let severityRationale = sev.rationale;
  if (severity === 4 && verification === "single_source") {
    severity = 3;
    severityRationale += " Capped at High while only one originating report exists.";
  }

  // title & neutral summary
  const titleDoc = live.find((d) => d.source_type !== "official_statement") ?? docs[0];
  const translated = titleDoc?.metadata?.llm?.englishTitle;
  const title = translated ? `${translated} (machine-translated)` : stripSynthetic(titleDoc?.title ?? "Untitled event");
  const killedFigures = casualties.filter((c) => c.kind === "killed");
  const placeText = location.name ?? "an unspecified location";
  const summaryParts = [
    `${docs.length} report(s) from ${new Set(docs.map((d) => d.publisher)).size} publisher(s), tracing to ${occurrence?.independentOrigins ?? 0} independent originating report(s), describe ${CATEGORY_LABEL[category].toLowerCase()} in or near ${placeText}.`,
    eventStart ? `Reported event time: ${eventStart.toISOString().slice(0, 16).replace("T", " ")} UTC (${timePrecision} precision).` : `The event time is not stated; the first report was published ${firstPublished ? firstPublished.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "at an unknown time"}.`,
  ];
  if (killedFigures.length) {
    const lo = Math.min(...killedFigures.map((c) => c.min));
    const hi = Math.max(...killedFigures.map((c) => c.max ?? c.min));
    summaryParts.push(lo === hi ? `Reported fatality figure: ${lo} (attributed, unverified).` : `Reported fatality figures range from ${lo} to ${hi} across sources (attributed, unverified).`);
  }
  if (verification === "disputed") summaryParts.push("At least one party disputes the reports.");
  if (verification === "retracted") summaryParts.push("The supporting report(s) have since been retracted.");
  const summary = summaryParts.join(" ");
  const notes = [
    occurrence?.notes,
    location.precision === "city" ? "Location is city-level from a place-name mention; the exact site is not known." : location.precision === "country" ? "Only the country is known." : location.precision === "unknown" ? "Location unknown." : null,
    timePrecision === "unknown" ? "Event time not stated by sources." : null,
    killedFigures.length > 1 && new Set(killedFigures.map((c) => c.min)).size > 1 ? "Casualty figures differ between sources." : null,
  ].filter(Boolean).join(" ");
  const hasCorrection = docs.some((d) => d.relation === "retracts" || d.relation === "updates" || d.updated || /^update[:\s]/i.test(d.title));

  // actors (fixture/structured metadata only)
  for (const name of new Set(docs.flatMap((d) => d.metadata.actors ?? []))) {
    const type = /state security/i.test(name) ? "state" : /armed group|militia/i.test(name) ? "armed_group" : /UN |regional org/i.test(name) ? "international_org" : /civil/i.test(name) ? "civil_society" : "other";
    const [a] = await sql<{ id: string }[]>`INSERT INTO actors (name, actor_type) VALUES (${name}, ${type}) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`;
    await sql`INSERT INTO event_actor_links (event_id, actor_id, role) VALUES (${eventId}, ${a.id}, ${type === "international_org" ? "mediator" : "party"}) ON CONFLICT DO NOTHING`;
  }

  const snapshot = {
    title, category, severity, verification, location: location.precision, countries,
    independentOrigins: occurrence?.independentOrigins ?? 0,
    casualties: killedFigures.map((c) => `${c.min}-${c.max ?? "+"}`).sort().join(","),
  };
  const prevSnap = prev.snapshot as typeof snapshot | null;
  const changed = prevSnap
    ? (Object.keys(snapshot) as (keyof typeof snapshot)[]).filter((k) => JSON.stringify(snapshot[k]) !== JSON.stringify(prevSnap[k]))
    : ["created"];
  const material = changed.some((k) => ["created", "severity", "verification", "category", "title", "casualties", "location"].includes(k));
  let revision = prev.revision_number;
  const created = !prevSnap;
  if (changed.length) {
    revision += 1;
    const type = created ? "created" : changeType === "retraction" ? "retraction" : changeType === "correction" ? "correction" : "update";
    const why = created
      ? `Event created from ${reason.replace(/^New report from /, "report by ")}`
      : `${reason}. Changed: ${changed.map((k) => (k === "verification" || k === "severity") && prevSnap ? `${k} ${String(prevSnap[k])} → ${String(snapshot[k])}` : k).join(", ")}`;
    await sql`INSERT INTO event_revisions (event_id, revision_number, change_type, reason, snapshot)
      VALUES (${eventId}, ${revision}, ${type}, ${why}, ${sql.json(snapshot as never)})`;
  }
  await sql`UPDATE events SET title = ${title}, neutral_summary = ${summary}, category = ${category}, country_codes = ${countries}, region = ${region},
      event_time_start = ${eventStart}, event_time_precision = ${timePrecision}, last_published_at = ${lastPublished},
      severity_level = ${severity}, severity_rationale = ${severityRationale}, verification_status = ${verification}, uncertainty_notes = ${notes || null},
      document_count = ${docs.length}, publisher_count = ${new Set(docs.map((d) => d.publisher)).size},
      independent_origin_count = ${occurrence?.independentOrigins ?? 0}, has_correction = ${hasCorrection},
      revision_number = ${revision}, updated_at = now()
    WHERE id = ${eventId}`;

  // Publication gate: schema-validate before the event reaches dashboards.
  const errors = validateForPublication({
    title, category, countries, severity, verification,
    independentOrigins: occurrence?.independentOrigins ?? 0,
    publisherCount: Math.max(1, new Set(docs.map((d) => d.publisher)).size),
    documentCount: Math.max(1, docs.length),
    eventStart, lastPublished,
    location: { lat: location.lat, lng: location.lng, precision: location.precision },
    summary, hasRationale: !!severityRationale,
  });
  await sql`UPDATE events SET publication_state = ${errors.length ? "quarantined" : "published"}, validation_errors = ${errors},
      published_at = CASE WHEN ${errors.length === 0} THEN coalesce(published_at, now()) ELSE published_at END
    WHERE id = ${eventId}`;
  return { id: eventId, created, material: material && errors.length === 0, changeType: created ? "created" : changeType };
}

// ------------------------------------------------------------------ alerts
/** Create deduplicated in-app notifications for watchers of materially changed events. */
export async function notifyWatchers(sql: Sql, touched: TouchedEvent[], now = new Date()) {
  const ids = [...new Set(touched.filter((t) => t.material).map((t) => t.id))];
  if (!ids.length) return 0;
  const rows = await sql<{
    user_id: string; item_id: string; event_id: string; title: string; severity_level: number | null; verification_status: Verification;
    timezone: string; qs: number | null; qe: number | null; kind: string; value: string;
  }[]>`
    SELECT w.user_id, i.id AS item_id, e.id AS event_id, e.title, e.severity_level, e.verification_status, i.kind, i.value,
      coalesce(p.timezone, 'UTC') AS timezone, p.quiet_hours_start AS qs, p.quiet_hours_end AS qe
    FROM events e
    JOIN watchlist_items i ON (i.kind = 'country' AND i.value = ANY(e.country_codes)) OR (i.kind = 'region' AND i.value = e.region) OR (i.kind = 'category' AND i.value = e.category)
    JOIN watchlists w ON w.id = i.watchlist_id
    LEFT JOIN user_preferences p ON p.user_id = w.user_id
    WHERE e.id IN ${sql(ids)}
      AND (e.verification_status = 'retracted' OR coalesce(e.severity_level, 0) >= i.min_severity)
      AND (i.min_verification = 'single_source' OR e.verification_status IN ('corroborated', 'retracted'))`;
  let created = 0;
  for (const r of rows) {
    const retracted = r.verification_status === "retracted";
    const key = retracted ? `event:${r.event_id}:retracted` : r.severity_level === 4 ? `event:${r.event_id}:critical` : `event:${r.event_id}`;
    if (retracted) {
      const [had] = await sql`SELECT 1 FROM notifications WHERE user_id = ${r.user_id} AND dedupe_key = ${`event:${r.event_id}`}`;
      if (!had) continue; // only tell people about retractions of things we alerted them to
    }
    const deliverAfter = quietHoursEnd(now, r.timezone, r.qs, r.qe);
    const res = await sql`INSERT INTO notifications (user_id, event_id, watchlist_item_id, dedupe_key, title, body, severity_level, deliver_after)
      VALUES (${r.user_id}, ${r.event_id}, ${r.item_id}, ${key}, ${retracted ? `Retracted: ${r.title}` : r.title},
        ${`Matched your watchlist (${r.kind}: ${r.value}). Verification: ${r.verification_status.replace("_", " ")}.`}, ${r.severity_level}, ${deliverAfter})
      ON CONFLICT (user_id, dedupe_key) DO NOTHING`;
    created += res.count;
  }
  return created;
}

/** If `now` falls inside the user's quiet hours, return when they end; otherwise now. */
export function quietHoursEnd(now: Date, timezone: string, start: number | null, end: number | null): Date {
  if (start === null || end === null || start === end) return now;
  let hour: number;
  try {
    hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: timezone }).format(now));
  } catch {
    hour = now.getUTCHours();
  }
  const inQuiet = start < end ? hour >= start && hour < end : hour >= start || hour < end;
  if (!inQuiet) return now;
  const hoursLeft = (end - hour + 24) % 24 || 24;
  const d = new Date(now.getTime() + hoursLeft * HOUR);
  d.setUTCMinutes(0, 0, 0);
  return d;
}
