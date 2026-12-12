import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Fixes from walking the live board on 25 Nov 2026.

// ── A click at 14:20 booked 12:15 ────────────────────────────────────
// clientY - rect.top is in ZOOMED pixels; the grid's minutes are in layout
// pixels. Off by exactly the app zoom (735/860 = 0.85), and the drop path
// had the same maths — so drags rescheduled appointments in the CRM.

function withZoom(zoom, fn) {
  const saved = { document: globalThis.document, gcs: globalThis.getComputedStyle }
  globalThis.document = { documentElement: {} }
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => String(zoom) })
  try { return fn() } finally {
    globalThis.document = saved.document
    globalThis.getComputedStyle = saved.gcs
  }
}

const { offsetY, appZoom } = await import('../pointer.js')
const { minutesForDrop, PIXELS_PER_MINUTE } = await import('../boardLayout.js')

test('offsetY undoes the zoom', () => {
  withZoom(0.85, () => {
    // An element whose top is at 100 (visual px); a pointer 85 visual px
    // below it is 100 LAYOUT px below it.
    const el = { getBoundingClientRect: () => ({ top: 100 }) }
    assert.equal(offsetY({ clientY: 185 }, el), 100)
  })
})

test('the live repro: a click at 14:20 lands at 14:15–14:30, not 12:15', () => {
  withZoom(0.85, () => {
    const meant = 14 * 60 + 20
    const visualOffset = meant * PIXELS_PER_MINUTE * 0.85
    const el = { getBoundingClientRect: () => ({ top: 0 }) }
    const got = minutesForDrop(offsetY({ clientY: visualOffset }, el))
    assert.ok(Math.abs(got - meant) <= 15, `got ${got} min, meant ${meant}`)
    // And the bug, for the record: without the division it was 2h early.
    const buggy = minutesForDrop(visualOffset)
    assert.ok(meant - buggy > 100, 'the test no longer reproduces the original fault')
  })
})

test('zoom 1, unset and garbage all mean no correction', () => {
  for (const z of [1, '', 'nonsense', 0, -2]) {
    withZoom(z, () => assert.equal(appZoom(), z === 1 ? 1 : 1))
  }
})

test('nothing on the board computes an offset from clientY by hand', () => {
  for (const f of ['TimeGrid.jsx', 'ResourceBoard.jsx', 'AppointmentCard.jsx']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.ok(!/clientY - rect\.top/.test(src), `${f} converts a pointer without the zoom`)
  }
})

// ── Rail names ────────────────────────────────────────────────────────

test('personal calendars are labelled by their owner', async () => {
  const src = readFileSync(new URL('../CalendarSidebar.jsx', import.meta.url), 'utf8')
  const fn = src.slice(src.indexOf('const PERSONAL'), src.indexOf('function Row'))
  // Evaluate just the pure helper.
  const mod = await import('data:text/javascript,' + encodeURIComponent(fn.replace('export function', 'export function')))
  assert.deepEqual(mod.calendarLabel("Charlie Stoyle's Personal Calendar"), { label: 'Charlie Stoyle', tag: 'Personal' })
  assert.deepEqual(mod.calendarLabel('jaladanki srinivas’s Personal Calendar'), { label: 'jaladanki srinivas', tag: 'Personal' })
  assert.deepEqual(mod.calendarLabel('Schedule an Appointment'), { label: 'Schedule an Appointment', tag: null })
  assert.equal(mod.calendarLabel(null).label, 'Untitled calendar')
})

// ── Layout: nothing grows the page ───────────────────────────────────

const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')

test('the rail and the people board are bounded to the window', () => {
  assert.match(tab, /maxHeight=\{`calc\(100vh \/ var\(--app-zoom\) - \$\{Math\.round\(stickyTop\) \+ 12\}px\)`\}/)
  assert.match(tab, /maxHeight=\{`calc\(100vh \/ var\(--app-zoom\) - \$\{Math\.round\(stickyTop\) \+ 20\}px\)`\}/)
})

test('the toolbar right group can wrap, so Book is never pushed off', () => {
  assert.match(tab, /flex: '1 1 0', minWidth: 0,/)
  assert.match(tab, /marginLeft: 'auto',\s*display: 'flex', flexWrap: 'wrap'/)
})

test('a one-day span is titled as a date, not a range to itself', () => {
  assert.match(tab, /if \(view === 'day' \|\| span\.days === 1\) return span\.from\.format\('ddd D MMMM YYYY'\)/)
})

test('the mini-month does not band a whole month', () => {
  const mm = readFileSync(new URL('../MiniMonth.jsx', import.meta.url), 'utf8')
  assert.match(mm, /if \(!span \|\| span\.days > 7\) return out/)
})

test('the people board opens near now, and its labels sit below their lines', () => {
  const rb = readFileSync(new URL('../ResourceBoard.jsx', import.meta.url), 'utf8')
  assert.match(rb, /Math\.max\(nowMin - 60, DAY_START_MIN\)/)
  assert.match(rb, /top: m\.top \+ 3/)
  assert.ok(!/top: m\.top - 7/.test(rb), 'labels straddle their lines again')
})

// ── Second pass on the live board ────────────────────────────────────

test('the tab column can shrink, so a wide board cannot widen the page', () => {
  // Shell is a grid with an `auto` column; without this a 12-rep board
  // widened the page and pushed Book off the frame.
  assert.match(tab, /gridTemplateColumns: 'minmax\(0, 1fr\)'/)
})

test('the rail counts its padding inside its bound', () => {
  const rail = readFileSync(new URL('../CalendarSidebar.jsx', import.meta.url), 'utf8')
  assert.match(rail, /boxSizing: 'border-box',\s*\n\s*overflowX: 'hidden'/)
})

test('no "no timezone set" warning while the first load is in flight', () => {
  assert.match(tab, /\(view === 'month' \|\| \(!loading && data\.timezone == null\)\)/)
  assert.match(tab, /\{!loading && data\.timezone == null \? ' — this sub-account has no timezone set' : ''\}/)
})

test('"Busy only" says so when it falls back to everyone', () => {
  const rb = readFileSync(new URL('../ResourceBoard.jsx', import.meta.url), 'utf8')
  assert.match(rb, /const fellBack = hideEmpty && resources\.length > 0/)
  assert.match(rb, /showing everyone\./)
})

test('the month fills the window', () => {
  assert.match(tab, /height=\{`calc\(100vh \/ var\(--app-zoom\) - \$\{Math\.round\(stickyTop\) \+ 20\}px\)`\}/)
  const mg = readFileSync(new URL('../MonthGrid.jsx', import.meta.url), 'utf8')
  assert.match(mg, /flex: height \? '1 0 auto' : undefined/)
})

// ── The six-day slab ──────────────────────────────────────────────────

test('a days-long appointment is a bar across its days, not a slab', async () => {
  const { isLong, longSpan } = await import('../boardLayout.js')
  const week = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']
  const live = { startsAt: '2026-11-24T10:30:00Z', endsAt: '2026-11-30T11:00:00Z' }
  assert.equal(isLong(live), true)
  assert.deepEqual(longSpan(live, week, 'Europe/London'), { from: 1, to: 6, clippedStart: false, clippedEnd: true })
  assert.equal(isLong({ startsAt: '2026-11-24T23:00:00Z', endsAt: '2026-11-25T01:00:00Z' }), false, 'overnight is still timed')
  assert.equal(longSpan({ startsAt: '2026-12-02T09:00:00Z', endsAt: '2026-12-04T09:00:00Z' }, week, 'UTC'), null)
  const grid = readFileSync(new URL('../TimeGrid.jsx', import.meta.url), 'utf8')
  // The time columns get timed bookings plus each long one's half-hour
  // START MARKER — never the long appointment itself, which is the slab.
  // Time columns get timed bookings, loose daily pieces and the markers of
  // spanning bookings — never a spanning booking itself (that is the slab).
  assert.match(grid, /cells: groupByDay\(\[\.\.\.timed, \.\.\.loose, \.\.\.markers\], zone\)/)
  assert.match(grid, /\.\.\.long\.map\(longStartPiece\)/)
  assert.match(grid, /long\.map\(\(a\) => longEndPiece\(a, zone\)\)/)
})

test('the detail card says how long in words, and which day it ends', () => {
  const src = readFileSync(new URL('../AppointmentDetail.jsx', import.meta.url), 'utf8')
  assert.match(src, /humanDuration\(mins\)/)
  assert.match(src, /const multiDay = end && !end\.isSame\(start, 'day'\)/)
})

// ── Multi-day bookings on every view ──────────────────────────────────

test('the start marker is half an hour at the real start, and carries the whole', async () => {
  const { longStartPiece } = await import('../boardLayout.js')
  const live = { id: 'L', startsAt: '2026-11-24T10:30:00Z', endsAt: '2026-11-30T11:00:00Z' }
  const p = longStartPiece(live)
  assert.equal(p.startsAt, live.startsAt)
  assert.equal(p.endsAt, '2026-11-24T11:00:00.000Z')
  assert.equal(p.id, 'L', 'menu and deal must act on the real appointment')
  assert.equal(p._whole, live)
})

test('a marker can never be dragged, and acts on the whole appointment', () => {
  const card = readFileSync(new URL('../AppointmentCard.jsx', import.meta.url), 'utf8')
  assert.match(card, /const draggable = !isBlocked && !busy && !isPiece/,
    'a dropped marker would re-time the real booking to 30 minutes')
  assert.ok(!/onSetStatus\(a, /.test(card), 'status menu acts on the piece, not the appointment')
  assert.match(card, /AppointmentDetail appointment=\{whole\}/)
})

test('the people board shows a long booking on every day it covers', () => {
  const rb = readFileSync(new URL('../ResourceBoard.jsx', import.meta.url), 'utf8')
  assert.match(rb, /const longByCell = useMemo/)
  // Markers of a SPANNING booking are not counted again (its row is);
  // a DAILY card is the booking's only presence that day, so it counts.
  assert.match(rb, /const booked = items\.filter\(\(i\) => !i\._whole \|\| i\._edge === 'daily'\)\.length \+ longs\.length/,
    'counted twice on its first day, or not at all after it')
  assert.match(rb, /height: headH/)
})

test('the month shows a long booking on every day it covers', () => {
  // Same hours each day: a line on every day. Across days: one bar across
  // them (James, 9 Dec) — see visitTimes.test.mjs for the bars.
  const mg = readFileSync(new URL('../MonthGrid.jsx', import.meta.url), 'utf8')
  assert.match(mg, /for \(const a of appointments\.filter\(\(x\) => isLong\(x\) && !isMonthBar\(x, zone\)\)\)/)
  assert.match(mg, /weekBars\(appointments, w, zone\)/)
})

test('"Busy only" means busy on the days shown, not anywhere in the fetch', () => {
  const rb = readFileSync(new URL('../ResourceBoard.jsx', import.meta.url), 'utf8')
  assert.match(rb, /const onScreen = useMemo/)
  assert.match(rb, /onScreen\.map\(\(a\) => a\.assignedUserId\)/)
  assert.ok(!/appointments\.map\(\(a\) => a\.assignedUserId\)/.test(rb), 'busy is computed from the whole range again')
})

test('a long booking does not restart each morning in the month', async () => {
  const b = await import('../boardLayout.js')
  const t = await import('../../../utils/calendarTime.js')
  const Z = 'Europe/London', clock = (iso) => t.clockTime(iso, Z)
  // A DAILY-WINDOW booking (10:30 → 11:00 across days) is at 10:30 on
  // every day — asked for on the live board; see dailyWindow.
  const tue = { startsAt: '2026-11-24T10:30:00Z', endsAt: '2026-11-30T11:00:00Z' }
  for (const d of ['2026-11-24', '2026-11-26', '2026-11-30']) assert.equal(b.longDayLabel(tue, d, Z, clock), '10:30')
  // A genuinely SPANNING booking still does not restart each morning.
  const span = { startsAt: '2026-11-24T22:00:00Z', endsAt: '2026-11-27T02:00:00Z' }
  assert.equal(b.longDayLabel(span, '2026-11-24', Z, clock), '22:00')
  assert.equal(b.longDayLabel(span, '2026-11-25', Z, clock), 'All day')
  assert.equal(b.longDayLabel(span, '2026-11-27', Z, clock), 'until 02:00')
  const allday = { startsAt: '2026-10-26T00:00:00Z', endsAt: '2026-10-31T23:59:00Z' }
  for (const d of ['2026-10-26', '2026-10-28', '2026-10-31']) assert.equal(b.longDayLabel(allday, d, Z, clock), 'All day')
})

// ── The ‹ › arrows never moved the calendar ──────────────────────────

test('setFromDay accepts the updater form that step() uses', async () => {
  // Reproduce the setter exactly as written in CalendarTab, against a
  // fake useTabState setter, and drive it the way step(1) does.
  const dayjs = (await import('dayjs')).default
  const body = tab.slice(tab.indexOf('(d) => setFromDayKey('), tab.indexOf('[setFromDayKey]'))
  assert.match(body, /typeof d === 'function' \? d\(dayjs\(prevKey\)\.startOf\('day'\)\) : d/,
    'the updater form is not handled — the arrows throw again')
  let stored = '2026-11-20'
  const setFromDayKey = (fn) => { stored = typeof fn === 'function' ? fn(stored) : fn }
  const setFromDay = (d) => setFromDayKey((prevKey) => {
    const next = typeof d === 'function' ? d(dayjs(prevKey).startOf('day')) : d
    return dayjs(next).startOf('day').format('YYYY-MM-DD')
  })
  setFromDay((d) => d.add(1, 'day'));   assert.equal(stored, '2026-11-21')
  setFromDay((d) => d.add(7, 'day'));   assert.equal(stored, '2026-11-28')
  setFromDay((d) => d.add(1, 'month')); assert.equal(stored, '2026-12-28')
  setFromDay(dayjs('2026-11-25'));      assert.equal(stored, '2026-11-25', 'a plain date still works')
})

test('an empty board explains which filter emptied it', () => {
  for (const why of ['Nobody is ticked under People.', 'No calendars are ticked.', 'No blocked time in this period.']) {
    assert.ok(tab.includes(why), `missing: ${why}`)
  }
  assert.match(tab, /if \(loading \|\| error \|\| !hasBoard \|\| visible\.length > 0\) return null/)
})

test('Book never defaults to a day in the past', () => {
  assert.match(tab, /const day = first\.isAfter\(today\) \? first : today/)
})

test('the customer picker list carries the token scope, and flags empty records', () => {
  const cp = readFileSync(new URL('../../shared/ContactPicker.jsx', import.meta.url), 'utf8')
  assert.match(cp, /popupClassName="pp-menu pp-menu-people pp-portal"/, 'picker list renders outside the token scope again')
  assert.match(cp, /No email, phone or business on file/)
})

test('the strip bar keeps the name when it is one column wide', () => {
  const grid = readFileSync(new URL('../TimeGrid.jsx', import.meta.url), 'utf8')
  assert.match(grid, /flex: '0 1 auto', minWidth: 40/)
  assert.match(grid, /flex: '0 100 auto', minWidth: 0/)
})

test('the hover card stands aside while the card menu is open', () => {
  const card = readFileSync(new URL('../AppointmentCard.jsx', import.meta.url), 'utf8')
  assert.match(card, /open=\{menuOpen \|\| quiet \? false : undefined\}/)
  assert.match(card, /onOpenChange=\{setMenuOpen\}/)
})

test('a note typed here can be read back here', () => {
  const w = readFileSync(new URL('../../../../../server/src/services/appointmentWriter.js', import.meta.url), 'utf8')
  const sy = readFileSync(new URL('../../../../../server/src/services/appointmentsSync.js', import.meta.url), 'utf8')
  assert.match(w, /notes: a\.notes \|\| a\.description \|\| null/, 'webhook drops the description we write')
  assert.match(sy, /e\.notes \|\| e\.description \|\| null/, 'sync drops the description we write')
  const d = readFileSync(new URL('../AppointmentDetail.jsx', import.meta.url), 'utf8')
  assert.match(d, /\{a\.notes && a\.notes\.trim\(\) && \(/, 'the hover card does not show the note')
})

test('the booking card re-fits when it grows', () => {
  const b = readFileSync(new URL('../BookAppointment.jsx', import.meta.url), 'utf8')
  assert.match(b, /new ResizeObserver\(fit\)/)
  assert.ok(!/settled\.current === key/.test(b), 'measured once on open again')
})

test('a long booking ends visibly on its last day, at its end time', async () => {
  const { longEndPiece } = await import('../boardLayout.js')
  const live = { id: 'L', startsAt: '2026-11-24T10:30:00Z', endsAt: '2026-11-30T11:00:00Z' }
  const p = longEndPiece(live, 'Europe/London')
  assert.equal(p.startsAt, '2026-11-30T10:30:00.000Z')
  assert.equal(p.endsAt, live.endsAt)
  assert.equal(p._edge, 'end')
  assert.equal(p._whole, live)
  assert.equal(longEndPiece({ startsAt: '2026-10-26T00:00:00Z', endsAt: '2026-10-31T23:59:00Z' }, 'Europe/London'), null)
  const card = readFileSync(new URL('../AppointmentCard.jsx', import.meta.url), 'utf8')
  assert.match(card, /a\._edge === 'end' \? `until \$\{clockTime\(whole\.endsAt, zone\)\}`/)
})

test('the booking card checks availability before Save, without blocking it', () => {
  const b = readFileSync(new URL('../BookAppointment.jsx', import.meta.url), 'utf8')
  assert.match(b, /appointmentsAPI\.freeSlots\(\{/)
  // The whole visit, not only its start (James, 9 Dec).
  assert.match(b, /const isOpen = coversVisit\(avail\.slots, chosenStartMs, chosenStartMs \+ duration \* 60000\)/)
  assert.match(b, /onClick=\{\(\) => pickSlot\(s\)\}/, 'no way to pick an accepted time')
  // A failed check must never stop a booking.
  assert.match(b, /\.catch\(\(\) => \{ if \(!cancelled\) setAvail\(\{ status: 'error', slots: \[\] \}\) \}\)/)
})


// ── A 10:30–11:00 window across days is drawn at 10:30–11:00 each day ──

test('a daily-window booking is a card at its window on every day it covers', async () => {
  const b = await import('../boardLayout.js')
  const Z = 'Europe/London'
  const live = { id: 'L', startsAt: '2026-11-24T10:30:00Z', endsAt: '2026-11-30T11:00:00Z' }
  assert.deepEqual(b.dailyWindow(live, Z), { startMin: 630, endMin: 660 })
  const wk = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']
  const pieces = b.dailyPieces(live, wk, Z)
  assert.equal(pieces.length, 6, 'Tue to Sun')
  assert.ok(pieces.every((p) => p._whole === live && p._edge === 'daily' && p.id === 'L'))
  // Genuinely all-day bookings keep the bar.
  assert.equal(b.dailyWindow({ startsAt: '2026-10-26T00:00:00Z', endsAt: '2026-10-31T23:59:00Z' }, Z), null)
  assert.equal(b.dailyWindow({ startsAt: '2026-11-24T22:00:00Z', endsAt: '2026-11-27T02:00:00Z' }, Z), null)
  const grid = readFileSync(new URL('../TimeGrid.jsx', import.meta.url), 'utf8')
  // One bar across the days when nothing overlaps; per-day cards when it would.
  assert.match(grid, /dailyPieces\(a, dayKeys, zone\)/)
  assert.match(grid, /if \(pieces\.length >= 2 && !clash\) \{/)
  assert.match(grid, /loose\.push\(\.\.\.pieces\)/)
  const rb = readFileSync(new URL('../ResourceBoard.jsx', import.meta.url), 'utf8')
  assert.match(rb, /i\._edge === 'daily'/, 'a daily card does not count as booked')
})

test('a refused drag offers Move anyway, once, with the override', () => {
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /if \(err\?\.data\?\.canOverride === true && !patch\.ignoreAvailability\)/)
  assert.match(tab, /handleMoveRef\.current\?\.\(appointment, \{ \.\.\.patch, ignoreAvailability: true \}\)/)
})

test('Reschedule: a form for the day, start, length and person, sent like a drag', async () => {
  const { reschedulePatch, lengthLabel } = await import('../reschedule.js')
  const zone = 'Europe/London'
  const a = { startsAt: '2026-12-07T14:00:00Z', endsAt: '2026-12-07T14:30:00Z', assignedUserId: 'U1' }
  // Nothing changed: nothing sent.
  assert.deepEqual(reschedulePatch(a, { day: '2026-12-07', minutes: 14 * 60, length: 30, userId: 'U1' }, zone), {})
  // Longer: new times, same person (not sent).
  assert.deepEqual(reschedulePatch(a, { day: '2026-12-07', minutes: 13 * 60, length: 120, userId: 'U1' }, zone),
    { startTime: '2026-12-07T13:00:00Z', endTime: '2026-12-07T15:00:00Z' })
  // Another person only.
  assert.deepEqual(reschedulePatch(a, { day: '2026-12-07', minutes: 14 * 60, length: 30, userId: 'U2' }, zone), { assignedUserId: 'U2' })
  assert.equal(lengthLabel(90), '1½ hrs')
  assert.equal(lengthLabel(480), '8 hrs (full day)')
  assert.equal(lengthLabel(45), '45 min')
  const card = readFileSync(new URL('../AppointmentCard.jsx', import.meta.url), 'utf8')
  assert.match(card, /label: 'Reschedule…', onClick: \(\) => onReschedule\(whole\)/)
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /onSave=\{handleMove\}/)
})

// Blakes, 10 Dec: "I cannot edit a all day event". All-day bars had a hover
// card only — no Reschedule, no Cancel. They now carry the ⋯ menu.
test('all-day bars carry the booking menu: reschedule, cancel, link', () => {
  const src = readFileSync(new URL('../BookingMenu.jsx', import.meta.url), 'utf8')
  assert.match(src, /key: 'reschedule', label: 'Reschedule…'/)
  assert.match(src, /key: 'cancelled', label: 'Cancel this appointment'/)
  assert.match(src, /if \(!a \|\| a\.kind === 'blocked'\) return \[\]/)
  for (const f of ['TimeGrid.jsx', 'ResourceBoard.jsx', 'MonthGrid.jsx']) {
    const g = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.match(g, /<BookingMenu appointment=/, `${f} draws the menu on its bars`)
    assert.match(g, /onReschedule=\{onReschedule\}/, f)
  }
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  const month = tab.slice(tab.indexOf('<MonthGrid'), tab.indexOf('/>', tab.indexOf('<MonthGrid')))
  assert.match(month, /onReschedule=\{setRescheduling\}/)
  assert.match(month, /onSetStatus=\{handleSetStatus\}/)
})

// James, 10 Dec: on the install schedule, clicking a booking only opened the
// job. It now opens Edit booking: day, time, length, all day, who is going,
// cancel, and the job as a button.
test('install schedule: a click on a booking edits it', () => {
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /onEditBooking: install \? \(a\) => setRescheduling\(a\) : null/)
  assert.match(tab, /onSetStatus=\{handleSetStatus\}\n\s+onSave=\{handleMove\}/)
  const card = readFileSync(new URL('../AppointmentCard.jsx', import.meta.url), 'utf8')
  assert.match(card, /if \(editsBooking\) jobsCtx\.onEditBooking\(whole\)/)
  for (const f of ['MonthGrid.jsx', 'TimeGrid.jsx', 'ResourceBoard.jsx']) {
    assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /onEditBooking\(/, f)
  }
  const edit = readFileSync(new URL('../RescheduleAppointment.jsx', import.meta.url), 'utf8')
  assert.match(edit, /Open \{job\.number\}/)
  assert.match(edit, /Cancel booking/)
  assert.match(edit, /All day \(one day or several in a row\)/)
  assert.match(edit, /Who is going/)
  assert.match(edit, /How long/)
})

// 10 Dec: the hover card has a button to open the booking's project or
// remedial (a delivery's too), and the calendar filters by job.
test('hover card opens the job', () => {
  const detail = readFileSync(new URL('../AppointmentDetail.jsx', import.meta.url), 'utf8')
  assert.match(detail, /const openJob = jobsCtx\?\.onOpenJob \? jobsCtx\.jobOf\(a\) : null/)
  assert.match(detail, /Open \{openJob\.kind === 'remedial' \? 'remedial' : 'project'\} \{openJob\.number\}/)
})

// Call, 10 Dec: one "project or remedial" dropdown was not enough. Four
// filters: Project, Remedial, Schedule (customer bookings), Parts & deliveries.
test('the calendar filters by project, remedial, Schedule and Parts & deliveries', () => {
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /if \(byJob && !passesJobFilters\(a, jobForTitle\(a\.title, jobIdx\), byJob\)\) return false/)
  for (const k of ['projectFilter', 'remedialFilter', 'showSchedule', 'showParts']) assert.match(tab, new RegExp(`useTabState\\(stateKey, '${k}'`))
  assert.match(tab, /aria-label="Filter by project"/)
  assert.match(tab, /aria-label="Filter by remedial"/)
  assert.match(tab, />Schedule<\/Checkbox>/)
  assert.match(tab, />Parts &amp; deliveries<\/Checkbox>/)
  // The rules, lifted out of the file (it imports React otherwise).
  const fn = tab.slice(tab.indexOf('export function isPartsItem'), tab.indexOf('/** One side'))
  const { isPartsItem, passesJobFilters, isDefaultJobFilters } = new Function(`${fn.replace(/export /g, '')}; return { isPartsItem, passesJobFilters, isDefaultJobFilters }`)()
  const p = { id: 'p1', kind: 'project' }
  const r = { id: 'r1', kind: 'remedial' }
  const visit = { kind: 'appointment', title: 'J000002 · 1st fix' }
  const delivery = { kind: 'blocked', title: 'J000002 · Delivery · Worktops' }
  const neededBy = { kind: 'blocked', title: 'R-J000005-01 · Delivery needed by · Hinges' }
  const holiday = { kind: 'blocked', title: 'Holiday' }
  assert.equal(isPartsItem(delivery), true)
  assert.equal(isPartsItem(neededBy), true)
  assert.equal(isPartsItem(holiday), false)
  assert.equal(isPartsItem({ kind: 'appointment', title: 'J000002 · Delivery' }), false)
  const all = { project: 'all', remedial: 'all', schedule: true, parts: true }
  assert.equal(isDefaultJobFilters(all), true)
  assert.equal(isDefaultJobFilters({ ...all, parts: false }), false)
  // Schedule / Parts & deliveries
  assert.equal(passesJobFilters(visit, p, { ...all, schedule: false }), false)
  assert.equal(passesJobFilters(delivery, p, { ...all, schedule: false }), true)
  assert.equal(passesJobFilters(delivery, p, { ...all, parts: false }), false)
  assert.equal(passesJobFilters(visit, p, { ...all, parts: false }), true)
  assert.equal(passesJobFilters(holiday, null, { ...all, schedule: false, parts: false }), true)
  // Project / Remedial
  assert.equal(passesJobFilters(visit, p, { ...all, project: 'none' }), false)
  assert.equal(passesJobFilters(visit, r, { ...all, project: 'none' }), true)
  assert.equal(passesJobFilters(visit, p, { ...all, project: 'job:p1', remedial: 'none' }), true)
  assert.equal(passesJobFilters(visit, { id: 'p2', kind: 'project' }, { ...all, project: 'job:p1' }), false)
  assert.equal(passesJobFilters(visit, r, { ...all, project: 'job:p1', remedial: 'none' }), false)
  assert.equal(passesJobFilters(visit, r, { ...all, remedial: 'job:r1' }), true)
  // No job: shown unless one job is picked
  assert.equal(passesJobFilters(visit, null, { ...all, project: 'none' }), true)
  assert.equal(passesJobFilters(visit, null, { ...all, project: 'job:p1' }), false)
})

// 10 Dec: clicking a booking opened Edit booking and, a moment later, its
// hover card on top — two cards. Every hover card stays shut while a dialog
// is open over the board.
test('hover cards stay shut while Edit booking (or any calendar dialog) is open', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /<HoverCardsQuiet\.Provider value=\{Boolean\(rescheduling \|\| booking \|\| linksFor \|\| draft\)\}>/)
  for (const f of ['MonthGrid.jsx', 'TimeGrid.jsx', 'ResourceBoard.jsx']) {
    const src = read(f)
    const hovers = src.match(/trigger="hover"/g).length
    const shut = src.match(/trigger="hover"\s*\n\s*open=\{quiet \? false : undefined\}/g)?.length || 0
    assert.equal(shut, hovers, f)
  }
  assert.match(read('AppointmentCard.jsx'), /open=\{menuOpen \|\| quiet \? false : undefined\}/)
})

// Blakes, 9 Dec: at 21:15 the time picker showed 21, 22 and 23 only, even
// for a date two days ahead — antd puts the chosen hour at the top of a
// padded column with a hidden scrollbar. Both time pickers use .pp-cal.
test('the time picker keeps the earlier hours in view', () => {
  const css = readFileSync(new URL('../../../styles/dealhub-tokens.css', import.meta.url), 'utf8')
  assert.match(css, /\.pp-cal \.ant-picker-time-panel-column::after \{\s*height: 0 !important;\s*display: none !important;\s*\}/)
  assert.match(css, /\.pp-cal \.ant-picker-time-panel-column \{\s*overflow-y: auto !important;/)
  for (const f of ['BookAppointment.jsx', 'RescheduleAppointment.jsx']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.match(src, /<TimePicker\s+popupClassName="pp-cal"/, f)
    assert.ok(!/disabledTime|disabledHours/.test(src), f)
  }
})

// Dropdowns and pickers, one design everywhere (10 Dec).
test('every dropdown and picker opens in the app\'s own panel', () => {
  const css = readFileSync(new URL('../../../styles/dealhub-tokens.css', import.meta.url), 'utf8')
  const theme = readFileSync(new URL('../../../theme.js', import.meta.url), 'utf8')
  const main = readFileSync(new URL('../../../main.jsx', import.meta.url), 'utf8')
  // One-line rows at 34px; only the contact picker's two-line rows are tall.
  assert.match(css, /\.pp-menu \.ant-select-item \{\s*min-height: 34px;/)
  assert.match(css, /\.pp-menu-people \.ant-select-item-option \{\s*min-height: 46px;/)
  assert.ok(!/^\.pp-menu \.ant-select-item-option \{\s*min-height: 46px/m.test(css), 'every dropdown is 46px a row again')
  // The chosen hour in the pine tint, centred.
  assert.match(css, /li\.ant-picker-time-panel-cell-selected \.ant-picker-time-panel-cell-inner[^{]*\{\s*background: var\(--tint-pine\);/)
  // Every picker gets .pp-cal from the provider; selects match even without the class.
  assert.match(theme, /timePicker: \{ classNames: \{ popup: \{ root: 'pp-cal' \} \} \}/)
  assert.match(theme, /datePicker: \{ classNames: \{ popup: \{ root: 'pp-cal' \} \} \}/)
  assert.match(theme, /optionHeight: 34,/)
  assert.match(main, /<ConfigProvider theme=\{BASE_THEME\} \{\.\.\.PICKER_POPUPS\}>/)
  // A click on an hour applies: no OK / Now under the columns.
  for (const f of ['BookAppointment.jsx', 'RescheduleAppointment.jsx']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.match(src, /needConfirm=\{false\}/, f)
    assert.match(src, /showNow=\{false\}/, f)
  }
  // The Book form's dropdowns use the shared menu.
  const book = readFileSync(new URL('../BookAppointment.jsx', import.meta.url), 'utf8')
  assert.equal((book.match(/<Select\s+popupClassName="pp-menu"/g) || []).length, 5)
})

// Blakes, 11 Dec: a one-day all-day booking on Thu 10 read "until Fri 11".
test('an all-day booking names its last day, not the day after', async () => {
  const { lastDayOf } = await import('../../../utils/calendarTime.js')
  assert.equal(lastDayOf('2026-12-11T00:00:00.000Z', 'Europe/London').format('ddd D'), 'Thu 10')
  assert.equal(lastDayOf('2026-12-11T15:00:00.000Z', 'Europe/London').format('ddd D'), 'Fri 11')
  const board = readFileSync(new URL('../ResourceBoard.jsx', import.meta.url), 'utf8')
  assert.match(board, /lastDayOf\(a\.endsAt, zone\)\.format\('YYYY-MM-DD'\) === dayKey\(a\.startsAt, zone\)\s*\?\s*' · all day'/)
  assert.ok(!/until \$\{inZone\(a\.endsAt/.test(board))
  const card = readFileSync(new URL('../AppointmentCard.jsx', import.meta.url), 'utf8')
  assert.match(card, /Daily until \$\{lastDayOf\(whole\.endsAt, zone\)/)
})

// Blakes, 11 Dec, People · 3 days: the day heading sat on every name once the
// board scrolled, and the hours ran half an hour out against the grid.
test('a multi-day People board keeps the names under the day heading', () => {
  const board = readFileSync(new URL('../ResourceBoard.jsx', import.meta.url), 'utf8')
  assert.match(board, /const DAY_HEAD_H = 28/)
  assert.match(board, /height: DAY_HEAD_H, boxSizing: 'border-box'/)
  assert.match(board, /position: 'sticky', top: days > 1 \? DAY_HEAD_H : 0, zIndex: 2/)
  assert.match(board, /height: headH \+ \(days > 1 \? DAY_HEAD_H : 0\)/)
})

// Blakes, 11 Dec: the controls dropped onto their own row under the date.
test('the calendar bar keeps the date and the controls on one row', () => {
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /display: 'flex', flexWrap: 'nowrap', gap: 'var\(--space-3\)',\s*alignItems: 'center',\s*position: 'sticky', top: 60/)
  assert.match(tab, /flex: '1 1 0', minWidth: 0,\s*gap: 'var\(--space-2\)'/)
  assert.match(tab, /\.pp-cal-toolbar \.ant-segmented-item-label \{ padding: 0 9px; \}/)
})

// Blakes, 11 Dec: on the install schedule the kind cut says what it holds —
// Schedule and Parts & deliveries — while the Deal Hub calendar keeps
// Appointments and Blocked time.
test('the install schedule names its kind cut Schedule / Parts & deliveries', () => {
  const src = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(src, /\{ label: 'Schedule', value: 'appointment' \}/)
  assert.match(src, /\{ label: 'Parts & deliveries', value: 'blocked' \}/)
  assert.match(src, /options=\{install \? INSTALL_KIND_OPTIONS : KIND_OPTIONS\}/)
  assert.match(src, /\{ label: 'Appointments', value: 'appointment' \}/, 'the Deal Hub calendar is unchanged')
  assert.match(src, /kind === 'appointment'\) \{/, 'the empty-board note matches the value the control sets')
})

// Blakes, 12 Dec: a booking made first and linked to a project afterwards stayed
// "Not linked to a job", and a remedial could not be linked at all.
test('linking a booking to a job writes the job number into its title', async () => {
  const { relinkTitle, jobIndex } = await import('../calendarJobs.js')
  const idx = jobIndex([{ number: 'J000009' }, { number: 'R-J000002-01' }, { number: 'J000002' }])
  assert.equal(relinkTitle('John Major', { number: 'J000009' }, '1st fix', idx), 'J000009 · 1st fix · John Major')
  assert.equal(relinkTitle('J000002 · 2nd fix', { number: 'J000009' }, '2nd fix', idx), 'J000009 · 2nd fix')
  assert.equal(relinkTitle('John Major', { number: 'R-J000002-01' }, 'Fitter visit', idx), 'R-J000002-01 · Fitter visit · John Major')
  assert.equal(relinkTitle('R-J000002-01 · Fitter visit', null, null, idx), 'Fitter visit')
  const links = readFileSync(new URL('../AppointmentLinks.jsx', import.meta.url), 'utf8')
  assert.match(links, /appointmentsAPI\.update\(a\.id, \{ title: newTitle, ignoreAvailability: true \}\)/)
  assert.match(links, /label: 'Remedials', options:/)
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /jobs=\{withJobs \? jobs : null\}\s*onJobSaved=\{handleJobSaved\}/)
  const server = readFileSync(new URL('../../../../../server/src/routes/appointments.js', import.meta.url), 'utf8')
  assert.match(server, /UPDATE appointments SET title = \$3 WHERE location_id = \$1 AND appointment_id = \$2/)
})
