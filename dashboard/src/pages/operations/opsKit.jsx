import React, { useEffect, useState } from 'react'
import { DatePicker, Modal, Select } from 'antd'
import dayjs from 'dayjs'
import { opsAPI } from '../../api/operations'
import { OPS2_CSS, OPS_PORTAL_CSS } from './opsStyles'

// Shared pieces for the Operations Hub screens (prototype s1–s24).

export function OpsStyles() {
  return <style>{OPS2_CSS + OPS_PORTAL_CSS}</style>
}

// ── Formatting ───────────────────────────────────────────────────────

const DAY_FMT = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const DM_FMT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const LONG_FMT = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
const TIME_FMT = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

const asDate = (v) => {
  if (!v) return null
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}
export const fmtDay = (v) => (asDate(v) ? DAY_FMT.format(asDate(v)) : '–')      // Thu 3 Dec
export const fmtDM = (v) => (asDate(v) ? DM_FMT.format(asDate(v)) : '–')        // 3 Dec
export const fmtLong = (v) => (asDate(v) ? LONG_FMT.format(asDate(v)) : '')     // Wednesday 18 November
export const fmtTime = (v) => (asDate(v) ? TIME_FMT.format(asDate(v)) : '')
/** "Needed 2026-12-03" → "Needed 3 Dec": dates inside the server's sentences. */
export const datesIn = (text) => String(text ?? '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, (iso) => fmtDM(iso))
export const fmtMoney = (n) => (n == null || n === '' ? '–' : `£${Number(n).toLocaleString('en-GB', { maximumFractionDigits: 2 })}`)
export const fmtHours = (n) => (n == null ? '–' : Number(n).toFixed(1))
export const todayIso = () => new Date().toISOString().slice(0, 10)

export function greeting(d = new Date()) {
  const h = d.getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}
export const firstName = (full) => {
  const f = String(full || '').trim().split(/\s+/)[0]
  return f ? f[0].toUpperCase() + f.slice(1) : ''
}

/** "Logged today" / "Logged 1 day" / "Logged 9 days" (a remedial's age). */
export const loggedText = (days) => (days === 0 ? 'Logged today' : `Logged ${days} day${days === 1 ? '' : 's'}`)

export const jobLine = (j) => [j?.number, j?.address, j?.postcode].filter(Boolean).join(' · ')

/** A job's place-name for headers: "J000123 · 12 High St · W14". */
export const jobTitle = (job) => jobLine(job) || job?.number || 'Job'

// ── Small pieces ─────────────────────────────────────────────────────

export const Tone = ({ tone = 'gr', children }) => <span className={tone}>{children}</span>

/** An order line's state → badge tone. */
export const orderTone = (state) => ({ ok: 'ok', waiting: 'wa', to_order: 'gr', to_book: 'wa', client: 'gr' }[state] || 'gr')
/** The orders tab's own tones (prototype s8): a line still not confirmed is
 *  red there, one still to order amber; the schedule keeps orderTone. */
export const orderLineTone = (state) => ({ ok: 'ok', waiting: 'bad', to_order: 'wa', to_book: 'wa', client: 'gr' }[state] || 'gr')

// chip: a short grey fact beside the title, as the prototype's card headers
// carry them ("3 of 7 done", "Total 9.5 hrs").
export function Card({ title, sub, chip, actions, children, style, className = '' }) {
  return (
    <section className={`card ${className}`} style={style}>
      {(title || actions) && (
        <div className="card-h">
          <div>
            {title && <p className="ct">{title}{chip && <span className="gr" style={{ marginLeft: 8, verticalAlign: 'middle' }}>{chip}</span>}</p>}
            {sub && <p className="sub">{sub}</p>}
          </div>
          {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function Payments({ payments }) {
  return (
    <span className="pay">
      {(payments || []).map((p) => <span key={p.key} className={p.state} title={p.label || 'Not raised'}>{p.name}</span>)}
    </span>
  )
}

/** The arrow bar. stages: [{key,label,state?,count?}] */
export function StageBar({ stages, current, onPick, counts }) {
  const idx = stages.findIndex((s) => s.key === current)
  return (
    <div className="pipe">
      <ol className="stages">
        {stages.map((s, i) => {
          // The Pipeline's count bar (counts given): green where there are
          // jobs, grey where there are none — so the busy stages stand out.
          // A job's own bar marks the stages behind it green and the one it
          // is in dark.
          const live = counts && (counts[s.key] || 0) > 0
          const cls = [i < idx || live ? 'd' : '', i === idx ? 'c' : '', onPick ? 'click' : ''].join(' ')
          return (
            <li key={s.key} className={cls} onClick={onPick ? () => onPick(s) : undefined} title={onPick ? `Move to ${s.label}` : s.label}>
              {counts ? <><b>{counts[s.key] || 0}</b>{s.label}</> : <>{s.label}{i < idx ? ' ✓' : ''}</>}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

export function Tick({ on, onClick, disabled, label }) {
  return (
    <button type="button" className={`tick ${on ? 'on' : ''}`} onClick={onClick} disabled={disabled} aria-pressed={on} aria-label={label}>
      {on ? '✓' : ''}
    </button>
  )
}

// Ticking a task done asks first: the task leaves open lists (Overdue, My
// tasks…) the moment it is saved, and the last open step of a stage moves
// the job on, so neither should happen by a stray click. Resolves true to go
// ahead. Reopening a done task needs no question.
/**
 * Every question the hub asks, in one look (.ops-confirm in opsStyles): a
 * bold title, the consequence in grey under it, a quiet "No" and a dark
 * green "Yes" (red for a delete), rounded, with no warning icon. It was
 * antd's stock confirm: a yellow ⚠, and an antd-blue OK, because the
 * static confirm renders outside the app's theme.
 */
export function opsConfirm(opts) {
  const danger = Boolean(opts.okButtonProps?.danger)
  return Modal.confirm({
    icon: null,
    width: 480,
    ...opts,
    className: `ops-confirm${danger ? ' danger' : ''}${opts.className ? ` ${opts.className}` : ''}`
  })
}

/**
 * Move a job to another stage: ask (the same words from the job's stage bar,
 * Mark complete and the Pipeline board), then write it to the CRM. Resolves
 * to the server's answer, or null if they said no. Throws if GHL refused.
 */
export function moveJobStage(job, stage, { complete = false, cautions = [] } = {}) {
  const kindName = job.kind === 'remedial' ? 'Remedials' : 'Projects'
  const toClosed = /closed/i.test(`${stage.key} ${stage.label}`)
  const text = job.closed
    ? `It leaves Closed and is live again in the lists, at ${stage.label}. This changes the stage in your CRM; any steps for that stage are added as tasks.`
    : complete || toClosed
      ? `It moves to ${stage.label} in your CRM and leaves the open lists. You can reopen it from ${kindName} › Closed.`
      : 'This changes the stage in your CRM. Any steps for that stage are added as tasks.'
  // Closing a remedial with something left: said first, still allowed.
  const warn = !job.closed && (complete || toClosed) ? closingCautions(job, cautions) : []
  return new Promise((resolve, reject) => {
    opsConfirm({
      title: job.closed ? `Reopen ${job.number} at ${stage.label}?` : complete ? `Mark ${job.number} complete?` : `Move ${job.number} to ${stage.label}?`,
      content: warn.length ? (
        <>
          <div style={{ margin: '0 0 10px', padding: '8px 10px', borderRadius: 8, background: '#FDF1EF', color: '#8C1D13', fontWeight: 600 }}>
            {warn.map((w) => <p key={w} style={{ margin: 0 }}>! {w}</p>)}
          </div>
          <p style={{ margin: 0 }}>{text}</p>
        </>
      ) : text,
      okText: job.closed ? 'Reopen' : complete ? 'Mark complete' : 'Move', cancelText: 'Cancel',
      onOk: async () => {
        try { resolve(await opsAPI.moveStage(job.id, stage.key)) } catch (e) { reject(e) }
      },
      onCancel: () => resolve(null)
    })
  })
}

/**
 * What is left on a remedial being closed: money owed (from Needs
 * attention) and anything the caller knows (no visit booked). Projects: none
 * for now (James, 4 Dec). Pure.
 */
export function closingCautions(job, extra = []) {
  if (job?.kind !== 'remedial') return []
  const owed = (job.attention || []).filter((a) => a.type === 'payment').map((a) => a.problem)
  return [...extra, ...owed]
}

/** What to say once a stage move is saved. */
export function stageMovedText(job, stage, r) {
  return `${job.number} moved to ${stage.label}${r?.stepsMade ? ` · ${r.stepsMade} steps added` : ''}${r?.stepsClosed ? ` · ${r.stepsClosed} earlier step${r.stepsClosed === 1 ? '' : 's'} closed` : ''}${r?.stepsReopened ? ` · ${r.stepsReopened} step${r.stepsReopened === 1 ? '' : 's'} reopened` : ''}${r?.warnings?.length ? `. ${r.warnings.join(' ')}` : ''}`
}

export function confirmDone(t) {
  return new Promise((resolve) => {
    opsConfirm({
      title: `Mark "${t.title}" done?`,
      content: (
        <>
          <p style={{ margin: '0 0 6px' }}>It is saved as done in your CRM and moves to the Done list.</p>
          {t.step && <p style={{ margin: 0 }}>If it is the last open step of this stage, the {t.job?.kind || 'job'} moves on to the next stage.</p>}
        </>
      ),
      okText: 'Mark done', cancelText: 'Not yet',
      onOk: () => resolve(true), onCancel: () => resolve(false)
    })
  })
}

export function Chips({ options, value, onChange }) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {options.map((o) => (
        <button key={o.value} type="button" className={`chip ${value === o.value ? 'on' : ''}`} onClick={() => onChange(o.value)}>
          {o.label}{o.n != null && <span className="n">{o.n}</span>}
        </button>
      ))}
    </div>
  )
}

export const Empty = ({ children }) => <p className="empty">{children}</p>

/**
 * A switch between two or three VIEWS of one page (List | Board by stage):
 * one joined control, the chosen one black, the same height as the buttons
 * beside it — so it reads as "which view", apart from actions like Export.
 */
export function ViewSwitch({ options, value, onChange, ariaLabel = 'View' }) {
  return (
    <div className="seg" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? 'on' : ''} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export { filterChoices, personName } from './opsFilters'

// ── Dropdowns: Deal Hub's own, not the browser's ─────────────────────
//
// antd Select with Deal Hub's menu (pp-menu), as on the Deals and Tasks
// tabs: a native <select> opens the operating system's menu, which cannot
// be styled, grouped readably or typed into. Long lists can be searched.
//
//   options  [{ value, label }] or groups [{ label, options: [...] }]
//   prefix   "PM" shows the choice as "PM: Annie" in the box, while the
//            list itself reads plain names — filters keep their name
//            visible without repeating it on every line.
const flat = (options) => options.flatMap((o) => (o.options ? o.options : [o]))
export function OpsSelect({ value, onChange, options, prefix, placeholder, autoFocus, width, ariaLabel, disabled }) {
  const count = flat(options).length
  return (
    <Select
      value={value ?? ''}
      onChange={(v) => onChange(v ?? '')}
      options={options}
      aria-label={ariaLabel || prefix}
      placeholder={placeholder}
      autoFocus={autoFocus}
      disabled={disabled}
      showSearch={count > 7}
      optionFilterProp="label"
      notFoundContent="Nothing by that name"
      popupClassName="pp-menu"
      popupMatchSelectWidth={false}
      labelRender={(o) => {
        const label = o?.label ?? flat(options).find((x) => x.value === o?.value)?.label ?? ''
        return prefix ? `${prefix}: ${label}` : label
      }}
      style={{ minWidth: width || 150, height: 40, maxWidth: '100%' }}
    />
  )
}

/**
 * A date field, as the rest of Deal Hub draws one: antd's DatePicker with the
 * app's .pp-cal calendar, instead of the browser's own <input type="date">
 * (the OS's popup, its own typeface, dd/mm/yyyy and arrows nothing else in
 * the app has). value and onChange stay 'YYYY-MM-DD' strings, what the
 * native input gave, so nothing that saves them changes.
 */
export function OpsDate({ value, onChange, autoFocus, placeholder = 'Pick a date', allowClear = true, ariaLabel }) {
  const day = toDay(value)
  return (
    <DatePicker
      value={day}
      onChange={(d) => onChange(d ? d.format('YYYY-MM-DD') : '')}
      format="D MMM YYYY"
      placeholder={placeholder}
      allowClear={allowClear}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      popupClassName="pp-cal"
      style={{ width: '100%', height: 40, borderRadius: 8 }}
    />
  )
}

// A stored date as a day: 'YYYY-MM-DD', an ISO time (its date part, so a
// midnight-UTC value is not pulled back a day), or epoch ms. dayjs(null or
// '') is an invalid date, not none, so those become null.
function toDay(v) {
  if (v == null || v === '') return null
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return dayjs(v.slice(0, 10))
  const d = dayjs(typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v)
  return d.isValid() ? d : null
}

// ── Fields, driven by GHL's field types ──────────────────────────────

export const fieldOf = (meta, kind, key) => (meta?.fields?.[kind] || []).find((f) => f.key === key) || null

// ONE NAME PER FIELD. The add forms and the tables use the hub's words
// ("Who", "Notes"); the edit dialogs used GHL's field names ("Person",
// "Description"), so the same box was called two things a click apart.
// Every form, table and dialog for these records takes its label here.
// Fields not listed keep their GHL name (projects' and remedials' own).
const FILE_LINK_LABELS = { drawings_url: 'Drawings', quote_and_contract_url: 'Quote and contract', site_photos_url: 'Site photos', handover_documents_url: 'Handover documents' }
export const FIELD_LABELS = {
  project: FILE_LINK_LABELS,
  // Remedials: the words the list, Log remedial and the cards already use.
  remedial: {
    ...FILE_LINK_LABELS,
    remedial_name: 'Issue',
    remedial_description: 'What was reported',
    additional_payment_required: 'Additional payment required?',
    additional_payment_amount: 'Amount required',
    additional_payment_received: 'Payment received?',
    cost_borne_by: 'Cost borne by'
  },
  time: { person: 'Who', entry_date: 'Date', hours: 'Hours', activity_type: 'Activity', entry_description: 'Notes' },
  task: { task_title: 'Task', task_assignee: 'Who', due_date: 'Due', stage: 'Stage', task_description: 'Notes' },
  note: { note_title: 'Title', note_type: 'Type', written_by: 'Written by', note_date: 'Date', note_body: 'Note' },
  order: {
    item: 'Item', order_status: 'Status', po_number: 'PO', needed_by_date: 'Needed by', order_by_date: 'Order by',
    delivery_date: 'Delivery date', deliver_to: 'Deliver to', confirmation_ref: 'Confirmation', cost: 'Cost', line_description: 'Notes'
  }
}
// LINK FIELDS (Drawings URL, Site photos URL…) hold web addresses. They are
// text in GHL, so anything typed was saved, and "Open link" on "aaa" opened
// our own site's /aaa — a 404. A link field now has to be a web address:
// "drive.google.com/x" gets its https://, "aaa" is refused before saving,
// and a bad value already stored is shown as such, never opened.
export const isLinkField = (f) => Boolean(f) && (f.dataType === 'URL' || /_url$/i.test(f.key || '') || /\burl\b/i.test(f.name || ''))
export function webLink(v) {
  const s = String(v ?? '').trim()
  if (!s) return { ok: true, url: '' }
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : (/^[\w-]+(\.[\w-]+)+([/?#:]\S*)?$/.test(s) ? `https://${s}` : null)
  if (!full) return { ok: false }
  try {
    const u = new URL(full)
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return { ok: false }
    return { ok: true, url: full }
  } catch { return { ok: false } }
}
export const LINK_HINT = 'Paste the full web address, e.g. https://drive.google.com/…'

/** Link fields made ready to save, or an Error naming the first bad one. */
export function checkLinks(meta, kind, values) {
  const out = { ...values }
  for (const [k, v] of Object.entries(values)) {
    if (!isLinkField(fieldOf(meta, kind, k))) continue
    const r = webLink(v)
    if (!r.ok) throw new Error(`${fieldLabel(meta, kind, k)} is not a web address. ${LINK_HINT}`)
    out[k] = r.url
  }
  return out
}

export const fieldLabel = (meta, kind, key) => FIELD_LABELS[kind]?.[key] || fieldOf(meta, kind, key)?.name || key

/** One input for one GHL field. value: as the server's `facts` hold it. */
export function FieldInput({ field, value, onChange, autoFocus }) {
  if (!field) return null
  const t = field.dataType
  const opts = field.options || []
  if (opts.length && t !== 'CHECKBOX') {
    // The "Placeholder …" option is never a choice, and a record still set to
    // it reads as empty (James, 7 Dec): people fields list the sub-account's
    // users. The form's value is untouched, so it is not cleared unless the
    // person picks something.
    const shown = opts.filter((o) => !isPlaceholder(o))
    const held = opts.find((o) => o.key === value)
    return (
      <OpsSelect value={held && isPlaceholder(held) ? '' : value} onChange={onChange} autoFocus={autoFocus} width="100%" ariaLabel={field.name}
        options={[{ value: '', label: '—' }, ...shown.map((o) => ({ value: o.key, label: o.label }))]} />
    )
  }
  if (t === 'DATE') return <OpsDate value={value} onChange={onChange} autoFocus={autoFocus} ariaLabel={field.name} />
  if (isLinkField(field)) {
    const bad = !webLink(value).ok
    return (
      <>
        <input className="inp" type="url" inputMode="url" placeholder="https://…" value={value || ''} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus}
          aria-invalid={bad} style={bad ? { borderColor: '#C0504D' } : undefined} />
        {bad && <span style={{ fontSize: 12.5, color: '#8C1D13', fontWeight: 500 }}>Not a web address. {LINK_HINT}</span>}
      </>
    )
  }
  if (t === 'MONETORY' || t === 'MONETARY' || t === 'NUMERICAL' || t === 'FLOAT') {
    return <input className="inp" type="number" step="any" value={value ?? ''} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} />
  }
  if (t === 'LARGE_TEXT') return <textarea className="inp" value={value || ''} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} />
  return <input className="inp" value={value || ''} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} />
}

/** Show a field's value the way it reads (label for options, £ for money…). */
export function showValue(field, value, label) {
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return '–'
  if (label) return /^placeholder\b/i.test(String(label)) ? '–' : label
  const t = field?.dataType
  if (t === 'DATE') return fmtDM(value)
  if (t === 'MONETORY' || t === 'MONETARY') return fmtMoney(value)
  if (field?.options?.length) {
    const o = field.options.find((x) => x.key === value)
    if (o && isPlaceholder(o)) return '–'
    return o?.label || String(value)
  }
  return String(value)
}

/** The CRM's "Placeholder user / fitter (replace with …)" option: not a person. */
export const isPlaceholder = (o) => /^placeholder\b/i.test(String(o?.label || ''))

// ── Dialog ───────────────────────────────────────────────────────────

/**
 * A form dialog. onSave returns a promise; while it runs the button waits,
 * and a refusal from the server shows inside the dialog, not as a toast.
 */
export function Dialog({ title, open, onClose, onSave, saveLabel = 'Save', children, width = 560, canSave = true }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  // A refusal belongs to the attempt that got it: opening the dialog again
  // starts clean, so an old error is never read as the new save's answer.
  useEffect(() => { if (open) setError(null) }, [open])
  const save = async () => {
    setBusy(true); setError(null)
    try { await onSave() } catch (e) { setError(e?.message || 'That did not save') } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onCancel={busy ? undefined : onClose} title={title} width={width} destroyOnClose maskClosable={!busy} className="ops-dialog"
      footer={(
        <div className="ops2" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn p" onClick={save} disabled={busy || !canSave}>{busy ? 'Saving…' : saveLabel}</button>
        </div>
      )}>
      <div className="ops2" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {children}
        {error && <div className="err" role="alert">{error}</div>}
      </div>
    </Modal>
  )
}

export function Label({ text, children, span }) {
  // A click on a <label> is passed to the first control inside it. For a
  // row of chips that is the first chip: clicking the empty space beside
  // Hours (to leave the box after typing 9) pressed "0.25", and the same
  // stray click picked the first person or activity. So a click that lands
  // on the label itself, not on a control, does nothing when that first
  // control is a button. A text box or date still takes focus from its
  // label as before.
  const onClick = (e) => {
    if (e.target.closest('button, input, select, textarea, a, .ant-select, .ant-picker')) return
    const first = e.currentTarget.querySelector('button, input, select, textarea')
    if (first?.tagName === 'BUTTON') e.preventDefault()
  }
  return <label className="fl" style={span ? { gridColumn: '1 / -1' } : undefined} onClick={onClick}>{text}{children}</label>
}

/** The server's error sentence, whatever shape the client wrapped it in. */
export const errText = (e, fallback = 'Something went wrong') =>
  e?.response?.data?.error || e?.data?.error || e?.message || fallback
