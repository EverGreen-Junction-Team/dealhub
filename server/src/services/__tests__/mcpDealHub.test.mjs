// The EGJ MCP on the Deal Hub's own routes (routes/mcpCaller.js), and linking a
// booking to a job by its title (services/bookingTitle.js).
//
//   node --test src/services/__tests__/mcpDealHub.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://nobody@127.0.0.1:1/none';
process.env.INTERNAL_API_KEY = 'k-mcp-test';
process.env.SESSION_JWT_SECRET = process.env.SESSION_JWT_SECRET || 'mcp-test-secret';

const { sessionOrMcp, internalCaller } = await import('../../routes/mcpCaller.js');
const { relinkTitle, visitName, BOOKABLE_VISITS } = await import('../bookingTitle.js');
const { JOB_NUMBER_RE } = await import('../../routes/operations.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFile(path.join(here, '../..', p), 'utf8');

function run(headers) {
  const req = { headers, get: (h) => headers[h.toLowerCase()], originalUrl: '/api/ops/jobs', ip: '127.0.0.1' };
  const out = { status: 200, body: null, next: false };
  const res = { status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; } };
  sessionOrMcp(req, res, () => { out.next = true; });
  return { req, out };
}

test('the MCP is let in with the internal key, as the user it names', () => {
  const { req, out } = run({ 'x-internal-key': 'k-mcp-test', 'x-location-id': 'BflM58kgEx0JTTxpU7Tj', 'x-user-id': 'user12345' });
  assert.equal(out.next, true);
  assert.deepEqual(req.session, { locationId: 'BflM58kgEx0JTTxpU7Tj', userId: 'user12345', via: 'egj-mcp' });
  assert.equal(req.locationId, 'BflM58kgEx0JTTxpU7Tj');
  assert.equal(req.viaMcp, true);
});

test('a wrong key, or no user, is refused; no key at all needs a dashboard session', () => {
  assert.equal(run({ 'x-internal-key': 'nope', 'x-location-id': 'BflM58kgEx0JTTxpU7Tj', 'x-user-id': 'user12345' }).out.status, 401);
  const noUser = run({ 'x-internal-key': 'k-mcp-test', 'x-location-id': 'BflM58kgEx0JTTxpU7Tj' }).out;
  assert.equal(noUser.status, 400);
  assert.match(noUser.body.error, /X-User-Id/);
  const plain = run({}).out;
  assert.equal(plain.status, 401);
  assert.equal(plain.body.code, 'NO_TOKEN');
  assert.match(internalCaller({}).error, /X-Location-Id/);
});

test('the Operations hub, bookings and deals take the MCP; Support Hub still does', async () => {
  for (const [file, router] of [['routes/operations.js', 'operationsRouter'], ['routes/appointments.js', 'appointmentsRouter'], ['routes/deals.js', 'dealsRouter']]) {
    const src = await read(file);
    assert.match(src, new RegExp(`${router}\\.use\\(sessionOrMcp\\);`), file);
    assert.doesNotMatch(src, new RegExp(`${router}\\.use\\(requireSession\\)`), file);
  }
  const support = await import('../../routes/support.js');
  assert.equal(support.internalCaller, internalCaller);
});

test('a job can be named by its number', async () => {
  for (const n of ['J000123', 'j000123', 'R-J000123-01', 'r-j000123-1']) assert.ok(JOB_NUMBER_RE.test(n), n);
  for (const n of ['abc123', 'J12', '7Hq9xRecordId', 'J000123 extra']) assert.ok(!JOB_NUMBER_RE.test(n), n);
  const src = await read('routes/operations.js');
  assert.match(src, /operationsRouter\.param\('id'/);
  assert.match(src, /JOB_NUMBER_RE\.test\(String\(id \|\| ''\)\) \? \(await client\.query\(/);
});

test('linking a booking to a job writes the number into its title', () => {
  const all = ['J000009', 'R-J000002-01', 'J000002'];
  assert.equal(relinkTitle('John Major', 'J000009', '1st fix', all), 'J000009 · 1st fix · John Major');
  assert.equal(relinkTitle('J000002 · 2nd fix', 'J000009', '2nd fix', all), 'J000009 · 2nd fix');
  assert.equal(relinkTitle('John Major', 'R-J000002-01', 'Fitter visit', all), 'R-J000002-01 · Fitter visit · John Major');
  assert.equal(relinkTitle('R-J000002-01 · Fitter visit', null, null, all), 'Fitter visit');
  assert.equal(relinkTitle('', 'J000009', null, all), 'J000009');
  assert.equal(visitName('1ST FIX'), '1st fix');
  assert.equal(visitName('Lunch'), null);
  assert.ok(BOOKABLE_VISITS.includes('Fitter visit'));
});

test('the dashboard and the server offer the same visits', async () => {
  const dash = await fs.readFile(path.join(here, '../../../../dashboard/src/pages/calendar/calendarJobs.js'), 'utf8');
  const m = dash.match(/export const BOOKABLE_VISITS = (\[[^\]]+\])/);
  assert.deepEqual(JSON.parse(m[1].replace(/'/g, '"')), BOOKABLE_VISITS);
});

test('PUT /api/appointments/:id/job renames through the same save as PATCH', async () => {
  const src = await read('routes/appointments.js');
  assert.match(src, /appointmentsRouter\.put\('\/:id\/job'/);
  assert.match(src, /req\.body = \{ title, ignoreAvailability: true \};[\s\S]{0,200}return patchAppointment\(req, res, next\);/);
  assert.match(src, /appointmentsRouter\.patch\('\/:id', patchAppointment\);/);
  assert.ok(src.indexOf("appointmentsRouter.put('/:id/job'") < src.indexOf("appointmentsRouter.patch('/:id'"));
});
