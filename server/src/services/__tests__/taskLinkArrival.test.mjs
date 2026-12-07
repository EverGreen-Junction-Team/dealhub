// "Task created, but its links did not save: That task no longer exists."
//
// A client's report, Dec 2026. The task WAS created: the editor links it to
// its deal straight after, and our copy of the task is written by GHL's
// TaskCreate webhook, which had not landed yet. The link step now waits a
// few seconds for it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const { waitForRow } = await import('../waitForRow.js');
const here = dirname(fileURLToPath(import.meta.url));
const route = readFileSync(join(here, '..', '..', 'routes', 'tasks.js'), 'utf8');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('  ok  ' + name); };

// A fake clock: sleep moves time on, nothing really waits.
const clock = () => {
  let at = 0;
  return { now: () => at, sleep: async (ms) => { at += ms; } };
};

await t('a row already there is returned at once', async () => {
  const c = clock(); let calls = 0;
  const row = await waitForRow(async () => { calls++; return { id: 'T1' }; }, c);
  assert.deepEqual(row, { id: 'T1' });
  assert.equal(calls, 1);
});

await t('a row that lands a couple of seconds later is found', async () => {
  const c = clock();
  const row = await waitForRow(async () => (c.now() >= 2000 ? { id: 'T1' } : null), c);
  assert.deepEqual(row, { id: 'T1' });
  assert.ok(c.now() >= 2000 && c.now() < 3000);
});

await t('a row that never comes gives up after the timeout', async () => {
  const c = clock();
  const row = await waitForRow(async () => null, { ...c, timeoutMs: 10000, intervalMs: 400 });
  assert.equal(row, null);
  assert.ok(c.now() >= 10000 && c.now() < 10500);
});

await t('the link route waits for the task before saying it is gone', () => {
  const fn = route.slice(route.indexOf("tasksRouter.put('/:id/local-links'"));
  const wait = fn.indexOf('waitForRow(');
  const gone = fn.indexOf("'That task no longer exists'");
  assert.ok(wait > 0 && gone > wait);
});

await t('a task that has not arrived is not called deleted', () => {
  assert.match(route, /taking longer than usual to reach Deal Hub/);
  assert.match(route, /reason: known \? 'deleted' : 'not_arrived'/);
});

console.log(`\n${n} passed`);
