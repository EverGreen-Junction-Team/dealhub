// Pure helpers for booking and moving visits (BookAppointment,
// RescheduleAppointment, the board's drags) — apart so the tests can import
// them without JSX.
import { isoForSlot, minutesFromMidnight, dayKey } from '../../utils/calendarTime.js'

/** 'YYYY-MM-DD' plus n days, as 'YYYY-MM-DD'. */
export function addDays(key, n) {
  const [y, m, d] = String(key).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Days from one 'YYYY-MM-DD' to another (b − a). */
export function daysBetween(a, b) {
  const t = (k) => { const [y, m, d] = String(k).split('-').map(Number); return Date.UTC(y, m - 1, d) }
  return Math.round((t(b) - t(a)) / 86400000)
}

/**
 * An all-day visit, first day to last day inclusive, as the CRM and Google
 * keep one: 00:00 on the first day to 00:00 after the last (James, 9 Dec —
 * tested on the Installs calendar). Each end is midnight in the board's
 * zone, worked out on its own day, so a visit across the clock change is
 * still whole days.
 */
export function allDayIso(firstDay, lastDay, zone) {
  const last = lastDay && lastDay >= firstDay ? lastDay : firstDay
  return {
    startTime: isoForSlot(firstDay, 0, 0, zone).startTime,
    endTime: isoForSlot(addDays(last, 1), 0, 0, zone).startTime
  }
}

/**
 * Is this booking all-day: midnight to midnight, a day or more? → its first
 * and last day ('YYYY-MM-DD'), else null.
 */
export function allDaySpan(startsAt, endsAt, zone) {
  if (!startsAt || !endsAt) return null
  if (minutesFromMidnight(startsAt, zone) !== 0) return null
  const endMin = minutesFromMidnight(endsAt, zone)
  if (endMin !== 0 && endMin < 23 * 60 + 59) return null
  const first = dayKey(startsAt, zone)
  const lastInstant = new Date(new Date(endsAt).getTime() - 60000).toISOString()
  const last = dayKey(lastInstant, zone)
  return last >= first ? { first, last } : null
}

/**
 * Is the WHOLE visit open, not only its start? The calendar's free times
 * are its slot starts (every 30 minutes on these calendars); a 2-hour visit
 * at 10:00 needs 10:00, 10:30, 11:00 and 11:30 all free. The step is read
 * from the slots themselves. James, 9 Dec: anything but 30 minutes was
 * refused unless "Book anyway" — the CRM checks the calendar's own slot
 * length, so a longer visit is only sent past that check when every slot
 * it covers is free.
 */
export function coversVisit(slots, startMs, endMs) {
  const times = new Set((slots || []).map((s) => Date.parse(s)).filter(Number.isFinite))
  if (!times.has(startMs)) return false
  const sorted = [...times].sort((a, b) => a - b)
  let step = Infinity
  for (let i = 1; i < sorted.length; i++) step = Math.min(step, sorted[i] - sorted[i - 1])
  if (!Number.isFinite(step) || step <= 0) step = 30 * 60000
  for (let t = startMs; t < endMs; t += step) if (!times.has(t)) return false
  return true
}

// ── DOUBLE BOOKING (James, 10 Dec) ───────────────────────────────────
// The hub books a person even when they already have something on — the
// CRM's own calendar page does — and says what is there instead of
// refusing. These two find it and say it.

/**
 * The bookings (and blocked time) a person already has that overlap
 * [startMs, endMs): theirs, not cancelled, not the one being changed. Pure.
 */
export function overlapsFor(appointments, { userId, startMs, endMs, excludeId = null }) {
  if (!userId || !Number.isFinite(startMs) || !Number.isFinite(endMs)) return []
  return (appointments || []).filter((a) => {
    if (!a || a.id === excludeId || a.assignedUserId !== userId) return false
    const st = String(a.status || '').toLowerCase()
    if (st === 'cancelled' || st === 'canceled' || st === 'invalid') return false
    const s = Date.parse(a.startsAt)
    const e = Date.parse(a.endsAt)
    return Number.isFinite(s) && Number.isFinite(e) && s < endMs && startMs < e
  }).sort((x, y) => Date.parse(x.startsAt) - Date.parse(y.startsAt))
}

/**
 * "James .Co already has an all-day booking on Thu 10 Dec (J000009)." —
 * or null when there is nothing. Pure (clock and day are passed in).
 */
export function overlapNote(list, personName, zone, { clock, day }) {
  if (!list?.length) return null
  const who = personName || 'This person'
  const one = (a) => {
    const span = allDaySpan(a.startsAt, a.endsAt, zone)
    const name = a.title || (a.kind === 'blocked' ? 'Blocked time' : 'Booking')
    if (span) {
      const days = span.last !== span.first ? `${day(span.first)} – ${day(span.last)}` : day(span.first)
      return { allDay: true, text: `${name} (all day ${days})` }
    }
    return { allDay: false, text: `${name} (${clock(a.startsAt)}–${clock(a.endsAt)})` }
  }
  const items = list.map(one)
  if (items.length === 1) {
    const a = list[0]
    const span = allDaySpan(a.startsAt, a.endsAt, zone)
    const name = a.title || (a.kind === 'blocked' ? 'blocked time' : 'a booking')
    if (span) {
      const days = span.last !== span.first ? `from ${day(span.first)} to ${day(span.last)}` : `on ${day(span.first)}`
      return `${who} already has an all-day ${a.kind === 'blocked' ? 'block' : 'booking'} ${days} (${name}). This one is booked as well.`
    }
    return `${who} already has ${name} at ${clock(a.startsAt)}–${clock(a.endsAt)}. This one is booked as well.`
  }
  return `${who} already has ${items.length} things then: ${items.map((i) => i.text).join(', ')}. This one is booked as well.`
}
