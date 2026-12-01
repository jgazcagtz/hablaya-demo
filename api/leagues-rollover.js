// Node runtime — weekly cron rollover.
//
// Triggered by Vercel Cron (configured in vercel.json). The Vercel platform
// hits this endpoint with the header `User-Agent: vercel-cron/1.0` from
// internal IPs only, but as defense-in-depth we also require the
// `CRON_SECRET` env var as a Bearer token. Both must match before we
// touch any data.

import { corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { isCronAuthorized } from '../lib/cronAuth.js';
import { rolloverWeek, weekKeyFor } from '../lib/leagues.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    if (!isCronAuthorized(req, 'leagues-rollover')) {
      return jsonResponse(res, 401, { error: 'unauthorized' }, corsHeaders(req));
    }

    // Roll over the *previous* week — the boundary the cron just crossed.
    const url = new URL(req.url, 'http://x');
    const explicitWeek = url.searchParams.get('week');
    const targetWeek = explicitWeek || weekKeyFor(new Date(Date.now() - 6 * 86400000));

    const result = await rolloverWeek(targetWeek);
    return jsonResponse(res, 200, { week: targetWeek, ...result }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
