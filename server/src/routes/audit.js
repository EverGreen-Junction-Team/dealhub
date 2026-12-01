// routes/audit.js — read the audit log (migration 150).
//
// GET /api/audit?hub=&entityId=&userId=&action=&from=&to=&limit=&before=
//
// hub: 'operations' or 'deal_hub' — every entry says which it is (`hub`).
//
// Newest first, with the user's name joined in. `before` is the id of the
// last row of the previous page. Scoped to the session's location by RLS.

import express from 'express';
import { withTenant } from '../db.js';
import { requireSession } from './auth.js';
import { HUB_SQL } from '../services/auditLog.js';

export const auditRouter = express.Router();
auditRouter.use(requireSession);

const MAX_LIMIT = 200;

auditRouter.get('/', async (req, res, next) => {
  const locationId = req.locationId;
  const q = req.query || {};
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), MAX_LIMIT);
  const where = ['a.location_id = $1'];
  const params = [locationId];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };

  if (q.hub === 'operations' || q.hub === 'deal_hub') add(`(${HUB_SQL}) = ?`, q.hub);
  if (q.entityId) add('a.entity_id = ?', String(q.entityId));
  if (q.userId) add('a.user_id = ?', String(q.userId));
  if (q.action) add('a.action = ?', String(q.action));
  if (q.from && !Number.isNaN(Date.parse(q.from))) add('a.at >= ?', new Date(q.from).toISOString());
  if (q.to && !Number.isNaN(Date.parse(q.to))) add('a.at <= ?', new Date(q.to).toISOString());
  if (q.before && /^\d+$/.test(String(q.before))) add('a.id < ?', String(q.before));

  try {
    const rows = await withTenant(locationId, async (client) => (await client.query(
      `SELECT a.id, a.at, a.user_id, u.name AS user_name, a.method, a.route, a.path, ${HUB_SQL} AS hub,
              a.entity_type, a.entity_id, a.action, a.status, a.duration_ms, a.body
         FROM audit_log a
         LEFT JOIN users u ON u.location_id = a.location_id AND u.user_id = a.user_id
        WHERE ${where.join(' AND ')}
        ORDER BY a.id DESC
        LIMIT ${limit + 1}`,
      params
    )).rows);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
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
        action: r.action,
        status: r.status,
        durationMs: r.duration_ms,
        body: r.body
      })),
      hasMore,
      nextBefore: hasMore ? String(page[page.length - 1].id) : null
    });
  } catch (err) {
    next(err);
  }
});
