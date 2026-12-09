import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { opsAPI } from '../../api/operations'
import { fieldOf, showValue, fmtDM, fmtTime, fmtLong, errText, personName } from './opsKit'
import { liveVisits } from './visitStatus'

// Remedial job sheets: one A4 page per remedial, for the fitter to take on
// site. What they need to find the place and do the work (address, client,
// the issue, parts and where they are, open tasks, latest notes), then space
// to fill in by hand (work done, times, fixed or not, signatures).
//
// Printing the screen gave the menu, the filters and the buttons; this
// prints the sheets alone. They are drawn into their own element outside the
// app, and while they are there the print stylesheet hides everything else.

export const MAX_SHEETS = 40

export const PRINT_CSS = `
@media screen { #ops-print-root { display: none } }
@media print {
  @page { size: A4; margin: 12mm }
  html, body { background: #fff !important; height: auto !important; overflow: visible !important }
  body > *:not(#ops-print-root) { display: none !important }
  #ops-print-root { display: block }
}
#ops-print-root { font: 12px/1.45 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111 }
#ops-print-root .js-sheet { break-after: page; page-break-after: always }
#ops-print-root .js-sheet:last-child { break-after: auto; page-break-after: auto }
#ops-print-root .js-head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px }
#ops-print-root .js-head h1 { font-size: 20px; margin: 0 }
#ops-print-root .js-head p { margin: 0; color: #444 }
#ops-print-root h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; margin: 12px 0 4px; color: #333 }
#ops-print-root .js-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px }
#ops-print-root .js-kv { display: grid; grid-template-columns: 110px 1fr; gap: 6px; padding: 2px 0; border-bottom: 1px solid #e5e5e5 }
#ops-print-root .js-kv span:first-child { color: #555 }
#ops-print-root .js-box { border: 1px solid #bbb; border-radius: 4px; padding: 6px 8px; white-space: pre-wrap }
#ops-print-root table { width: 100%; border-collapse: collapse }
#ops-print-root th, #ops-print-root td { text-align: left; padding: 3px 4px; border-bottom: 1px solid #ddd; vertical-align: top }
#ops-print-root th { font-weight: 600; color: #444; border-bottom: 1px solid #999 }
#ops-print-root .js-muted { color: #666 }
#ops-print-root .js-line { border-bottom: 1px solid #999; height: 22px }
#ops-print-root .js-fill { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; margin-top: 4px }
#ops-print-root .js-fill label { display: block; color: #555; font-size: 11px }
#ops-print-root .js-foot { margin-top: 10px; color: #777; font-size: 10px }
`

const box = '☐'

/**
 * Prints sheets for the remedials given. `jobs` are list rows or ids;
 * `loaded` maps id → a job detail already in hand (the job page passes its
 * own), so only the rest are fetched. Calls onDone(message) when the print
 * dialog closes, or onDone(error, true) if they could not be loaded.
 */
export default function JobSheetsPrint({ ids, loaded = {}, meta, onDone }) {
  const [sheets, setSheets] = useState(null)

  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const out = []
        const list = ids.slice(0, MAX_SHEETS)
        // Four at a time: a page of remedials should not wait on each in turn.
        for (let i = 0; i < list.length; i += 4) {
          out.push(...await Promise.all(list.slice(i, i + 4).map((id) => loaded[id] || opsAPI.job(id))))
        }
        if (live) setSheets(out)
      } catch (e) { if (live) onDone(errText(e), true) }
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!sheets) return
    const finish = () => onDone(`${sheets.length} job sheet${sheets.length === 1 ? '' : 's'} sent to print${ids.length > MAX_SHEETS ? ` (the first ${MAX_SHEETS} of ${ids.length} — filter the list to print the rest)` : ''}`)
    window.addEventListener('afterprint', finish, { once: true })
    const t = setTimeout(() => window.print(), 60)
    return () => { clearTimeout(t); window.removeEventListener('afterprint', finish) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheets])

  return createPortal(
    <div id="ops-print-root">
      <style>{PRINT_CSS}</style>
      {(sheets || []).map((d) => <Sheet key={d.job.id} d={d} meta={meta} />)}
    </div>,
    document.body
  )
}

export function Sheet({ d, meta }) {
  const { job, facts = {}, labels = {} } = d
  const show = (k) => personName(meta, showValue(fieldOf(meta, 'remedial', k), facts[k], labels[k]))
  const client = d.people?.contacts?.[0]
  const now = Date.now() - 12 * 3600e3
  const visit = liveVisits(d.appointments).find((a) => new Date(a.startsAt).getTime() >= now)
  const address = [facts.site_address || client?.address, facts.postcode || job.postcode || client?.postcode].filter(Boolean).join(', ')
  const openTasks = (d.tasks || []).filter((t) => !t.done)
  const notes = (d.notes || []).slice(0, 3)
  const kv = (k, v) => <div className="js-kv"><span>{k}</span><span>{v || '–'}</span></div>

  return (
    <section className="js-sheet">
      <div className="js-head">
        <div>
          <p>Remedial job sheet</p>
          <h1>{job.number}{job.name ? ` · ${job.name}` : ''}</h1>
        </div>
        <p>{job.stage?.label || ''}</p>
      </div>

      <div className="js-grid">
        <div>
          {kv('Site address', address)}
          {kv('Client', client ? [client.name, client.phone].filter(Boolean).join(' · ') : null)}
          {kv('Client email', client?.email)}
          {kv('Project', d.project?.number)}
        </div>
        <div>
          {kv('Visit', visit ? `${fmtLong(visit.startsAt)} ${fmtTime(visit.startsAt)}${visit.who ? ` · ${visit.who}` : ''}` : 'Not booked')}
          {kv('Assigned fitter', show('assigned_fitter'))}
          {kv('In charge', show('person_in_charge'))}
          {kv('Reason', show('reason'))}
          {kv('Cost to', show('cost_borne_by'))}
          {kv('Reported', show('reported_date'))}
        </div>
      </div>

      <h2>The issue</h2>
      <div className="js-box">{facts.remedial_description || job.name || '–'}</div>
      {facts.specification_notes && <><h2>Specification notes</h2><div className="js-box">{facts.specification_notes}</div></>}

      <h2>Parts and deliveries</h2>
      {(d.orders || []).length === 0 ? <p className="js-muted">No parts on this remedial.</p> : (
        <table>
          <thead><tr><th>Item</th><th>Supplier</th><th>Status</th><th>Delivery</th><th>Deliver to</th></tr></thead>
          <tbody>
            {d.orders.map((o) => (
              <tr key={o.id}><td>{o.item}</td><td>{o.supplier || '–'}</td><td>{o.status || '–'}</td><td>{o.facts?.delivery_date ? fmtDM(o.facts.delivery_date) : '–'}</td><td>{o.deliverTo || '–'}</td></tr>
            ))}
          </tbody>
        </table>
      )}

      {openTasks.length > 0 && (
        <>
          <h2>To do</h2>
          {openTasks.map((t) => <div key={t.id}>{box} {t.title}{t.due ? <span className="js-muted"> · due {fmtDM(t.due)}</span> : null}{t.assignee ? <span className="js-muted"> · {personName(meta, t.assignee)}</span> : null}</div>)}
        </>
      )}

      {notes.length > 0 && (
        <>
          <h2>Latest notes</h2>
          {notes.map((n) => <div key={n.id}><b>{n.date ? fmtDM(n.date) : ''}</b> {n.title}{n.facts?.note_body ? ` — ${n.facts.note_body}` : ''}</div>)}
        </>
      )}

      <h2>On site — fill in</h2>
      <label className="js-muted">Work done</label>
      <div className="js-line" /><div className="js-line" /><div className="js-line" />
      <div className="js-fill">
        <div><label>Parts used</label><div className="js-line" /></div>
        <div><label>Arrived · Left</label><div className="js-line" /></div>
        <div><label>Fixed?</label><div style={{ paddingTop: 4 }}>{box} Yes, complete &nbsp;&nbsp; {box} No — another visit needed</div></div>
        <div><label>If not, what is needed</label><div className="js-line" /></div>
        <div><label>Fitter · signature</label><div className="js-line" /></div>
        <div><label>Client · signature · date</label><div className="js-line" /></div>
      </div>
      <p className="js-foot">Printed {fmtLong(new Date())} from the Operations hub. Write what was done back on {job.number} afterwards.</p>
    </section>
  )
}
