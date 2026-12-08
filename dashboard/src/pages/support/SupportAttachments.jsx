import React, { useEffect, useRef, useState } from 'react'
import { supportAPI } from '../../api/support'
import { fileSize, sortAttachments, safeLink, ATTACH_LIMITS, ATTACH_ACCEPT } from './supportFormat'
import { errText } from './supportUi'
import { PillButton, Label, C } from './supportDesign'

// Files and links on a Support Hub post (server services/supportFiles.js).
//
//   AttachmentList  what a post carries: pictures as thumbnails, videos that
//                   play in the page, then files to download and links.
//   AttachBox       the "Attach" part of a new post or request: files upload
//                   straight away (so a long recording is not waiting on the
//                   Post button), links are added by hand. It reports
//                   { ids, links, uploading } to the form that posts them.
//
// File addresses are signed links from the server that last a day, so the
// page never keeps them: reopening the request fetches fresh ones.

const font = { fontFamily: 'var(--font-sans)' }

const PATHS = {
  clip: 'M21 11.5l-8.5 8.5a5 5 0 0 1-7-7l9-9a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4l8.3-8.3',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4'
}

function Icon({ name, size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" style={{
      fill: 'none', stroke: C.green, strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', flex: 'none'
    }}>
      <path d={PATHS[name]} />
    </svg>
  )
}

const rowStyle = {
  display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 12px',
  border: `1px solid ${C.line}`, borderRadius: 10, background: '#fff', fontSize: 14
}
const linkStyle = { color: C.green, fontWeight: 600, textDecoration: 'none', padding: '6px 0' }

/** What a post carries. Nothing at all renders nothing. */
export function AttachmentList({ attachments }) {
  const list = sortAttachments(attachments)
  if (!list.length) return null
  const images = list.filter((a) => a.kind === 'file' && a.isImage)
  const videos = list.filter((a) => a.kind === 'file' && a.isVideo)
  const rest = list.filter((a) => !(a.kind === 'file' && (a.isImage || a.isVideo)))
  return (
    <div data-attachments style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {images.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {images.map((a) => (
            <a key={a.id} href={a.url} target="_blank" rel="noopener noreferrer" title={`Open ${a.name}`}
              style={{ display: 'block', border: `1px solid ${C.line}`, borderRadius: 10, overflow: 'hidden', background: C.clientPost }}>
              <img src={a.url} alt={a.name} loading="lazy"
                style={{ display: 'block', maxHeight: 220, maxWidth: 'min(100%, 360px)', objectFit: 'contain' }} />
            </a>
          ))}
        </div>
      )}
      {videos.map((a) => (
        <div key={a.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 640 }}>
          <video src={a.url} controls preload="metadata" playsInline
            style={{ width: '100%', maxHeight: 400, borderRadius: 10, background: '#000' }} />
          <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 13, color: C.muted }}>
            <span>{a.name}{a.bytes ? ` · ${fileSize(a.bytes)}` : ''}</span>
            <a href={a.downloadUrl} style={{ ...linkStyle, padding: 0 }}>Download</a>
          </span>
        </div>
      ))}
      {rest.map((a) => (a.kind === 'link'
        ? (
          <div key={a.id} style={rowStyle}>
            <Icon name="link" />
            {safeLink(a.url)
              ? <a href={safeLink(a.url)} target="_blank" rel="noopener noreferrer" style={{ ...linkStyle, flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>{a.name} →</a>
              : <span style={{ flex: '1 1 200px' }}>{a.name}</span>}
          </div>
        )
        : (
          <div key={a.id} style={rowStyle}>
            <Icon name="file" />
            <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere', fontWeight: 600 }}>{a.name}</span>
            {a.bytes ? <span style={{ fontSize: 13, color: C.muted }}>{fileSize(a.bytes)}</span> : null}
            {a.contentType === 'application/pdf' && (
              <a href={a.url} target="_blank" rel="noopener noreferrer" style={linkStyle}>Open</a>
            )}
            <a href={a.downloadUrl} style={linkStyle}>Download</a>
          </div>
        )))}
    </div>
  )
}

let nextKey = 1

/**
 * The attach controls for one post or request. Remount it (change its key)
 * to start again once the post is written.
 */
export function AttachBox({ onChange, disabled, idPrefix = 'attach' }) {
  const [files, setFiles] = useState([]) // { key, name, size, status: 'uploading'|'done'|'error', progress, attachment?, error? }
  const [links, setLinks] = useState([]) // { url, name }
  const [linkDraft, setLinkDraft] = useState('')
  const [problem, setProblem] = useState(null)
  const input = useRef(null)
  const live = useRef(true)
  useEffect(() => () => { live.current = false }, [])

  useEffect(() => {
    onChange({
      ids: files.filter((f) => f.status === 'done').map((f) => f.attachment.id),
      links,
      uploading: files.some((f) => f.status === 'uploading'),
      count: files.filter((f) => f.status !== 'error').length + links.length
    })
  }, [files, links]) // eslint-disable-line react-hooks/exhaustive-deps

  const used = files.filter((f) => f.status !== 'error').length + links.length
  const room = ATTACH_LIMITS.maxPerPost - used

  const pick = async (chosen) => {
    setProblem(null)
    const list = Array.from(chosen || [])
    if (!list.length) return
    if (list.length > room) {
      setProblem(`A post can carry ${ATTACH_LIMITS.maxPerPost} files and links. Pick ${room > 0 ? `up to ${room} more` : 'fewer'}.`)
      return
    }
    const tooBig = list.find((f) => f.size > ATTACH_LIMITS.maxBytes)
    if (tooBig) {
      setProblem(`${tooBig.name} is over 100 MB. Trim the recording, or share it as a link instead.`)
      return
    }
    const batch = list.map((f) => ({ key: nextKey++, name: f.name, size: f.size, status: 'uploading', progress: 0 }))
    const keys = new Set(batch.map((b) => b.key))
    setFiles((cur) => [...cur, ...batch])
    const update = (fn) => { if (live.current) setFiles((cur) => cur.map((f) => (keys.has(f.key) ? fn(f) : f))) }
    try {
      const data = await supportAPI.upload(list, (p) => update((f) => ({ ...f, progress: p })))
      const got = data?.attachments || []
      if (!live.current) return
      setFiles((cur) => cur.map((f) => {
        if (!keys.has(f.key)) return f
        const i = batch.findIndex((b) => b.key === f.key)
        return got[i] ? { ...f, status: 'done', progress: 1, attachment: got[i] } : { ...f, status: 'error', error: 'Not saved' }
      }))
    } catch (err) {
      update((f) => ({ ...f, status: 'error', error: errText(err) }))
      if (live.current) setProblem(errText(err))
    }
  }

  const addLink = () => {
    const raw = linkDraft.trim()
    if (!raw) return
    let url
    try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) } catch { setProblem('That is not a web address.'); return }
    if (room <= 0) { setProblem(`A post can carry ${ATTACH_LIMITS.maxPerPost} files and links.`); return }
    if (links.some((l) => l.url === url.toString())) { setLinkDraft(''); return }
    setProblem(null)
    setLinks((cur) => [...cur, { url: url.toString(), name: '' }])
    setLinkDraft('')
  }

  const linkId = `${idPrefix}-link`
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {(files.length > 0 || links.length > 0) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {files.map((f) => (
            <div key={f.key} style={{ ...rowStyle, padding: '6px 10px' }}>
              <Icon name="clip" size={16} />
              <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>{f.name}</span>
              <span style={{ fontSize: 13, color: f.status === 'error' ? '#A4452C' : C.muted }}>
                {f.status === 'uploading' ? `Uploading ${Math.round((f.progress || 0) * 100)}%`
                  : f.status === 'error' ? 'Not uploaded' : fileSize(f.size)}
              </span>
              <RemoveButton label={`Remove ${f.name}`} disabled={disabled || f.status === 'uploading'}
                onClick={() => setFiles((cur) => cur.filter((x) => x.key !== f.key))} />
            </div>
          ))}
          {links.map((l) => (
            <div key={l.url} style={{ ...rowStyle, padding: '6px 10px' }}>
              <Icon name="link" size={16} />
              <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>{l.url}</span>
              <RemoveButton label={`Remove ${l.url}`} disabled={disabled}
                onClick={() => setLinks((cur) => cur.filter((x) => x.url !== l.url))} />
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
        <input
          ref={input} type="file" multiple accept={ATTACH_ACCEPT} hidden
          onChange={(e) => { pick(e.target.files); e.target.value = '' }}
        />
        <PillButton onClick={() => input.current?.click()} disabled={disabled || room <= 0}>
          <Icon name="clip" size={16} />Attach files
        </PillButton>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 260px' }}>
          <Label htmlFor={linkId}>Or add a link (Loom, YouTube, Drive…)</Label>
          <span style={{ display: 'flex', gap: 8 }}>
            <input
              id={linkId} type="url" value={linkDraft} placeholder="https://"
              disabled={disabled}
              onChange={(e) => setLinkDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink() } }}
              style={{
                flex: 1, minWidth: 0, fontSize: 14.5, padding: '10px 12px', minHeight: 44, boxSizing: 'border-box',
                border: `1px solid ${C.field}`, borderRadius: 8, color: C.ink, ...font
              }}
            />
            <PillButton onClick={addLink} disabled={disabled || !linkDraft.trim()}>Add link</PillButton>
          </span>
        </div>
      </div>
      <span style={{ fontSize: 13, color: C.muted }}>
        Screenshots, screen recordings, PDFs, documents and spreadsheets, up to 100 MB each.
      </span>
      {problem && <span role="alert" style={{ fontSize: 13.5, color: '#A4452C' }}>{problem}</span>}
    </div>
  )
}

function RemoveButton({ label, onClick, disabled }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} style={{
      border: 'none', background: 'none', cursor: disabled ? 'default' : 'pointer', color: C.muted,
      fontSize: 18, lineHeight: 1, padding: '6px 8px', minWidth: 32, minHeight: 32, opacity: disabled ? 0.5 : 1, ...font
    }}>×</button>
  )
}
