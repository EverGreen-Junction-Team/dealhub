import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Select } from 'antd'
import { StateMessage, relativeTime } from '../shared/ListChrome'
import { supportAPI } from '../../api/support'
import { buildFeed, groupSteps, STEP_STATUSES } from './supportFormat'
import {
  Card, Pill, IdTag, LinkButton, Button, ErrorLine, StatusSelect, Muted, BackLink,
  TutorialBox, TextArea, Field, selectProps, ukTime, errText
} from './supportUi'

// One request: its notice board (posts and Action lines, in order), a box
// to add a post, and on the right its business system, linked tutorials,
// Evergreen Junction's step(s) and each client person's steps — each with a
// status dropdown. Whoever owns a step sets it; when the server refuses
// (403), its message is shown under that step.

export default function RequestPage({ id, me, onBack, onOpenSystem, onChanged }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const { data: d } = await supportAPI.getRequest(id)
      setData(d); setError(null)
    } catch (err) {
      setError(errText(err))
    }
  }, [id])
  useEffect(() => { load() }, [load])

  const feed = useMemo(() => buildFeed(data?.posts), [data])
  const groups = useMemo(() => groupSteps(data?.steps), [data])
  const changed = useCallback(async () => { await load(); onChanged?.() }, [load, onChanged])

  if (!data) {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <span><BackLink onClick={onBack}>Requests</BackLink></span>
        <StateMessage loading={!error} error={error} loadingText="Loading the request…" />
      </div>
    )
  }

  const { request, system, tutorials = [], people = [] } = data

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <span><BackLink onClick={onBack}>Requests</BackLink></span>
      <header style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <IdTag id={request.id} />
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600, color: 'var(--text-heading)' }}>{request.title}</h2>
        <Pill>{request.requestType}</Pill>
        <Pill>{request.status}</Pill>
        {request.createdBy && (
          <Muted>Raised by {request.createdBy.name} · {ukTime(request.createdAt)}</Muted>
        )}
      </header>

      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 14 }}>
          <Card title="Notice board">
            {feed.length === 0 ? <Muted>Nothing posted yet.</Muted> : (
              <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 10 }}>
                {feed.map((item) => (item.kind === 'action'
                  ? <ActionLine key={item.id} item={item} />
                  : <PostItem key={item.id} item={item} />))}
              </ol>
            )}
          </Card>
          <NewPost requestId={request.id} me={me} onPosted={changed} />
        </div>

        <div style={{ display: 'grid', gap: 14 }}>
          <Card title="Business system">
            {system ? (
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <IdTag id={system.id} />
                <LinkButton onClick={() => onOpenSystem(system.id)}>{system.title}</LinkButton>
                <Pill>{system.status}</Pill>
              </span>
            ) : <Muted>—</Muted>}
          </Card>

          <Card title="Linked tutorials">
            {tutorials.length === 0 ? <Muted>None linked.</Muted> : (
              <div style={{ display: 'grid', gap: 8 }}>
                {tutorials.map((t) => <TutorialBox key={t.id} tutorial={t} />)}
              </div>
            )}
          </Card>

          <Card title={`Evergreen Junction's next step${groups.ej.length === 1 ? '' : 's'}`}>
            {groups.ej.length === 0 ? <Muted>None.</Muted> : (
              <div style={{ display: 'grid', gap: 10 }}>
                {groups.ej.map((s) => <StepRow key={s.id} step={s} onChanged={changed} />)}
              </div>
            )}
          </Card>

          {groups.clients.map((g) => (
            <Card key={g.personId || g.personName} title={`${g.personName}'s next steps`}>
              <div style={{ display: 'grid', gap: 10 }}>
                {g.steps.map((s) => <StepRow key={s.id} step={s} onChanged={changed} />)}
              </div>
            </Card>
          ))}

          <AddPerson requestId={request.id} people={people} onAdded={changed} />
        </div>
      </div>
    </div>
  )
}

function ActionLine({ item }) {
  return (
    <li data-feed="action" style={{
      display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-sm)', color: 'var(--text-muted)'
    }}>
      <span className="ms" style={{ fontSize: 15 }}>bolt</span>
      <span>
        <span style={{ color: 'var(--text-body)' }}>{item.text}</span>
        <span title={ukTime(item.at)}> · {relativeTime(item.at)} · {item.who}</span>
      </span>
    </li>
  )
}

function PostItem({ item }) {
  return (
    <li data-feed="post" style={{
      display: 'grid', gap: 6, padding: '10px 12px',
      border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)', background: '#fff'
    }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 'var(--text-sm)' }}>
        <span style={{ color: 'var(--text-heading)', fontWeight: 600 }}>Posted by {item.who}</span>
        {item.tag && <Pill>{item.tag}</Pill>}
        {item.via && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--text-muted)' }}>
            <span className="ms" style={{ fontSize: 14 }}>{item.via === 'Claude' ? 'smart_toy' : 'keyboard'}</span>
            {item.via}
          </span>
        )}
        <span style={{ marginLeft: 'auto', color: 'var(--text-muted)' }} title={ukTime(item.at)}>{ukTime(item.at)}</span>
      </span>
      {item.title && <strong style={{ color: 'var(--text-heading)' }}>{item.title}</strong>}
      <span style={{ whiteSpace: 'pre-wrap', color: 'var(--text-body)' }}>{item.text}</span>
    </li>
  )
}

function StepRow({ step, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const setStatus = async (status) => {
    setBusy(true); setError(null)
    try {
      await supportAPI.updateStep(step.id, { status })
      await onChanged()
    } catch (err) {
      // A 403 says whose step it is; shown here, by the step.
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-step={step.id} style={{ display: 'grid', gap: 6 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <IdTag id={step.id} />
        <span style={{ whiteSpace: 'pre-wrap', color: 'var(--text-body)', fontSize: 'var(--text-sm)' }}>{step.description}</span>
      </span>
      <StatusSelect label={`Status of ${step.id}`} value={step.status} options={STEP_STATUSES}
        onChange={setStatus} disabled={busy} width="100%" />
      <ErrorLine>{error}</ErrorLine>
    </div>
  )
}

function NewPost({ requestId, me, onPosted }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const post = async () => {
    setBusy(true); setError(null)
    try {
      await supportAPI.addPost(requestId, { description: text.trim() })
      setText('')
      await onPosted()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Add a new post" subtitle={me
      ? `Posting as ${me.name} · ${me.side === 'ej' ? 'Evergreen Junction' : 'Client'}. Your name is recorded on the post automatically.`
      : 'Your name is recorded on the post automatically.'}>
      <div style={{ display: 'grid', gap: 8 }}>
        <TextArea label="New post" value={text} onChange={setText} placeholder="Write an update, a question or an answer…" />
        <ErrorLine>{error}</ErrorLine>
        <span><Button onClick={post} disabled={busy || !text.trim()}>{busy ? 'Posting…' : 'Post'}</Button></span>
      </div>
    </Card>
  )
}

function AddPerson({ requestId, people, onAdded }) {
  const [personId, setPersonId] = useState(undefined)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const options = people.map((p) => ({ value: p.id, label: p.name || p.email || p.id }))

  const add = async () => {
    setBusy(true); setError(null)
    try {
      await supportAPI.addStep(requestId, { side: 'Client', personId, description: text.trim() })
      setPersonId(undefined); setText('')
      await onAdded()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Add a person">
      <div style={{ display: 'grid', gap: 8 }}>
        <Field label="Person">
          <Select aria-label="Person" value={personId} onChange={setPersonId} options={options}
            placeholder="Choose a person" showSearch optionFilterProp="label" {...selectProps} />
        </Field>
        <Field label="What they need to do">
          <TextArea label="What they need to do" value={text} onChange={setText} rows={3} />
        </Field>
        <ErrorLine>{error}</ErrorLine>
        <span><Button onClick={add} disabled={busy || !personId || !text.trim()}>{busy ? 'Adding…' : 'Add person'}</Button></span>
      </div>
    </Card>
  )
}
