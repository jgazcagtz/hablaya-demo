// Edge-runtime-safe CORS helper.
//
// Edge functions can't import lib/auth-node.js (it pulls firebase-admin which
// requires the Node runtime). This is a minimal mirror of the same allowlist
// policy: Access-Control-Allow-Origin is echoed only when the request's
// origin appears in ALLOWED_ORIGINS (CSV env var); otherwise the header is
// omitted so the browser blocks the response. Vary: Origin keeps any caching
// layer from serving the wrong allowlist entry to a different origin.

export function corsHeadersEdge(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers.get('origin') || '';
  const ok = allowed.length > 0 && allowed.includes(origin);
  const headers = {
    'Access-Control-Allow-Credentials': 'false',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Language',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
  if (ok) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

// Helper: short-circuit OPTIONS preflight on Edge routes.
export function preflightEdge(req) {
  if (req.method !== 'OPTIONS') return null;
  return new Response(null, { status: 204, headers: corsHeadersEdge(req) });
}
