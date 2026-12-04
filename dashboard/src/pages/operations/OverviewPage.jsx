import React, { useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import MarkdownAnswer from '../dealhub/MarkdownAnswer'
import { remedialBadge } from './remedialGroups'
import { Card, Chips, Empty, Tone, fmtDay, fmtDM, fmtLong, fmtMoney, greeting, firstName, datesIn, errText } from './opsKit'

// s2 · Operations overview — this week across every job.

export default function OverviewPage({ meName, onOpenJob, onNavigate, onBook }) {
  const [mine, setMine] = useState(false)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  // Which Needs attention rows have their other problems open.
  const [openMore, setOpenMore] = useState(() => new Set())

  useEffect(() => {
    let live = true
    setError(null)
    opsAPI.overview({ mine }).then((d) => { if (live) setData(d) }).catch((e) => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [mine])

  const k = data?.kpis
  const open = (job, tab) => job && onOpenJob({ id: job.id, kind: job.kind, tab })
  // Each action opens the job where that action is done, as on the job's own
  // Needs attention card — not on Overview, one more click away.
  const tabFor = (type) => (type === 'order' ? 'orders' : type === 'task' ? 'tasks' : type === 'update' ? 'activity' : type === 'payment' ? 'money' : undefined)
  const jobLink = (job) => <button className="link" onClick={() => open(job)}><b>{job.number}</b></button>
  const name = firstName(data?.me?.name || meName)

  return (
    <>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <p className="crumb">Operations hub · {fmtLong(new Date())}</p>
          <h1 className="h1">{greeting()}{name ? `, ${name}` : ''}</h1>
        </div>
        <Chips value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')}
          options={[{ value: 'mine', label: 'My jobs' }, { value: 'all', label: 'All jobs' }]} />
      </header>

      {error && <div className="err">{error}</div>}

      <div className="kpis">
        <Kpi label="Live projects" n={k?.liveProjects} sub={k ? `of ${k.totalProjects}` : ''} onClick={() => onNavigate('opsProjects')} />
        <Kpi label="1st fixes · next 14 days" n={k?.firstFixes} sub={k ? `${k.firstFixesNotReady} not ready` : ''} onClick={() => onNavigate('opsSchedule')} />
        <Kpi label="Deliveries at risk" n={k?.deliveriesAtRisk} sub="not confirmed or overdue" color={k?.deliveriesAtRisk ? '#8C1D13' : null} onClick={() => onNavigate('opsProjects')} />
        <Kpi label="Still to book" n={k?.stillToBook} sub="visits and services" onClick={() => onNavigate('opsSchedule')} />
        <Kpi label="Open remedials" n={k?.openRemedials} sub={k ? `${k.readyToBook} ready to book` : ''} onClick={() => onNavigate('opsRemedials')} />
        <Kpi label="Client updates due" n={k?.clientUpdatesDue} sub="projects and remedials" color={k?.clientUpdatesDue ? '#7A5300' : null} onClick={() => onNavigate('opsProjects')} />
      </div>

      <div className="g12">
        <Card title="1 · Needs attention now" style={{ gridColumn: 'span 8', borderColor: '#E7A8A1' }}
          actions={<button className="link" onClick={() => onNavigate('opsProjects')}>Projects with problems →</button>}>
          <div className="row rh" style={{ gridTemplateColumns: '150px 1fr 160px' }}><span>Job</span><span>Problem</span><span>Deadline</span></div>
          {!data ? <Empty>Loading…</Empty> : data.needsAttention.length === 0 ? <Empty>Nothing needs attention right now.</Empty>
            : data.needsAttention.map((a, i) => (
              <React.Fragment key={i}>
                <div className="row" style={{ gridTemplateColumns: '150px 1fr 160px' }}>
                  <button className="link" onClick={() => open(a.job, tabFor(a.type))}>{a.job.number}</button>
                  {/* "+N more" opens the job's other problems here: it was
                      plain text, so they were only seen inside the job. */}
                  <span>{datesIn(a.problem)}{a.more > 0 && (
                    <> · <button type="button" className="link" style={{ fontWeight: 500 }} aria-expanded={openMore.has(i)}
                      onClick={() => setOpenMore((p) => { const n = new Set(p); if (n.has(i)) n.delete(i); else n.add(i); return n })}>
                      {openMore.has(i) ? 'Show less' : `+${a.more} more`}
                    </button></>
                  )}</span>
                  <span>{datesIn(a.deadlineLabel)}</span>
                </div>
                {openMore.has(i) && (a.others || []).map((o, k) => (
                  <div key={`${i}-${k}`} className="row" style={{ gridTemplateColumns: '150px 1fr 160px', background: '#FAFAFB' }}>
                    <span />
                    <button type="button" className="link" style={{ fontWeight: 400, textAlign: 'left' }} onClick={() => open(a.job, tabFor(o.type))}>{datesIn(o.problem)}</button>
                    <span>{datesIn(o.deadlineLabel)}</span>
                  </div>
                ))}
              </React.Fragment>
            ))}
        </Card>

        <Card title="2 · Still to book" style={{ gridColumn: 'span 4' }}>
          <div className="row rh" style={{ gridTemplateColumns: '1fr 80px' }}><span>What</span><span /></div>
          {!data ? <Empty>Loading…</Empty> : data.stillToBook.length === 0 ? <Empty>Nothing waiting to be booked.</Empty>
            : data.stillToBook.map((b, i) => (
              <div key={i} className="row" style={{ gridTemplateColumns: '1fr 80px' }}>
                <span>{b.job?.number && b.what.startsWith(b.job.number) ? <>{jobLink(b.job)}{b.what.slice(b.job.number.length)}</> : b.what}</span>
                <span><button className="ib" onClick={() => onBook ? onBook(b.job, b.kind === 'remedial' ? 'Fitter visit' : b.what.replace(`${b.job.number} · `, '')) : open(b.job)}>Book</button></span>
              </div>
            ))}
        </Card>

        <Card title="3 · Coming up · next 14 days" style={{ gridColumn: 'span 8' }}
          sub="Calendar bookings whose title carries the job number"
          actions={<button className="link" onClick={() => onNavigate('opsSchedule')}>Install schedule →</button>}>
          <div className="row rh" style={{ gridTemplateColumns: '130px 1fr 100px 100px 190px' }}><span>Job</span><span>Visit</span><span>Date</span><span>Team</span><span>Ready?</span></div>
          {!data ? <Empty>Loading…</Empty> : data.comingUp.length === 0 ? <Empty>No bookings in the next 14 days carry a job number.</Empty>
            : data.comingUp.map((a) => (
              <div key={a.id} className="row" style={{ gridTemplateColumns: '130px 1fr 100px 100px 190px' }}>
                <button className="link" onClick={() => open(a.job)}>{a.job.number}</button>
                <span>{a.title.replace(a.job.number, '').replace(/^[\s·:–-]+/, '') || a.title}</span>
                <span>{fmtDay(a.startsAt)}</span>
                <span>{a.team || '–'}</span>
                <span><span className={a.readyTone || (a.ready ? 'ok' : 'wa')} style={{ whiteSpace: 'normal' }}>{datesIn(a.readyLabel)}</span></span>
              </div>
            ))}
        </Card>

        <Card title="4 · Client updates due" style={{ gridColumn: 'span 4' }}>
          <div className="row rh" style={{ gridTemplateColumns: '1fr' }}><span>Who is waiting</span></div>
          {!data ? <Empty>Loading…</Empty> : data.clientUpdates.length === 0 ? <Empty>No client updates due.</Empty>
            : data.clientUpdates.map((u, i) => (
              <div key={i} className="row" style={{ gridTemplateColumns: '1fr' }}>
                <span>{jobLink(u.job)} · {u.last ? `last update ${fmtDM(u.last)}` : `due ${fmtDM(u.due)}`}</span>
              </div>
            ))}
        </Card>

        <Card title="5 · Remedials needing action" style={{ gridColumn: 'span 6' }}
          actions={<button className="link" onClick={() => onNavigate('opsRemedials')}>All remedials →</button>}>
          <div className="row rh" style={{ gridTemplateColumns: '150px 1fr 130px' }}><span>Ref</span><span>Issue</span><span>Status</span></div>
          {!data ? <Empty>Loading…</Empty> : data.remedials.length === 0 ? <Empty>No open remedials.</Empty>
            : data.remedials.map((r) => (
              <div key={r.job.id} className="row" style={{ gridTemplateColumns: '150px 1fr 130px' }}>
                <button className="link" onClick={() => open(r.job)}>{r.job.number}</button>
                <span>{r.issue || '–'}</span>
                {(() => { const b = remedialBadge({ stageLabel: r.status, daysOpen: r.daysOpen, visit: r.visit }); return <Tone tone={b.tone}>{b.text}</Tone> })()}
              </div>
            ))}
        </Card>

        <Card title="6 · Invoices this month" chip="Finance and directors only" sub="Order and final invoices dated this month" style={{ gridColumn: 'span 6' }}>
          <div className="row rh" style={{ gridTemplateColumns: '150px 1fr 110px 130px' }}><span>Job</span><span>Invoice</span><span>Expected</span><span>Status</span></div>
          {!data ? <Empty>Loading…</Empty> : data.invoices.length === 0 ? <Empty>No invoices dated this month.</Empty>
            : data.invoices.map((v, i) => (
              <div key={i} className="row" style={{ gridTemplateColumns: '150px 1fr 110px 130px' }}>
                <button className="link" onClick={() => open(v.job)}>{v.job.number}</button>
                <span>{v.invoice}{v.amount != null ? ` · ${fmtMoney(v.amount)}` : ''}</span>
                <span>{fmtDM(v.date)}</span>
                <Tone tone={v.state === 'paid' ? 'ok' : v.state === 'raised' ? 'bad' : 'gr'}>{v.status}</Tone>
              </div>
            ))}
        </Card>

        <Card title="Ask about any job" sub="Answers from the Operations hub's own data — projects, remedials, tasks, orders, time and bookings. It reads; it never changes anything." style={{ gridColumn: '1 / -1' }}>
          <AskOps onOpenJob={onOpenJob} />
        </Card>
      </div>
    </>
  )
}

function Kpi({ label, n, sub, onClick, color }) {
  return (
    <button type="button" className="kpi" onClick={onClick} style={onClick ? undefined : { cursor: 'default' }}>
      <p className="kl">{label}</p>
      <p className="kn" style={color ? { color } : undefined}>{n ?? '–'}</p>
      <p className="ks">{sub}</p>
    </button>
  )
}

// The hub's own assistant (POST /api/ops/ask). A short thread: each answer
// can be followed up, and the jobs it names open from chips under it.
function AskOps({ onOpenJob }) {
  const [question, setQuestion] = useState('')
  const [thread, setThread] = useState([])
  const [busy, setBusy] = useState(false)
  const ask = async (e) => {
    e.preventDefault()
    const q = question.trim()
    if (!q || busy) return
    const history = thread.flatMap((t) => [{ role: 'user', text: t.q }, ...(t.a ? [{ role: 'assistant', text: t.a }] : [])])
    setThread((t) => [...t, { q, a: null, jobs: [], error: null }])
    setQuestion('')
    setBusy(true)
    try {
      const r = await opsAPI.ask(q, history)
      setThread((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, a: r.answer, jobs: r.jobs || [] } : x)))
    } catch (err) {
      setThread((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, error: errText(err) } : x)))
    } finally { setBusy(false) }
  }
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {thread.map((t, i) => (
        <div key={i} style={{ display: 'grid', gap: 6 }}>
          <div style={{ justifySelf: 'end', maxWidth: '80%', background: '#24543F', color: '#fff', borderRadius: '12px 12px 2px 12px', padding: '8px 12px', fontSize: 14 }}>{t.q}</div>
          <div style={{ background: '#F7F8FA', border: '1px solid #E3E5EA', borderRadius: '12px 12px 12px 2px', padding: '10px 14px', fontSize: 14, minWidth: 0 }}>
            {t.error ? <span style={{ color: '#8C1D13' }}>{t.error}</span>
              : t.a == null ? <span className="muted">Looking through the Operations hub…</span>
              : <MarkdownAnswer text={t.a} />}
            {t.jobs?.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {t.jobs.map((j) => <button key={j.id} className="ib" onClick={() => onOpenJob({ id: j.id, kind: j.kind })}>Open {j.number}</button>)}
              </div>
            )}
          </div>
        </div>
      ))}
      <form style={{ display: 'flex', gap: 8 }} onSubmit={ask}>
        <input className="inp" style={{ flex: 1 }} placeholder={thread.length ? 'Ask a follow-up…' : 'e.g. Which projects have deliveries not confirmed this week?'}
          value={question} onChange={(e) => setQuestion(e.target.value)} disabled={busy} aria-label="Ask about any job" />
        <button className="btn p" type="submit" disabled={busy || !question.trim()}>{busy ? 'Asking…' : 'Ask'}</button>
        {thread.length > 0 && !busy && <button className="btn" type="button" onClick={() => setThread([])}>Clear</button>}
      </form>
    </div>
  )
}
