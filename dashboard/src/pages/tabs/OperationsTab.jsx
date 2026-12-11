import React, { useCallback, useEffect, useState } from 'react'
import { opsAPI } from '../../api/operations'
import { useAuth } from '../../context/AuthContext'
import { getTabState, setTabState } from '../../hooks/useTabState'
import { OpsStyles, errText } from '../operations/opsKit'
import OverviewPage from '../operations/OverviewPage'
import BoardPage from '../operations/BoardPage'
import JobListPage from '../operations/JobListPage'
import JobPage from '../operations/JobPage'
import TasksPage from '../operations/TasksPage'
import SetUpPage from '../operations/SetUpPage'
import InstallSchedulePage from '../operations/InstallSchedulePage'

// Operations Hub — after the deal is won: projects, remedials and fitting.
// On GHL custom objects (docs/operations-hub-plan.md §0); the screens are
// the prototype's s1–s24, all but the install schedule (s23).
//
// One tab component for the operations menu, switched by `view` (the shell's
// tab id). A project or remedial page opens over whichever screen it was
// opened from; the crumb goes back to it.

const OPEN_KEY = 'pp.opsOpenJobs'
function readOpen() {
  try { const v = JSON.parse(sessionStorage.getItem(OPEN_KEY) || '{}'); return v && typeof v === 'object' ? v : {} } catch { return {} }
}
function writeOpen(map) {
  try { sessionStorage.setItem(OPEN_KEY, JSON.stringify(map)) } catch { /* private mode: this tab only */ }
}

// The menu item a job was opened from, as the crumb and Back name it.
const VIEW_LABEL = { opsOverview: 'Operations hub', opsPipeline: 'Pipeline', opsProjects: 'Projects', opsRemedials: 'Remedials', opsSchedule: 'Install schedule', opsTasks: 'Tasks', opsSetup: 'Set up' }

export default function OperationsTab({ view = 'opsOverview', onNavigate, onOpenContact, onOpenDeal, openRequest, onOpenRequestUsed, reselect = 0, backRef, onJobOpenChange }) {
  const { session } = useAuth()
  const [meta, setMeta] = useState(null)
  const [metaError, setMetaError] = useState(null)
  // THE OPEN JOB, PER MENU ITEM. Open J000002 under Projects, go to Tasks,
  // come back to Projects: you are on J000002 again, not the list — each
  // menu item keeps its own place, as a browser tab would. Back (or the
  // crumb) is what returns a menu item to its list. Kept in sessionStorage
  // so it also survives a trip out to Deal Hub and back.
  const [openByView, setOpenByView] = useState(readOpen)
  const open = openByView[view] || null
  const setOpen = useCallback((job) => setOpenByView((m) => {
    const next = { ...m }
    if (job) next[view] = job; else delete next[view]
    writeOpen(next)
    return next
  }), [view])
  const [toast, setToast] = useState(null)

  const say = useCallback((text, tone = 'error') => {
    setToast({ text, tone })
    window.setTimeout(() => setToast((t) => (t && t.text === text ? null : t)), tone === 'done' ? 3500 : 7000)
  }, [])

  useEffect(() => {
    opsAPI.meta().then(setMeta).catch((e) => setMetaError(errText(e)))
  }, [])

  // A tab may come with it ("Chase" → the orders), written where the job
  // page reads its remembered tab, before it mounts.
  const openJob = useCallback((j) => {
    if (j.tab) setTabState('ops', 'jobTabs', { ...(getTabState('ops', 'jobTabs', {}) || {}), [j.id]: j.tab })
    setOpen({ id: j.id, kind: j.kind })
    window.scrollTo?.(0, 0)
  }, [setOpen])

  // THE WAYS BACK FROM A JOB. A job opened from a menu item is remembered
  // there, so each needs a way back to that item's list or schedule:
  //   • clicking the menu item you are already on (the shell counts it);
  //   • the shell's Back, which closes the job before it changes menu item;
  //   • the crumb, which names the item ("Install schedule › J000007").
  const firstReselect = React.useRef(reselect)
  useEffect(() => {
    if (reselect === firstReselect.current) return
    firstReselect.current = reselect
    setOpen(null)
  }, [reselect]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!backRef) return undefined
    backRef.current = () => { if (open) { setOpen(null); return true } return false }
    return () => { backRef.current = null }
  }, [backRef, open, setOpen])
  useEffect(() => {
    onJobOpenChange?.(open ? VIEW_LABEL[view] || 'the list' : null)
  }, [open, view, onJobOpenChange])
  useEffect(() => () => onJobOpenChange?.(null), [onJobOpenChange])

  // A job asked for from outside the Operations hub — a booking on the Deal
  // Hub calendar. It opens under whichever menu item the hub landed on.
  useEffect(() => {
    if (!openRequest) return
    openJob(openRequest)
    onOpenRequestUsed?.()
  }, [openRequest, openJob, onOpenRequestUsed])

  // "Book" anywhere in the hub — a job, Still to book — opens the install
  // schedule's booking form for that job and visit.
  const [bookRequest, setBookRequest] = useState(null)
  const book = useCallback((job, visit = null) => {
    setBookRequest({ jobId: job.id, visit, contactId: job.client?.id || undefined })
    // The schedule opens on its calendar, where the booking form is.
    setOpenByView((m) => { const next = { ...m }; delete next.opsSchedule; writeOpen(next); return next })
    if (view !== 'opsSchedule') onNavigate?.('opsSchedule')
  }, [view, onNavigate])
  const clearBook = useCallback(() => setBookRequest(null), [])
  // "Edit" on a job's Schedule (Blakes, 11 Dec): the install schedule opens
  // on that booking's day with its edit form open.
  const [editRequest, setEditRequest] = useState(null)
  const editBooking = useCallback((booking) => {
    setEditRequest({ id: booking.id, startsAt: booking.startsAt || null })
    setOpenByView((m) => { const next = { ...m }; delete next.opsSchedule; writeOpen(next); return next })
    if (view !== 'opsSchedule') onNavigate?.('opsSchedule')
  }, [view, onNavigate])
  const clearEdit = useCallback(() => setEditRequest(null), [])

  let body
  if (open) {
    body = (
      <JobPage key={open.id} id={open.id} kind={open.kind} meta={meta} say={say}
        onBack={() => setOpen(null)} backLabel={VIEW_LABEL[view]} onOpenJob={openJob} onBook={book} onEditBooking={editBooking}
        onOpenContact={onOpenContact} onOpenDeal={onOpenDeal} onNavigate={onNavigate} />
    )
  } else if (view === 'opsSetup') {
    body = <SetUpPage say={say} />
  } else if (view === 'opsPipeline') {
    body = <BoardPage meta={meta} onOpenJob={openJob} say={say} />
  } else if (view === 'opsProjects') {
    body = <JobListPage kind="project" meta={meta} onOpenJob={openJob} say={say} />
  } else if (view === 'opsRemedials') {
    body = <JobListPage kind="remedial" meta={meta} onOpenJob={openJob} say={say} />
  } else if (view === 'opsSchedule') {
    body = <InstallSchedulePage onOpenJob={openJob} onBook={book} bookRequest={bookRequest} onBookRequestUsed={clearBook} editRequest={editRequest} onEditRequestUsed={clearEdit} />
  } else if (view === 'opsTasks') {
    body = <TasksPage meta={meta} onOpenJob={openJob} say={say} />
  } else {
    body = <OverviewPage meName={session?.user?.name} onOpenJob={openJob} onNavigate={onNavigate} onBook={book} />
  }

  return (
    <div className="ops2" style={{ background: '#F0F1F4', minHeight: '100%' }}>
      <OpsStyles />
      {/* The install schedule is the calendar, full width, with its own
          padding; everything else sits in the prototype's page frame. */}
      {!open && view === 'opsSchedule' ? body : (
      <div className="wrap">
        {metaError && (
          <div className="err" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
            <span>{metaError}</span>
            {view !== 'opsSetup' && <button className="ib" onClick={() => onNavigate?.('opsSetup')}>Set up</button>}
          </div>
        )}
        {body}
        {!open && view !== 'opsSetup' && (
          <p className="sub" style={{ textAlign: 'right' }}>
            <button className="link" onClick={() => onNavigate?.('opsSetup')}>Set up and sync</button>
          </p>
        )}
      </div>
      )}
      {toast && (
        // Solid green (saved) or red (failed) with white text and a mark:
        // a white box with a thin coloured edge was easy to miss.
        <div role={toast.tone === 'done' ? 'status' : 'alert'} style={{
          position: 'fixed', bottom: 20, right: 20, zIndex: 1000, maxWidth: 460,
          display: 'flex', alignItems: 'flex-start', gap: 10,
          padding: '12px 16px', borderRadius: 10,
          background: toast.tone === 'done' ? '#24543F' : '#B42318',
          boxShadow: '0 6px 20px rgba(16,24,40,.24)', fontSize: 14, fontWeight: 600, color: '#FFFFFF', lineHeight: 1.4
        }}>
          <span aria-hidden style={{ flex: 'none', width: 20, height: 20, borderRadius: '50%', background: 'rgba(255,255,255,.2)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12 }}>{toast.tone === 'done' ? '✓' : '!'}</span>
          <span>{toast.text}</span>
          <button type="button" aria-label="Close" onClick={() => setToast(null)} style={{ flex: 'none', marginLeft: 4, background: 'none', border: 0, color: 'rgba(255,255,255,.8)', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: 0 }}>×</button>
        </div>
      )}
    </div>
  )
}
