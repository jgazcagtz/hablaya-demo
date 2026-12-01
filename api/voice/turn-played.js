// Confirm the exact assistant text that became audible in a Voice turn.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody } from '../../lib/http.js';
import { db } from '../../lib/firebase-admin.js';
import { ensureLanguageTrack, trackSubdocPath } from '../../lib/languageTracks.js';
import { writePlaybackReceipt } from '../../lib/voice-playback.js';

function safeId(value, max = 160) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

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
    const user = await requireUser(req);
    const body = await readBody(req);
    const conversationId = safeId(body.conversationId);
    const turnId = safeId(body.turnId, 120);
    const voiceSessionId = safeId(body.voiceSessionId);
    if (!conversationId || !turnId || !voiceSessionId) {
      return jsonResponse(res, 400, { error: 'invalid_playback_confirmation' }, corsHeaders(req));
    }
    const resolved = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || 'en',
    }, { targetLanguage: 'en' }, { create: false, activate: false });
    const sessionSnap = await db().doc(trackSubdocPath(user.uid, resolved.targetLanguage, 'voiceSessions', voiceSessionId)).get();
    const session = sessionSnap.exists ? (sessionSnap.data() || {}) : null;
    if (!session) {
      return jsonResponse(res, 409, { error: 'voice_session_missing', retryable: true }, corsHeaders(req));
    }
    if (session.conversationId && session.conversationId !== conversationId) {
      return jsonResponse(res, 409, { error: 'voice_session_mismatch' }, corsHeaders(req));
    }
    const result = await writePlaybackReceipt({
      uid: user.uid,
      language: resolved.targetLanguage,
      voiceSessionId,
      conversationId,
      turnId,
      heardContent: body.heardContent,
      spokenText: body.spokenText,
      playbackState: body.playbackState,
    });
    return jsonResponse(res, 200, { ok: true, ...result }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}

export const __voiceTurnPlayedTest = { safeId };
