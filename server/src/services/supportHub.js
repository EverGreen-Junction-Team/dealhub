// supportHub.js — Support Hub (migration 153), James's mapping v6.
//
// One service behind two doors: the Support Hub tab (a person, signed in to
// the dashboard) and the EGJ MCP (a person's Claude, through our internal
// key). Both arrive here with an ACTOR — who is signed in — and everything
// the mapping says must never be left to Claude happens here:
//
//   - Created by is the actor, stamped on the row. Callers can't set it.
//   - IDs come from support_counters, bumped and read in one statement, so
//     two Claudes can't both create REQ7.
//   - Every change to a step, a system's status or its people leaves an
//     Action post ("Hugh set to Done"), and touches Updated date on the
//     record and its parents.
//   - Posts are never edited. There is no route that changes one.
//   - Tutorials are created and changed by Evergreen Junction only.
//
// Requests store no status: requestStatus() works it out from the steps, and
// for a request with none, from whether it was marked complete (migration 157).

import { withTenant } from '../db.js';
import { parseAttachmentInput, attachToPost, loadAttachments, attachmentOut, FileError } from './supportFiles.js';

export const SIDE_EJ = 'ej';
export const SIDE_CLIENT = 'client';
export const EJ_NAME = 'Evergreen Junction';

export const SYSTEM_TYPES = ['Dashboard', 'Scheduled task', 'Guide', 'General'];
export const SYSTEM_STATUSES = ['Live', 'Working to fix it', 'Not working'];
export const REQUEST_TYPES = ['Issue', 'Change'];
export const STEP_SIDES = ['Evergreen Junction', 'Client'];
export const STEP_STATUSES = ['Not started', 'In progress', 'Done'];
export const TUTORIAL_SCOPES = ['Shared', 'Personalised'];
export const TUTORIAL_SECTIONS = [
  'Communications', 'Projects', 'Remedials', 'Sales hub', 'MCP connector', 'Claude artifacts'
];
export const WRITTEN_BY = ['Claude', 'By hand'];

// Tutorials draw from one counter for every client (migration 153).
export const SHARED_SCOPE = '__shared__';

const LIMITS = { title: 200, text: 20000, link: 2000 };

export class SupportError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || 'support_error';
  }
}
const bad = (message, code = 'invalid') => new SupportError(400, message, code);
const missing = (message) => new SupportError(404, message, 'not_found');
const forbidden = (message) => new SupportError(403, message, 'forbidden');

// ── Pure helpers (exported for the tests) ──────────────────────────────

export function formatId(prefix, num) {
  return `${prefix}${num}`;
}

/** 'SYS12' → { prefix: 'SYS', num: 12 }, or null. Case-insensitive, trims. */
export function parseId(value, prefix) {
  const m = /^([A-Za-z]+)(\d+)$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const p = m[1].toUpperCase();
  if (prefix && p !== prefix) return null;
  return { prefix: p, num: Number(m[2]), id: `${p}${Number(m[2])}` };
}

/** The canonical id ('req7' → 'REQ7'), or a 400 naming the field. */
export function requireId(value, prefix, field) {
  const parsed = parseId(value, prefix);
  if (!parsed) throw bad(`${field} must look like ${prefix}1.`);
  return parsed.id;
}

/**
 * A request is Active while any step is not Done; Completed when every step
 * is. One with no steps is Completed once someone marked it complete.
 */
export function requestStatus(steps, completedAt = null) {
  const list = Array.isArray(steps) ? steps : [];
  if (!list.length) return completedAt ? 'Completed' : 'Active';
  return list.every((s) => s.status === 'Done') ? 'Completed' : 'Active';
}

/**
 * Pure: may this person mark the request complete, given its open steps?
 * Evergreen Junction always. A client only when every open step is their
 * own, as they could set each one to Done themselves. Null = yes; otherwise
 * what to tell them.
 */
export function completeRefusal(actor, openSteps, names = new Map()) {
  if (actor.side === SIDE_EJ) return null;
  const others = openSteps.filter((s) => s.side === 'Evergreen Junction' || s.person_id !== actor.id);
  if (!others.length) return null;
  const whose = [...new Set(others.map((s) => (s.side === 'Evergreen Junction' ? EJ_NAME : names.get(s.person_id) || 'someone else')))];
  return `This request still has steps open for ${whose.join(' and ')}. They can set their steps to Done, or Evergreen Junction can mark the whole request complete.`;
}

/** Agency users are Evergreen Junction; everyone else is the client. */
export function sideOf(userType) {
  return String(userType || '').toLowerCase() === 'agency' ? SIDE_EJ : SIDE_CLIENT;
}

/** The one-line Action written when a step's status changes. */
export function stepActionText(step, personName, status) {
  const who = step.side === 'Evergreen Junction' ? EJ_NAME : (personName || 'Someone');
  return `${who} set to ${status}`;
}

/** Trimmed text, or a 400. `required` false lets it be blank (→ null). */
export function cleanText(value, field, { required = true, max = LIMITS.text } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) throw bad(`${field} is required.`);
    return null;
  }
  if (typeof value !== 'string') throw bad(`${field} must be text.`);
  const v = value.trim();
  if (v.length > max) throw bad(`${field} is too long (${v.length} characters; the limit is ${max}).`);
  return v;
}

export function cleanLink(value, field, { required = false } = {}) {
  const v = cleanText(value, field, { required, max: LIMITS.link });
  if (v === null) return null;
  let url;
  try { url = new URL(v); } catch { throw bad(`${field} must be a full web address starting with https://`); }
  if (!['https:', 'http:'].includes(url.protocol)) throw bad(`${field} must start with https://`);
  return url.toString();
}

export function oneOf(value, allowed, field, { required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${field} is required: one of ${allowed.join(', ')}.`);
    return null;
  }
  const hit = allowed.find((a) => a.toLowerCase() === String(value).trim().toLowerCase());
  if (!hit) throw bad(`${field} must be one of: ${allowed.join(', ')}.`);
  return hit;
}

/** A list of TUT ids, de-duplicated and canonical. */
export function tutorialIds(value, field = 'linkedTutorials') {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : String(value).split(/[\s,]+/);
  const out = [];
  for (const v of list) {
    if (v === '' || v === null || v === undefined) continue;
    const id = requireId(v, 'TUT', field);
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

// ── Actor ───────────────────────────────────────────────────────────────

/**
 * Who is signed in, from our users table (synced from GHL). `hints` are what
 * the EGJ MCP knows about its user, used only when we have no row yet — an
 * agency user is not always synced into every sub-account.
 */
export async function resolveActor(locationId, userId, { via = 'By hand', hints = {} } = {}) {
  if (!userId) throw new SupportError(401, 'No signed-in user.', 'no_user');
  const row = await withTenant(locationId, async (client) => {
    const { rows: [r] } = await client.query(
      `SELECT user_id, name, email, user_type FROM users
        WHERE location_id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [locationId, userId]
    );
    return r || null;
  });
  const name = row?.name || hints.name || hints.email || userId;
  return {
    id: userId,
    name,
    email: row?.email || hints.email || null,
    side: sideOf(row?.user_type || hints.type),
    via: oneOf(via, WRITTEN_BY, 'written by')
  };
}

// ── Internals ──────────────────────────────────────────────────────────

/** The next number for a prefix, handed out once. */
export async function nextNum(client, scope, prefix) {
  const { rows: [r] } = await client.query(
    `INSERT INTO support_counters (scope, prefix, last) VALUES ($1, $2, 1)
     ON CONFLICT (scope, prefix) DO UPDATE SET last = support_counters.last + 1
     RETURNING last`,
    [scope, prefix]
  );
  return r.last;
}

const ACTOR_COLS = 'created_by_id, created_by_name, created_by_email, created_by_side';
const actorVals = (a) => [a.id, a.name, a.email, a.side];

/** SYS0 General, made the first time an account touches Support Hub. */
export async function ensureGeneral(client, locationId) {
  await client.query(
    `INSERT INTO support_systems (location_id, record_id, num, title, system_type, status,
                                  what_it_does, goal, people)
     VALUES ($1, 'SYS0', 0, 'General', 'General', 'Live',
             'For requests that fit no other system.', NULL, '{}')
     ON CONFLICT (location_id, record_id) DO NOTHING`,
    [locationId]
  );
}

async function loadPeople(client, locationId) {
  const { rows } = await client.query(
    `SELECT user_id AS id, COALESCE(NULLIF(name, ''), email, user_id) AS name, email, user_type
       FROM users
      WHERE location_id = $1 AND deleted_at IS NULL AND COALESCE(active, true)
      ORDER BY lower(COALESCE(NULLIF(name, ''), email, user_id))`,
    [locationId]
  );
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, side: sideOf(r.user_type) }));
}

async function requirePerson(client, locationId, personId, field) {
  const id = cleanText(personId, field, { max: 64 });
  const { rows: [r] } = await client.query(
    `SELECT user_id, COALESCE(NULLIF(name, ''), email, user_id) AS name FROM users
      WHERE location_id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [locationId, id]
  );
  if (!r) throw bad(`${field} "${id}" is not a user in this account. Use the people list for their id.`);
  return { id: r.user_id, name: r.name };
}

// Shared tutorials, and this account's own. Filtered here as well as by RLS.
const TUT_VISIBLE = '(location_id IS NULL OR location_id = $1)';

async function requireTutorials(client, locationId, ids) {
  if (!ids.length) return ids;
  const { rows } = await client.query(
    `SELECT record_id FROM support_tutorials WHERE ${TUT_VISIBLE} AND record_id = ANY($2)`, [locationId, ids]);
  const found = new Set(rows.map((r) => r.record_id));
  const gone = ids.filter((i) => !found.has(i));
  if (gone.length) throw bad(`No tutorial ${gone.join(', ')} in this account.`);
  return ids;
}

async function loadSystem(client, locationId, systemId) {
  const { rows: [r] } = await client.query(
    'SELECT * FROM support_systems WHERE location_id = $1 AND record_id = $2',
    [locationId, systemId]
  );
  if (!r) throw missing(`No system ${systemId} in this account.`);
  return r;
}

async function loadRequest(client, locationId, requestId) {
  const { rows: [r] } = await client.query(
    'SELECT * FROM support_requests WHERE location_id = $1 AND record_id = $2',
    [locationId, requestId]
  );
  if (!r) throw missing(`No request ${requestId} in this account.`);
  return r;
}

async function insertPost(client, locationId, actor, { systemId, requestId, type, title, description }) {
  const num = await nextNum(client, locationId, 'POST');
  const id = formatId('POST', num);
  const { rows: [r] } = await client.query(
    `INSERT INTO support_posts (location_id, record_id, num, system_id, request_id, post_type,
                                written_by, title, description, ${ACTOR_COLS})
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING *`,
    [locationId, id, num, systemId, requestId || null, type,
      type === 'Post' ? actor.via : null, title, description, ...actorVals(actor)]
  );
  return r;
}

async function insertStep(client, locationId, actor, { systemId, requestId, side, person, title, description }) {
  const num = await nextNum(client, locationId, 'STEP');
  const id = formatId('STEP', num);
  const { rows: [r] } = await client.query(
    `INSERT INTO support_steps (location_id, record_id, num, system_id, request_id, side, person_id,
                                title, description, ${ACTOR_COLS})
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING *`,
    [locationId, id, num, systemId, requestId, side, person?.id || null, title, description,
      ...actorVals(actor)]
  );
  return r;
}

async function touch(client, locationId, { systemId, requestId }) {
  if (requestId) {
    await client.query(
      'UPDATE support_requests SET updated_at = now() WHERE location_id = $1 AND record_id = $2',
      [locationId, requestId]
    );
  }
  if (systemId) {
    await client.query(
      'UPDATE support_systems SET updated_at = now() WHERE location_id = $1 AND record_id = $2',
      [locationId, systemId]
    );
  }
}

/** Validate one step from a caller. Returns { side, person, title, description }. */
async function stepInput(client, locationId, input, i) {
  const field = (f) => (i === undefined ? f : `steps[${i}].${f}`);
  const side = oneOf(input?.side, STEP_SIDES, field('side'));
  const person = side === 'Client'
    ? await requirePerson(client, locationId, input?.personId, field('personId'))
    : null;
  if (side !== 'Client' && input?.personId) throw bad(`${field('personId')} is only for Client steps.`);
  const description = cleanText(input?.description, field('description'));
  const title = cleanText(input?.title, field('title'), { required: false, max: LIMITS.title })
    || description.slice(0, 80);
  return { side, person, title, description };
}

// ── Shapes sent back ────────────────────────────────────────────────────

const iso = (d) => (d instanceof Date ? d.toISOString() : d || null);
const by = (r) => (r.created_by_id
  ? { id: r.created_by_id, name: r.created_by_name, email: r.created_by_email, side: r.created_by_side }
  : null);

function systemOut(r) {
  return {
    id: r.record_id,
    type: 'System',
    title: r.title,
    systemType: r.system_type,
    status: r.status,
    whatItDoes: r.what_it_does,
    goal: r.goal,
    people: r.people || [],
    instructionsLink: r.instructions_link,
    linkedTutorials: r.linked_tutorials || [],
    createdBy: by(r),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at)
  };
}

function stepOut(r, names) {
  return {
    id: r.record_id,
    type: 'Step',
    systemId: r.system_id,
    requestId: r.request_id,
    side: r.side,
    personId: r.person_id,
    personName: r.side === 'Client' ? (names?.get(r.person_id) || r.person_id) : EJ_NAME,
    title: r.title,
    description: r.description,
    status: r.status,
    createdBy: by(r),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at)
  };
}

function postOut(r, attachments = []) {
  return {
    id: r.record_id,
    type: r.post_type === 'Action' ? 'Action' : 'Post',
    systemId: r.system_id,
    requestId: r.request_id,
    writtenBy: r.written_by,
    title: r.title,
    description: r.description,
    attachments: attachments.map(attachmentOut),
    createdBy: by(r),
    createdAt: iso(r.created_at)
  };
}

/** The checked attachments of a post or request, as a SupportError when they are wrong. */
function attachmentInput(input) {
  try {
    return parseAttachmentInput(input);
  } catch (err) {
    if (err instanceof FileError) throw bad(err.message);
    throw err;
  }
}

/** attachToPost, with its refusals as SupportErrors. */
async function attach(client, locationId, actor, postId, att) {
  try {
    return await attachToPost(client, locationId, actor, postId, att);
  } catch (err) {
    if (err instanceof FileError) throw bad(err.message);
    throw err;
  }
}

function requestOut(r, steps, extra = {}) {
  return {
    id: r.record_id,
    type: 'Request',
    systemId: r.system_id,
    title: r.title,
    requestType: r.request_type,
    status: requestStatus(steps, r.completed_at),
    completedAt: iso(r.completed_at),
    linkedTutorials: r.linked_tutorials || [],
    createdBy: by(r),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    ...extra
  };
}

function tutorialOut(r) {
  return {
    id: r.record_id,
    type: 'Tutorial',
    scope: r.location_id ? 'Personalised' : 'Shared',
    section: r.section,
    title: r.title,
    description: r.description,
    link: r.link,
    createdBy: by(r),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at)
  };
}

const byNum = (a, b) => b.num - a.num;

// ── Reads ──────────────────────────────────────────────────────────────

/** Everything the tab's lists need, for one account. */
export async function getState(locationId, actor) {
  return withTenant(locationId, async (client) => {
    await ensureGeneral(client, locationId);
    const people = await loadPeople(client, locationId);
    const names = new Map(people.map((p) => [p.id, p.name]));
    const { rows: systems } = await client.query(
      'SELECT * FROM support_systems WHERE location_id = $1 ORDER BY num DESC', [locationId]);
    const { rows: requests } = await client.query(
      'SELECT * FROM support_requests WHERE location_id = $1 ORDER BY num DESC', [locationId]);
    const { rows: steps } = await client.query(
      'SELECT * FROM support_steps WHERE location_id = $1 ORDER BY num', [locationId]);
    const { rows: postCounts } = await client.query(
      `SELECT request_id, count(*)::int AS n, max(created_at) AS last,
              (array_agg(written_by ORDER BY num) FILTER (WHERE post_type = 'Post'))[1] AS first_via
         FROM support_posts WHERE location_id = $1 AND request_id IS NOT NULL
        GROUP BY request_id`, [locationId]);
    const { rows: tutorials } = await client.query(
      `SELECT * FROM support_tutorials WHERE ${TUT_VISIBLE} ORDER BY section, num`, [locationId]);

    const stepsByReq = new Map();
    for (const s of steps) {
      if (!stepsByReq.has(s.request_id)) stepsByReq.set(s.request_id, []);
      stepsByReq.get(s.request_id).push(stepOut(s, names));
    }
    const posts = new Map(postCounts.map((p) => [p.request_id, p]));
    const reqs = requests.map((r) => {
      const st = stepsByReq.get(r.record_id) || [];
      const p = posts.get(r.record_id);
      return requestOut(r, st, {
        steps: st,
        postCount: p?.n || 0,
        // How the request was raised: its first post, by a Claude or by hand.
        raisedVia: p?.first_via || null,
        lastActivity: iso(p?.last && p.last > r.updated_at ? p.last : r.updated_at)
      });
    });
    const sysOut = systems.map((s) => {
      const mine = reqs.filter((q) => q.systemId === s.record_id);
      return {
        ...systemOut(s),
        peopleNames: (s.people || []).map((id) => names.get(id) || id),
        activeRequests: mine.filter((q) => q.status === 'Active').length,
        completedRequests: mine.filter((q) => q.status === 'Completed').length
      };
    });
    return {
      me: actor ? { id: actor.id, name: actor.name, email: actor.email, side: actor.side } : null,
      people,
      systems: sysOut,
      requests: reqs,
      tutorials: tutorials.map(tutorialOut),
      options: {
        systemTypes: SYSTEM_TYPES, systemStatuses: SYSTEM_STATUSES, requestTypes: REQUEST_TYPES,
        stepSides: STEP_SIDES, stepStatuses: STEP_STATUSES, tutorialSections: TUTORIAL_SECTIONS,
        tutorialScopes: TUTORIAL_SCOPES
      }
    };
  });
}

export async function getSystem(locationId, systemIdRaw) {
  const systemId = requireId(systemIdRaw, 'SYS', 'systemId');
  return withTenant(locationId, async (client) => {
    await ensureGeneral(client, locationId);
    const sys = await loadSystem(client, locationId, systemId);
    const people = await loadPeople(client, locationId);
    const names = new Map(people.map((p) => [p.id, p.name]));
    const { rows: requests } = await client.query(
      'SELECT * FROM support_requests WHERE location_id = $1 AND system_id = $2 ORDER BY num DESC',
      [locationId, systemId]);
    const { rows: steps } = await client.query(
      'SELECT * FROM support_steps WHERE location_id = $1 AND system_id = $2 ORDER BY num',
      [locationId, systemId]);
    const { rows: log } = await client.query(
      `SELECT * FROM support_posts WHERE location_id = $1 AND system_id = $2
        ORDER BY created_at DESC, num DESC LIMIT 200`, [locationId, systemId]);
    const { rows: tuts } = await client.query(
      `SELECT * FROM support_tutorials WHERE ${TUT_VISIBLE} AND record_id = ANY($2)`,
      [locationId, sys.linked_tutorials || []]);
    return {
      system: {
        ...systemOut(sys),
        peopleNames: (sys.people || []).map((id) => names.get(id) || id)
      },
      requests: requests.map((r) => {
        const st = steps.filter((s) => s.request_id === r.record_id).map((s) => stepOut(s, names));
        return requestOut(r, st, { steps: st });
      }),
      changeLog: log.map((p) => postOut(p)),
      tutorials: tuts.sort(byNum).map(tutorialOut),
      people
    };
  });
}

export async function getRequest(locationId, requestIdRaw) {
  const requestId = requireId(requestIdRaw, 'REQ', 'requestId');
  return withTenant(locationId, async (client) => {
    const req = await loadRequest(client, locationId, requestId);
    const sys = await loadSystem(client, locationId, req.system_id);
    const people = await loadPeople(client, locationId);
    const names = new Map(people.map((p) => [p.id, p.name]));
    const { rows: posts } = await client.query(
      `SELECT * FROM support_posts WHERE location_id = $1 AND request_id = $2
        ORDER BY created_at, num`, [locationId, requestId]);
    const { rows: steps } = await client.query(
      'SELECT * FROM support_steps WHERE location_id = $1 AND request_id = $2 ORDER BY num',
      [locationId, requestId]);
    const { rows: tuts } = await client.query(
      `SELECT * FROM support_tutorials WHERE ${TUT_VISIBLE} AND record_id = ANY($2)`,
      [locationId, req.linked_tutorials || []]);
    const st = steps.map((s) => stepOut(s, names));
    const first = posts.find((p) => p.post_type === 'Post');
    const atts = await loadAttachments(client, locationId, posts.map((p) => p.record_id));
    return {
      request: requestOut(req, st, { raisedVia: first?.written_by || null }),
      system: systemOut(sys),
      posts: posts.map((p) => postOut(p, atts.get(p.record_id))),
      steps: st,
      tutorials: tuts.sort(byNum).map(tutorialOut),
      people
    };
  });
}

/** Steps waiting on this person: theirs, and Evergreen Junction's for an EJ user. */
export async function myOpenSteps(locationId, actor) {
  return withTenant(locationId, async (client) => {
    const people = await loadPeople(client, locationId);
    const names = new Map(people.map((p) => [p.id, p.name]));
    const { rows } = await client.query(
      `SELECT s.*, q.title AS request_title, y.title AS system_title
         FROM support_steps s
         JOIN support_requests q ON q.location_id = s.location_id AND q.record_id = s.request_id
         JOIN support_systems  y ON y.location_id = s.location_id AND y.record_id = s.system_id
        WHERE s.location_id = $1 AND s.status <> 'Done'
          AND (s.person_id = $2 OR ($3 AND s.side = 'Evergreen Junction'))
        ORDER BY s.num`,
      [locationId, actor.id, actor.side === SIDE_EJ]
    );
    return {
      me: { id: actor.id, name: actor.name, side: actor.side },
      steps: rows.map((r) => ({ ...stepOut(r, names), requestTitle: r.request_title, systemTitle: r.system_title }))
    };
  });
}

/** Tutorials whose title or description match, for Claude to point someone to one. */
export async function findTutorials(locationId, { query, section } = {}) {
  const q = cleanText(query, 'query', { required: false, max: 200 });
  const sec = oneOf(section, TUTORIAL_SECTIONS, 'section', { required: false });
  return withTenant(locationId, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM support_tutorials
        WHERE ${TUT_VISIBLE}
          AND ($2::text IS NULL OR title ILIKE '%' || $2 || '%' OR description ILIKE '%' || $2 || '%')
          AND ($3::text IS NULL OR section = $3)
        ORDER BY section, num`,
      [locationId, q, sec]
    );
    // Whole words too: "gmail connect" should find "Connect your Gmail inbox".
    let list = rows;
    if (q && !rows.length) {
      const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
      const { rows: all } = await client.query(
        `SELECT * FROM support_tutorials WHERE ${TUT_VISIBLE} AND ($2::text IS NULL OR section = $2)
          ORDER BY section, num`, [locationId, sec]);
      list = all.filter((t) => words.every((w) => `${t.title} ${t.description}`.toLowerCase().includes(w)));
    }
    return { tutorials: list.map(tutorialOut) };
  });
}

// ── Writes ─────────────────────────────────────────────────────────────

export async function createSystem(locationId, actor, input = {}) {
  const title = cleanText(input.title, 'title', { max: LIMITS.title });
  const systemType = oneOf(input.systemType, SYSTEM_TYPES, 'systemType');
  const status = oneOf(input.status, SYSTEM_STATUSES, 'status', { required: false }) || 'Live';
  const what = cleanText(input.whatItDoes, 'whatItDoes');
  const goal = cleanText(input.goal, 'goal');
  const link = cleanLink(input.instructionsLink, 'instructionsLink');
  const tuts = tutorialIds(input.linkedTutorials);
  return withTenant(locationId, async (client) => {
    await ensureGeneral(client, locationId);
    const people = [];
    for (const p of Array.isArray(input.people) ? input.people : []) {
      const person = await requirePerson(client, locationId, p, 'people');
      if (!people.includes(person.id)) people.push(person.id);
    }
    await requireTutorials(client, locationId, tuts);
    const num = await nextNum(client, locationId, 'SYS');
    const id = formatId('SYS', num);
    const { rows: [r] } = await client.query(
      `INSERT INTO support_systems (location_id, record_id, num, title, system_type, status,
                                    what_it_does, goal, people, instructions_link, linked_tutorials,
                                    ${ACTOR_COLS})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [locationId, id, num, title, systemType, status, what, goal, people, link, tuts, ...actorVals(actor)]
    );
    // The design's change log opens every system with this line.
    await insertPost(client, locationId, actor, {
      systemId: id, requestId: null, type: 'Action', title: 'System created', description: 'Business system created'
    });
    return { system: systemOut(r) };
  });
}

export async function updateSystem(locationId, actor, systemIdRaw, patch = {}) {
  const systemId = requireId(systemIdRaw, 'SYS', 'systemId');
  return withTenant(locationId, async (client) => {
    const before = await loadSystem(client, locationId, systemId);
    const sets = [];
    const vals = [locationId, systemId];
    const actions = [];
    const set = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };

    if (patch.title !== undefined) set('title', cleanText(patch.title, 'title', { max: LIMITS.title }));
    if (patch.systemType !== undefined) set('system_type', oneOf(patch.systemType, SYSTEM_TYPES, 'systemType'));
    if (patch.whatItDoes !== undefined) set('what_it_does', cleanText(patch.whatItDoes, 'whatItDoes'));
    if (patch.goal !== undefined) set('goal', cleanText(patch.goal, 'goal'));
    if (patch.instructionsLink !== undefined) set('instructions_link', cleanLink(patch.instructionsLink, 'instructionsLink'));
    if (patch.status !== undefined) {
      const status = oneOf(patch.status, SYSTEM_STATUSES, 'status');
      if (status !== before.status) {
        set('status', status);
        actions.push(`Status set to ${status}`);
      }
    }
    if (patch.linkedTutorials !== undefined) {
      const tuts = await requireTutorials(client, locationId, tutorialIds(patch.linkedTutorials));
      set('linked_tutorials', tuts);
      const added = tuts.filter((t) => !(before.linked_tutorials || []).includes(t));
      if (added.length) actions.push(`Tutorial ${added.join(', ')} linked`);
    }
    // people: the whole list, or addPeople / removePeople for one change.
    if (patch.people !== undefined || patch.addPeople !== undefined || patch.removePeople !== undefined) {
      let people = patch.people !== undefined
        ? [] : [...(before.people || [])];
      const adds = patch.people !== undefined ? patch.people : patch.addPeople;
      for (const p of Array.isArray(adds) ? adds : []) {
        const person = await requirePerson(client, locationId, p, 'people');
        if (!people.includes(person.id)) people.push(person.id);
      }
      const drop = new Set(Array.isArray(patch.removePeople) ? patch.removePeople.map(String) : []);
      people = people.filter((p) => !drop.has(p));
      const names = new Map((await loadPeople(client, locationId)).map((p) => [p.id, p.name]));
      for (const p of people) if (!(before.people || []).includes(p)) actions.push(`${names.get(p) || p} added to People`);
      for (const p of before.people || []) if (!people.includes(p)) actions.push(`${names.get(p) || p} removed from People`);
      set('people', people);
    }
    if (!sets.length) throw bad('Nothing to change: pass at least one field.');
    const { rows: [r] } = await client.query(
      `UPDATE support_systems SET ${sets.join(', ')}, updated_at = now()
        WHERE location_id = $1 AND record_id = $2 RETURNING *`, vals);
    for (const text of actions) {
      await insertPost(client, locationId, actor, {
        systemId, requestId: null, type: 'Action', title: 'System changed', description: text
      });
    }
    return { system: systemOut(r), actions };
  });
}

/**
 * A request, its first post (the description) and its steps, in one go —
 * what a Claude does when something went wrong.
 */
export async function createRequest(locationId, actor, input = {}) {
  const systemId = requireId(input.systemId ?? 'SYS0', 'SYS', 'systemId');
  const title = cleanText(input.title, 'title', { max: LIMITS.title });
  const requestType = oneOf(input.requestType, REQUEST_TYPES, 'requestType');
  const description = cleanText(input.description, 'description');
  const att = attachmentInput(input);
  const postTitle = cleanText(input.postTitle, 'postTitle', { required: false, max: LIMITS.title })
    || (requestType === 'Issue' ? 'What went wrong' : 'What needs changing');
  const tuts = tutorialIds(input.linkedTutorials);
  const stepsIn = input.steps === undefined ? [] : input.steps;
  if (!Array.isArray(stepsIn)) throw bad('steps must be a list.');
  return withTenant(locationId, async (client) => {
    await ensureGeneral(client, locationId);
    await loadSystem(client, locationId, systemId);
    await requireTutorials(client, locationId, tuts);
    const steps = [];
    for (let i = 0; i < stepsIn.length; i++) steps.push(await stepInput(client, locationId, stepsIn[i], i));

    const num = await nextNum(client, locationId, 'REQ');
    const id = formatId('REQ', num);
    const { rows: [r] } = await client.query(
      `INSERT INTO support_requests (location_id, record_id, num, system_id, title, request_type,
                                     linked_tutorials, ${ACTOR_COLS})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [locationId, id, num, systemId, title, requestType, tuts, ...actorVals(actor)]
    );
    const post = await insertPost(client, locationId, actor, {
      systemId, requestId: id, type: 'Post', title: postTitle, description
    });
    const postAtts = await attach(client, locationId, actor, post.record_id, att);
    const made = [];
    for (const s of steps) {
      made.push(await insertStep(client, locationId, actor, { systemId, requestId: id, ...s }));
    }
    await touch(client, locationId, { systemId });
    const names = new Map(steps.filter((s) => s.person).map((s) => [s.person.id, s.person.name]));
    const st = made.map((s) => stepOut(s, names));
    return { request: requestOut(r, st), post: postOut(post, postAtts), steps: st };
  });
}

export async function updateRequest(locationId, actor, requestIdRaw, patch = {}) {
  const requestId = requireId(requestIdRaw, 'REQ', 'requestId');
  return withTenant(locationId, async (client) => {
    const before = await loadRequest(client, locationId, requestId);
    const sets = [];
    const vals = [locationId, requestId];
    const actions = [];
    const set = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
    if (patch.title !== undefined) set('title', cleanText(patch.title, 'title', { max: LIMITS.title }));
    if (patch.linkedTutorials !== undefined) {
      const tuts = await requireTutorials(client, locationId, tutorialIds(patch.linkedTutorials));
      set('linked_tutorials', tuts);
      const added = tuts.filter((t) => !(before.linked_tutorials || []).includes(t));
      if (added.length) actions.push(`Tutorial ${added.join(', ')} linked`);
    }
    if (!sets.length) throw bad('Nothing to change: pass title or linkedTutorials.');
    const { rows: [r] } = await client.query(
      `UPDATE support_requests SET ${sets.join(', ')}, updated_at = now()
        WHERE location_id = $1 AND record_id = $2 RETURNING *`, vals);
    for (const text of actions) {
      await insertPost(client, locationId, actor, {
        systemId: r.system_id, requestId, type: 'Action', title: 'Request changed', description: text
      });
    }
    await touch(client, locationId, { systemId: r.system_id });
    const { rows: steps } = await client.query(
      'SELECT status FROM support_steps WHERE location_id = $1 AND request_id = $2', [locationId, requestId]);
    return { request: requestOut(r, steps), actions };
  });
}

/** A reply on a request's notice board. Posts are never edited afterwards. */
export async function addPost(locationId, actor, requestIdRaw, input = {}) {
  const requestId = requireId(requestIdRaw, 'REQ', 'requestId');
  const att = attachmentInput(input);
  // A screen recording can say it all: with something attached, the words may be left out.
  const hasAtt = att.attachments.length + att.links.length > 0;
  const description = cleanText(input.description, 'description', { required: !hasAtt }) || '';
  const title = cleanText(input.title, 'title', { required: false, max: LIMITS.title }) || 'Reply';
  return withTenant(locationId, async (client) => {
    const req = await loadRequest(client, locationId, requestId);
    const post = await insertPost(client, locationId, actor, {
      systemId: req.system_id, requestId, type: 'Post', title, description
    });
    const atts = await attach(client, locationId, actor, post.record_id, att);
    await touch(client, locationId, { systemId: req.system_id, requestId });
    return { post: postOut(post, atts) };
  });
}

/** One more next step on a request. */
export async function addStep(locationId, actor, requestIdRaw, input = {}) {
  const requestId = requireId(requestIdRaw, 'REQ', 'requestId');
  return withTenant(locationId, async (client) => {
    const req = await loadRequest(client, locationId, requestId);
    const s = await stepInput(client, locationId, input);
    const step = await insertStep(client, locationId, actor, { systemId: req.system_id, requestId, ...s });
    const who = s.person ? s.person.name : EJ_NAME;
    await insertPost(client, locationId, actor, {
      systemId: req.system_id, requestId, type: 'Action', title: 'Step added',
      description: `Next step for ${who}: ${s.title}`
    });
    await touch(client, locationId, { systemId: req.system_id, requestId });
    const names = new Map(s.person ? [[s.person.id, s.person.name]] : []);
    return { step: stepOut(step, names) };
  });
}

/**
 * Change a step's status (and optionally its description). Whoever owns the
 * step sets it: a client user their own steps, Evergreen Junction any step.
 */
export async function updateStep(locationId, actor, stepIdRaw, patch = {}) {
  const stepId = requireId(stepIdRaw, 'STEP', 'stepId');
  const status = oneOf(patch.status, STEP_STATUSES, 'status', { required: false });
  const description = patch.description === undefined ? undefined : cleanText(patch.description, 'description');
  if (!status && description === undefined) throw bad('Nothing to change: pass status or description.');
  return withTenant(locationId, async (client) => {
    const { rows: [before] } = await client.query(
      'SELECT * FROM support_steps WHERE location_id = $1 AND record_id = $2', [locationId, stepId]);
    if (!before) throw missing(`No step ${stepId} in this account.`);
    if (actor.side !== SIDE_EJ) {
      if (before.side === 'Evergreen Junction') {
        throw forbidden(`${stepId} is Evergreen Junction's step, so only Evergreen Junction can change it.`);
      }
      if (before.person_id !== actor.id) {
        throw forbidden(`${stepId} belongs to someone else. Only they, or Evergreen Junction, can change it.`);
      }
    }
    const { rows: [r] } = await client.query(
      `UPDATE support_steps
          SET status = COALESCE($3, status),
              description = COALESCE($4, description),
              updated_at = now()
        WHERE location_id = $1 AND record_id = $2 RETURNING *`,
      [locationId, stepId, status, description ?? null]);
    const people = await loadPeople(client, locationId);
    const names = new Map(people.map((p) => [p.id, p.name]));
    let action = null;
    if (status && status !== before.status) {
      action = stepActionText(before, names.get(before.person_id), status);
      await insertPost(client, locationId, actor, {
        systemId: r.system_id, requestId: r.request_id, type: 'Action', title: 'Step changed', description: action
      });
    }
    await touch(client, locationId, { systemId: r.system_id, requestId: r.request_id });
    const { rows: all } = await client.query(
      'SELECT status FROM support_steps WHERE location_id = $1 AND request_id = $2',
      [locationId, r.request_id]);
    return { step: stepOut(r, names), action, requestStatus: requestStatus(all, true) };
  });
}

/**
 * "Mark as complete": every open step set to Done, each with its Action line,
 * then one Action for the request. Works on a request with no steps too.
 */
export async function completeRequest(locationId, actor, requestIdRaw) {
  const requestId = requireId(requestIdRaw, 'REQ', 'requestId');
  return withTenant(locationId, async (client) => {
    const req = await loadRequest(client, locationId, requestId);
    const { rows: steps } = await client.query(
      'SELECT * FROM support_steps WHERE location_id = $1 AND request_id = $2 ORDER BY num', [locationId, requestId]);
    const people = await loadPeople(client, locationId);
    const names = new Map(people.map((p) => [p.id, p.name]));
    const open = steps.filter((s) => s.status !== 'Done');
    if (requestStatus(steps, req.completed_at) === 'Completed' && !open.length) {
      throw bad(`${requestId} is already complete.`);
    }
    const refusal = completeRefusal(actor, open, names);
    if (refusal) throw forbidden(refusal);
    const actions = [];
    for (const s of open) {
      await client.query(
        `UPDATE support_steps SET status = 'Done', updated_at = now() WHERE location_id = $1 AND record_id = $2`,
        [locationId, s.record_id]);
      const text = stepActionText(s, names.get(s.person_id), 'Done');
      await insertPost(client, locationId, actor, {
        systemId: req.system_id, requestId, type: 'Action', title: 'Step changed', description: text
      });
      actions.push(text);
    }
    const { rows: [r] } = await client.query(
      `UPDATE support_requests SET completed_at = now(), updated_at = now()
        WHERE location_id = $1 AND record_id = $2 RETURNING *`, [locationId, requestId]);
    const text = `Request marked complete by ${actor.side === SIDE_EJ ? EJ_NAME : actor.name || 'the client'}`;
    await insertPost(client, locationId, actor, {
      systemId: req.system_id, requestId, type: 'Action', title: 'Request completed', description: text
    });
    actions.push(text);
    await touch(client, locationId, { systemId: req.system_id });
    const { rows: after } = await client.query(
      'SELECT * FROM support_steps WHERE location_id = $1 AND request_id = $2 ORDER BY num', [locationId, requestId]);
    return { request: requestOut(r, after.map((s) => stepOut(s, names))), actions };
  });
}

function requireEj(actor) {
  if (actor.side !== SIDE_EJ) throw forbidden('Only Evergreen Junction creates or changes tutorials.');
}

export async function createTutorial(locationId, actor, input = {}) {
  requireEj(actor);
  const scope = oneOf(input.scope, TUTORIAL_SCOPES, 'scope');
  const section = oneOf(input.section, TUTORIAL_SECTIONS, 'section');
  const title = cleanText(input.title, 'title', { max: LIMITS.title });
  const description = cleanText(input.description, 'description');
  const link = cleanLink(input.link, 'link', { required: true });
  return withTenant(locationId, async (client) => {
    const num = await nextNum(client, SHARED_SCOPE, 'TUT');
    const id = formatId('TUT', num);
    const { rows: [r] } = await client.query(
      `INSERT INTO support_tutorials (record_id, num, location_id, title, section, description, link,
                                      created_by_id, created_by_name, created_by_email)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [id, num, scope === 'Shared' ? null : locationId, title, section, description, link,
        actor.id, actor.name, actor.email]
    );
    return { tutorial: tutorialOut(r) };
  });
}

export async function updateTutorial(locationId, actor, tutorialIdRaw, patch = {}) {
  requireEj(actor);
  const tutorialId = requireId(tutorialIdRaw, 'TUT', 'tutorialId');
  return withTenant(locationId, async (client) => {
    const { rows: [before] } = await client.query(
      `SELECT * FROM support_tutorials WHERE ${TUT_VISIBLE} AND record_id = $2`, [locationId, tutorialId]);
    if (!before) throw missing(`No tutorial ${tutorialId} in this account.`);
    const sets = [];
    const vals = [tutorialId];
    const set = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
    if (patch.title !== undefined) set('title', cleanText(patch.title, 'title', { max: LIMITS.title }));
    if (patch.section !== undefined) set('section', oneOf(patch.section, TUTORIAL_SECTIONS, 'section'));
    if (patch.description !== undefined) set('description', cleanText(patch.description, 'description'));
    if (patch.link !== undefined) set('link', cleanLink(patch.link, 'link', { required: true }));
    if (patch.scope !== undefined) {
      const scope = oneOf(patch.scope, TUTORIAL_SCOPES, 'scope');
      set('location_id', scope === 'Shared' ? null : locationId);
    }
    if (!sets.length) throw bad('Nothing to change: pass at least one field.');
    const { rows: [r] } = await client.query(
      `UPDATE support_tutorials SET ${sets.join(', ')}, updated_at = now()
        WHERE record_id = $1 RETURNING *`, vals);
    return { tutorial: tutorialOut(r) };
  });
}
