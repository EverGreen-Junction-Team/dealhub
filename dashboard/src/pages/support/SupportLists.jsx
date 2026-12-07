import React from 'react'
import { StateMessage, relativeTime } from '../shared/ListChrome'
import { IdTag, Pill, LinkButton } from './supportUi'

// The Business systems and Requests lists: one row per record — its id,
// title, a line about it, its kind, its status and "Open →".

function ListRow({ id, title, meta, kind, status, onOpen }) {
  return (
    <div role="listitem" style={{
      display: 'grid', gridTemplateColumns: 'minmax(56px, 70px) 1fr auto auto auto',
      gap: 14, alignItems: 'center', padding: '11px 16px',
      borderBottom: '1px solid var(--border-default)', fontSize: 'var(--text-md)'
    }}>
      <IdTag id={id} />
      <span style={{ minWidth: 0 }}>
        <LinkButton onClick={onOpen} style={{ color: 'var(--text-heading)' }}>{title}</LinkButton>
        {meta && (
          <span style={{ display: 'block', marginTop: 2, fontSize: 'var(--text-sm)', color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
            {meta}
          </span>
        )}
      </span>
      <Pill>{kind}</Pill>
      <Pill>{status}</Pill>
      <LinkButton onClick={onOpen}>Open →</LinkButton>
    </div>
  )
}

export function SystemsList({ systems, onOpen, filtered }) {
  if (!systems.length) {
    return (
      <div style={{ padding: '0 14px' }}>
        <StateMessage empty emptyIcon="settings_suggest"
          emptyText={filtered ? 'No business systems for this person.' : 'No business systems yet.'} />
      </div>
    )
  }
  return (
    <div role="list">
      {systems.map((s) => {
        const names = (s.peopleNames || []).join(', ')
        const meta = [
          names || 'No people yet',
          `${s.activeRequests || 0} active · ${s.completedRequests || 0} completed requests`
        ].join(' · ')
        return (
          <ListRow key={s.id} id={s.id} title={s.title} meta={meta}
            kind={s.systemType} status={s.status} onOpen={() => onOpen(s.id)} />
        )
      })}
    </div>
  )
}

export function RequestsList({ requests, systems, onOpen, status, filtered }) {
  if (!requests.length) {
    return (
      <div style={{ padding: '0 14px' }}>
        <StateMessage empty emptyIcon="support"
          emptyText={`No ${String(status || '').toLowerCase()} requests${filtered ? ' for this person' : ''}.`} />
      </div>
    )
  }
  const sysTitle = new Map((systems || []).map((s) => [s.id, s.title]))
  return (
    <div role="list">
      {requests.map((r) => {
        const open = (r.steps || []).filter((s) => s.status !== 'Done').length
        const meta = [
          sysTitle.get(r.systemId) || r.systemId,
          r.status === 'Active' ? `${open} ${open === 1 ? 'step' : 'steps'} open` : 'All steps done',
          r.lastActivity ? `last activity ${relativeTime(r.lastActivity)}` : null
        ].filter(Boolean).join(' · ')
        return (
          <ListRow key={r.id} id={r.id} title={r.title} meta={meta}
            kind={r.requestType} status={r.status} onOpen={() => onOpen(r.id)} />
        )
      })}
    </div>
  )
}
