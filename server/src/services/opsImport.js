// opsImport.js — importing order lines from a file into one job.
//
// The browser reads the file and applies the column mapping the user chose,
// so what arrives here is one object per row with our field keys
// (item, supplier, po_number, order_status, …) holding the file's TEXT.
// This module turns that text into what the CRM accepts, row by row, and
// says what it would do — add, update, or skip and why — before anything is
// written. Pure, so the tests import it.
//
// The rules a person would expect:
//   • A row whose PO number is already on this job UPDATES that line; any
//     other row ADDS one. A PO number twice in the file is a mistake: the
//     second is skipped.
//   • A value that cannot be read (a status the CRM has no option for, a
//     date in no format we know, a supplier with no company of that name)
//     does not sink the row: that one value is left out and the row says so.
//   • A row with no item name cannot be added (it can still update by PO).

import { fieldMap, findOption, toGhl } from './opsSpec.js';

export const ORDER_IMPORT_FIELDS = [
  'item', 'supplier', 'po_number', 'order_status', 'order_by_date', 'needed_by_date',
  'delivery_date', 'deliver_to', 'confirmation_ref', 'cost', 'line_description'
];
export const MAX_IMPORT_ROWS = 500;

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
const valid = (y, m, d) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const year = (y) => (y < 100 ? 2000 + y : y);

/**
 * A date as people and exports write it → "YYYY-MM-DD", or null.
 * UK order: 03/12/2026 is 3 December. Also 2026-12-03, 3 Dec 2026,
 * 3-Dec-26, and an Excel serial number (46359).
 */
export function parseDateLoose(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (m) { const [y, mo, d] = [+m[1], +m[2], +m[3]]; return valid(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null; }
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) { const [d, mo, y] = [+m[1], +m[2], year(+m[3])]; return valid(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null; }
  m = s.match(/^(?:[a-z]{3,9},?\s+)?(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?[\s-]+(\d{2,4})$/i);
  if (m) {
    const name = m[2].toLowerCase();
    const mo = MONTHS[name] || MONTHS[name.slice(0, 4)] || MONTHS[name.slice(0, 3)];
    if (!mo) return null;
    const [d, y] = [+m[1], year(+m[3])];
    return valid(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  if (/^\d{5}$/.test(s)) { // Excel's day count from 1899-12-30
    const dt = new Date(Date.UTC(1899, 11, 30) + Number(s) * 864e5);
    return dt.toISOString().slice(0, 10);
  }
  return null;
}

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const lower = (v) => clean(v).toLowerCase();

/**
 * What importing these rows into one job would do.
 *
 * @param {object}   o
 * @param {Array}    o.rows       [{ item, supplier, po_number, … }] — text, as mapped
 * @param {object}   o.schema     the order lines object's schema
 * @param {Array}    o.existing   this job's order lines [{ record_id, props }]
 * @param {Array}    o.companies  [{ id, name }] — the CRM's companies, for suppliers
 * @returns {Array} one entry per row:
 *   { row, action: 'add'|'update'|'skip', item, po, recordId?, props, supplierId?, notes: [], reason? }
 */
export function planOrderImport({ rows, schema, existing = [], companies = [] }) {
  const fm = fieldMap(schema);
  const byPo = new Map(existing.filter((o) => clean(o.props?.po_number)).map((o) => [lower(o.props.po_number), o]));
  const companyByName = new Map(companies.filter((c) => c?.name).map((c) => [lower(c.name), c]));
  const seenPo = new Set();

  return rows.map((raw, i) => {
    const row = i + 1;
    const notes = [];
    const props = {};
    const item = clean(raw.item);
    const po = clean(raw.po_number);

    if (po) {
      if (seenPo.has(lower(po))) return { row, action: 'skip', item, po, props: {}, notes, reason: `PO ${po} is in the file twice — this row is skipped` };
      seenPo.add(lower(po));
    }
    const match = po ? byPo.get(lower(po)) : null;
    if (!match && !item) return { row, action: 'skip', item, po, props: {}, notes, reason: 'No item name, and no PO number already on this job' };

    for (const key of ORDER_IMPORT_FIELDS) {
      if (key === 'supplier') continue;
      const text = clean(raw[key]);
      if (!text) continue;
      const f = fm.get(key);
      if (!f) { notes.push(`${key.replace(/_/g, ' ')} is not a field on order lines in your CRM — left out`); continue; }
      try {
        if (f.dataType === 'DATE') {
          const d = parseDateLoose(text);
          if (!d) { notes.push(`${f.name}: "${text}" is not a date we can read — left out`); continue; }
          props[key] = d;
        } else if ((f.dataType === 'SINGLE_OPTIONS' || f.dataType === 'RADIO') && !findOption(f.options || [], text)) {
          notes.push(`${f.name}: "${text}" is not one of its options — left out`);
        } else {
          props[key] = toGhl(f, text);
        }
      } catch (err) {
        notes.push(`${f.name}: ${err.message.replace(`${f.name}: `, '')} — left out`);
      }
    }

    let supplierId = null;
    const supplier = clean(raw.supplier);
    if (supplier) {
      const c = companyByName.get(lower(supplier));
      if (c) supplierId = c.id;
      else notes.push(`Supplier "${supplier}" is not a company in your CRM — left without a supplier`);
    }

    if (match) {
      // Only what the file CHANGES: an empty cell never blanks a value, and
      // a value the line already has (in any capitals) is not sent again.
      const changed = {};
      for (const [k, v] of Object.entries(props)) {
        const was = match.props?.[k];
        const same = typeof v === 'object' && v !== null ? JSON.stringify(v) === JSON.stringify(was) : lower(v) === lower(was);
        if (!same) changed[k] = v;
      }
      return { row, action: 'update', item: item || clean(match.props?.item), po, recordId: match.record_id, props: changed, supplierId, notes };
    }
    return { row, action: 'add', item, po, props: { ...props, item }, supplierId, notes };
  });
}
