// opsSpec.js — the Operations Hub's six GHL custom objects, as the client's
// data model defines them. See docs/operations-hub-plan.md §0.
//
// Field KEYS here are the short keys GHL uses inside a record's `properties`
// (custom_objects.projects.project_number → project_number). Everything about
// a field that a client can change — its label, dropdown options, whether it
// still exists — is read from GHL (ops_schema), never assumed from here.
//
// Pure: no I/O, so the tests import it directly.

export const KINDS = {
  project:  { objectKey: 'custom_objects.projects',     number: 'project_number',  stage: 'project_pipeline_stage', label: 'Project',    job: true },
  remedial: { objectKey: 'custom_objects.remedials',    number: 'remedial_number', stage: 'remedial_pipeline_stage', label: 'Remedial',  job: true },
  task:     { objectKey: 'custom_objects.ops_tasks',    number: 'task_title',      stage: 'stage', label: 'Task',       child: true },
  note:     { objectKey: 'custom_objects.ops_notes',    number: 'note_title',      label: 'Note',       child: true },
  order:    { objectKey: 'custom_objects.order_lines',  number: 'item',            label: 'Order line', child: true },
  time:     { objectKey: 'custom_objects.time_entries', number: 'entry_title',     label: 'Time entry', child: true }
};

export const JOB_KINDS = ['project', 'remedial'];
export const CHILD_KINDS = ['task', 'note', 'order', 'time'];

export const kindForObjectKey = (objectKey) =>
  Object.keys(KINDS).find((k) => KINDS[k].objectKey === objectKey) || null;

// ── The fields each screen reads and edits ───────────────────────────
//
// Editable facts on a project / remedial page. Anything not listed is shown
// read-only (or not at all) — the number and stage have their own controls.
export const JOB_FACTS = {
  project: [
    'site_address', 'postcode', 'project_type', 'job_value', 'quote_reference', 'specification_notes',
    'project_manager', 'lead_designer', 'technical_designer', 'workshop', 'install_team',
    'sign_off_target_date', 'completed_date',
    'deposit_amount', 'deposit_date', 'deposit_status',
    'order_invoice_amount', 'order_invoice_date', 'order_invoice_status',
    'final_invoice_amount', 'final_invoice_date', 'final_invoice_status',
    'last_client_update_sent', 'next_client_update_due',
    'drawings_url', 'quote_and_contract_url', 'site_photos_url', 'handover_documents_url'
  ],
  remedial: [
    'remedial_name', 'site_address', 'postcode', 'specification_notes',
    'project_manager', 'lead_designer', 'technical_designer', 'workshop',
    'person_in_charge', 'assigned_fitter', 'remedial_description', 'reported_date', 'reason', 'cost_borne_by',
    'materials_delivery_date', 'first_fix_date', 'sign_off_target_date', 'completed_date',
    'additional_payment_required', 'additional_payment_amount', 'additional_payment_received',
    'last_client_update_sent', 'next_client_update_due',
    'drawings_url', 'quote_and_contract_url', 'site_photos_url', 'handover_documents_url'
  ]
};

export const CHILD_FIELDS = {
  task: ['task_title', 'task_description', 'status', 'due_date', 'completed_date', 'task_assignee', 'stage', 'stage_step'],
  note: ['note_title', 'note_body', 'note_type', 'written_by', 'note_date'],
  order: ['item', 'po_number', 'order_status', 'order_by_date', 'needed_by_date', 'delivery_date', 'deliver_to', 'confirmation_ref', 'cost', 'line_description'],
  time: ['entry_title', 'person', 'entry_date', 'hours', 'activity_type', 'entry_description']
};

// The people fields — "Mine" matches the signed-in user against these.
export const OWNER_FIELDS = {
  project: ['project_manager', 'lead_designer', 'technical_designer'],
  remedial: ['person_in_charge', 'project_manager'],
  task: ['task_assignee']
};

// The people dropdowns. Their options are the sub-account's users by
// sign-in email (as agreed): the hub lists every user, and the first time
// someone picks a person who is not an option yet, that email is added to
// the GHL field. Fitters are users too (Install team, Assigned fitter).
export const PEOPLE_FIELDS = {
  project: ['project_manager', 'lead_designer', 'technical_designer', 'install_team'],
  remedial: ['project_manager', 'lead_designer', 'technical_designer', 'person_in_charge', 'assigned_fitter'],
  task: ['task_assignee'],
  note: ['written_by'],
  time: ['person'],
  order: []
};

/** GHL's "Placeholder user (replace with …)" option is not a person. */
export const isPlaceholderOption = (o) => /^placeholder\b/i.test(String(o?.label || ''));

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// An email with every non-letter-or-digit dropped: 'James@EGJ.co' → 'jamesegjco'.
// The CRM rewrites an option's key as it likes ('james@x.co' was stored as
// 'jamesx.co' on Blakes, 7 Dec; ours are 'james_x_co'), so a key or label
// is matched to an email on letters and digits alone.
const bare = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Pure: the option of a people field that stands for this email, if any. */
export function optionForEmail(options, email) {
  const want = bare(email);
  if (!want || !EMAIL.test(String(email || '').trim())) return null;
  return (options || []).find((o) => bare(o.label) === want || bare(o.key) === want) || null;
}

/**
 * Pure: people values sent as a user's email are pointed at the field's
 * existing option for that email, so a person already in the dropdown is
 * never added again. Returns the patch (changed in place).
 */
export function pointPeopleAtOptions(schema, kind, patch) {
  const fm = fieldMap(schema);
  for (const key of PEOPLE_FIELDS[kind] || []) {
    const v = patch?.[key];
    if (v == null || v === '') continue;
    const f = fm.get(key);
    if (!f || !['SINGLE_OPTIONS', 'RADIO'].includes(f.dataType)) continue;
    if ((f.options || []).some((o) => o.key === v)) continue;
    const o = optionForEmail(f.options, v);
    if (o) patch[key] = o.key;
  }
  return patch;
}

/**
 * Pure: the people values in a patch that are not options of their field
 * yet, and are the sign-in email of one of `users` → [{ field, email }].
 * Anything else is left to toGhl, which refuses a value it cannot place.
 */
export function missingPeople(schema, kind, patch, users) {
  const emails = new Set((users || []).map((u) => String(u.email || '').toLowerCase()).filter(Boolean));
  const fm = fieldMap(schema);
  const out = [];
  for (const key of PEOPLE_FIELDS[kind] || []) {
    const v = patch?.[key];
    if (v == null || v === '') continue;
    const f = fm.get(key);
    if (!f || !['SINGLE_OPTIONS', 'RADIO'].includes(f.dataType)) continue;
    if (findOption(f.options || [], v) || optionForEmail(f.options, v)) continue;
    const email = String(v).trim().toLowerCase();
    if (EMAIL.test(email) && emails.has(email)) out.push({ field: f, email });
  }
  return out;
}

/**
 * Pure: the user a people value stands for — matched on their sign-in email
 * against the value, or its option's key or label — else null. The CRM keys
 * an option as it likes, so a project's key is not a remedial's.
 */
export function userForPeopleValue(field, value, users) {
  if (value == null || value === '') return null;
  const o = findOption(field?.options || [], value);
  const wanted = [value, o?.key, o?.label].map(bare).filter(Boolean);
  return (users || []).find((u) => u.email && wanted.includes(bare(u.email))) || null;
}

/**
 * Pure: schemas for reading, where each people option that is a user reads
 * as that user's sign-in email — the one value the hub filters on and turns
 * into a name, however the option was keyed or labelled. The schemas given
 * are not changed (they are the cache).
 */
export function peopleAsEmails(schemas, users) {
  const byBare = new Map((users || []).filter((u) => u.email).map((u) => [bare(u.email), u]));
  const out = { ...schemas };
  for (const [kind, keys] of Object.entries(PEOPLE_FIELDS)) {
    const s = schemas?.[kind];
    if (!s?.fields || !keys.length) continue;
    out[kind] = {
      ...s,
      fields: s.fields.map((f) => (!keys.includes(f.key) || !f.options?.length ? f : {
        ...f,
        options: f.options.map((o) => {
          const u = byBare.get(bare(o.label)) || byBare.get(bare(o.key));
          return u ? { ...o, label: u.email } : o;
        })
      }))
    };
  }
  return out;
}

/**
 * Pure: a people field's options for the hub — its own (without the
 * placeholder) with each user's name shown, then every user not an option
 * yet, by email. A record still holding the placeholder keeps it, so it
 * still reads; the hub hides it from the choices.
 */
export function peopleOptions(options, users) {
  const byEmail = new Map((users || []).filter((u) => u.email).map((u) => [String(u.email).toLowerCase(), u]));
  const byBare = new Map([...byEmail.values()].map((u) => [bare(u.email), u]));
  const seen = new Set();
  const out = (options || []).map((o) => {
    // By email in the label or the key, however the CRM rewrote the key —
    // else an option added by hand showed beside the same user (Blakes, 7 Dec).
    const u = byBare.get(bare(o.label)) || byBare.get(bare(o.key));
    if (u) seen.add(String(u.email).toLowerCase());
    return u ? { key: o.key, label: personLabel(u), email: u.email } : o;
  });
  for (const [email, u] of byEmail) if (!seen.has(email)) out.push({ key: u.email, label: personLabel(u), email: u.email, isNew: true });
  return out;
}

const personLabel = (u) => (u.name && u.name.trim() && u.name.trim().toLowerCase() !== String(u.email).toLowerCase() ? `${u.name.trim()} (${u.email})` : String(u.email));

// ── Stage steps ──────────────────────────────────────────────────────
//
// When a job ENTERS a stage, these become Ops tasks with "Stage step" ticked
// and that stage set. Keyed by the stage dropdown's option KEY. A stage the
// client adds in GHL simply has no template (no tasks made). Project steps
// for "Ordering & booking" and the remedial "Parts ordered" steps are the
// prototype's own; the rest follow the same pattern and are easy to change.
export const STEP_TEMPLATES = {
  project: {
    planning: ['Book the survey', 'Survey the site', 'Hold the sales-to-PM handover meeting'],
    sign_off: ['Send drawings and quote for sign-off', 'Get client sign-off', 'Raise the order invoice'],
    production: ['Issue technical drawings to the workshop', 'Confirm the workshop production date', 'Confirm furniture delivery date with workshop'],
    ordering_booking: [
      'Order appliances, handles and hardware', 'Confirm furniture delivery date with workshop', 'Book waste collection',
      'Order paint and finishes', 'Issue final M&E and Bora schematics', 'Send installation schedule to client',
      'Pre-installation site visit'
    ],
    installation: ['Book 1st fix', 'Book 2nd fix', 'Request appliance serial numbers', 'Raise final invoice'],
    snagging: ['Snagging visit', 'Log any remedials', 'Send client update'],
    completion: ['Get final sign-off from the client', 'Confirm the final invoice is paid', 'Hand over to the client'],
    aftercare: ['Aftercare call to the client'],
    job_analysis: ['Check the final costings', 'Job analysis review']
  },
  remedial: {
    reported: ['Inspect and photograph the fault', 'Decide the reason and who pays'],
    parts_to_order: ['Order the replacement part'],
    parts_ordered: ['Send client update', 'Get delivery date confirmed by workshop', 'Book fitter visit when the part lands'],
    ready_to_book: ['Book the fitter visit'],
    visit_booked: ['Get client sign-off after the visit']
  }
};

export const templateSteps = (kind, stageKey) => STEP_TEMPLATES[kind]?.[stageKey] || [];

// ── Schema helpers (over the cached GHL schema) ───────────────────────

/** fields: [{key, name, dataType, options:[{key,label}]}] → map by key. */
export function fieldMap(schema) {
  const m = new Map();
  for (const f of schema?.fields || []) if (f?.key) m.set(f.key, f);
  return m;
}

/** A dropdown's options, in GHL's order. */
export function optionsOf(schema, fieldKey) {
  return fieldMap(schema).get(fieldKey)?.options || [];
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

/** Find an option by key, or failing that by label, loosely. */
export function findOption(options, wanted) {
  if (wanted == null || wanted === '') return null;
  const w = String(wanted);
  return options.find((o) => o.key === w)
    || options.find((o) => norm(o.label) === norm(w))
    || options.find((o) => norm(o.key) === norm(w))
    || null;
}

/** The option whose label matches a pattern (e.g. /done/i for task status). */
export const optionMatching = (options, re) => options.find((o) => re.test(o.label) || re.test(o.key)) || null;

/** Stages of a job kind, in GHL's order: [{key,label}]. */
export const stagesOf = (schema, kind) => optionsOf(schema, KINDS[kind].stage);

export function nextStage(stages, currentKey) {
  const i = stages.findIndex((s) => s.key === currentKey);
  return i > -1 && i < stages.length - 1 ? stages[i + 1] : null;
}

/** Terminal stages — "Closed", "Fixed and closed" — leave the live counts. */
export const isClosedStage = (stage) => Boolean(stage) && /closed/i.test(`${stage.key} ${stage.label}`);

// ── Values: GHL ↔ Deal Hub ───────────────────────────────────────────
//
// GHL's dataType names (as returned with fetchProperties=true). Unknown
// types pass through untouched.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A GHL property value → what the dashboard shows and edits. */
export function fromGhl(field, raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const type = field?.dataType;
  if (type === 'MONETORY' || type === 'MONETARY') {
    const v = typeof raw === 'object' ? raw.value : raw;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (type === 'NUMERICAL' || type === 'FLOAT') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (type === 'DATE') {
    if (typeof raw === 'string' && DATE_RE.test(raw.slice(0, 10))) return raw.slice(0, 10);
    const d = new Date(typeof raw === 'number' ? raw : String(raw));
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (type === 'CHECKBOX' || type === 'MULTIPLE_OPTIONS') {
    return Array.isArray(raw) ? raw : [raw];
  }
  return raw;
}

export class OpsValueError extends Error {
  constructor(message, field) { super(message); this.field = field; this.status = 400; }
}

/**
 * A value from the dashboard → the GHL property value. Throws OpsValueError
 * with a sentence the user can act on. null / '' clears the field.
 */
export function toGhl(field, value) {
  const name = field?.name || field?.key || 'That field';
  if (value === undefined) throw new OpsValueError(`${name}: no value given`, field?.key);
  if (value === null || value === '') return null;
  const type = field?.dataType;
  switch (type) {
    case 'MONETORY':
    case 'MONETARY': {
      const n = Number(String(value).replace(/[£,\s]/g, ''));
      if (!Number.isFinite(n)) throw new OpsValueError(`${name} must be an amount`, field.key);
      return { currency: 'default', value: n };
    }
    case 'NUMERICAL':
    case 'FLOAT': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new OpsValueError(`${name} must be a number`, field.key);
      return n;
    }
    case 'DATE': {
      const s = String(value).slice(0, 10);
      if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) throw new OpsValueError(`${name} must be a date like 2026-12-03`, field.key);
      return s;
    }
    case 'SINGLE_OPTIONS':
    case 'RADIO': {
      const opt = findOption(field.options || [], value);
      if (!opt) throw new OpsValueError(`${name}: "${value}" is not one of its options`, field.key);
      return opt.key;
    }
    case 'CHECKBOX':
    case 'MULTIPLE_OPTIONS': {
      const list = Array.isArray(value) ? value : [value];
      if (typeof value === 'boolean') {
        // A one-option checkbox ("Stage step") used as yes/no.
        const first = (field.options || [])[0];
        return value && first ? [first.key] : [];
      }
      const keys = list.map((v) => findOption(field.options || [], v)?.key);
      if (keys.some((k) => !k)) throw new OpsValueError(`${name}: not one of its options`, field.key);
      return keys;
    }
    default:
      return String(value).trim();
  }
}

/** Is a checkbox property ticked (any option set)? */
export const isTicked = (raw) => (Array.isArray(raw) ? raw.length > 0 : Boolean(raw) && raw !== 'false');

// ── Numbers ──────────────────────────────────────────────────────────

/** The next J number after the highest in use: J000123 → J000124. */
export function nextJobNumber(existing) {
  let max = 0;
  let width = 6;
  let prefix = 'J';
  for (const n of existing || []) {
    // A number with a suffix still takes its place: "J000007-smaple" is
    // number 7, so the next is J000008, not a second J000007.
    const m = /^([A-Za-z]+)(\d+)(?:[^\d].*)?$/.exec(String(n || '').trim());
    if (!m) continue;
    const v = Number(m[2]);
    if (v > max) { max = v; width = m[2].length; prefix = m[1].toUpperCase(); }
  }
  return `${prefix}${String(max + 1).padStart(width, '0')}`;
}

/** R-<project>-<NN>, NN one more than the highest used for that project. */
export function nextRemedialNumber(projectNumber, existing) {
  const base = `R-${projectNumber}-`;
  let max = 0;
  for (const n of existing || []) {
    const s = String(n || '');
    if (s.toUpperCase().startsWith(base.toUpperCase())) {
      const v = Number(s.slice(base.length));
      if (Number.isFinite(v) && v > max) max = v;
    }
  }
  return `${base}${String(max + 1).padStart(2, '0')}`;
}

/** The project number inside a remedial number (R-J000123-01 → J000123). */
export function projectNumberOfRemedial(remedialNumber) {
  const m = /^R-(.+)-\d+$/i.exec(String(remedialNumber || '').trim());
  return m ? m[1] : null;
}

// Hours: more than 0, at most 24, to the quarter hour.
export function parseHours(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 24) return null;
  const q = Math.round(n * 4) / 4;
  return q > 0 ? q : null;
}
