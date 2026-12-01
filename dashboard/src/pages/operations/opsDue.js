// When a task is due, in the words the Tasks screens use (s7, s16, s24).
// Pure, so the tests import it.

export const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Overdue · Today · This week · Later · Done */
export function dueGroup(t, today) {
  if (t.done) return 'Done'
  if (!t.due) return 'Later'
  if (t.due < today) return 'Overdue'
  if (t.due === today) return 'Today'
  if (t.due <= addDays(today, 7)) return 'This week'
  return 'Later'
}

/**
 * On a job's own pages (prototype s6/s7/s15/s16) the badge is sharper than
 * on the Tasks page: due today is red, due this week amber ("Due Fri").
 */
export function jobDueLabel(t, today) {
  const b = dueLabel(t, today)
  if (b.text === 'Today') return { tone: 'bad', text: 'Today' }
  if (b.tone === 'gr' && t.due && !t.done && b.text !== 'To do') return { tone: 'wa', text: `Due ${b.text}` }
  return b
}

/** The status badge: "2 days late", "Today", "Fri", "To do", "Done". */
export function dueLabel(t, today) {
  if (t.done) return { tone: 'ok', text: 'Done' }
  if (!t.due) return { tone: 'gr', text: 'To do' }
  const days = Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${t.due}T12:00:00`)) / 864e5)
  if (days > 0) return { tone: 'bad', text: `${days} day${days === 1 ? '' : 's'} late` }
  if (days === 0) return { tone: 'wa', text: 'Today' }
  if (days >= -7) return { tone: 'gr', text: new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(new Date(`${t.due}T12:00:00`)) }
  return { tone: 'gr', text: 'To do' }
}
