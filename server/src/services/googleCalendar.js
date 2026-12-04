// googleCalendar.js — the Operations Hub's one Google connection per
// sub-account: sign-in, the token, and the few Calendar API calls the Orders
// calendar needs (services/orderCalendar.js does the syncing).
//
// ── WHY THESE SCOPES ─────────────────────────────────────────────────
//
//   calendar.calendarlist.readonly  "See the list of Google calendars
//                                    you're subscribed to" — to offer the
//                                    calendars to pick "Orders" from.
//   calendar.events.owned           "See, create, change, and delete events
//                                    on Google calendars you own" — the
//                                    narrowest scope that can write events.
//                                    The user creates "Orders" themselves,
//                                    so they own it; calendars somebody else
//                                    shared are not offered.
//   openid email                    to show which account is connected.
//
// Nothing broader (not `calendar`, not `calendar.events`): this never needs
// to read or change anything in the user's other calendars.
//
// The refresh token goes to Vault, like the GHL one (tokenVault.js); the row
// holds only its id. The access token lives in memory for its hour.

import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { withTenant } from '../db.js';
import { logger } from '../utils/logger.js';

export const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events.owned'
];

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/calendar/v3';

export function isConfigured() {
  return Boolean(config.google.clientId && config.google.clientSecret);
}

export class GoogleError extends Error {
  constructor(message, status = 502, reason = null) { super(message); this.status = status; this.reason = reason; }
}

// ── Sign-in ──────────────────────────────────────────────────────────

/**
 * `state` carries who started the sign-in, signed, for 15 minutes: the
 * callback is a public URL, and without it anybody could attach their own
 * Google account to somebody else's sub-account.
 */
export function signState({ locationId, userId }) {
  return jwt.sign({ loc: locationId, uid: userId || null, p: 'google_calendar' }, config.session.jwtSecret, { expiresIn: '15m' });
}

export function verifyState(state) {
  try {
    const c = jwt.verify(String(state || ''), config.session.jwtSecret);
    return c?.p === 'google_calendar' && c.loc ? { locationId: c.loc, userId: c.uid || null } : null;
  } catch { return null; }
}

export function authUrl({ locationId, userId }) {
  const q = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: config.google.redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    // offline + consent: Google only sends a refresh token on a consent
    // screen, and a reconnect has to get a new one.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state: signState({ locationId, userId })
  });
  return `${AUTH_URL}?${q.toString()}`;
}

/** The email in an id_token. It came from Google over TLS, so the payload is read, not verified. */
export function emailFromIdToken(idToken) {
  try {
    const part = String(idToken || '').split('.')[1];
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))?.email || null;
  } catch { return null; }
}

async function tokenRequest(params) {
  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.google.clientId, client_secret: config.google.clientSecret, ...params })
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new GoogleError('Google refused the sign-in', 502, body?.error || null);
    err.detail = body;
    throw err;
  }
  return body;
}

/** The callback's code → the connection, stored. */
export async function completeSignIn({ locationId, userId, code }) {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: config.google.redirectUri });
  if (!t.refresh_token) throw new GoogleError('Google did not give a lasting sign-in. Try connecting again.', 502, 'no_refresh_token');
  const granted = String(t.scope || '').split(/\s+/);
  const missing = SCOPES.filter((s) => s.startsWith('https://') && !granted.includes(s));
  if (missing.length) throw new GoogleError('Calendar access was not ticked on Google\'s screen. Connect again and allow both calendar permissions.', 400, 'scope_missing');
  const email = emailFromIdToken(t.id_token);
  await withTenant(locationId, async (client) => {
    const { rows: [old] } = await client.query('SELECT refresh_token_secret_id FROM ops_google_calendar WHERE location_id = $1', [locationId]);
    let secretId = old?.refresh_token_secret_id || null;
    if (secretId) {
      await client.query('SELECT vault.update_secret($1, $2)', [secretId, t.refresh_token]);
    } else {
      const { rows: [s] } = await client.query('SELECT vault.create_secret($1, $2, $3) AS id', [
        t.refresh_token, `google_calendar_refresh_token_${locationId}`, `Google Calendar (Orders) refresh token for sub-account ${locationId}`
      ]);
      secretId = s.id;
    }
    await client.query(
      `INSERT INTO ops_google_calendar (location_id, google_email, refresh_token_secret_id, scopes, connected_by, connected_at, needs_reconnect, last_error, updated_at)
       VALUES ($1, $2, $3, $4, $5, now(), false, NULL, now())
       ON CONFLICT (location_id) DO UPDATE SET
         google_email = EXCLUDED.google_email, refresh_token_secret_id = EXCLUDED.refresh_token_secret_id,
         scopes = EXCLUDED.scopes, connected_by = EXCLUDED.connected_by, connected_at = now(),
         -- A different Google account cannot see the old one's calendar.
         calendar_id = CASE WHEN ops_google_calendar.google_email IS DISTINCT FROM EXCLUDED.google_email THEN NULL ELSE ops_google_calendar.calendar_id END,
         calendar_name = CASE WHEN ops_google_calendar.google_email IS DISTINCT FROM EXCLUDED.google_email THEN NULL ELSE ops_google_calendar.calendar_name END,
         needs_reconnect = false, last_error = NULL, updated_at = now()`,
      [locationId, email, secretId, t.scope || null, userId]
    );
  });
  tokens.set(locationId, { token: t.access_token, exp: Date.now() + (Number(t.expires_in) || 3600) * 1000 });
  return { email };
}

// ── The connection ───────────────────────────────────────────────────

export async function getConnection(locationId) {
  return withTenant(locationId, async (client) => {
    const { rows: [r] } = await client.query(
      `SELECT location_id, google_email, refresh_token_secret_id, calendar_id, calendar_name, connected_by, connected_at,
              needs_reconnect, last_sync_at, last_error
         FROM ops_google_calendar WHERE location_id = $1`, [locationId]);
    return r || null;
  });
}

export async function setConnectionState(locationId, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  await withTenant(locationId, (client) => client.query(
    `UPDATE ops_google_calendar SET ${sets}, updated_at = now() WHERE location_id = $1`,
    [locationId, ...keys.map((k) => fields[k])]
  ));
}

/** Sign out: revoke at Google, drop the secret. Events already made stay in the calendar. */
export async function disconnect(locationId) {
  const token = await withTenant(locationId, async (client) => {
    const { rows: [r] } = await client.query('SELECT refresh_token_secret_id FROM ops_google_calendar WHERE location_id = $1', [locationId]);
    if (!r?.refresh_token_secret_id) return null;
    const { rows: [s] } = await client.query('SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = $1', [r.refresh_token_secret_id]);
    await client.query('DELETE FROM vault.secrets WHERE id = $1', [r.refresh_token_secret_id]);
    await client.query(
      `UPDATE ops_google_calendar SET refresh_token_secret_id = NULL, google_email = NULL, scopes = NULL, calendar_id = NULL,
              calendar_name = NULL, needs_reconnect = false, last_error = NULL, updated_at = now() WHERE location_id = $1`, [locationId]);
    return s?.decrypted_secret || null;
  });
  tokens.delete(locationId);
  if (token) {
    await fetch(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
      .catch((err) => logger.warn({ err, locationId }, 'google: revoke failed'));
  }
}

// ── Access token ─────────────────────────────────────────────────────

const tokens = new Map();

async function accessToken(locationId) {
  const cached = tokens.get(locationId);
  if (cached && cached.exp - 60_000 > Date.now()) return cached.token;
  const refresh = await withTenant(locationId, async (client) => {
    const { rows: [r] } = await client.query(
      `SELECT s.decrypted_secret FROM ops_google_calendar g
         JOIN vault.decrypted_secrets s ON s.id = g.refresh_token_secret_id
        WHERE g.location_id = $1`, [locationId]);
    return r?.decrypted_secret || null;
  });
  if (!refresh) throw new GoogleError('No Google account is connected', 409, 'not_connected');
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh });
    tokens.set(locationId, { token: t.access_token, exp: Date.now() + (Number(t.expires_in) || 3600) * 1000 });
    return t.access_token;
  } catch (err) {
    if (err.reason === 'invalid_grant') {
      await setConnectionState(locationId, { needs_reconnect: true, last_error: 'Google signed this account out. Connect it again.' }).catch(() => {});
      throw new GoogleError('Google signed this account out. Connect it again on Set up.', 409, 'reconnect');
    }
    throw err;
  }
}

async function api(locationId, method, path, body) {
  const token = await accessToken(locationId);
  const resp = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (resp.status === 204) return null;
  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    if (resp.status === 401) tokens.delete(locationId);
    const err = new GoogleError(data?.error?.message || `Google answered ${resp.status}`, resp.status);
    err.googleStatus = resp.status;
    throw err;
  }
  return data;
}

// ── Calendar API ─────────────────────────────────────────────────────

/** Calendars the connected account owns: the ones events.owned can write to. */
export async function listOwnedCalendars(locationId) {
  const out = [];
  let pageToken = null;
  do {
    const q = new URLSearchParams({ minAccessRole: 'owner', maxResults: '250', ...(pageToken ? { pageToken } : {}) });
    const page = await api(locationId, 'GET', `/users/me/calendarList?${q}`);
    for (const c of page?.items || []) {
      out.push({ id: c.id, name: c.summaryOverride || c.summary || c.id, primary: c.primary === true, colour: c.backgroundColor || null });
    }
    pageToken = page?.nextPageToken || null;
  } while (pageToken);
  return out;
}

const enc = encodeURIComponent;
export const insertEvent = (loc, calendarId, event) => api(loc, 'POST', `/calendars/${enc(calendarId)}/events`, event);
export const patchEvent = (loc, calendarId, eventId, event) => api(loc, 'PATCH', `/calendars/${enc(calendarId)}/events/${enc(eventId)}`, event);
export async function deleteEvent(loc, calendarId, eventId) {
  try { await api(loc, 'DELETE', `/calendars/${enc(calendarId)}/events/${enc(eventId)}`); }
  catch (err) { if (err.googleStatus !== 404 && err.googleStatus !== 410) throw err; }
}
