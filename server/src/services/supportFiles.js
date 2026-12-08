// supportFiles.js — files and links on a Support Hub post (migrations 154, 155).
//
// WHAT PEOPLE CAN ATTACH. Screenshots, screen recordings, PDFs, documents and
// spreadsheets, uploaded in the Support Hub tab; and links (a Loom, a YouTube
// video, a Drive file), from the tab or from a Claude through the EGJ MCP.
// The MCP carries no file bytes, so a Claude only ever sends links.
//
// TWO STEPS FOR A FILE.
//   1. POST /api/support/uploads (multipart, field `files`) sends each file
//      to GHL and writes a row with no post, and answers its id.
//   2. The post or request is written with `attachments: [ids]`; those rows
//      get the post's id. Only the person who uploaded a file can post it.
// An upload never posted is removed, from GHL and here, after a day.
//
// WHERE THE BYTES LIVE. In the sub-account's own GHL Media Library, in a
// "Support Hub" folder (services/ghlMedia.js). The row keeps GHL's file id and
// the URL GHL answered, which the tab shows and plays. multer only holds a
// file on this box until it has gone up.
//
// OLDER FILES, uploaded before migration 155, are still on this box under
// SUPPORT_FILES_DIR and are served through a signed link to
// /api/media/support-file (HMAC over location, id and expiry) that lasts a day.
//
// WHAT IS REFUSED. Anything not on the list below — notably SVG and HTML,
// which a browser would run as a page — a video over 500 MB, and any other
// file over 25 MB: GHL's own limits.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { withTenant } from '../db.js';
import * as ghlMedia from './ghlMedia.js';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
export const MAX_FILES_PER_UPLOAD = 10;
export const MAX_ATTACHMENTS_PER_POST = 10;
const UNPOSTED_HOURS = 24;
const LINK_TTL_SECONDS = 60 * 60 * 24;
const NAME_MAX = 200;
const LINK_MAX = 2000;

// content type → extension. The extension is what we store under, and what
// the type is read back from when the browser sent a vague one.
const TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx'
};
const TYPE_BY_EXT = Object.fromEntries(Object.entries(TYPES).map(([t, e]) => [e, t]));
TYPE_BY_EXT.jpeg = 'image/jpeg';
TYPE_BY_EXT.m4v = 'video/mp4';
// Shown in the browser rather than downloaded.
const INLINE = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime)|application\/pdf)$/;

export class FileError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'FileError';
    this.status = status;
  }
}
const refuse = (message) => new FileError(400, message);

/**
 * Pure: the type and extension we keep a file as, or null when it is not one
 * we accept. Browsers send application/octet-stream for some .mov and .heic
 * files, so the name's extension decides when the type is vague.
 */
export function fileKind(mimetype, originalName) {
  const t = String(mimetype || '').split(';')[0].trim().toLowerCase();
  if (TYPES[t]) return { contentType: t, ext: TYPES[t] };
  const m = /\.([a-z0-9]{2,5})$/i.exec(String(originalName || ''));
  const ext = m ? m[1].toLowerCase() : '';
  if ((!t || t === 'application/octet-stream') && TYPE_BY_EXT[ext]) {
    const contentType = TYPE_BY_EXT[ext];
    return { contentType, ext: TYPES[contentType] };
  }
  return null;
}

/**
 * Pure: a name safe to store and to put in a header. multer hands over the
 * name as latin1; a UTF-8 name ("Café.png") arrives mangled unless decoded.
 */
export function cleanFileName(raw) {
  let name = String(raw || '');
  if (/[\u0080-\u00ff]/.test(name)) {
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    if (!decoded.includes('\ufffd')) name = decoded;
  }
  name = name.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  if (name.length > NAME_MAX) {
    const m = /(\.[A-Za-z0-9]{1,5})$/.exec(name);
    name = name.slice(0, NAME_MAX - (m ? m[1].length : 0)) + (m ? m[1] : '');
  }
  return name || 'file';
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pure: the attachments and links a post or request was sent with, checked.
 * `attachments` are upload ids; `links` are web addresses, or { url, name }.
 */
export function parseAttachmentInput(input = {}) {
  const ids = input.attachments === undefined || input.attachments === null ? [] : input.attachments;
  const linksIn = input.links === undefined || input.links === null ? [] : input.links;
  if (!Array.isArray(ids)) throw refuse('attachments must be a list of upload ids.');
  if (!Array.isArray(linksIn)) throw refuse('links must be a list of web addresses.');
  const attachments = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !UUID_RE.test(id)) throw refuse(`"${String(id).slice(0, 60)}" is not an upload id.`);
    if (!attachments.includes(id.toLowerCase())) attachments.push(id.toLowerCase());
  }
  const links = [];
  for (const l of linksIn) {
    const rawUrl = typeof l === 'string' ? l : l?.url;
    const rawName = typeof l === 'string' ? '' : l?.name;
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) throw refuse('Each link needs a web address.');
    if (rawUrl.length > LINK_MAX) throw refuse('A link is too long.');
    let url;
    try { url = new URL(rawUrl.trim()); } catch { throw refuse(`"${rawUrl.slice(0, 80)}" is not a full web address starting with https://`); }
    if (!['https:', 'http:'].includes(url.protocol)) throw refuse('Links must start with https://');
    if (rawName !== undefined && rawName !== null && typeof rawName !== 'string') throw refuse('A link name must be text.');
    const name = cleanLinkName(rawName) || linkLabel(url);
    links.push({ url: url.toString(), name });
  }
  if (attachments.length + links.length > MAX_ATTACHMENTS_PER_POST) {
    throw refuse(`A post can carry at most ${MAX_ATTACHMENTS_PER_POST} files and links.`);
  }
  return { attachments, links };
}

/** Pure: a link's label as given, without control characters, kept short. */
function cleanLinkName(raw) {
  const v = String(raw || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return v.length > NAME_MAX ? `${v.slice(0, NAME_MAX - 1)}…` : v;
}

/** Pure: "loom.com/share/abc…" — what a link is called when nobody named it. */
export function linkLabel(url) {
  const host = url.hostname.replace(/^www\./, '');
  const rest = (url.pathname + url.search).replace(/\/$/, '');
  const label = host + rest;
  return label.length > 80 ? `${label.slice(0, 79)}…` : label;
}

// ── Disk ───────────────────────────────────────────────────────────────

export function filesRoot() {
  return path.resolve(process.cwd(), config.supportFilesDir);
}
const incomingDir = () => path.join(filesRoot(), '_incoming');

/** Where a stored key lives, refusing anything that would step outside the root. */
function keyPath(key) {
  const root = filesRoot();
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error('support file key escapes the files folder');
  return full;
}

/**
 * multer, writing straight to disk: a 500 MB recording read into memory would
 * be the whole of the process's 512 MB ceiling. The video limit is multer's;
 * the smaller one for other files is checked once the type is known.
 */
export const uploadMiddleware = multer({
  storage: multer.diskStorage({
    destination(req, file, cb) {
      fs.mkdir(incomingDir(), { recursive: true }).then(() => cb(null, incomingDir()), cb);
    },
    filename(req, file, cb) {
      cb(null, `${crypto.randomUUID()}.part`);
    }
  }),
  limits: { files: MAX_FILES_PER_UPLOAD, fileSize: MAX_VIDEO_BYTES },
  fileFilter(req, file, cb) {
    if (fileKind(file.mimetype, file.originalname)) return cb(null, true);
    return cb(refuse(`${cleanFileName(file.originalname)} is not a type the Support hub takes. Send images, videos, PDFs, documents or spreadsheets.`));
  }
}).array('files', MAX_FILES_PER_UPLOAD);

/** multer's limit errors carry no wording a person can act on. */
export function uploadErrorMessage(err) {
  if (err instanceof FileError) {
    const { status, message: text } = err;
    return { status, message: text };
  }
  if (err?.code === 'LIMIT_FILE_SIZE') return { status: 413, message: 'A file is over 500 MB. Trim the recording, or share it as a link instead.' };
  if (err?.code === 'LIMIT_FILE_COUNT' || err?.code === 'LIMIT_UNEXPECTED_FILE') {
    return { status: 400, message: `Send at most ${MAX_FILES_PER_UPLOAD} files at a time.` };
  }
  return null;
}

/** Remove multer's temporary files (a refused or failed upload). */
export async function discardIncoming(files = []) {
  await Promise.all(files.map((f) => (f?.path ? fs.rm(f.path, { force: true }) : null)));
}

// ── Rows ───────────────────────────────────────────────────────────────

const ACTOR_COLS = 'created_by_id, created_by_name, created_by_email, created_by_side';
const actorVals = (a) => [a.id, a.name, a.email, a.side];

// The GHL side, swappable so the tests need no CRM.
let media = ghlMedia;
export function useMediaClient(client) { media = client || ghlMedia; }

/** Pure: why a file cannot go, or null. GHL takes 500 MB for a video, 25 MB for anything else. */
export function sizeProblem(contentType, bytes, name) {
  const video = String(contentType || '').startsWith('video/');
  const limit = video ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
  if (Number(bytes) <= limit) return null;
  return video
    ? `${name} is over 500 MB. Trim the recording, or share it as a link instead.`
    : `${name} is over 25 MB, the CRM's limit for files other than videos. Share it as a link instead.`;
}

const asFileError = (err) => (err?.name === 'MediaError' ? new FileError(err.status, err.message) : err);

/**
 * Send multer's files to the sub-account's GHL Media Library and write their
 * rows, with no post yet. All or nothing: if one is refused, the ones already
 * sent are removed from GHL again. Answers the attachments, so the tab can
 * show them before posting.
 */
export async function storeUploads(locationId, actor, files = []) {
  if (!files.length) throw refuse('No file was sent.');
  const sent = [];
  let install = null;
  try {
    const plan = files.map((f) => {
      const name = cleanFileName(f.originalname);
      const kind = fileKind(f.mimetype, f.originalname);
      if (!kind) throw refuse(`${name} is not a type the Support hub takes.`);
      const tooBig = sizeProblem(kind.contentType, f.size, name);
      if (tooBig) throw new FileError(413, tooBig);
      return { f, kind, name };
    });
    install = await media.installFor(locationId);
    const parentId = await media.supportFolder(install);
    for (const p of plan) {
      const got = await media.uploadFile(install, {
        path: p.f.path, name: p.name, contentType: p.kind.contentType, size: p.f.size, parentId
      });
      sent.push({ ...p, ...got });
    }
    const rows = await withTenant(locationId, async (client) => {
      const out = [];
      for (const s of sent) {
        const { rows: [r] } = await client.query(
          `INSERT INTO support_attachments (location_id, kind, name, content_type, bytes, ghl_file_id, url, ${ACTOR_COLS})
           VALUES ($1, 'file', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [locationId, s.name, s.kind.contentType, s.f.size, s.fileId, s.url, ...actorVals(actor)]
        );
        out.push(r);
      }
      return out;
    });
    sweepUnposted(locationId).catch((err) => logger.warn({ err, locationId }, 'support files: sweep failed'));
    return { attachments: rows.map(attachmentOut) };
  } catch (err) {
    for (const s of sent) {
      await media.deleteFile(install, s.fileId).catch((e) =>
        logger.warn({ err: e, locationId, fileId: s.fileId }, 'support files: could not remove a half-done upload from GHL'));
    }
    throw asFileError(err);
  } finally {
    await discardIncoming(files);
  }
}

/** Uploads nobody posted within a day: the row goes, and the file in GHL (or on disk, for an old one). */
export async function sweepUnposted(locationId) {
  const gone = await withTenant(locationId, async (client) => {
    const { rows } = await client.query(
      `DELETE FROM support_attachments
        WHERE location_id = $1 AND post_id IS NULL AND kind = 'file'
          AND created_at < now() - make_interval(hours => $2)
        RETURNING storage_key, ghl_file_id`, [locationId, UNPOSTED_HOURS]);
    return rows;
  });
  for (const r of gone) {
    if (r.storage_key) await fs.rm(keyPath(r.storage_key), { force: true }).catch(() => {});
  }
  const inGhl = gone.filter((r) => r.ghl_file_id);
  if (inGhl.length) {
    try {
      const install = await media.installFor(locationId);
      for (const r of inGhl) {
        await media.deleteFile(install, r.ghl_file_id).catch((err) =>
          logger.warn({ err, locationId, fileId: r.ghl_file_id }, 'support files: unposted upload not removed from GHL'));
      }
    } catch (err) {
      logger.warn({ err, locationId, count: inGhl.length }, 'support files: unposted uploads left in GHL (no install)');
    }
  }
  return gone.length;
}

/**
 * Inside the post's own transaction: give the uploads the post's id and write
 * the links. An upload that is someone else's, already posted, or not in this
 * sub-account is refused, so a post never quietly loses an attachment.
 */
export async function attachToPost(client, locationId, actor, postId, { attachments = [], links = [] } = {}) {
  const out = [];
  if (attachments.length) {
    const { rows } = await client.query(
      `UPDATE support_attachments SET post_id = $3
        WHERE location_id = $1 AND id = ANY($2::uuid[]) AND post_id IS NULL
          AND created_by_id IS NOT DISTINCT FROM $4
        RETURNING *`, [locationId, attachments, postId, actor.id]);
    if (rows.length !== attachments.length) {
      throw refuse('An attached file was not found. Upload it again, then post.');
    }
    const order = new Map(attachments.map((id, i) => [id, i]));
    out.push(...rows.sort((a, b) => order.get(a.id) - order.get(b.id)));
  }
  for (const l of links) {
    const { rows: [r] } = await client.query(
      `INSERT INTO support_attachments (location_id, post_id, kind, name, url, ${ACTOR_COLS})
       VALUES ($1, $2, 'link', $3, $4, $5, $6, $7, $8) RETURNING *`,
      [locationId, postId, l.name, l.url, ...actorVals(actor)]);
    out.push(r);
  }
  return out;
}

/** Every attachment on these posts, as postId → rows (files first, in upload order). */
export async function loadAttachments(client, locationId, postIds) {
  const byPost = new Map();
  if (!postIds.length) return byPost;
  const { rows } = await client.query(
    `SELECT * FROM support_attachments WHERE location_id = $1 AND post_id = ANY($2)
      ORDER BY kind, created_at`, [locationId, postIds]);
  for (const r of rows) {
    if (!byPost.has(r.post_id)) byPost.set(r.post_id, []);
    byPost.get(r.post_id).push(r);
  }
  return byPost;
}

// ── Out ────────────────────────────────────────────────────────────────

/**
 * What the tab and the MCP see. A file's url is GHL's; an older file kept on
 * this box gets a signed link that lasts a day.
 */
export function attachmentOut(r) {
  if (r.kind === 'link') {
    return { id: r.id, kind: 'link', name: r.name, url: r.url, postId: r.post_id || null };
  }
  const t = r.content_type || '';
  return {
    id: r.id,
    kind: 'file',
    name: r.name,
    contentType: t,
    bytes: r.bytes === null || r.bytes === undefined ? null : Number(r.bytes),
    isImage: t.startsWith('image/') && t !== 'image/heic',
    isVideo: t.startsWith('video/'),
    url: r.storage_key ? signFileUrl(r.location_id, r.id) : r.url,
    downloadUrl: r.storage_key ? signFileUrl(r.location_id, r.id, { download: true }) : r.url,
    postId: r.post_id || null
  };
}

// ── Signed links ───────────────────────────────────────────────────────

const secret = () => config.session?.jwtSecret || config.ghl?.clientSecret || '';
const sign = (loc, id, exp) =>
  crypto.createHmac('sha256', secret()).update(`support-file\n${loc}\n${id}\n${exp}`).digest('base64url');

export function signFileUrl(locationId, id, { download = false, now = Date.now() } = {}) {
  const exp = Math.floor(now / 1000) + LINK_TTL_SECONDS;
  const q = new URLSearchParams({ loc: locationId, id, exp: String(exp), sig: sign(locationId, id, exp) });
  if (download) q.set('dl', '1');
  return `${config.publicBaseUrl.replace(/\/$/, '')}/api/media/support-file?${q.toString()}`;
}

export function verifyFileQuery(q, { now = Date.now() } = {}) {
  const { loc, id, exp, sig } = q || {};
  if (!loc || !id || !exp || !sig) return null;
  if (!UUID_RE.test(String(id))) return null;
  if (Number(exp) < Math.floor(now / 1000)) return null;
  const expected = sign(String(loc), String(id), String(exp));
  const a = Buffer.from(String(sig)); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { locationId: String(loc), id: String(id) };
}

/** For the media route: an older file on disk and how to send it, or null. */
export async function openFile(locationId, id) {
  const row = await withTenant(locationId, async (client) => {
    const { rows: [r] } = await client.query(
      `SELECT * FROM support_attachments WHERE location_id = $1 AND id = $2 AND kind = 'file'`,
      [locationId, id]);
    return r || null;
  });
  if (!row?.storage_key) return null;
  const full = keyPath(row.storage_key);
  try { await fs.access(full); } catch { return null; }
  return {
    path: full,
    name: row.name,
    contentType: row.content_type || 'application/octet-stream',
    inline: INLINE.test(row.content_type || '')
  };
}

/** Pure: a Content-Disposition header that survives any file name. */
export function disposition(name, inline) {
  const ascii = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
