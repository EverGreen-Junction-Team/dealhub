// auditLog.js — every change made through Deal Hub, with who made it.
//
// Mounted once on /api (index.js), before the routers. For a POST / PUT /
// PATCH / DELETE it waits for the response to finish and writes one row to
// audit_log (migration 150): the signed-in user, the route, what it targeted,
// the outcome and what was sent.
//
// WHY: on 30 Nov 2026 ~26 deals were deleted and 26 reassigned through Deal
// Hub in half an hour, and nothing could say by whom — GHL's audit log names
// only "DealHub app", and the request log keeps no user. See the migration.
//
// RULES
//   • Never slows or fails a request. The write happens after the response
//     has gone, and any error is logged and dropped.
//   • Never stores a secret. Keys that look like credentials are replaced,
//     long text is cut, the whole body is capped.
//   • The user comes from the verified session (requireSession sets
//     req.session on the same request object, so it is there by `finish`).

import { AsyncLocalStorage } from 'node:async_hooks';
import { withTenant } from '../db.js';
import { logger } from '../utils/logger.js';

// ── What a route did, in its own words ───────────────────────────────
//
// The middleware can only see the URL, so a route that knows better says
// what it changed (the Operations hub does — "/api/ops/children/:childId" is
// an ops task, a note, an order line or a time entry, and only the route
// knows which, and what the record was before):
//
//   describeAudit(res, { entityType, entityId, action, detail })
//
// and a change a request made BY ITSELF — steps closed because a stage
// moved, the next stage's steps made, a stage moved on because its last
// step was ticked — is noted where it happens, with no res in reach:
//
//   noteAudit({ entityType, entityId, action, detail })
//
// Each note becomes a row of its own (same user, same request), so a
// record's history by id is complete. `detail` is kept beside what was
// sent, in body: { sent, outcome }.
const trail = new AsyncLocalStorage();

/** Router middleware: collect noteAudit() calls for this request. */
export function auditTrail() {
  return (req, res, next) => {
    const store = { extra: [] };
    res.locals.auditExtra = store.extra;
    trail.run(store, next);
  };
}
export function noteAudit(entry) {
  const store = trail.getStore();
  if (store && entry?.action) store.extra.push(entry);
}
export function describeAudit(res, info) {
  if (res?.locals) res.locals.audit = { ...(res.locals.audit || {}), ...info };
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// /api/<segment> → what the row is about.
const ENTITY_BY_BASE = {
  deals: 'deal',
  contacts: 'contact',
  businesses: 'business',
  tasks: 'task',
  notes: 'note',
  appointments: 'appointment',
  ops: 'ops',
  'saved-views': 'saved_view',
  preferences: 'preferences',
  providers: 'provider',
  control: 'settings',
  ai: 'ai',
  calls: 'call',
  media: 'media',
  insights: 'insight'
};

// Not changes, and frequent: logging them would bury the rows that matter.
// AI questions ARE kept (who asked what is worth knowing) — see actionFor.
const SKIP = [
  /^\/api\/summary(\/|$)/,
  /\/search$/,
  /\/preview$/
];

const SECRET_KEY = /pass(word)?|secret|token|authori[sz]ation|api[-_]?key|cookie|signature|otp|code_verifier/i;
const MAX_STRING = 300;
const MAX_ARRAY = 25;
const MAX_DEPTH = 4;
const MAX_BODY_CHARS = 4000;

// ── Which hub a row belongs to ───────────────────────────────────────
//
// 'operations' for the Operations hub (its routes under /api/ops, its
// records, and switching it on or off), 'deal_hub' for everything else.
// Worked out when the log is READ, from the path and the record type, so
// rows written before this existed are tagged too and nothing is stored
// twice. HUB_SQL and hubOf must agree; the tests hold them together.
export const OPS_ENTITY_TYPES = ['project', 'remedial', 'ops_task', 'ops_note', 'order_line', 'time_entry', 'ops'];
export const HUB_SQL = `CASE WHEN a.path LIKE '/api/ops/%'
    OR a.entity_type IN (${OPS_ENTITY_TYPES.map((t) => `'${t}'`).join(', ')})
    OR (a.entity_type = 'feature' AND a.entity_id = 'operations')
  THEN 'operations' ELSE 'deal_hub' END`;
export function hubOf({ path, entityType, entityId } = {}) {
  if (String(path || '').startsWith('/api/ops/') || OPS_ENTITY_TYPES.includes(entityType)) return 'operations';
  if (entityType === 'feature' && entityId === 'operations') return 'operations';
  return 'deal_hub';
}

/** A copy of a request body that is safe and small enough to keep. */
export function sanitiseBody(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (${value.length} chars)` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= MAX_DEPTH) return '[…]';
  if (Array.isArray(value)) {
    const out = value.slice(0, MAX_ARRAY).map((v) => sanitiseBody(v, depth + 1));
    if (value.length > MAX_ARRAY) out.push(`… ${value.length - MAX_ARRAY} more`);
    return out;
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY.test(k) ? '[removed]' : sanitiseBody(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/** The whole body, sanitised and capped as one JSON value. */
export function bodyForLog(body) {
  if (body == null || (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0)) return null;
  const safe = sanitiseBody(body);
  const text = JSON.stringify(safe);
  if (text.length <= MAX_BODY_CHARS) return safe;
  return { truncated: true, keys: typeof body === 'object' ? Object.keys(body).slice(0, 40) : [], preview: text.slice(0, MAX_BODY_CHARS) };
}

/** 'deal.update', 'deal.delete', 'task.create', 'deal.status', 'ai.ask' … */
export function actionFor(method, entityType, route = '') {
  if (!entityType) return null;
  // The last fixed word of the route, for sub-actions: /deals/:id/status,
  // /deals/:id/followers, /tasks/:id/complete.
  const words = String(route).split('/').filter((s) => s && !s.startsWith(':'));
  const tail = words.length > 2 ? words[words.length - 1] : null;
  if (tail) return `${entityType}.${tail}`;
  const verb = { POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete' }[method] || method.toLowerCase();
  return `${entityType}.${verb}`;
}

/** What one request is about, from where it was sent. */
export function describe(req) {
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  // From the full path, not baseUrl: '/api/deals/x' → 'deals' however far
  // into the routers the request got.
  const base = path.split('/')[2] || null;
  const entityType = ENTITY_BY_BASE[base] || base;
  const routePath = req.route?.path ? `${req.baseUrl || ''}${req.route.path}` : null;
  const params = req.params || {};
  const entityId = params.id || params.dealId || params.opportunityId || params.contactId ||
    params.taskId || params.noteId || params.calendarId || params.businessId || null;
  return {
    path,
    route: routePath,
    entityType,
    entityId,
    action: actionFor(req.method, entityType, routePath || path)
  };
}

/** An id from a create's response, when the URL had none. */
export function idFromResponse(body) {
  if (!body || typeof body !== 'object') return null;
  return body.id || body.opportunity?.id || body.contact?.id || body.task?.id || body.note?.id ||
    body.business?.id || body.appointment?.id || body.record?.id || body.view?.id || null;
}

/**
 * Express middleware. `write` is injectable for tests; in the app it inserts
 * the row under the request's location.
 */
export function auditMiddleware({ write = insertRow } = {}) {
  return (req, res, next) => {
    if (!WRITE_METHODS.has(req.method)) return next();
    const fullPath = String(req.originalUrl || req.url || '').split('?')[0];
    if (SKIP.some((re) => re.test(fullPath))) return next();

    const started = Date.now();
    // Keep a create's new id from its JSON reply.
    const json = res.json.bind(res);
    res.json = (body) => {
      try { res.locals.auditResultId = idFromResponse(body); } catch { /* never block the reply */ }
      return json(body);
    };

    res.on('finish', () => {
      const locationId = req.session?.locationId || req.locationId || null;
      // No location: refused before sign-in (401). Nothing to attribute.
      if (!locationId) return;
      const d = describe(req);
      const own = res.locals?.audit || null;
      const sent = bodyForLog(req.body);
      const row = {
        locationId,
        userId: req.session?.userId || null,
        method: req.method,
        route: d.route,
        path: d.path,
        entityType: own?.entityType || d.entityType,
        entityId: own?.entityId || d.entityId || res.locals?.auditResultId || null,
        action: own?.action || d.action,
        status: res.statusCode,
        durationMs: Date.now() - started,
        body: own?.detail ? { sent, outcome: bodyForLog(own.detail) } : sent
      };
      // Changes the request made by itself, one row each (see noteAudit).
      // Only for a request that succeeded: a refused one changed nothing.
      const extra = res.statusCode < 400 ? (res.locals?.auditExtra || []) : [];
      const rows = [row, ...extra.map((e) => ({
        ...row,
        entityType: e.entityType || row.entityType,
        entityId: e.entityId || null,
        action: e.action,
        durationMs: null,
        body: e.detail ? { outcome: bodyForLog(e.detail), by: row.action } : { by: row.action }
      }))];
      for (const r of rows) {
        Promise.resolve()
          .then(() => write(r))
          .catch((err) => logger.warn({ err, path: r.path }, 'audit log write failed (request unaffected)'));
      }
    });
    next();
  };
}

/**
 * One row written directly, for a change made outside a web request (a
 * feature switched on from the command line or the internal API). Never
 * throws: an audit failure must not undo the change it describes.
 */
export async function writeAuditRow({ locationId, userId = null, method = 'SCRIPT', path, entityType, entityId = null, action, status = 200, body = null }) {
  try {
    await insertRow({ locationId, userId, method, route: null, path, entityType, entityId, action, status, durationMs: null, body: bodyForLog(body) });
  } catch (err) {
    logger.warn({ err, action, locationId }, 'audit log write failed (change unaffected)');
  }
}

async function insertRow(r) {
  await withTenant(r.locationId, (client) => client.query(
    `INSERT INTO audit_log
       (location_id, user_id, method, route, path, entity_type, entity_id, action, status, duration_ms, body)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [r.locationId, r.userId, r.method, r.route, r.path, r.entityType, r.entityId, r.action,
      r.status, r.durationMs, r.body == null ? null : JSON.stringify(r.body)]
  ));
}
