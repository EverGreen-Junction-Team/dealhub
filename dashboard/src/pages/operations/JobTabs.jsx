import React, { useEffect, useMemo, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { businessesAPI } from '../../api/businesses'
import {
  Card, Tone, Tick, confirmDone, opsConfirm, Empty, Chips, Dialog, Label, FieldInput, fieldOf, showValue,
  fmtDM, fmtDay, fmtTime, fmtMoney, fmtHours, todayIso, orderTone, orderLineTone, datesIn, errText, OpsSelect, OpsDate, fieldLabel, isLinkField, webLink, checkLinks, personName, isPlaceholder
} from './opsKit'
import { NewTaskDialog, EditTaskDialog } from './TasksPage'
import { CompanyPicker } from './OpsDialogs'
import ContactPicker from '../shared/ContactPicker'
import Timeline from '../dealhub/Timeline'
import OrdersImport from './OrdersImport'
import JobSheetsPrint from './JobSheets'
import { dueGroup, jobDueLabel } from './opsDue'
import { remedialBadge } from './remedialGroups'
import { liveVisits, visitRowStatus } from './visitStatus'
import { Select } from 'antd'
import { contactsAPI } from '../../api/contacts'
import { jobAddress } from './addressOf'
import { wireValue } from '../contacts/contactTypeField'

// The tabs of a project / remedial page (prototype s6–s13, s15–s22).

// Which facts each card edits.
export const FIELD_SETS = {
  project: {
    strip: ['project_manager', 'lead_designer', 'technical_designer', 'workshop', 'install_team', 'job_value', 'project_type', 'quote_reference', 'site_address', 'postcode'],
    dates: ['sign_off_target_date', 'completed_date', 'last_client_update_sent', 'next_client_update_due'],
    money: ['deposit_amount', 'deposit_date', 'deposit_status', 'order_invoice_amount', 'order_invoice_date', 'order_invoice_status', 'final_invoice_amount', 'final_invoice_date', 'final_invoice_status'],
    spec: ['project_type', 'quote_reference', 'specification_notes'],
    files: ['drawings_url', 'quote_and_contract_url', 'site_photos_url', 'handover_documents_url']
  },
  remedial: {
    // Both designers stay on remedials (28 Nov decisions); they were missing here.
    strip: ['remedial_name', 'person_in_charge', 'assigned_fitter', 'reason', 'cost_borne_by', 'project_manager', 'lead_designer', 'technical_designer', 'workshop', 'site_address', 'postcode'],
    dates: ['reported_date', 'materials_delivery_date', 'first_fix_date', 'sign_off_target_date', 'completed_date', 'last_client_update_sent', 'next_client_update_due'],
    money: ['additional_payment_required', 'additional_payment_amount', 'additional_payment_received', 'cost_borne_by'],
    spec: ['remedial_description', 'specification_notes'],
    files: ['drawings_url', 'quote_and_contract_url', 'site_photos_url', 'handover_documents_url']
  }
}

const Kv = ({ k, v }) => <div className="kv"><span>{k}</span><span style={{ textAlign: 'right' }}>{v}</span></div>

// ── Overview (s6 / s15) ──────────────────────────────────────────────

export function OverviewTab({ d, job, kind, meta, after, say, setTab, edit, show, onOpenJob, onOpenContact, onLogRemedial }) {
  const [busy, setBusy] = useState(null)
  const toggle = async (t) => {
    if (!t.done && !(await confirmDone({ ...t, step: true, job: { kind } }))) return
    setBusy(t.id)
    try { await after(t.done ? `"${t.title}" reopened` : `"${t.title}" marked done`)(await opsAPI.updateChild(t.id, { done: !t.done })) } catch (e) { say(errText(e)) } finally { setBusy(null) }
  }
  const remove = (t) => opsConfirm({
    title: `Remove "${t.title}"?`, content: 'Removes the task in your CRM. A step that does not apply to this job can go.',
    okText: 'Remove', okButtonProps: { danger: true },
    onOk: async () => { try { await after('Removed')(await opsAPI.deleteChild(t.id)) } catch (e) { say(errText(e)) } }
  })
  const done = d.steps.filter((s) => s.done).length
  const sets = FIELD_SETS[kind]
  const f = (k) => fieldOf(meta, kind, k)

  return (
    <div className="g12">
      <div className="col" style={{ gridColumn: 'span 8' }}>
        <Card title="Needs attention" className={job.attention.length ? 'alert' : ''}>
          {/* No action buttons for now (Chase, Draft update…): they only
              opened another tab, which read as if they did the thing. */}
          <div className="row rh" style={{ gridTemplateColumns: '1fr 160px' }}><span>Problem</span><span>Deadline</span></div>
          {job.attention.length === 0 ? <Empty>Nothing needs attention.</Empty> : job.attention.map((a, i) => (
            <div key={i} className="row" style={{ gridTemplateColumns: '1fr 160px' }}>
              <span>{datesIn(a.problem)}</span>
              <span>{datesIn(a.deadlineLabel)}</span>
            </div>
          ))}
        </Card>

        <Card title={`To do in this stage · ${job.stage?.label || '–'}`} chip={d.steps.length ? `${done} of ${d.steps.length} done` : null}
          actions={<><button className="ib" onClick={() => setTab('tasks')}>All tasks</button></>}>
          {/* Every step done yet still here: the job was moved back into this
              stage, or its steps were ticked in the CRM. Moving on happens when a
              step is ticked here, so say how to move it now. */}
          <p className="sub">{d.steps.length > 0 && done === d.steps.length && !job.closed
            ? 'Every step here is done. Click the next stage in the bar above to move it on.'
            : 'The stage moves on by itself when every step is done. Remove a step that does not apply.'}</p>
          <div className="row rh" style={{ gridTemplateColumns: '28px 1fr 120px 90px 110px 30px' }}><span /><span>Step</span><span>Who</span><span>Due</span><span /><span /></div>
          {d.steps.length === 0 ? <Empty>No steps for this stage.</Empty> : d.steps.map((s) => {
            const st = jobDueLabel(s, todayIso())
            return (
              <div key={s.id} className="row" style={{ gridTemplateColumns: '28px 1fr 120px 90px 110px 30px' }}>
                <Tick on={busy === s.id ? !s.done : s.done} disabled={busy === s.id} onClick={() => toggle(s)} label={s.done ? 'Mark not done' : 'Mark done'} />
                <span className={s.done ? 'struck' : undefined}>{s.title}</span>
                <span>{s.assignee ? personName(meta, s.assignee) : '–'}</span>
                <span>{s.due ? fmtDM(s.due) : '–'}</span>
                <Tone tone={st.tone}>{st.text}</Tone>
                <button className="link muted" title="Remove — does not apply" onClick={() => remove(s)}>✕</button>
              </div>
            )
          })}
        </Card>

        {kind === 'project' ? (
          <Card title="Remedials" actions={<button className="ib" onClick={onLogRemedial}>Log remedial</button>}>
            <div className="row rh" style={{ gridTemplateColumns: '150px 1fr 140px 130px' }}><span>Ref</span><span>Issue</span><span>Reason</span><span>Status</span></div>
            {d.remedials.length === 0 ? <Empty>No remedials on this project.</Empty> : d.remedials.map((r) => (
              <div key={r.id} className="row" style={{ gridTemplateColumns: '150px 1fr 140px 130px' }}>
                <button className="link" onClick={() => onOpenJob({ id: r.id, kind: 'remedial' })}>{r.number}</button>
                <span>{r.name || '–'}</span><span>{r.reason || '–'}</span>
                {(() => { const b = remedialBadge({ stageKey: r.stage?.key, stageLabel: r.stage?.label, daysOpen: r.daysOpen, late: r.statusTone === 'bad' }); return <Tone tone={b.tone}>{b.text}</Tone> })()}
              </div>
            ))}
          </Card>
        ) : (
          <Card title="Description" actions={<button className="ib" onClick={() => edit({ title: 'Description', fields: sets.spec })}>Edit</button>}>
            {d.facts.reported_date && <span className="gr" style={{ alignSelf: 'flex-start' }}>Reported {fmtDM(d.facts.reported_date)}</span>}
            <div className="note" style={{ whiteSpace: 'pre-wrap' }}>{d.facts.remedial_description || 'Nothing written yet.'}</div>
            {d.facts.site_photos_url && webLink(d.facts.site_photos_url).ok && <a href={webLink(d.facts.site_photos_url).url} target="_blank" rel="noreferrer">Open site photos link</a>}
          </Card>
        )}
      </div>

      <div className="col" style={{ gridColumn: 'span 4' }}>
        <Card title="Key dates" actions={<><button className="ib" onClick={() => setTab('schedule')}>Schedule</button><button className="ib" onClick={() => edit({ title: 'Key dates', fields: sets.dates })}>Edit</button></>}>
          <div>
            {liveVisits(d.appointments).slice(0, 4).map((a) => <Kv key={a.id} k={a.title} v={fmtDay(a.startsAt)} />)}
            {/* Deliveries with their state, as the prototype's Key dates
                (s6/s15): "Part due from workshop · 4 Dec · Not confirmed". */}
            {d.orders.filter((o) => o.state !== 'client' && (o.facts.delivery_date || o.facts.needed_by_date)).slice(0, 3).map((o) => (
              <Kv key={o.id} k={o.item} v={<>{fmtDM(o.facts.delivery_date || o.facts.needed_by_date)} <Tone tone={orderTone(o.state)}>{o.status || '–'}</Tone></>} />
            ))}
            {sets.dates.filter((k) => f(k) && d.facts[k]).map((k) => (
              // The next client update, when it is due, is a red "Today" /
              // "Overdue" (s15) rather than a date that has to be worked out.
              <Kv key={k} k={f(k).name} v={k === 'next_client_update_due' && d.facts[k] <= todayIso()
                ? <Tone tone="bad">{d.facts[k] === todayIso() ? 'Today' : 'Overdue'}</Tone>
                : fmtDM(d.facts[k])} />
            ))}
            {liveVisits(d.appointments).length === 0 && !d.orders.length && !sets.dates.some((k) => d.facts[k]) && <Empty>No dates yet.</Empty>}
          </div>
        </Card>

        {kind === 'project' ? (
          <Card title="Payments" actions={<><button className="ib" onClick={() => setTab('money')}>Money</button><button className="ib" onClick={() => edit({ title: 'Payments', fields: sets.money })}>Edit</button></>}>
            <div>{(d.payments || []).map((p) => (
              <Kv key={p.key} k={`${p.name === 'Dep' ? 'Deposit' : `${p.name} invoice`}${p.amount != null ? ` · ${fmtMoney(p.amount)}` : ''}`}
                v={<Tone tone={p.state === 'paid' ? 'ok' : p.state === 'raised' ? 'wa' : 'gr'}>{p.label || 'Not raised'}</Tone>} />
            ))}</div>
          </Card>
        ) : (
          <Card title="Cost" actions={<><button className="ib" onClick={() => setTab('money')}>Cost & time</button><button className="ib" onClick={() => edit({ title: 'Cost', fields: sets.money })}>Edit</button></>}>
            <div>
              <Kv k={fieldLabel(meta, kind, 'cost_borne_by')} v={show('cost_borne_by')} />
              <Kv k={fieldLabel(meta, kind, 'additional_payment_required')} v={show('additional_payment_required')} />
              <Kv k={fieldLabel(meta, kind, 'additional_payment_amount')} v={d.facts.additional_payment_amount != null ? fmtMoney(d.facts.additional_payment_amount) : '–'} />
              {/* Received too, red while it is owed (as Needs attention says). */}
              <Kv k={fieldLabel(meta, kind, 'additional_payment_received')} v={job.attention?.some((a) => a.type === 'payment')
                ? <Tone tone="bad">{show('additional_payment_received') === '–' ? 'Not received' : show('additional_payment_received')}</Tone>
                : show('additional_payment_received')} />
              <Kv k="Staff time" v={`${fmtHours(d.timeTotal)} hrs`} />
            </div>
          </Card>
        )}

        <AddressCard d={d} job={job} onEdit={() => edit({ title: 'Address', fields: ['site_address', 'postcode'] })} />

        <People d={d} job={job} after={after} onOpenContact={onOpenContact} />

        {kind === 'project' ? (
          <Card title="Specification" actions={<button className="ib" onClick={() => edit({ title: 'Specification', fields: sets.spec })}>Edit</button>}>
            <div>
              <Kv k="Project type" v={show('project_type')} />
              <Kv k="Quote reference" v={show('quote_reference')} />
            </div>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 13.5 }}>{d.facts.specification_notes || <span className="muted">No specification notes.</span>}</p>
          </Card>
        ) : d.project && (
          <Card title="Original project">
            <div>
              <Kv k="Job" v={<button className="link" onClick={() => onOpenJob({ id: d.project.id, kind: 'project' })}>{[d.project.number, d.project.address].filter(Boolean).join(' · ')}</button>} />
              <Kv k="Project manager" v={d.project.pm ? personName(meta, d.project.pm) : '–'} />
              <Kv k="Workshop" v={d.project.workshop || '–'} />
              <Kv k="Install team" v={d.project.installTeam ? personName(meta, d.project.installTeam) : '–'} />
              <Kv k="Postcode" v={d.project.postcode || '–'} />
            </div>
          </Card>
        )}
      </div>
    </div>
  )
}

function AddressCard({ d, job, onEdit }) {
  const { text, fromClient } = jobAddress(d, job)
  return (
    <Card title="Address" actions={<button className="ib" onClick={onEdit}>Edit</button>}>
      {text
        ? <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 13.5 }}>{text}</p>
        : <Empty>No address yet.</Empty>}
      {fromClient && <p className="sub" style={{ margin: 0 }}>The client's address. Edit to give the job its own site address.</p>}
      {text && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text.replace(/\n/g, ', '))}`} target="_blank" rel="noreferrer">Open in Google Maps</a>}
    </Card>
  )
}

function People({ d, job, after, onOpenContact }) {
  const { contacts, companies, opportunity } = d.people
  const [adding, setAdding] = useState(false)
  const [contactId, setContactId] = useState(null)
  // Their role (Architect, Builder…): the sub-account's own Contact Type
  // field, set on the contact as it is added (Blakes, 9 Dec). null when the
  // sub-account has no such field — then there is nothing to choose.
  const [typeField, setTypeField] = useState(null)
  const [roles, setRoles] = useState([])
  useEffect(() => {
    let alive = true
    contactsAPI.typeField().then((r) => { if (alive) setTypeField(r?.field || null) }).catch(() => {})
    return () => { alive = false }
  }, [])
  // The job's company: one (Project company / Remedial company in GHL).
  const company = companies[0] || null
  const [picking, setPicking] = useState(false)
  const [businessId, setBusinessId] = useState('')
  const pickCompany = () => { setBusinessId(company?.id || ''); setPicking(true) }
  const removeCompany = () => opsConfirm({
    title: `Remove ${company.name} from ${job.number}?`,
    content: 'The company stays in your CRM; only its link to this job goes.',
    okText: 'Remove', danger: true,
    onOk: async () => { await opsAPI.setCompany(job.id, null); await after('Company removed')() }
  })
  return (
    <Card title="Contacts" actions={<>
      {!company && <button className="ib" onClick={pickCompany}>Add company</button>}
      <button className="ib" onClick={() => { setContactId(null); setRoles([]); setAdding(true) }}>Add contact</button>
    </>}>
      {/* Linked in the CRM as well: the job's contact association. The
          first contact is the client — booking and the
          Activity timeline all use them. */}
      <Dialog open={adding} title={`Add a contact to ${job.number}`} saveLabel="Add" canSave={Boolean(contactId)} onClose={() => setAdding(false)}
        onSave={async () => {
          try { await opsAPI.linkContact(job.id, contactId) } catch (e) { throw new Error(errText(e)) }
          // The role goes on the contact itself, so it shows everywhere
          // they are. Left empty, their type is left as it was.
          let roleFailed = false
          if (typeField && roles.length) {
            try { await contactsAPI.update(contactId, { customFields: [{ id: typeField.id, field_value: wireValue(roles) }] }) } catch { roleFailed = true }
          }
          setAdding(false)
          await after(roleFailed ? `Added, but their ${typeField.name.toLowerCase()} did not save. Set it on their contact record.` : 'Added')()
        }}>
        <Label text="Contact">
          <ContactPicker value={contactId} onChange={setContactId} exclude={contacts.map((c) => c.id)} autoFocus />
        </Label>
        {typeField && (
          <Label text={`Their role (${typeField.name})`}>
            <Select
              mode={typeField.multi ? 'multiple' : undefined}
              value={typeField.multi ? roles : (roles[0] ?? undefined)}
              onChange={(v) => setRoles(v == null ? [] : (Array.isArray(v) ? v : [v]))}
              allowClear
              placeholder={`Optional: ${typeField.options.slice(0, 3).join(', ')}`}
              options={typeField.options.map((o) => ({ value: o, label: o }))}
              popupClassName="pp-menu"
              style={{ width: '100%' }}
            />
          </Label>
        )}
        <p className="sub">The first person on the job is the client: booking and the Activity timeline use them.{typeField ? ` The role is saved on their contact. To add a role not listed, add it to ${typeField.name} in your CRM's custom fields.` : ''}</p>
      </Dialog>
      <Dialog open={picking} title={company ? `Change the company on ${job.number}` : `Add a company to ${job.number}`} saveLabel={company ? 'Change' : 'Add'}
        canSave={Boolean(businessId) && businessId !== company?.id} onClose={() => setPicking(false)}
        onSave={async () => {
          try { await opsAPI.setCompany(job.id, businessId) } catch (e) { throw new Error(errText(e)) }
          setPicking(false)
          await after(company ? 'Company changed' : 'Company added')()
        }}>
        <Label text="Company"><CompanyPicker value={businessId} onChange={setBusinessId} current={company} /></Label>
        <p className="sub">Linked in your CRM too, as the {job.kind === 'remedial' ? 'remedial' : 'project'}'s company.</p>
      </Dialog>
      <div>
        {contacts.length === 0 && !company && !opportunity && <Empty>No contacts or company linked in your CRM.</Empty>}
        {/* Client (the first) or Contact: the CRM's own contact type is only
            Lead or Customer, which said nothing about their part in the job. */}
        {contacts.map((c, i) => (
          <div key={c.id} className="kv" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span>{i === 0 ? 'Client' : 'Contact'} · {onOpenContact
              ? <button type="button" className="link" style={{ fontWeight: 600 }} title={`Open ${c.name}`} onClick={() => onOpenContact(c.id)}>{c.name}</button>
              : c.name}<span className="muted">{c.role && typeField ? ` · ${c.role}` : ''}{c.phone || c.email ? ` · ${c.phone || c.email}` : ''}</span></span>
            <button className="del" aria-label={`Remove ${c.name} from ${job.number}`} onClick={() => opsConfirm({
              title: `Remove ${c.name} from ${job.number}?`,
              content: i === 0 && contacts.length > 1 ? `They stay in your CRM. ${contacts[1].name} becomes the client.` : 'They stay in your CRM; only their link to this job goes.',
              okText: 'Remove', danger: true,
              onOk: async () => { await opsAPI.unlinkContact(job.id, c.id); await after('Removed')() }
            })}>Remove</button>
          </div>
        ))}
        {company && (
          <div className="kv" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span>Company · {company.name}<span className="muted">{company.phone || company.email ? ` · ${company.phone || company.email}` : ''}</span></span>
            <span style={{ display: 'flex', gap: 6, flex: 'none' }}>
              <button className="ib" onClick={pickCompany}>Change</button>
              <button className="del" onClick={removeCompany}>Remove</button>
            </span>
          </div>
        )}
        {companies.slice(1).map((c) => <Kv key={c.id} k={`Company · ${c.name}`} v={c.phone || c.email || '–'} />)}
        {opportunity && <Kv k="Won deal" v={`${opportunity.name}${opportunity.value != null ? ` · ${fmtMoney(opportunity.value)}` : ''}`} />}
      </div>
    </Card>
  )
}

// ── Tasks (s7 / s16) ─────────────────────────────────────────────────

export function TasksTab({ d, job, kind, meta, after, say }) {
  const [scope, setScope] = useState('open')
  const [stage, setStage] = useState('')
  const [busy, setBusy] = useState(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)
  const today = todayIso()
  const tasks = d.tasks.filter((t) => !stage || t.stage === stage)
  const scopes = {
    open: (t) => !t.done,
    mine: (t) => !t.done && t.mine,
    overdue: (t) => !t.done && t.due && t.due < today,
    done: (t) => t.done
  }
  const rows = tasks.filter(scopes[scope])
  // Delete on every row, as the prototype's task lists have (s7 / s16).
  const removeTask = (t) => opsConfirm({
    title: `Delete "${t.title}"?`,
    content: t.step ? 'It is removed from your CRM. A step that does not apply to this job can go; if it was the stage\'s last open step, the job moves on.' : 'It is removed from your CRM. This cannot be undone.',
    okText: 'Delete', okButtonProps: { danger: true }, cancelText: 'Keep it',
    onOk: async () => { try { await after('Task deleted')(await opsAPI.deleteChild(t.id)) } catch (e) { say(errText(e)) } }
  })
  const groups = [['Overdue and due today', (t) => !t.done && t.due && t.due <= today], ['This week', (t) => dueGroup(t, today) === 'This week'], ['Later', (t) => dueGroup(t, today) === 'Later'], ['Done', (t) => t.done]]
  const toggle = async (t) => {
    if (!t.done && !(await confirmDone({ ...t, job: { kind } }))) return
    setBusy(t.id)
    try { await after(t.done ? `"${t.title}" reopened` : `"${t.title}" marked done`)(await opsAPI.updateChild(t.id, { done: !t.done })) } catch (e) { say(errText(e)) } finally { setBusy(null) }
  }
  return (
    <Card title={`Tasks on this ${kind}`} actions={<button className="ib" onClick={() => setAdding(true)}>New task</button>}>
      <p className="sub">Every task on this {kind}, soonest first. Tasks belong to this {kind} only; they also appear on the Tasks page.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Chips value={scope} onChange={setScope} options={[
          { value: 'open', label: 'Open', n: tasks.filter(scopes.open).length },
          { value: 'overdue', label: 'Overdue', n: tasks.filter(scopes.overdue).length },
          { value: 'done', label: 'Done', n: tasks.filter(scopes.done).length }
        ]} />
        <span style={{ flex: 1 }} />
        <OpsSelect value={stage} onChange={setStage} ariaLabel="Stage" width={170}
          options={[{ value: '', label: 'All stages' }, ...d.stages.map((s) => ({ value: s.key, label: s.label }))]} />
      </div>
      <div className="row rh" style={{ gridTemplateColumns: COLS_T }}><span /><span>Task</span><span>Stage</span><span>Who</span><span>Due</span><span>Status</span><span /></div>
      {rows.length === 0 ? <Empty>No tasks here.</Empty> : groups.map(([label, test]) => {
        const list = rows.filter(test)
        if (!list.length) return null
        return (
          <React.Fragment key={label}>
            <div className="grp">{label} · {list.length}</div>
            {list.map((t) => {
              const st = jobDueLabel(t, today)
              return (
                <div key={t.id} className="row" style={{ gridTemplateColumns: COLS_T }}>
                  <Tick on={busy === t.id ? !t.done : t.done} disabled={busy === t.id} onClick={() => toggle(t)} label={t.done ? 'Mark not done' : 'Mark done'} />
                  <span className={t.done ? 'struck' : undefined}>{t.title}{t.step && <span className="muted"> · step</span>}</span>
                  <span>{t.stageLabel || '–'}</span><span>{t.assignee ? personName(meta, t.assignee) : '–'}</span><span>{t.due ? fmtDM(t.due) : '–'}</span>
                  <Tone tone={st.tone}>{st.text}</Tone>
                  <span className="acts">
                    <button className="del ed" onClick={() => setEditing(t)} disabled={busy === t.id} aria-label={`Edit ${t.title}`}>Edit</button>
                    <button className="del" onClick={() => removeTask(t)} disabled={busy === t.id} aria-label={`Delete ${t.title}`}>Delete</button>
                  </span>
                </div>
              )
            })}
          </React.Fragment>
        )
      })}
      <NewTaskDialog open={adding} meta={meta} job={job} onClose={() => setAdding(false)} onSaved={async () => { setAdding(false); await after('Task added')() }} />
      <EditTaskDialog task={editing} meta={meta} onClose={() => setEditing(null)}
        onSaved={async (r) => { const t = editing; setEditing(null); await after(`"${t.title}" saved to your CRM`)(r) }} />
    </Card>
  )
}
const COLS_T = '28px minmax(0,1.6fr) minmax(0,1fr) minmax(0,0.8fr) 80px 110px 120px'

// ── Orders & deliveries / Parts (s8 / s17) ───────────────────────────

export function OrdersTab({ d, job, kind, meta, after, say }) {
  const [editing, setEditing] = useState(null) // {} for new, order for edit
  const [importing, setImporting] = useState(false)
  const dl = d.deliveries
  const isRem = kind === 'remedial'
  return (
    <>
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(5,minmax(0,1fr))' }}>
        {/* The prototype's KPI tiles (s8/s17): waiting in red, still to
            order in amber when there are any. */}
        <div className="kpi" style={{ cursor: 'default' }}><p className="kl">{isRem ? 'Parts lines' : 'Order lines'}</p><p className="kn">{d.orders.length}</p></div>
        <div className="kpi" style={{ cursor: 'default' }}><p className="kl">Confirmed or {isRem ? 'delivered' : 'booked'}</p><p className="kn">{dl.confirmed}</p></div>
        <div className="kpi" style={{ cursor: 'default' }}><p className="kl">Waiting for supplier to confirm</p><p className="kn" style={dl.waiting ? { color: '#8C1D13' } : undefined}>{dl.waiting}</p></div>
        <div className="kpi" style={{ cursor: 'default' }}><p className="kl">Still to order{isRem ? '' : ' or book'}</p><p className="kn" style={dl.toOrder + dl.toBook ? { color: '#7A5300' } : undefined}>{dl.toOrder + dl.toBook}</p></div>
        <div className="kpi" style={{ cursor: 'default' }}><p className="kl">Supplied by client</p><p className="kn">{dl.client}</p></div>
      </div>
      <Card title="Parts & deliveries" actions={<><button className="ib" onClick={() => setEditing({})}>Add line</button><button className="ib" onClick={() => setImporting(true)}>Import from file</button></>}>
        <p className="sub">{isRem
          ? 'Every part ordered for this remedial. When all parts are delivered the remedial is ready to book.'
          : 'One list for every purchase order and booking on this job, in date order. Marking a line delivered tells the PM and finance the bill can be booked.'}</p>
        <div className="scroll">
          <div style={{ minWidth: 1080 }}>
            <div className="row rh" style={{ gridTemplateColumns: COLS_O }}><span>Item</span><span>Supplier</span><span>Owner</span><span>PO</span><span>Status</span><span>Order by</span><span>Needed by</span><span>Delivery date</span><span>Deliver to</span><span>Confirmation</span><span /></div>
            {d.orders.length === 0 ? <Empty>No lines yet.</Empty> : d.orders.map((o) => (
              <div key={o.id} className="row" style={{ gridTemplateColumns: COLS_O }}>
                <span><b>{o.item}</b>{o.facts.line_description && <span className="muted"> · {o.facts.line_description}</span>}</span>
                <span>{o.supplier || '–'}</span>
                <span>{ownerName(meta?.users, o.ownerId) || '–'}</span>
                <span>{o.facts.po_number || '–'}</span>
                <Tone tone={orderLineTone(o.state)}>{o.status || '–'}</Tone>
                <span>{o.facts.order_by_date ? fmtDM(o.facts.order_by_date) : '–'}</span>
                <span>{o.facts.needed_by_date ? fmtDM(o.facts.needed_by_date) : '–'}</span>
                <span>{o.facts.delivery_date ? fmtDM(o.facts.delivery_date) : '–'}</span>
                <span>{o.deliverTo || '–'}</span>
                <span>{o.facts.confirmation_ref || '–'}</span>
                <span className="acts"><button className="ib" onClick={() => setEditing(o)}>Edit</button><button className="del" aria-label={`Delete ${o.item}`} onClick={() => askDelete(o, `"${o.item}"`, after, say)}>Delete</button></span>
              </div>
            ))}
          </div>
        </div>
      </Card>
      <ChildDialog open={Boolean(editing)} kind="order" meta={meta} job={job} item={editing?.id ? editing : null}
        fields={['item', 'order_status', 'po_number', 'needed_by_date', 'order_by_date', 'delivery_date', 'deliver_to', 'confirmation_ref', 'cost', 'line_description']}
        title={editing?.id ? editing.item : 'Add line'} onClose={() => setEditing(null)}
        onDone={async (msg) => { setEditing(null); await after(msg)() }} say={say} />
      <OrdersImport open={importing} job={job} meta={meta} isRem={isRem} say={say} onClose={() => setImporting(false)}
        onDone={async () => { setImporting(false); await after()() }} />
    </>
  )
}
// Needed by and the delivery date both show: the confirmed delivery date was
// only in the form. One Edit per line — Order/Chase/Book all opened it.
/** The Supplier choices: suppliers used before, then other companies. Pure. */
export function supplierOptions(suppliers, item) {
  if (!suppliers) return [{ value: '', label: 'Loading companies…' }]
  const used = suppliers.used || []
  const usedIds = new Set(used.map((b) => b.id))
  const others = (suppliers.all || []).filter((b) => !usedIds.has(b.id))
  // The line's own supplier stays choosable even if outside the first page.
  if (item?.supplierId && !usedIds.has(item.supplierId) && !others.some((b) => b.id === item.supplierId)) others.unshift({ id: item.supplierId, name: item.supplier || 'Current supplier' })
  const opt = (b) => ({ value: b.id, label: b.name || 'Unnamed company' })
  return [
    { value: '', label: 'No supplier' },
    ...(used.length ? [{ label: 'Suppliers', options: used.map(opt) }] : []),
    ...(others.length ? [{ label: used.length ? 'Other companies' : 'Companies', options: others.map(opt) }] : [])
  ]
}

const COLS_O = 'minmax(0,1.5fr) minmax(0,1fr) minmax(0,0.9fr) 100px 150px 80px 80px 90px 100px 110px 120px'

/** An order line's Owner choices: nobody, then the sub-account's users. Pure. */
export function ownerOptions(users, item) {
  const list = (users || []).map((u) => ({ value: u.id, label: u.name || u.email || 'Unnamed user' }))
  // The line's own owner stays shown even if no longer an active user.
  if (item?.ownerId && !list.some((o) => o.value === item.ownerId)) list.unshift({ value: item.ownerId, label: 'Current owner (not an active user)' })
  return [{ value: '', label: 'No owner' }, ...list]
}

/** The owner's name for the orders table. Pure. */
export function ownerName(users, id) {
  if (!id) return null
  const u = (users || []).find((x) => x.id === id)
  return u ? (u.name || u.email) : 'Unknown user'
}

// ── Milestones / Schedule (s9 / s18) ─────────────────────────────────

export function ScheduleTab({ d, job, kind, onBook, onEditBooking }) {
  // CALENDAR BOOKINGS ONLY (10 Dec): order lines with a date, and the job's
  // own date fields, made this a list of everything with a date in it —
  // needed-by dates read as deliveries, services as "delivery". Deliveries
  // are on Orders & deliveries, the job's dates under Key dates.
  // Each booking with what the calendar knows about it (10 Dec): when, who
  // is going, the customer and how to reach them, the address and the note.
  const rows = useMemo(() => {
    const list = []
    // Each booking's own status: a cancelled one says Cancelled (ticket, 9 Dec).
    for (const a of d.appointments) {
      const st = visitRowStatus(a)
      if (st) list.push({ ...a, ...st })
    }
    return list.sort((x, y) => String(x.startsAt).localeCompare(String(y.startsAt)))
  }, [d])
  const cols = 'minmax(0,1.3fr) minmax(0,1.1fr) minmax(0,0.8fr) minmax(0,1.5fr) 110px 60px'
  return (
    <Card title={kind === 'project' ? 'Schedule for this project' : 'Schedule for this remedial'} actions={<button className="ib" onClick={() => onBook?.({ ...job, client: d.people.contacts[0] || null }, kind === 'remedial' ? 'Fitter visit' : null)}>Book a visit</button>}>
      <p className="sub">Every calendar booking for {d.job.number}, in date order: the bookings whose title carries {d.job.number}.</p>
      <div className="scroll">
        <div style={{ minWidth: 880 }}>
          <div className="row rh" style={{ gridTemplateColumns: cols }}><span>What</span><span>When</span><span>Who is going</span><span>Customer</span><span>Status</span><span /></div>
          {rows.length === 0 ? <Empty>Nothing booked in the calendar yet.</Empty> : rows.map((r) => (
            <div key={r.id} className="row" style={{ gridTemplateColumns: cols, alignItems: 'start' }}>
              <span>
                <b>{r.title || 'Booking'}</b>
                {r.address && <span className="muted" style={{ display: 'block' }}>{r.address}</span>}
                {r.notes && <span className="muted" style={{ display: 'block', whiteSpace: 'pre-wrap' }}>Note: {r.notes}</span>}
              </span>
              <span>{bookingWhen(r)}</span>
              <span>{r.who || 'Unassigned'}</span>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {r.customer ? (
                  <>
                    {r.customer.name || 'Unnamed contact'}
                    {r.customer.email && <span style={{ display: 'block' }}><a href={`mailto:${r.customer.email}`}>{r.customer.email}</a></span>}
                    {r.customer.phone && <span className="muted" style={{ display: 'block' }}>{r.customer.phone}</span>}
                  </>
                ) : '–'}
              </span>
              <Tone tone={r.tone}>{r.status}</Tone>
              {/* Edit (Blakes, 11 Dec): the booking's own edit form, on the
                  install schedule — time, who is going, status. */}
              <span>{onEditBooking && <button className="ib" onClick={() => onEditBooking(r)}>Edit</button>}</span>
            </div>
          ))}
        </div>
      </div>
    </Card>
  )
}

/** A booking's when, as Milestones says it: "Thu 10 Dec · 14:00–14:30", or its days when all day. Pure. */
export function bookingWhen(a) {
  if (a.allDay && a.firstDay) {
    return a.lastDay && a.lastDay !== a.firstDay ? `${fmtDay(a.firstDay)} – ${fmtDay(a.lastDay)} · All day` : `${fmtDay(a.firstDay)} · All day`
  }
  if (!a.startsAt) return '–'
  const sameDay = a.endsAt && fmtDay(a.endsAt) === fmtDay(a.startsAt)
  if (!a.endsAt) return `${fmtDay(a.startsAt)} · ${fmtTime(a.startsAt)}`
  return sameDay
    ? `${fmtDay(a.startsAt)} · ${fmtTime(a.startsAt)}–${fmtTime(a.endsAt)}`
    : `${fmtDay(a.startsAt)} ${fmtTime(a.startsAt)} – ${fmtDay(a.endsAt)} ${fmtTime(a.endsAt)}`
}

// ── Money & time / Cost & time (s10 / s19) ───────────────────────────

export function MoneyTab({ d, kind, meta, edit, setTab, show }) {
  const sets = FIELD_SETS[kind]
  return (
    <div className="g12">
      {kind === 'project' ? (
        <Card title="Payments" chip="Kept in your CRM's project record" style={{ gridColumn: 'span 6' }} actions={<button className="ib" onClick={() => edit({ title: 'Payments', fields: sets.money })}>Edit</button>}>
          <div className="row rh" style={{ gridTemplateColumns: '1.2fr 100px 130px 90px' }}><span>Invoice</span><span>Amount</span><span>Status</span><span>Date</span></div>
          {(d.payments || []).map((p) => (
            <div key={p.key} className="row" style={{ gridTemplateColumns: '1.2fr 100px 130px 90px' }}>
              <span>{p.name === 'Dep' ? 'Deposit' : `${p.name} invoice`}</span><span>{fmtMoney(p.amount)}</span>
              <Tone tone={p.state === 'paid' ? 'ok' : p.state === 'raised' ? 'wa' : 'gr'}>{p.label || 'Not raised'}</Tone>
              <span>{p.date ? fmtDM(p.date) : '–'}</span>
            </div>
          ))}
        </Card>
      ) : (
        <Card title="Cost" chip="Finance and directors only" style={{ gridColumn: 'span 6' }} actions={<button className="ib" onClick={() => edit({ title: 'Cost', fields: sets.money })}>Edit</button>}>
          <div>
            <Kv k="Cost borne by" v={show('cost_borne_by')} />
            <Kv k="Additional payment required?" v={show('additional_payment_required')} />
            <Kv k={fieldLabel(meta, kind, 'additional_payment_amount')} v={d.facts.additional_payment_amount != null ? fmtMoney(d.facts.additional_payment_amount) : '–'} />
            <Kv k={fieldLabel(meta, kind, 'additional_payment_received')} v={show('additional_payment_received')} />
            <Kv k="Staff time" v={`${fmtHours(d.timeTotal)} hrs`} />
          </div>
        </Card>
      )}
      <Card title="Time logged" chip={Number(d.timeTotal) > 0 ? `Total ${fmtHours(d.timeTotal)} hrs` : null} style={{ gridColumn: 'span 6' }} actions={<button className="ib" onClick={() => setTab('time')}>Add time</button>}>
        <div className="row rh" style={{ gridTemplateColumns: '80px 0.8fr 1.4fr 60px' }}><span>Date</span><span>Who</span><span>Activity</span><span>Hours</span></div>
        {d.time.length === 0 ? <Empty>No time logged yet.</Empty> : d.time.slice(0, 8).map((t) => (
          <div key={t.id} className="row" style={{ gridTemplateColumns: '80px 0.8fr 1.4fr 60px' }}>
            <span>{fmtDM(t.date)}</span><span>{t.person ? personName(meta, t.person) : '–'}</span><span>{t.activity || '–'}{t.facts.entry_description ? ` · ${t.facts.entry_description}` : ''}</span><span>{fmtHours(t.hours)}</span>
          </div>
        ))}
      </Card>
    </div>
  )
}

// ── Files & notes (s11 / s20) ────────────────────────────────────────

export function FilesTab({ d, job, kind, meta, edit, after, say }) {
  const [noteOpen, setNoteOpen] = useState(null)
  const [printing, setPrinting] = useState(false)
  const f = (k) => fieldOf(meta, kind, k)
  return (
    <div className="g12">
      {printing && <JobSheetsPrint ids={[job.id]} loaded={{ [job.id]: d }} meta={meta} onDone={(msg, failed) => { setPrinting(false); if (failed) say(msg) }} />}
      <Card title="Files" chip="Links only, nothing uploaded" style={{ gridColumn: 'span 5' }}
        actions={<><button className="ib" onClick={() => edit({ title: 'File links', fields: FIELD_SETS[kind].files })}>Edit links</button>{kind === 'remedial' && <button className="ib" disabled={printing} onClick={() => setPrinting(true)}>Print job sheet</button>}</>}>
        <div>
          {FIELD_SETS[kind].files.filter((k) => f(k)).map((k) => (
            <div key={k} className="kv">
              <span>{fieldLabel(meta, kind, k)}{k === 'site_photos_url' && kind === 'remedial' ? ' (photos and video of the fault)' : ''}</span>
              <FileLink value={d.facts[k]} />
            </div>
          ))}
        </div>
      </Card>
      <Card title="Notes" style={{ gridColumn: 'span 7' }} actions={<button className="ib" onClick={() => setNoteOpen({})}>New note</button>}>
        {d.notes.length === 0 ? <Empty>No notes yet.</Empty> : d.notes.map((n) => (
          <div key={n.id} className="note" style={{ cursor: 'pointer' }} onClick={() => setNoteOpen(n)}>
            <p style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>{[n.type, n.by ? personName(meta, n.by) : null, n.date ? fmtDM(n.date) : null].filter(Boolean).join(' · ')}</span>
              <span className="acts" onClick={(e) => e.stopPropagation()}>
                <button className="del ed" onClick={() => setNoteOpen(n)}>Edit</button>
                <button className="del" aria-label={`Delete ${n.title}`} onClick={() => askDelete(n, 'this note', after, say)}>Delete</button>
              </span>
            </p>
            <b>{n.title}</b>
            {n.facts.note_body && <div style={{ whiteSpace: 'pre-wrap', marginTop: 3 }}>{n.facts.note_body}</div>}
          </div>
        ))}
      </Card>
      <ChildDialog open={Boolean(noteOpen)} kind="note" meta={meta} job={job} item={noteOpen?.id ? noteOpen : null}
        fields={['note_title', 'note_type', 'written_by', 'note_date', 'note_body']} title={noteOpen?.id ? 'Note' : 'New note'}
        onClose={() => setNoteOpen(null)} onDone={async (msg) => { setNoteOpen(null); await after(msg)() }} say={say} />
    </div>
  )
}

// A stored link: opened only when it is a web address. Anything else (an
// old "aaa") says so instead of opening our own site's 404.
function FileLink({ value }) {
  if (!value) return <span className="muted">No link</span>
  const r = webLink(value)
  if (!r.ok) return <span style={{ color: '#8C1D13', fontWeight: 500 }} title={String(value)}>Not a web link — Edit links to fix</span>
  return <a href={r.url} target="_blank" rel="noreferrer">Open link</a>
}

// ── Activity (s12 / s21) ─────────────────────────────────────────────

export function ActivityTab({ d }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [filter, setFilter] = useState('all')
  useEffect(() => {
    let live = true
    opsAPI.activity(d.job.id).then((r) => { if (live) setData(r) }).catch((e) => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [d.job.id])
  // Deal Hub's own Timeline: the same rows (the server shapes them with the
  // deal timeline's own function), the same email threads, attachments,
  // call transcripts and full-screen view. Two things are off here because
  // a job is not a deal: there is no deal pill to move a message with, and
  // no "Co-Pilot reads this" ticks. `toNames` is filled from the job's
  // people, as Deal Hub fills it from the deal's.
  const all = useMemo(() => {
    const nameById = Object.fromEntries((data?.contacts || []).map((c) => [c.id, c.name]))
    return (data?.messages || []).map((m) => ({ ...m, toNames: (m.toIds || []).map((id) => nameById[id]).filter(Boolean) }))
  }, [data])
  const shown = all.filter((m) => filter === 'all' || m.group === filter)
  return (
    <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <Chips value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'Everything', n: all.length },
          { value: 'client', label: 'Client messages', n: all.filter((m) => m.group === 'client').length },
          { value: 'calls', label: 'Calls', n: all.filter((m) => m.group === 'calls').length },
          { value: 'team', label: 'Team activity', n: all.filter((m) => m.group === 'team').length }
        ]} />
        <span style={{ flex: 1 }} />
        {/* Nothing here sends, drafts or chases a message (James, 4 Dec):
            no Draft client update, no reply bar. The timeline shows client
            emails coming in, notes and time logged. */}
      </div>
      {error && <div className="err">{error}</div>}
      {!data ? <Card><Empty>Loading…</Empty></Card>
        : !d.people.contacts.length && all.length === 0
          ? <Card><Empty>No contact is linked, so there are no conversations to show. Add the client under People on the Overview.</Empty></Card>
          : (
            <Timeline
              messages={shown}
              totalCount={all.length}
              filtersActive={filter !== 'all'}
              onClearFilters={() => setFilter('all')}
              emptyHint="Client emails, notes and time logged on this job will appear here."
            />
          )}
    </div>
  )
}

// ── Add time (s13 / s22) ─────────────────────────────────────────────

// Hours as a person would log them: more than nothing, no more than a day,
// in quarter hours (the chips' smallest step). One rule for the Add time
// form and the time entry dialog.
export function hoursProblem(v) {
  const n = Number(v)
  if (v === '' || v == null || !Number.isFinite(n) || n <= 0 || n > 24) return 'Enter between 0.25 and 24 hours'
  if (Math.abs(n * 4 - Math.round(n * 4)) > 1e-9) return 'Use quarter hours: .25, .5 or .75'
  return null
}

const HOURS = [['0.25', '0.25'], ['0.5', '0.5'], ['1', '1'], ['2', '2'], ['4', '4'], ['8', 'Full day']]

export function AddTimeTab({ d, job, kind, meta, after, say }) {
  const personF = fieldOf(meta, 'time', 'person')
  const actF = fieldOf(meta, 'time', 'activity_type')
  const [form, setForm] = useState({ entry_date: todayIso(), hours: '1' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [who, setWho] = useState('')
  const [editing, setEditing] = useState(null)
  // What was just saved, said in the card itself and marked in the list
  // below: a toast at the top of the page went unseen, and the new row
  // appearing further down did not say it was the one just added.
  const [justSaved, setJustSaved] = useState(null)
  const set = (k) => (v) => { setJustSaved(null); setForm((p) => ({ ...p, [k]: v })) }
  const save = async () => {
    setSaving(true); setError(null); setJustSaved(null)
    try {
      const r = await opsAPI.addChild(job.id, 'time', form)
      const label = (f, key) => f?.options?.find((o) => o.key === key)?.label || null
      const h = Number(form.hours)
      setJustSaved({
        id: r?.id || null,
        text: [`${fmtHours(h)} ${h === 1 ? 'hr' : 'hrs'} on ${fmtDay(form.entry_date)}`, label(actF, form.activity_type), label(personF, form.person)].filter(Boolean).join(' · ')
      })
      setForm({ entry_date: todayIso(), hours: '1', person: form.person })
      await after('Time saved')()
    } catch (e) { setError(errText(e)) } finally { setSaving(false) }
  }
  const showSaved = () => document.getElementById(`time-${justSaved?.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  // Hours as a person would log them: more than nothing, no more than a
  // day, in quarter hours (the chips' smallest step).
  const hoursBad = hoursProblem(form.hours)
  const time = d.time.filter((t) => !who || t.person === who)
  const total = time.reduce((s, t) => s + (Number(t.hours) || 0), 0)
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)
  const week = time.filter((t) => (t.date || '') >= weekAgo).reduce((s, t) => s + (Number(t.hours) || 0), 0)
  const byAct = {}
  for (const t of time) byAct[t.activity || 'Other'] = (byAct[t.activity || 'Other'] || 0) + (Number(t.hours) || 0)
  const top = Object.entries(byAct).sort((a, b) => b[1] - a[1])[0]

  return (
    <>
      <Card title="Add time" sub={`Log time against ${[job.number, job.address].filter(Boolean).join(' · ')}`}>
        <div className="form2">
          <Label text={fieldLabel(meta, 'time', 'person')}>
            {personF?.options?.some((o) => !isPlaceholder(o))
              ? <Chips value={form.person} onChange={set('person')} options={personF.options.filter((o) => !isPlaceholder(o)).map((o) => ({ value: o.key, label: o.label }))} />
              : <span className="muted">Add people to the Time entry "Person" dropdown in your CRM.</span>}
          </Label>
          <Label text="Date"><OpsDate value={form.entry_date} onChange={set('entry_date')} allowClear={false} ariaLabel="Date" /></Label>
          <Label text="Hours">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Chips value={form.hours} onChange={set('hours')} options={HOURS.map(([v, l]) => ({ value: v, label: l }))} />
              <input className="inp" type="number" inputMode="decimal" step="0.25" min="0.25" max="24" aria-label="Hours" aria-invalid={Boolean(hoursBad)}
                style={{ width: 90, ...(hoursBad ? { borderColor: '#C0504D' } : null) }} value={form.hours} onChange={(e) => set('hours')(e.target.value)} />
              <span className="muted" style={{ fontSize: 12.5, color: hoursBad ? '#8C1D13' : undefined }}>{hoursBad || 'or type any amount, e.g. 9 or 1.75'}</span>
            </div>
          </Label>
          <Label text={fieldLabel(meta, 'time', 'activity_type')}>
            {actF?.options?.length
              ? <Chips value={form.activity_type} onChange={set('activity_type')} options={actF.options.map((o) => ({ value: o.key, label: o.label }))} />
              : <span className="muted">No activities set up yet.</span>}
          </Label>
          <Label text={fieldLabel(meta, 'time', 'entry_description')} span><input className="inp" value={form.entry_description || ''} onChange={(e) => set('entry_description')(e.target.value)} placeholder="e.g. Rebooked appliances after the client moved 1st fix" /></Label>
        </div>
        {error && <div className="err">{error}</div>}
        {justSaved && (
          <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: '#E3F3E8', border: '1px solid #B9DFC6', color: '#146B33', borderRadius: 10, padding: '10px 12px', fontSize: 13.5 }}>
            <span aria-hidden style={{ fontWeight: 700 }}>✓</span>
            <span><b>Time saved</b> — {justSaved.text}. It is in Time logged below, marked green.</span>
            {justSaved.id && <button type="button" className="ib" onClick={showSaved}>Show it</button>}
          </div>
        )}
        <div><button className="btn p" disabled={saving || Boolean(hoursBad)} onClick={save}>{saving ? 'Saving…' : justSaved ? 'Save more time' : 'Save time'}</button></div>
      </Card>

      <Card title={`Time logged on this ${kind}`} sub={`Every time entry for this ${kind}, newest first.${kind === 'remedial' ? ' Counts towards the cost of the remedial.' : ''}`}>
        <Chips value={who} onChange={setWho} options={[{ value: '', label: 'Everyone' }, ...[...new Set(d.time.map((t) => t.person).filter(Boolean))].map((p) => ({ value: p, label: personName(meta, p) }))]} />
        <div className="kpis" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }}>
          <div className="k"><span className="lbl">Total logged</span><b>{fmtHours(total)} hrs</b></div>
          <div className="k"><span className="lbl">This week</span><b>{fmtHours(week)} hrs</b></div>
          <div className="k"><span className="lbl">Biggest activity</span><b style={{ fontSize: 16 }}>{top ? `${top[0]} · ${fmtHours(top[1])}` : '–'}</b></div>
          <div className="k"><span className="lbl">Entries</span><b>{time.length}</b></div>
        </div>
        <div className="row rh" style={{ gridTemplateColumns: COLS_TIME }}><span>Date</span><span>Who</span><span>Activity</span><span>Hours</span><span>Notes</span><span /></div>
        {time.length === 0 ? <Empty>No time logged yet.</Empty> : time.map((t) => (
          <div key={t.id} id={`time-${t.id}`} className="row"
            style={{ gridTemplateColumns: COLS_TIME, ...(justSaved?.id === t.id ? { background: '#E3F3E8', boxShadow: '-10px 0 0 #E3F3E8, 10px 0 0 #E3F3E8', borderRadius: 2 } : null) }}>
            <span>{fmtDay(t.date)}</span><span>{t.person ? personName(meta, t.person) : '–'}</span><span>{t.activity || '–'}</span><span>{fmtHours(t.hours)}</span>
            <span>{t.facts.entry_description || ''}</span>
            <span className="acts"><button className="del ed" onClick={() => setEditing(t)}>Edit</button><button className="del" aria-label="Delete this time entry" onClick={() => askDelete(t, 'this time entry', after, say)}>Delete</button></span>
          </div>
        ))}
        {time.length > 0 && <div className="row" style={{ gridTemplateColumns: COLS_TIME, fontWeight: 700, borderTop: '2px solid #D5D9E0' }}><span>Total</span><span /><span /><span>{fmtHours(total)}</span><span /><span /></div>}
      </Card>
      <ChildDialog open={Boolean(editing)} kind="time" meta={meta} job={job} item={editing}
        fields={['person', 'entry_date', 'hours', 'activity_type', 'entry_description']} title="Time entry"
        onClose={() => setEditing(null)} onDone={async (msg) => { setEditing(null); await after(msg)() }} say={say} />
    </>
  )
}
const COLS_TIME = '110px minmax(0,0.9fr) minmax(0,1.1fr) 60px minmax(0,1.6fr) 120px'

// ── Add / edit / remove one child record ─────────────────────────────

// Delete sits on the row beside Edit, as on the task rows — not inside the
// edit dialog, where it was a red link under the form.
function askDelete(item, what, after, say) {
  opsConfirm({
    title: `Delete ${what}?`, content: 'It is deleted in your CRM. This cannot be undone here.',
    okText: 'Delete', okButtonProps: { danger: true }, cancelText: 'Keep it',
    onOk: async () => { try { await opsAPI.deleteChild(item.id); await after(`${what[0].toUpperCase()}${what.slice(1)} deleted`)() } catch (e) { say(errText(e)) } }
  })
}

const PATHS = { order: 'orders', note: 'notes', time: 'time', task: 'tasks' }

function ChildDialog({ open, kind, meta, job, item, fields, title, onClose, onDone }) {
  const [values, setValues] = useState({})
  // Order lines: the supplier is a link to a company, not a field.
  const [suppliers, setSuppliers] = useState(null)
  const [supplierId, setSupplierId] = useState('')
  // Order lines: the owner is the CRM record's Owner (a user), not a field.
  const [ownerId, setOwnerId] = useState('')
  useEffect(() => { if (open) setValues(item ? Object.fromEntries(fields.map((k) => [k, item.facts?.[k] ?? ''])) : {}) }, [open, item, fields])
  const valuesNow = values
  useEffect(() => {
    if (!open || kind !== 'order') return
    setSupplierId(item?.supplierId || '')
    setOwnerId(item?.ownerId || '')
    // Companies already used as a supplier first, then every other company:
    // a company has no "supplier" type, so clients' companies are in the
    // list too — kept apart, under Other companies.
    if (!suppliers) {
      Promise.all([
        opsAPI.suppliers().then((r) => r?.suppliers || []).catch(() => []),
        businessesAPI.list({ limit: 100 }).then((r) => r?.businesses || []).catch(() => [])
      ]).then(([used, all]) => setSuppliers({ used, all }))
    }
  }, [open, kind, item, suppliers])
  return (
    <Dialog open={open} title={title} onClose={onClose} saveLabel={item ? 'Save' : 'Add'}
      canSave={fields.every((k) => !isLinkField(fieldOf(meta, kind, k)) || webLink(values[k]).ok) && !(kind === 'time' && hoursProblem(values.hours))}
      onSave={async () => {
        if (kind === 'time' && hoursProblem(valuesNow.hours)) throw new Error(hoursProblem(valuesNow.hours))
        const values = checkLinks(meta, kind, valuesNow)
        try {
          const newSupplier = kind === 'order' && supplierId && supplierId !== (item?.supplierId || '') ? supplierId : null
          const ownerChanged = kind === 'order' && ownerId !== (item?.ownerId || '')
          if (item) {
            const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => String(v ?? '') !== String(item.facts?.[k] ?? '')))
            if (Object.keys(changed).length || newSupplier || ownerChanged) {
              await opsAPI.updateChild(item.id, { props: changed, ...(newSupplier ? { supplierId: newSupplier } : {}), ...(ownerChanged ? { ownerId } : {}) })
            }
            onDone('Saved')
          } else {
            const props = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '' && v != null))
            await opsAPI.addChild(job.id, PATHS[kind], props, { ...(newSupplier ? { supplierId: newSupplier } : {}), ...(kind === 'order' && ownerId ? { ownerId } : {}) })
            onDone('Added')
          }
        } catch (e) { throw new Error(errText(e)) }
      }}>
      <div className="form2">
        {kind === 'time' && hoursProblem(values.hours) && <p className="err" style={{ gridColumn: '1 / -1', margin: 0 }}>{hoursProblem(values.hours)}</p>}
        {kind === 'order' && (
          <Label text="Supplier">
            <OpsSelect value={supplierId} onChange={setSupplierId} width="100%" ariaLabel="Supplier"
              options={supplierOptions(suppliers, item)} />
          </Label>
        )}
        {kind === 'order' && (
          <Label text="Owner">
            <OpsSelect value={ownerId} onChange={setOwnerId} width="100%" ariaLabel="Owner"
              options={ownerOptions(meta?.users, item)} />
          </Label>
        )}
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

export { showValue }
