// opsOrderEvents.js — the pure half of opsOrderCalendar.js: which event an
// order line should have, what to change, and a day's bounds in a timezone.
// No database, no CRM, so the tests import it directly.

import { fromGhl } from './opsSpec.js';

// The sub-accounts are in the UK; a calendar with no timezone of its own
// is read as London time.
export const DEFAULT_TZ = 'Europe/London';

/** An order line's event: { orderId, date, title } — or null (no job, no date). */
export function orderEventFor(row) {
  const p = row?.props || {};
  const job = String(row?.parent_number || '').trim();
  if (!row?.record_id || !job) return null;
  const delivery = fromGhl({ dataType: 'DATE' }, p.delivery_date);
  const needed = fromGhl({ dataType: 'DATE' }, p.needed_by_date);
  const date = delivery || needed;
  if (!date) return null;
  const item = String(p.item || row.number || 'Order line').trim() || 'Order line';
  return { orderId: row.record_id, date, title: `${job} · ${delivery ? 'Delivery' : 'Delivery needed by'} · ${item}`.slice(0, 200) };
}

/**
 * What to change: wanted events against those made so far.
 * existing: [{ order_id, event_id, calendar_id, event_date 'YYYY-MM-DD', title }]
 * With orderIds, only those lines are looked at (one save); without, all.
 * → { create: [want], update: [want + eventId], remove: [existing] }
 */
export function planOrderEvents(wanted, existing, calendarId, { orderIds = null, force = null } = {}) {
  const only = orderIds ? new Set(orderIds) : null;
  const want = new Map((calendarId ? wanted : []).filter((w) => !only || only.has(w.orderId)).map((w) => [w.orderId, w]));
  const have = (existing || []).filter((e) => !only || only.has(e.order_id));
  const create = [];
  const update = [];
  const remove = [];
  for (const h of have) {
    const w = want.get(h.order_id);
    if (!w) remove.push(h);
    else if (h.calendar_id !== calendarId) { remove.push(h); create.push(w); }
    else if (String(h.event_date).slice(0, 10) !== w.date || h.title !== w.title || force?.has(h.order_id)) update.push({ ...w, eventId: h.event_id });
    want.delete(h.order_id);
  }
  for (const w of want.values()) create.push(w);
  return { create, update, remove };
}

/** A UTC instant → { zone offset in ms } for an IANA timezone. */
function zoneOffsetMs(tz, utcMs) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(utcMs));
  const g = (t) => Number(parts.find((x) => x.type === t)?.value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - utcMs;
}

/** Midnight of a calendar day in a timezone, as a UTC instant (ms). */
function midnightIn(date, tz) {
  const wall = Date.parse(`${date}T00:00:00Z`);
  let t = wall - zoneOffsetMs(tz, wall);
  const again = zoneOffsetMs(tz, t);
  if (wall - again !== t) t = wall - again; // the day the clocks change
  return t;
}

/** The whole of a day in a timezone → { startTime, endTime } (ISO, UTC). */
export function dayBounds(date, tz = DEFAULT_TZ) {
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return {
    startTime: new Date(midnightIn(date, tz)).toISOString(),
    endTime: new Date(midnightIn(next, tz)).toISOString()
  };
}


/**
 * A booking's days in words for the job chat (ticket, 9 Dec): the chat
 * read a one-day delivery ending 00:00 on the 19th as "18–19 Dec". An
 * all-day booking (midnight to midnight in the zone) → { allDay: true,
 * firstDay, lastDay } with the LAST day inclusive; a timed one → null, and
 * its start and end stand as they are.
 */
export function allDayDays(startsAt, endsAt, tz = DEFAULT_TZ) {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e <= s) return null;
  const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const a = parts(s);
  const b = parts(e);
  const midnight = (p) => p.hour === '00' && p.minute === '00';
  const endOfDay = (p) => p.hour === '23' && p.minute === '59';
  if (!midnight(a) || !(midnight(b) || endOfDay(b))) return null;
  const day = (p) => `${p.year}-${p.month}-${p.day}`;
  const last = midnight(b) ? parts(new Date(e.getTime() - 60000)) : b;
  return { allDay: true, firstDay: day(a), lastDay: day(last) };
}

/**
 * Which order lines' events were moved or removed IN THE CALENDAR (ticket,
 * 9 Dec): someone dragged "J000008 · Delivery · TEST – hinge set" from
 * 18 to 21 Dec, and it also became 00:00–00:30. GHL sends nothing when
 * blocked time changes, so the calendar is read and compared: each event
 * we made should be there, all day on the day we put it. → Set of order
 * ids to put back. `live` is the calendar's events over a window covering
 * every one of ours; an event outside the window would count as removed,
 * so the caller makes the window wide enough.
 */
export function driftedOrders(existing, live, calendarId, tz = DEFAULT_TZ) {
  const byId = new Map((live || []).map((e) => [e.id || e._id, e]));
  const out = new Set();
  for (const h of existing || []) {
    if (h.calendar_id !== calendarId) continue;
    const e = byId.get(h.event_id);
    if (!e) { out.add(h.order_id); continue; }
    const want = dayBounds(String(h.event_date).slice(0, 10), tz);
    const off = (a, b) => !(Math.abs(Date.parse(a) - Date.parse(b)) < 60000);
    if (off(e.startTime, want.startTime) || off(e.endTime, want.endTime)) out.add(h.order_id);
  }
  return out;
}
