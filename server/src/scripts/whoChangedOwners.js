// whoChangedOwners.js — READ-ONLY. Which deals changed owner in a time
// window, from whom to whom, and which signed-in users were active in Deal Hub
// around then.
//
// Written for an incident: on 30 Nov 2026, 16:59–17:18 UTC, ~40 deals in one
// sub-account were saved through Deal Hub and their owner set to one person.
// GHL's audit log names only the app, and Deal Hub's request log keeps no
// user, so:
//
//   1. FROM → TO comes from opportunity_field_history, written when GHL's
//      webhook reports the change (old and new owner id, with the time).
//   2. WHO is circumstantial: the only rows that carry the signed-in user and
//      a time are AI runs, display preferences and saved views. Someone using
//      any of them in the window is a lead, not proof.
//
// Usage (on the server, from ~/pipelinePluse/server):
//   node src/scripts/whoChangedOwners.js <locationId> <fromISO> <toISO>
// e.g.
//   node src/scripts/whoChangedOwners.js IFcSg4YvuVlx56msjbdf 2026-11-30T16:50:00Z 2026-11-30T17:30:00Z

import 'dotenv/config';
import pg from 'pg';

const [locationId, from, to] = process.argv.slice(2);
if (!locationId || !from || !to) {
  console.error('Usage: node src/scripts/whoChangedOwners.js <locationId> <fromISO> <toISO>');
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const uk = (d) => new Date(d).toLocaleString('en-GB', { timeZone: 'Europe/London' });

async function safe(label, sql, params) {
  try {
    return (await client.query(sql, params)).rows;
  } catch (err) {
    console.log(`  (${label}: ${err.message})`);
    return [];
  }
}

try {
  await client.query('BEGIN READ ONLY');
  // Row-level security keys on this, as every request does.
  await client.query("SELECT set_config('app.location_id', $1, true)", [locationId]);

  const changes = await safe('owner changes', `
    SELECT h.changed_at, o.name AS deal, h.opportunity_id,
           h.old_value #>> '{}' AS from_id, uf.name AS from_name,
           h.new_value #>> '{}' AS to_id,   ut.name AS to_name,
           h.detected_via
      FROM opportunity_field_history h
      LEFT JOIN opportunities o ON o.location_id = h.location_id AND o.opportunity_id = h.opportunity_id
      LEFT JOIN users uf ON uf.location_id = h.location_id AND uf.user_id = h.old_value #>> '{}'
      LEFT JOIN users ut ON ut.location_id = h.location_id AND ut.user_id = h.new_value #>> '{}'
     WHERE h.location_id = $1
       AND h.field_key = 'assigned_to'
       AND h.changed_at BETWEEN $2 AND $3
     ORDER BY h.changed_at`, [locationId, from, to]);

  console.log(`\nOWNER CHANGES ${uk(from)} – ${uk(to)} (UK time): ${changes.length}\n`);
  for (const c of changes) {
    console.log(`  ${uk(c.changed_at)}  ${(c.deal || c.opportunity_id).slice(0, 40).padEnd(40)}  ` +
      `${c.from_name || c.from_id || '(unassigned)'}  →  ${c.to_name || c.to_id || '(unassigned)'}`);
  }

  // Summary: from whom, to whom.
  const pairs = {};
  for (const c of changes) {
    const k = `${c.from_name || c.from_id || '(unassigned)'}  →  ${c.to_name || c.to_id || '(unassigned)'}`;
    pairs[k] = (pairs[k] || 0) + 1;
  }
  console.log('\nSUMMARY');
  for (const [k, n] of Object.entries(pairs).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${k}`);

  // Who was signed in and doing something around then. Widened by 30 minutes
  // either side: preferences and views are often saved before or after.
  const wideFrom = new Date(Date.parse(from) - 30 * 60e3).toISOString();
  const wideTo = new Date(Date.parse(to) + 30 * 60e3).toISOString();
  const active = [
    ...(await safe('ai_runs', `SELECT 'AI request' AS what, triggered_by AS uid, created_at AS at
                                 FROM ai_runs WHERE location_id = $1 AND triggered_by IS NOT NULL
                                  AND created_at BETWEEN $2 AND $3`, [locationId, wideFrom, wideTo])),
    ...(await safe('ui_preferences', `SELECT 'Display preferences saved' AS what, COALESCE(updated_by, user_id) AS uid, updated_at AS at
                                 FROM ui_preferences WHERE location_id = $1
                                  AND updated_at BETWEEN $2 AND $3`, [locationId, wideFrom, wideTo])),
    ...(await safe('saved_views', `SELECT 'Saved view changed' AS what, user_id AS uid, updated_at AS at
                                 FROM saved_views WHERE location_id = $1
                                  AND updated_at BETWEEN $2 AND $3`, [locationId, wideFrom, wideTo]))
  ];
  const names = Object.fromEntries((await safe('users', 'SELECT user_id, name, email FROM users WHERE location_id = $1', [locationId]))
    .map((u) => [u.user_id, u.name || u.email]));

  console.log(`\nSIGNED-IN ACTIVITY ${uk(wideFrom)} – ${uk(wideTo)} (leads, not proof): ${active.length}\n`);
  for (const a of active.sort((x, y) => new Date(x.at) - new Date(y.at))) {
    console.log(`  ${uk(a.at)}  ${(names[a.uid] || a.uid || '?').padEnd(28)}  ${a.what}`);
  }
  console.log('');
} finally {
  await client.query('ROLLBACK').catch(() => {});
  await client.end();
}
