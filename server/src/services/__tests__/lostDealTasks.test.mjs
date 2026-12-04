// A deal marked Lost leaves its follow-ups open.
//
// WHAT HAPPENED. BGD, Dec 2026: Peter marked "David - Guild Court" Lost, but
// its "Follow up" task stayed open (in GHL a task belongs to the contact,
// not the deal) and went overdue on 3 Dec for a client no longer active.
//
// Pinned here: only the moment a deal BECOMES Lost counts, only on the
// webhook, only that deal's tasks, only where the sub-account switched it on.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

process.env.DATABASE_URL ||= 'postgres://stub/stub';
process.env.GHL_CLIENT_ID ||= 'stub';
process.env.GHL_CLIENT_SECRET ||= 'stub';
process.env.GHL_REDIRECT_URI ||= 'https://stub.example/cb';
process.env.SESSION_JWT_SECRET ||= 'stub-secret-value-long-enough';

const { becameLost, completeTasksOfLostDeal, OPEN_TASKS_SQL, MAX_TASKS_PER_DEAL, FEATURE } =
  await import('../lostDealTasks.js');
const { FEATURES, featureAllows, effectiveRow } = await import('../locationFeatures.js');

const here = dirname(fileURLToPath(import.meta.url));
const writer = readFileSync(join(here, '..', 'stageHistoryWriter.js'), 'utf8');
const webhooks = readFileSync(join(here, '..', '..', 'routes', 'webhooks.js'), 'utf8');
const sync = readFileSync(join(here, '..', 'opportunitiesSync.js'), 'utf8');
const backfill = readFileSync(join(here, '..', '..', 'scripts', 'backfillOpportunities.js'), 'utf8');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('  ok  ' + name); };

const install = { location_id: 'LOC1' };
const task = (id, extra = {}) => ({ task_id: id, contact_id: 'C1', title: `Follow up ${id}`, ...extra });
const fakes = (over = {}) => {
  const calls = { completed: [], audit: [] };
  const deps = {
    isOn: async () => true,
    findOpenTasks: async () => [task('T1'), task('T2')],
    complete: async (_i, tk) => { calls.completed.push(tk.task_id); },
    audit: async (row) => { calls.audit.push(row); },
    ...over
  };
  return { deps, calls };
};

console.log('when a deal counts as just Lost');

await t('open → lost, and won → lost, count', () => {
  assert.equal(becameLost('open', 'lost'), true);
  assert.equal(becameLost('won', 'lost'), true);
  assert.equal(becameLost('abandoned', 'lost'), true);
});

await t('already lost does not count again (a later edit to a Lost deal)', () => {
  assert.equal(becameLost('lost', 'lost'), false);
});

await t('a deal we had never seen does not count (no prior row)', () => {
  assert.equal(becameLost(null, 'lost'), false);
  assert.equal(becameLost(undefined, 'lost'), false);
});

await t('anything other than lost does not count', () => {
  assert.equal(becameLost('open', 'won'), false);
  assert.equal(becameLost('open', 'abandoned'), false);
  assert.equal(becameLost('lost', 'open'), false);
});

console.log('completing the tasks');

await t('completes each open task once and logs each as Closed automatically', async () => {
  const { deps, calls } = fakes();
  const out = await completeTasksOfLostDeal(install, { opportunityId: 'D1', dealName: 'David - Guild Court' }, deps);
  assert.deepEqual(out, { completed: 2, failed: 0, skipped: null });
  assert.deepEqual(calls.completed, ['T1', 'T2']);
  assert.equal(calls.audit.length, 2);
  const row = calls.audit[0];
  assert.equal(row.action, 'task.auto_close');
  assert.equal(row.entityType, 'task');
  assert.equal(row.entityId, 'T1');
  assert.equal(row.userId, null);
  assert.equal(row.status, 200);
  assert.equal(row.body.deal, 'David - Guild Court');
  assert.equal(row.body.why, 'Deal marked Lost');
  assert.ok(!row.path.startsWith('/api/ops/'), 'lands in the Deal Hub audit log');
});

await t('switched off for the sub-account: touches nothing', async () => {
  const { deps, calls } = fakes({ isOn: async () => false, findOpenTasks: async () => { throw new Error('must not read'); } });
  const out = await completeTasksOfLostDeal(install, { opportunityId: 'D1' }, deps);
  assert.equal(out.skipped, 'switched off');
  assert.deepEqual(calls.completed, []);
  assert.deepEqual(calls.audit, []);
});

await t('one task GHL refuses does not stop the rest; the refusal is logged as refused', async () => {
  const { deps, calls } = fakes({
    complete: async (_i, tk) => { if (tk.task_id === 'T1') { const e = new Error('no'); e.status = 422; throw e; } calls.completed.push(tk.task_id); }
  });
  const out = await completeTasksOfLostDeal(install, { opportunityId: 'D1' }, deps);
  assert.deepEqual(out, { completed: 1, failed: 1, skipped: null });
  assert.deepEqual(calls.completed, ['T2']);
  assert.equal(calls.audit[0].status, 422);
  assert.equal(calls.audit[1].status, 200);
});

await t('more open tasks than a follow-up list: leaves them all alone', async () => {
  const many = Array.from({ length: MAX_TASKS_PER_DEAL + 1 }, (_, i) => task(`T${i}`));
  const { deps, calls } = fakes({ findOpenTasks: async () => many });
  const out = await completeTasksOfLostDeal(install, { opportunityId: 'D1' }, deps);
  assert.equal(out.skipped, 'too many tasks');
  assert.deepEqual(calls.completed, []);
});

await t('never throws, even when the database read fails', async () => {
  const { deps } = fakes({ findOpenTasks: async () => { throw new Error('db down'); } });
  const out = await completeTasksOfLostDeal(install, { opportunityId: 'D1' }, deps);
  assert.equal(out.skipped, 'error');
});

console.log('which tasks are the deal\'s');

await t('only open, not-deleted tasks linked to this deal — never the whole contact', () => {
  assert.match(OPEN_TASKS_SQL, /t\.status = 'open'/);
  assert.match(OPEN_TASKS_SQL, /t\.deleted_at IS NULL/);
  assert.match(OPEN_TASKS_SQL, /t\.opportunity_id = \$2/);
  assert.match(OPEN_TASKS_SQL, /tr\.opportunity_id = \$2/);
  assert.doesNotMatch(OPEN_TASKS_SQL, /contact_id = \$/);
});

await t('a task also linked to another deal that is still open is left alone', () => {
  assert.match(OPEN_TASKS_SQL, /NOT EXISTS \(\s*SELECT 1 FROM opportunities o/);
  assert.match(OPEN_TASKS_SQL, /o\.status = 'open'/);
});

console.log('where it runs');

await t('the webhook route asks for it', () => {
  assert.match(webhooks, /handleOpportunityEvent\(install, eventType, event, \{ closeTasksOnLost: true \}\)/);
});

await t('so does Deal Hub\'s own write-through (its copy turns Lost before the webhook comes)', () => {
  const wt = readFileSync(join(here, '..', 'dealWriteThrough.js'), 'utf8');
  assert.match(wt, /\{ writeThrough: true, closeTasksOnLost: true \}/);
});

await t('the nightly sync and the backfill do not (they replay old changes)', () => {
  assert.doesNotMatch(sync, /closeTasksOnLost/);
  assert.doesNotMatch(backfill, /closeTasksOnLost/);
  assert.match(writer, /closeTasksOnLost = false/);
});

await t('the prior status is read under the per-deal lock, before the row is overwritten', () => {
  const lock = writer.indexOf('pg_advisory_xact_lock');
  const prior = writer.indexOf('SELECT status FROM opportunities WHERE location_id = $1 AND opportunity_id = $2');
  const upsert = writer.indexOf('await upsertOpportunity(client, locationId, opp, {', lock);
  assert.ok(lock > 0 && prior > lock && upsert > prior);
});

console.log('the switch');

await t('lost_tasks is ON in a sub-account with no row (every one, and any installed later)', () => {
  assert.equal(FEATURE, 'lost_tasks');
  assert.ok(FEATURES.includes('lost_tasks'));
  assert.equal(featureAllows(effectiveRow('lost_tasks', null), null), true);
  assert.equal(featureAllows(effectiveRow('lost_tasks', undefined), 'anyUser'), true);
});

await t('--off for one sub-account still switches it off there', () => {
  assert.equal(featureAllows(effectiveRow('lost_tasks', { feature: 'lost_tasks', enabled: false, user_ids: [] }), null), false);
});

await t('the other features stay off without a row (operations, audit)', () => {
  assert.equal(featureAllows(effectiveRow('operations', null), 'u1'), false);
  assert.equal(featureAllows(effectiveRow('audit', null), 'u1'), false);
  assert.equal(featureAllows(null, null), false);
  assert.equal(featureAllows({ feature: 'lost_tasks', enabled: true, user_ids: [] }, null), true);
  assert.equal(featureAllows({ feature: 'lost_tasks', enabled: false, user_ids: [] }, null), false);
});

console.log(`\n${n} passed`);
