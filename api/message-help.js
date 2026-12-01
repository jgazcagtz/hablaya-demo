// Auxiliary help never creates a conversation, practice receipt, or XP event.
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { readBody } from '../lib/http.js';
import { consume } from '../lib/ratelimit.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { getProfile } from '../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../lib/entitlements.js';
import { chatText } from '../lib/providers.js';
import { messageHelpError, validateMessageHelpRequest, messageHelpMessages, parseMessageHelpOutput } from '../lib/message-help.js';

function checkOrigin(req) {
  const origin = req.headers?.origin || '';
  if (!origin) return; // Bearer-authenticated non-browser clients have no ambient cookie credentials.
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean);
  const host = req.headers?.host;
  let sameOrigin = false;
  try { sameOrigin = Boolean(host && new URL(origin).host === host); } catch {}
  if (!sameOrigin && !allowed.includes(origin)) throw messageHelpError('origin_not_allowed', 403);
}

export default async function handler(req, res) {
  const headers = { ...corsHeaders(req), 'Cache-Control': 'no-store' };
  if (req.method === 'OPTIONS') { res.statusCode = 204; for (const [key, value] of Object.entries(headers)) res.setHeader(key, value); return res.end(); }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, headers);
  try {
    const user = await requireUser(req);
    checkOrigin(req);
    const request = validateMessageHelpRequest(await readBody(req));
    await consumeIPSafe(req, { bucket: 'message_help', limit: 60, windowSec: 60 });
    const profile = await getProfile(user.uid, { requireLanguageAccess: true });
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: request.language, allowLock: false, source: 'message_help' });
    await consume({ uid: user.uid, bucket: 'message_help_daily', limit: 200 });
    let output;
    try {
      output = await chatText({ task: 'chat_foreground', messages: messageHelpMessages(request), temperature: 0.2,
        maxTokens: request.action === 'translate' ? 6000 : 1800, timeoutMs: 15000 });
    } catch { throw messageHelpError('help_unavailable', 502); }
    return jsonResponse(res, 200, parseMessageHelpOutput(output, request), headers);
  } catch (error) { return handleError(error, req, res); }
}
