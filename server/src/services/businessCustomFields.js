// businessCustomFields.js — a business's own custom fields (e.g. Business Type).
//
// GHL's business API does not take custom fields (Update Business lists none,
// and businessPatch.js refuses them). Its Records API does: "Supported Objects
// are business and custom objects" (marketplace docs, update-object-record).
// So the values are read and written there, with schemaKey `business`, the
// same calls Operations Hub makes for its own records (opsGhl.js).
//
// Read live when a business card opens, not mirrored: a handful of fields,
// read on a click, and the definitions change whenever an admin edits them.
//
// BGD, Dec 2026: Business Type (`business.business_type`, single choice:
// Supplier, Contractor / Builder, Architect practice, Interior design studio).

import { ghlRequest } from './ghlClient.js';
import { shapeOptions, getRecord, updateRecord } from './opsGhl.js';

export const OBJECT_KEY = 'business';

// The business's built-in Company info fields. Those are edited through the
// business API on the same card, so they are never offered here twice.
export const STANDARD_KEYS = new Set([
  'name', 'phone', 'email', 'website', 'address', 'address1', 'city', 'state',
  'postal_code', 'postalcode', 'country', 'description', 'domain', 'domainname',
  'companylogo', 'company_logo', 'owner', 'followers', 'created_by', 'updated_by',
  'created_at', 'updated_at', 'date_added', 'date_updated'
]);

export const OPTION_TYPES = new Set(['SINGLE_OPTIONS', 'RADIO', 'DROPDOWN', 'MULTIPLE_OPTIONS', 'CHECKBOX']);
const MULTI_TYPES = new Set(['MULTIPLE_OPTIONS', 'CHECKBOX']);
// Types this card can edit. Anything else is shown read-only.
const EDITABLE = new Set([...OPTION_TYPES, 'TEXT', 'LARGE_TEXT', 'NUMERICAL', 'MONETORY', 'PHONE', 'EMAIL', 'DATE']);

export class BusinessFieldError extends Error {
  constructor(message, { status = 400, field = null } = {}) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

/** Pure: the custom fields from GET /objects/business?fetchProperties=true. */
export function pickCustomFields(data) {
  const raw = Array.isArray(data?.fields) ? data.fields : [];
  return raw.map((f) => {
    const full = String(f?.fieldKey || f?.key || '');
    if (!full.toLowerCase().startsWith('business.')) return null;
    const key = full.slice('business.'.length);
    if (!key || STANDARD_KEYS.has(key.toLowerCase()) || f?.standard === true) return null;
    const type = String(f.dataType || f.type || 'TEXT').toUpperCase();
    return {
      key,
      fieldKey: full,
      id: f.id || f._id || null,
      label: f.name || key,
      type,
      multi: MULTI_TYPES.has(type),
      options: OPTION_TYPES.has(type) ? shapeOptions(f.options || f.picklistOptions) : null,
      editable: EDITABLE.has(type),
      position: Number.isFinite(Number(f.position)) ? Number(f.position) : null
    };
  }).filter(Boolean).sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9) || a.label.localeCompare(b.label));
}

/** Pure: an option field's stored value as option keys (a label is matched too). */
export function optionKeys(field, value) {
  if (value == null || value === '') return [];
  const list = Array.isArray(value) ? value : String(value).split(',');
  return list.map((v) => String(v).trim()).filter(Boolean).map((v) => {
    const hit = (field.options || []).find((o) => o.key === v || o.label === v);
    return hit ? hit.key : v;
  });
}

/** Pure: what is sent for one field, or a BusinessFieldError for a value it cannot take. */
export function valueToSend(field, value) {
  if (!field.editable) throw new BusinessFieldError(`${field.label} cannot be changed here`, { field: field.key });
  if (!field.options) {
    if (value == null) return '';
    if (typeof value === 'object') throw new BusinessFieldError(`${field.label} must be text`, { field: field.key });
    return String(value).trim();
  }
  const keys = optionKeys(field, value);
  const known = new Set(field.options.map((o) => o.key));
  const unknown = keys.filter((k) => !known.has(k));
  if (unknown.length) throw new BusinessFieldError(`"${unknown[0]}" is not one of the ${field.label} choices`, { field: field.key });
  if (!field.multi && keys.length > 1) throw new BusinessFieldError(`${field.label} takes one choice`, { field: field.key });
  return field.multi ? keys : (keys[0] ?? '');
}

async function fetchCustomFields(install) {
  const { data } = await ghlRequest(install, {
    method: 'GET',
    url: `/objects/${OBJECT_KEY}`,
    params: { locationId: install.location_id, fetchProperties: true },
    scopeOptional: true
  });
  return pickCustomFields(data);
}

/** The business's custom fields with their current values. */
export async function readBusinessCustomFields(install, businessId) {
  const fields = await fetchCustomFields(install);
  if (!fields.length) return [];
  const record = await getRecord(install, OBJECT_KEY, businessId);
  const props = record?.properties || {};
  return fields.map((f) => {
    const raw = props[f.key] ?? props[f.fieldKey] ?? null;
    return { ...f, value: f.options ? optionKeys(f, raw) : (raw ?? '') };
  });
}

/** Set one custom field on a business. Returns the field with its new value. */
export async function writeBusinessCustomField(install, businessId, key, value) {
  const fields = await fetchCustomFields(install);
  const field = fields.find((f) => f.key === key || f.fieldKey === key);
  if (!field) throw new BusinessFieldError('That field is not on businesses in this sub-account', { status: 404, field: key });
  const send = valueToSend(field, value);
  const record = await updateRecord(install, OBJECT_KEY, businessId, { [field.key]: send });
  const stored = record?.properties?.[field.key];
  const now = stored === undefined ? send : stored;
  return { ...field, value: field.options ? optionKeys(field, now) : (now ?? '') };
}
