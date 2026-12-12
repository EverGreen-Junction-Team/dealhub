import React, { useContext } from 'react'
import { Dropdown } from 'antd'
import { CalendarJobsContext } from './CalendarJobsContext'

// The ⋯ menu on a booking drawn as a BAR — an all-day or days-long booking
// in the week strip, on the people board, or across a month row.
//
// Those bars had a hover card and nothing else, so an all-day booking could
// not be rescheduled or cancelled from the hub at all (Blakes, 10 Dec: "I
// cannot edit a all day event"). The timed card's menu (AppointmentCard)
// is the model: the job, the deal links, Reschedule…, then the status
// changes, in the same order.

/** The menu's items for one booking. Pure, apart from the handlers it wraps. */
export function bookingActions({ appointment, job, onOpenJob, onSetStatus, onOpenLinks, onReschedule }) {
  const a = appointment
  if (!a || a.kind === 'blocked') return []
  const status = (a.status || '').toLowerCase()
  const cancelled = status === 'cancelled'
  const actions = []
  if (job && onOpenJob) actions.push({ key: 'job', label: `Open ${job.number}`, onClick: () => onOpenJob(job) })
  if (onOpenLinks) {
    // On the install schedule (onOpenJob given) the dialog links a job too.
    const what = onOpenJob ? (job ? 'Change job, deal or records…' : 'Link a job, deal or record…')
      : (a.dealId ? 'Change deal or records…' : 'Link a deal or record…')
    actions.push({ key: 'links', label: what, onClick: () => onOpenLinks(a) })
  }
  if (!cancelled && onReschedule) actions.push({ key: 'reschedule', label: 'Reschedule…', onClick: () => onReschedule(a) })
  const statusActions = []
  if (onSetStatus) {
    if (cancelled) {
      statusActions.push({ key: 'confirmed', label: 'Reinstate', onClick: () => onSetStatus(a, 'confirmed') })
    } else {
      statusActions.push({ key: 'cancelled', label: 'Cancel this appointment', danger: true, onClick: () => onSetStatus(a, 'cancelled') })
      if (status !== 'showed') statusActions.push({ key: 'showed', label: 'Mark as attended', onClick: () => onSetStatus(a, 'showed') })
      if (status !== 'noshow') statusActions.push({ key: 'noshow', label: 'Mark as a no-show', onClick: () => onSetStatus(a, 'noshow') })
    }
  }
  if (actions.length && statusActions.length) actions.push({ type: 'divider', key: 'div' })
  return [...actions, ...statusActions]
}

/**
 * The ⋯ button and its menu, for the right-hand end of a bar. Renders
 * nothing when there is nothing to do (blocked time, no handlers).
 */
export default function BookingMenu({ appointment, busy, onSetStatus, onOpenLinks, onReschedule, onOpenChange, style }) {
  const jobsCtx = useContext(CalendarJobsContext)
  const a = appointment
  const job = a && a.kind !== 'blocked' && jobsCtx ? jobsCtx.jobOf(a) : null
  const actions = bookingActions({ appointment: a, job, onOpenJob: jobsCtx?.onOpenJob, onSetStatus, onOpenLinks, onReschedule })
  if (busy || !actions.some((x) => x.onClick)) return null
  return (
    <Dropdown
      trigger={['click']}
      onOpenChange={onOpenChange}
      menu={{
        items: actions.map(({ onClick, ...rest }) => rest),
        onClick: ({ key, domEvent }) => {
          // The menu portals to <body>, but React bubbles through portals
          // along the component tree: without this the bar's own click
          // (open the job or deal) ran on top of the item.
          domEvent?.stopPropagation()
          actions.find((x) => x.key === key)?.onClick?.()
        }
      }}
    >
      <span
        role="button"
        tabIndex={0}
        aria-label="Appointment actions"
        // A bar is itself a button or draggable: the press is the menu's.
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation() }}
        draggable={false}
        onDragStart={(e) => { e.preventDefault(); e.stopPropagation() }}
        className="pp-appt-menu"
        style={{
          flex: 'none', marginLeft: 'auto',
          width: 18, height: 16, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          borderRadius: 'var(--radius-sm)', background: 'rgba(255,255,255,0.78)',
          color: 'var(--text-muted)', cursor: 'pointer', fontSize: 13, lineHeight: '16px',
          textDecoration: 'none',
          ...style
        }}
      >
        ⋯
      </span>
    </Dropdown>
  )
}
