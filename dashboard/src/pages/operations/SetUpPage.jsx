import React, { useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { Card, Empty, Tone, errText, fmtLong, fmtTime } from './opsKit'
import OrdersCalendarCard from './OrdersCalendarCard'

// Set up — what Deal Hub found in this sub-account's CRM, and the sync.
// Nothing here changes GHL: the six objects are set up in GHL itself
// (Settings → Objects). The Orders calendar card connects a Google account.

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
      <OrdersCalendarCard say={say} />
      <Card title="Custom objects in your CRM" sub="The Operations Hub reads and writes these six objects. A missing field is hidden on the screens until it is added in GHL.">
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
      {data && (
        <Card title="Stages" sub="Read from each object's stage dropdown, in GHL's order.">
          <p style={{ margin: 0, fontSize: 13.5 }}><b>Projects:</b> {data.stages.project.map((s) => s.label).join(' → ') || '–'}</p>
          <p style={{ margin: 0, fontSize: 13.5 }}><b>Remedials:</b> {data.stages.remedial.map((s) => s.label).join(' → ') || '–'}</p>
        </Card>
      )}
    </>
  )
}

const COLS = 'minmax(0,1.3fr) 100px 70px 70px 80px minmax(0,2fr)'
