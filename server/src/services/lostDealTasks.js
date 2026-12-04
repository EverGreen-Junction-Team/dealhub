// lostDealTasks.js — when a deal is marked Lost, complete its open tasks.
//
// WHY. In GHL a task belongs to the contact, not the deal, so marking a deal
// Lost leaves its follow-ups open. They then go overdue for a client who is
// no longer active (BGD, Dec 2026: Peter's "Follow up" on David – Guild
// Court, due 3 Dec, on a deal already Lost).
//
// WHEN. Only on the moment a deal BECOMES Lost (stageHistoryWriter,
// `closeTasksOnLost`): on GHL's webhook for a deal marked Lost in GHL or by a
// bulk update there, and on Deal Hub's write-through for one marked Lost in
// Deal Hub (that copy is Lost before the webhook arrives, so the webhook then
// sees no change and nothing runs twice). The nightly sync and the backfill
// never trigger it: they would complete tasks on deals lost months ago.
//
// WHICH TASKS. Open tasks linked to THIS deal (its primary deal, or one of
// its linked deals) — never every task on the contact. A task also linked
// to another deal that is still open is left alone: that deal still needs it.
//
// SWITCH. ON in every sub-account by default, including ones installed
// later (locationFeatures ON_BY_DEFAULT). To stop it in one:
// `npm run feature -- <locationId> lost_tasks --off`.
//
// Completed through GHL (the same call as ticking the box), so GHL and Deal
// Hub agree. Each one is in the audit log as "Closed automatically" with no
// user. Never throws: a failure here must not fail the deal's webhook.

import { withTenant } from '../db.js';
import { hasFeature } from './locationFeatures.js';
import { setGhlTaskCompleted } from './ghlTaskWrite.js';
import { writeAuditRow } from './auditLog.js';
import { logger } from '../utils/logger.js';

export const FEATURE = 'lost_tasks';

// A bulk update can mark many deals Lost at once; a single deal with more
// open tasks than this is not a follow-up list, so stop and log.
export const MAX_TASKS_PER_DEAL = 25;

/** Pure: did this event turn the deal Lost? A deal we had never seen does not count. */
export function becameLost(priorStatus, newStatus) {
  return priorStatus != null && priorStatus !== 'lost' && newStatus === 'lost';
}

// $1 location, $2 the deal that became Lost.
export const OPEN_TASKS_SQL = `
  SELECT t.task_id, t.contact_id, t.title
    FROM tasks t
   WHERE t.location_id = $1
     AND t.status = 'open'
     AND t.deleted_at IS NULL
     AND (t.opportunity_id = $2
          OR EXISTS (SELECT 1 FROM task_relations tr
                      WHERE tr.location_id = t.location_id
                        AND tr.task_id = t.task_id
                        AND tr.opportunity_id = $2))
     AND NOT EXISTS (
          SELECT 1 FROM opportunities o
           WHERE o.location_id = t.location_id
             AND o.opportunity_id <> $2
             AND o.status = 'open'
             AND coalesce(o.is_deleted, false) = false
             AND o.deleted_at IS NULL
             AND (o.opportunity_id = t.opportunity_id
                  OR o.opportunity_id IN (SELECT tr2.opportunity_id FROM task_relations tr2
                                           WHERE tr2.location_id = t.location_id
                                             AND tr2.task_id = t.task_id)))
   ORDER BY t.due_at NULLS LAST
   LIMIT ${MAX_TASKS_PER_DEAL + 1}`;

async function findOpenTasks(locationId, opportunityId) {
  return withTenant(locationId, async (client) =>
    (await client.query(OPEN_TASKS_SQL, [locationId, opportunityId])).rows);
}

const DEFAULT_DEPS = {
  isOn: (locationId) => hasFeature(locationId, FEATURE, null),
  findOpenTasks,
  complete: (install, task) => setGhlTaskCompleted(install, { contactId: task.contact_id, taskId: task.task_id }, true),
  audit: writeAuditRow
};

/**
 * Complete the open tasks of a deal that has just become Lost.
 * Returns { completed, failed, skipped } — `skipped` says why nothing ran.
 */
export async function completeTasksOfLostDeal(install, { opportunityId, dealName = null }, deps = {}) {
  const d = { ...DEFAULT_DEPS, ...deps };
  const locationId = install?.location_id;
  const out = { completed: 0, failed: 0, skipped: null };
  try {
    if (!locationId || !opportunityId) { out.skipped = 'missing ids'; return out; }
    if (!(await d.isOn(locationId))) { out.skipped = 'switched off'; return out; }

    const tasks = await d.findOpenTasks(locationId, opportunityId);
    if (!tasks.length) { out.skipped = 'no open tasks'; return out; }
    if (tasks.length > MAX_TASKS_PER_DEAL) {
      logger.warn({ locationId, opportunityId, count: tasks.length }, 'lostDealTasks: too many open tasks on one deal — left alone');
      out.skipped = 'too many tasks';
      return out;
    }

    for (const task of tasks) {
      let status = 200;
      try {
        await d.complete(install, task);
        out.completed += 1;
      } catch (err) {
        status = Number(err?.status) || 500;
        out.failed += 1;
        logger.warn({ err, locationId, opportunityId, taskId: task.task_id }, 'lostDealTasks: could not complete task');
      }
      await d.audit({
        locationId, userId: null, method: 'AUTO', path: `deal/${opportunityId}/lost`,
        entityType: 'task', entityId: task.task_id, action: 'task.auto_close', status,
        body: { title: task.title || null, why: 'Deal marked Lost', deal: dealName || opportunityId }
      });
    }
    logger.info({ locationId, opportunityId, ...out }, 'lostDealTasks: deal became Lost — open tasks completed');
  } catch (err) {
    logger.error({ err, locationId, opportunityId }, 'lostDealTasks: failed (deal unaffected)');
    out.skipped = 'error';
  }
  return out;
}
