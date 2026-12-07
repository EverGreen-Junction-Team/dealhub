// An app UPDATE (the agency approving new permissions) comes back through
// the OAuth callback. Sub-account tokens keep the scopes they were minted
// with, so the callback must re-mint the ones we already hold — Blakes,
// 7 Dec: custom-field writes still refused after the update.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the OAuth callback re-mints sub-accounts already connected', () => {
  assert.match(read('../../routes/oauth.js'), /syncAgencyLocations\(tokens\.companyId, \{ remint: true \}\)/);
});

test('syncAgencyLocations: held tokens are kept unless remint, and a failed re-mint keeps the old one', () => {
  const src = read('../agencyInstall.js');
  const fn = src.slice(src.indexOf('export async function syncAgencyLocations'), src.indexOf('export async function noteAgencyInstallEvent'));
  assert.match(fn, /\{ remint = false \} = \{\}/);
  assert.match(fn, /if \(existing && !remint\) \{ kept\+\+; continue; \}/);
  assert.match(fn, /if \(existing\) reminted\+\+; else minted\+\+;/);
  assert.match(fn, /if \(existing\) kept\+\+; else failed\.push\(locationId\);/);
});

test('the sync script can re-mint by hand', () => {
  const src = read('../../scripts/syncAgency.js');
  assert.match(src, /const remint = args\.includes\('--remint'\)/);
  assert.match(src, /syncAgencyLocations\(companyId, \{ remint \}\)/);
});

test('a refresh stores the scopes the token now carries (agency and sub-account)', async () => {
  process.env.DATABASE_URL ||= 'postgres://localhost/unused';
  const { newScopes } = await import('../agencyInstall.js');
  assert.deepEqual(newScopes(['a', 'b'], ['b', 'a', 'c', 'c']), ['c']);
  assert.deepEqual(newScopes(null, ['a']), ['a']);
  assert.deepEqual(newScopes(['a'], ['a']), []);
  const agency = read('../agencyInstall.js');
  assert.match(agency, /scopes = COALESCE\(\$4::text\[\], scopes\)/);
  // New permissions on the agency token → every sub-account re-minted, after the lock.
  assert.match(agency, /if \(gained\.length\) \{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*setImmediate\(\(\) => \{\s*syncAgencyLocations\(companyId, \{ remint: true \}\)/);
  assert.match(read('../ghlClient.js'), /scopes = COALESCE\(\$4::text\[\], scopes\),/);
});

test('INSTALL webhooks during an update re-mint instead of being ignored', () => {
  const hooks = read('../../routes/webhooks.js');
  // The agency-level branch comes before the general one (it was unreachable).
  assert.ok(hooks.indexOf("if (eventType === 'INSTALL' && companyOnly)") < hooks.indexOf("if (eventType === 'INSTALL') {"));
  assert.match(hooks, /syncAgencyLocations\(event\.companyId, \{ remint: true \}\)/);
  // A sub-account already held through the agency is minted again.
  assert.match(hooks, /const fromAgency = !existing \|\| existing\.token_source === 'agency';/);
});
