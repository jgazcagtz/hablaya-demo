import crypto from 'node:crypto';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { consume, SOUND_EFFECT_DAILY_LIMIT } from '../../lib/ratelimit.js';
import { createSoundEffect, ELEVENLABS_SOUND_EFFECTS_MODEL, elevenLabsFeatureEnabled } from '../../lib/elevenlabs.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { logError, logWarn } from '../../lib/logger.js';

const MAX_PROMPT_CHARS = 320;
const CACHE_COLLECTION = 'mediaSoundEffects';
const MAX_CACHE_AUDIO_BYTES = 600 * 1024;
const PROMPT_TEMPLATE_VERSION = 'learning_sfx_v2_2026_07_11';
const SCENARIO_PROMPTS = {
  cafe: 'Warm quiet cafe ambience, soft cups and distant room tone, no speech, seamless background',
  story: 'Gentle story scene ambience, subtle movement and room tone, no speech, seamless background',
  success: 'Short warm success chime for a language learning game, friendly and subtle',
  retry: 'Short gentle retry cue for a language learning game, encouraging and not alarming',
  transition: 'Short soft scenario transition whoosh for a language learning app',
};

function cacheKey({ text, durationSeconds, loop, model }) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ text, durationSeconds, loop, model, promptTemplateVersion: PROMPT_TEMPLATE_VERSION }))
    .digest('hex')
    .slice(0, 40);
}

async function readCachedAudio(key) {
  try {
    const snap = await db().doc(`${CACHE_COLLECTION}/${key}`).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    if (!data.audioBase64) return null;
    return {
      audio: Buffer.from(String(data.audioBase64), 'base64'),
      contentType: data.contentType || 'audio/mpeg',
      cache: 'hit',
    };
  } catch (e) {
    logWarn('sound-effect', 'cache_read_failed', { err: e?.message || e });
    return null;
  }
}

async function writeCachedAudio(key, payload) {
  if (!payload?.audio?.length || payload.audio.length > MAX_CACHE_AUDIO_BYTES) return;
  try {
    await db().doc(`${CACHE_COLLECTION}/${key}`).set({
      audioBase64: payload.audio.toString('base64'),
      contentType: payload.contentType || 'audio/mpeg',
      updatedAt: FieldValue.serverTimestamp(),
      byteLength: payload.audio.length,
    }, { merge: true });
  } catch (e) {
    logWarn('sound-effect', 'cache_write_failed', { err: e?.message || e });
  }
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
    await consumeIPSafe(req, { bucket: 'media_sound_effect', limit: 20, windowSec: 60 });
    if (!elevenLabsFeatureEnabled('ELEVENLABS_SOUND_EFFECTS_ENABLED', false)) {
      return jsonResponse(res, 503, { error: 'sound_effects_disabled' }, corsHeaders(req));
    }
    await consume({ uid: user.uid, bucket: 'media_sound_effect', limit: SOUND_EFFECT_DAILY_LIMIT });
    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    const scenario = String(body?.scenario || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    const text = String(SCENARIO_PROMPTS[scenario] || body?.text || '').trim().slice(0, MAX_PROMPT_CHARS);
    const model = String(process.env.ELEVENLABS_SOUND_EFFECTS_MODEL || ELEVENLABS_SOUND_EFFECTS_MODEL);
    const rawDuration = Number(body?.durationSeconds);
    const durationSeconds = Number.isFinite(rawDuration)
      ? Math.min(22, Math.max(0.5, rawDuration))
      : undefined;
    const loop = body?.loop === true;
    if (text.length < 4) {
      return jsonResponse(res, 400, { error: 'text_required' }, corsHeaders(req));
    }

    const key = cacheKey({ text, durationSeconds, loop, model });
    let payload = await readCachedAudio(key);
    if (!payload) {
      let generated;
      try {
        generated = await createSoundEffect({ text, durationSeconds, loop, modelId: model });
      } catch (e) {
        if (e?.code === 'missing_elevenlabs_key') {
          return jsonResponse(res, 503, { error: 'sound_effects_unavailable' }, corsHeaders(req));
        }
        logError('sound-effect', 'elevenlabs_failed', {
          status: e?.status || null,
          code: e?.code || null,
          err: e?.message || e,
        });
        return jsonResponse(res, 502, { error: 'elevenlabs_sound_effect_failed', retryable: true }, corsHeaders(req));
      }
      if (generated.contentLength > MAX_CACHE_AUDIO_BYTES && generated.body) {
        res.statusCode = 200;
        for (const [header, value] of Object.entries(corsHeaders(req))) res.setHeader(header, value);
        res.setHeader('Content-Type', generated.contentType || 'audio/mpeg');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Sound-Effect-Cache', 'bypass');
        res.setHeader('X-Media-Provider', 'elevenlabs');
        res.setHeader('X-Media-Model', model);
        res.setHeader('X-Media-Cache', 'bypass');
        res.setHeader('X-Media-Fallback', 'none');
        res.setHeader('X-Media-Prompt-Template', PROMPT_TEMPLATE_VERSION);
        for await (const chunk of generated.body) res.write(Buffer.from(chunk));
        return res.end();
      }
      const audio = Buffer.from(await new Response(generated.body).arrayBuffer());
      payload = {
        audio,
        contentType: generated.contentType || 'audio/mpeg',
        cache: 'miss',
      };
      await writeCachedAudio(key, payload);
    }

    res.statusCode = 200;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    res.setHeader('Content-Type', payload.contentType || 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Sound-Effect-Cache', payload.cache || 'miss');
    res.setHeader('X-Media-Provider', 'elevenlabs');
    res.setHeader('X-Media-Model', model);
    res.setHeader('X-Media-Cache', payload.cache || 'miss');
    res.setHeader('X-Media-Fallback', 'none');
    res.setHeader('X-Media-Prompt-Template', PROMPT_TEMPLATE_VERSION);
    res.end(payload.audio);
  } catch (err) {
    return handleError(err, req, res);
  }
}
