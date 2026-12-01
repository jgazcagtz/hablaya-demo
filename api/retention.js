import { corsHeaders, handleError, jsonResponse, requireUser } from '../lib/auth-node.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { getRetentionStatus, startRetentionChallenge, stopRetentionChallenge } from '../lib/retention-email.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  try {
    const user = await requireUser(req);
    if (req.method === 'GET') {
      return jsonResponse(res, 200, await getRetentionStatus(user.uid), corsHeaders(req));
    }
    if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    if (body.action === 'start') {
      await consumeIPSafe(req, { bucket: 'retention_start', limit: 20, windowSec: 86400 });
      const result = await startRetentionChallenge(user.uid, body);
      return jsonResponse(res, 200, result, corsHeaders(req));
    }
    if (body.action === 'stop') {
      const result = await stopRetentionChallenge(user.uid);
      return jsonResponse(res, 200, result, corsHeaders(req));
    }
    return jsonResponse(res, 400, { error: 'invalid_action' }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}
