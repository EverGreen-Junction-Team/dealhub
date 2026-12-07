import React, { useMemo, useRef, useState } from 'react'
import { Select } from 'antd'
import { supportAPI } from '../../api/support'
import { groupTutorials, TUTORIAL_SECTIONS, TUTORIAL_SCOPES } from './supportFormat'
import {
  TutorialBox, Button, Field, TextInput, TextArea, ErrorLine, Muted, selectProps, errText
} from './supportUi'

// Tutorials: grouped by section, one box per tutorial. Evergreen Junction
// can add and edit them (the server refuses everyone else).

export default function TutorialsPage({ tutorials, me, onChanged }) {
  const groups = useMemo(() => groupTutorials(tutorials), [tutorials])
  const isEj = me?.side === 'ej'
  // null = no form; {} = a new tutorial; a tutorial = editing it.
  const [editing, setEditing] = useState(null)
  const refs = useRef({})

  const jump = (name) => refs.current[name]?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <p style={{ margin: 0, color: 'var(--text-body)', maxWidth: 640 }}>
          Step-by-step guides for working in Claude and your system. Choose a topic, read what the
          guide covers, then open it.
        </p>
        {isEj && !editing && (
          <span style={{ marginLeft: 'auto' }}>
            <Button icon="add" onClick={() => setEditing({})}>New tutorial</Button>
          </span>
        )}
      </div>

      {editing && (
        <TutorialForm tutorial={editing.id ? editing : null}
          onCancel={() => setEditing(null)}
          onSaved={() => { setEditing(null); onChanged?.() }} />
      )}

      <nav aria-label="Tutorial topics" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {groups.map((g) => (
          <button key={g.section} type="button" onClick={() => jump(g.section)} style={{
            height: 30, padding: '0 11px', borderRadius: 'var(--radius-pill)', cursor: 'pointer',
            border: '1px solid var(--border-strong)', background: '#fff', color: 'var(--text-heading)',
            fontFamily: 'var(--font-sans)', fontSize: 'var(--text-sm)', fontWeight: 600
          }}>
            {g.section} <span style={{ color: 'var(--text-muted)' }}>{g.tutorials.length}</span>
          </button>
        ))}
      </nav>

      {groups.map((g) => (
        <section key={g.section} ref={(el) => { refs.current[g.section] = el }} style={{ display: 'grid', gap: 10 }}>
          <header>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: 'var(--text-heading)' }}>{g.section}</h3>
            {g.subtitle && <Muted>{g.subtitle}</Muted>}
          </header>
          {g.tutorials.length === 0 ? (
            <Muted>No tutorials in this section yet.</Muted>
          ) : (
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
              {g.tutorials.map((t) => (
                <TutorialBox key={t.id} tutorial={t} onEdit={isEj ? setEditing : undefined} />
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  )
}

function TutorialForm({ tutorial, onCancel, onSaved }) {
  const [scope, setScope] = useState(tutorial?.scope || 'Shared')
  const [section, setSection] = useState(tutorial?.section || TUTORIAL_SECTIONS[0].name)
  const [title, setTitle] = useState(tutorial?.title || '')
  const [description, setDescription] = useState(tutorial?.description || '')
  const [link, setLink] = useState(tutorial?.link || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const save = async () => {
    setBusy(true); setError(null)
    try {
      if (tutorial) await supportAPI.updateTutorial(tutorial.id, { section, title, description, link })
      else await supportAPI.createTutorial({ scope, section, title, description, link })
      onSaved()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{
      display: 'grid', gap: 10, padding: 14, maxWidth: 640,
      border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)', background: 'var(--gray-50, #fafbfc)'
    }}>
      <strong>{tutorial ? `Edit ${tutorial.id}` : 'New tutorial'}</strong>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {!tutorial && (
          <Field label="Scope">
            <Select aria-label="Scope" value={scope} onChange={setScope} style={{ width: 170 }}
              options={TUTORIAL_SCOPES.map((s) => ({ value: s, label: s === 'Shared' ? 'Shared (every client)' : 'Personalised (this account)' }))}
              popupMatchSelectWidth={false} {...selectProps} />
          </Field>
        )}
        <Field label="Section">
          <Select aria-label="Section" value={section} onChange={setSection} style={{ width: 200 }}
            options={TUTORIAL_SECTIONS.map((s) => ({ value: s.name, label: s.name }))} {...selectProps} />
        </Field>
      </div>
      <Field label="Title"><TextInput label="Title" value={title} onChange={setTitle} /></Field>
      <Field label="What it covers"><TextArea label="What it covers" value={description} onChange={setDescription} rows={3} /></Field>
      <Field label="Link"><TextInput label="Link" value={link} onChange={setLink} placeholder="https://…" /></Field>
      <ErrorLine>{error}</ErrorLine>
      <span style={{ display: 'flex', gap: 8 }}>
        <Button onClick={save} disabled={busy || !title.trim() || !description.trim() || !link.trim()}>
          {busy ? 'Saving…' : 'Save tutorial'}
        </Button>
        <Button primary={false} onClick={onCancel}>Cancel</Button>
      </span>
    </div>
  )
}
