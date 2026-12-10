// opsGhl.js — GHL calls for the Operations Hub's custom objects.
//
// Every call is scopeOptional: a sub-account that has not granted the object
// scopes gets GHL_SCOPE_MISSING for THIS feature and is not flagged for
// reauth across the whole app.
//
// Scopes (all granted on the app since 29 Nov 2026):
//   GET  /objects/:key?fetchProperties=true      objects/schema.readonly
//   POST /objects/:key/records/search            objects/record.readonly
//   GET  /objects/:key/records/:id               objects/record.readonly
//   POST /objects/:key/records                   objects/record.write
//   PUT  /objects/:key/records/:id               objects/record.write
//   DEL  /objects/:key/records/:id               objects/record.write
//   GET  /associations/                          associations.readonly
//   GET  /associations/relations/:recordId       associations/relation.readonly
//   POST /associations/relations                 associations/relation.write
//   DEL  /associations/relations/:id             associations/relation.write

import { ghlRequest } from './ghlClient.js';
import { logger } from '../utils/logger.js';
import { associationRows } from './customObjectShapes.js';

const PAGE = 100;

// ── Shaping (pure, exported for tests) ───────────────────────────────

/** A GHL option list → [{key,label}]. Accepts strings or objects. */
export function shapeOptions(options) {
  if (!Array.isArray(options)) return [];
  return options.map((o) => {
    if (o == null) return null;
    if (typeof o === 'string') return { key: o, label: o };
    const key = o.key ?? o.value ?? o.id ?? o.label;
    const label = o.label ?? o.name ?? o.value ?? o.key;
    return key == null ? null : { key: String(key), label: String(label ?? key) };
  }).filter(Boolean);
}

/** GET /objects/:key?fetchProperties=true → our cached schema shape. */
export function shapeSchema(data, objectKey) {
  const obj = data?.object || data?.schema || {};
  const prefix = `${objectKey}.`;
  const fields = (Array.isArray(data?.fields) ? data.fields : []).map((f) => {
    const full = String(f?.fieldKey || f?.key || '');
    const key = full.startsWith(prefix) ? full.slice(prefix.length) : full.split('.').pop();
    if (!key) return null;
    return {
      key,
      id: f.id || f._id || null,
      name: f.name || key,
      dataType: f.dataType || f.type || null,
      options: shapeOptions(f.options || f.picklistOptions)
    };
  }).filter(Boolean);
  return {
    objectId: obj.id || obj._id || null,
    labels: obj.labels || {},
    primary: obj.primaryDisplayProperty ? String(obj.primaryDisplayProperty).split('.').pop() : null,
    fields
  };
}

/** One association definition → our shape. */
export function shapeAssociation(a) {
  const id = a?.id || a?._id;
  if (!id) return null;
  return {
    id,
    key: a.key || null,
    firstObjectKey: a.firstObjectKey || null,
    secondObjectKey: a.secondObjectKey || null,
    firstLabel: a.firstObjectLabel || null,
    secondLabel: a.secondObjectLabel || null
  };
}

/** A relation from GET /associations/relations/:id → our shape. */
export function shapeRelation(r) {
  const id = r?.id || r?._id || r?.relationId;
  if (!id || !r.firstRecordId || !r.secondRecordId) return null;
  return {
    id,
    associationId: r.associationId || null,
    firstId: r.firstRecordId,
    secondId: r.secondRecordId,
    firstKey: r.firstObjectKey || null,
    secondKey: r.secondObjectKey || null
  };
}

/** A record from any GHL response shape → { id, properties, createdAt, updatedAt }. */
export function shapeRecord(data) {
  const r = data?.record || data;
  if (!r?.id) return null;
  return {
    id: r.id,
    properties: r.properties && typeof r.properties === 'object' ? r.properties : {},
    // The record's owner: GHL's own Owner, a user id (one, for now).
    ...(Array.isArray(r.owner) ? { owner: r.owner.filter(Boolean).map(String) } : {}),
    createdAt: r.createdAt || r.dateAdded || null,
    updatedAt: r.updatedAt || r.dateUpdated || null
  };
}

// ── Schema ───────────────────────────────────────────────────────────

export async function fetchObjectSchema(install, objectKey) {
  const { data } = await ghlRequest(install, {
    method: 'GET',
    url: `/objects/${encodeURIComponent(objectKey)}`,
    params: { locationId: install.location_id, fetchProperties: true },
    scopeOptional: true
  });
  return shapeSchema(data, objectKey);
}

/** Every association definition in the location (paged, capped). */
export async function fetchAssociations(install) {
  const rows = [];
  for (let skip = 0; skip < 1000; skip += 200) {
    const { data } = await ghlRequest(install, {
      method: 'GET', url: '/associations/',
      params: { locationId: install.location_id, skip, limit: 200 },
      scopeOptional: true
    });
    const page = associationRows(data);
    rows.push(...page);
    if (page.length < 200) break;
  }
  return rows.map(shapeAssociation).filter(Boolean);
}

// ── Records ──────────────────────────────────────────────────────────

/** Every record of one object, following searchAfter. */
export async function searchAllRecords(install, objectKey, { max = 5000 } = {}) {
  const out = [];
  let searchAfter = [];
  for (let page = 1; out.length < max; page += 1) {
    const { data } = await ghlRequest(install, {
      method: 'POST',
      url: `/objects/${encodeURIComponent(objectKey)}/records/search`,
      // All five fields are REQUIRED by GHL's SearchRecordsBody.
      data: { locationId: install.location_id, page, pageLimit: PAGE, query: '', searchAfter },
      scopeOptional: true
    });
    const rows = Array.isArray(data?.records) ? data.records : [];
    for (const r of rows) {
      const s = shapeRecord(r);
      if (s) out.push(s);
    }
    if (rows.length < PAGE) break;
    const last = rows[rows.length - 1];
    if (Array.isArray(last?.searchAfter) && last.searchAfter.length) searchAfter = last.searchAfter;
    else searchAfter = [];
  }
  return out;
}

export async function getRecord(install, objectKey, id) {
  return shapeRecord(await recordCall(install, 'GET', `/objects/${encodeURIComponent(objectKey)}/records/${encodeURIComponent(id)}`));
}

/** Does a GHL refusal name locationId (as missing, or as not allowed)? Pure. */
export function refusalAboutLocationId(err) {
  const status = err?.response?.status;
  if (status !== 400 && status !== 422) return null;
  const d = err.response.data || {};
  const msg = (Array.isArray(d.message) ? d.message.join(' ') : String(d.message || d.error || '')).toLowerCase();
  if (!msg.includes('locationid')) return null;
  return /should not exist|not allowed/.test(msg) ? 'not_allowed' : 'needed';
}

/**
 * Where GHL wants the location for each record call is not consistent, and
 * a wrong guess is refused outright ("property locationId should not exist").
 * Live, 29 Nov 2026: CREATE refuses it in the query string. So each call
 * tries its documented placement first and, only on a refusal that names
 * locationId, the next one. Any other error is GHL's answer and is thrown.
 */
export const PLACEMENTS = {
  POST: ['body', 'query'],          // docs: body (createCustomObjectRecordDto)
  PUT: ['query', 'body', 'both'],   // docs: query
  GET: ['query', 'none'],
  DELETE: ['query', 'none']
};

export async function recordCall(install, method, url, properties, extra = null) {
  const loc = install.location_id;
  let lastErr = null;
  for (const where of PLACEMENTS[method]) {
    const cfg = { method, url, scopeOptional: true };
    if (where === 'query' || where === 'both') cfg.params = { locationId: loc };
    if (properties !== undefined) cfg.data = { ...((where === 'body' || where === 'both') ? { locationId: loc, properties } : { properties }), ...(extra || {}) };
    try {
      return (await ghlRequest(install, cfg)).data;
    } catch (err) {
      if (!refusalAboutLocationId(err)) throw err;
      lastErr = err;
      logger.warn({ method, url, where }, 'ops: GHL refused where locationId was put — trying the next placement');
    }
  }
  throw lastErr;
}

/** owner: [userId] or [] — GHL's record Owner — sent only when given. */
const ownerBody = (owner) => (Array.isArray(owner) ? { owner } : null);

export async function createRecord(install, objectKey, properties, { owner } = {}) {
  const data = await recordCall(install, 'POST', `/objects/${encodeURIComponent(objectKey)}/records`, properties, ownerBody(owner));
  const rec = shapeRecord(data);
  logger.notice({ objectKey, id: rec?.id }, 'ops: record created in GHL');
  return rec;
}

export async function updateRecord(install, objectKey, id, properties, { owner } = {}) {
  const data = await recordCall(install, 'PUT', `/objects/${encodeURIComponent(objectKey)}/records/${encodeURIComponent(id)}`, properties, ownerBody(owner));
  return shapeRecord(data);
}

export async function deleteRecord(install, objectKey, id) {
  await recordCall(install, 'DELETE', `/objects/${encodeURIComponent(objectKey)}/records/${encodeURIComponent(id)}`);
  logger.notice({ objectKey, id }, 'ops: record deleted in GHL');
  return true;
}

// ── Relations ────────────────────────────────────────────────────────

export async function relationsFor(install, recordId) {
  const out = [];
  for (let skip = 0; skip < 1000; skip += 100) {
    const { data } = await ghlRequest(install, {
      method: 'GET',
      url: `/associations/relations/${encodeURIComponent(recordId)}`,
      params: { locationId: install.location_id, skip, limit: 100 },
      scopeOptional: true
    });
    const rows = Array.isArray(data?.relations) ? data.relations : associationRows(data);
    out.push(...rows.map(shapeRelation).filter(Boolean));
    if (rows.length < 100) break;
  }
  return out;
}

export async function createRelation(install, associationId, firstRecordId, secondRecordId) {
  const { data } = await ghlRequest(install, {
    method: 'POST',
    url: '/associations/relations',
    data: { locationId: install.location_id, associationId, firstRecordId, secondRecordId },
    scopeOptional: true
  });
  const rel = shapeRelation({ associationId, firstRecordId, secondRecordId, ...(data?.relation || data || {}) });
  logger.notice({ associationId, firstRecordId, secondRecordId, id: rel?.id }, 'ops: relation created in GHL');
  return rel;
}

export async function deleteRelation(install, relationId) {
  await ghlRequest(install, {
    method: 'DELETE',
    url: `/associations/relations/${encodeURIComponent(relationId)}`,
    params: { locationId: install.location_id },
    scopeOptional: true
  });
  return true;
}

// ── Field options ────────────────────────────────────────────────────
//
//   GET /custom-fields/:id    locations/customFields.readonly
//   PUT /custom-fields/:id    locations/customFields.write
//
// Custom Fields V2 (Version v3). Sending `options` REPLACES the list, so the
// field's current options go back with the new one. Removing is not possible
// this way, and nothing here tries to.

const FIELDS_VERSION = { Version: 'v3' };

/** Adds `label` to a dropdown field's options → the field's options after. */
/**
 * A dropdown's options as the CRM holds them now — or null if they could
 * not be read. The cached schema can be hours old, and an option removed in
 * the CRM since was still "found" there, so the save sent a key the CRM
 * refused (Blakes, 9 Dec: Lead designer on a new remedial).
 */
export async function readFieldOptions(install, field) {
  if (!field?.id) return null;
  try {
    const { data } = await ghlRequest(install, { method: 'GET', url: `/custom-fields/${encodeURIComponent(field.id)}`, headers: FIELDS_VERSION, scopeOptional: true });
    const opts = (data?.field || data)?.options;
    return Array.isArray(opts) ? shapeOptions(opts) : null;
  } catch (err) {
    logger.debug({ err, fieldId: field.id }, 'ops: reading a field\'s options failed — using the cached ones');
    return null;
  }
}

export async function addFieldOption(install, locationId, field, label) {
  if (!field?.id) throw Object.assign(new Error(`${field?.name || 'That field'} has no id in the cached schema — run Sync now`), { status: 409 });
  let current = null;
  try {
    const { data } = await ghlRequest(install, { method: 'GET', url: `/custom-fields/${encodeURIComponent(field.id)}`, headers: FIELDS_VERSION, scopeOptional: true });
    current = data?.field || data;
  } catch (err) {
    logger.debug({ err, fieldId: field.id }, 'ops: reading the field before adding an option failed — using the cached options');
  }
  const existing = shapeOptions(current?.options || field.options || []);
  const options = [...existing.map((o) => ({ key: o.key, label: o.label })), { key: optionKey(label), label }];
  const { data } = await ghlRequest(install, {
    method: 'PUT',
    url: `/custom-fields/${encodeURIComponent(field.id)}`,
    headers: FIELDS_VERSION,
    data: { locationId, showInForms: current?.showInForms ?? false, options },
    // A refusal here means this app may not change fields — not that the
    // connection died. Without this, one refused option flagged the whole
    // sub-account for reconnection and every write after it failed with
    // "no working connection" (Blakes, 7 Dec).
    scopeOptional: true
  });
  const after = shapeOptions((data?.field || data)?.options);
  return after.length ? after : shapeOptions(options);
}

/** 'James@EverGreen.co.uk' → 'james_evergreen_co_uk' (GHL may set its own). */
export const optionKey = (label) => String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
