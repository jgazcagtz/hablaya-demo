import crypto from 'node:crypto';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { consume, MUSIC_DAILY_LIMIT } from '../../lib/ratelimit.js';
import { elevenLabsFeatureEnabled, elevenLabsMusicModel, streamMusic } from '../../lib/elevenlabs.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { logError, logWarn } from '../../lib/logger.js';
import { pickAllowed } from '../../lib/languages.js';
import { getProfile } from '../../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../../lib/entitlements.js';

const MAX_PROMPT_CHARS = 700;
const CACHE_COLLECTION = 'mediaMusicTracks';
const MAX_CACHE_AUDIO_BYTES = 600 * 1024;
const PROMPT_TEMPLATE_VERSION = 'learning_music_v2_2026_07_11';
const LEGACY_PROMPT_VERSION = 'legacy_prompt_v1';

function normalizePurpose(value = '') {
  return String(value || 'learning_drill')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .slice(0, 60) || 'learning_drill';
}

function durationSeconds(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(20, Math.max(3, n)) : 12;
}

function cleanPhrase(value = '') {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 240);
}

function buildMusicRequest({ prompt, phrase, language, level, purpose, instrumental, duration }) {
  const targetPhrase = cleanPhrase(phrase);
  const normalizedPurpose = normalizePurpose(purpose);
  if (targetPhrase) {
    const role = normalizedPurpose.replace(/[_-]+/g, ' ');
    if (normalizedPurpose === 'practice_song_builder' && instrumental === false) {
      return {
        prompt: '',
        templateVersion: PROMPT_TEMPLATE_VERSION,
        lyrics: targetPhrase,
        compositionPlan: {
          chunks: [{
            text: `[Chorus]\n${targetPhrase}\n${targetPhrase}`,
            duration_ms: Math.max(3000, Math.round(duration * 1000)),
            positive_styles: [
              'upbeat educational pop',
              'clear gentle vocals with precise pronunciation',
              'simple memorable melody',
              'light percussion',
            ],
            negative_styles: ['explicit content', 'brand names', 'dense vocal effects', 'spoken advertisement'],
            context_adherence: 'high',
          }],
        },
      };
    }
    const vocalRule = instrumental === false
      ? `Use this exact learner-safe phrase as the only lyric: "${targetPhrase}".`
      : `Instrumental only, no vocals. Build a mnemonic rhythm around this practice phrase: "${targetPhrase}".`;
    return {
      prompt: [
        `Create a short language-learning ${role} for a ${language} learner at ${level || 'A2'}.`,
        vocalRule,
        'Use a clear beat, gentle energy, no copyrighted references, no brand names, and leave space for repetition.',
      ].join(' '),
      compositionPlan: null,
      lyrics: instrumental === false ? targetPhrase : '',
      templateVersion: PROMPT_TEMPLATE_VERSION,
    };
  }
  const base = String(prompt || '').trim().replace(/\s+/g, ' ').slice(0, MAX_PROMPT_CHARS);
  if (base.length >= 8) return { prompt: base, compositionPlan: null, lyrics: '', templateVersion: LEGACY_PROMPT_VERSION };
  const role = normalizePurpose(purpose).replace(/[_-]+/g, ' ');
  const vocalRule = instrumental === false
    ? 'short, simple, learner-safe vocal chant'
    : 'instrumental only, no vocals';
  return { prompt: [
    `Create a ${vocalRule} for a language learning ${role}.`,
    `Target language: ${language}. Learner level: ${level || 'A2'}.`,
    'Use a clear beat, gentle energy, and leave space for the learner to repeat vocabulary.',
  ].join(' '), compositionPlan: null, lyrics: '', templateVersion: PROMPT_TEMPLATE_VERSION };
}

function cacheKey(payload) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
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
    logWarn('music', 'cache_read_failed', { err: e?.message || e });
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
    logWarn('music', 'cache_write_failed', { err: e?.message || e });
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
    await consumeIPSafe(req, { bucket: 'media_music', limit: 8, windowSec: 60 });
    if (!elevenLabsFeatureEnabled('ELEVENLABS_MUSIC_ENABLED', false)) {
      return jsonResponse(res, 503, { error: 'music_disabled' }, corsHeaders(req));
    }
    await consume({ uid: user.uid, bucket: 'media_music', limit: MUSIC_DAILY_LIMIT });

    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    const language = pickAllowed(String(body?.language || '').slice(0, 5), 'en');
    const level = String(body?.level || 'A2').trim().slice(0, 8) || 'A2';
    const purpose = normalizePurpose(body?.purpose);
    const duration = durationSeconds(body?.durationSeconds);
    const instrumental = body?.instrumental !== false;
    const model = elevenLabsMusicModel();
    const profile = await getProfile(user.uid);
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: language, allowLock: false, source: 'media_music' });

    const request = buildMusicRequest({
      prompt: body?.prompt,
      phrase: body?.phrase,
      language,
      level,
      purpose,
      instrumental,
      duration,
    });
    if (!request.compositionPlan && request.prompt.length < 8) return jsonResponse(res, 400, { error: 'prompt_required' }, corsHeaders(req));

    const keyPayload = {
      prompt: request.prompt,
      compositionPlan: request.compositionPlan,
      language,
      level,
      purpose,
      duration,
      instrumental,
      model,
      promptTemplateVersion: request.templateVersion,
    };
    const key = cacheKey(keyPayload);
    let payload = await readCachedAudio(key);
    if (!payload) {
      let generated;
      try {
        generated = await streamMusic({
          prompt: request.prompt,
          compositionPlan: request.compositionPlan,
          durationSeconds: duration,
          instrumental,
          modelId: model,
        });
      } catch (e) {
        if (e?.code === 'missing_elevenlabs_key') {
          return jsonResponse(res, 503, { error: 'music_unavailable' }, corsHeaders(req));
        }
        logError('music', 'elevenlabs_failed', {
          status: e?.status || null,
          code: e?.code || null,
          err: e?.message || e,
        });
        return jsonResponse(res, 502, { error: 'elevenlabs_music_failed', retryable: true }, corsHeaders(req));
      }
      if (generated.contentLength > MAX_CACHE_AUDIO_BYTES && generated.body) {
        res.statusCode = 200;
        for (const [header, value] of Object.entries(corsHeaders(req))) res.setHeader(header, value);
        res.setHeader('Content-Type', generated.contentType || 'audio/mpeg');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Music-Cache', 'bypass');
        res.setHeader('X-Media-Provider', 'elevenlabs');
        res.setHeader('X-Media-Model', model);
        res.setHeader('X-Media-Cache', 'bypass');
        res.setHeader('X-Media-Fallback', 'none');
        res.setHeader('X-Media-Prompt-Template', request.templateVersion);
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
    res.setHeader('X-Music-Cache', payload.cache || 'miss');
    res.setHeader('X-Media-Provider', 'elevenlabs');
    res.setHeader('X-Media-Model', model);
    res.setHeader('X-Media-Cache', payload.cache || 'miss');
    res.setHeader('X-Media-Fallback', 'none');
    res.setHeader('X-Media-Prompt-Template', request.templateVersion);
    res.end(payload.audio);
  } catch (err) {
    return handleError(err, req, res);
  }
}
