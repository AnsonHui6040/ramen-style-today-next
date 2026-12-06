// Schema of the temporary local SQLite database (node:sqlite). It exists for
// local testing only; a hosted collector and database will replace it.
// Events are append-only: triggers reject UPDATE and DELETE.

export const LOCAL_DB_SCHEMA_VERSION = 1

export const schemaSql = /* sql */ `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- Reference catalogs -------------------------------------------------------

CREATE TABLE IF NOT EXISTS finder_codes (
  code TEXT PRIMARY KEY CHECK (code GLOB '[CR][KW][LH][FT]'),
  name TEXT NOT NULL,
  family TEXT NOT NULL,
  summary TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS display_styles (
  style_id TEXT PRIMARY KEY,
  family TEXT NOT NULL,
  display_priority INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS core_types (
  core_type_id TEXT PRIMARY KEY,
  style_id TEXT NOT NULL REFERENCES display_styles (style_id),
  intensity TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS questions (
  question_id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  weight REAL NOT NULL,
  selection_type TEXT NOT NULL CHECK (selection_type IN ('single', 'multiple')),
  min_select INTEGER NOT NULL,
  max_select INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS question_options (
  question_id TEXT NOT NULL REFERENCES questions (question_id),
  option_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  exclusive INTEGER NOT NULL CHECK (exclusive IN (0, 1)),
  PRIMARY KEY (question_id, option_id)
) STRICT;

-- Shops (loaded from data/shops/generated) ----------------------------------

CREATE TABLE IF NOT EXISTS regions (
  region_code TEXT PRIMARY KEY,
  region_name TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  default_lat REAL NOT NULL,
  default_lng REAL NOT NULL,
  default_zoom INTEGER NOT NULL,
  position INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS shops (
  shop_id TEXT PRIMARY KEY,
  region_code TEXT NOT NULL REFERENCES regions (region_code),
  status TEXT NOT NULL,
  district TEXT NOT NULL,
  area_tag TEXT,
  name TEXT NOT NULL,
  name_original TEXT,
  style_code TEXT NOT NULL REFERENCES finder_codes (code),
  style_4char TEXT NOT NULL,
  style_family TEXT NOT NULL,
  address TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  open_hours TEXT,
  website TEXT NOT NULL,
  map_url TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  notes TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS shop_codes (
  shop_id TEXT NOT NULL REFERENCES shops (shop_id) ON DELETE CASCADE,
  code TEXT NOT NULL REFERENCES finder_codes (code),
  position INTEGER NOT NULL,
  PRIMARY KEY (shop_id, code)
) STRICT;

CREATE TABLE IF NOT EXISTS shop_sources (
  shop_id TEXT NOT NULL REFERENCES shops (shop_id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  url TEXT NOT NULL,
  PRIMARY KEY (shop_id, position)
) STRICT;

CREATE TABLE IF NOT EXISTS region_districts (
  region_code TEXT NOT NULL REFERENCES regions (region_code) ON DELETE CASCADE,
  district TEXT NOT NULL,
  area_tag TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (region_code, district, area_tag)
) STRICT;

-- Events (append-only, v2 contract) -------------------------------------------

CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  app TEXT NOT NULL CHECK (app IN ('quiz', 'finder')),
  app_version TEXT NOT NULL,
  questionnaire_version TEXT NOT NULL,
  result_version TEXT NOT NULL,
  quiz_run_id TEXT,
  locale TEXT NOT NULL,
  created_at TEXT NOT NULL,
  is_test INTEGER NOT NULL CHECK (is_test IN (0, 1)),
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  received_at TEXT NOT NULL,
  ingest_source TEXT NOT NULL CHECK (ingest_source IN ('collector', 'file')),
  CHECK (app = 'finder' OR quiz_run_id IS NOT NULL)
) STRICT;

CREATE INDEX IF NOT EXISTS events_by_run ON events (quiz_run_id);
CREATE INDEX IF NOT EXISTS events_by_type_time ON events (event_type, created_at);

CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;

CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;

-- One row per ingest call, so rejected input is visible without storing it.
CREATE TABLE IF NOT EXISTS ingest_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,
  ingest_source TEXT NOT NULL,
  accepted INTEGER NOT NULL,
  duplicates INTEGER NOT NULL,
  rejected INTEGER NOT NULL,
  rejection_codes TEXT NOT NULL CHECK (json_valid(rejection_codes))
) STRICT;

-- Views ---------------------------------------------------------------------

-- Quiz runs come only from quiz events; finder events that carry a
-- quizRunId link are reported separately and never count as a run.
CREATE VIEW IF NOT EXISTS quiz_runs AS
SELECT
  quiz_run_id,
  MIN(created_at) AS first_seen_at,
  MAX(created_at) AS last_seen_at,
  MAX(is_test) AS is_test,
  MAX(app_version) AS app_version,
  COUNT(*) AS event_count,
  SUM(event_type = 'quiz_started') AS started_events,
  SUM(event_type = 'quiz_completed') AS completed_events,
  SUM(event_type = 'quiz_feedback_submitted') AS feedback_events
FROM events
WHERE app = 'quiz'
GROUP BY quiz_run_id;

CREATE VIEW IF NOT EXISTS quiz_results AS
SELECT
  event_id,
  quiz_run_id,
  created_at,
  app_version,
  locale,
  is_test,
  json_extract(payload, '$.result.primary.styleId') AS primary_style_id,
  json_extract(payload, '$.result.primary.coreTypeId') AS primary_core_type_id,
  json_extract(payload, '$.result.primary.subtypeId') AS primary_subtype_id,
  json_extract(payload, '$.result.primary.score') AS primary_score,
  json_extract(payload, '$.result.primary.confidence') AS primary_confidence,
  json_extract(payload, '$.result.lowConfidence') AS low_confidence,
  json_extract(payload, '$.result.blocked.leadStyleId') AS blocked_lead_style_id,
  json_extract(payload, '$.result.blocked.noPrimaryEligible') AS no_primary_eligible,
  json_extract(payload, '$.result.blocked.noEligibleCandidate') AS no_eligible_candidate
FROM events
WHERE event_type = 'quiz_completed';

CREATE VIEW IF NOT EXISTS quiz_answers AS
SELECT
  events.event_id,
  events.quiz_run_id,
  events.is_test,
  CAST(answer.key AS INTEGER) + 1 AS click_order,
  json_extract(answer.value, '$.questionId') AS question_id,
  CAST(choice.key AS INTEGER) + 1 AS option_order,
  choice.value AS option_id
FROM events,
  json_each(events.payload, '$.answers') AS answer,
  json_each(answer.value, '$.optionIds') AS choice
WHERE events.event_type = 'quiz_completed';

CREATE VIEW IF NOT EXISTS finder_events AS
SELECT
  events.event_id,
  events.event_type,
  events.quiz_run_id,
  events.created_at,
  events.is_test,
  json_extract(events.payload, '$.regionCode') AS region_code,
  json_extract(events.payload, '$.shopId') AS shop_id,
  shops.name AS shop_name,
  json_extract(events.payload, '$.styleFilterId') AS style_filter_id,
  json_extract(events.payload, '$.resultCount') AS result_count,
  json_extract(events.payload, '$.surface') AS surface,
  json_extract(events.payload, '$.linkKind') AS link_kind
FROM events
LEFT JOIN shops ON shops.shop_id = json_extract(events.payload, '$.shopId')
WHERE events.app = 'finder';
`
