// opsSync.js — keeps Deal Hub's copy of the Operations Hub records current.
//
// Three ways in, all ending in the same upsert:
//   fullSync(locationId)          "Sync now", first open, and the daily cron
//   syncOneRecord(...)            a RecordCreate/Update/Delete webhook —
//                                 always re-read from GHL, never trusted
//                                 from the payload (its shape is not
//                                 documented; the raw event is in ghl_raw)
//   the routes' own writes        write-through after GHL accepts a save
//
// GHL is the record. A failure here leaves the copy stale, never wrong for
// long: the next sync puts it right.

import { withTenant, rawQuery } from '../db.js';
import { logger } from '../utils/logger.js';
import { getActiveInstall } from './ghlClient.js';
import { recordSyncRun } from './syncRunLog.js';
import { KINDS, JOB_KINDS, kindForObjectKey } from './opsSpec.js';
import { syncOrderCalendar } from './opsOrderCalendar.js';
import {
  fetchObjectSchema, fetchAssociations, searchAllRecords, getRecord, relationsFor
} from './opsGhl.js';
import {
  saveSchema, loadSchemaCache, upsertRecord, markDeleted, markUnseenDeleted, replaceRelations, getRow
} from './opsStore.js';

const SCHEMA_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const RELATION_KINDS = [...JOB_KINDS, 'order'];

export class OpsSetupError extends Error {
  constructor(message, reason) { super(message); this.status = 409; this.reason = reason; }
}

export async function installFor(locationId) {
  const install = await getActiveInstall(locationId);
  if (!install) throw new OpsSetupError('Deal Hub has no working connection to this sub-account — ask your admin to reconnect Deal Hub.', 'no_install');
  return install;
}

// ── Schema ───────────────────────────────────────────────────────────

/** Read all six objects' fields and every association from GHL; cache them. */
export async function refreshSchema(locationId, install = null) {
  const inst = install || await installFor(locationId);
  // The six objects and the association list together, not one after
  // another: in sequence it was ~13 GHL round trips, ~20 s on a live
  // sub-account, and a page waited on all of them.
  const kinds = Object.entries(KINDS);
  const [assocs, ...fetched] = await Promise.all([
    fetchAssociations(inst),
    ...kinds.map(([, spec]) => fetchObjectSchema(inst, spec.objectKey).then(
      (s) => ({ s }),
      (err) => {
        if (err?.response?.status === 404 || err?.response?.status === 400) return { missing: true };
        throw err;
      }
    ))
  ]);
  const out = {};
  const missing = [];
  kinds.forEach(([kind, spec], i) => {
    const r = fetched[i];
    if (r.missing) { missing.push(spec.objectKey); return; }
    r.s.associations = assocs.filter((a) => a.firstObjectKey === spec.objectKey || a.secondObjectKey === spec.objectKey);
    out[kind] = { objectKey: spec.objectKey, ...r.s };
  });
  await withTenant(locationId, async (client) => {
    for (const s of Object.values(out)) await saveSchema(client, locationId, s.objectKey, s);
  });
  if (missing.length) logger.warn({ locationId, missing }, 'ops: custom objects missing in GHL');
  return { schemas: out, missing };
}

// One refresh per location at a time: pages opened together while the
// copy is stale share it rather than each starting its own.
const refreshing = new Map();
function refreshOnce(locationId) {
  if (!refreshing.has(locationId)) {
    refreshing.set(locationId, refreshSchema(locationId).finally(() => refreshing.delete(locationId)));
  }
  return refreshing.get(locationId);
}

/**
 * The cached schemas. Older than six hours, the cached copy is still
 * returned AT ONCE and a fresh one is fetched behind it (a field added in
 * GHL shows on the next page, not this one) — a page used to wait ~20 s for
 * that refresh. Only with no copy at all (first visit), or `force` (Set up's
 * refresh), does the caller wait for GHL.
 */
export async function getSchemas(locationId, { force = false } = {}) {
  const cached = await withTenant(locationId, (client) => loadSchemaCache(client, locationId));
  const stale = !cached.project || Object.values(cached).some((s) => Date.now() - new Date(s.refreshedAt).getTime() > SCHEMA_MAX_AGE_MS);
  if (!force && !stale) return cached;
  if (!force && cached.project) {
    refreshOnce(locationId).catch((err) => logger.warn({ err, locationId }, 'ops: background schema refresh failed — the cached copy stays'));
    return cached;
  }
  try {
    return (await refreshOnce(locationId)).schemas;
  } catch (err) {
    if (cached.project) {
      logger.warn({ err, locationId }, 'ops: schema refresh failed — using the cached copy');
      return cached;
    }
    throw err;
  }
}

// ── Records ──────────────────────────────────────────────────────────

async function setSyncState(locationId, status, error) {
  await withTenant(locationId, (client) => client.query(
    `INSERT INTO ops_settings (location_id, last_sync_at, last_sync_status, last_sync_error, updated_at)
     VALUES ($1, now(), $2, $3, now())
     ON CONFLICT (location_id) DO UPDATE SET
       last_sync_at = now(), last_sync_status = EXCLUDED.last_sync_status,
       last_sync_error = EXCLUDED.last_sync_error`,
    [locationId, status, error ? String(error).slice(0, 500) : null]
  ));
}

export async function syncState(locationId) {
  return withTenant(locationId, async (client) => {
    const { rows: [r] } = await client.query(
      'SELECT last_sync_at, last_sync_status, last_sync_error FROM ops_settings WHERE location_id = $1', [locationId]
    );
    return { lastSyncAt: r?.last_sync_at || null, status: r?.last_sync_status || null, error: r?.last_sync_error || null };
  });
}

/** Re-read one job's relations (won deal, contacts, companies, remedials). */
export async function syncRelationsFor(locationId, recordId, install = null) {
  const inst = install || await installFor(locationId);
  const rels = await relationsFor(inst, recordId);
  await withTenant(locationId, (client) => replaceRelations(client, locationId, recordId, rels));
  return rels;
}

async function inPool(items, n, fn) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(n, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift();
      try { await fn(item); } catch (err) { logger.warn({ err }, 'ops: pooled sync step failed'); }
    }
  });
  await Promise.all(workers);
}

const running = new Set();

/** Everything, from GHL: schema, all six objects' records, job relations. */
export async function fullSync(locationId, { relations = true } = {}) {
  if (running.has(locationId)) return { skipped: 'already running' };
  running.add(locationId);
  const startedAt = new Date();
  const stats = {};
  try {
    const install = await installFor(locationId);
    const { schemas, missing } = await refreshSchema(locationId, install);
    for (const [kind, spec] of Object.entries(KINDS)) {
      if (!schemas[kind]) continue;
      const since = new Date();
      const recs = await searchAllRecords(install, spec.objectKey);
      await withTenant(locationId, async (client) => {
        for (const r of recs) await upsertRecord(client, locationId, kind, r, schemas[kind]);
        stats[kind] = { seen: recs.length, removed: await markUnseenDeleted(client, locationId, kind, since) };
      });
    }
    if (relations) {
      const jobs = await withTenant(locationId, async (client) => {
        const { rows } = await client.query(
          `SELECT record_id FROM ops_records WHERE location_id = $1 AND kind = ANY($2) AND deleted_at IS NULL`,
          // Jobs (won deal, contacts, companies, remedials) and order lines
          // (their supplier company).
          [locationId, RELATION_KINDS]
        );
        return rows.map((r) => r.record_id);
      });
      await inPool(jobs, 4, (id) => syncRelationsFor(locationId, id, install));
      stats.relationsFor = jobs.length;
    }
    // Order lines changed in the CRM itself move their calendar events too.
    stats.ordersCalendar = await syncOrderCalendar(locationId);
    await setSyncState(locationId, missing.length ? 'partial' : 'success', missing.length ? `Missing in your CRM: ${missing.join(', ')}` : null);
    await recordSyncRun({ jobName: 'opsSync', objectType: 'ops_records', locationId, scope: 'location', status: missing.length ? 'partial' : 'success', startedAt, stats });
    logger.info({ locationId, stats }, 'ops: full sync done');
    return { stats, missing };
  } catch (err) {
    await setSyncState(locationId, 'failed', err.message).catch(() => {});
    await recordSyncRun({ jobName: 'opsSync', objectType: 'ops_records', locationId, scope: 'location', status: 'failed', startedAt, error: err.message });
    throw err;
  } finally {
    running.delete(locationId);
  }
}

/**
 * One record, from a webhook: re-read it from GHL and copy it, or mark it
 * deleted. objectKey may be unknown (an undocumented payload) — then every
 * Operations object is tried.
 */
export async function syncOneRecord(locationId, { objectKey, recordId, deleted = false }) {
  if (!recordId) return { skipped: 'no record id' };
  const known = await withTenant(locationId, (client) => getRow(client, locationId, recordId));
  const key = objectKey || known?.object_key || null;
  if (key && !kindForObjectKey(key)) return { skipped: 'not an Operations object' };
  if (deleted) {
    await withTenant(locationId, (client) => markDeleted(client, locationId, recordId));
    if (!key || kindForObjectKey(key) === 'order') syncOrderCalendar(locationId, { orderIds: [recordId] });
    return { deleted: true };
  }
  const install = await installFor(locationId);
  const schemas = await getSchemas(locationId);
  const keys = key ? [key] : Object.values(KINDS).map((k) => k.objectKey);
  for (const k of keys) {
    const kind = kindForObjectKey(k);
    try {
      const rec = await getRecord(install, k, recordId);
      if (!rec) continue;
      await withTenant(locationId, (client) => upsertRecord(client, locationId, kind, rec, schemas[kind]));
      if (kind === 'order') syncOrderCalendar(locationId, { orderIds: [recordId] });
      if (RELATION_KINDS.includes(kind)) await syncRelationsFor(locationId, recordId, install).catch(() => {});
      return { kind, updated: true };
    } catch (err) {
      const status = err?.response?.status;
      if (status === 404 || status === 400) {
        if (key) {
          await withTenant(locationId, (client) => markDeleted(client, locationId, recordId));
          if (kind === 'order') syncOrderCalendar(locationId, { orderIds: [recordId] });
          return { deleted: true };
        }
        continue;
      }
      throw err;
    }
  }
  return { skipped: 'not found in any Operations object' };
}

export async function isOpsEnabled(locationId) {
  const rows = await withTenant(locationId, async (client) => {
    const { rows: r } = await client.query(
      "SELECT enabled FROM location_features WHERE location_id = $1 AND feature = 'operations'", [locationId]
    );
    return r;
  });
  return rows[0]?.enabled === true;
}

/** Daily: every sub-account with the Operations Hub switched on. */
export async function syncOpsForAllInstalls() {
  const startedAt = new Date();
  const { rows } = await rawQuery('SELECT location_id FROM installs WHERE uninstalled_at IS NULL');
  let synced = 0;
  let failed = 0;
  for (const { location_id: loc } of rows) {
    try {
      if (!(await isOpsEnabled(loc))) continue;
      await fullSync(loc);
      synced += 1;
    } catch (err) {
      failed += 1;
      logger.error({ err, locationId: loc }, 'ops: daily sync failed for a sub-account');
    }
  }
  await recordSyncRun({ jobName: 'opsSync', objectType: 'ops_records', scope: 'all', status: failed ? 'partial' : 'success', startedAt, stats: { synced, failed } });
  return { synced, failed };
}

/**
 * A RelationCreate/Delete webhook: if either end is an Operations job we
 * hold, re-read that job's relations from GHL.
 */
export async function handleOpsRelationEvent(locationId, event) {
  const ids = [event?.firstRecordId, event?.secondRecordId].filter(Boolean);
  if (!ids.length) return { skipped: 'no record ids' };
  const jobs = await withTenant(locationId, async (client) => {
    const { rows } = await client.query(
      `SELECT record_id FROM ops_records
        WHERE location_id = $1 AND record_id = ANY($2) AND kind = ANY($3) AND deleted_at IS NULL`,
      [locationId, ids, RELATION_KINDS]
    );
    return rows.map((r) => r.record_id);
  });
  for (const id of jobs) await syncRelationsFor(locationId, id);
  return { jobs: jobs.length };
}
