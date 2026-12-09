// A job's visits and what each one's status is (ticket, 9 Dec).
//
// "J000008 · Painting" cancelled in the hub and "J000008 · 1st fix"
// cancelled in Google both stayed "Booked" in Milestones: the row's status
// came from its date alone. The schedule already strikes them through and
// Ops Home leaves them out; the job page now agrees. Pure, for the tests.

const GONE = new Set(['cancelled', 'canceled', 'invalid'])

const statusOf = (a) => String(a?.status || '').toLowerCase().replace(/[\s_-]/g, '')

/** Still going ahead: not cancelled, not marked invalid. */
export function isLiveVisit(a) {
  return !GONE.has(statusOf(a))
}

/** Only the visits still going ahead, for the header, Key dates and sheet. */
export function liveVisits(appts) {
  return (appts || []).filter(isLiveVisit)
}

/**
 * One booking's Milestones status: Cancelled (grey), No show (red), Done
 * once it has started, else Booked. null for an invalid one, which is
 * not shown.
 */
export function visitRowStatus(a, now = Date.now()) {
  const s = statusOf(a)
  if (s === 'invalid') return null
  if (s === 'cancelled' || s === 'canceled') return { status: 'Cancelled', tone: 'gr' }
  if (s === 'noshow') return { status: 'No show', tone: 'bad' }
  return new Date(a.startsAt).getTime() < now ? { status: 'Done', tone: 'ok' } : { status: 'Booked', tone: 'ok' }
}
