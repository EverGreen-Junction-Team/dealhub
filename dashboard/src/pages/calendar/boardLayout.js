import {
  minutesFromMidnight, durationMinutes, dayKey, SNAP_MINUTES, isoForSlot as slotIso
} from '../../utils/calendarTime.js'
import { allDaySpan, allDayIso, addDays, daysBetween } from './visitTimes.js'

// The arithmetic behind the board, with no React in it.
//
// Separated from the component on purpose: this is the part that is easy to
// get subtly wrong and impossible to eyeball. A card one lane too far left,
// or a drop that lands fifteen minutes early, looks entirely plausible on
// screen — so it is tested directly instead (see __tests__/boardLayout).

// ── THE WHOLE DAY ────────────────────────────────────────────────────
//
// This was 07:00–20:00, and the argument for it was real: two thirds of a
// 24-hour grid is empty for these sub-accounts, and showing it squeezes the
// working day into a third of the screen.
//
// It was still wrong, for two reasons the window could not answer.
//
// A 06:30 start was drawn as a sliver pinned to the top edge with a clipped
// marker — visible, but not readable as an appointment, and impossible to
// drag correctly. Anybody who works outside those hours even occasionally
// had a calendar that lied about part of their day.
//
// And it made the grid a fixed 13 hours tall whatever the window could
// show, which is what the "cut off" reports were really about: a box that
// cannot show its contents and cannot be scrolled past them.
//
// With the full day, nothing is ever clipped, nothing is ever outside, and
// the grid simply scrolls — opening at the current hour, as it already did.
// The squeeze the window was avoiding is handled by WHERE IT OPENS rather
// than by hiding hours: you still land on the working day, you can just
// reach the rest.
//
// clampToWindow stays. It no longer has a working window to clamp to, but
// it is still what keeps a malformed row — an end before its start, a
// multi-day span — inside the grid instead of drawing off the end of it.
export const DAY_START_MIN = 0          // 00:00
export const DAY_END_MIN = 24 * 60      // 24:00

// The working day. NOT a limit on what is drawn — everything outside it is
// still on the grid, still bookable, still draggable. It is what the grid
// SHADES, so that on a 24-hour column the hours people actually work are
// the ones the eye lands on.
//
// This is the information the old 07:00–20:00 window carried, kept now that
// the window itself is gone. The window enforced it by hiding the rest,
// which is what made an early start unreadable; shading says the same thing
// and costs nothing.
export const WORK_START_MIN = 7 * 60    // 07:00
export const WORK_END_MIN = 20 * 60     // 20:00
// ~78px an hour. Raised from 1.1 when the calendar's text went up (see
// CALENDAR_TYPE_SCALE in CalendarTab): a 30-minute card carries two lines —
// the name and the time — and at the old height the second one was being
// clipped by the larger type. The two numbers belong together; changing one
// without the other is what produces cards you cannot read.
export const PIXELS_PER_MINUTE = 1.3

export function boardHeightPx() {
  return (DAY_END_MIN - DAY_START_MIN) * PIXELS_PER_MINUTE
}

/** The hour lines down the left-hand gutter. */
export function hourMarks() {
  const out = []
  for (let m = DAY_START_MIN; m <= DAY_END_MIN; m += 60) {
    out.push({
      minutes: m,
      label: `${String(Math.floor(m / 60)).padStart(2, '0')}:00`,
      top: (m - DAY_START_MIN) * PIXELS_PER_MINUTE
    })
  }
  return out
}

/**
 * Where a card sits vertically, in pixels.
 *
 * Clamped to the visible window rather than allowed to run off the top or
 * bottom. An appointment at 06:00 on a board that starts at 07:00 is still
 * REAL, and dropping it would be the worst thing this file could do — a
 * dispatcher would see a free morning that is not free. So it is pinned to
 * the edge and flagged, and the card says it starts earlier than the board
 * shows.
 */
export function clampToWindow(startMin, endMin) {
  const visibleStart = Math.max(startMin, DAY_START_MIN)
  const visibleEnd = Math.min(endMin, DAY_END_MIN)
  // Wholly outside the window in one direction or the other. Still drawn, as
  // a sliver at the edge it overflows towards, because "nothing here" is a
  // lie about somebody's day.
  const clippedBefore = startMin < DAY_START_MIN
  const clippedAfter = endMin > DAY_END_MIN
  const top = (visibleStart - DAY_START_MIN) * PIXELS_PER_MINUTE
  // A minimum height so a short or heavily clipped booking stays clickable.
  // 22px: 18 was the smallest a mouse can reliably grab, and it now also has
  // to fit one line of the calendar's larger text plus the card's padding,
  // which is the taller of the two requirements.
  const height = Math.max((visibleEnd - visibleStart) * PIXELS_PER_MINUTE, 22)
  return { top, height, clippedBefore, clippedAfter }
}

/**
 * Side-by-side placement for appointments that overlap in one column.
 *
 * THE PROBLEM. Two bookings at the same time in the same person's column
 * would be drawn on top of each other — the later one hiding the earlier,
 * which is precisely the double-booking a dispatcher is looking for. The
 * clash has to be the most visible thing on the board, not the least.
 *
 * THE APPROACH. Greedy lane assignment over the appointments sorted by
 * start: each one takes the first lane whose previous occupant has already
 * finished. Lanes are then shared out across the column's width.
 *
 * Width is computed per OVERLAP GROUP, not per column. If a column has one
 * clash at 9am and nothing else all day, only the 9am pair is narrowed —
 * dividing the whole column by two because of one overlap would waste half
 * the board for the sake of ten minutes.
 *
 * @param {Array} items appointments, each with startsAt / endsAt
 * @param {string} zone the board's axis zone
 * @returns the same items with { lane, lanes } attached
 */
export function assignLanes(items, zone) {
  const sorted = [...items].sort((a, b) => {
    const am = minutesFromMidnight(a.startsAt, zone)
    const bm = minutesFromMidnight(b.startsAt, zone)
    if (am !== bm) return am - bm
    // Stable beyond the start time, so the board does not reshuffle itself
    // between renders when two things begin at once.
    return String(a.id).localeCompare(String(b.id))
  })

  const placed = []
  // The running set of appointments that overlap the one being placed.
  let group = []
  let groupEnd = -Infinity

  const flush = () => {
    // Everyone in a group shares the group's lane count, so a pair of
    // overlapping bookings is two half-width cards rather than one half and
    // one full.
    const lanes = group.reduce((max, p) => Math.max(max, p.lane + 1), 0)
    for (const p of group) p.lanes = lanes
    group = []
  }

  for (const item of sorted) {
    const startMin = minutesFromMidnight(item.startsAt, zone)
    const endMin = startMin + durationMinutes(item.startsAt, item.endsAt)

    // A gap: nothing currently open overlaps this one, so the previous group
    // is closed and this starts a new one.
    if (startMin >= groupEnd && group.length) flush()

    // First free lane — the first whose occupant has finished by now.
    const laneEnds = []
    for (const p of group) laneEnds[p.lane] = Math.max(laneEnds[p.lane] ?? -Infinity, p.endMin)
    let lane = 0
    while (laneEnds[lane] !== undefined && laneEnds[lane] > startMin) lane++

    const entry = { ...item, startMin, endMin, lane, lanes: 1 }
    group.push(entry)
    placed.push(entry)
    groupEnd = Math.max(groupEnd, endMin)
  }
  if (group.length) flush()

  return placed
}

/**
 * Group a window's appointments into the board's cells.
 *
 * A cell is one (day, person) pair — one column of one day. Returned as a
 * Map keyed `day|userId` so the component can look up a column without
 * filtering the whole list for every cell it draws.
 *
 * UNASSIGNED IS A REAL COLUMN, not a filtered-out state. An appointment with
 * nobody on it is the one most likely to be missed, so it gets a column of
 * its own at the end rather than being invisible until someone thinks to
 * look for it.
 */
export const UNASSIGNED = '__unassigned__'

export function groupIntoCells(appointments, zone) {
  const cells = new Map()
  for (const a of appointments) {
    if (!a.startsAt) continue
    const key = `${dayKey(a.startsAt, zone)}|${a.assignedUserId || UNASSIGNED}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(a)
  }
  for (const [key, items] of cells) cells.set(key, assignLanes(items, zone))
  return cells
}

export function cellKey(day, userId) {
  return `${day}|${userId || UNASSIGNED}`
}

/**
 * Where a drop landed, as minutes from midnight.
 *
 * SNAPPED, because a dispatcher dragging a card is expressing "about ten
 * o'clock", not 09:58. An unsnapped board produces appointment times like
 * 14:07 that nobody chose and everybody then has to tidy up.
 *
 * `grabOffsetPx` is where within the card the pointer took hold. Without it
 * the card jumps so its TOP is under the cursor, which means grabbing a
 * booking by its middle silently moves it half an hour earlier — the single
 * most common way a drag-to-reschedule feels broken.
 */
export function minutesForDrop(offsetYPx, grabOffsetPx = 0) {
  const raw = DAY_START_MIN + (offsetYPx - grabOffsetPx) / PIXELS_PER_MINUTE
  const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES
  // Never before the board's own start: a card cannot be dropped into a time
  // the grid does not show, because the rep could not have meant it.
  return Math.max(DAY_START_MIN, Math.min(snapped, DAY_END_MIN - SNAP_MINUTES))
}

/**
 * Is this move actually a change?
 *
 * Guards the write. A click that the browser reports as a one-pixel drag, or
 * a card dropped back where it came from, must not become a PUT to GHL — on
 * a board that is a lot of pointless writes, and each one risks a customer
 * notification if that is ever switched on.
 */
export function isRealMove(appointment, { day, minutes, userId }, zone) {
  const sameDay = dayKey(appointment.startsAt, zone) === day
  const sameTime = minutesFromMidnight(appointment.startsAt, zone) === minutes
  const samePerson = (appointment.assignedUserId || UNASSIGNED) === (userId || UNASSIGNED)
  return !(sameDay && sameTime && samePerson)
}

/**
 * The patch a move sends — only the fields that actually changed.
 *
 * A reassignment must not rewrite the times, and a reschedule must not
 * restate the owner. Sending the unchanged rest is how a stale copy held in
 * the browser overwrites an edit somebody else made thirty seconds ago.
 */
export function movePatch(appointment, target, zone, isoForSlot) {
  const patch = {}
  const movedInTime =
    dayKey(appointment.startsAt, zone) !== target.day ||
    minutesFromMidnight(appointment.startsAt, zone) !== target.minutes
  if (movedInTime) {
    // An all-day booking moves as whole days, past the calendar's slot
    // check like when it was booked (James, 9 Dec) — and counted in days,
    // so a move across the clock change is still midnight to midnight.
    const span = allDaySpan(appointment.startsAt, appointment.endsAt, zone)
    if (span) {
      Object.assign(patch, allDayIso(target.day, addDays(target.day, daysBetween(span.first, span.last)), zone), { ignoreAvailability: true })
    } else {
      const mins = durationMinutes(appointment.startsAt, appointment.endsAt)
      Object.assign(patch, isoForSlot(target.day, target.minutes, mins, zone))
    }
  }
  if ((appointment.assignedUserId || null) !== (target.userId || null)) {
    patch.assignedUserId = target.userId || null
  }
  return patch
}

// ── TIME VIEWS: grouped by DAY, with nobody in the key ────────────────
//
// The resource board's cells are (day, person) — one column per person,
// repeated per day. A day or week view is the other shape: one column per
// DAY, holding everyone's appointments together.
//
// Same lane packing underneath, which matters more here than on the board.
// A week column carries every rep's bookings at once, so overlaps are the
// normal case rather than the exception — four people out at 10am is four
// cards abreast, not a stack with three hidden.
// ── APPOINTMENTS THAT LAST DAYS ───────────────────────────────────────
//
// Found on the live board: an appointment from 10:30 on a Tuesday to 11:00
// the following Monday — 8,670 minutes, edited that way in the CRM. Drawn
// as a timed card it was clipped to the end of its first day, which made
// it a full-height slab down the whole of Tuesday afternoon: the column
// read as booked solid, and every click meant for an empty slot on it hit
// the card and opened the deal instead of booking.
//
// A time grid cannot show something longer than the grid. Google's answer
// is a strip under the day headings, with the event as a bar across the
// days it covers; these are routed there. A full day or more qualifies —
// an overnight 23:00 to 01:00 job is still a timed card.
export const LONG_MINUTES = 24 * 60

export function isLong(appointment) {
  if (!appointment?.startsAt || !appointment?.endsAt) return false
  return durationMinutes(appointment.startsAt, appointment.endsAt) >= LONG_MINUTES
}

/**
 * Which of the visible days a long appointment covers, as indices into
 * `dayKeys`, clipped to what is on screen. Null if it covers none of them.
 * `clippedStart`/`clippedEnd` say it carries on off-screen, so the bar can
 * show that it does.
 */
export function longSpan(appointment, dayKeys, zone) {
  if (!dayKeys.length) return null
  const first = dayKey(appointment.startsAt, zone)
  // The end instant itself is exclusive: something ending at 00:00 on the
  // 30th does not occupy the 30th.
  const lastInstant = new Date(new Date(appointment.endsAt).getTime() - 60000).toISOString()
  const last = dayKey(lastInstant, zone)
  if (last < dayKeys[0] || first > dayKeys[dayKeys.length - 1]) return null
  const from = Math.max(0, dayKeys.indexOf(first) === -1 ? 0 : dayKeys.indexOf(first))
  const toIdx = dayKeys.indexOf(last)
  const to = toIdx === -1 ? dayKeys.length - 1 : toIdx
  return {
    from: first < dayKeys[0] ? 0 : from,
    to,
    clippedStart: first < dayKeys[0],
    clippedEnd: last > dayKeys[dayKeys.length - 1]
  }
}

/**
 * A half-hour card at a long appointment's START, for the time columns.
 *
 * The strip shows the span; this shows the moment it begins, in the
 * timeline where the eye looks for 10:30. Same id as the real appointment
 * so the menu and the deal act on it, carrying the whole thing as _whole.
 * Never draggable — a drop would re-time the real booking to 30 minutes.
 */
export function longStartPiece(appointment) {
  const start = new Date(appointment.startsAt).getTime()
  return {
    ...appointment,
    endsAt: new Date(start + 30 * 60000).toISOString(),
    _whole: appointment,
    _edge: 'start'
  }
}

/**
 * What a days-long booking should SAY on one particular day of it.
 *
 * Found live: a booking from 00:00 Monday to 23:59 Saturday was listed on
 * each of its six days as "00:00 james stevens", and one from 10:30
 * Tuesday as "10:30" on every day to the next Monday — as if it began
 * again each morning. A day in the middle of a booking has no start time.
 *
 *   first day, starting at midnight  → "All day"
 *   first day, otherwise             → its start, "10:30"
 *   last day, ending by midnight     → "All day"
 *   last day, otherwise              → "until 11:00"
 *   any day between                  → "All day"
 */
// ── A DAILY WINDOW ────────────────────────────────────────────────────
//
// Asked for on the live board: "james stevens" runs 10:30 Tuesday to 11:00
// the next Monday, and the rep reads that as a 10:30–11:00 slot on each of
// those days, not as six unbroken days. So a long booking whose start and
// end times of day make a sensible window — the end later in the day than
// the start, at most twelve hours apart — is drawn as that window on every
// day it covers, in the timeline, instead of as a bar at the top.
//
// What stays a bar: bookings that genuinely run all day (00:00 → 23:59,
// or ending earlier in the day than they start), where a per-day window
// would be the whole day or would make no sense.
//
// The hover card still states the real range, so nothing is hidden: the
// booking in the CRM is one continuous span, and the card says so.
export function dailyWindow(appointment, zone) {
  if (!isLong(appointment)) return null
  const startMin = minutesFromMidnight(appointment.startsAt, zone)
  const endMin = minutesFromMidnight(appointment.endsAt, zone)
  const span = endMin - startMin
  if (startMin === 0 && (endMin === 0 || endMin >= 23 * 60 + 59)) return null
  if (span < 15 || span > 12 * 60) return null
  return { startMin, endMin }
}

/** One card per day the booking covers, at its daily window. */
export function dailyPieces(appointment, dayKeys, zone) {
  const w = dailyWindow(appointment, zone)
  if (!w) return []
  const first = dayKey(appointment.startsAt, zone)
  const last = dayKey(appointment.endsAt, zone)
  const all = []
  for (const d of dayKeys) if (d >= first && d <= last) all.push(d)
  return all.map((d) => {
    const { startTime, endTime } = slotIso(d, w.startMin, w.endMin - w.startMin, zone)
    return { ...appointment, startsAt: startTime, endsAt: endTime, _whole: appointment, _edge: 'daily' }
  })
}

export function longDayLabel(appointment, day, zone, clock) {
  // A daily-window booking is at its window every day — see dailyWindow.
  if (dailyWindow(appointment, zone)) return clock(appointment.startsAt)
  const startKey = dayKey(appointment.startsAt, zone)
  const lastInstant = new Date(new Date(appointment.endsAt).getTime() - 60000).toISOString()
  const endKey = dayKey(lastInstant, zone)
  const startMin = minutesFromMidnight(appointment.startsAt, zone)
  const endMin = minutesFromMidnight(appointment.endsAt, zone)
  // 23:59 is how GHL writes "to the end of the day".
  const endsAtMidnight = endMin === 0 || endMin >= 23 * 60 + 59
  if (day === startKey) return startMin === 0 ? 'All day' : clock(appointment.startsAt)
  if (day === endKey) return endsAtMidnight ? 'All day' : `until ${clock(appointment.endsAt)}`
  return 'All day'
}

/**
 * The matching card at a long appointment's END, on its last day.
 *
 * Asked for on the live board: "james stevens" runs 10:30 Tuesday to 11:00
 * the next Monday, and on Monday the timeline showed nothing — the bar said
 * "→ Mon 30 Nov 11:00" but 11:00 itself was empty. This is the last half
 * hour, ending exactly when the booking does, labelled "until 11:00".
 *
 * None when it ends at midnight (an all-day booking has no end time to
 * point at — the month and the bar already say "All day"), or so early in
 * the day that the last half hour would begin on the previous day.
 */
export function longEndPiece(appointment, zone) {
  const endMin = minutesFromMidnight(appointment.endsAt, zone)
  if (endMin === 0 || endMin >= 23 * 60 + 59 || endMin < 30) return null
  const end = new Date(appointment.endsAt).getTime()
  return {
    ...appointment,
    startsAt: new Date(end - 30 * 60000).toISOString(),
    endsAt: appointment.endsAt,
    _whole: appointment,
    _edge: 'end'
  }
}

export function groupByDay(appointments, zone) {
  const cells = new Map()
  for (const a of appointments) {
    if (!a.startsAt) continue
    const key = dayKey(a.startsAt, zone)
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(a)
  }
  for (const [key, items] of cells) cells.set(key, assignLanes(items, zone))
  return cells
}

// A month's worth of weeks, as rows of seven 'YYYY-MM-DD' keys.
//
// Always whole weeks, so the grid is rectangular: the first row reaches back
// into the previous month and the last reaches into the next. Those days are
// real and may hold appointments — a survey on the 1st is visible from
// October's grid, which is what anybody looking at a month boundary wants.
export function monthWeeks(anyDayInMonth, weekStartsOn = 1) {
  const first = anyDayInMonth.startOf('month')
  const last = anyDayInMonth.endOf('month')
  // dayjs: 0 = Sunday. Shift so the configured first day of the week lands
  // at index 0, then walk back to it.
  const lead = (first.day() - weekStartsOn + 7) % 7
  let cursor = first.subtract(lead, 'day')

  const weeks = []
  // Six rows at most — the longest any month can span — and we stop as soon
  // as the month is behind us, so most months draw five.
  for (let w = 0; w < 6; w++) {
    const row = []
    for (let d = 0; d < 7; d++) {
      row.push(cursor.format('YYYY-MM-DD'))
      cursor = cursor.add(1, 'day')
    }
    weeks.push(row)
    if (cursor.isAfter(last, 'day')) break
  }
  return weeks
}

// ── MONTH VIEW: ONE BAR PER MULTI-DAY BOOKING ─────────────────────────
//
// James, 9 Dec: a Wed–Fri install showed in the month as three separate
// items. A booking that runs across days (not one at the same hours every
// day — dailyWindow keeps those as a line per day) is drawn as one bar
// across the week row, stacked in lanes so two bars never overlap, the way
// Google draws them. A booking crossing a weekend into the next week is a
// bar in each row, with the cut edges marked.

/** Is this a booking the month draws as a bar? */
export function isMonthBar(appointment, zone) {
  return isLong(appointment) && !dailyWindow(appointment, zone)
}

/**
 * The bars in one week row: [{ appointment, from, to, lane, clippedStart,
 * clippedEnd }], from/to as indices into weekKeys. Longest first within the
 * same start, then each takes the first lane free across all its days.
 */
export function weekBars(appointments, weekKeys, zone) {
  const spans = []
  for (const a of appointments) {
    if (!isMonthBar(a, zone)) continue
    const s = longSpan(a, weekKeys, zone)
    if (s) spans.push({ appointment: a, ...s })
  }
  spans.sort((x, y) => (x.from - y.from) || ((y.to - y.from) - (x.to - x.from))
    || String(x.appointment.startsAt).localeCompare(String(y.appointment.startsAt)))
  const lanes = []
  for (const s of spans) {
    let lane = 0
    while ((lanes[lane] ?? -1) >= s.from) lane++
    lanes[lane] = s.to
    s.lane = lane
  }
  return spans
}
