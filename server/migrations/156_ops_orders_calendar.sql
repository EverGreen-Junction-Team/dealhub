-- 156 · Operations hub: order lines on an Orders calendar.
--
-- A sub-account may pick one calendar in Set up (ops_settings.
-- orders_calendar_id). Each order line with a delivery date (or, failing
-- that, a needed-by date) is then a blocked-time event on it, titled with
-- the job number — "J000123 · Delivery · Larder doors" — which is how a
-- calendar event is linked to a job everywhere in Deal Hub.
--
-- ops_order_events remembers which event is which order line's, so a date
-- that moves moves its event, and a line deleted or left without a date
-- takes its event away. Losing a row here only means that event is made
-- again (the old one would have to be removed in the CRM by hand).

ALTER TABLE ops_settings ADD COLUMN IF NOT EXISTS orders_calendar_id TEXT;

CREATE TABLE IF NOT EXISTS ops_order_events (
  location_id  TEXT NOT NULL,
  order_id     TEXT NOT NULL,          -- ops_records.record_id of the order line
  event_id     TEXT NOT NULL,          -- the CRM's blocked-slot id
  calendar_id  TEXT NOT NULL,
  event_date   DATE NOT NULL,
  title        TEXT NOT NULL,
  synced_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, order_id)
);
ALTER TABLE ops_order_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON ops_order_events;
CREATE POLICY tenant_iso ON ops_order_events
  USING (location_id = current_setting('app.location_id', true));
