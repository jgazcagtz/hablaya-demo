// Node runtime — ElevenLabs streaming TTS proxy.
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { logError, logWarn } from '../lib/logger.js';
import { RateLimitError } from '../lib/ratelimit.js';
import { AccountBudgetError } from '../lib/account-budget.js';
import { beginGuardedTts, pipeGuardedTts, retryAfterSecondsUntilUtcMidnight, serveCachedTtsResponse } from '../lib/tts-billing.js';
import { streamTTS, streamTTSWithTimestamps, MissingVoiceIdError } from '../lib/elevenlabs.js';
import { readBody } from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { pickAllowed } from '../lib/languages.js';
import { getProfile } from '../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../lib/entitlements.js';
import { normalizeSpeechText } from '../lib/text-normalize.js';
import { normalizeVoicePreferences } from '../lib/voice-preferences.js';

export const TTS_TEXT_MAX_CHARS = 1500;

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    res.setHeader('Access-Control-Expose-Headers', 'X-TTS-Fallback, X-TTS-Voice-Kind, X-TTS-Language, Server-Timing');
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  // Per-phase durations for latency triage (auth → profile → budget →
  // provider). The 2026-11-29 outage showed 429s arriving after the client's
  // 5 s first-byte abort — Server-Timing makes the slow phase visible in the
  // browser devtools without touching logs.
  const timing = {};
  let phaseStart = Date.now();
  const endPhase = (name) => { timing[name] = Date.now() - phaseStart; phaseStart = Date.now(); };
  const setServerTiming = () => {
    res.setHeader('Server-Timing', Object.entries(timing)
      .map(([name, dur]) => `${name};dur=${dur}`)
      .join(', '));
  };

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'tts', limit: 120, windowSec: 60 });
    endPhase('auth');
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      if (e?.status === 400) {
        logWarn('tts', 'invalid_json', {
          contentType: String(req.headers?.['content-type'] || '').slice(0, 120),
          contentLength: Number(req.headers?.['content-length'] || 0) || 0,
        });
      }
      throw e;
    }
    let { text, language = 'en', voiceId, personaId, timestamps, latencyMode, previousText } = body;
    const speechSpeed = normalizeVoicePreferences({ speechSpeed: body.speechSpeed }).speechSpeed ?? 1;
    const rawText = text;
    text = normalizeSpeechText(text, { trim: true });
    previousText = normalizeSpeechText(previousText, { trim: false }).slice(-1000);
    language = pickAllowed(String(language || '').slice(0, 5), 'en');
    const profile = await getProfile(user.uid, { requireLanguageAccess: true });
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: language, allowLock: false, source: 'tts' });
    endPhase('profile');
    if (!text) {
      logWarn('tts', 'text_required', {
        language,
        personaId: String(personaId || '').slice(0, 80),
        hasTextField: Object.prototype.hasOwnProperty.call(body, 'text'),
        rawTextType: typeof rawText,
        rawTextLength: rawText == null ? 0 : String(rawText).length,
      });
      return jsonResponse(res, 400, { error: 'text_required' }, corsHeaders(req));
    }
    if (text.length > TTS_TEXT_MAX_CHARS) {
      logWarn('tts', 'text_too_long', {
        language,
        personaId: String(personaId || '').slice(0, 80),
        normalizedLength: text.length,
        maxChars: TTS_TEXT_MAX_CHARS,
      });
      return jsonResponse(res, 422, {
        error: 'tts_text_too_long',
        maxChars: TTS_TEXT_MAX_CHARS,
      }, corsHeaders(req));
    }
    // `timestamps: true` switches to ElevenLabs' stream-with-timestamps
    // endpoint so the karaoke view can drive word-highlight from real
    // character offsets instead of the live-with-the-rhythm approximation.
    const wantTimestamps = timestamps === true;

    // Resolve persona → voiceId. Personas can override per-language defaults
    // through env vars: ELEVENLABS_VOICE_<PERSONA>_<LANG>, e.g.
    //   ELEVENLABS_VOICE_SOPHIA_ES, ELEVENLABS_VOICE_MARCO_IT.
    //
    // Guarded dispatch: deterministic cache first (a hit costs zero provider
    // credits and zero quota), then the account day budget (typed 429 before
    // any dispatch when exhausted) and the per-user char bucket.
    let guard;
    try {
      guard = await beginGuardedTts({
        uid: user.uid,
        route: 'tts',
        text,
        language,
        voiceId,
        personaId,
        latencyMode,
        speechSpeed,
        wantTimestamps,
        previousText,
      });
    } catch (e) {
      if (e instanceof AccountBudgetError) {
        setServerTiming();
        return jsonResponse(res, 429, {
          error: 'provider_budget_exceeded',
          provider: 'elevenlabs',
          scope: e.scope,
          limit: e.limit,
          used: e.used,
          retryAfterSeconds: retryAfterSecondsUntilUtcMidnight(),
        }, corsHeaders(req));
      }
      if (e instanceof RateLimitError) {
        setServerTiming();
        return jsonResponse(res, 429, {
          error: 'tts_quota_exceeded',
          bucket: 'tts_chars_daily',
          limit: e.limit,
          used: e.used,
        }, corsHeaders(req));
      }
      throw e;
    }
    endPhase('budget');
    if (guard.hit) return serveCachedTtsResponse(res, guard.hit, corsHeaders(req));

    // Propagate a client disconnect (barge-in on the synthesize-ahead
    // pipeline) into the upstream synthesis so ElevenLabs stops generating
    // and the guard refunds the chars for audio the learner never heard.
    const clientSignal = new AbortController();
    if (typeof res.on === 'function') {
      res.on('close', () => { try { clientSignal.abort(new Error('client_disconnected')); } catch {} });
    }

    let result;
    try {
      result = wantTimestamps
        ? await streamTTSWithTimestamps({ text, language, voiceId, personaId, speechSpeed, latencyMode, previousText, signal: clientSignal.signal })
        : await streamTTS({ text, language, voiceId, personaId, latencyMode, previousText, speechSpeed, signal: clientSignal.signal });
      endPhase('provider');
    } catch (e) {
      // Refund the chars we pre-deducted — the user shouldn't burn daily
      // quota for an ElevenLabs outage they didn't cause. `e.refundable`
      // is set by streamTTS for upstream/fetch errors specifically; missing
      // config is a different class (operator error, not user usage).
      if (e?.refundable) guard.refundAll();
      guard.synthFailed();
      if (e instanceof MissingVoiceIdError) {
        logError('tts', 'missing_voice_id', { language: e.language, envVar: e.envVar });
        return jsonResponse(res, 503, {
          error: 'tts_voice_not_configured',
          language: e.language,
        }, corsHeaders(req));
      }
      throw e;
    }
    res.statusCode = 200;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    res.setHeader('Access-Control-Expose-Headers', 'X-TTS-Fallback, X-TTS-Voice-Kind, X-TTS-Language, X-TTS-Cache, Server-Timing');
    setServerTiming();
    // NDJSON content-type when timestamps are requested so the client can
    // distinguish the two response shapes from the headers alone.
    res.setHeader('Content-Type', wantTimestamps ? 'application/x-ndjson; charset=utf-8' : 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    // Surface fallback usage so client-side telemetry can spot operator
    // misconfig (e.g. "all my Japanese karaoke tracks sound like Rachel").
    if (result.usingFallback) res.setHeader('X-TTS-Fallback', '1');
    res.setHeader('X-TTS-Voice-Kind', result.kind || 'unknown');
    res.setHeader('X-TTS-Language', language);

    await pipeGuardedTts(res, result.body, guard);
    res.end();
  } catch (err) {
    if (res.headersSent) { try { res.end(); } catch {} return; }
    return handleError(err, req, res);
  }
}
