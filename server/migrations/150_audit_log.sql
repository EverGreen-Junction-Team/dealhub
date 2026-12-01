-- 150_audit_log.sql — who did what through Deal Hub.
--
-- WHY. On 30 Nov 2026 someone tidied a sub-account's pipeline through Deal
-- Hub: ~26 deals deleted and 26 given an owner in half an hour. GHL's audit
-- log named only "DealHub app"; our request log kept the method and URL but
-- no user. Nobody could say who did it. Every change made through Deal Hub
-- now leaves a row here with the signed-in user.
--
-- WHAT. One row per change REQUEST (POST / PUT / PATCH / DELETE under /api),
-- written after the response, whatever the outcome: a refused change is as
-- worth knowing as a successful one. `body` is what was sent, with secrets
-- removed and long text cut short — enough to answer "what did they change",
-- not a copy of every note.
--
-- NOT HERE. Changes made in GHL itself or by GHL automations; those reach us
-- by webhook and are in GHL's own audit log and in opportunity_field_history.

CREATE TABLE IF NOT EXISTS audit_log (
  id            BIGSERIAL   PRIMARY KEY,
  location_id   TEXT        NOT NULL,
  -- GHL user id from the session. Null only for a request with no session
  -- (refused before sign-in was checked).
  user_id       TEXT,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  method        TEXT        NOT NULL,
  -- The route as written in the code ("/api/deals/:id"), so rows group by
  -- action; `path` is the actual URL (without its query string).
  route         TEXT,
  path          TEXT        NOT NULL,
  -- What it was done to: 'deal', 'contact', 'task', ... and its id. For a
  -- create, the id is taken from the response.
  entity_type   TEXT,
  entity_id     TEXT,
  -- A short name for the action: 'deal.update', 'deal.delete', 'task.create'.
  action        TEXT,
  status        INTEGER,
  duration_ms   INTEGER,
  body          JSONB
);

COMMENT ON TABLE audit_log IS
  'Every change request made through Deal Hub (POST/PUT/PATCH/DELETE under
   /api) with the signed-in user, what it targeted and what was sent. Written
   by middleware/auditLog.js. Secrets are removed; long text is shortened.';

CREATE INDEX IF NOT EXISTS audit_log_loc_at     ON audit_log (location_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_log_loc_entity ON audit_log (location_id, entity_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_log_loc_user   ON audit_log (location_id, user_id, at DESC);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON audit_log;
CREATE POLICY tenant_iso ON audit_log
  USING (location_id = current_setting('app.location_id', true));
