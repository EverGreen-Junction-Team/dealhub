// Support Hub (services/supportHub.js, routes/support.js, migration 153).
//
//   node --test src/services/__tests__/supportHub.test.mjs
//
// The pure half always runs. The database half runs only with
// SUPPORT_TEST_DATABASE_URL pointing at a THROWAWAY Postgres database: it
// creates the tables it needs there (users, location_features, then
// migration 153) and fills them with test rows. Never point it at a real one.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DB_URL = process.env.SUPPORT_TEST_DATABASE_URL || '';
process.env.DATABASE_URL = DB_URL || process.env.DATABASE_URL || 'postgres://nobody@127.0.0.1:1/none';
process.env.INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || 'k-support-test';
process.env.SESSION_JWT_SECRET = process.env.SESSION_JWT_SECRET || 'support-test-secret';

const hub = await import('../supportHub.js');
const { internalCaller, supportRouter } = await import('../../routes/support.js');
const { featureAllows, FEATURES, NAMED_USERS_ONLY, EVERYONE } = await import('../locationFeatures.js');
const { everyoneFor, describeUsers } = await import('../../scripts/featureSet.js');

// ── Pure ────────────────────────────────────────────────────────────────

test('ids: formatted, parsed case-insensitively, and checked against their prefix', () => {
  assert.equal(hub.formatId('REQ', 7), 'REQ7');
  assert.deepEqual(hub.parseId(' req7 '), { prefix: 'REQ', num: 7, id: 'REQ7' });
  assert.equal(hub.parseId('SYS3', 'REQ'), null);
  assert.equal(hub.parseId('REQ'), null);
  assert.equal(hub.requireId('sys0', 'SYS', 'systemId'), 'SYS0');
  assert.throws(() => hub.requireId('REQ1', 'SYS', 'systemId'), /systemId must look like SYS1/);
});

test('a request is active while any step is not Done, completed when all are', () => {
  assert.equal(hub.requestStatus([]), 'Active');
  assert.equal(hub.requestStatus([{ status: 'Done' }, { status: 'In progress' }]), 'Active');
  assert.equal(hub.requestStatus([{ status: 'Done' }, { status: 'Done' }]), 'Completed');
  // A request with no steps completes only when marked complete.
  assert.equal(hub.requestStatus([], new Date()), 'Completed');
  assert.equal(hub.requestStatus([{ status: 'In progress' }], new Date()), 'Active', 'an open step wins over the mark');
});

test('who may mark a request complete', () => {
  const ej = { side: 'ej', id: 'jamesEJ1' };
  const mich = { side: 'client', id: 'micheleU1' };
  const names = new Map([['hughU2', 'Hugh']]);
  assert.equal(hub.completeRefusal(ej, [{ side: 'Evergreen Junction' }]), null, 'Evergreen Junction always');
  assert.equal(hub.completeRefusal(mich, []), null, 'no open steps: anyone');
  assert.equal(hub.completeRefusal(mich, [{ side: 'Client', person_id: 'micheleU1' }]), null, 'only their own steps open');
  assert.match(hub.completeRefusal(mich, [{ side: 'Evergreen Junction' }, { side: 'Client', person_id: 'hughU2' }], names),
    /steps open for Evergreen Junction and Hugh/);
});

test('agency users are Evergreen Junction, everyone else the client', () => {
  assert.equal(hub.sideOf('agency'), 'ej');
  assert.equal(hub.sideOf('account'), 'client');
  assert.equal(hub.sideOf(null), 'client');
});

test('the Action line for a step names the person, or Evergreen Junction', () => {
  assert.equal(hub.stepActionText({ side: 'Client' }, 'Hugh', 'Done'), 'Hugh set to Done');
  assert.equal(hub.stepActionText({ side: 'Evergreen Junction' }, 'x', 'In progress'), 'Evergreen Junction set to In progress');
});

test('input checks: text, links, choices and tutorial lists', () => {
  assert.throws(() => hub.cleanText('  ', 'title'), /title is required/);
  assert.equal(hub.cleanText('', 'goal', { required: false }), null);
  assert.throws(() => hub.cleanText('x'.repeat(201), 'title', { max: 200 }), /too long/);
  assert.equal(hub.cleanLink('https://drive.google.com/x', 'link'), 'https://drive.google.com/x');
  assert.throws(() => hub.cleanLink('javascript:alert(1)', 'link'), /https/);
  assert.throws(() => hub.cleanLink('not a url', 'link'), /full web address/);
  assert.equal(hub.oneOf('in progress', hub.STEP_STATUSES, 'status'), 'In progress');
  assert.throws(() => hub.oneOf('Finished', hub.STEP_STATUSES, 'status'), /one of: Not started/);
  assert.deepEqual(hub.tutorialIds('tut1, TUT3 tut1'), ['TUT1', 'TUT3']);
  assert.throws(() => hub.tutorialIds(['REQ1']), /linkedTutorials must look like TUT1/);
});

test('an MCP call must name the sub-account and the user', () => {
  assert.match(internalCaller({}).error, /X-Location-Id/);
  assert.match(internalCaller({ 'x-location-id': 'BflM58kgEx0JTTxpU7Tj' }).error, /X-User-Id/);
  const who = internalCaller({
    'x-location-id': 'BflM58kgEx0JTTxpU7Tj', 'x-user-id': 'abcDEF123456',
    'x-user-name': encodeURIComponent('Zoë Smith'), 'x-user-type': 'agency'
  });
  assert.equal(who.userId, 'abcDEF123456');
  assert.equal(who.hints.name, 'Zoë Smith');
  assert.equal(who.hints.type, 'agency');
});

test('support is a named-people-only feature: on with no names means nobody', () => {
  assert.ok(FEATURES.includes('support'));
  assert.ok(NAMED_USERS_ONLY.has('support'));
  assert.equal(featureAllows({ feature: 'support', enabled: true, user_ids: [] }, 'u1'), false);
  assert.equal(featureAllows({ feature: 'support', enabled: true, user_ids: ['u1'] }, 'u1'), true);
  assert.equal(featureAllows({ feature: 'support', enabled: true, user_ids: ['u1'] }, 'u2'), false);
  assert.equal(featureAllows({ feature: 'support', enabled: false, user_ids: ['u1'] }, 'u1'), false);
});

test('the Support Hub tab can be opened to everyone, by name only; the audit log cannot', () => {
  assert.equal(EVERYONE, '*');
  assert.deepEqual(everyoneFor('support'), ['*']);
  assert.equal(featureAllows({ feature: 'support', enabled: true, user_ids: ['*'] }, 'anyoneU9'), true);
  assert.equal(featureAllows({ feature: 'support', enabled: true, user_ids: ['*'] }, 'addedLaterU7'), true);
  assert.equal(featureAllows({ feature: 'support', enabled: false, user_ids: ['*'] }, 'anyoneU9'), false, 'off is off');
  assert.equal(describeUsers('support', ['*']), 'for everyone (people added later too)');
  assert.deepEqual(everyoneFor('audit'), [], 'the audit log stays for named people');
  assert.equal(featureAllows({ feature: 'audit', enabled: true, user_ids: ['*'] }, 'anyoneU9'), false);
  assert.equal(describeUsers('audit', []), 'for NOBODY (this feature needs --users)');
  assert.deepEqual(everyoneFor('operations'), []);
  assert.equal(describeUsers('operations', []), 'for everyone');
});

// ── Database ────────────────────────────────────────────────────────────

const LOC_A = 'locAAAAAAAAAAAAAAAAA';
const LOC_B = 'locBBBBBBBBBBBBBBBBB';

test('database: the whole flow on a throwaway Postgres', { skip: !DB_URL && 'set SUPPORT_TEST_DATABASE_URL to run' }, async (t) => {
  const { pool } = await import('../../db.js');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const migration = await fs.readFile(path.resolve(here, '../../../migrations/153_support_hub.sql'), 'utf8');
  const attachments = await fs.readFile(path.resolve(here, '../../../migrations/154_support_attachments.sql'), 'utf8');
  const ghlMediaCols = await fs.readFile(path.resolve(here, '../../../migrations/155_support_attachments_ghl_media.sql'), 'utf8');
  const completedCol = await fs.readFile(path.resolve(here, '../../../migrations/157_support_request_completed.sql'), 'utf8');
  await pool.query(`
    DROP TABLE IF EXISTS support_attachments, support_posts, support_steps, support_requests, support_systems,
                         support_tutorials, support_counters, users, location_features CASCADE;
    CREATE TABLE users (location_id TEXT, user_id TEXT, name TEXT, email TEXT, user_type TEXT,
                        active BOOLEAN DEFAULT true, deleted_at TIMESTAMPTZ,
                        PRIMARY KEY (location_id, user_id));
    CREATE TABLE location_features (location_id TEXT, feature TEXT, enabled BOOLEAN, user_ids TEXT[],
                                    config JSONB, updated_by TEXT, updated_at TIMESTAMPTZ,
                                    PRIMARY KEY (location_id, feature));
  `);
  await pool.query(migration);
  await pool.query(attachments);
  await pool.query(ghlMediaCols);
  await pool.query(completedCol);
  await pool.query(completedCol);
  await pool.query(
    `INSERT INTO users (location_id, user_id, name, email, user_type) VALUES
       ($1, 'micheleU1', 'Michele', 'michele@blakes.test', 'account'),
       ($1, 'hughU2', 'Hugh', 'hugh@blakes.test', 'account'),
       ($1, 'jamesEJ1', 'James', 'james@ej.test', 'agency'),
       ($2, 'otherU9', 'Other', 'other@b.test', 'account')`,
    [LOC_A, LOC_B]
  );
  t.after(() => pool.end());

  const michele = await hub.resolveActor(LOC_A, 'micheleU1', { via: 'Claude' });
  const hugh = await hub.resolveActor(LOC_A, 'hughU2', { via: 'Claude' });
  const james = await hub.resolveActor(LOC_A, 'jamesEJ1', { via: 'By hand' });
  assert.equal(michele.side, 'client');
  assert.equal(james.side, 'ej');
  // A user we have no row for yet takes the MCP's hints.
  const ghost = await hub.resolveActor(LOC_A, 'newAgencyU', { via: 'Claude', hints: { name: 'Vava', type: 'agency' } });
  assert.deepEqual([ghost.name, ghost.side], ['Vava', 'ej']);

  await t.test('every account starts with SYS0 General', async () => {
    const s = await hub.getState(LOC_A, michele);
    assert.deepEqual(s.systems.map((x) => x.id), ['SYS0']);
    assert.equal(s.systems[0].title, 'General');
    assert.equal(s.people.length, 3, 'only this account\'s people');
  });

  let reqId;
  await t.test('a Claude reports a failure: system, request, first post and steps', async () => {
    const { system } = await hub.createSystem(LOC_A, michele, {
      title: 'Weekly marketing dashboard', systemType: 'dashboard', status: 'Not working',
      whatItDoes: 'Enquiries by lead source, by month.', goal: 'See which channels work.',
      people: ['micheleU1'], instructionsLink: 'https://drive.google.com/abc'
    });
    assert.equal(system.id, 'SYS1');
    assert.equal(system.systemType, 'Dashboard');
    assert.equal(system.createdBy.name, 'Michele');
    const made = await hub.getSystem(LOC_A, 'SYS1');
    assert.deepEqual(made.changeLog.map((p) => [p.type, p.description]), [['Action', 'Business system created']],
      'the change log opens with the system being created');

    const out = await hub.createRequest(LOC_A, michele, {
      systemId: 'sys1', title: 'Marketing dashboard shows no lead sources', requestType: 'Issue',
      description: 'I read 129 contacts, but the lead source field came back empty.',
      steps: [
        { side: 'Evergreen Junction', title: 'Fix the instructions', description: 'Update the instructions with the lead source fix' },
        { side: 'Client', personId: 'micheleU1', title: 'Rebuild the dashboard', description: 'Ask her Claude to rebuild it' }
      ]
    });
    reqId = out.request.id;
    assert.equal(reqId, 'REQ1');
    assert.equal(out.request.status, 'Active');
    assert.equal(out.post.id, 'POST2', 'POST1 is the system-created line');
    assert.equal(out.post.writtenBy, 'Claude');
    assert.equal(out.post.createdBy.email, 'michele@blakes.test');
    assert.deepEqual(out.steps.map((s) => [s.id, s.side, s.personName]), [
      ['STEP1', 'Evergreen Junction', 'Evergreen Junction'], ['STEP2', 'Client', 'Michele']
    ]);
  });

  await t.test('IDs are handed out once, even when Claudes race', async () => {
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => hub.createRequest(LOC_A, hugh, {
      title: `Race ${i}`, requestType: 'Change', description: 'x'
    })));
    const ids = made.map((m) => m.request.id);
    assert.equal(new Set(ids).size, 12);
    assert.ok(ids.every((id) => /^REQ([2-9]|1[0-3])$/.test(id)), ids.join(','));
    assert.ok(made.every((m) => m.request.systemId === 'SYS0'), 'no system named → General');
    // The other account's counter is its own.
    const other = await hub.resolveActor(LOC_B, 'otherU9', { via: 'Claude' });
    const b = await hub.createRequest(LOC_B, other, { title: 'B', requestType: 'Issue', description: 'x' });
    assert.equal(b.request.id, 'REQ1');
  });

  await t.test('a reply by hand records who wrote it, and is a new post', async () => {
    const { post } = await hub.addPost(LOC_A, james, reqId, { description: 'We have found the cause.' });
    assert.equal(post.writtenBy, 'By hand');
    assert.deepEqual([post.createdBy.name, post.createdBy.side], ['James', 'ej']);
  });

  await t.test('only the owner of a step, or Evergreen Junction, can change it', async () => {
    await assert.rejects(hub.updateStep(LOC_A, michele, 'STEP1', { status: 'Done' }), (e) => e.status === 403);
    await assert.rejects(hub.updateStep(LOC_A, hugh, 'STEP2', { status: 'Done' }), (e) => e.status === 403);
    const own = await hub.updateStep(LOC_A, michele, 'step2', { status: 'done' });
    assert.equal(own.action, 'Michele set to Done');
    assert.equal(own.requestStatus, 'Active');
    const ej = await hub.updateStep(LOC_A, james, 'STEP1', { status: 'Done' });
    assert.equal(ej.action, 'Evergreen Junction set to Done');
    assert.equal(ej.requestStatus, 'Completed');
    const same = await hub.updateStep(LOC_A, james, 'STEP1', { status: 'Done' });
    assert.equal(same.action, null, 'no Action when nothing changed');
  });

  await t.test('the request page: posts and actions in order, steps, system', async () => {
    const r = await hub.getRequest(LOC_A, reqId);
    assert.equal(r.request.status, 'Completed');
    assert.deepEqual(r.posts.map((p) => [p.type, p.description.slice(0, 22)]), [
      ['Post', 'I read 129 contacts, b'],
      ['Post', 'We have found the caus'],
      ['Action', 'Michele set to Done'],
      ['Action', 'Evergreen Junction set'],
    ]);
    assert.equal(r.system.id, 'SYS1');
    // Raised by Michele's Claude: the first post's, not the reply typed by hand.
    assert.equal(r.request.raisedVia, 'Claude');
    const state = await hub.getState(LOC_A, await hub.resolveActor(LOC_A, 'jamesEJ1'));
    assert.equal(state.requests.find((q) => q.id === reqId).raisedVia, 'Claude');
  });

  await t.test('my open steps: my own, plus Evergreen Junction\'s for an EJ user', async () => {
    await hub.addStep(LOC_A, james, 'REQ2', { side: 'Client', personId: 'hughU2', description: 'Connect Gmail' });
    await hub.addStep(LOC_A, hugh, 'REQ2', { side: 'Evergreen Junction', description: 'Send the Gmail tutorial' });
    const mine = await hub.myOpenSteps(LOC_A, hugh);
    assert.deepEqual(mine.steps.map((s) => s.personName), ['Hugh']);
    const ej = await hub.myOpenSteps(LOC_A, james);
    assert.deepEqual(ej.steps.map((s) => s.side), ['Evergreen Junction']);
    assert.match(ej.steps[0].requestTitle, /^Race \d+$/);
    assert.equal(ej.steps[0].systemTitle, 'General');
  });

  await t.test('steps must name a real person in this account', async () => {
    await assert.rejects(hub.addStep(LOC_A, james, reqId, { side: 'Client', description: 'x' }), /personId is required/);
    await assert.rejects(hub.addStep(LOC_A, james, reqId, { side: 'Client', personId: 'otherU9', description: 'x' }),
      /not a user in this account/);
    await assert.rejects(hub.createRequest(LOC_A, hugh, { systemId: 'SYS99', title: 'x', requestType: 'Issue', description: 'x' }),
      (e) => e.status === 404);
  });

  await t.test('system status and people changes go in its change log', async () => {
    const out = await hub.updateSystem(LOC_A, james, 'SYS1', { status: 'Working to fix it', addPeople: ['hughU2'] });
    assert.deepEqual(out.actions, ['Status set to Working to fix it', 'Hugh added to People']);
    const s = await hub.getSystem(LOC_A, 'SYS1');
    assert.equal(s.system.status, 'Working to fix it');
    assert.deepEqual(s.system.peopleNames, ['Michele', 'Hugh']);
    assert.equal(s.changeLog[0].type, 'Action');
    assert.ok(s.changeLog.some((p) => p.description === 'Status set to Working to fix it' && p.requestId === null));
    assert.equal(s.requests[0].id, 'REQ1');
  });

  await t.test('tutorials: Evergreen Junction only; shared everywhere, personalised in one account', async () => {
    await assert.rejects(hub.createTutorial(LOC_A, michele, {
      scope: 'Shared', section: 'Communications', title: 'x', description: 'x', link: 'https://x.test'
    }), (e) => e.status === 403);
    const shared = await hub.createTutorial(LOC_A, james, {
      scope: 'Shared', section: 'Communications', title: 'Connect your Gmail inbox',
      description: 'How to connect your work Gmail to Claude.', link: 'https://app.supademo.com/demo/1'
    });
    const mine = await hub.createTutorial(LOC_A, james, {
      scope: 'Personalised', section: 'Remedials', title: 'How Blakes books a remedial visit',
      description: 'Booking a remedial.', link: 'https://app.supademo.com/demo/2'
    });
    const ejInB = await hub.resolveActor(LOC_B, 'jamesEJ1', { via: 'By hand', hints: { type: 'agency', name: 'James' } });
    const theirs = await hub.createTutorial(LOC_B, ejInB, {
      scope: 'Personalised', section: 'Projects', title: 'B only', description: 'x', link: 'https://x.test/b'
    });
    assert.deepEqual([shared.tutorial.id, mine.tutorial.id, theirs.tutorial.id], ['TUT1', 'TUT2', 'TUT3']);

    const a = await hub.getState(LOC_A, james);
    assert.deepEqual(a.tutorials.map((x) => x.id).sort(), ['TUT1', 'TUT2']);
    await assert.rejects(hub.updateRequest(LOC_A, james, reqId, { linkedTutorials: ['TUT3'] }), /No tutorial TUT3/);
    const linked = await hub.updateRequest(LOC_A, james, reqId, { linkedTutorials: 'TUT1' });
    assert.deepEqual(linked.actions, ['Tutorial TUT1 linked']);
    const found = await hub.findTutorials(LOC_A, { query: 'gmail connect' });
    assert.deepEqual(found.tutorials.map((x) => x.id), ['TUT1']);
    await assert.rejects(hub.updateTutorial(LOC_A, james, 'TUT3', { title: 'mine now' }), (e) => e.status === 404);
  });

  await t.test('mark as complete: a request with no steps can be closed', async () => {
    const { request } = await hub.createRequest(LOC_A, michele, {
      systemId: 'SYS0', title: 'General question, no steps', requestType: 'Issue', description: 'Raised through the connector.'
    });
    assert.equal(request.status, 'Active');
    assert.equal(request.completedAt, null);
    const done = await hub.completeRequest(LOC_A, hugh, request.id);
    assert.equal(done.request.status, 'Completed', 'any user here may close a request with nothing open');
    assert.ok(done.request.completedAt);
    assert.deepEqual(done.actions, ['Request marked complete by Hugh']);
    const page = await hub.getRequest(LOC_A, request.id);
    assert.equal(page.request.status, 'Completed');
    assert.equal(page.posts.at(-1).description, 'Request marked complete by Hugh');
    await assert.rejects(hub.completeRequest(LOC_A, james, request.id), /already complete/);
    const state = await hub.getState(LOC_A, james);
    assert.equal(state.requests.find((r) => r.id === request.id).status, 'Completed', 'the list agrees');
    // A new step reopens it, as it always did.
    await hub.addStep(LOC_A, james, request.id, { side: 'Evergreen Junction', description: 'One more thing' });
    assert.equal((await hub.getRequest(LOC_A, request.id)).request.status, 'Active');
  });

  await t.test('mark as complete: open steps are set to Done, by whoever may', async () => {
    const { request } = await hub.createRequest(LOC_A, michele, {
      systemId: 'SYS0', title: 'Two steps open', requestType: 'Change', description: 'x',
      steps: [
        { side: 'Evergreen Junction', description: 'Change the report' },
        { side: 'Client', personId: 'micheleU1', description: 'Check it' }
      ]
    });
    await assert.rejects(hub.completeRequest(LOC_A, michele, request.id),
      (e) => e.status === 403 && /steps open for Evergreen Junction/.test(e.message), 'not with Evergreen Junction\'s step open');
    const done = await hub.completeRequest(LOC_A, james, request.id);
    assert.equal(done.request.status, 'Completed');
    assert.deepEqual(done.actions, ['Evergreen Junction set to Done', 'Michele set to Done', 'Request marked complete by Evergreen Junction']);
    const page = await hub.getRequest(LOC_A, request.id);
    assert.ok(page.steps.every((st) => st.status === 'Done'));
  });

  await t.test('another account sees none of this one', async () => {
    const other = await hub.resolveActor(LOC_B, 'otherU9', { via: 'Claude' });
    const b = await hub.getState(LOC_B, other);
    assert.deepEqual(b.requests.map((r) => r.id), ['REQ1']);
    assert.deepEqual(b.requests[0].title, 'B');
    await assert.rejects(hub.getSystem(LOC_B, 'SYS1'), (e) => e.status === 404);
    await assert.rejects(hub.updateStep(LOC_B, other, 'STEP1', { status: 'Done' }), (e) => e.status === 404);
  });

  await t.test('the switch: the tab for the people named, the MCP for anyone in a switched-on account', async () => {
    const { default: express } = await import('express');
    const { default: jwt } = await import('jsonwebtoken');
    const app = express();
    app.use('/api/support', express.json(), supportRouter);
    const server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}/api/support`;
    const tab = (userId) => fetch(`${base}/state`, { headers: {
      Authorization: `Bearer ${jwt.sign({ locationId: LOC_A, userId }, process.env.SESSION_JWT_SECRET, { issuer: 'pipelinepulse-server' })}`
    } }).then((r) => r.status);
    const mcp = (userId) => fetch(`${base}/state`, { headers: {
      'X-Internal-Key': process.env.INTERNAL_API_KEY, 'X-Location-Id': LOC_A, 'X-User-Id': userId
    } }).then((r) => r.status);
    const setRow = (enabled, users) => pool.query(
      `INSERT INTO location_features (location_id, feature, enabled, user_ids) VALUES ($1, 'support', $2, $3)
       ON CONFLICT (location_id, feature) DO UPDATE SET enabled = $2, user_ids = $3`, [LOC_A, enabled, users]);
    try {
      await pool.query("DELETE FROM location_features WHERE location_id = $1 AND feature = 'support'", [LOC_A]);
      assert.deepEqual([await tab('jamesEJ1'), await mcp('micheleU1')], [403, 403], 'no row: shut for both');
      await setRow(true, ['jamesEJ1']);
      assert.equal(await tab('jamesEJ1'), 200, 'the named person has the tab');
      assert.equal(await tab('micheleU1'), 403, 'nobody else has the tab');
      assert.equal(await mcp('micheleU1'), 200, 'anyone\'s Claude can use it in a switched-on account');
      await setRow(true, []);
      assert.equal(await tab('jamesEJ1'), 403, 'on with nobody named: no tab for anyone');
      assert.equal(await mcp('hughU2'), 200, 'the MCP needs no names');
      // A client makes a business system from the tab and through the EGJ
      // connector alike (support_create_system); tutorials stay EJ's own.
      await setRow(true, ['*']);
      const post = (path, headers, body) => fetch(`${base}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
      }).then(async (r) => ({ status: r.status, body: await r.json() }));
      const tabAs = (userId) => ({ Authorization: `Bearer ${jwt.sign({ locationId: LOC_A, userId }, process.env.SESSION_JWT_SECRET, { issuer: 'pipelinepulse-server' })}` });
      const mcpAs = (userId) => ({ 'X-Internal-Key': process.env.INTERNAL_API_KEY, 'X-Location-Id': LOC_A, 'X-User-Id': userId });
      const fromTab = await post('/systems', tabAs('micheleU1'), { title: 'Client-made from the tab', systemType: 'Guide', whatItDoes: 'x', goal: 'x' });
      assert.equal(fromTab.status, 200, JSON.stringify(fromTab.body));
      assert.equal(fromTab.body.system.createdBy.side, 'client');
      const fromMcp = await post('/systems', mcpAs('hughU2'), { title: 'Client-made through the connector', systemType: 'Dashboard', whatItDoes: 'x', goal: 'x' });
      assert.equal(fromMcp.status, 200);
      assert.equal(fromMcp.body.system.createdBy.side, 'client');
      const tut = { scope: 'Shared', section: 'Projects', title: 'x', description: 'x', link: 'https://x.test' };
      assert.equal((await post('/tutorials', tabAs('micheleU1'), tut)).status, 403, 'a client cannot add a tutorial');
      assert.equal((await post('/tutorials', mcpAs('hughU2'), tut)).status, 403, 'nor through the connector');
      await setRow(false, ['jamesEJ1']);
      assert.deepEqual([await tab('jamesEJ1'), await mcp('micheleU1')], [403, 403], 'switched off: shut for both');
      const wrongKey = await fetch(`${base}/state`, { headers: { 'X-Internal-Key': 'nope', 'X-Location-Id': LOC_A, 'X-User-Id': 'micheleU1' } });
      assert.equal(wrongKey.status, 401);
    } finally {
      server.close();
    }
  });
});
