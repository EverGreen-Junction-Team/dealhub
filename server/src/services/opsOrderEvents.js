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
export function planOrderEvents(wanted, existing, calendarId, { orderIds = null } = {}) {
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
    else if (String(h.event_date).slice(0, 10) !== w.date || h.title !== w.title) update.push({ ...w, eventId: h.event_id });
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

