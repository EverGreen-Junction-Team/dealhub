import React, { useEffect, useMemo, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { Card, Chips, Tone, Empty, Payments, fmtDM, datesIn, errText, OpsSelect, filterChoices, personName, ViewSwitch } from './opsKit'
import { NewProjectDialog, LogRemedialDialog } from './OpsDialogs'
import BoardPage from './BoardPage'
import JobSheetsPrint from './JobSheets'
import { GROUPINGS, groupRemedials, countBy, remedialBadge } from './remedialGroups'

// s5 · Projects list, s14 · Remedials list.


function downloadCsv(name, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const csv = rows.map((r) => r.map(esc).join(',')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export default function JobListPage({ kind, meta, onOpenJob, say }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  // Which jobs: mine, all live, or closed — closed jobs are still there to
  // open, check, or move back to an earlier stage.
  const [show, setShow] = useState('all')
  const mine = show === 'mine'
  const closedView = show === 'closed'
  const [view, setView] = useState('list')
  const [filters, setFilters] = useState({})
  // Remedials (prototype s14): search, and how the list is grouped, inside
  // the list's own card; and the reasons card can count by workshop.
  const [search, setSearch] = useState('')
  const [groupBy, setGroupBy] = useState('postcode')
  const [byWorkshop, setByWorkshop] = useState(false)
  const [creating, setCreating] = useState(false)
  const [logging, setLogging] = useState(false)
  const [projects, setProjects] = useState(null)
  const [tick, setTick] = useState(0)
  const [printing, setPrinting] = useState(null)

  useEffect(() => {
    let live = true
    setError(null)
    opsAPI.jobs(kind).then((d) => { if (live) setData(d) }).catch((e) => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [kind, tick])
  useEffect(() => { setFilters({}); setShow('all'); setView('list'); setSearch(''); setGroupBy('postcode'); setByWorkshop(false) }, [kind])
  useEffect(() => {
    if (logging && !projects) opsAPI.jobs('project').then((d) => setProjects(d.jobs.filter((j) => !j.closed))).catch(() => setProjects([]))
  }, [logging, projects])

  const all = useMemo(() => data?.jobs || [], [data])
  const setF = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }))
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return all.filter((j) => (!mine || j.mine)
      && Object.entries(filters).every(([k, v]) => !v || (k === 'stage' ? j.stage?.key === v : j[k] === v))
      && (!q || [j.number, j.name, j.address, j.postcode, j.client?.name].some((x) => String(x || '').toLowerCase().includes(q))))
  }, [all, mine, filters, search])
  const live = rows.filter((j) => (closedView ? j.closed : !j.closed))
  const closedN = all.filter((j) => j.closed).length

  const VIEWS = [{ value: 'list', label: 'List' }, { value: 'board', label: 'Board by stage' }]
  // Export is an action, not a view: it never stays highlighted, so it says
  // what it did instead.
  const exportProjects = () => {
    downloadCsv('projects.csv', [
      ['Job', 'Address', 'Postcode', 'Client', 'Stage', 'PM', 'Workshop', '1st fix', 'Deliveries confirmed', 'Deliveries total', 'Deposit', 'Order invoice', 'Final invoice', 'Status'],
      ...rows.map((j) => [j.number, j.address, j.postcode, j.client?.name, j.stage?.label, j.pm, j.workshop, j.visits?.firstFix?.slice(0, 10), j.deliveries?.confirmed, j.deliveries?.total, ...(j.payments || []).map((p) => p.label || 'Not raised'), j.status])
    ])
    say?.(`Exported ${rows.length} project${rows.length === 1 ? '' : 's'} to projects.csv`, 'done')
  }
  const projectActions = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <button className="btn" onClick={exportProjects}>Export</button>
      <ViewSwitch options={VIEWS} value={view} onChange={setView} ariaLabel="Projects view" />
      <button className="btn p" onClick={() => setCreating(true)}>New project</button>
    </div>
  )

  if (view === 'board' && kind === 'project') {
    return (
      <>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{projectActions}</div>
        <BoardPage meta={meta} onOpenJob={onOpenJob} say={say} />
        <NewProjectDialog open={creating} meta={meta} onClose={() => setCreating(false)}
          onCreated={(r) => {
            setCreating(false)
            say(r.warnings?.length ? `${r.number} created. ${r.warnings.join(' ')}` : `${r.number} created`, r.warnings?.length ? 'error' : 'done')
            onOpenJob({ id: r.id, kind: 'project' })
          }} />
      </>
    )
  }

  const isProject = kind === 'project'
  const header = (
    <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
      <div>
        <p className="crumb">Operations hub</p>
        <h1 className="h1">{isProject ? 'Projects' : 'Remedials'}</h1>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {printing && <JobSheetsPrint ids={printing} meta={meta} onDone={(msg, failed) => { setPrinting(null); say(msg, failed ? 'error' : 'done') }} />}
        {isProject ? projectActions : (
          <>
            <button className="btn" disabled={Boolean(printing) || !live.length || closedView} onClick={() => setPrinting(live.map((j) => j.id))}
              title={`One A4 sheet for each of the ${live.length} open remedial${live.length === 1 ? '' : 's'} shown`}>{printing ? 'Preparing sheets…' : 'Print job sheets'}</button>
            <button className="btn p" onClick={() => setLogging(true)}>Log remedial</button>
          </>
        )}
      </div>
    </header>
  )

  const mineN = all.filter((j) => j.mine && !j.closed).length
  const filtersBar = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <Chips value={show} onChange={setShow} options={[
        { value: 'mine', label: isProject ? 'My projects' : 'My remedials', n: mineN },
        { value: 'all', label: 'All', n: all.filter((j) => !j.closed).length },
        { value: 'closed', label: 'Closed', n: closedN }
      ]} />
      <span style={{ flex: 1 }} />
    </div>
  )

  // The projects list's own toolbar, inside its card as in the prototype (s5).
  const projectTools = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <input className="inp" type="search" placeholder="Search job no., address or client" value={search}
        onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280, flex: '0 1 320px' }} aria-label="Search projects" />
      <OpsSelect prefix="Stage" value={filters.stage || ''} onChange={setF('stage')} width={180}
        options={[{ value: '', label: 'All' }, ...(data?.stages || []).map((s) => ({ value: s.key, label: s.label }))]} />
      {[['pm', 'PM', 'project_manager', true], ['leadDesigner', 'Lead designer', 'lead_designer', true], ['workshop', 'Workshop', 'workshop', false], ['installTeam', 'Install team', 'install_team', false]].map(([k, label, field, people]) => (
        <OpsSelect key={k} prefix={label} value={filters[k] || ''} onChange={setF(k)}
          options={[{ value: '', label: 'All' }, ...filterChoices({ meta, kind: 'project', field, values: all.map((j) => j[k]), people }).map((v) => ({ value: v, label: personName(meta, v) }))]} />
      ))}
    </div>
  )

  // The remedials list's own toolbar, inside its card as in the prototype.
  const remedialTools = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <input className="inp" type="search" placeholder="Search ref, job no. or address" value={search}
        onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 260, flex: '0 1 320px' }} aria-label="Search remedials" />
      <OpsSelect prefix="Reason" value={filters.reason || ''} onChange={setF('reason')}
        options={[{ value: '', label: 'All' }, ...filterChoices({ meta, kind: 'remedial', field: 'reason', values: all.map((j) => j.reason) }).map((v) => ({ value: v, label: v }))]} />
      <OpsSelect prefix="Assigned fitter" value={filters.fitter || ''} onChange={setF('fitter')} width={190}
        options={[{ value: '', label: 'All' }, ...filterChoices({ meta, kind: 'remedial', field: 'assigned_fitter', values: all.map((j) => j.fitter), people: true }).map((v) => ({ value: v, label: personName(meta, v) }))]} />
      <OpsSelect prefix="Group by" value={groupBy} onChange={(v) => setGroupBy(v || 'postcode')} width={190}
        options={GROUPINGS.map((g) => ({ value: g.value, label: g.label }))} />
    </div>
  )

  return (
    <>
      {header}
      {error && <div className="err">{error}</div>}
      {filtersBar}
      {!data ? <Empty>Loading…</Empty> : isProject ? (
        <Card>
          {projectTools}
          <div className="scroll">
            <div style={{ minWidth: 1100 }}>
              <div className="row rh" style={{ gridTemplateColumns: COLS_P }}>
                <span>Job</span><span>Client</span><span>Stage</span><span>Workshop</span><span>1st fix</span><span>Deliveries</span><span>Payments</span><span>Status</span>
              </div>
              {live.length === 0 && <Empty>{!all.length ? 'No projects yet — make the first with New project.'
                : mine && !mineN ? 'No project names you yet. "My projects" are the ones where you are the project manager, lead designer or technical designer — set those on each project (Edit), from the options your CRM\'s dropdowns offer.'
                : closedView ? (closedN ? 'No closed projects match these filters.' : 'No closed projects yet.') : 'No live projects match these filters.'}</Empty>}
              {[...live].sort((a, b) => String(a.visits?.firstFix || '9999').localeCompare(String(b.visits?.firstFix || '9999'))).map((j) => (
                <div key={j.id} className="row" style={{ gridTemplateColumns: COLS_P }}>
                  <span><button className="link" style={{ fontWeight: 400 }} onClick={() => onOpenJob({ id: j.id, kind: 'project' })}><strong>{j.number}</strong>{[j.address, j.postcode].filter(Boolean).length ? ` · ${[j.address, j.postcode].filter(Boolean).join(' · ')}` : ''}</button></span>
                  <span>{j.client?.name || '–'}</span>
                  <span>{j.stage ? <StageChip stage={j.stage} closed={j.closed} /> : '–'}</span>
                  <span>{j.workshop || '–'}</span>
                  <span>{j.visits?.firstFix ? fmtDM(j.visits.firstFix) : '–'}</span>
                  <span>{deliveriesText(j.deliveries)}</span>
                  <Payments payments={j.payments} />
                  <Tone tone={j.statusTone}>{datesIn(j.status)}</Tone>
                </div>
              ))}
            </div>
          </div>
          <p className="sub">Showing {live.length} of {closedView ? `${closedN} closed — open one to check it or move it back to an earlier stage` : `${all.filter((j) => !j.closed).length} live`} · sorted by 1st fix date · Payments: green paid, amber raised and unpaid, grey not raised</p>
        </Card>
      ) : (
        <div className="g12">
          <Card style={{ gridColumn: 'span 8' }}>
            {remedialTools}
            <div className="scroll">
              <div style={{ minWidth: 760 }}>
                <div className="row rh" style={{ gridTemplateColumns: COLS_R }}><span>Ref</span><span>Issue</span><span>Reason</span><span>Assigned to</span><span>Visit</span><span>Status</span></div>
                {live.length === 0 && <Empty>{!all.length ? 'No remedials yet.' : closedView ? (closedN ? 'No closed remedials match these filters.' : 'No closed remedials yet.') : 'No open remedials match these filters.'}</Empty>}
                {groupRemedials(live, groupBy).map(([name, list]) => (
                  <React.Fragment key={name || 'all'}>
                    {name != null && <div className="grp">{name} · {list.length}{closedView ? ' closed' : ' open'}</div>}
                    {list.map((j) => (
                      <div key={j.id} className="row" style={{ gridTemplateColumns: COLS_R }}>
                        <button className="link" onClick={() => onOpenJob({ id: j.id, kind: 'remedial' })}>{j.number}</button>
                        <span>{j.name || '–'}</span>
                        <span>{j.reason || '–'}</span>
                        <span>{j.assignedTo ? personName(meta, j.assignedTo) : '–'}</span>
                        <span>{j.visits?.next ? fmtDM(j.visits.next.startsAt) : '–'}</span>
                        {(() => { const b = remedialBadge({ stageKey: j.stage?.key, stageLabel: j.stage?.label, daysOpen: j.daysOpen, late: j.statusTone === 'bad', visit: j.visits?.next?.startsAt }); return <Tone tone={b.tone}>{b.text}</Tone> })()}
                      </div>
                    ))}
                  </React.Fragment>
                ))}
              </div>
            </div>
            <p className="sub">Showing {live.length} of {closedView ? `${closedN} closed — open one to check it or move it back` : `${all.filter((j) => !j.closed).length} open`}{GROUPINGS.find((g) => g.value === groupBy)?.note || ''}</p>
          </Card>
          <Card title="Where issues come from" sub={`Last 90 days · ${byWorkshop ? 'by workshop' : 'furniture and other remedials together'}`} style={{ gridColumn: 'span 4' }}
            actions={<button className="ib" aria-pressed={byWorkshop} onClick={() => setByWorkshop((b) => !b)}>{byWorkshop ? 'By reason' : 'By workshop'}</button>}>
            {(() => {
              const counts = byWorkshop ? countBy(all, (j) => j.workshop || 'No workshop set') : (data.reasons || []).map((r) => ({ name: r.reason, n: r.n }))
              if (!counts.length) return <Empty>No remedials in the last 90 days.</Empty>
              // The prototype's plain rows (s14): each reason and its count.
              return <div>{counts.map((r) => (
                <div key={r.name} className="kv"><span>{r.name}</span><span>{r.n}</span></div>
              ))}</div>
            })()}
          </Card>
        </div>
      )}

      <NewProjectDialog open={creating} meta={meta} onClose={() => setCreating(false)}
        onCreated={(r) => {
          setCreating(false)
          say(r.warnings?.length ? `${r.number} created. ${r.warnings.join(' ')}` : `${r.number} created`, r.warnings?.length ? 'error' : 'done')
          setTick((t) => t + 1)
          onOpenJob({ id: r.id, kind: 'project' })
        }} />
      <LogRemedialDialog open={logging} meta={meta} projects={projects} onClose={() => setLogging(false)}
        onCreated={(r) => {
          setLogging(false)
          say(r.warnings?.length ? `${r.number} logged. ${r.warnings.join(' ')}` : `${r.number} logged`, r.warnings?.length ? 'error' : 'done')
          setTick((t) => t + 1)
          onOpenJob({ id: r.id, kind: 'remedial' })
        }} />
    </>
  )
}

const COLS_P = 'minmax(220px,1.6fr) minmax(0,1fr) minmax(0,1fr) minmax(0,0.9fr) 80px 120px 150px minmax(0,1.2fr)'
const COLS_R = '140px minmax(0,1.4fr) minmax(0,1fr) minmax(0,0.9fr) 80px 130px'

function deliveriesText(d) {
  if (!d || d.total === 0) return '–'
  if (d.confirmed === d.total) return 'All confirmed'
  return `${d.confirmed} of ${d.total} confirmed`
}


// A project's stage in the list: the prototype's green chip (s5), the same
// for every live stage; a closed one is plain grey.
function StageChip({ stage, closed }) {
  return closed
    ? <span className="gr">{stage.label}</span>
    : <span className="gr" style={{ background: '#E2EFE8', color: '#24543F' }}>{stage.label}</span>
}
