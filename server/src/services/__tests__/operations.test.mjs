import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  KINDS, kindForObjectKey, toGhl, fromGhl, findOption, stagesOf, nextStage, isClosedStage,
  nextJobNumber, nextRemedialNumber, projectNumberOfRemedial, parseHours, templateSteps, STEP_TEMPLATES,
  isTicked, OpsValueError
} from '../opsSpec.js';
import {
  orderState, payState, needsAttention, shapeJob, stageComplete, isStepFor, isMine, labelOf,
  deliveriesOf, paymentsOf, parentTypeValue, doneStatusKey, todoStatusKey, stepCheckboxValue
} from '../opsLogic.js';
import { rowFromRecord, parentKindOf } from '../opsStore.js';

// Operations Hub on GHL custom objects — docs/operations-hub-plan.md §0.

// These modules reach config (DATABASE_URL) on import, so load them after
// setting it.
process.env.DATABASE_URL ||= 'postgres://localhost/unused';
const { shapeSchema, shapeOptions, shapeRelation, shapeRecord, shapeAssociation } = await import('../opsGhl.js');
const { featureAllows } = await import('../locationFeatures.js');

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// A schema shaped like Blakes Test Build's (read 29 Nov 2026).
const opt = (...pairs) => pairs.map(([label, key]) => ({ label, key }));
const S = {
  project: { fields: [
    { key: 'project_number', dataType: 'TEXT' },
    { key: 'project_pipeline_stage', dataType: 'SINGLE_OPTIONS', options: opt(['Planning', 'planning'], ['Sign-off', 'sign_off'], ['Production', 'production'], ['Ordering & booking', 'ordering_booking'], ['Installation', 'installation'], ['Snagging', 'snagging'], ['Completion', 'completion'], ['Aftercare', 'aftercare'], ['Job analysis', 'job_analysis'], ['Closed', 'closed']) },
    { key: 'project_manager', dataType: 'SINGLE_OPTIONS', options: opt(['caroline@blakes.example', 'caroline_blakes'], ['Kate', 'kate']) },
    { key: 'job_value', dataType: 'MONETORY' },
    { key: 'deposit_status', dataType: 'SINGLE_OPTIONS', options: opt(['Not raised', 'not_raised'], ['Raised, unpaid', 'raised_unpaid'], ['Paid', 'paid']) },
    { key: 'order_invoice_status', dataType: 'SINGLE_OPTIONS', options: opt(['Not raised', 'not_raised'], ['Raised, unpaid', 'raised_unpaid'], ['Paid', 'paid']) },
    { key: 'final_invoice_status', dataType: 'SINGLE_OPTIONS', options: opt(['Not raised', 'not_raised'], ['Raised, unpaid', 'raised_unpaid'], ['Paid', 'paid']) },
    { key: 'next_client_update_due', dataType: 'DATE' },
    { key: 'site_address', dataType: 'LARGE_TEXT' },
    { key: 'postcode', dataType: 'TEXT' }
  ] },
  remedial: { fields: [
    { key: 'remedial_number', dataType: 'TEXT' },
    { key: 'remedial_pipeline_stage', dataType: 'SINGLE_OPTIONS', options: opt(['Reported', 'reported'], ['Parts to order', 'parts_to_order'], ['Parts ordered', 'parts_ordered'], ['Ready to book', 'ready_to_book'], ['Visit booked', 'visit_booked'], ['Fixed and closed', 'fixed_and_closed']) },
    { key: 'reason', dataType: 'SINGLE_OPTIONS', options: opt(['Factory error', 'factory_error']) },
    { key: 'reported_date', dataType: 'DATE' }
  ] },
  task: { fields: [
    { key: 'task_title', dataType: 'TEXT' },
    { key: 'status', dataType: 'SINGLE_OPTIONS', options: opt(['To do', 'to_do'], ['Done', 'done']) },
    { key: 'stage', dataType: 'SINGLE_OPTIONS', options: opt(['Ordering & booking', 'ordering_booking'], ['Parts ordered', 'parts_ordered']) },
    { key: 'stage_step', dataType: 'CHECKBOX', options: opt(['Stage step', 'stage_step']) },
    { key: 'due_date', dataType: 'DATE' },
    { key: 'parent_type', dataType: 'SINGLE_OPTIONS', options: opt(['Project', 'project'], ['Remedial', 'remedial']) },
    { key: 'parent_number', dataType: 'TEXT' }
  ] },
  order: { fields: [
    { key: 'item', dataType: 'TEXT' },
    { key: 'order_status', dataType: 'SINGLE_OPTIONS', options: opt(['To be ordered', 'to_be_ordered'], ['Ordered, not confirmed', 'ordered_not_confirmed'], ['Confirmed', 'confirmed'], ['Delivered', 'delivered'], ['Client supply', 'client_supply'], ['Not booked', 'not_booked'], ['Booked', 'booked']) },
    { key: 'needed_by_date', dataType: 'DATE' }
  ] }
};

test('the six objects and their keys are the client model\'s', () => {
  assert.deepEqual(Object.values(KINDS).map((k) => k.objectKey), [
    'custom_objects.projects', 'custom_objects.remedials', 'custom_objects.ops_tasks',
    'custom_objects.ops_notes', 'custom_objects.order_lines', 'custom_objects.time_entries'
  ]);
  assert.equal(kindForObjectKey('custom_objects.order_lines'), 'order');
  assert.equal(kindForObjectKey('custom_objects.pets'), null);
});

test('stages come from the dropdown, in GHL order, matched on key', () => {
  const st = stagesOf(S.project, 'project');
  assert.equal(st.length, 10);
  assert.equal(nextStage(st, 'ordering_booking').key, 'installation');
  assert.equal(nextStage(st, 'closed'), null);
  assert.ok(isClosedStage(st[9]));
  assert.ok(!isClosedStage(st[0]));
  assert.ok(isClosedStage({ key: 'fixed_and_closed', label: 'Fixed and closed' }));
  // A label still finds its option; key first.
  assert.equal(findOption(st, 'Ordering and Booking').key, 'ordering_booking');
  assert.equal(findOption(st, 'snagging').label, 'Snagging');
  assert.equal(findOption(st, 'Install'), null);
});

test('every step template belongs to a real stage key', () => {
  const projectKeys = stagesOf(S.project, 'project').map((s) => s.key);
  const remedialKeys = stagesOf(S.remedial, 'remedial').map((s) => s.key);
  for (const k of Object.keys(STEP_TEMPLATES.project)) assert.ok(projectKeys.includes(k), k);
  for (const k of Object.keys(STEP_TEMPLATES.remedial)) assert.ok(remedialKeys.includes(k), k);
  assert.equal(templateSteps('project', 'ordering_booking').length, 7);
  assert.deepEqual(templateSteps('project', 'closed'), []);
});

test('values to GHL: money, dates, dropdowns by key or label, checkboxes, clearing', () => {
  const f = (key) => [...S.project.fields, ...S.task.fields].find((x) => x.key === key);
  assert.deepEqual(toGhl(f('job_value'), '£12,500'), { currency: 'default', value: 12500 });
  assert.equal(toGhl({ key: 'd', dataType: 'DATE' }, '2026-12-03'), '2026-12-03');
  assert.throws(() => toGhl({ key: 'd', name: 'Due date', dataType: 'DATE' }, '3 Dec'), /Due date must be a date/);
  assert.equal(toGhl(f('project_manager'), 'Kate'), 'kate');
  assert.equal(toGhl(f('project_manager'), 'kate'), 'kate');
  assert.throws(() => toGhl(f('project_manager'), 'Nobody'), OpsValueError);
  assert.deepEqual(toGhl(f('stage_step'), true), ['stage_step']);
  assert.deepEqual(toGhl(f('stage_step'), false), []);
  assert.equal(toGhl(f('job_value'), ''), null);
  assert.equal(toGhl({ key: 't', dataType: 'TEXT' }, '  J000123 '), 'J000123');
});

test('values from GHL: money objects, timestamps to dates, checkbox arrays', () => {
  assert.equal(fromGhl({ dataType: 'MONETORY' }, { currency: 'default', value: 99.5 }), 99.5);
  assert.equal(fromGhl({ dataType: 'MONETORY' }, 120), 120);
  assert.equal(fromGhl({ dataType: 'DATE' }, '2026-12-03T00:00:00.000Z'), '2026-12-03');
  assert.equal(fromGhl({ dataType: 'DATE' }, Date.UTC(2026, 11, 3)), '2026-12-03');
  assert.deepEqual(fromGhl({ dataType: 'CHECKBOX' }, 'x'), ['x']);
  assert.equal(fromGhl({ dataType: 'TEXT' }, ''), null);
  assert.ok(isTicked(['stage_step']));
  assert.ok(!isTicked([]));
});

test('numbers: next J number, remedial numbers, the project inside a remedial number', () => {
  assert.equal(nextJobNumber(['J000123', 'J000099', 'x', null]), 'J000124');
  assert.equal(nextJobNumber([]), 'J000001');
  assert.equal(nextJobNumber(['J000006', 'J000007-smaple']), 'J000008', 'a suffixed number still counts');
  assert.equal(nextRemedialNumber('J000123', ['R-J000123-01', 'R-J000123-02', 'R-J000999-07']), 'R-J000123-03');
  assert.equal(nextRemedialNumber('J000123', []), 'R-J000123-01');
  assert.equal(projectNumberOfRemedial('R-J000123-02'), 'J000123');
  assert.equal(projectNumberOfRemedial('nope'), null);
});

test('hours: more than 0, at most 24, quarter hours', () => {
  assert.equal(parseHours('1.5'), 1.5);
  assert.equal(parseHours('2.3'), 2.25);
  for (const bad of [0, -1, 24.5, 'abc', '', null, 0.1]) assert.equal(parseHours(bad), null, String(bad));
});

test('order and invoice states read the client\'s labels', () => {
  assert.equal(orderState('Ordered, not confirmed'), 'waiting');
  assert.equal(orderState('To be ordered'), 'to_order');
  assert.equal(orderState('Confirmed'), 'ok');
  assert.equal(orderState('Delivered'), 'ok');
  assert.equal(orderState('Booked'), 'ok');
  assert.equal(orderState('Not booked'), 'to_book');
  assert.equal(orderState('Client supply'), 'client');
  assert.equal(payState('Paid'), 'paid');
  assert.equal(payState('Raised, unpaid'), 'raised');
  assert.equal(payState('Not raised'), 'none');
  assert.equal(payState(null), 'none');
});

const row = (kind, record_id, props, extra = {}) => ({ record_id, kind, props, number: props[KINDS[kind].number] || null, stage: props[KINDS[kind].stage] || null, ...extra });

test('needs attention: unconfirmed order near its date, service not booked, update due, overdue task, invoice unpaid', () => {
  const today = '2026-11-29';
  const orders = [
    row('order', 'o1', { item: 'Appliances', order_status: 'ordered_not_confirmed', needed_by_date: '2026-12-02' }),
    row('order', 'o2', { item: 'Quooker install', order_status: 'not_booked' }),
    row('order', 'o3', { item: 'Furniture', order_status: 'confirmed', needed_by_date: '2026-12-02' }),
    row('order', 'o4', { item: 'Handles', order_status: 'ordered_not_confirmed', needed_by_date: '2027-02-01' })
  ];
  const tasks = [
    row('task', 't1', { task_title: 'Chase workshop', status: 'to_do', due_date: '2026-11-20' }),
    row('task', 't2', { task_title: 'Done already', status: 'done', due_date: '2026-11-01' })
  ];
  const out = needsAttention({
    kind: 'project',
    props: { next_client_update_due: '2026-11-29', deposit_status: 'paid', order_invoice_status: 'raised_unpaid' },
    schema: S.project, orders, orderSchema: S.order, tasks, taskSchema: S.task, today, supplierOf: (o) => (o.record_id === 'o1' ? 'Robell' : null)
  });
  const problems = out.map((a) => a.problem);
  assert.ok(problems.includes('Appliances not confirmed by Robell'), problems.join(' | '));
  assert.ok(problems.includes('Quooker install not booked'));
  assert.ok(problems.includes('Client update due'));
  assert.ok(problems.includes('Overdue: Chase workshop'));
  assert.ok(problems.includes('Order invoice raised, unpaid'));
  assert.ok(!problems.some((p) => /Furniture|Handles|Done already/.test(p)));
});

test('a job row: stage index, deliveries, payments, status line', () => {
  const schemas = S;
  const j = shapeJob('project', row('project', 'p1', {
    project_number: 'J000123', project_pipeline_stage: 'ordering_booking', project_manager: 'kate',
    site_address: '12 High St, London', postcode: 'W14', deposit_status: 'paid', order_invoice_status: 'paid', final_invoice_status: 'not_raised'
  }), {
    schemas, stages: stagesOf(S.project, 'project'), today: '2026-11-29',
    orders: [row('order', 'o1', { item: 'Furniture', order_status: 'confirmed' }), row('order', 'o2', { item: 'Worktops', order_status: 'client_supply' }), row('order', 'o3', { item: 'Paint', order_status: 'to_be_ordered' })],
    tasks: []
  });
  assert.equal(j.number, 'J000123');
  assert.equal(j.stage.label, 'Ordering & booking');
  assert.equal(j.stage.index, 3);
  assert.equal(j.pm, 'Kate');
  assert.equal(j.address, '12 High St');
  assert.deepEqual([j.deliveries.confirmed, j.deliveries.total, j.deliveries.client], [1, 2, 1]);
  assert.deepEqual(j.payments.map((p) => p.state), ['paid', 'paid', 'none']);
  assert.equal(j.status, 'On track');
  assert.equal(j.closed, false);
});

test('stage steps: complete when none of the stage\'s steps is open', () => {
  const step = (id, status, stage = 'ordering_booking') => row('task', id, { task_title: id, status, stage, stage_step: ['stage_step'] });
  const plain = row('task', 'x', { task_title: 'x', status: 'to_do', stage: 'ordering_booking' });
  assert.ok(isStepFor(step('a', 'to_do'), 'ordering_booking'));
  assert.ok(!isStepFor(plain, 'ordering_booking'));
  assert.equal(stageComplete([step('a', 'done'), step('b', 'done'), plain], S.task, 'ordering_booking', { hadSteps: true }), true);
  assert.equal(stageComplete([step('a', 'done'), step('b', 'to_do')], S.task, 'ordering_booking', { hadSteps: true }), false);
  // A step of another stage does not count.
  assert.equal(stageComplete([step('a', 'done'), step('z', 'to_do', 'parts_ordered')], S.task, 'ordering_booking', { hadSteps: true }), true);
  assert.equal(stageComplete([], S.task, 'ordering_booking', { hadSteps: false }), false);
});

test('"Mine" matches the signed-in user by email or name', () => {
  assert.ok(isMine(S.project, 'project_manager', 'caroline_blakes', { email: 'caroline@blakes.example' }));
  assert.ok(isMine(S.project, 'project_manager', 'kate', { name: 'Kate' }));
  assert.ok(!isMine(S.project, 'project_manager', 'kate', { email: 'caroline@blakes.example', name: 'Caroline' }));
  assert.ok(!isMine(S.project, 'project_manager', null, { name: 'Kate' }));
  assert.equal(labelOf(S.project, 'project_manager', 'kate'), 'Kate');
});

test('option helpers find parent type, task status and the step checkbox by label', () => {
  assert.equal(parentTypeValue(S.task, 'remedial'), 'remedial');
  assert.equal(parentTypeValue(S.task, 'project'), 'project');
  assert.equal(doneStatusKey(S.task), 'done');
  assert.equal(todoStatusKey(S.task), 'to_do');
  assert.deepEqual(stepCheckboxValue(S.task), ['stage_step']);
  assert.equal(deliveriesOf([], S.order).total, 0);
  assert.equal(paymentsOf({}, S.project).length, 3);
});

test('GHL shapes: schema fields lose their object prefix, options both ways, relations, records', () => {
  const s = shapeSchema({
    object: { id: 'obj1', labels: { singular: 'Project', plural: 'Projects' }, primaryDisplayProperty: 'custom_objects.projects.project_number' },
    fields: [
      { fieldKey: 'custom_objects.projects.project_number', name: 'Project number', dataType: 'TEXT' },
      { fieldKey: 'custom_objects.projects.project_pipeline_stage', name: 'Project pipeline stage', dataType: 'SINGLE_OPTIONS', options: [{ key: 'planning', label: 'Planning' }] }
    ]
  }, 'custom_objects.projects');
  assert.equal(s.primary, 'project_number');
  assert.deepEqual(s.fields.map((f) => f.key), ['project_number', 'project_pipeline_stage']);
  assert.deepEqual(s.fields[1].options, [{ key: 'planning', label: 'Planning' }]);
  assert.deepEqual(shapeOptions(['A', { value: 'b', label: 'B' }]), [{ key: 'A', label: 'A' }, { key: 'b', label: 'B' }]);
  assert.deepEqual(shapeRelation({ id: 'r', associationId: 'a', firstRecordId: 'x', secondRecordId: 'y' }), { id: 'r', associationId: 'a', firstId: 'x', secondId: 'y', firstKey: null, secondKey: null });
  assert.equal(shapeRelation({ id: 'r' }), null);
  assert.equal(shapeRecord({ record: { id: 'p1', properties: { a: 1 } } }).properties.a, 1);
  assert.equal(shapeAssociation({ _id: 'z', firstObjectKey: 'custom_objects.projects', secondObjectKey: 'opportunity' }).secondObjectKey, 'opportunity');
});

test('a record becomes a row: number, stage, parent from parent_type label', () => {
  const r = rowFromRecord('task', { id: 't1', properties: { task_title: 'Book visit', stage: 'parts_ordered', parent_type: 'remedial', parent_number: 'R-J000123-01' } }, S.task);
  assert.equal(r.number, 'Book visit');
  assert.equal(r.stage, 'parts_ordered');
  assert.equal(r.parent_kind, 'remedial');
  assert.equal(r.parent_number, 'R-J000123-01');
  assert.equal(parentKindOf('opt_1', [{ key: 'opt_1', label: 'Project' }]), 'project');
  assert.equal(parentKindOf(null), null);
  const p = rowFromRecord('project', { id: 'p1', properties: { project_number: 'J000123', project_pipeline_stage: ['planning'] } }, S.project);
  assert.equal(p.stage, 'planning');
  assert.equal(p.parent_kind, null);
});

test('feature rows: on for everyone, or only listed users', () => {
  assert.equal(featureAllows(null, 'u1'), false);
  assert.equal(featureAllows({ enabled: false, user_ids: [] }, 'u1'), false);
  assert.equal(featureAllows({ enabled: true, user_ids: [] }, 'u1'), true);
  assert.equal(featureAllows({ enabled: true, user_ids: ['h07KvFvGuKUVRExims8y'] }, 'h07KvFvGuKUVRExims8y'), true);
  assert.equal(featureAllows({ enabled: true, user_ids: ['h07KvFvGuKUVRExims8y'] }, 'someoneElse'), false);
  assert.equal(featureAllows({ enabled: true, user_ids: ['x'] }, null), false);
});

test('every new table is location-scoped with RLS', () => {
  const sql = read('../../../migrations/149_ops_custom_objects.sql');
  for (const t of ['location_features', 'ops_schema', 'ops_records', 'ops_relations']) {
    assert.match(sql, new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`), t);
    assert.match(sql, new RegExp(`CREATE POLICY tenant_iso ON ${t}\\s+USING \\(location_id = current_setting\\('app.location_id', true\\)\\)`), t);
  }
});

test('the route: guard first, writes go to GHL before the copy', () => {
  const route = read('../../routes/operations.js');
  const guard = route.indexOf('// Everything below needs the Operations Hub switched on');
  assert.ok(guard > 0);
  assert.ok(route.indexOf("operationsRouter.get('/enabled'") < guard);
  assert.ok(route.indexOf("operationsRouter.get('/meta'") > guard);
  assert.match(route, /reason: 'ops_disabled'/);
  assert.match(route, /hasFeature\(req\.locationId, 'operations', req\.session\?\.userId\)/);
  // writeThrough: GHL update, then upsert.
  const wt = route.slice(route.indexOf('async function writeThrough'), route.indexOf('operationsRouter.patch(\'/jobs/:id\''));
  assert.ok(wt.indexOf('updateRecord(') < wt.indexOf('upsertRecord('));
  // No PUT /enabled any more — switching is ours (internal route / script).
  assert.ok(!/operationsRouter\.put\('\/enabled'/.test(route));
});

test('webhooks: record events re-read from GHL; relation events refresh ops jobs', () => {
  const wh = read('../../routes/webhooks.js');
  assert.match(wh, /const RECORD_TYPES = new Set\(\['RecordCreate', 'RecordUpdate', 'RecordDelete'\]\)/);
  assert.match(wh, /syncOneRecord\(locationId, \{ objectKey, recordId, deleted: eventType === 'RecordDelete' \}\)/);
  assert.match(wh, /handleOpsRelationEvent\(locationId, event\)/);
  assert.match(wh, /!isAppointmentEvent && !isRecordEvent\)/);
});

test('sign-in sends features; the internal route needs the key', () => {
  const auth = read('../../routes/auth.js');
  assert.match(auth, /const features = await featuresFor\(locationId, userId\)/);
  assert.match(auth, /\n      features,\n/);
  const internal = read('../../routes/internal.js');
  assert.match(internal, /keyMatches\(req\.get\('x-internal-key'\), config\.internalApiKey\)/);
  assert.match(internal, /if \(!config\.internalApiKey\) return res\.status\(503\)/);
});

// ── Route helpers (the route module needs config, so set it first) ───

const ops = await import('../../routes/operations.js');
const { keyMatches } = await import('../../routes/internal.js');

test('buildProps: only allowed fields, validated against the schema', () => {
  assert.deepEqual(ops.buildProps(S.project, ['project_manager', 'job_value'], { project_manager: 'Kate', job_value: '100' }),
    { project_manager: 'kate', job_value: { currency: 'default', value: 100 } });
  assert.throws(() => ops.buildProps(S.project, ['job_value'], { project_manager: 'Kate' }), /cannot be changed here/);
  assert.throws(() => ops.buildProps(S.project, ['ghost'], { ghost: 1 }), /does not exist on this object/);
  assert.throws(() => ops.buildProps(S.project, ['job_value'], {}), /Nothing to change/);
  assert.deepEqual(ops.buildPropsLenient(S.project, ['job_value', 'ghost'], { job_value: '5', ghost: 'x', postcode: 'W1' }), { job_value: { currency: 'default', value: 5 } });
});

test('associations are found in either orientation', () => {
  const schema = { associations: [
    { id: 'a1', firstObjectKey: 'custom_objects.ops_tasks', secondObjectKey: 'custom_objects.projects' },
    { id: 'a2', firstObjectKey: 'opportunity', secondObjectKey: 'custom_objects.projects' },
    { id: 'a3', firstObjectKey: 'custom_objects.projects', secondObjectKey: 'contact' }
  ] };
  assert.equal(ops.associationBetween(schema, 'custom_objects.projects', 'custom_objects.ops_tasks').id, 'a1');
  assert.equal(ops.associationToStandard(schema, 'custom_objects.projects', /opportunit/i).id, 'a2');
  assert.equal(ops.associationToStandard(schema, 'custom_objects.projects', /contact/i).id, 'a3');
  assert.equal(ops.associationToStandard(schema, 'custom_objects.projects', /business/i), null);
});

test('an appointment belongs to the job whose number its title carries — the longest match', () => {
  const jobs = new Map([['J000123', { number: 'J000123' }], ['R-J000123-01', { number: 'R-J000123-01' }]]);
  assert.equal(ops.jobForTitle('J000123 · 1st fix', jobs).number, 'J000123');
  assert.equal(ops.jobForTitle('R-J000123-01 paint touch-up', jobs).number, 'R-J000123-01');
  assert.equal(ops.jobForTitle('Lunch', jobs), null);
});

test('GHL refusals become a sentence; server errors do not', () => {
  assert.deepEqual(ops.ghlRefusal({ response: { status: 422, data: { message: ['properties.project_number must be unique'] } } }),
    { status: 422, message: 'Your CRM refused that: properties.project_number must be unique' });
  assert.equal(ops.ghlRefusal({ response: { status: 500, data: {} } }), null);
  assert.equal(ops.ghlRefusal(new Error('x')), null);
});

test('the internal key comparison', () => {
  assert.equal(keyMatches('abc', 'abc'), true);
  assert.equal(keyMatches('abd', 'abc'), false);
  assert.equal(keyMatches('abc', ''), false);
  assert.equal(keyMatches(undefined, 'abc'), false);
});

test('Set up checks every field the screens use', () => {
  assert.ok(ops.REQUIRED.project.includes('project_pipeline_stage'));
  assert.ok(ops.REQUIRED.order.includes('parent_number'));
});

test('visits: the next booking and the first 1st fix, by job number in the title', () => {
  const jobs = [{ id: 'p1', number: 'J000123' }, { id: 'p2', number: 'J000200' }];
  const now = Date.parse('2026-11-29T09:00:00Z');
  const v = ops.visitsFor(jobs, [
    { title: 'J000123 · 1st fix', starts_at: '2026-12-03T08:00:00Z' },
    { title: 'J000123 · pre-install visit', starts_at: '2026-12-01T08:00:00Z' },
    { title: 'J000123 · survey', starts_at: '2026-06-02T08:00:00Z' },
    { title: 'Dentist', starts_at: '2026-12-01T08:00:00Z' }
  ], now);
  assert.equal(v.p1.next.title, 'J000123 · pre-install visit');
  assert.equal(v.p1.firstFix, '2026-12-03T08:00:00Z');
  assert.equal(v.p2, undefined);
});

test('a remedial\'s booking is not its project\'s', () => {
  const jobs = [{ id: 'p1', number: 'J000123' }, { id: 'r1', number: 'R-J000123-01' }];
  const v = ops.visitsFor(jobs, [{ title: 'R-J000123-01 · Fitter visit', starts_at: '2026-12-08T08:00:00Z' }], Date.parse('2026-11-29T00:00:00Z'));
  assert.equal(v.p1, undefined);
  assert.equal(v.r1.next.title, 'R-J000123-01 · Fitter visit');
});

test('a GHL refusal about locationId: not allowed in the body, or needed', async () => {
  const { refusalAboutLocationId } = await import('../opsGhl.js');
  const e = (status, message) => ({ response: { status, data: { message } } });
  assert.equal(refusalAboutLocationId(e(422, ['property locationId should not exist'])), 'not_allowed');
  assert.equal(refusalAboutLocationId(e(400, 'locationId must be a string')), 'needed');
  assert.equal(refusalAboutLocationId(e(422, 'project_number must be unique')), null);
  assert.equal(refusalAboutLocationId(e(500, 'locationId')), null);
});

test('steps keep the template\'s order, whatever is ticked', () => {
  const t = (id, title, done) => ({ id, title, done, createdAt: '2026-11-29T16:36:00Z' });
  const out = ops.stepsInOrder([t('a', 'Book 2nd fix', false), t('b', 'Raise final invoice', true), t('c', 'Book 1st fix', true), t('d', 'Something extra', false)],
    ['Book 1st fix', 'Book 2nd fix', 'Request appliance serial numbers', 'Raise final invoice']);
  assert.deepEqual(out.map((x) => x.title), ['Book 1st fix', 'Book 2nd fix', 'Raise final invoice', 'Something extra']);
});

test('a stage move leaves behind only other stages\' open steps', () => {
  const t = (id, stage, status, step = true) => ({ record_id: id, stage, props: { stage, status, ...(step ? { stage_step: ['stage_step'] } : {}) } });
  const left = ops.stepsLeftBehind([
    t('a', 'ordering_booking', 'to_do'), t('b', 'ordering_booking', 'done'), t('c', 'installation', 'to_do'),
    t('d', 'production', 'to_do'), t('e', 'ordering_booking', 'to_do', false)
  ], S.task, 'installation');
  assert.deepEqual(left.map((x) => x.record_id), ['a', 'd']);
});

test('job timeline: ops notes and time as Deal Hub timeline rows, grouped for the chips', () => {
  const note = ops.opsNoteRow({ id: 'n1', title: 'Spoke to client', type: 'Client update', by: 'Kate', date: '2026-11-20', facts: { note_body: 'All fine' } });
  assert.equal(note.channel, 'NOTE'); assert.equal(note.kind, 'note'); assert.equal(note.title, 'Spoke to client · Client update'); assert.equal(note.body, 'All fine');
  const time = ops.opsTimeRow({ id: 't1', title: 'Fitting · 3 hrs', hours: 3, activity: 'Fitting', person: 'Antonio', date: '2026-11-21', facts: { entry_description: 'Hung doors' } });
  assert.equal(time.event, true); assert.equal(time.body, '3.0 hrs · Fitting · Antonio · Hung doors');
  assert.equal(ops.timelineGroup(note), 'team'); assert.equal(ops.timelineGroup(time), 'team');
  assert.equal(ops.timelineGroup({ channel: 'CALL' }), 'calls');
  assert.equal(ops.timelineGroup({ channel: 'EMAIL' }), 'client');
});

test('a stored message becomes the same row on a job as on a deal', async () => {
  const { messageTimelineRow } = await import('../../routes/deals.js');
  const row = messageTimelineRow({ id: 9, message_id: 'm9', message_direction: 'inbound', message_channel: 'TYPE_EMAIL', message_body: 'Hi', message_timestamp: '2026-11-20T10:00:00Z', subject: 'Install', msg_contact_id: 'c1', first_name: 'Laura', raw_message: {} }, { locationId: 'L1', contactId: 'c1' });
  assert.equal(row.channel, 'EMAIL'); assert.equal(row.senderName, 'Laura'); assert.equal(row.subject, 'Install');
  assert.equal(row.dealId, null); assert.equal(row.included, true); assert.equal(row.mappingStatus, null);
});

test('audit: the hub names its records apart from GHL tasks and notes, and records only what changed', () => {
  assert.equal(ops.auditType('task'), 'ops_task'); assert.equal(ops.auditType('order'), 'order_line'); assert.equal(ops.auditType('project'), 'project');
  assert.deepEqual(ops.changeSet({ postcode: 'W8', workshop: 'w1' }, { postcode: 'W8', workshop: 'w2', job_value: 100 }),
    { workshop: { from: 'w1', to: 'w2' }, job_value: { from: null, to: 100 } });
});

test('ops AI: offers only the tools it is handed, runs them, and answers', async () => {
  process.env.ANTHROPIC_API_KEY ||= 'test';
  const { askOps, jobNumbersIn, OPS_SYSTEM } = await import('../ai/opsAsk.js');
  const seen = [];
  const replies = [
    { content: [{ type: 'tool_use', id: 't1', name: 'list_jobs', input: { kind: 'project' } }], usage: {} },
    { content: [{ type: 'text', text: 'Two projects are live: **J000002** and J000003. R-J000002-01 is open.' }], stop_reason: 'end_turn', usage: {} }
  ];
  const client = { messages: { create: async (req) => { seen.push(req); return replies.shift() } } };
  const ran = [];
  const tools = [{ name: 'list_jobs', description: 'd', inputSchema: { type: 'object', properties: {} }, run: async (i) => { ran.push(i); return { count: 2 } } }];
  const r = await askOps({ question: 'What is live?', history: [{ role: 'assistant', text: 'orphan' }, { role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }], tools, today: '2026-12-01', client });
  assert.deepEqual(seen[0].tools.map((t) => t.name), ['list_jobs']);
  assert.equal(seen[0].messages[0].role, 'user', 'a thread never starts with the assistant');
  assert.match(seen[0].system[0].text, /Operations hub only/);
  assert.match(OPS_SYSTEM, /cannot change anything/);
  assert.deepEqual(ran, [{ kind: 'project' }]);
  const result = seen[1].messages.find((m) => Array.isArray(m.content) && m.content[0]?.type === 'tool_result');
  assert.equal(JSON.parse(result.content[0].content).count, 2);
  assert.match(r.answer, /J000002/);
  assert.deepEqual(jobNumbersIn(r.answer), ['J000002', 'J000003', 'R-J000002-01']);
});

test('ops AI: a job as the AI reads it leaves out what is empty', () => {
  const j = ops.aiJob({ number: 'J1', kind: 'project', stage: { label: 'Installation' }, attention: [{ problem: 'Client update due', deadline: '29 Nov' }], payments: [{ name: 'Dep', label: 'Paid', amount: 100 }], pm: null, visits: { firstFix: '2026-12-01' } });
  assert.deepEqual(j, { number: 'J1', kind: 'project', stage: 'Installation', attention: ['Client update due · 29 Nov'], payments: ['Dep: Paid (100)'], firstFix: '2026-12-01' });
});

test('import: dates as people and exports write them, UK order', async () => {
  const { parseDateLoose } = await import('../opsImport.js');
  assert.equal(parseDateLoose('2026-12-03'), '2026-12-03');
  assert.equal(parseDateLoose('03/12/2026'), '2026-12-03');
  assert.equal(parseDateLoose('3/12/26'), '2026-12-03');
  assert.equal(parseDateLoose('3 Dec 2026'), '2026-12-03');
  assert.equal(parseDateLoose('Thu 3rd December 2026'), '2026-12-03');
  assert.equal(parseDateLoose('3-Dec-26'), '2026-12-03');
  assert.equal(parseDateLoose('46359'), '2026-12-03');
  assert.equal(parseDateLoose('31/02/2026'), null);
  assert.equal(parseDateLoose('soon'), null);
  assert.equal(parseDateLoose(''), null);
});

test('import: each row is an add, an update by PO, or a skip with a reason; a bad value is left out, not fatal', async () => {
  const { planOrderImport } = await import('../opsImport.js');
  const schema = { fields: [
    { key: 'item', name: 'Item', dataType: 'TEXT' }, { key: 'po_number', name: 'PO number', dataType: 'TEXT' },
    { key: 'order_status', name: 'Order status', dataType: 'SINGLE_OPTIONS', options: [{ key: 'confirmed', label: 'Confirmed' }, { key: 'ordered_not_confirmed', label: 'Ordered, not confirmed' }] },
    { key: 'needed_by_date', name: 'Needed by', dataType: 'DATE' }, { key: 'cost', name: 'Cost', dataType: 'MONETORY' }
  ] };
  const plan = planOrderImport({
    schema,
    existing: [{ record_id: 'o1', props: { po_number: 'PO-1', item: 'Worktops' } }],
    companies: [{ id: 'B1', name: 'Sonas' }],
    rows: [
      { item: 'Worktops', po_number: 'po-1', order_status: 'confirmed', needed_by_date: '03/12/2026' },
      { item: 'Appliances', po_number: 'PO-2', supplier: 'sonas', cost: '£1,250.50', order_status: 'Maybe' },
      { item: '', po_number: '' },
      { item: 'Handles', po_number: 'PO-2' },
      { item: 'Paint', supplier: 'Nobody Ltd', needed_by_date: 'next week' }
    ]
  });
  assert.deepEqual(plan.map((p) => p.action), ['update', 'add', 'skip', 'skip', 'add']);
  assert.equal(plan[0].recordId, 'o1'); assert.deepEqual(plan[0].props, { order_status: 'confirmed', needed_by_date: '2026-12-03' });
  assert.equal(plan[1].supplierId, 'B1'); assert.deepEqual(plan[1].props.cost, { currency: 'default', value: 1250.5 });
  assert.equal(plan[1].props.order_status, undefined); assert.match(plan[1].notes[0], /"Maybe" is not one of its options/);
  assert.match(plan[2].reason, /No item name/); assert.match(plan[3].reason, /twice/);
  assert.equal(plan[4].supplierId, null); assert.equal(plan[4].notes.length, 2);
});

test('import: a saved mapping keeps only real fields and sane headings', () => {
  assert.deepEqual(ops.cleanMapping({ 'PO No.': 'po_number', Notes: '', Evil: 'drop_table', '': 'item' }, ['po_number', 'item']), { 'PO No.': 'po_number', Notes: '' });
  assert.deepEqual(ops.cleanMapping(null, ['item']), {});
});

test('people dropdowns: users by sign-in email, a new pick added to GHL', async () => {
  const { missingPeople, peopleOptions, PEOPLE_FIELDS } = await import('../opsSpec.js');
  const schema = { fields: [
    { key: 'project_manager', name: 'Project manager', dataType: 'SINGLE_OPTIONS', options: [{ key: 'placeholder_user', label: 'Placeholder user (replace with sign-in emails)' }, { key: 'ann_x_com', label: 'ann@x.com' }] },
    { key: 'install_team', name: 'Install team', dataType: 'SINGLE_OPTIONS', options: [] },
    { key: 'workshop', name: 'Workshop', dataType: 'SINGLE_OPTIONS', options: [{ key: 'w1', label: 'Workshop 1' }] }
  ] };
  const users = [{ id: 'U1', name: 'Ann', email: 'ann@x.com' }, { id: 'U2', name: 'Bo', email: 'Bo@X.com' }];
  assert.ok(PEOPLE_FIELDS.project.includes('install_team') && PEOPLE_FIELDS.remedial.includes('assigned_fitter'));
  // Ann is an option already; Bo is a user not yet an option; a stranger's email and a non-people field are left alone.
  const miss = missingPeople(schema, 'project', { project_manager: 'ann@x.com', install_team: 'bo@x.com', workshop: 'nobody@x.com' }, users);
  assert.deepEqual(miss.map((m) => [m.field.key, m.email]), [['install_team', 'bo@x.com']]);
  assert.deepEqual(missingPeople(schema, 'project', { install_team: 'stranger@y.com' }, users), []);
  // The hub's choices: the field's own (named), then every other user by email.
  const opts = peopleOptions(schema.fields[0].options, users);
  assert.deepEqual(opts.map((o) => o.label), ['Placeholder user (replace with sign-in emails)', 'Ann (ann@x.com)', 'Bo (Bo@X.com)']);
  assert.equal(opts[1].key, 'ann_x_com');
  assert.equal(opts[2].key, 'Bo@X.com');
});

test('adding a dropdown option resends every option (GHL replaces the list)', async () => {
  const ghl = await import('../ghlClient.js');
  const { addFieldOption, optionKey } = await import('../opsGhl.js');
  assert.equal(optionKey('James@EverGreen.co.uk'), 'james_evergreen_co_uk');
  assert.ok(typeof addFieldOption === 'function' && typeof ghl.ghlRequest === 'function');
});

test('a project or remedial can have a company: set, change, remove, and on create', () => {
  const src = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  assert.match(src, /operationsRouter\.put\('\/jobs\/:id\/company'/);
  // One company: the new link first, then the others go; null removes it.
  assert.match(src, /async function setOneCompany\(locationId, install, assoc, row, businessId\)/);
  assert.match(src, /if \(businessId && !existing\.some\(has\)\) await link\(/);
  // New project and Log remedial take one; a remedial falls back to its project's.
  assert.match(src, /if \(body\.businessId\) \{\n\s+try \{ await setJobCompany\(locationId, install, schemas, row, String\(body\.businessId\)\)/);
  assert.match(src, /const companyId = body\.businessId \? String\(body\.businessId\) : await withTenant/);
});

test('moving a job back reopens the steps of the stage it returns to', async () => {
  const { stepsToReopen, stepsLeftBehind } = await import('../../routes/operations.js');
  const taskSchema = { fields: [{ key: 'status', dataType: 'SINGLE_OPTIONS', options: [{ key: 'todo', label: 'To do' }, { key: 'done', label: 'Done' }] }] };
  const step = (id, stage, status) => ({ record_id: id, stage, props: { stage_step: ['yes'], status } });
  const tasks = [step('a', 'planning', 'done'), step('b', 'planning', 'todo'), step('c', 'sign_off', 'done'), { record_id: 'd', stage: 'planning', props: { status: 'done' } }];
  // Only planning's done STEPS (not a plain task, not another stage's).
  assert.deepEqual(stepsToReopen(tasks, taskSchema, 'planning').map((t) => t.record_id), ['a']);
  // Moving forward still closes the open steps left behind.
  assert.deepEqual(stepsLeftBehind(tasks, taskSchema, 'sign_off').map((t) => t.record_id), ['b']);
  const src = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  assert.match(src, /const reopened = back \? await reopenStageSteps\(/);
  assert.match(src, /operationsRouter\.get\('\/suppliers'/);
});

test('the job timeline: notes at the time they were added, by who added them; contacts can be removed', async () => {
  const { noteTime, opsNoteRow } = await import('../../routes/operations.js');
  // Added today: the moment it was added, not 00:00.
  assert.equal(noteTime({ date: '2026-12-04', createdAt: '2026-12-04T14:28:00Z' }), '2026-12-04T14:28:00.000Z');
  // Dated another day: that day.
  assert.equal(noteTime({ date: '2026-12-01', createdAt: '2026-12-04T14:28:00Z' }), '2026-12-01');
  // As the database gives it: a Date, not a string (it read 00:00 live, 9 Dec).
  assert.equal(noteTime({ date: '2026-12-09', createdAt: new Date('2026-12-09T11:42:00Z') }), '2026-12-09T11:42:00.000Z');
  assert.equal(noteTime({ date: '2026-12-09', createdAt: null }), '2026-12-09');
  assert.equal(opsNoteRow({ id: 'n1', title: 'Site', by: 'James Stevens', createdAt: '2026-12-04T14:28:00Z' }).senderName, 'James Stevens');
  const src = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  assert.match(src, /operationsRouter\.delete\('\/jobs\/:id\/contacts\/:contactId'/);
  // Emails, notes and time only (James, 4 Dec).
  assert.doesNotMatch(src, /opsTaskRows|stageMoveRow|createdRow/);
  assert.match(src, /opsNoteRow\(\{ \.\.\.n, createdAt: n\.createdAt \|\| added\.get\(n\.id\) \|\| null, by: authors\.get\(n\.id\) \|\| \(isPlaceholderOption/);
});

test('remedials: an unpaid additional payment needs attention', async () => {
  const { additionalOwed, needsAttention } = await import('../opsLogic.js');
  const schema = { fields: [
    { key: 'additional_payment_required', dataType: 'SINGLE_OPTIONS', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }] },
    { key: 'additional_payment_received', dataType: 'SINGLE_OPTIONS', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }] }
  ] };
  const owed = { additional_payment_required: 'yes', additional_payment_amount: { value: 350, currency: 'default' }, additional_payment_received: 'no' };
  assert.deepEqual(additionalOwed(owed, schema), { amount: 350 });
  assert.equal(additionalOwed({ ...owed, additional_payment_received: 'yes' }, schema), null);
  assert.equal(additionalOwed({ additional_payment_required: 'no' }, schema), null);
  const att = needsAttention({ kind: 'remedial', props: owed, schema, today: '2026-12-04' });
  assert.equal(att[0].problem, 'Additional payment £350 not received');
  assert.equal(att[0].severe, true);
  assert.equal(needsAttention({ kind: 'project', props: owed, schema, today: '2026-12-04' }).length, 0);
});

test('adding a person to a dropdown never flags the whole sub-account (Blakes, 7 Dec)', () => {
  const ghl = read('../opsGhl.js');
  const fn = ghl.slice(ghl.indexOf('export async function addFieldOption'), ghl.indexOf('export const optionKey'));
  // Both the read and the write: a refusal means "may not change fields",
  // not "the connection died" — so no reconnect flag, no "no working connection".
  assert.equal((fn.match(/scopeOptional: true/g) || []).length, 2);
  const route = read('../../routes/operations.js');
  assert.match(route, /Deal Hub is not yet allowed to add people to that field\. Ask your admin to reconnect Deal Hub with the custom fields permission\. Nothing was saved\./);
  assert.doesNotMatch(read('../opsSync.js'), /reconnect the app in GHL/);
});

test('people dropdowns: an option added by hand under a rewritten key is that user (Blakes, 7 Dec)', async () => {
  const { missingPeople, peopleOptions, pointPeopleAtOptions, optionForEmail } = await import('../opsSpec.js');
  // As Blakes holds it: name labels, keys with the "@" stripped by the CRM.
  const options = [
    { key: 'placeholder_user', label: 'Placeholder user (replace with sign-in emails)' },
    { key: 'jamesevergreenjunction.co', label: 'James .Co' },
    { key: 'jamesevergreenjunction.co.uk', label: 'james .co.uk' }
  ];
  const schema = { fields: [{ key: 'project_manager', name: 'Project manager', dataType: 'SINGLE_OPTIONS', options }] };
  const users = [
    { id: 'U1', name: 'James .Co', email: 'james@evergreenjunction.co' },
    { id: 'U2', name: 'james .co.uk', email: 'james@evergreenjunction.co.uk' },
    { id: 'U3', name: 'Ann', email: 'ann@x.com' }
  ];
  // .co and .co.uk stay apart.
  assert.equal(optionForEmail(options, 'james@evergreenjunction.co').key, 'jamesevergreenjunction.co');
  assert.equal(optionForEmail(options, 'james@evergreenjunction.co.uk').key, 'jamesevergreenjunction.co.uk');
  assert.equal(optionForEmail(options, 'James .Co'), null, 'a name is not an email');
  // One row per person: the existing options named, then users not in it yet.
  const opts = peopleOptions(options, users);
  assert.deepEqual(opts.map((o) => [o.key, o.label]), [
    ['placeholder_user', 'Placeholder user (replace with sign-in emails)'],
    ['jamesevergreenjunction.co', 'James .Co (james@evergreenjunction.co)'],
    ['jamesevergreenjunction.co.uk', 'james .co.uk (james@evergreenjunction.co.uk)'],
    ['ann@x.com', 'Ann (ann@x.com)']
  ]);
  // Picked by email, saved as the existing option, nothing added.
  const patch = pointPeopleAtOptions(schema, 'project', { project_manager: 'james@evergreenjunction.co' });
  assert.equal(patch.project_manager, 'jamesevergreenjunction.co');
  assert.deepEqual(missingPeople(schema, 'project', { project_manager: 'james@evergreenjunction.co' }, users), []);
  assert.deepEqual(missingPeople(schema, 'project', { project_manager: 'ann@x.com' }, users).map((m) => m.email), ['ann@x.com']);
});

test('people: a project person is carried onto a remedial as the user, not the project key (Blakes, 7 Dec)', async () => {
  const { userForPeopleValue, peopleAsEmails } = await import('../opsSpec.js');
  const users = [
    { id: 'U1', name: 'James Stevens', email: 'james@evergreenjunction.com' },
    { id: 'U2', name: 'J srini', email: 'jaladanki@evergreenjunction.com' }
  ];
  // The project's option, keyed the CRM's way; the remedial has no such key.
  const pm = { key: 'project_manager', name: 'Project manager', dataType: 'SINGLE_OPTIONS', options: [
    { key: 'jamesevergreenjunction.com', label: 'James Stevens' },
    { key: 'jaladanki_evergreenjunction_com', label: 'jaladanki@evergreenjunction.com' },
    { key: 'placeholder_user', label: 'Placeholder user (replace with sign-in emails)' }
  ] };
  assert.equal(userForPeopleValue(pm, 'jamesevergreenjunction.com', users).email, 'james@evergreenjunction.com');
  assert.equal(userForPeopleValue(pm, 'jaladanki_evergreenjunction_com', users).email, 'jaladanki@evergreenjunction.com');
  assert.equal(userForPeopleValue(pm, 'placeholder_user', users), null);
  assert.equal(userForPeopleValue(pm, '', users), null);

  // Read as emails, whatever the label; the cached schemas are untouched.
  const schemas = { project: { objectKey: 'p', fields: [pm, { key: 'workshop', dataType: 'SINGLE_OPTIONS', options: [{ key: 'w1', label: 'Workshop 1' }] }] } };
  const asRead = peopleAsEmails(schemas, users);
  assert.deepEqual(asRead.project.fields[0].options.map((o) => o.label),
    ['james@evergreenjunction.com', 'jaladanki@evergreenjunction.com', 'Placeholder user (replace with sign-in emails)']);
  assert.equal(asRead.project.fields[1].options[0].label, 'Workshop 1', 'not a people field');
  assert.equal(pm.options[0].label, 'James Stevens', 'cache not changed');

  const route = read('../../routes/operations.js');
  assert.match(route, /const warnings = await carryProjectTeam\(locationId, schemas, project, props\)/);
  assert.doesNotMatch(route, /\['site_address', 'postcode', 'project_manager'/);
  assert.match(route, /peopleAsEmails\(cached, await subAccountUsers\(locationId\)\)/);
});

test('people: a save reads the field\'s options from the CRM, not the cache (Blakes, 9 Dec)', () => {
  const ghl = read('../opsGhl.js');
  assert.match(ghl, /export async function readFieldOptions\(install, field\)/);
  const fn = ghl.slice(ghl.indexOf('export async function readFieldOptions'), ghl.indexOf('export async function addFieldOption'));
  assert.match(fn, /scopeOptional: true/);
  assert.match(fn, /return null;\n  \}\n\}/, 'unreadable → the cache is used');
  const route = read('../../routes/operations.js');
  const add = route.slice(route.indexOf('async function addPeopleOptions'), route.indexOf('// ── Writes'));
  assert.ok(add.indexOf('readFieldOptions(install, f)') < add.indexOf('pointPeopleAtOptions(schema, kind, patch)'), 'live options before matching');
  assert.match(add, /if \(stale\) getSchemas\(locationId, \{ force: true \}\)/);
});

// Ticket, 9 Dec: a part delivery on 23 Dec (blocked time on the Orders
// calendar, titled "R-J000008-02 · Delivery · …") showed as the remedial's
// Visit. Every visit lookup leaves blocked time out.
test('a delivery on the Orders calendar is never read as a visit', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  assert.match(src, /const VISITS_ONLY = "coalesce\(event_kind, 'appointment'\) <> 'blocked'";/);
  const queries = src.split('FROM appointments').slice(1).map((q) => q.slice(0, 200));
  assert.ok(queries.length >= 4);
  for (const q of queries) assert.match(q, /\$\{VISITS_ONLY\}/, q);
});

// Blakes, 9 Dec: J000008's People card called the architect "Client" after
// one Refresh and the customer after the next.
test('the client is first and the order never changes', async () => {
  const { orderContacts } = await import('../../routes/operations.js');
  const laura = { id: 'c-laura', relationId: 'r2', name: 'laura bell (test)' };
  const arch = { id: 'c-arch', relationId: 'r1', name: 'test architect' };
  const x = { id: 'c-x', relationId: 'r3', name: 'someone' };
  // The won deal's contact is the client, whatever order they arrive in.
  assert.deepEqual(orderContacts([arch, x, laura], 'c-laura').map((c) => c.id), ['c-laura', 'c-arch', 'c-x']);
  assert.deepEqual(orderContacts([x, laura, arch], 'c-laura').map((c) => c.id), ['c-laura', 'c-arch', 'c-x']);
  // No deal: first linked first.
  assert.deepEqual(orderContacts([x, laura, arch]).map((c) => c.id), ['c-arch', 'c-laura', 'c-x']);
  const src = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  assert.match(src, /entry\.contacts = orderContacts\(entry\.contacts, entry\.dealContactId\)/);
});

// Blakes, 9 Dec: contact type offered only Lead and Customer, so Architect,
// Builder etc. could not be set. The sub-account's own Contact Type field
// is offered and shown instead.
test('the sub-account\'s own Contact Type is offered and shown as the role', async () => {
  const { shapeTypeField } = await import('../../routes/contacts.js');
  const { roleText } = await import('../../routes/operations.js');
  assert.deepEqual(shapeTypeField({ field_id: 'f1', field_key: 'contact.contact_type', display_name: 'Contact Type', field_type: 'MULTIPLE_OPTIONS', options: { values: ['Builder', 'Homeowner', 'Architect'] } }),
    { id: 'f1', key: 'contact.contact_type', name: 'Contact Type', multi: true, options: ['Builder', 'Homeowner', 'Architect'] });
  assert.equal(shapeTypeField(null), null);
  assert.equal(shapeTypeField({ field_id: 'f', field_type: 'SINGLE_OPTIONS', options: { values: [{ label: 'Architect' }] } }).multi, false);
  assert.equal(roleText('["Architect","Builder"]'), 'Architect, Builder');
  assert.equal(roleText('Architect'), 'Architect');
  assert.equal(roleText(''), null);
  const ops = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  assert.match(ops, /role: roleText\(c\.type_field\) \|\| c\.contact_type \|\| null/);
});

// 10 Dec: Milestones shows each booking's calendar details — the customer
// and how to reach them, all-day days, the address and the note.
test('a job booking carries its customer, days, address and note', async () => {
  const { shapeBooking } = await import('../../routes/operations.js');
  const b = shapeBooking({ appointment_id: 'a1', title: 'J000002 · 1st fix', starts_at: '2026-12-10T14:00:00Z', ends_at: '2026-12-10T14:30:00Z',
    assigned_user_name: 'James .Co', appointment_status: 'confirmed', address: '4 Holland Park', notes: '  side gate ', contact_id: 'c1',
    first_name: 'Laura', last_name: 'Bell (test)', email: 'laura.bell.test@example.com', phone: '+447700900123' });
  assert.deepEqual(b.customer, { id: 'c1', name: 'Laura Bell (test)', email: 'laura.bell.test@example.com', phone: '+447700900123' });
  assert.equal(b.notes, 'side gate');
  assert.equal(b.allDay, undefined);
  const all = shapeBooking({ appointment_id: 'a2', starts_at: '2026-12-28T00:00:00Z', ends_at: '2026-12-30T00:00:00Z', contact_id: null });
  assert.equal(all.allDay, true);
  assert.equal(all.firstDay, '2026-12-28');
  assert.equal(all.lastDay, '2026-12-29');
  assert.equal(all.customer, null);
});

// Blakes, 10 Dec (bug 1): an order line could not be given an owner. The
// owner is GHL's record Owner — one user id — kept in props under __owner.
test('an order line carries its record Owner', async () => {
  const { shapeRecord } = await import('../opsGhl.js');
  const { rowFromRecord, OWNER_KEY } = await import('../opsStore.js');
  const { ownerIdOf } = await import('../../routes/operations.js');
  const rec = shapeRecord({ record: { id: 'o1', owner: ['u-james'], properties: { item: 'hoover' } } });
  assert.deepEqual(rec.owner, ['u-james']);
  const row = rowFromRecord('order', rec, null);
  assert.deepEqual(row.props[OWNER_KEY], ['u-james']);
  assert.equal(row.props.item, 'hoover');
  assert.equal(ownerIdOf(row.props), 'u-james');
  // A record read without an owner says nothing about it.
  assert.equal(shapeRecord({ id: 'o2', properties: {} }).owner, undefined);
  assert.equal(OWNER_KEY in rowFromRecord('order', shapeRecord({ id: 'o2', properties: {} }), null).props, false);
  assert.equal(ownerIdOf({ [OWNER_KEY]: [] }), null);
});

test('the owner is sent as GHL owner, and a copy without one keeps ours', async () => {
  const { readFileSync } = await import('node:fs');
  const ghl = readFileSync(new URL('../opsGhl.js', import.meta.url), 'utf8');
  assert.match(ghl, /const ownerBody = \(owner\) => \(Array\.isArray\(owner\) \? \{ owner \} : null\)/);
  const store = readFileSync(new URL('../opsStore.js', import.meta.url), 'utf8');
  assert.match(store, /EXCLUDED\.props \? '__owner' OR NOT \(ops_records\.props \? '__owner'\)/);
  const routes = readFileSync(new URL('../../routes/operations.js', import.meta.url), 'utf8');
  assert.match(routes, /That person is not a user of this sub-account/);
  assert.match(routes, /Your CRM did not take the owner/);
});

// Blakes, 11 Dec: a one-day all-day booking on Thu 10 ends at 00:00 Fri 11.
// Fetched for Fri 11 with `ends_at >= from`, it was counted in the sidebar
// (James .Co 3) on a board that showed nobody booked.
test('the calendar range leaves out a booking that ends as the day begins', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../../routes/appointments.js', import.meta.url), 'utf8')
  assert.ok(src.includes("'(COALESCE(a.ends_at, a.starts_at) > $2 OR a.starts_at >= $2)'"))
  assert.ok(!src.includes("'COALESCE(a.ends_at, a.starts_at) >= $2'"))
})
