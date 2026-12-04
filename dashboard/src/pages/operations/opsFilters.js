// Pure, so the tests import it; re-exported from opsKit.

// ── What a filter offers ─────────────────────────────────────────────
//
// Everything it could match, not only what is on a record today: the CRM
// dropdown's own options for that field, the values the records carry
// (an option renamed in GHL still matches its old records), and — for a
// people filter — everyone in the sub-account. GHL's "Placeholder …"
// option is not a person and is left out (a record still set to it keeps
// it, through its value). Case-insensitive, sorted.
//
// A people field holds a sign-in email (its GHL option's label), so a
// people filter offers each user by email — shown by name, see personName
// — and the records' own values (a name from before, the placeholder).
export function filterChoices({ meta, kind, field, values = [], people = false }) {
  const f = (meta?.fields?.[kind] || []).find((x) => x.key === field)
  const opts = f?.options || []
  const seen = new Map()
  const add = (v) => { const t = String(v || '').trim(); if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t) }
  if (people) {
    for (const o of opts) if (!/^placeholder\b/i.test(o.label || '')) add(o.email || o.label)
    for (const u of meta?.users || []) add(u.email || u.name)
  } else {
    for (const o of opts) if (!/^placeholder\b/i.test(o.label || '')) add(o.label)
  }
  for (const v of values) add(v)
  return [...seen.values()].sort((a, b) => personName(meta, a).localeCompare(personName(meta, b)))
}

/** A person's name for a value that is their sign-in email; anything else as it is. */
export function personName(meta, value) {
  const v = String(value ?? '')
  const u = v.includes('@') ? (meta?.users || []).find((x) => String(x.email || '').toLowerCase() === v.toLowerCase()) : null
  return u?.name || v
}
