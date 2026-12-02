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
//     describeSecureAttachments copies it onto a stored email attachment so
//     the timeline can draw a PDF as a PDF with its real name instead of an
//     unreadable slug.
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

/**
 * Fill in name, type and size on attachments whose URL is a secure link.
 *
 * Used when an email is stored: the email endpoint gives bare URL strings,
 * and a secure URL ends in a slug, so without this every emailed PDF would
 * be drawn as an unknown file called "4JpFVX1F57j8". Only metadata is
 * copied; the signed URL is dropped on the floor.
 *
 * Never throws — it runs inside webhook processing. An attachment it cannot
 * describe is returned unchanged.
 */
export async function describeSecureAttachments(install, attachments, { concurrency = 4, request } = {}) {
  if (!Array.isArray(attachments) || !attachments.length || !install) return attachments || [];
  const out = attachments.slice();
  const todo = out
    .map((a, i) => ({ a, i }))
    .filter(({ a }) => a && typeof a === 'object' && isSecureFileUrl(a.url));
  if (!todo.length) return out;

  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const { a, i } = todo[next++];
      if (scopeMissingRecently(install.location_id)) return;
      try {
        const meta = await resolveSecureFile(install, a.url, { timeout: 5000, ...(request ? { request } : {}) });
        out[i] = {
          ...a,
          name: meta.filename || a.name,
          contentType: meta.contentType || a.contentType || null,
          sizeBytes: meta.size ?? a.sizeBytes ?? null
        };
      } catch {
        // Logged in resolveSecureFile; the attachment keeps what it had.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return out;
}
