import test from 'node:test';
import assert from 'node:assert/strict';
import { pickSlots, slotWindow } from '../freeSlots.js';

test('slots from every date key, sorted, other keys ignored', () => {
  const got = pickSlots({
    '2026-12-01': { slots: ['2026-12-01T10:30:00+00:00', '2026-12-01T09:00:00+00:00'] },
    traceId: 'abc'
  });
  assert.deepEqual(got, ['2026-12-01T09:00:00+00:00', '2026-12-01T10:30:00+00:00']);
});

test('a date with no free slots is simply absent — not an error', () => {
  assert.deepEqual(pickSlots({ traceId: 'abc' }), []);
  assert.deepEqual(pickSlots(null), []);
  assert.deepEqual(pickSlots('nonsense'), []);
});

test('junk inside slots is dropped, not passed to the card', () => {
  assert.deepEqual(pickSlots({ '2026-12-01': { slots: ['not a time', 42, '2026-12-01T09:00:00Z'] } }), ['2026-12-01T09:00:00Z']);
});

test('the window is epoch ms, end after start, at most 31 days', () => {
  assert.deepEqual(slotWindow('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'), { startDate: 1796083200000, endDate: 1796169600000 });
  assert.equal(slotWindow('2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z'), null);
  assert.equal(slotWindow('x', 'y'), null);
  assert.equal(slotWindow('2026-01-01T00:00:00Z', '2026-03-01T00:00:00Z'), null);
});

// James, 9 Dec: a 2-hour visit on a 30-minute calendar was refused
// though the afternoon was empty. coversVisit says when every slot is free.
import { coversVisit } from '../freeSlots.js';

test('a 2-hour visit is open only when every half hour it covers is free', () => {
  const at = (h, m = 0) => `2026-12-16T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+00:00`;
  const all = [at(9), at(9, 30), at(10), at(10, 30), at(11), at(11, 30), at(12)];
  const s = Date.parse(at(10));
  assert.equal(coversVisit(all, s, s + 120 * 60000), true);
  assert.equal(coversVisit(all.filter((x) => x !== at(11)), s, s + 120 * 60000), false);
  assert.equal(coversVisit(all, Date.parse(at(10, 15)), Date.parse(at(12, 15))), false);
  assert.equal(coversVisit([], s, s + 60000), false);
});
