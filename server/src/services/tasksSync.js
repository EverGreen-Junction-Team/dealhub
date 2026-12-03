// tasksSync.js — daily reconciliation for the `tasks` table.
//
// WHY THIS EXISTS. GHL fires TaskCreate, TaskComplete and TaskDelete — but
// there is NO TaskUpdate event. Re-checked against HighLevel's webhook index
// (docs/category/webhook, 24 Nov 2026): 78 events documented, three of them
// task events, and none of them an update. So editing a task's title, body, due date or
// assignee in GHL reached us through nothing at all: the row kept whatever it
// had when it was created, forever. That is the bug this closes.
//
// SOURCE. Two paths, tried in order:
//
//   1. POST /locations/{id}/tasks/search — one paged sweep for the whole
//      sub-account. Needs `locations/tasks.readonly`.
//
//      This comment used to say the app does not hold that scope, because
//      every location 401'd on it in production. Probing the live token
//      disproved it: `locations/tasks.readonly` IS granted, and the search
//      call works. Whatever caused those 401s, it was not this scope.
//
//      Worth knowing: the search response does NOT include a task's
//      `relations`, so it cannot tell us which deals a task is linked to.
//      Only GET /locations/{id}/tasks/{taskId} returns those — see
//      scripts/backfillTaskRelations.js.
//
//   2. GET /contacts/{id}/tasks per contact — covered by `contacts.readonly`,
//      which we already hold. One call per contact that has tasks, so it is
//      slower, but it works today with no scope change and no reauthorisation.
//
// The search path is tried first and falls back automatically, so adding the
// scope later needs no code change — the next run simply uses the fast path.
//
// The fallback only asks about contacts we ALREADY have a task for, read from
// our own table. What that catches and misses:
//
//   ✓ every edit to a task we have seen                     (the reported bug)
//   ✓ tasks added in GHL to a contact that already has one  (same call)
//   ✗ a task on a contact with no tasks in our table at all
//
// That last gap is covered by TaskCreate, which does fire. Only a dropped
// create webhook can hide a task entirely — and the search path, once scoped,
// closes even that.
//
// ── WHAT THE DELETE PASS CANNOT FIX, MEASURED ───────────────────────
//
// probe:tasksweep, run across all four production locations (24 Nov 2026):
// the search path works everywhere, and GHL returned EVERY task we hold —
// 80/80, 41/41, 1097 against our 1095, 958 against our 956. Zero stale rows
// anywhere.
//
// So ten nights of `deleted: 0` were ten nights of there being nothing to
// delete. This sweep was healthy the whole time. The phantom tasks — the
// ones a rep cannot edit because GHL answers "The task id is invalid" — are
// IN GHL's own search results while its write endpoints reject them. No
// amount of reconciliation here can clear them, because from this side they
// do not look stale. That is what ghlTaskWrite's forgetUnknownTask is for:
// the only moment the inconsistency is visible is a write that fails.
//
// The two locations where GHL returned slightly MORE than we hold are a
// different, smaller thing: a couple of tasks whose upsert failed. They are
// logged individually at warn with the Postgres code and constraint.
//
// Deletes are reconciled: a task that no longer comes back from GHL is
// soft-deleted, matching what the TaskDelete webhook does. Guarded so a failed
// or truncated sweep can never be read as "GHL has no tasks" — see
// shouldReconcileDeletes, shared with businessesSync for exactly this reason.
//
// Idempotent: re-running changes nothing on the second pass, and the UPDATE
// carries a WHERE so unchanged rows are not rewritten.

import { rawQuery } from '../db.js';
import { getActiveInstall, ghlRequest } from './ghlClient.js';
import { ensureContactExists } from './contactStub.js';
import { logger } from '../utils/logger.js';
import { recordSyncRun } from './syncRunLog.js';
import { shouldReconcileDeletes } from './businessesReconcile.js';
import { MAX_CONTACTS_PER_RUN, fallbackReach, looksCapped } from './taskSweepReach.js';

const PAGE_SIZE = 100;

// Fallback-path limits. A ceiling on calls per run so a location with a large
// contact base cannot turn the nightly job into an hours-long crawl, and a
// small pause between calls because GHL rate-limits per location.
const THROTTLE_MS = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Guard against an unbounded loop if the endpoint ever ignores paging and keeps
// returning a full page. 500 pages is 50k tasks, far beyond any real
// sub-account.
const MAX_PAGES = 500;

function toTimestamp(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * One page of the location's tasks.
 *
 * Their search endpoints vary in what they call the collection and how they
 * page, so both common shapes are accepted rather than assuming one.
 */
async function fetchTaskPage(install, locationId, skip) {
  const { data } = await ghlRequest(install, {
    method: 'POST',
    url: `/locations/${encodeURIComponent(locationId)}/tasks/search`,
    data: { limit: PAGE_SIZE, skip },
    // Needs locations/tasks.readonly. Without it a 401 here must NOT mark the
    // install reauth_required — doing so halted callRecordingSync and
    // conversationProvidersSync across every location the first time this ran.
    scopeOptional: true
  });
  const rows = data?.tasks || data?.data || [];
  return Array.isArray(rows) ? rows : [];
}

/**
 * Contacts we already hold at least one live task for.
 *
 * Ordered by most recent task activity, so if the cap truncates the list what
 * gets dropped is the least likely to have changed.
 */
async function contactsWithTasks(locationId) {
  const { rows } = await rawQuery(
    `SELECT contact_id,
            max(COALESCE(updated_at_ghl, created_at_ghl, imported_at)) AS last_seen
       FROM tasks
      WHERE location_id = $1
        AND contact_id IS NOT NULL
        AND deleted_at IS NULL
      GROUP BY contact_id
      ORDER BY last_seen DESC NULLS LAST
      LIMIT $2`,
    [locationId, MAX_CONTACTS_PER_RUN]
  );
  return rows.map((r) => r.contact_id);
}

// Task counts that might be a page rather than a total.
//
// GET /contacts/{id}/tasks takes no limit or skip parameter and is not
// documented as paged, so in principle it returns everything. But "in
// principle" is not good enough to delete rows on: if it silently caps at a
// page, every task past the cap looks deleted. A contact that comes back
// with EXACTLY a round page-sized number is indistinguishable from a capped
// one, so its tasks are still written, and it is simply left out of the
// delete scope. The cost is a stale row on one unusual contact; the cost of
// being wrong the other way is losing their task list.
/**
 * The fallback sweep.
 *
 * Returns the tasks, plus the contacts whose lists we can trust enough to
 * delete against — which is the only thing standing between this and a
 * wrongly emptied task list, now that `truncated` no longer blocks the pass.
 */
async function fetchTasksPerContact(install, locationId) {
  const contactIds = await contactsWithTasks(locationId);
  const tasks = [];
  const failedContacts = new Set();
  let failed = 0;
  let maybeCapped = 0;

  for (const contactId of contactIds) {
    try {
      const { data } = await ghlRequest(install, {
        method: 'GET',
        url: `/contacts/${encodeURIComponent(contactId)}/tasks`
      });
      const rows = Array.isArray(data?.tasks) ? data.tasks : [];
      // The per-contact endpoint omits contactId on the task body; the caller
      // needs it, and we know it from the request.
      for (const t of rows) tasks.push({ contactId, ...t });
      // Written either way; only trusted for deletes if the count does not
      // look like a page boundary. See SUSPICIOUS_COUNTS.
      if (looksCapped(rows.length)) {
        maybeCapped++;
        failedContacts.add(contactId);
        logger.warn(
          { locationId, contactId, count: rows.length },
          'tasksSync: contact task count sits exactly on a page boundary — '
          + 'not reconciling deletes for this contact'
        );
      }
    } catch (err) {
      const status = err.response?.status;
      if (status === 404) {
        // Contact gone in GHL. contactsSync owns that; leave its tasks alone —
        // and exclude it from the covered set so they are not deleted here.
        failedContacts.add(contactId);
        continue;
      }
      failed++;
      failedContacts.add(contactId);
      logger.warn(
        { locationId, contactId, status, err },
        'tasksSync: contact task fetch failed'
      );
    }
    await sleep(THROTTLE_MS);
  }

  // ── WHY `truncated` IS FALSE HERE EVEN WHEN CONTACTS FAILED ─────────
  //
  // It used to be `failed > 0 || contactIds.length >= MAX_CONTACTS_PER_RUN`,
  // and that is why this sweep deleted nothing, night after night.
  //
  // `truncated` disables the delete pass for the WHOLE LOCATION. But this
  // path does not need it to be safe, because it is already safe by a
  // stronger mechanism: the delete is confined to `contactIds` below, and a
  // contact we could not reach is filtered out of that list. Its tasks are
  // outside the UPDATE's WHERE clause and cannot be touched. The same goes
  // for the MAX_CONTACTS_PER_RUN cap — a contact past the cap was never in
  // the list, so it is never in the delete scope either.
  //
  // So the flag was pure redundancy with a very large cost. Up to 1500 HTTP
  // calls run here, 60ms apart, against an endpoint that rate-limits per
  // location. ONE transient failure anywhere in that sequence set the flag,
  // and the entire location's reconciliation was abandoned — including for
  // the 1499 contacts that answered perfectly. Over ten nights it never once
  // got a clean run, which is exactly what "deleted: 0 every night" was.
  //
  // The truncation guard still matters on the SEARCH path, where the list is
  // location-wide and there is no scoping to fall back on. It is untouched
  // there, and shouldReconcileDeletes still refuses an empty list on both.
  //
  // The covered list — the contacts whose answers we trust — is the ONLY
  // safety mechanism now, so it is computed in one tested place.
  return {
    tasks,
    ...fallbackReach({ contactIds, excluded: failedContacts }),
    failedContacts: failed,
    maybeCapped
  };
}

/**
 * Write one task from GHL's shape.
 *
 * Deliberately mirrors taskWriter's INSERT rather than sharing it: the webhook
 * path also runs opportunity attribution, which needs the event context.
 *
 * opportunity_id is NOT in the column list at all, so a nightly sweep can never
 * unlink a task from the deal the attribution engine assigned it.
 */
async function upsertTask(locationId, t) {
  const taskId = t.id || t._id;
  if (!taskId) return false;

  // FK safety, exactly as taskWriter does on the webhook path.
  //
  // tasks.contact_id references contacts, and the location-wide search returns
  // tasks for contacts we may not have synced yet — a lead created in GHL
  // moments ago, or one contactsSync hasn't reached. Without this the row is
  // rejected by the FK and the task is silently skipped, which is what the two
  // production failures were.
  //
  // Stubs the contact if needed; contactsSync fills in the real fields later.
  if (t.contactId) {
    await ensureContactExists(locationId, t.contactId);
  }

  const { rowCount } = await rawQuery(
    `INSERT INTO tasks (
       location_id, task_id, contact_id,
       assigned_to, title, body, status, due_at,
       completed_at, raw_task, from_backfill,
       created_at_ghl, updated_at_ghl, imported_at, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,$11,$12, now(), now()
     )
     ON CONFLICT (location_id, task_id) DO UPDATE SET
       contact_id   = COALESCE(EXCLUDED.contact_id, tasks.contact_id),
       assigned_to  = EXCLUDED.assigned_to,
       -- Assigned outright, not COALESCEd: this is the whole point of the sync.
       -- An edit in GHL that CLEARED a body must clear it here, and COALESCE
       -- would make every field write-once.
       title        = EXCLUDED.title,
       body         = EXCLUDED.body,
       due_at       = EXCLUDED.due_at,
       status       = EXCLUDED.status,
       completed_at = EXCLUDED.completed_at,
       raw_task     = EXCLUDED.raw_task,
       updated_at_ghl = COALESCE(EXCLUDED.updated_at_ghl, tasks.updated_at_ghl),
       updated_at   = now(),
       -- A task that reappears in GHL after being soft-deleted comes back.
       deleted_at   = NULL,
       ghl_rejected_at = NULL
     WHERE
       -- Skip the write when nothing changed. Without this every run rewrites
       -- every row and bumps updated_at, which makes "what changed last night"
       -- unanswerable from the table.
       (tasks.title       IS DISTINCT FROM EXCLUDED.title
       OR tasks.body     IS DISTINCT FROM EXCLUDED.body
       OR tasks.due_at   IS DISTINCT FROM EXCLUDED.due_at
       OR tasks.status   IS DISTINCT FROM EXCLUDED.status
       OR tasks.assigned_to IS DISTINCT FROM EXCLUDED.assigned_to
       OR tasks.deleted_at IS NOT NULL)
       -- EXCEPT a task GHL refused as unknown (ghlTaskWrite, migration 152).
       -- GHL's search can go on listing a task it has deleted; bringing it
       -- back put it in the rep's overdue list every morning. It returns
       -- only if GHL shows it changed after the refusal (a task moved to
       -- another contact does).
       AND NOT (
         tasks.ghl_rejected_at IS NOT NULL
         AND (EXCLUDED.updated_at_ghl IS NULL OR EXCLUDED.updated_at_ghl <= tasks.ghl_rejected_at)
       )`,
    [
      locationId, taskId, t.contactId || null,
      t.assignedTo || null,
      t.title || null,
      t.body || null,
      t.completed === true ? 'completed' : 'open',
      toTimestamp(t.dueDate),
      t.completed === true ? (toTimestamp(t.dateUpdated) || new Date()) : null,
      t,
      toTimestamp(t.dateAdded),
      toTimestamp(t.dateUpdated)
    ]
  );
  // rowCount 0 means the WHERE skipped it — unchanged, not failed.
  return rowCount > 0;
}

/**
 * Soft-delete tasks GHL no longer has.
 *
 * NEVER runs on a failed or truncated sweep. `NOT (task_id = ANY('{}'))`
 * matches EVERY row, so one bad response would blank the whole task list while
 * reporting success — the same trap businessesSync hit, which is why that
 * guard is shared rather than reimplemented.
 */
async function reconcileDeletes(locationId, seenIds, { truncated, contactIds = null }) {
  // Returns { reconcile, reason } — NOT a boolean. Treating it as one would
  // make `if (!result)` always false and the guard would never fire, which is
  // the exact failure it exists to prevent.
  const verdict = shouldReconcileDeletes({ seenCount: seenIds.length, truncated });
  if (!verdict.reconcile) {
    logger.warn(
      { locationId, seenCount: seenIds.length, truncated, reason: verdict.reason },
      'tasksSync: skipping delete reconciliation'
    );
    // NOT a bare 0. "Skipped" and "ran, found nothing to delete" are
    // completely different states that both used to come back as zero — and
    // the run that recorded them threw the difference away, so sync_runs
    // showed deleted:0 every night for either reason. That ambiguity is how
    // stale tasks went unnoticed: the one number anybody could check said
    // the same thing whether the sweep was working or not running at all.
    return { deleted: 0, skipped: true, reason: verdict.reason };
  }
  // SCOPE MATTERS. The search path sees the whole location, so "not in the
  // list" means deleted. The per-contact path only ever asked about contacts we
  // already held a task for — a location-wide delete against ITS list would
  // soft-delete every task on every contact we never queried.
  //
  // So the fallback passes the contacts it actually covered, and the delete is
  // confined to those.
  const scoped = Array.isArray(contactIds);
  if (scoped && contactIds.length === 0) {
    return { deleted: 0, skipped: true, reason: 'no contacts were covered' };
  }

  const { rowCount } = await rawQuery(
    scoped
      ? `UPDATE tasks
            SET status = 'deleted', deleted_at = now(), updated_at = now()
          WHERE location_id = $1
            AND deleted_at IS NULL
            AND contact_id = ANY($3::text[])
            AND NOT (task_id = ANY($2::text[]))`
      : `UPDATE tasks
            SET status = 'deleted', deleted_at = now(), updated_at = now()
          WHERE location_id = $1
            AND deleted_at IS NULL
            AND NOT (task_id = ANY($2::text[]))`,
    scoped ? [locationId, seenIds, contactIds] : [locationId, seenIds]
  );
  return { deleted: rowCount || 0, skipped: false, reason: null };
}

/**
 * Sync one location.
 */
export async function syncTasksForLocation(locationId) {
  const install = await getActiveInstall(locationId);
  if (!install) {
    logger.warn({ locationId }, 'tasksSync: no active install — skipping');
    return { seen: 0, changed: 0, deleted: 0, truncated: false };
  }

  const seenIds = [];
  let changed = 0;
  let truncated = false;
  let source = 'search';
  // null = the whole location was swept (search path). An array = only these
  // contacts were covered, and deletes must be confined to them.
  let coveredContacts = null;
  // Only set on the fallback path; null on the search path, which sweeps the
  // whole location and has no notion of partial reach.
  let fallbackReach = null;

  // Collect first, write second — so a fetch failure partway through cannot
  // leave `truncated` unset while seenIds looks complete.
  let all = [];
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const tasks = await fetchTaskPage(install, locationId, page * PAGE_SIZE);
      if (tasks.length === 0) break;
      all.push(...tasks);
      if (tasks.length < PAGE_SIZE) break;
      if (page === MAX_PAGES - 1) truncated = true;
    }
  } catch (err) {
    if (err.code !== 'GHL_SCOPE_MISSING') throw err;
    // The search endpoint needs a scope we don't hold. Fall back to the
    // per-contact sweep, which contacts.readonly already covers.
    logger.info(
      { locationId },
      'tasksSync: search endpoint unavailable — falling back to per-contact fetch '
      + '(add the locations/tasks.readonly scope to use the faster path)'
    );
    source = 'per-contact';
    const fallback = await fetchTasksPerContact(install, locationId);
    all = fallback.tasks;
    truncated = fallback.truncated;
    coveredContacts = fallback.contactIds;
    // How complete that sweep was. It no longer BLOCKS the delete pass —
    // the pass is scoped to the contacts below — but a run that reached 900
    // of 1500 contacts should say so, or the next person reads a healthy
    // 'success' and assumes the whole location was checked.
    fallbackReach = {
      attempted: fallback.attempted,
      covered: fallback.covered,
      failedContacts: fallback.failedContacts,
      maybeCapped: fallback.maybeCapped,
      cappedAtLimit: fallback.cappedAtLimit
    };
  }

  for (const t of all) {
    const id = t.id || t._id;
    if (!id) continue;
    seenIds.push(id);
    try {
      if (await upsertTask(locationId, t)) changed++;
    } catch (err) {
      // Postgres errors carry nothing useful on .message — the diagnosis is in
      // code/detail/constraint. Logging only .message produced `{"type":"Error"}`
      // in production, which said a task failed but not why.
      logger.warn(
        {
          locationId, taskId: id, contactId: t.contactId || null,
          err,
          pgCode: err.code || null,
          detail: err.detail || null,
          constraint: err.constraint || null,
          column: err.column || null
        },
        'tasksSync: upsert failed'
      );
    }
  }

  const sweep = await reconcileDeletes(locationId, seenIds, {
    truncated, contactIds: coveredContacts
  });

  const stats = {
    source,
    seen: seenIds.length,
    changed,
    deleted: sweep.deleted,
    truncated,
    // Why nothing was deleted, when nothing was. Carried up to the recorded
    // run rather than only logged, so the question is answerable from the
    // table a month later — long after the logs have rotated away.
    deletesSkipped: sweep.skipped,
    skipReason: sweep.reason,
    ...(fallbackReach ? { reach: fallbackReach } : {})
  };
  logger.info({ locationId, ...stats }, 'tasksSync: location synced');
  return stats;
}

/**
 * Every active install. Entry point for the nightly cron.
 */
export async function syncAllTasks() {
  const startedAt = new Date();
  // uninstalled_at IS NULL, matching businessesSync — there is no `status`
  // column on installs.
  const { rows } = await rawQuery(
    `SELECT location_id FROM installs WHERE uninstalled_at IS NULL`
  );

  if (rows.length === 0) {
    logger.info('tasksSync: no active installs — skipping');
    await recordSyncRun({
      jobName: 'tasksSync', objectType: 'tasks', scope: 'all',
      status: 'success', startedAt, stats: { locations: 0 }
    });
    return;
  }

  let locations = 0;
  let changed = 0;
  let deleted = 0;
  let failed = 0;
  let seen = 0;
  // The three facts that explain a deleted count, which the recorded run
  // used to drop on the floor. Without them "deleted: 0" means either "GHL
  // and we agree" or "the sweep never ran", and nobody can tell which.
  let deletesSkipped = 0;
  const skipReasons = new Set();
  const sources = new Set();

  for (const { location_id: locationId } of rows) {
    try {
      const s = await syncTasksForLocation(locationId);
      locations++;
      changed += s.changed;
      deleted += s.deleted;
      seen += s.seen;
      sources.add(s.source);
      if (s.deletesSkipped) {
        deletesSkipped++;
        if (s.skipReason) skipReasons.add(s.skipReason);
      }
    } catch (err) {
      failed++;
      logger.error(
        { err, status: err.response?.status, locationId },
        'tasksSync: location failed'
      );
    }
  }

  // 'partial' when a location's delete pass was skipped, not just when one
  // threw. A run that fetched everything and then declined to reconcile has
  // not done its job, and recording it as a clean success is what let ten
  // nights of deleted:0 look healthy.
  const status = failed > 0
    ? 'partial'
    : (deletesSkipped > 0 ? 'partial' : 'success');

  await recordSyncRun({
    jobName: 'tasksSync', objectType: 'tasks', scope: 'all',
    status,
    startedAt,
    stats: {
      locations, changed, deleted, failed, seen,
      sources: [...sources],
      deletesSkipped,
      skipReasons: [...skipReasons]
    }
  });
}
