// Edge-runtime Firebase ID token verifier.
// Verifies via Google's public x509 certs using JOSE. Caches certs for 1h.
import { importX509, jwtVerify } from 'jose';

const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let _cache = { fetched: 0, keys: {} };

export class EdgeAuthError extends Error {
  constructor(msg, status = 401) { super(msg); this.status = status; }
}

async function loadCerts() {
  const now = Date.now();
  if (_cache.fetched && now - _cache.fetched < 60 * 60 * 1000) return _cache.keys;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new EdgeAuthError('cert_fetch_failed', 500);
  const certs = await res.json();
  const keys = {};
  for (const [kid, pem] of Object.entries(certs)) {
    keys[kid] = await importX509(pem, 'RS256');
  }
  _cache = { fetched: now, keys };
  return keys;
}

function projectIdFromEnv() {
  const pid = process.env.FIREBASE_ADMIN_PROJECT_ID || process.env.PUBLIC_FIREBASE_PROJECT_ID;
  if (!pid) throw new EdgeAuthError('no_project_id', 500);
  return pid;
}

export async function verifyFirebaseIdToken(token) {
  const projectId = projectIdFromEnv();
  const keys = await loadCerts();
  const header = JSON.parse(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
  const key = keys[header.kid];
  if (!key) throw new EdgeAuthError('unknown_kid');
  let payload;
  try {
    ({ payload } = await jwtVerify(token, key, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ['RS256'],
    }));
  } catch { throw new EdgeAuthError('invalid_token'); }
  if (!payload.sub) throw new EdgeAuthError('no_subject');
  return { uid: payload.sub, email: payload.email, claims: payload };
}

export async function requireUserEdge(req) {
  const auth = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/.exec(auth);
  if (!m) throw new EdgeAuthError('missing_token');
  return await verifyFirebaseIdToken(m[1]);
}

export function corsHeadersEdge(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers.get('origin') || '';
  const ok = allowed.length > 0 && allowed.includes(origin);
  const headers = {
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
  if (ok) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export function edgeJson(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}

export function handleEdgeError(err, req) {
  const cors = corsHeadersEdge(req);
  if (err instanceof EdgeAuthError) return edgeJson(err.status, { error: err.message }, cors);
  console.error('[edge]', err);
  return edgeJson(500, { error: 'internal_error' }, cors);
}
