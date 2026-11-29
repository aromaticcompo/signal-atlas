# SignalAtlas

A unified personal dashboard for monitoring **world geopolitical activity** alongside **real-time global stock markets** across six strategic sectors (**Defense, Medical, Tech, Education, Finance, and Hardware**) and seven major exchanges (**NASDAQ, NYSE, NSE, BSE, European Exchanges, Shanghai SSE, and Singapore SGX**).

- **Live Deployment:** https://signal-atlas-yhex.vercel.app/
- **Markets & Sector Monitor:** https://signal-atlas-yhex.vercel.app/markets

> **Two modes, never mixed.** `APP_MODE=demo` shows synthetic world-event fixtures with a permanent **DEMO · SYNTHETIC** badge. `APP_MODE=connected` shows only data retrieved from configured providers. Market quotes clearly label their live provider (**Yahoo Finance**, **Google Finance**, **Finnhub**) vs. synthetic fallback per ticker.

---

## Key Features

### World Activity Intelligence
- **3D WebGL Globe & 2D Map Fallback:** Interactive `react-globe.gl` globe with bundled Natural Earth polygons, city-level event markers, country-level shading (never fabricated centroid pins), and keyboard-accessible 2D SVG map (`d3-geo`).
- **Evidence-First Event Feed:** Collapses duplicate/syndicated coverage into one event, separates attributed claims (including casualty ranges) from established reporting, and tracks full revision history.
- **AI Analyst (`/analyst`):** Answers questions strictly from retrieved stored events with per-turn scoped citations (`E1`, `E2`, …), separating facts, attributed claims, and inferences.
- **Reproducible Briefings (`/briefings`):** Daily global and regional summaries rendered deterministically from SHA-256 hashed evidence snapshots, with separated **Humanitarian context** and **Infrastructure disruptions**.
- **Watchlist, Quiet Hours & Exports (`/watchlist`):** Follow countries, regions, or categories with severity/verification thresholds, validated quiet hours, and CSV/Markdown/PDF exports.

### Global Financial Sector Monitor (`/markets` + Dashboard Sector Strip)
- **6 Strategic Sectors:** Defense & Aerospace, Medical & Biotech, Technology & Software, Education & EdTech, Finance & Banking, and Hardware & Semiconductors.
- **7 Global Exchanges (67 tracked equities):**
  - **NASDAQ & NYSE** (`USD $`)
  - **NSE & BSE — India** (`INR ₹`)
  - **European Exchanges — Euronext / Xetra** (`EUR €`)
  - **Shanghai Stock Exchange — SSE** (`CNY ¥`)
  - **Singapore Exchange — SGX** (`SGD S$`)
- **Real-Time 8-Second Updates:** Lightweight `GET /api/markets/ticks` delta polling with **Yahoo Finance** + **Google Finance** live quote tracking (and optional **Finnhub** API key), automatic tab-visibility pause, green/red price-tick flashes, and interactive 30-day price charts.
- **Intraday Move Alert Badges:** Configurable `±2%` / `±3%` / `±5%` surge/drop alert badges across sector cards, table rows, detail panels, and the main dashboard strip.
- **Geopolitical Context:** Correlates each sector with related SignalAtlas world events and links directly to events on the 3D globe.

---

## Architecture

```text
World News Providers (RSS / GDELT / ReliefWeb / Demo)
        │
        ▼
Ingestion Pipeline (worker or Vercel daily cron /api/cron/ingest)
  fetch → validate → normalize → dedupe → syndication → claims → geocoding → correlate
        │
        ▼
PostgreSQL + PostGIS (Neon Postgres in production / embedded PGlite locally)
        │
        ▼
Next.js 16 App Router (/api/events, /api/markets, /api/markets/ticks, /api/analyst, /api/briefings)
        ▲
        │  (8s tick polling + SSE /api/stream)
Browser UI (3D Globe, Event Feed, Markets Monitor, Analyst, Briefings, Watchlist, Sources)
```

- **Frontend:** Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4, `react-globe.gl`, `d3-geo`.
- **Backend & Data:** PostgreSQL + PostGIS via `postgres.js` (auto-disables prepared statements on Neon `-pooler` URLs), Zod request validation, IP rate limiting, signed session cookies.
- **Market Data:** Batched **Yahoo Finance** + **Google Finance** quote tracker with 8s TTL server cache and per-symbol fallback.

---

## Quick Start (Local Development — No Docker Required)

Requirements: **Node.js 22+**

```powershell
npm install
copy .env.example .env.local
npm run db:local
```

`npm run db:local` starts an embedded Postgres 17 + PostGIS (PGlite) database on `127.0.0.1:54329` storing data in `.data/`. Keep it running in Terminal 1.

In Terminal 2:

```powershell
npm run db:seed
npm run dev
```

Open **http://localhost:3000** (World Dashboard) and **http://localhost:3000/markets** (Global Stock Monitor).

Optional (Terminal 3): `npm run worker` runs the continuous ingestion scheduler locally. Stop the embedded DB cleanly with `npm run db:stop`.

### Container Stack (Docker + Real PostGIS)

```powershell
$env:SESSION_SECRET = "<48+ random chars>"; docker compose up --build
docker compose run --rm web npm run db:seed
```

---

## Deploying to Vercel + Neon Postgres

1. Import the repository on **Vercel** (`Next.js` preset).
2. Attach a **Neon Serverless Postgres** database in **Storage → Create Database** (automatically sets `DATABASE_URL` and `DATABASE_URL_UNPOOLED`).
3. Add `SESSION_SECRET` (any 32+ character random string) in **Settings → Environment Variables**.
4. Deploy: the build script (`scripts/vercel-init-db.ts`) automatically runs SQL migrations (including PostGIS), and `vercel.json` configures a daily Vercel Cron at `/api/cron/ingest` (`0 0 * * *`) to keep world events and briefings fresh.

---

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` / `build` / `start` | Next.js web application (`build` auto-runs DB migrations on Vercel) |
| `npm run test` | Vitest unit test suite (43 tests) |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |
| `npm run lint` | ESLint |
| `npm run db:local` / `db:stop` | Start/stop embedded local Postgres + PostGIS |
| `npm run db:migrate` | Apply `db/migrations/*.sql` |
| `npm run db:seed` | Migrate and seed demo world-activity dataset (`-- --reset` to rebuild) |
| `npm run worker` / `worker:once` | Persistent scheduler & ingestion worker |
| `npm run sources -- list\|set-interval\|enable\|disable\|poll-now` | Manage ingestion sources |
| `npm run credentials -- gen-key\|set\|list\|delete` | Manage encrypted provider credentials |

---

## Key API Endpoints

| Method & Path | Description |
|---|---|
| `GET /api/markets` | Full sector + exchange summaries, 67 stock quotes with 30d history, and correlated world activity (`?sector=&exchange=&q=&window=`) |
| `GET /api/markets/ticks` | Lightweight real-time quote deltas (8s edge cache) for live polling |
| `GET /api/events` | Filtered, cursor-paginated world events (`q, country, region, category, minSeverity, verification, source, window, sort, bookmarked, view=map`) |
| `GET /api/events/:id` | Event detail with claims, sources, revisions, actors, and related events |
| `GET /api/regions/:code` | Country/region overview with `sai-1` activity index and coverage metrics |
| `POST /api/analyst`, `GET /api/analyst/:sessionId` | Evidence-grounded AI analyst sessions |
| `GET/POST /api/briefings`, `GET /api/briefings/:id` | Reproducible SHA-256 verified briefings |
| `GET/POST/DELETE /api/watchlist`, `GET/PUT /api/preferences` | User watchlist, notifications, and quiet-hours preferences |
| `POST /api/exports` | Filtered CSV, Markdown, and PDF exports |
| `GET /api/cron/ingest` | Serverless ingestion & briefing refresh endpoint (scheduled via `vercel.json`) |
| `GET /api/status`, `/api/source-health`, `/api/metrics` | System health, delays, and Prometheus metrics |

---

## Additional Documentation

- [docs/deployment.md](docs/deployment.md) — Production deployment guide
- [docs/operations.md](docs/operations.md) — Worker, scheduler, and ingestion operations
- [docs/providers.md](docs/providers.md) — Data provider configuration and usage policies
- [docs/activity-index.md](docs/activity-index.md) — `sai-1` regional activity index methodology
