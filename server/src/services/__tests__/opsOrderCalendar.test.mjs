// Order lines on the Orders calendar (Blakes, 9 Dec): each dated line is an
// all-day blocked event titled with its job number, and the events follow
// the dates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { orderEventFor, planOrderEvents, dayBounds } from '../opsOrderEvents.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const line = (id, props, parent = 'J000123') => ({ record_id: id, number: props.item, parent_number: parent, props });

test('an order line\'s event: delivery date first, else needed-by; job number leads', () => {
  assert.deepEqual(orderEventFor(line('O1', { item: 'Larder doors', delivery_date: '2026-12-15', needed_by_date: '2026-12-10' })),
    { orderId: 'O1', date: '2026-12-15', title: 'J000123 · Delivery · Larder doors' });
  assert.deepEqual(orderEventFor(line('O2', { item: 'Hinges', needed_by_date: '2026-12-10T00:00:00.000Z' }, 'R-J000123-01')),
    { orderId: 'O2', date: '2026-12-10', title: 'R-J000123-01 · Delivery needed by · Hinges' });
  assert.equal(orderEventFor(line('O3', { item: 'No date' })), null, 'no date, no event');
  assert.equal(orderEventFor(line('O4', { item: 'Orphan', delivery_date: '2026-12-15' }, '')), null, 'no job, no event');
  // The calendar reads it as a delivery for that job (calendarJobs.js).
  assert.match('J000123 · Delivery needed by · Hinges', /deliver/i);
});

test('plan: create, move, retitle, remove, and a changed calendar moves every event', () => {
  const wanted = [
    { orderId: 'O1', date: '2026-12-15', title: 'J000123 · Delivery · Larder doors' },
    { orderId: 'O2', date: '2026-12-11', title: 'J000123 · Delivery · Hinges' },
    { orderId: 'O3', date: '2026-12-12', title: 'J000123 · Delivery · Paint v2' },
    { orderId: 'O5', date: '2026-12-20', title: 'J000123 · Delivery · Worktop' }
  ];
  const existing = [
    { order_id: 'O1', event_id: 'E1', calendar_id: 'CAL', event_date: '2026-12-15', title: 'J000123 · Delivery · Larder doors' },
    { order_id: 'O2', event_id: 'E2', calendar_id: 'CAL', event_date: '2026-12-10', title: 'J000123 · Delivery · Hinges' },
    { order_id: 'O3', event_id: 'E3', calendar_id: 'CAL', event_date: '2026-12-12', title: 'J000123 · Delivery · Paint' },
    { order_id: 'O4', event_id: 'E4', calendar_id: 'CAL', event_date: '2026-12-13', title: 'J000123 · Delivery · Gone' }
  ];
  const p = planOrderEvents(wanted, existing, 'CAL');
  assert.deepEqual(p.create.map((w) => w.orderId), ['O5']);
  assert.deepEqual(p.update.map((w) => [w.orderId, w.eventId]), [['O2', 'E2'], ['O3', 'E3']]);
  assert.deepEqual(p.remove.map((h) => h.event_id), ['E4']);

  // One save looks at that line only.
  const one = planOrderEvents(wanted, existing, 'CAL', { orderIds: ['O2'] });
  assert.deepEqual([one.create.length, one.update.length, one.remove.length], [0, 1, 0]);
  // Deleted line (no longer wanted) → its event goes.
  assert.deepEqual(planOrderEvents([], existing, 'CAL', { orderIds: ['O4'] }).remove.map((h) => h.event_id), ['E4']);

  // Another calendar picked: everything moves over.
  const moved = planOrderEvents(wanted, existing, 'NEW');
  assert.equal(moved.remove.length, 4);
  assert.equal(moved.create.length, 4);
  // Cleared: everything comes off, nothing is made.
  const cleared = planOrderEvents(wanted, existing, null);
  assert.deepEqual([cleared.create.length, cleared.update.length, cleared.remove.length], [0, 0, 4]);
});

test('an all-day event is the whole local day, across the clock change', () => {
  assert.deepEqual(dayBounds('2026-12-15', 'Europe/London'), { startTime: '2026-12-15T00:00:00.000Z', endTime: '2026-12-16T00:00:00.000Z' });
  assert.deepEqual(dayBounds('2026-06-15', 'Europe/London'), { startTime: '2026-06-14T23:00:00.000Z', endTime: '2026-06-15T23:00:00.000Z' });
  assert.deepEqual(dayBounds('2026-10-25', 'Europe/London'), { startTime: '2026-10-24T23:00:00.000Z', endTime: '2026-10-26T00:00:00.000Z' });
});

test('wiring: blocked slots (no customer, no workflows), every order save, the CRM sync and Set up', () => {
  const svc = read('../opsOrderCalendar.js');
  assert.match(svc, /url: '\/calendars\/events\/block-slots'/);
  assert.doesNotMatch(svc, /events\/appointments/);
  assert.match(svc, /url: `\/calendars\/events\/\$\{enc\(eventId\)\}`/);
  const route = read('../../routes/operations.js');
  assert.equal((route.match(/if \((row\.)?kind === 'order'\) syncOrderCalendar\(req\.locationId, \{ orderIds: \[row\.record_id\] \}\)/g) || []).length, 3, 'add, edit, delete');
  assert.match(route, /syncOrderCalendar\(req\.locationId\);\n    res\.json\(\{ job: job\.number, results/);
  assert.match(route, /operationsRouter\.put\('\/orders-calendar'/);
  const sync = read('../opsSync.js');
  assert.match(sync, /stats\.ordersCalendar = await syncOrderCalendar\(locationId\)/);
  assert.match(sync, /if \(kind === 'order'\) syncOrderCalendar\(locationId, \{ orderIds: \[recordId\] \}\)/);
  assert.match(read('../../../migrations/156_ops_orders_calendar.sql'), /CREATE TABLE IF NOT EXISTS ops_order_events/);
});

// Ticket, 9 Dec: the job chat called a one-day delivery on 18 Dec
// "18–19 Dec", reading the all-day end (00:00 on the 19th) as a day.
test('an all-day booking is its days, last day included', async () => {
  const { allDayDays } = await import('../opsOrderEvents.js');
  assert.deepEqual(allDayDays('2026-12-18T00:00:00Z', '2026-12-19T00:00:00Z'), { allDay: true, firstDay: '2026-12-18', lastDay: '2026-12-18' });
  assert.deepEqual(allDayDays(new Date('2026-12-21T00:00:00Z'), new Date('2026-12-24T00:00:00Z')), { allDay: true, firstDay: '2026-12-21', lastDay: '2026-12-23' });
  // Summer time: midnight in London is 23:00 UTC.
  assert.deepEqual(allDayDays('2027-06-09T23:00:00Z', '2027-06-10T23:00:00Z'), { allDay: true, firstDay: '2027-06-10', lastDay: '2027-06-10' });
  // GHL's 23:59 end of day.
  assert.deepEqual(allDayDays('2026-12-18T00:00:00Z', '2026-12-18T23:59:00Z'), { allDay: true, firstDay: '2026-12-18', lastDay: '2026-12-18' });
  assert.equal(allDayDays('2026-12-18T09:00:00Z', '2026-12-18T11:00:00Z'), null);
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  assert.equal((src.match(/\.\.\.bookingTimes\(/g) || []).length, 2);
  assert.match(src, /deliveryDate: o\.facts\?\.delivery_date/);
});

// Ticket, 9 Dec: "J000008 · Delivery · TEST – hinge set" dragged in the
// Orders calendar from 18 to 21 Dec (and turned into 00:00–00:30) stayed
// there; the hub only wrote events when a line changed.
test('an event moved or removed in the calendar is put back on its line\'s date', async () => {
  const { driftedOrders, planOrderEvents, dayBounds } = await import('../opsOrderEvents.js');
  const existing = [
    { order_id: 'o1', event_id: 'e1', calendar_id: 'cal', event_date: '2026-12-18', title: 'J000008 · Delivery · TEST – hinge set' },
    { order_id: 'o2', event_id: 'e2', calendar_id: 'cal', event_date: '2026-12-22', title: 'J000008 · Delivery · Doors' },
    { order_id: 'o3', event_id: 'e3', calendar_id: 'cal', event_date: '2026-12-23', title: 'R-J000008-02 · Delivery · Part' }
  ];
  const live = [
    { id: 'e1', startTime: '2026-12-21T00:00:00Z', endTime: '2026-12-21T00:30:00Z' }, // moved
    { id: 'e2', ...dayBounds('2026-12-22') } // as we left it
    // e3 removed
  ];
  const drifted = driftedOrders(existing, live, 'cal');
  assert.deepEqual([...drifted].sort(), ['o1', 'o3']);
  const wanted = existing.map((h) => ({ orderId: h.order_id, date: h.event_date, title: h.title }));
  const plan = planOrderEvents(wanted, existing, 'cal', { force: drifted });
  assert.deepEqual(plan.update.map((u) => u.orderId).sort(), ['o1', 'o3']);
  assert.equal(plan.create.length + plan.remove.length, 0);
  // Nothing moved: nothing to do.
  assert.equal(driftedOrders(existing.slice(1, 2), live, 'cal').size, 0);
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../opsOrderCalendar.js', import.meta.url), 'utf8');
  assert.match(src, /'\*\/5 \* \* \* \*'/);
  assert.match(src, /await syncOrderCalendar\(loc, \{ verify: true \}\)/);
  const index = readFileSync(new URL('../../index.js', import.meta.url), 'utf8');
  assert.match(index, /startOrderCalendarCheck\(\);/);
});
