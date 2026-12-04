import React, { useCallback, useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { Card, Empty, Tone, errText, fmtLong, fmtTime, opsConfirm } from './opsKit'

// ORDERS CALENDAR — every order line's date as an all-day event in a Google
// calendar (Blakes, 5 Dec 2026): "J000123 – Kitchen cooker" on its Order by
// date, or its Needed by date when there is no Order by date.
//
// One Google account per sub-account. The client creates a calendar called
// "Orders" in it and picks it here; the main calendar is never offered,
// because order dates must never land there. One way only: the hub writes.

export default function OrdersCalendarCard({ say }) {
  const [status, setStatus] = useState(null)
  const [calendars, setCalendars] = useState(null)
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const s = await opsAPI.google()
      setStatus(s)
      setPicked(s.calendarId || '')
      if (s.connected && !s.needsReconnect) {
        const r = await opsAPI.googleCalendars().catch((e) => { setError(errText(e)); return null })
        setCalendars(r?.calendars || [])
      } else setCalendars(null)
    } catch (e) { setError(errText(e)) }
  }, [])

  useEffect(() => { load() }, [load])

  // The sign-in pop-up says when it is done; a focus back on the hub covers
  // a pop-up that could not reach this window.
  useEffect(() => {
    const onMessage = (e) => { if (e?.data?.type === 'pp-google-calendar') load() }
    const onFocus = () => { if (busy === 'connect') { setBusy(null); load() } }
    window.addEventListener('message', onMessage)
    window.addEventListener('focus', onFocus)
    return () => { window.removeEventListener('message', onMessage); window.removeEventListener('focus', onFocus) }
  }, [load, busy])

  const connect = async () => {
    setError(null)
    // Opened before the request, inside the click: a pop-up opened after an
    // await is blocked by most browsers.
    const win = window.open('', 'pp-google-calendar', 'width=520,height=680')
    setBusy('connect')
    try {
      const { url } = await opsAPI.googleConnectUrl()
      if (win) win.location.href = url
      else window.location.assign(url)
    } catch (e) {
      if (win) win.close()
      setBusy(null)
      setError(errText(e))
    }
  }

  const save = async () => {
    setBusy('save'); setError(null)
    try {
      const r = await opsAPI.googleSetCalendar(picked)
      setStatus(r.status)
      say(sentText(r, 'Calendar saved'), 'done')
    } catch (e) { setError(errText(e)) } finally { setBusy(null) }
  }

  const syncNow = async () => {
    setBusy('sync'); setError(null)
    try {
      const r = await opsAPI.googleSync()
      setStatus(r.status)
      say(sentText(r, 'Orders calendar is up to date'), 'done')
    } catch (e) { setError(errText(e)) } finally { setBusy(null) }
  }

  const disconnect = () => opsConfirm({
    title: 'Disconnect the Google account?',
    content: 'Order dates stop going to Google. Events already in the calendar stay there.',
    okText: 'Disconnect',
    okButtonProps: { danger: true },
    onOk: async () => {
      try {
        const r = await opsAPI.googleDisconnect()
        setStatus(r.status); setCalendars(null); setPicked('')
        say('Google account disconnected', 'done')
      } catch (e) { setError(errText(e)) }
    }
  })

  const sub = 'Each order line\'s date as an all-day event in a separate Google calendar, titled with the job reference, e.g. "J000123 – Kitchen cooker". Uses the Order by date, or Needed by when there is none.'

  if (!status) return <Card title="Orders calendar in Google" sub={sub}>{error ? <div className="err">{error}</div> : <Empty>Loading…</Empty>}</Card>

  if (!status.configured) {
    return (
      <Card title="Orders calendar in Google" sub={sub}>
        <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Google sign-in is not set up on the server yet.</p>
      </Card>
    )
  }

  const choices = (calendars || []).filter((c) => !c.primary)
  const changed = picked && picked !== status.calendarId

  return (
    <Card title="Orders calendar in Google" sub={sub}>
      {error && <div className="err">{error}</div>}
      {!status.connected || status.needsReconnect ? (
        <div style={{ display: 'grid', gap: 10, justifyItems: 'start' }}>
          {status.needsReconnect
            ? <p style={{ margin: 0, fontSize: 13.5 }}><Tone tone="wa">Signed out</Tone> Google signed {status.email || 'the account'} out. Connect it again to keep order dates going.</p>
            : <p style={{ margin: 0, fontSize: 13.5 }}>First create a calendar called <b>Orders</b> in Google Calendar, then connect the Google account it belongs to.</p>}
          <button className="btn p" onClick={connect} disabled={busy === 'connect'}>{busy === 'connect' ? 'Waiting for Google…' : status.needsReconnect ? 'Connect again' : 'Connect Google account'}</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 13.5 }}>Connected as <b>{status.email || 'a Google account'}</b></p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="sel" aria-label="Calendar for order dates" value={picked} onChange={(e) => setPicked(e.target.value)}
              style={{ maxWidth: 320 }} disabled={!calendars}>
              <option value="">{calendars ? (choices.length ? 'Pick a calendar…' : 'No calendar besides the main one') : 'Loading calendars…'}</option>
              {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="btn p" onClick={save} disabled={!changed || busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
          </div>
          {calendars && !choices.length && (
            <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Order dates never go in the main calendar. Create a calendar called "Orders" in Google Calendar, then reload this page.</p>
          )}
          {status.calendarId && (
            <p style={{ margin: 0, fontSize: 13.5 }}>
              <Tone tone={status.error ? 'wa' : 'ok'}>{status.error ? 'Needs a look' : 'On'}</Tone>{' '}
              {status.events} order date{status.events === 1 ? '' : 's'} in <b>{status.calendarName || 'the calendar'}</b>
              {status.lastSyncAt && <span className="muted"> · last sent {fmtLong(status.lastSyncAt)}, {fmtTime(status.lastSyncAt)}</span>}
              {status.error && <><br /><span style={{ color: '#7A5300', fontSize: 13 }}>{status.error}</span></>}
            </p>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            {status.calendarId && <button className="btn" onClick={syncNow} disabled={busy === 'sync'}>{busy === 'sync' ? 'Sending…' : 'Send now'}</button>}
            <button className="btn" onClick={disconnect}>Disconnect</button>
          </div>
        </div>
      )}
    </Card>
  )
}

/** "3 added, 1 changed" after a save or Send now. Pure. */
export function sentText(r, fallback) {
  if (r?.skipped) return fallback
  const parts = [
    r?.created && `${r.created} added`,
    r?.updated && `${r.updated} changed`,
    r?.deleted && `${r.deleted} removed`,
    r?.failed && `${r.failed} not sent`
  ].filter(Boolean)
  return parts.length ? `Orders calendar: ${parts.join(', ')}` : fallback
}
