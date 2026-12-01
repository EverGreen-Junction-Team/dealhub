// Pure, so the tests import it; re-exported from opsKit.

// ── What a filter offers ─────────────────────────────────────────────
//
// Everything it could match, not only what is on a record today: the CRM
// dropdown's own options for that field, the values the records carry
// (an option renamed in GHL still matches its old records), and — for a
// people filter — everyone in the sub-account. GHL's "Placeholder …"
// option is not a person and is left out (a record still set to it keeps
// it, through its value). Case-insensitive, sorted.
export function filterChoices({ meta, kind, field, values = [], people = false }) {
  const opts = (meta?.fields?.[kind] || []).find((f) => f.key === field)?.options || []
  const seen = new Map()
  const add = (v) => { const t = String(v || '').trim(); if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t) }
  for (const o of opts) if (!/^placeholder\b/i.test(o.label || '')) add(o.label)
  for (const v of values) add(v)
  if (people) for (const u of meta?.users || []) add(u.name)
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}
