#!/usr/bin/env node
//
// Re-sync the sub-accounts an AGENCY install covers.
//
//   npm run sync:agency -- [company_id] [--remint]
//
// With no company id, every active agency install. --remint mints a fresh
// token for the sub-accounts already connected too: after the agency
// approved new permissions (an app update), the old sub-account tokens keep
// the old scopes until re-minted. The OAuth callback now does this itself;
// this is for an update that ran before it did.
//
// Mints a token for every sub-account the agency has the app enabled on
// that we do not already hold, and marks uninstalled any agency-minted row
// whose sub-account was removed. The OAuth callback does this once at
// install time and INSTALL webhooks cover additions; this is for when one
// was missed, or after setting GHL_APP_ID for the first time.

import 'dotenv/config';
import { pool, rawQuery } from '../db.js';
import { syncAgencyLocations, getAgencyInstall } from '../services/agencyInstall.js';

async function main() {
  const args = process.argv.slice(2);
  const remint = args.includes('--remint');
  let ids = args.filter((a) => !a.startsWith('--'));
  if (!ids.length) {
    ids = (await rawQuery('SELECT company_id FROM agency_installs WHERE uninstalled_at IS NULL')).rows.map((r) => r.company_id);
    if (!ids.length) { console.log('no active agency install — install the app at agency level first'); return; }
  }
  for (const companyId of ids) {
    const agency = await getAgencyInstall(companyId);
    if (!agency) { console.log(`${companyId}: no active agency install — install the app at agency level first`); continue; }
    const r = await syncAgencyLocations(companyId, { remint });
    console.log(`${companyId}: ${r.wanted} enabled, ${r.minted} minted, ${r.reminted} re-minted, ${r.kept} kept as they were, ${r.removed} removed` +
      (r.failed.length ? `, failed: ${r.failed.join(', ')}` : ''));
  }
}

main()
  .then(() => pool.end())
  .catch((err) => { console.error(err?.message || err); pool.end(); process.exit(1); });
