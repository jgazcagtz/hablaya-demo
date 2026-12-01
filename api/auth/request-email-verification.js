import {
  corsHeaders,
  handleError,
  jsonResponse,
  requireUser,
} from '../../lib/auth-node.js';
import { requestAccountEmailVerification } from '../../lib/account-email-verification.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }
  try {
    // This endpoint deliberately accepts no email input. The verified bearer
    // uid is resolved to its current Firebase Auth record server-side.
    const user = await requireUser(req);
    const result = await requestAccountEmailVerification(user.uid, req);
    return jsonResponse(res, 200, result, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}
