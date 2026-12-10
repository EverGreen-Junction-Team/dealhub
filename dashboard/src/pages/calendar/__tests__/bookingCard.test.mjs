import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
const code = (f) => read(f).split('\n')
  .filter((l) => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')

// ── Double booking (James, 10 Dec) ───────────────────────────────────
// The CRM's own calendar page books over what a person already has, and the
// hub refusing the same booking read as a fault. So Save always books (the
// calendar's free-slot check is skipped), stays the normal green Save, and a
// note says what is already there.

test('Save always books, past the calendar\'s free-slot check', () => {
  const src = code('BookAppointment.jsx')
  assert.match(src, /onClick=\{\(\) => submit\(false\)\}/)
  assert.ok(!/onClick=\{submit\}/.test(src), 'Save passes the click event as `override`')
  assert.match(src, /notifyCustomer,\s*ignoreAvailability: true\s*\}\)/)
  assert.ok(!/>\s*Book anyway\s*</.test(src), 'the red "Book anyway" main button is back')
  assert.ok(!/knownClosed \?/.test(src))
})

test('the form says what the person going already has then', () => {
  const src = code('BookAppointment.jsx')
  assert.match(src, /const overlaps = overlapsFor\(appointments, \{ userId: assignedUserId/)
  assert.match(src, /\{already && <div className="pp-avail pp-avail-note" role="status">\{already\}<\/div>\}/)
  const edit = code('RescheduleAppointment.jsx')
  assert.match(edit, /overlapsFor\(appointments, \{ userId, startMs: Date\.parse\(target\.startTime\), endMs: Date\.parse\(target\.endTime\), excludeId: a\.id \}\)/)
  const tab = code('../tabs/CalendarTab.jsx')
  assert.match(tab, /await appointmentsAPI\.update\(id, \{ \.\.\.patch, ignoreAvailability: true \}\)/)
  assert.equal(tab.match(/appointments=\{data\.appointments\}/g).length, 2)
})

test('overlaps: the person\'s own, overlapping, not cancelled, not itself', async () => {
  const { overlapsFor, overlapNote } = await import('../visitTimes.js')
  const zone = 'Europe/London'
  const allDay = { id: 'a1', assignedUserId: 'u1', title: 'J000009', startsAt: '2026-12-10T00:00:00Z', endsAt: '2026-12-11T00:00:00Z' }
  const timed = { id: 'a2', assignedUserId: 'u1', title: 'J000002 · 1st fix', startsAt: '2026-12-10T14:00:00Z', endsAt: '2026-12-10T15:00:00Z' }
  const other = { id: 'a3', assignedUserId: 'u2', title: 'Not theirs', startsAt: '2026-12-10T14:00:00Z', endsAt: '2026-12-10T15:00:00Z' }
  const gone = { id: 'a4', assignedUserId: 'u1', status: 'cancelled', title: 'Gone', startsAt: '2026-12-10T14:00:00Z', endsAt: '2026-12-10T15:00:00Z' }
  const at = (h1, h2) => ({ startMs: Date.parse(`2026-12-10T${h1}:00Z`), endMs: Date.parse(`2026-12-10T${h2}:00Z`) })
  const all = [allDay, timed, other, gone]
  assert.deepEqual(overlapsFor(all, { userId: 'u1', ...at('14:30', '15:00') }).map((a) => a.id), ['a1', 'a2'])
  assert.deepEqual(overlapsFor(all, { userId: 'u1', ...at('15:00', '16:00') }).map((a) => a.id), ['a1'])
  assert.deepEqual(overlapsFor(all, { userId: 'u1', ...at('14:30', '15:00'), excludeId: 'a2' }).map((a) => a.id), ['a1'])
  assert.deepEqual(overlapsFor(all, { userId: null, ...at('14:30', '15:00') }), [])
  const fmt = { clock: (iso) => iso.slice(11, 16), day: () => 'Thu 10 Dec' }
  assert.equal(overlapNote([allDay], 'James .Co', zone, fmt), 'James .Co already has an all-day booking on Thu 10 Dec (J000009). This one is booked as well.')
  assert.equal(overlapNote([timed], 'James .Co', zone, fmt), 'James .Co already has J000002 · 1st fix at 14:00–15:00. This one is booked as well.')
  assert.match(overlapNote([allDay, timed], 'James .Co', zone, fmt), /^James \.Co already has 2 things then: J000009 \(all day Thu 10 Dec\), J000002 · 1st fix \(14:00–15:00\)\./)
  assert.equal(overlapNote([], 'James .Co', zone, fmt), null)
})

test('"Book it anyway" appears only when the server says it would help', () => {
  const src = code('BookAppointment.jsx')
  assert.match(src, /setCanOverride\(!override && err\.data\?\.canOverride === true\)/,
    'the button is offered on refusals the override cannot fix')
  assert.match(src, /\{canOverride && \(/)
  assert.match(src, /onClick=\{\(\) => submit\(true\)\}/)
})

test('internal notes reach the request as description', () => {
  const src = code('BookAppointment.jsx')
  assert.match(src, /description: notes\.trim\(\) \|\| undefined/)
  assert.match(src, /maxLength=\{5000\}/, 'no cap on a field GHL caps at 5000')
})

test('labels are read, not decorated', () => {
  const src = read('BookAppointment.jsx')
  const block = src.slice(src.indexOf('.pp-quick-label {'), src.indexOf('}', src.indexOf('.pp-quick-label {')))
  assert.ok(!/uppercase/.test(block), 'labels are uppercase again')
  assert.match(block, /color: var\(--text-body\)/, 'labels are muted again')
})

test('the controls have visible edges before hover', () => {
  const src = read('BookAppointment.jsx')
  assert.match(src, /\.pp-quick \.ant-input \{[^}]*border-color: var\(--border-default\) !important/,
    'controls are borderless until hovered again')
})

// ── The hover card ───────────────────────────────────────────────────

test('both views use the shared detail card, portalled with tokens', () => {
  for (const f of ['AppointmentCard.jsx', 'MonthGrid.jsx']) {
    const src = code(f)
    assert.match(src, /<Popover[\s\S]*?content=\{<AppointmentDetail/, `${f} is not using the detail card`)
    assert.match(src, /rootClassName="pp-portal"/, `${f} portals outside the token scope`)
    assert.ok(!/<Tooltip title=\{tip\}/.test(src), `${f} went back to the dark tooltip`)
  }
})

test('the name is not printed twice', () => {
  const src = code('AppointmentDetail.jsx')
  assert.match(src, /a\.title && !same\(a\.title, label\)/, 'title shown even when it repeats the name')
  assert.match(src, /trim\(\)\.toLowerCase\(\)/, 'the comparison is exact, and GHL re-cases titles')
})
