import "server-only";
import { db } from "@/lib/db/client";
import { computeActivityIndex } from "@/lib/domain/activity-index";
import type { EventFilters } from "@/lib/domain/filters";
import { COUNTRY_BY_ISO2, REGIONS } from "@/lib/domain/geo";
import {
  TIME_WINDOWS, type Category, type Claim, type Dataset, type EventDetail, type EventSummary, type EvidenceRef, type FeedPage,
  type Precision, type SeverityLevel, type SourceHealth, type SystemStatus, type TimePrecision, type Verification,
} from "@/lib/domain/types";
import { serverConfig } from "./config";
import { HttpError } from "./api";

export const mode = (): Dataset => serverConfig().mode;

interface EventRow {
  id: string; title: string; category: Category; country_codes: string[]; region: string | null;
  event_time_start: Date | null; event_time_precision: TimePrecision; first_seen_at: Date; last_published_at: Date | null; updated_at: Date;
  severity_level: SeverityLevel | null; verification_status: Verification; document_count: number; publisher_count: number;
  independent_origin_count: number; has_correction: boolean; revision_number: number;
  latitude: number | null; longitude: number | null; location_name: string | null; country_code: string | null;
  geographic_precision: Precision | null; provenance: string | null; geocoding_method: string | null; bookmarked?: boolean;
  sort_key?: Date;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

function toSummary(r: EventRow): EventSummary {
  return {
    id: r.id, title: r.title, category: r.category, countryCodes: r.country_codes, region: r.region,
    eventTimeStart: iso(r.event_time_start), eventTimePrecision: r.event_time_precision, firstSeenAt: r.first_seen_at.toISOString(),
    lastPublishedAt: iso(r.last_published_at), updatedAt: r.updated_at.toISOString(), severityLevel: r.severity_level,
    verificationStatus: r.verification_status, documentCount: r.document_count, publisherCount: r.publisher_count,
    independentOriginCount: r.independent_origin_count, hasCorrection: r.has_correction, revisionNumber: r.revision_number,
    location: r.geographic_precision
      ? { latitude: r.latitude, longitude: r.longitude, locationName: r.location_name, countryCode: r.country_code, precision: r.geographic_precision, provenance: r.provenance ?? "", geocodingMethod: r.geocoding_method ?? "" }
      : null,
    bookmarked: r.bookmarked ?? false,
  };
}

function sortExpr(f: EventFilters) {
  const sql = db();
  return f.sort === "occurred" ? sql`coalesce(e.event_time_start, e.last_published_at, e.first_seen_at)` : sql`coalesce(e.last_published_at, e.first_seen_at)`;
}

/** WHERE clause shared by feed, map, export and analyst retrieval. */
export function eventWhere(f: EventFilters, userId: string | null, now = new Date()) {
  const sql = db();
  const since = new Date(now.getTime() - TIME_WINDOWS[f.window] * 3_600_000);
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, (c) => "\\" + c)}%` : null;
  return sql`
    e.dataset = ${mode()} AND e.publication_state = 'published' AND e.canonical_event_id IS NULL
    AND coalesce(e.last_published_at, e.first_seen_at) > ${since}
    ${f.q ? sql`AND (e.search @@ plainto_tsquery('simple', ${f.q}) OR e.title ILIKE ${like})` : sql``}
    ${f.country.length ? sql`AND e.country_codes && ${f.country}::text[]` : sql``}
    ${f.region ? sql`AND e.region = ${f.region}` : sql``}
    ${f.category.length ? sql`AND e.category = ANY(${f.category})` : sql``}
    ${f.minSeverity ? sql`AND e.severity_level >= ${f.minSeverity}` : sql``}
    ${f.verification.length ? sql`AND e.verification_status = ANY(${f.verification})` : sql``}
    ${f.source.length ? sql`AND EXISTS (SELECT 1 FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id
        WHERE ed.event_id = e.id AND (d.source_id = ANY(${f.source}) OR d.publisher = ANY(${f.source})))` : sql``}
    ${f.bookmarked ? (userId ? sql`AND EXISTS (SELECT 1 FROM bookmarks b WHERE b.event_id = e.id AND b.user_id = ${userId})` : sql`AND false`) : sql``}`;
}

const selectCols = (userId: string | null) => {
  const sql = db();
  return sql`e.id, e.title, e.category, e.country_codes, e.region, e.event_time_start, e.event_time_precision, e.first_seen_at,
    e.last_published_at, e.updated_at, e.severity_level, e.verification_status, e.document_count, e.publisher_count,
    e.independent_origin_count, e.has_correction, e.revision_number,
    l.latitude, l.longitude, l.location_name, l.country_code, l.geographic_precision, l.provenance, l.geocoding_method,
    ${userId ? sql`EXISTS (SELECT 1 FROM bookmarks b WHERE b.event_id = e.id AND b.user_id = ${userId})` : sql`false`} AS bookmarked`;
};

function encodeCursor(d: Date, id: string) {
  return Buffer.from(`${d.toISOString()}|${id}`).toString("base64url");
}
function decodeCursor(c: string): [Date, string] {
  const [ts, id] = Buffer.from(c, "base64url").toString().split("|");
  const d = new Date(ts);
  if (!id || !/^[0-9a-f-]{36}$/.test(id) || Number.isNaN(d.getTime())) throw new HttpError(400, "Invalid cursor");
  return [d, id];
}

export async function listEvents(f: EventFilters, userId: string | null, cursor: string | null, limit = 30): Promise<FeedPage> {
  const sql = db();
  const sk = sortExpr(f);
  const after = cursor ? decodeCursor(cursor) : null;
  const rows = await sql<(EventRow & { total_count: number })[]>`
    SELECT ${selectCols(userId)}, ${sk} AS sort_key, count(*) OVER()::int AS total_count
    FROM events e LEFT JOIN event_locations l ON l.event_id = e.id AND l.is_primary
    WHERE ${eventWhere(f, userId)} ${after ? sql`AND (${sk}, e.id) < (${after[0]}, ${after[1]})` : sql``}
    ORDER BY ${sk} DESC, e.id DESC
    LIMIT ${limit + 1}`;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const total = after
    ? (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM events e WHERE ${eventWhere(f, userId)}`)[0].n
    : (rows[0]?.total_count ?? 0);
  return {
    items: page.map(toSummary),
    nextCursor: rows.length > limit && last ? encodeCursor(last.sort_key!, last.id) : null,
    total,
    asOf: new Date().toISOString(),
  };
}

/** All events matching filters for the map (bounded). */
export async function mapEvents(f: EventFilters, userId: string | null, cap = 2000) {
  const sql = db();
  const rows = await sql<EventRow[]>`
    SELECT ${selectCols(userId)} FROM events e LEFT JOIN event_locations l ON l.event_id = e.id AND l.is_primary
    WHERE ${eventWhere(f, userId)} ORDER BY ${sortExpr(f)} DESC LIMIT ${cap}`;
  return rows.map(toSummary);
}

export async function getEvent(id: string, userId: string | null): Promise<EventDetail | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const sql = db();
  const [r] = await sql<(EventRow & { neutral_summary: string | null; severity_rationale: string | null; uncertainty_notes: string | null; event_time_end: Date | null })[]>`
    SELECT ${selectCols(userId)}, e.neutral_summary, e.severity_rationale, e.uncertainty_notes, e.event_time_end
    FROM events e LEFT JOIN event_locations l ON l.event_id = e.id AND l.is_primary
    WHERE e.id = ${id} AND e.dataset = ${mode()} AND e.publication_state = 'published'`;
  if (!r) return null;
  const docs = await sql<{ id: string; title: string; url: string; publisher: string; source_type: EvidenceRef["sourceType"]; published_at: Date | null;
    retrieved_at: Date; origin_group: string | null; syndicated_from: string | null; is_retracted: boolean; relation: string; excerpt: string | null; retraction_note: string | null }[]>`
    SELECT d.id, d.title, d.url, d.publisher, d.source_type, d.published_at, d.retrieved_at, d.origin_group, d.syndicated_from, d.is_retracted,
      ed.relation, d.excerpt, d.retraction_note
    FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id WHERE ed.event_id = ${id} ORDER BY d.published_at NULLS LAST`;
  const ref = (d: (typeof docs)[number], stance: EvidenceRef["stance"], excerpt: string | null): EvidenceRef => ({
    documentId: d.id, title: d.title, url: d.url, publisher: d.publisher, sourceType: d.source_type, publishedAt: iso(d.published_at),
    retrievedAt: d.retrieved_at.toISOString(), stance, excerpt, originGroup: d.origin_group, syndicatedFrom: d.syndicated_from, isRetracted: d.is_retracted,
  });
  const byId = new Map(docs.map((d) => [d.id, d]));
  const claimRows = await sql<{ id: string; claim_type: Claim["claimType"]; text: string; attributed_to: string | null; status: Verification;
    casualty_kind: Claim["casualtyKind"]; casualty_min: number | null; casualty_max: number | null; as_of: Date | null; document_id: string; stance: EvidenceRef["stance"]; excerpt: string | null }[]>`
    SELECT c.id, c.claim_type, c.text, c.attributed_to, c.status, c.casualty_kind, c.casualty_min, c.casualty_max, c.as_of, ce.document_id, ce.stance, ce.excerpt
    FROM event_claims c JOIN claim_evidence ce ON ce.claim_id = c.id WHERE c.event_id = ${id}
    ORDER BY CASE c.claim_type WHEN 'occurrence' THEN 0 WHEN 'casualty' THEN 1 ELSE 2 END, c.created_at`;
  const claims = new Map<string, Claim>();
  for (const c of claimRows) {
    const d = byId.get(c.document_id);
    if (!d) continue;
    const claim = claims.get(c.id) ?? {
      id: c.id, claimType: c.claim_type, text: c.text, attributedTo: c.attributed_to, status: c.status, casualtyKind: c.casualty_kind,
      casualtyMin: c.casualty_min, casualtyMax: c.casualty_max, asOf: iso(c.as_of), evidence: [],
    };
    claim.evidence.push(ref(d, c.stance, c.excerpt));
    claims.set(c.id, claim);
  }
  const revisions = await sql<{ revision_number: number; change_type: EventDetail["revisions"][number]["changeType"]; reason: string; changed_at: Date }[]>`
    SELECT revision_number, change_type, reason, changed_at FROM event_revisions WHERE event_id = ${id} ORDER BY revision_number DESC`;
  const actors = await sql<{ name: string; actor_type: string; role: string }[]>`
    SELECT a.name, a.actor_type, l.role FROM event_actor_links l JOIN actors a ON a.id = l.actor_id WHERE l.event_id = ${id}`;
  const relatedRows = await sql<EventRow[]>`
    SELECT ${selectCols(userId)} FROM events e LEFT JOIN event_locations l ON l.event_id = e.id AND l.is_primary
    WHERE e.dataset = ${mode()} AND e.publication_state = 'published' AND e.id <> ${id} AND e.country_codes && ${r.country_codes}::text[]
      AND coalesce(e.last_published_at, e.first_seen_at) BETWEEN ${new Date((r.last_published_at ?? r.first_seen_at).getTime() - 4 * 86_400_000)}
        AND ${new Date((r.last_published_at ?? r.first_seen_at).getTime() + 4 * 86_400_000)}
    ORDER BY (e.category = ${r.category}) DESC, abs(extract(epoch FROM coalesce(e.last_published_at, e.first_seen_at) - ${r.last_published_at ?? r.first_seen_at})) LIMIT 6`;
  return {
    ...toSummary(r),
    neutralSummary: r.neutral_summary, severityRationale: r.severity_rationale, uncertaintyNotes: r.uncertainty_notes, eventTimeEnd: iso(r.event_time_end),
    claims: [...claims.values()],
    documents: docs.map((d) => ({ ...ref(d, "supports", d.excerpt), relation: d.relation })),
    revisions: revisions.map((x) => ({ revisionNumber: x.revision_number, changeType: x.change_type, reason: x.reason, changedAt: x.changed_at.toISOString() })),
    actors: actors.map((a) => ({ name: a.name, actorType: a.actor_type, role: a.role })),
    related: relatedRows.map(toSummary),
  };
}

export async function systemStatus(): Promise<SystemStatus> {
  const sql = db();
  const cfg = serverConfig();
  const [s] = await sql<{ last_ingestion: Date | null; last_event: Date | null; last_beat: Date | null }[]>`
    SELECT (SELECT max(finished_at) FROM ingestion_runs WHERE dataset = ${mode()} AND status IN ('ok','partial')) AS last_ingestion,
      (SELECT max(updated_at) FROM events WHERE dataset = ${mode()} AND publication_state = 'published') AS last_event,
      (SELECT max(last_beat_at) FROM worker_heartbeats WHERE mode = ${mode()}) AS last_beat`;
  const health = await sourceHealth();
  const degraded = health.filter((h) => h.enabled && (h.status === "degraded" || h.status === "down" || h.stale)).map((h) => h.name);
  const serverless = Boolean(process.env.VERCEL);
  const staleMinutes = serverless ? Math.max(cfg.staleAfterMinutes, 24 * 60) : cfg.staleAfterMinutes;
  const staleCutoff = Date.now() - staleMinutes * 60_000;
  const stale = !s.last_ingestion || s.last_ingestion.getTime() < staleCutoff;
  const beatOnline = !!s.last_beat && Date.now() - s.last_beat.getTime() < 90_000;
  return {
    mode: mode(),
    lastIngestionAt: iso(s.last_ingestion),
    lastEventUpdateAt: iso(s.last_event),
    degradedSources: degraded,
    stale,
    aiConfigured: !!cfg.anthropicApiKey,
    workerOnline: beatOnline || (serverless && !stale),
    workerLastBeatAt: iso(s.last_beat ?? (serverless ? s.last_ingestion : null)),
  };
}

export async function sourceHealth(): Promise<SourceHealth[]> {
  const sql = db();
  const cfg = serverConfig();
  const rows = await sql<{ id: string; name: string; kind: string; dataset: Dataset; enabled: boolean; status: SourceHealth["status"]; last_attempt_at: Date | null;
    last_success_at: Date | null; last_error: string | null; consecutive_failures: number; missing_config: string[]; refresh_seconds: number | null; p: Record<string, unknown> | null }[]>`
    SELECT s.id, s.name, s.kind, s.dataset, s.enabled, coalesce(h.status, 'unknown') AS status, h.last_attempt_at, h.last_success_at, h.last_error,
      coalesce(h.consecutive_failures, 0) AS consecutive_failures, coalesce(h.missing_config, '{}') AS missing_config, p.refresh_seconds,
      to_jsonb(p) AS p
    FROM sources s LEFT JOIN source_health h ON h.source_id = s.id LEFT JOIN source_policies p ON p.source_id = s.id
    WHERE s.dataset = ${mode()} ORDER BY s.name`;
  return rows.map((r) => {
    const p = r.p as Record<string, never> | null;
    const serverless = Boolean(process.env.VERCEL);
    const staleMins = serverless ? Math.max(cfg.staleAfterMinutes, 24 * 60) : cfg.staleAfterMinutes;
    const allowedGap = Math.max((r.refresh_seconds ?? 900) * 3 * 1000, staleMins * 60_000);
    return {
      id: r.id, name: r.name, kind: r.kind, dataset: r.dataset, enabled: r.enabled, status: r.status,
      lastAttemptAt: iso(r.last_attempt_at), lastSuccessAt: iso(r.last_success_at), lastError: r.last_error,
      consecutiveFailures: r.consecutive_failures, missingConfig: r.missing_config,
      stale: r.enabled && r.status !== "unconfigured" && (!r.last_success_at || Date.now() - r.last_success_at.getTime() > allowedGap),
      policy: p ? {
        documentationUrl: p.documentation_url, authRequired: p.auth_required, allowedUses: p.allowed_uses, redistribution: p.redistribution,
        attribution: p.attribution, rateLimit: p.rate_limit, refreshSeconds: p.refresh_seconds, expectedDelay: p.expected_delay,
        retention: p.retention, storeRawContent: p.store_raw_content, exportAllowed: p.export_allowed,
      } : null,
    };
  });
}

export async function publishers(): Promise<string[]> {
  const rows = await db()<{ publisher: string }[]>`SELECT DISTINCT publisher FROM source_documents WHERE dataset = ${mode()} ORDER BY 1 LIMIT 200`;
  return rows.map((r) => r.publisher);
}

/** Country (ISO2) or region overview. */
export async function regionOverview(code: string, periodDays: number, userId: string | null) {
  const sql = db();
  const country = COUNTRY_BY_ISO2.get(code.toUpperCase());
  const region = REGIONS.find((r) => r.toLowerCase().replace(/[^a-z]+/g, "-") === code.toLowerCase() || r === code);
  if (!country && !region) return null;
  const scope = country ? sql`${country.iso2} = ANY(e.country_codes)` : sql`e.region = ${region!}`;
  const since = new Date(Date.now() - periodDays * 86_400_000);
  const recent = await sql<EventRow[]>`
    SELECT ${selectCols(userId)} FROM events e LEFT JOIN event_locations l ON l.event_id = e.id AND l.is_primary
    WHERE e.dataset = ${mode()} AND e.publication_state = 'published' AND ${scope} ORDER BY coalesce(e.last_published_at, e.first_seen_at) DESC LIMIT 25`;
  const timeline = await sql<{ day: string; category: Category; n: number }[]>`
    SELECT to_char(date_trunc('day', coalesce(e.event_time_start, e.last_published_at, e.first_seen_at)), 'YYYY-MM-DD') AS day, e.category, count(*)::int AS n
    FROM events e WHERE e.dataset = ${mode()} AND e.publication_state = 'published' AND ${scope} AND e.verification_status <> 'retracted'
      AND coalesce(e.event_time_start, e.last_published_at, e.first_seen_at) > ${since}
    GROUP BY 1, 2 ORDER BY 1`;
  const actors = await sql<{ name: string; actor_type: string; n: number }[]>`
    SELECT a.name, a.actor_type, count(*)::int AS n FROM events e JOIN event_actor_links l ON l.event_id = e.id JOIN actors a ON a.id = l.actor_id
    WHERE e.dataset = ${mode()} AND e.publication_state = 'published' AND ${scope} AND coalesce(e.last_published_at, e.first_seen_at) > ${since} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 10`;
  const idxRows = await sql<{ t: Date; severity_level: SeverityLevel | null; verification_status: Verification; category: Category; document_count: number; publisher_count: number }[]>`
    SELECT coalesce(e.event_time_start, (SELECT min(d.published_at) FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id WHERE ed.event_id = e.id), e.first_seen_at) AS t,
      e.severity_level, e.verification_status, e.category, e.document_count, e.publisher_count
    FROM events e WHERE e.dataset = ${mode()} AND e.publication_state = 'published' AND ${scope} AND coalesce(e.last_published_at, e.first_seen_at) > ${new Date(Date.now() - 40 * 86_400_000)}`;
  const index = computeActivityIndex(idxRows.map((r) => ({ eventTime: r.t, severity: r.severity_level, verification: r.verification_status, category: r.category, documentCount: r.document_count, publisherCount: r.publisher_count })), new Date());
  const [cov] = await sql<{ docs: number; publishers: number; sources: string[]; last_doc: Date | null }[]>`
    SELECT count(DISTINCT d.id)::int AS docs, count(DISTINCT d.publisher)::int AS publishers, array_agg(DISTINCT d.source_id) AS sources, max(d.published_at) AS last_doc
    FROM events e JOIN event_documents ed ON ed.event_id = e.id JOIN source_documents d ON d.id = ed.document_id
    WHERE e.dataset = ${mode()} AND e.publication_state = 'published' AND ${scope} AND coalesce(e.last_published_at, e.first_seen_at) > ${since}`;
  return {
    code: country?.iso2 ?? code,
    kind: country ? ("country" as const) : ("region" as const),
    name: country?.name ?? region!,
    region: country?.region ?? region!,
    periodDays,
    recent: recent.map(toSummary),
    timeline,
    actors,
    index,
    coverage: { documents: cov.docs, publishers: cov.publishers, sources: (cov.sources ?? []).filter(Boolean), lastDocumentAt: iso(cov.last_doc) },
  };
}
