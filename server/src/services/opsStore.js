// opsStore.js — Deal Hub's copy of the Operations Hub records (migration 149).
//
// Every function takes a tenant-scoped client (withTenant), so RLS keeps one
// sub-account's records away from another's. GHL is the record; this is a
// copy, refreshed by opsSync.js and written through by the routes.

import { KINDS } from './opsSpec.js';

const norm = (s) => String(s ?? '').toLowerCase();

/** parent_type option value (key or label) → 'project' | 'remedial' | null. */
export function parentKindOf(raw, options = []) {
  if (raw == null || raw === '') return null;
  const opt = options.find((o) => o.key === raw) || null;
  const text = norm(`${raw} ${opt?.label || ''}`);
  if (text.includes('remedial')) return 'remedial';
  if (text.includes('project')) return 'project';
  return null;
}

const asText = (v) => (v == null ? null : (Array.isArray(v) ? v.join(', ') : String(v)).trim() || null);
const firstValue = (v) => (Array.isArray(v) ? v[0] : v);

/** A GHL record → an ops_records row. Pure. */
/** Where a record's Owner (GHL user ids) is kept in its props. */
export const OWNER_KEY = '__owner';

export function rowFromRecord(kind, rec, schema) {
  const spec = KINDS[kind];
  const p = rec.properties || {};
  const parentOptions = (schema?.fields || []).find((f) => f.key === 'parent_type')?.options || [];
  return {
    record_id: rec.id,
    kind,
    object_key: spec.objectKey,
    number: asText(p[spec.number]),
    stage: spec.stage ? asText(firstValue(p[spec.stage])) : null,
    parent_kind: spec.child ? parentKindOf(firstValue(p.parent_type), parentOptions) : null,
    parent_number: spec.child ? asText(p.parent_number) : null,
    // An order line's owner (kept in the Deal Hub only; GHL's record calls
    // refuse one) rides in props under a key no field can have.
    props: Array.isArray(rec.owner) ? { ...p, [OWNER_KEY]: rec.owner } : p,
    ghl_created_at: rec.createdAt || null,
    ghl_updated_at: rec.updatedAt || null
  };
}

export async function upsertRecord(client, locationId, kind, rec, schema) {
  const r = rowFromRecord(kind, rec, schema);
  const { rows: [row] } = await client.query(
    `INSERT INTO ops_records (location_id, record_id, kind, object_key, number, stage, parent_kind, parent_number,
                              props, ghl_created_at, ghl_updated_at, synced_at, deleted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now(), NULL)
     ON CONFLICT (location_id, record_id) DO UPDATE SET
       kind = EXCLUDED.kind, object_key = EXCLUDED.object_key, number = EXCLUDED.number,
       stage = EXCLUDED.stage, parent_kind = EXCLUDED.parent_kind, parent_number = EXCLUDED.parent_number,
       -- A copy that does not say who the owner is keeps the one we had.
       props = CASE WHEN EXCLUDED.props ? '__owner' OR NOT (ops_records.props ? '__owner') THEN EXCLUDED.props
                    ELSE EXCLUDED.props || jsonb_build_object('__owner', ops_records.props->'__owner') END,
       ghl_created_at = COALESCE(EXCLUDED.ghl_created_at, ops_records.ghl_created_at),
       ghl_updated_at = COALESCE(EXCLUDED.ghl_updated_at, ops_records.ghl_updated_at),
       synced_at = now(), deleted_at = NULL
     RETURNING *`,
    [locationId, r.record_id, r.kind, r.object_key, r.number, r.stage, r.parent_kind, r.parent_number,
      JSON.stringify(r.props), r.ghl_created_at, r.ghl_updated_at]
  );
  return row;
}

export async function markDeleted(client, locationId, recordId) {
  await client.query(
    'UPDATE ops_records SET deleted_at = now() WHERE location_id = $1 AND record_id = $2 AND deleted_at IS NULL',
    [locationId, recordId]
  );
  await client.query(
    'DELETE FROM ops_relations WHERE location_id = $1 AND (first_id = $2 OR second_id = $2)',
    [locationId, recordId]
  );
}

/** After a full sync of one kind: anything not seen since `since` is gone from GHL. */
export async function markUnseenDeleted(client, locationId, kind, since) {
  const { rowCount } = await client.query(
    `UPDATE ops_records SET deleted_at = now()
      WHERE location_id = $1 AND kind = $2 AND deleted_at IS NULL AND synced_at < $3`,
    [locationId, kind, since]
  );
  return rowCount;
}

export async function listRecords(client, locationId, kinds) {
  const { rows } = await client.query(
    `SELECT * FROM ops_records
      WHERE location_id = $1 AND kind = ANY($2) AND deleted_at IS NULL
      ORDER BY ghl_created_at DESC NULLS LAST, record_id`,
    [locationId, kinds]
  );
  return rows;
}

export async function getRow(client, locationId, recordId) {
  const { rows: [row] } = await client.query(
    'SELECT * FROM ops_records WHERE location_id = $1 AND record_id = $2 AND deleted_at IS NULL',
    [locationId, recordId]
  );
  return row || null;
}

export async function findByNumber(client, locationId, kind, number) {
  if (!number) return null;
  const { rows: [row] } = await client.query(
    `SELECT * FROM ops_records
      WHERE location_id = $1 AND kind = $2 AND lower(number) = lower($3) AND deleted_at IS NULL
      LIMIT 1`,
    [locationId, kind, number]
  );
  return row || null;
}

/** Children (tasks, notes, order lines, time) of one job, by its number. */
export async function childrenOf(client, locationId, parentKind, parentNumber, kinds) {
  if (!parentNumber) return [];
  const { rows } = await client.query(
    `SELECT * FROM ops_records
      WHERE location_id = $1 AND kind = ANY($2) AND deleted_at IS NULL
        AND lower(parent_number) = lower($3)
        AND (parent_kind IS NULL OR parent_kind = $4)
      ORDER BY ghl_created_at DESC NULLS LAST`,
    [locationId, kinds, parentNumber, parentKind]
  );
  return rows;
}

// ── Schema cache ─────────────────────────────────────────────────────

export async function saveSchema(client, locationId, objectKey, s) {
  await client.query(
    `INSERT INTO ops_schema (location_id, object_key, object_id, labels, fields, associations, refreshed_at)
     VALUES ($1,$2,$3,$4,$5,$6, now())
     ON CONFLICT (location_id, object_key) DO UPDATE SET
       object_id = EXCLUDED.object_id, labels = EXCLUDED.labels, fields = EXCLUDED.fields,
       associations = EXCLUDED.associations, refreshed_at = now()`,
    [locationId, objectKey, s.objectId || null, JSON.stringify(s.labels || {}),
      JSON.stringify(s.fields || []), JSON.stringify(s.associations || [])]
  );
}

/** { project: schema, remedial: schema, … } from the cache. */
export async function loadSchemaCache(client, locationId) {
  const { rows } = await client.query(
    'SELECT object_key, object_id, labels, fields, associations, refreshed_at FROM ops_schema WHERE location_id = $1',
    [locationId]
  );
  const out = {};
  for (const [kind, spec] of Object.entries(KINDS)) {
    const r = rows.find((x) => x.object_key === spec.objectKey);
    if (r) out[kind] = { objectKey: r.object_key, objectId: r.object_id, labels: r.labels, fields: r.fields, associations: r.associations, refreshedAt: r.refreshed_at };
  }
  return out;
}

// ── Relations ────────────────────────────────────────────────────────

/** Replace everything known about one record's relations with GHL's list. */
export async function replaceRelations(client, locationId, recordId, relations) {
  await client.query(
    'DELETE FROM ops_relations WHERE location_id = $1 AND (first_id = $2 OR second_id = $2)',
    [locationId, recordId]
  );
  for (const r of relations) await upsertRelation(client, locationId, r);
}

export async function upsertRelation(client, locationId, r) {
  await client.query(
    `INSERT INTO ops_relations (location_id, relation_id, association_id, first_id, second_id, first_key, second_key, synced_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now())
     ON CONFLICT (location_id, relation_id) DO UPDATE SET
       association_id = EXCLUDED.association_id, first_id = EXCLUDED.first_id, second_id = EXCLUDED.second_id,
       first_key = COALESCE(EXCLUDED.first_key, ops_relations.first_key),
       second_key = COALESCE(EXCLUDED.second_key, ops_relations.second_key), synced_at = now()`,
    [locationId, r.id, r.associationId || '', r.firstId, r.secondId, r.firstKey || null, r.secondKey || null]
  );
}

export async function deleteRelationRow(client, locationId, relationId) {
  await client.query('DELETE FROM ops_relations WHERE location_id = $1 AND relation_id = $2', [locationId, relationId]);
}

/** Every relation touching these records. */
export async function relationsOf(client, locationId, recordIds) {
  if (!recordIds.length) return [];
  const { rows } = await client.query(
    `SELECT * FROM ops_relations
      WHERE location_id = $1 AND (first_id = ANY($2) OR second_id = ANY($2))`,
    [locationId, recordIds]
  );
  return rows;
}
