// /api/ops — the Operations Hub, on GHL custom objects.
// See docs/operations-hub-plan.md §0.
//
// GHL is the record: six custom objects (projects, remedials, ops tasks, ops
// notes, order lines, time entries). Reads come from Deal Hub's copy
// (ops_records / ops_relations, kept current by services/opsSync.js); every
// write goes to GHL first and is copied back only once GHL accepts it.
//
// Switched on per sub-account (and optionally per user) by a row in
// location_features — the guard below refuses everything else with
// 403 ops_disabled, so hiding the menu is not the only protection.

import express from 'express';
import { withTenant } from '../db.js';
import { sessionOrMcp } from './mcpCaller.js';
import { logger } from '../utils/logger.js';
import { hasFeature } from '../services/locationFeatures.js';
import { messageTimelineRow } from './deals.js';
import { auditTrail, noteAudit, describeAudit } from '../services/auditLog.js';
import { askOps, jobNumbersIn } from '../services/ai/opsAsk.js';
import { planOrderImport, ORDER_IMPORT_FIELDS, MAX_IMPORT_ROWS } from '../services/opsImport.js';
import { isConfigured as aiConfigured } from '../services/ai/claudeClient.js';

// The audit log's names for the hub's records. Ops tasks and notes are not
// GHL's own tasks and notes, so they are named apart from them.
const AUDIT_TYPE = { project: 'project', remedial: 'remedial', task: 'ops_task', note: 'ops_note', order: 'order_line', time: 'time_entry' };
export const auditType = (kind) => AUDIT_TYPE[kind] || kind;

/** The fields a write actually changed, as { field: { from, to } }. Pure. */
export function changeSet(before, sent) {
  const out = {};
  for (const [k, v] of Object.entries(sent || {})) {
    const was = before?.[k] ?? null;
    if (JSON.stringify(was) !== JSON.stringify(v ?? null)) out[k] = { from: was, to: v ?? null };
  }
  return out;
}

/** The title-ish name of a record, for a row a person can read. */
const nameOf = (row) => row?.number || row?.props?.task_title || row?.props?.note_title || row?.props?.item || row?.props?.entry_title || null;
import {
  KINDS, JOB_KINDS, CHILD_KINDS, JOB_FACTS, CHILD_FIELDS, OWNER_FIELDS,
  fieldMap, stagesOf, nextStage, findOption, toGhl, OpsValueError, templateSteps,
  nextJobNumber, nextRemedialNumber, parseHours, fromGhl, isTicked,
  PEOPLE_FIELDS, missingPeople, peopleOptions, isPlaceholderOption, pointPeopleAtOptions,
  peopleAsEmails, userForPeopleValue
} from '../services/opsSpec.js';
import {
  shapeJob, readFacts, labelOf, isMine, isoDay, taskIsDone, isStepFor, stageComplete,
  parentTypeValue, doneStatusKey, todoStatusKey, stepCheckboxValue, deliveriesOf, paymentsOf,
  orderState
} from '../services/opsLogic.js';
import {
  getSchemas, fullSync, syncState, installFor, syncRelationsFor, OpsSetupError
} from '../services/opsSync.js';
import { createRecord, updateRecord, deleteRecord, createRelation, deleteRelation, addFieldOption, readFieldOptions } from '../services/opsGhl.js';
import { syncOrderCalendar, ordersCalendarId, setOrdersCalendarId, orderCalendarStatus } from '../services/opsOrderCalendar.js';
import { allDayDays } from '../services/opsOrderEvents.js';
import { ghlRequest } from '../services/ghlClient.js';
import { namesFor } from './audit.js';
import {
  listRecords, getRow, upsertRecord, markDeleted, relationsOf, upsertRelation, deleteRelationRow, findByNumber, OWNER_KEY
} from '../services/opsStore.js';

export const operationsRouter = express.Router();
// A dashboard session, or a person's Claude through the EGJ MCP (mcpCaller.js).
operationsRouter.use(sessionOrMcp);
// Every change below is in the audit log (services/auditLog.js): each route
// names the record it changed and how, and the changes a request makes by
// itself — stage steps closed or made, a stage moved on — get rows too.
operationsRouter.use(auditTrail());

// The one route that answers while the feature is off — the dashboard
// already learns this at sign-in; this is for a re-check.
operationsRouter.get('/enabled', async (req, res, next) => {
  try {
    res.json({ enabled: await hasFeature(req.locationId, 'operations', req.session?.userId) });
  } catch (err) { next(err); }
});

// Everything below needs the Operations Hub switched on for this user here.
operationsRouter.use(async (req, res, next) => {
  try {
    if (await hasFeature(req.locationId, 'operations', req.session?.userId)) return next();
    return res.status(403).json({
      error: 'The Operations Hub is not switched on for you in this sub-account.',
      reason: 'ops_disabled'
    });
  } catch (err) {
    return next(err);
  }
});

// A job may be named by its number (J000123, R-J000123-01) as well as its
// record id — the EGJ MCP's Claude knows jobs by number. A number is turned
// into the record id here, once, for every /jobs/:id route.
export const JOB_NUMBER_RE = /^(R-)?J\d{3,}(-\d{1,3})?$/i;
operationsRouter.param('id', async (req, res, next, id) => {
  if (!JOB_NUMBER_RE.test(String(id || ''))) return next();
  try {
    const row = await withTenant(req.locationId, async (client) => (await client.query(
      `SELECT record_id FROM ops_records
        WHERE location_id = $1 AND kind IN ('project', 'remedial') AND deleted_at IS NULL AND lower(number) = lower($2)
        LIMIT 1`, [req.locationId, String(id)]
    )).rows[0]);
    if (row) req.params.id = row.record_id;
    return next();
  } catch (err) { return next(err); }
});

// ── Errors ───────────────────────────────────────────────────────────

class OpsError extends Error {
  constructor(message, status = 400, field = null, reason = null) {
    super(message);
    this.status = status;
    this.field = field;
    this.reason = reason;
  }
}

/** GHL's own words for a refused write, when it gave any. */
export function ghlRefusal(err) {
  const status = err?.response?.status;
  if (!status || status >= 500) return null;
  const d = err.response.data || {};
  const msg = Array.isArray(d.message) ? d.message.join('; ') : (d.message || d.msg || d.error || '');
  return { status: status === 401 || status === 403 ? 403 : 422, message: msg ? `Your CRM refused that: ${msg}` : 'Your CRM refused that change.' };
}

function sendError(res, next, err, what, ctx) {
  if (err instanceof OpsError || err instanceof OpsValueError || err instanceof OpsSetupError) {
    return res.status(err.status || 400).json({ error: err.message, field: err.field || null, reason: err.reason || null });
  }
  if (err?.code === 'GHL_SCOPE_MISSING') {
    return res.status(403).json({ error: 'Deal Hub needs the custom-object permissions in this sub-account — ask your admin to reconnect Deal Hub.', reason: 'scope_missing' });
  }
  const refused = ghlRefusal(err);
  if (refused) {
    logger.warn({ err, ...ctx }, `${what}: refused by GHL`);
    return res.status(refused.status).json({ error: refused.message, reason: 'ghl_refused' });
  }
  logger.error({ err, ...ctx }, `${what} failed`);
  return next(err);
}

const today = () => isoDay(Date.now());

// ── Loading everything a screen needs ────────────────────────────────
//
// One pass over the copy: every job, task, order line, note and time entry,
// their relations, and the contacts / companies / deals those point at.
// Sub-accounts have tens of projects, so this is cheap and keeps every
// screen's numbers consistent with each other.

async function loadCtx(locationId, { userId } = {}) {
  const cached = await getSchemas(locationId);
  if (!cached.project || !cached.remedial) {
    throw new OpsError('The Projects and Remedials custom objects were not found in this sub-account. Set them up in your CRM (Settings → Objects), then Sync now.', 409, null, 'objects_missing');
  }
  // First visit: nothing copied yet — fetch it now rather than show empty lists.
  const state = await syncState(locationId);
  if (!state.lastSyncAt) await fullSync(locationId);
  // A person reads as their sign-in email, whatever the CRM keyed or
  // labelled their option ('James Stevens', 'jamesx.co'), so the hub shows
  // one name for them and its people filters match (Blakes, 7 Dec).
  const schemas = peopleAsEmails(cached, await subAccountUsers(locationId));

  return withTenant(locationId, async (client) => {
    const rows = await listRecords(client, locationId, ['project', 'remedial', 'task', 'order', 'note', 'time']);
    const ids = rows.filter((r) => r.kind === 'project' || r.kind === 'remedial' || r.kind === 'order').map((r) => r.record_id);
    const rels = await relationsOf(client, locationId, ids);
    const otherIds = [...new Set(rels.flatMap((r) => [r.first_id, r.second_id]))];

    // One client, one query at a time (pg refuses overlapping queries).
    const rowsOf = async (sql, params) => (otherIds.length ? (await client.query(sql, params)).rows : []);
    const contacts = await rowsOf(
      `SELECT contact_id, first_name, last_name, email, phone, contact_type, address1, city, postal_code,
              COALESCE(custom_fields->>'contact_type', custom_fields->>'contact.contact_type') AS type_field
         FROM contacts WHERE location_id = $1 AND contact_id = ANY($2) AND deleted_at IS NULL`, [locationId, otherIds]);
    const businesses = await rowsOf(
      'SELECT business_id, name, email, phone FROM businesses WHERE location_id = $1 AND business_id = ANY($2)', [locationId, otherIds]);
    const opps = await rowsOf(
      `SELECT opportunity_id, name, status, monetary_value, contact_id, pipeline_name, current_stage_name
         FROM opportunities WHERE location_id = $1 AND opportunity_id = ANY($2)`, [locationId, otherIds]);
    const me = userId
      ? (await client.query('SELECT user_id, name, email FROM users WHERE location_id = $1 AND user_id = $2', [locationId, userId])).rows[0] || null
      : null;

    const contactById = new Map(contacts.map((c) => [c.contact_id, c]));
    const businessById = new Map(businesses.map((b) => [b.business_id, b]));
    const oppById = new Map(opps.map((o) => [o.opportunity_id, o]));
    const recordById = new Map(rows.map((r) => [r.record_id, r]));

    // Each record's links, classified by what the other end turned out to be.
    const linksOf = new Map();
    for (const r of rels) {
      for (const [self, other] of [[r.first_id, r.second_id], [r.second_id, r.first_id]]) {
        if (!recordById.has(self)) continue;
        const entry = linksOf.get(self) || { contacts: [], companies: [], opportunity: null, records: [] };
        if (contactById.has(other)) entry.contacts.push({ relationId: r.relation_id, ...shapeContact(contactById.get(other)) });
        else if (businessById.has(other)) entry.companies.push({ relationId: r.relation_id, id: other, name: businessById.get(other).name, email: businessById.get(other).email, phone: businessById.get(other).phone });
        else if (oppById.has(other)) { entry.opportunity = shapeOpp(oppById.get(other)); entry.dealContactId = oppById.get(other).contact_id || null; }
        else if (recordById.has(other)) entry.records.push(other);
        linksOf.set(self, entry);
      }
    }
    // The client first, always the same one (see orderContacts).
    for (const entry of linksOf.values()) {
      entry.contacts = orderContacts(entry.contacts, entry.dealContactId);
      delete entry.dealContactId;
    }

    const children = new Map();
    for (const r of rows) {
      if (!CHILD_KINDS.includes(r.kind) || !r.parent_number) continue;
      const kinds = r.parent_kind ? [r.parent_kind] : ['project', 'remedial'];
      for (const k of kinds) {
        const key = `${k}:${r.parent_number.toLowerCase()}`;
        const c = children.get(key) || { task: [], order: [], note: [], time: [] };
        c[r.kind].push(r);
        children.set(key, c);
      }
    }
    const kidsOf = (job) => children.get(`${job.kind}:${String(job.number || '').toLowerCase()}`) || { task: [], order: [], note: [], time: [] };

    const stages = { project: stagesOf(schemas.project, 'project'), remedial: stagesOf(schemas.remedial, 'remedial') };
    const supplierOf = (orderRow) => linksOf.get(orderRow.record_id)?.companies?.[0]?.name || null;
    const t = today();

    const shaped = new Map();
    const shape = (row) => {
      if (shaped.has(row.record_id)) return shaped.get(row.record_id);
      const kids = kidsOf(row);
      const links = linksOf.get(row.record_id) || { contacts: [], companies: [], opportunity: null, records: [] };
      const job = shapeJob(row.kind, row, {
        schemas, stages: stages[row.kind], orders: kids.order, tasks: kids.task, today: t, supplierOf,
        client: links.contacts[0] ? { id: links.contacts[0].id, name: links.contacts[0].name } : null
      });
      job.mine = (OWNER_FIELDS[row.kind] || []).some((f) => isMine(schemas[row.kind], f, row.props?.[f], me));
      shaped.set(row.record_id, job);
      return job;
    };

    return { schemas, rows, recordById, linksOf, kidsOf, stages, supplierOf, shape, me, today: t };
  });
}

/**
 * A job's people in a fixed order, client first (Blakes, 9 Dec). The People
 * card calls the first one "Client" and Book a visit books with them, but
 * the links came back in whatever order the database gave: after one
 * Refresh the architect was the Client, after the next the customer. The
 * won deal's contact is the client; the rest follow in the order they were
 * linked (relation ids rise with time). Pure.
 */
export function orderContacts(contacts, dealContactId = null) {
  return [...(contacts || [])].sort((a, b) => {
    const ca = dealContactId && a.id === dealContactId ? 0 : 1;
    const cb = dealContactId && b.id === dealContactId ? 0 : 1;
    return (ca - cb) || String(a.relationId || '').localeCompare(String(b.relationId || '')) || String(a.id).localeCompare(String(b.id));
  });
}

/** A Contact Type value as text: a multi-select comes back as a JSON list. Pure. */
export function roleText(v) {
  if (v == null || v === '') return null;
  let list = v;
  if (typeof v === 'string' && v.trim().startsWith('[')) {
    try { list = JSON.parse(v); } catch { list = v; }
  }
  const out = (Array.isArray(list) ? list : String(list).split(',')).map((x) => String(x).trim()).filter(Boolean);
  return out.length ? out.join(', ') : null;
}

function shapeContact(c) {
  return {
    id: c.contact_id,
    name: [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || c.phone || 'Contact',
    email: c.email || null,
    phone: c.phone || null,
    // Their part in the job — Architect, Builder — from the sub-account's
    // own Contact Type field when it has one; GHL's Lead/Customer otherwise.
    role: roleText(c.type_field) || c.contact_type || null,
    address: [c.address1, c.city].filter(Boolean).join(', ') || null,
    postcode: c.postal_code || null
  };
}

function shapeOpp(o) {
  return {
    id: o.opportunity_id,
    name: o.name,
    status: o.status,
    value: o.monetary_value == null ? null : Number(o.monetary_value),
    pipeline: o.pipeline_name,
    stage: o.current_stage_name
  };
}

const jobsOf = (ctx, kind) => ctx.rows.filter((r) => r.kind === kind);

function brief(j) {
  return { id: j.id, kind: j.kind, number: j.number, address: j.address, postcode: j.postcode, name: j.name };
}

// ── Meta: stages, fields and options for the dashboard ───────────────

operationsRouter.get('/meta', async (req, res, next) => {
  try {
    const schemas = await getSchemas(req.locationId);
    const fields = {};
    for (const kind of Object.keys(KINDS)) {
      fields[kind] = (schemas[kind]?.fields || []).map((f) => ({ key: f.key, name: f.name, dataType: f.dataType, options: f.options }));
    }
    const me = await withTenant(req.locationId, async (client) => {
      const { rows: [u] } = await client.query('SELECT user_id, name, email FROM users WHERE location_id = $1 AND user_id = $2', [req.locationId, req.session?.userId || '']);
      return u ? { id: u.user_id, name: u.name, email: u.email } : { id: req.session?.userId || null, name: null, email: null };
    });
    // The sub-account's people, for the hub's people filters (PM, designer,
    // fitter, who a task is for): a filter lists everyone, not only the
    // names that happen to be on a record already.
    const people = await subAccountUsers(req.locationId);
    const users = people.filter((u) => u.name).map((u) => ({ id: u.id, name: u.name, email: u.email }));
    // The people dropdowns offer every user by sign-in email, not only the
    // options the GHL field has so far (a placeholder, at first).
    for (const kind of Object.keys(fields)) {
      for (const f of fields[kind]) {
        if ((PEOPLE_FIELDS[kind] || []).includes(f.key) && ['SINGLE_OPTIONS', 'RADIO'].includes(f.dataType)) {
          f.options = peopleOptions(f.options, people);
          f.people = true;
        }
      }
    }
    res.json({
      users,
      stages: { project: stagesOf(schemas.project, 'project'), remedial: stagesOf(schemas.remedial, 'remedial') },
      fields,
      labels: Object.fromEntries(Object.entries(schemas).map(([k, s]) => [k, s.labels || {}])),
      me
    });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/meta', { locationId: req.locationId }); }
});

// ── Set up: what was found in GHL, and the sync ──────────────────────

export const REQUIRED = {
  project: ['project_number', 'project_pipeline_stage', ...JOB_FACTS.project],
  remedial: ['remedial_number', 'remedial_pipeline_stage', ...JOB_FACTS.remedial],
  task: [...CHILD_FIELDS.task, 'parent_type', 'parent_number'],
  note: [...CHILD_FIELDS.note, 'parent_type', 'parent_number'],
  order: [...CHILD_FIELDS.order, 'parent_type', 'parent_number'],
  time: [...CHILD_FIELDS.time, 'parent_type', 'parent_number']
};

operationsRouter.get('/setup', async (req, res, next) => {
  try {
    const schemas = await getSchemas(req.locationId, { force: req.query.refresh === '1' });
    const counts = await withTenant(req.locationId, async (client) => {
      const { rows } = await client.query(
        'SELECT kind, count(*)::int AS n FROM ops_records WHERE location_id = $1 AND deleted_at IS NULL GROUP BY kind', [req.locationId]
      );
      return Object.fromEntries(rows.map((r) => [r.kind, r.n]));
    });
    const objects = Object.entries(KINDS).map(([kind, spec]) => {
      const s = schemas[kind];
      const have = fieldMap(s);
      return {
        kind,
        objectKey: spec.objectKey,
        label: s?.labels?.plural || spec.label,
        present: Boolean(s),
        fields: s?.fields?.length || 0,
        missing: s ? REQUIRED[kind].filter((k) => !have.has(k)) : REQUIRED[kind],
        records: counts[kind] || 0,
        links: (s?.associations || []).length
      };
    });
    res.json({ objects, sync: await syncState(req.locationId), stages: { project: stagesOf(schemas.project, 'project'), remedial: stagesOf(schemas.remedial, 'remedial') } });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/setup', { locationId: req.locationId }); }
});

operationsRouter.post('/sync', async (req, res, next) => {
  try {
    const r = await fullSync(req.locationId);
    describeAudit(res, { entityType: 'ops', action: 'ops.sync', detail: r });
    res.json({ ok: true, ...r, sync: await syncState(req.locationId) });
  } catch (err) { sendError(res, next, err, 'POST /api/ops/sync', { locationId: req.locationId }); }
});

// ── Overview (s2) ────────────────────────────────────────────────────

// VISITS ARE APPOINTMENTS, NEVER BLOCKED TIME (ticket, 9 Dec). The Orders
// calendar puts each delivery in the same table as blocked time titled
// "R-J000008-02 · Delivery · …", and the job number in that title made a
// part delivery read as the remedial's Visit, and the remedial as booked.
// Deliveries come from the order lines; every visit lookup leaves blocked
// time out.
const VISITS_ONLY = "coalesce(event_kind, 'appointment') <> 'blocked'";

async function appointmentsAhead(locationId, days) {
  return withTenant(locationId, async (client) => {
    const { rows } = await client.query(
      `SELECT appointment_id, title, starts_at, ends_at, assigned_user_name, appointment_status
         FROM appointments
        WHERE location_id = $1 AND deleted_at IS NULL AND ${VISITS_ONLY}
          AND starts_at >= date_trunc('day', now()) AND starts_at < date_trunc('day', now()) + ($2 || ' days')::interval
          AND coalesce(appointment_status, '') NOT IN ('cancelled', 'invalid')
        ORDER BY starts_at`,
      [locationId, String(days)]
    );
    return rows;
  });
}

/** Which job an appointment is for: its title carries the job number. */
export function jobForTitle(title, jobsByNumber) {
  const text = String(title || '').toLowerCase();
  let best = null;
  for (const [num, job] of jobsByNumber) {
    if (num && text.includes(num.toLowerCase()) && (!best || num.length > best.number.length)) best = job;
  }
  return best;
}

const isReadyToBook = (j) => /ready.?to.?book/i.test(`${j.stage?.key} ${j.stage?.label}`);

// ── Orders calendar (Set up) ─────────────────────────────────────────
//
// The calendar order lines go on (services/opsOrderCalendar.js). Picking or
// changing it puts every dated line on it at once; clearing it takes the
// events away.

async function calendarsOf(locationId) {
  const install = await installFor(locationId);
  const { data } = await ghlRequest(install, { method: 'GET', url: '/calendars/', params: { locationId }, scopeOptional: true });
  return (Array.isArray(data?.calendars) ? data.calendars : [])
    .filter((c) => c.isActive !== false && (c.id || c._id))
    .map((c) => ({ id: c.id || c._id, name: c.name || 'Calendar', type: c.calendarType || null }));
}

operationsRouter.get('/orders-calendar', async (req, res, next) => {
  try {
    const [calendars, status] = await Promise.all([
      calendarsOf(req.locationId).catch((err) => { logger.warn({ err, locationId: req.locationId }, 'ops: calendars not read'); return null; }),
      orderCalendarStatus(req.locationId)
    ]);
    res.json({ ...status, calendars });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/orders-calendar', { locationId: req.locationId }); }
});

operationsRouter.put('/orders-calendar', async (req, res, next) => {
  const calendarId = req.body?.calendarId ? String(req.body.calendarId) : null;
  describeAudit(res, { entityType: 'ops', action: 'ops.orders_calendar', detail: { calendarId } });
  try {
    const was = await ordersCalendarId(req.locationId);
    if (calendarId) {
      const cal = (await calendarsOf(req.locationId)).find((c) => c.id === calendarId);
      if (!cal) throw new OpsError('That calendar was not found in your CRM. Check again and pick another.', 400, 'calendarId');
    }
    await setOrdersCalendarId(req.locationId, calendarId, req.session?.userId);
    const result = await syncOrderCalendar(req.locationId);
    describeAudit(res, { entityType: 'ops', action: 'ops.orders_calendar', detail: { from: was, to: calendarId, ...result } });
    res.json({ ...(await orderCalendarStatus(req.locationId)), result });
  } catch (err) { sendError(res, next, err, 'PUT /api/ops/orders-calendar', { locationId: req.locationId }); }
});

operationsRouter.get('/overview', async (req, res, next) => {
  try {
    const ctx = await loadCtx(req.locationId, { userId: req.session?.userId });
    const projects = jobsOf(ctx, 'project').map(ctx.shape);
    const remedials = jobsOf(ctx, 'remedial').map(ctx.shape);
    const mineOnly = req.query.mine === '1';
    const pick = (list) => (mineOnly ? list.filter((j) => j.mine) : list);
    const live = pick(projects.filter((j) => !j.closed));
    const openRem = pick(remedials.filter((j) => !j.closed));

    const lines = [...live, ...openRem].flatMap((j) => ctx.kidsOf(j).order.map((o) => {
      const status = labelOf(ctx.schemas.order, 'order_status', o.props?.order_status);
      return { id: o.record_id, job: brief(j), item: o.props?.item || 'Order line', supplier: ctx.supplierOf(o), state: orderState(status), status, neededBy: fromGhl({ dataType: 'DATE' }, o.props?.needed_by_date) };
    }));
    const in7 = isoDay(Date.now() + 7 * 864e5);
    const atRisk = lines.filter((l) => (l.state === 'waiting' || l.state === 'to_order') && l.neededBy && l.neededBy <= in7);
    const readyRem = openRem.filter(isReadyToBook);
    const remVisits = readyRem.length
      ? visitsFor([...projects, ...remedials], await appointmentsForNumbers(req.locationId, readyRem.map((j) => j.number)))
      : {};
    const bookedRem = new Set(readyRem.filter((j) => remVisits[j.id]?.next).map((j) => j.id));
    const toBook = [
      ...lines.filter((l) => l.state === 'to_book').map((l) => ({ what: `${l.job.number} · ${l.item}`, job: l.job, kind: 'order' })),
      // Not one already booked: its stage stays Ready to book until moved by
      // hand, but a visit on the calendar means it is no longer to book.
      ...openRem.filter((j) => isReadyToBook(j) && !bookedRem.has(j.id)).map((j) => ({ what: `${j.number} · ${j.name || 'Remedial'}`, job: brief(j), kind: 'remedial' }))
    ];

    const jobsByNumber = new Map([...projects, ...remedials].filter((j) => j.number).map((j) => [j.number, j]));
    const appts = (await appointmentsAhead(req.locationId, 14)).map((a) => {
      const job = jobForTitle(a.title, jobsByNumber);
      return job ? {
        id: a.appointment_id, job: brief(job), title: a.title, startsAt: a.starts_at, endsAt: a.ends_at,
        team: a.assigned_user_name, ready: job.attention.length === 0, readyLabel: job.attention[0]?.problem || 'Ready',
        readyTone: job.attention.length === 0 ? 'ok' : job.attention.some((x) => x.late || x.severe) ? 'bad' : 'wa'
      } : null;
    }).filter(Boolean).filter((a) => !mineOnly || jobsByNumber.get(a.job.number)?.mine);
    const firstFixes = appts.filter((a) => /1st\s*fix|first\s*fix/i.test(a.title));

    const updatesDue = [...live, ...openRem].filter((j) => j.nextUpdateDue && j.nextUpdateDue <= ctx.today)
      .map((j) => ({ job: brief(j), due: j.nextUpdateDue, last: fromGhl({ dataType: 'DATE' }, ctx.recordById.get(j.id)?.props?.last_client_update_sent) }));

    const month = ctx.today.slice(0, 7);
    const invoices = live.flatMap((j) => (j.payments || []).filter((p) => p.name !== 'Dep' && p.date && p.date.startsWith(month))
      .map((p) => ({ job: brief(j), invoice: p.name === 'Order' ? 'Order invoice' : 'Final invoice', amount: p.amount, date: p.date, state: p.state, status: p.label || 'Not raised' })));

    res.json({
      today: ctx.today,
      me: ctx.me ? { name: ctx.me.name } : null,
      kpis: {
        liveProjects: live.length,
        totalProjects: pick(projects).length,
        firstFixes: firstFixes.length,
        firstFixesNotReady: firstFixes.filter((a) => !a.ready).length,
        deliveriesAtRisk: atRisk.length,
        stillToBook: toBook.length,
        openRemedials: openRem.length,
        readyToBook: openRem.filter((j) => isReadyToBook(j) && !bookedRem.has(j.id)).length,
        clientUpdatesDue: updatesDue.length
      },
      // The rest of a job's problems too, so "+N more" can open them in place.
      needsAttention: live.filter((j) => j.attention.length).map((j) => ({
        job: brief(j), ...j.attention[0], more: j.attention.length - 1,
        others: j.attention.slice(1).map((x) => ({ type: x.type, problem: x.problem, deadlineLabel: x.deadlineLabel || '' }))
      })).slice(0, 12),
      stillToBook: toBook.slice(0, 12),
      comingUp: appts.slice(0, 12),
      clientUpdates: updatesDue.slice(0, 12),
      remedials: [...openRem].sort((a, b) => (b.daysOpen || 0) - (a.daysOpen || 0)).slice(0, 8)
        .map((j) => ({ job: brief(j), issue: [j.name, j.postcode].filter(Boolean).join(' · '), status: j.stage?.label || '—', daysOpen: j.daysOpen, visit: remVisits[j.id]?.next?.startsAt || null })),
      invoices
    });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/overview', { locationId: req.locationId }); }
});

// ── Lists and boards (s3, s4, s5, s14) ───────────────────────────────

/**
 * Each job's visits from the calendar: bookings whose title carries its
 * number. { [jobId]: { next: {title, startsAt}, firstFix: iso } }. Pure.
 */
export function visitsFor(jobs, appointments, now = Date.now()) {
  const byNumber = new Map(jobs.filter((j) => j.number).map((j) => [j.number, j]));
  const out = {};
  for (const a of appointments) {
    const job = jobForTitle(a.title, byNumber);
    if (!job) continue;
    const v = out[job.id] || (out[job.id] = { next: null, firstFix: null });
    const at = new Date(a.starts_at).getTime();
    if (at >= now - 12 * 3600e3 && (!v.next || at < new Date(v.next.startsAt).getTime())) v.next = { title: a.title, startsAt: a.starts_at };
    if (/1st\s*fix|first\s*fix/i.test(a.title || '') && (!v.firstFix || at < new Date(v.firstFix).getTime())) v.firstFix = a.starts_at;
  }
  return out;
}

async function appointmentsForNumbers(locationId, numbers) {
  const pats = numbers.filter(Boolean).map((n) => `%${n}%`);
  if (!pats.length) return [];
  return withTenant(locationId, async (client) => {
    const { rows } = await client.query(
      `SELECT appointment_id, title, starts_at FROM appointments
        WHERE location_id = $1 AND deleted_at IS NULL AND ${VISITS_ONLY} AND title ILIKE ANY($2)
          AND coalesce(appointment_status, '') NOT IN ('cancelled', 'invalid')`,
      [locationId, pats]
    );
    return rows;
  });
}

operationsRouter.get('/jobs', async (req, res, next) => {
  const kind = req.query.kind === 'remedial' ? 'remedial' : 'project';
  try {
    const ctx = await loadCtx(req.locationId, { userId: req.session?.userId });
    const jobs = jobsOf(ctx, kind).map(ctx.shape);
    // Matched against BOTH kinds' numbers, so a remedial's booking (R-J000123-01)
    // is not taken for its project's (J000123).
    const everyJob = [...jobsOf(ctx, 'project'), ...jobsOf(ctx, 'remedial')].map(ctx.shape);
    const visits = visitsFor(everyJob, await appointmentsForNumbers(req.locationId, jobs.map((j) => j.number)));
    for (const j of jobs) j.visits = visits[j.id] || { next: null, firstFix: null };
    const out = { kind, stages: ctx.stages[kind], jobs };
    if (kind === 'remedial') {
      const since = isoDay(Date.now() - 90 * 864e5);
      const byReason = {};
      for (const j of jobs) if ((j.reportedDate || '') >= since) byReason[j.reason || 'No reason given'] = (byReason[j.reason || 'No reason given'] || 0) + 1;
      out.reasons = Object.entries(byReason).map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n);
    }
    res.json(out);
  } catch (err) { sendError(res, next, err, 'GET /api/ops/jobs', { locationId: req.locationId, kind }); }
});

// ── One job (s6–s13, s15–s22) ────────────────────────────────────────

/**
 * A job's booking as Milestones shows it (10 Dec: "we need calendar info like
 * customer email"): when (all-day days when it is one), who is going, the
 * customer and how to reach them, the address and the internal note. Pure.
 */
export function shapeBooking(a) {
  const name = [a.first_name, a.last_name].filter(Boolean).join(' ').trim();
  return {
    id: a.appointment_id, title: a.title, startsAt: a.starts_at, endsAt: a.ends_at,
    ...(allDayDays(a.starts_at, a.ends_at) || {}),
    who: a.assigned_user_name, status: a.appointment_status,
    customer: a.contact_id ? { id: a.contact_id, name: name || null, email: a.email || null, phone: a.phone || null } : null,
    address: a.address || null,
    notes: a.notes && String(a.notes).trim() ? String(a.notes).trim() : null
  };
}

async function appointmentsFor(locationId, number) {
  if (!number) return [];
  return withTenant(locationId, async (client) => {
    const { rows } = await client.query(
      `SELECT a.appointment_id, a.title, a.starts_at, a.ends_at, a.assigned_user_name, a.appointment_status,
              a.address, a.notes, a.contact_id,
              c.first_name, c.last_name, c.email, c.phone
         FROM appointments a
         LEFT JOIN contacts c ON c.location_id = a.location_id AND c.contact_id = a.contact_id
        WHERE a.location_id = $1 AND a.deleted_at IS NULL AND ${VISITS_ONLY} AND a.title ILIKE '%' || $2 || '%'
        ORDER BY a.starts_at`,
      [locationId, number]
    );
    return rows;
  });
}

/** An order line's owner as the job page shows it: the user id, or null. Pure. */
export const ownerIdOf = (props) => (Array.isArray(props?.[OWNER_KEY]) && props[OWNER_KEY][0]) || null;

/** The owner a save asks for: [userId], or [] for nobody. A user of this sub-account only. Kept in the Deal Hub, not sent to GHL. */
async function ownerFor(locationId, ownerId) {
  if (ownerId == null) return undefined;
  const id = String(ownerId).trim();
  if (!id) return [];
  const users = await subAccountUsers(locationId);
  if (!users.some((u) => u.id === id)) throw new OpsError('That person is not a user of this sub-account', 400, 'ownerId');
  return [id];
}

function shapeChild(ctx, row) {
  const kind = row.kind;
  const schema = ctx.schemas[kind];
  const p = row.props || {};
  const facts = readFacts(schema, p);
  const base = { id: row.record_id, kind, facts, createdAt: row.ghl_created_at, updatedAt: row.ghl_updated_at };
  if (kind === 'task') {
    return { ...base, title: p.task_title || 'Task', done: taskIsDone(schema, p), due: facts.due_date, assignee: labelOf(schema, 'task_assignee', p.task_assignee),
      stage: row.stage || null, stageLabel: labelOf(schema, 'stage', p.stage), step: isStepFor(row, row.stage), status: labelOf(schema, 'status', p.status) };
  }
  if (kind === 'order') {
    const status = labelOf(schema, 'order_status', p.order_status);
    return { ...base, item: p.item || 'Order line', ownerId: ownerIdOf(p), supplier: ctx.supplierOf(row), supplierId: ctx.linksOf.get(row.record_id)?.companies?.[0]?.id || null, status, state: orderState(status), deliverTo: labelOf(schema, 'deliver_to', p.deliver_to) };
  }
  if (kind === 'note') {
    return { ...base, title: p.note_title || 'Note', type: labelOf(schema, 'note_type', p.note_type), by: labelOf(schema, 'written_by', p.written_by), date: facts.note_date };
  }
  return { ...base, title: p.entry_title || '', person: labelOf(schema, 'person', p.person), activity: labelOf(schema, 'activity_type', p.activity_type), hours: facts.hours, date: facts.entry_date };
}

/**
 * A stage's steps in the template's order (the order the work goes), then
 * any others by when they were made — so ticking one never moves the rows.
 */
export function stepsInOrder(steps, templateTitles) {
  const rank = (t) => { const i = templateTitles.indexOf(t.title); return i === -1 ? templateTitles.length : i; };
  return [...steps].sort((a, b) => rank(a) - rank(b) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
}

async function jobDetail(locationId, userId, id) {
  const ctx = await loadCtx(locationId, { userId });
  const row = ctx.recordById.get(id);
  if (!row || !JOB_KINDS.includes(row.kind)) throw new OpsError('That project or remedial was not found — it may have been deleted in your CRM.', 404);
  const kind = row.kind;
  const job = ctx.shape(row);
  const kids = ctx.kidsOf(row);
  const links = ctx.linksOf.get(id) || { contacts: [], companies: [], opportunity: null, records: [] };
  const stages = ctx.stages[kind].map((s, i) => ({ ...s, state: job.stage && i < job.stage.index ? 'done' : (job.stage && i === job.stage.index ? 'current' : 'todo') }));
  const tasks = kids.task.map((t) => shapeChild(ctx, t)).sort((a, b) => (a.done - b.done) || String(a.due || '9999').localeCompare(String(b.due || '9999')));
  const time = kids.time.map((t) => shapeChild(ctx, t)).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const related = links.records.map((rid) => ctx.recordById.get(rid)).filter((r) => r && JOB_KINDS.includes(r.kind));
  let remedials = [];
  let project = null;
  if (kind === 'project') {
    const byLink = related.filter((r) => r.kind === 'remedial');
    const byNumber = jobsOf(ctx, 'remedial').filter((r) => String(r.number || '').toUpperCase().startsWith(`R-${String(row.number || '').toUpperCase()}-`));
    remedials = [...new Map([...byLink, ...byNumber].map((r) => [r.record_id, r])).values()].map(ctx.shape);
  } else {
    const p = related.find((r) => r.kind === 'project')
      || jobsOf(ctx, 'project').find((r) => r.number && String(row.number || '').toUpperCase().startsWith(`R-${r.number.toUpperCase()}-`));
    project = p ? { ...ctx.shape(p), facts: readFacts(ctx.schemas.project, p.props) } : null;
  }
  // A project's number is inside its remedials' numbers (R-J000123-01), so a
  // remedial's booking would match the project too — keep it on the remedial.
  const ownBooking = (title) => kind !== 'project' || !String(title || '').toUpperCase().includes(`R-${String(row.number || '').toUpperCase()}-`);
  const appts = (await appointmentsFor(locationId, row.number)).filter((a) => ownBooking(a.title)).map(shapeBooking);
  return {
    job,
    facts: readFacts(ctx.schemas[kind], row.props),
    labels: Object.fromEntries((ctx.schemas[kind]?.fields || []).filter((f) => f.options?.length).map((f) => [f.key, labelOf(ctx.schemas[kind], f.key, row.props?.[f.key])])),
    stages,
    // In the order the template made them, which is the order the work goes.
    steps: job.stage ? stepsInOrder(tasks.filter((t) => t.step && t.stage === job.stage.key), templateSteps(kind, job.stage.key)) : [],
    tasks,
    orders: kids.order.map((o) => shapeChild(ctx, o)).sort((a, b) => String(a.facts.needed_by_date || '9999').localeCompare(String(b.facts.needed_by_date || '9999'))),
    deliveries: deliveriesOf(kids.order, ctx.schemas.order),
    notes: kids.note.map((n) => shapeChild(ctx, n)).sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || ''))),
    time,
    timeTotal: time.reduce((s, t) => s + (Number(t.hours) || 0), 0),
    payments: kind === 'project' ? paymentsOf(row.props, ctx.schemas.project) : null,
    people: { contacts: links.contacts, companies: links.companies, opportunity: links.opportunity },
    remedials,
    project,
    appointments: appts
  };
}

operationsRouter.get('/jobs/:id', async (req, res, next) => {
  try {
    res.json(await jobDetail(req.locationId, req.session?.userId, req.params.id));
  } catch (err) { sendError(res, next, err, 'GET /api/ops/jobs/:id', { locationId: req.locationId, id: req.params.id }); }
});

// Activity (s12, s21): the job's timeline — its contacts' conversations
// as Deal Hub's own Timeline draws them (messageTimelineRow, shared with the
// deal timeline), its ops notes as notes, and its time entries as activity
// lines. `group` is what the job page's chips filter on.
//
// Messages are the job's CONTACTS' messages, whichever deal GHL filed them
// under: a job has no opportunity of its own, and a client's mail about the
// install is exactly what the job's history should show.
const TIMELINE_MESSAGES_SQL = `
  SELECT m.id, m.message_id, m.message_direction, m.message_channel,
         m.message_body, m.message_timestamp, m.raw_message, m.subject, m.thread_id,
         m.sender_type, m.sender_user_id, m.sender_name,
         su.name AS sender_user_name, su.email AS sender_user_email,
         m.is_call, m.call_duration_seconds, m.recording_url,
         m.from_backfill, m.conversation_provider_id,
         m.contact_id AS msg_contact_id,
         c.first_name, c.last_name, c.phone, c.email, c.company_name,
         cp.name AS provider_name, cp.type AS provider_type, cp.is_native AS provider_is_native,
         cp.raw_provider->>'icon' AS provider_icon,
         ct.fetch_status AS transcript_status, ct.transcript_text
    FROM messages m
    LEFT JOIN contacts c ON c.location_id = m.location_id AND c.contact_id = m.contact_id
    LEFT JOIN conversation_providers cp ON cp.location_id = m.location_id AND cp.provider_id = m.conversation_provider_id
    LEFT JOIN users su ON su.location_id = m.location_id AND su.user_id = m.sender_user_id
    LEFT JOIN call_transcriptions ct ON ct.location_id = m.location_id AND ct.message_id = m.message_id
   WHERE m.location_id = $1 AND m.contact_id = ANY($2) AND m.deleted_at IS NULL
   ORDER BY m.message_timestamp DESC NULLS LAST
   LIMIT 200`;

/** The group a timeline row's chip puts it in: client / calls / team. Pure. */
export function timelineGroup(row) {
  if (row.kind || row.event) return 'team';
  if (row.channel === 'CALL' || row.channel === 'VOICEMAIL' || row.callDurationMin != null) return 'calls';
  return 'client';
}

/** A note's moment: when it was added, unless its Date says another day. Pure. */
export function noteTime(n) {
  // createdAt is a Date when it comes from the database (timestamptz), and
  // String(Date) starts "Wed Dec 09", which never matched the Date's
  // "2026-12-09": every note fell back to its day and read 00:00 (9 Dec).
  const added = n.createdAt ? new Date(n.createdAt) : null;
  const at = added && !Number.isNaN(added.getTime()) ? added.toISOString() : null;
  if (at && (!n.date || at.slice(0, 10) === String(n.date).slice(0, 10))) return at;
  return n.date || at || null;
}

/** An ops note and a time entry as timeline rows. Pure. */
export function opsNoteRow(n) {
  return {
    id: `opsnote-${n.id}`, kind: 'note', subjectType: 'note', subjectId: n.id, channel: 'NOTE',
    // When it was added, not midnight: Date holds a day only, so the note
    // read 00:00. The day it is FOR still wins when it differs.
    channelAccent: 'gold', channelIcon: 'sticky_note_2', ts: noteTime(n),
    senderName: n.by || 'Team', senderAccent: 'gold', contact: null,
    title: [n.title, n.type].filter(Boolean).join(' · ') || 'Note', body: n.facts?.note_body || null,
    color: null, pinned: false, attachments: [], readable: true, imported: false, manual: true,
    isAi: false, included: true, event: false
  };
}
export function opsTimeRow(t) {
  const hrs = Number(t.hours || 0).toFixed(1);
  return {
    id: `opstime-${t.id}`, channel: 'ACTIVITY', channelIcon: 'schedule', ts: t.date || t.createdAt,
    event: true, eventLabel: 'Time logged',
    // The entry's DESCRIPTION, not its title: titles are often written as
    // "Ordering · 2.5 hrs", which repeated the hours and activity on the line.
    body: [`${hrs} hrs`, t.activity, t.person, t.facts?.entry_description].filter(Boolean).join(' · '),
    attachments: [], readable: true, included: true
  };
}

operationsRouter.get('/jobs/:id/activity', async (req, res, next) => {
  try {
    const d = await jobDetail(req.locationId, req.session?.userId, req.params.id);
    const contacts = d.people.contacts;
    const rows = contacts.length ? await withTenant(req.locationId, async (client) =>
      (await client.query(TIMELINE_MESSAGES_SQL, [req.locationId, contacts.map((c) => c.id)])).rows) : [];
    // The timeline is client emails coming in, notes and time logged —
    // nothing else (James, 4 Dec). A note says who wrote it: its Written by,
    // else whoever added it in the hub (the audit log), never just "Team".
    const { authors, added } = await noteAuthors(req.locationId, d.notes);
    const messages = [
      ...rows.map((m) => messageTimelineRow(m, { locationId: req.locationId, contactId: contacts[0]?.id || null })),
      // createdAt from the audit log when GHL's is missing (a note made in the
      // hub has none until the webhook re-reads it): it read 00:00 live.
      ...d.notes.map((n) => opsNoteRow({ ...n, createdAt: n.createdAt || added.get(n.id) || null, by: authors.get(n.id) || (isPlaceholderOption({ label: n.by }) ? null : n.by) })),
      ...d.time.map(opsTimeRow)
    ]
      .map((r) => ({ ...r, group: timelineGroup(r) }))
      .sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
    res.json({ messages, contacts });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/jobs/:id/activity', { locationId: req.locationId, id: req.params.id }); }
});

/**
 * For the timeline's notes: authors (note id → name: Written by as a
 * person's name, or, left blank, the user who added it) and added (note id →
 * when it was added in the hub), both from the audit log where GHL has none.
 */
async function noteAuthors(locationId, notes) {
  const authors = new Map();
  const added = new Map();
  if (!notes.length) return { authors, added };
  const people = await subAccountUsers(locationId).catch(() => []);
  const byEmail = new Map(people.filter((u) => u.email && u.name).map((u) => [u.email.toLowerCase(), u.name]));
  const blank = new Set();
  for (const n of notes) {
    if (n.by && byEmail.has(String(n.by).toLowerCase())) authors.set(n.id, byEmail.get(String(n.by).toLowerCase()));
    else if (!n.by || isPlaceholderOption({ label: n.by })) blank.add(n.id);
  }
  const made = await withTenant(locationId, async (client) => (await client.query(
    `SELECT DISTINCT ON (a.entity_id) a.entity_id, a.at, a.user_id, u.name
       FROM audit_log a
       LEFT JOIN users u ON u.location_id = a.location_id AND u.user_id = a.user_id
      WHERE a.location_id = $1 AND a.entity_id = ANY($2) AND a.action LIKE '%.create' AND a.status < 400
      ORDER BY a.entity_id, a.id`, [locationId, notes.map((n) => n.id)]
  )).rows).catch(() => []);
  for (const m of made) if (m.at) added.set(m.entity_id, new Date(m.at).toISOString());
  const unnamed = [...new Set(made.filter((m) => blank.has(m.entity_id) && m.user_id && !m.name).map((m) => m.user_id))];
  const names = unnamed.length ? await namesFor(locationId, unnamed) : new Map();
  for (const m of made) {
    if (!blank.has(m.entity_id)) continue;
    const name = m.name || names.get(m.user_id);
    if (name) authors.set(m.entity_id, name);
  }
  return { authors, added };
}

// ── People fields ────────────────────────────────────────────────────

/** This sub-account's active users with a sign-in email. */
async function subAccountUsers(locationId) {
  return withTenant(locationId, async (client) => (await client.query(
    `SELECT user_id, name, email FROM users WHERE location_id = $1 AND deleted_at IS NULL AND coalesce(active, true)
        AND (coalesce(name, '') <> '' OR coalesce(email, '') <> '') ORDER BY name NULLS LAST, email`, [locationId]
  )).rows.map((u) => ({ id: u.user_id, name: u.name || null, email: u.email || null })));
}

/**
 * Before a save: a person picked who is not an option of their GHL field
 * yet (a user's sign-in email) is added to that field's options, so the
 * save that follows can set it. The schema in hand is updated too, and the
 * cached one refreshed behind.
 */
async function addPeopleOptions(locationId, schema, kind, patch) {
  if (!patch || !(PEOPLE_FIELDS[kind] || []).some((k) => patch[k])) return;
  const install = await installFor(locationId);
  // The fields being set, as the CRM holds them now, not as cached.
  let stale = false;
  for (const f of (schema.fields || []).filter((x) => (PEOPLE_FIELDS[kind] || []).includes(x.key) && patch[x.key])) {
    const live = await readFieldOptions(install, f);
    if (!live) continue;
    if (JSON.stringify(live.map((o) => o.key)) !== JSON.stringify((f.options || []).map((o) => o.key))) stale = true;
    f.options = live;
  }
  if (stale) getSchemas(locationId, { force: true }).catch((err) => logger.warn({ err, locationId }, 'ops: schema refresh after stale people options failed'));
  // A person already in the dropdown (under whatever key the CRM gave
  // them) is saved as that option, not added again.
  pointPeopleAtOptions(schema, kind, patch);
  const missing = missingPeople(schema, kind, patch, await subAccountUsers(locationId));
  if (!missing.length) return;
  for (const { field, email } of missing) {
    try {
      const options = await addFieldOption(install, locationId, field, email);
      const f = (schema.fields || []).find((x) => x.key === field.key);
      if (f) f.options = options;
      // The option GHL made, by its label: its key is GHL's to choose.
      const made = findOption(options, email);
      if (made) patch[field.key] = made.key;
    } catch (err) {
      const status = err?.response?.status || err?.status;
      logger.warn({ err, locationId, field: field.key }, 'ops: adding a person to a people dropdown failed');
      if (status === 401 || status === 403 || err?.code === 'GHL_SCOPE_MISSING') {
        throw new OpsError(`${email} could not be saved as ${field.name}: Deal Hub is not yet allowed to add people to that field. Ask your admin to reconnect Deal Hub with the custom fields permission. Nothing was saved.`, 409, field.key, 'scope_missing');
      }
      throw new OpsError(`${email} could not be added to ${field.name}. Nothing was saved. Try again.`, 502, field.key);
    }
  }
  getSchemas(locationId, { force: true }).catch((err) => logger.warn({ err, locationId }, 'ops: schema refresh after adding a person failed'));
}

// ── Writes ───────────────────────────────────────────────────────────

/** Validate a {field: value} patch against the schema → GHL properties. */
export function buildProps(schema, allowed, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new OpsError('Nothing to change');
  const fm = fieldMap(schema);
  const props = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!allowed.includes(k)) throw new OpsError(`${k} cannot be changed here`, 400, k);
    const f = fm.get(k);
    if (!f) throw new OpsError(`${k} does not exist on this object in your CRM — check Set up`, 400, k);
    props[k] = toGhl(f, v);
  }
  if (!Object.keys(props).length) throw new OpsError('Nothing to change');
  return props;
}

/** Like buildProps but skips unknown or empty fields instead of refusing. */
export function buildPropsLenient(schema, allowed, patch) {
  if (!patch || typeof patch !== 'object') return {};
  const fm = fieldMap(schema);
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!allowed.includes(k) || !fm.has(k) || v === undefined || v === '' || v === null) continue;
    out[k] = toGhl(fm.get(k), v);
  }
  return out;
}

async function loadRow(locationId, id) {
  const row = await withTenant(locationId, async (client) => (await getRow(client, locationId, id))
    // A job number names a job too (the EGJ MCP; see JOB_NUMBER_RE).
    || (JOB_NUMBER_RE.test(String(id || '')) ? (await client.query(
      `SELECT * FROM ops_records WHERE location_id = $1 AND kind IN ('project', 'remedial')
          AND deleted_at IS NULL AND lower(number) = lower($2) LIMIT 1`, [locationId, String(id)]
    )).rows[0] || null : null));
  if (!row) throw new OpsError('That record was not found — it may have been deleted in your CRM. Try Sync now.', 404);
  return row;
}

/**
 * Save to GHL, then copy what was saved.
 *
 * NOT GHL's reply: live (30 Nov 2026) the update reply carries the record as
 * it was BEFORE the change, so copying it undid every edit in Deal Hub until
 * the RecordUpdate webhook re-read the record — and a ticked step never moved
 * its stage on, because the copy still said it was open. What GHL accepted
 * is exactly what we sent, laid over the copy we had; the webhook still
 * re-reads the true record afterwards.
 */
async function writeThrough(locationId, install, schemas, row, props, { owner } = {}) {
  // The owner is kept here only (GHL refuses one on a record call), so an
  // owner-only change does not go to the CRM at all.
  if (Object.keys(props).length) await updateRecord(install, row.object_key, row.record_id, props);
  const rec = { id: row.record_id, properties: { ...row.props, ...props }, ...(owner ? { owner } : {}), createdAt: null, updatedAt: new Date().toISOString() };
  return withTenant(locationId, (client) => upsertRecord(client, locationId, row.kind, rec, schemas[row.kind]));
}

operationsRouter.patch('/jobs/:id', async (req, res, next) => {
  try {
    const row = await loadRow(req.locationId, req.params.id);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.update` });
    if (!JOB_KINDS.includes(row.kind)) throw new OpsError('Not a project or remedial', 400);
    const schemas = await getSchemas(req.locationId);
    await addPeopleOptions(req.locationId, schemas[row.kind], row.kind, req.body?.props);
    const props = buildProps(schemas[row.kind], [...JOB_FACTS[row.kind], KINDS[row.kind].number], req.body?.props);
    const install = await installFor(req.locationId);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.update`, detail: { number: row.number, changed: changeSet(row.props, props) } });
    await writeThrough(req.locationId, install, schemas, row, props);
    res.json({ ok: true });
  } catch (err) { sendError(res, next, err, 'PATCH /api/ops/jobs/:id', { locationId: req.locationId, id: req.params.id }); }
});

/** The association joining two object keys (either orientation). */
export function associationBetween(schema, keyA, keyB) {
  return (schema?.associations || []).find((a) =>
    (a.firstObjectKey === keyA && a.secondObjectKey === keyB) || (a.firstObjectKey === keyB && a.secondObjectKey === keyA)) || null;
}

/** An association from an object to a standard object (contact / opportunity / business). */
export function associationToStandard(schema, objectKey, re) {
  return (schema?.associations || []).find((a) =>
    (a.firstObjectKey === objectKey && re.test(a.secondObjectKey || '')) || (a.secondObjectKey === objectKey && re.test(a.firstObjectKey || ''))) || null;
}

/** Link a record to another (custom or standard), honouring the association's orientation. */
async function link(locationId, install, assoc, selfRow, otherId) {
  if (!assoc || !otherId) return null;
  const [a, b] = assoc.firstObjectKey === selfRow.object_key ? [selfRow.record_id, otherId] : [otherId, selfRow.record_id];
  const rel = await createRelation(install, assoc.id, a, b);
  if (rel?.id) await withTenant(locationId, (client) => upsertRelation(client, locationId, { ...rel, firstKey: assoc.firstObjectKey, secondKey: assoc.secondObjectKey }));
  return rel;
}

/** Create a child record in GHL, link it to its job, copy it. */
async function createChildRecord(locationId, install, schemas, jobRow, kind, props, { owner } = {}) {
  const rec = await createRecord(install, KINDS[kind].objectKey, props);
  if (!rec?.id) throw new OpsError('Your CRM did not return the new record', 502);
  // The owner goes on our copy only: GHL refuses one on a record call.
  const row = await withTenant(locationId, (client) => upsertRecord(client, locationId, kind, { ...rec, ...(owner ? { owner } : {}), properties: { ...props, ...rec.properties } }, schemas[kind]));
  const assoc = associationBetween(schemas[kind], KINDS[kind].objectKey, jobRow.object_key);
  if (!assoc) {
    logger.warn({ kind, job: jobRow.object_key }, 'ops: no association defined between child and job — filed by parent number only');
    return row;
  }
  try {
    await link(locationId, install, assoc, row, jobRow.record_id);
  } catch (err) {
    // The record exists and carries parent_number, so Deal Hub still files
    // it under its job; only GHL's own association view misses it.
    logger.warn({ err, kind, recordId: rec.id, job: jobRow.record_id }, 'ops: child created but its GHL link failed');
  }
  return row;
}

/**
 * The stage steps, where the job itself is already saved: a refusal here
 * (a task GHL will not take) becomes a warning, never a failed save of the
 * project or remedial GHL has already accepted.
 */
async function makeStepTasksSafely(locationId, install, schemas, jobRow, stageKey, warnings) {
  try {
    return await makeStepTasks(locationId, install, schemas, jobRow, stageKey);
  } catch (err) {
    const refused = ghlRefusal(err);
    logger.warn({ err, job: jobRow.record_id, stageKey }, 'ops: stage steps not made');
    warnings.push(`The stage steps were not added${refused ? ` — ${refused.message}` : ''}.`);
    return [];
  }
}

/** Make the stage steps for a stage, unless that stage already has some. */
async function makeStepTasks(locationId, install, schemas, jobRow, stageKey) {
  const kind = jobRow.kind;
  const titles = templateSteps(kind, stageKey);
  if (!titles.length || !schemas.task) return [];
  const existing = await tasksOfJob(locationId, jobRow);
  if (existing.some((t) => isStepFor(t, stageKey))) return [];
  const taskSchema = schemas.task;
  const stageOpt = findOption(fieldMap(taskSchema).get('stage')?.options || [], stageKey);
  const made = [];
  for (const title of titles) {
    const props = {
      task_title: title,
      parent_number: jobRow.number,
      stage_step: stepCheckboxValue(taskSchema)
    };
    const pt = parentTypeValue(taskSchema, kind);
    if (pt) props.parent_type = pt;
    const todo = todoStatusKey(taskSchema);
    if (todo) props.status = todo;
    if (stageOpt) props.stage = stageOpt.key;
    const step = await createChildRecord(locationId, install, schemas, jobRow, 'task', props);
    made.push(step);
    noteAudit({ entityType: 'ops_task', entityId: step?.record_id, action: 'ops_task.auto_create', detail: { job: jobRow.number, title, stage: stageKey, why: 'stage step for the stage the job entered' } });
  }
  return made;
}

async function tasksOfJob(locationId, jobRow) {
  return withTenant(locationId, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM ops_records
        WHERE location_id = $1 AND kind = 'task' AND deleted_at IS NULL AND lower(parent_number) = lower($2)
          AND (parent_kind IS NULL OR parent_kind = $3)`,
      [locationId, jobRow.number || '', jobRow.kind]
    );
    return rows;
  });
}

async function moveStage(locationId, install, schemas, row, stageKey, { auto = false } = {}) {
  const kind = row.kind;
  const stages = stagesOf(schemas[kind], kind);
  const target = findOption(stages, stageKey);
  if (!target) throw new OpsError(`"${stageKey}" is not one of this ${KINDS[kind].label.toLowerCase()}'s stages`, 400, 'stage');
  const updated = await writeThrough(locationId, install, schemas, row, { [KINDS[kind].stage]: target.key });
  const warnings = [];
  const closed = await closeOtherStageSteps(locationId, install, schemas, updated, target.key, warnings);
  // Moved BACK (James, 4 Dec): the steps of the stage it returns to open
  // again, so they are there to do. Moving forward leaves them as they are.
  const back = stages.findIndex((st) => st.key === target.key) < stages.findIndex((st) => st.key === row.stage);
  const reopened = back ? await reopenStageSteps(locationId, install, schemas, updated, target.key, warnings) : 0;
  const made = await makeStepTasksSafely(locationId, install, schemas, updated, target.key, warnings);
  if (auto) noteAudit({ entityType: auditType(kind), entityId: row.record_id, action: `${auditType(kind)}.auto_advance`, detail: { number: row.number, from: row.stage || null, to: target.key, why: 'every step in the stage was done' } });
  logger.notice({ locationId, id: row.record_id, kind, stage: target.key, steps: made.length, closed, reopened }, 'ops: stage moved');
  return { stage: target, stepsMade: made.length, stepsClosed: closed, stepsReopened: reopened, warnings };
}

/** The open stage steps a move to `stageKey` leaves behind: any other stage's. Pure. */
export function stepsLeftBehind(tasks, taskSchema, stageKey) {
  return tasks.filter((t) => isTicked(t.props?.stage_step) && t.stage && t.stage !== stageKey && !taskIsDone(taskSchema, t.props));
}

/**
 * Moving the stage closes the steps it leaves behind (decided 30 Nov 2026):
 * a stage moved on by hand otherwise left its unticked steps open on the
 * Tasks page for good. Closed as Done with today's date, in GHL. Plain
 * tasks (not stage steps) are left alone — they are someone's real work.
 */
async function closeOtherStageSteps(locationId, install, schemas, jobRow, stageKey, warnings) {
  const done = doneStatusKey(schemas.task);
  if (!done) return 0;
  const open = stepsLeftBehind(await tasksOfJob(locationId, jobRow), schemas.task, stageKey);
  let closed = 0;
  for (const t of open) {
    try {
      const props = { status: done };
      if (fieldMap(schemas.task).has('completed_date')) props.completed_date = today();
      await writeThrough(locationId, install, schemas, t, props);
      closed += 1;
      noteAudit({ entityType: 'ops_task', entityId: t.record_id, action: 'ops_task.auto_close', detail: { job: jobRow.number, title: t.props?.task_title || null, stage: t.stage, why: `job moved to ${stageKey}` } });
    } catch (err) {
      logger.warn({ err, task: t.record_id }, 'ops: an earlier stage step was not closed');
    }
  }
  if (closed < open.length) warnings.push(`${open.length - closed} earlier step${open.length - closed === 1 ? ' was' : 's were'} not closed — your CRM refused.`);
  return closed;
}

/** The done stage steps of `stageKey`, to open again when a job moves back to it. Pure. */
export function stepsToReopen(tasks, taskSchema, stageKey) {
  return tasks.filter((t) => isTicked(t.props?.stage_step) && t.stage === stageKey && taskIsDone(taskSchema, t.props));
}

async function reopenStageSteps(locationId, install, schemas, jobRow, stageKey, warnings) {
  const todo = todoStatusKey(schemas.task);
  if (!todo) return 0;
  const list = stepsToReopen(await tasksOfJob(locationId, jobRow), schemas.task, stageKey);
  let reopened = 0;
  for (const t of list) {
    try {
      const props = { status: todo };
      if (fieldMap(schemas.task).has('completed_date')) props.completed_date = null;
      await writeThrough(locationId, install, schemas, t, props);
      reopened += 1;
      noteAudit({ entityType: 'ops_task', entityId: t.record_id, action: 'ops_task.reopen', detail: { job: jobRow.number, title: t.props?.task_title || null, stage: t.stage, why: `job moved back to ${stageKey}` } });
    } catch (err) {
      logger.warn({ err, task: t.record_id }, 'ops: a step was not reopened');
    }
  }
  if (reopened < list.length) warnings.push(`${list.length - reopened} step${list.length - reopened === 1 ? ' was' : 's were'} not reopened — your CRM refused.`);
  return reopened;
}

operationsRouter.put('/jobs/:id/stage', async (req, res, next) => {
  try {
    const row = await loadRow(req.locationId, req.params.id);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.stage`, detail: { number: row.number, from: row.stage || null, asked: req.body?.stage ?? null } });
    if (!JOB_KINDS.includes(row.kind)) throw new OpsError('Not a project or remedial', 400);
    const schemas = await getSchemas(req.locationId);
    const install = await installFor(req.locationId);
    const r = await moveStage(req.locationId, install, schemas, row, req.body?.stage);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.stage`, detail: { number: row.number, from: row.stage || null, to: r.stage.key, stepsClosed: r.stepsClosed, stepsMade: r.stepsMade, warnings: r.warnings } });
    res.json({ ok: true, ...r });
  } catch (err) { sendError(res, next, err, 'PUT /api/ops/jobs/:id/stage', { locationId: req.locationId, id: req.params.id }); }
});

/**
 * After a stage step is ticked or deleted: if the job's current stage has no
 * open steps left, move it on and make the next stage's steps.
 */
async function advanceIfComplete(locationId, install, schemas, jobRow, stepStage) {
  if (!jobRow || !stepStage || jobRow.stage !== stepStage) return null;
  const tasks = await tasksOfJob(locationId, jobRow);
  if (!stageComplete(tasks, schemas.task, stepStage, { hadSteps: true })) return null;
  const next = nextStage(stagesOf(schemas[jobRow.kind], jobRow.kind), stepStage);
  if (!next) return null;
  return moveStage(locationId, install, schemas, jobRow, next.key, { auto: true });
}

// ── New project (from a won deal, or blank) ──────────────────────────

operationsRouter.get('/projects/next-number', async (req, res, next) => {
  try {
    const numbers = await withTenant(req.locationId, async (client) => {
      const { rows } = await client.query("SELECT number FROM ops_records WHERE location_id = $1 AND kind = 'project'", [req.locationId]);
      return rows.map((r) => r.number);
    });
    res.json({ number: nextJobNumber(numbers) });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/projects/next-number', { locationId: req.locationId }); }
});

// Won deals not yet linked to a project — the "New project" picker.
operationsRouter.get('/won-deals', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const rows = await withTenant(req.locationId, async (client) => {
      const { rows: r } = await client.query(
        `SELECT o.opportunity_id, o.name, o.monetary_value, o.won_at, o.pipeline_name, c.first_name, c.last_name
           FROM opportunities o
           LEFT JOIN contacts c ON c.location_id = o.location_id AND c.contact_id = o.contact_id
          WHERE o.location_id = $1 AND o.status = 'won' AND coalesce(o.is_deleted, false) = false AND o.deleted_at IS NULL
            AND ($2 = '' OR o.name ILIKE '%' || $2 || '%')
            AND NOT EXISTS (SELECT 1 FROM ops_relations r WHERE r.location_id = o.location_id
                             AND (r.first_id = o.opportunity_id OR r.second_id = o.opportunity_id))
          ORDER BY o.won_at DESC NULLS LAST LIMIT 30`,
        [req.locationId, q]
      );
      return r;
    });
    res.json({ deals: rows.map((d) => ({ id: d.opportunity_id, name: d.name, value: d.monetary_value == null ? null : Number(d.monetary_value), wonAt: d.won_at, pipeline: d.pipeline_name, contact: [d.first_name, d.last_name].filter(Boolean).join(' ') || null })) });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/won-deals', { locationId: req.locationId }); }
});

operationsRouter.post('/projects', async (req, res, next) => {
  const locationId = req.locationId;
  describeAudit(res, { entityType: 'project', action: 'project.create' });
  try {
    const schemas = await getSchemas(locationId);
    const schema = schemas.project;
    const body = req.body || {};
    const number = String(body.number || '').trim();
    if (!number) throw new OpsError('Give the project a number', 400, 'number');
    const clash = await withTenant(locationId, (client) => findByNumber(client, locationId, 'project', number));
    if (clash) throw new OpsError(`${number} is already used by another project`, 409, 'number');

    let opp = null;
    let contact = null;
    if (body.opportunityId) {
      ({ opp, contact } = await withTenant(locationId, async (client) => {
        const { rows: [o] } = await client.query(
          'SELECT opportunity_id, name, monetary_value, contact_id FROM opportunities WHERE location_id = $1 AND opportunity_id = $2', [locationId, body.opportunityId]
        );
        if (!o) throw new OpsError('That deal was not found', 404, 'opportunityId');
        const { rows: [c] } = o.contact_id ? await client.query(
          'SELECT contact_id, address1, city, postal_code FROM contacts WHERE location_id = $1 AND contact_id = $2', [locationId, o.contact_id]
        ) : { rows: [] };
        return { opp: o, contact: c || null };
      }));
    }
    const stages = stagesOf(schema, 'project');
    const fm = fieldMap(schema);
    const props = { project_number: number };
    if (stages[0]) props.project_pipeline_stage = stages[0].key;
    if (contact?.address1 && fm.has('site_address')) props.site_address = [contact.address1, contact.city].filter(Boolean).join(', ');
    if (contact?.postal_code && fm.has('postcode')) props.postcode = contact.postal_code;
    if (opp?.monetary_value != null && fm.has('job_value')) props.job_value = toGhl(fm.get('job_value'), opp.monetary_value);
    await addPeopleOptions(locationId, schema, 'project', body.props);
    Object.assign(props, buildPropsLenient(schema, JOB_FACTS.project, body.props));

    const install = await installFor(locationId);
    const rec = await createRecord(install, schema.objectKey, props);
    if (!rec?.id) throw new OpsError('Your CRM did not return the new project', 502);
    const row = await withTenant(locationId, (client) => upsertRecord(client, locationId, 'project', { ...rec, properties: { ...props, ...rec.properties } }, schema));

    const warnings = [];
    if (opp) {
      try { await link(locationId, install, associationToStandard(schema, schema.objectKey, /opportunit/i), row, opp.opportunity_id); } catch (err) {
        warnings.push('The project was made, but it could not be linked to the deal.');
        logger.warn({ err, project: rec.id, opp: opp.opportunity_id }, 'ops: won-deal link failed');
      }
      if (opp.contact_id) {
        try { await link(locationId, install, associationToStandard(schema, schema.objectKey, /contact/i), row, opp.contact_id); } catch (err) {
          warnings.push('The project was made, but the client contact could not be linked.');
          logger.warn({ err, project: rec.id }, 'ops: project contact link failed');
        }
      }
    }
    // The company picked on the form (blank is fine — James, 4 Dec).
    if (body.businessId) {
      try { await setJobCompany(locationId, install, schemas, row, String(body.businessId)); } catch (err) {
        warnings.push('The project was made, but the company could not be linked.');
        logger.warn({ err, project: rec.id }, 'ops: project company link failed');
      }
    }
    if (props.project_pipeline_stage) await makeStepTasksSafely(locationId, install, schemas, row, props.project_pipeline_stage, warnings);
    describeAudit(res, { entityType: 'project', entityId: rec.id, action: 'project.create', detail: { number, fromDeal: opp?.opportunity_id || null, sent: props, warnings } });
    logger.notice({ locationId, project: rec.id, number, fromDeal: opp?.opportunity_id || null }, 'ops: project created');
    res.status(201).json({ id: rec.id, number, warnings });
  } catch (err) { sendError(res, next, err, 'POST /api/ops/projects', { locationId }); }
});

// ── Log remedial (from a project) ────────────────────────────────────

const PROJECT_TEAM = ['project_manager', 'lead_designer', 'technical_designer'];

/**
 * A new remedial gets its project's team. A person is the project field's
 * option, keyed the CRM's way on that object only, so each is carried as
 * the user they stand for and set as the remedial field's option for them
 * (added if it has none yet). Someone who cannot be placed is left off with
 * a warning — the remedial is still logged. → warnings
 */
async function carryProjectTeam(locationId, schemas, project, props) {
  const schema = schemas.remedial;
  const from = fieldMap(schemas.project);
  const to = fieldMap(schema);
  const users = await subAccountUsers(locationId);
  const team = {};
  for (const k of PROJECT_TEAM) {
    const v = project.props?.[k];
    if (v == null || v === '' || !to.has(k)) continue;
    const u = userForPeopleValue(from.get(k), v, users);
    if (u) team[k] = u.email;
    else if (findOption(to.get(k).options || [], v)) team[k] = findOption(to.get(k).options || [], v).key;
  }
  if (!Object.keys(team).length) return [];
  const warnings = [];
  try {
    await addPeopleOptions(locationId, schema, 'remedial', team);
  } catch (err) {
    logger.warn({ err, locationId }, 'ops: carrying the project team onto a remedial failed');
  }
  for (const [k, v] of Object.entries(team)) {
    const o = findOption(to.get(k).options || [], v);
    if (o) props[k] = o.key;
    else warnings.push(`${to.get(k).name} was left blank: ${v} is not an option on remedials yet.`);
  }
  return warnings;
}


operationsRouter.post('/remedials', async (req, res, next) => {
  const locationId = req.locationId;
  describeAudit(res, { entityType: 'remedial', action: 'remedial.create' });
  try {
    const body = req.body || {};
    const schemas = await getSchemas(locationId);
    const schema = schemas.remedial;
    const project = await loadRow(locationId, String(body.projectId || ''));
    if (project.kind !== 'project') throw new OpsError('Pick the project this remedial is for', 400, 'projectId');
    const name = String(body.props?.remedial_name || '').trim();
    if (!name) throw new OpsError('Say what the issue is (e.g. Larder door warped)', 400, 'remedial_name');

    const existing = await withTenant(locationId, async (client) => {
      const { rows } = await client.query("SELECT number FROM ops_records WHERE location_id = $1 AND kind = 'remedial'", [locationId]);
      return rows.map((r) => r.number);
    });
    const number = nextRemedialNumber(project.number, existing);
    const fm = fieldMap(schema);
    const props = { remedial_number: number };
    const stages = stagesOf(schema, 'remedial');
    if (stages[0]) props.remedial_pipeline_stage = stages[0].key;
    // Carried over from the original project, where both objects have the field.
    for (const k of ['site_address', 'postcode', 'workshop']) {
      const v = project.props?.[k];
      if (v != null && v !== '' && fm.has(k)) props[k] = v;
    }
    const warnings = await carryProjectTeam(locationId, schemas, project, props);
    if (fm.has('reported_date')) props.reported_date = today();
    await addPeopleOptions(locationId, schema, 'remedial', body.props);
    Object.assign(props, buildPropsLenient(schema, JOB_FACTS.remedial, body.props));

    const install = await installFor(locationId);
    const rec = await createRecord(install, schema.objectKey, props);
    if (!rec?.id) throw new OpsError('Your CRM did not return the new remedial', 502);
    const row = await withTenant(locationId, (client) => upsertRecord(client, locationId, 'remedial', { ...rec, properties: { ...props, ...rec.properties } }, schema));

    try {
      await link(locationId, install, associationBetween(schema, schema.objectKey, project.object_key), row, project.record_id);
    } catch (err) {
      warnings.push('The remedial was made, but it could not be linked to its project (its number still does).');
      logger.warn({ err, remedial: rec.id, project: project.record_id }, 'ops: remedial→project link failed');
    }
    // The client contact(s) of the project, on the remedial too.
    const contactAssoc = associationToStandard(schema, schema.objectKey, /contact/i);
    const projectContacts = await withTenant(locationId, async (client) => {
      const rels = await relationsOf(client, locationId, [project.record_id]);
      const others = rels.map((r) => (r.first_id === project.record_id ? r.second_id : r.first_id));
      if (!others.length) return [];
      const { rows } = await client.query('SELECT contact_id FROM contacts WHERE location_id = $1 AND contact_id = ANY($2)', [locationId, others]);
      return rows.map((r) => r.contact_id);
    });
    for (const cid of projectContacts) {
      try { await link(locationId, install, contactAssoc, row, cid); } catch (err) { logger.warn({ err }, 'ops: remedial contact link failed'); }
    }
    // The company: the one picked on the form, else the project's own.
    const companyId = body.businessId ? String(body.businessId) : await withTenant(locationId, async (client) => {
      const rels = await relationsOf(client, locationId, [project.record_id]);
      const others = rels.map((r) => (r.first_id === project.record_id ? r.second_id : r.first_id));
      if (!others.length) return null;
      const { rows } = await client.query('SELECT business_id FROM businesses WHERE location_id = $1 AND business_id = ANY($2) LIMIT 1', [locationId, others]);
      return rows[0]?.business_id || null;
    });
    if (companyId) {
      try { await setJobCompany(locationId, install, schemas, row, companyId); } catch (err) {
        warnings.push('The remedial was made, but the company could not be linked.');
        logger.warn({ err, remedial: rec.id }, 'ops: remedial company link failed');
      }
    }
    if (props.remedial_pipeline_stage) await makeStepTasksSafely(locationId, install, schemas, row, props.remedial_pipeline_stage, warnings);
    describeAudit(res, { entityType: 'remedial', entityId: rec.id, action: 'remedial.create', detail: { number, project: project.number, sent: props, contactsLinked: projectContacts.length, warnings } });
    logger.notice({ locationId, remedial: rec.id, number, project: project.record_id }, 'ops: remedial logged');
    res.status(201).json({ id: rec.id, number, warnings });
  } catch (err) { sendError(res, next, err, 'POST /api/ops/remedials', { locationId }); }
});

// ── People on a job ──────────────────────────────────────────────────

operationsRouter.post('/jobs/:id/contacts', async (req, res, next) => {
  try {
    const row = await loadRow(req.locationId, req.params.id);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.add_contact` });
    if (!JOB_KINDS.includes(row.kind)) throw new OpsError('Not a project or remedial', 400);
    const contactId = String(req.body?.contactId || '');
    if (!contactId) throw new OpsError('Pick a contact', 400, 'contactId');
    const schemas = await getSchemas(req.locationId);
    const assoc = associationToStandard(schemas[row.kind], row.object_key, /contact/i);
    if (!assoc) throw new OpsError('There is no contact link defined for this object in your CRM', 409);
    const install = await installFor(req.locationId);
    await link(req.locationId, install, assoc, row, contactId);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.add_contact`, detail: { number: row.number, contactId } });
    res.status(201).json({ ok: true });
  } catch (err) { sendError(res, next, err, 'POST /api/ops/jobs/:id/contacts', { locationId: req.locationId }); }
});

// The companies already used as a supplier on an order line, so the order
// form can list them first (a company has no "supplier" type of its own).
operationsRouter.get('/suppliers', async (req, res, next) => {
  try {
    const rows = await withTenant(req.locationId, async (client) => (await client.query(
      `SELECT b.business_id AS id, b.name, count(DISTINCT o.record_id)::int AS lines
         FROM ops_relations r
         JOIN ops_records o ON o.location_id = r.location_id AND o.kind = 'order' AND o.deleted_at IS NULL
                           AND o.record_id IN (r.first_id, r.second_id)
         JOIN businesses b ON b.location_id = r.location_id AND b.business_id IN (r.first_id, r.second_id)
        WHERE r.location_id = $1
        GROUP BY b.business_id, b.name
        ORDER BY b.name`, [req.locationId]
    )).rows);
    res.json({ suppliers: rows });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/suppliers', { locationId: req.locationId }); }
});

// The job's company: { businessId } sets it (replacing any other), null removes it.
operationsRouter.put('/jobs/:id/company', async (req, res, next) => {
  try {
    const row = await loadRow(req.locationId, req.params.id);
    if (!JOB_KINDS.includes(row.kind)) throw new OpsError('Not a project or remedial', 400);
    const businessId = req.body?.businessId ? String(req.body.businessId) : null;
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.${businessId ? 'set_company' : 'remove_company'}`, detail: { number: row.number, businessId } });
    const schemas = await getSchemas(req.locationId);
    const install = await installFor(req.locationId);
    await setJobCompany(req.locationId, install, schemas, row, businessId);
    res.json({ ok: true });
  } catch (err) { sendError(res, next, err, 'PUT /api/ops/jobs/:id/company', { locationId: req.locationId }); }
});

// Take a contact off a job: the link goes, the contact stays in the CRM.
operationsRouter.delete('/jobs/:id/contacts/:contactId', async (req, res, next) => {
  try {
    const row = await loadRow(req.locationId, req.params.id);
    if (!JOB_KINDS.includes(row.kind)) throw new OpsError('Not a project or remedial', 400);
    const contactId = String(req.params.contactId);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.remove_contact`, detail: { number: row.number, contactId } });
    const rels = await withTenant(req.locationId, async (client) => (await relationsOf(client, req.locationId, [row.record_id]))
      .filter((r) => r.first_id === contactId || r.second_id === contactId));
    if (!rels.length) throw new OpsError('That contact is not linked to this job any more — try Refresh.', 404);
    const install = await installFor(req.locationId);
    for (const r of rels) {
      await deleteRelation(install, r.relation_id);
      await withTenant(req.locationId, (client) => deleteRelationRow(client, req.locationId, r.relation_id));
    }
    res.json({ ok: true });
  } catch (err) { sendError(res, next, err, 'DELETE /api/ops/jobs/:id/contacts/:contactId', { locationId: req.locationId }); }
});

// ── Children: tasks, notes, order lines, time ────────────────────────

const PATH_KIND = { tasks: 'task', notes: 'note', orders: 'order', time: 'time' };

function labelFromOptions(schema, key, value) {
  return findOption(fieldMap(schema).get(key)?.options || [], value)?.label || String(value);
}

operationsRouter.post('/jobs/:id/:childPath(tasks|notes|orders|time)', async (req, res, next) => {
  const kind = PATH_KIND[req.params.childPath];
  describeAudit(res, { entityType: auditType(kind), action: `${auditType(kind)}.create`, detail: { jobId: req.params.id } });
  try {
    const job = await loadRow(req.locationId, req.params.id);
    if (!JOB_KINDS.includes(job.kind)) throw new OpsError('Not a project or remedial', 400);
    const schemas = await getSchemas(req.locationId);
    const schema = schemas[kind];
    if (!schema) throw new OpsError(`The ${KINDS[kind].label} object was not found in your CRM — check Set up`, 409);
    const patch = { ...(req.body?.props || {}) };
    if (kind === 'time') {
      const h = parseHours(patch.hours);
      if (h == null) throw new OpsError('Hours must be more than 0 and at most 24', 400, 'hours');
      patch.hours = h;
      if (!patch.entry_date) patch.entry_date = today();
      if (!patch.entry_title) patch.entry_title = [patch.activity_type ? labelFromOptions(schema, 'activity_type', patch.activity_type) : 'Time', `${h} hrs`].join(' · ');
    }
    if (kind === 'note' && !patch.note_date) patch.note_date = today();
    const title = patch[KINDS[kind].number];
    if (!title || !String(title).trim()) throw new OpsError(`Give it a ${kind === 'order' ? 'item name' : 'title'}`, 400, KINDS[kind].number);
    await addPeopleOptions(req.locationId, schema, kind, patch);
    const props = buildProps(schema, CHILD_FIELDS[kind], patch);
    props.parent_number = job.number;
    const pt = parentTypeValue(schema, job.kind);
    if (pt) props.parent_type = pt;
    if (kind === 'task' && !props.status && todoStatusKey(schema)) props.status = todoStatusKey(schema);
    const install = await installFor(req.locationId);
    const owner = kind === 'order' ? await ownerFor(req.locationId, req.body?.ownerId) : undefined;
    const row = await createChildRecord(req.locationId, install, schemas, job, kind, props, { owner: owner?.length ? owner : undefined });
    if (kind === 'order' && req.body?.supplierId) {
      try { await setSupplier(req.locationId, install, schemas, row, String(req.body.supplierId)); } catch (err) { logger.warn({ err }, 'ops: supplier link failed'); }
    }
    // A dated order line goes on the Orders calendar, if one is picked.
    if (kind === 'order') syncOrderCalendar(req.locationId, { orderIds: [row.record_id] });
    describeAudit(res, { entityType: auditType(kind), entityId: row.record_id, action: `${auditType(kind)}.create`, detail: { job: job.number, sent: props, supplierId: req.body?.supplierId || null, ownerId: owner?.[0] || null } });
    res.status(201).json({ id: row.record_id });
  } catch (err) { sendError(res, next, err, `POST /api/ops/jobs/:id/${req.params.childPath}`, { locationId: req.locationId }); }
});

/** An order line's supplier: one company. Replaces any earlier supplier link. */
async function setSupplier(locationId, install, schemas, orderRow, businessId) {
  const assoc = associationToStandard(schemas.order, orderRow.object_key, /business|compan/i);
  if (!assoc) throw new OpsError('There is no supplier link defined for order lines in your CRM', 409);
  await setOneCompany(locationId, install, assoc, orderRow, businessId);
}

/**
 * A record's company: one, or none (businessId null). Links the new one
 * first, then removes the others, so a failure never leaves it with none.
 */
async function setOneCompany(locationId, install, assoc, row, businessId) {
  const existing = await withTenant(locationId, async (client) => {
    const rels = await relationsOf(client, locationId, [row.record_id]);
    if (!rels.length) return [];
    const others = rels.map((r) => (r.first_id === row.record_id ? r.second_id : r.first_id));
    const { rows } = await client.query('SELECT business_id FROM businesses WHERE location_id = $1 AND business_id = ANY($2)', [locationId, others]);
    const biz = new Set(rows.map((r) => r.business_id));
    return rels.filter((r) => biz.has(r.first_id === row.record_id ? r.second_id : r.first_id));
  });
  const has = (r) => r.first_id === businessId || r.second_id === businessId;
  if (businessId && !existing.some(has)) await link(locationId, install, assoc, row, businessId);
  for (const r of existing.filter((x) => !businessId || !has(x))) {
    try {
      await deleteRelation(install, r.relation_id);
      await withTenant(locationId, (client) => deleteRelationRow(client, locationId, r.relation_id));
    } catch (err) {
      logger.warn({ err, relation: r.relation_id }, 'ops: old company link not removed');
      if (!businessId) throw new OpsError('The company could not be removed. Try again.', 502);
    }
  }
}

/** A project's or remedial's company (Project company / Remedial company in GHL). */
async function setJobCompany(locationId, install, schemas, row, businessId) {
  const assoc = associationToStandard(schemas[row.kind], row.object_key, /business|compan/i);
  if (!assoc) throw new OpsError(`There is no company link defined for ${row.kind === 'remedial' ? 'remedials' : 'projects'} in your CRM`, 409);
  await setOneCompany(locationId, install, assoc, row, businessId || null);
}

async function parentOf(locationId, child) {
  if (!child.parent_number) return null;
  const kinds = child.parent_kind ? [child.parent_kind] : JOB_KINDS;
  for (const k of kinds) {
    const r = await withTenant(locationId, (client) => findByNumber(client, locationId, k, child.parent_number));
    if (r) return r;
  }
  return null;
}

operationsRouter.patch('/children/:childId', async (req, res, next) => {
  try {
    const row = await loadRow(req.locationId, req.params.childId);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.update` });
    if (!CHILD_KINDS.includes(row.kind)) throw new OpsError('Not a task, note, order line or time entry', 400);
    const schemas = await getSchemas(req.locationId);
    const patch = { ...(req.body?.props || {}) };
    if (row.kind === 'time' && patch.hours !== undefined) {
      const h = parseHours(patch.hours);
      if (h == null) throw new OpsError('Hours must be more than 0 and at most 24', 400, 'hours');
      patch.hours = h;
    }
    if (row.kind === 'task' && typeof req.body?.done === 'boolean') {
      const key = req.body.done ? doneStatusKey(schemas.task) : todoStatusKey(schemas.task);
      if (key) patch.status = key;
      patch.completed_date = req.body.done ? today() : null;
    }
    const supplierId = row.kind === 'order' && req.body?.supplierId ? String(req.body.supplierId) : null;
    // An order line's owner: a user of the sub-account, kept in the Deal Hub ('' = nobody).
    const owner = row.kind === 'order' && req.body?.ownerId !== undefined ? await ownerFor(req.locationId, req.body.ownerId) : undefined;
    const install = await installFor(req.locationId);
    // Only the supplier or the owner changing is a save too (neither is a field).
    await addPeopleOptions(req.locationId, schemas[row.kind], row.kind, patch);
    const props = Object.keys(patch).length || !(supplierId || owner) ? buildProps(schemas[row.kind], CHILD_FIELDS[row.kind], patch) : {};
    const t = auditType(row.kind);
    const ticked = row.kind === 'task' && typeof req.body?.done === 'boolean';
    describeAudit(res, { entityType: t, entityId: row.record_id, action: ticked ? `${t}.${req.body.done ? 'done' : 'reopen'}` : `${t}.update`, detail: { job: row.parent_number || null, title: nameOf(row), changed: changeSet(row.props, props || {}), supplierId, ...(owner ? { ownerId: owner[0] || null, ownerWas: ownerIdOf(row.props) } : {}) } });
    const updated = Object.keys(props).length || owner ? await writeThrough(req.locationId, install, schemas, row, props, { owner }) : row;
    if (supplierId) await setSupplier(req.locationId, install, schemas, row, supplierId);
    if (row.kind === 'order') syncOrderCalendar(req.locationId, { orderIds: [row.record_id] });
    let advanced = null;
    if (row.kind === 'task' && isStepFor(updated, updated.stage) && taskIsDone(schemas.task, updated.props)) {
      advanced = await advanceIfComplete(req.locationId, install, schemas, await parentOf(req.locationId, updated), updated.stage);
    }
    res.json({ ok: true, advanced });
  } catch (err) { sendError(res, next, err, 'PATCH /api/ops/children/:childId', { locationId: req.locationId, id: req.params.childId }); }
});

operationsRouter.delete('/children/:childId', async (req, res, next) => {
  try {
    const row = await loadRow(req.locationId, req.params.childId);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.delete`, detail: { job: row.parent_number || null, title: nameOf(row) } });
    if (!CHILD_KINDS.includes(row.kind)) throw new OpsError('Not a task, note, order line or time entry', 400);
    const schemas = await getSchemas(req.locationId);
    const install = await installFor(req.locationId);
    await deleteRecord(install, row.object_key, row.record_id);
    await withTenant(req.locationId, (client) => markDeleted(client, req.locationId, row.record_id));
    if (row.kind === 'order') syncOrderCalendar(req.locationId, { orderIds: [row.record_id] });
    // What it was, since it is gone: the row is the only record left.
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.delete`, detail: { job: row.parent_number || null, title: nameOf(row), was: row.props } });
    let advanced = null;
    if (row.kind === 'task' && isStepFor(row, row.stage)) {
      advanced = await advanceIfComplete(req.locationId, install, schemas, await parentOf(req.locationId, row), row.stage);
    }
    res.json({ ok: true, advanced });
  } catch (err) { sendError(res, next, err, 'DELETE /api/ops/children/:childId', { locationId: req.locationId, id: req.params.childId }); }
});

// ── Import order lines from a file ───────────────────────────────────
//
// The browser reads the file and maps its columns; what arrives is one
// object per row with our field keys (services/opsImport.js). With
// apply:false it is a preview — nothing is written; with apply:true the
// rows that can be imported are, each as an add or an update, and the
// mapping used is saved for the next file.

const IMPORT_KINDS = ['order'];

async function importMapping(locationId) {
  return withTenant(locationId, async (client) => {
    const { rows: [r] } = await client.query('SELECT import_mappings FROM ops_settings WHERE location_id = $1', [locationId]);
    return r?.import_mappings || {};
  });
}

operationsRouter.get('/import-mapping/:kind', async (req, res, next) => {
  try {
    if (!IMPORT_KINDS.includes(req.params.kind)) throw new OpsError('Unknown import', 404);
    res.json({ mapping: (await importMapping(req.locationId))[req.params.kind] || {} });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/import-mapping/:kind', { locationId: req.locationId }); }
});

/** A column mapping fit to keep: { "File heading": "field_key" | "" }. Pure. */
export function cleanMapping(mapping, allowed) {
  const out = {};
  for (const [h, f] of Object.entries(mapping && typeof mapping === 'object' ? mapping : {}).slice(0, 80)) {
    const head = String(h).slice(0, 120);
    if (head && (f === '' || allowed.includes(f))) out[head] = f;
  }
  return out;
}

operationsRouter.post('/jobs/:id/orders/import', async (req, res, next) => {
  const apply = req.body?.apply === true;
  describeAudit(res, { entityType: 'order_line', action: apply ? 'order_line.import' : 'order_line.import_preview', detail: { jobId: req.params.id } });
  try {
    const job = await loadRow(req.locationId, req.params.id);
    if (!JOB_KINDS.includes(job.kind)) throw new OpsError('Not a project or remedial', 400);
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rows.length) throw new OpsError('The file has no rows to import', 400, 'rows');
    if (rows.length > MAX_IMPORT_ROWS) throw new OpsError(`Up to ${MAX_IMPORT_ROWS} rows at a time — this file has ${rows.length}`, 400, 'rows');
    const schemas = await getSchemas(req.locationId);
    if (!schemas.order) throw new OpsError('The Order lines object was not found in your CRM — check Set up', 409);

    const [existing, companies] = await withTenant(req.locationId, async (client) => {
      const { rows: ex } = await client.query(
        `SELECT record_id, props FROM ops_records
          WHERE location_id = $1 AND kind = 'order' AND deleted_at IS NULL AND lower(parent_number) = lower($2)
            AND (parent_kind IS NULL OR parent_kind = $3)`, [req.locationId, job.number || '', job.kind]);
      const { rows: co } = await client.query('SELECT business_id AS id, name FROM businesses WHERE location_id = $1', [req.locationId]);
      return [ex, co];
    });
    const plan = planOrderImport({ rows, schema: schemas.order, existing, companies });
    const counts = (list) => ({ add: list.filter((p) => p.action === 'add').length, update: list.filter((p) => p.action === 'update').length, skip: list.filter((p) => p.action === 'skip').length });

    if (!apply) return res.json({ job: job.number, plan, counts: counts(plan) });

    const install = await installFor(req.locationId);
    const results = [];
    for (const p of plan) {
      if (p.action === 'skip') { results.push({ row: p.row, action: 'skip', reason: p.reason }); continue; }
      try {
        let row;
        if (p.action === 'add') {
          const props = { ...p.props, parent_number: job.number };
          const pt = parentTypeValue(schemas.order, job.kind);
          if (pt) props.parent_type = pt;
          row = await createChildRecord(req.locationId, install, schemas, job, 'order', props);
        } else {
          row = await withTenant(req.locationId, (client) => getRow(client, req.locationId, p.recordId));
          if (Object.keys(p.props).length) row = await writeThrough(req.locationId, install, schemas, row, p.props);
        }
        if (p.supplierId && row) {
          try { await setSupplier(req.locationId, install, schemas, row, p.supplierId); } catch (err) { logger.warn({ err }, 'ops: import supplier link failed'); }
        }
        noteAudit({ entityType: 'order_line', entityId: row?.record_id, action: `order_line.${p.action === 'add' ? 'create' : 'update'}`, detail: { job: job.number, item: p.item, po: p.po || null, sent: p.props, via: 'import' } });
        results.push({ row: p.row, action: p.action, id: row?.record_id });
      } catch (err) {
        const refused = ghlRefusal(err);
        results.push({ row: p.row, action: 'failed', reason: refused ? refused.message : 'Your CRM refused this row' });
      }
    }
    if (req.body?.mapping) {
      const mapping = cleanMapping(req.body.mapping, ORDER_IMPORT_FIELDS);
      await withTenant(req.locationId, (client) => client.query(
        `INSERT INTO ops_settings (location_id, import_mappings, updated_by, updated_at)
         VALUES ($1, jsonb_build_object('order', $2::jsonb), $3, now())
         ON CONFLICT (location_id) DO UPDATE SET import_mappings = ops_settings.import_mappings || jsonb_build_object('order', $2::jsonb), updated_at = now()`,
        [req.locationId, JSON.stringify(mapping), req.session?.userId || null]));
    }
    const done = { add: results.filter((r) => r.action === 'add').length, update: results.filter((r) => r.action === 'update').length, skip: results.filter((r) => r.action === 'skip').length, failed: results.filter((r) => r.action === 'failed').length };
    describeAudit(res, { entityType: auditType(job.kind), entityId: job.record_id, action: 'order_line.import', detail: { job: job.number, ...done } });
    logger.notice({ locationId: req.locationId, job: job.number, ...done }, 'ops: order lines imported');
    syncOrderCalendar(req.locationId);
    res.json({ job: job.number, results, counts: done });
  } catch (err) { sendError(res, next, err, 'POST /api/ops/jobs/:id/orders/import', { locationId: req.locationId, id: req.params.id }); }
});

// ── Ask (the hub's own AI) ───────────────────────────────────────────
//
// POST /api/ops/ask { question, history? } → { answer, jobs }
//
// The Operations hub's AI (services/ai/opsAsk.js) gets ONLY the read-only
// tools below. Each reads Deal Hub's database — the hub's copy of the six
// custom objects, bookings, and a job's own client messages — and none
// calls GHL or can change anything. Deal tools are not in its catalogue at
// all, so it cannot reach them however it is asked.

// An all-day booking as its days, last day included — not a start and an
// end at 00:00 the next day, which the chat read as one day more.
const bookingTimes = (startsAt, endsAt) => allDayDays(startsAt, endsAt) || { startsAt, endsAt };
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)));

/** A job as the AI reads it: the facts a person would ask about. Pure. */
export function aiJob(j) {
  return drop({
    number: j.number, kind: j.kind, name: j.kind === 'remedial' ? j.name : undefined,
    address: j.address, postcode: j.postcode, stage: j.stage?.label, closed: j.closed || undefined,
    client: j.client?.name, pm: j.pm, leadDesigner: j.leadDesigner, workshop: j.workshop, installTeam: j.installTeam,
    projectType: j.projectType, value: j.jobValue, signOffTarget: j.signOffTarget,
    status: j.status, attention: (j.attention || []).map((a) => [a.problem, a.deadline].filter(Boolean).join(' · ')),
    payments: (j.payments || []).map((p) => `${p.name}: ${p.label || 'Not raised'}${p.amount != null ? ` (${p.amount})` : ''}`),
    deliveries: j.deliveries, openTasks: j.openTasks, overdueTasks: j.overdueTasks, nextClientUpdateDue: j.nextUpdateDue,
    firstFix: j.visits?.firstFix, nextVisit: j.visits?.next?.startsAt,
    reason: j.reason, assignedTo: j.assignedTo, fitter: j.fitter, reportedDate: j.reportedDate, daysOpen: j.daysOpen,
    costBorneBy: j.costBorneBy, materialsDue: j.materialsDue
  });
}

export function opsAiTools(locationId, userId) {
  let ctxP = null;
  const ctx = () => (ctxP ||= loadCtx(locationId, { userId }));
  const everyJob = async () => {
    const c = await ctx();
    const jobs = [...jobsOf(c, 'project'), ...jobsOf(c, 'remedial')].map(c.shape);
    const visits = visitsFor(jobs, await appointmentsForNumbers(locationId, jobs.map((j) => j.number)));
    for (const j of jobs) j.visits = visits[j.id] || { next: null, firstFix: null };
    return { c, jobs };
  };
  const findJob = async (number) => {
    const { c, jobs } = await everyJob();
    const j = jobs.find((x) => String(x.number || '').toLowerCase() === String(number || '').trim().toLowerCase());
    if (!j) throw new Error(`No project or remedial numbered ${number}`);
    return { c, j, jobs };
  };
  const has = (v, q) => String(v || '').toLowerCase().includes(String(q || '').toLowerCase());
  const jobOfChild = (c, jobs, row) => jobs.find((j) => String(j.number || '').toLowerCase() === String(row.parent_number || '').toLowerCase()
    && (!row.parent_kind || row.parent_kind === j.kind)) || null;

  return [
    {
      name: 'list_jobs',
      description: 'Projects and/or remedials with their stage, client, team, status and what needs attention. Filter by kind, stage, a search over number/address/postcode/client/issue, or a person (PM, designer, fitter, install team, assigned to).',
      inputSchema: { type: 'object', properties: {
        kind: { type: 'string', enum: ['project', 'remedial', 'all'] },
        stage: { type: 'string', description: 'Stage name, or part of it' },
        search: { type: 'string' },
        person: { type: 'string', description: 'Anyone named on the job' },
        needs_attention: { type: 'boolean' },
        include_closed: { type: 'boolean' }
      } },
      run: async (i) => {
        const { jobs } = await everyJob();
        const list = jobs.filter((j) => (!i.kind || i.kind === 'all' || j.kind === i.kind)
          && (i.include_closed || !j.closed)
          && (!i.stage || has(j.stage?.label, i.stage))
          && (!i.search || [j.number, j.address, j.postcode, j.client?.name, j.name].some((v) => has(v, i.search)))
          && (!i.person || [j.pm, j.leadDesigner, j.installTeam, j.fitter, j.assignedTo, j.workshop].some((v) => has(v, i.person)))
          && (!i.needs_attention || (j.attention || []).length));
        return { count: list.length, jobs: list.slice(0, 80).map(aiJob), more: Math.max(0, list.length - 80) };
      }
    },
    {
      name: 'get_job',
      description: 'Everything on one project or remedial: facts, stages, steps, tasks, order lines, notes, time logged, payments, bookings, people and linked remedials or project.',
      inputSchema: { type: 'object', properties: { number: { type: 'string', description: 'J000123 or R-J000123-01' } }, required: ['number'] },
      run: async (i) => {
        const { j } = await findJob(i.number);
        const d = await jobDetail(locationId, userId, j.id);
        return drop({
          job: aiJob(j),
          stages: d.stages.map((s) => `${s.label}${s.state === 'current' ? ' (current)' : s.state === 'done' ? ' ✓' : ''}`),
          steps: d.steps?.map((t) => drop({ title: t.title, done: t.done, due: t.due, who: t.assignee })),
          tasks: d.tasks.map((t) => drop({ title: t.title, done: t.done, due: t.due, who: t.assignee, stage: t.stageLabel, step: t.step || undefined })),
          orders: d.orders?.map((o) => drop({ item: o.item, supplier: o.supplier, status: o.status, deliveryDate: o.facts?.delivery_date, neededBy: o.facts?.needed_by_date, deliverTo: o.deliverTo, po: o.facts?.po_number, confirmation: o.facts?.confirmation_ref })),
          notes: d.notes.map((n) => drop({ title: n.title, type: n.type, by: n.by, date: n.date, text: String(n.facts?.note_body || '').slice(0, 600) })),
          time: d.time.map((t) => drop({ date: t.date, person: t.person, activity: t.activity, hours: t.hours, about: t.facts?.entry_description })),
          bookings: d.appointments?.map((v) => drop({ title: v.title, ...bookingTimes(v.startsAt, v.endsAt), who: v.who, status: v.status })),
          people: d.people?.contacts?.map((c) => c.name),
          remedials: d.remedials?.map((r) => `${r.number} · ${r.name || ''} · ${r.stage?.label || ''}`),
          project: d.project?.number
        });
      }
    },
    {
      name: 'list_tasks',
      description: 'Ops tasks across every job (stage steps and plain tasks). Filter by status, person, job number or stage.',
      inputSchema: { type: 'object', properties: {
        status: { type: 'string', enum: ['open', 'overdue', 'done', 'all'] },
        person: { type: 'string' }, job: { type: 'string', description: 'Job number' }, stage: { type: 'string' }
      } },
      run: async (i) => {
        const { c, jobs } = await everyJob();
        const status = i.status || 'open';
        const list = c.rows.filter((r) => r.kind === 'task').map((t) => ({ t: shapeChild(c, t), job: jobOfChild(c, jobs, t) }))
          .filter(({ t, job }) => (!job || !job.closed || status === 'done' || status === 'all')
            && (status === 'all' || (status === 'done' ? t.done : !t.done))
            && (status !== 'overdue' || (t.due && t.due < c.today))
            && (!i.person || has(t.assignee, i.person))
            && (!i.job || String(job?.number || '').toLowerCase() === String(i.job).toLowerCase())
            && (!i.stage || has(t.stageLabel || job?.stage?.label, i.stage)));
        return { count: list.length, tasks: list.slice(0, 120).map(({ t, job }) => drop({ title: t.title, job: job?.number, done: t.done, due: t.due, who: t.assignee, stage: t.stageLabel, step: t.step || undefined })) };
      }
    },
    {
      name: 'list_order_lines',
      description: 'Order lines and deliveries across live jobs: what is still to order, waiting on a supplier, confirmed, delivered or still to book, and when each is needed.',
      inputSchema: { type: 'object', properties: {
        state: { type: 'string', enum: ['to_order', 'waiting', 'confirmed', 'delivered', 'to_book', 'client_supply', 'any'] },
        needed_within_days: { type: 'integer' }, job: { type: 'string' }, supplier: { type: 'string' }
      } },
      run: async (i) => {
        const { c, jobs } = await everyJob();
        const until = i.needed_within_days != null ? isoDay(Date.now() + i.needed_within_days * 864e5) : null;
        const list = c.rows.filter((r) => r.kind === 'order').map((o) => ({ o, s: shapeChild(c, o), job: jobOfChild(c, jobs, o) }))
          .filter(({ s, job, o }) => job && !job.closed
            && (!i.state || i.state === 'any' || s.state === i.state)
            && (!until || (o.props?.needed_by_date && fromGhl({ dataType: 'DATE' }, o.props.needed_by_date) <= until))
            && (!i.job || String(job.number).toLowerCase() === String(i.job).toLowerCase())
            && (!i.supplier || has(s.supplier, i.supplier)));
        return { count: list.length, orders: list.slice(0, 120).map(({ s, job, o }) => drop({ job: job.number, item: s.item, supplier: s.supplier, status: s.status, state: s.state, neededBy: fromGhl({ dataType: 'DATE' }, o.props?.needed_by_date), deliverTo: s.deliverTo })) };
      }
    },
    {
      name: 'list_bookings',
      description: 'Install-schedule bookings that carry a job number (1st fix, 2nd fix, survey, delivery, remedial visits…) between two dates, with whether the job is ready.',
      inputSchema: { type: 'object', properties: { from: { type: 'string', description: 'YYYY-MM-DD, default today' }, to: { type: 'string', description: 'YYYY-MM-DD, default 14 days on' } } },
      run: async (i) => {
        const { jobs } = await everyJob();
        const from = /^\d{4}-\d{2}-\d{2}$/.test(i.from || '') ? i.from : isoDay(Date.now());
        const to = /^\d{4}-\d{2}-\d{2}$/.test(i.to || '') ? i.to : isoDay(Date.now() + 14 * 864e5);
        const rows = await withTenant(locationId, async (client) => (await client.query(
          `SELECT title, starts_at, ends_at, assigned_user_name FROM appointments
            WHERE location_id = $1 AND deleted_at IS NULL AND ${VISITS_ONLY} AND starts_at >= $2::date AND starts_at < $3::date + interval '1 day'
              AND coalesce(appointment_status, '') NOT IN ('cancelled', 'invalid')
            ORDER BY starts_at LIMIT 300`, [locationId, from, to])).rows);
        const byNumber = new Map(jobs.filter((j) => j.number).map((j) => [j.number, j]));
        const list = rows.map((a) => ({ a, job: jobForTitle(a.title, byNumber) })).filter((x) => x.job);
        return { from, to, count: list.length, bookings: list.map(({ a, job }) => drop({ job: job.number, title: a.title, ...bookingTimes(a.starts_at, a.ends_at), who: a.assigned_user_name, ready: !(job.attention || []).length, notReadyBecause: job.attention?.[0]?.problem })) };
      }
    },
    {
      name: 'time_logged',
      description: 'Hours logged on jobs, totalled by person and by activity, for a job, a person and/or a date range.',
      inputSchema: { type: 'object', properties: { job: { type: 'string' }, person: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } } },
      run: async (i) => {
        const { c, jobs } = await everyJob();
        const list = c.rows.filter((r) => r.kind === 'time').map((t) => ({ s: shapeChild(c, t), job: jobOfChild(c, jobs, t) }))
          .filter(({ s, job }) => (!i.job || String(job?.number || '').toLowerCase() === String(i.job).toLowerCase())
            && (!i.person || has(s.person, i.person)) && (!i.from || (s.date || '') >= i.from) && (!i.to || (s.date || '') <= i.to));
        const sum = (key) => Object.entries(list.reduce((m, { s }) => { const k = s[key] || 'Not set'; m[k] = (m[k] || 0) + (Number(s.hours) || 0); return m; }, {})).map(([k, h]) => ({ [key]: k, hours: Math.round(h * 100) / 100 }));
        return { entries: list.length, totalHours: Math.round(list.reduce((n, { s }) => n + (Number(s.hours) || 0), 0) * 100) / 100, byPerson: sum('person'), byActivity: sum('activity'),
          latest: list.sort((a, b) => String(b.s.date || '').localeCompare(String(a.s.date || ''))).slice(0, 40).map(({ s, job }) => drop({ job: job?.number, date: s.date, person: s.person, activity: s.activity, hours: s.hours, about: s.facts?.entry_description })) };
      }
    },
    {
      name: 'get_job_messages',
      description: "A job's client messages (email, SMS, WhatsApp, calls) with the contacts linked to that job, newest first — what the job's Activity tab shows.",
      inputSchema: { type: 'object', properties: { number: { type: 'string' }, limit: { type: 'integer' } }, required: ['number'] },
      run: async (i) => {
        const { j } = await findJob(i.number);
        const d = await jobDetail(locationId, userId, j.id);
        const contacts = d.people.contacts;
        if (!contacts.length) return { messages: [], note: 'No contact is linked to this job.' };
        const rows = await withTenant(locationId, async (client) => (await client.query(TIMELINE_MESSAGES_SQL, [locationId, contacts.map((x) => x.id)])).rows);
        return { messages: rows.slice(0, Math.min(Number(i.limit) || 25, 60)).map((m) => drop({
          at: m.message_timestamp, direction: m.message_direction, channel: m.message_channel, from: m.message_direction === 'inbound' ? [m.first_name, m.last_name].filter(Boolean).join(' ') : (m.sender_name || m.sender_user_name),
          subject: m.subject, text: String(m.message_body || m.transcript_text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 400), callMinutes: m.call_duration_seconds ? Math.round(m.call_duration_seconds / 60) : undefined
        })) };
      }
    }
  ];
}

operationsRouter.post('/ask', async (req, res, next) => {
  const question = String(req.body?.question || '').trim();
  describeAudit(res, { entityType: 'ops', action: 'ops.ask', detail: { question: question.slice(0, 300) } });
  try {
    if (!question) throw new OpsError('Ask a question', 400, 'question');
    if (question.length > 2000) throw new OpsError('Keep the question under 2,000 characters', 400, 'question');
    if (!aiConfigured()) throw new OpsError('The assistant is not set up on this server yet.', 503);
    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    const ctx = await loadCtx(req.locationId, { userId: req.session?.userId });
    const r = await askOps({ question, history, tools: opsAiTools(req.locationId, req.session?.userId), today: ctx.today, meName: ctx.me?.name || null });
    const byNumber = new Map(ctx.rows.filter((x) => JOB_KINDS.includes(x.kind) && x.number).map((x) => [x.number.toUpperCase(), x]));
    const jobs = jobNumbersIn(r.answer).map((n) => byNumber.get(n)).filter(Boolean).map((x) => ({ id: x.record_id, kind: x.kind, number: x.number }));
    logger.info({ locationId: req.locationId, tools: r.toolCalls.map((t) => t.name), rounds: r.rounds, usage: r.usage }, 'ops: ask answered');
    res.json({ answer: r.answer || 'I could not find an answer to that in the Operations hub.', jobs, lookedAt: r.toolCalls.map((t) => t.name) });
  } catch (err) { sendError(res, next, err, 'POST /api/ops/ask', { locationId: req.locationId }); }
});

// ── Tasks page (s24): every task on every job ────────────────────────

operationsRouter.get('/tasks', async (req, res, next) => {
  try {
    const ctx = await loadCtx(req.locationId, { userId: req.session?.userId });
    const jobByKey = new Map();
    for (const r of ctx.rows) if (JOB_KINDS.includes(r.kind) && r.number) jobByKey.set(`${r.kind}:${r.number.toLowerCase()}`, r);
    const tasks = ctx.rows.filter((r) => r.kind === 'task').map((t) => {
      const kinds = t.parent_kind ? [t.parent_kind] : JOB_KINDS;
      const jobRow = kinds.map((k) => jobByKey.get(`${k}:${String(t.parent_number || '').toLowerCase()}`)).find(Boolean) || null;
      const job = jobRow ? ctx.shape(jobRow) : null;
      const s = shapeChild(ctx, t);
      return {
        ...s,
        mine: isMine(ctx.schemas.task, 'task_assignee', t.props?.task_assignee, ctx.me),
        job: job ? { ...brief(job), stage: job.stage?.label || null, closed: job.closed } : null,
        stageLabel: s.stageLabel || job?.stage?.label || null
      };
    });
    res.json({ tasks, today: ctx.today });
  } catch (err) { sendError(res, next, err, 'GET /api/ops/tasks', { locationId: req.locationId }); }
});

// Re-read one job's links from GHL (the job page's refresh).
operationsRouter.post('/jobs/:id/refresh', async (req, res, next) => {
  try {
    const row = await loadRow(req.locationId, req.params.id);
    await syncRelationsFor(req.locationId, row.record_id);
    describeAudit(res, { entityType: auditType(row.kind), entityId: row.record_id, action: `${auditType(row.kind)}.refresh`, detail: { number: row.number } });
    res.json({ ok: true });
  } catch (err) { sendError(res, next, err, 'POST /api/ops/jobs/:id/refresh', { locationId: req.locationId }); }
});
