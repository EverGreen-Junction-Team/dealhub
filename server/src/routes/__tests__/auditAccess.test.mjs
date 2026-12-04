// The audit log page: only the people named for it can read it, and its
// filters (record type, what was done) mean what the page says.

import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.DATABASE_URL ||= 'postgres://test@127.0.0.1:1/none';
const { featureAllows, FEATURES } = await import('../../services/locationFeatures.js');
const { typeClause, kindClause, RECORD_TYPES } = await import('../audit.js');
const { resolveUsers } = await import('../../scripts/featureSet.js');

test('audit is for named people only: an empty list opens it to nobody', () => {
  assert.ok(FEATURES.includes('audit'));
  assert.equal(featureAllows({ feature: 'audit', enabled: true, user_ids: [] }, 'u1'), false);
  assert.equal(featureAllows({ feature: 'audit', enabled: true, user_ids: ['vara', 'james'] }, 'james'), true);
  assert.equal(featureAllows({ feature: 'audit', enabled: true, user_ids: ['vara', 'james'] }, 'ella'), false);
  assert.equal(featureAllows({ feature: 'audit', enabled: false, user_ids: ['vara'] }, 'vara'), false);
  // Operations keeps "empty = everyone".
  assert.equal(featureAllows({ feature: 'operations', enabled: true, user_ids: [] }, 'u1'), true);
});

test('the server refuses the audit API without the feature', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../audit.js', import.meta.url), 'utf8');
  const gate = src.indexOf("hasFeature(req.locationId, 'audit'");
  const handler = src.indexOf("auditRouter.get('/'");
  assert.ok(gate > 0 && gate < handler, 'the feature check runs before the list');
  assert.match(src, /reason: 'audit_disabled'/);
});

test('type filters: each record type, the Operations hub, and everything else', () => {
  assert.deepEqual(RECORD_TYPES, ['deal', 'contact', 'task', 'note', 'business', 'appointment']);
  assert.match(typeClause('deal'), /a\.entity_type = 'deal'/);
  // An Operations hub task is not a Deal Hub task.
  assert.match(typeClause('task'), /= 'deal_hub'/);
  assert.match(typeClause('operations'), /= 'operations'/);
  assert.match(typeClause('other'), /NOT IN \('deal', 'contact', 'task', 'note', 'business', 'appointment'\)/);
  assert.equal(typeClause("deal' OR 1=1 --"), null, 'unknown values never reach SQL');
  // One Operations record type, under the hub.
  assert.match(typeClause('ops:project'), /a\.entity_type = 'project' AND [\s\S]*= 'operations'/);
  assert.match(typeClause('ops:ops_task'), /a\.entity_type = 'ops_task'/);
  assert.match(typeClause('ops:other'), /NOT IN \('project', 'remedial', 'ops_task', 'ops_note', 'order_line', 'time_entry'\) AND [\s\S]*= 'operations'/);
  assert.equal(typeClause('ops:deal'), null, 'only the hub\'s own types');
  assert.equal(typeClause("ops:project' OR 1=1 --"), null);
});

test('action filters: created, changed, deleted, refused', () => {
  assert.match(kindClause('create'), /LIKE '%\.create'/);
  assert.match(kindClause('delete'), /LIKE '%\.delete'/);
  assert.match(kindClause('update'), /NOT LIKE '%\.create' AND a\.action NOT LIKE '%\.delete'/);
  assert.equal(kindClause('refused'), '(a.status >= 400)');
  for (const k of ['create', 'update', 'delete']) assert.match(kindClause(k), /a\.status < 400/);
  assert.equal(kindClause('drop table'), null);
});

test('the switch takes ids, emails or full names, and refuses a guess', () => {
  const users = [
    { user_id: 'U1', name: 'Vara Prasad', email: 'vara@x.com' },
    { user_id: 'U2', name: 'James Smith', email: 'james@x.com' },
    { user_id: 'U3', name: 'James Smith', email: 'james.s@x.com' },
    { user_id: 'U4', name: 'Ella Clayden', email: 'ella@x.com' }
  ];
  assert.deepEqual(resolveUsers(['U1', ' ELLA@x.com '], users), { ids: ['U1', 'U4'], problems: [], warnings: [] });
  assert.deepEqual(resolveUsers(['vara prasad', 'james@x.com'], users).ids, ['U1', 'U2']);
  const twoJames = resolveUsers(['James Smith'], users);
  assert.equal(twoJames.ids.length, 0);
  assert.match(twoJames.problems[0], /matches 2 people/);
  assert.match(resolveUsers(['nobody'], users).problems[0], /matches nobody/);
  // The same person listed in two sub-accounts is one person.
  const twoSubAccounts = [...users, { user_id: 'U1', name: 'Vara Prasad', email: 'vara@x.com' }];
  assert.deepEqual(resolveUsers(['vara@x.com'], twoSubAccounts), { ids: ['U1'], problems: [], warnings: [] });
  // An agency user is in no sub-account's list: their GHL id is taken as
  // given, with a note — an email or name for nobody is still refused.
  const agency = resolveUsers(['h07KvFvGuKUVRExims8y', 'james@x.com'], users);
  assert.deepEqual(agency.ids, ['h07KvFvGuKUVRExims8y', 'U2']);
  assert.equal(agency.problems.length, 0);
  assert.match(agency.warnings[0], /agency user/);
  assert.match(resolveUsers(['vara@agency.com'], users).problems[0], /matches nobody/);
});

test('a user not in this sub-account still gets a name', async () => {
  const { namesFor } = await import('../audit.js');
  const install = { location_id: 'LOC1' };
  const lookup = async (_inst, id) => ({ u1: 'James Stevens', u2: 'u2' })[id] ?? null;
  const names = await namesFor('LOC1', ['u1', 'u2', 'u3'], { install, lookup });
  // u2's "name" is its own id and u3 has none: both stay as ids.
  assert.deepEqual([...names], [['u1', 'James Stevens']]);
  // A failing lookup never breaks the page.
  const broken = await namesFor('LOC1', ['u1'], { install, lookup: async () => { throw new Error('down'); } });
  assert.equal(broken.size, 0);
});

test('the people inside a row are found by their keys, not every id', async () => {
  const { userIdsIn } = await import('../audit.js');
  const body = {
    to: { enabled: true, userIds: ['H7VOmtm31IkdEUUu3HqP', 'h07KvFvGuKUVRExims8y'] },
    from: { enabled: true, userIds: ['H7VOmtm31IkdEUUu3HqP'] },
    sent: { assignedTo: 'gk3fa7VztAC2KvRaXk7I', contactId: 'abcdefghijklmnopqrst' }
  };
  assert.deepEqual(userIdsIn(body), ['H7VOmtm31IkdEUUu3HqP', 'h07KvFvGuKUVRExims8y', 'gk3fa7VztAC2KvRaXk7I']);
  assert.deepEqual(userIdsIn(null), []);
});
