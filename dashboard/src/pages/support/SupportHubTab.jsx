import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Select } from 'antd'
import { useTabState } from '../../hooks/useTabState'
import { Shell, LabelledControl, StateMessage } from '../shared/ListChrome'
import { supportAPI } from '../../api/support'
import { filterSystems, filterRequests, countRequests } from './supportFormat'
import { selectProps, errText, FilterPill } from './supportUi'
import { SystemsList, RequestsList } from './SupportLists'
import TutorialsPage from './TutorialsPage'
import SystemPage from './SystemPage'
import RequestPage from './RequestPage'
import { NewRequestForm, NewSystemForm } from './SupportForms'

// SUPPORT HUB — the shared space between Evergreen Junction and this
// client: business systems (things running in Claude), requests on them
// (issues and changes, each with a notice board and next steps per person)
// and tutorials. Server: routes/support.js, services/supportHub.js.
//
// Shown only to the people the 'support' feature names for this sub-account
// (session.features.support). The server refuses everyone else, so the tab
// being hidden is not the only guard.

const PAGES = [
  { id: 'systems', label: 'Business systems', icon: 'settings_suggest' },
  { id: 'requests', label: 'Requests', icon: 'support' },
  { id: 'tutorials', label: 'Tutorials', icon: 'school' }
]

export default function SupportHubTab() {
  // Where you are: a list ('systems' / 'requests' / 'tutorials'), one
  // record ('system' / 'request' with openId) or a form. Kept across tab
  // switches and reloads, like the other tabs' filters.
  const [page, setPage] = useTabState('support', 'page', 'systems')
  const [openId, setOpenId] = useTabState('support', 'openId', '')
  const [person, setPerson] = useTabState('support', 'person', '')
  const [reqStatus, setReqStatus] = useTabState('support', 'reqStatus', 'Active')

  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      const { data } = await supportAPI.state()
      setState(data)
      setError(null)
    } catch (err) {
      setError(errText(err))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { load() }, [load])

  const people = state?.people || []
  const me = state?.me || null
  const personKnown = !person || people.some((p) => p.id === person)
  const who = personKnown ? person : ''

  const systems = useMemo(() => filterSystems(state?.systems, { person: who }), [state, who])
  const requests = useMemo(() => filterRequests(state?.requests, { person: who, status: reqStatus }), [state, who, reqStatus])
  const reqCounts = useMemo(() => countRequests(state?.requests, { person: who }), [state, who])
  const counts = {
    systems: systems.length,
    requests: reqCounts.all,
    tutorials: (state?.tutorials || []).length
  }

  const go = (p, id = '') => { setPage(p); setOpenId(id) }
  const openSystem = (id) => go('system', id)
  const openRequest = (id) => go('request', id)
  // The list a record or form belongs to, for the sub-nav's highlight.
  const section = page === 'system' || page === 'newSystem' ? 'systems'
    : page === 'request' || page === 'newRequest' ? 'requests'
      : PAGES.some((p) => p.id === page) ? page : 'systems'

  const personOptions = [{ value: '', label: 'Everyone' }, ...people.map((p) => ({ value: p.id, label: p.name || p.email || p.id }))]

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
          <span className="ms" style={{ fontSize: 19, color: '#fff' }}>support_agent</span>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: '#fff' }}>Support hub</h2>
          {me && (
            <span style={{ marginLeft: 'auto', fontSize: 13, color: 'rgba(255,255,255,.85)' }}>
              Signed in as {me.name} · {me.side === 'ej' ? 'Evergreen Junction' : 'Client'}
            </span>
          )}
        </header>

        <nav aria-label="Support hub" className="pp-task-toolbar" style={{
          display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', padding: '12px 14px',
          background: 'var(--gray-100)', borderBottom: '1px solid var(--border-default)'
        }}>
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {PAGES.map((p) => {
              const on = section === p.id
              return (
                <button key={p.id} type="button" aria-current={on ? 'page' : undefined}
                  onClick={() => go(p.id)} style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 12px',
                    borderRadius: 'var(--radius-pill)', cursor: 'pointer', fontFamily: 'var(--font-sans)',
                    fontSize: 'var(--text-md)', fontWeight: 600,
                    border: on ? '1px solid var(--brand-primary)' : '1px solid var(--border-strong)',
                    background: on ? 'var(--brand-primary)' : '#fff',
                    color: on ? '#fff' : 'var(--text-heading)'
                  }}>
                  <span className="ms" style={{ fontSize: 17 }}>{p.icon}</span>
                  {p.label}
                  <span style={{
                    minWidth: 20, padding: '0 6px', borderRadius: 'var(--radius-pill)', fontSize: 12,
                    background: on ? 'rgba(255,255,255,.25)' : 'var(--gray-100)'
                  }}>{state ? counts[p.id] : '–'}</span>
                </button>
              )
            })}
          </span>
          {(section === 'systems' || section === 'requests') && (page === 'systems' || page === 'requests') && (
            <LabelledControl label="Person">
              <Select aria-label="Person" value={who} onChange={setPerson} options={personOptions}
                popupMatchSelectWidth={false} style={{ width: 210 }} showSearch optionFilterProp="label" {...selectProps} />
            </LabelledControl>
          )}
          {page === 'requests' && (
            <span role="group" aria-label="Request status" style={{ display: 'flex', gap: 6 }}>
              {['Active', 'Completed'].map((s) => (
                <FilterPill key={s} on={reqStatus === s} onClick={() => setReqStatus(s)}>
                  {s} <span style={{ opacity: 0.75 }}>{reqCounts[s]}</span>
                </FilterPill>
              ))}
            </span>
          )}
          {page === 'systems' && (
            <button type="button" onClick={() => go('newSystem')} style={newBtn}>
              <span className="ms" style={{ fontSize: 17 }}>add</span>New system
            </button>
          )}
          {page === 'requests' && (
            <button type="button" onClick={() => go('newRequest')} style={newBtn}>
              <span className="ms" style={{ fontSize: 17 }}>add</span>New request
            </button>
          )}
        </nav>

        <div style={{ padding: page === 'systems' || page === 'requests' ? 0 : '14px 16px' }}>
          {!state ? (
            <div style={{ padding: '0 14px' }}>
              <StateMessage loading={loading} error={error} loadingText="Loading the Support hub…" />
            </div>
          ) : (
            <>
              {error && <div style={{ padding: '0 14px' }}><StateMessage error={error} /></div>}
              {page === 'systems' && <SystemsList systems={systems} onOpen={openSystem} filtered={!!who} />}
              {page === 'requests' && (
                <RequestsList requests={requests} systems={state.systems} onOpen={openRequest}
                  status={reqStatus} filtered={!!who} />
              )}
              {page === 'tutorials' && <TutorialsPage tutorials={state.tutorials} me={me} onChanged={load} />}
              {page === 'system' && (
                <SystemPage key={openId} id={openId} me={me} onBack={() => go('systems')}
                  onOpenRequest={openRequest} onChanged={load} />
              )}
              {page === 'request' && (
                <RequestPage key={openId} id={openId} me={me} onBack={() => go('requests')}
                  onOpenSystem={openSystem} onChanged={load} />
              )}
              {page === 'newRequest' && (
                <NewRequestForm systems={state.systems} people={people}
                  onCancel={() => go('requests')}
                  onCreated={(id) => { load(); openRequest(id) }} />
              )}
              {page === 'newSystem' && (
                <NewSystemForm people={people}
                  onCancel={() => go('systems')}
                  onCreated={(id) => { load(); openSystem(id) }} />
              )}
            </>
          )}
        </div>
      </section>
    </Shell>
  )
}

const newBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 4, height: 34, padding: '0 12px', marginLeft: 'auto',
  border: 'none', borderRadius: 'var(--radius-md)', background: 'var(--brand-primary)', color: '#fff',
  fontFamily: 'var(--font-sans)', fontSize: 'var(--text-md)', fontWeight: 600, cursor: 'pointer'
}
