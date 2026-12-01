import { Readable } from 'node:stream';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import {
  readBody as _readBody,
  BodyTooLargeError,
  AUDIO_MAX_BODY_BYTES,
  AUDIO_BASE64_MAX_BODY_BYTES,
} from '../../lib/http.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { elevenLabsFeatureEnabled, isolateAudio } from '../../lib/elevenlabs.js';
import { logError } from '../../lib/logger.js';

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
    await requireUser(req);
    await consumeIPSafe(req, { bucket: 'voice_isolate', limit: 40, windowSec: 60 });
    if (!elevenLabsFeatureEnabled('ELEVENLABS_AUDIO_ISOLATION_ENABLED', true)) {
      return jsonResponse(res, 503, { error: 'audio_isolation_disabled' }, corsHeaders(req));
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
    const audio = decodeAudio(body?.audioBase64);
    const mime = String(body?.mime || 'audio/webm').slice(0, 80);
    if (!audio?.length) {
      return jsonResponse(res, 400, { error: 'audio_required' }, corsHeaders(req));
    }
    if (audio.length > AUDIO_MAX_BODY_BYTES) {
      return jsonResponse(res, 413, { error: 'audio_too_large', max: AUDIO_MAX_BODY_BYTES }, corsHeaders(req));
    }

    let isolated;
    try {
      isolated = await isolateAudio({ audio, mime, filename: 'speech.webm' });
    } catch (e) {
      if (e?.code === 'missing_elevenlabs_key') {
        return jsonResponse(res, 503, { error: 'audio_isolation_unavailable' }, corsHeaders(req));
      }
      logError('voice-isolate', 'elevenlabs_failed', {
        status: e?.status || null,
        code: e?.code || null,
        err: e?.message || e,
      });
      return jsonResponse(res, 502, { error: 'elevenlabs_audio_isolation_failed', retryable: true }, corsHeaders(req));
    }

    res.statusCode = 200;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    res.setHeader('Content-Type', isolated.contentType || 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    const node = Readable.fromWeb(isolated.body);
    await new Promise((resolve, reject) => {
      node.on('data', (chunk) => res.write(chunk));
      node.on('end', resolve);
      node.on('error', reject);
    });
    res.end();
  } catch (err) {
    if (res.headersSent) { try { res.end(); } catch {} return; }
    return handleError(err, req, res);
  }
}
