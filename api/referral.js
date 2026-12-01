// Node runtime — referral MVP surface.
//
//   GET  /api/referral           -> { code, url } for the signed-in learner
//                                   (materializes the inviter's code doc).
//   POST /api/referral { code }  -> claim a captured invite code once;
//                                   grants +7 streak-freeze days to both
//                                   sides. Server-owned validation, see
//                                   lib/referrals.js.
//
// No PII crosses the wire: the code is an opaque hash slice and responses
// carry counts only.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { adminAuth } from '../lib/firebase-admin.js';
import { applyReferralJoin, ensureReferralCode, isValidReferralCode } from '../lib/referrals.js';

// Verified account age for the claim window — decoded ID tokens carry no
// creation time, so the join path pays one getUser call.
async function inviteeCreatedMs(uid) {
  try {
    const record = await adminAuth().getUser(uid);
    const created = Date.parse(record?.metadata?.creationTime || '');
    return Number.isFinite(created) ? created : 0;
  } catch {
    return 0;
  }
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }
  try {
    const user = await requireUser(req);
    if (req.method === 'GET') {
      await consumeIPSafe(req, { bucket: 'referral_code', limit: 20, windowSec: 60 });
      const result = await ensureReferralCode(user.uid);
      return jsonResponse(res, 200, { ok: true, ...result }, corsHeaders(req));
    }
    await consumeIPSafe(req, { bucket: 'referral_join', limit: 10, windowSec: 60 });
    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    const code = String(body?.code || '').trim().toLowerCase();
    if (!isValidReferralCode(code)) {
      return jsonResponse(res, 400, { error: 'invalid_code' }, corsHeaders(req));
    }
    const createdMs = await inviteeCreatedMs(user.uid);
    const result = await applyReferralJoin({ inviteeUid: user.uid, code, inviteeCreatedMs: createdMs });
    const status = result.ok ? 200 : result.reason === 'self_referral' || result.reason === 'inviter_limit' ? 409 : 404;
    return jsonResponse(res, status, result, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
