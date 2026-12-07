import React, { useRef, useState } from 'react'
import { Select } from 'antd'
import { supportAPI } from '../../api/support'
import { TUTORIAL_SECTIONS, TUTORIAL_SCOPES, groupTutorials, tutorialLinks, safeLink } from './supportFormat'
import { Button, Field, TextInput, TextArea, ErrorLine, selectProps, errText } from './supportUi'
import { Tag, PillButton, C } from './supportDesign'

// Tutorials, as the design has them: one green panel, the topics as links
// across the top, then each topic with its guides as cards. Each card says
// what the guide covers, opens it, and says which systems and requests link
// it. Evergreen Junction alone adds and edits them (the server refuses
// anyone else).

// Each topic's icon, as drawn in the design (24×24 stroke paths).
const ICONS = {
  'Communications': 'M3 6h18v12H3z M3 7l9 6 9-6',
  'Projects': 'M4 4h7v7H4z M13 4h7v4h-7z M13 11h7v9h-7z M4 14h7v6H4z',
  'Remedials': 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z',
  'Sales hub': 'M3 17l6-6 4 4 8-8 M15 7h6v6',
  'MCP connector': 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  'Claude artifacts': 'M3 5h18v14H3z M3 9h18 M8 14l2 2 4-4'
}
const FALLBACK_ICON = 'M4 4h16v16H4z'

function Icon({ section, size = 22 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" style={{
      fill: 'none', stroke: C.green, strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', flex: 'none'
    }}>
      <path d={ICONS[section] || FALLBACK_ICON} />
    </svg>
  )
}

export default function TutorialsPage({ tutorials, systems, requests, me, crumb, onChanged }) {
  const isEj = me?.side === 'ej'
  const [editing, setEditing] = useState(null) // null, 'new', or a tutorial
  const groups = groupTutorials(tutorials)
  const refs = useRef({})
  const guides = (n) => `${n} ${n === 1 ? 'guide' : 'guides'}`

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', gap: 28, background: C.tutBg,
      border: `1px solid ${C.tutLine}`, borderRadius: 14, padding: 32
    }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: '16px 32px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: '1 1 420px', minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 13, color: C.tutInk }}>{crumb}</p>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, lineHeight: 1.3, color: C.ink }}>Tutorials</h1>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: C.tutInk, maxWidth: 640 }}>
            Step-by-step guides for working in Claude and your system. Choose a topic, read what the guide covers, then open it.
          </p>
        </div>
        <span style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 14, color: C.tutInk }}>
            {guides(tutorials.length)} in {TUTORIAL_SECTIONS.length} topics
          </span>
          {isEj && editing !== 'new' && <PillButton onClick={() => setEditing('new')}>+ New tutorial</PillButton>}
        </span>
      </div>

      {editing && (
        <TutorialForm
          key={editing === 'new' ? 'new' : editing.id}
          tutorial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={() => { setEditing(null); onChanged() }}
        />
      )}

      <nav aria-label="Topics" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {groups.map((g) => (
          <button
            key={g.section} type="button"
            onClick={() => refs.current[g.section]?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: '8px 14px', borderRadius: 8,
              background: '#fff', border: `1px solid ${C.tutLine}`, color: C.ink, fontSize: 14, fontWeight: 500,
              cursor: 'pointer', fontFamily: 'var(--font-sans)'
            }}
          >
            <Icon section={g.section} size={18} />{g.section}
          </button>
        ))}
      </nav>

      {groups.map((g) => (
        <section key={g.section} ref={(el) => { refs.current[g.section] = el }} style={{ display: 'flex', flexDirection: 'column', gap: 14, scrollMarginTop: 80 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', paddingBottom: 10, borderBottom: `1px solid ${C.tutRule}` }}>
            <Icon section={g.section} />
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: C.ink }}>{g.section}</h2>
            {g.subtitle && <span style={{ fontSize: 14, color: C.tutInk }}>{g.subtitle}</span>}
            <span style={{ fontSize: 13.5, color: C.tutInk, marginLeft: 'auto' }}>{guides(g.tutorials.length)}</span>
          </div>
          {g.tutorials.length === 0 && <span style={{ fontSize: 14, color: C.tutInk }}>No tutorials in this section yet.</span>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
            {g.tutorials.map((t) => (
              <TutorialCard key={t.id} tutorial={t} links={tutorialLinks(t.id, systems, requests)}
                onEdit={isEj ? () => setEditing(t) : null} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function TutorialCard({ tutorial: t, links, onEdit }) {
  const href = safeLink(t.link)
  return (
    <div data-tutorial style={{
      display: 'flex', flexDirection: 'column', gap: 14, background: '#fff',
      border: `1px solid ${C.tutLine}`, borderRadius: 12, padding: 20
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 40, height: 40, borderRadius: 8, background: C.tutBg, flex: 'none' }}>
          <Icon section={t.section} />
        </span>
        <span style={{ fontSize: 13, fontWeight: 600, color: C.muted, flex: 1 }}>{t.id}</span>
        {onEdit && (
          <button type="button" onClick={onEdit} style={{
            border: 'none', background: 'none', padding: '4px 6px', cursor: 'pointer',
            color: C.green, fontWeight: 600, fontSize: 13, fontFamily: 'var(--font-sans)'
          }}>Edit</button>
        )}
        <Tag>{t.scope}</Tag>
      </div>
      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, lineHeight: 1.4, color: C.ink }}>{t.title}</h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>Description</span>
        <span style={{ fontSize: 14.5, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{t.description}</span>
      </div>
      <div style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
        gap: '4px 12px', paddingTop: 12, borderTop: `1px solid ${C.lineSoft}`
      }}>
        {href
          ? <a href={href} target="_blank" rel="noopener noreferrer" style={{ fontSize: 14.5, fontWeight: 600, color: C.green, textDecoration: 'none', padding: '10px 0' }}>Open guide →</a>
          : <span style={{ fontSize: 14, color: C.muted, padding: '10px 0' }}>No link yet</span>}
        <span style={{ fontSize: 13, color: C.muted }}>{links}</span>
      </div>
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
      display: 'grid', gap: 10, padding: 20, maxWidth: 640,
      border: `1px solid ${C.tutLine}`, borderRadius: 12, background: '#fff'
    }}>
      <strong style={{ fontSize: 16 }}>{tutorial ? `Edit ${tutorial.id}` : 'New tutorial'}</strong>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {!tutorial && (
          <Field label="Scope">
            <Select aria-label="Scope" value={scope} onChange={setScope} style={{ width: 220 }}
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
      <Field label="Description"><TextArea label="Description" value={description} onChange={setDescription} rows={3} /></Field>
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
