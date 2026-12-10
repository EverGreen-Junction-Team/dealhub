import React, { useMemo, useState } from 'react'
import { Modal, DatePicker, TimePicker, Select, Checkbox, Button, Popconfirm } from 'antd'
import { inZone, durationMinutes, isoForSlot, clockTime } from '../../utils/calendarTime'
import { LENGTHS, lengthLabel, reschedulePatch } from './reschedule'
import { allDaySpan, allDayIso, overlapsFor, overlapNote } from './visitTimes'

// RESCHEDULE — a booking's day, start, length and person, in a form.
//
// Moving was drag only (Blakes, 4 Dec): no way to change the time, the
// installer or the length without a pointer, and no way at all to make a
// visit longer. Saved through the board's own move (onSave → handleMove), so
// it behaves exactly like a drag: the booking keeps its Google event, and a
// time the calendar's rules refuse offers "Move anyway".
//
// It is also EDIT BOOKING on the install schedule, where a click on a booking
// opens it (James, 10 Dec: "I can't change the date, time, length, all day,
// who is going, or cancel it"). There it carries the job, as a button, and
// cancelling: the two things a click used to be the only way to.

export default function RescheduleAppointment({ appointment: a, zone, resources = [], appointments = [], onSave, onClose, job = null, onOpenJob = null, onSetStatus = null }) {
  const start = inZone(a.startsAt, zone)
  const [day, setDay] = useState(start)
  const [time, setTime] = useState(start)
  const [length, setLength] = useState(a.endsAt ? durationMinutes(a.startsAt, a.endsAt) : 60)
  const [userId, setUserId] = useState(a.assignedUserId || null)
  // All day, one day or several (James, 9 Dec). Opens ticked for a booking
  // that already is one.
  const span = allDaySpan(a.startsAt, a.endsAt, zone)
  const [allDay, setAllDay] = useState(Boolean(span))
  const [lastDay, setLastDay] = useState(() => (span ? inZone(`${span.last}T12:00:00`, zone) : start))
  const [saving, setSaving] = useState(false)

  const lengths = useMemo(() => [...new Set([...LENGTHS, length])].sort((x, y) => x - y), [length])

  // What the person going already has then (James, 10 Dec): said, and the
  // move still saves — double booking is allowed.
  const target = allDay
    ? allDayIso(day.format('YYYY-MM-DD'), lastDay.format('YYYY-MM-DD'), zone)
    : isoForSlot(day.format('YYYY-MM-DD'), time.hour() * 60 + time.minute(), length, zone)
  const already = overlapNote(
    overlapsFor(appointments, { userId, startMs: Date.parse(target.startTime), endMs: Date.parse(target.endTime), excludeId: a.id }),
    resources.find((r) => r.id === userId)?.name || null, zone,
    { clock: (iso) => clockTime(iso, zone), day: (k) => inZone(`${k}T12:00:00`, zone).format('ddd D MMM') }
  )

  const save = async () => {
    const patch = reschedulePatch(a, {
      day: day.format('YYYY-MM-DD'),
      minutes: time.hour() * 60 + time.minute(),
      length,
      userId,
      allDay,
      lastDay: lastDay.format('YYYY-MM-DD')
    }, zone)
    if (!Object.keys(patch).length) { onClose(); return }
    setSaving(true)
    try {
      await onSave(a, patch)
      onClose()
    } finally { setSaving(false) }
  }

  const cancelled = (a.status || '').toLowerCase() === 'cancelled'
  const setStatus = async (status) => {
    setSaving(true)
    try { await onSetStatus(a, status); onClose() } finally { setSaving(false) }
  }

  const field = { display: 'grid', gap: 6 }
  const label = { fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }

  return (
    <Modal open title={`Edit ${a.title || 'this booking'}`} onCancel={onClose} destroyOnClose width={480}
      rootClassName="pp-portal"
      footer={(
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {job && onOpenJob && (
            <Button onClick={() => { onClose(); onOpenJob(job) }} disabled={saving}>Open {job.number}</Button>
          )}
          {onSetStatus && (cancelled ? (
            <Button onClick={() => setStatus('confirmed')} disabled={saving}>Reinstate</Button>
          ) : (
            <Popconfirm title="Cancel this booking?" description="It stays on the job as Cancelled. The customer is not emailed."
              okText="Cancel booking" cancelText="Keep it" okButtonProps={{ danger: true }} rootClassName="pp-portal"
              onConfirm={() => setStatus('cancelled')}>
              <Button danger disabled={saving}>Cancel booking</Button>
            </Popconfirm>
          ))}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose} disabled={saving}>Close</Button>
          <Button type="primary" onClick={save} loading={saving} disabled={cancelled}>Save</Button>
        </div>
      )}>
      <div style={{ display: 'grid', gap: 14, paddingTop: 6 }}>
        <Checkbox checked={allDay} onChange={(e) => setAllDay(e.target.checked)}>All day (one day or several in a row)</Checkbox>
        {allDay ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={field}><span style={label}>First day</span>
              <DatePicker popupClassName="pp-cal" value={day} allowClear={false} format="ddd, D MMM YYYY" style={{ width: '100%', height: 40 }}
                onChange={(d) => { if (!d) return; setDay(d); if (lastDay.isBefore(d, 'day')) setLastDay(d) }} />
            </label>
            <label style={field}><span style={label}>Last day</span>
              <DatePicker popupClassName="pp-cal" value={lastDay} onChange={(d) => d && setLastDay(d)} allowClear={false}
                disabledDate={(d) => d && d.isBefore(day, 'day')} format="ddd, D MMM YYYY" style={{ width: '100%', height: 40 }} />
            </label>
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 10 }}>
              <label style={field}><span style={label}>Day</span>
                <DatePicker popupClassName="pp-cal" value={day} onChange={(d) => d && setDay(d)} allowClear={false}
                  format="ddd, D MMM YYYY" style={{ width: '100%', height: 40 }} />
              </label>
              <label style={field}><span style={label}>Start</span>
                <TimePicker popupClassName="pp-cal" value={time} onChange={(t) => t && setTime(t)} allowClear={false}
                  format="HH:mm" minuteStep={15} needConfirm={false} showNow={false}
                  style={{ width: '100%', height: 40 }} />
              </label>
            </div>
            <label style={field}><span style={label}>How long</span>
              <Select value={length} onChange={setLength} options={lengths.map((m) => ({ value: m, label: lengthLabel(m) }))}
                popupClassName="pp-menu" style={{ height: 40 }} />
            </label>
          </>
        )}
        <label style={field}><span style={label}>Who is going</span>
          <Select value={userId} onChange={(v) => setUserId(v ?? null)} allowClear={!a.assignedUserId} placeholder="Unassigned" showSearch
            optionFilterProp="label" options={resources.map((r) => ({ value: r.id, label: r.name }))}
            popupClassName="pp-menu" style={{ height: 40 }} />
        </label>
        {already && (
          <div role="status" style={{ padding: '6px 10px', borderRadius: 6, fontSize: 13, lineHeight: 1.4, background: 'var(--tint-sky, #e8f1fb)', borderLeft: '3px solid var(--accent-sky, #2470c2)', color: 'var(--text-body)' }}>
            {already}
          </div>
        )}
        {zone && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Times are {zone.replace(/_/g, ' ')}. The booking moves in your CRM and in the synced Google calendars.</span>}
      </div>
    </Modal>
  )
}
