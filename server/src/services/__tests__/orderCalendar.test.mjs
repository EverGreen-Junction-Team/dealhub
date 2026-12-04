import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Order dates in the "Orders" Google calendar (Blakes, 5 Dec 2026).
// These modules reach config on import, so set what it needs first.
process.env.DATABASE_URL ||= 'postgres://localhost/unused';
process.env.SESSION_JWT_SECRET ||= 'test-secret';
const { orderDate, orderEvent, eventBody, fingerprint, planSync, BACKFILL_DAYS } = await import('../orderCalendar.js');
const { SCOPES, signState, verifyState, emailFromIdToken, authUrl } = await import('../googleCalendar.js');

const schema = {
  fields: [
    { key: 'order_status', options: [
      { key: 'to_be_ordered', label: 'To be ordered' },
      { key: 'ordered_not_confirmed', label: 'Ordered, not confirmed' },
      { key: 'confirmed', label: 'Confirmed' },
      { key: 'delivered', label: 'Delivered' }
    ] },
    { key: 'deliver_to', options: [{ key: 'site', label: 'Site' }] }
  ]
};
const order = (over = {}, props = {}) => ({
  record_id: 'rec1', parent_number: 'J000123', parent_kind: 'project', deleted_at: null,
  props: { item: 'Kitchen cooker', order_by_date: '2026-09-10', order_status: 'to_be_ordered', ...props }, ...over
});

test('the date is Order by, else Needed by, else none', () => {
  assert.equal(orderDate({ order_by_date: '2026-09-10', needed_by_date: '2026-09-20' }), '2026-09-10');
  assert.equal(orderDate({ needed_by_date: '2026-09-20' }), '2026-09-20');
  assert.equal(orderDate({}), null);
});

test('the client\'s example: "J000123 – Kitchen cooker" on 10 Sep', () => {
  const ev = orderEvent(order(), schema);
  assert.equal(ev.date, '2026-09-10');
  assert.equal(ev.summary, 'J000123 – Kitchen cooker');
  assert.match(ev.description, /Project J000123/);
  assert.match(ev.description, /Order by: 10 Sept? 2026/);
});

test('the title says when the item is ordered or delivered', () => {
  assert.equal(orderEvent(order({}, { order_status: 'ordered_not_confirmed' }), schema).summary, 'J000123 – Kitchen cooker (ordered)');
  assert.equal(orderEvent(order({}, { order_status: 'confirmed' }), schema).summary, 'J000123 – Kitchen cooker (ordered)');
  assert.equal(orderEvent(order({}, { order_status: 'delivered' }), schema).summary, 'J000123 – Kitchen cooker (delivered)');
});

test('a remedial\'s order uses the remedial reference', () => {
  const ev = orderEvent(order({ parent_number: 'R-J000123-01', parent_kind: 'remedial' }), schema);
  assert.equal(ev.summary, 'R-J000123-01 – Kitchen cooker');
  assert.match(ev.description, /Remedial R-J000123-01/);
});

test('no date or a deleted line: no event', () => {
  assert.equal(orderEvent(order({}, { order_by_date: null }), schema), null);
  assert.equal(orderEvent(order({ deleted_at: '2026-12-01' }), schema), null);
});

test('the event is all day, free, and tagged with its order line', () => {
  const b = eventBody(orderEvent(order(), schema), 'rec1');
  assert.deepEqual(b.start, { date: '2026-09-10' });
  assert.deepEqual(b.end, { date: '2026-09-11' });
  assert.equal(b.transparency, 'transparent');
  assert.equal(b.extendedProperties.private.opsRecordId, 'rec1');
});

test('the end date crosses a month end', () => {
  const b = eventBody(orderEvent(order({}, { order_by_date: '2026-09-30' }), schema), 'rec1');
  assert.deepEqual(b.end, { date: '2026-10-01' });
});

test('plan: create, leave alone, update, delete', () => {
  const cal = 'orders@group.calendar.google.com';
  const today = '2026-09-01';
  const ev = orderEvent(order(), schema);
  // New line with a date → create.
  assert.deepEqual(planSync({ orders: [order()], events: [], calendarId: cal, schema, today }).map((s) => s.action), ['create']);
  // Same as last sent → nothing.
  const sent = { record_id: 'rec1', calendar_id: cal, event_id: 'ev1', fingerprint: fingerprint(cal, ev) };
  assert.deepEqual(planSync({ orders: [order()], events: [sent], calendarId: cal, schema, today }), []);
  // Date moved → update.
  const moved = order({}, { order_by_date: '2026-09-12' });
  assert.deepEqual(planSync({ orders: [moved], events: [sent], calendarId: cal, schema, today }).map((s) => s.action), ['update']);
  // Date cleared, line deleted, or line gone from the copy → delete.
  assert.deepEqual(planSync({ orders: [order({}, { order_by_date: null })], events: [sent], calendarId: cal, schema, today }).map((s) => s.action), ['delete']);
  assert.deepEqual(planSync({ orders: [order({ deleted_at: 'x' })], events: [sent], calendarId: cal, schema, today }).map((s) => s.action), ['delete']);
  assert.deepEqual(planSync({ orders: [], events: [sent], calendarId: cal, schema, today }).map((s) => s.action), ['delete']);
});

test('plan: another calendar picked → the old event goes and a new one is made', () => {
  const ev = orderEvent(order(), schema);
  const sent = { record_id: 'rec1', calendar_id: 'old', event_id: 'ev1', fingerprint: fingerprint('old', ev) };
  assert.deepEqual(planSync({ orders: [order()], events: [sent], calendarId: 'new', schema, today: '2026-09-01' }).map((s) => s.action), ['delete', 'create']);
});

test(`plan: a first sync skips new events more than ${BACKFILL_DAYS} days old, but keeps updating old ones`, () => {
  const old = order({}, { order_by_date: '2026-01-02' });
  assert.deepEqual(planSync({ orders: [old], events: [], calendarId: 'c', schema, today: '2026-09-01' }), []);
  const sent = { record_id: 'rec1', calendar_id: 'c', event_id: 'ev1', fingerprint: 'stale' };
  assert.deepEqual(planSync({ orders: [old], events: [sent], calendarId: 'c', schema, today: '2026-09-01' }).map((s) => s.action), ['update']);
});

test('Google sign-in: narrow scopes, signed state, offline access', () => {
  assert.ok(SCOPES.includes('https://www.googleapis.com/auth/calendar.events.owned'));
  assert.ok(SCOPES.includes('https://www.googleapis.com/auth/calendar.calendarlist.readonly'));
  assert.ok(!SCOPES.includes('https://www.googleapis.com/auth/calendar'), 'never the whole calendar');
  const s = signState({ locationId: 'loc1', userId: 'u1' });
  assert.deepEqual(verifyState(s), { locationId: 'loc1', userId: 'u1' });
  assert.equal(verifyState(s.slice(0, -2) + 'xx'), null, 'a tampered state is refused');
  assert.equal(verifyState('nonsense'), null);
  const url = new URL(authUrl({ locationId: 'loc1', userId: 'u1' }));
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
});

test('the connected account\'s email is read from the id_token', () => {
  const payload = Buffer.from(JSON.stringify({ email: 'office@example.com' })).toString('base64url');
  assert.equal(emailFromIdToken(`h.${payload}.s`), 'office@example.com');
  assert.equal(emailFromIdToken('bad'), null);
});

test('every order change reaches the calendar sync', () => {
  const routes = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  const sync = readFileSync(new URL('../opsSync.js', import.meta.url), 'utf8');
  assert.ok((routes.match(/queueOrderCalendar\(/g) || []).length >= 4, 'create, update, delete and import');
  assert.ok((sync.match(/queueOrderCalendar\(/g) || []).length >= 4, 'webhook update/delete and the full sync');
  assert.match(routes, /not the main one/, 'the main calendar is refused');
});
