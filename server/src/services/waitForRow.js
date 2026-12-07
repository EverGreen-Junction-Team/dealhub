// waitForRow.js — wait a moment for a row the create webhook is about to write.
//
// A task made in Deal Hub is created in GHL first, and OUR row is written by
// GHL's TaskCreate webhook, which arrives a moment after the create returns.
// The editor links the new task to its deal straight away, so that link used
// to look for a row that was not there yet and answer "That task no longer
// exists" (client report, Dec 2026: "Task created, but its links did not
// save"). Waiting a few seconds for the webhook covers it.

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Call `find()` until it returns something, for up to `timeoutMs`.
 * Returns what it found, or null if it never did.
 */
export async function waitForRow(find, { timeoutMs = 10000, intervalMs = 400, sleep = sleepFor, now = Date.now } = {}) {
  const deadline = now() + timeoutMs;
  for (;;) {
    const row = await find();
    if (row) return row;
    if (now() >= deadline) return null;
    await sleep(intervalMs);
  }
}
