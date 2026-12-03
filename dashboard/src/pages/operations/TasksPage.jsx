import React, { useEffect, useMemo, useState } from 'react'
import { Modal } from 'antd'
import { opsAPI } from '../../api/operations'
import { Card, Chips, Empty, Tone, Tick, Dialog, Label, FieldInput, fieldOf, fieldLabel, fmtDM, todayIso, errText, OpsSelect, filterChoices, confirmDone } from './opsKit'
import { addDays, dueGroup, dueLabel } from './opsDue'

// s24 · Tasks — every task on every project and remedial.

const GROUPS = ['Overdue', 'Today', 'This week', 'Later', 'Done']

// How the list is grouped (prototype s24: "Group by: Due date").
const GROUPINGS = [
  { value: 'due', label: 'Due date' },
  { value: 'job', label: 'Project or remedial' },
  { value: 'stage', label: 'Stage' },
  { value: 'who', label: 'Who' },
  { value: 'none', label: 'None' }
]

export default function TasksPage({ meta, onOpenJob, say }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [scope, setScope] = useState('mine')
  const [who, setWho] = useState('')
  const [on, setOn] = useState('')
  const [stage, setStage] = useState('')
  const [search, setSearch] = useState('')
  const [groupBy, setGroupBy] = useState('due')
  const [busy, setBusy] = useState(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    opsAPI.tasks().then((d) => {
      if (!live) return
      // First load: open on "My tasks" only when there are some to show.
      setData((prev) => {
        if (!prev && !d.tasks.some((t) => t.mine && !t.done)) setScope('open')
        return d
      })
    }).catch((e) => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [tick])

  const today = data?.today || todayIso()
  const all = data?.tasks || []
  const q = search.trim().toLowerCase()
  const base = all.filter((t) => (!who || t.assignee === who) && (!on || t.job?.kind === on) && (!stage || t.stageLabel === stage)
    && (!q || [t.title, t.job?.number, t.job?.address, t.job?.name].some((x) => String(x || '').toLowerCase().includes(q))))
  const count = (pred) => base.filter(pred).length
  const scopes = [
    { value: 'mine', label: 'My tasks', pred: (t) => t.mine && !t.done },
    { value: 'overdue', label: 'Overdue', pred: (t) => dueGroup(t, today) === 'Overdue' },
    { value: 'today', label: 'Due today', pred: (t) => dueGroup(t, today) === 'Today' },
    { value: 'week', label: 'This week', pred: (t) => !t.done && t.due && t.due <= addDays(today, 7) },
    { value: 'open', label: 'All open', pred: (t) => !t.done },
    { value: 'done', label: 'Done', pred: (t) => t.done }
  ]
  const pred = scopes.find((s) => s.value === scope).pred
  const rows = useMemo(() => base.filter(pred).sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999'))), [base, pred])

  // Groups for the chosen grouping, in a sensible order. Pure on rows.
  const groups = useMemo(() => {
    if (groupBy === 'none') return rows.length ? [[null, rows]] : []
    if (groupBy === 'due') return GROUPS.map((g) => [g, rows.filter((t) => dueGroup(t, today) === g)]).filter(([, l]) => l.length)
    const keyOf = { job: (t) => (t.job ? [t.job.number, t.job.kind === 'remedial' ? t.job.name : t.job.address].filter(Boolean).join(' · ') : 'No job found'), stage: (t) => t.stageLabel || 'No stage', who: (t) => t.assignee || 'Nobody yet' }[groupBy]
    const m = new Map()
    for (const t of rows) { const k = keyOf(t); if (!m.has(k)) m.set(k, []); m.get(k).push(t) }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows, groupBy, today])

  // Delete, as the prototype has on every row. It is gone from the CRM too,
  // so it asks first.
  const remove = (t) => Modal.confirm({
    title: `Delete "${t.title}"?`,
    content: `It is removed from ${t.job?.number || 'its job'} and from your CRM. This cannot be undone.`,
    okText: 'Delete', okButtonProps: { danger: true }, cancelText: 'Keep it',
    onOk: async () => {
      try {
        const r = await opsAPI.deleteChild(t.id)
        say(r?.advanced ? `Deleted · ${t.job?.number} moved to ${r.advanced.stage.label}` : 'Task deleted', 'done')
        setTick((x) => x + 1)
      } catch (e) { say(errText(e)) }
    }
  })

  const toggle = async (t) => {
    if (!t.done && !(await confirmDone(t))) return
    setBusy(t.id)
    try {
      const r = await opsAPI.updateChild(t.id, { done: !t.done })
      const moved = r.advanced ? ` · ${t.job?.number} moved to ${r.advanced.stage.label}` : ''
      say(t.done ? `"${t.title}" reopened` : `"${t.title}" marked done${scope === 'done' ? '' : ' — it is under Done now'}${moved}`, 'done')
      setTick((x) => x + 1)
    } catch (e) { say(errText(e)) } finally { setBusy(null) }
  }


  return (
    <>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <p className="crumb">Operations hub</p>
          <h1 className="h1">Tasks</h1>
        </div>
        <button className="btn p" onClick={() => setAdding(true)}>New task</button>
      </header>
      {error && <div className="err">{error}</div>}
      <Chips value={scope} onChange={setScope} options={scopes.map((s) => ({ value: s.value, label: s.label, n: s.value === 'done' ? null : count(s.pred) }))} />
      <Card>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="inp" type="search" placeholder="Search tasks, job no. or address" value={search}
          onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 260, flex: '0 1 320px' }} aria-label="Search tasks" />
        <OpsSelect prefix="Who" value={who} onChange={setWho}
          options={[{ value: '', label: 'All' }, ...filterChoices({ meta, kind: 'task', field: 'task_assignee', values: all.map((t) => t.assignee), people: true }).map((v) => ({ value: v, label: v }))]} />
        <OpsSelect prefix="On" value={on} onChange={(v) => { setOn(v); setStage('') }} width={210}
          options={[{ value: '', label: 'All' }, { value: 'project', label: 'projects' }, { value: 'remedial', label: 'remedials' }]} />
        {/* Projects and remedials have different stages; one alphabetical
            list mixed them ("Parts ordered" between "Ordering" and
            "Planning"), so they are listed apart. */}
        <OpsSelect prefix="Stage" value={stage} onChange={setStage} width={170}
          options={[{ value: '', label: 'All' }, ...[['project', 'Projects'], ['remedial', 'Remedials']]
            .filter(([k]) => !on || on === k)
            // Every stage, in the order the work goes, then any a task still
            // carries that the pipeline no longer has.
            .map(([k, label]) => ({ label, options: [...new Set([...(meta?.stages?.[k] || []).map((s) => s.label), ...all.filter((t) => t.job?.kind === k).map((t) => t.stageLabel)].filter(Boolean))].map((v) => ({ value: v, label: v })) }))
            .filter((g) => g.options.length)]} />
        <OpsSelect prefix="Group by" value={groupBy} onChange={(v) => setGroupBy(v || 'due')} width={190}
          options={GROUPINGS.map((g) => ({ value: g.value, label: g.label }))} />
      </div>
        <div className="scroll">
          <div style={{ minWidth: 900 }}>
            <div className="row rh" style={{ gridTemplateColumns: COLS }}><span /><span>Task</span><span>On</span><span>Stage</span><span>Who</span><span>Due</span><span>Status</span></div>
            {!data ? <Empty>Loading…</Empty> : rows.length === 0 ? <Empty>No tasks here.</Empty>
              : groups.map(([g, list]) => {
                return (
                  <React.Fragment key={g || 'all'}>
                    {g != null && <div className="grp">{g} · {list.length}</div>}
                    {list.map((t) => {
                      const s = dueLabel(t, today)
                      return (
                        <div key={t.id} className="row" style={{ gridTemplateColumns: COLS }}>
                          <Tick on={busy === t.id ? !t.done : t.done} disabled={busy === t.id} onClick={() => toggle(t)} label={t.done ? 'Mark not done' : 'Mark done'} />
                          <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                            <span className={t.done ? 'struck' : undefined}>{t.title}{t.step && <span className="muted"> · step</span>}</span>
                            <span className="acts">
                              <button className="del ed" onClick={() => setEditing(t)} disabled={busy === t.id} aria-label={`Edit ${t.title}`}>Edit</button>
                              <button className="del" onClick={() => remove(t)} disabled={busy === t.id} aria-label={`Delete ${t.title}`}>Delete</button>
                            </span>
                          </span>
                          <span>{t.job ? <button className="link" onClick={() => onOpenJob({ id: t.job.id, kind: t.job.kind })}>{[t.job.number, t.job.kind === 'remedial' ? t.job.name : t.job.address].filter(Boolean).join(' · ')}</button> : <span className="muted">No job found</span>}</span>
                          <span>{t.stageLabel || '–'}</span>
                          <span>{t.assignee || '–'}</span>
                          <span>{t.due ? fmtDM(t.due) : '–'}</span>
                          <Tone tone={s.tone}>{s.text}</Tone>
                        </div>
                      )
                    })}
                  </React.Fragment>
                )
              })}
          </div>
        </div>
        <p className="sub">Showing {rows.length} of {all.length}. Every task belongs to one project or one remedial; click the “On” link to open it. New tasks ask which one first.</p>
      </Card>
      <NewTaskDialog open={adding} meta={meta} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setTick((x) => x + 1); say('Task added', 'done') }} />
      <EditTaskDialog task={editing} meta={meta} onClose={() => setEditing(null)}
        onSaved={(r) => { const t = editing; setEditing(null); setTick((x) => x + 1); say(`"${t.title}" saved to your CRM${r?.advanced ? ` · ${t.job?.number} moved to ${r.advanced.stage.label}` : ''}`, 'done') }} />
    </>
  )
}

const COLS = '28px minmax(0,1.6fr) minmax(0,1.4fr) minmax(0,1fr) minmax(0,0.8fr) 80px 110px'

/** New task — on a job given, or asking which one first. */
export function NewTaskDialog({ open, meta, job, onClose, onSaved }) {
  const [jobs, setJobs] = useState(null)
  const [jobId, setJobId] = useState(job?.id || '')
  const [props, setProps] = useState({})
  useEffect(() => {
    if (!open) return
    setProps({}); setJobId(job?.id || '')
    if (!job && !jobs) {
      Promise.all([opsAPI.jobs('project'), opsAPI.jobs('remedial')])
        .then(([p, r]) => setJobs([...p.jobs, ...r.jobs].filter((j) => !j.closed)))
        .catch(() => setJobs([]))
    }
  }, [open, job, jobs])
  const f = (k) => fieldOf(meta, 'task', k)
  const set = (k) => (v) => setProps((p) => ({ ...p, [k]: v }))
  return (
    <Dialog open={open} title="New task" saveLabel="Add task" onClose={onClose} canSave={Boolean(jobId && String(props.task_title || '').trim())}
      onSave={async () => { try { await opsAPI.addChild(jobId, 'tasks', props); onSaved() } catch (e) { throw new Error(errText(e)) } }}>
      {!job && (
        <Label text="On">
          <OpsSelect value={jobId} onChange={setJobId} width="100%" ariaLabel="On"
            options={[{ value: '', label: 'Which project or remedial?' }, ...(jobs || []).map((j) => ({ value: j.id, label: [j.number, j.kind === 'remedial' ? j.name : j.address].filter(Boolean).join(' · ') }))]} />
        </Label>
      )}
      <Label text="Task"><input className="inp" value={props.task_title || ''} onChange={(e) => set('task_title')(e.target.value)} autoFocus /></Label>
      <div className="form2">
        {['task_assignee', 'due_date', 'stage'].map((k) => f(k) && <Label key={k} text={fieldLabel(meta, 'task', k)}><FieldInput field={f(k)} value={props[k]} onChange={set(k)} /></Label>)}
      </div>
      {f('task_description') && <Label text={fieldLabel(meta, 'task', 'task_description')}><FieldInput field={f('task_description')} value={props.task_description} onChange={set('task_description')} /></Label>}
    </Dialog>
  )
}

const TASK_FIELDS = ['task_title', 'task_assignee', 'due_date', 'stage', 'task_description']

/**
 * Edit a task: its name, who, due date, stage and description, as they are
 * now. Only what changed is sent, and it is saved to the CRM first.
 * Done or not is the tick on the row, not a field here.
 */
export function EditTaskDialog({ task, meta, onClose, onSaved }) {
  const [props, setProps] = useState({})
  const was = useMemo(() => {
    const f = task?.facts || {}
    return Object.fromEntries(TASK_FIELDS.map((k) => [k, k === 'task_title' ? (f.task_title ?? task?.title ?? '') : (f[k] ?? '')]))
  }, [task])
  useEffect(() => { if (task) setProps(was) }, [task, was])
  const f = (k) => fieldOf(meta, 'task', k)
  const set = (k) => (v) => setProps((p) => ({ ...p, [k]: v }))
  const changed = Object.fromEntries(Object.entries(props).filter(([k, v]) => String(v ?? '') !== String(was[k] ?? '')))
  return (
    <Dialog open={Boolean(task)} title="Edit task" saveLabel="Save" onClose={onClose}
      canSave={Boolean(String(props.task_title || '').trim()) && Object.keys(changed).length > 0}
      onSave={async () => {
        try { onSaved(await opsAPI.updateChild(task.id, { props: changed })) } catch (e) { throw new Error(errText(e)) }
      }}>
      {task?.job && <p className="sub" style={{ margin: 0 }}>On {[task.job.number, task.job.kind === 'remedial' ? task.job.name : task.job.address].filter(Boolean).join(' · ')}</p>}
      <Label text="Task"><input className="inp" value={props.task_title || ''} onChange={(e) => set('task_title')(e.target.value)} autoFocus aria-label="Task" /></Label>
      <div className="form2">
        {['task_assignee', 'due_date', 'stage'].map((k) => f(k) && <Label key={k} text={fieldLabel(meta, 'task', k)}><FieldInput field={f(k)} value={props[k]} onChange={set(k)} /></Label>)}
      </div>
      {f('task_description') && <Label text={fieldLabel(meta, 'task', 'task_description')}><FieldInput field={f('task_description')} value={props.task_description} onChange={set('task_description')} /></Label>}
    </Dialog>
  )
}
