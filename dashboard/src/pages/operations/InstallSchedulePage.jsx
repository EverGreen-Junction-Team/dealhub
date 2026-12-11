import React, { useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import CalendarTab from '../tabs/CalendarTab'
import { useTabState } from '../../hooks/useTabState'
import { VISIT_TYPES, OTHER_JOB_VISIT, NOT_LINKED } from '../calendar/calendarJobs'
import { Card, Empty, Tone, fmtDay, datesIn, errText } from './opsKit'

// s23 · Install schedule — Deal Hub's own calendar, mounted for the
// Operations hub: fitters and painters by day (the People board), every
// booking coloured by visit type and opening its job, booking asks for the
// job and the visit. Below it, as the prototype has: what is booked but not
// ready, and what is still to book.
//
// The calendar is the same component as Deal Hub's Calendar tab — one set of
// bookings in GHL, two views of it — with its filters remembered apart.

export default function InstallSchedulePage({ onOpenJob, onBook, bookRequest, onBookRequestUsed, editRequest, onEditRequestUsed }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  // WHICH VISITS SHOW. null is all of them. Clicking a chip with nothing
  // picked shows that visit alone; after that each click adds or removes
  // one, and removing the last goes back to all. Remembered with the
  // calendar's other filters.
  const [visits, setVisits] = useTabState('install', 'visits', null)
  const toggleVisit = (key) => setVisits((cur) => {
    if (!cur) return [key]
    const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
    return next.length ? next : null
  })
  useEffect(() => {
    let live = true
    opsAPI.overview().then((d) => { if (live) setData(d) }).catch((e) => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [])

  const notReady = (data?.comingUp || []).filter((a) => !a.ready)
  const open = (job) => job && onOpenJob({ id: job.id, kind: job.kind })

  return (
    <>
      <div className="wrap" style={{ paddingBottom: 0 }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <p className="crumb">Operations hub</p>
            <h1 className="h1">Install schedule</h1>
            <p className="sub" style={{ marginTop: 4, maxWidth: 600 }}>
              Every booking is coloured by its <b>visit</b>, read from its title: <b>J000123 · 1st fix</b> is a 1st fix for J000123. Bookings made here are titled that way for you.
              Click a colour to show only those visits, point at a booking to see its visit and job, click it to edit it or open its job.
            </p>
          </div>
          {/* The key to the colours, as one small white card. Each chip is
              also a filter: click to show only that visit, click more to add
              them. Picked chips stay solid, the rest fade. */}
          <div
            role="group"
            aria-label="Show visits"
            style={{
              display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6,
              background: '#FFFFFF', border: '1px solid #E3E5EA', borderRadius: 10,
              padding: '8px 12px', fontSize: 12.5, color: '#3B4048', maxWidth: '100%'
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#5B6370' }}>Visit</span>
            {/* Other job visit too: a booking for a job whose title names no
                visit ("J000007") is drawn in its own pale green, and was
                missing here — so it had no key and could not be picked. */}
            {[...VISIT_TYPES, OTHER_JOB_VISIT, NOT_LINKED].map((v) => {
              const on = !visits || visits.includes(v.key)
              return (
                <button
                  key={v.key}
                  type="button"
                  aria-pressed={Boolean(visits) && on}
                  title={visits?.includes(v.key) ? `Hide ${v.label}` : visits ? `Also show ${v.label}` : `Show only ${v.label}`}
                  onClick={() => toggleVisit(v.key)}
                  style={{
                    display: 'inline-block', whiteSpace: 'nowrap', padding: '2px 8px', borderRadius: 6,
                    background: v.bar.fill, color: v.bar.text, border: v.bar.border || `1px solid ${v.bar.fill}`,
                    cursor: 'pointer', font: 'inherit', fontSize: 11.5, fontWeight: 600, lineHeight: 1.5,
                    opacity: on ? 1 : 0.35,
                    boxShadow: visits && on ? '0 0 0 2px #FFFFFF, 0 0 0 3px #1F2937' : 'none'
                  }}
                >
                  {v.label}
                </button>
              )
            })}
            {visits && (
              <button type="button" className="link" style={{ fontSize: 12, marginLeft: 2 }} onClick={() => setVisits(null)}>Show all</button>
            )}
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
        editRequest={editRequest}
        onEditRequestUsed={onEditRequestUsed}
        visitFilter={visits}
      />

      {/* A clear gap under the calendar: at 0 the cards sat almost on it. */}
      <div className="wrap" style={{ paddingTop: 20 }}>
        {error && <div className="err">{error}</div>}
        <div className="g12">
          <Card title="Not ready" sub="Booked in the next 14 days with something still outstanding" className={notReady.length ? 'alert' : ''} style={{ gridColumn: 'span 6' }}>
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
                  <span>{b.job?.number && b.what.startsWith(b.job.number) ? <><b>{b.job.number}</b>{b.what.slice(b.job.number.length)}</> : b.what}</span>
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
