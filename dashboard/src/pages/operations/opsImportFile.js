// Importing order lines from a file — the browser half. Pure, so the tests
// import it. The server (services/opsImport.js) turns the mapped text into
// CRM values and says what each row would do.
//
// 1. parseCsv: the file's text → headings and rows (commas, semicolons or
//    tabs; quoted cells; a BOM from Excel).
// 2. guessMapping: each heading → the field it most likely is, unless the
//    sub-account saved a mapping for that heading last time.
// 3. mapRows: rows → [{ item, supplier, po_number, … }] for the server.
// 4. sampleCsv: the sample file people can fill in, with this CRM's own
//    status and deliver-to options as examples.

export const IMPORT_FIELDS = [
  { key: 'item', label: 'Item', aliases: ['item', 'items', 'product', 'part', 'goods', 'line item', 'name'] },
  { key: 'supplier', label: 'Supplier', aliases: ['supplier', 'vendor', 'company', 'supplier name'] },
  { key: 'po_number', label: 'PO number', aliases: ['po', 'po number', 'po no', 'po num', 'purchase order', 'purchase order number', 'order number', 'order no'] },
  { key: 'order_status', label: 'Status', aliases: ['status', 'order status', 'state'] },
  { key: 'order_by_date', label: 'Order by', aliases: ['order by', 'order by date', 'order date', 'ordered'] },
  { key: 'needed_by_date', label: 'Needed by', aliases: ['needed by', 'needed', 'needed by date', 'due', 'due date', 'required by', 'required', 'required date'] },
  { key: 'delivery_date', label: 'Delivery date', aliases: ['delivery date', 'delivery', 'delivered', 'eta', 'expected', 'expected delivery'] },
  { key: 'deliver_to', label: 'Deliver to', aliases: ['deliver to', 'delivery address', 'ship to', 'destination', 'deliver'] },
  { key: 'confirmation_ref', label: 'Confirmation ref', aliases: ['confirmation ref', 'confirmation', 'conf ref', 'reference', 'ref', 'supplier ref'] },
  { key: 'cost', label: 'Cost', aliases: ['cost', 'price', 'amount', 'total', 'value', 'net', 'line total'] },
  { key: 'line_description', label: 'Description', aliases: ['description', 'notes', 'note', 'details', 'comment', 'comments'] }
]

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** The file's text → { headers, rows } (rows as arrays of strings). */
export function parseCsv(text) {
  const src = String(text || '').replace(/^﻿/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] || ''
  const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0]
  const out = []
  let row = []; let cell = ''; let quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === delim) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell); out.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row) }
  const lines = out.filter((r) => r.some((v) => String(v).trim() !== ''))
  const headers = (lines[0] || []).map((h) => String(h).trim())
  return { headers, rows: lines.slice(1) }
}

/** One heading → a field key, or '' (don't import). */
export function guessField(header) {
  const h = norm(header)
  if (!h) return ''
  for (const f of IMPORT_FIELDS) if (f.aliases.includes(h)) return f.key
  // Otherwise the field whose name fits the heading most closely: in
  // "Description of item" both "item" and "description" appear, and the
  // longer, more specific one wins.
  let best = ''; let len = 0
  for (const f of IMPORT_FIELDS) for (const a of f.aliases) if (a.length > 3 && a.length > len && h.includes(a)) { best = f.key; len = a.length }
  return best
}

/**
 * headers → { heading: fieldKey | '' }: the saved mapping first, then a
 * guess. A field is given to one column only (the first that claims it).
 */
export function guessMapping(headers, saved = {}) {
  const used = new Set()
  const out = {}
  for (const h of headers) {
    let f = Object.prototype.hasOwnProperty.call(saved, h) ? saved[h] : guessField(h)
    if (f && used.has(f)) f = ''
    if (f) used.add(f)
    out[h] = f
  }
  return out
}

/** rows → [{ fieldKey: text }] using the mapping. */
export function mapRows(headers, rows, mapping) {
  return rows.map((r) => {
    const o = {}
    headers.forEach((h, i) => { const f = mapping[h]; if (f) o[f] = String(r[i] ?? '').trim() })
    return o
  })
}

const csvCell = (v) => (/[",\n;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))

/** The sample file: our headings and two example rows in this CRM's own options. */
export function sampleCsv(meta) {
  const opts = (key) => ((meta?.fields?.order || []).find((f) => f.key === key)?.options || []).map((o) => o.label)
  const status = opts('order_status')
  const to = opts('deliver_to')
  const rows = [
    IMPORT_FIELDS.map((f) => f.label),
    ['Furniture (cabinetry & joinery)', 'Your supplier Ltd', 'PO001401', status[0] || 'Confirmed', '20/11/2026', '03/12/2026', '02/12/2026', to[0] || 'Site', 'WS2-889', '14800', 'Kitchen and utility'],
    ['Appliances', 'Your supplier Ltd', 'PO001402', status[1] || status[0] || 'Ordered, not confirmed', '', '01/12/2026', '', to[1] || to[0] || 'Site', '', '6250.00', '']
  ]
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
