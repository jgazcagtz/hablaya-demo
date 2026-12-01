// Auth helpers for Node-runtime API routes.
import { adminAuth } from './firebase-admin.js';
import { logError } from './logger.js';

export class AuthError extends Error {
  constructor(msg, status = 401, detail = null) {
    super(msg);
    this.status = status;
    this.detail = detail;
  }
}
// Server is misconfigured (missing FIREBASE_ADMIN_* env vars, etc).
// 503 — distinct from 401 so a deploy operator can tell at a glance whether
// the user's session is bad or the server itself can't validate any token.
export class ConfigError extends Error {
  constructor(msg = 'auth_misconfigured', detail = null) {
    super(msg);
    this.status = 503;
    this.detail = detail;
  }
}

export function isFirebaseCredentialError(err) {
  const code = err?.code ?? err?.status ?? err?.errorInfo?.code;
  const text = `${err?.details || ''} ${err?.message || ''}`.toLowerCase();
  return (
    code === 16
    || code === '16'
    || code === 'UNAUTHENTICATED'
    || (
      text.includes('invalid authentication credentials')
      && text.includes('oauth 2 access token')
    )
  );
}

function readBearer(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/.exec(h);
  if (!m) throw new AuthError('missing_token');
  return m[1];
}

export async function requireUser(req) {
  const token = readBearer(req);
  // Resolve the admin SDK lazily so we can distinguish a misconfig (env
  // vars missing) from an invalid_token (verification failed). Both used
  // to collapse to the same 401 with no logging.
  let auth;
  try { auth = adminAuth(); }
  catch (e) {
    console.error('[auth] admin_init_failed', e?.code || '', e?.message || '');
    throw new ConfigError('auth_misconfigured', { reason: e?.message || 'admin_init_failed' });
  }
  let decoded;
  try {
    decoded = await auth.verifyIdToken(token);
  } catch (e) {
    // Surface the underlying Firebase error code (e.g. `auth/id-token-expired`,
    // `auth/argument-error`, `auth/id-token-revoked`) to the response so we
    // can diagnose project-mismatch vs expiry vs malformed-token without
    // tailing logs. Never include the token itself.
    const code = e?.code || e?.errorInfo?.code || 'unknown';
    console.error('[auth] verifyIdToken_failed', code, e?.message || '');
    throw new AuthError('invalid_token', 401, { code });
  }
  return { uid: decoded.uid, email: decoded.email, claims: decoded };
}

// Production deploys MUST set ALLOWED_ORIGINS. Without it, cross-origin
// responses omit Access-Control-Allow-Origin (fail-closed) while same-origin
// browser requests still work. Fail at module-load in prod so the misconfig
// surfaces during deploy instead of as mysterious CORS failures hours later.
if (process.env.VERCEL_ENV === 'production' && !process.env.ALLOWED_ORIGINS) {
  throw new Error('[auth] ALLOWED_ORIGINS must be set in production. Provide a comma-separated list of allowed origins in Vercel env vars.');
}
if (!process.env.ALLOWED_ORIGINS) {
  console.error('[auth] ALLOWED_ORIGINS is not set — CORS fails closed for all cross-origin requests.');
}

export function corsHeaders(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers?.origin || req.headers?.Origin || '';
  const ok = allowed.length > 0 && allowed.includes(origin);
  const headers = {
    'Access-Control-Allow-Credentials': 'false',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Language',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Vary': 'Origin',
  };
  if (ok) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export function jsonResponse(res, status, body, extraHeaders = {}) {
  res.statusCode = status;
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export function handleError(err, req, res) {
  const headers = corsHeaders(req);
  if (err instanceof AuthError) {
    const body = err.detail ? { error: err.message, ...err.detail } : { error: err.message };
    return jsonResponse(res, err.status, body, headers);
  }
  if (err instanceof ConfigError) {
    const body = err.detail ? { error: err.message, ...err.detail } : { error: err.message };
    return jsonResponse(res, err.status, body, headers);
  }
  if (isFirebaseCredentialError(err)) {
    logError('firebase-admin', 'credentials_rejected', {
      path: req?.url || null,
      code: err?.code ?? err?.status ?? err?.errorInfo?.code ?? null,
      details: err?.details || null,
    });
    return jsonResponse(res, 503, {
      error: 'auth_misconfigured',
      reason: 'firebase_admin_credentials_rejected',
    }, headers);
  }
  // Generic gate for any error tagged with an explicit HTTP status (e.g.
  // BodyTooLargeError, InvalidJsonError from lib/http.js). Keeps the special
  // cases above for backwards-compat detail shapes; everything else with a
  // numeric .status gets a clean { error } body.
  if (err && typeof err.status === 'number' && err.status >= 400 && err.status < 600) {
    const body = { error: err.message || 'error' };
    if (err.detail && typeof err.detail === 'object') Object.assign(body, err.detail);
    if (err.limit != null) body.limit = err.limit;
    return jsonResponse(res, err.status, body, headers);
  }
  console.error('[api]', err);
  return jsonResponse(res, 500, { error: 'internal_error' }, headers);
}
