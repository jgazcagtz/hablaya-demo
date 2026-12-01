// Node runtime - optional client-safe ElevenLabs TTS WebSocket token.
// Disabled by default. When enabled, the browser can experiment with
// low-latency TTS WebSocket while keeping ELEVENLABS_API_KEY server-side.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import { pickAllowed } from '../../lib/languages.js';
import { getProfile } from '../../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../../lib/entitlements.js';
import {
  MissingVoiceIdError,
  createTtsWebsocketToken,
  elevenLabsLangCode,
  elevenLabsTtsWebsocketEnabled,
  resolvePronunciationDictionary,
  resolveVoiceMeta,
} from '../../lib/elevenlabs.js';
import { logError } from '../../lib/logger.js';
import { normalizeVoicePreferences } from '../../lib/voice-preferences.js';
import { experienceReleaseForUser } from '../../lib/experience-release.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    if (!elevenLabsTtsWebsocketEnabled()) {
      return jsonResponse(res, 503, { error: 'tts_websocket_disabled' }, corsHeaders(req));
    }
    const user = await requireUser(req);
    if (experienceReleaseForUser(user.uid)) {
      return jsonResponse(res, 503, { error: 'tts_websocket_disabled' }, { ...corsHeaders(req), 'Cache-Control': 'no-store' });
    }
    await consumeIPSafe(req, { bucket: 'voice_tts_token', limit: 30, windowSec: 60 });
    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    let { language = 'en', personaId } = body || {};
    language = pickAllowed(String(language || '').slice(0, 5), 'en');
    personaId = String(personaId || '').trim().slice(0, 80);
    const profile = await getProfile(user.uid, { requireLanguageAccess: true });
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: language, allowLock: false, source: 'tts_websocket' });

    let voice;
    try {
      voice = resolveVoiceMeta(language, null, { personaId });
    } catch (e) {
      if (e instanceof MissingVoiceIdError) {
        logError('voice', 'tts_websocket_missing_voice_id', { language: e.language, envVar: e.envVar });
        return jsonResponse(res, 503, { error: 'tts_voice_not_configured', language: e.language }, corsHeaders(req));
      }
      throw e;
    }

    const token = await createTtsWebsocketToken();
    const dictionary = resolvePronunciationDictionary(language);
    return jsonResponse(res, 200, {
      token: token.token,
      expiresInSec: token.expiresInSec,
      tokenType: 'tts_websocket',
      voiceId: voice.voiceId,
      voiceKind: voice.kind,
      usingFallback: !!voice.usingFallback,
      language,
      languageCode: elevenLabsLangCode(language),
      model: token.model,
      speechSpeed: normalizeVoicePreferences({ speechSpeed: body?.speechSpeed }).speechSpeed ?? 1,
      outputFormat: 'mp3_44100_128',
      autoMode: true,
      syncAlignment: true,
      pronunciationDictionaryConfigured: !!dictionary,
    }, { ...corsHeaders(req), 'Cache-Control': 'no-store' });
  } catch (err) {
    if (err?.code === 'missing_elevenlabs_key') {
      return jsonResponse(res, 503, { error: 'tts_unavailable' }, corsHeaders(req));
    }
    if (err?.code === 'upstream_error' || err?.code === 'fetch_failed') {
      logError('voice', 'tts_websocket_token_failed', {
        status: err?.status || null,
        code: err?.code || null,
        err: err?.message || err,
      });
      return jsonResponse(res, 502, { error: 'tts_websocket_token_failed', retryable: true }, corsHeaders(req));
    }
    return handleError(err, req, res);
  }
}
