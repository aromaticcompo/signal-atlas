-- SignalAtlas core schema. All timestamps are timestamptz (stored UTC).
-- `dataset` separates synthetic DEMO data from CONNECTED provider data; the
-- application only ever reads one dataset at a time.

-- gen_random_uuid() is built in (PostgreSQL 13+); no extension required.

-- ---------------------------------------------------------------- users
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL DEFAULT 'guest' CHECK (kind IN ('guest','member','admin')),
  display_name  text,
  email         text UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_preferences (
  user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  timezone           text NOT NULL DEFAULT 'UTC',
  quiet_hours_start  smallint CHECK (quiet_hours_start BETWEEN 0 AND 23),
  quiet_hours_end    smallint CHECK (quiet_hours_end BETWEEN 0 AND 23),
  email_enabled      boolean NOT NULL DEFAULT false,
  push_enabled       boolean NOT NULL DEFAULT false,
  digest_mode        text NOT NULL DEFAULT 'instant' CHECK (digest_mode IN ('instant','hourly','daily')),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE watchlists (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX watchlists_user_idx ON watchlists(user_id);

CREATE TABLE watchlist_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  watchlist_id      uuid NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN ('country','region','category')),
  value             text NOT NULL,
  min_severity      smallint NOT NULL DEFAULT 2 CHECK (min_severity BETWEEN 1 AND 4),
  min_verification  text NOT NULL DEFAULT 'single_source'
                    CHECK (min_verification IN ('single_source','corroborated')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (watchlist_id, kind, value)
);

CREATE TABLE entitlements (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature     text NOT NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz,
  PRIMARY KEY (user_id, feature)
);

-- ---------------------------------------------------------------- sources
CREATE TABLE sources (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('news_discovery','humanitarian','conflict_dataset',
                                             'official','aircraft','maritime','markets','synthetic')),
  dataset     text NOT NULL CHECK (dataset IN ('demo','connected')),
  homepage    text,
  enabled     boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE source_policies (
  source_id          text PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
  documentation_url  text NOT NULL,
  auth_required      text NOT NULL,
  allowed_uses       text NOT NULL,
  redistribution     text NOT NULL,
  attribution        text NOT NULL,
  rate_limit         text NOT NULL,
  refresh_seconds    integer NOT NULL,
  expected_delay     text NOT NULL,
  retention          text NOT NULL,
  store_raw_content  boolean NOT NULL DEFAULT false,
  export_allowed     boolean NOT NULL DEFAULT false,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE source_health (
  source_id             text PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'unknown'
                        CHECK (status IN ('unknown','ok','degraded','down','disabled','unconfigured')),
  last_attempt_at       timestamptz,
  last_success_at       timestamptz,
  last_error            text,
  consecutive_failures  integer NOT NULL DEFAULT 0,
  last_latency_ms       integer,
  next_run_at           timestamptz,
  checkpoint            jsonb,
  etag                  text,
  last_modified         text,
  missing_config        text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE ingestion_runs (
  id              bigserial PRIMARY KEY,
  source_id       text NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  dataset         text NOT NULL CHECK (dataset IN ('demo','connected')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  status          text NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','partial','failed','skipped')),
  fetched         integer NOT NULL DEFAULT 0,
  inserted        integer NOT NULL DEFAULT 0,
  duplicates      integer NOT NULL DEFAULT 0,
  events_created  integer NOT NULL DEFAULT 0,
  events_updated  integer NOT NULL DEFAULT 0,
  failed          integer NOT NULL DEFAULT 0,
  max_lag_seconds integer,
  error           text
);
CREATE INDEX ingestion_runs_source_idx ON ingestion_runs(source_id, started_at DESC);
CREATE INDEX ingestion_runs_dataset_idx ON ingestion_runs(dataset, finished_at DESC);

CREATE TABLE dead_letters (
  id          bigserial PRIMARY KEY,
  source_id   text NOT NULL,
  run_id      bigint REFERENCES ingestion_runs(id) ON DELETE SET NULL,
  stage       text NOT NULL,
  payload     jsonb NOT NULL,
  error       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  retried_at  timestamptz
);

-- ---------------------------------------------------------------- documents
-- A document is one published report. Several documents may describe one
-- event and one document may describe several events (see event_documents).
CREATE TABLE source_documents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id         text NOT NULL REFERENCES sources(id),
  dataset           text NOT NULL CHECK (dataset IN ('demo','connected')),
  external_id       text NOT NULL,
  url               text NOT NULL,
  canonical_url     text NOT NULL,
  url_hash          text NOT NULL,
  content_hash      text NOT NULL,
  title             text NOT NULL,
  excerpt           text,                      -- short evidence excerpt only
  raw_content       text,                      -- only when the source policy permits
  publisher         text NOT NULL,
  publisher_domain  text NOT NULL,
  language          text,
  source_type       text NOT NULL DEFAULT 'news'
                    CHECK (source_type IN ('news','wire','official_statement','humanitarian_report','dataset_record')),
  published_at      timestamptz,
  retrieved_at      timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  origin_group      uuid,                      -- documents sharing an originating report (syndication)
  syndicated_from   text,
  is_retracted      boolean NOT NULL DEFAULT false,
  retraction_note   text,
  metadata          jsonb NOT NULL DEFAULT '{}',
  UNIQUE (dataset, url_hash),
  UNIQUE (source_id, external_id)
);
CREATE INDEX source_documents_content_hash_idx ON source_documents(dataset, content_hash);
CREATE INDEX source_documents_published_idx ON source_documents(dataset, published_at DESC);

-- ---------------------------------------------------------------- events
CREATE TABLE events (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset                   text NOT NULL CHECK (dataset IN ('demo','connected')),
  title                     text NOT NULL,
  neutral_summary           text,
  category                  text NOT NULL CHECK (category IN ('armed_clash','strike','protest','diplomacy',
                                                 'sanctions','humanitarian','infrastructure','other')),
  country_codes             text[] NOT NULL DEFAULT '{}',
  region                    text,
  event_time_start          timestamptz,
  event_time_end            timestamptz,
  event_time_precision      text NOT NULL DEFAULT 'unknown'
                            CHECK (event_time_precision IN ('exact','hour','day','week','unknown')),
  first_seen_at             timestamptz NOT NULL DEFAULT now(),
  last_published_at         timestamptz,
  updated_at                timestamptz NOT NULL DEFAULT now(),
  severity_level            smallint CHECK (severity_level BETWEEN 1 AND 4),
  severity_rationale        text,
  verification_status       text NOT NULL DEFAULT 'single_source'
                            CHECK (verification_status IN ('single_source','corroborated','disputed','retracted')),
  uncertainty_notes         text,
  document_count            integer NOT NULL DEFAULT 0,
  publisher_count           integer NOT NULL DEFAULT 0,
  independent_origin_count  integer NOT NULL DEFAULT 0,
  has_correction            boolean NOT NULL DEFAULT false,
  correlation_key           text NOT NULL,
  canonical_event_id        uuid REFERENCES events(id),
  revision_number           integer NOT NULL DEFAULT 1,
  search                    tsvector GENERATED ALWAYS AS
                            (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(neutral_summary,''))) STORED
);
CREATE INDEX events_feed_idx ON events(dataset, last_published_at DESC, id DESC);
CREATE INDEX events_time_idx ON events(dataset, event_time_start DESC);
CREATE INDEX events_countries_idx ON events USING gin(country_codes);
CREATE INDEX events_search_idx ON events USING gin(search);
CREATE INDEX events_correlation_idx ON events(dataset, correlation_key);

CREATE TABLE event_documents (
  event_id     uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
  relation     text NOT NULL DEFAULT 'reports' CHECK (relation IN ('reports','updates','corrects','retracts')),
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, document_id)
);
CREATE INDEX event_documents_doc_idx ON event_documents(document_id);

CREATE TABLE event_claims (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  claim_key     text NOT NULL,
  claim_type    text NOT NULL CHECK (claim_type IN ('occurrence','attributed','casualty','official_position')),
  text          text NOT NULL,
  attributed_to text,
  status        text NOT NULL DEFAULT 'single_source'
                CHECK (status IN ('single_source','corroborated','disputed','retracted')),
  casualty_kind text CHECK (casualty_kind IN ('killed','injured','displaced')),
  casualty_min  integer,
  casualty_max  integer,
  as_of         timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, claim_key)
);

CREATE TABLE claim_evidence (
  claim_id     uuid NOT NULL REFERENCES event_claims(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
  stance       text NOT NULL DEFAULT 'supports' CHECK (stance IN ('supports','disputes','retracts')),
  excerpt      text,
  PRIMARY KEY (claim_id, document_id)
);

CREATE TABLE event_locations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id              uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  latitude              double precision,
  longitude             double precision,
  location_name         text,
  country_code          text,
  geographic_precision  text NOT NULL DEFAULT 'unknown'
                        CHECK (geographic_precision IN ('exact','city','admin1','country','region','unknown')),
  provenance            text NOT NULL,
  geocoding_method      text NOT NULL,
  is_primary            boolean NOT NULL DEFAULT true,
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180)
);
CREATE INDEX event_locations_event_idx ON event_locations(event_id);
CREATE UNIQUE INDEX event_locations_primary_idx ON event_locations(event_id) WHERE is_primary;

CREATE TABLE actors (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL UNIQUE,
  actor_type    text NOT NULL CHECK (actor_type IN ('state','armed_group','international_org','civil_society','other')),
  country_code  text,
  description   text
);

CREATE TABLE event_actor_links (
  event_id  uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  actor_id  uuid NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
  role      text NOT NULL DEFAULT 'party' CHECK (role IN ('party','mediator','target','reporting','other')),
  PRIMARY KEY (event_id, actor_id, role)
);

CREATE TABLE event_revisions (
  id               bigserial PRIMARY KEY,
  event_id         uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  revision_number  integer NOT NULL,
  change_type      text NOT NULL CHECK (change_type IN ('created','update','correction','retraction','merge')),
  reason           text NOT NULL,
  snapshot         jsonb NOT NULL,
  changed_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, revision_number)
);

CREATE TABLE bookmarks (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id    uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event_id)
);

-- ---------------------------------------------------------------- products
CREATE TABLE briefings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset            text NOT NULL CHECK (dataset IN ('demo','connected')),
  scope              text NOT NULL CHECK (scope IN ('global','region','country')),
  scope_value        text,
  period_start       timestamptz NOT NULL,
  period_end         timestamptz NOT NULL,
  generated_at       timestamptz NOT NULL DEFAULT now(),
  generator          text NOT NULL,
  content            jsonb NOT NULL,
  evidence_snapshot  jsonb NOT NULL,
  snapshot_hash      text NOT NULL
);
CREATE INDEX briefings_idx ON briefings(dataset, scope, scope_value, generated_at DESC);

CREATE TABLE notifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id           uuid REFERENCES events(id) ON DELETE CASCADE,
  watchlist_item_id  uuid REFERENCES watchlist_items(id) ON DELETE SET NULL,
  dedupe_key         text NOT NULL,
  title              text NOT NULL,
  body               text NOT NULL,
  severity_level     smallint,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deliver_after      timestamptz NOT NULL DEFAULT now(),
  read_at            timestamptz,
  delivered_channels text[] NOT NULL DEFAULT '{}',
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);

CREATE TABLE chat_sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dataset     text NOT NULL CHECK (dataset IN ('demo','connected')),
  title       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_sessions_user_idx ON chat_sessions(user_id, updated_at DESC);

CREATE TABLE chat_messages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id     uuid NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role           text NOT NULL CHECK (role IN ('user','assistant')),
  content        text NOT NULL,
  payload        jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_session_idx ON chat_messages(session_id, created_at);

CREATE TABLE ai_usage (
  id             bigserial PRIMARY KEY,
  purpose        text NOT NULL,
  model          text NOT NULL,
  input_tokens   integer NOT NULL DEFAULT 0,
  output_tokens  integer NOT NULL DEFAULT 0,
  cost_usd       numeric(12,6) NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);
