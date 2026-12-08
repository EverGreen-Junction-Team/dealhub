// /api/media — GHL's private attachments, fetched with the install's token
// and streamed to the browser. See services/attachmentProxy.js for why.
//
// NO SESSION MIDDLEWARE: an <img> or <video> cannot send a bearer header,
// so the link carries its own authorisation — an HMAC over the location,
// the URL and an expiry, minted by the timeline route for a signed-in rep.

import express from 'express';
import { Readable } from 'node:stream';
import { verifyAttachmentQuery } from '../services/attachmentProxy.js';
import { verifyFileQuery, openFile, disposition } from '../services/supportFiles.js';
import { getActiveInstall, explainInactiveInstall, ghlRequest } from '../services/ghlClient.js';
import { verifyRecordingQuery, openRecordingStream } from '../conversationPoint/recordingStore.js';
import { rawQuery } from '../db.js';
import { isSecureFileUrl, resolveSecureFile, SecureFileError } from '../services/secureFiles.js';
import { logger } from '../utils/logger.js';

export const mediaRouter = express.Router();

// Support Hub attachments — files people attached to a request, on this box
// (services/supportFiles.js). Signed link, like the recordings: an <img> or
// <video> tag cannot send a Bearer header. sendFile answers Range requests,
// which a video needs to seek (and Safari needs to play at all).
mediaRouter.get('/support-file', async (req, res) => {
  const ok = verifyFileQuery(req.query);
  if (!ok) return res.status(403).send('This link is not valid or has expired. Reopen the request for a fresh one.');
  try {
    const file = await openFile(ok.locationId, ok.id);
    if (!file) return res.status(404).send('This file is no longer available.');
    const inline = file.inline && req.query.dl !== '1';
    return res.sendFile(file.path, {
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': disposition(file.name, inline),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff'
      }
    }, (err) => {
      if (err && !res.headersSent) res.status(err.status || 500).end();
    });
  } catch (err) {
    logger.warn({ err, id: ok.id }, 'media: support file failed');
    return res.status(502).send('Could not read this file.');
  }
});

// Conversation Point recordings — our own copy, by signed link (same idea as
// /attachment: an <audio> tag cannot send a bearer header). Served from local
// disk or streamed through from Supabase Storage; the browser never sees
// where the bytes live.
mediaRouter.get('/recording', async (req, res) => {
  const ok = verifyRecordingQuery(req.query);
  if (!ok) return res.status(403).send('This link is not valid or has expired.');
  const { locationId, callId } = ok;
  try {
    const { rows } = await rawQuery(
      `SELECT id, location_id, recording_storage, recording_key, recording_content_type, recording_bytes, started_at
         FROM calls WHERE location_id = $1 AND id = $2`,
      [locationId, callId]
    );
    const call = rows[0];
    if (!call || !call.recording_key) return res.status(404).send('No recording for this call.');
    const opened = await openRecordingStream(call);
    if (!opened) return res.status(404).send('This recording is no longer available.');
    res.set('Cache-Control', 'private, max-age=3600');
    res.set('Content-Type', opened.contentType);
    res.set('Accept-Ranges', 'none');
    if (opened.bytes) res.set('Content-Length', String(opened.bytes));
    const ext = (call.recording_key.split('.').pop() || 'mp3').toLowerCase();
    const stamp = call.started_at ? new Date(call.started_at).toISOString().slice(0, 16).replace(/[:T]/g, '-') : callId;
    res.set('Content-Disposition', `${req.query.dl === '1' ? 'attachment' : 'inline'}; filename="call-${stamp}.${ext}"`);
    const stream = opened.web ? Readable.fromWeb(opened.stream) : opened.stream;
    stream.on('error', (err) => {
      logger.warn({ err, callId }, 'media: recording stream failed');
      if (!res.headersSent) res.status(502).end(); else res.end();
    });
    stream.pipe(res);
  } catch (err) {
    logger.warn({ err, locationId, callId }, 'media: recording fetch failed');
    return res.status(502).send('Could not read this recording.');
  }
});

mediaRouter.get('/attachment', async (req, res) => {
  const ok = verifyAttachmentQuery(req.query);
  if (!ok) return res.status(403).send('This link is not valid or has expired.');
  const { locationId, url } = ok;

  try {
    const install = await getActiveInstall(locationId);
    if (!install) {
      // Uninstalled and reauth-required need different fixes; say which.
      const inactive = await explainInactiveInstall(locationId);
      return res.status(409).send(inactive.message);
    }

    // GHL's secure links (services.leadconnectorhq.com/files/d/{slug}, every
    // outbound attachment since 30 Nov 2026): a token call for a fresh signed
    // URL, then the bytes. See streamSecureFile below.
    if (isSecureFileUrl(url)) return await streamSecureFile(req, res, install, url);

    const resp = await ghlRequest(install, {
      method: 'GET',
      url,                       // absolute: axios ignores baseURL for it
      responseType: 'arraybuffer',
      maxRedirects: 5,
      // GHL's storage answers in a few seconds; a stuck fetch should fail,
      // not hold a connection open for the browser's default minute.
      timeout: 20000,
      scopeOptional: true
    });

    const type = String(resp.headers?.['content-type'] || 'application/octet-stream');

    // A metadata answer rather than the file: GHL hands back JSON with the
    // signed storage link. Send the browser there.
    if (/^application\/json/i.test(type)) {
      let meta = null;
      try { meta = JSON.parse(Buffer.from(resp.data).toString('utf8')); } catch { meta = null; }
      const signed = meta?.url || meta?.signedUrl || meta?.downloadUrl || meta?.fileUrl;
      if (signed && /^https?:\/\//.test(signed)) return res.redirect(302, signed);
      return res.status(502).send('GHL returned no file for this attachment.');
    }

    // Media is immutable at a given URL and the link is private to the rep
    // who was shown it: let the browser keep it for the session rather than
    // refetch on every timeline refresh. Overrides the /api default of
    // no-store, which is right for JSON and wrong for a 2MB photo.
    res.set('Cache-Control', 'private, max-age=3600');
    res.set('Content-Type', type);
    if (resp.headers?.['content-length']) res.set('Content-Length', resp.headers['content-length']);
    const name = (String(resp.headers?.['content-disposition'] || '').match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i) || [])[1];
    res.set('Content-Disposition', `${req.query.dl === '1' ? 'attachment' : 'inline'}${name ? `; filename="${name}"` : ''}`);
    return res.send(Buffer.from(resp.data));
  } catch (err) {
    if (err instanceof SecureFileError) return res.status(err.status).send(err.message);
    const status = err.response?.status;
    logger.warn({ err, locationId, url, status }, 'media: attachment fetch failed');
    if (status === 404 || status === 410) return res.status(404).send('This attachment is no longer available.');
    return res.status(502).send('Could not fetch this attachment from your CRM.');
  }
});


// ── Secure attachments ────────────────────────────────────────────────────
//
// Resolve the /files/d/{slug} link with the install's token — a fresh signed
// URL on EVERY view, never cached — then stream the file from it.
//
// STREAMED, NOT REDIRECTED. A 302 to the signed URL would put a live storage
// credential in the browser's history and cache, and leave the response
// headers to whatever the storage bucket sets: a PDF that downloads instead
// of previewing, a download named after a UUID. Streaming keeps the signed
// URL on this server and lets us name the file and choose inline vs
// download. Range is passed through so a video can seek.
//
// Exported for tests.
export async function streamSecureFile(req, res, install, sourceUrl, { fetchImpl = fetch, resolve = resolveSecureFile } = {}) {
  const meta = await resolve(install, sourceUrl);
  const download = req.query.dl === '1';
  if (download && !meta.allowDownload) {
    return res.status(403).send('Your CRM does not allow this file to be downloaded.');
  }

  const headers = {};
  if (req.headers?.range) headers.Range = req.headers.range;
  let upstream;
  // A deadline for the storage to START answering, cleared once it has: a
  // large video may take longer than that to finish, and must not be cut off.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    upstream = await fetchImpl(meta.url, { headers, redirect: 'follow', signal: ctrl.signal });
  } catch (err) {
    // The signed URL is a credential for its lifetime: log the slug, not it.
    logger.warn({ err: err?.message, slug: meta.slug, locationId: install.location_id }, 'media: secure file download failed');
    return res.status(502).send('Could not fetch this attachment from your CRM.');
  } finally {
    clearTimeout(timer);
  }
  if (!upstream.ok && upstream.status !== 206) {
    logger.warn({ status: upstream.status, slug: meta.slug, locationId: install.location_id }, 'media: secure file storage refused');
    if (upstream.status === 404 || upstream.status === 410) return res.status(404).send('This attachment is no longer available.');
    if (upstream.status === 416) return res.status(416).end();
    return res.status(502).send('Could not fetch this attachment from your CRM.');
  }

  const type = meta.contentType || upstream.headers.get('content-type') || 'application/octet-stream';
  res.status(upstream.status === 206 ? 206 : 200);
  // The bytes, not the signed URL, are what the browser keeps.
  res.set('Cache-Control', 'private, max-age=3600');
  res.set('Content-Type', type);
  for (const h of ['content-length', 'content-range', 'accept-ranges']) {
    const v = upstream.headers.get(h);
    if (v) res.set(h, v);
  }
  // Untrusted bytes from a customer, served from our origin: a type the
  // browser would RUN (HTML, SVG, XML, script) is only ever a download, and
  // nosniff stops it guessing its way to one.
  const active = /(html|xml|svg|javascript|ecmascript)/i.test(type);
  res.set('Content-Disposition', contentDisposition(download || active ? 'attachment' : 'inline', meta.filename));
  res.set('X-Content-Type-Options', 'nosniff');

  if (!upstream.body) return res.end();
  const stream = Readable.fromWeb(upstream.body);
  stream.on('error', (err) => {
    logger.warn({ err: err?.message, slug: meta.slug }, 'media: secure file stream broke');
    if (!res.headersSent) res.status(502).end(); else res.end();
  });
  return stream.pipe(res);
}

// `filename=` for old browsers (ASCII only), `filename*=` for the real name —
// GHL's own example filename starts with an emoji.
export function contentDisposition(kind, filename) {
  if (!filename) return kind;
  const ascii = String(filename).replace(/[^\x20-\x7e]/gu, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
