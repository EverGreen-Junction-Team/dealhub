// locationFeatures.js — which sub-accounts (and users) have a feature.
//
// One row per (location, feature) in `location_features` (migration 149).
// Set by us — `npm run ops:enable` or PUT /internal/features — never from
// inside a client's sub-account. Read at sign-in so the dashboard knows what
// to show, and by each feature's routes so hiding the menu is not the only
// thing standing between a user and the data.
//
// user_ids empty = everyone in the sub-account; otherwise only those GHL
// user ids.

import { withTenant } from '../db.js';
import { writeAuditRow } from './auditLog.js';

// lost_tasks: complete a deal's open tasks when it is marked Lost
// (lostDealTasks.js). A sub-account switch: no user list.
// support: Support Hub (routes/support.js, migration 153). The dashboard tab
// is for the people named; the EGJ MCP's Support Hub tools only need the
// sub-account switched on (subAccountHas), whoever's Claude is calling.
export const FEATURES = ['operations', 'audit', 'lost_tasks', 'support'];

// Features ON in every sub-account that has no row for them, including one
// installed later. A row still wins: `--off` switches one sub-account off.
export const ON_BY_DEFAULT = new Set(['lost_tasks']);

/** Pure: the row that applies — the stored one, or the default when there is none. */
export function effectiveRow(feature, row) {
  if (row) return row;
  return ON_BY_DEFAULT.has(feature) ? { feature, enabled: true, user_ids: [] } : null;
}

// Features that are only ever for NAMED people. The audit log shows who
// changed what across the whole sub-account, so an empty user list means
// NOBODY, not everyone — switching it on without names cannot open it up.
// Support Hub's tab is the same while it is tried out: on for the people
// named, and for nobody else, even with the switch on.
export const NAMED_USERS_ONLY = new Set(['audit', 'support']);

// For the Support Hub tab only: open to EVERYONE in the sub-account, people
// added later included, by writing this in place of names. An explicit word
// rather than an empty list, so no sub-account opens up by accident. The
// audit log never takes it: who changed what stays for named people.
export const EVERYONE = '*';
export const EVERYONE_ALLOWED = new Set(['support']);

/** Pure: is this row on for this user? */
export function featureAllows(row, userId) {
  if (!row || row.enabled !== true) return false;
  const users = Array.isArray(row.user_ids) ? row.user_ids.filter(Boolean) : [];
  if (!users.length) return !NAMED_USERS_ONLY.has(row.feature);
  if (users.includes(EVERYONE) && EVERYONE_ALLOWED.has(row.feature)) return true;
  return Boolean(userId) && users.includes(userId);
}

/** { operations: true|false, … } for one signed-in user. */
export async function featuresFor(locationId, userId) {
  if (!locationId) return Object.fromEntries(FEATURES.map((f) => [f, false]));
  const rows = await withTenant(locationId, async (client) => {
    const { rows: r } = await client.query(
      'SELECT feature, enabled, user_ids FROM location_features WHERE location_id = $1',
      [locationId]
    );
    return r;
  });
  const byFeature = new Map(rows.map((r) => [r.feature, r]));
  return Object.fromEntries(FEATURES.map((f) => [f, featureAllows(effectiveRow(f, byFeature.get(f)), userId)]));
}

export async function hasFeature(locationId, feature, userId) {
  return (await featuresFor(locationId, userId))[feature] === true;
}

/** Is the feature switched on for the sub-account at all, whoever is named? */
export async function subAccountHas(locationId, feature) {
  if (!locationId || !FEATURES.includes(feature)) return false;
  const row = effectiveRow(feature, await getFeatureRow(locationId, feature));
  return row?.enabled === true;
}

/** Turn a feature on or off for a sub-account. userIds: [] = everyone. */
export async function setFeature(locationId, feature, { enabled, userIds, by }) {
  if (!FEATURES.includes(feature)) throw new Error(`Unknown feature: ${feature}`);
  if (typeof enabled !== 'boolean') throw new Error('enabled must be true or false');
  const users = Array.isArray(userIds) ? userIds.map((u) => String(u).trim()).filter(Boolean) : null;
  const before = await getFeatureRow(locationId, feature).catch(() => null);
  const row = await withTenant(locationId, async (client) => {
    const { rows: [row] } = await client.query(
      `INSERT INTO location_features (location_id, feature, enabled, user_ids, updated_by, updated_at)
       VALUES ($1, $2, $3, COALESCE($4::text[], '{}'), $5, now())
       ON CONFLICT (location_id, feature) DO UPDATE
         SET enabled = EXCLUDED.enabled,
             user_ids = COALESCE($4::text[], location_features.user_ids),
             updated_by = EXCLUDED.updated_by,
             updated_at = now()
       RETURNING location_id, feature, enabled, user_ids, updated_by, updated_at`,
      [locationId, feature, enabled, users, by || null]
    );
    return row;
  });
  // Who switched what on or off for whom — in the audit log with every other
  // change (it is made from the command line or the internal API, so no
  // request middleware sees it).
  await writeAuditRow({
    locationId, userId: by || null, method: 'SET', path: `feature/${feature}`,
    entityType: 'feature', entityId: feature, action: `feature.${enabled ? 'enable' : 'disable'}`,
    body: { from: before ? { enabled: before.enabled, userIds: before.user_ids } : null, to: { enabled: row.enabled, userIds: row.user_ids } }
  });
  return row;
}

export async function getFeatureRow(locationId, feature) {
  return withTenant(locationId, async (client) => {
    const { rows: [row] } = await client.query(
      `SELECT location_id, feature, enabled, user_ids, updated_by, updated_at
         FROM location_features WHERE location_id = $1 AND feature = $2`,
      [locationId, feature]
    );
    return row || null;
  });
}
