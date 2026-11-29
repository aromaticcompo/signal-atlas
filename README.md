# SignalAtlas

A self-hosted dashboard for monitoring reported conflict and geopolitical events. Every event links back to its sources. It has a WebGL globe, a feed that collapses duplicate coverage into one event, event details that separate claims from evidence, country and region overviews, an AI analyst that answers from stored evidence, reproducible briefings, watchlists and alerts, and exports.

SignalAtlas is an original implementation. It does not use any third-party app's code, assets, private APIs or scoring methods.

> **Two modes, never mixed.** `APP_MODE=demo` shows synthetic fixtures with a permanent **DEMO · SYNTHETIC** badge. `APP_MODE=connected` shows only data retrieved from configured providers. Each row is tagged `dataset`, and every query filters on it.

## Quick start (no Docker, no paid credentials)

Requirements: Node.js 22 or newer (tested on 26.13).

```powershell
npm install
copy .env.example .env.local
npm run db:local
```

`npm run db:local` starts an embedded Postgres 17 with PostGIS (PGlite) on 127.0.0.1:54329 and stores data in `.data/`. Keep it running in its own terminal.

In a second terminal:

```powershell
npm run db:seed
npm run dev
```

`db:seed` runs the migrations, then feeds about 700 synthetic reports through the real ingestion pipeline. Open http://localhost:3000.

Optional, in a third terminal: `npm run worker`. In demo mode it moves the synthetic timeline forward as reports become due and generates daily briefings at 00:00 UTC.

To stop the embedded DB cleanly, run `npm run db:stop`. Avoid force-killing it: an unclean stop can corrupt `.data/pglite`, and you then need to delete that folder and run the seed again. To regenerate demo data, run `npm run db:seed -- --reset`.

### Container stack (real PostGIS)

```powershell
$env:SESSION_SECRET = "<48+ random chars>"; docker compose up --build
docker compose run --rm web npm run db:seed
```

## Persistent ingestion service

Collection runs in a separate, long-running **worker** process (`npm run worker`). It is built from:
- **Source registry:** code adapters plus `config/sources.json`. Each source has a default interval, a provider floor, and a `poll` or `stream` mode.
- **Scheduler:** exactly one, elected with a Postgres advisory lock.
- **Durable Postgres job queue:** leases with `SKIP LOCKED`, retries with backoff, dead letters, and reaping of leases left by crashed workers.
- **Checkpointed polling:** each poll fetches an overlapping incremental window. Writes are idempotent.
- **Encrypted credential store**, a **publication schema gate**, and **LLM enrichment** limited to translation, classification and location gaps, with a budget cap.
- **Freshness and outage indicators**, worker heartbeats, SSE (LISTEN/NOTIFY on real Postgres), and Prometheus metrics at `/api/metrics`.

Polling is periodic, not instantaneous. The dashboard and metrics report source publication delay, ingestion delay and dashboard delivery delay separately.

**Nothing is collected unless a worker process is running.** When none is, the dashboard says so. Host, supervisor, scheduler, interval and credential setup are described in **[docs/operations.md](docs/operations.md)**.

## Scripts

| Script | Purpose |
|---|---|
| `dev` / `build` / `start` | Next.js web app |
| `worker` / `worker:once` | Long-running scheduler + job worker / schedule-drain-exit for cron-style hosts |
| `sources -- list\|set-interval\|enable\|disable\|poll-now` | Inspect sources; change intervals (clamped to the provider floor) |
| `credentials -- gen-key\|set\|list\|delete` | Encrypted provider credentials (values read from stdin) |
| `db:local` / `db:stop` | Embedded Postgres + PostGIS for local development |
| `db:migrate` | Applies `db/migrations/*.sql` once each, in order |
| `db:seed` | Migrates, then ingests demo fixtures through the pipeline (idempotent; `-- --reset` clears demo data) |
| `test` | Unit tests (vitest) |
| `test:acceptance` | End-to-end checks against the running DB and web server |
| `typecheck` / `lint` | `tsc --noEmit` / ESLint |

## Architecture

```
providers ──► worker (scripts/worker.ts, separate process)
              fetch (SSRF-safe, retries, 429/Retry-After, conditional requests)
              → validate → normalize → dedupe (URL + content hash)
              → syndication detection (origin groups) → claim extraction
              → geocoding (gazetteer; no fabricated coordinates)
              → correlation into events → evidence assessment
              → store + revisions → watchlist alerts (deduplicated, quiet hours)
                     │
                PostgreSQL + PostGIS  ◄── Next.js route handlers (/api/*)
                     │                      ▲
                     └─ SSE /api/stream ────┘ browser (globe, feed, details…)
```

- **Next.js 16 (App Router, TypeScript, Tailwind 4).** All dashboard state lives in the URL (`?country=UA&event=<id>`), so the map, the feed and the detail drawer always read the same filters.
- **Data access** uses `postgres.js` with typed row interfaces. Migrations are hand-written SQL, including the PostGIS geography column and GIST index.
- **Globe**: `react-globe.gl` (three.js) with bundled Natural Earth polygons; no external textures. A keyboard-accessible SVG map (`d3-geo`) is the fallback when WebGL is unavailable, and users can also switch to it themselves.
- **Worker** is a plain Node process that is never run inside request handlers. `POST /api/admin/ingest` (bearer `WORKER_TOKEN`) triggers one bounded run for external schedulers.
- **SSE** sends a "changed" signal only when the database watermarks move. The UI never shows an animated "live" badge just because it refreshes, and the feed offers a refresh instead of reordering under the reader.

Key directories: `src/lib/domain` holds pure logic (text, geography, analysis, activity index, filters). `src/lib/ingest` holds the adapters, the pipeline and the runner. `src/lib/server` holds queries, sessions, API helpers, exports and briefings. `src/lib/analyst` holds retrieval and the LLM adapter. `src/components` holds the UI. `db/migrations` holds the SQL.

### Evidence model

- **Documents and events are separate** (`event_documents` is many-to-many). Claims (`event_claims`) link to documents through `claim_evidence`, with a stance of supports, disputes or retracts and a short excerpt.
- **Verification**: `single_source`, `corroborated`, `disputed` or `retracted`. It is computed from *independent origins*. Syndicated copies share an origin group, and several reports from the same publisher are merged (union-find), so repeated coverage never counts as corroboration. Official statements are attributed claims, never facts.
- **Severity** (reported impact) is separate from **confidence** (verification) and from **regional activity** (the index). Severity comes from rules, always carries a rationale, and is capped at High while only one originating report exists.
- **Casualty figures** are stored only as attributed claims, with source, range (an open-ended "at least N" stays open-ended) and an as-of time. Figures from different sources are never summed.
- **Locations**: city-level from a gazetteer match, otherwise country-only, otherwise unknown. Latitude and longitude stay `NULL` unless a real place was identified. On the map, country-level events shade the country; they never become a pin at its centroid.
- **Times**: event time when a source states it (with its precision), publication time and retrieval time are stored and shown separately. "Latest reports" and "Latest events" are separate sort orders.
- **Revisions**: every material change (verification, severity, casualty figures, category, title, location) writes an `event_revisions` row (created, update, correction or retraction). The detail view shows this history.

### Experimental activity index

`sai-1` is an original, versioned method. It is a descriptive aggregate of reporting, not a probability of conflict. See [docs/activity-index.md](docs/activity-index.md).

## API

| Method & path | Notes |
|---|---|
| `GET /api/events` | Filters: `q, country, region, category, minSeverity, verification, source, window (≤30d), sort, bookmarked`. Cursor pagination (`cursor`, `limit ≤ 100`); `view=map` returns up to 2,000 rows for the map. |
| `GET /api/events/:id` | Detail: claims, evidence, documents, revisions, actors, related events |
| `POST/DELETE /api/events/:id/bookmark` | Per user |
| `GET /api/regions/:code` | ISO2 country or region slug; `period=7\|30\|90`; includes the activity index and coverage |
| `GET/POST /api/briefings`, `GET /api/briefings/:id` | `:id` re-renders the briefing from its snapshot and reports `reproducible` |
| `POST /api/analyst`, `GET /api/analyst`, `GET /api/analyst/:sessionId` | Sessions are visible to their owner only |
| `GET /api/stream` | Server-Sent Events |
| `GET/POST/DELETE /api/watchlist`, `GET/PATCH /api/notifications`, `GET/PUT /api/preferences` | Per user |
| `POST /api/exports` | `{format: csv\|markdown\|pdf, filters}`. Includes the applied filters, timestamps, source links and caveats; respects provider export rules. |
| `GET /api/source-health`, `/api/status`, `/api/health`, `/api/meta`, `/api/modules` | Operations |

All input is validated with zod. Every route is rate-limited per IP. Requests that change state reject cross-origin `Origin` headers. Authorization is enforced on the server from the signed session cookie.

## Validation results (this build)

| Check | Result |
|---|---|
| `tsc --noEmit` | pass |
| ESLint | 0 errors (8 advisory React Compiler warnings, downgraded on purpose in `eslint.config.mjs`) |
| Unit tests (`npm test`) | 40/40: interval clamping/backoff/jitter, credential encryption and tamper detection, publication gate, enrichment policy, RSS ttl/Cache-Control, stream reconnect supervisor, plus dedupe and canonicalization, syndication/independence, geography, severity, casualties, activity index, map aggregation (no fabricated coordinates), filters, quiet hours, briefing reproducibility, SSRF guards, Retry-After/backoff, secret redaction, analyst retrieval planning |
| Acceptance (`npm run test:acceptance`) | 23/23: idempotent queue enqueue, retry→dead-letter, crashed-lease reaping, one poll per due source at the clamped interval, publication-gate quarantine and release, credentials encrypted and never returned by the API, retraction propagation into briefings, plus re-ingestion creates no duplicates; syndicated copies are not counted as corroboration; unknown locations have no coordinates; an independent report corroborates; late updates revise the existing event; retractions revise it; a provider outage shows degraded, then down; a missing key disables only that provider; feed, map and CSV export agree; the analyst cites only retrieved evidence and reports when evidence is insufficient; one user cannot read or delete another user's watchlist or chats (including with a forged cookie); cross-origin writes are rejected; briefings are reproducible; alerts are deduplicated and respect thresholds; invalid input returns 400 |
| `next build` | pass; all API routes are dynamic |
| Client bundle secret scan | Built with canary secrets: 0 occurrences of any secret value, DB URL or server-only module in `.next/static` |
| Concurrency (embedded DB) | 2 × 60 parallel API requests: all 200 |
| Persistent worker | Ran as a background process in demo mode: scheduler election, heartbeats, poll → store → SSE `changed` delivered ≈6 s after storage (local 5 s fallback check); connected `worker:once` polled UN News (duplicates recognised) and recorded GDELT HTTP 429 with exponential backoff to ~2 h |
| Live provider | Publisher RSS (UN News feed) ingested end to end in connected mode; a re-run produced only duplicates. GDELT returned HTTP 429 from this network on every attempt, so live GDELT ingestion is **unverified**; its outage is handled as a degraded source. |
| Browser | Desktop dashboard (globe, feed, filters, detail drawer, URL-synced selection), region overview, analyst, briefings, and the mobile layout (tabs, filter drawer, bottom sheet) checked visually |

## Remaining limitations

- **Accounts** are private guest accounts held in a signed cookie. There is no sign-in, account recovery or cross-device identity. Put a real identity provider in front for production (see [docs/deployment.md](docs/deployment.md)). Subscription and entitlement tables exist, but billing is not implemented.
- **Correlation and classification are heuristic.** They use token similarity, gazetteer matching and time windows. Some distinct same-day incidents in one country merge, and some reports of one incident split. The demo templates are deliberately repetitive, which makes this more visible. There is no LLM-based claim extraction.
- **The gazetteer is small**: about 70 countries and about 65 cities. Anywhere else resolves to country-only or unknown, never to an invented coordinate. Country names that are also common words (Chad, Jordan, Georgia) can produce false matches.
- **AI analyst**: without `ANTHROPIC_API_KEY` it lists evidence only. The LLM path (structured output, citation guard, refusal handling, cost tracking) typechecks but was **not run** here because no key was available.
- **GDELT** live ingestion is unverified (rate limited from this network). **ReliefWeb** needs an approved `RELIEFWEB_APPNAME` and was not run.
- **Email and push delivery**: preferences, quiet hours and digest mode are stored, and only the in-app notification center delivers. No SMTP or push sender is implemented.
- **Secondary modules** (aircraft, AIS, markets, forecasts) exist only as feature flags with status pages. No provider is wired, and no data from them is shown.
- **Country background profiles** are not bundled.
- **The embedded local DB** has one shared session. A custom wire-protocol multiplexer handles this safely for local use, but it is not for production. The in-memory rate limiter is per process.
- **SSRF**: the DNS check and the connection are separate lookups. A DNS-rebinding attacker controlling an allowlisted host could race them. Adapters pin hosts with allowlists; for stronger isolation, add a pinned-IP agent or an egress proxy.
- The PDF export is a plain-text, ASCII-only PDF.

## Docs

- [docs/providers.md](docs/providers.md): provider configuration, usage policies, credentials
- [docs/deployment.md](docs/deployment.md): production deployment guide
- [docs/activity-index.md](docs/activity-index.md): the sai-1 method
