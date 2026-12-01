import React, { useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import CalendarTab from '../tabs/CalendarTab'
import { VISIT_TYPES, NOT_LINKED } from '../calendar/calendarJobs'
import { Card, Empty, Tone, fmtDay, datesIn, errText } from './opsKit'

// s23 · Install schedule — Deal Hub's own calendar, mounted for the
// Operations hub: fitters and painters by day (the People board), every
// booking coloured by visit type and opening its job, booking asks for the
// job and the visit. Below it, as the prototype has: what is booked but not
// ready, and what is still to book.
//
// The calendar is the same component as Deal Hub's Calendar tab — one set of
// bookings in GHL, two views of it — with its filters remembered apart.

export default function InstallSchedulePage({ onOpenJob, onBook, bookRequest, onBookRequestUsed }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let live = true
    opsAPI.overview().then((d) => { if (live) setData(d) }).catch((e) => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [])

  const notReady = (data?.comingUp || []).filter((a) => !a.ready)
  const open = (job) => job && onOpenJob({ id: job.id, kind: job.kind })

  return (
    <>
      {/* Full width and the calendar's own 20px sides, so the heading lines
          up with the toolbar and grid under it rather than sitting in the
          other pages' centred frame. */}
      <div className="wrap" style={{ maxWidth: 'none', padding: '20px 20px 0' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <p className="crumb">Operations hub</p>
            <h1 className="h1">Install schedule</h1>
            <p className="sub" style={{ marginTop: 4, maxWidth: 560 }}>
              Bookings whose title carries a job number belong to that job — bookings made here are titled that way for you. Click one to open its job.
            </p>
          </div>
          {/* The key to the colours, as one small white card rather than a
              row of loose dots on the grey: it is reference, read once,
              so it sits to the side and stays quiet. */}
          <div
            aria-label="Visit colours"
            style={{
              display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px',
              background: '#FFFFFF', border: '1px solid #E3E5EA', borderRadius: 10,
              padding: '8px 12px', fontSize: 12.5, color: '#3B4048', maxWidth: '100%'
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#5B6370' }}>Visit</span>
            {[...VISIT_TYPES, NOT_LINKED].map((v) => (
              <span key={v.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: v.colour, display: 'inline-block' }} />
                {v.label}
              </span>
            ))}
          </div>
        </header>
      </div>

      <CalendarTab
        stateKey="install"
        defaultView="people"
        withJobs
        install
        onOpenJob={(j) => onOpenJob({ id: j.id, kind: j.kind })}
        bookRequest={bookRequest}
        onBookRequestUsed={onBookRequestUsed}
      />

      <div className="wrap" style={{ maxWidth: 'none', padding: '0 20px 32px' }}>
        {error && <div className="err">{error}</div>}
        <div className="g12">
          <Card title="Not ready" sub="Booked in the next 14 days with something still outstanding" style={{ gridColumn: 'span 6' }}>
            <div className="row rh" style={{ gridTemplateColumns: '1fr 110px 80px' }}><span>Job and problem</span><span>Visit</span><span /></div>
            {!data ? <Empty>Loading…</Empty> : notReady.length === 0 ? <Empty>Everything booked in the next 14 days is ready.</Empty>
              : notReady.map((a) => (
                <div key={a.id} className="row" style={{ gridTemplateColumns: '1fr 110px 80px' }}>
                  <span><b>{a.job.number}</b> · {datesIn(a.readyLabel)}</span>
                  <span>{fmtDay(a.startsAt)}</span>
                  <span><button className="ib" onClick={() => open(a.job)}>Open</button></span>
                </div>
              ))}
          </Card>
          <Card title="Still to book" sub="Services not booked, and remedials ready to book" style={{ gridColumn: 'span 6' }}>
            <div className="row rh" style={{ gridTemplateColumns: '1fr 80px' }}><span>What</span><span /></div>
            {!data ? <Empty>Loading…</Empty> : data.stillToBook.length === 0 ? <Empty>Nothing waiting to be booked.</Empty>
              : data.stillToBook.map((b, i) => (
                <div key={i} className="row" style={{ gridTemplateColumns: '1fr 80px' }}>
                  <span>{b.what}</span>
                  <span><button className="ib" onClick={() => onBook(b.job, b.kind === 'remedial' ? 'Fitter visit' : b.what.replace(`${b.job.number} · `, ''))}>Book</button></span>
                </div>
              ))}
            {data && <p className="sub"><Tone tone="gr">Tip</Tone> Booking from here fills in the job, the visit and the customer.</p>}
          </Card>
        </div>
      </div>
    </>
  )
}
