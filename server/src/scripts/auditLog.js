// auditLog.js — READ-ONLY. Who did what through Deal Hub, from audit_log
// (migration 150).
//
// Usage (on the server, from ~/pipelinePluse/server):
//   node src/scripts/auditLog.js <locationId> [fromISO] [toISO] [--hub operations|deal_hub] [--entity <id>] [--user <userId>] [--action <deal.delete>]
// e.g.
//   node src/scripts/auditLog.js IFcSg4YvuVlx56msjbdf 2026-12-01T00:00:00Z
//   node src/scripts/auditLog.js IFcSg4YvuVlx56msjbdf --entity Glw7W3JwiG1wmrTUg1MU

import 'dotenv/config';
import pg from 'pg';
import { HUB_SQL } from '../services/auditLog.js';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null; };
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const [locationId, from, to] = positional;
if (!locationId) {
  console.error('Usage: node src/scripts/auditLog.js <locationId> [fromISO] [toISO] [--hub operations|deal_hub] [--entity <id>] [--user <userId>] [--action <name>]');
  process.exit(1);
}

const where = ['a.location_id = $1'];
const params = [locationId];
const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
if (from) add('a.at >= ?', from);
if (to) add('a.at <= ?', to);
if (flag('hub')) add(`(${HUB_SQL}) = ?`, flag('hub'));
if (flag('entity')) add('a.entity_id = ?', flag('entity'));
if (flag('user')) add('a.user_id = ?', flag('user'));
if (flag('action')) add('a.action = ?', flag('action'));

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const uk = (d) => new Date(d).toLocaleString('en-GB', { timeZone: 'Europe/London' });
try {
  await client.query('BEGIN READ ONLY');
  await client.query("SELECT set_config('app.location_id', $1, true)", [locationId]);
  const { rows } = await client.query(
    `SELECT a.at, ${HUB_SQL} AS hub, COALESCE(u.name, a.user_id, '?') AS who, a.action, a.entity_id, a.status, a.body
       FROM audit_log a
       LEFT JOIN users u ON u.location_id = a.location_id AND u.user_id = a.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY a.at
      LIMIT 2000`, params);
  console.log(`\n${rows.length} change(s) (UK time)\n`);
  for (const r of rows) {
    const what = r.body ? JSON.stringify(r.body).slice(0, 120) : '';
    console.log(`  ${uk(r.at)}  ${(r.hub === 'operations' ? 'OPS' : 'DEAL').padEnd(4)}  ${String(r.who).padEnd(22)}  ${String(r.action || '').padEnd(18)}  ${String(r.entity_id || '').padEnd(22)}  ${r.status}  ${what}`);
  }
  console.log('');
} finally {
  await client.query('ROLLBACK').catch(() => {});
  await client.end();
}
