// The audit log records every change made through Deal Hub, with who made it.
//
// Why it exists: on 30 Nov 2026 ~26 deals were deleted and 26 reassigned
// through Deal Hub, and nothing could say by whom (see migration 150).
// These run the real middleware inside a real Express app.

import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';

process.env.DATABASE_URL ||= 'postgres://test@127.0.0.1:1/none';
const express = (await import('express')).default;
const { auditMiddleware, sanitiseBody, actionFor, describe: describeReq } = await import('../auditLog.js');

function app({ write }) {
  const a = express();
  a.use('/api', auditMiddleware({ write }));
  const deals = express.Router();
  // Stands in for requireSession: the verified session on the request.
  deals.use((req, res, next) => {
    if (req.headers.authorization !== 'Bearer ok') return res.status(401).json({ error: 'no' });
    req.session = { locationId: 'LOC1', userId: 'u-ella' };
    req.locationId = 'LOC1';
    next();
  });
  deals.get('/:id', (req, res) => res.json({ id: req.params.id }));
  deals.patch('/:id', (req, res) => res.json({ ok: true }));
  deals.put('/:id/status', (req, res) => res.status(422).json({ error: 'Say why' }));
  deals.delete('/:id', (req, res) => res.json({ ok: true, id: req.params.id }));
  deals.post('/', (req, res) => res.status(201).json({ opportunity: { id: 'NEW1' } }));
  a.use('/api/deals', express.json(), deals);
  return a;
}

async function call(server, method, path, body, auth = 'Bearer ok') {
  const { port } = server.address();
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { 'content-type': 'application/json', authorization: auth },
    body: body ? JSON.stringify(body) : undefined
  });
  return r.status;
}

async function withServer(write, fn) {
  const server = http.createServer(app({ write }));
  await new Promise((r) => server.listen(0, r));
  try { await fn(server); } finally { server.close(); }
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test('a deal owner change is recorded with the signed-in user and what was sent', async () => {
  const rows = [];
  await withServer((r) => rows.push(r), async (s) => {
    assert.equal(await call(s, 'PATCH', '/api/deals/D1?x=1', { assignedTo: 'u-brad' }), 200);
    await settle();
  });
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.locationId, 'LOC1');
  assert.equal(r.userId, 'u-ella');
  assert.equal(r.method, 'PATCH');
  assert.equal(r.path, '/api/deals/D1');
  assert.equal(r.route, '/api/deals/:id');
  assert.equal(r.entityType, 'deal');
  assert.equal(r.entityId, 'D1');
  assert.equal(r.action, 'deal.update');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { assignedTo: 'u-brad' });
});

test('deletes, creates (id from the reply) and refused changes are all recorded', async () => {
  const rows = [];
  await withServer((r) => rows.push(r), async (s) => {
    await call(s, 'DELETE', '/api/deals/D9');
    await call(s, 'POST', '/api/deals', { name: 'New job', contactId: 'C1' });
    await call(s, 'PUT', '/api/deals/D2/status', { status: 'lost' });
    await settle();
  });
  const byAction = Object.fromEntries(rows.map((r) => [r.action, r]));
  assert.equal(byAction['deal.delete'].entityId, 'D9');
  assert.equal(byAction['deal.create'].entityId, 'NEW1');
  assert.equal(byAction['deal.status'].status, 422);
  assert.equal(byAction['deal.status'].entityId, 'D2');
});

test('reads and unsigned requests are not recorded', async () => {
  const rows = [];
  await withServer((r) => rows.push(r), async (s) => {
    await call(s, 'GET', '/api/deals/D1');
    await call(s, 'PATCH', '/api/deals/D1', { x: 1 }, 'Bearer nope');
    await settle();
  });
  assert.equal(rows.length, 0);
});

test('a failed write never affects the request', async () => {
  await withServer(() => { throw new Error('db down'); }, async (s) => {
    assert.equal(await call(s, 'PATCH', '/api/deals/D1', { assignedTo: 'x' }), 200);
    await settle();
  });
});

test('secrets are removed and long text is cut', () => {
  const out = sanitiseBody({
    password: 'hunter2', apiKey: 'k', nested: { accessToken: 't', authorization: 'Bearer x' },
    note: 'x'.repeat(1000), list: Array.from({ length: 40 }, (_, i) => i)
  });
  assert.equal(out.password, '[removed]');
  assert.equal(out.apiKey, '[removed]');
  assert.equal(out.nested.accessToken, '[removed]');
  assert.equal(out.nested.authorization, '[removed]');
  assert.ok(out.note.length < 400 && out.note.includes('1000 chars'));
  assert.equal(out.list.length, 26);
});

test('action names', () => {
  assert.equal(actionFor('PATCH', 'deal', '/api/deals/:id'), 'deal.update');
  assert.equal(actionFor('DELETE', 'deal', '/api/deals/:id'), 'deal.delete');
  assert.equal(actionFor('POST', 'deal', '/api/deals/'), 'deal.create');
  assert.equal(actionFor('PUT', 'deal', '/api/deals/:id/status'), 'deal.status');
  assert.equal(actionFor('POST', 'deal', '/api/deals/:id/followers'), 'deal.followers');
  assert.equal(describeReq({ method: 'POST', originalUrl: '/api/tasks', baseUrl: '/api' }).entityType, 'task');
});

test('a route can say what it changed, and the changes it made by itself get rows of their own', async () => {
  const { auditTrail, noteAudit, describeAudit } = await import('../auditLog.js');
  const rows = [];
  const a = express();
  a.use('/api', auditMiddleware({ write: (r) => rows.push(r) }));
  const ops = express.Router();
  ops.use((req, res, next) => { req.session = { locationId: 'LOC1', userId: 'u-kate' }; req.locationId = 'LOC1'; next(); });
  ops.use(auditTrail());
  ops.put('/jobs/:id/stage', async (req, res) => {
    await new Promise((r) => setTimeout(r, 5)); // across an await, as the real route
    noteAudit({ entityType: 'ops_task', entityId: 'T1', action: 'ops_task.auto_close', detail: { job: 'J000003' } });
    describeAudit(res, { entityType: 'project', entityId: req.params.id, action: 'project.stage', detail: { from: 'production', to: 'ordering_booking' } });
    res.json({ ok: true });
  });
  ops.patch('/children/:childId', (req, res) => {
    noteAudit({ entityType: 'ops_task', entityId: 'T2', action: 'ops_task.auto_close' });
    describeAudit(res, { entityType: 'ops_task', entityId: req.params.childId, action: 'ops_task.done' });
    res.status(502).json({ error: 'CRM refused' });
  });
  a.use('/api/ops', express.json(), ops);
  const server = http.createServer(a);
  await new Promise((r) => server.listen(0, r));
  try {
    assert.equal(await call(server, 'PUT', '/api/ops/jobs/P1/stage', { stage: 'Ordering & booking' }), 200);
    assert.equal(await call(server, 'PATCH', '/api/ops/children/T9', { done: true }), 502);
    await settle();
  } finally { server.close(); }
  const stage = rows.find((r) => r.action === 'project.stage')
  assert.equal(stage.entityId, 'P1'); assert.equal(stage.userId, 'u-kate')
  assert.deepEqual(stage.body, { sent: { stage: 'Ordering & booking' }, outcome: { from: 'production', to: 'ordering_booking' } })
  const auto = rows.find((r) => r.action === 'ops_task.auto_close' && r.entityId === 'T1')
  assert.equal(auto.userId, 'u-kate'); assert.equal(auto.body.by, 'project.stage'); assert.equal(auto.path, '/api/ops/jobs/P1/stage')
  // A refused request is recorded as refused, and what it would have done by itself is not.
  assert.equal(rows.find((r) => r.action === 'ops_task.done').status, 502)
  assert.equal(rows.some((r) => r.entityId === 'T2'), false)
});

test('every row says which hub it came from: operations or deal_hub', async () => {
  const { hubOf } = await import('../auditLog.js');
  assert.equal(hubOf({ path: '/api/ops/jobs/P1/stage', entityType: 'project' }), 'operations');
  assert.equal(hubOf({ path: '/api/ops/sync', entityType: 'ops' }), 'operations');
  // Follow-on rows share their request's path; the record type alone also says it.
  assert.equal(hubOf({ path: null, entityType: 'ops_task' }), 'operations');
  assert.equal(hubOf({ path: 'feature/operations', entityType: 'feature', entityId: 'operations' }), 'operations');
  assert.equal(hubOf({ path: '/api/deals/D1', entityType: 'deal' }), 'deal_hub');
  assert.equal(hubOf({ path: '/api/tasks', entityType: 'task' }), 'deal_hub');
  assert.equal(hubOf({ path: '/api/notes/N1', entityType: 'note' }), 'deal_hub');
});
