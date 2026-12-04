// auditFormat.js — turn an audit log row into words a person can read.
//
// Pure, so the page and its tests share one source. A row is what
// GET /api/audit returns: { action: 'deal.update', status, entityType,
// body: { … what was sent … } or { sent, outcome } }.

// The filter choices, in the order the page lists them. `value` is what the
// server's `type` filter takes (routes/audit.js).
export const TYPE_OPTIONS = [
  { value: '', label: 'All types' },
  { value: 'deal', label: 'Deals', icon: 'sell' },
  { value: 'contact', label: 'Contacts', icon: 'person' },
  { value: 'task', label: 'Tasks', icon: 'task_alt' },
  { value: 'note', label: 'Notes', icon: 'sticky_note_2' },
  { value: 'business', label: 'Businesses', icon: 'domain' },
  { value: 'appointment', label: 'Appointments', icon: 'event' },
  { value: 'operations', label: 'Operations hub', icon: 'engineering' },
  { value: 'other', label: 'Settings & other', icon: 'tune' }
]

// The Operations hub's own record types, each under the hub. `value` is the
// server's `ops:<entity type>` filter.
export const OPS_TYPE_OPTIONS = [
  { value: 'ops:project', label: 'Projects' },
  { value: 'ops:remedial', label: 'Remedials' },
  { value: 'ops:ops_task', label: 'Ops tasks' },
  { value: 'ops:ops_note', label: 'Ops notes' },
  { value: 'ops:order_line', label: 'Order lines' },
  { value: 'ops:time_entry', label: 'Time entries' },
  { value: 'ops:other', label: 'AI questions, syncs & settings' }
]

// Each hub has its own audit log: opened from the Deal Hub menu it lists
// Deal Hub changes only, from the Operations hub menu only that hub's. The
// Type filter lists that hub's record types, nothing from the other one.
// `hub` is the server's `hub` filter (routes/audit.js).
export const HUBS = {
  deal_hub: { label: 'Deal Hub', idHint: 'Paste a deal, contact… id' },
  operations: { label: 'Operations hub', idHint: 'Paste a project, remedial… id' }
}

export function typeOptionsFor(hub) {
  const own = hub === 'operations'
    ? OPS_TYPE_OPTIONS
    : TYPE_OPTIONS.filter((t) => t.value && t.value !== 'operations').map(({ value, label }) => ({ value, label }))
  return [{ value: '', label: 'All types' }, ...own]
}

export const KIND_OPTIONS = [
  { value: '', label: 'All actions' },
  { value: 'create', label: 'Created' },
  { value: 'update', label: 'Changed' },
  { value: 'delete', label: 'Deleted' },
  { value: 'refused', label: 'Refused (not saved)' }
]

export const WHEN_OPTIONS = [
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'all', label: 'All time' }
]

/** ISO start of the window, or undefined for all time. */
export function fromFor(when, now = Date.now()) {
  const days = Number(when)
  if (!days) return undefined
  return new Date(now - days * 24 * 60 * 60 * 1000).toISOString()
}

/** create | update | delete | refused — refused first: a refused delete deleted nothing. */
export function kindOf(entry) {
  if (Number(entry?.status) >= 400) return 'refused'
  const action = String(entry?.action || '')
  if (action.endsWith('.create')) return 'create'
  if (action.endsWith('.delete')) return 'delete'
  return 'update'
}

export const KIND_STYLE = {
  create: { label: 'Created', bg: 'var(--tint-green, #e6f4ea)', fg: '#1e6b34' },
  update: { label: 'Changed', bg: 'var(--tint-blue, #e7f0fb)', fg: '#1f5aa6' },
  delete: { label: 'Deleted', bg: '#fde8e8', fg: '#b42318' },
  refused: { label: 'Refused', bg: 'var(--gray-100, #f2f4f7)', fg: '#4a515c' }
}

const TYPE_NAMES = {
  deal: 'Deal', contact: 'Contact', task: 'Task', note: 'Note', business: 'Business',
  appointment: 'Appointment', project: 'Project', remedial: 'Remedial', ops_task: 'Ops task',
  ops_note: 'Ops note', order_line: 'Order line', time_entry: 'Time entry', ops: 'Operations hub',
  saved_view: 'Saved view', preferences: 'Preferences', provider: 'Provider', settings: 'Settings',
  ai: 'Insights AI', call: 'Call', media: 'File', insight: 'Insight', feature: 'Feature switch'
}

export function typeName(entityType) {
  return TYPE_NAMES[entityType] || words(entityType || 'Other')
}

export function typeIcon(entry) {
  if (entry?.hub === 'operations') return 'engineering'
  return (TYPE_OPTIONS.find((t) => t.value === entry?.entityType) || {}).icon || 'tune'
}

const SUB_ACTIONS = {
  status: 'Status changed', followers: 'Followers changed', contacts: 'Contacts changed',
  tags: 'Tags changed', complete: 'Completed', stage: 'Stage moved', 'local-links': 'Links changed',
  files: 'File uploaded', ask: 'Asked a question', enable: 'Switched on', disable: 'Switched off',
  auto_close: 'Closed automatically', done: 'Marked done'
}

/** What happened, in words: 'Deleted', 'Status changed', 'Stage moved' … */
export function actionLabel(entry) {
  const kind = kindOf(entry)
  const tail = String(entry?.action || '').split('.').slice(1).join('.')
  const base = kind !== 'refused' && (tail === 'create' || tail === 'update' || tail === 'delete')
    ? KIND_STYLE[kind].label
    : (SUB_ACTIONS[tail] || (tail === 'create' ? 'Create' : tail === 'delete' ? 'Delete' : tail === 'update' ? 'Change' : words(tail || 'Change')))
  return kind === 'refused' ? `${base} — refused` : base
}

// Field names that read better as something else.
const LABELS = { userids: 'People', user_ids: 'People', userid: 'Person', user_id: 'Person' }

/** 'assignedTo' → 'Assigned to', 'monetary_value' → 'Monetary value'. */
export function words(key) {
  const own = LABELS[String(key || '').toLowerCase()]
  if (own) return own
  const s = String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
  return s ? s[0].toUpperCase() + s.slice(1) : ''
}

const USER_KEY = /^(assigned_?to|assignedTo|owner(Id)?|userId|user_id|authorId|assignedUserId|followers)$/i

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/

/** '3 Dec 2026, 10:00' (UK time), or '3 Dec 2026' for a date alone. */
export function ukDate(iso) {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso)
  return new Date(dateOnly ? `${iso}T12:00:00Z` : iso).toLocaleString('en-GB', {
    timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric',
    ...(dateOnly ? {} : { hour: '2-digit', minute: '2-digit' })
  })
}

// A stored option key ('fixed_and_closed', 'design_error') reads as words.
const SNAKE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g
const LOWER_WORD = /^[a-z][a-z]+$/
// Fields whose value is a stage or option, so 'reported' reads 'Reported'.
const OPTION_KEY = /stage|status|reason|borne|^to$|^from$|type|activity/i

/** Readable text: option keys as words, a lone option word capitalised. */
export function plain(text, key = '') {
  const t = String(text)
  if (t.includes('@') || t.includes('://')) return t
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(t)) return words(t)
  // A money value written out by the server: 'Value: 350; Currency: default'.
  const money = (x) => x.replace(/Value: (-?[\d.,]+); Currency: (?:default|GBP)/gi, '£$1')
  if (LOWER_WORD.test(t) && OPTION_KEY.test(key) && t !== 'yes' && t !== 'no') return words(t)
  return money(t).replace(SNAKE, (w) => words(w).toLowerCase())
}

function show(value, userName, key = '') {
  if (value === null || value === undefined || value === '') return '(cleared)'
  if (Array.isArray(value)) return value.length ? value.map((v) => show(v, userName, key)).join(', ') : '(none)'
  if (typeof value === 'object') {
    if ('from' in value || 'to' in value) return `${show(value.from, userName, key)} → ${show(value.to, userName, key)}`
    // A money field: { value: 350, currency: 'default' } → '£350'.
    if ('value' in value && 'currency' in value && Object.keys(value).length === 2) {
      const n = Number(value.value)
      const gbp = !value.currency || /^(default|gbp)$/i.test(String(value.currency))
      return Number.isFinite(n) ? `${gbp ? '£' : ''}${n.toLocaleString('en-GB')}${gbp ? '' : ` ${value.currency}`}` : show(value.value, userName, key)
    }
    const text = Object.entries(value).map(([k, v]) => `${words(k)}: ${show(v, userName, k)}`).join('; ')
    return text.length > 160 ? `${text.slice(0, 157)}…` : text
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  const text = String(value)
  // An ISO date or time reads as a UK date, not '2026-12-03T10:00:00Z'.
  if (ISO_DATE.test(text) && !Number.isNaN(Date.parse(text))) return ukDate(text)
  const named = userName(text)
  if (named) return named
  const readable = plain(text, key)
  return readable.length > 120 ? `${readable.slice(0, 117)}…` : readable
}

/**
 * The fields a row changed, as [{ label, value }], user ids shown as names.
 * `userName(id)` returns a name or null.
 */
export function changesOf(entry, userName = () => null) {
  const body = entry?.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) return []
  const out = []
  const seen = new Set()
  const push = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'by' || k === 'truncated' || k === 'keys' || k === 'preview') continue
      // The Operations hub sends its fields inside `props`: show them as fields.
      if ((k === 'props' || k === 'properties') && v && typeof v === 'object' && !Array.isArray(v)) { push(v); continue }
      // The record's own number is already the row's title.
      if (k === 'number' && entry?.hub === 'operations') continue
      const label = words(k)
      if (seen.has(label)) continue
      seen.add(label)
      const name = (id) => (USER_KEY.test(k) || /^[A-Za-z0-9]{18,24}$/.test(id) ? userName(id) : null)
      out.push({ label, value: show(v, name, k) })
    }
  }
  if ('sent' in body || 'outcome' in body) {
    const outcome = body.outcome && typeof body.outcome === 'object' ? body.outcome : null
    // What changed, from → to, says it all: the request that asked for it
    // would only repeat the new values.
    if (outcome?.changed) push(outcome)
    else if (outcome && 'from' in outcome && 'to' in outcome) {
      // A stage move: one line, 'Reported → Fixed and closed'.
      out.push({ label: 'Stage', value: show({ from: outcome.from, to: outcome.to }, () => null, 'stage') })
      seen.add('Stage'); seen.add('To'); seen.add('From')
      push(outcome)
    } else { push(body.sent); push(outcome) }
  } else {
    push(body)
  }
  if (body.by) out.push({ label: 'Because of', value: actionLabel({ action: body.by, status: 200 }) })
  return out
}
