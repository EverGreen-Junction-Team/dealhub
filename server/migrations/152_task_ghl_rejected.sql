-- 152_task_ghl_rejected.sql — a task GHL has refused stays gone.
--
-- WHAT HAPPENED (Bespoke Glazing Design, 2–3 Dec 2026). Tasks deleted in GHL
-- kept coming back as overdue every morning. GHL's per-contact task list no
-- longer had them, and every write on them came back "The task id is
-- invalid" — but GHL's whole-account task SEARCH still returned them. So:
--
--   1. the rep ticks Complete in Deal Hub → GHL refuses (422)
--   2. ghlTaskWrite.forgetUnknownTask hides the row (status 'deleted')
--   3. that night tasksSync reads the search, sees the task, and its upsert
--      put it back (`deleted_at = NULL`) — open, and overdue
--   4. next morning, the same tasks again
--
-- The rep completed the same three tasks on 2 Dec and again on 3 Dec.
--
-- THE FIX. When GHL refuses a task as unknown, say so here. The nightly sync
-- then leaves it gone UNLESS GHL shows it has changed since (its dateUpdated
-- is later) — which is what a task moved to another contact looks like, the
-- one case where "invalid" does not mean gone.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS ghl_rejected_at TIMESTAMPTZ;

COMMENT ON COLUMN tasks.ghl_rejected_at IS
  'When a write on this task was refused by GHL as an unknown id. tasksSync does not bring the task back unless GHL''s dateUpdated is later than this.';

-- The ones already hidden after a refusal (audit_log, migration 150): they
-- would otherwise come back tonight. Only rows ALREADY deleted — an open
-- task with a refused write may just have had a bad date or assignee.
UPDATE tasks t
   SET ghl_rejected_at = COALESCE(t.deleted_at, now())
 WHERE t.status = 'deleted'
   AND t.ghl_rejected_at IS NULL
   AND EXISTS (
     SELECT 1 FROM audit_log a
      WHERE a.location_id = t.location_id
        AND a.entity_type = 'task'
        AND a.entity_id = t.task_id
        AND a.status IN (400, 422)
   );
