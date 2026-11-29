// /internal — for us, not for clients. Every call needs the
// `X-Internal-Key` header to equal INTERNAL_API_KEY; with no key configured
// the whole router answers 503, so it is off unless deliberately set up.
//
//   GET /internal/features/:locationId/:feature
//   PUT /internal/features/:locationId/:feature   { enabled, userIds?, by? }
//
// The same switch is on the command line: `npm run ops:enable`.

import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { FEATURES, setFeature, getFeatureRow } from '../services/locationFeatures.js';

export const internalRouter = express.Router();

export function keyMatches(given, expected) {
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

internalRouter.use((req, res, next) => {
  if (!config.internalApiKey) return res.status(503).json({ error: 'Internal API is not configured' });
  if (!keyMatches(req.get('x-internal-key'), config.internalApiKey)) {
    logger.warn({ path: req.path, ip: req.ip }, 'internal: refused — wrong or missing key');
    return res.status(401).json({ error: 'unauthorised' });
  }
  return next();
});

const LOCATION_RE = /^[A-Za-z0-9]{10,40}$/;

function checkParams(req, res) {
  const { locationId, feature } = req.params;
  if (!LOCATION_RE.test(locationId)) { res.status(400).json({ error: 'locationId looks wrong' }); return false; }
  if (!FEATURES.includes(feature)) { res.status(400).json({ error: `feature is one of: ${FEATURES.join(', ')}` }); return false; }
  return true;
}

internalRouter.get('/features/:locationId/:feature', async (req, res, next) => {
  if (!checkParams(req, res)) return undefined;
  try {
    const row = await getFeatureRow(req.params.locationId, req.params.feature);
    return res.json(row || { location_id: req.params.locationId, feature: req.params.feature, enabled: false, user_ids: [] });
  } catch (err) { return next(err); }
});

internalRouter.put('/features/:locationId/:feature', async (req, res, next) => {
  if (!checkParams(req, res)) return undefined;
  const { enabled, userIds, by } = req.body || {};
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled is true or false' });
  if (userIds !== undefined && !Array.isArray(userIds)) return res.status(400).json({ error: 'userIds is a list of GHL user ids' });
  try {
    const row = await setFeature(req.params.locationId, req.params.feature, {
      enabled, userIds, by: typeof by === 'string' ? by.slice(0, 80) : 'internal api'
    });
    logger.notice({ locationId: row.location_id, feature: row.feature, enabled: row.enabled, users: row.user_ids.length }, 'internal: feature switched');
    return res.json(row);
  } catch (err) { return next(err); }
});
