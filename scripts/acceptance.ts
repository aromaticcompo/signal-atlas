// End-to-end acceptance checks against a running stack (DB + web server).
//   npm run test:acceptance            (BASE_URL defaults to http://localhost:3000)
// Uses an isolated throwaway source ("acceptance-test", dataset=connected) for
// the mutation tests and deletes everything it created afterwards.
import { connect } from "./sql";
import { demoAdapter } from "../src/lib/ingest/adapters/demo";
import { reliefwebAdapter } from "../src/lib/ingest/adapters/reliefweb";
import { processDocument } from "../src/lib/ingest/pipeline";
import { runSource } from "../src/lib/ingest/runner";
import type { NormalizedDocument, SourceAdapter } from "../src/lib/ingest/types";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const sql = connect();
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

async function http(path: string, init: RequestInit & { cookie?: string } = {}) {
  const res = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.headers ?? {}) } });
  const setCookie = res.headers.get("set-cookie")?.split(";")[0] ?? null;
  const text = await res.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch {}
  return { status: res.status, body: body as Record<string, unknown> & unknown[], setCookie };
}

const testAdapter = (fail = false): SourceAdapter => ({
  id: "acceptance-test", name: "Acceptance test source", kind: "news_discovery", dataset: "connected", homepage: "https://example.com",
  async fetchUpdates() { if (fail) throw new Error("simulated provider outage (HTTP 503)"); return { records: [], nextCursor: null }; },
  normalize: () => null,
  getHealth: () => ({ configured: true, missingConfig: [] }),
  getAttribution: () => "test",
  getUsagePolicy: () => ({ documentationUrl: "n/a", authRequired: "none", allowedUses: "test", redistribution: "test", attribution: "test", rateLimit: "n/a", refreshSeconds: 60, minRefreshSeconds: 60, mode: "poll", expectedDelay: "n/a", retention: "n/a", storeRawContent: false, exportAllowed: false }),
});

const doc = (id: string, publisher: string, title: string, excerpt: string, hoursAgo: number, extra: Partial<NormalizedDocument> = {}): NormalizedDocument => ({
  externalId: id, url: `https://${publisher.toLowerCase().replace(/\W/g, "")}.example/${id}`, title, excerpt, publisher,
  publisherDomain: `${publisher.toLowerCase().replace(/\W/g, "")}.example`, language: "en", sourceType: "news",
  publishedAt: new Date(Date.now() - hoursAgo * 3_600_000), ...extra,
});

async function cleanup() {
  await sql`DELETE FROM events WHERE id IN (SELECT ed.event_id FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id WHERE d.source_id = 'acceptance-test')`;
  await sql`DELETE FROM source_documents WHERE source_id = 'acceptance-test'`;
  await sql`DELETE FROM dead_letters WHERE source_id = 'acceptance-test'`;
  await sql`DELETE FROM sources WHERE id = 'acceptance-test'`;
}

async function main() {
  await cleanup();

  // 1. Re-ingesting the same records creates no duplicates.
  const [before] = await sql<{ e: number; d: number }[]>`SELECT (SELECT count(*)::int FROM events WHERE dataset='demo') e, (SELECT count(*)::int FROM source_documents WHERE dataset='demo') d`;
  await sql`UPDATE source_health SET checkpoint = NULL, last_success_at = NULL WHERE source_id = ${demoAdapter.id}`; // force full re-fetch
  const rerun = await runSource(sql, demoAdapter, { lookbackHours: 24 * 36 });
  const [after] = await sql<{ e: number; d: number }[]>`SELECT (SELECT count(*)::int FROM events WHERE dataset='demo') e, (SELECT count(*)::int FROM source_documents WHERE dataset='demo') d`;
  check("Re-ingesting identical records creates no duplicates", after.e === before.e && after.d === before.d && rerun.inserted === 0,
    `${rerun.fetched} re-fetched, ${rerun.duplicates} recognised as duplicates; events ${before.e}→${after.e}, documents ${before.d}→${after.d}`);

  // 2. Syndicated articles do not count as independent confirmation.
  const [syn] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM events WHERE dataset='demo' AND publisher_count >= 2 AND independent_origin_count = 1 AND verification_status = 'single_source'`;
  const [bad] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM events WHERE dataset='demo' AND independent_origin_count > publisher_count`;
  check("Syndicated copies do not count as independent corroboration", syn.n > 0 && bad.n === 0, `${syn.n} multi-publisher events remain single_source because coverage shares one origin`);

  // 3. Unknown locations are not assigned fabricated coordinates.
  const [loc] = await sql<{ fab: number; unknown: number; country: number }[]>`SELECT
    count(*) FILTER (WHERE geographic_precision IN ('country','region','unknown') AND latitude IS NOT NULL)::int fab,
    count(*) FILTER (WHERE geographic_precision = 'unknown')::int unknown, count(*) FILTER (WHERE geographic_precision = 'country')::int country FROM event_locations`;
  check("Unknown / country-level locations have no fabricated coordinates", loc.fab === 0, `${loc.unknown} unknown and ${loc.country} country-level locations, all without coordinates`);

  // 4. Late updates and retractions revise existing events (isolated source).
  const a = testAdapter();
  const { upsertSourceRegistry } = await import("../src/lib/ingest/pipeline");
  await upsertSourceRegistry(sql, [a]);
  const tx = <T,>(fn: (s: typeof sql) => Promise<T>) => sql.begin((t) => fn(t as unknown as typeof sql)) as Promise<T>;
  const r1 = await tx((t) => processDocument(t, a, doc("t1", "Alpha News", "Drone strike reported near Kharkiv, Ukraine", "A drone strike hit a depot near Kharkiv. At least 3 people were killed, officials said.", 5)));
  const eventId = r1.touchedEvents[0]?.id;
  await tx((t) => processDocument(t, a, doc("t2", "Beta Daily", "Strike hits depot near Kharkiv, officials say", "Officials said a strike hit a fuel depot near Kharkiv overnight. 3 people were killed.", 4)));
  const [e1] = await sql<{ verification_status: string; revision_number: number }[]>`SELECT verification_status, revision_number FROM events WHERE id = ${eventId}`;
  // late update: same URL, changed content (higher toll)
  const upd = await tx((t) => processDocument(t, a, doc("t1", "Alpha News", "Drone strike reported near Kharkiv, Ukraine", "A drone strike hit a depot near Kharkiv. At least 9 people were killed, officials said in an updated count.", 5)));
  const [e2] = await sql<{ revision_number: number; has_correction: boolean }[]>`SELECT revision_number, has_correction FROM events WHERE id = ${eventId}`;
  // retract both reports
  for (const [id, pub] of [["t1", "Alpha News"], ["t2", "Beta Daily"]]) {
    await tx((t) => processDocument(t, a, doc(`${id}-r`, pub, "Editor's note: report withdrawn", "Correction: an earlier report has been withdrawn.", 1,
      { retracts: { url: `https://${pub.toLowerCase().replace(/\W/g, "")}.example/${id}`, note: "withdrawn by publisher" } })));
  }
  const [e3] = await sql<{ verification_status: string; revision_number: number }[]>`SELECT verification_status, revision_number FROM events WHERE id = ${eventId}`;
  const types = (await sql<{ change_type: string }[]>`SELECT change_type FROM event_revisions WHERE event_id = ${eventId} ORDER BY revision_number`).map((r) => r.change_type);
  const [eventCount] = await sql<{ n: number }[]>`SELECT count(DISTINCT ed.event_id)::int n FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id WHERE d.source_id = 'acceptance-test'`;
  check("Independent second report corroborates the same event", e1?.verification_status === "corroborated", `status ${e1?.verification_status}`);
  check("Late update revises the existing event (no new event)", upd.outcome === "updated" && e2.revision_number > e1.revision_number && e2.has_correction && eventCount.n === 1, `revision ${e1.revision_number}→${e2.revision_number}`);
  check("Retractions revise the existing event to retracted", e3.verification_status === "retracted" && types.includes("retraction"), `history: ${types.join(" → ")}`);

  // 5. Provider outage produces a visible degraded state, without stopping others.
  const failing = testAdapter(true);
  const f1 = await runSource(sql, failing);
  const [h1] = await sql<{ status: string }[]>`SELECT status FROM source_health WHERE source_id = 'acceptance-test'`;
  await runSource(sql, failing); await runSource(sql, failing);
  const [h3] = await sql<{ status: string; last_error: string }[]>`SELECT status, last_error FROM source_health WHERE source_id = 'acceptance-test'`;
  check("Provider outage marks the source degraded, then down", f1.status === "failed" && h1.status === "degraded" && h3.status === "down", `after 1 failure: ${h1.status}; after 3: ${h3.status} (${h3.last_error})`);

  // 6. Missing credentials disable a provider gracefully.
  const saved = process.env.RELIEFWEB_APPNAME;
  delete process.env.RELIEFWEB_APPNAME;
  const rw = await runSource(sql, reliefwebAdapter);
  const [rwh] = await sql<{ status: string; missing_config: string[] }[]>`SELECT status, missing_config FROM source_health WHERE source_id = 'reliefweb'`;
  if (saved) process.env.RELIEFWEB_APPNAME = saved;
  check("Missing API key disables the provider without crashing", rw.status === "skipped" && rwh.status === "unconfigured", `missing: ${rwh.missing_config.join(",")}`);

  // 7. Watchlist alerts are created once per event (deduplicated) and respect thresholds.
  const { notifyWatchers } = await import("../src/lib/ingest/pipeline");
  const [u] = await sql<{ id: string }[]>`INSERT INTO users (kind) VALUES ('guest') RETURNING id`;
  const [w] = await sql<{ id: string }[]>`INSERT INTO watchlists (user_id, name) VALUES (${u.id}, 'acceptance') RETURNING id`;
  await sql`INSERT INTO watchlist_items (watchlist_id, kind, value, min_severity) VALUES (${w.id}, 'category', 'strike', 1), (${w.id}, 'category', 'protest', 4)`;
  const strikes = await sql<{ id: string }[]>`SELECT id FROM events WHERE dataset='demo' AND category='strike' AND verification_status <> 'retracted' AND severity_level < 4 LIMIT 3`;
  const protests = await sql<{ id: string }[]>`SELECT id FROM events WHERE dataset='demo' AND category='protest' AND coalesce(severity_level,0) < 4 LIMIT 3`;
  const touched = [...strikes, ...protests].map((e) => ({ id: e.id, created: false, material: true, changeType: "update" }));
  const n1 = await notifyWatchers(sql, touched);
  const n2 = await notifyWatchers(sql, touched); // repeat: must not duplicate
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM notifications WHERE user_id = ${u.id}`;
  await sql`DELETE FROM users WHERE id = ${u.id}`;
  check("Alerts are deduplicated and respect severity thresholds", n1 === strikes.length && n2 === 0 && n === strikes.length,
    `first pass ${n1}, repeat ${n2}; ${protests.length} protest events below the Critical threshold produced none`);

  // 8. Durable queue: idempotent enqueue, retry with backoff, dead-letter, lease reaping.
  const Q = await import("../src/lib/service/queue");
  await sql`DELETE FROM jobs WHERE dedupe_key LIKE 'acceptance:%'`;
  const j1 = await Q.enqueue(sql, "maintenance", { dedupeKey: "acceptance:q1", maxAttempts: 2, priority: 0 });
  const j1dup = await Q.enqueue(sql, "maintenance", { dedupeKey: "acceptance:q1", maxAttempts: 2, priority: 0 });
  const [l1] = await Q.lease(sql, "acceptance-worker", 1, 60);
  const qr1 = await Q.fail(sql, l1, "simulated failure 1");
  const [afterRetry] = await sql<{ state: string; run_after: Date }[]>`SELECT state, run_after FROM jobs WHERE id = ${j1}`;
  await sql`UPDATE jobs SET run_after = now() WHERE id = ${j1}`;
  const [l2] = await Q.lease(sql, "acceptance-worker", 1, 60);
  const qr2 = await Q.fail(sql, l2, "simulated failure 2");
  const [dead] = await sql<{ state: string }[]>`SELECT state FROM jobs WHERE id = ${j1}`;
  const [dl] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM dead_letters WHERE job_id = ${j1}`;
  check("Queue enqueue is idempotent; failures retry with backoff then dead-letter", !!j1 && j1dup === null && qr1 === "retry" && afterRetry.state === "queued" &&
    afterRetry.run_after.getTime() > Date.now() + 10_000 && qr2 === "dead" && dead.state === "dead" && dl.n === 1,
    `attempt 1 → retry at +${Math.round((afterRetry.run_after.getTime() - Date.now()) / 1000)}s, attempt 2 → ${qr2}, dead letters ${dl.n}`);
  const j2 = await Q.enqueue(sql, "maintenance", { dedupeKey: "acceptance:q2", priority: 0 });
  await Q.lease(sql, "crashed-worker", 1, 60);
  await sql`UPDATE jobs SET locked_until = now() - interval '1 second' WHERE id = ${j2}`; // simulate a crashed worker's expired lease
  const reaped = await Q.reapExpiredLeases(sql);
  const [j2s] = await sql<{ state: string; locked_by: string | null }[]>`SELECT state, locked_by FROM jobs WHERE id = ${j2}`;
  check("Expired leases from crashed workers return to the queue", reaped >= 1 && j2s.state === "queued" && j2s.locked_by === null);
  await sql`DELETE FROM jobs WHERE dedupe_key LIKE 'acceptance:%'`;
  await sql`DELETE FROM dead_letters WHERE job_id = ${j1}`;

  // 9. Scheduler: one poll per due source, interval clamped to the provider floor.
  const S = await import("../src/lib/service/scheduler");
  await sql`DELETE FROM jobs WHERE kind = 'poll' AND source_id = ${demoAdapter.id} AND state = 'queued'`;
  await sql`INSERT INTO source_settings (source_id, interval_seconds, updated_by) VALUES (${demoAdapter.id}, 60, 'acceptance')
    ON CONFLICT (source_id) DO UPDATE SET interval_seconds = 60`;
  await sql`UPDATE source_health SET next_run_at = now() - interval '1 second', provider_min_interval_seconds = 300 WHERE source_id = ${demoAdapter.id}`;
  await S.scheduleDue(sql, [demoAdapter], "demo");
  await S.scheduleDue(sql, [demoAdapter], "demo"); // second tick must not duplicate
  const [polls] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM jobs WHERE kind = 'poll' AND source_id = ${demoAdapter.id} AND state = 'queued'`;
  const [eff] = await sql<{ effective_interval_seconds: number; delta: number }[]>`SELECT effective_interval_seconds, extract(epoch FROM next_run_at - now())::int AS delta FROM source_health WHERE source_id = ${demoAdapter.id}`;
  check("Scheduler enqueues one poll per due source and never polls faster than allowed", polls.n === 1 && eff.effective_interval_seconds === 300 && eff.delta >= 290,
    `override 60s, floor 60s, provider-signalled 300s → effective ${eff.effective_interval_seconds}s; next poll in ${eff.delta}s`);
  await sql`DELETE FROM jobs WHERE kind = 'poll' AND source_id = ${demoAdapter.id} AND state = 'queued'`;
  await sql`DELETE FROM source_settings WHERE source_id = ${demoAdapter.id}`;
  await sql`UPDATE source_health SET provider_min_interval_seconds = NULL WHERE source_id = ${demoAdapter.id}`;

  // 10. Publication gate: a provider supplying centroid coordinates for a country-level location is quarantined.
  const { recomputeEvent } = await import("../src/lib/ingest/pipeline");
  await upsertSourceRegistry(sql, [a]);
  const g1 = await tx((t) => processDocument(t, a, doc("g1", "Gamma Wire", "Shelling reported in Sudan border area", "Shelling was reported in a border area of Sudan, officials said.", 2,
    { location: { name: "Sudan", countryCode: "SD", lat: 15.5, lng: 30.2, precision: "country", method: "provider-centroid" } })));
  const gid = g1.touchedEvents[0]?.id;
  const [gev] = await sql<{ publication_state: string; validation_errors: string[] }[]>`SELECT publication_state, validation_errors FROM events WHERE id = ${gid}`;
  const visible = await http(`/api/events/${gid}`).catch(() => ({ status: 0 }));
  check("Publication gate quarantines invalid events and hides them from the API", gev?.publication_state === "quarantined" && (visible.status === 404 || visible.status === 0),
    `${gev?.validation_errors.join("; ")}; GET /api/events/:id → ${visible.status}`);
  await sql`UPDATE source_documents SET metadata = metadata - 'structuredLocation' WHERE source_id = 'acceptance-test'`;
  await tx((t) => recomputeEvent(t, gid, "correction", "provider corrected location"));
  const [gev2] = await sql<{ publication_state: string }[]>`SELECT publication_state FROM events WHERE id = ${gid}`;
  check("A corrected event leaves quarantine and is published", gev2.publication_state === "published");

  // 11. Encrypted credentials: stored ciphertext only, value never exposed via the API.
  const C = await import("../src/lib/service/credentials");
  const prevKey = process.env.CREDENTIALS_KEY;
  process.env.CREDENTIALS_KEY = (await import("node:crypto")).randomBytes(32).toString("base64");
  const secret = `acceptance-secret-${Date.now()}`;
  await C.setCredential(sql, "AIS_API_KEY", secret);
  const [row] = await sql<{ ciphertext: string }[]>`SELECT ciphertext FROM credentials WHERE name = 'AIS_API_KEY'`;
  await C.refreshCredentials(sql, true);
  const resolved = C.credential("AIS_API_KEY");
  const apiDump = JSON.stringify([(await http("/api/source-health").catch(() => ({ body: "" }))).body, (await http("/api/modules").catch(() => ({ body: "" }))).body]);
  check("Credentials are encrypted at rest and never returned by the API", !row.ciphertext.includes(secret) && resolved === secret && !apiDump.includes(secret));
  await C.deleteCredential(sql, "AIS_API_KEY");
  if (prevKey) process.env.CREDENTIALS_KEY = prevKey; else delete process.env.CREDENTIALS_KEY;

  await cleanup();

  // ---- HTTP checks against the running web server ----
  const health = await http("/api/health").catch(() => null);
  if (!health || health.status !== 200) {
    check("Web server reachable for HTTP checks", false, `start it with npm run dev (BASE_URL=${BASE})`);
  } else {
    // 7. Filters produce consistent results across views.
    const q = "window=30d&category=strike,armed_clash&minSeverity=2";
    const feed = await http(`/api/events?${q}&limit=5`);
    const map = await http(`/api/events?${q}&view=map`);
    const exp = await http(`/api/exports`, { method: "POST", body: JSON.stringify({ format: "csv", filters: Object.fromEntries(new URLSearchParams(q)) }) });
    const csvRows = String(exp.body).split("\n").filter((l) => l && !l.startsWith("#")).length - 1;
    const total = (feed.body as unknown as { total: number }).total;
    const mapCount = ((map.body as unknown as { items: unknown[] }).items).length;
    check("Feed, map and export agree for the same filters", total === mapCount && total === csvRows, `feed total ${total}, map ${mapCount}, csv ${csvRows}`);

    // 8. Analyst cites retrieved evidence and handles missing evidence.
    const userA = await http("/api/watchlist");
    const cookieA = userA.setCookie!;
    const ans = await http("/api/analyst", { method: "POST", cookie: cookieA, body: JSON.stringify({ question: "What changed in Ukraine over the last 7 days?" }) });
    const answer = (ans.body as unknown as { answer: { evidence: { ref: string }[]; facts: { citations: string[] }[]; evidenceCutoff: string | null }; sessionId: string });
    const refs = new Set(answer.answer.evidence.map((e) => e.ref));
    const cited = answer.answer.facts.every((f) => f.citations.length > 0 && f.citations.every((c) => refs.has(c)));
    check("Analyst answers cite only retrieved evidence and state a cutoff", ans.status === 200 && refs.size > 0 && cited && !!answer.answer.evidenceCutoff, `${refs.size} evidence records, ${answer.answer.facts.length} cited statements`);
    const none = await http("/api/analyst", { method: "POST", cookie: cookieA, body: JSON.stringify({ question: "What happened in Argentina in the last 6 hours?" }) });
    const noneA = (none.body as unknown as { answer: { insufficientEvidence: boolean; evidence: unknown[] } }).answer;
    check("Analyst reports insufficient evidence instead of inventing", noneA.insufficientEvidence && noneA.evidence.length === 0);

    // 9. Users cannot access another user's watchlist or chats.
    const add = await http("/api/watchlist", { method: "POST", cookie: cookieA, body: JSON.stringify({ kind: "country", value: "UA" }) });
    const itemId = (add.body as unknown as { item: { id: string } }).item.id;
    const userB = await http("/api/watchlist");
    const cookieB = userB.setCookie!;
    const bList = (userB.body as unknown as { items: { id: string }[] }).items;
    const bDelete = await http(`/api/watchlist?id=${itemId}`, { method: "DELETE", cookie: cookieB });
    const bChat = await http(`/api/analyst/${answer.sessionId}`, { cookie: cookieB });
    const forged = await http(`/api/analyst/${answer.sessionId}`, { cookie: `sa_session=${cookieA.split("=")[1].split(".")[0]}.forged` });
    const aStill = await http("/api/watchlist", { cookie: cookieA });
    const stillThere = (aStill.body as unknown as { items: { id: string }[] }).items.some((i) => i.id === itemId);
    check("Another user cannot read or delete a watchlist or chat", !bList.some((i) => i.id === itemId) && bDelete.status === 404 && bChat.status === 404 && forged.status === 404 && stillThere,
      `B delete → ${bDelete.status}, B read chat → ${bChat.status}, forged cookie → ${forged.status}`);
    const crossSite = await http("/api/watchlist", { method: "POST", cookie: cookieA, headers: { origin: "https://evil.example" }, body: JSON.stringify({ kind: "country", value: "SD" }) });
    check("Cross-origin state-changing requests are rejected", crossSite.status === 403);
    await http(`/api/watchlist?id=${itemId}`, { method: "DELETE", cookie: cookieA });

    // 10. Briefings are reproducible from their stored evidence snapshot.
    const list = await http("/api/briefings");
    const ids = ((list.body as unknown as { items: { id: string }[] }).items).slice(0, 5).map((b) => b.id);
    const repro = await Promise.all(ids.map((id) => http(`/api/briefings/${id}`).then((r) => (r.body as unknown as { reproducible: boolean }).reproducible)));
    check("Briefings re-render identically from stored snapshots", ids.length > 0 && repro.every(Boolean), `${repro.filter(Boolean).length}/${ids.length} verified`);

    // Correction propagation: retracting an event flags every briefing that contains it.
    const { generateBriefing } = await import("../src/lib/server/briefings-core");
    const bid = await generateBriefing(sql, "demo", "global", null, new Date());
    const [snap] = await sql<{ evidence_snapshot: { events: { id: string; sources: { url: string }[] }[] } }[]>`SELECT evidence_snapshot FROM briefings WHERE id = ${bid}`;
    const target = snap.evidence_snapshot.events.find((e) => e.sources.length === 1) ?? snap.evidence_snapshot.events[0];
    const targetUrl = target.sources[0].url;
    const [srcDoc] = await sql<{ publisher: string; publisher_domain: string }[]>`SELECT publisher, publisher_domain FROM source_documents WHERE url = ${targetUrl}`;
    await tx((t) => processDocument(t, demoAdapter, {
      externalId: `acceptance-retraction-${Date.now()}`, url: `https://${srcDoc.publisher_domain}/notes/acceptance-${Date.now()}`,
      title: "Editor's note: report withdrawn (synthetic)", excerpt: "Correction: an earlier report has been withdrawn.", publisher: srcDoc.publisher,
      publisherDomain: srcDoc.publisher_domain, language: "en", sourceType: "news", publishedAt: new Date(),
      retracts: { url: targetUrl, note: "acceptance test retraction" }, metadata: { synthetic: true },
    }));
    const br = await http(`/api/briefings/${bid}`);
    const revised = (br.body as unknown as { revisedSince: { id: string; change: string }[] }).revisedSince;
    check("Retractions propagate to briefings that cited the event", revised.some((r) => r.id === target.id),
      `briefing flags ${revised.length} revised event(s): ${revised.map((r) => r.change).join(", ")}`);
    await sql`DELETE FROM briefings WHERE id = ${bid}`;

    // 11. Input validation.
    const badFilter = await http("/api/events?minSeverity=9");
    const badCursor = await http("/api/events?cursor=not-a-cursor");
    check("Invalid input is rejected with 400", badFilter.status === 400 && badCursor.status === 400);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} acceptance checks passed`);
  await sql.end();
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  await cleanup().catch(() => {});
  await sql.end();
  process.exit(1);
});
