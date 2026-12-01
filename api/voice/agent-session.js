// Node runtime - optional ElevenAgents coach pilot.
// Mints a signed URL for authenticated learners without exposing ELEVENLABS_API_KEY
// or the configured provider agent id to the browser.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { pickAllowed } from '../../lib/languages.js';
import { getProfile } from '../../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../../lib/entitlements.js';
import {
  createAgentCoachSession,
  elevenLabsAgentCoachEnabled,
} from '../../lib/elevenlabs.js';
import { logError } from '../../lib/logger.js';

const CLIENT_TOOL_ALLOWLIST = Object.freeze([
  'openPracticeActivity',
  'startGameMode',
  'saveWeakWord',
]);

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'voice_agent_session', limit: 12, windowSec: 60 });
    if (!elevenLabsAgentCoachEnabled()) {
      return jsonResponse(res, 503, { error: 'agent_coach_disabled' }, corsHeaders(req));
    }

    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    const language = pickAllowed(String(body?.language || '').slice(0, 5), 'en');
    const level = String(body?.level || 'A2').trim().slice(0, 8) || 'A2';
    const profile = await getProfile(user.uid);
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: language, allowLock: false, source: 'agent_coach' });

    let session;
    try {
      session = await createAgentCoachSession({ includeConversationId: true });
    } catch (e) {
      if (e?.code === 'agent_coach_not_configured') {
        return jsonResponse(res, 503, { error: 'agent_coach_not_configured' }, corsHeaders(req));
      }
      if (e?.code === 'missing_elevenlabs_key') {
        return jsonResponse(res, 503, { error: 'agent_coach_unavailable' }, corsHeaders(req));
      }
      logError('voice', 'agent_session_failed', {
        status: e?.status || null,
        code: e?.code || null,
        err: e?.message || e,
      });
      return jsonResponse(res, 502, { error: 'agent_coach_session_failed', retryable: true }, corsHeaders(req));
    }

    return jsonResponse(res, 200, {
      ok: true,
      mode: 'coach',
      signedUrl: session.signedUrl,
      conversationId: session.conversationId || null,
      expiresInSec: session.expiresInSec || undefined,
      language,
      level,
      clientTools: CLIENT_TOOL_ALLOWLIST,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
