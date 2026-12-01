import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import {
  readBody as _readBody,
  BodyTooLargeError,
  AUDIO_MAX_BODY_BYTES,
  AUDIO_BASE64_MAX_BODY_BYTES,
} from '../../lib/http.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { elevenLabsFeatureEnabled, forceAlign } from '../../lib/elevenlabs.js';
import { logError } from '../../lib/logger.js';
import { pickAllowed } from '../../lib/languages.js';
import { getProfile } from '../../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../../lib/entitlements.js';

const MAX_TEXT_CHARS = 5000;
const readBody = (req) => _readBody(req, { maxBytes: AUDIO_BASE64_MAX_BODY_BYTES });

function decodeAudio(audioBase64) {
  const raw = String(audioBase64 || '').replace(/^data:[^,]+,/i, '').trim();
  if (!raw) return null;
  return Buffer.from(raw, 'base64');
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
    await consumeIPSafe(req, { bucket: 'voice_align', limit: 40, windowSec: 60 });
    if (!elevenLabsFeatureEnabled('ELEVENLABS_FORCE_ALIGNMENT_ENABLED', true)) {
      return jsonResponse(res, 503, { error: 'alignment_disabled' }, corsHeaders(req));
    }
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    if (Number.isFinite(declared) && declared > AUDIO_BASE64_MAX_BODY_BYTES) {
      return jsonResponse(res, 413, { error: 'audio_too_large', max: AUDIO_MAX_BODY_BYTES }, corsHeaders(req));
    }
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      if (e instanceof BodyTooLargeError) {
        return jsonResponse(res, 413, { error: 'audio_too_large', max: AUDIO_MAX_BODY_BYTES }, corsHeaders(req));
      }
      throw e;
    }
    const text = String(body?.text || '').trim().slice(0, MAX_TEXT_CHARS);
    const audio = decodeAudio(body?.audioBase64);
    const language = pickAllowed(String(body?.language || '').slice(0, 5), 'en');
    const profile = await getProfile(user.uid);
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: language, allowLock: false, source: 'voice_align' });
    const mime = String(body?.mime || 'audio/webm').slice(0, 80);
    if (!text || !audio?.length) {
      return jsonResponse(res, 400, { error: 'invalid_request' }, corsHeaders(req));
    }
    if (audio.length > AUDIO_MAX_BODY_BYTES) {
      return jsonResponse(res, 413, { error: 'audio_too_large', max: AUDIO_MAX_BODY_BYTES }, corsHeaders(req));
    }

    let alignment;
    try {
      alignment = await forceAlign({
        audio,
        mime,
        filename: 'alignment.webm',
        text,
      });
    } catch (e) {
      if (e?.code === 'missing_elevenlabs_key') {
        return jsonResponse(res, 503, { error: 'alignment_unavailable' }, corsHeaders(req));
      }
      logError('voice-align', 'elevenlabs_failed', {
        language,
        status: e?.status || null,
        code: e?.code || null,
        err: e?.message || e,
      });
      return jsonResponse(res, 502, { error: 'elevenlabs_alignment_failed', retryable: true }, corsHeaders(req));
    }

    return jsonResponse(res, 200, { ok: true, language, alignment }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
