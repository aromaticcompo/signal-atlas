# Production deployment guide

## Topology

| Component | Requirement |
|---|---|
| Database | PostgreSQL 15+ with PostGIS 3 (managed, e.g. a provider that offers the `postgis` extension). Daily backups and point-in-time recovery. |
| Web | `npm run build && npm start` (Node 22+). Stateless; scale horizontally. |
| Worker | `npm run worker`. Exactly **one** long-running process per mode. It must not run inside serverless request handlers. |
| Scheduler (optional) | Anything that can `POST /api/admin/ingest` with `Authorization: Bearer $WORKER_TOKEN` for one-off runs |

The provided `Dockerfile` builds one image used for both web and worker. `docker-compose.yml` shows the wiring.

On serverless or Fluid-compute hosting (e.g. Vercel), deploy only the web app there. Run the worker on a long-running host (a container service, a VM, or a background-worker product), or trigger bounded runs from a scheduler through the admin endpoint. SSE connections are long-lived, so check your platform's maximum function duration. The client reconnects automatically (`retry: 10000`).

## Steps

1. Provision PostGIS and set `DATABASE_URL`. Leave `DB_PREPARE` unset.
2. Set `SESSION_SECRET` (≥ 32 random characters; the app refuses to start in production without it), `APP_MODE=connected`, and the provider variables (see [providers.md](providers.md)). Store secrets in your platform's secret manager, never in the image.
3. Run `npm run db:migrate` once per release, before starting the new web and worker processes. Migrations are forward-only SQL files in `db/migrations`.
4. Start the web servers behind TLS, then start one worker.
5. Point the load balancer health check at `GET /api/health` (returns 503 if the database is unreachable).
6. Optionally set `WORKER_TOKEN` and schedule `POST /api/admin/ingest {"sourceId":"rss-feeds"}`.

## Identity

The built-in sessions are private guest accounts held in an HMAC-signed, httpOnly, SameSite=Lax cookie. For real accounts, put an identity provider in front (OIDC through Auth.js, Clerk, Auth0 or similar). Then change `src/lib/server/session.ts` so it maps the provider's subject to a `users` row (`kind='member'`, `email`). Every query already filters on the server-side user id, so nothing else changes.

## Security checklist

- TLS everywhere. `secure` cookies are enabled automatically when `NODE_ENV=production`.
- Keep `SESSION_SECRET`, `ANTHROPIC_API_KEY`, `WORKER_TOKEN` and the database credentials only in server-side environment variables. The client bundle was scanned with canary values and contains none of them.
- Rate limits are in memory and per instance. With more than one web instance, use a shared store (Redis) or edge rate limiting.
- Egress: the worker fetches only allowlisted provider hosts, and safeFetch rejects private networks. For defense in depth, route worker egress through a proxy that blocks RFC 1918, link-local and metadata addresses.
- Add a Content-Security-Policy suited to your hosting (the app loads no third-party scripts or tiles).

## Observability

- Worker logs and route errors are one-line JSON on stdout with secrets redacted. Ship them to your log platform.
- Operational metrics are shown on **Sources** and returned by `GET /api/source-health`: per-provider status, last success, consecutive failures, maximum lag, duplicate rate, dead-letter count, recent runs, and AI calls and cost in the last 24 h (from `ai_usage`).
- Alert on: a source `down`; `/api/status` `stale=true`; the dead-letter count growing; AI cost above budget. Connect an error tracker (Sentry or similar) in `src/lib/server/api.ts` `handler()` and in the worker's catch blocks.
- Queue depth: the worker processes providers serially per tick. Watch `next_run_at` against the current time in `source_health` for falling behind. Move to a real queue (e.g. pg-boss or a managed queue) when you add many providers.

## Data retention and licensing

- Raw article content is stored only when a provider's `storeRawContent` is true (only for synthetic data in this build). Otherwise the database holds metadata, an excerpt of at most 500 characters, hashes and links.
- Exports withhold titles from providers whose `exportAllowed` is false.
- Schedule retention jobs to match each provider's terms (for example, delete `source_documents` older than N days for a given `source_id`; events keep their derived fields).
