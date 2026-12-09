import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { allDayIso, allDaySpan, coversVisit, addDays, daysBetween } from '../visitTimes.js'
import { reschedulePatch } from '../reschedule.js'
import { movePatch, weekBars, isMonthBar } from '../boardLayout.js'
import { isoForSlot } from '../../../utils/calendarTime.js'

// James, 9 Dec: installs booked all day, one day or several in a row,
// shown as one bar in the month, movable, and the installer kept.
const Z = 'Europe/London'

test('all day is 00:00 on the first day to 00:00 after the last', () => {
  const { startTime, endTime } = allDayIso('2026-12-16', '2026-12-18', Z)
  assert.equal(Date.parse(startTime), Date.parse('2026-12-16T00:00:00Z'))
  assert.equal(Date.parse(endTime), Date.parse('2026-12-19T00:00:00Z'))
  // One day, and a last day before the first is read as the first.
  const one = allDayIso('2026-12-16', '2026-12-10', Z)
  assert.equal(Date.parse(one.endTime) - Date.parse(one.startTime), 86400000)
})

test('all day across the clock change is still midnight to midnight', () => {
  const { startTime, endTime } = allDayIso('2027-03-27', '2027-03-29', Z)
  assert.equal(Date.parse(startTime), Date.parse('2027-03-27T00:00:00Z'))
  assert.equal(Date.parse(endTime), Date.parse('2027-03-29T23:00:00Z'))
  assert.deepEqual(allDaySpan(startTime, endTime, Z), { first: '2027-03-27', last: '2027-03-29' })
})

test('an all-day booking is recognised, a timed one is not', () => {
  assert.deepEqual(allDaySpan('2026-12-16T00:00:00Z', '2026-12-19T00:00:00Z', Z), { first: '2026-12-16', last: '2026-12-18' })
  assert.equal(allDaySpan('2026-12-16T09:00:00Z', '2026-12-16T11:00:00Z', Z), null)
  assert.equal(addDays('2026-12-30', 3), '2027-01-02')
  assert.equal(daysBetween('2026-12-30', '2027-01-02'), 3)
})

test('the whole visit must be free, not only its start', () => {
  const s = Date.parse('2026-12-16T10:00:00Z')
  const slots = [0, 30, 60, 90].map((m) => new Date(s + m * 60000).toISOString())
  assert.equal(coversVisit(slots, s, s + 120 * 60000), true)
  assert.equal(coversVisit(slots.slice(0, 3), s, s + 120 * 60000), false)
})

test('reschedule to all day sends whole days past the slot check', () => {
  const a = { startsAt: '2026-12-16T09:00:00Z', endsAt: '2026-12-16T10:00:00Z', assignedUserId: 'u1' }
  const p = reschedulePatch(a, { day: '2026-12-16', minutes: 0, length: 60, userId: 'u1', allDay: true, lastDay: '2026-12-18' }, Z)
  assert.equal(Date.parse(p.startTime), Date.parse('2026-12-16T00:00:00Z'))
  assert.equal(Date.parse(p.endTime), Date.parse('2026-12-19T00:00:00Z'))
  assert.equal(p.ignoreAvailability, true)
  assert.equal('assignedUserId' in p, false)
  // Unchanged all-day: nothing to send.
  const b = { startsAt: p.startTime, endsAt: p.endTime, assignedUserId: 'u1' }
  assert.deepEqual(reschedulePatch(b, { day: '2026-12-16', minutes: 0, length: 60, userId: 'u1', allDay: true, lastDay: '2026-12-18' }, Z), {})
})

test('dragging an all-day booking moves whole days and keeps the person', () => {
  const a = { startsAt: '2026-12-16T00:00:00Z', endsAt: '2026-12-19T00:00:00Z', assignedUserId: 'u1' }
  const p = movePatch(a, { day: '2026-12-21', minutes: 0, userId: 'u1' }, Z, isoForSlot)
  assert.equal(Date.parse(p.startTime), Date.parse('2026-12-21T00:00:00Z'))
  assert.equal(Date.parse(p.endTime), Date.parse('2026-12-24T00:00:00Z'))
  assert.equal(p.ignoreAvailability, true)
  assert.equal('assignedUserId' in p, false)
})

test('the month draws a multi-day booking as one bar, lanes never overlap', () => {
  const week = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']
  const wedFri = { id: 'a', startsAt: '2026-12-16T00:00:00Z', endsAt: '2026-12-19T00:00:00Z' }
  const monThu = { id: 'b', startsAt: '2026-12-14T00:00:00Z', endsAt: '2026-12-18T00:00:00Z' }
  const sat = { id: 'c', startsAt: '2026-12-19T00:00:00Z', endsAt: '2026-12-21T00:00:00Z' }
  const timed = { id: 'd', startsAt: '2026-12-16T09:00:00Z', endsAt: '2026-12-16T11:00:00Z' }
  const bars = weekBars([wedFri, monThu, sat, timed], week, Z)
  const by = Object.fromEntries(bars.map((b) => [b.appointment.id, b]))
  assert.equal(bars.length, 3)
  assert.deepEqual([by.a.from, by.a.to], [2, 4])
  assert.notEqual(by.a.lane, by.b.lane)
  assert.equal(by.c.lane, 0)
  assert.equal(isMonthBar(timed, Z), false)
  // Into next week: cut on the right.
  const next = weekBars([{ id: 'e', startsAt: '2026-12-19T00:00:00Z', endsAt: '2026-12-23T00:00:00Z' }], week, Z)
  assert.equal(next[0].clippedEnd, true)
})

test('the forms offer All day and the round-robin person is required', () => {
  const book = readFileSync(new URL('../BookAppointment.jsx', import.meta.url), 'utf8')
  assert.match(book, /All day/)
  assert.match(book, /allDayIso\(/)
  assert.doesNotMatch(book, /max=\{600\}/)
  assert.match(book, /roundRobin && !assignedUserId/)
  const re = readFileSync(new URL('../RescheduleAppointment.jsx', import.meta.url), 'utf8')
  assert.match(re, /Last day/)
  assert.match(re, /allowClear=\{!a\.assignedUserId\}/)
  const month = readFileSync(new URL('../MonthGrid.jsx', import.meta.url), 'utf8')
  assert.match(month, /<MonthBar/)
})

test('a saved booking shows at once, and the job picker never shows a record id (ticket, 7 Dec)', () => {
  const tab = readFileSync(new URL('../../tabs/CalendarTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /const delays = \[0, /)
  assert.match(tab, /appointments: overlayPending\(res\.appointments \|\| \[\], pendingWrites\.current\),[\s\S]*appointments: overlayPending\(res\.appointments \|\| \[\], pendingWrites\.current\),/)
  const book = readFileSync(new URL('../BookAppointment.jsx', import.meta.url), 'utf8')
  assert.match(book, /options=\{jobOptions\}/)
  assert.match(book, /opts\.unshift\(\{ value: jobId, label: number \|\| 'Loading job…' \}\)/)
})
