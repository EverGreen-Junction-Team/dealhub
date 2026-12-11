import React, { useState } from 'react'
import { Select } from 'antd'
import { supportAPI } from '../../api/support'
import { REQUEST_TYPES, SYSTEM_TYPES } from './supportFormat'
import { Button, Field, TextInput, TextArea, ErrorLine, selectProps, errText } from './supportUi'
import { PageHead, PillButton, Card } from './supportDesign'
import { AttachBox } from './SupportAttachments'

// Simple forms for a new request and a new business system. The server
// checks every field; its message is shown under the form.

function useSubmit(send, onDone) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const submit = async () => {
    setBusy(true); setError(null)
    try {
      const res = await send()
      onDone(res)
    } catch (err) {
      setError(errText(err))
      setBusy(false)
    }
  }
  return { busy, error, submit }
}

/** systemId: the business system it was raised from, chosen already; otherwise General (SYS0). */
export function NewRequestForm({ systems = [], systemId: from, backLabel = 'Requests', onCancel, onCreated }) {
  const [systemId, setSystemId] = useState(
    systems.find((s) => s.id === from)?.id || systems.find((s) => s.id === 'SYS0')?.id || systems[0]?.id)
  const [title, setTitle] = useState('')
  const [requestType, setRequestType] = useState('Issue')
  const [description, setDescription] = useState('')
  const [ejStep, setEjStep] = useState('')
  const [att, setAtt] = useState({ ids: [], links: [], uploading: false, count: 0 })
  const { busy, error, submit } = useSubmit(
    () => supportAPI.createRequest({
      systemId, title: title.trim(), requestType, description: description.trim(),
      steps: ejStep.trim() ? [{ side: 'Evergreen Junction', description: ejStep.trim() }] : [],
      attachments: att.ids, links: att.links
    }),
    (data) => onCreated(data.request.id)
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 720 }}>
      <PageHead title="New request"><div><PillButton onClick={onCancel}>← {backLabel}</PillButton></div></PageHead>
      <Card>
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Field label="Business system">
              <Select aria-label="Business system" value={systemId} onChange={setSystemId} style={{ width: 280 }}
                options={systems.map((s) => ({ value: s.id, label: `${s.id} · ${s.title}` }))}
                showSearch optionFilterProp="label" {...selectProps} />
            </Field>
            <Field label="Type">
              <Select aria-label="Type" value={requestType} onChange={setRequestType} style={{ width: 140 }}
                options={REQUEST_TYPES.map((t) => ({ value: t, label: t }))} {...selectProps} />
            </Field>
          </div>
          <Field label="Title"><TextInput label="Title" value={title} onChange={setTitle} /></Field>
          <Field label={requestType === 'Issue' ? 'What went wrong' : 'What needs changing'}>
            <TextArea label="Description" value={description} onChange={setDescription} rows={5} />
          </Field>
          {/* Not a Field: that is a <label>, and a click anywhere in it would open the file picker. */}
          <div role="group" aria-labelledby="new-request-attach" style={{ display: 'grid', gap: 5 }}>
            <span id="new-request-attach" style={{
              fontSize: 11, fontWeight: 600, letterSpacing: '.05em', textTransform: 'uppercase', color: '#4a515c'
            }}>Screenshots, recordings or links (optional)</span>
            <AttachBox onChange={setAtt} disabled={busy} idPrefix="new-request" />
          </div>
          <Field label="Evergreen Junction's next step (optional)">
            <TextArea label="Evergreen Junction's next step" value={ejStep} onChange={setEjStep} rows={2} />
          </Field>
          <ErrorLine>{error}</ErrorLine>
          <span style={{ display: 'flex', gap: 8 }}>
            <Button onClick={submit} disabled={busy || att.uploading || !systemId || !title.trim() || !description.trim()}>
              {busy ? 'Creating…' : att.uploading ? 'Uploading…' : 'Create request'}
            </Button>
            <Button primary={false} onClick={onCancel}>Cancel</Button>
          </span>
        </div>
      </Card>
    </div>
  )
}

export function NewSystemForm({ people = [], onCancel, onCreated }) {
  const [title, setTitle] = useState('')
  const [systemType, setSystemType] = useState('Dashboard')
  const [whatItDoes, setWhatItDoes] = useState('')
  const [goal, setGoal] = useState('')
  const [who, setWho] = useState([])
  const [link, setLink] = useState('')
  const { busy, error, submit } = useSubmit(
    () => supportAPI.createSystem({
      title: title.trim(), systemType, whatItDoes: whatItDoes.trim(), goal: goal.trim(),
      people: who, instructionsLink: link.trim() || undefined
    }),
    (data) => onCreated(data.system.id)
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 720 }}>
      <PageHead title="New business system"><div><PillButton onClick={onCancel}>← Business systems</PillButton></div></PageHead>
      <Card>
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Field label="Type">
              <Select aria-label="Type" value={systemType} onChange={setSystemType} style={{ width: 180 }}
                options={SYSTEM_TYPES.map((t) => ({ value: t, label: t }))} {...selectProps} />
            </Field>
          </div>
          <Field label="Title"><TextInput label="Title" value={title} onChange={setTitle} /></Field>
          <Field label="What it does"><TextArea label="What it does" value={whatItDoes} onChange={setWhatItDoes} rows={4} /></Field>
          <Field label="Goal"><TextArea label="Goal" value={goal} onChange={setGoal} rows={2} /></Field>
          <Field label="People">
            <Select aria-label="People" mode="multiple" value={who} onChange={setWho}
              options={people.map((p) => ({ value: p.id, label: p.name || p.email || p.id }))}
              placeholder="Who uses it" optionFilterProp="label" popupClassName="pp-menu" />
          </Field>
          <Field label="Instructions link (optional)">
            <TextInput label="Instructions link" value={link} onChange={setLink} placeholder="https://…" />
          </Field>
          <ErrorLine>{error}</ErrorLine>
          <span style={{ display: 'flex', gap: 8 }}>
            <Button onClick={submit} disabled={busy || !title.trim() || !whatItDoes.trim() || !goal.trim()}>
              {busy ? 'Creating…' : 'Create system'}
            </Button>
            <Button primary={false} onClick={onCancel}>Cancel</Button>
          </span>
        </div>
      </Card>
    </div>
  )
}
