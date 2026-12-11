import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supportAPI } from '../../api/support'
import { useAuth } from '../../context/AuthContext'
import { useTabState } from '../../hooks/useTabState'
import { filterSystems, filterRequests, countRequests } from './supportFormat'
import { errText } from './supportUi'
import { Page, Empty, C } from './supportDesign'
import { SystemsList, RequestsList } from './SupportLists'
import SystemPage from './SystemPage'
import RequestPage from './RequestPage'
import TutorialsPage from './TutorialsPage'
import { NewRequestForm, NewSystemForm } from './SupportForms'

// SUPPORT HUB — James's Support Hub design (the "Support Hub-html" mockup).
//
// A hub of its own: the shell's top menu carries Business systems · Requests
// · Tutorials (DealHubShell's SUPPORT_TABS) and tells this page which one is
// open (`section`). This page holds what is open inside it — a system, a
// request or a form — and reports the menu's counts back (`onCounts`).
//
// Everything comes from /api/support (server routes/support.js), which only
// lets in the people named on the 'support' feature.

export default function SupportHubTab({ section = 'systems', reselect = 0, onSection = () => {}, onCounts = () => {} }) {
  const { location } = useAuth()
  const place = location?.name || 'Your account'

  // What is open: null (the section's list), { type: 'system'|'request', id },
  // { type: 'newSystem' }, or { type: 'newRequest', systemId? } — systemId
  // when it was raised from a business system's own page.
  const [record, setRecord] = useTabState('support', 'record', null)
  const [person, setPerson] = useTabState('support', 'person', '')
  const [reqStatus, setReqStatus] = useTabState('support', 'reqStatus', 'Active')

  const [state, setState] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const data = await supportAPI.state()
      setState(data)
      setError(null)
    } catch (err) {
      setError(errText(err))
    }
  }, [])
  useEffect(() => { load() }, [load])

  // A menu chip clicked: back to that section's list.
  const firstReselect = useRef(reselect)
  useEffect(() => {
    if (reselect !== firstReselect.current) setRecord(null)
  }, [reselect, setRecord])

  const people = state?.people || []
  const me = state?.me || null
  const who = !person || people.some((p) => p.id === person) ? person : ''

  const systems = useMemo(() => filterSystems(state?.systems, { person: who }), [state, who])
  const requests = useMemo(() => filterRequests(state?.requests, { person: who, status: reqStatus }), [state, who, reqStatus])
  const reqCounts = useMemo(() => countRequests(state?.requests, { person: who }), [state, who])

  // The menu's counts: every system, the requests still active, every tutorial.
  useEffect(() => {
    if (!state) return
    onCounts({
      systems: (state.systems || []).length,
      requests: (state.requests || []).filter((r) => r.status === 'Active').length,
      tutorials: (state.tutorials || []).length
    })
  }, [state, onCounts])

  const openSystem = (id) => { setRecord({ type: 'system', id }); onSection('systems') }
  const openRequest = (id) => { setRecord({ type: 'request', id }); onSection('requests') }
  const backTo = (s) => { setRecord(null); onSection(s) }
  const crumb = `${place} · Support hub`

  if (!state) {
    return (
      <Page>
        {error
          ? <Empty><span style={{ color: '#A4452C' }}>{error}</span></Empty>
          : <span style={{ fontSize: 15, color: C.muted }}>Loading the Support hub…</span>}
      </Page>
    )
  }

  let body
  if (record?.type === 'system') {
    body = (
      <SystemPage
        id={record.id} me={me} place={place}
        onBack={() => backTo('systems')} onOpenRequest={openRequest} onChanged={load}
        onNewRequest={() => setRecord({ type: 'newRequest', systemId: record.id })}
      />
    )
  } else if (record?.type === 'request') {
    body = (
      <RequestPage
        id={record.id} me={me} place={place}
        onBack={() => backTo('requests')} onOpenSystem={openSystem} onChanged={load}
      />
    )
  } else if (record?.type === 'newSystem') {
    body = (
      <NewSystemForm
        people={people} onCancel={() => backTo('systems')}
        onCreated={(id) => { load(); openSystem(id) }}
      />
    )
  } else if (record?.type === 'newRequest') {
    body = (
      <NewRequestForm
        systems={state.systems || []} systemId={record.systemId}
        backLabel={record.systemId ? record.systemId : 'Requests'}
        onCancel={record.systemId ? () => openSystem(record.systemId) : () => backTo('requests')}
        onCreated={(id) => { load(); openRequest(id) }}
      />
    )
  } else if (section === 'tutorials') {
    body = (
      <TutorialsPage
        tutorials={state.tutorials || []} systems={state.systems || []} requests={state.requests || []}
        me={me} crumb={crumb} onChanged={load}
      />
    )
  } else if (section === 'requests') {
    body = (
      <RequestsList
        crumb={crumb} requests={requests} systems={state.systems || []} counts={reqCounts}
        status={reqStatus} onStatus={setReqStatus}
        people={people} person={who} onPerson={setPerson}
        onOpen={openRequest} onNew={() => setRecord({ type: 'newRequest' })}
      />
    )
  } else {
    body = (
      <SystemsList
        crumb={crumb} systems={systems}
        people={people} person={who} onPerson={setPerson}
        onOpen={openSystem} onNew={me?.side === 'ej' ? () => setRecord({ type: 'newSystem' }) : null}
      />
    )
  }

  return (
    <Page>
      {error && <Empty><span style={{ color: '#A4452C' }}>{error}</span></Empty>}
      {body}
    </Page>
  )
}
