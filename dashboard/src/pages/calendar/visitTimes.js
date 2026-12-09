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
