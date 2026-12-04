import React, { useCallback, useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { useTabState } from '../../hooks/useTabState'
import { Tone, StageBar, Empty, fieldOf, showValue, fmtDM, fmtMoney, errText, opsConfirm } from './opsKit'
import { EditFactsDialog, LogRemedialDialog } from './OpsDialogs'
import {
  OverviewTab, TasksTab, OrdersTab, ScheduleTab, MoneyTab, FilesTab, ActivityTab, AddTimeTab, FIELD_SETS
} from './JobTabs'

// s6–s13 · Project page, s15–s22 · Remedial page. One page for both: the
// two objects are the same shape (the client's model), with a few
// remedial-only fields.

const TABS = {
  project: [['overview', 'Overview'], ['tasks', 'Tasks'], ['orders', 'Orders & deliveries'], ['schedule', 'Milestones'], ['money', 'Money & time'], ['files', 'Files & notes'], ['activity', 'Activity'], ['time', 'Add time']],
  remedial: [['overview', 'Overview'], ['tasks', 'Tasks'], ['orders', 'Parts & deliveries'], ['schedule', 'Schedule'], ['money', 'Cost & time'], ['files', 'Files & notes'], ['activity', 'Activity'], ['time', 'Add time']]
}

export default function JobPage({ id, kind: kindHint, meta, onBack, backLabel, onOpenJob, onOpenContact, onOpenDeal, onNavigate, onBook, say }) {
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
  const show = (k) => showValue(f(k), d?.facts?.[k], d?.labels?.[k])

  const moveTo = (stage, { complete = false } = {}) => {
    if (!job || stage.key === job.stage?.key) return
    opsConfirm({
      title: job.closed ? `Reopen ${job.number} at ${stage.label}?` : complete ? `Mark ${job.number} complete?` : `Move ${job.number} to ${stage.label}?`,
      content: job.closed
        ? `It leaves Closed and is live again in the lists, at ${stage.label}. This changes the stage in your CRM; any steps for that stage are added as tasks.`
        : complete
          ? `It moves to ${stage.label} in your CRM and leaves the open lists. You can reopen it from Remedials › Closed.`
          : 'This changes the stage in your CRM. Any steps for that stage are added as tasks.',
      okText: job.closed ? 'Reopen' : complete ? 'Mark complete' : 'Move', cancelText: 'Cancel',
      onOk: async () => {
        try {
          const r = await opsAPI.moveStage(job.id, stage.key)
          say(`${job.number} moved to ${stage.label}${r.stepsMade ? ` · ${r.stepsMade} steps added` : ''}${r.stepsClosed ? ` · ${r.stepsClosed} earlier step${r.stepsClosed === 1 ? '' : 's'} closed` : ''}${r.warnings?.length ? `. ${r.warnings.join(' ')}` : ''}`, r.warnings?.length ? 'error' : 'done')
          await load()
        } catch (e) { say(errText(e)) }
      }
    })
  }
  const saveFacts = (props) => opsAPI.updateJob(job.id, props)
  const after = (msg) => async (r) => {
    const moved = r?.advanced ? `${job.number} moved to ${r.advanced.stage.label}` : ''
    if (msg || moved) say([msg, moved].filter(Boolean).join(' · '), 'done')
    await load()
  }

  if (error && !d) return <><Crumb kind={kind} label={backLabel} onBack={onBack} /><div className="err">{error}</div></>
  if (!d) return <><Crumb kind={kind} label={backLabel} onBack={onBack} /><Empty>Loading…</Empty></>

  const client = d.people.contacts[0]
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

  const tabProps = { d, job, kind, meta, reload: load, after, say, onOpenJob, onOpenContact, onOpenDeal, onNavigate, onBook, setTab, edit: setEditing, show }

  return (
    <>
      <Crumb kind={kind} label={backLabel} number={job.number} onBack={onBack} />
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="h1" style={{ margin: 0 }}>
          {[job.number, kind === 'remedial' ? job.address : (d.facts.site_address ? d.facts.site_address.split(/\n|,/)[0] : null), kind === 'remedial' ? job.name : job.postcode].filter(Boolean).join(' · ')}
        </h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" disabled={!client} title={client ? `Open ${client.name}'s conversation` : 'No client contact is linked'} onClick={() => client && onOpenContact?.(client.id)}>Message client</button>
          <button className="btn" onClick={() => setTab('time')}>Add time</button>
          {kind === 'project'
            ? <button className="btn" onClick={() => setLogging(true)}>Log remedial</button>
            : (
              <>
                <button className="btn" onClick={() => {
                  const last = d.stages[d.stages.length - 1]
                  if (last) moveTo(last, { complete: true })
                }} disabled={job.closed}>Mark complete</button>
                <button className="btn p" onClick={() => onBook?.({ ...job, client: d.people.contacts[0] || null }, 'Fitter visit')}>Book visit</button>
              </>
            )}
          <button className="btn" onClick={() => setEditing({ title: 'Edit details', fields: FIELD_SETS[kind].strip })}>Edit</button>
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
  const a = (appts || []).find((x) => /1st\s*fix|first\s*fix/i.test(x.title || ''))
  return a ? fmtDM(a.startsAt) : '–'
}

function nextVisit(appts) {
  const now = Date.now() - 12 * 3600e3
  const a = (appts || []).find((x) => new Date(x.startsAt).getTime() >= now)
  return a ? `${fmtDM(a.startsAt)}${a.who ? ` · ${a.who}` : ''}` : null
}
