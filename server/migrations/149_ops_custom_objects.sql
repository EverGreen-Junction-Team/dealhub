-- 149_ops_custom_objects.sql
--
-- Operations Hub on GHL custom objects. See docs/operations-hub-plan.md §0.
--
-- GHL holds the records (six custom objects: projects, remedials, ops tasks,
-- ops notes, order lines, time entries). What is here is:
--
--   location_features  which sub-accounts (and optionally which users) have a
--                      feature — set by us, enforced by the server
--   ops_schema         each object's fields, dropdown options and association
--                      ids, read from GHL and cached
--   ops_records        a copy of every record, so lists and the overview can
--                      add up across objects without a GHL call per card
--   ops_relations      a copy of the links between records (project ↔ won
--                      deal, contacts, companies, remedial ↔ project …)
--
-- The copies are refreshed from GHL by webhooks, the daily sync and "Sync
-- now"; every save goes to GHL first. Losing them loses nothing.
--
-- The slice-1 tables from migration 146 (projects, remedials, ops_steps,
-- ops_stage_seeds, ops_time_entries, ops_task_links) are no longer used. They
-- are left in place and can be dropped once this is live.

-- ── location_features ────────────────────────────────────────────────
-- user_ids empty = everyone in the sub-account.
CREATE TABLE IF NOT EXISTS location_features (
  location_id  TEXT NOT NULL,
  feature      TEXT NOT NULL,
  enabled      BOOLEAN NOT NULL DEFAULT false,
  user_ids     TEXT[] NOT NULL DEFAULT '{}',
  config       JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by   TEXT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, feature)
);
ALTER TABLE location_features ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON location_features;
CREATE POLICY tenant_iso ON location_features
  USING (location_id = current_setting('app.location_id', true));

-- Carry over a sub-account already switched on under migration 147.
INSERT INTO location_features (location_id, feature, enabled, updated_by, updated_at)
SELECT location_id, 'operations', true, COALESCE(enabled_by, 'migration 149'), now()
  FROM ops_settings
 WHERE enabled = true
ON CONFLICT (location_id, feature) DO NOTHING;

-- ── ops_schema ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ops_schema (
  location_id   TEXT NOT NULL,
  object_key    TEXT NOT NULL,          -- custom_objects.projects
  object_id     TEXT,
  labels        JSONB NOT NULL DEFAULT '{}'::jsonb,
  fields        JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{key, name, dataType, options:[{key,label}]}]
  associations  JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{id, key, firstObjectKey, secondObjectKey, firstLabel, secondLabel}]
  refreshed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, object_key)
);
ALTER TABLE ops_schema ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON ops_schema;
CREATE POLICY tenant_iso ON ops_schema
  USING (location_id = current_setting('app.location_id', true));

-- ── ops_records ──────────────────────────────────────────────────────
-- kind: project | remedial | task | note | order | time
-- number: the primary display value (job number, remedial number, title…)
-- parent_*: for children, from their parent_type / parent_number fields.
CREATE TABLE IF NOT EXISTS ops_records (
  location_id    TEXT NOT NULL,
  record_id      TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('project','remedial','task','note','order','time')),
  object_key     TEXT NOT NULL,
  number         TEXT,
  stage          TEXT,
  parent_kind    TEXT,
  parent_number  TEXT,
  props          JSONB NOT NULL DEFAULT '{}'::jsonb,
  ghl_created_at TIMESTAMPTZ,
  ghl_updated_at TIMESTAMPTZ,
  synced_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at     TIMESTAMPTZ,
  PRIMARY KEY (location_id, record_id)
);
CREATE INDEX IF NOT EXISTS ops_records_kind   ON ops_records (location_id, kind) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ops_records_parent ON ops_records (location_id, lower(parent_number)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ops_records_number ON ops_records (location_id, kind, lower(number));
ALTER TABLE ops_records ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON ops_records;
CREATE POLICY tenant_iso ON ops_records
  USING (location_id = current_setting('app.location_id', true));

-- ── ops_relations ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ops_relations (
  location_id     TEXT NOT NULL,
  relation_id     TEXT NOT NULL,
  association_id  TEXT NOT NULL,
  first_id        TEXT NOT NULL,
  second_id       TEXT NOT NULL,
  first_key       TEXT,
  second_key      TEXT,
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, relation_id)
);
CREATE INDEX IF NOT EXISTS ops_relations_first  ON ops_relations (location_id, first_id);
CREATE INDEX IF NOT EXISTS ops_relations_second ON ops_relations (location_id, second_id);
ALTER TABLE ops_relations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON ops_relations;
CREATE POLICY tenant_iso ON ops_relations
  USING (location_id = current_setting('app.location_id', true));

-- When each sub-account last had a full sync, and how it went.
ALTER TABLE ops_settings ADD COLUMN IF NOT EXISTS last_sync_at     TIMESTAMPTZ;
ALTER TABLE ops_settings ADD COLUMN IF NOT EXISTS last_sync_status TEXT;
ALTER TABLE ops_settings ADD COLUMN IF NOT EXISTS last_sync_error  TEXT;
