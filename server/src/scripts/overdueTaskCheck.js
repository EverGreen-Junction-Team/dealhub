#!/usr/bin/env node
//
// READ-ONLY. Why does a contact's task still show as overdue?
//
//   node src/scripts/overdueTaskCheck.js <email> [<email> …]
//
// For each email, in every installed sub-account it is found in:
//   • the contact's deals and their status (lost / open / won)
//   • every task we hold for the contact: open or completed, due, created
//   • what GHL itself says about the same tasks right now (GET only)
//   • who completed or changed them through Deal Hub (audit_log)
//
// What the answer usually is:
//   OURS open, GHL completed      → we missed GHL's "task completed" event
//   both open, new created dates  → something (a GHL workflow) keeps making
//                                   a new task; completing one does not
//                                   stop the next
//   both completed                → the list showing it is not ours
//
// Writes nothing, to either side.

import 'dotenv/config';
import pg from 'pg';
import { getActiveInstall, ghlRequest } from '../services/ghlClient.js';

const emails = process.argv.slice(2).map((e) => e.trim().toLowerCase()).filter(Boolean);
if (!emails.length) {
  console.error('Usage: node src/scripts/overdueTaskCheck.js <email> [<email> …]');
  process.exit(1);
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const uk = (d) => (d ? new Date(d).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' }) : '—');
const q = async (loc, sql, params) => {
  await db.query("SELECT set_config('app.location_id', $1, false)", [loc]);
  return (await db.query(sql, params)).rows;
};

try {
  await db.query('BEGIN READ ONLY');
  const locations = (await db.query('SELECT location_id FROM installs WHERE uninstalled_at IS NULL')).rows.map((r) => r.location_id);

  for (const email of emails) {
    console.log(`\n════ ${email}`);
    let found = false;
    for (const loc of locations) {
      const contacts = await q(loc,
        `SELECT contact_id, concat_ws(' ', first_name, last_name) AS name, deleted_at
           FROM contacts WHERE location_id = $1 AND lower(email) = $2`, [loc, email]);
      for (const c of contacts) {
        found = true;
        console.log(`\n  sub-account ${loc} · contact ${c.name || '?'} (${c.contact_id})${c.deleted_at ? ' · DELETED' : ''}`);

        const deals = await q(loc,
          `SELECT opportunity_id, name, status, pipeline_name, current_stage_name, is_deleted, updated_at
             FROM opportunities WHERE location_id = $1 AND contact_id = $2 ORDER BY updated_at DESC`, [loc, c.contact_id]);
        console.log(`  deals (${deals.length}):`);
        for (const d of deals) console.log(`    ${String(d.status).padEnd(9)} ${d.name} · ${d.pipeline_name || ''} / ${d.current_stage_name || ''}${d.is_deleted ? ' · deleted' : ''} (${d.opportunity_id})`);

        const ours = await q(loc,
          `SELECT task_id, title, status, due_at, completed_at, created_at_ghl, assigned_to_name, opportunity_id, from_backfill, updated_at
             FROM tasks WHERE location_id = $1 AND contact_id = $2 ORDER BY created_at_ghl DESC NULLS LAST`, [loc, c.contact_id]);

        // GHL's own view, read only.
        let ghl = null;
        try {
          const install = await getActiveInstall(loc);
          if (install) {
            const { data } = await ghlRequest(install, { method: 'GET', url: `/contacts/${encodeURIComponent(c.contact_id)}/tasks` });
            ghl = new Map((data?.tasks || []).map((t) => [t.id, t]));
          }
        } catch (err) {
          console.log(`  (could not read GHL: ${err.response?.status || ''} ${err.message})`);
        }

        console.log(`  tasks (${ours.length} ours${ghl ? `, ${ghl.size} in GHL` : ''}):`);
        for (const t of ours) {
          const g = ghl?.get(t.task_id);
          const ghlSays = !ghl ? '?' : !g ? 'NOT IN GHL' : (g.completed ? 'completed' : 'open');
          const flag = ghl && g && t.status === 'open' && g.completed ? '  ◀ GHL says completed, we say open'
            : ghl && !g && t.status === 'open' ? '  ◀ gone from GHL, still open here' : '';
          console.log(`    ours=${t.status.padEnd(9)} ghl=${ghlSays.padEnd(10)} due ${uk(t.due_at)} · created ${uk(t.created_at_ghl)} · ${t.assigned_to_name || 'unassigned'} · "${t.title}"${flag}`);
        }
        if (ghl) {
          for (const [id, g] of ghl) {
            if (!ours.some((t) => t.task_id === id)) {
              console.log(`    ours=MISSING   ghl=${(g.completed ? 'completed' : 'open').padEnd(10)} due ${uk(g.dueDate)} · created ${uk(g.dateAdded)} · "${g.title}"  ◀ in GHL, not here`);
            }
          }
        }

        const audit = await q(loc,
          `SELECT a.at, coalesce(u.name, a.user_id, 'system') AS who, a.action, a.entity_id, a.status
             FROM audit_log a LEFT JOIN users u ON u.location_id = a.location_id AND u.user_id = a.user_id
            WHERE a.location_id = $1 AND (a.entity_id = ANY($2) OR a.entity_id = $3)
            ORDER BY a.at`, [loc, ours.map((t) => t.task_id).concat(deals.map((d) => d.opportunity_id)), c.contact_id]);
        if (audit.length) {
          console.log('  changed through Deal Hub:');
          for (const a of audit) console.log(`    ${uk(a.at)}  ${a.who}  ${a.action}  ${a.entity_id}  ${a.status}`);
        }
      }
    }
    if (!found) console.log('  not found in any sub-account');
  }
  console.log('');
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
