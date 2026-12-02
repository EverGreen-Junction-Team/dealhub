#!/usr/bin/env node
//
// Switch a feature on or off for one sub-account (or every installed one).
//
//   npm run feature -- <locationId|all> <feature> --users "a@x.com,James Smith"
//   npm run feature -- <locationId|all> <feature> --everyone
//   npm run feature -- <locationId|all> <feature> --off
//   npm run feature -- <locationId|all> <feature> --show
//   npm run feature -- <locationId> --list-users          who is in that sub-account
//
// Features: operations, audit. `audit` is for NAMED people only — with no
// --users it stays shut for everyone (see locationFeatures.js).
//
// --users takes GHL user ids, emails or full names, comma-separated. Each is
// looked up in that sub-account's users; a name that matches nobody, or more
// than one person, stops the script before anything changes.

import 'dotenv/config';
import { pool, withTenant } from '../db.js';
import { FEATURES, NAMED_USERS_ONLY, setFeature, getFeatureRow } from '../services/locationFeatures.js';

const argv = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf(name); return i > -1 ? argv[i + 1] : undefined; };
const has = (name) => argv.includes(name);

async function usersOf(locationId) {
  return withTenant(locationId, async (client) => (await client.query(
    `SELECT user_id, name, email FROM users
      WHERE location_id = $1 AND deleted_at IS NULL AND coalesce(active, true)
      ORDER BY name`, [locationId]
  )).rows);
}

/** Pure: each token → one user id, or an error naming the problem. */
export function resolveUsers(tokens, users) {
  const ids = [];
  const problems = [];
  for (const raw of tokens) {
    const t = raw.trim();
    if (!t) continue;
    const low = t.toLowerCase();
    const hits = users.filter((u) => u.user_id === t ||
      (u.email && u.email.toLowerCase() === low) ||
      (u.name && u.name.trim().toLowerCase() === low));
    if (hits.length === 1) ids.push(hits[0].user_id);
    else if (!hits.length) problems.push(`"${t}" matches nobody here`);
    else problems.push(`"${t}" matches ${hits.length} people: ${hits.map((u) => `${u.name} <${u.email}>`).join(', ')}`);
  }
  return { ids: [...new Set(ids)], problems };
}

async function installedLocations() {
  const { rows } = await pool.query('SELECT location_id FROM installs WHERE uninstalled_at IS NULL ORDER BY location_id');
  return rows.map((r) => r.location_id);
}

async function one(locationId, feature) {
  if (has('--show')) {
    const row = await getFeatureRow(locationId, feature);
    console.log(row ? `${locationId}: ${feature} ${row.enabled ? 'ON' : 'OFF'} users=[${row.user_ids.join(', ')}]` : `${locationId}: ${feature} no row — off`);
    return;
  }
  const off = has('--off');
  let userIds;
  if (has('--everyone')) userIds = [];
  else if (arg('--users')) {
    const { ids, problems } = resolveUsers(arg('--users').split(','), await usersOf(locationId));
    if (problems.length) {
      console.log(`${locationId}: NOT CHANGED — ${problems.join('; ')}`);
      return;
    }
    userIds = ids;
  }
  const row = await setFeature(locationId, feature, { enabled: !off, userIds, by: 'feature script' });
  const who = row.user_ids.length
    ? `for ${row.user_ids.join(', ')}`
    : (NAMED_USERS_ONLY.has(feature) ? 'for NOBODY (this feature needs --users)' : 'for everyone');
  console.log(`${row.location_id}: ${feature} ${row.enabled ? `ON ${who}` : 'OFF'}`);
}

async function main() {
  const [target, feature] = argv;
  if (target && !target.startsWith('--') && has('--list-users')) {
    for (const u of await usersOf(target)) console.log(`  ${u.user_id}  ${String(u.name || '').padEnd(26)}  ${u.email || ''}`);
    return;
  }
  if (!target || target.startsWith('--') || !FEATURES.includes(feature)) {
    console.log(`usage: npm run feature -- <locationId|all> <${FEATURES.join('|')}> [--users a,b | --everyone | --off | --show]`);
    console.log('       npm run feature -- <locationId> --list-users');
    return;
  }
  const locations = target === 'all' ? await installedLocations() : [target];
  for (const loc of locations) await one(loc, feature);
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main()
    .then(() => pool.end())
    .catch((err) => { console.error(err?.message || err); pool.end(); process.exit(1); });
}
