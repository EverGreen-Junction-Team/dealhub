#!/usr/bin/env node
//
// Switch the Operations Hub on or off for one sub-account.
//
//   npm run ops:enable -- <locationId>                    on, for everyone there
//   npm run ops:enable -- <locationId> --users id1,id2    on, only for those GHL users
//   npm run ops:enable -- <locationId> --everyone         clear the user list
//   npm run ops:enable -- <locationId> --off              off (data in GHL is untouched)
//   npm run ops:enable -- <locationId> --show             print the current row
//
// Same switch as PUT /internal/features/:locationId/operations.

import 'dotenv/config';
import { pool } from '../db.js';
import { setFeature, getFeatureRow } from '../services/locationFeatures.js';

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const locationId = process.argv[2];
  if (!locationId || locationId.startsWith('--')) {
    console.log('usage: npm run ops:enable -- <locationId> [--users id1,id2 | --everyone | --off | --show]');
    return;
  }
  if (process.argv.includes('--show')) {
    console.log(await getFeatureRow(locationId, 'operations') || `${locationId}: no row — off`);
    return;
  }
  const off = process.argv.includes('--off');
  const users = arg('--users');
  const userIds = process.argv.includes('--everyone') ? [] : users ? users.split(',') : undefined;
  const row = await setFeature(locationId, 'operations', { enabled: !off, userIds, by: 'ops:enable script' });
  console.log(`${row.location_id}: operations ${row.enabled ? 'ON' : 'OFF'}` +
    (row.enabled ? (row.user_ids.length ? ` for ${row.user_ids.join(', ')}` : ' for everyone') : ''));
}

main()
  .then(() => pool.end())
  .catch((err) => { console.error(err?.message || err); pool.end(); process.exit(1); });
