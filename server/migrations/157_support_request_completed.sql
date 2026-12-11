-- 157_support_request_completed.sql — a request can be marked complete.
--
-- A request is still worked out from its steps: Active while any step is not
-- Done, Completed when every step is. But a request raised with no steps
-- (through the EGJ connector, say) had nothing to set to Done, so it could
-- never complete, and nothing on the page said how one does.
--
-- "Mark as complete" (POST /api/support/requests/:id/complete) sets every
-- open step to Done and stamps completed_at. A request with no steps is
-- Completed when completed_at is set. Adding a step that is not Done makes
-- it Active again, as it always did.

ALTER TABLE support_requests ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

COMMENT ON COLUMN support_requests.completed_at IS 'When someone last marked the request complete. With no steps, set = Completed.';
