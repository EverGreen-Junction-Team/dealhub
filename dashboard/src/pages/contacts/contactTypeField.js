// contactTypeField.js — which "Contact type" the contact record shows.
//
// GHL has a built-in contact `type` with two values, Lead and Customer. Some
// sub-accounts keep their own Contact Type instead, as a custom field: BGD's
// is `contact.contact_type`, multi-select, Builder / Homeowner / Architect
// (Dec 2026: the record showed GHL's Lead/Customer, which BGD does not use).
//
// When the sub-account has that custom field, the record's Contact type reads
// and writes it; otherwise it stays on GHL's built-in Lead/Customer.

export const CONTACT_TYPE_FIELD_KEY = 'contact.contact_type'

/** The sub-account's own Contact Type field from the record's custom fields, or null. */
export function contactTypeField(groups) {
  for (const g of groups || []) {
    for (const f of g?.fields || []) {
      if (String(f?.key || '').toLowerCase() === CONTACT_TYPE_FIELD_KEY) return f
    }
  }
  return null
}

const MULTI = new Set(['MULTIPLE_OPTIONS', 'CHECKBOX'])

/** Is it a multi-select (several types at once)? */
export function isMulti(field) {
  return MULTI.has(String(field?.type || '').toUpperCase())
}

/** The stored value as a list: GHL keeps a multi-select as an array or a comma-joined string. */
export function valueList(value) {
  if (value == null || value === '') return []
  const list = Array.isArray(value) ? value : String(value).split(',')
  return list.map((v) => String(v).trim()).filter(Boolean)
}

/** The choices: the field's options, plus any stored value that is not one of them (kept, not rewritten). */
export function optionsFor(field, current = []) {
  const opts = (field?.options || []).map(String)
  const extra = current.filter((v) => !opts.includes(v))
  return [...extra, ...opts].map((v) => ({ value: v, label: v }))
}

/** What goes on the wire, as the custom fields panel sends it: comma-joined. */
export function wireValue(list) {
  return valueList(list).join(',')
}

/** Same set of values, order ignored? */
export function sameList(a, b) {
  const x = valueList(a).slice().sort()
  const y = valueList(b).slice().sort()
  return x.length === y.length && x.every((v, i) => v === y[i])
}

/**
 * The groups with one field's value replaced: what was just saved, shown at
 * once. The contact PATCH answers with GHL's contact, not the regrouped custom
 * fields, so without this the row would still read as unsaved.
 */
export function withFieldValue(groups, fieldId, value) {
  return (groups || []).map((g) => ({
    ...g,
    fields: (g.fields || []).map((f) => (f.id === fieldId ? { ...f, value } : f))
  }))
}
