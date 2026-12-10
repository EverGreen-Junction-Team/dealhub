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
// Features: operations, audit, lost_tasks, support. `audit` and the Support
// Hub tab are for NAMED people only — with no --users they stay shut for
// everyone (see locationFeatures.js). The Support Hub tab can be opened to
// everyone there, people added later included, with --everyone; `audit`
// cannot. Support Hub through the EGJ MCP only needs the sub-account
// switched on.
//
// --users takes GHL user ids, emails or full names, comma-separated. Each is
// looked up in that sub-account's users; a name that matches nobody, or more
// than one person, stops the script before anything changes.

import 'dotenv/config';
import { pool, withTenant } from '../db.js';
import { FEATURES, NAMED_USERS_ONLY, ON_BY_DEFAULT, EVERYONE, EVERYONE_ALLOWED, setFeature, getFeatureRow } from '../services/locationFeatures.js';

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

/**
 * Pure: each token → one user id, or an error naming the problem.
 *
 * A GHL user id is the same in every sub-account, so the same person listed
 * in several sub-accounts is ONE match, not several.
 */
// What a GHL user id looks like (20 alphanumerics in practice).
const GHL_USER_ID = /^[A-Za-z0-9]{15,32}$/;

export function resolveUsers(tokens, users) {
  const ids = [];
  const problems = [];
  const warnings = [];
  const people = [...new Map(users.map((u) => [u.user_id, u])).values()];
  for (const raw of tokens) {
    const t = raw.trim();
    if (!t) continue;
    const low = t.toLowerCase();
    const hits = people.filter((u) => u.user_id === t ||
      (u.email && u.email.toLowerCase() === low) ||
      (u.name && u.name.trim().toLowerCase() === low));
    if (hits.length === 1) ids.push(hits[0].user_id);
    // An AGENCY user is not in any sub-account's user list (GHL lists only
    // the sub-account's own users), yet signs in with the same id. So an id
    // nobody here has is taken as given — said out loud, never silently.
    else if (!hits.length && GHL_USER_ID.test(t)) {
      ids.push(t);
      warnings.push(`${t} is not in any sub-account's users (an agency user?) — used as given`);
    }
    else if (!hits.length) problems.push(`"${t}" matches nobody here`);
    else problems.push(`"${t}" matches ${hits.length} people: ${hits.map((u) => `${u.name} <${u.email}>`).join(', ')}`);
  }
  return { ids: [...new Set(ids)], problems, warnings };
}

/** Pure: what --everyone writes. A named-people feature needs the explicit marker, where it takes one. */
export function everyoneFor(feature) {
  return NAMED_USERS_ONLY.has(feature) && EVERYONE_ALLOWED.has(feature) ? [EVERYONE] : [];
}

/** Pure: who a row's user list lets in, in words. */
export function describeUsers(feature, userIds = []) {
  if (userIds.includes(EVERYONE) && EVERYONE_ALLOWED.has(feature)) return 'for everyone (people added later too)';
  if (userIds.length) return `for ${userIds.join(', ')}`;
  return NAMED_USERS_ONLY.has(feature) ? 'for NOBODY (this feature needs --users)' : 'for everyone';
}

async function installedLocations() {
  const { rows } = await pool.query('SELECT location_id FROM installs WHERE uninstalled_at IS NULL ORDER BY location_id');
  return rows.map((r) => r.location_id);
}

// Everyone listed in any of these sub-accounts — so a person can be named for
// a sub-account they are not listed in (an agency user, say).
async function usersAcross(locations) {
  const all = [];
  for (const loc of locations) all.push(...await usersOf(loc));
  return all;
}

async function one(locationId, feature, resolved) {
  if (has('--show')) {
    const row = await getFeatureRow(locationId, feature);
    console.log(row ? `${locationId}: ${feature} ${row.enabled ? 'ON' : 'OFF'} users=[${row.user_ids.join(', ')}]` : `${locationId}: ${feature} no row — ${ON_BY_DEFAULT.has(feature) ? 'ON by default' : 'off'}`);
    return;
  }
  const off = has('--off');
  let userIds;
  if (has('--everyone')) userIds = everyoneFor(feature);
  else if (resolved) userIds = resolved;
  const row = await setFeature(locationId, feature, { enabled: !off, userIds, by: 'feature script' });
  const who = describeUsers(feature, row.user_ids);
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
  // Names resolved ONCE, across every installed sub-account, and the same ids
  // written everywhere. Nothing changes anywhere if a name is wrong.
  let resolved;
  if (arg('--users') && !has('--everyone') && !has('--show')) {
    const known = await usersAcross(target === 'all' ? locations : [...new Set([target, ...await installedLocations()])]);
    const { ids, problems, warnings } = resolveUsers(arg("--users").split(","), known);
    for (const w of warnings) console.log(`note: ${w}`);
    if (problems.length || !ids.length) {
      console.log(`NOT CHANGED — ${problems.join('; ') || 'no users given'}` +
        (problems.some((p) => p.includes('@')) ? '. Someone not listed in any sub-account (an agency user) can be given by GHL user id instead.' : ''));
      return;
    }
    const names = new Map(known.map((u) => [u.user_id, `${u.name || '?'} <${u.email || '?'}>`]));
    console.log(`users: ${ids.map((id) => `${id} ${names.get(id) || '(not listed — agency user?)'}`).join(', ')}`);
    resolved = ids;
  }
  for (const loc of locations) await one(loc, feature, resolved);
  if (target === 'all') console.log(`${locations.length} sub-account(s). A sub-account installed later needs this run again.`);
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main()
    .then(() => pool.end())
    .catch((err) => { console.error(err?.message || err); pool.end(); process.exit(1); });
}
