// opsLogic.js — what the Operations Hub screens work out from the records.
//
// Pure: rows from ops_records (props as GHL holds them) + the cached schema
// in, plain objects out. No I/O, so every rule here is tested directly.
//
// Dropdown values are option KEYS in GHL; anything the dashboard shows as
// words goes through labelOf. Classifying an option (is this order status
// "confirmed"? is this invoice "paid"?) goes by its LABEL, loosely, because
// labels are what the client wrote and keys are whatever GHL made of them.

import { KINDS, fieldMap, findOption, fromGhl, isTicked, isClosedStage, optionMatching } from './opsSpec.js';

export const DAY = 24 * 60 * 60 * 1000;
export const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

const first = (v) => (Array.isArray(v) ? v[0] : v);

/** A dropdown value (key) → its label; other values as text. */
export function labelOf(schema, fieldKey, raw) {
  const v = first(raw);
  if (v == null || v === '') return null;
  const f = fieldMap(schema).get(fieldKey);
  if (f?.options?.length) return findOption(f.options, v)?.label || String(v);
  return String(v);
}

/** Every field of a record, as the dashboard reads it. */
export function readFacts(schema, props) {
  const out = {};
  for (const f of schema?.fields || []) out[f.key] = fromGhl(f, props?.[f.key]);
  return out;
}

// ── Classifying option labels ────────────────────────────────────────

/** Order line status → ok | waiting | to_order | to_book | client | unknown. */
export function orderState(label) {
  const s = String(label || '').toLowerCase();
  if (!s) return 'unknown';
  if (/not\s*booked/.test(s)) return 'to_book';
  if (/client/.test(s)) return 'client';
  if (/not\s*confirmed/.test(s)) return 'waiting';
  if (/to be ordered|to order/.test(s)) return 'to_order';
  if (/confirmed|delivered|booked/.test(s)) return 'ok';
  if (/ordered/.test(s)) return 'waiting';
  return 'unknown';
}

/** Invoice status → paid | raised | none. */
export function payState(label) {
  const s = String(label || '').toLowerCase();
  if (!s) return 'none';
  if (/not\s*raised/.test(s)) return 'none';
  if (/unpaid/.test(s)) return 'raised';
  if (/paid/.test(s)) return 'paid';
  if (/raised/.test(s)) return 'raised';
  return 'none';
}

export const taskIsDone = (schema, props) => {
  const label = labelOf(schema, 'status', props?.status);
  return /done|complete/i.test(label || '');
};

// ── Children summaries ───────────────────────────────────────────────

export function deliveriesOf(orderRows, orderSchema) {
  const lines = orderRows.map((o) => ({ row: o, state: orderState(labelOf(orderSchema, 'order_status', o.props?.order_status)) }));
  const counted = lines.filter((l) => l.state !== 'client');
  return {
    total: counted.length,
    confirmed: counted.filter((l) => l.state === 'ok').length,
    waiting: counted.filter((l) => l.state === 'waiting').length,
    toOrder: counted.filter((l) => l.state === 'to_order').length,
    toBook: counted.filter((l) => l.state === 'to_book').length,
    client: lines.filter((l) => l.state === 'client').length
  };
}

export function paymentsOf(props, schema) {
  return [
    ['Dep', 'deposit'], ['Order', 'order_invoice'], ['Final', 'final_invoice']
  ].map(([name, base]) => {
    const field = base === 'deposit' ? 'deposit_status' : `${base}_status`;
    return {
      name,
      key: base,
      state: payState(labelOf(schema, field, props?.[field])),
      label: labelOf(schema, field, props?.[field]),
      amount: fromGhl({ dataType: 'MONETORY' }, props?.[`${base}_amount`]),
      date: fromGhl({ dataType: 'DATE' }, props?.[`${base}_date`])
    };
  });
}

export function taskCounts(taskRows, taskSchema, today) {
  let open = 0;
  let overdue = 0;
  for (const t of taskRows) {
    if (taskIsDone(taskSchema, t.props)) continue;
    open += 1;
    const due = fromGhl({ dataType: 'DATE' }, t.props?.due_date);
    if (due && due < today) overdue += 1;
  }
  return { open, overdue };
}

// ── Needs attention ──────────────────────────────────────────────────
//
// Worked out by rule, no field (the client's model, item 13): an overdue
// task, an order line not confirmed near its needed-by date, a service not
// booked, a client update due, an invoice raised and unpaid.

export function needsAttention({ kind, props, schema, orders = [], orderSchema, tasks = [], taskSchema, today, supplierOf = () => null }) {
  const out = [];
  for (const o of orders) {
    const p = o.props || {};
    const state = orderState(labelOf(orderSchema, 'order_status', p.order_status));
    const needed = fromGhl({ dataType: 'DATE' }, p.needed_by_date);
    const soon = needed && daysBetween(today, needed) <= 7;
    const supplier = supplierOf(o);
    if (state === 'waiting' && soon) {
      out.push({ type: 'order', id: o.record_id, problem: `${p.item || 'Order line'} not confirmed${supplier ? ` by ${supplier}` : ''}`, deadline: needed, deadlineLabel: `Needed ${needed}`, action: 'Chase', late: needed < today });
    } else if (state === 'to_order' && soon) {
      out.push({ type: 'order', id: o.record_id, problem: `${p.item || 'Order line'} still to order`, deadline: needed, deadlineLabel: `Needed ${needed}`, action: 'Order', late: needed < today });
    } else if (state === 'to_book') {
      out.push({ type: 'order', id: o.record_id, problem: `${p.item || 'Service'} not booked`, deadline: needed || null, deadlineLabel: needed ? `Needed ${needed}` : 'No date', action: 'Book', late: Boolean(needed && needed < today) });
    }
  }
  const due = fromGhl({ dataType: 'DATE' }, props?.next_client_update_due);
  if (due && due <= today) {
    const last = fromGhl({ dataType: 'DATE' }, props?.last_client_update_sent);
    out.push({ type: 'update', problem: `Client update due${last ? ` · last sent ${last}` : ''}`, deadline: due, deadlineLabel: due === today ? 'Today' : `Due ${due}`, action: 'Draft update', late: due < today });
  }
  const overdue = tasks.filter((t) => !taskIsDone(taskSchema, t.props) && (fromGhl({ dataType: 'DATE' }, t.props?.due_date) || '9999') < today);
  for (const t of overdue.slice(0, 3)) {
    const d = fromGhl({ dataType: 'DATE' }, t.props?.due_date);
    out.push({ type: 'task', id: t.record_id, problem: `Overdue: ${t.props?.task_title || 'task'}`, deadline: d, deadlineLabel: `Was due ${d}`, action: 'Open', late: true });
  }
  if (kind === 'project') {
    for (const pay of paymentsOf(props, schema)) {
      if (pay.state === 'raised') out.push({ type: 'payment', problem: `${pay.name === 'Dep' ? 'Deposit' : `${pay.name} invoice`} raised, unpaid`, deadline: pay.date, deadlineLabel: pay.date ? `Raised ${pay.date}` : '', action: 'Ask finance', late: false, severe: true });
    }
  }
  if (kind === 'remedial') {
    const owed = additionalOwed(props, schema);
    if (owed) out.push({ type: 'payment', problem: `Additional payment${owed.amount != null ? ` £${owed.amount.toLocaleString('en-GB')}` : ''} not received`, deadline: null, deadlineLabel: '', action: 'Ask finance', late: false, severe: true });
  }
  out.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
  return out;
}

const YES = /^(yes|y|true|1|ticked)$/i;
/** A yes/no field as GHL holds it (dropdown label, checkbox, boolean) → true when yes. */
export function isYes(schema, field, raw) {
  if (raw === true) return true;
  if (Array.isArray(raw)) return raw.some((v) => YES.test(String(labelOf(schema, field, v) || v)));
  return raw != null && raw !== '' && YES.test(String(labelOf(schema, field, raw) || raw).trim());
}

/**
 * A remedial's additional payment still owed: required yes, received not
 * yes → { amount }. Otherwise null. Projects flag an unpaid invoice the
 * same way (tester, 4 Dec).
 */
export function additionalOwed(props, schema) {
  if (!isYes(schema, 'additional_payment_required', props?.additional_payment_required)) return null;
  if (isYes(schema, 'additional_payment_received', props?.additional_payment_received)) return null;
  return { amount: fromGhl({ dataType: 'MONETORY' }, props?.additional_payment_amount) };
}

// ── One job, as lists and boards show it ─────────────────────────────

/**
 * row: ops_records row of a project/remedial. ctx: {schemas, stages, orders,
 * tasks, client, today, supplierOf}.
 */
export function shapeJob(kind, row, ctx) {
  const schema = ctx.schemas[kind];
  const p = row.props || {};
  const stages = ctx.stages || [];
  const stageIdx = stages.findIndex((s) => s.key === row.stage);
  const stage = stageIdx > -1 ? { ...stages[stageIdx], index: stageIdx } : (row.stage ? { key: row.stage, label: row.stage, index: -1 } : null);
  const attention = needsAttention({
    kind, props: p, schema, orders: ctx.orders || [], orderSchema: ctx.schemas.order,
    tasks: ctx.tasks || [], taskSchema: ctx.schemas.task, today: ctx.today, supplierOf: ctx.supplierOf
  });
  const tasks = taskCounts(ctx.tasks || [], ctx.schemas.task, ctx.today);
  const job = {
    id: row.record_id,
    kind,
    number: row.number,
    name: kind === 'remedial' ? (p.remedial_name || null) : (ctx.client?.name || null),
    address: firstLine(p.site_address),
    postcode: p.postcode || null,
    stage,
    closed: isClosedStage(stage),
    pm: labelOf(schema, 'project_manager', p.project_manager),
    workshop: labelOf(schema, 'workshop', p.workshop),
    client: ctx.client || null,
    openTasks: tasks.open,
    overdueTasks: tasks.overdue,
    nextUpdateDue: fromGhl({ dataType: 'DATE' }, p.next_client_update_due),
    attention,
    status: attention[0]?.problem || (isClosedStage(stage) ? 'Closed' : 'On track'),
    // Red for anything late and for an invoice raised and unpaid (the
    // prototype's s2/s3/s5 show both red), amber for the rest, green clear.
    statusTone: attention.some((a) => a.late || a.severe) ? 'bad' : attention.length ? 'wa' : 'ok',
    createdAt: row.ghl_created_at
  };
  if (kind === 'project') {
    job.installTeam = labelOf(schema, 'install_team', p.install_team);
    job.leadDesigner = labelOf(schema, 'lead_designer', p.lead_designer);
    job.projectType = labelOf(schema, 'project_type', p.project_type);
    job.jobValue = fromGhl({ dataType: 'MONETORY' }, p.job_value);
    job.deliveries = deliveriesOf(ctx.orders || [], ctx.schemas.order);
    job.payments = paymentsOf(p, schema);
    job.signOffTarget = fromGhl({ dataType: 'DATE' }, p.sign_off_target_date);
  } else {
    job.assignedTo = labelOf(schema, 'person_in_charge', p.person_in_charge);
    job.fitter = labelOf(schema, 'assigned_fitter', p.assigned_fitter);
    job.reason = labelOf(schema, 'reason', p.reason);
    job.reportedDate = fromGhl({ dataType: 'DATE' }, p.reported_date);
    job.daysOpen = job.reportedDate ? Math.max(0, daysBetween(job.reportedDate, ctx.today)) : null;
    job.costBorneBy = labelOf(schema, 'cost_borne_by', p.cost_borne_by);
    job.materialsDue = fromGhl({ dataType: 'DATE' }, p.materials_delivery_date);
  }
  return job;
}

export function firstLine(text) {
  if (!text) return null;
  return String(text).split(/\n|,/)[0].trim() || null;
}

// ── Stage steps ──────────────────────────────────────────────────────

/** Is this task a stage step for that stage? */
export function isStepFor(taskRow, stageKey) {
  return isTicked(taskRow.props?.stage_step) && first(taskRow.props?.stage) === stageKey;
}

/**
 * Should the job move on? Yes when the current stage HAD steps and none of
 * them is still open. (A deleted step is gone from the list — "doesn't
 * apply".)
 */
export function stageComplete(tasks, taskSchema, stageKey, { hadSteps }) {
  const steps = tasks.filter((t) => isStepFor(t, stageKey));
  if (!hadSteps && steps.length === 0) return false;
  return steps.every((t) => taskIsDone(taskSchema, t.props));
}

// ── "Mine" ───────────────────────────────────────────────────────────

/** Does a people-dropdown value name this user (by email or name)? */
export function isMine(schema, fieldKey, raw, me) {
  if (!me) return false;
  const label = labelOf(schema, fieldKey, raw);
  const v = `${first(raw) ?? ''} ${label ?? ''}`.toLowerCase();
  if (!v.trim()) return false;
  return Boolean((me.email && v.includes(me.email.toLowerCase())) || (me.name && v.includes(me.name.toLowerCase())));
}

// ── Option helpers used when creating records ────────────────────────

export function parentTypeValue(schema, kind) {
  const opts = fieldMap(schema).get('parent_type')?.options || [];
  return (optionMatching(opts, kind === 'remedial' ? /remedial/i : /project/i) || null)?.key || null;
}

export function doneStatusKey(taskSchema) {
  return optionMatching(fieldMap(taskSchema).get('status')?.options || [], /done|complete/i)?.key || null;
}

export function todoStatusKey(taskSchema) {
  const opts = fieldMap(taskSchema).get('status')?.options || [];
  return (opts.find((o) => !/done|complete/i.test(o.label)) || null)?.key || null;
}

export function stepCheckboxValue(taskSchema) {
  const f = fieldMap(taskSchema).get('stage_step');
  const opt = f?.options?.[0];
  return opt ? [opt.key] : true;
}

export { KINDS };
