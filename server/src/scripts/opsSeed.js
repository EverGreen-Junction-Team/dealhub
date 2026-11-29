#!/usr/bin/env node
//
// Fill a TEST sub-account's Operations Hub with realistic demo data.
//
//   npm run ops:seed -- <locationId> --user <ghlUserId> [--force]
//
// Everything goes through the app's own /api/ops routes, in-process, signed
// as that user — so each record is made exactly as the app makes it: in GHL
// first (custom-object records, their links, the stage steps), then copied.
// The user must have the Operations Hub switched on (npm run ops:enable).
//
// Writes real records into that sub-account's CRM. For test accounts only:
// it refuses to run where there are already more than 3 projects, unless
// --force. Dropdown values are only set where the client's GHL dropdown has
// that option, so it fits whatever options the account has.

import 'dotenv/config';
import express from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { pool, rawQuery } from '../db.js';
import { operationsRouter } from '../routes/operations.js';

const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function main() {
  const locationId = process.argv[2];
  const userId = arg('--user');
  if (!locationId || locationId.startsWith('--') || !userId) {
    console.log('usage: npm run ops:seed -- <locationId> --user <ghlUserId> [--force]');
    return;
  }
  const { rows: [inst] } = await rawQuery('SELECT company_id FROM installs WHERE location_id = $1 AND uninstalled_at IS NULL', [locationId]);
  if (!inst) throw new Error(`${locationId}: no active install`);

  // The real router, signed as the user.
  const app = express();
  app.use('/api/ops', express.json(), operationsRouter);
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const token = jwt.sign({ locationId, companyId: inst.company_id, userId }, config.session.jwtSecret, { expiresIn: 3600, issuer: 'pipelinepulse-server' });
  const base = `http://127.0.0.1:${server.address().port}/api/ops`;
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status}: ${j?.error || 'failed'}`);
    return j;
  };
  const soft = async (what, fn) => { try { return await fn(); } catch (err) { console.log(`  ! ${what}: ${err.message}`); return null; } };

  try {
    const meta = await call('GET', '/meta');
    // A dropdown value only where the account's dropdown has it (by label or key).
    const has = (kind, field, wanted) => {
      const f = (meta.fields[kind] || []).find((x) => x.key === field);
      if (!f) return false;
      if (!f.options?.length) return true;
      const w = String(wanted).toLowerCase();
      return f.options.some((o) => o.label.toLowerCase() === w || o.key.toLowerCase() === w);
    };
    const pick = (kind, obj) => Object.fromEntries(Object.entries(obj).filter(([k, v]) => v != null && has(kind, k, v)));

    const existing = await call('GET', '/jobs?kind=project');
    if (existing.jobs.length > 3 && !process.argv.includes('--force')) {
      throw new Error(`${existing.jobs.length} projects already — this is for test accounts. Use --force to add more anyway.`);
    }

    const tick = async (jobId, n) => {
      const d = await call('GET', `/jobs/${jobId}`);
      for (const s of d.steps.slice(0, n)) await soft('tick step', () => call('PATCH', `/children/${s.id}`, { done: true }));
    };

    const PROJECTS = [
      { addr: '4 Holland Park, London', pc: 'W11 3TH', stage: 'installation', value: 31000, type: 'Supply and fit',
        pay: { deposit_status: 'Paid', deposit_amount: 7750, deposit_date: day(-120), order_invoice_status: 'Raised, unpaid', order_invoice_amount: 15500, order_invoice_date: day(0), final_invoice_status: 'Not raised', final_invoice_amount: 7750 },
        spec: 'Kitchen + boot room. Bora hob, Quooker. Worktops by client.', orders: [
          { item: 'Furniture (cabinetry & joinery)', order_status: 'Confirmed', po_number: 'PO001401', needed_by_date: day(-5), deliver_to: 'Site', confirmation_ref: 'WS2-889', cost: 14800 },
          { item: 'Appliances', order_status: 'Ordered, not confirmed', po_number: 'PO001402', needed_by_date: day(2), deliver_to: 'Site', cost: 6200 },
          { item: 'Paint / finishes', order_status: 'To be ordered', needed_by_date: day(3), deliver_to: 'Site' },
          { item: 'Worktops', order_status: 'Client supply', needed_by_date: day(20), deliver_to: 'Site' },
          { item: 'Quooker install', order_status: 'Not booked', needed_by_date: day(25) }
        ], time: [['Drawings', 6, 'Full drawing set for production'], ['Ordering', 2.5, 'Placed furniture and appliance orders'], ['Project management', 1, 'Client call about delivery dates']],
        notes: [['Access and parking', 'Side gate code 4412. Street parking only before 8am.', 'Site visit']],
        tasks: [['Chase appliance confirmations', day(0)], ['Send client update', day(1)]], updates: { last: day(-12), next: day(0) } },
      { addr: '22 Elm Park Gardens, London', pc: 'SW10 9NY', stage: 'production', value: 54000, type: 'Supply and fit',
        pay: { deposit_status: 'Paid', deposit_amount: 13500, deposit_date: day(-60), order_invoice_status: 'Paid', order_invoice_amount: 27000, order_invoice_date: day(-20), final_invoice_status: 'Not raised' },
        spec: 'Full kitchen and pantry. Painted in-frame, Farrow & Ball Railings.', orders: [
          { item: 'Furniture (cabinetry & joinery)', order_status: 'Ordered, not confirmed', po_number: 'PO001410', needed_by_date: day(6), deliver_to: 'Workshop', cost: 26800 },
          { item: 'Handles & hinges', order_status: 'Ordered, not confirmed', po_number: 'PO001411', needed_by_date: day(1), deliver_to: 'Workshop' },
          { item: 'Waste collection', order_status: 'Booked', needed_by_date: day(14), confirmation_ref: 'AJ-55120' }
        ], time: [['Design', 8, 'Design and quote to sign-off'], ['Drawings', 4, 'Survey measurements into drawings']],
        notes: [['Workshop slot', 'Workshop 1 has the job pencilled for week 2. Confirm Monday.', 'Internal']],
        tasks: [['Confirm workshop production date', day(-2)]], updates: { last: day(-3), next: day(4) } },
      { addr: '8 Church Row, London', pc: 'NW3 6UP', stage: 'ordering_booking', ticks: 3, value: 42500, type: 'Supply only',
        pay: { deposit_status: 'Paid', deposit_amount: 10625, deposit_date: day(-90), order_invoice_status: 'Paid', order_invoice_amount: 21250, order_invoice_date: day(-30), final_invoice_status: 'Not raised', final_invoice_date: day(12) },
        spec: 'Library joinery and kitchen island.', orders: [
          { item: 'Furniture (cabinetry & joinery)', order_status: 'Delivered', po_number: 'PO001420', needed_by_date: day(-2), delivery_date: day(-2), deliver_to: 'Site' },
          { item: 'Ironmongery', order_status: 'Confirmed', po_number: 'PO001421', needed_by_date: day(5), deliver_to: 'Site', confirmation_ref: 'IM-2231' }
        ], time: [['Ordering', 3, 'Ironmongery order and confirmations'], ['Admin', 0.5, 'Updated the schedule']],
        notes: [['Client prefers email', 'Prefers email to calls; copy in the architect on drawings.', 'Client call']],
        tasks: [['Send installation schedule to client', day(3)]], updates: { last: day(-11), next: day(0) } },
      { addr: '15 Cheyne Walk, London', pc: 'SW3 5RA', stage: 'snagging', value: 67000, type: 'Supply and fit',
        pay: { deposit_status: 'Paid', order_invoice_status: 'Paid', final_invoice_status: 'Raised, unpaid', final_invoice_amount: 16750, final_invoice_date: day(-4) },
        spec: 'Kitchen, utility and dressing room.', orders: [
          { item: 'Furniture (cabinetry & joinery)', order_status: 'Delivered', po_number: 'PO001430', needed_by_date: day(-40), deliver_to: 'Site' }
        ], time: [['Installation', 7.5, 'Second fix and snag walk'], ['Project management', 1.5, 'Snag list with client']],
        notes: [['Snag walk', 'Two snags logged as remedials; client happy otherwise.', 'Site visit']],
        tasks: [['Book snag visit', day(-1)]], updates: { last: day(-1), next: day(6) } },
      { addr: '3 Kensington Square, London', pc: 'W8 5EP', stage: 'job_analysis', value: 28000, type: 'Fit only',
        pay: { deposit_status: 'Paid', order_invoice_status: 'Paid', final_invoice_status: 'Paid', final_invoice_amount: 7000, final_invoice_date: day(-15) },
        spec: 'Fit only — client supplied cabinetry.', orders: [], time: [['Installation', 16, 'Fit over two days'], ['Admin', 1, 'Final costings']],
        notes: [['Final costings', 'Over on fitting by half a day; supplier delay on worktops.', 'Internal']], tasks: [], updates: { last: day(-15) } }
    ];

    const made = [];
    for (const p of PROJECTS) {
      const { number } = await call('GET', '/projects/next-number');
      const r = await call('POST', '/projects', { number, props: pick('project', { project_type: p.type }) });
      console.log(`+ ${number} · ${p.addr}${r.warnings?.length ? ` (${r.warnings.join(' ')})` : ''}`);
      made.push({ ...p, id: r.id, number });
      await soft('facts', () => call('PATCH', `/jobs/${r.id}`, { props: pick('project', {
        site_address: p.addr, postcode: p.pc, job_value: p.value, specification_notes: p.spec,
        quote_reference: `Q-${number.slice(-4)}`, sign_off_target_date: day(40),
        last_client_update_sent: p.updates.last, next_client_update_due: p.updates.next
      }) }));
      await soft('payments', () => call('PATCH', `/jobs/${r.id}`, { props: pick('project', p.pay) }));
      if (p.stage !== 'planning') await soft(`stage ${p.stage}`, () => call('PUT', `/jobs/${r.id}/stage`, { stage: p.stage }));
      if (p.ticks) await tick(r.id, p.ticks);
      for (const o of p.orders) await soft(`order ${o.item}`, () => call('POST', `/jobs/${r.id}/orders`, { props: pick('order', o) }));
      for (const [activity, hours, desc] of p.time) await soft('time', () => call('POST', `/jobs/${r.id}/time`, { props: pick('time', { activity_type: activity, hours, entry_description: desc, entry_date: day(-Math.ceil(Math.random() * 10)) }) }));
      for (const [title, body, type] of p.notes) await soft('note', () => call('POST', `/jobs/${r.id}/notes`, { props: pick('note', { note_title: title, note_body: body, note_type: type }) }));
      for (const [title, due] of p.tasks) await soft('task', () => call('POST', `/jobs/${r.id}/tasks`, { props: { task_title: title, due_date: due } }));
    }

    const REMEDIALS = [
      { on: 3, name: 'Larder door warped', reason: 'Factory error', cost: 'Supplier', stage: 'parts_ordered', desc: 'Larder door has bowed since install, gap at the top hinge side.',
        orders: [{ item: 'Replacement larder door', order_status: 'Ordered, not confirmed', po_number: 'PO001499', needed_by_date: day(5), deliver_to: 'Site' }], time: [['Ordering', 1, 'Ordered replacement door']] },
      { on: 3, name: 'Drawer runner sticking', reason: 'Fitting error', cost: 'Company', stage: 'ready_to_book', desc: 'Bottom drawer by the hob sticks half way.' },
      { on: 0, name: 'Plinth scuffed', reason: 'Damage by other trades', cost: 'Client', desc: 'Plinth scuffed by the electrician.' },
      { on: 2, name: 'Paint touch-up, island end', reason: 'Client damage', cost: 'Client', stage: 'visit_booked', desc: 'Chip on the island end panel.',
        pay: { additional_payment_required: 'Yes', additional_payment_amount: 180, additional_payment_received: 'No' } }
    ];
    for (const rm of REMEDIALS) {
      const proj = made[rm.on];
      if (!proj) continue;
      const r = await soft(`remedial ${rm.name}`, () => call('POST', '/remedials', { projectId: proj.id, props: pick('remedial', { remedial_name: rm.name, reason: rm.reason, cost_borne_by: rm.cost, remedial_description: rm.desc }) }));
      if (!r) continue;
      console.log(`+ ${r.number} · ${rm.name}`);
      if (rm.stage) await soft(`stage ${rm.stage}`, () => call('PUT', `/jobs/${r.id}/stage`, { stage: rm.stage }));
      if (rm.pay) await soft('payment', () => call('PATCH', `/jobs/${r.id}`, { props: pick('remedial', rm.pay) }));
      for (const o of rm.orders || []) await soft('part', () => call('POST', `/jobs/${r.id}/orders`, { props: pick('order', o) }));
      for (const [activity, hours, desc] of rm.time || []) await soft('time', () => call('POST', `/jobs/${r.id}/time`, { props: pick('time', { activity_type: activity, hours, entry_description: desc }) }));
    }

    const ov = await call('GET', '/overview');
    console.log(`\nDone. Live projects ${ov.kpis.liveProjects}, deliveries at risk ${ov.kpis.deliveriesAtRisk}, still to book ${ov.kpis.stillToBook}, open remedials ${ov.kpis.openRemedials}, client updates due ${ov.kpis.clientUpdatesDue}.`);
  } finally {
    server.close();
  }
}

main()
  .then(() => pool.end())
  .catch((err) => { console.error(err?.message || err); pool.end(); process.exit(1); });
