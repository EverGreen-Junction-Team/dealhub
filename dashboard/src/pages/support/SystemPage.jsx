import React, { useCallback, useEffect, useState } from 'react'
import { supportAPI } from '../../api/support'
import { SYSTEM_STATUSES, changeLines, shortWhen, safeLink } from './supportFormat'
import { errText } from './supportUi'
import {
  PageHead, PillButton, Tag, Label, Sel, Card, Hint, FilterChips, RowButton, Num, OpenArrow,
  Line, Columns, TutorialLine, Problem, Empty, C
} from './supportDesign'

// One business system, as the design lays it out: what it does and its goal,
// its requests (Active / Completed), the change log; on the right its
// people, linked tutorials and the instructions link. Status is changed at
// the top; every change is written to the log by the server.

export default function SystemPage({ id, onBack, onOpenRequest, onNewRequest, onChanged }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [problem, setProblem] = useState(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('Active')

  const load = useCallback(async () => {
    try {
      const d = await supportAPI.getSystem(id)
      setData(d)
      setError(null)
    } catch (err) {
      setError(errText(err))
    }
  }, [id])
  useEffect(() => { load() }, [load])

  const change = async (patch) => {
    setBusy(true); setProblem(null)
    try {
      await supportAPI.updateSystem(id, patch)
      await load()
      onChanged()
    } catch (err) {
      setProblem(errText(err))
    } finally {
      setBusy(false)
    }
  }

  const back = <div><PillButton onClick={onBack}>← Business systems</PillButton></div>

  if (!data) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {back}
        {error ? <Empty><span style={{ color: '#A4452C' }}>{error}</span></Empty> : <Hint>Loading {id}…</Hint>}
      </div>
    )
  }

  const { system, requests = [], changeLog = [], tutorials = [], people = [] } = data
  const active = requests.filter((r) => r.status === 'Active')
  const done = requests.filter((r) => r.status === 'Completed')
  const shown = filter === 'Completed' ? done : active
  const names = system.peopleNames || system.people || []
  const addable = people.filter((p) => !(system.people || []).includes(p.id))
  const log = changeLines(changeLog)
  const drive = safeLink(system.instructionsLink)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <PageHead
        title={system.title}
        side={
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <Label htmlFor="sys-status">Status</Label>
            <Sel
              id="sys-status" value={system.status} disabled={busy}
              onChange={(status) => change({ status })}
              style={{ minWidth: 210, fontSize: 16, fontWeight: 700, border: `2px solid ${C.ink}` }}
            >
              {SYSTEM_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </Sel>
          </div>
        }
      >
        {back}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 2 }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: C.green }}>{system.id}</span>
          <Tag>{system.systemType}</Tag>
        </div>
      </PageHead>
      <Problem>{problem}</Problem>

      <Columns
        main={<>
          <Card title="Description of what the system does">
            <Field label="What it does">{system.whatItDoes || '—'}</Field>
            <Field label="Goal">{system.goal || '—'}</Field>
          </Card>

          <Card title="Requests on this business system">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <FilterChips
                value={filter} onChange={setFilter}
                options={[
                  { id: 'Active', label: 'Active', count: active.length },
                  { id: 'Completed', label: 'Completed', count: done.length }
                ]}
              />
              {onNewRequest && <PillButton onClick={onNewRequest}>+ Create request</PillButton>}
            </div>
            {shown.length === 0 && (
              <span style={{ fontSize: 14, color: C.muted }}>
                {filter === 'Completed'
                  ? 'No completed requests on this business system yet.'
                  : 'No active requests. Nothing has gone wrong and nothing needs changing.'}
              </span>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {shown.map((r) => (
                <RowButton key={r.id} compact onClick={() => onOpenRequest(r.id)}>
                  <Num>{r.id}</Num>
                  <span style={{ fontSize: 15, fontWeight: 600, flex: '1 1 280px', minWidth: 0 }}>{r.title}</span>
                  <OpenArrow />
                </RowButton>
              ))}
            </div>
          </Card>

          <Card title="Change log">
            <Hint>Every action on this business system and its requests, newest first. Added automatically.</Hint>
            <div>
              {log.length === 0 && <Hint>Nothing yet.</Hint>}
              {log.map((it, i) => (
                <Line key={it.id} first={i === 0}>
                  <span style={{ fontWeight: 600, flex: '1 1 320px', minWidth: 0 }}>{it.main}</span>
                  <span style={{ color: C.muted }}>{shortWhen(it.at)} · {it.who}</span>
                </Line>
              ))}
            </div>
          </Card>
        </>}
        side={<>
          <Card title="People">
            <div>
              {names.length === 0 && <Hint>Nobody yet.</Hint>}
              {names.map((n, i) => <Line key={`${n}-${i}`} first={i === 0} style={{ fontWeight: 600 }}>{n}</Line>)}
            </div>
            {addable.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 12, borderTop: `1px solid ${C.lineSoft}` }}>
                <Label htmlFor="sys-add-person">Add a person</Label>
                <Sel id="sys-add-person" value="" disabled={busy}
                  onChange={(pid) => pid && change({ addPeople: [pid] })}>
                  <option value="">Choose a person</option>
                  {addable.map((p) => <option key={p.id} value={p.id}>{p.name || p.email || p.id}</option>)}
                </Sel>
              </div>
            )}
          </Card>

          {tutorials.length > 0 && (
            <Card title="Linked tutorials">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {tutorials.map((t) => <TutorialLine key={t.id} tutorial={t} />)}
              </div>
            </Card>
          )}

          <Card title="Instructions and custom field map">
            <Hint>The full instructions for Claude and the custom fields this system uses.</Hint>
            {drive
              ? (
                <div>
                  <a href={drive} target="_blank" rel="noopener noreferrer" style={{
                    display: 'inline-flex', alignItems: 'center', fontSize: 14, fontWeight: 600, padding: '8px 14px',
                    minHeight: 44, boxSizing: 'border-box', borderRadius: 10, border: `1px solid ${C.greenMid}`,
                    color: C.green, textDecoration: 'none', background: '#fff'
                  }}>Open the Google Drive file →</a>
                </div>
              )
              : <span style={{ fontSize: 14, color: C.muted }}>No instructions link yet.</span>}
          </Card>
        </>}
      />
    </div>
  )
}

function Field({ label, children }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>{label}</span>
      <span style={{ fontSize: 15, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{children}</span>
    </div>
  )
}
