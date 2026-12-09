import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installerToRestore, isRoundRobin } from '../installerGuard.js';

// Ticket, 9 Dec: on the round-robin Installs calendar, moving a booking
// from 14:00 to 15:00 handed it from James .Co back to Vault Suite.
const prior = { starts_at: new Date('2026-12-16T14:00:00Z'), ends_at: new Date('2026-12-16T16:00:00Z'), assigned_user_id: 'james' };
const moved = { startsAt: '2026-12-16T15:00:00.000Z', endsAt: '2026-12-16T17:00:00.000Z' };

test('a move that the round robin shared out to someone else puts the installer back', () => {
  assert.equal(installerToRestore(prior, { ...moved, assignedUserId: 'vault' }, 'round_robin'), 'james');
});

test('a person chosen on purpose is kept', () => {
  // Only the person changed: somebody chose them.
  assert.equal(installerToRestore(prior, { startsAt: '2026-12-16T14:00:00Z', endsAt: '2026-12-16T16:00:00Z', assignedUserId: 'vault' }, 'round_robin'), null);
  // Moved, same person: nothing to do.
  assert.equal(installerToRestore(prior, { ...moved, assignedUserId: 'james' }, 'round_robin'), null);
  // Not a round-robin calendar: the calendar never reassigns on its own.
  assert.equal(installerToRestore(prior, { ...moved, assignedUserId: 'vault' }, 'event'), null);
  // Nobody before: nothing to put back. Cancelled: left alone.
  assert.equal(installerToRestore({ ...prior, assigned_user_id: null }, { ...moved, assignedUserId: 'vault' }, 'round_robin'), null);
  assert.equal(installerToRestore(prior, { ...moved, assignedUserId: 'vault', appointmentStatus: 'cancelled' }, 'round_robin'), null);
  assert.equal(isRoundRobin('ROUND_ROBIN'), true);
});

test('the webhook writer puts the installer back before storing the update', () => {
  const src = readFileSync(new URL('../appointmentWriter.js', import.meta.url), 'utf8');
  assert.match(src, /if \(eventType === 'AppointmentUpdate'\) \{\s*const restore = await installerToPutBack\(install, a\);/);
  assert.match(src, /notifyCustomer: false,\s*ignoreAvailability: true/);
});
