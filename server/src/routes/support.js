// routes/support.js — Support Hub (services/supportHub.js, migration 153).
//
// TWO WAYS IN, one set of routes:
//
//   The Support Hub tab — a person signed in to the dashboard (Bearer
//   session). Posts they write are "By hand".
//
//   The EGJ MCP — a person's Claude. The MCP server calls us with
//   X-Internal-Key (INTERNAL_API_KEY), the sub-account in X-Location-Id and
//   the signed-in GHL user in X-User-Id; posts are "Claude". X-User-Name,
//   X-User-Email and X-User-Type (URI-encoded) are only used when our users
//   table has no row for that user yet.
//
// THE SWITCH (`npm run feature -- <loc> support --users …`):
//   - the tab: only the people named on it, in that sub-account.
//   - the EGJ MCP: anyone's Claude in a sub-account where it is switched on.
//     What each call may then do is decided below (a client changes only
//     their own steps, only Evergreen Junction writes tutorials, …).
// Hiding the tab is not the guard: the server refuses everyone else.
//
//   GET   /api/support/state                   systems, requests, tutorials, people, me
//   GET   /api/support/my-steps                steps waiting on me
//   GET   /api/support/systems/:id             one system, its requests and change log
//   POST  /api/support/systems                 { title, systemType, whatItDoes, goal, people[], instructionsLink?, linkedTutorials? }
//   PATCH /api/support/systems/:id             { status?, people?|addPeople?|removePeople?, title?, … }
//   GET   /api/support/requests/:id            one request: posts, steps, system, tutorials
//   POST  /api/support/requests                { systemId, title, requestType, description, steps[]?, linkedTutorials?, attachments?, links? }
//   PATCH /api/support/requests/:id            { title?, linkedTutorials? }
//   POST  /api/support/requests/:id/posts      { description, title?, attachments?, links? }
//   POST  /api/support/requests/:id/complete   (no body) every open step Done, request Completed
//   POST  /api/support/uploads                 multipart `files` → { attachments } (ids for a post's `attachments`)
//   POST  /api/support/requests/:id/steps      { side, personId?, description, title? }
//   PATCH /api/support/steps/:id               { status?, description? }
//   GET   /api/support/tutorials?query=&section=
//   POST  /api/support/tutorials               Evergreen Junction only
//   PATCH /api/support/tutorials/:id           Evergreen Junction only

import express from 'express';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { requireSession } from './auth.js';
import { keyMatches } from './internal.js';
import { hasFeature, subAccountHas } from '../services/locationFeatures.js';
import * as hub from '../services/supportHub.js';
import { uploadMiddleware, uploadErrorMessage, storeUploads, discardIncoming, FileError } from '../services/supportFiles.js';

export const supportRouter = express.Router();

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

// Sign-in: the internal key (EGJ MCP) or a dashboard session.
supportRouter.use((req, res, next) => {
  const key = req.get('x-internal-key');
  if (key === undefined) {
    req.supportVia = 'By hand';
    return requireSession(req, res, next);
  }
  if (!config.internalApiKey) return res.status(503).json({ error: 'Internal API is not configured' });
  if (!keyMatches(key, config.internalApiKey)) {
    logger.warn({ path: req.path, ip: req.ip }, 'support: refused — wrong internal key');
    return res.status(401).json({ error: 'unauthorised' });
  }
  const who = internalCaller(req.headers);
  if (who.error) return res.status(400).json({ error: who.error });
  // Shaped like a session, so the audit log records the user (auditLog.js).
  req.session = { locationId: who.locationId, userId: who.userId, via: 'egj-mcp' };
  req.locationId = who.locationId;
  req.supportVia = 'Claude';
  req.supportHints = who.hints;
  return next();
});

// The switch, and who the actor is.
supportRouter.use(async (req, res, next) => {
  try {
    const userId = req.session?.userId;
    const viaMcp = req.supportVia === 'Claude';
    const on = viaMcp
      ? await subAccountHas(req.locationId, 'support')
      : await hasFeature(req.locationId, 'support', userId);
    if (!on) {
      return res.status(403).json({
        error: viaMcp
          ? 'Support Hub is not switched on in this sub-account.'
          : 'Support Hub is not switched on for you in this sub-account.',
        reason: 'support_disabled'
      });
    }
    req.actor = await hub.resolveActor(req.locationId, userId, {
      via: req.supportVia, hints: req.supportHints || {}
    });
    return next();
  } catch (err) {
    return next(err);
  }
});

const route = (fn) => async (req, res, next) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof hub.SupportError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return next(err);
  }
};

supportRouter.get('/state', route((req) => hub.getState(req.locationId, req.actor)));
supportRouter.get('/my-steps', route((req) => hub.myOpenSteps(req.locationId, req.actor)));

supportRouter.get('/systems/:id', route((req) => hub.getSystem(req.locationId, req.params.id)));
supportRouter.post('/systems', route((req) => hub.createSystem(req.locationId, req.actor, req.body)));
supportRouter.patch('/systems/:id', route((req) => hub.updateSystem(req.locationId, req.actor, req.params.id, req.body)));

supportRouter.get('/requests/:id', route((req) => hub.getRequest(req.locationId, req.params.id)));
supportRouter.post('/requests', route((req) => hub.createRequest(req.locationId, req.actor, req.body)));
supportRouter.patch('/requests/:id', route((req) => hub.updateRequest(req.locationId, req.actor, req.params.id, req.body)));
supportRouter.post('/requests/:id/posts', route((req) => hub.addPost(req.locationId, req.actor, req.params.id, req.body)));
supportRouter.post('/requests/:id/steps', route((req) => hub.addStep(req.locationId, req.actor, req.params.id, req.body)));
supportRouter.post('/requests/:id/complete', route((req) => hub.completeRequest(req.locationId, req.actor, req.params.id)));

// Files for a post, before it is written (services/supportFiles.js). Only the
// tab sends these: a Claude sends links instead.
supportRouter.post('/uploads', (req, res, next) => {
  uploadMiddleware(req, res, async (err) => {
    if (err) {
      await discardIncoming(req.files || []);
      const known = uploadErrorMessage(err);
      if (known) return res.status(known.status).json({ error: known.message });
      return next(err);
    }
    try {
      return res.json(await storeUploads(req.locationId, req.actor, req.files || []));
    } catch (e) {
      if (e instanceof FileError) return res.status(e.status).json({ error: e.message });
      return next(e);
    }
  });
});

supportRouter.patch('/steps/:id', route((req) => hub.updateStep(req.locationId, req.actor, req.params.id, req.body)));

supportRouter.get('/tutorials', route((req) => hub.findTutorials(req.locationId, {
  query: typeof req.query.query === 'string' ? req.query.query : undefined,
  section: typeof req.query.section === 'string' ? req.query.section : undefined
})));
supportRouter.post('/tutorials', route((req) => hub.createTutorial(req.locationId, req.actor, req.body)));
supportRouter.patch('/tutorials/:id', route((req) => hub.updateTutorial(req.locationId, req.actor, req.params.id, req.body)));
