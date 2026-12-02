// GHL secure conversation attachments (live 30 Nov 2026).
//
// Outbound attachments now arrive as services.leadconnectorhq.com/files/d/{slug}.
// Reading one is a token call (files.readonly) that answers JSON with a
// ~15-minute signed URL. These tests pin:
//   1. which URLs are secure links, and that old-style URLs are left alone
//   2. resolveSecureFile: token call to the canonical URL, the JSON mapped,
//      401 → "reauthorise" (remembered, no token refresh), 404 → gone
//   3. ghlRequest refreshOn401:false — a 401 never forces a refresh or flags
//      the install
//   4. the media route streams the file fresh per view with the real name,
//      honours allow_download, and never hands the signed URL to the browser
//   5. the timeline does not show the slug as a filename, and stored email
//      attachments get their real name without the signed URL
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

process.env.DATABASE_URL ||= 'postgres://stub/stub';
process.env.GHL_CLIENT_ID ||= 'stub';
process.env.GHL_CLIENT_SECRET ||= 'stub';
process.env.GHL_REDIRECT_URI ||= 'https://stub.example/cb';
process.env.SESSION_JWT_SECRET ||= 'stub-secret-value-long-enough';
process.env.PUBLIC_BASE_URL ||= 'https://api.stub.example';

const {
  secureFileSlug, isSecureFileUrl, resolveSecureFile, describeSecureAttachments,
  scopeMissingRecently, _resetSecureFileState, SecureFileError, SCOPE_MISSING_MESSAGE
} = await import('../secureFiles.js');
const { ghlRequest } = await import('../ghlClient.js');
const { needsProxy, proxyAttachments } = await import('../attachmentProxy.js');
const { extractAttachments } = await import('../../utils/attachments.js');
const { streamSecureFile, contentDisposition } = await import('../../routes/media.js');

const SECURE = 'https://services.leadconnectorhq.com/files/d/4JpFVX1F57j8';
const SIGNED = 'https://assets-registry.leadconnectorhq.com/loc/asset/019ee07c?Expires=1&KeyName=k&Signature=s';
const install = (loc = 'LOC1') => ({
  location_id: loc,
  access_token: 'tok',
  token_expires_at: new Date(Date.now() + 3600_000).toISOString()
});
const okMeta = {
  allow_download: true, asset_id: '019ee07c', content_type: 'application/pdf',
  filename: '🗃 Quote v3.pdf', size: 18810, url: SIGNED
};

// ── 1. Recognising secure links ─────────────────────────────────────────
test('secure links are recognised; old-style and foreign URLs are not', () => {
  assert.equal(secureFileSlug(SECURE), '4JpFVX1F57j8');
  assert.equal(secureFileSlug(`${SECURE}/`), '4JpFVX1F57j8');
  assert.equal(isSecureFileUrl('https://services.leadconnectorhq.com/conversations/messages/x/attachment'), false);
  assert.equal(isSecureFileUrl('https://msgsndr-private.storage.googleapis.com/a.png'), false);
  assert.equal(isSecureFileUrl('https://evil.example/files/d/abc'), false);
  assert.equal(isSecureFileUrl('http://services.leadconnectorhq.com/files/d/abc'), false, 'https only');
  assert.equal(isSecureFileUrl('https://leadconnectorhq.com.evil.example/files/d/abc'), false);
  assert.equal(isSecureFileUrl(null), false);
  // And they go through the signed proxy like the older private links.
  assert.equal(needsProxy(SECURE), true);
  const [p] = proxyAttachments('LOC1', [{ name: 'attachment', url: SECURE }]);
  assert.equal(p.sourceUrl, SECURE);
  assert.match(p.url, /^https:\/\/api\.stub\.example\/api\/media\/attachment\?/);
});

// ── 2. resolveSecureFile ────────────────────────────────────────────────
test('resolveSecureFile: token call to the canonical URL, metadata mapped', async () => {
  _resetSecureFileState();
  const calls = [];
  const request = async (inst, cfg) => { calls.push(cfg); return { data: okMeta }; };
  const meta = await resolveSecureFile(install(), `${SECURE}?utm=x`, { request });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, SECURE, 'rebuilt from the slug, query dropped');
  assert.equal(calls[0].refreshOn401, false);
  assert.equal(calls[0].scopeOptional, true);
  assert.deepEqual(meta, {
    slug: '4JpFVX1F57j8', url: SIGNED, filename: '🗃 Quote v3.pdf', contentType: 'application/pdf',
    size: 18810, allowDownload: true, assetId: '019ee07c'
  });
});

test('resolveSecureFile: a fresh signed URL every call — nothing cached', async () => {
  _resetSecureFileState();
  let n = 0;
  const request = async () => ({ data: { ...okMeta, url: `${SIGNED}&n=${++n}` } });
  const a = await resolveSecureFile(install(), SECURE, { request });
  const b = await resolveSecureFile(install(), SECURE, { request });
  assert.notEqual(a.url, b.url);
  assert.equal(n, 2);
});

test('resolveSecureFile: 401 means "reauthorise", is remembered, and stops further calls', async () => {
  _resetSecureFileState();
  let n = 0;
  const request = async () => {
    n++;
    const e = new Error('Your CRM would not share this file');
    e.code = 'GHL_SCOPE_MISSING'; e.originalStatus = 401;
    throw e;
  };
  await assert.rejects(resolveSecureFile(install('LOCX'), SECURE, { request }), (err) => {
    assert.ok(err instanceof SecureFileError);
    assert.equal(err.status, 403);
    assert.equal(err.code, 'FILES_SCOPE_MISSING');
    assert.match(err.message, /files\.readonly/);
    assert.match(err.message, /reauthorise or reinstall/);
    return true;
  });
  assert.equal(scopeMissingRecently('LOCX'), true);
  assert.equal(scopeMissingRecently('LOCY'), false, 'per location');
  await assert.rejects(resolveSecureFile(install('LOCX'), SECURE, { request }), { code: 'FILES_SCOPE_MISSING' });
  assert.equal(n, 1, 'the second view did not call GHL again');
  assert.equal(scopeMissingRecently('LOCX', Date.now() + 6 * 60_000), false, 'and it expires');
});

test('resolveSecureFile: 404 is gone, other failures are 502, no url is 502', async () => {
  _resetSecureFileState();
  const fail = (status) => async () => { const e = new Error('x'); e.response = { status }; throw e; };
  await assert.rejects(resolveSecureFile(install(), SECURE, { request: fail(404) }), { status: 404, code: 'FILE_GONE' });
  await assert.rejects(resolveSecureFile(install(), SECURE, { request: fail(500) }), { status: 502 });
  await assert.rejects(resolveSecureFile(install(), SECURE, { request: async () => ({ data: { filename: 'a' } }) }), { status: 502 });
  await assert.rejects(resolveSecureFile(install(), SECURE, { request: async () => ({ data: { url: 'http://insecure' } }) }), { status: 502 });
  await assert.rejects(resolveSecureFile(install(), 'https://x.example/a.png', { request: fail(500) }), { status: 400 });
  // A string body (some response types) is parsed.
  const meta = await resolveSecureFile(install(), SECURE, { request: async () => ({ data: JSON.stringify(okMeta) }) });
  assert.equal(meta.url, SIGNED);
  // allow_download absent is allowed; only an explicit false withholds it.
  const m2 = await resolveSecureFile(install(), SECURE, { request: async () => ({ data: { url: SIGNED } }) });
  assert.equal(m2.allowDownload, true);
  assert.equal(m2.filename, null);
  assert.equal(m2.size, null);
});

// ── 3. ghlRequest refreshOn401:false ────────────────────────────────────
test('ghlRequest refreshOn401:false: a 401 throws GHL_SCOPE_MISSING without a refresh', async () => {
  let n = 0;
  const adapter = async (cfg) => {
    n++;
    assert.equal(cfg.headers.Authorization, 'Bearer tok');
    const e = new Error('401');
    e.config = cfg;
    e.response = { status: 401, data: { message: 'Authentication required' }, headers: {}, config: cfg };
    throw e;
  };
  // A refresh would need the database (stubbed, unreachable) — so getting
  // GHL_SCOPE_MISSING back, after exactly one request, proves none was tried.
  await assert.rejects(
    ghlRequest(install(), { method: 'GET', url: SECURE, adapter, refreshOn401: false }),
    (err) => {
      assert.equal(err.code, 'GHL_SCOPE_MISSING');
      assert.equal(err.originalStatus, 401);
      assert.deepEqual(err.ghlBody, { message: 'Authentication required' });
      return true;
    }
  );
  assert.equal(n, 1);
});

// ── 4. The media route ──────────────────────────────────────────────────
// A tiny app around streamSecureFile, with the same SecureFileError handling
// as the /attachment route.
async function serve({ resolve, fetchImpl }) {
  const app = express();
  app.get('/f', async (req, res) => {
    try { await streamSecureFile(req, res, install(), SECURE, { resolve, fetchImpl }); } catch (err) {
      if (err instanceof SecureFileError) return res.status(err.status).send(err.message);
      res.status(500).send('unexpected');
    }
  });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}
const storage = (body, { status = 200, headers = {} } = {}) => {
  const seen = [];
  const impl = async (url, init) => {
    seen.push({ url, init });
    return new Response(body, { status, headers });
  };
  return { impl, seen };
};

test('media: streams the file from a freshly signed URL, named and inline', async () => {
  let resolves = 0;
  const resolve = async () => { resolves++; return { ...okMeta, slug: 's', allowDownload: true, contentType: 'application/pdf', filename: '🗃 Quote v3.pdf' }; };
  const st = storage('%PDF-1.4 bytes', { headers: { 'content-type': 'binary/octet-stream', 'content-length': '14' } });
  const s = await serve({ resolve, fetchImpl: st.impl });
  try {
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${s.base}/f`);
      assert.equal(r.status, 200);
      assert.equal(await r.text(), '%PDF-1.4 bytes');
      assert.equal(r.headers.get('content-type'), 'application/pdf', 'GHL\'s content_type wins');
      assert.match(r.headers.get('content-disposition'), /^inline; filename="_ Quote v3.pdf"; filename\*=UTF-8''%F0%9F%97%83%20Quote%20v3.pdf$/);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(r.headers.get('location'), null, 'no redirect');
      // The signed URL never reaches the browser.
      assert.ok(![...r.headers.values()].some((v) => v.includes('Signature=')));
    }
    assert.equal(resolves, 2, 'resolved fresh on every view');
    assert.equal(st.seen[0].url, SIGNED);
  } finally { await s.close(); }
});

test('media: download names the file, and allow_download:false refuses it', async () => {
  const st = storage('bytes');
  const s1 = await serve({ resolve: async () => ({ ...okMeta, slug: 's', allowDownload: true, contentType: 'image/png', filename: 'a.png' }), fetchImpl: st.impl });
  try {
    const r = await fetch(`${s1.base}/f?dl=1`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /^attachment; filename="a.png"/);
  } finally { await s1.close(); }

  const st2 = storage('bytes');
  const s2 = await serve({ resolve: async () => ({ ...okMeta, slug: 's', allowDownload: false, contentType: 'image/png', filename: 'a.png' }), fetchImpl: st2.impl });
  try {
    const r = await fetch(`${s2.base}/f?dl=1`);
    assert.equal(r.status, 403);
    assert.equal(st2.seen.length, 0, 'nothing fetched');
    const view = await fetch(`${s2.base}/f`);
    assert.equal(view.status, 200, 'viewing is still allowed');
  } finally { await s2.close(); }
});

test('media: Range passes through for video seeking', async () => {
  const st = storage('part', { status: 206, headers: { 'content-range': 'bytes 0-3/100', 'accept-ranges': 'bytes', 'content-length': '4' } });
  const s = await serve({ resolve: async () => ({ ...okMeta, slug: 's', allowDownload: true, contentType: 'video/mp4', filename: 'v.mp4' }), fetchImpl: st.impl });
  try {
    const r = await fetch(`${s.base}/f`, { headers: { Range: 'bytes=0-3' } });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-range'), 'bytes 0-3/100');
    assert.equal(st.seen[0].init.headers.Range, 'bytes=0-3');
  } finally { await s.close(); }
});

test('media: HTML or SVG from a customer is only ever a download', async () => {
  const st = storage('<script>alert(1)</script>');
  const s = await serve({ resolve: async () => ({ ...okMeta, slug: 's', allowDownload: true, contentType: 'text/html', filename: 'x.html' }), fetchImpl: st.impl });
  try {
    const r = await fetch(`${s.base}/f`);
    assert.match(r.headers.get('content-disposition'), /^attachment;/);
  } finally { await s.close(); }
});

test('media: missing scope is a 403 telling the admin to reauthorise; gone storage is 404', async () => {
  const s = await serve({
    resolve: async () => { throw new SecureFileError(SCOPE_MISSING_MESSAGE, { status: 403, code: 'FILES_SCOPE_MISSING' }); },
    fetchImpl: storage('x').impl
  });
  try {
    const r = await fetch(`${s.base}/f`);
    assert.equal(r.status, 403);
    assert.match(await r.text(), /reauthorise/);
  } finally { await s.close(); }

  const s2 = await serve({ resolve: async () => ({ ...okMeta, slug: 's', allowDownload: true }), fetchImpl: storage('', { status: 404 }).impl });
  try {
    assert.equal((await fetch(`${s2.base}/f`)).status, 404);
  } finally { await s2.close(); }
});

test('contentDisposition: no name, ASCII and quotes', () => {
  assert.equal(contentDisposition('inline', null), 'inline');
  assert.equal(contentDisposition('attachment', 'a"b.pdf'), `attachment; filename="a_b.pdf"; filename*=UTF-8''a%22b.pdf`);
});

// ── 5. What the timeline shows ──────────────────────────────────────────
test('timeline: a slug is not shown as a filename; a real name is kept', () => {
  const out = extractAttachments({
    attachments: [SECURE, { filename: 'quote.pdf', url: SECURE }, { name: '4JpFVX1F57j8', url: SECURE }],
    mediaUrls: ['https://services.leadconnectorhq.com/files/d/Zz9', 'https://msgsndr.example/a.png']
  });
  assert.deepEqual(out.map((a) => a.name), ['attachment', 'quote.pdf', 'attachment', 'attachment', 'a.png']);
  assert.ok(out.every((a) => a.url), 'every one still has its URL');
});

test('describeSecureAttachments: real name, type and size stored — never the signed URL', async () => {
  _resetSecureFileState();
  const stored = await describeSecureAttachments(install('LOCD'), [
    { name: '4JpFVX1F57j8', sizeBytes: null, contentType: null, url: SECURE },
    { name: 'old.pdf', sizeBytes: 5, contentType: null, url: 'https://msgsndr.example/old.pdf' }
  ], { request: async () => ({ data: okMeta }) });
  assert.deepEqual(stored[0], { name: '🗃 Quote v3.pdf', sizeBytes: 18810, contentType: 'application/pdf', url: SECURE });
  assert.deepEqual(stored[1], { name: 'old.pdf', sizeBytes: 5, contentType: null, url: 'https://msgsndr.example/old.pdf' });
  assert.ok(!JSON.stringify(stored).includes('Signature='), 'no signed URL persisted');
});

test('describeSecureAttachments: never throws; leaves attachments as they were on failure', async () => {
  _resetSecureFileState();
  const list = [{ name: 's', url: SECURE }];
  const out = await describeSecureAttachments(install('LOCE'), list, {
    request: async () => { const e = new Error('x'); e.code = 'GHL_SCOPE_MISSING'; throw e; }
  });
  assert.deepEqual(out, list);
  assert.deepEqual(await describeSecureAttachments(install(), []), []);
  assert.deepEqual(await describeSecureAttachments(null, list), list);
});
