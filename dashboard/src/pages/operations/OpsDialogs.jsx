import React, { useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { businessesAPI } from '../../api/businesses'
import RemotePicker from '../shared/RemotePicker'
import { Dialog, Label, FieldInput, fieldOf, fieldLabel, isLinkField, webLink, checkLinks, fmtMoney, fmtDM, errText, OpsSelect } from './opsKit'

// New project (from a won deal, or blank) and Log remedial.

/** A company (a GHL Business), searched on the server. value: business id. */
export function CompanyPicker({ value, onChange, current = null, disabled }) {
  const search = (q) => businessesAPI.list({ q: q || undefined, limit: 20 })
    .then((r) => (r?.businesses || []).map((b) => ({ value: b.id, label: b.name || 'Unnamed company' })))
  return (
    <RemotePicker value={value || null} onChange={(v) => onChange(v || '')} search={search}
      seed={current ? [{ value: current.id, label: current.name }] : []}
      placeholder="Search companies" noneText="No companies in your CRM yet" disabled={disabled} style={{ width: '100%' }} />
  )
}

export function NewProjectDialog({ open, meta, onClose, onCreated }) {
  const [number, setNumber] = useState('')
  const [q, setQ] = useState('')
  const [deals, setDeals] = useState(null)
  const [dealId, setDealId] = useState('')
  const [props, setProps] = useState({})
  const [businessId, setBusinessId] = useState('')

  useEffect(() => {
    if (!open) return
    setDealId(''); setProps({}); setQ(''); setBusinessId('')
    opsAPI.nextNumber().then((r) => setNumber(r.number || '')).catch(() => {})
  }, [open])
  useEffect(() => {
    if (!open) return undefined
    const t = setTimeout(() => opsAPI.wonDeals(q).then((r) => setDeals(r.deals || [])).catch(() => setDeals([])), 250)
    return () => clearTimeout(t)
  }, [open, q])

  const set = (k) => (v) => setProps((p) => ({ ...p, [k]: v }))
  const f = (k) => fieldOf(meta, 'project', k)

  return (
    <Dialog open={open} title="New project" saveLabel="Create project" onClose={onClose} canSave={Boolean(number.trim())}
      onSave={async () => {
        try {
          const r = await opsAPI.createProject({ number: number.trim(), opportunityId: dealId || undefined, businessId: businessId || undefined, props })
          onCreated(r)
        } catch (e) { throw new Error(errText(e)) }
      }}>
      <p className="sub">The project is a record in your CRM's Projects object. Picking the won deal links it, and copies the client, address and value across.</p>
      <div className="form2">
        <Label text="Project number">
          <input className="inp" value={number} onChange={(e) => setNumber(e.target.value)} />
        </Label>
        <Label text="Won deal (optional)">
          <input className="inp" placeholder="Search won deals" value={q} onChange={(e) => setQ(e.target.value)} />
        </Label>
      </div>
      <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid #ECEEF2', borderRadius: 8 }}>
        {deals == null ? <p className="empty" style={{ padding: 10 }}>Loading…</p>
          : deals.length === 0 ? <p className="empty" style={{ padding: 10 }}>No won deals without a project{q ? ' match that' : ''}.</p>
          : deals.map((d) => (
            <label key={d.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 10px', borderTop: '1px solid #ECEEF2', cursor: 'pointer', background: dealId === d.id ? '#E2EFE8' : undefined }}>
              <input type="radio" name="deal" checked={dealId === d.id} onChange={() => setDealId(d.id)} />
              <span style={{ flex: 1 }}><b>{d.name}</b><span className="muted">{d.contact ? ` · ${d.contact}` : ''}</span></span>
              <span className="muted">{fmtMoney(d.value)}{d.wonAt ? ` · won ${fmtDM(d.wonAt)}` : ''}</span>
            </label>
          ))}
      </div>
      {dealId && <button type="button" className="link" onClick={() => setDealId('')}>No deal — a blank project</button>}
      <Label text="Company (optional)"><CompanyPicker value={businessId} onChange={setBusinessId} /></Label>
      <div className="form2">
        {['project_manager', 'lead_designer', 'workshop', 'project_type'].map((k) => f(k) && (
          <Label key={k} text={f(k).name}><FieldInput field={f(k)} value={props[k]} onChange={set(k)} /></Label>
        ))}
      </div>
    </Dialog>
  )
}

export function LogRemedialDialog({ open, meta, projectId: fixedProject, projects, onClose, onCreated }) {
  const [projectId, setProjectId] = useState(fixedProject || '')
  const [props, setProps] = useState({})
  const [businessId, setBusinessId] = useState('')
  useEffect(() => { if (open) { setProps({}); setProjectId(fixedProject || ''); setBusinessId('') } }, [open, fixedProject])
  const set = (k) => (v) => setProps((p) => ({ ...p, [k]: v }))
  const f = (k) => fieldOf(meta, 'remedial', k)
  return (
    <Dialog open={open} title="Log remedial" saveLabel="Log remedial" onClose={onClose}
      canSave={Boolean(projectId && String(props.remedial_name || '').trim())}
      onSave={async () => {
        try { onCreated(await opsAPI.logRemedial(projectId, props, businessId ? { businessId } : {})) } catch (e) { throw new Error(errText(e)) }
      }}>
      <p className="sub">Numbered from its project (R-J000123-01) and linked to it. The address, team and workshop come from the project.</p>
      {!fixedProject && (
        <Label text="Project">
          <OpsSelect value={projectId} onChange={setProjectId} width="100%" ariaLabel="Project"
            options={[{ value: '', label: 'Pick the project' }, ...(projects || []).map((p) => ({ value: p.id, label: [p.number, p.address, p.postcode].filter(Boolean).join(' · ') }))]} />
        </Label>
      )}
      <Label text="Issue"><input className="inp" placeholder="e.g. Larder door warped" value={props.remedial_name || ''} onChange={(e) => set('remedial_name')(e.target.value)} autoFocus /></Label>
      <div className="form2">
        {['reason', 'person_in_charge', 'assigned_fitter', 'cost_borne_by'].map((k) => f(k) && (
          <Label key={k} text={f(k).name}><FieldInput field={f(k)} value={props[k]} onChange={set(k)} /></Label>
        ))}
      </div>
      <Label text="Company (optional)">
        <CompanyPicker value={businessId} onChange={setBusinessId} />
        <span className="sub" style={{ margin: 0 }}>Left blank, the remedial gets its project's company.</span>
      </Label>
      {f('remedial_description') && <Label text="What was reported"><FieldInput field={f('remedial_description')} value={props.remedial_description} onChange={set('remedial_description')} /></Label>}
    </Dialog>
  )
}

/**
 * Edit any set of a job's facts. fields: [key]. With `company` given
 * ({ id, name } or null), the job's company is edited here too and saved
 * through onCompany(businessId | null).
 */
export function EditFactsDialog({ open, meta, kind, facts, fields, title = 'Edit', onClose, onSaved, onSave, company, onCompany }) {
  const [values, setValues] = useState({})
  const withCompany = company !== undefined && Boolean(onCompany)
  const [businessId, setBusinessId] = useState('')
  useEffect(() => {
    if (!open) return
    setValues(Object.fromEntries(fields.map((k) => [k, facts?.[k] ?? ''])))
    setBusinessId(company?.id || '')
  }, [open, fields, facts, company])
  return (
    <Dialog open={open} title={title} onClose={onClose}
      canSave={fields.every((k) => !isLinkField(fieldOf(meta, kind, k)) || webLink(values[k]).ok)}
      onSave={async () => {
        const ready = checkLinks(meta, kind, values)
        const changed = Object.fromEntries(Object.entries(ready).filter(([k, v]) => String(v ?? '') !== String(facts?.[k] ?? '')))
        const companyChanged = withCompany && (businessId || '') !== (company?.id || '')
        if (!Object.keys(changed).length && !companyChanged) { onClose(); return }
        try {
          if (Object.keys(changed).length) await onSave(changed)
          if (companyChanged) await onCompany(businessId || null)
          onSaved()
        } catch (e) { throw new Error(errText(e)) }
      }}>
      {withCompany && (
        <Label text="Company"><CompanyPicker value={businessId} onChange={setBusinessId} current={company} /></Label>
      )}
      <div className="form2">
        {fields.map((k) => {
          const f = fieldOf(meta, kind, k)
          if (!f) return null
          return (
            <Label key={k} text={fieldLabel(meta, kind, k)} span={f.dataType === 'LARGE_TEXT'}>
              <FieldInput field={f} value={values[k]} onChange={(v) => setValues((p) => ({ ...p, [k]: v }))} />
            </Label>
          )
        })}
      </div>
    </Dialog>
  )
}
