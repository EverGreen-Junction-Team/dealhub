import pino from 'pino';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config.js';

// Pino's default `err` serializer dumps EVERYTHING on an Error — for axios
// errors that means the full request config (including the Bearer token in
// Authorization headers), the full response object, sockets, agent state,
// circular `_redirectable` chains. ~50KB per error and a security leak.
//
// Our serializer extracts only the diagnostic bits we actually want:
//   - status / statusText (the HTTP code GHL returned)
//   - method + url (what we tried to call)
//   - message (GHL's error body message, or the JS error message)
//   - stack (top frames only, capped to 8 lines)
//
// NO headers ever — that's where Bearer tokens live.
function slimErr(err) {
  if (!err) return err;

  // A STRING, not an Error. 38 call sites pass `err: err.message`, which
  // reaches this serialiser as a bare string — it has no .name and no
  // .response, so the old code emitted {"type":"Error"} and nothing else.
  // That is literally what a halted sub-account logged: an empty error object
  // where GHL's reason should have been.
  //
  // Returning the string keeps those call sites useful without editing all
  // 38. They still lose the response body, so the fix at the call site is to
  // pass the ERROR rather than its message — but a message beats nothing.
  if (typeof err === 'string') return { type: 'Error', message: err };

  const base = {
    type: err.name || 'Error',
    message: err.message
  };
  // Axios shape: err.response + err.config
  if (err.isAxiosError || err.response || err.config) {
    base.status = err.response?.status;
    base.statusText = err.response?.statusText;
    base.method = err.config?.method?.toUpperCase();
    base.url = err.config?.url;
    // THE WHOLE RESPONSE BODY, not just data.message.
    //
    // This used to keep only `message`, which threw away everything that
    // actually explains a failure. A 401 on /notes/:id logged as
    //   {"err":{"type":"Error"}}
    // with no reason at all — and we spent a deploy assuming a missing scope
    // when GHL had almost certainly said something more specific.
    //
    // GHL is inconsistent about where it puts the reason: `message`, `msg`,
    // `error`, `error_description`, an `errors[]` array, or occasionally a
    // bare string body. Rather than guess which, keep the body.
    //
    // BOUNDED, because a body can be an entire HTML error page. 2000 chars is
    // enough for any JSON error GHL returns and small enough not to flood the
    // log; anything longer is truncated with a marker so it is obvious the
    // value was cut rather than empty.
    const body = err.response?.data;
    if (body !== undefined && body !== null) {
      if (typeof body === 'string') {
        base.ghlBody = body.length > 2000 ? body.slice(0, 2000) + '…[truncated]' : body;
      } else {
        try {
          const json = JSON.stringify(body);
          base.ghlBody = json.length > 2000 ? json.slice(0, 2000) + '…[truncated]' : json;
        } catch {
          // Circular or otherwise unserialisable — say so rather than dropping
          // it silently, which is the failure this whole block exists to fix.
          base.ghlBody = '[unserialisable response body]';
        }
      }
    }

    // The scopes GHL says the token carries. Returned on some auth failures
    // and the single most useful field for "is this a scope problem or a dead
    // token" — the question that cost a halted sub-account.
    const scope = err.response?.data?.scope || err.response?.headers?.['x-oauth-scopes'];
    if (scope) base.ghlScopes = scope;

    // Rate-limit headers, so a 429 says how long to wait rather than just
    // that it happened.
    const h = err.response?.headers || {};
    if (h['x-ratelimit-remaining'] !== undefined) {
      base.rateRemaining = h['x-ratelimit-remaining'];
    }
    if (h['retry-after'] !== undefined) base.retryAfter = h['retry-after'];
  }
  // NOT `else if` — an axios error can carry a code too (ECONNREFUSED,
  // ETIMEDOUT), and the old chain dropped it whenever a response existed.
  if (err.code) base.code = err.code;
  // Trim stack — first 8 lines is plenty
  if (err.stack) base.stack = err.stack.split('\n').slice(0, 8).join('\n');
  return base;
}

// LEVELS. The default is `error`: production keeps errors only. `notice`
// (35, between info and warn) still exists for the events worth seeing when
// digging — installs, writes to GHL, daily job summaries — and LOG_LEVEL=
// notice, info or debug brings them back for a while.
// A webhook EVENT or PAYLOAD as a short summary, never the whole thing.
//
// Twenty-odd call sites log `{ event }` when a webhook cannot be processed
// ("missing contact id — dropping"), and a GHL event is a few KB of contact
// details, custom fields and message bodies. The whole payload is already
// archived in ghl_raw, findable by webhookId — so the log keeps what
// identifies it and what is needed to see why it was dropped: its type, its
// ids and which fields it had.
export function slimEvent(e) {
  if (!e || typeof e !== 'object') return e;
  const out = {
    type: e.type || e.event || e.eventType,
    webhookId: e.webhookId || e.eventId,
    id: e.id,
    locationId: e.locationId || e.location_id,
    keys: Object.keys(e).slice(0, 40)
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

// ── WHERE A LOG LINE CAME FROM ───────────────────────────────────────
//
// Production keeps errors only (LOG_LEVEL, default `error`), and every
// line says which sub-account and which request it belongs to, so an error
// can be traced without searching around it:
//   {"level":50,"time":…,"locationId":"BflM…","route":"PATCH /api/ops/jobs/:id","msg":"…","err":{…}}
// The request is remembered for the life of its async work (logContext,
// set first thing in index.js), and the sub-account read from it when a
// line is written — after sign-in has put it on req — so no call site has
// to pass it. A line that names its own locationId keeps it. Background
// jobs (crons) have no request: they name the sub-account themselves.
//
// WEBHOOKS: one short line. GHL sends hundreds a day; an error there keeps
// the sub-account, the event and the reason in one line — no stack, no
// response body, no payload.

export const logContext = new AsyncLocalStorage();

/** Express middleware: remember the request for every log line it causes. */
export function logContextMiddleware(req, _res, next) {
  logContext.run({ req }, next);
}

const pathOf = (req) => String(req.originalUrl || req.url || '').split('?')[0];
const isWebhook = (req) => pathOf(req).startsWith('/webhooks');

/** Pure: the sub-account and request a log line belongs to. Exported for tests. */
export function requestFields(req) {
  if (!req) return {};
  const body = req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : {};
  const out = {
    locationId: req.locationId || req.session?.locationId || body.locationId || body.location_id || req.query?.locationId || undefined,
    route: `${req.method} ${pathOf(req)}`
  };
  if (!out.locationId) delete out.locationId;
  return out;
}

/** Pure: an error as one short string, for webhook lines. Exported for tests. */
export function oneLineErr(err) {
  if (!err) return err;
  if (typeof err === 'string') return err.slice(0, 300);
  const status = err.response?.status;
  const d = err.response?.data;
  const crm = d && typeof d === 'object' ? (Array.isArray(d.message) ? d.message.join('; ') : (d.message || d.msg || d.error)) : (typeof d === 'string' ? d : null);
  return [status, err.message, crm && crm !== err.message ? `CRM: ${crm}` : null].filter(Boolean).join(' · ').slice(0, 300);
}

/** Pure: a webhook log object cut to one line. Exported for tests. */
export function slimWebhookLine(obj) {
  const o = { ...obj };
  if (o.err) o.err = oneLineErr(o.err);
  if (o.event && typeof o.event === 'object') { o.eventType = o.eventType || o.event.type; delete o.event; }
  delete o.payload;
  delete o.body;
  delete o.stack;
  return o;
}

export const logger = pino({
  level: config.logLevel,
  mixin() {
    return requestFields(logContext.getStore()?.req);
  },
  hooks: {
    logMethod(args, method) {
      const req = logContext.getStore()?.req;
      if (req && isWebhook(req) && args[0] && typeof args[0] === 'object' && !(args[0] instanceof Error)) {
        args[0] = slimWebhookLine(args[0]);
      } else if (req && isWebhook(req) && args[0] instanceof Error) {
        args[0] = { err: oneLineErr(args[0]) };
      }
      return method.apply(this, args);
    }
  },
  customLevels: { notice: 35 },
  base: { service: 'pipelinepulse-server' },
  serializers: {
    err: slimErr,
    event: slimEvent,
    payload: slimEvent
  },
  // Belt-and-braces: even if a Bearer somehow slipped into a log call,
  // pino's redact masks it. Path is `*.authorization` (case-insensitive in
  // pino since v8) so it covers headers anywhere in the structure.
  redact: {
    paths: [
      'err.config.headers.Authorization',
      'err.config.headers.authorization',
      'err.request.headers.Authorization',
      'err.request._header',
      '*.headers.Authorization',
      '*.headers.authorization',
      // Top-level too: '*.headers.x' requires a wrapper level, so a log call
      // passing { headers } directly was NOT matched. Caught by the test in
      // utils/__tests__/redact.test.mjs.
      'headers.Authorization',
      'headers.authorization',
      // TOKEN FIELDS, not just headers.
      //
      // The paths above only ever covered headers, so a log call that passed a
      // token as a plain field — logger.warn({ tokens }) in the OAuth callback
      // did exactly this — wrote it in clear. These cover the field names our
      // token objects and the installs row actually use, at the top level and
      // one level down.
      'accessToken', 'refreshToken', 'access_token', 'refresh_token',
      '*.accessToken', '*.refreshToken', '*.access_token', '*.refresh_token',
      'tokens', 'install.access_token', 'install.refresh_token'
    ],
    censor: '[REDACTED]'
  },
  transport: config.nodeEnv === 'development'
    ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss', customLevels: 'trace:10,debug:20,info:30,notice:35,warn:40,error:50,fatal:60' } }
    : undefined
});
