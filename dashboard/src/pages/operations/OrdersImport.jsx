import React, { useEffect, useMemo, useState } from 'react'
import { Modal } from 'antd'
import { opsAPI } from '../../api/operations'
import { OpsSelect, Tone, errText } from './opsKit'
import { IMPORT_FIELDS, parseCsv, guessMapping, mapRows, sampleCsv } from './opsImportFile'

// Import order lines from a file into this job (Orders & deliveries / Parts).
//
//   1 · Choose a CSV — or download the sample and fill it in.
//   2 · Match each column to a field. Guessed from the headings, and the
//       sub-account's saved mapping wins, so the next file from the same
//       system needs nothing.
//   3 · Preview: what each row will do (add / update by PO / skip and why)
//       and any value left out. Nothing is written until Import.

export default function OrdersImport({ open, job, meta, isRem, onClose, onDone, say }) {
  const [step, setStep] = useState('file')
  const [fileName, setFileName] = useState('')
  const [parsed, setParsed] = useState(null)
  const [mapping, setMapping] = useState({})
  const [saved, setSaved] = useState({})
  const [plan, setPlan] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [pasted, setPasted] = useState('')

  useEffect(() => {
    if (!open) return
    setStep('file'); setFileName(''); setParsed(null); setMapping({}); setPlan(null); setError(null); setPasted('')
    opsAPI.importMapping('order').then((r) => setSaved(r.mapping || {})).catch(() => setSaved({}))
  }, [open])

  // The same rows, pasted: copied from Excel or Google Sheets they arrive
  // tab-separated, which parseCsv reads as readily as commas.
  const usePasted = () => {
    setError(null)
    const p = parseCsv(pasted)
    if (!p.headers.length || !p.rows.length) { setError('Paste the heading row and at least one row under it.'); return }
    setFileName('Pasted rows'); setParsed(p); setMapping(guessMapping(p.headers, saved)); setStep('map')
  }

  const pick = async (file) => {
    setError(null)
    if (!file) return
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) { setError('Choose a CSV file. From Excel: File → Save As → CSV.'); return }
    const p = parseCsv(await file.text())
    if (!p.headers.length || !p.rows.length) { setError('That file has no rows under its headings.'); return }
    setFileName(file.name); setParsed(p); setMapping(guessMapping(p.headers, saved)); setStep('map')
  }

  const rows = useMemo(() => (parsed ? mapRows(parsed.headers, parsed.rows, mapping) : []), [parsed, mapping])
  const mapped = Object.values(mapping).filter(Boolean)
  const canPreview = mapped.includes('item') || mapped.includes('po_number')

  const preview = async () => {
    setBusy(true); setError(null)
    try { setPlan(await opsAPI.importOrders(job.id, { rows, apply: false })); setStep('preview') } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  const run = async () => {
    setBusy(true); setError(null)
    try {
      const r = await opsAPI.importOrders(job.id, { rows, apply: true, mapping })
      const c = r.counts
      say(`Imported into ${r.job}: ${c.add} added, ${c.update} updated${c.skip ? `, ${c.skip} skipped` : ''}${c.failed ? `, ${c.failed} refused by your CRM` : ''}`, c.failed ? 'error' : 'done')
      onDone()
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }

  const download = () => {
    try {
      const blob = new Blob([sampleCsv(meta)], { type: 'text/csv;charset=utf-8' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob); a.download = `${isRem ? 'parts' : 'order-lines'}-sample.csv`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    } catch { setError('Your browser blocked the download — the columns are listed below.') }
  }
  const example = (h) => { const i = parsed.headers.indexOf(h); return (parsed.rows.find((r) => String(r[i] ?? '').trim()) || [])[i] || '' }
  const fieldOptions = [{ value: '', label: "Don't import" }, ...IMPORT_FIELDS.map((f) => ({ value: f.key, label: f.label }))]
  const counts = plan?.counts

  return (
    <Modal open={open} onCancel={onClose} width={880} destroyOnClose title={`Import ${isRem ? 'parts' : 'order lines'} into ${job.number}`}
      footer={(
        <div className="ops2" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {step !== 'file' && <button className="btn" onClick={() => setStep(step === 'preview' ? 'map' : 'file')} disabled={busy}>Back</button>}
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          {step === 'map' && <button className="btn p" onClick={preview} disabled={busy || !canPreview}>{busy ? 'Checking…' : `Preview ${rows.length} row${rows.length === 1 ? '' : 's'}`}</button>}
          {step === 'preview' && <button className="btn p" onClick={run} disabled={busy || !(counts?.add + counts?.update)}>{busy ? 'Importing…' : `Import ${counts.add + counts.update} row${counts.add + counts.update === 1 ? '' : 's'}`}</button>}
        </div>
      )}>
      <div className="ops2" style={{ display: 'grid', gap: 12 }}>
        {error && <div className="err">{error}</div>}

        {step === 'file' && (
          <>
            <p className="sub">A CSV file with a heading row, or rows pasted from a spreadsheet. From Excel or WorkflowMax: export or Save As → CSV. Lines whose PO number is already on {job.number} are updated; the rest are added. You will see what happens before anything is saved.</p>
            <label className="btn" style={{ alignSelf: 'flex-start' }}>
              Choose a CSV file
              <input type="file" accept=".csv,.txt,.tsv,text/csv" style={{ display: 'none' }} onChange={(e) => pick(e.target.files?.[0])} />
            </label>
            <div style={{ display: 'grid', gap: 6 }}>
              <span className="muted" style={{ fontSize: 12.5 }}>Or paste rows — copy them from Excel or Google Sheets, heading row included:</span>
              <textarea className="inp" rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} aria-label="Paste rows"
                placeholder={'Item\tPO number\tStatus\tNeeded by\nAppliances\tPO001402\tConfirmed\t03/12/2026'} style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12.5 }} />
              <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={usePasted} disabled={!pasted.trim()}>Use pasted rows</button>
            </div>
            <div className="note">
              <p>Sample format</p>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="ib" onClick={download}>Download the sample file</button>
                <span className="muted" style={{ fontSize: 12.5 }}>Your own column names work too — you match them in the next step.</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {IMPORT_FIELDS.map((f) => <span key={f.key} className="gr">{f.label}</span>)}
              </div>
              <p style={{ marginTop: 8 }}>Dates like 03/12/2026 or 3 Dec 2026. Status and Deliver to use your CRM's options; a supplier must be a company in your CRM.</p>
            </div>
          </>
        )}

        {step === 'map' && parsed && (
          <>
            <p className="sub"><b>{fileName}</b> · {parsed.rows.length} row{parsed.rows.length === 1 ? '' : 's'}. Match each column to a field — guessed from the headings{Object.keys(saved).length ? ' and your last import' : ''}. This is remembered for next time.</p>
            <div className="row rh" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) 220px' }}><span>Column in the file</span><span>First value</span><span>Field</span></div>
            {parsed.headers.map((h) => (
              <div key={h} className="row" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) 220px' }}>
                <span><b>{h || '(no heading)'}</b></span>
                <span className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{example(h) || '–'}</span>
                <OpsSelect value={mapping[h] || ''} width="100%" ariaLabel={`Field for ${h}`} options={fieldOptions}
                  onChange={(v) => setMapping((m) => {
                    // A field belongs to one column: taking it here frees it elsewhere.
                    const next = { ...m }
                    if (v) for (const k of Object.keys(next)) if (next[k] === v) next[k] = ''
                    next[h] = v
                    return next
                  })} />
              </div>
            ))}
            {!canPreview && <p className="sub"><Tone tone="wa">Needed</Tone> Match at least the Item or the PO number column.</p>}
          </>
        )}

        {step === 'preview' && plan && (
          <>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Tone tone="ok">{counts.add} to add</Tone><Tone tone="wa">{counts.update} to update</Tone>{counts.skip > 0 && <Tone tone="bad">{counts.skip} skipped</Tone>}
            </div>
            <div className="scroll" style={{ maxHeight: 380, overflowY: 'auto' }}>
              <div className="row rh" style={{ gridTemplateColumns: '50px 90px minmax(0,1fr) 110px minmax(0,1.4fr)' }}><span>Row</span><span>Will</span><span>Item</span><span>PO</span><span>Notes</span></div>
              {plan.plan.map((p) => (
                <div key={p.row} className="row" style={{ gridTemplateColumns: '50px 90px minmax(0,1fr) 110px minmax(0,1.4fr)' }}>
                  <span className="muted">{p.row}</span>
                  <Tone tone={p.action === 'add' ? 'ok' : p.action === 'update' ? 'wa' : 'bad'}>{p.action === 'add' ? 'Add' : p.action === 'update' ? 'Update' : 'Skip'}</Tone>
                  <span>{p.item || '–'}</span>
                  <span>{p.po || '–'}</span>
                  <span className="muted" style={{ fontSize: 12.5 }}>{p.reason || (p.notes.length ? p.notes.join(' · ') : (p.action === 'update' && !Object.keys(p.props).length && !p.supplierId ? 'Nothing changes' : '–'))}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
