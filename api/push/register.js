// Node runtime — push notification device registration.
// Native iOS/Android wrapper POSTs { token, platform } here so the server can
// store the device under users/{uid}/devices/{tokenHash} for later send-side
// fan-out. Send-side dispatch is intentionally out of scope (see plan).
//
// Tokens are hashed before becoming document IDs so a leaked Firestore export
// can't be replayed against APNs/FCM. The plaintext token stays inside the
// document so the server can still issue real pushes.

import { createHash } from 'node:crypto';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { consume, RateLimitError } from '../../lib/ratelimit.js';

const VALID_PLATFORMS = new Set(['ios', 'android', 'web']);
const MAX_TOKEN_LEN = 4096;
const REGISTER_DAILY_LIMIT = 20; // generous abuse guard; one user shouldn't have 20 devices

import { readBody as _readJson, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';

const readBody = (req) => _readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });

function tokenHash(token) {
  return createHash('sha256').update(String(token)).digest('hex').slice(0, 32);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    let body;
    try { body = await readBody(req); }
    catch { return jsonResponse(res, 400, { error: 'invalid_json' }, corsHeaders(req)); }

    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const platform = typeof body.platform === 'string' ? body.platform.trim().toLowerCase() : 'web';

    if (!token || token.length > MAX_TOKEN_LEN) {
      return jsonResponse(res, 400, { error: 'invalid_token' }, corsHeaders(req));
    }
    if (!VALID_PLATFORMS.has(platform)) {
      return jsonResponse(res, 400, { error: 'invalid_platform' }, corsHeaders(req));
    }

    try {
      await consume({ uid: user.uid, bucket: 'push_register_daily', limit: REGISTER_DAILY_LIMIT });
    } catch (e) {
      if (e instanceof RateLimitError) return jsonResponse(res, 429, { error: 'rate_limited' }, corsHeaders(req));
      throw e;
    }

    const id = tokenHash(token);
    const userAgent = (req.headers?.['user-agent'] || '').toString().slice(0, 256);
    await db().doc(`users/${user.uid}/devices/${id}`).set({
      token,
      platform,
      userAgent,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    return jsonResponse(res, 200, { ok: true, deviceId: id }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
