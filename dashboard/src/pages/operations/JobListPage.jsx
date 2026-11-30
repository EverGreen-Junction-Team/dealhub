import React, { useEffect, useMemo, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { Card, Chips, Tone, Empty, Payments, fmtDM, loggedText, datesIn, errText } from './opsKit'
import { NewProjectDialog, LogRemedialDialog } from './OpsDialogs'
import BoardPage from './BoardPage'

// s5 · Projects list, s14 · Remedials list.

const uniq = (list) => [...new Set(list.filter(Boolean))].sort()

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
  const [mine, setMine] = useState(false)
  const [view, setView] = useState('list')
  const [filters, setFilters] = useState({})
  const [creating, setCreating] = useState(false)
  const [logging, setLogging] = useState(false)
  const [projects, setProjects] = useState(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    setError(null)
    opsAPI.jobs(kind).then((d) => { if (live) setData(d) }).catch((e) => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [kind, tick])
  useEffect(() => { setFilters({}); setMine(false); setView('list') }, [kind])
  useEffect(() => {
    if (logging && !projects) opsAPI.jobs('project').then((d) => setProjects(d.jobs.filter((j) => !j.closed))).catch(() => setProjects([]))
  }, [logging, projects])

  const all = useMemo(() => data?.jobs || [], [data])
  const setF = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }))
  const rows = useMemo(() => all.filter((j) => (!mine || j.mine) && Object.entries(filters).every(([k, v]) => !v || (k === 'stage' ? j.stage?.key === v : j[k] === v))), [all, mine, filters])
  const live = rows.filter((j) => !j.closed)

  if (view === 'board' && kind === 'project') {
    return (
      <>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Chips value="board" onChange={setView} options={[{ value: 'list', label: 'List' }, { value: 'board', label: 'Board by stage' }]} />
        </div>
        <BoardPage onOpenJob={onOpenJob} />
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
        {isProject ? (
          <>
            <button className="btn" onClick={() => downloadCsv('projects.csv', [
              ['Job', 'Address', 'Postcode', 'Client', 'Stage', 'PM', 'Workshop', '1st fix', 'Deliveries confirmed', 'Deliveries total', 'Deposit', 'Order invoice', 'Final invoice', 'Status'],
              ...rows.map((j) => [j.number, j.address, j.postcode, j.client?.name, j.stage?.label, j.pm, j.workshop, j.visits?.firstFix?.slice(0, 10), j.deliveries?.confirmed, j.deliveries?.total, ...(j.payments || []).map((p) => p.label || 'Not raised'), j.status])
            ])}>Export</button>
            <Chips value="list" onChange={setView} options={[{ value: 'list', label: 'List' }, { value: 'board', label: 'Board by stage' }]} />
            <button className="btn p" onClick={() => setCreating(true)}>New project</button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => window.print()}>Print job sheets</button>
            <button className="btn p" onClick={() => setLogging(true)}>Log remedial</button>
          </>
        )}
      </div>
    </header>
  )

  const mineN = all.filter((j) => j.mine && !j.closed).length
  const filtersBar = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <Chips value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[
        { value: 'mine', label: isProject ? 'My projects' : 'Mine', n: mineN },
        { value: 'all', label: 'All', n: all.filter((j) => !j.closed).length }
      ]} />
      <span style={{ flex: 1 }} />
      {isProject ? (
        <>
          <select className="sel" value={filters.stage || ''} onChange={setF('stage')}>
            <option value="">Stage: any</option>
            {(data?.stages || []).map((s) => <option key={s.key} value={s.key}>Stage: {s.label}</option>)}
          </select>
          {[['pm', 'PM'], ['leadDesigner', 'Lead designer'], ['workshop', 'Workshop'], ['installTeam', 'Install team']].map(([k, label]) => (
            <select key={k} className="sel" value={filters[k] || ''} onChange={setF(k)}>
              <option value="">{label}: any</option>
              {uniq(all.map((j) => j[k])).map((v) => <option key={v} value={v}>{label}: {v}</option>)}
            </select>
          ))}
        </>
      ) : (
        <>
          <select className="sel" value={filters.reason || ''} onChange={setF('reason')}>
            <option value="">Reason: any</option>
            {uniq(all.map((j) => j.reason)).map((v) => <option key={v} value={v}>Reason: {v}</option>)}
          </select>
          <select className="sel" value={filters.fitter || ''} onChange={setF('fitter')}>
            <option value="">Assigned fitter: any</option>
            {uniq(all.map((j) => j.fitter)).map((v) => <option key={v} value={v}>Assigned fitter: {v}</option>)}
          </select>
        </>
      )}
    </div>
  )

  return (
    <>
      {header}
      {error && <div className="err">{error}</div>}
      {filtersBar}
      {!data ? <Empty>Loading…</Empty> : isProject ? (
        <Card>
          <div className="scroll">
            <div style={{ minWidth: 1100 }}>
              <div className="row rh" style={{ gridTemplateColumns: COLS_P }}>
                <span>Job</span><span>Client</span><span>Stage</span><span>Workshop</span><span>1st fix</span><span>Deliveries</span><span>Payments</span><span>Status</span>
              </div>
              {live.length === 0 && <Empty>{!all.length ? 'No projects yet — make the first with New project.'
                : mine && !mineN ? 'No project names you yet. "My projects" are the ones where you are the project manager, lead designer or technical designer — set those on each project (Edit), from the options your CRM\'s dropdowns offer.'
                : 'No live projects match these filters.'}</Empty>}
              {[...live].sort((a, b) => String(a.visits?.firstFix || '9999').localeCompare(String(b.visits?.firstFix || '9999'))).map((j) => (
                <div key={j.id} className="row" style={{ gridTemplateColumns: COLS_P }}>
                  <span><button className="link" onClick={() => onOpenJob({ id: j.id, kind: 'project' })}>{j.number}</button><span className="muted"> · {[j.address, j.postcode].filter(Boolean).join(' · ') || '–'}</span></span>
                  <span>{j.client?.name || '–'}</span>
                  <span>{j.stage?.label || '–'}</span>
                  <span>{j.workshop || '–'}</span>
                  <span>{j.visits?.firstFix ? fmtDM(j.visits.firstFix) : '–'}</span>
                  <span>{deliveriesText(j.deliveries)}</span>
                  <Payments payments={j.payments} />
                  <Tone tone={j.statusTone}>{datesIn(j.status)}</Tone>
                </div>
              ))}
            </div>
          </div>
          <p className="sub">Showing {live.length} of {all.filter((j) => !j.closed).length} live · sorted by 1st fix date · Payments: green paid, amber raised and unpaid, grey not raised</p>
        </Card>
      ) : (
        <div className="g12">
          <Card style={{ gridColumn: 'span 8' }}>
            <div className="scroll">
              <div style={{ minWidth: 760 }}>
                <div className="row rh" style={{ gridTemplateColumns: COLS_R }}><span>Ref</span><span>Issue</span><span>Reason</span><span>Assigned to</span><span>Visit</span><span>Status</span></div>
                {live.length === 0 && <Empty>{all.length ? 'No open remedials match these filters.' : 'No remedials yet.'}</Empty>}
                {groupByPostcode(live).map(([pc, list]) => (
                  <React.Fragment key={pc}>
                    <div className="grp">{pc} · {list.length} open</div>
                    {list.map((j) => (
                      <div key={j.id} className="row" style={{ gridTemplateColumns: COLS_R }}>
                        <button className="link" onClick={() => onOpenJob({ id: j.id, kind: 'remedial' })}>{j.number}</button>
                        <span>{j.name || '–'}</span>
                        <span>{j.reason || '–'}</span>
                        <span>{j.assignedTo || '–'}</span>
                        <span>{j.visits?.next ? fmtDM(j.visits.next.startsAt) : '–'}</span>
                        <Tone tone={/ready/i.test(j.stage?.key || '') ? 'wa' : j.statusTone === 'bad' ? 'bad' : 'gr'}>
                          {/reported/i.test(j.stage?.key || '') && j.daysOpen != null ? loggedText(j.daysOpen) : j.stage?.label || '–'}
                        </Tone>
                      </div>
                    ))}
                  </React.Fragment>
                ))}
              </div>
            </div>
            <p className="sub">Showing {live.length} of {all.filter((j) => !j.closed).length} open · grouped by postcode so one fitter can clear several in a trip</p>
          </Card>
          <Card title="Where issues come from" sub="Last 90 days · furniture and other remedials together" style={{ gridColumn: 'span 4' }}>
            {(data.reasons || []).length === 0 ? <Empty>No remedials in the last 90 days.</Empty> : (data.reasons || []).map((r) => {
              const max = Math.max(...data.reasons.map((x) => x.n))
              return (
                <div key={r.reason} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}><span>{r.reason}</span><b>{r.n}</b></div>
                  <div className="bar"><i style={{ width: `${(r.n / max) * 100}%` }} /></div>
                </div>
              )
            })}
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

const COLS_P = 'minmax(220px,1.6fr) 1fr 1fr 0.9fr 80px 120px 150px 1.2fr'
const COLS_R = '140px 1.4fr 1fr 0.9fr 80px 130px'

function deliveriesText(d) {
  if (!d || d.total === 0) return '–'
  if (d.confirmed === d.total) return 'All confirmed'
  return `${d.confirmed} of ${d.total} confirmed`
}

function groupByPostcode(list) {
  const m = new Map()
  for (const j of list) {
    const pc = (j.postcode || 'No postcode').trim().toUpperCase().split(/\s+/)[0]
    if (!m.has(pc)) m.set(pc, [])
    m.get(pc).push(j)
  }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
}
