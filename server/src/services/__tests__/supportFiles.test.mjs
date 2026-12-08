// Support Hub attachments (services/supportFiles.js, migrations 154 and 155).
//
//   node --test src/services/__tests__/supportFiles.test.mjs
//
// The pure half always runs. The database half runs only with
// SUPPORT_TEST_DATABASE_URL pointing at a THROWAWAY Postgres database (the
// same one supportHub.test.mjs uses: run the two one after the other, never
// side by side, since each resets the tables). GHL's Media Library is a fake
// here; multer's temp files and the older on-disk files go to a temp folder.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DB_URL = process.env.SUPPORT_TEST_DATABASE_URL || '';
process.env.DATABASE_URL = DB_URL || process.env.DATABASE_URL || 'postgres://nobody@127.0.0.1:1/none';
process.env.INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || 'k-support-test';
process.env.SESSION_JWT_SECRET = process.env.SESSION_JWT_SECRET || 'support-test-secret';
const FILES_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'support-files-test-'));
process.env.SUPPORT_FILES_DIR = FILES_DIR;

const files = await import('../supportFiles.js');
const hub = await import('../supportHub.js');
const { MediaError } = await import('../ghlMedia.js');

// A stand-in for the sub-account's GHL Media Library.
const ghl = { files: new Map(), deleted: [], refuse: null, next: 0 };
files.useMediaClient({
  async installFor(loc) { return { location_id: loc }; },
  async supportFolder() { return 'folderSUPPORT'; },
  async uploadFile(install, { path: p, name, contentType, size, parentId }) {
    if (ghl.refuse?.(name)) throw new MediaError(413, `${name} is too large for the CRM's Media Library.`);
    const fileId = `ghlFile${++ghl.next}`;
    ghl.files.set(fileId, { loc: install.location_id, name, contentType, size, parentId, body: await fs.readFile(p, 'utf8') });
    return { fileId, url: `https://storage.googleapis.com/msgsndr/${install.location_id}/media/${fileId}.bin` };
  },
  async deleteFile(install, fileId) { ghl.deleted.push(fileId); ghl.files.delete(fileId); }
});

// ── Pure ────────────────────────────────────────────────────────────────

test('file types: the list is kept, vague types are read from the name, pages are refused', () => {
  assert.deepEqual(files.fileKind('image/png', 'a.png'), { contentType: 'image/png', ext: 'png' });
  assert.deepEqual(files.fileKind('application/octet-stream', 'Screen Recording.MOV'), { contentType: 'video/quicktime', ext: 'mov' });
  assert.deepEqual(files.fileKind('', 'photo.heic'), { contentType: 'image/heic', ext: 'heic' });
  assert.deepEqual(files.fileKind('video/mp4; codecs=avc1', 'x'), { contentType: 'video/mp4', ext: 'mp4' });
  assert.equal(files.fileKind('image/svg+xml', 'logo.svg'), null, 'SVG would run as a page');
  assert.equal(files.fileKind('text/html', 'x.html'), null);
  assert.equal(files.fileKind('application/octet-stream', 'tool.exe'), null);
  assert.equal(files.fileKind('application/x-msdownload', 'x.pdf'), null, 'a stated type that is not on the list is not overridden by the name');
});

test('file names: decoded, no paths or quotes, kept short with their extension', () => {
  assert.equal(files.cleanFileName(Buffer.from('Café.png', 'utf8').toString('latin1')), 'Café.png');
  assert.equal(files.cleanFileName('../../etc/passwd'), '.._.._etc_passwd');
  assert.equal(files.cleanFileName('a"b.pdf'), 'ab.pdf');
  const long = files.cleanFileName(`${'x'.repeat(300)}.mp4`);
  assert.equal(long.length, 200);
  assert.ok(long.endsWith('.mp4'));
  assert.equal(files.cleanFileName(''), 'file');
});

test('attachments and links sent with a post are checked', () => {
  const id = '3f2b8c1e-1a2b-4c3d-9e8f-0a1b2c3d4e5f';
  const out = files.parseAttachmentInput({
    attachments: [id, id.toUpperCase()],
    links: ['https://www.loom.com/share/abc', { url: 'https://youtu.be/x', name: 'The error' }]
  });
  assert.deepEqual(out.attachments, [id], 'the same upload twice is one');
  assert.deepEqual(out.links, [
    { url: 'https://www.loom.com/share/abc', name: 'loom.com/share/abc' },
    { url: 'https://youtu.be/x', name: 'The error' }
  ]);
  assert.deepEqual(files.parseAttachmentInput({}), { attachments: [], links: [] });
  assert.throws(() => files.parseAttachmentInput({ attachments: ['../x'] }), /not an upload id/);
  assert.throws(() => files.parseAttachmentInput({ links: ['javascript:alert(1)'] }), /https/);
  assert.throws(() => files.parseAttachmentInput({ links: ['not a link'] }), /full web address/);
  assert.throws(() => files.parseAttachmentInput({ links: 'https://x.test' }), /must be a list/);
  assert.throws(() => files.parseAttachmentInput({ links: Array.from({ length: 11 }, (_, i) => `https://x.test/${i}`) }), /at most 10/);
});

test('signed file links: good for a day, for that file in that account only', () => {
  const loc = 'locAAAAAAAAAAAAAAAAA';
  const id = '3f2b8c1e-1a2b-4c3d-9e8f-0a1b2c3d4e5f';
  const q = Object.fromEntries(new URL(files.signFileUrl(loc, id)).searchParams);
  assert.deepEqual(files.verifyFileQuery(q), { locationId: loc, id });
  assert.equal(files.verifyFileQuery({ ...q, loc: 'locBBBBBBBBBBBBBBBBB' }), null, 'another account');
  assert.equal(files.verifyFileQuery({ ...q, id: id.replace('3f', '4f') }), null, 'another file');
  assert.equal(files.verifyFileQuery({ ...q, exp: String(Number(q.exp) + 60) }), null, 'a longer life');
  assert.equal(files.verifyFileQuery(q, { now: Date.now() + 25 * 3600 * 1000 }), null, 'expired');
  assert.equal(new URL(files.signFileUrl(loc, id, { download: true })).searchParams.get('dl'), '1');
});

test('sizes: GHL takes 500 MB for a video, 25 MB for anything else', () => {
  const MB = 1024 * 1024;
  assert.equal(files.sizeProblem('video/quicktime', 400 * MB, 'a.mov'), null);
  assert.match(files.sizeProblem('video/mp4', 501 * MB, 'a.mp4'), /a.mp4 is over 500 MB/);
  assert.equal(files.sizeProblem('image/png', 25 * MB, 'a.png'), null);
  assert.match(files.sizeProblem('application/pdf', 26 * MB, 'big.pdf'), /big.pdf is over 25 MB/);
});

test('the download header survives any name', () => {
  assert.equal(files.disposition('Café "x".pdf', true),
    `inline; filename="Caf_ _x_.pdf"; filename*=UTF-8''Caf%C3%A9%20%22x%22.pdf`);
  assert.match(files.disposition('a.docx', false), /^attachment;/);
});

// ── Database and HTTP ───────────────────────────────────────────────────

const LOC_A = 'locAAAAAAAAAAAAAAAAA';
const LOC_B = 'locBBBBBBBBBBBBBBBBB';

/** A file as multer leaves it: on disk under the incoming folder. */
async function incoming(name, type, body) {
  const dir = path.join(FILES_DIR, '_incoming');
  await fs.mkdir(dir, { recursive: true });
  const p = path.join(dir, `${Math.random().toString(36).slice(2)}.part`);
  await fs.writeFile(p, body);
  return { path: p, originalname: name, mimetype: type, size: Buffer.byteLength(body) };
}

test('database: attachments on posts and requests', { skip: !DB_URL && 'set SUPPORT_TEST_DATABASE_URL to run' }, async (t) => {
  const { pool } = await import('../../db.js');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const m153 = await fs.readFile(path.resolve(here, '../../../migrations/153_support_hub.sql'), 'utf8');
  const m154 = await fs.readFile(path.resolve(here, '../../../migrations/154_support_attachments.sql'), 'utf8');
  const m155 = await fs.readFile(path.resolve(here, '../../../migrations/155_support_attachments_ghl_media.sql'), 'utf8');
  await pool.query(`
    DROP TABLE IF EXISTS support_attachments, support_posts, support_steps, support_requests, support_systems,
                         support_tutorials, support_counters, users, location_features CASCADE;
    CREATE TABLE users (location_id TEXT, user_id TEXT, name TEXT, email TEXT, user_type TEXT,
                        active BOOLEAN DEFAULT true, deleted_at TIMESTAMPTZ,
                        PRIMARY KEY (location_id, user_id));
    CREATE TABLE location_features (location_id TEXT, feature TEXT, enabled BOOLEAN, user_ids TEXT[],
                                    config JSONB, updated_by TEXT, updated_at TIMESTAMPTZ,
                                    PRIMARY KEY (location_id, feature));
  `);
  await pool.query(m153);
  await pool.query(m154);
  await pool.query(m154); // runs twice without complaint, as every migration must
  await pool.query(m155);
  await pool.query(m155);
  await pool.query(
    `INSERT INTO users (location_id, user_id, name, email, user_type) VALUES
       ($1, 'micheleU1', 'Michele', 'michele@blakes.test', 'account'),
       ($1, 'jamesEJ1', 'James', 'james@ej.test', 'agency'),
       ($2, 'otherU9', 'Other', 'other@b.test', 'account')`,
    [LOC_A, LOC_B]
  );
  t.after(async () => { await pool.end(); await fs.rm(FILES_DIR, { recursive: true, force: true }); });

  const michele = await hub.resolveActor(LOC_A, 'micheleU1', { via: 'By hand' });
  const james = await hub.resolveActor(LOC_A, 'jamesEJ1', { via: 'By hand' });
  const claude = await hub.resolveActor(LOC_A, 'micheleU1', { via: 'Claude' });

  let shot; let clip;
  const ghlUrl = /^https:\/\/storage\.googleapis\.com\//;
  const rowCount = async () => Number((await pool.query('SELECT count(*) FROM support_attachments')).rows[0].count);

  await t.test('an upload goes to the Support Hub folder in GHL, with no post yet, and its temp file is gone', async () => {
    const a = await incoming('error.png', 'image/png', 'PNGDATA');
    const b = await incoming('Screen Recording.mov', 'application/octet-stream', 'MOVDATA-0123456789');
    const out = await files.storeUploads(LOC_A, michele, [a, b]);
    [shot, clip] = out.attachments;
    assert.equal(shot.kind, 'file');
    assert.equal(shot.isImage, true);
    assert.equal(clip.isVideo, true);
    assert.equal(clip.contentType, 'video/quicktime');
    assert.equal(clip.bytes, 18);
    assert.equal(shot.postId, null);
    assert.match(shot.url, ghlUrl);
    assert.equal(shot.downloadUrl, shot.url);
    assert.deepEqual([...ghl.files.values()].map((f) => [f.loc, f.name, f.parentId, f.body]), [
      [LOC_A, 'error.png', 'folderSUPPORT', 'PNGDATA'],
      [LOC_A, 'Screen Recording.mov', 'folderSUPPORT', 'MOVDATA-0123456789']
    ]);
    const { rows } = await pool.query(`SELECT ghl_file_id, storage_key FROM support_attachments ORDER BY created_at`);
    assert.deepEqual(rows, [{ ghl_file_id: 'ghlFile1', storage_key: null }, { ghl_file_id: 'ghlFile2', storage_key: null }]);
    assert.deepEqual(await fs.readdir(path.join(FILES_DIR, '_incoming')), []);
  });

  await t.test('a refused type sends nothing to GHL, not even the files before it', async () => {
    const ok = await incoming('fine.pdf', 'application/pdf', '%PDF');
    const bad = await incoming('page.html', 'text/html', '<script>');
    await assert.rejects(files.storeUploads(LOC_A, michele, [ok, bad]), /not a type/);
    assert.equal(ghl.files.size, 2);
    assert.deepEqual(await fs.readdir(path.join(FILES_DIR, '_incoming')), []);
  });

  await t.test('a file GHL refuses part-way takes back the ones already sent', async () => {
    const before = await rowCount();
    ghl.refuse = (name) => name === 'second.pdf';
    try {
      const one = await incoming('first.pdf', 'application/pdf', '%PDF-1');
      const two = await incoming('second.pdf', 'application/pdf', '%PDF-2');
      await assert.rejects(files.storeUploads(LOC_A, michele, [one, two]),
        (err) => err instanceof files.FileError && err.status === 413 && /too large/.test(err.message));
    } finally { ghl.refuse = null; }
    assert.equal(ghl.deleted.length, 1, 'first.pdf removed from GHL again');
    assert.equal(ghl.files.size, 2);
    assert.equal(await rowCount(), before);
    assert.deepEqual(await fs.readdir(path.join(FILES_DIR, '_incoming')), []);
  });

  let reqId;
  await t.test('a request raised with a screenshot and a link carries them on its first post', async () => {
    const out = await hub.createRequest(LOC_A, michele, {
      title: 'The dashboard is blank', requestType: 'Issue', description: 'See the screenshot.',
      attachments: [shot.id], links: [{ url: 'https://www.loom.com/share/abc', name: 'Recording' }]
    });
    reqId = out.request.id;
    assert.deepEqual(out.post.attachments.map((a) => [a.kind, a.name]), [['file', 'error.png'], ['link', 'Recording']]);
    assert.equal(out.post.attachments[0].postId, out.post.id);
  });

  await t.test('a reply can be only a recording, with no words', async () => {
    const { post } = await hub.addPost(LOC_A, michele, reqId, { attachments: [clip.id] });
    assert.equal(post.description, '');
    assert.equal(post.attachments[0].name, 'Screen Recording.mov');
    await assert.rejects(hub.addPost(LOC_A, michele, reqId, {}), /description is required/);
  });

  await t.test('a Claude attaches links only, and they show on the request page', async () => {
    await hub.addPost(LOC_A, claude, reqId, { description: 'Here is what I saw.', links: ['https://youtu.be/xyz'] });
    const page = await hub.getRequest(LOC_A, reqId);
    const withAtt = page.posts.filter((p) => p.attachments.length);
    assert.deepEqual(withAtt.map((p) => p.attachments.map((a) => a.name)), [['error.png', 'Recording'], ['Screen Recording.mov'], ['youtu.be/xyz']]);
    assert.equal(page.posts.every((p) => Array.isArray(p.attachments)), true);
    const sys = await hub.getSystem(LOC_A, 'SYS0');
    assert.ok(sys.changeLog.every((p) => Array.isArray(p.attachments)), 'the change log still renders');
  });

  await t.test('an upload is posted once, by the person who uploaded it', async () => {
    await assert.rejects(hub.addPost(LOC_A, michele, reqId, { description: 'again', attachments: [shot.id] }), /not found/);
    const [mine] = (await files.storeUploads(LOC_A, michele, [await incoming('notes.txt', 'text/plain', 'hi')])).attachments;
    await assert.rejects(hub.addPost(LOC_A, james, reqId, { description: 'taking it', attachments: [mine.id] }), /not found/);
    const other = await hub.resolveActor(LOC_B, 'otherU9', { via: 'By hand' });
    const b = await hub.createRequest(LOC_B, other, { title: 'B', requestType: 'Issue', description: 'x' });
    await assert.rejects(hub.addPost(LOC_B, other, b.request.id, { description: 'x', attachments: [mine.id] }), /not found/);
    // The refused post was not written either.
    const page = await hub.getRequest(LOC_A, reqId);
    assert.ok(!page.posts.some((p) => p.description === 'taking it'));
  });

  await t.test('uploads nobody posted go after a day, from GHL and here', async () => {
    await pool.query(`UPDATE support_attachments SET created_at = now() - interval '2 days' WHERE post_id IS NULL`);
    const { rows: [unposted] } = await pool.query(`SELECT ghl_file_id FROM support_attachments WHERE post_id IS NULL`);
    assert.equal(await files.sweepUnposted(LOC_A), 1);
    assert.equal(ghl.deleted.at(-1), unposted.ghl_file_id);
    assert.equal(ghl.files.has(unposted.ghl_file_id), false);
    const page = await hub.getRequest(LOC_A, reqId);
    assert.equal(page.posts.flatMap((p) => p.attachments).length, 4, 'posted ones stay');
  });

  await t.test('HTTP: upload from the tab, post it, and it plays from GHL; an older file still plays from disk', async () => {
    const { default: express } = await import('express');
    const { default: jwt } = await import('jsonwebtoken');
    const { supportRouter } = await import('../../routes/support.js');
    const { mediaRouter } = await import('../../routes/media.js');
    await pool.query(
      `INSERT INTO location_features (location_id, feature, enabled, user_ids) VALUES ($1, 'support', true, $2)
       ON CONFLICT (location_id, feature) DO UPDATE SET enabled = true, user_ids = $2`, [LOC_A, ['micheleU1']]);
    const app = express();
    app.use('/api/support', express.json(), supportRouter);
    app.use('/api/media', mediaRouter);
    const server = app.listen(0);
    const origin = `http://127.0.0.1:${server.address().port}`;
    const local = (u) => { const x = new URL(u); return `${origin}${x.pathname}${x.search}`; };
    const auth = { Authorization: `Bearer ${jwt.sign({ locationId: LOC_A, userId: 'micheleU1' }, process.env.SESSION_JWT_SECRET, { issuer: 'pipelinepulse-server' })}` };
    try {
      const form = new FormData();
      form.append('files', new Blob(['0123456789abcdef'], { type: 'video/mp4' }), 'clip.mp4');
      const up = await fetch(`${origin}/api/support/uploads`, { method: 'POST', headers: auth, body: form });
      assert.equal(up.status, 200);
      const [att] = (await up.json()).attachments;
      assert.equal(att.name, 'clip.mp4');
      assert.match(att.url, ghlUrl);
      assert.equal([...ghl.files.values()].at(-1).body, '0123456789abcdef', 'the bytes reached GHL');

      const bad = new FormData();
      bad.append('files', new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'logo.svg');
      const refused = await fetch(`${origin}/api/support/uploads`, { method: 'POST', headers: auth, body: bad });
      assert.equal(refused.status, 400);
      assert.match((await refused.json()).error, /not a type the Support hub takes/);

      ghl.refuse = () => true;
      const tooBig = new FormData();
      tooBig.append('files', new Blob(['x'], { type: 'image/png' }), 'huge.png');
      const said = await fetch(`${origin}/api/support/uploads`, { method: 'POST', headers: auth, body: tooBig });
      ghl.refuse = null;
      assert.equal(said.status, 413, 'GHL\'s refusal reaches the tab in words');
      assert.match((await said.json()).error, /huge.png is too large/);

      const posted = await fetch(`${origin}/api/support/requests/${reqId}/posts`, {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ attachments: [att.id] })
      });
      assert.equal(posted.status, 200);
      const { post } = await posted.json();
      assert.equal(post.attachments[0].url, att.url);

      // A file uploaded before migration 155 is on this box, and keeps playing.
      const oldId = '11111111-2222-4333-8444-555555555555';
      await fs.mkdir(path.join(FILES_DIR, LOC_A), { recursive: true });
      await fs.writeFile(path.join(FILES_DIR, LOC_A, `${oldId}.mp4`), '0123456789abcdef');
      await pool.query(
        `INSERT INTO support_attachments (location_id, id, post_id, kind, name, content_type, bytes, storage_key, created_by_id)
         VALUES ($1, $2, $3, 'file', 'old.mp4', 'video/mp4', 16, $4, 'micheleU1')`,
        [LOC_A, oldId, post.id, `${LOC_A}/${oldId}.mp4`]);
      const page = await hub.getRequest(LOC_A, reqId);
      const video = page.posts.find((p) => p.id === post.id).attachments.find((a) => a.id === oldId);
      assert.match(video.url, /\/api\/media\/support-file\?/);

      const whole = await fetch(local(video.url));
      assert.equal(whole.status, 200);
      assert.equal(whole.headers.get('content-type'), 'video/mp4');
      assert.match(whole.headers.get('content-disposition'), /^inline; filename="old.mp4"/);
      assert.equal(await whole.text(), '0123456789abcdef');

      const part = await fetch(local(video.url), { headers: { Range: 'bytes=4-7' } });
      assert.equal(part.status, 206, 'a video can seek');
      assert.equal(await part.text(), '4567');

      const dl = await fetch(local(video.downloadUrl));
      assert.match(dl.headers.get('content-disposition'), /^attachment;/);

      const forged = new URL(local(video.url));
      forged.searchParams.set('id', '00000000-0000-4000-8000-000000000000');
      assert.equal((await fetch(forged)).status, 403);

      const noAuth = await fetch(`${origin}/api/support/uploads`, { method: 'POST', body: form });
      assert.equal(noAuth.status, 401, 'uploads need a session');
    } finally {
      server.close();
    }
  });
});
