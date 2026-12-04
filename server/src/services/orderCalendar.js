// orderCalendar.js — order lines as all-day events in the "Orders" Google
// calendar (Blakes, 5 Dec 2026).
//
//   Operations Hub:   "Kitchen cooker, order by 10 Sep" under J000123
//   Google Calendar:  10 Sep, all day, "J000123 – Kitchen cooker"
//
// The rules agreed with the client:
//   - only the calendar picked on Set up (they create "Orders" themselves),
//     never the main one;
//   - the job's reference first in the title, so searching the calendar for
//     it shows every item on that job;
//   - the date is "Order by", or "Needed by" when there is no Order by date;
//   - one way: the hub writes, nothing is read back from Google.
//
// ONE PATH FOR EVERY CHANGE. Whatever changed an order line — a save in the
// hub, an import, an edit made straight in GHL (webhook), the nightly full
// sync — ends here: work out what each event should be, compare it with the
// fingerprint of what was last sent, and create, change or delete only the
// ones that differ. Running it twice does nothing the second time, so it is
// safe to call from every one of those places.

import crypto from 'node:crypto';
import { withTenant } from '../db.js';
import { logger } from '../utils/logger.js';
import { fieldMap, findOption, fromGhl } from './opsSpec.js';
import { orderState } from './opsLogic.js';
import { loadSchemaCache } from './opsStore.js';
import {
  isConfigured, getConnection, setConnectionState, insertEvent, patchEvent, deleteEvent
} from './googleCalendar.js';

// A first sync does not fill the calendar with years of finished orders:
// new events only for dates from this many days back. An event already made
// keeps being updated whatever its date.
export const BACKFILL_DAYS = 90;

const DATE = { dataType: 'DATE' };

function optionLabel(schema, key, value) {
  if (value == null || value === '') return null;
  const v = Array.isArray(value) ? value[0] : value;
  return findOption(fieldMap(schema).get(key)?.options || [], v)?.label || String(v);
}

const longDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function nextDay(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The date an order line goes on: Order by, else Needed by. Pure. */
export function orderDate(props = {}) {
  return fromGhl(DATE, props.order_by_date) || fromGhl(DATE, props.needed_by_date) || null;
}

/**
 * What an order line's event should be, or null for no event (no date, or
 * the line is deleted). Pure.
 *
 * The title says when the item is already ordered, so the calendar keeps the
 * history without anybody mistaking it for something still to order.
 */
export function orderEvent(row, schema) {
  if (!row || row.deleted_at) return null;
  const p = row.props || {};
  const date = orderDate(p);
  if (!date) return null;
  const item = String(p.item || 'Order line').trim();
  const ref = String(row.parent_number || '').trim();
  const status = optionLabel(schema, 'order_status', p.order_status);
  const state = orderState(status);
  const suffix = /deliver/i.test(status || '') ? ' (delivered)' : (state === 'ok' || state === 'waiting') ? ' (ordered)' : '';
  const orderBy = fromGhl(DATE, p.order_by_date);
  const neededBy = fromGhl(DATE, p.needed_by_date);
  const delivery = fromGhl(DATE, p.delivery_date);
  const lines = [
    ref && `${row.parent_kind === 'remedial' ? 'Remedial' : 'Project'} ${ref}`,
    `Item: ${item}`,
    status && `Status: ${status}`,
    orderBy && `Order by: ${longDay(orderBy)}`,
    neededBy && `Needed by: ${longDay(neededBy)}`,
    delivery && `Delivery: ${longDay(delivery)}`,
    p.po_number && `PO: ${p.po_number}`,
    p.deliver_to && `Deliver to: ${optionLabel(schema, 'deliver_to', p.deliver_to)}`,
    p.confirmation_ref && `Confirmation: ${p.confirmation_ref}`,
    '',
    'From the Operations Hub. Change it there: changes made here are not read back.'
  ].filter((l) => l !== null && l !== undefined && l !== false);
  return {
    date,
    summary: `${ref ? `${ref} – ` : ''}${item}${suffix}`,
    description: lines.join('\n')
  };
}

/** The Google event body for an orderEvent. Pure. */
export function eventBody(ev, recordId) {
  return {
    summary: ev.summary,
    description: ev.description,
    start: { date: ev.date },
    end: { date: nextDay(ev.date) },
    // Free, not busy: an order date is not a meeting.
    transparency: 'transparent',
    // Put back an event somebody deleted in Google, when its order changes.
    status: 'confirmed',
    extendedProperties: { private: { opsRecordId: recordId, source: 'operations-hub' } }
  };
}

export function fingerprint(calendarId, ev) {
  return crypto.createHash('sha1').update(JSON.stringify([calendarId, ev.date, ev.summary, ev.description])).digest('hex');
}

/**
 * What to do for each order line. Pure.
 *   orders  ops_records rows (deleted ones included, so their events go)
 *   events  ops_calendar_events rows for those lines
 * → [{ action: 'create'|'update'|'delete', recordId, ev?, event? }]
 */
export function planSync({ orders, events, calendarId, schema, today = new Date().toISOString().slice(0, 10) }) {
  const cutoff = new Date(Date.parse(`${today}T12:00:00Z`) - BACKFILL_DAYS * 864e5).toISOString().slice(0, 10);
  const byRecord = new Map(events.map((e) => [e.record_id, e]));
  const plan = [];
  const seen = new Set();
  for (const row of orders) {
    seen.add(row.record_id);
    const have = byRecord.get(row.record_id) || null;
    const ev = orderEvent(row, schema);
    if (!ev) { if (have) plan.push({ action: 'delete', recordId: row.record_id, event: have }); continue; }
    if (!have) {
      if (ev.date >= cutoff) plan.push({ action: 'create', recordId: row.record_id, ev });
      continue;
    }
    // Moved to another calendar on Set up: the old one goes, a new one is made.
    if (have.calendar_id !== calendarId) {
      plan.push({ action: 'delete', recordId: row.record_id, event: have });
      plan.push({ action: 'create', recordId: row.record_id, ev });
      continue;
    }
    if (have.fingerprint !== fingerprint(calendarId, ev)) plan.push({ action: 'update', recordId: row.record_id, ev, event: have });
  }
  // An event whose order line is no longer in the copy at all.
  for (const e of events) if (!seen.has(e.record_id)) plan.push({ action: 'delete', recordId: e.record_id, event: e });
  return plan;
}

// ── Running it ───────────────────────────────────────────────────────

async function loadState(locationId, recordIds) {
  return withTenant(locationId, async (client) => {
    const ids = recordIds ? [...new Set(recordIds.filter(Boolean))] : null;
    const { rows: orders } = await client.query(
      ids
        ? `SELECT record_id, parent_number, parent_kind, props, deleted_at FROM ops_records
            WHERE location_id = $1 AND kind = 'order' AND record_id = ANY($2)`
        : `SELECT record_id, parent_number, parent_kind, props, deleted_at FROM ops_records
            WHERE location_id = $1 AND kind = 'order'
              AND (deleted_at IS NULL OR record_id IN (SELECT record_id FROM ops_calendar_events WHERE location_id = $1))`,
      ids ? [locationId, ids] : [locationId]
    );
    const { rows: events } = await client.query(
      ids
        ? 'SELECT * FROM ops_calendar_events WHERE location_id = $1 AND record_id = ANY($2)'
        : 'SELECT * FROM ops_calendar_events WHERE location_id = $1',
      ids ? [locationId, ids] : [locationId]
    );
    const schemas = await loadSchemaCache(client, locationId);
    // A record asked for by id that is not in the copy at all has no row in
    // `orders`, so planSync deletes its event.
    return { orders, events, schema: schemas.order || null };
  });
}

async function saveEvent(locationId, recordId, calendarId, eventId, fp, date) {
  await withTenant(locationId, (client) => client.query(
    `INSERT INTO ops_calendar_events (location_id, record_id, calendar_id, event_id, fingerprint, event_date, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6, now())
     ON CONFLICT (location_id, record_id) DO UPDATE SET calendar_id = EXCLUDED.calendar_id, event_id = EXCLUDED.event_id,
       fingerprint = EXCLUDED.fingerprint, event_date = EXCLUDED.event_date, updated_at = now()`,
    [locationId, recordId, calendarId, eventId, fp, date]));
}

async function dropEvent(locationId, recordId) {
  await withTenant(locationId, (client) => client.query('DELETE FROM ops_calendar_events WHERE location_id = $1 AND record_id = $2', [locationId, recordId]));
}

/**
 * Bring the calendar in line for these order lines (null = all of them).
 * Returns counts; never throws for one event — a failed event is retried on
 * the next run because its fingerprint was not saved.
 */
export async function syncOrderCalendar(locationId, recordIds = null) {
  if (!isConfigured()) return { skipped: 'not configured' };
  const conn = await getConnection(locationId);
  if (!conn?.refresh_token_secret_id || !conn.calendar_id) return { skipped: 'not connected' };
  if (conn.needs_reconnect) return { skipped: 'reconnect' };
  const { orders, events, schema } = await loadState(locationId, recordIds);
  const plan = planSync({ orders, events, calendarId: conn.calendar_id, schema });
  const counts = { created: 0, updated: 0, deleted: 0, failed: 0 };
  let lastError = null;
  for (const step of plan) {
    try {
      if (step.action === 'delete') {
        try {
          await deleteEvent(locationId, step.event.calendar_id, step.event.event_id);
        } catch (err) {
          // An event in a calendar this account cannot reach any more (a
          // different Google account was connected since): it cannot be
          // removed from here, so it is forgotten rather than retried for ever.
          if (step.event.calendar_id === conn.calendar_id || (err.googleStatus !== 403 && err.googleStatus !== 404)) throw err;
        }
        await dropEvent(locationId, step.recordId);
        counts.deleted++;
      } else if (step.action === 'update') {
        try {
          await patchEvent(locationId, conn.calendar_id, step.event.event_id, eventBody(step.ev, step.recordId));
          counts.updated++;
        } catch (err) {
          if (err.googleStatus !== 404 && err.googleStatus !== 410) throw err;
          const made = await insertEvent(locationId, conn.calendar_id, eventBody(step.ev, step.recordId));
          step.event = { ...step.event, event_id: made.id };
          counts.created++;
        }
        await saveEvent(locationId, step.recordId, conn.calendar_id, step.event.event_id, fingerprint(conn.calendar_id, step.ev), step.ev.date);
      } else {
        const made = await insertEvent(locationId, conn.calendar_id, eventBody(step.ev, step.recordId));
        await saveEvent(locationId, step.recordId, conn.calendar_id, made.id, fingerprint(conn.calendar_id, step.ev), step.ev.date);
        counts.created++;
      }
    } catch (err) {
      counts.failed++;
      lastError = err;
      logger.warn({ err, status: err.googleStatus, locationId, recordId: step.recordId, action: step.action }, 'orderCalendar: event not synced');
      // Signed out, or the calendar is gone: every other step would fail the same way.
      if (err.reason === 'reconnect' || err.reason === 'not_connected' || err.googleStatus === 403 || (err.googleStatus === 404 && step.action === 'create')) break;
    }
  }
  const error = !lastError ? null
    : lastError.reason === 'reconnect' ? lastError.message
      : lastError.googleStatus === 404 ? 'The chosen calendar was not found in Google. Pick it again on Set up.'
        : lastError.googleStatus === 403 ? 'Google would not let this account change that calendar. Pick a calendar the account owns.'
          : `${counts.failed} order date${counts.failed === 1 ? '' : 's'} could not be sent to Google. They are tried again on the next change or sync.`;
  if (lastError?.reason !== 'reconnect') {
    await setConnectionState(locationId, { last_sync_at: new Date(), last_error: error }).catch(() => {});
  }
  if (counts.created || counts.updated || counts.deleted || counts.failed) logger.notice({ locationId, ...counts }, 'orderCalendar: synced');
  return counts;
}

// One run at a time per sub-account: two saves in quick succession must not
// both create the same event.
const chains = new Map();

/** Queue a sync and return at once. For routes and webhooks. */
export function queueOrderCalendar(locationId, recordIds = null) {
  if (!locationId || !isConfigured()) return;
  const prev = chains.get(locationId) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => syncOrderCalendar(locationId, recordIds))
    .catch((err) => logger.warn({ err, locationId }, 'orderCalendar: sync failed'));
  chains.set(locationId, next);
  next.finally(() => { if (chains.get(locationId) === next) chains.delete(locationId); });
}

/** Queue a sync and wait for it. For "Sync now" and a calendar change. */
export function runOrderCalendar(locationId, recordIds = null) {
  const prev = chains.get(locationId) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => syncOrderCalendar(locationId, recordIds));
  chains.set(locationId, next.catch(() => {}));
  return next;
}
