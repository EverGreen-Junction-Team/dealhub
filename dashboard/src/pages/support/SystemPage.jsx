import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Select } from 'antd'
import { StateMessage, relativeTime } from '../shared/ListChrome'
import { supportAPI } from '../../api/support'
import { changeLog, SYSTEM_STATUSES, REQUEST_FILTERS, safeLink } from './supportFormat'
import {
  Card, Pill, IdTag, LinkButton, Button, ErrorLine, StatusSelect, Muted, BackLink,
  TutorialBox, FilterPill, selectProps, ukTime, errText
} from './supportUi'

// One business system: its status, what it does, its requests, its change
// log (newest first), the people on it, linked tutorials and the link to its
// instructions.

export default function SystemPage({ id, onBack, onOpenRequest, onChanged }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [statusError, setStatusError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [reqFilter, setReqFilter] = useState('Active')

  const load = useCallback(async () => {
    try {
      const { data: d } = await supportAPI.getSystem(id)
      setData(d); setError(null)
    } catch (err) {
      setError(errText(err))
    }
  }, [id])
  useEffect(() => { load() }, [load])

  const log = useMemo(() => changeLog(data?.changeLog), [data])

  if (!data) {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <span><BackLink onClick={onBack}>Business systems</BackLink></span>
        <StateMessage loading={!error} error={error} loadingText="Loading the business system…" />
      </div>
    )
  }

  const { system, requests = [], tutorials = [], people = [] } = data
  const shown = requests.filter((r) => r.status === reqFilter)
  const count = (s) => requests.filter((r) => r.status === s).length

  const setStatus = async (status) => {
    setSaving(true); setStatusError(null)
    try {
      await supportAPI.updateSystem(system.id, { status })
      await load(); onChanged?.()
    } catch (err) {
      setStatusError(errText(err))
    } finally {
      setSaving(false)
    }
  }

  const instructions = safeLink(system.instructionsLink)

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <span><BackLink onClick={onBack}>Business systems</BackLink></span>
      <header style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <IdTag id={system.id} />
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600, color: 'var(--text-heading)' }}>{system.title}</h2>
        <Pill tone="plain">{system.systemType}</Pill>
        <span style={{ marginLeft: 'auto', display: 'grid', justifyItems: 'end' }}>
          <StatusSelect label="System status" value={system.status} options={SYSTEM_STATUSES}
            onChange={setStatus} disabled={saving} width={190} />
          <ErrorLine>{statusError}</ErrorLine>
        </span>
      </header>

      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'minmax(0, 2fr) minmax(260px, 1fr)', alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 14 }}>
          <Card title="Description of what the system does">
            <div style={{ display: 'grid', gap: 10 }}>
              <span style={{ whiteSpace: 'pre-wrap' }}>{system.whatItDoes || <Muted>Not written yet.</Muted>}</span>
              <span>
                <strong style={{ display: 'block', fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Goal</strong>
                <span style={{ whiteSpace: 'pre-wrap' }}>{system.goal || <Muted>Not written yet.</Muted>}</span>
              </span>
            </div>
          </Card>

          <Card title="Requests on this business system" action={(
            <span style={{ display: 'flex', gap: 6 }}>
              {REQUEST_FILTERS.map((s) => (
                <FilterPill key={s} on={reqFilter === s} onClick={() => setReqFilter(s)}>
                  {s} <span style={{ opacity: 0.75 }}>{count(s)}</span>
                </FilterPill>
              ))}
            </span>
          )} pad={false}>
            {shown.length === 0 ? (
              <div style={{ padding: '12px 16px' }}><Muted>No {reqFilter.toLowerCase()} requests on this system.</Muted></div>
            ) : (
              <div role="list">
                {shown.map((r) => (
                  <div role="listitem" key={r.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px',
                    borderBottom: '1px solid var(--border-default)'
                  }}>
                    <IdTag id={r.id} />
                    <LinkButton onClick={() => onOpenRequest(r.id)} style={{ color: 'var(--text-heading)' }}>{r.title}</LinkButton>
                    <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                      <Pill>{r.requestType}</Pill>
                      <Pill>{r.status}</Pill>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Change log" subtitle="Every action on this business system and its requests, newest first. Added automatically.">
            {log.length === 0 ? <Muted>Nothing yet.</Muted> : (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
                {log.map((e) => (
                  <li key={e.id} style={{ fontSize: 'var(--text-sm)', color: 'var(--text-body)' }}>
                    {e.requestId && <><IdTag id={e.requestId} />{' '}</>}
                    <span style={{ color: 'var(--text-heading)' }}>
                      {e.kind === 'action' ? e.text : `Post: ${e.title}`}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }} title={ukTime(e.at)}> · {relativeTime(e.at)} · {e.who}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div style={{ display: 'grid', gap: 14 }}>
          <PeopleCard system={system} people={people} onChanged={async () => { await load(); onChanged?.() }} />

          <Card title="Linked tutorials">
            {tutorials.length === 0 ? <Muted>None linked.</Muted> : (
              <div style={{ display: 'grid', gap: 8 }}>
                {tutorials.map((t) => <TutorialBox key={t.id} tutorial={t} />)}
              </div>
            )}
          </Card>

          <Card title="Instructions and custom field map">
            {instructions
              ? <a href={instructions} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--brand-primary)', fontWeight: 600 }}>Open the Google Drive file →</a>
              : <Muted>No instructions linked yet.</Muted>}
          </Card>
        </div>
      </div>
    </div>
  )
}

function PeopleCard({ system, people, onChanged }) {
  const [adding, setAdding] = useState(false)
  const [pick, setPick] = useState(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const names = system.peopleNames || system.people || []
  const options = people
    .filter((p) => !(system.people || []).includes(p.id))
    .map((p) => ({ value: p.id, label: `${p.name || p.email || p.id}${p.side === 'ej' ? ' (Evergreen Junction)' : ''}` }))

  const add = async () => {
    if (!pick) return
    setBusy(true); setError(null)
    try {
      await supportAPI.updateSystem(system.id, { addPeople: [pick] })
      setPick(undefined); setAdding(false)
      await onChanged()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="People" action={!adding && <LinkButton onClick={() => setAdding(true)}>Add a person</LinkButton>}>
      <div style={{ display: 'grid', gap: 8 }}>
        {names.length === 0 ? <Muted>No one yet.</Muted> : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {names.map((n, i) => <li key={`${n}-${i}`}>{n}</li>)}
          </ul>
        )}
        {adding && (
          <div style={{ display: 'grid', gap: 8 }}>
            <Select aria-label="Person to add" value={pick} onChange={setPick} options={options}
              placeholder="Choose a person" showSearch optionFilterProp="label" {...selectProps} />
            <span style={{ display: 'flex', gap: 8 }}>
              <Button onClick={add} disabled={!pick || busy}>{busy ? 'Adding…' : 'Add person'}</Button>
              <Button primary={false} onClick={() => { setAdding(false); setError(null) }}>Cancel</Button>
            </span>
          </div>
        )}
        <ErrorLine>{error}</ErrorLine>
      </div>
    </Card>
  )
}
