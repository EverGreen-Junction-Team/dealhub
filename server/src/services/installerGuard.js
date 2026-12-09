// Round robin reassigning a booking on its own (ticket, 9 Dec).
//
// On a round-robin calendar (Installs), GHL shares a booking out again when
// its time changes: James set "J000008 - 2nd fix" to James .Co, moved it
// from 14:00 to 15:00 in the platform, and it went back to Vault Suite —
// into someone's Google calendar without anyone choosing them.
//
// Read from the AppointmentUpdate webhook: the time AND the person changed
// in the same update, on a round-robin calendar, and somebody was on it
// before. That is the calendar's reassignment, not a person's choice, so the
// installer who was on it is put back. Changing only the person (in the
// hub or the platform) is a choice and is kept. Pure, for the tests.

const MINUTE = 60000;

function sameInstant(a, b) {
  if (a == null && b == null) return true;
  const x = new Date(a).getTime();
  const y = new Date(b).getTime();
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < MINUTE;
}

export function isRoundRobin(calendarType) {
  return /round/i.test(String(calendarType || ''));
}

/**
 * The installer to put back, or null.
 *   prior     our row before this update { starts_at, ends_at, assigned_user_id }
 *   incoming  the update { startsAt, endsAt, assignedUserId, appointmentStatus }
 */
export function installerToRestore(prior, incoming, calendarType) {
  if (!prior || !incoming || !isRoundRobin(calendarType)) return null;
  const was = prior.assigned_user_id || null;
  const now = incoming.assignedUserId || null;
  if (!was || was === now) return null;
  if (String(incoming.appointmentStatus || '').toLowerCase() === 'cancelled') return null;
  const timeChanged = !sameInstant(prior.starts_at, incoming.startsAt) || !sameInstant(prior.ends_at, incoming.endsAt);
  return timeChanged ? was : null;
}
