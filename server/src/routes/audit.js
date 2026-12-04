// routes/audit.js — read the audit log (migration 150).
//
// GET /api/audit?type=&kind=&userId=&hub=&entityId=&from=&to=&limit=&cursor=
//
//   type     deal | contact | task | note | business | appointment | other
//            (Deal Hub), operations (all of the Operations hub), or one
//            Operations record type: ops:project | ops:remedial |
//            ops:ops_task | ops:ops_note | ops:order_line | ops:time_entry |
//            ops:other (AI questions, syncs, settings) — comma-separated
//   kind     create | update | delete | refused
//   userId   a GHL user id, or 'none' for rows with no user (system)
//   hub      'operations' or 'deal_hub' — every entry says which it is (`hub`)
//   cursor   the `nextCursor` of the previous page (`before` still works)
//
// Newest first, with the user's name and the record's name joined in (the
// record is still there after a delete: every delete in the mirror is soft).
//
// WHO CAN READ IT: only the people the 'audit' feature names for this
// sub-account (location_features, `npm run feature -- <loc> audit --users …`).
// It shows who changed what across the whole sub-account, so the server
// refuses everyone else — hiding the tab is not the guard.

import express from 'express';
import { withTenant } from '../db.js';
import { requireSession } from './auth.js';
import { HUB_SQL } from '../services/auditLog.js';
import { hasFeature } from '../services/locationFeatures.js';
import { getActiveInstall } from '../services/ghlClient.js';
import { getUserName } from '../services/ghlEnrichment.js';

export const auditRouter = express.Router();
auditRouter.use(requireSession);
auditRouter.use(async (req, res, next) => {
  try {
    if (await hasFeature(req.locationId, 'audit', req.session?.userId)) return next();
    return res.status(403).json({
      error: 'The audit log is not switched on for you in this sub-account.',
      reason: 'audit_disabled'
    });
  } catch (err) {
    return next(err);
  }
});

const MAX_LIMIT = 200;

// The record types the page filters by. Anything else (settings, saved
// views, AI, calls…) is 'other'; the Operations hub's records are one type.
export const RECORD_TYPES = ['deal', 'contact', 'task', 'note', 'business', 'appointment'];
const TYPE_LIST_SQL = RECORD_TYPES.map((t) => `'${t}'`).join(', ');
// The Operations hub's records, each its own type under the hub.
export const OPS_RECORD_TYPES = ['project', 'remedial', 'ops_task', 'ops_note', 'order_line', 'time_entry'];
const OPS_LIST_SQL = OPS_RECORD_TYPES.map((t) => `'${t}'`).join(', ');

/** SQL for one `type` value, or null for an unknown one. Pure. */
export function typeClause(type) {
  if (RECORD_TYPES.includes(type)) return `(a.entity_type = '${type}' AND (${HUB_SQL}) = 'deal_hub')`;
  if (type === 'operations') return `(${HUB_SQL}) = 'operations'`;
  const ops = type.startsWith('ops:') ? type.slice(4) : null;
  if (ops && OPS_RECORD_TYPES.includes(ops)) return `(a.entity_type = '${ops}' AND (${HUB_SQL}) = 'operations')`;
  if (ops === 'other') return `(coalesce(a.entity_type, '') NOT IN (${OPS_LIST_SQL}) AND (${HUB_SQL}) = 'operations')`;
  if (type === 'other') return `(coalesce(a.entity_type, '') NOT IN (${TYPE_LIST_SQL}) AND (${HUB_SQL}) = 'deal_hub')`;
  return null;
}

/** SQL for a `kind`, or null. A refused request changed nothing, so it is its own kind. Pure. */
export function kindClause(kind) {
  if (kind === 'create') return "(a.status < 400 AND a.action LIKE '%.create')";
  if (kind === 'delete') return "(a.status < 400 AND a.action LIKE '%.delete')";
  if (kind === 'update') return "(a.status < 400 AND a.action NOT LIKE '%.create' AND a.action NOT LIKE '%.delete')";
  if (kind === 'refused') return '(a.status >= 400)';
  return null;
}

// The record's name, whatever it is. One row at most; nothing for a type
// with no table of its own.
const RECORD_SQL = `
  LEFT JOIN LATERAL (
      SELECT o.name AS label, (o.is_deleted OR o.deleted_at IS NOT NULL) AS gone
        FROM opportunities o
       WHERE a.entity_type = 'deal' AND o.location_id = a.location_id AND o.opportunity_id = a.entity_id
      UNION ALL
      SELECT coalesce(nullif(trim(concat_ws(' ', c.first_name, c.last_name)), ''), c.email, c.phone),
             c.deleted_at IS NOT NULL
        FROM contacts c
       WHERE a.entity_type = 'contact' AND c.location_id = a.location_id AND c.contact_id = a.entity_id
      UNION ALL
      SELECT t.title, t.deleted_at IS NOT NULL
        FROM tasks t
       WHERE a.entity_type = 'task' AND t.location_id = a.location_id AND t.task_id = a.entity_id
      UNION ALL
      SELECT left(trim(regexp_replace(n.body, '<[^>]+>', ' ', 'g')), 90), n.deleted_at IS NOT NULL
        FROM notes n
       WHERE a.entity_type = 'note' AND n.location_id = a.location_id AND n.note_id = a.entity_id
      UNION ALL
      SELECT b.name, false
        FROM businesses b
       WHERE a.entity_type = 'business' AND b.location_id = a.location_id AND b.business_id = a.entity_id
      UNION ALL
      SELECT ap.title, ap.deleted_at IS NOT NULL
        FROM appointments ap
       WHERE a.entity_type = 'appointment' AND ap.location_id = a.location_id AND ap.appointment_id = a.entity_id
      UNION ALL
      SELECT r.number, r.deleted_at IS NOT NULL
        FROM ops_records r
       WHERE a.entity_type IN ('project', 'remedial', 'ops_task', 'ops_note', 'order_line', 'time_entry')
         AND r.location_id = a.location_id AND r.record_id = a.entity_id
      LIMIT 1
  ) rec ON true`;

auditRouter.get('/', async (req, res, next) => {
  const locationId = req.locationId;
  const q = req.query || {};
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), MAX_LIMIT);
  const where = ['a.location_id = $1'];
  const params = [locationId];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };

  const types = String(q.type || '').split(',').map((t) => t.trim()).filter(Boolean);
  const typeSql = types.map(typeClause).filter(Boolean);
  if (typeSql.length) where.push(`(${typeSql.join(' OR ')})`);
  const kindSql = kindClause(String(q.kind || ''));
  if (kindSql) where.push(kindSql);

  if (q.hub === 'operations' || q.hub === 'deal_hub') add(`(${HUB_SQL}) = ?`, q.hub);
  if (q.entityId) add('a.entity_id = ?', String(q.entityId).trim());
  if (q.userId === 'none') where.push('a.user_id IS NULL');
  else if (q.userId) add('a.user_id = ?', String(q.userId));
  if (q.action) add('a.action = ?', String(q.action));
  if (q.from && !Number.isNaN(Date.parse(q.from))) add('a.at >= ?', new Date(q.from).toISOString());
  if (q.to && !Number.isNaN(Date.parse(q.to))) add('a.at <= ?', new Date(q.to).toISOString());
  const before = q.cursor || q.before;
  if (before && /^\d+$/.test(String(before))) add('a.id < ?', String(before));

  try {
    const rows = await withTenant(locationId, async (client) => (await client.query(
      `SELECT a.id, a.at, a.user_id, u.name AS user_name, a.method, a.route, a.path, ${HUB_SQL} AS hub,
              a.entity_type, a.entity_id, a.action, a.status, a.duration_ms, a.body,
              rec.label AS record_label, rec.gone AS record_gone
         FROM audit_log a
         LEFT JOIN users u ON u.location_id = a.location_id AND u.user_id = a.user_id
         ${RECORD_SQL}
        WHERE ${where.join(' AND ')}
        ORDER BY a.id DESC
        LIMIT ${limit + 1}`,
      params
    )).rows);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const nextCursor = hasMore ? String(page[page.length - 1].id) : null;
    // A NAME FOR EVERYONE. The join finds this sub-account's own users only;
    // an agency user, or one from another sub-account, came back as a bare
    // id ("H7VOmtm31IkdEUUu3HqP"). Those, and the people named inside a
    // row's details (a feature switch's user list, an assignee), are asked
    // of GHL (cached). A failed lookup leaves the id, as before.
    const wanted = new Set();
    for (const r of page) {
      if (r.user_id && !r.user_name) wanted.add(r.user_id);
      for (const id of userIdsIn(r.body)) wanted.add(id);
    }
    const names = wanted.size ? await namesFor(locationId, [...wanted]) : new Map();
    for (const r of page) {
      if (!r.user_name && names.has(r.user_id)) r.user_name = names.get(r.user_id);
      const own = userIdsIn(r.body).filter((id) => names.has(id));
      r.names = own.length ? Object.fromEntries(own.map((id) => [id, names.get(id)])) : null;
    }
    res.json({
      entries: page.map((r) => ({
        id: String(r.id),
        at: r.at,
        hub: r.hub,
        userId: r.user_id,
        userName: r.user_name || null,
        method: r.method,
        route: r.route,
        path: r.path,
        entityType: r.entity_type,
        entityId: r.entity_id,
        recordLabel: r.record_label || null,
        recordGone: r.record_gone === true,
        action: r.action,
        status: r.status,
        durationMs: r.duration_ms,
        body: r.body,
        // Names for the user ids inside `body`, so the page can show people.
        names: r.names || null
      })),
      hasMore,
      nextCursor,
      nextBefore: nextCursor
    });
  } catch (err) {
    next(err);
  }
});

// Keys whose values are GHL user ids (a single id or a list).
const USER_KEYS = /^(assigned_?to|assignedTo|owner(Id)?|userIds?|user_ids?|authorId|assignedUserId|followers)$/i;
const ID_SHAPE = /^[A-Za-z0-9]{15,32}$/;

/** Pure: every user id held under a user key anywhere in an audit body. */
export function userIdsIn(body, out = new Set()) {
  if (!body || typeof body !== 'object') return [...out];
  for (const [k, v] of Object.entries(body)) {
    if (USER_KEYS.test(k)) {
      for (const id of Array.isArray(v) ? v : [v]) if (typeof id === 'string' && ID_SHAPE.test(id)) out.add(id);
    } else if (v && typeof v === 'object') userIdsIn(v, out);
  }
  return [...out];
}

/** user id → name, from this sub-account's users or GHL (cached). Never throws. */
export async function namesFor(locationId, ids, { install = null, lookup = getUserName } = {}) {
  const out = new Map();
  try {
    const inst = install || await getActiveInstall(locationId);
    if (!inst) return out;
    const some = ids.slice(0, 40);
    const names = await Promise.all(some.map((id) => lookup(inst, id).catch(() => null)));
    some.forEach((id, i) => { if (names[i] && names[i] !== id) out.set(id, names[i]); });
  } catch (_) { /* the ids stay as they are */ }
  return out;
}
