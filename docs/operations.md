# Ingestion service operations

SignalAtlas collects data with **scheduled polling** of publisher feeds and APIs. It is not instantaneous reporting: every item reaches the dashboard after (1) the publisher's own delay, (2) the wait for the next scheduled poll plus processing, and (3) delivery to open browsers. All three are measured and shown separately (see *Delays*).

> **The service runs only while a worker process runs.** Nothing keeps polling after the worker stops, the host shuts down, or the environment that started it ends, and that includes a development session or a terminal. The dashboard then shows **"Ingestion worker offline"** and the data turns stale. You need a long-running host and a process supervisor (below).

## Components

| Component | Process | Role |
|---|---|---|
| PostgreSQL 15+ / PostGIS | managed DB | All state: data, job queue, checkpoints, schedules, heartbeats, encrypted credentials |
| Web | `npm start` (Next.js) | Dashboards, API, SSE. Stateless; never runs ingestion. Scale horizontally. |
| Worker | `npm run worker` | Scheduler + job runner. Long-running. Run 1 or more. |

### Worker internals

- **Source registry**: code adapters (GDELT, ReliefWeb, demo) plus feeds declared in `config/sources.json`. Each source has a default interval, a provider floor (`minRefreshSeconds`) and a mode (`poll` or `stream`).
- **Scheduler**: exactly one worker holds a Postgres advisory lock and runs the scheduler, so several workers can run without double-scheduling. Every 10 s it enqueues a `poll` job for each source whose persisted `next_run_at` is due. If the scheduler worker dies, its lock is released and another worker takes over at its next start.
- **Durable job queue** (`jobs` table): jobs are leased with `FOR UPDATE SKIP LOCKED` and a 10-minute lease. Enqueueing is idempotent per `dedupe_key`. Failed jobs retry with exponential backoff and jitter, or a provider's `Retry-After`. After `max_attempts` they move to `dead` and are recorded in `dead_letters`. Leases left by crashed workers are returned to the queue by the maintenance job.
- **Poll job**: reads the checkpoint (cursor, ETag, Last-Modified) and fetches an **overlapping incremental window**: from the last success minus 2 h, plus each adapter's own overlap. It then normalizes and validates each record and processes it in its own transaction. Writes are idempotent, using unique URL hashes and source/external-ID keys, so overlap re-fetches count as duplicates. Records that fail go to `dead_letters`; the rest go through the pipeline (deduplication and syndication detection, claims, geocoding, correlation, evidence) and the **publication gate**, which schema-validates each event before dashboards see it. Watchers are notified and the next poll is scheduled.
- **Stream sources** (`mode: "stream"`) run under a supervisor that reconnects with capped backoff. No stream provider is configured in this build.
- **Enrich job**: LLM only for gaps (see *LLM use*).
- **Briefings** run daily per dataset; **maintenance** runs every 10 min (lease reaping, pruning).

## Polling intervals: configurable, never faster than the provider allows

```
effective = max(operator override or default, provider floor,
                provider-signalled minimum [RSS <ttl>, Cache-Control max-age, Retry-After])
```

After consecutive failures the next poll backs off exponentially, capped at 6 h. Jitter only ever lengthens an interval.

| Source | Default | Floor | Basis for the floor |
|---|---|---|---|
| gdelt-doc | 15 min | 5 min | GDELT asks for ≥ 5 s between requests; we stay far below that rate |
| reliefweb | 30 min | 15 min | 1,000 calls/day per appname |
| rss-un-news | 30 min | 15 min | No published limit; polite default. Feed `<ttl>` and `Cache-Control` are honoured |
| other RSS (disabled until terms are verified) | 15 min | 10 min | Same |
| demo-synthetic | 2 min | 1 min | Local synthetic data |

```powershell
npm run sources -- list
npm run sources -- set-interval rss-un-news 3600
npm run sources -- disable gdelt-doc
npm run sources -- poll-now rss-un-news
```

A request below the floor is stored as the floor. `poll-now` never runs earlier than the last attempt plus the floor. `POST /api/admin/ingest` (bearer `WORKER_TOKEN`) enqueues the same job and never ingests inside the web request.

## Credentials

Credentials are resolved in this order: the process environment (inject from your platform's secret manager), then the encrypted `credentials` table.

```powershell
npm run credentials -- gen-key
```

Store the printed key as `CREDENTIALS_KEY` in the worker and web environments only. Then pipe each secret in on stdin, so it never appears in argv or shell history:

```powershell
<your secret manager command> | npm run credentials -- set RELIEFWEB_APPNAME
```
```powershell
npm run credentials -- list
```

- Encryption is AES-256-GCM with a random IV per value and an authentication tag. The key ID is stored, so rotation is detectable.
- No API returns credential values. Logs redact env and stored secret values.
- Rotating `CREDENTIALS_KEY`: set the new key, re-run `set` for each name, and restart workers. Values encrypted with the old key are treated as missing, not as a crash.

## Delays (what the dashboard and metrics mean)

| # | Delay | Measured as | Where shown |
|---|---|---|---|
| 1 | Source publication delay | `provider_indexed_at − published_at`. Only when a provider exposes both; otherwise **unknown**. GDELT exposes only its own first-seen time, so we store that as `provider_indexed_at` and leave `published_at` null rather than guessing. | Sources → Delays; `signalatlas_publication_delay_seconds` |
| 2 | Ingestion delay | `ingested_at − (published_at or provider_indexed_at)`. Includes waiting for the next poll, so a 30 min interval means up to about 30 min plus processing. Backfilled items (older than 48 h at ingestion) are excluded from the percentiles. | Sources → Delays; per-document line in event details; `signalatlas_ingest_delay_seconds` |
| 3 | Dashboard delivery delay | From storage to the SSE message leaving the web server (server-measured), plus the browser's refetch. With real Postgres, LISTEN/NOTIFY wakes SSE within about 1 s, with a 15 s safety check. The embedded dev DB uses a 5 s check. | Sources → Delays; `signalatlas_delivery_push_lag_seconds` |

The header's "Last poll" is the last completed ingestion run. It is **not** a claim that events are live.

## LLM use

Collection, deduplication, correlation and scoring are deterministic. The model (`ENRICH_MODEL`, default `claude-opus-5-5` at low effort) is called only for documents that need **translation** (non-English), **classification** (rules returned "other"), **location extraction** (no country found), or a **summary** (headline-only items with one of the gaps above). Synthetic demo data is never sent.

Safeguards:
- Document text is wrapped as untrusted data.
- Output must pass a JSON schema.
- The model never supplies coordinates or ISO codes; place names it returns are resolved through the gazetteer or ignored.
- Low-confidence output is not applied, and every applied change writes an event revision naming the model and prompt version.
- Runs are idempotent per input hash.
- `LLM_DAILY_BUDGET_USD` (default 5) stops calls when reached.
- Disable entirely with `LLM_ENRICHMENT=false`.

## Running it

### Required for operation

1. A long-running **worker host**: a VM, a container service (ECS, Cloud Run jobs with min-instances, Fly Machines, Kubernetes Deployment), Railway/Render background workers, Vercel Daemons, or similar. Serverless request functions are **not** suitable: they stop when the request ends.
2. A **process supervisor** that restarts the worker on crash and on host reboot: systemd, Docker `restart: unless-stopped`, a Kubernetes Deployment, or the platform's own.
3. PostgreSQL reachable from both the worker and web hosts.
4. Monitoring that scrapes `/api/metrics` and alerts (below).

### systemd example

```ini
[Unit]
Description=SignalAtlas ingestion worker
After=network-online.target

[Service]
WorkingDirectory=/srv/signalatlas
EnvironmentFile=/etc/signalatlas/worker.env   # APP_MODE, DATABASE_URL, CREDENTIALS_KEY, ...
ExecStart=/usr/bin/npm run worker
Restart=always
RestartSec=10
KillSignal=SIGTERM
TimeoutStopSec=120

[Install]
WantedBy=multi-user.target
```

On SIGTERM the worker stops leasing, finishes or requeues its current job without consuming an attempt, and removes its heartbeat.

### Docker Compose

`docker-compose.yml` runs `db`, `web` and `worker` (`restart: unless-stopped`).

### Cron-style hosts (no long-running process available)

Run `npm run worker:once` from a scheduler (cron, Cloud Scheduler, Vercel Schedules) every few minutes. Each run schedules what is due, drains the queue and exits. Freshness is then bounded by the cron period as well as the provider interval. Stream sources do not run in this mode.

## Monitoring and alerts

`GET /api/metrics` (Prometheus text) is protected by `Authorization: Bearer $METRICS_TOKEN` when that variable is set. Suggested alerts:

| Alert | Condition |
|---|---|
| Worker down | `signalatlas_workers_online == 0` for 3 min |
| Source down | `signalatlas_source_up == 0` for 2 × its interval, or `signalatlas_source_consecutive_failures >= 3` |
| Queue backlog | `signalatlas_queue_oldest_ready_seconds{kind="poll"} > 600` |
| Dead letters growing | `increase(signalatlas_dead_letters[1h]) > 0` |
| Quarantine | `signalatlas_events_quarantined > 0` |
| Ingestion slow | `signalatlas_ingest_delay_seconds{quantile="0.95"}` above 2 × the source interval |
| Delivery slow | `signalatlas_delivery_push_lag_seconds{quantile="0.95"} > 30` (real Postgres) |
| Cost | `signalatlas_ai_cost_usd_24h` near `LLM_DAILY_BUDGET_USD` |

## Local development caveats

- The embedded DB (`npm run db:local`) is a single Postgres session behind a protocol multiplexer. It supports one worker, has no LISTEN/NOTIFY (SSE falls back to polling), and needs `DB_PREPARE=false`. Use real PostGIS (`docker compose`) to test multiple workers.
- Stop it with `npm run db:stop`; force-killing it can corrupt `.data/pglite`.
