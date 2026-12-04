import React, { useEffect, useMemo, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { remedialBadge, remedialBoardBadge } from './remedialGroups'
import { Chips, StageBar, Tone, Empty, fmtDM, datesIn, errText, OpsSelect, filterChoices, personName, moveJobStage, stageMovedText } from './opsKit'

// s3 / s4 · Pipeline — every project (or remedial) by stage.


export default function BoardPage({ meta, onOpenJob, say = () => {} }) {
  const [kind, setKind] = useState('project')
  const [mine, setMine] = useState(false)
  const [pm, setPm] = useState('')
  const [workshop, setWorkshop] = useState('')
  const [data, setData] = useState({})
  const [error, setError] = useState(null)
  // DRAG A CARD TO ANOTHER COLUMN to move its stage. It asks first (the same
  // question as the job's own stage bar), writes it to the CRM, then reloads
  // the board — so a card only sits in its new column once GHL has it.
  const [dragId, setDragId] = useState(null)
  const [overKey, setOverKey] = useState(null)
  const [movingId, setMovingId] = useState(null)

  const loadKind = (k) => opsAPI.jobs(k).then((d) => setData((prev) => ({ ...prev, [k]: d })))
  useEffect(() => {
    let live = true
    setError(null)
    for (const k of ['project', 'remedial']) {
      opsAPI.jobs(k).then((d) => { if (live) setData((prev) => ({ ...prev, [k]: d })) }).catch((e) => { if (live) setError(errText(e)) })
    }
    return () => { live = false }
  }, [])

  const dropOn = async (stage) => {
    const j = (data[kind]?.jobs || []).find((x) => x.id === dragId)
    setDragId(null); setOverKey(null)
    if (!j || j.stage?.key === stage.key) return
    setMovingId(j.id)
    try {
      const r = await moveJobStage(j, stage)
      if (r) {
        say(stageMovedText(j, stage, r), r.warnings?.length ? 'error' : 'done')
        await loadKind(kind)
      }
    } catch (e) { say(errText(e)) } finally { setMovingId(null) }
  }

  const d = data[kind]
  const jobs = useMemo(() => (d?.jobs || []).filter((j) =>
    (!mine || j.mine) && (!pm || j.pm === pm) && (!workshop || j.workshop === workshop)), [d, mine, pm, workshop])
  const counts = useMemo(() => Object.fromEntries((d?.stages || []).map((s) => [s.key, jobs.filter((j) => j.stage?.key === s.key).length])), [d, jobs])
  const live = jobs.filter((j) => !j.closed)

  return (
    <>
      <header>
        <p className="crumb">Operations hub</p>
        <h1 className="h1">Pipeline</h1>
      </header>
      {error && <div className="err">{error}</div>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Chips value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'mine', label: 'My jobs' }, { value: 'all', label: 'All jobs' }]} />
        <span style={{ width: 1, height: 28, background: '#D5D9E0' }} />
        <Chips value={kind} onChange={setKind} options={[
          { value: 'project', label: 'Projects', n: data.project ? data.project.jobs.filter((j) => !j.closed).length : null },
          { value: 'remedial', label: 'Remedials', n: data.remedial ? data.remedial.jobs.filter((j) => !j.closed).length : null }
        ]} />
        <span style={{ flex: 1 }} />
        <OpsSelect prefix="PM" value={pm} onChange={setPm}
          options={[{ value: '', label: 'All' }, ...filterChoices({ meta, kind, field: 'project_manager', values: (d?.jobs || []).map((j) => j.pm), people: true }).map((v) => ({ value: v, label: personName(meta, v) }))]} />
        <OpsSelect prefix="Workshop" value={workshop} onChange={setWorkshop}
          options={[{ value: '', label: 'All' }, ...filterChoices({ meta, kind, field: 'workshop', values: (d?.jobs || []).map((j) => j.workshop) }).map((v) => ({ value: v, label: v }))]} />
      </div>

      {!d ? <Empty>Loading…</Empty> : (
        <>
          <StageBar stages={d.stages} counts={counts} />
          <div className="kb">
            {d.stages.map((s) => {
              const col = jobs.filter((j) => j.stage?.key === s.key)
              const closed = /closed/i.test(`${s.key} ${s.label}`)
              const dragged = dragId && jobs.find((j) => j.id === dragId)
              const canDrop = Boolean(dragged) && dragged.stage?.key !== s.key
              return (
                <div key={s.key} className={`kc${canDrop && overKey === s.key ? ' over' : ''}${canDrop ? ' target' : ''}`}
                  onDragOver={(e) => { if (!canDrop) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (overKey !== s.key) setOverKey(s.key) }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOverKey((k) => (k === s.key ? null : k)) }}
                  onDrop={(e) => { e.preventDefault(); if (canDrop) dropOn(s) }}>
                  <h3>{s.label} · {col.length}</h3>
                  {/* Closed jobs are cards too, so one closed by mistake can be
                      opened and moved back. The first few; the rest are
                      under Projects / Remedials › Closed. */}
                  {(closed ? col.slice(0, CLOSED_SHOWN) : col).map((j) => (
                    <JobCard key={j.id} j={j} meta={meta} onOpen={() => onOpenJob({ id: j.id, kind: j.kind })}
                      moving={movingId === j.id} dragging={dragId === j.id}
                      onDragStart={() => setDragId(j.id)} onDragEnd={() => { setDragId(null); setOverKey(null) }} />
                  ))}
                  {closed && col.length > CLOSED_SHOWN && <p className="sub" style={{ padding: '0 2px' }}>{col.length - CLOSED_SHOWN} more under {kind === 'project' ? 'Projects' : 'Remedials'} › Closed</p>}
                  {col.length === 0 && <p className="sub" style={{ padding: '0 2px' }}>None</p>}
                </div>
              )
            })}
          </div>
          <p className="sub">
            Showing {live.length} of {(d.jobs || []).filter((j) => !j.closed).length} open{jobs.length > live.length ? `, and ${jobs.length - live.length} closed in the Closed column` : ''}.
            {' '}{kind === 'project' ? 'A project moves to the next column by itself when every step in its stage is done.' : 'Furniture and other remedials together.'} Click a card to open it, or drag it to another column to change its stage.
          </p>
        </>
      )}
    </>
  )
}

const CLOSED_SHOWN = 8

function JobCard({ j, meta, onOpen, moving, dragging, onDragStart, onDragEnd }) {
  const who = (j.kind === 'remedial' ? [j.assignedTo, j.fitter] : [j.pm]).filter(Boolean).map((v) => personName(meta, v)).join(' · ')
  const when = j.visits?.next ? `${j.visits.next.title.replace(j.number, '').replace(/^[\s·:-]+/, '') || 'visit'} ${fmtDM(j.visits.next.startsAt)}` : null
  // A remedial with nothing wrong shows where it is (prototype s4: "Booked"
  // green, "Ready to book" amber), not a blanket "On track".
  const rb = j.kind === 'remedial' && (j.attention.length === 0 || /reported/i.test(j.stage?.key || ''))
    ? (j.attention.length === 0
      ? remedialBoardBadge({ stageKey: j.stage?.key, stageLabel: j.stage?.label, daysOpen: j.daysOpen, visit: j.visits?.next?.startsAt })
      : remedialBadge({ stageKey: j.stage?.key, stageLabel: j.stage?.label, daysOpen: j.daysOpen, late: j.statusTone === 'bad', visit: j.visits?.next?.startsAt }))
    : null
  const status = rb ? rb.text : datesIn(j.status)
  return (
    <button type="button" className={`kd${dragging ? ' dragging' : ''}`} onClick={onOpen} disabled={moving}
      draggable={!moving}
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', j.id); e.dataTransfer.effectAllowed = 'move'; onDragStart?.() }}
      onDragEnd={onDragEnd}
      title="Click to open · drag to another column to change its stage">
      <strong>{j.number}</strong>
      <span>{j.kind === 'remedial' ? [j.name, j.postcode].filter(Boolean).join(' · ') : [j.address, j.postcode].filter(Boolean).join(' · ') || '–'}</span>
      <span className="m">{[who || (j.kind === 'remedial' ? 'Unassigned' : 'No PM'), when].filter(Boolean).join(' · ')}</span>
      <Tone tone={rb ? rb.tone : j.statusTone}>{moving ? 'Moving…' : status}</Tone>
    </button>
  )
}
