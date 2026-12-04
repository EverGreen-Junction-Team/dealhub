// HighLevel's webhook signing key rotation, 21 Dec 2026 07:30 UTC.
//
// Their guide: until then webhooks are signed with the current key, from then
// only with the new one; accept either until it is done, then drop the old.
// Get this wrong and every webhook is refused: no deal, task or contact
// change reaches Deal Hub until someone notices.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.DATABASE_URL ||= 'postgres://stub/stub';
process.env.GHL_CLIENT_ID ||= 'stub';
process.env.GHL_CLIENT_SECRET ||= 'stub';
process.env.GHL_REDIRECT_URI ||= 'https://stub.example/cb';
process.env.SESSION_JWT_SECRET ||= 'stub-secret-value-long-enough';

const { ed25519KeysAt, verifyEd25519With, GHL_ED25519_KEYS, ROTATION_GRACE_UNTIL } =
  await import('../verifySignature.js');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('  ok  ' + name); };

const NEW = 'MCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=';
const OLD = 'MCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=';
const pem = (b64) => `-----BEGIN PUBLIC KEY-----\n${b64}\n-----END PUBLIC KEY-----\n`;
const has = (keys, b64) => keys.some((k) => k.replace(/-----[^-]+-----|\s/g, '') === b64);

const BEFORE = Date.parse('2026-12-10T12:00:00Z');
const JUST_AFTER = Date.parse('2026-12-21T08:00:00Z');
const LATER = Date.parse('2026-12-23T00:00:00Z');

console.log('the published keys');

t('both are real Ed25519 public keys', () => {
  for (const k of GHL_ED25519_KEYS) {
    assert.equal(crypto.createPublicKey(pem(k.b64)).asymmetricKeyType, 'ed25519');
  }
});

t('they are the exact keys from HighLevel\'s guide', () => {
  assert.deepEqual(GHL_ED25519_KEYS.map((k) => k.b64).sort(), [NEW, OLD].sort());
});

console.log('which keys are accepted when');

t('before the switch: both', () => {
  const keys = ed25519KeysAt(BEFORE, '');
  assert.ok(has(keys, NEW) && has(keys, OLD));
});

t('just after the switch: both still (a day\'s grace for late deliveries)', () => {
  const keys = ed25519KeysAt(JUST_AFTER, '');
  assert.ok(has(keys, NEW) && has(keys, OLD));
});

t('after the grace: only the new key', () => {
  const keys = ed25519KeysAt(LATER, '');
  assert.ok(has(keys, NEW));
  assert.ok(!has(keys, OLD));
  assert.ok(Date.parse(ROTATION_GRACE_UNTIL) < LATER);
});

t('the old key in the server settings does not keep it alive after the grace', () => {
  assert.ok(!has(ed25519KeysAt(LATER, pem(OLD)), OLD));
  // …even written on one line, as the server .env holds it
  assert.ok(!has(ed25519KeysAt(LATER, `-----BEGIN PUBLIC KEY-----${OLD}-----END PUBLIC KEY-----`), OLD));
});

t('a key in the server settings is not listed twice', () => {
  assert.equal(ed25519KeysAt(BEFORE, pem(NEW)).length, 2);
});

t('a different key in the server settings is still accepted (a later rotation)', () => {
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  const other = publicKey.export({ type: 'spki', format: 'pem' });
  assert.equal(ed25519KeysAt(LATER, other).length, 2);
  // and it loads even pasted onto one line
  const oneLine = other.replace(/\n/g, '');
  assert.doesNotThrow(() => crypto.createPublicKey(ed25519KeysAt(LATER, oneLine)[1]));
});

console.log('verifying');

const body = Buffer.from('{"type":"OpportunityStatusUpdate","id":"D1"}');
const signer = crypto.generateKeyPairSync('ed25519');
const signerPem = signer.publicKey.export({ type: 'spki', format: 'pem' });
const sig = crypto.sign(null, body, signer.privateKey).toString('base64');

t('a signature that verifies against ANY listed key is accepted', () => {
  assert.equal(verifyEd25519With(body, sig, [pem(OLD), signerPem]), true);
  assert.equal(verifyEd25519With(body, sig, [signerPem, pem(NEW)]), true);
});

t('a signature from no listed key is refused', () => {
  assert.equal(verifyEd25519With(body, sig, [pem(OLD), pem(NEW)]), false);
});

t('a changed body is refused', () => {
  assert.equal(verifyEd25519With(Buffer.from('{"id":"D2"}'), sig, [signerPem]), false);
});

t('a broken key or signature is a refusal, never a crash', () => {
  assert.equal(verifyEd25519With(body, sig, ['not a key', signerPem]), true);
  assert.equal(verifyEd25519With(body, '%%%', [signerPem]), false);
  assert.equal(verifyEd25519With(body, '', []), false);
});

console.log(`\n${n} passed`);
