-- 153 · Operations hub: order dates in a Google calendar.
--
-- Blakes (5 Dec 2026): every order line's date as an all-day event in a
-- separate Google calendar called "Orders", titled "<job ref> – <item>", so
-- managers see what needs ordering and when, and can share that calendar.
-- One way only: the hub writes, Google is never read back.
--
-- ops_google_calendar   one Google connection per sub-account, and the
--                       calendar chosen. The refresh token is in Vault, as
--                       the GHL one is (migration 063); only its id is here.
-- ops_calendar_events   which Google event is which order line, and a
--                       fingerprint of what was last sent, so a sync only
--                       touches events whose order actually changed.

CREATE TABLE IF NOT EXISTS ops_google_calendar (
  location_id              TEXT PRIMARY KEY,
  google_email             TEXT,
  refresh_token_secret_id  UUID,
  scopes                   TEXT,
  calendar_id              TEXT,
  calendar_name            TEXT,
  connected_by             TEXT,
  connected_at             TIMESTAMPTZ,
  -- Google refused the refresh token (revoked, password changed…): nothing
  -- syncs until somebody connects again.
  needs_reconnect          BOOLEAN NOT NULL DEFAULT false,
  last_sync_at             TIMESTAMPTZ,
  last_error               TEXT,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ops_google_calendar ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON ops_google_calendar;
CREATE POLICY tenant_iso ON ops_google_calendar
  USING (location_id = current_setting('app.location_id', true));

CREATE TABLE IF NOT EXISTS ops_calendar_events (
  location_id  TEXT NOT NULL,
  record_id    TEXT NOT NULL,
  calendar_id  TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  fingerprint  TEXT NOT NULL,
  event_date   DATE,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, record_id)
);
ALTER TABLE ops_calendar_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON ops_calendar_events;
CREATE POLICY tenant_iso ON ops_calendar_events
  USING (location_id = current_setting('app.location_id', true));
