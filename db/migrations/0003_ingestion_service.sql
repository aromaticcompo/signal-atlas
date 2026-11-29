-- Persistent ingestion service: durable job queue, per-source settings,
-- encrypted credentials, worker heartbeats, publication gate, delay metrics.

-- ---------------------------------------------------------------- job queue
-- Workers lease jobs with FOR UPDATE SKIP LOCKED. A lease expires so a crashed
-- worker's job is retried. dedupe_key makes enqueueing idempotent while a job
-- with the same key is queued or running.
CREATE TABLE jobs (
  id            bigserial PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('poll','enrich','briefings','maintenance')),
  source_id     text,
  payload       jsonb NOT NULL DEFAULT '{}',
  dedupe_key    text,
  state         text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','dead')),
  priority      smallint NOT NULL DEFAULT 5,
  attempts      integer NOT NULL DEFAULT 0,
  max_attempts  integer NOT NULL DEFAULT 5,
  run_after     timestamptz NOT NULL DEFAULT now(),
  locked_by     text,
  locked_until  timestamptz,
  last_error    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  started_at    timestamptz,
  finished_at   timestamptz
);
CREATE INDEX jobs_ready_idx ON jobs (state, run_after, priority);
CREATE UNIQUE INDEX jobs_dedupe_active_idx ON jobs (dedupe_key) WHERE state IN ('queued','running');

ALTER TABLE dead_letters ADD COLUMN job_id bigint;

-- ---------------------------------------------------------------- settings
-- Operator overrides. The effective interval is never below the provider minimum.
CREATE TABLE source_settings (
  source_id         text PRIMARY KEY,
  enabled           boolean NOT NULL DEFAULT true,
  interval_seconds  integer CHECK (interval_seconds IS NULL OR interval_seconds >= 60),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        text
);

ALTER TABLE source_policies ADD COLUMN min_refresh_seconds integer NOT NULL DEFAULT 300;
ALTER TABLE source_policies ADD COLUMN mode text NOT NULL DEFAULT 'poll' CHECK (mode IN ('poll','stream'));
-- Provider-signalled minimum (RSS <ttl>, Cache-Control max-age, Retry-After).
ALTER TABLE source_health ADD COLUMN provider_min_interval_seconds integer;
ALTER TABLE source_health ADD COLUMN effective_interval_seconds integer;

-- ---------------------------------------------------------------- credentials
-- AES-256-GCM ciphertext; the key (CREDENTIALS_KEY) never touches the DB.
CREATE TABLE credentials (
  name        text PRIMARY KEY,
  ciphertext  text NOT NULL,
  iv          text NOT NULL,
  auth_tag    text NOT NULL,
  key_id      text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- workers
CREATE TABLE worker_heartbeats (
  worker_id     text PRIMARY KEY,
  host          text NOT NULL,
  pid           integer NOT NULL,
  mode          text NOT NULL,
  started_at    timestamptz NOT NULL,
  last_beat_at  timestamptz NOT NULL DEFAULT now(),
  is_scheduler  boolean NOT NULL DEFAULT false,
  current_job   text,
  version       text
);

-- ---------------------------------------------------------------- delays
-- provider_indexed_at: when the provider says it indexed/first saw the item
-- (only some providers expose this). ingested_at: when SignalAtlas stored it.
ALTER TABLE source_documents ADD COLUMN provider_indexed_at timestamptz;
ALTER TABLE source_documents ADD COLUMN ingested_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE ingestion_runs ADD COLUMN p50_ingest_delay_seconds integer;
ALTER TABLE ingestion_runs ADD COLUMN p95_ingest_delay_seconds integer;

-- ---------------------------------------------------------------- publication gate
ALTER TABLE events ADD COLUMN publication_state text NOT NULL DEFAULT 'published'
  CHECK (publication_state IN ('published','quarantined'));
ALTER TABLE events ADD COLUMN published_at timestamptz;
ALTER TABLE events ADD COLUMN validation_errors text[] NOT NULL DEFAULT '{}';
UPDATE events SET published_at = coalesce(first_seen_at, now()) WHERE published_at IS NULL;
CREATE INDEX events_publication_idx ON events (dataset, publication_state, updated_at DESC);

-- ---------------------------------------------------------------- LLM enrichment
CREATE TABLE llm_enrichments (
  document_id     uuid PRIMARY KEY REFERENCES source_documents(id) ON DELETE CASCADE,
  input_hash      text NOT NULL,
  prompt_version  text NOT NULL,
  model           text,
  status          text NOT NULL CHECK (status IN ('applied','rejected','skipped','failed')),
  reasons         text[] NOT NULL DEFAULT '{}',
  output          jsonb,
  error           text,
  cost_usd        numeric(12,6) NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);
