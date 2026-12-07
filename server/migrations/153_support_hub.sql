-- 153_support_hub.sql — Support Hub: the shared space between Evergreen
-- Junction's Claude and each client's Claude (James's mapping v6, 2 Dec 2026).
--
-- WHY HERE AND NOT A CUSTOM OBJECT. Custom objects are capped at 10 per
-- sub-account and Support Hub needs things GHL can't promise: an ID counter
-- two Claudes can't race (REQ7 handed out once), "Created by" stamped by the
-- server rather than typed by Claude, Action posts written on every change,
-- and tutorials shared across every client stored once.
--
-- THE TREE.
--   support_systems    SYS1   one thing running in Claude (dashboard, task, guide)
--   support_requests   REQ1   something wrong or to change on a system
--   support_posts      POST1  one item on a request's notice board (never edited)
--   support_steps      STEP1  one next step for one person, or for Evergreen Junction
--   support_tutorials  TUT1   one guide; stands alone
--
-- IDs are per sub-account and never reused: support_counters hands out the
-- next number in the same statement that bumps it. Tutorials draw from ONE
-- counter for everyone ('__shared__'), so a shared TUT and a client's
-- personalised TUT can never both be TUT4.
--
-- WHO. created_by_* is a snapshot of the signed-in user when the row was
-- written (name and email can change later; the post must still say who wrote
-- it). created_by_side is 'ej' (an agency user, Evergreen Junction) or
-- 'client'. written_by on a post says whether a Claude wrote it (through the
-- EGJ MCP) or a person typed it in the Support Hub tab.
--
-- Requests have NO status column: a request is active while any of its steps
-- is not Done, completed when all are (services/supportHub.js requestStatus).

CREATE TABLE IF NOT EXISTS support_counters (
  -- A location id, or '__shared__' for tutorials.
  scope   TEXT    NOT NULL,
  prefix  TEXT    NOT NULL CHECK (prefix IN ('SYS', 'REQ', 'POST', 'STEP', 'TUT')),
  last    INTEGER NOT NULL,
  PRIMARY KEY (scope, prefix)
);

CREATE TABLE IF NOT EXISTS support_systems (
  location_id        TEXT        NOT NULL,
  record_id          TEXT        NOT NULL,            -- SYS0 (General), SYS1, ...
  num                INTEGER     NOT NULL,
  title              TEXT        NOT NULL,
  system_type        TEXT        NOT NULL DEFAULT 'General'
                     CHECK (system_type IN ('Dashboard', 'Scheduled task', 'Guide', 'General')),
  status             TEXT        NOT NULL DEFAULT 'Live'
                     CHECK (status IN ('Live', 'Working to fix it', 'Not working')),
  what_it_does       TEXT,
  goal               TEXT,
  people             TEXT[]      NOT NULL DEFAULT '{}', -- GHL user ids
  instructions_link  TEXT,
  linked_tutorials   TEXT[]      NOT NULL DEFAULT '{}', -- TUT ids
  created_by_id      TEXT,
  created_by_name    TEXT,
  created_by_email   TEXT,
  created_by_side    TEXT        CHECK (created_by_side IN ('ej', 'client')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, record_id)
);

CREATE TABLE IF NOT EXISTS support_requests (
  location_id        TEXT        NOT NULL,
  record_id          TEXT        NOT NULL,            -- REQ1, ...
  num                INTEGER     NOT NULL,
  system_id          TEXT        NOT NULL,
  title              TEXT        NOT NULL,
  request_type       TEXT        NOT NULL CHECK (request_type IN ('Issue', 'Change')),
  linked_tutorials   TEXT[]      NOT NULL DEFAULT '{}',
  created_by_id      TEXT,
  created_by_name    TEXT,
  created_by_email   TEXT,
  created_by_side    TEXT        CHECK (created_by_side IN ('ej', 'client')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, record_id),
  FOREIGN KEY (location_id, system_id) REFERENCES support_systems (location_id, record_id)
);
CREATE INDEX IF NOT EXISTS support_requests_system ON support_requests (location_id, system_id);

CREATE TABLE IF NOT EXISTS support_posts (
  location_id        TEXT        NOT NULL,
  record_id          TEXT        NOT NULL,            -- POST1, ...
  num                INTEGER     NOT NULL,
  system_id          TEXT        NOT NULL,
  -- Null only on an Action about the system itself ("Status set to Live"),
  -- which the system's change log shows. A Post always has its request.
  request_id         TEXT,
  post_type          TEXT        NOT NULL CHECK (post_type IN ('Post', 'Action')),
  written_by         TEXT        CHECK (written_by IN ('Claude', 'By hand')),
  title              TEXT        NOT NULL,
  description        TEXT        NOT NULL,
  created_by_id      TEXT,
  created_by_name    TEXT,
  created_by_email   TEXT,
  created_by_side    TEXT        CHECK (created_by_side IN ('ej', 'client')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, record_id),
  FOREIGN KEY (location_id, system_id) REFERENCES support_systems (location_id, record_id),
  FOREIGN KEY (location_id, request_id) REFERENCES support_requests (location_id, record_id),
  CHECK (post_type = 'Action' OR request_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS support_posts_request ON support_posts (location_id, request_id, created_at);
CREATE INDEX IF NOT EXISTS support_posts_system  ON support_posts (location_id, system_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_steps (
  location_id        TEXT        NOT NULL,
  record_id          TEXT        NOT NULL,            -- STEP1, ...
  num                INTEGER     NOT NULL,
  system_id          TEXT        NOT NULL,
  request_id         TEXT        NOT NULL,
  side               TEXT        NOT NULL CHECK (side IN ('Evergreen Junction', 'Client')),
  person_id          TEXT,                            -- GHL user id; null on the EJ side
  title              TEXT        NOT NULL,
  description        TEXT        NOT NULL,
  status             TEXT        NOT NULL DEFAULT 'Not started'
                     CHECK (status IN ('Not started', 'In progress', 'Done')),
  created_by_id      TEXT,
  created_by_name    TEXT,
  created_by_email   TEXT,
  created_by_side    TEXT        CHECK (created_by_side IN ('ej', 'client')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, record_id),
  FOREIGN KEY (location_id, system_id) REFERENCES support_systems (location_id, record_id),
  FOREIGN KEY (location_id, request_id) REFERENCES support_requests (location_id, record_id),
  CHECK ((side = 'Client') = (person_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS support_steps_request ON support_steps (location_id, request_id);
CREATE INDEX IF NOT EXISTS support_steps_person  ON support_steps (location_id, person_id) WHERE status <> 'Done';

CREATE TABLE IF NOT EXISTS support_tutorials (
  record_id          TEXT        PRIMARY KEY,         -- TUT1, ... unique across every client
  num                INTEGER     NOT NULL,
  -- Null = Shared: shown in every client's account. Set = Personalised to it.
  location_id        TEXT,
  title              TEXT        NOT NULL,
  section            TEXT        NOT NULL CHECK (section IN (
                       'Communications', 'Projects', 'Remedials', 'Sales hub',
                       'MCP connector', 'Claude artifacts')),
  description        TEXT        NOT NULL,
  link               TEXT        NOT NULL,
  created_by_id      TEXT,
  created_by_name    TEXT,
  created_by_email   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_tutorials_location ON support_tutorials (location_id);

COMMENT ON TABLE support_systems   IS 'Support Hub: one thing running in a client''s Claude. SYS0 is General.';
COMMENT ON TABLE support_requests  IS 'Support Hub: an issue or change on a system. Status is worked out from its steps.';
COMMENT ON TABLE support_posts     IS 'Support Hub: notice-board items. Posts are never edited; Actions are written by the server.';
COMMENT ON TABLE support_steps     IS 'Support Hub: one next step for one client user, or for Evergreen Junction.';
COMMENT ON TABLE support_tutorials IS 'Support Hub: guides. location_id null = shared with every client.';
COMMENT ON TABLE support_counters  IS 'Support Hub: the last number handed out per sub-account and prefix.';

-- Row level security, as every tenant table. Tutorials and counters also
-- show the shared rows to every sub-account.
ALTER TABLE support_systems   ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_requests  ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_posts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_steps     ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tutorials ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_counters  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_iso ON support_systems;
CREATE POLICY tenant_iso ON support_systems
  USING (location_id = current_setting('app.location_id', true));
DROP POLICY IF EXISTS tenant_iso ON support_requests;
CREATE POLICY tenant_iso ON support_requests
  USING (location_id = current_setting('app.location_id', true));
DROP POLICY IF EXISTS tenant_iso ON support_posts;
CREATE POLICY tenant_iso ON support_posts
  USING (location_id = current_setting('app.location_id', true));
DROP POLICY IF EXISTS tenant_iso ON support_steps;
CREATE POLICY tenant_iso ON support_steps
  USING (location_id = current_setting('app.location_id', true));
DROP POLICY IF EXISTS tenant_iso ON support_tutorials;
CREATE POLICY tenant_iso ON support_tutorials
  USING (location_id IS NULL OR location_id = current_setting('app.location_id', true));
DROP POLICY IF EXISTS tenant_iso ON support_counters;
CREATE POLICY tenant_iso ON support_counters
  USING (scope = '__shared__' OR scope = current_setting('app.location_id', true));
