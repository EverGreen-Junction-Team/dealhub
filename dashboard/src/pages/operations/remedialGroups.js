// The remedials list's grouping and the 'Where issues come from' counts.
// Pure, so the tests import it.

// How the remedials list can be grouped. Postcode first: one fitter can
// clear several in a trip.
export const GROUPINGS = [
  { value: 'postcode', label: 'Postcode', note: ' · grouped by postcode so one fitter can clear several in a trip' },
  { value: 'status', label: 'Status', note: ' · grouped by stage' },
  { value: 'fitter', label: 'Assigned fitter', note: ' · grouped by assigned fitter' },
  { value: 'reason', label: 'Reason', note: ' · grouped by reason' },
  { value: 'none', label: 'None', note: '' }
]

/** [name, remedials][] for a grouping; name null when ungrouped. Pure. */
export function groupRemedials(list, by) {
  if (by === 'none') return list.length ? [[null, list]] : []
  if (by === 'postcode') return groupByPostcode(list)
  const keyOf = { status: (j) => j.stage?.label || 'No stage', fitter: (j) => j.fitter || 'No fitter assigned', reason: (j) => j.reason || 'No reason given' }[by] || (() => '')
  const m = new Map()
  for (const j of list) { const k = keyOf(j); if (!m.has(k)) m.set(k, []); m.get(k).push(j) }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
}

/** Remedials reported in the last 90 days, counted by `keyOf`. Pure. */
export function countBy(list, keyOf, now = Date.now()) {
  const since = new Date(now - 90 * 864e5).toISOString().slice(0, 10)
  const m = {}
  for (const j of list) if ((j.reportedDate || '') >= since) { const k = keyOf(j); m[k] = (m[k] || 0) + 1 }
  return Object.entries(m).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n)
}

export function groupByPostcode(list) {
  const m = new Map()
  for (const j of list) {
    const pc = (j.postcode || 'No postcode').trim().toUpperCase().split(/\s+/)[0]
    if (!m.has(pc)) m.set(pc, [])
    m.get(pc).push(j)
  }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
}

// A remedial still at Ready to book but with a visit on the calendar: the
// stage is only moved by hand, so the visit says it is booked (Blakes, 4 Dec).
const visitDay = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' })

/**
 * A remedial's status chip, the same on the Overview, the Remedials list,
 * the Pipeline and a project's Remedials card (prototype s2/s4/s14):
 * "Logged N days" while reported — red from a week on, grey before;
 * "Ready to book" amber; a booked visit or a fix green; red for anything
 * late; otherwise the stage in grey.
 */
export function remedialBadge({ stageKey = '', stageLabel = '', daysOpen = null, late = false, visit = null }) {
  const s = `${stageKey} ${stageLabel}`
  if (visit && /ready/i.test(s)) return { tone: 'ok', text: `Visit booked ${visitDay(visit)}` }
  if (/reported/i.test(s) && daysOpen != null) {
    return { tone: daysOpen >= 7 ? 'bad' : 'gr', text: daysOpen === 0 ? 'Logged today' : `Logged ${daysOpen} day${daysOpen === 1 ? '' : 's'}` }
  }
  if (late) return { tone: 'bad', text: stageLabel || '–' }
  if (/ready/i.test(s)) return { tone: 'wa', text: stageLabel }
  if (/booked|fixed|closed/i.test(s)) return { tone: 'ok', text: stageLabel }
  return { tone: 'gr', text: stageLabel || '–' }
}

/**
 * A remedial's chip on the Pipeline board (prototype s4), which says what to
 * DO rather than repeat the column it sits in: "Order today" (parts to
 * order, amber), "On track" (parts ordered, green), "Book visit" (ready to
 * book, amber), "Booked" (green), "Fixed" (green); while reported, "Logged
 * N days" as everywhere else. Only for a remedial with nothing needing
 * attention — one with a problem shows the problem.
 */
export function remedialBoardBadge({ stageKey = '', stageLabel = '', daysOpen = null, visit = null }) {
  const s = `${stageKey} ${stageLabel}`
  if (visit && /ready/i.test(s)) return { tone: 'ok', text: `Booked ${visitDay(visit)}` }
  if (/reported/i.test(s)) return remedialBadge({ stageKey, stageLabel, daysOpen })
  if (/to.?order/i.test(s)) return { tone: 'wa', text: 'Order today' }
  if (/ordered/i.test(s)) return { tone: 'ok', text: 'On track' }
  if (/ready/i.test(s)) return { tone: 'wa', text: 'Book visit' }
  if (/booked/i.test(s)) return { tone: 'ok', text: 'Booked' }
  if (/fixed|closed/i.test(s)) return { tone: 'ok', text: 'Fixed' }
  return { tone: 'ok', text: 'On track' }
}
