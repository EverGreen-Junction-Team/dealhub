import React, { useCallback, useContext, useMemo, useRef, useState } from 'react'
import { Popover } from 'antd'
import { CloseOutlined } from '@ant-design/icons'
import AppointmentDetail from './AppointmentDetail'
import { CalendarJobsContext } from './CalendarJobsContext'
import { HoverCardsQuiet } from './HoverCardsContext'
import BookingMenu from './BookingMenu'
import { monthWeeks, groupByDay, movePatch, isLong, longSpan, longDayLabel, isMonthBar, weekBars } from './boardLayout'
import { addDays, daysBetween } from './visitTimes'
import { colourOfAppointment, BLOCKED_HATCH, hasCalendarColour } from './calendarColours'
import {
  isoForSlot, minutesFromMidnight, dayKeyNow, clockTime, inZone, dayKey
} from '../../utils/calendarTime'

// The month view.
//
// ── IT IS NOT A SMALL WEEK VIEW ──────────────────────────────────────
//
// A month cell is about 90 pixels tall. At the week view's scale that is
// twenty minutes of one day, so there is no room to place anything by time —
// and no point: nobody reads a month grid to find out whether something is
// at 9am or 9:30. They read it to find which DAY has the thing on it.
//
// So a month cell is a LIST, in time order, with the time as text. The grid
// answers "which day", you click through to a day for "what time".
//
// ── WHAT A DRAG MEANS HERE ───────────────────────────────────────────
//
// Dropping on a day moves the appointment to that day AT THE SAME TIME.
// There is no vertical position to read a new time from, and inventing one
// — 9am, say — would silently reschedule a 2pm survey to the morning
// because somebody dragged it one square right. Keeping the clock time is
// the only reading that cannot surprise anyone.

// How many fit before the cell has to say "+N more". Four lines plus the
// date is about all 90px holds without the row growing and pushing the
// weeks below it off screen.
const MAX_PER_CELL = 4
// The date at the top of a cell, and one bar lane under it.
const DATE_H = 24
const BAR_H = 20

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export default function MonthGrid({
  appointments, zone, fromDay,
  // For the chip dots. Defaulted, because a caller that has not loaded
  // the rep list yet should get grey dots rather than no month view.
  resources = [],
  // Map(calendarId → colour): each chip is its calendar's colour.
  calendarColours = null,
  onOpenDeal, onMove, onBookAt, onOpenDay, busyIds,
  // The ⋯ menu on an all-day bar (BookingMenu): reschedule, cancel, link.
  onSetStatus, onOpenLinks, onReschedule,
  // The slot the open booking card is aiming at. A month cell has no
  // vertical position to place it at, so it is a chip at the top of the
  // day rather than a block — which is also where it would sit once
  // saved, since the cell lists by time.
  draft,
  // How tall the month may be. The six weeks SHARE it, so the grid fills
  // the window the way Google's does instead of stopping two-thirds of the
  // way down and leaving a band of nothing. Each week keeps its 116px
  // floor; on a window too short for that, the month scrolls inside.
  height = null
}) {
  const dragging = useRef(null)
  const [hover, setHover] = useState(null)
  // The day whose "+N more" list is open, if any. One at a time.
  const [moreDay, setMoreDay] = useState(null)

  const weeks = useMemo(() => monthWeeks(fromDay), [fromDay])
  // A days-long booking is listed on EVERY day it covers, not only its
  // first — a month answers "which days is she out", and a six-day job
  // that showed on one square answered it wrong.
  //
  // Except one that runs across days: that is ONE bar across the week row
  // (weekBars), not a line on each day (James, 9 Dec). What is left here is
  // the same hours on several days, which is a line on each of them.
  const cells = useMemo(() => {
    const m = groupByDay(appointments.filter((a) => !isMonthBar(a, zone)), zone)
    const keys = weeks.flat()
    for (const a of appointments.filter((x) => isLong(x) && !isMonthBar(x, zone))) {
      const span = longSpan(a, keys, zone)
      if (!span) continue
      const startKey = dayKey(a.startsAt, zone)
      for (let i = span.from; i <= span.to; i++) {
        if (keys[i] === startKey) continue
        if (!m.has(keys[i])) m.set(keys[i], [])
        m.get(keys[i]).unshift(a)
      }
    }
    return m
  }, [appointments, zone, weeks])
  const barsByWeek = useMemo(
    () => new Map(weeks.map((w) => [w[0], weekBars(appointments, w, zone)])),
    [appointments, zone, weeks]
  )
  const todayKey = dayKeyNow(zone)
  const thisMonth = fromDay.format('YYYY-MM')

  const handleDrop = useCallback((e, day) => {
    e.preventDefault()
    const drag = dragging.current
    setHover(null)
    if (!drag) return
    dragging.current = null

    const a = drag.appointment
    // Same time of day, different date — see the note above. A bar moves
    // by the day it was picked up on: grab Thursday of a Wed–Fri install,
    // drop it on Monday, and it runs Sun–Tue.
    const minutes = minutesFromMidnight(a.startsAt, zone)
    const startDay = drag.grabOffset ? addDays(day, -drag.grabOffset) : day
    const target = { day: startDay, minutes, userId: a.assignedUserId || null }
    const patch = movePatch(a, target, zone, isoForSlot)
    if (Object.keys(patch).length === 0) return
    onMove?.(a, patch, target)
  }, [zone, onMove])

  return (
    <div
      style={{
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-md)',
        background: 'var(--surface-card)',
        ...(height
          ? { height, display: 'flex', flexDirection: 'column', overflowY: 'auto', overflowX: 'hidden' }
          : { overflow: 'hidden' })
      }}
    >
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border-default)' }}>
        {WEEKDAYS.map((d) => (
          <div
            key={d}
            style={{
              flex: 1, textAlign: 'center', padding: '6px 0',
              fontSize: 'var(--text-xs)',
              letterSpacing: 'var(--tracking-label)',
              textTransform: 'uppercase',
              color: 'var(--text-faint)'
            }}
          >
            {d}
          </div>
        ))}
      </div>

      {weeks.map((week) => {
        const bars = barsByWeek.get(week[0]) || []
        // Each day keeps room under its date for the lanes that cross it,
        // and fewer lines of its own so the cell does not grow.
        const lanesOn = (i) => bars.reduce((n, b) => (b.from <= i && b.to >= i ? Math.max(n, b.lane + 1) : n), 0)
        return (
        <div
          key={week[0]}
          style={{
            display: 'flex', borderBottom: '1px solid var(--border-default)',
            position: 'relative',
            // Shares the height equally with the other weeks.
            flex: height ? '1 0 auto' : undefined
          }}
        >
          {bars.map((b) => (
            <MonthBar
              key={`${b.appointment.id}-${week[0]}`}
              bar={b}
              week={week}
              zone={zone}
              busy={busyIds?.has(b.appointment.id)}
              accent={colourOfAppointment(calendarColours, b.appointment)}
              onOpenDeal={onOpenDeal}
              onSetStatus={onSetStatus}
              onOpenLinks={onOpenLinks}
              onReschedule={onReschedule}
              // A bar lies over the cells: a drag let go on one lands on
              // the day under the pointer, as it would on the cell.
              onDragOverDay={(day) => { if (hover !== day) setHover(day) }}
              onDropDay={handleDrop}
              onDragStart={(appointment, grabDay) => {
                dragging.current = {
                  appointment,
                  grabOffset: daysBetween(dayKey(appointment.startsAt, zone), grabDay)
                }
              }}
            />
          ))}
          {week.map((day, dayIndex) => {
            const items = cells.get(day) || []
            const reserved = lanesOn(dayIndex)
            const maxHere = Math.max(1, MAX_PER_CELL - reserved)
            const d = inZone(`${day}T12:00:00`, zone)
            const isToday = day === todayKey
            // Days either side of the month are real and may hold work — a
            // survey on the 1st should be visible from the previous month's
            // last row — but they are dimmed so the month still reads as a
            // month.
            const outside = d.format('YYYY-MM') !== thisMonth
            return (
              <div
                key={day}
                onDragOver={(e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (hover !== day) setHover(day)
                }}
                onDragLeave={() => setHover((h) => (h === day ? null : h))}
                onDrop={(e) => handleDrop(e, day)}
                onClick={(e) => {
                  if (e.target !== e.currentTarget) return
                  // 9am, because a month cell has no time in it to read. The
                  // form opens with it filled in and the rep changes it —
                  // better than refusing to open at all, which is what a
                  // month grid with no click target amounts to.
                  onBookAt?.({
                    day,
                    minutes: 9 * 60,
                    userId: null,
                    anchor: { x: e.clientX, y: e.clientY }
                  })
                }}
                style={{
                  // Tall enough for the date plus MAX_PER_CELL rows at the
                  // calendar's text size — 96 fitted four rows of the old
                  // 12px type and clipped the fourth once it went up.
                  flex: 1, minWidth: 0, minHeight: 116,
                  boxSizing: 'border-box',
                  padding: '4px 5px',
                  borderLeft: '1px solid var(--border-default)',
                  // One white surface here too. The neighbouring month's
                  // days were shaded, which made five of the thirty-five
                  // cells a different colour from the rest; their DATE is
                  // already dimmed, which says the same thing without
                  // putting the cards on two different grounds.
                  background: hover === day
                    ? 'var(--surface-selected)'
                    : 'var(--surface-card)',
                  cursor: onBookAt ? 'cell' : 'default'
                }}
              >
                <div
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    width: 22, height: 22, marginBottom: 2,
                    borderRadius: 'var(--radius-pill)',
                    background: isToday ? 'var(--brand-primary)' : 'transparent',
                    color: isToday
                      ? '#fff'
                      : (outside ? 'var(--text-faint)' : 'var(--text-heading)'),
                    fontSize: 'var(--text-sm)',
                    fontWeight: isToday ? 'var(--weight-semibold)' : 'var(--weight-regular)'
                  }}
                >
                  {d.format('D')}
                </div>
                {/* Room for the bars crossing this day, drawn over the row. */}
                {reserved > 0 && <div aria-hidden style={{ height: reserved * BAR_H, pointerEvents: 'none' }} />}

                {draft && draft.day === day && (
                  <div
                    aria-hidden
                    style={{
                      display: 'flex', alignItems: 'center', gap: 4,
                      margin: '1px 0',
                      padding: '1px 5px',
                      border: `1px dashed ${draft.colour || 'var(--brand-primary)'}`,
                      borderRadius: 'var(--radius-pill)',
                      background: draft.colour ? `color-mix(in srgb, ${draft.colour} 18%, #fff)` : 'var(--tint-pine)',
                      color: draft.colour ? 'var(--text-heading)' : 'var(--accent-pine-text)',
                      fontSize: 'var(--text-xs)',
                      whiteSpace: 'nowrap', overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {/* Dashed, like the day view's block, because it is the
                        same unsaved thing and must not be counted as work
                        by anyone glancing at the month. */}
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {String(Math.floor(draft.minutes / 60)).padStart(2, '0')}
                      :{String(draft.minutes % 60).padStart(2, '0')}
                    </span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {draft.title?.trim() || '(No title)'}
                    </span>
                  </div>
                )}

                {items.slice(0, maxHere).map((a) => (
                  <MonthChip
                    key={a.id}
                    appointment={a}
                    day={day}
                    zone={zone}
                    busy={busyIds?.has(a.id)}
                    accent={colourOfAppointment(calendarColours, a._whole || a)}
                    onOpenDeal={onOpenDeal}
                    onDragStart={(appointment) => { dragging.current = { appointment } }}
                  />
                ))}

                {/* "+N more" opens the WHOLE day's list over the cell, as
                    Google does — every booking in its calendar colour, each
                    one opening its deal — rather than leaving the month.
                    The date at the top of the list still goes to the day
                    view, for when the time of day is the question. */}
                {items.length > maxHere && (
                  <Popover
                    open={moreDay === day}
                    onOpenChange={(o) => setMoreDay(o ? day : null)}
                    trigger="click"
                    placement="bottom"
                    rootClassName="pp-portal"
                    styles={{ body: { padding: 0 } }}
                    content={
                      <DayList
                        day={day}
                        items={items}
                        zone={zone}
                        busyIds={busyIds}
                        calendarColours={calendarColours}
                        onClose={() => setMoreDay(null)}
                        onOpenDay={onOpenDay ? () => { setMoreDay(null); onOpenDay(day) } : null}
                        onOpenDeal={(id) => { setMoreDay(null); onOpenDeal?.(id) }}
                        onDragStart={(appointment) => {
                          dragging.current = { appointment }
                          // Out of the way, so the cell it is going to can
                          // be seen and dropped on.
                          setMoreDay(null)
                        }}
                      />
                    }
                  >
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={moreDay === day}
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      display: 'block', width: '100%',
                      border: 'none', background: 'none',
                      padding: '1px 2px', textAlign: 'left',
                      fontSize: 'var(--text-xs)', color: 'var(--text-link)',
                      cursor: 'pointer'
                    }}
                  >
                    +{items.length - maxHere} more
                  </button>
                  </Popover>
                )}
              </div>
            )
          })}
        </div>
        )
      })}
    </div>
  )
}

// The whole of one day, opened from "+N more": the weekday and date at the
// top, then every booking in time order. The chips are the cell's own, so
// they look, hover, drag and open exactly as they do in the cell.
function DayList({ day, items, zone, busyIds, calendarColours, onClose, onOpenDay, onOpenDeal, onDragStart }) {
  const d = inZone(`${day}T12:00:00`, zone)
  const isToday = day === dayKeyNow(zone)
  return (
    <div
      role="dialog"
      aria-label={`Everything on ${d.format('dddd D MMMM')}`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
      style={{ width: 260, padding: '10px 10px 8px', position: 'relative' }}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        style={{
          position: 'absolute', top: 6, right: 6,
          border: 'none', background: 'none', cursor: 'pointer',
          padding: 4, borderRadius: 'var(--radius-sm)', color: 'var(--text-muted)'
        }}
      >
        <CloseOutlined />
      </button>
      <div style={{ textAlign: 'center', marginBottom: 8 }}>
        <div
          style={{
            fontSize: 'var(--text-xs)', letterSpacing: 'var(--tracking-label)',
            textTransform: 'uppercase', color: 'var(--text-muted)'
          }}
        >
          {d.format('ddd')}
        </div>
        <button
          type="button"
          onClick={onOpenDay || undefined}
          disabled={!onOpenDay}
          title={onOpenDay ? 'Open this day' : undefined}
          style={{
            width: 40, height: 40, marginTop: 2,
            border: 'none', borderRadius: '50%',
            background: isToday ? 'var(--brand-primary)' : 'transparent',
            color: isToday ? '#fff' : 'var(--text-heading)',
            fontSize: 22, lineHeight: '40px',
            cursor: onOpenDay ? 'pointer' : 'default'
          }}
        >
          {d.format('D')}
        </button>
      </div>
      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        {items.map((a) => (
          <MonthChip
            key={a.id}
            appointment={a}
            day={day}
            zone={zone}
            busy={busyIds?.has(a.id)}
            accent={colourOfAppointment(calendarColours, a._whole || a)}
            onOpenDeal={onOpenDeal}
            onDragStart={onDragStart}
          />
        ))}
      </div>
    </div>
  )
}

// One appointment as a line in a month cell.
//
// A single line, because four of these plus the date is what the cell holds.
// The time leads: in a month view the time is the only thing distinguishing
// two visits to the same customer, and it is what you are scanning for once
// you have found the day.
function MonthChip({ appointment: a, day, zone, busy, onOpenDeal, onDragStart, accent }) {
  const timeLabel = isLong(a) ? longDayLabel(a, day, zone, (iso) => clockTime(iso, zone)) : clockTime(a.startsAt, zone)
  const isBlocked = a.kind === 'blocked'
  const status = (a.status || '').toLowerCase()
  const cancelled = status === 'cancelled'
  // On the install schedule the title IS the visit ("J000123 · Survey"),
  // so it leads, as on the day and people cards, and a click opens the job.
  // Showing the customer's name alone left a month of bookings with nothing
  // to say which was a survey and which a 1st fix but the dot's colour.
  const jobsCtx = useContext(CalendarJobsContext)
  const quiet = useContext(HoverCardsQuiet)
  const install = Boolean(jobsCtx?.install)
  const job = !isBlocked && jobsCtx ? jobsCtx.jobOf(a) : null
  const label = isBlocked
    ? (a.title || 'Blocked')
    : (install ? (a.title || a.contactName || 'Appointment') : (a.contactName || a.title || 'Appointment'))

  return (
    <Popover
      content={<AppointmentDetail appointment={a} zone={zone} accent={accent} />}
      trigger="hover"
      open={quiet ? false : undefined}
      mouseEnterDelay={0.4}
      rootClassName="pp-portal"
      styles={{ body: { padding: 'var(--space-4)' } }}
    >
      <div
        className={!cancelled && (!isBlocked || hasCalendarColour(accent)) ? 'pp-appt-chip' : undefined}
        data-noclip=""
        draggable={!isBlocked && !busy}
        onDragStart={(e) => {
          if (isBlocked || busy) return
          onDragStart?.(a)
          e.dataTransfer.setData('text/plain', a.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        onClick={(e) => {
          e.stopPropagation()
          if (install && !isBlocked && jobsCtx.onEditBooking) jobsCtx.onEditBooking(a)
          else if (install && job) jobsCtx.onOpenJob?.(job)
          else if (!isBlocked && a.dealId) onOpenDeal?.(a.dealId)
        }}
        style={{
          display: 'flex', alignItems: 'center', gap: 4,
          padding: '1px 4px', marginBottom: 1,
          borderRadius: 'var(--radius-sm)',
          // Same rule as the day view's card, at half strength: a booked
          // slot is washed in its own accent, blocked time stays grey,
          // and a cancelled one stays plain because nobody is coming.
          // Four chips stack in one 116px cell, so 10% rather than 14%
          // — at full strength the cell became a block of colour whose
          // shape said nothing.
          '--pp-accent': accent || 'var(--accent-teal)',
          // Blocked time: its calendar's wash and dot like any booking,
          // plus stripes; grey only when it has no calendar colour.
          background: cancelled
            ? 'transparent'
            : (isBlocked && !hasCalendarColour(accent) ? 'var(--gray-100)' : undefined),
          backgroundImage: isBlocked ? BLOCKED_HATCH : undefined,
          color: 'var(--text-body)',
          fontSize: 'var(--text-xs)',
          lineHeight: 1.5,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          opacity: busy ? 0.55 : 1,
          cursor: isBlocked ? 'default' : 'grab',
          textDecoration: cancelled ? 'line-through' : 'none'
        }}
      >
        {/* The dot IS the colour coding now. Six pixels of the calendar's
            colour, in the one place on a single-line chip where a colour can
            sit without competing with the words beside it. */}
        {(!isBlocked || hasCalendarColour(accent)) && (
          <span
            aria-hidden
            style={{
              flex: 'none', width: 6, height: 6, borderRadius: '50%',
              background: accent || 'var(--accent-teal)'
            }}
          />
        )}
        <span style={{ fontVariantNumeric: 'tabular-nums', flex: 'none' }}>
          {timeLabel}
        </span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      </div>
    </Popover>
  )
}

// One multi-day booking as a bar across its days in a week row (James,
// 9 Dec). Looks and behaves as a chip does — hover for the detail, click for
// the job or deal, drag to move — but spans the days it covers.
function MonthBar({ bar, week, zone, busy, accent, onOpenDeal, onDragStart, onDragOverDay, onDropDay, onSetStatus, onOpenLinks, onReschedule }) {
  const a = bar.appointment
  const jobsCtx = useContext(CalendarJobsContext)
  const quiet = useContext(HoverCardsQuiet)
  const install = Boolean(jobsCtx?.install)
  const isBlocked = a.kind === 'blocked'
  const job = !isBlocked && jobsCtx ? jobsCtx.jobOf(a) : null
  const cancelled = (a.status || '').toLowerCase() === 'cancelled'
  const label = isBlocked
    ? (a.title || 'Blocked')
    : (install ? (a.title || a.contactName || 'Appointment') : (a.contactName || a.title || 'Appointment'))
  const first = longDayLabel(a, week[bar.from], zone, (iso) => clockTime(iso, zone))
  const days = bar.to - bar.from + 1
  const ref = useRef(null)
  const dayUnder = (e) => {
    const row = ref.current?.parentElement?.getBoundingClientRect()
    if (!row || row.width <= 0) return week[bar.from]
    return week[Math.min(6, Math.max(0, Math.floor(((e.clientX - row.left) / row.width) * 7)))]
  }
  return (
    <Popover
      content={<AppointmentDetail appointment={a} zone={zone} accent={accent} />}
      trigger="hover"
      open={quiet ? false : undefined}
      mouseEnterDelay={0.4}
      rootClassName="pp-portal"
      styles={{ body: { padding: 'var(--space-4)' } }}
    >
      <div
        ref={ref}
        className={!cancelled && (!isBlocked || hasCalendarColour(accent)) ? 'pp-appt-chip' : undefined}
        data-noclip=""
        draggable={!isBlocked && !busy}
        onDragStart={(e) => {
          if (isBlocked || busy) return
          // Which of its days it was picked up by, so the drop keeps it.
          const r = ref.current?.getBoundingClientRect()
          const i = r && r.width > 0 ? Math.min(days - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * days))) : 0
          onDragStart?.(a, week[bar.from + i])
          e.dataTransfer.setData('text/plain', a.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          onDragOverDay?.(dayUnder(e))
        }}
        onDrop={(e) => onDropDay?.(e, dayUnder(e))}
        onClick={(e) => {
          e.stopPropagation()
          if (install && !isBlocked && jobsCtx.onEditBooking) jobsCtx.onEditBooking(a)
          else if (install && job) jobsCtx.onOpenJob?.(job)
          else if (!isBlocked && a.dealId) onOpenDeal?.(a.dealId)
        }}
        style={{
          position: 'absolute', zIndex: 1,
          top: DATE_H + 4 + bar.lane * BAR_H,
          height: BAR_H - 3,
          left: `calc(${(bar.from / 7) * 100}% + 4px)`,
          width: `calc(${(days / 7) * 100}% - 8px)`,
          boxSizing: 'border-box',
          display: 'flex', alignItems: 'center', gap: 4,
          padding: '0 6px',
          '--pp-accent': accent || 'var(--accent-teal)',
          border: `1px solid ${accent || 'var(--accent-teal)'}`,
          borderRadius: `${bar.clippedStart ? 0 : 4}px ${bar.clippedEnd ? 0 : 4}px ${bar.clippedEnd ? 0 : 4}px ${bar.clippedStart ? 0 : 4}px`,
          background: cancelled
            ? 'var(--surface-card)'
            : (isBlocked && !hasCalendarColour(accent) ? 'var(--gray-100)' : undefined),
          backgroundImage: isBlocked ? BLOCKED_HATCH : undefined,
          color: 'var(--text-heading)',
          fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)',
          lineHeight: 1.4,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          opacity: busy ? 0.55 : 1,
          cursor: isBlocked ? 'default' : 'grab',
          textDecoration: cancelled ? 'line-through' : 'none'
        }}
      >
        {bar.clippedStart && <span aria-hidden>←</span>}
        {first !== 'All day' && (
          <span style={{ fontVariantNumeric: 'tabular-nums', flex: 'none', fontWeight: 'var(--weight-regular)' }}>{first}</span>
        )}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>{label}</span>
        {bar.clippedEnd && <span aria-hidden style={{ flex: 'none' }}>→</span>}
        <BookingMenu appointment={a} busy={busy} style={{ marginLeft: 0 }}
          onSetStatus={onSetStatus} onOpenLinks={onOpenLinks} onReschedule={onReschedule} />
      </div>
    </Popover>
  )
}
