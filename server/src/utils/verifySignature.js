import crypto from 'node:crypto';
import { config } from '../config.js';
import { logger } from './logger.js';

// GHL signs webhook payloads over the *raw* request body. Two schemes exist:
//
//   • X-GHL-Signature  — Ed25519 (the current scheme). Preferred.
//   • X-WH-Signature    — RSA-SHA256 (legacy, deprecated by GHL on 2026-09-01).
//
// Per GHL's migration guidance, both headers may be present during the
// transition; we prefer X-GHL-Signature whenever it's available and only fall
// back to the legacy RSA header when the new one is absent. After 2026-09-01
// GHL sends only X-GHL-Signature, so the fallback becomes dead but harmless.
//
// Every function returns true/false and NEVER throws — a verification failure
// is a "reject the webhook" decision, not a crash.

// ── The Ed25519 keys ──────────────────────────────────────────────────
//
// HighLevel's published keys, from their webhook guide
// (marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/):
//
//   ROTATION, 21 Dec 2026 07:30 UTC. Before it, webhooks are signed with the
//   current key; from it, only with the new one. HighLevel's instruction:
//   accept a signature that verifies against either key, then remove the
//   current one once the rotation is done.
//
// So both are accepted until the cutover, plus a day for any webhook signed
// just before it and delivered (or retried) just after. From then on only the
// new key works, with no deploy needed on the day.
//
// Public keys, so they are safe in code. GHL_WEBHOOK_ED25519_PUBLIC_KEY in
// the environment is still accepted too (it held the current key until now);
// if it is the retired key it stops working at the same moment.
export const ROTATION_GRACE_UNTIL = '2026-12-22T07:30:00Z';
export const GHL_ED25519_KEYS = [
  { name: 'new (from 21 Dec 2026)', b64: 'MCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=' },
  { name: 'retiring (until 21 Dec 2026)', b64: 'MCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=', until: ROTATION_GRACE_UNTIL }
];

const pemOf = (b64) => `-----BEGIN PUBLIC KEY-----\n${b64}\n-----END PUBLIC KEY-----\n`;
// The base64 body of a PEM, whatever its line breaks, to compare keys.
const bodyOf = (pem) => String(pem || '').replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '').replace(/\s+/g, '');

/** Pure: the PEM keys a signature may verify against at `now`. */
export function ed25519KeysAt(now = Date.now(), envPem = config.ghl.webhookEd25519PublicKey) {
  const t = new Date(now).getTime();
  const live = GHL_ED25519_KEYS.filter((k) => !k.until || t < Date.parse(k.until));
  const retired = new Set(GHL_ED25519_KEYS.filter((k) => !live.includes(k)).map((k) => k.b64));
  const keys = live.map((k) => pemOf(k.b64));
  const env = bodyOf(envPem);
  // Rebuilt from its base64 body, so a key pasted onto one line still loads.
  if (env && !retired.has(env) && !live.some((k) => k.b64 === env)) keys.push(pemOf(env));
  return keys;
}

/** Pure: does this base64 signature of `rawBody` verify against any of `pems`? Never throws. */
export function verifyEd25519With(rawBody, sigB64, pems) {
  const sig = Buffer.from(String(sigB64 || ''), 'base64');
  for (const pem of pems) {
    try {
      // Ed25519 uses no separate digest algorithm — pass null.
      if (crypto.verify(null, rawBody, crypto.createPublicKey(pem), sig)) return true;
    } catch (err) {
      logger.error({ err }, 'webhook: Ed25519 key could not be used');
    }
  }
  return false;
}

// Ed25519 verification of X-GHL-Signature (base64) against the raw body.
function verifyEd25519(req) {
  const sig = req.get('x-ghl-signature');
  if (!sig) return null; // signal "not applicable" so caller can try legacy

  if (!req.rawBody) {
    logger.error('webhook: rawBody missing — express.json verify hook not wired');
    return false;
  }
  return verifyEd25519With(req.rawBody, sig, ed25519KeysAt());
}

// Legacy RSA-SHA256 verification of X-WH-Signature (base64) against the raw body.
function verifyRsa(req) {
  const sig = req.get('x-wh-signature');
  if (!sig) return null;

  if (!config.ghl.webhookPublicKey) {
    if (config.nodeEnv === 'production') {
      logger.error('webhook: GHL_WEBHOOK_PUBLIC_KEY not configured — rejecting');
      return false;
    }
    logger.warn('webhook: GHL_WEBHOOK_PUBLIC_KEY not configured — allowing in dev mode');
    return true;
  }
  if (!req.rawBody) {
    logger.error('webhook: rawBody missing — express.json verify hook not wired');
    return false;
  }
  try {
    const verifier = crypto.createVerify('SHA256');
    verifier.update(req.rawBody);
    verifier.end();
    return verifier.verify(config.ghl.webhookPublicKey, sig, 'base64');
  } catch (err) {
    logger.error({ err }, 'webhook: RSA signature verification threw');
    return false;
  }
}

// Verify a GHL webhook. Prefers Ed25519 (X-GHL-Signature); falls back to the
// legacy RSA header only when no Ed25519 signature is present.
export function verifyGhlWebhook(req) {
  const ed = verifyEd25519(req);
  if (ed !== null) return ed; // X-GHL-Signature present → its result is authoritative

  const rsa = verifyRsa(req);
  if (rsa !== null) return rsa;

  // Neither header present.
  logger.warn('webhook: no signature header (x-ghl-signature or x-wh-signature)');
  return false;
}
