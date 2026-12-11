import React, { useCallback, useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { useTabState } from '../../hooks/useTabState'
import { Tone, StageBar, Empty, fieldOf, showValue, fmtDM, fmtMoney, errText, moveJobStage, stageMovedText, personName } from './opsKit'
import { EditFactsDialog, LogRemedialDialog } from './OpsDialogs'
import { liveVisits } from './visitStatus'
import {
  OverviewTab, TasksTab, OrdersTab, ScheduleTab, MoneyTab, FilesTab, ActivityTab, AddTimeTab, FIELD_SETS
} from './JobTabs'

// s6–s13 · Project page, s15–s22 · Remedial page. One page for both: the
// two objects are the same shape (the client's model), with a few
// remedial-only fields.

const TABS = {
  // Same names as a remedial's (call, 10 Dec: Remedials' were clearer).
  project: [['overview', 'Overview'], ['tasks', 'Tasks'], ['orders', 'Parts & deliveries'], ['schedule', 'Schedule'], ['money', 'Cost & time'], ['files', 'Files & notes'], ['activity', 'Activity'], ['time', 'Add time']],
  remedial: [['overview', 'Overview'], ['tasks', 'Tasks'], ['orders', 'Parts & deliveries'], ['schedule', 'Schedule'], ['money', 'Cost & time'], ['files', 'Files & notes'], ['activity', 'Activity'], ['time', 'Add time']]
}

export default function JobPage({ id, kind: kindHint, meta, onBack, backLabel, onOpenJob, onOpenContact, onOpenDeal, onNavigate, onBook, onEditBooking, say }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)
  // THE TAB, REMEMBERED PER JOB. Plain state went back to Overview on every
  // refresh (Refresh, or reloading the page): you were on Files & notes and
  // came back to Overview. Kept with the hub's other remembered state, so it
  // survives a reload in this browser tab; a job not opened before starts
  // on Overview.
  const [tabs, setTabs] = useTabState('ops', 'jobTabs', {})
  const tab = tabs?.[id] || 'overview'
  const setTab = useCallback((t) => setTabs((p) => ({ ...(p || {}), [id]: t })), [id, setTabs])
  const [editing, setEditing] = useState(null)
  const [logging, setLogging] = useState(false)

  const load = useCallback(() => opsAPI.job(id).then((r) => { setD(r); setError(null) }).catch((e) => setError(errText(e))), [id])
  useEffect(() => { setD(null); load() }, [id, load])

  const kind = d?.job?.kind || kindHint || 'project'
  const job = d?.job
  const f = (k) => fieldOf(meta, kind, k)
  // A person's value is their sign-in email: shown as their name.
  const show = (k) => personName(meta, showValue(f(k), d?.facts?.[k], d?.labels?.[k]))

  const moveTo = async (stage, { complete = false, cautions } = {}) => {
    if (!job || stage.key === job.stage?.key) return
    // The stage bar's Closed, like Mark complete: say if no visit was booked.
    const noVisit = kind === 'remedial' && !liveVisits(d?.appointments).length ? ['No visit was booked.'] : []
    try {
      const r = await moveJobStage(job, stage, { complete, cautions: cautions || noVisit })
      if (!r) return
      say(stageMovedText(job, stage, r), r.warnings?.length ? 'error' : 'done')
      await load()
    } catch (e) { say(errText(e)) }
  }
  const saveFacts = (props) => opsAPI.updateJob(job.id, props)
  const after = (msg) => async (r) => {
    const moved = r?.advanced ? `${job.number} moved to ${r.advanced.stage.label}` : ''
    if (msg || moved) say([msg, moved].filter(Boolean).join(' · '), 'done')
    await load()
  }

  if (error && !d) return <><Crumb kind={kind} label={backLabel} onBack={onBack} /><div className="err">{error}</div></>
  if (!d) return <><Crumb kind={kind} label={backLabel} onBack={onBack} /><Empty>Loading…</Empty></>

  const openRems = (d.remedials || []).filter((r) => !r.closed).length
  const badges = [
    // The stage, in the prototype's green (s6–s22); grey once closed.
    job.stage && { tone: 'gr', text: job.stage.label, style: job.closed ? null : { background: '#E2EFE8', color: '#24543F' } },
    kind === 'project' && d.deliveries.total > 0 && (d.deliveries.waiting + d.deliveries.toOrder > 0
      ? { tone: 'bad', text: `${d.deliveries.waiting + d.deliveries.toOrder} deliver${d.deliveries.waiting + d.deliveries.toOrder === 1 ? 'y' : 'ies'} not confirmed` }
      : { tone: 'ok', text: 'Deliveries confirmed' }),
    kind === 'project' && (() => { const p = d.payments?.find((x) => x.key === 'order_invoice'); return p && p.state !== 'none' ? { tone: p.state === 'paid' ? 'ok' : 'bad', text: `Order invoice ${p.state === 'paid' ? 'paid' : 'unpaid'}` } : null })(),
    kind === 'project' && openRems > 0 && { tone: 'wa', text: `${openRems} open remedial${openRems === 1 ? '' : 's'}` },
    kind === 'remedial' && job.attention.find((a) => a.type === 'update') && { tone: 'bad', text: job.attention.find((a) => a.type === 'update').deadlineLabel === 'Today' ? 'Client update due today' : 'Client update due' },
    kind === 'remedial' && job.costBorneBy && { tone: 'gr', text: `Cost to ${job.costBorneBy.toLowerCase()}` }
  ].filter(Boolean)

  const strip = kind === 'project'
    ? [['Project manager', show('project_manager')], ['Lead designer', show('lead_designer')], ['Technical designer', show('technical_designer')], ['Workshop', show('workshop')], ['Install team', show('install_team')],
      ['1st fix', firstFix(d.appointments)], ['Job value', d.facts.job_value != null ? fmtMoney(d.facts.job_value) : '–']]
    : [['Assigned to', show('person_in_charge')], ['Reason', show('reason')], ['Assigned fitter', show('assigned_fitter')], ['Visit', nextVisit(d.appointments) || 'Not booked'],
      ['Project', d.project ? <button className="link" onClick={() => onOpenJob({ id: d.project.id, kind: 'project' })}>{d.project.number}</button> : '–']]

  const tabProps = { d, job, kind, meta, reload: load, after, say, onOpenJob, onOpenContact, onOpenDeal, onNavigate, onBook, onEditBooking, setTab, edit: setEditing, show }

  return (
    <>
      <Crumb kind={kind} label={backLabel} number={job.number} onBack={onBack} />
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="h1" style={{ margin: 0 }}>
          {[job.number, kind === 'remedial' ? job.address : (d.facts.site_address ? d.facts.site_address.split(/\n|,/)[0] : null), kind === 'remedial' ? job.name : job.postcode].filter(Boolean).join(' · ')}
        </h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {/* No Message client: nothing in the hub sends or opens messages in
              this version (James, 4 Dec) — the messaging is not ready. */}
          <button className="btn" onClick={() => setTab('time')}>Add time</button>
          {kind === 'project'
            ? <button className="btn" onClick={() => setLogging(true)}>Log remedial</button>
            : (
              <>
                <button className="btn" onClick={() => {
                  const last = d.stages[d.stages.length - 1]
                  // Said in the confirm, not blocking: no visit was ever booked.
                  if (last) moveTo(last, { complete: true, cautions: liveVisits(d.appointments).length ? [] : ['No visit was booked.'] })
                }} disabled={job.closed}>Mark complete</button>
                <button className="btn p" onClick={() => onBook?.({ ...job, client: d.people.contacts[0] || null }, 'Fitter visit')}>Book visit</button>
              </>
            )}
          <button className="btn" onClick={() => setEditing({ title: 'Edit details', fields: FIELD_SETS[kind].strip, company: true })}>Edit</button>
        </div>
      </header>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {badges.map((b, i) => (b.style ? <span key={i} className={b.tone} style={b.style}>{b.text}</span> : <Tone key={i} tone={b.tone}>{b.text}</Tone>))}
      </div>

      <div className="card">
        <div className="facts" style={kind === 'remedial' ? { gridTemplateColumns: 'repeat(5,minmax(0,1fr))' } : undefined}>
          {strip.map(([label, value]) => (
            <div key={label}><p className="lbl">{label}</p><p className="val">{value}</p></div>
          ))}
        </div>
      </div>

      <StageBar stages={d.stages} current={job.stage?.key} onPick={moveTo} />

      <nav className="tabs" role="tablist">
        {TABS[kind].map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={`tb ${tab === key ? 'on' : ''}`} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>

      {tab === 'overview' && <OverviewTab {...tabProps} onLogRemedial={() => setLogging(true)} />}
      {tab === 'tasks' && <TasksTab {...tabProps} />}
      {tab === 'orders' && <OrdersTab {...tabProps} />}
      {tab === 'schedule' && <ScheduleTab {...tabProps} />}
      {tab === 'money' && <MoneyTab {...tabProps} />}
      {tab === 'files' && <FilesTab {...tabProps} />}
      {tab === 'activity' && <ActivityTab {...tabProps} />}
      {tab === 'time' && <AddTimeTab {...tabProps} />}

      <EditFactsDialog open={Boolean(editing)} meta={meta} kind={kind} facts={d.facts} fields={editing?.fields || []} title={editing?.title}
        company={editing?.company ? (d.people.companies?.[0] || null) : undefined} onCompany={(id) => opsAPI.setCompany(job.id, id)}
        onClose={() => setEditing(null)} onSave={saveFacts}
        onSaved={async () => { setEditing(null); say('Saved to your CRM', 'done'); await load() }} />
      {kind === 'project' && (
        <LogRemedialDialog open={logging} meta={meta} projectId={job.id} onClose={() => setLogging(false)}
          onCreated={(r) => {
            setLogging(false)
            say(r.warnings?.length ? `${r.number} logged. ${r.warnings.join(' ')}` : `${r.number} logged`, r.warnings?.length ? 'error' : 'done')
            onOpenJob({ id: r.id, kind: 'remedial' })
          }} />
      )}
    </>
  )
}

// The way back, named after where the job was opened from ("Install
// schedule › J000007"), so it reads as the way back to it.
function Crumb({ kind, label, number, onBack }) {
  return (
    <p className="crumb" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      {/* A plain back arrow first: the crumb alone did not read as a way
          back. Same target as the crumb. */}
      <button
        type="button"
        aria-label={`Back to ${label || (kind === 'remedial' ? 'Remedials' : 'Projects')}`}
        title="Back"
        onClick={onBack}
        style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30,
          borderRadius: 8, border: '1px solid #E3E5EA', background: '#FFFFFF', color: '#1F2937',
          cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: 0
        }}
      >←</button>
      <button className="link" style={{ fontWeight: 400 }} onClick={onBack}>{label || (kind === 'remedial' ? 'Remedials' : 'Projects')}{number && <> › {number}</>}</button>
    </p>
  )
}

function firstFix(appts) {
  // Cancelled ones are not visits (ticket, 9 Dec).
  const a = liveVisits(appts).find((x) => /1st\s*fix|first\s*fix/i.test(x.title || ''))
  return a ? fmtDM(a.startsAt) : '–'
}

function nextVisit(appts) {
  const now = Date.now() - 12 * 3600e3
  const a = liveVisits(appts).find((x) => new Date(x.startsAt).getTime() >= now)
  return a ? `${fmtDM(a.startsAt)}${a.who ? ` · ${a.who}` : ''}` : null
}
