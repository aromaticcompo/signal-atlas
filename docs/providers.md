# Provider configuration guide

Every adapter implements `fetchUpdates(cursor, window, ctx)`, `normalize(raw)`, `getHealth()`, `getAttribution()` and `getUsagePolicy()` (`src/lib/ingest/types.ts`). Its usage policy is stored in `source_policies` and shown on **Sources**. Credentials stay on the server. A provider with missing configuration is skipped and marked `unconfigured`, with the missing variables listed; it never crashes the app.

> **Do not assume that a public endpoint permits commercial reuse.** The policy text below summarizes each provider's published terms as understood when this was written. Confirm the current terms with each provider before deploying, especially for commercial use.

## Integrations and what they need

| Integration | Mode | Credentials / cost | Status in this build |
|---|---|---|---|
| Synthetic demo fixtures (`demo-synthetic`) | demo | none | working |
| GDELT DOC 2.0 (`gdelt-doc`) | connected | none (free; ~1 request / 5 s) | implemented; live run rate-limited (429) from the test network, so unverified |
| Publisher RSS/Atom (`rss-feeds`) | connected | none; `RSS_FEEDS` list | implemented; verified live with the UN News feed |
| ReliefWeb API v2 (`reliefweb`) | connected | approved `RELIEFWEB_APPNAME` (free, by application) | implemented; not run (no appname) |
| Anthropic Claude (AI analyst) | both | `ANTHROPIC_API_KEY` (paid, per token) | implemented; not run (no key); evidence-only fallback verified |
| Email delivery | both | `SMTP_URL`, `EMAIL_FROM` (+ SMTP provider) | preferences only; sender not implemented |
| Push delivery | both | Web Push VAPID keys | not implemented |
| Aircraft observations | flag | licensed provider + key | not implemented |
| Maritime AIS | flag | licensed provider + key | not implemented |
| Market data | flag | licensed vendor + key | not implemented |
| Structured conflict datasets (e.g. ACLED, UCDP) | — | account / licence | not implemented; would fit the adapter contract as `conflict_dataset` with structured locations and event dates |

## demo-synthetic

Deterministic templates per UTC day (`src/lib/ingest/adapters/demo.ts`). All outlets use the reserved `.example` TLD, actors are generic, and every title is marked "(synthetic)". The fixtures exercise syndication, corroboration, disputes, retractions, casualty corrections, and unknown and country-only locations. Data is written to `dataset='demo'` only.

## gdelt-doc

- Docs: https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/
- Data: article URL, title, domain, language, first-seen time and publisher country. No article text and no event location. `sourcecountry` is the publisher's country and is never used as an incident location.
- Config: `GDELT_ENABLED` (default true) and an optional `GDELT_QUERY`.
- Refresh: 15 min, with a 30 min overlapping lookback. Backoff starts at about 12 s because GDELT asks for ≥ 5 s between requests. Plain-text errors returned with HTTP 200 are treated as failures.
- Terms: GDELT describes its data as free and open with attribution (cite The GDELT Project). Headlines and articles belong to their publishers, so only metadata and links are stored.
- Expected delay: about 15 minutes.

## rss-feeds

- Config: `RSS_FEEDS` = comma-separated feed URLs. Only those hosts can be fetched (allowlist).
- Uses conditional requests (ETag / If-Modified-Since). Refresh is 15 min. One failing feed does not fail the others; the run fails only when every feed fails.
- Stores the headline, an excerpt of up to 400 characters, the link and timestamps. Excerpts and titles are withheld from exports.
- Typed `official_statement`: these are institutional sources, and their content is an attributed claim.
- Example: `https://news.un.org/feed/subscribe/en/news/all/rss.xml`. Check the UN's reuse terms; many institutional feeds permit non-commercial reuse with credit.

## reliefweb

- Docs: https://apidoc.reliefweb.int/
- Needs a pre-approved `appname`. Rate limit is about 1,000 calls/day; polling is every 30 min with a 2 h overlap.
- Copyright stays with each source organization. Titles are withheld from exports.

## Adding a provider

1. Create `src/lib/ingest/adapters/<name>.ts` that implements `SourceAdapter`. Use `safeFetch` with an `allowedHosts` list.
2. Fill in `getUsagePolicy()` from the provider's own documentation (allowed uses, redistribution, attribution, rate limit, delay, retention, `storeRawContent`, `exportAllowed`).
3. Report missing configuration through `getHealth()`.
4. Register the adapter in `src/lib/ingest/registry.ts`. Structured providers should set `eventTime` and `location` (with `precision` and `method`) in `normalize()`.
