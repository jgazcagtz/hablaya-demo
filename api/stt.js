// Node runtime - ElevenLabs STT proxy (used when the browser records audio).
//
// Accepts multipart/form-data with field "audio" (webm/opus or mp3).
// Returns { text, language, detectedLanguage }. The existing `language` field
// remains the effective language for backwards compatibility.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { readBodyRaw, BodyTooLargeError, AUDIO_MAX_BODY_BYTES as MAX_AUDIO_BYTES } from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { elevenLabsFeatureEnabled, isolateAudio, transcribeAudio } from '../lib/elevenlabs.js';
import { logError, logWarn } from '../lib/logger.js';
import { LANGUAGES, pickAllowed } from '../lib/languages.js';
import { getProfile } from '../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../lib/entitlements.js';
import { normalizeVisibleText } from '../lib/text-normalize.js';
import { voiceRolloutForUser } from '../lib/voice-rollout.js';

export const config = { api: { bodyParser: false } };

const readRaw = (req) => readBodyRaw(req, { maxBytes: MAX_AUDIO_BYTES });
const ISOLATION_RETRY_MIN_BYTES = 24 * 1024;

// Minimal multipart parser — extracts the first file part.
function parseMultipart(buf, boundary) {
  const b = Buffer.from('--' + boundary);
  const parts = [];
  let i = buf.indexOf(b);
  while (i !== -1) {
    const next = buf.indexOf(b, i + b.length);
    if (next === -1) break;
    parts.push(buf.slice(i + b.length, next));
    i = next;
  }
  for (const p of parts) {
    const headerEnd = p.indexOf('\r\n\r\n');
    if (headerEnd === -1) continue;
    const headers = p.slice(0, headerEnd).toString();
    const data = p.slice(headerEnd + 4, p.length - 2); // strip trailing \r\n
    const isFile = /name="audio"/i.test(headers);
    if (isFile) {
      const mime = (/Content-Type:\s*([^\r\n]+)/i.exec(headers) || [, 'audio/webm'])[1];
      return { data, mime };
    }
  }
  return null;
}

function shouldRetryWithIsolation(text, bytes) {
  if (!elevenLabsFeatureEnabled('ELEVENLABS_STT_ISOLATION_RETRY_ENABLED', false)) return false;
  if (!Number.isFinite(bytes) || bytes < ISOLATION_RETRY_MIN_BYTES) return false;
  return normalizeVisibleText(text || '', { trim: true }).length < 3;
}

function detectedLanguageFrom(data) {
  const raw = String(data?.language_code || data?.language || '').trim().toLowerCase();
  const base = raw.split(/[-_]/)[0];
  return LANGUAGES[base] ? base : '';
}

async function readWebStreamBuffer(body) {
  if (!body) return null;
  const ab = await new Response(body).arrayBuffer();
  return Buffer.from(ab);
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
    await consumeIPSafe(req, { bucket: 'stt', limit: 60, windowSec: 60 });
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    if (Number.isFinite(declared) && declared > MAX_AUDIO_BYTES) {
      return jsonResponse(res, 413, { error: 'audio_too_large', max: MAX_AUDIO_BYTES }, corsHeaders(req));
    }
    const ct = req.headers['content-type'] || '';
    const m = /boundary=([^;]+)/i.exec(ct);
    if (!m) return jsonResponse(res, 400, { error: 'multipart_required' }, corsHeaders(req));
    let raw;
    try {
      raw = await readRaw(req);
    } catch (e) {
      if (e instanceof BodyTooLargeError) {
        return jsonResponse(res, 413, { error: 'audio_too_large', max: MAX_AUDIO_BYTES }, corsHeaders(req));
      }
      throw e;
    }
    const part = parseMultipart(raw, m[1].trim().replace(/^"|"$/g, ''));
    if (!part) return jsonResponse(res, 400, { error: 'audio_field_required' }, corsHeaders(req));

    const language = pickAllowed(String(req.headers['x-language'] || '').slice(0, 5), 'en');
    const profile = await getProfile(user.uid);
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: language, allowLock: false, source: 'stt' });
    const requestedMode = String(req.headers['x-stt-mode'] || '').trim().toLowerCase();
    const bilingualAutoDetect = requestedMode === 'bilingual'
      && voiceRolloutForUser(user.uid).bilingualV2;
    const languageHint = bilingualAutoDetect ? undefined : language;
    let data;
    let isolatedRetry = false;
    // Name the upload after its real container: Safari's MediaRecorder emits
    // audio/mp4, and sending every blob as audio.webm can confuse demuxing.
    const uploadMime = part.mime || 'audio/webm';
    const uploadExt = uploadMime.includes('mp4') ? 'mp4'
      : uploadMime.includes('mpeg') ? 'mp3'
      : uploadMime.includes('wav') ? 'wav'
      : uploadMime.includes('ogg') ? 'ogg' : 'webm';
    try {
      data = await transcribeAudio({
        audio: part.data,
        mime: uploadMime,
        filename: `audio.${uploadExt}`,
        language: languageHint,
        timestamps: false,
      });
    } catch (e) {
      if (e?.code === 'missing_elevenlabs_key') {
        return jsonResponse(res, 503, { error: 'stt_unavailable' }, corsHeaders(req));
      }
      logError('stt', 'elevenlabs_failed', {
        language,
        status: e?.status || null,
        code: e?.code || null,
        err: e?.message || e,
      });
      return jsonResponse(res, 502, {
        error: 'elevenlabs_stt_failed',
        retryable: true,
      }, corsHeaders(req));
    }
    let text = normalizeVisibleText(data?.text || '', { trim: true });
    if (shouldRetryWithIsolation(text, part.data.length)) {
      try {
        const isolated = await isolateAudio({ audio: part.data, mime: uploadMime, filename: `audio.${uploadExt}` });
        const isolatedAudio = await readWebStreamBuffer(isolated.body);
        if (isolatedAudio?.length) {
          const retryData = await transcribeAudio({
            audio: isolatedAudio,
            mime: isolated.contentType || 'audio/mpeg',
            filename: 'isolated-audio.mp3',
            language: languageHint,
            timestamps: false,
          });
          const retryText = normalizeVisibleText(retryData?.text || '', { trim: true });
          if (retryText.length > text.length) {
            data = retryData;
            text = retryText;
            isolatedRetry = true;
          }
        }
      } catch (e) {
        logWarn('stt', 'isolation_retry_failed', {
          language,
          status: e?.status || null,
          code: e?.code || null,
          err: e?.message || e,
        });
      }
    }
    const detectedLanguage = detectedLanguageFrom(data);
    return jsonResponse(res, 200, {
      text,
      language: detectedLanguage || LANGUAGES[language]?.sttCode || language,
      detectedLanguage: detectedLanguage || null,
      isolatedRetry,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
