// Pure parts of the Reschedule form (RescheduleAppointment.jsx), apart so
// the tests can import them without JSX.
import { inZone, isoForSlot, durationMinutes } from '../../utils/calendarTime.js'

export const LENGTHS = [30, 60, 90, 120, 180, 240, 360, 480]

export function lengthLabel(mins) {
  if (mins < 60 || (mins % 30 !== 0)) return `${mins} min`
  const h = Math.floor(mins / 60)
  const text = mins % 60 === 0 ? `${h} hr${h === 1 ? '' : 's'}` : `${h}½ hrs`
  return mins === 480 ? `${text} (full day)` : text
}

/**
 * The patch a reschedule sends: the new times when the day, start or length
 * changed, and the person only when they changed. {} when nothing did. Pure.
 */
export function reschedulePatch(appointment, { day, minutes, length, userId }, zone) {
  const patch = {}
  const was = inZone(appointment.startsAt, zone)
  const wasLength = appointment.endsAt ? durationMinutes(appointment.startsAt, appointment.endsAt) : length
  if (was.format('YYYY-MM-DD') !== day || was.hour() * 60 + was.minute() !== minutes || wasLength !== length) {
    Object.assign(patch, isoForSlot(day, minutes, length, zone))
  }
  if ((appointment.assignedUserId || null) !== (userId || null)) patch.assignedUserId = userId || null
  return patch
}
