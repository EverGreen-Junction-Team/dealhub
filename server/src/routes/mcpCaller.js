// routes/mcpCaller.js — the EGJ MCP (a person's Claude) on the dashboard's routes.
//
// The MCP server calls us with X-Internal-Key (INTERNAL_API_KEY), the
// sub-account in X-Location-Id and the signed-in CRM user in X-User-Id. It
// has already verified that user against the CRM (and re-checks on every
// call), so here the call is treated as that person: req.session is shaped
// like a dashboard session, so every per-user check (feature switches,
// "My jobs") and the audit log work unchanged.
//
// Without X-Internal-Key the route needs a dashboard session as before.

import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { requireSession } from './auth.js';
import { keyMatches } from './internal.js';

const LOCATION_RE = /^[A-Za-z0-9]{10,40}$/;
const USER_RE = /^[A-Za-z0-9]{5,64}$/;

function decodeHeader(value) {
  if (typeof value !== 'string' || !value) return undefined;
  try { return decodeURIComponent(value).slice(0, 200); } catch { return undefined; }
}

/** Pure: who an internal (MCP) call is for, or an error message. Exported for tests. */
export function internalCaller(headers) {
  const locationId = headers['x-location-id'];
  const userId = headers['x-user-id'];
  if (!LOCATION_RE.test(String(locationId || ''))) return { error: 'X-Location-Id is missing or looks wrong' };
  if (!USER_RE.test(String(userId || ''))) return { error: 'X-User-Id is missing or looks wrong' };
  return {
    locationId,
    userId,
    hints: {
      name: decodeHeader(headers['x-user-name']),
      email: decodeHeader(headers['x-user-email']),
      type: decodeHeader(headers['x-user-type'])
    }
  };
}

/** Middleware: a dashboard session, or the EGJ MCP with the internal key. */
export function sessionOrMcp(req, res, next) {
  const key = req.get('x-internal-key');
  if (key === undefined) return requireSession(req, res, next);
  if (!config.internalApiKey) return res.status(503).json({ error: 'Internal API is not configured' });
  if (!keyMatches(key, config.internalApiKey)) {
    logger.warn({ path: req.originalUrl, ip: req.ip }, 'mcp: refused — wrong internal key');
    return res.status(401).json({ error: 'unauthorised' });
  }
  const who = internalCaller(req.headers);
  if (who.error) return res.status(400).json({ error: who.error });
  req.session = { locationId: who.locationId, userId: who.userId, via: 'egj-mcp' };
  req.locationId = who.locationId;
  req.viaMcp = true;
  req.mcpHints = who.hints;
  return next();
}
