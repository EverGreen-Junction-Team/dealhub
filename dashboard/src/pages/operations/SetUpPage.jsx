import React, { useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { Card, Empty, Tone, errText, fmtLong, fmtTime, OpsSelect } from './opsKit'

// Set up — what Deal Hub found in this sub-account's CRM, and the sync.
// Nothing here changes GHL: the six objects are set up in GHL itself
// (Settings → Objects).

export default function SetUpPage({ say }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [syncing, setSyncing] = useState(false)

  const load = (refresh) => opsAPI.setup(refresh).then(setData).catch((e) => setError(errText(e)))
  useEffect(() => { load(false) }, [])

  const syncNow = async () => {
    setSyncing(true); setError(null)
    try {
      const r = await opsAPI.sync()
      const n = Object.values(r.stats || {}).reduce((s, x) => s + (x?.seen || 0), 0)
      say(`Synced ${n} records from your CRM`, 'done')
      await load(false)
    } catch (e) { setError(errText(e)) } finally { setSyncing(false) }
  }

  const sync = data?.sync
  return (
    <>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <p className="crumb">Operations hub</p>
          <h1 className="h1">Set up</h1>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => load(true)}>Check again</button>
          <button className="btn p" onClick={syncNow} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</button>
        </div>
      </header>
      {error && <div className="err">{error}</div>}
      <Card title="Last sync" sub="Changes made in your CRM arrive within seconds; a full sync also runs every night.">
        {!data ? <Empty>Loading…</Empty> : (
          <p style={{ margin: 0, fontSize: 14 }}>
            {sync?.lastSyncAt ? `${fmtLong(sync.lastSyncAt)}, ${fmtTime(sync.lastSyncAt)}` : 'Never'}
            {' '}<Tone tone={sync?.status === 'success' ? 'ok' : sync?.status ? 'wa' : 'gr'}>{sync?.status || 'not yet'}</Tone>
            {sync?.error && <span className="muted"> · {sync.error}</span>}
          </p>
        )}
      </Card>
      <Card title="Custom objects in your CRM" sub="The Operations Hub reads and writes these six objects. A missing field is hidden on the screens until it is added in your CRM.">
        <div className="row rh" style={{ gridTemplateColumns: COLS }}><span>Object</span><span>Found</span><span>Fields</span><span>Links</span><span>Records</span><span>Missing fields</span></div>
        {!data ? <Empty>Loading…</Empty> : data.objects.map((o) => (
          <div key={o.kind} className="row" style={{ gridTemplateColumns: COLS }}>
            <span><b>{o.label}</b><br /><span className="muted" style={{ fontSize: 12 }}>{o.objectKey}</span></span>
            <Tone tone={o.present ? 'ok' : 'bad'}>{o.present ? 'Found' : 'Not found'}</Tone>
            <span>{o.fields}</span>
            <span>{o.links}</span>
            <span>{o.records}</span>
            <span>{o.missing.length ? <span className="wa">{o.missing.join(', ')}</span> : <span className="ok">None</span>}</span>
          </div>
        ))}
      </Card>
      <OrdersCalendar say={say} />
      {data && (
        <Card title="Stages" sub="Read from each object's stage dropdown, in your CRM's order.">
          <p style={{ margin: 0, fontSize: 13.5 }}><b>Projects:</b> {data.stages.project.map((s) => s.label).join(' → ') || '–'}</p>
          <p style={{ margin: 0, fontSize: 13.5 }}><b>Remedials:</b> {data.stages.remedial.map((s) => s.label).join(' → ') || '–'}</p>
        </Card>
      )}
    </>
  )
}

/**
 * The Orders calendar: every order line with a delivery date (or, without
 * one, a needed-by date) is an all-day event on it, titled with the job
 * number so the install schedule and the job page show it as a delivery.
 */
function OrdersCalendar({ say }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { opsAPI.ordersCalendar().then(setD).catch((e) => setError(errText(e))) }, [])

  const pick = async (calendarId) => {
    setBusy(true); setError(null)
    try {
      const r = await opsAPI.setOrdersCalendar(calendarId)
      setD((was) => ({ ...was, ...r }))
      const res = r.result || {}
      if (res.failed?.length) setError(`${res.failed.length} order ${res.failed.length === 1 ? 'line' : 'lines'} could not be put on the calendar: ${res.failed[0].error}`)
      else say(calendarId ? `Orders calendar set · ${res.created || 0} added, ${res.updated || 0} moved, ${res.removed || 0} removed` : `Orders calendar cleared · ${res.removed || 0} removed`, 'done')
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }

  const cals = d?.calendars || []
  const chosen = cals.find((c) => c.id === d?.calendarId)
  return (
    <Card title="Orders calendar" sub="Each order line with a delivery date (or, until it has one, its needed-by date) shows as an all-day event on this calendar, titled with the job number, e.g. J000123 · Delivery · Larder doors. Use an Event calendar. Dates changed here or in your CRM move the event; a line deleted or left without a date removes it.">
      {error && <div className="err">{error}</div>}
      {!d ? (!error && <Empty>Loading…</Empty>) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <OpsSelect prefix="Calendar" value={d.calendarId || ''} width={280} disabled={busy} onChange={(v) => pick(v || null)}
            options={[{ value: '', label: 'None' }, ...cals.map((c) => ({ value: c.id, label: c.name }))]} />
          {busy ? <span className="muted">Updating the calendar…</span> : d.calendarId && (
            <span style={{ fontSize: 13.5 }}>
              {chosen ? <b>{chosen.name}</b> : 'A calendar no longer in your CRM'} · {d.events} {d.events === 1 ? 'event' : 'events'}
              {d.notOnCalendar > 0 && <> · <span className="wa">{d.notOnCalendar} dated {d.notOnCalendar === 1 ? 'line' : 'lines'} not on it yet</span>
                {' '}<button className="btn" onClick={() => pick(d.calendarId)}>Try again</button></>}
            </span>
          )}
          {d.calendars === null && <span className="muted">Your calendars could not be read just now.</span>}
        </div>
      )}
    </Card>
  )
}

const COLS = 'minmax(0,1.3fr) 100px 70px 70px 80px minmax(0,2fr)'
