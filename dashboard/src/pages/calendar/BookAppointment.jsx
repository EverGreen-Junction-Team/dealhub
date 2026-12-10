import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { Select, Input, TimePicker, DatePicker, Checkbox, Button } from 'antd'
import {
  CloseOutlined, ClockCircleOutlined, UserOutlined, TeamOutlined,
  EnvironmentOutlined, CalendarOutlined, BellOutlined, FileTextOutlined
} from '@ant-design/icons'
import dayjs from 'dayjs'
import ContactPicker from '../shared/ContactPicker'
import { bookingTitle, BOOKABLE_VISITS } from './calendarJobs'
import { useModal } from '../../hooks/useModal'
import { appointmentsAPI } from '../../api/appointments'
import { isoForSlot, DEFAULT_SLOT_MINUTES, inZone, clockTime } from '../../utils/calendarTime'
import { allDayIso, coversVisit, overlapsFor, overlapNote } from './visitTimes'
import { LENGTHS as VISIT_LENGTHS, lengthLabel } from './reschedule'

// ── The look ──────────────────────────────────────────────────────────
//
// Scoped under .pp-quick so nothing here escapes into the rest of the app.
//
// The controls are borderless until you point at one. That is the trick that
// makes a card of eight inputs read as a card of eight FACTS — the boxes
// appear only for the row you are about to change. It needs CSS rather than
// props because ContactPicker's Select is inside another component and takes
// no styling of its own; one rule here covers every control on the card and
// keeps them consistent, which eight separate `variant` props would not.
const QUICK_CSS = `
/* ── THE CONTROLS HAVE EDGES NOW ─────────────────────────────────────
 *
 * This reverses a deliberate decision, twice. The card was built
 * borderless on purpose — the idea being that eight inputs with eight
 * boxes read as a form, while eight borderless rows read as eight
 * FACTS, with the box appearing only for the row you are about to
 * change. The first correction added a faint fill, because fully
 * transparent meant "Unassigned" and "Choose a calendar" were
 * indistinguishable from the help text under them.
 *
 * A fill was not enough either. The report both times was the same —
 * the options are not clear — and the second one came with GHL's own
 * appointment modal beside it: white fields, a real 1px border on every
 * one, nothing hidden until hover. Two reports of the same confusion
 * against one designer's intent is not a tie.
 *
 * The reason the original idea does not survive contact is that
 * discoverability cannot be a hover state. A rep scanning this card
 * decides what is editable BEFORE moving the pointer, and a control
 * that only looks like a control once it is found is only found by
 * people who already knew.
 *
 * Hover and focus still escalate — border darkens, then goes brand —
 * so the three steps survive; they just start from something visible. */
.pp-quick .ant-select-selector,
.pp-quick .ant-picker,
.pp-quick .ant-input-number,
.pp-quick .ant-input {
  background: var(--surface-card);
  border-color: var(--border-default) !important;
  box-shadow: none !important;
  transition: background 110ms linear, border-color 110ms linear;
}
.pp-quick .ant-select:hover .ant-select-selector,
.pp-quick .ant-picker:hover,
.pp-quick .ant-input-number:hover,
.pp-quick .ant-input:hover {
  background: var(--surface-card);
  border-color: var(--border-strong) !important;
}
/* Focus still draws a real border. Hover is a hint that something is
   editable; focus has to say exactly which box the keyboard is in. */
.pp-quick .ant-select-focused .ant-select-selector,
.pp-quick .ant-picker-focused,
.pp-quick .ant-input-number-focused,
.pp-quick .ant-input:focus {
  background: var(--surface-card);
  border-color: var(--brand-primary) !important;
}
.pp-quick .ant-picker-input > input { cursor: pointer; }

.pp-quick-title.ant-input {
  /* The exception: it already has focus and an underline, so a fill as
     well would make the loudest thing on the card louder still. */
  background: transparent;
  font-size: var(--text-xl);
  font-weight: var(--weight-semibold);
  color: var(--text-heading);
  padding-left: 6px;
  border-bottom: 1px solid var(--border-default) !important;
  border-radius: 0;
}
.pp-quick-title.ant-input:focus {
  border-bottom: 2px solid var(--brand-primary) !important;
  background: transparent;
}
.pp-quick-sub {
  margin: 6px 0 var(--space-4) 6px;
  font-size: var(--text-sm);
  color: var(--text-muted);
}

.pp-quick-row {
  display: grid;
  grid-template-columns: 26px 1fr;
  align-items: start;
  gap: 8px;
  /* minWidth 0 so a long calendar or contact name truncates inside its
     control instead of widening the grid column and the card with it. */
  min-width: 0;
  padding: 6px 0;
}
/* ── LABELS ARE READ, NOT DECORATED ──────────────────────────────────
 *
 * These were 13px, uppercase, letter-spaced and --text-muted. Every one
 * of those four choices makes a label harder to read, and together they
 * made the card's own field names quieter than the values beside them.
 * Uppercase is the worst of them: it strips the word shapes the eye
 * actually reads and makes short labels look like category tags rather
 * than names of things.
 *
 * GHL's own appointment modal, which is the comparison that prompted
 * this, does none of it: sentence case, a step up in size, near-black,
 * medium weight. That is what a label looks like when it is meant to be
 * read rather than to recede, so that is what these are now. */
.pp-quick-label {
  margin: 0 0 3px 12px;
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  color: var(--text-body);
}

.pp-quick-icon {
  display: flex;
  justify-content: center;
  /* Aligns with the LABEL now, not with the control below it. */
  padding-top: 2px;
  font-size: 15px;
  color: var(--text-muted);
}
/* --text-muted, not --text-faint. Faint is #6f7784: 4.52:1 on white, a
   pass by 0.02, and these lines carry the things a rep most needs to
   read — which calendar, whose, how long. */
.pp-quick-hint {
  display: block;
  margin: 3px 0 0 12px;
  font-size: var(--text-sm);
  color: var(--text-muted);
}

.pp-quick-x {
  border: none;
  background: none;
  padding: 4px 6px;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  cursor: pointer;
}
.pp-quick-x:hover { background: var(--surface-sunken); }
.pp-quick-more {
  border: none;
  background: none;
  padding: 0;
  font-size: var(--text-sm);
  color: var(--text-link);
  cursor: pointer;
}
.pp-quick-more:hover { text-decoration: underline; }
.pp-avail {
  margin: 6px 0 0 12px;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  font-size: var(--text-sm);
  line-height: 1.4;
}
.pp-avail-ok {
  color: var(--accent-pine-text);
  background: var(--tint-pine);
}
.pp-avail-note {
  background: var(--tint-sky, #e8f1fb);
  color: var(--text-body);
  border-left: 3px solid var(--accent-sky, #2470c2);
}
.pp-avail-warn {
  color: var(--text-body);
  background: var(--tint-gold, #fdf3dc);
  border-left: 3px solid var(--accent-gold);
}
.pp-avail-chip {
  border: 1px solid var(--border-strong);
  background: var(--surface-card);
  border-radius: var(--radius-pill);
  padding: 2px 10px;
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  color: var(--text-heading);
  cursor: pointer;
}
.pp-avail-chip:hover { border-color: var(--brand-primary); color: var(--brand-primary); }
.pp-quick-dim {
  font-size: var(--text-sm);
  color: var(--text-muted);
  padding: 0 2px;
}
`

// Book an appointment from the board, as Google Calendar's quick-create card.
//
// ── WHY IT LOOKS LIKE THIS ───────────────────────────────────────────
//
// The old version was an honest form: a stack of labelled fields, each with
// a sentence of help under it. Correct, and slow — eight labels and five
// hints to read before the first keystroke, for a job that is usually "half
// nine on Tuesday, Mrs Patel".
//
// Google's card is faster for one reason worth copying: the TITLE is the
// only thing with focus and the only thing that looks like an input.
// Everything else is a line of text beside an icon, already filled in from
// where you clicked, and you touch it only if it is wrong. The icons replace
// the labels — a clock, a person, a pin — which is what lets five rows fit
// in the space three labelled fields used to take.
//
// So the prefill is not a convenience here, it is the design. A card that
// opened empty would need all its labels back.
//
// ── IT SPRINGS FROM WHERE YOU CLICKED ────────────────────────────────
//
// Anchored to the click, not centred, because that is what connects "I
// clicked 12:30 on Tuesday" to the card now claiming Tuesday 12:30. A
// centred dialog makes you re-read the date to check it took. Opened from
// the toolbar button there is no click to anchor to, and it centres.
//
// ── THE TWO FIELDS GHL WILL NOT DO WITHOUT ───────────────────────────
//
// A calendar and a customer. Neither is obvious and both have a
// sensible-looking wrong answer: the calendar looks like a formality until
// you learn it carries the working hours and the timezone, and "no
// customer" looks reasonable until you learn that is blocked time, which
// lives somewhere else entirely. They keep their explanations — as one short
// line each, shown where the row is, not as permanent help text.
//
// ── WHY A SLOT PICKER WOULD BE WRONG ─────────────────────────────────
//
// GHL can list a calendar's free slots, and a customer-facing booking widget
// should certainly ask. This is a dispatcher putting a visit in the diary,
// usually on the phone to the customer, and they already know when. The
// calendar's availability rules still apply — the server does not override
// them — so a time outside working hours is refused by GHL and the reason is
// shown here. That is the right order: let the dispatcher say what they
// mean, and let the calendar object if it must.

// ── WIDTH, AND THE ZOOM THAT MADE 428 LOOK LIKE 364 ──────────────────
//
// Google's quick-create card is about 448 real pixels. This one was 428,
// which sounds close and was not: the app renders at zoom 0.85, so 428 CSS
// pixels paint at roughly 364 — about four fifths of Google's. Comparing
// the two side by side, that is the whole difference.
//
// 520 puts it back at ~442 painted at the default zoom, near enough to
// match. Deliberately a plain CSS pixel value rather than
// `calc(448px / var(--app-zoom))`: the zoom is a user setting now, and
// somebody who picks a smaller one is asking for everything to be smaller,
// this card included. Dividing it out would make this the one piece of the
// app that ignores them.
//
// It is not only about matching Google. At 428 the two longest hints wrapped
// to a second line each, which pushed the card taller to save width it was
// not short of — and a hint that wraps reads as a paragraph rather than an
// aside.
const CARD_WIDTH = 520
// Keep the card this far from the viewport edge when it is nudged back in.
const EDGE_GUTTER = 12

// Where a new booking starts when nothing was clicked (the Book button).
//
// 09:00 — unless that is already gone today. Found live: Book at 12:40 opened
// a card for 09:00 the same morning, a time GHL would refuse or, worse, book
// into the past. So today after nine it is the next half hour, and after the
// last half hour of the day it is tomorrow at nine. Exported for its test.
export function defaultStart(initial, zone) {
  const day = dayjs(initial?.day || undefined)
  if (initial?.minutes != null) return { day, minutes: initial.minutes }
  const now = inZone(new Date().toISOString(), zone)
  const nowMins = now.hour() * 60 + now.minute()
  if (now.format('YYYY-MM-DD') !== day.format('YYYY-MM-DD') || nowMins < 9 * 60) {
    return { day, minutes: 9 * 60 }
  }
  const next = Math.ceil((nowMins + 1) / 30) * 30
  if (next > 23 * 60 + 30) return { day: day.add(1, 'day'), minutes: 9 * 60 }
  return { day, minutes: next }
}

export default function BookAppointment({
  // Prefilled from wherever the rep clicked: a time, a day, a person, and
  // the point on screen to spring from.
  initial,
  zone,
  resources,
  onClose,
  onBooked,
  // Called on every change to when/how long/what it is called, so the grid
  // behind can draw the slot being booked. See DraftSlot: the card says
  // roughly where, and only the grid can say exactly.
  onDraft,
  // calendarIndex() from the board, so each calendar in the picker shows
  // the colour its bookings are drawn in, and the draft previews in it.
  calendarColours = null,
  // Operations Hub jobs, on the install schedule: the form then asks for the
  // job and the visit and writes the title the client's model asks for —
  // "J000123 · 1st fix" — so the booking is matched to the job everywhere.
  // initial may carry jobId, visit, contactId, address and title.
  jobs = null,
  // The board's bookings, so the form can say what the person going
  // already has at that time (double booking is allowed — James, 10 Dec).
  appointments = []
}) {
  const modalRef = useModal()

  const [calendars, setCalendars] = useState([])
  const [calendarsError, setCalendarsError] = useState(null)
  const [loadingCalendars, setLoadingCalendars] = useState(true)

  const [calendarId, setCalendarId] = useState(null)
  const [contactId, setContactId] = useState(initial?.contactId || null)
  const [day, setDay] = useState(() => defaultStart(initial, zone).day)
  const [time, setTime] = useState(() => (
    dayjs().startOf('day').add(defaultStart(initial, zone).minutes, 'minute')
  ))
  const [duration, setDuration] = useState(DEFAULT_SLOT_MINUTES)
  // ALL DAY, one day or several in a row (James, 9 Dec: installs run Wed to
  // Fri). Saved as 00:00 on the first day to 00:00 after the last, with the
  // installer on it — how the CRM and Google keep an all-day event.
  const [allDay, setAllDay] = useState(false)
  const [endDay, setEndDay] = useState(() => defaultStart(initial, zone).day)

  // ── IS THE CHOSEN TIME ONE GHL WILL ACCEPT? ────────────────────────────
  // Found on the live board: GHL refused a visibly empty slot ("no longer
  // available") because of the calendar's own hours and interval, which the
  // grid cannot show. So the card asks GHL for the day's open times as soon
  // as a calendar and a day are chosen, and says so under When — before
  // Save, not after. Never blocking: a failed check just shows nothing.
  const [avail, setAvail] = useState({ status: 'idle', slots: [] })
  const [assignedUserId, setAssignedUserId] = useState(initial?.userId || null)
  const [jobId, setJobId] = useState(initial?.jobId || null)
  const [visit, setVisit] = useState(initial?.visit || null)
  const [title, setTitle] = useState(() => initial?.title || (() => {
    const j = (jobs || []).find((x) => x.id === initial?.jobId)
    return j ? bookingTitle(j, initial?.visit) : ''
  })())
  const [address, setAddress] = useState(initial?.address || '')
  // Picking the job or the visit writes the title; the customer and the
  // address come from the job when they are still empty.
  const pickJob = (id, v = visit) => {
    const j = (jobs || []).find((x) => x.id === id) || null
    setJobId(id)
    setTitle(bookingTitle(j, v))
    if (j?.client?.id && !contactId) setContactId(j.client.id)
    if (j?.address && !address) setAddress([j.address, j.postcode].filter(Boolean).join(', '))
  }
  // Asked for a job from outside ("Book" on a job), but the jobs list arrived
  // after the form opened: fill in from it once it is here.
  useEffect(() => {
    if (!initial?.jobId || !jobs?.length) return
    const j = jobs.find((x) => x.id === initial.jobId)
    if (!j) return
    if (!title) setTitle(bookingTitle(j, visit))
    if (j.client?.id && !contactId) setContactId(j.client.id)
    if (j.address && !address) setAddress([j.address, j.postcode].filter(Boolean).join(', '))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs])
  // OFF by default, and the only place in this app that offers to turn it
  // on. Booking is the one moment where emailing the customer is arguably
  // right — they have just agreed to the visit — so the choice is offered
  // here and nowhere else. Moving and cancelling never notify.
  const [notifyCustomer, setNotifyCustomer] = useState(false)

  // The optional half: a place and a confirmation email. Folded away because
  // most bookings use neither, and every row on this card costs a glance.
  // Google calls the same affordance "More options"; this one only expands,
  // because there is no fuller editor to send you to.
  const [more, setMore] = useState(() => Boolean(initial?.address))

  // What the dispatcher wants the visit's owner to know. Lands in GHL's
  // appointment description — the only free-text field Create Appointment
  // has (verified against the v3 docs). See createGhlAppointment.
  const [notes, setNotes] = useState('')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  // Set when GHL refused on AVAILABILITY — a taken slot, or outside the
  // calendar's hours. Only then is "Book it anyway" offered; the server
  // decides, because only it sees GHL's own wording.
  const [canOverride, setCanOverride] = useState(false)

  // Escape closes it. Bound here rather than in useModal — see that hook's
  // note: every dialog owns its own, guarded against firing mid-save so a
  // keypress cannot abandon a booking that is already on its way to the CRM.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !saving) onClose?.()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [saving, onClose])

  useEffect(() => {
    let live = true
    appointmentsAPI.calendars()
      .then((res) => {
        if (!live) return
        const list = res.calendars || []
        setCalendars(list)
        // One calendar is the common case in a small sub-account, and making
        // someone choose from a list of one is a click that teaches nothing.
        if (list.length === 1) setCalendarId(list[0].id)
      })
      .catch((err) => { if (live) setCalendarsError(err.message) })
      .finally(() => { if (live) setLoadingCalendars(false) })
    return () => { live = false }
  }, [])

  // The job, by its number, even before the jobs list has arrived. Opened
  // from a job (J000008 → Book a visit) the form has the job's record id at
  // once and the list a moment later; in between the picker showed the raw
  // id (ticket, 7 Dec). Until the list has it, the job number from the
  // title stands in.
  const jobOptions = useMemo(() => {
    const opts = (jobs || []).map((j) => ({ value: j.id, label: [j.number, j.kind === 'remedial' ? j.name : j.address, j.postcode].filter(Boolean).join(' · ') }))
    if (jobId && !opts.some((o) => o.value === jobId)) {
      const number = String(initial?.title || title || '').split(' · ')[0].trim()
      opts.unshift({ value: jobId, label: number || 'Loading job…' })
    }
    return opts
  }, [jobs, jobId, initial?.title, title])

  const assignable = useMemo(
    () => (resources || []).filter((r) => r.assignable && !r.isUnassigned),
    [resources]
  )

  const dayKey = day.format('YYYY-MM-DD')
  useEffect(() => {
    if (!calendarId) { setAvail({ status: 'idle', slots: [] }); return undefined }
    let cancelled = false
    setAvail((a) => ({ status: 'loading', slots: a.slots }))
    // The whole day in the board's zone, end exclusive — as the API wants.
    const { startTime: from, endTime: to } = isoForSlot(dayKey, 0, 24 * 60, zone)
    appointmentsAPI.freeSlots({
      calendarId, from, to, timezone: zone,
      ...(assignedUserId ? { userId: assignedUserId } : {})
    })
      .then((r) => { if (!cancelled) setAvail({ status: 'ok', slots: r?.slots || [] }) })
      .catch(() => { if (!cancelled) setAvail({ status: 'error', slots: [] }) })
    return () => { cancelled = true }
  }, [calendarId, dayKey, assignedUserId, zone])

  const chosenStartMs = Date.parse(
    isoForSlot(dayKey, time.hour() * 60 + time.minute(), duration, zone).startTime
  )
  // The whole visit, not only its start: a 2-hour visit needs every slot
  // it covers free (visitTimes.coversVisit).
  const isOpen = coversVisit(avail.slots, chosenStartMs, chosenStartMs + duration * 60000)
  // The nearest open times, earlier and later, so a refused 14:15 can
  // become an accepted 14:30 in one click.
  const nearby = avail.slots
    .map((s) => ({ s, d: Math.abs(Date.parse(s) - chosenStartMs) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 6)
    .map((x) => x.s)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
  const pickSlot = (iso) => {
    const t = inZone(iso, zone)
    setTime(time.hour(t.hour()).minute(t.minute()))
  }

  const chosenCalendar = calendars.find((c) => c.id === calendarId)
  // DOUBLE BOOKING IS ALLOWED (James, 10 Dec): the CRM's own calendar page
  // books over what is there, and the hub refusing the same booking read as
  // a fault. Save always books; what the person already has then is said in
  // a note instead (from the board's bookings).
  const span = allDay
    ? allDayIso(day.format('YYYY-MM-DD'), endDay.format('YYYY-MM-DD'), zone)
    : isoForSlot(dayKey, time.hour() * 60 + time.minute(), duration, zone)
  const overlaps = overlapsFor(appointments, { userId: assignedUserId, startMs: Date.parse(span.startTime), endMs: Date.parse(span.endTime) })
  const personName = (resources || []).find((r) => r.id === assignedUserId)?.name || null
  const already = overlapNote(overlaps, personName, zone, { clock: (iso) => clockTime(iso, zone), day: (k) => dayjs(k).format('ddd D MMM') })
  // A round-robin calendar (Installs) hands an unassigned booking to whoever
  // it likes — it gave two to someone nobody chose (James, 9 Dec). So on one
  // the person going has to be picked.
  const roundRobin = /round/i.test(chosenCalendar?.type || '')

  // ── OVERRIDING, AND ONLY ON PURPOSE ──────────────────────────────
  //
  // GHL's availability check is the calendar owner's rule, and most of
  // the time it is right: a slot that is taken is taken. But a
  // dispatcher double-booking a surveyor because the customer can only
  // do 3pm is a decision a person makes, not a mistake to prevent — and
  // GHL's own calendar lets an admin do exactly that.
  //
  // So the first save always respects availability. Only when GHL says
  // no FOR THAT REASON does the card offer a second, explicit button,
  // and only that button sends ignoreFreeSlotValidation. Defaulting the
  // override on would make the check decorative; never offering it
  // would leave the rep with nowhere to go but GHL itself.
  const submit = async (override = false) => {
    setError(null)
    setCanOverride(false)
    if (!calendarId) return setError('Pick a calendar.')
    if (!contactId) return setError('Pick a customer.')
    if (roundRobin && !assignedUserId) return setError(`Pick who is going. ${chosenCalendar?.name || 'This calendar'} shares out bookings itself, so left empty it would choose someone for you.`)

    setSaving(true)
    try {
      // Built through the same helper the drag path uses, so a booking and a
      // move cannot disagree about what "10:00 on the board" means. It
      // carries the offset, which is what stops GHL reinterpreting the time
      // against a calendar in another zone.
      const { startTime, endTime } = allDay
        ? allDayIso(day.format('YYYY-MM-DD'), endDay.format('YYYY-MM-DD'), zone)
        : isoForSlot(
          day.format('YYYY-MM-DD'),
          time.hour() * 60 + time.minute(),
          duration,
          zone
        )
      // An all-day visit goes past the calendar's slot-length check: no
      // calendar has a 24-hour slot (James, 9 Dec). A 1, 2 or 4-hour visit
      // is checked by the server, which skips the slot length only when
      // every slot the visit covers is free (routes/appointments.js).
      const res = await appointmentsAPI.create({
        calendarId,
        contactId,
        startTime,
        endTime,
        assignedUserId: assignedUserId || undefined,
        title: title.trim() || undefined,
        address: address.trim() || undefined,
        description: notes.trim() || undefined,
        notifyCustomer,
        // Always: the hub books over what is there (James, 10 Dec). What is
        // there is said in the note under When, before Save.
        ignoreAvailability: true
      })
      onBooked?.(res.appointment, { notified: notifyCustomer })
    } catch (err) {
      // GHL's own words. For a booking the commonest refusal is the
      // calendar's availability — "outside working hours", "slot taken" —
      // and that names the thing the dispatcher has to change.
      setError(err.message || 'That booking was refused.')
      setCanOverride(!override && err.data?.canOverride === true)
      setSaving(false)
    }
  }

  // Push the draft out on every change, and withdraw it on close. The
  // effect is the only place that does this, so the block cannot be left
  // behind by a path that forgot to clear it — closing unmounts this
  // component, and the cleanup runs.
  useEffect(() => {
    // An all-day draft has no time to draw it at; the bar appears once saved.
    if (allDay) { onDraft?.(null); return undefined }
    onDraft?.({
      day: day.format('YYYY-MM-DD'),
      minutes: time.hour() * 60 + time.minute(),
      duration,
      title,
      userId: assignedUserId || null,
      // The chosen calendar's colour — the colour it will be saved in.
      colour: (calendarId && calendarColours?.colours?.get(calendarId)) || null
    })
    return () => onDraft?.(null)
  }, [allDay, day, time, duration, title, assignedUserId, calendarId, calendarColours, onDraft])

  const place = useAnchoredCard(initial?.anchor, modalRef)

  return (
    <div
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}
      style={{
        position: 'fixed', inset: 0, zIndex: 60,
        // Lighter than the app's other dialogs. This one points at a slot on
        // the grid behind it, and a heavy scrim hides the thing it is
        // pointing at.
        background: 'rgba(16,20,24,0.18)'
      }}
    >
      <style>{QUICK_CSS}</style>
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Book an appointment"
        className="pp-quick"
        style={{
          position: 'absolute',
          ...place,
          // Divided by the zoom, like everywhere else in this app: vw/vh are
          // measured against the real viewport and then scaled down with the
          // rest of <body>, so an undivided 86vh is really 73% of the screen.
          width: `min(${CARD_WIDTH}px, calc(100vw / var(--app-zoom) - 24px))`,
          maxHeight: 'calc(86vh / var(--app-zoom))', overflowY: 'auto',
          background: 'var(--surface-card)',
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-overlay)',
          padding: '10px var(--space-4) var(--space-4)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            disabled={saving}
            className="pp-quick-x"
          >
            <CloseOutlined />
          </button>
        </div>

        {/* THE ONLY THING THAT LOOKS LIKE AN INPUT, and it holds focus on
            open. Everything below is already filled in. */}
        {jobs && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 4 }}>
            <Select
              popupClassName="pp-menu"
              showSearch
              optionFilterProp="label"
              placeholder="Which job?"
              value={jobId}
              onChange={(id) => pickJob(id)}
              style={{ flex: 2, minWidth: 0 }}
              options={jobOptions}
            />
            <Select
              popupClassName="pp-menu"
              placeholder="Visit"
              value={visit}
              onChange={(v) => { setVisit(v); pickJob(jobId, v) }}
              style={{ flex: 1, minWidth: 0 }}
              options={BOOKABLE_VISITS.map((v) => ({ value: v, label: v }))}
            />
          </div>
        )}
        <Input
          autoFocus
          variant="borderless"
          className="pp-quick-title"
          placeholder="Add title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onPressEnter={() => { if (!saving) submit(false) }}
        />
        <p className="pp-quick-sub">
          {/* Shortened. It sat directly under the one field with focus and
              was the longest sentence on the card, which made the first
              thing you read a caveat about a field you can skip. */}
          Optional — your CRM will name it.
        </p>

        <Row icon={<ClockCircleOutlined />} label="When">
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
            <DatePicker
              popupClassName="pp-cal"
              value={day}
              onChange={(d) => { if (!d) return; setDay(d); if (endDay.isBefore(d, 'day')) setEndDay(d) }}
              allowClear={false}
              // "Thursday, 26 November" at 160px was cut to "26 Novem|".
              // The full weekday is not worth a line of its own here — the
              // card springs from the day you clicked — so it is the short
              // form, and the box is wide enough for the longest of them.
              format="ddd, D MMM YYYY"
              suffixIcon={null}
              style={{ width: 150 }}
            />
            {allDay ? (
              <>
                <span className="pp-quick-dim">to</span>
                <DatePicker
                  popupClassName="pp-cal"
                  aria-label="Last day"
                  value={endDay}
                  onChange={(d) => d && setEndDay(d)}
                  disabledDate={(d) => d && d.isBefore(day, 'day')}
                  allowClear={false}
                  format="ddd, D MMM YYYY"
                  suffixIcon={null}
                  style={{ width: 150 }}
                />
              </>
            ) : (
              <>
                <TimePicker
                  popupClassName="pp-cal"
                  value={time}
                  onChange={(t) => t && setTime(t)}
                  allowClear={false}
                  format="HH:mm"
                  minuteStep={15}
                  // A click on an hour or a minute takes effect: no OK or
                  // Now buttons to hunt for under the columns.
                  needConfirm={false}
                  showNow={false}
                  suffixIcon={null}
                  style={{ width: 64 }}
                />
                <span className="pp-quick-dim">for</span>
                <Select
                  popupClassName="pp-menu"
                  aria-label="How long"
                  value={duration}
                  onChange={setDuration}
                  options={[...new Set([...VISIT_LENGTHS, duration])].sort((a, b) => a - b)
                    .map((m) => ({ value: m, label: lengthLabel(m) }))}
                  popupMatchSelectWidth={false}
                  style={{ width: 96 }}
                />
              </>
            )}
            <Checkbox checked={allDay} onChange={(e) => setAllDay(e.target.checked)} style={{ marginLeft: 8 }}>
              All day
            </Checkbox>
          </div>
          {allDay && (
            <Hint>
              {(() => {
                const n = endDay.diff(day, 'day') + 1
                return `${n} ${n === 1 ? 'day' : 'days in a row'}, from 00:00 on ${day.format('ddd D MMM')} to 00:00 after ${endDay.format('ddd D MMM')}. It shows as one bar across the days.`
              })()}
            </Hint>
          )}
          {/* Which clock these times are on. The board, the CRM and the rep's
              own machine can all be in different zones, and this is the one
              line that says which one these numbers mean. */}
          {zone && <Hint>Times are {zone.replace(/_/g, ' ')}</Hint>}
          {!allDay && calendarId && avail.status === 'loading' && (
            <Hint>Checking {chosenCalendar?.name || 'the calendar'}&rsquo;s availability…</Hint>
          )}
          {/* What the person going already has then: said, never refused
              (James, 10 Dec). Save stays Save. */}
          {already && <div className="pp-avail pp-avail-note" role="status">{already}</div>}
          {/* The calendar's own open times, when there is nothing of theirs
              to explain the gap: a hint with nearby times, not a refusal. */}
          {!already && !allDay && calendarId && avail.status === 'ok' && (
            isOpen
              ? <div className="pp-avail pp-avail-ok">Open on {chosenCalendar?.name || 'this calendar'}</div>
              : (
                <div className="pp-avail pp-avail-note">
                  {avail.slots.length === 0
                    ? `${chosenCalendar?.name || 'This calendar'} shows no open times on ${day.format('ddd D MMM')}. It will still be booked.`
                    : `${clockTime(isoForSlot(dayKey, time.hour() * 60 + time.minute(), duration, zone).startTime, zone)} is outside ${chosenCalendar?.name || 'this calendar'}'s open times. It will still be booked, or pick an open time:`}
                  {nearby.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      {nearby.map((s) => (
                        <button key={s} type="button" className="pp-avail-chip" onClick={() => pickSlot(s)}>
                          {clockTime(s, zone)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                )
          )}
        </Row>

        <Row icon={<UserOutlined />} label="Customer">
          <ContactPicker value={contactId} onChange={setContactId} />
          {/* Was two sentences, the second explaining that holding time
              with nobody means blocking it out instead. True, and it was
              being read by everyone booking normally to answer a question
              almost none of them had. The short form says the rule; the
              rarer case is one the rep meets in GHL, not here. */}
          <Hint>Required — an appointment is always with somebody.</Hint>
        </Row>

        <Row icon={<TeamOutlined />} label="Who is going">
          <Select
            popupClassName="pp-menu"
            style={{ width: '100%' }}
            allowClear
            placeholder="Unassigned"
            value={assignedUserId}
            onChange={setAssignedUserId}
            // Type to find a person.
            showSearch
            optionFilterProp="label"
            options={assignable.map((r) => ({ value: r.id, label: r.name }))}
          />
          {roundRobin && !assignedUserId && <Hint>Required on {chosenCalendar?.name || 'this calendar'}: left empty, it would share the booking out to someone itself.</Hint>}
        </Row>

        <Row icon={<CalendarOutlined />} label="Calendar">
          <Select
            popupClassName="pp-menu"
            style={{ width: '100%' }}
            loading={loadingCalendars}
            value={calendarId}
            onChange={setCalendarId}
            placeholder={loadingCalendars ? 'Loading…' : 'Choose a calendar'}
            // Type to find a calendar. Matched on `search`, the plain name:
            // the label is a colour dot and the name, not text.
            showSearch
            optionFilterProp="search"
            // A colour dot before each name — the colour that calendar's
            // bookings are drawn in, so the choice reads like the sidebar.
            options={calendars.map((c) => ({
              value: c.id,
              search: c.name || '',
              label: (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span
                    aria-hidden
                    style={{
                      flex: 'none', width: 10, height: 10, borderRadius: '50%',
                      background: calendarColours?.colours?.get(c.id) || 'var(--gray-450)'
                    }}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</span>
                </span>
              )
            }))}
            notFoundContent={
              calendarsError || (loadingCalendars ? 'Loading…' : 'No calendars')
            }
          />
          <Hint>Sets the working hours and the timezone.</Hint>
          {calendarsError && <Problem>{calendarsError}</Problem>}
        </Row>

        {more && (
          <>
            <Row icon={<EnvironmentOutlined />} label="Where">
              <Input
                placeholder="Add an address or a meeting link"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </Row>

            <Row icon={<BellOutlined />} label="Confirmation">
              <Checkbox
                checked={notifyCustomer}
                onChange={(e) => setNotifyCustomer(e.target.checked)}
              >
                Email the customer a confirmation
              </Checkbox>
              {/* Said plainly, because it is the one irreversible thing on
                  this card. Everything else can be corrected by dragging. */}
              <Hint>
                Off by default. Moving or cancelling never emails anyone
                {chosenCalendar ? `; this uses ${chosenCalendar.name}'s own template` : ''}.
              </Hint>
            </Row>
          </>
        )}

        {/* Always visible, not under More options: GHL's own modal puts
            Internal notes on the main form, and a note is the thing a
            dispatcher most often has to say ("side gate, dog"). */}
        <Row icon={<FileTextOutlined />} label="Internal notes">
          <Input.TextArea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Add an internal note"
            autoSize={{ minRows: 2, maxRows: 6 }}
            maxLength={5000}
          />
          <Hint>Saved on the appointment in your CRM. Not sent to the customer.</Hint>
        </Row>

        {error && (
          <div style={{ marginTop: 'var(--space-3)', display: 'grid', gap: 'var(--space-2)' }}>
            <Problem>{error}</Problem>
            {canOverride && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                <Button danger onClick={() => submit(true)} loading={saving}>
                  Book it anyway
                </Button>
                <span className="pp-quick-dim">
                  Ignores the calendar's availability. Anything already in this slot stays.
                </span>
              </div>
            )}
          </div>
        )}

        <div
          style={{
            display: 'flex', alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)', marginTop: 'var(--space-3)'
          }}
        >
          <button
            type="button"
            className="pp-quick-more"
            aria-expanded={more}
            onClick={() => setMore((m) => !m)}
          >
            {more ? 'Fewer options' : 'More options'}
          </button>
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <Button onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="primary" shape="round" onClick={() => submit(false)} loading={saving}>
              Save
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * Where to put the card.
 *
 * ── WHY PERCENTAGES AND NOT PIXELS ───────────────────────────────────
 *
 * The whole app renders at `zoom: 0.85` on <body>, so a pixel offset given
 * to this card is NOT the pixel the click reported: the browser scales it.
 * A click at clientX 800 placed at `left: 800px` lands at about 680.
 *
 * The backdrop, though, is known to span the viewport whatever the zoom. So
 * the anchor is expressed as a percentage OF THAT, which survives the
 * scaling untouched, and the correction below is computed from real measured
 * pixels and converted back into percentages the same way.
 *
 * With no anchor — the toolbar's Book button — it centres.
 */
function useAnchoredCard(anchor, ref) {
  const [nudge, setNudge] = useState({ x: 0, y: 0 })

  const base = useMemo(() => {
    if (!anchor || typeof anchor.x !== 'number') return null
    return {
      left: (anchor.x / window.innerWidth) * 100,
      top: (anchor.y / window.innerHeight) * 100
    }
  }, [anchor])

  // ── RE-FITTED WHENEVER IT GROWS, NOT ONLY WHEN IT OPENS ──────────────
  // It was measured once, on open. Then the card grows — an error banner
  // and "Book it anyway" appear, the notes box expands, More options
  // opens — and nothing moved it, so on the live board the override
  // button's own explanation ran off the bottom of the window. A
  // ResizeObserver re-fits it on every size change. Nudges accumulate
  // from where it is NOW, so a card that already fits computes zero and
  // stops; position changes do not fire the observer, so it cannot loop.
  useLayoutEffect(() => {
    if (!base || !ref.current) return
    const el = ref.current
    const fit = () => {
      const rect = el.getBoundingClientRect()
      let dx = 0
      let dy = 0
      const overRight = rect.right - (window.innerWidth - EDGE_GUTTER)
      if (overRight > 0) dx -= (overRight / window.innerWidth) * 100
      if (rect.left + (dx / 100) * window.innerWidth < EDGE_GUTTER) {
        dx += ((EDGE_GUTTER - rect.left) / window.innerWidth) * 100
      }
      const overBottom = rect.bottom - (window.innerHeight - EDGE_GUTTER)
      if (overBottom > 0) dy -= (overBottom / window.innerHeight) * 100
      // Never above the top edge — a card taller than the window keeps
      // its header visible and scrolls inside (it has a max-height).
      if (rect.top + (dy / 100) * window.innerHeight < EDGE_GUTTER) {
        dy += ((EDGE_GUTTER - (rect.top + (dy / 100) * window.innerHeight)) / window.innerHeight) * 100
      }
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
        setNudge((n) => ({ x: n.x + dx, y: n.y + dy }))
      }
    }
    fit()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null
    ro?.observe(el)
    return () => ro?.disconnect()
  }, [base, ref])

  if (!base) {
    return { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }
  }
  return {
    // A small offset off the click point so the card sits beside the cursor
    // rather than under it, the way Google's does.
    left: `calc(${base.left + nudge.x}% + 8px)`,
    top: `calc(${base.top + nudge.y}% - 12px)`
  }
}

/**
 * One labelled row: icon, name of the thing, the control.
 *
 * ── WHY THE LABELS CAME BACK ─────────────────────────────────────────
 *
 * The first version of this card dropped them, copying Google's, where an
 * icon and a filled-in value are enough. That works there because every
 * row is self-evident: a time reads as a time, and "Add guests" names
 * itself in its own placeholder.
 *
 * It did not work here. Two of these rows are PEOPLE — the customer being
 * visited and the person going — and one outline of a head is not
 * distinguishable from two. "Unassigned" sitting on its own said nothing
 * about what was unassigned. Worse, the controls are borderless until
 * hovered, so with no labels either, the whole card read as a paragraph of
 * grey text with nothing in it that looked editable.
 *
 * The labels are small and quiet, so the card is still a card rather than
 * a form, but every row now says what it is before you have to guess.
 */
function Row({ icon, label, children }) {
  return (
    <div className="pp-quick-row">
      <span className="pp-quick-icon" aria-hidden>{icon}</span>
      <div style={{ minWidth: 0 }}>
        {label && <div className="pp-quick-label">{label}</div>}
        {children}
      </div>
    </div>
  )
}

function Hint({ children }) {
  return <span className="pp-quick-hint">{children}</span>
}

function Problem({ children }) {
  return (
    <div
      role="alert"
      style={{
        padding: 'var(--space-2) var(--space-3)',
        border: '1px solid var(--status-stuck)',
        borderLeft: '3px solid var(--status-stuck)',
        borderRadius: 'var(--radius-sm)',
        background: 'var(--tint-rose)',
        fontSize: 'var(--text-sm)', color: 'var(--text-heading)'
      }}
    >
      {children}
    </div>
  )
}


