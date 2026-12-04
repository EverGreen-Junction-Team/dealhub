import React, { useCallback, useMemo, useState } from 'react'
import { Select } from 'antd'
import { useTabState } from '../../hooks/useTabState'
import { usePagedList, useInfiniteScroll } from '../../hooks/usePagedList'
import { OwnerFilter, ALL, UNASSIGNED, useUsers } from '../shared/ListFilters'
import { Shell, LabelledControl, StateMessage, LoadMore, relativeTime } from '../shared/ListChrome'
import { auditAPI } from '../../api/audit'
import {
  HUBS, typeOptionsFor, KIND_OPTIONS, WHEN_OPTIONS, KIND_STYLE,
  fromFor, kindOf, actionLabel, typeName, typeIcon, changesOf
} from '../audit/auditFormat'

// AUDIT LOG — every change made through one hub, with who made it (server:
// services/auditLog.js, routes/audit.js). Each hub has its own: `hub` is
// 'deal_hub' or 'operations', from the menu it was opened from, and the
// list, the Type filter and the heading are that hub's only.
//
// Shown only to the people the 'audit' feature names for this sub-account
// (session.features.audit). The server refuses everyone else, so the tab
// being hidden is not the only guard.

const ukTime = (iso) => new Date(iso).toLocaleString('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit'
})

const selectProps = { popupClassName: 'pp-menu', styles: { root: { height: 34 } } }

export default function AuditLogTab({ hub = 'deal_hub', onOpenDeal, onOpenContact, onOpenBusiness }) {
  const own = HUBS[hub] ? hub : 'deal_hub'
  const typeOptions = useMemo(() => typeOptionsFor(own), [own])
  // The Type is remembered per hub; one from the other hub's list is dropped.
  const [savedType, setType] = useTabState('audit', `type:${own}`, '')
  const type = typeOptions.some((t) => t.value === savedType) ? savedType : ''
  const [kind, setKind] = useTabState('audit', 'kind', '')
  const [person, setPerson] = useTabState('audit', 'person', ALL)
  const [when, setWhen] = useTabState('audit', 'when', '30')
  const [recordId, setRecordId] = useTabState('audit', 'recordId', '')

  const users = useUsers()
  const nameOf = useMemo(() => {
    const byId = new Map(users.map((u) => [u.id, u.name || u.email]))
    return (id) => byId.get(id) || null
  }, [users])

  const fetchPage = useCallback(({ cursor }) => auditAPI.list({
    limit: 50, cursor,
    hub: own,
    type: type || undefined,
    kind: kind || undefined,
    userId: person === UNASSIGNED ? 'none' : (person || undefined),
    from: fromFor(when),
    entityId: recordId.trim() || undefined
  }), [own, type, kind, person, when, recordId])
  const { items, error, hasMore, loadingMore, loading, loadMore } =
    usePagedList({ fetchPage, key: 'entries', deps: [own, type, kind, person, when, recordId] })
  const sentinelRef = useInfiniteScroll(loadMore, { enabled: hasMore && !loadingMore })
  const entries = items || []

  const filtered = type || kind || person !== ALL || when !== '30' || recordId.trim()
  const clear = () => { setType(''); setKind(''); setPerson(ALL); setWhen('30'); setRecordId('') }

  return (
    <Shell>
      <section style={{
        border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)',
        boxShadow: 'var(--shadow-card)', background: '#fff', overflow: 'hidden'
      }}>
        <header style={{
          display: 'flex', alignItems: 'center', gap: 9, padding: '12px 16px',
          background: 'var(--audit-header)', borderBottom: '1px solid var(--audit-header-border)'
        }}>
          <span className="ms" style={{ fontSize: 19, color: '#fff' }}>history</span>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: '#fff' }}>Audit log · {HUBS[own].label}</h2>
          <span style={{ marginLeft: 'auto', fontSize: 13, color: 'rgba(255,255,255,.85)' }}>
            Who changed what, and when · UK time
          </span>
        </header>

        <div className="pp-task-toolbar" style={{
          display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', padding: '12px 14px',
          background: 'var(--gray-100)', borderBottom: '1px solid var(--border-default)'
        }}>
          <LabelledControl label="Type">
            <Select aria-label="Type" value={type} onChange={setType} options={typeOptions} popupMatchSelectWidth={false} style={{ width: 230 }} {...selectProps} />
          </LabelledControl>
          <LabelledControl label="Action">
            <Select aria-label="Action" value={kind} onChange={setKind} options={KIND_OPTIONS} style={{ width: 180 }} {...selectProps} />
          </LabelledControl>
          <LabelledControl label="Person">
            <OwnerFilter value={person} onChange={setPerson} label="Person" allLabel="Everyone" noneLabel="No user (system)" width={200} bare />
          </LabelledControl>
          <LabelledControl label="When">
            <Select aria-label="When" value={when} onChange={setWhen} options={WHEN_OPTIONS} style={{ width: 160 }} {...selectProps} />
          </LabelledControl>
          <LabelledControl label="Record ID">
            <input
              aria-label="Record ID"
              value={recordId}
              onChange={(e) => setRecordId(e.target.value)}
              placeholder={HUBS[own].idHint}
              style={{
                width: 230, height: 34, boxSizing: 'border-box', padding: '0 12px',
                border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-md)',
                background: '#fff', fontFamily: 'var(--font-sans)', fontSize: 'var(--text-md)'
              }}
            />
          </LabelledControl>
          {filtered && (
            <button type="button" onClick={clear} style={{
              height: 34, padding: '0 12px', border: 'none', background: 'transparent',
              color: 'var(--brand-primary)', fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font-sans)'
            }}>
              Clear filters
            </button>
          )}
        </div>

        <StateMessage
          loading={loading}
          error={error}
          empty={!loading && entries.length === 0}
          emptyIcon="history"
          emptyText="Nothing recorded for these filters. Changes are recorded from the day the audit log went live."
          loadingText="Loading the audit log…"
        />

        <div role="list" style={{ display: 'flex', flexDirection: 'column' }}>
          {entries.map((e) => (
            <AuditRow key={e.id} entry={e} nameOf={nameOf}
              onOpenDeal={onOpenDeal} onOpenContact={onOpenContact} onOpenBusiness={onOpenBusiness} />
          ))}
        </div>
        <LoadMore sentinelRef={sentinelRef} hasMore={hasMore} loadingMore={loadingMore}
          count={entries.length} noun="change" />
      </section>
    </Shell>
  )
}

function AuditRow({ entry: e, nameOf, onOpenDeal, onOpenContact, onOpenBusiness }) {
  const [open, setOpen] = useState(false)
  const kind = kindOf(e)
  const tone = KIND_STYLE[kind]
  // The server names the people inside this row (agency users and others
  // the sub-account's own list does not hold).
  const nameIn = (id) => nameOf(id) || e.names?.[id] || null
  const changes = changesOf(e, nameIn)
  const who = e.userName || nameOf(e.userId) || (e.userId ? e.userId : 'System')
  const opener = !e.recordGone && e.entityId && e.hub !== 'operations'
    ? ({ deal: onOpenDeal, contact: onOpenContact, business: onOpenBusiness })[e.entityType]
    : null
  const label = e.recordLabel || e.entityId || '—'

  return (
    <div role="listitem" data-audit-row style={{
      display: 'grid', gridTemplateColumns: 'minmax(150px, 170px) minmax(140px, 180px) minmax(150px, 190px) 1fr',
      gap: 14, alignItems: 'start', padding: '11px 16px',
      borderBottom: '1px solid var(--border-default)', fontSize: 'var(--text-md)'
    }}>
      <span title={ukTime(e.at)}>
        <span style={{ display: 'block', color: 'var(--text-heading)', fontVariantNumeric: 'tabular-nums' }}>{ukTime(e.at)}</span>
        <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{relativeTime(e.at)}</span>
      </span>

      <span style={{ color: 'var(--text-heading)', fontWeight: 500, overflowWrap: 'anywhere' }}>{who}</span>

      <span>
        <span style={{
          display: 'inline-block', padding: '2px 9px', borderRadius: 'var(--radius-pill)',
          background: tone.bg, color: tone.fg, fontSize: 'var(--text-sm)', fontWeight: 600
        }}>
          {actionLabel(e)}
        </span>
      </span>

      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className="ms" style={{ fontSize: 16, color: 'var(--text-muted)' }}>{typeIcon(e)}</span>
          <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{typeName(e.entityType)}</span>
          {opener ? (
            <button type="button" onClick={() => opener(e.entityId)} style={{
              border: 'none', background: 'none', padding: 0, cursor: 'pointer',
              color: 'var(--brand-primary)', fontWeight: 600, fontFamily: 'var(--font-sans)',
              fontSize: 'var(--text-md)', textAlign: 'left'
            }}>{label}</button>
          ) : (
            <span style={{ color: 'var(--text-heading)', fontWeight: 600 }}>{label}</span>
          )}
          {e.recordGone && (
            <span style={{ fontSize: 'var(--text-sm)', color: '#b42318', fontWeight: 600 }}>deleted</span>
          )}
        </span>
        {changes.length > 0 && (
          <span style={{ display: 'block', marginTop: 4, color: 'var(--text-body)', fontSize: 'var(--text-sm)' }}>
            {(open ? changes : changes.slice(0, 3)).map((c, i) => (
              <span key={i} style={{ display: 'block', overflowWrap: 'anywhere' }}>
                <span style={{ color: 'var(--text-muted)' }}>{c.label}:</span> {c.value}
              </span>
            ))}
          </span>
        )}
        <button type="button" onClick={() => setOpen((v) => !v)} style={{
          marginTop: 4, border: 'none', background: 'none', padding: 0, cursor: 'pointer',
          color: 'var(--text-muted)', fontSize: 'var(--text-sm)', fontFamily: 'var(--font-sans)'
        }}>
          {open ? 'Hide details' : (changes.length > 3 ? `Show all ${changes.length} fields` : 'Details')}
        </button>
        {open && (
          <span style={{ display: 'block', marginTop: 4, fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
            {e.entityId && <span style={{ display: 'block' }}>ID: <code>{e.entityId}</code></span>}
            {e.userId && who !== e.userId && <span style={{ display: 'block' }}>User ID: <code>{e.userId}</code></span>}
            <span style={{ display: 'block' }}>{e.method} {e.path} · {e.status}{e.hub === 'operations' ? ' · Operations hub' : ''}</span>
          </span>
        )}
      </span>
    </div>
  )
}
