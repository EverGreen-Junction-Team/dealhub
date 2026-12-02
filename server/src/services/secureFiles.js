// secureFiles.js — GHL's secure conversation attachments.
//
// WHAT CHANGED AT GHL. From 30 Nov 2026 every outbound attachment on email,
// SMS / group SMS, custom SMS providers, RCS, Messenger, Instagram, Live Chat
// and Internal Chat arrives as
//
//     https://services.leadconnectorhq.com/files/d/{slug}
//
// That URL is not the file. Called with the location's OAuth token (which
// must carry `files.readonly`) it answers JSON:
//
//     { allow_download, asset_id, content_type, filename, size, url }
//
// where `url` is a signed link that lives about fifteen minutes. Without the
// scope, or without a token, it is 401 "Authentication required". Inbound
// attachments, WhatsApp included, are moving to the same model next.
//
// THE RULES THIS FILE KEEPS
//   • The signed `url` is never stored — not in the database, not in a cache,
//     not in a log line. Every view asks GHL for a fresh one
//     (resolveSecureFile), and the media route streams the bytes so the
//     browser never sees it either.
//   • The METADATA (filename, type, size) is not secret and does not expire.
//     describeSecureFiles stores it on a new message, on every channel and in
//     both directions, so the timeline can draw a PDF as a PDF with its real
//     name instead of an unreadable slug.
//   • A 401 here means "this install has not been reauthorised with
//     files.readonly", not "the token died". So the call never forces a token
//     refresh and never flags the install (refreshOn401: false), and the
//     answer is remembered per location for a few minutes so a timeline of
//     twenty photos does not send twenty doomed requests.

import { ghlRequest } from './ghlClient.js';
import { logger } from '../utils/logger.js';

const SECURE_HOST = /(^|\.)leadconnectorhq\.com$/i;
const SECURE_PATH = /^\/files\/d\/([A-Za-z0-9_-]+)\/?$/;
const CANONICAL_BASE = 'https://services.leadconnectorhq.com/files/d/';

// How long "this location lacks files.readonly" is believed before trying
// again. Short: the fix is a reauthorise, and the first view after it should
// work without a server restart.
const SCOPE_MISSING_TTL_MS = 5 * 60 * 1000;
const scopeMissingUntil = new Map();   // locationId → epoch ms

export class SecureFileError extends Error {
  constructor(message, { status = 502, code = 'SECURE_FILE_FAILED' } = {}) {
    super(message);
    this.name = 'SecureFileError';
    this.status = status;
    this.code = code;
  }
}

export const SCOPE_MISSING_MESSAGE =
  'Deal Hub cannot open this attachment yet: the app needs the files.readonly '
  + 'permission. Ask your admin to reauthorise or reinstall Deal Hub for this sub-account.';

/** The slug of a secure-attachment URL, or null for anything else. */
export function secureFileSlug(url) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:' || !SECURE_HOST.test(u.hostname)) return null;
    const m = u.pathname.match(SECURE_PATH);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

export const isSecureFileUrl = (url) => secureFileSlug(url) !== null;

export function scopeMissingRecently(locationId, now = Date.now()) {
  const until = scopeMissingUntil.get(locationId);
  if (!until) return false;
  if (until > now) return true;
  scopeMissingUntil.delete(locationId);
  return false;
}

function rememberScopeMissing(locationId) {
  scopeMissingUntil.set(locationId, Date.now() + SCOPE_MISSING_TTL_MS);
}

/** Test hook: forget every remembered 401. */
export function _resetSecureFileState() {
  scopeMissingUntil.clear();
}

/**
 * Ask GHL for one secure file: its metadata and a fresh signed URL.
 *
 * The returned `url` is for immediate use by the caller only. Do not store
 * it, log it or hand it to the browser.
 *
 * @returns {Promise<{ slug, url, filename, contentType, size, allowDownload, assetId }>}
 * @throws {SecureFileError} status 403 when the scope is missing, 404 when the
 *         file is gone, 502 otherwise.
 */
export async function resolveSecureFile(install, sourceUrl, { timeout = 10000, request = ghlRequest } = {}) {
  const slug = secureFileSlug(sourceUrl);
  if (!slug) throw new SecureFileError('Not a secure attachment link', { status: 400, code: 'NOT_SECURE_FILE' });
  const locationId = install.location_id;

  if (scopeMissingRecently(locationId)) {
    throw new SecureFileError(SCOPE_MISSING_MESSAGE, { status: 403, code: 'FILES_SCOPE_MISSING' });
  }

  let data;
  try {
    // Rebuilt from the slug, not the stored string: the request only ever
    // goes to GHL's own files endpoint, whatever else the stored URL held.
    ({ data } = await request(install, {
      method: 'GET',
      url: `${CANONICAL_BASE}${encodeURIComponent(slug)}`,
      headers: { Accept: 'application/json' },
      timeout,
      scopeOptional: true,
      refreshOn401: false
    }));
  } catch (err) {
    const status = err.response?.status || err.originalStatus;
    if (err.code === 'GHL_SCOPE_MISSING' || status === 401 || status === 403) {
      rememberScopeMissing(locationId);
      logger.warn(
        { locationId, slug, status, ghlBody: err.ghlBody || err.response?.data },
        'secureFiles: GHL refused /files/d — the install lacks files.readonly (reauthorise needed)'
      );
      throw new SecureFileError(SCOPE_MISSING_MESSAGE, { status: 403, code: 'FILES_SCOPE_MISSING' });
    }
    if (status === 404 || status === 410) {
      throw new SecureFileError('This attachment is no longer available.', { status: 404, code: 'FILE_GONE' });
    }
    logger.warn({ locationId, slug, status, code: err.code }, 'secureFiles: /files/d lookup failed');
    throw new SecureFileError('Could not fetch this attachment from your CRM.', { status: 502 });
  }

  // The bytes and the JSON can both come back as strings depending on the
  // response type; take either.
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { data = null; }
  }
  const signed = data?.url;
  if (!signed || !/^https:\/\//i.test(signed)) {
    logger.warn({ locationId, slug }, 'secureFiles: /files/d answered without a signed url');
    throw new SecureFileError('GHL returned no file for this attachment.', { status: 502 });
  }

  return {
    slug,
    url: signed,
    filename: typeof data.filename === 'string' && data.filename ? data.filename : null,
    contentType: typeof data.content_type === 'string' && data.content_type ? data.content_type : null,
    size: Number.isFinite(Number(data.size)) && data.size !== null ? Number(data.size) : null,
    // Absent means allowed: only an explicit false withholds the download.
    allowDownload: data.allow_download !== false,
    assetId: data.asset_id || null
  };
}

// ── Describing a message's secure files, every channel ───────────────────
//
// A secure URL ends in a slug, so without help the timeline cannot tell a
// PDF from a photo, and would show the file as "4JpFVX1F57j8". GHL's answer
// to /files/d carries the real filename, type and size; those are kept on
// the stored message as raw_message.secureFileMeta, keyed by slug:
//
//     { "4JpFVX1F57j8": { name: "Quote v3.pdf", contentType: "application/pdf", sizeBytes: 18810 } }
//
// Done once, when a message is first stored (messageWriter.upsertMessage),
// for every channel and both directions: email, SMS, RCS, Messenger,
// Instagram, Live Chat, Internal Chat, WhatsApp. It reads every place GHL
// puts attachment URLs on a message — `attachments` (strings or objects)
// and `mediaUrls` — so a channel moving to secure links needs no change
// here. extractAttachments applies the map when the timeline reads the row.
// Only metadata is stored; the signed URL in the same answer is dropped.

function urlOf(entry) {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') return entry.url || entry.fileUrl || entry.link || null;
  return null;
}

/** Slugs of secure files on a raw message that are not described yet. */
export function undescribedSecureSlugs(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const known = raw.secureFileMeta && typeof raw.secureFileMeta === 'object' ? raw.secureFileMeta : {};
  const lists = [raw.attachments, raw.mediaUrls].filter(Array.isArray);
  const slugs = new Set();
  for (const list of lists) {
    for (const entry of list) {
      const slug = secureFileSlug(urlOf(entry));
      if (slug && !known[slug]) slugs.add(slug);
    }
  }
  return [...slugs];
}

/**
 * The raw message with secureFileMeta filled in for its secure files.
 *
 * Never throws — it runs inside webhook processing and the sync. A file it
 * cannot describe (no scope yet, GHL slow, file gone) is simply left out;
 * the timeline still shows it, typed by trying it, and the media route still
 * opens it with the real name.
 */
export async function describeSecureFiles(install, raw, { concurrency = 4, request, maxFiles = 20 } = {}) {
  const slugs = undescribedSecureSlugs(raw).slice(0, maxFiles);
  if (!install || !slugs.length) return raw;
  const found = {};
  let next = 0;
  const worker = async () => {
    while (next < slugs.length) {
      const slug = slugs[next++];
      if (scopeMissingRecently(install.location_id)) return;
      try {
        const meta = await resolveSecureFile(install, `${CANONICAL_BASE}${slug}`, {
          timeout: 5000, ...(request ? { request } : {})
        });
        found[slug] = { name: meta.filename, contentType: meta.contentType, sizeBytes: meta.size };
      } catch {
        // Logged in resolveSecureFile; the file stays undescribed.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, slugs.length) }, worker));
  if (!Object.keys(found).length) return raw;
  return { ...raw, secureFileMeta: { ...(raw.secureFileMeta || {}), ...found } };
}
