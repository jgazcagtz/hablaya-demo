// Edge runtime — liveness + optional deep upstream probes.
//
//   GET /api/health
//     → 200 { ok: true, ts } in single-digit ms. Used by external uptime
//       monitors and Vercel itself to determine pod health.
//
//   GET /api/health?deep=1  + header `X-Cron-Secret: $CRON_SECRET`
//     → 200 { ok, providers: { glm, deepseek }, latencyMs }
//       Pings each LLM provider's models endpoint with a 1500ms timeout.
//       Returns a per-provider { ok, status, latencyMs } map without exposing
//       the actual response body. Admin-gated via the same shared secret we
//       use for the leagues-rollover cron — no Firebase token verification
//       on Edge.
//
// Why Edge: the cheap path is invoked thousands of times per day; Edge is
// faster and cheaper than a Node serverless function for a JSON 200.

export const config = { runtime: 'edge' };

import { corsHeadersEdge, preflightEdge } from '../lib/cors-edge.js';

// Constant-time string comparison for shared-secret checks. The Edge runtime
// doesn't ship `crypto.timingSafeEqual` from `node:crypto`, so we roll a
// minimal length-checked XOR loop. Length mismatch returns false immediately
// — that's not a timing leak that helps an attacker (the secret is fixed
// length on our side), it just avoids comparing past the buffer end.
function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const PROVIDERS = [
  { name: 'glm',      url: 'https://api.z.ai/api/coding/paas/v4/models', keyEnv: 'GLM_API_KEY' },
  { name: 'deepseek', url: 'https://api.deepseek.com/v1/models', keyEnv: 'DEEPSEEK_API_KEY' },
];

async function probeProvider({ name, url, keyEnv }) {
  const key = (typeof process !== 'undefined' ? process.env?.[keyEnv] : undefined);
  if (!key) return { name, ok: false, status: 0, error: 'missing_key' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1500);
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${key}` },
      signal: ctrl.signal,
    });
    return { name, ok: res.ok, status: res.status, latencyMs: Date.now() - t0 };
  } catch (e) {
    return { name, ok: false, status: 0, error: e?.name === 'AbortError' ? 'timeout' : 'fetch_failed', latencyMs: Date.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req) {
  const pre = preflightEdge(req);
  if (pre) return pre;
  const cors = corsHeadersEdge(req);
  const url = new URL(req.url);
  const deep = url.searchParams.get('deep') === '1';

  if (!deep) {
    return new Response(JSON.stringify({ ok: true, ts: Date.now() }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  // Deep probe — admin only. We use the same shared secret pattern as the
  // leagues cron rather than Firebase token verification, since this endpoint
  // is for ops monitoring (curl-able from a runbook) rather than user UI.
  const providedSecret = req.headers.get('x-cron-secret') || '';
  const expectedSecret = process.env.CRON_SECRET || '';
  if (!expectedSecret || !constantTimeEqual(providedSecret, expectedSecret)) {
    return new Response(JSON.stringify({ error: 'forbidden' }), {
      status: 403,
      headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  const t0 = Date.now();
  const results = await Promise.all(PROVIDERS.map(probeProvider));
  const providers = Object.fromEntries(results.map((r) => [r.name, r]));
  const allOk = results.every((r) => r.ok);

  return new Response(JSON.stringify({
    ok: allOk,
    ts: Date.now(),
    latencyMs: Date.now() - t0,
    providers,
  }), {
    status: allOk ? 200 : 503,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
