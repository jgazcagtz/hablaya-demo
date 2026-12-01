import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import {
  applyPendingSupportForUser,
  sanitizeSupporterStatus,
} from '../../lib/support.js';

export default async function handler(req, res) {
  const responseHeaders = { ...corsHeaders(req), 'Cache-Control': 'no-store' };
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(responseHeaders)) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, responseHeaders);
  }

  try {
    const user = await requireUser(req);
    if (!user.email) {
      return jsonResponse(res, 400, { error: 'email_required' }, responseHeaders);
    }
    const result = await applyPendingSupportForUser(user.uid, user.email);
    return jsonResponse(res, 200, {
      ok: true,
      matched: !!result.matched,
      claimStatus: result.claimStatus || (result.matched ? 'matched' : 'not_found'),
      supporter: sanitizeSupporterStatus(result.supporter),
    }, responseHeaders);
  } catch (err) {
    if (Number(err?.status) >= 500) {
      console.error('[support-claim]', err?.message || 'support_claim_unavailable');
      return jsonResponse(res, Number(err.status) || 503, {
        error: 'support_claim_unavailable',
        retryable: true,
      }, responseHeaders);
    }
    return handleError(err, req, res);
  }
}
