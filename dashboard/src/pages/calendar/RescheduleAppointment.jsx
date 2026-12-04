import React, { useMemo, useState } from 'react'
import { Modal, DatePicker, TimePicker, Select } from 'antd'
import { inZone, durationMinutes } from '../../utils/calendarTime'
import { LENGTHS, lengthLabel, reschedulePatch } from './reschedule'

// RESCHEDULE — a booking's day, start, length and person, in a form.
//
// Moving was drag only (Blakes, 4 Dec): no way to change the time, the
// installer or the length without a pointer, and no way at all to make a
// visit longer. Saved through the board's own move (onSave → handleMove), so
// it behaves exactly like a drag: the booking keeps its Google event, and a
// time the calendar's rules refuse offers "Move anyway".

export default function RescheduleAppointment({ appointment: a, zone, resources = [], onSave, onClose }) {
  const start = inZone(a.startsAt, zone)
  const [day, setDay] = useState(start)
  const [time, setTime] = useState(start)
  const [length, setLength] = useState(a.endsAt ? durationMinutes(a.startsAt, a.endsAt) : 60)
  const [userId, setUserId] = useState(a.assignedUserId || null)
  const [saving, setSaving] = useState(false)

  const lengths = useMemo(() => [...new Set([...LENGTHS, length])].sort((x, y) => x - y), [length])

  const save = async () => {
    const patch = reschedulePatch(a, {
      day: day.format('YYYY-MM-DD'),
      minutes: time.hour() * 60 + time.minute(),
      length,
      userId
    }, zone)
    if (!Object.keys(patch).length) { onClose(); return }
    setSaving(true)
    try {
      await onSave(a, patch)
      onClose()
    } finally { setSaving(false) }
  }

  const field = { display: 'grid', gap: 6 }
  const label = { fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }

  return (
    <Modal open title={`Reschedule ${a.title || 'this booking'}`} okText="Save" cancelText="Cancel"
      onOk={save} onCancel={onClose} confirmLoading={saving} destroyOnClose width={460}
      rootClassName="pp-portal">
      <div style={{ display: 'grid', gap: 14, paddingTop: 6 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 10 }}>
          <label style={field}><span style={label}>Day</span>
            <DatePicker popupClassName="pp-cal" value={day} onChange={(d) => d && setDay(d)} allowClear={false}
              format="ddd, D MMM YYYY" style={{ width: '100%', height: 40 }} />
          </label>
          <label style={field}><span style={label}>Start</span>
            <TimePicker popupClassName="pp-cal" value={time} onChange={(t) => t && setTime(t)} allowClear={false}
              format="HH:mm" minuteStep={15} style={{ width: '100%', height: 40 }} />
          </label>
        </div>
        <label style={field}><span style={label}>How long</span>
          <Select value={length} onChange={setLength} options={lengths.map((m) => ({ value: m, label: lengthLabel(m) }))}
            popupClassName="pp-menu" style={{ height: 40 }} />
        </label>
        <label style={field}><span style={label}>Who is going</span>
          <Select value={userId} onChange={(v) => setUserId(v ?? null)} allowClear placeholder="Unassigned" showSearch
            optionFilterProp="label" options={resources.map((r) => ({ value: r.id, label: r.name }))}
            popupClassName="pp-menu" style={{ height: 40 }} />
        </label>
        {zone && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Times are {zone.replace(/_/g, ' ')}. The booking moves in your CRM and in the synced Google calendars.</span>}
      </div>
    </Modal>
  )
}
