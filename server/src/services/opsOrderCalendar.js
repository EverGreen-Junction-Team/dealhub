// opsOrderCalendar.js — order lines on the sub-account's Orders calendar.
//
// A sub-account may pick one calendar in Operations hub › Set up. Every
// order line with a date is then an all-day blocked-time event on it:
//
//   J000123 · Delivery · Larder doors              (its delivery date)
//   R-J000123-01 · Delivery needed by · Hinges     (no delivery date yet:
//                                                   its needed-by date)
//
// The job number leads the title because that is how a calendar event is
// tied to a job everywhere in Deal Hub (calendarJobs.js): the install
// schedule and the job's own page pick it up as a Delivery with no field
// of their own.
//
// WHY BLOCKED TIME, NOT AN APPOINTMENT. The CRM will not store an
// appointment without a customer, and a delivery is not a visit to one:
// booking it on the client's contact would set off whatever "appointment
// booked" workflows the sub-account runs (confirmation texts, reminders).
// A blocked slot has no contact and starts nothing. The CRM allows one on a
// calendar only for Event calendars — Set up says so.
//
// THE DATES ARE THE TRUTH; THE CALENDAR FOLLOWS. Each run compares what the
// order lines say with the events made so far (ops_order_events) and only
// changes the difference: a new date makes an event, a moved date or a
// renamed item moves or retitles it, and a line deleted or left with no
// date takes its event away. Runs after every save of an order line in the
// hub, after a change arrives from the CRM, after every full sync, and when
// the calendar is picked or changed. One run at a time per sub-account.

import cron from 'node-cron';
import { withTenant, rawQuery } from '../db.js';
import { ghlRequest } from './ghlClient.js';
import { installFor } from './opsSync.js';
import { orderEventFor, planOrderEvents, dayBounds, driftedOrders, DEFAULT_TZ } from './opsOrderEvents.js';
import { fetchCalendarTimezone } from './calendarInfo.js';
import { upsertCalendarEvent, fetchCalendarEvents } from './appointmentsSync.js';
import { logger } from '../utils/logger.js';

const enc = encodeURIComponent;

// ── The calendar setting ─────────────────────────────────────────────

export { orderEventFor, planOrderEvents, dayBounds };

export async function ordersCalendarId(locationId) {
  return withTenant(locationId, async (client) => {
    const { rows: [r] } = await client.query('SELECT orders_calendar_id FROM ops_settings WHERE location_id = $1', [locationId]);
    return r?.orders_calendar_id || null;
  });
}

export async function setOrdersCalendarId(locationId, calendarId, userId) {
  await withTenant(locationId, (client) => client.query(
    `INSERT INTO ops_settings (location_id, orders_calendar_id, updated_by, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (location_id) DO UPDATE SET orders_calendar_id = $2, updated_by = $3, updated_at = now()`,
    [locationId, calendarId || null, userId || null]
  ));
}

/** What Set up shows: the events made, and the dated lines not on it. */
export async function orderCalendarStatus(locationId) {
  const { calendarId, orders, existing } = await readState(locationId, null);
  const plan = planOrderEvents(orders.map(orderEventFor).filter(Boolean), existing, calendarId);
  return { calendarId, events: existing.filter((e) => e.calendar_id === calendarId).length, notOnCalendar: plan.create.length + plan.update.length };
}

// ── The run ──────────────────────────────────────────────────────────

async function readState(locationId, orderIds) {
  return withTenant(locationId, async (client) => {
    const { rows: [s] } = await client.query('SELECT orders_calendar_id FROM ops_settings WHERE location_id = $1', [locationId]);
    const ids = orderIds ? [orderIds] : [];
    const { rows: orders } = await client.query(
      `SELECT record_id, number, parent_number, props FROM ops_records
        WHERE location_id = $1 AND kind = 'order' AND deleted_at IS NULL ${orderIds ? 'AND record_id = ANY($2)' : ''}`,
      [locationId, ...ids]
    );
    const { rows: existing } = await client.query(
      `SELECT order_id, event_id, calendar_id, event_date::text AS event_date, title FROM ops_order_events
        WHERE location_id = $1 ${orderIds ? 'AND order_id = ANY($2)' : ''}`,
      [locationId, ...ids]
    );
    return { calendarId: s?.orders_calendar_id || null, orders, existing };
  });
}

const why = (err) => {
  const d = err?.response?.data;
  return String(d?.message || d?.error || err?.message || 'unknown error').slice(0, 300);
};

async function createEvent(install, locationId, calendarId, w, tz) {
  const { startTime, endTime } = dayBounds(w.date, tz);
  const { data } = await ghlRequest(install, {
    method: 'POST', url: '/calendars/events/block-slots',
    data: { locationId, calendarId, title: w.title, startTime, endTime }
  });
  const id = data?.id || data?.event?.id || data?.blockSlot?.id;
  if (!id) throw new Error('your CRM did not return the new event');
  return { id, startTime, endTime };
}

async function updateEvent(install, locationId, w, tz) {
  const { startTime, endTime } = dayBounds(w.date, tz);
  await ghlRequest(install, {
    method: 'PUT', url: `/calendars/events/block-slots/${enc(w.eventId)}`,
    data: { locationId, title: w.title, startTime, endTime }
  });
  return { id: w.eventId, startTime, endTime };
}

async function removeEvent(install, eventId) {
  try {
    await ghlRequest(install, { method: 'DELETE', url: `/calendars/events/${enc(eventId)}` });
  } catch (err) {
    // Already gone in the CRM (removed by hand): nothing left to remove.
    if (err?.response?.status !== 404) throw err;
  }
}

/** The calendar board's copy, so the event shows at once, not after tonight's sweep. */
async function mirror(install, locationId, calendarId, w, ev) {
  try {
    await upsertCalendarEvent(install, locationId, {
      id: ev.id, calendarId, locationId, title: w.title, startTime: ev.startTime, endTime: ev.endTime
    }, 'blocked', { calendarId });
  } catch (err) {
    logger.warn({ err, locationId, eventId: ev.id }, 'ops: order event not copied to the calendar board');
  }
}

async function unmirror(locationId, eventId) {
  await rawQuery('UPDATE appointments SET deleted_at = now(), updated_at = now() WHERE location_id = $1 AND appointment_id = $2 AND deleted_at IS NULL', [locationId, eventId])
    .catch((err) => logger.warn({ err, locationId, eventId }, 'ops: order event not removed from the calendar board'));
}

// The calendar's own copy of our events, to see which were moved or removed
// there. null when it could not be read (then nothing is put back).
async function liveEvents(install, locationId, calendarId, existing) {
  const days = existing.filter((h) => h.calendar_id === calendarId).map((h) => String(h.event_date).slice(0, 10)).sort();
  if (!days.length) return [];
  // A margin either side: a dragged event is still found if it went a few
  // weeks away; one moved further reads as removed and is made again.
  const startMs = Date.parse(`${days[0]}T00:00:00Z`) - 45 * 86400000;
  const endMs = Date.parse(`${days[days.length - 1]}T00:00:00Z`) + 46 * 86400000;
  return fetchCalendarEvents(install, locationId, { calendarId }, '/calendars/blocked-slots', { startMs, endMs });
}

async function run(locationId, { orderIds = null, verify = false } = {}) {
  const { calendarId, orders, existing } = await readState(locationId, orderIds);
  // VERIFY: also put back what was moved or removed in the calendar itself.
  let force = null;
  if (verify && calendarId && existing.length) {
    const install0 = await installFor(locationId);
    const tz0 = (await fetchCalendarTimezone(install0, calendarId).catch(() => null)) || DEFAULT_TZ;
    const live = await liveEvents(install0, locationId, calendarId, existing);
    if (live) force = driftedOrders(existing, live, calendarId, tz0);
    if (force?.size) logger.info({ locationId, calendarId, orderIds: [...force] }, 'ops: orders calendar events moved in the calendar; putting them back');
  }
  const plan = planOrderEvents(orders.map(orderEventFor).filter(Boolean), existing, calendarId, { orderIds, force });
  const out = { created: 0, updated: 0, removed: 0, failed: [] };
  if (!plan.create.length && !plan.update.length && !plan.remove.length) return out;

  const install = await installFor(locationId);
  const tz = (calendarId && await fetchCalendarTimezone(install, calendarId).catch(() => null)) || DEFAULT_TZ;
  const save = (w, ev) => withTenant(locationId, (client) => client.query(
    `INSERT INTO ops_order_events (location_id, order_id, event_id, calendar_id, event_date, title, synced_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (location_id, order_id) DO UPDATE SET event_id = $3, calendar_id = $4, event_date = $5, title = $6, synced_at = now()`,
    [locationId, w.orderId, ev.id, calendarId, w.date, w.title]
  ));

  for (const h of plan.remove) {
    try {
      await removeEvent(install, h.event_id);
      await withTenant(locationId, (client) => client.query('DELETE FROM ops_order_events WHERE location_id = $1 AND order_id = $2 AND event_id = $3', [locationId, h.order_id, h.event_id]));
      await unmirror(locationId, h.event_id);
      out.removed += 1;
    } catch (err) {
      out.failed.push({ orderId: h.order_id, error: why(err) });
    }
  }
  const make = async (w) => {
    const ev = await createEvent(install, locationId, calendarId, w, tz);
    await save(w, ev);
    await mirror(install, locationId, calendarId, w, ev);
    out.created += 1;
  };
  for (const w of plan.update) {
    try {
      const ev = await updateEvent(install, locationId, w, tz);
      await save(w, ev);
      await mirror(install, locationId, calendarId, w, ev);
      out.updated += 1;
    } catch (err) {
      // Removed in the CRM by hand: make it again.
      if (err?.response?.status === 404) {
        try { await unmirror(locationId, w.eventId); await make(w); } catch (e2) { out.failed.push({ orderId: w.orderId, error: why(e2) }); }
      } else out.failed.push({ orderId: w.orderId, error: why(err) });
    }
  }
  for (const w of plan.create) {
    try { await make(w); } catch (err) { out.failed.push({ orderId: w.orderId, error: why(err) }); }
  }
  const log = out.failed.length ? logger.warn.bind(logger) : logger.info.bind(logger);
  log({ locationId, calendarId, orderIds, ...out }, 'ops: orders calendar synced');
  return out;
}

// One run at a time per sub-account, so a save and the CRM's echo of it
// never both make an event for the same line.
const queues = new Map();

/** Bring the Orders calendar in line with the order lines (all, or orderIds). Never throws. */
export function syncOrderCalendar(locationId, opts = {}) {
  const prev = queues.get(locationId) || Promise.resolve();
  const next = prev.then(() => run(locationId, opts)).catch((err) => {
    logger.warn({ err, locationId }, 'ops: orders calendar sync failed');
    return { created: 0, updated: 0, removed: 0, failed: [{ orderId: null, error: why(err) }] };
  });
  queues.set(locationId, next);
  next.finally(() => { if (queues.get(locationId) === next) queues.delete(locationId); });
  return next;
}

// ── PUTTING BACK WHAT WAS MOVED IN THE CALENDAR ──────────────────────
//
// Ticket, 9 Dec: a delivery dragged from 18 to 21 Dec in the Orders
// calendar stayed there while the hub said 18 Dec — the hub only wrote an
// event when its order line changed, and GHL sends no webhook when blocked
// time moves. So every few minutes each sub-account with an Orders
// calendar has its events read and any moved or removed one put back on
// its order line's date. The order line is the truth: to change a
// delivery date, change the line.
const CHECK_CRON = process.env.ORDERS_CALENDAR_CHECK_CRON || '*/5 * * * *';

export async function checkOrderCalendars() {
  const { rows } = await rawQuery('SELECT location_id FROM ops_settings WHERE orders_calendar_id IS NOT NULL');
  for (const { location_id: loc } of rows) {
    await syncOrderCalendar(loc, { verify: true });
  }
  return rows.length;
}

export function startOrderCalendarCheck() {
  if (!cron.validate(CHECK_CRON)) {
    logger.error({ cron: CHECK_CRON }, 'ops: invalid ORDERS_CALENDAR_CHECK_CRON — Orders calendar check disabled');
    return;
  }
  let running = false;
  cron.schedule(CHECK_CRON, async () => {
    if (running) return;
    running = true;
    try { await checkOrderCalendars(); }
    catch (err) { logger.warn({ err }, 'ops: Orders calendar check failed'); }
    finally { running = false; }
  });
  logger.notice?.({ cron: CHECK_CRON }, 'ops: Orders calendar check scheduled');
}
