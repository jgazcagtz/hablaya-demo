// ElevenLabs streaming TTS proxy helper.
// Returns a ReadableStream of audio/mpeg chunks suitable to forward
// straight to the browser's <audio> element via MediaSource SourceBuffer.
//
// Models in use (eleven_multilingual_v2 / eleven_flash_v2_5 / eleven_turbo_v2_5)
// all support the 16 HablaYa languages: es, en, pt, fr, it, de, ja, zh, ko,
// ar, hi, nl, pl, tr, id, ru.
// We always pass `language_code` so the model uses the correct text
// normalization rules per language (critical for ja/zh/ko script handling and
// ar diacritic interpretation; cheap insurance for the Latin-script languages).

import { ALLOWED_LANGS, LANGUAGES, pickAllowed } from './languages.js';
import { normalizeVoicePreferences } from './voice-preferences.js';

const ENDPOINT = 'https://api.elevenlabs.io/v1/text-to-speech';
const STT_ENDPOINT = 'https://api.elevenlabs.io/v1/speech-to-text';
const SINGLE_USE_TOKEN_ENDPOINT = 'https://api.elevenlabs.io/v1/single-use-token';
const FORCED_ALIGNMENT_ENDPOINT = 'https://api.elevenlabs.io/v1/forced-alignment';
const AUDIO_ISOLATION_STREAM_ENDPOINT = 'https://api.elevenlabs.io/v1/audio-isolation/stream';
const SOUND_GENERATION_ENDPOINT = 'https://api.elevenlabs.io/v1/sound-generation';
const MUSIC_STREAM_ENDPOINT = 'https://api.elevenlabs.io/v1/music/stream';
const CONVAI_SIGNED_URL_ENDPOINT = 'https://api.elevenlabs.io/v1/convai/conversation/get-signed-url';
const VOICES_ENDPOINT = 'https://api.elevenlabs.io/v1/voices';
export const REALTIME_STT_MODEL = 'scribe_v2_realtime';
export const TTS_WEBSOCKET_MODEL = 'eleven_flash_v2_5';
export const ELEVENLABS_MUSIC_MODEL = 'music_v2';
export const ELEVENLABS_SOUND_EFFECTS_MODEL = 'eleven_text_to_sound_v2';

// Build VOICE_ENV from the central registry so adding a language here is
// automatic. Each language declares its env var name in lib/languages.js.
const VOICE_ENV = Object.fromEntries(
  Object.entries(LANGUAGES).map(([code, l]) => [code, l.voiceEnv])
);

// ISO 639-1 codes ElevenLabs expects. Mandarin: ElevenLabs accepts 'zh'.
// All HablaYa codes are already ISO 639-1, so this is a 1:1 map for now —
// keep the helper so future divergence (e.g. zh-CN vs zh-TW) is one edit.
export function elevenLabsLangCode(language) {
  const code = pickAllowed(String(language || '').slice(0, 5), 'en');
  return LANGUAGES[code]?.code || code;
}

export function elevenLabsSttLangCode(language) {
  const code = pickAllowed(String(language || '').slice(0, 5), 'en');
  return LANGUAGES[code]?.sttCode || code;
}

// Fail-loud voice resolver. Returning '' silently caused ElevenLabs 400s with
// no actionable signal — we now throw a typed error naming the missing env
// var so the route can surface a clear 503 to the client and operators.
export class MissingVoiceIdError extends Error {
  constructor(language, envVar) {
    super(`missing_voice_id:${language}`);
    this.code = 'missing_voice_id';
    this.language = language;
    this.envVar = envVar;
  }
}

// Last-resort fallback: a long-standing public-library multilingual voice.
// Used ONLY when neither the language-specific env nor ELEVENLABS_VOICE_ID_EN
// is set, so an operator who provisions only ELEVENLABS_API_KEY still gets
// audible TTS in every supported language. Rachel (American female, warm) is
// the most-tested voice in the public library and handles all 29+ langs in
// the multilingual_v2 family.
const RACHEL_PUBLIC_VOICE_ID = '21m00Tcm4TlvDq8ikWAM';

// Tracks which (language → fallback kind) pairs we've already warned about
// in this process so a busy server doesn't flood logs with one warning per
// TTS call. Reset implicitly on cold start, which is fine: we just want the
// first request after a fresh deploy to surface the misconfiguration.
const _publicFallbackWarned = new Set();

const DEFAULT_PERSONA_IDS = ['sophia', 'marco', 'yuki', 'lucas', 'nina'];

function envFlag(name, fallback = false) {
  const raw = String(process.env[name] || '').trim();
  if (!raw) return !!fallback;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  return !!fallback;
}

export function elevenLabsFeatureEnabled(name, fallback = false) {
  return envFlag(name, fallback);
}

export function elevenLabsVoiceFallbackAllowed() {
  return envFlag('ELEVENLABS_ALLOW_PUBLIC_FALLBACK');
}

export function elevenLabsTtsWebsocketEnabled() {
  return envFlag('ELEVENLABS_TTS_WEBSOCKET_ENABLED', false);
}

// Pronunciation's multi-pass retry (audio isolation + a second STT pass)
// doubles the STT cost of an attempt. Opt-in since 2026-11-17: the cheap
// single-pass result stands unless an operator explicitly re-enables the
// retry. Still requires the general audio-isolation feature flag.
export function elevenLabsIsolationRetryEnabled() {
  return envFlag('ELEVENLABS_ISOLATION_RETRY_ENABLED', false)
    && envFlag('ELEVENLABS_AUDIO_ISOLATION_ENABLED', true);
}

export function elevenLabsAgentCoachEnabled() {
  return envFlag('ELEVENLABS_AGENT_COACH_ENABLED', false);
}

export function elevenLabsVoiceCloneEnabled() {
  return envFlag('ELEVENLABS_VOICE_CLONE_ENABLED', false);
}

export function elevenLabsVideoTranscriptionEnabled() {
  return envFlag('ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED', envFlag('ELEVENLABS_IMAGE_VIDEO_ENABLED', false));
}

export function elevenLabsMusicModel() {
  const explicit = String(process.env.ELEVENLABS_MUSIC_MODEL || '').trim();
  if (explicit) return explicit;
  return envFlag('ELEVENLABS_MUSIC_V2_ENABLED', true) ? 'music_v2' : 'music_v1';
}

export function resolveAgentCoachConfig() {
  const coachAgentId = String(process.env.ELEVENLABS_AGENT_COACH_ID || '').trim();
  const fallbackAgentId = String(process.env.ELEVENLABS_AGENT_ID || '').trim();
  const agentId = coachAgentId || fallbackAgentId;
  const branchId = String(process.env.ELEVENLABS_AGENT_COACH_BRANCH_ID || '').trim();
  const environment = String(process.env.ELEVENLABS_AGENT_COACH_ENVIRONMENT || 'production').trim() || 'production';
  return {
    enabled: elevenLabsAgentCoachEnabled(),
    configured: !!agentId,
    agentEnvVar: coachAgentId ? 'ELEVENLABS_AGENT_COACH_ID' : fallbackAgentId ? 'ELEVENLABS_AGENT_ID' : 'ELEVENLABS_AGENT_COACH_ID',
    requiredEnvVars: ['ELEVENLABS_API_KEY', 'ELEVENLABS_AGENT_COACH_ID'],
    branchConfigured: !!branchId,
    environment,
    agentId,
    branchId,
  };
}

export function resolvePronunciationDictionary(language) {
  const lang = pickAllowed(String(language || '').slice(0, 5), 'en').toUpperCase();
  const raw = String(process.env[`ELEVENLABS_PRON_DICT_${lang}`] || process.env.ELEVENLABS_PRON_DICT || '').trim();
  if (!raw) return null;
  const [id, version] = raw.split(/[:@]/).map((part) => part.trim()).filter(Boolean);
  if (!id) return null;
  return {
    pronunciation_dictionary_id: id,
    ...(version ? { version_id: version } : {}),
  };
}

function pronunciationDictionaryLocators(language) {
  const locator = resolvePronunciationDictionary(language);
  return locator ? [locator] : [];
}

function sanitizePersonaId(personaId) {
  const raw = String(personaId || '').trim();
  if (!raw) return '';
  return raw.replace(/[^a-z0-9_]/gi, '_').replace(/^_+|_+$/g, '').toUpperCase();
}

export function personaVoiceEnvKeys(personaId, language) {
  const persona = sanitizePersonaId(personaId);
  const lang = pickAllowed(String(language || '').slice(0, 5), 'en').toUpperCase();
  if (!persona) return { language: '', generic: '' };
  return {
    language: `ELEVENLABS_VOICE_${persona}_${lang}`,
    generic: `ELEVENLABS_VOICE_${persona}`,
  };
}

// Resolves to a structured result so callers can distinguish whether the
// chosen voice came from the requested-language env, an English fallback,
// or the public Rachel voice. The route uses `usingFallback` to set the
// X-TTS-Fallback response header for client-side telemetry.
//
// Backwards-compatible: returns just the string when called via the legacy
// shape (single arg or destructured `{ voiceId }` from the result object).
export function resolveVoiceMeta(language, requested, opts = {}) {
  language = pickAllowed(String(language || '').slice(0, 5), 'en');
  if (requested) return { voiceId: requested, usingFallback: false, kind: 'requested' };
  const personaId = typeof opts === 'string' ? opts : opts?.personaId;
  if (personaId) {
    const personaEnv = personaVoiceEnvKeys(personaId, language);
    const fromPersonaLang = personaEnv.language ? process.env[personaEnv.language] : '';
    if (fromPersonaLang) {
      return { voiceId: fromPersonaLang, usingFallback: false, kind: 'persona', envVar: personaEnv.language };
    }
    const fromPersona = personaEnv.generic ? process.env[personaEnv.generic] : '';
    if (fromPersona) {
      return { voiceId: fromPersona, usingFallback: false, kind: 'persona_generic', envVar: personaEnv.generic };
    }
  }
  const envVar = VOICE_ENV[language] || VOICE_ENV.en;
  const fromLang = process.env[envVar];
  if (fromLang) return { voiceId: fromLang, usingFallback: false, kind: 'language', envVar };
  if (!elevenLabsVoiceFallbackAllowed()) {
    throw new MissingVoiceIdError(language, envVar);
  }
  // Local-development fallback only. Production should fail loudly on missing
  // language/persona voices unless ELEVENLABS_ALLOW_PUBLIC_FALLBACK is set.
  const fromEn = process.env.ELEVENLABS_VOICE_ID_EN;
  if (fromEn) {
    if (!_publicFallbackWarned.has(`en:${language}`)) {
      _publicFallbackWarned.add(`en:${language}`);
      console.warn('[elevenlabs] using EN voice fallback for non-English locale', { language, envVar });
    }
    return { voiceId: fromEn, usingFallback: true, kind: 'en' };
  }
  // Final local-development fallback so a fresh checkout can produce audio.
  if (elevenLabsVoiceFallbackAllowed()) {
    if (!_publicFallbackWarned.has(`public:${language}`)) {
      _publicFallbackWarned.add(`public:${language}`);
      console.warn('[elevenlabs] tts.public_fallback_used — neither language nor EN voice configured', { language, envVar });
    }
    return { voiceId: RACHEL_PUBLIC_VOICE_ID, usingFallback: true, kind: 'public' };
  }
  throw new MissingVoiceIdError(language, envVar);
}

// Legacy alias kept for callers that just want the string.
export function resolveVoiceId(language, requested) {
  return resolveVoiceMeta(language, requested).voiceId;
}

export function voiceReadiness({ personaIds = DEFAULT_PERSONA_IDS } = {}) {
  const fallbackAllowed = elevenLabsVoiceFallbackAllowed();
  const supportedLanguages = ALLOWED_LANGS.map((code) => ({
    code,
    english: LANGUAGES[code].english,
    name: LANGUAGES[code].name,
    rtl: !!LANGUAGES[code].rtl,
    tonal: !!LANGUAGES[code].tonal,
    sttCode: LANGUAGES[code].sttCode || code,
    voiceEnv: LANGUAGES[code].voiceEnv,
  }));
  const languageVoices = supportedLanguages.map((lang) => ({
    code: lang.code,
    voiceEnv: lang.voiceEnv,
    configured: !!process.env[lang.voiceEnv],
  }));
  const personaVoices = personaIds.map((personaId) => ({
    personaId,
    languages: supportedLanguages.map((lang) => {
      const keys = personaVoiceEnvKeys(personaId, lang.code);
      return {
        code: lang.code,
        envVar: keys.language,
        configured: !!process.env[keys.language],
        genericEnvVar: keys.generic,
        genericConfigured: !!process.env[keys.generic],
        ready: !!(process.env[keys.language] || process.env[keys.generic] || process.env[lang.voiceEnv] || fallbackAllowed),
      };
    }),
  }));
  const missingPersonaVoiceCoverage = personaVoices.flatMap((persona) =>
    persona.languages
      .filter((entry) => !entry.configured && !entry.genericConfigured)
      .map((entry) => ({
        personaId: persona.personaId,
        code: entry.code,
        envVar: entry.envVar,
        genericEnvVar: entry.genericEnvVar,
        coveredByLanguageVoice: !!languageVoices.find((voice) => voice.code === entry.code)?.configured,
        coveredByFallback: fallbackAllowed,
      }))
  );
  return {
    supportedLanguages,
    stt: {
      provider: 'elevenlabs',
      model: process.env.ELEVENLABS_STT_MODEL || 'scribe_v2',
      realtimeModel: REALTIME_STT_MODEL,
    },
    tts: {
      provider: 'elevenlabs',
      model: process.env.ELEVENLABS_MODEL || 'auto:eleven_flash_v2_5_or_eleven_turbo_v2_5',
      transport: 'http_stream',
      websocket: {
        enabled: elevenLabsTtsWebsocketEnabled(),
        tokenType: 'tts_websocket',
        model: process.env.ELEVENLABS_TTS_WEBSOCKET_MODEL || TTS_WEBSOCKET_MODEL,
        supportsAutoMode: true,
        supportsSyncAlignment: true,
        fallback: 'http_stream',
      },
      fallbackAllowed,
      strictVoiceConfig: !fallbackAllowed,
      missingVoiceEnvKeys: languageVoices.filter((v) => !v.configured).map((v) => v.voiceEnv),
      languageVoices,
      personaVoices,
      missingPersonaVoiceCoverage,
    },
    media: {
      forcedAlignment: envFlag('ELEVENLABS_FORCE_ALIGNMENT_ENABLED', true),
      audioIsolation: envFlag('ELEVENLABS_AUDIO_ISOLATION_ENABLED', true),
      soundEffects: envFlag('ELEVENLABS_SOUND_EFFECTS_ENABLED', false),
      music: {
        enabled: envFlag('ELEVENLABS_MUSIC_ENABLED', false),
        model: elevenLabsMusicModel(),
        requiredEnvVars: ['ELEVENLABS_API_KEY', 'ELEVENLABS_MUSIC_ENABLED'],
      },
      videoTranscription: elevenLabsVideoTranscriptionEnabled(),
      visualGeneration: 'unavailable',
      voiceClone: {
        enabled: elevenLabsVoiceCloneEnabled(),
        configured: !!process.env.ELEVENLABS_API_KEY,
        mode: 'self_voice_private_practice',
        requiredEnvVars: ['ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_CLONE_ENABLED'],
      },
      ttsWebsocket: elevenLabsTtsWebsocketEnabled(),
      agentCoach: (() => {
        const cfg = resolveAgentCoachConfig();
        return {
          enabled: cfg.enabled,
          configured: cfg.configured,
          agentEnvVar: cfg.agentEnvVar,
          requiredEnvVars: cfg.requiredEnvVars,
          branchConfigured: cfg.branchConfigured,
          environment: cfg.environment,
        };
      })(),
      requiredEnvVars: {
        forcedAlignment: ['ELEVENLABS_API_KEY', 'ELEVENLABS_FORCE_ALIGNMENT_ENABLED'],
        audioIsolation: ['ELEVENLABS_API_KEY', 'ELEVENLABS_AUDIO_ISOLATION_ENABLED'],
        soundEffects: ['ELEVENLABS_API_KEY', 'ELEVENLABS_SOUND_EFFECTS_ENABLED'],
        music: ['ELEVENLABS_API_KEY', 'ELEVENLABS_MUSIC_ENABLED'],
        videoTranscription: ['ELEVENLABS_API_KEY', 'ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED'],
        visualGeneration: ['ELEVENLABS_VISUAL_GENERATION_ENABLED'],
        voiceClone: ['ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_CLONE_ENABLED'],
        ttsWebsocket: ['ELEVENLABS_API_KEY', 'ELEVENLABS_TTS_WEBSOCKET_ENABLED'],
        agentCoach: ['ELEVENLABS_API_KEY', 'ELEVENLABS_AGENT_COACH_ID', 'ELEVENLABS_AGENT_COACH_ENABLED'],
      },
      pronunciationDictionaries: supportedLanguages.map((lang) => {
        const envVar = `ELEVENLABS_PRON_DICT_${lang.code.toUpperCase()}`;
        return { code: lang.code, envVar, configured: !!process.env[envVar] };
      }),
    },
  };
}

// Two-phase abort so an ElevenLabs incident can't burn the whole 60s function
// budget *and* the user's pre-deducted TTS chars. CONNECT covers TLS+headers
// (fail fast if the pod is dead). TOTAL is a wall-clock ceiling that catches
// upstream stalls between the headers and the first audio byte.
function positiveMs(envName, fallback) {
  const n = Number(process.env[envName]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
const TTS_CONNECT_MS = positiveMs('ELEVENLABS_TTS_CONNECT_MS', 5000);
const TTS_TOTAL_MS = positiveMs('ELEVENLABS_TTS_TOTAL_MS', 20000);
const STT_CONNECT_MS = positiveMs('ELEVENLABS_STT_CONNECT_MS', 3500);
const STT_TOTAL_MS = positiveMs('ELEVENLABS_STT_TOTAL_MS', 20000);
const MUSIC_CONNECT_MS = positiveMs('ELEVENLABS_MUSIC_CONNECT_MS', 5000);
const MUSIC_TOTAL_MS = positiveMs('ELEVENLABS_MUSIC_TOTAL_MS', 45000);
const VOICE_CLONE_CONNECT_MS = positiveMs('ELEVENLABS_VOICE_CLONE_CONNECT_MS', 5000);
const VOICE_CLONE_TOTAL_MS = positiveMs('ELEVENLABS_VOICE_CLONE_TOTAL_MS', 60000);

// A caller-supplied timeout may only ever *reduce* the configured ceiling, and
// never below `floorMs` (a sub-500ms HTTP round trip is guaranteed to fail).
// Route handlers pass the sliver of budget they can still afford — see
// lib/deadline.js — so one sequential external call can't eat the whole route.
function boundTimeoutMs(requestedMs, ceilingMs, floorMs = 500) {
  const requested = Number(requestedMs);
  if (!Number.isFinite(requested) || requested <= 0) return ceilingMs;
  return Math.max(floorMs, Math.min(requested, ceilingMs));
}

function elevenLabsApiKey() {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) {
    const err = new Error('missing_elevenlabs_key');
    err.code = 'missing_elevenlabs_key';
    throw err;
  }
  return key;
}

export async function createRealtimeScribeToken() {
  const key = elevenLabsApiKey();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('elevenlabs_token_timeout')), 5000);
  let res;
  try {
    res = await fetch(`${SINGLE_USE_TOKEN_ENDPOINT}/realtime_scribe`, {
      method: 'POST',
      headers: { 'xi-api-key': key },
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    const err = new Error(`elevenlabs_token_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(timer);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_token_http_${res.status}:${body.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  if (!data?.token) {
    const err = new Error('elevenlabs_token_missing');
    err.code = 'upstream_error';
    throw err;
  }
  return { token: data.token, expiresInSec: 900, model: REALTIME_STT_MODEL };
}

export async function createTtsWebsocketToken() {
  const key = elevenLabsApiKey();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('elevenlabs_tts_token_timeout')), 5000);
  let res;
  try {
    res = await fetch(`${SINGLE_USE_TOKEN_ENDPOINT}/tts_websocket`, {
      method: 'POST',
      headers: { 'xi-api-key': key },
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    const err = new Error(`elevenlabs_tts_token_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(timer);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_tts_token_http_${res.status}:${body.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  if (!data?.token) {
    const err = new Error('elevenlabs_tts_token_missing');
    err.code = 'upstream_error';
    throw err;
  }
  return {
    token: data.token,
    expiresInSec: 900,
    model: process.env.ELEVENLABS_TTS_WEBSOCKET_MODEL || TTS_WEBSOCKET_MODEL,
  };
}

export async function createAgentCoachSession({ includeConversationId = true } = {}) {
  const cfg = resolveAgentCoachConfig();
  if (!cfg.enabled) {
    const err = new Error('agent_coach_disabled');
    err.code = 'agent_coach_disabled';
    throw err;
  }
  if (!cfg.configured) {
    const err = new Error('agent_coach_not_configured');
    err.code = 'agent_coach_not_configured';
    throw err;
  }
  const key = elevenLabsApiKey();
  const params = new URLSearchParams({
    agent_id: cfg.agentId,
    include_conversation_id: includeConversationId ? 'true' : 'false',
  });
  if (cfg.branchId) params.set('branch_id', cfg.branchId);
  if (cfg.environment) params.set('environment', cfg.environment);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('elevenlabs_agent_session_timeout')), 5000);
  let res;
  try {
    res = await fetch(`${CONVAI_SIGNED_URL_ENDPOINT}?${params.toString()}`, {
      method: 'GET',
      headers: { 'xi-api-key': key },
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    const err = new Error(`elevenlabs_agent_session_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(timer);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_agent_session_http_${res.status}:${body.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!data?.signed_url) {
    const err = new Error('elevenlabs_agent_session_missing_signed_url');
    err.code = 'upstream_error';
    throw err;
  }
  return {
    signedUrl: data.signed_url,
    conversationId: data.conversation_id || null,
    expiresInSec: Number(data.expires_in_sec || data.expires_at || 0) || undefined,
    environment: cfg.environment,
  };
}

function abortableTimeouts({ ctrl, connectMs, totalMs, connectReason, totalReason }) {
  let aborted = false;
  const abortWith = (reason) => {
    if (aborted) return;
    aborted = true;
    try { ctrl.abort(reason); } catch {}
  };
  return {
    connectTimer: setTimeout(() => abortWith(new Error(connectReason)), connectMs),
    totalTimer: setTimeout(() => abortWith(new Error(totalReason)), totalMs),
  };
}

// ElevenLabs Speech to Text proxy helper. Used by /api/stt, /api/pronunciation,
// and short audio/video clip ingestion so voice input stays on ElevenLabs.
async function transcribeFile({ file, mime = 'audio/webm', filename = 'audio.webm', language, timestamps = false, webhook = false, timeoutMs = null }) {
  const key = elevenLabsApiKey();
  const model = process.env.ELEVENLABS_STT_MODEL || 'scribe_v2';
  const fd = new FormData();
  fd.append('model_id', model);
  fd.append('file', new Blob([file], { type: mime || 'audio/webm' }), filename);
  fd.append('tag_audio_events', 'false');
  fd.append('diarize', 'false');
  fd.append('timestamps_granularity', timestamps ? 'word' : 'none');
  if (webhook) fd.append('webhook', 'true');
  const lang = language ? elevenLabsSttLangCode(language) : '';
  if (lang) fd.append('language_code', lang);

  const ctrl = new AbortController();
  const effectiveTotalMs = boundTimeoutMs(timeoutMs, STT_TOTAL_MS);
  const { connectTimer, totalTimer } = abortableTimeouts({
    ctrl,
    connectMs: Math.min(STT_CONNECT_MS, effectiveTotalMs),
    totalMs: effectiveTotalMs,
    connectReason: 'elevenlabs_stt_connect_timeout',
    totalReason: 'elevenlabs_stt_total_timeout',
  });

  let res;
  try {
    res = await fetch(STT_ENDPOINT, {
      method: 'POST',
      headers: { 'xi-api-key': key },
      body: fd,
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_stt_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_stt_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  try {
    return await res.json();
  } finally {
    clearTimeout(totalTimer);
  }
}

export async function transcribeAudio({ audio, mime = 'audio/webm', filename = 'audio.webm', language, timestamps = false, timeoutMs = null }) {
  return transcribeFile({ file: audio, mime, filename, language, timestamps, timeoutMs });
}

export async function transcribeMedia({ file, mime = 'audio/webm', filename = 'media.webm', language, timestamps = true, webhook = false, timeoutMs = null }) {
  return transcribeFile({ file, mime, filename, language, timestamps, webhook, timeoutMs });
}

export async function forceAlign({ audio, mime = 'audio/webm', filename = 'audio.webm', text }) {
  const key = elevenLabsApiKey();
  const fd = new FormData();
  fd.append('file', new Blob([audio], { type: mime || 'audio/webm' }), filename);
  fd.append('text', String(text || ''));

  const ctrl = new AbortController();
  const { connectTimer, totalTimer } = abortableTimeouts({
    ctrl,
    connectMs: STT_CONNECT_MS,
    totalMs: STT_TOTAL_MS,
    connectReason: 'elevenlabs_alignment_connect_timeout',
    totalReason: 'elevenlabs_alignment_total_timeout',
  });

  let res;
  try {
    res = await fetch(FORCED_ALIGNMENT_ENDPOINT, {
      method: 'POST',
      headers: { 'xi-api-key': key },
      body: fd,
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_alignment_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_alignment_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  try {
    return await res.json();
  } finally {
    clearTimeout(totalTimer);
  }
}

export async function isolateAudio({ audio, mime = 'audio/webm', filename = 'audio.webm', timeoutMs = null }) {
  const key = elevenLabsApiKey();
  const fd = new FormData();
  fd.append('audio', new Blob([audio], { type: mime || 'audio/webm' }), filename);

  const ctrl = new AbortController();
  const effectiveTotalMs = boundTimeoutMs(timeoutMs, STT_TOTAL_MS);
  const { connectTimer, totalTimer } = abortableTimeouts({
    ctrl,
    connectMs: Math.min(STT_CONNECT_MS, effectiveTotalMs),
    totalMs: effectiveTotalMs,
    connectReason: 'elevenlabs_isolation_connect_timeout',
    totalReason: 'elevenlabs_isolation_total_timeout',
  });

  let res;
  try {
    res = await fetch(AUDIO_ISOLATION_STREAM_ENDPOINT, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Accept': 'audio/mpeg',
      },
      body: fd,
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_isolation_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_isolation_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  clearTimeout(totalTimer);
  return {
    body: res.body,
    contentType: res.headers.get('content-type') || 'audio/mpeg',
  };
}

export async function createSoundEffect({ text, durationSeconds, loop = false, modelId } = {}) {
  const key = elevenLabsApiKey();
  const duration = Number(durationSeconds);
  const body = {
    text: String(text || ''),
    ...(Number.isFinite(duration) && duration > 0 ? { duration_seconds: duration } : {}),
    ...(loop ? { loop: true } : {}),
    model_id: modelId || process.env.ELEVENLABS_SOUND_EFFECTS_MODEL || ELEVENLABS_SOUND_EFFECTS_MODEL,
  };

  const ctrl = new AbortController();
  const { connectTimer, totalTimer } = abortableTimeouts({
    ctrl,
    connectMs: STT_CONNECT_MS,
    totalMs: STT_TOTAL_MS,
    connectReason: 'elevenlabs_sound_effect_connect_timeout',
    totalReason: 'elevenlabs_sound_effect_total_timeout',
  });

  let res;
  try {
    res = await fetch(`${SOUND_GENERATION_ENDPOINT}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        'Accept': 'audio/mpeg',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_sound_effect_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_sound_effect_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  clearTimeout(totalTimer);
  return {
    body: res.body,
    contentType: res.headers.get('content-type') || 'audio/mpeg',
    contentLength: Number(res.headers.get('content-length')) || 0,
    model: body.model_id,
  };
}

export async function streamMusic({ prompt, compositionPlan, durationSeconds = 12, instrumental = true, modelId } = {}) {
  const key = elevenLabsApiKey();
  const duration = Number(durationSeconds);
  const musicLengthMs = Math.round(Math.min(20, Math.max(3, Number.isFinite(duration) ? duration : 12)) * 1000);
  const resolvedModel = modelId || elevenLabsMusicModel();
  const hasPlan = !!compositionPlan && Array.isArray(compositionPlan?.chunks) && compositionPlan.chunks.length > 0;
  const body = hasPlan ? {
    composition_plan: compositionPlan,
    model_id: resolvedModel,
    store_for_inpainting: false,
  } : {
    prompt: String(prompt || ''),
    music_length_ms: musicLengthMs,
    model_id: resolvedModel,
    force_instrumental: instrumental !== false,
    store_for_inpainting: false,
  };

  const ctrl = new AbortController();
  const { connectTimer, totalTimer } = abortableTimeouts({
    ctrl,
    connectMs: MUSIC_CONNECT_MS,
    totalMs: MUSIC_TOTAL_MS,
    connectReason: 'elevenlabs_music_connect_timeout',
    totalReason: 'elevenlabs_music_total_timeout',
  });

  let res;
  try {
    res = await fetch(`${MUSIC_STREAM_ENDPOINT}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        'Accept': 'audio/mpeg',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_music_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_music_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  clearTimeout(totalTimer);
  return {
    body: res.body,
    contentType: res.headers.get('content-type') || 'audio/mpeg',
    contentLength: Number(res.headers.get('content-length')) || 0,
    model: body.model_id,
  };
}

export async function createInstantVoiceClone({ audio, mime = 'audio/webm', filename = 'sample.webm', name, description = '', removeBackgroundNoise = true } = {}) {
  const key = elevenLabsApiKey();
  const safeName = String(name || '').trim().slice(0, 80);
  if (!safeName) {
    const err = new Error('voice_clone_name_required');
    err.code = 'invalid_request';
    throw err;
  }
  if (!audio?.length) {
    const err = new Error('voice_clone_audio_required');
    err.code = 'invalid_request';
    throw err;
  }

  const fd = new FormData();
  fd.append('name', safeName);
  fd.append('files[]', new Blob([audio], { type: mime || 'audio/webm' }), filename || 'sample.webm');
  fd.append('remove_background_noise', removeBackgroundNoise ? 'true' : 'false');
  const desc = String(description || '').trim().slice(0, 220);
  if (desc) fd.append('description', desc);
  fd.append('labels', JSON.stringify({
    source: 'hablaya',
    use: 'self_voice_private_practice',
  }));

  const ctrl = new AbortController();
  const { connectTimer, totalTimer } = abortableTimeouts({
    ctrl,
    connectMs: VOICE_CLONE_CONNECT_MS,
    totalMs: VOICE_CLONE_TOTAL_MS,
    connectReason: 'elevenlabs_voice_clone_connect_timeout',
    totalReason: 'elevenlabs_voice_clone_total_timeout',
  });

  let res;
  try {
    res = await fetch(`${VOICES_ENDPOINT}/add`, {
      method: 'POST',
      headers: { 'xi-api-key': key },
      body: fd,
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_voice_clone_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_voice_clone_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  try {
    return await res.json();
  } finally {
    clearTimeout(totalTimer);
  }
}

export async function deleteVoiceClone({ voiceId } = {}) {
  const key = elevenLabsApiKey();
  const id = String(voiceId || '').trim();
  if (!id) {
    const err = new Error('voice_clone_id_required');
    err.code = 'invalid_request';
    throw err;
  }

  const ctrl = new AbortController();
  const { connectTimer, totalTimer } = abortableTimeouts({
    ctrl,
    connectMs: VOICE_CLONE_CONNECT_MS,
    totalMs: VOICE_CLONE_TOTAL_MS,
    connectReason: 'elevenlabs_voice_delete_connect_timeout',
    totalReason: 'elevenlabs_voice_delete_total_timeout',
  });

  let res;
  try {
    res = await fetch(`${VOICES_ENDPOINT}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'xi-api-key': key },
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_voice_delete_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    throw err;
  }
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_voice_delete_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    throw err;
  }
  try {
    return await res.json().catch(() => ({ status: 'ok' }));
  } finally {
    clearTimeout(totalTimer);
  }
}

// Shared voice+model resolution so the deterministic cache (lib/tts-cache.js)
// and the actual synthesis call can never disagree on identity. Pure — no
// network, no side effects; resolveVoiceMeta may throw MissingVoiceIdError.
export function resolveTtsRequestMeta({ text, language = 'en', voiceId, personaId, modelId, latencyMode = 'normal', flashMaxChars = 220 }) {
  const meta = resolveVoiceMeta(language, voiceId, { personaId });
  // Pick model by env override, then heuristic (short turns → flash for lower
  // TTFB, longer prose → turbo for slightly higher quality). All three models
  // (multilingual_v2 / flash_v2_5 / turbo_v2_5) cover the 16 HablaYa langs.
  const model = modelId
    || process.env.ELEVENLABS_MODEL
    || (latencyMode === 'low' || (typeof text === 'string' && text.length < flashMaxChars) ? 'eleven_flash_v2_5' : 'eleven_turbo_v2_5');
  return { voiceId: meta.voiceId, usingFallback: meta.usingFallback, kind: meta.kind, model };
}

// Returns the upstream response body stream + metadata. The route consumes
// `body` (forwarded chunk-by-chunk to the browser) and uses `usingFallback`
// to surface an `X-TTS-Fallback: 1` header so operators can spot misconfig
// from client-side telemetry. `signal` (optional) propagates a caller-side
// abort — e.g. the client disconnecting mid-synthesis — into the upstream
// request so ElevenLabs stops generating and the route can refund quota.
export async function streamTTS({ text, language = 'en', voiceId, voiceKind, personaId, modelId, stability = 0.45, similarity = 0.75, latencyMode = 'normal', previousText = '', speechSpeed = 1, signal }) {
  const key = elevenLabsApiKey();
  const meta = resolveVoiceMeta(language, voiceId, { personaId });
  const lowLatency = latencyMode === 'low';
  const cleanPreviousText = String(previousText || '').trim().slice(-1000);
  // Pick model by env override, then heuristic (short turns → flash for lower
  // TTFB, longer prose → turbo for slightly higher quality). All three models
  // (multilingual_v2 / flash_v2_5 / turbo_v2_5) cover the 16 HablaYa langs.
  const resolvedModel = modelId
    || process.env.ELEVENLABS_MODEL
    || (lowLatency || (typeof text === 'string' && text.length < 220) ? 'eleven_flash_v2_5' : 'eleven_turbo_v2_5');
  const optimizeLatency = String(process.env.ELEVENLABS_OPTIMIZE_STREAMING_LATENCY || '').trim();
  const params = new URLSearchParams({ output_format: 'mp3_44100_128' });
  if (optimizeLatency) params.set('optimize_streaming_latency', optimizeLatency);
  const url = `${ENDPOINT}/${meta.voiceId}/stream?${params.toString()}`;
  const dictionaryLocators = pronunciationDictionaryLocators(language);

  const ctrl = new AbortController();
  let aborted = false;
  const abortWith = (reason) => { if (aborted) return; aborted = true; try { ctrl.abort(reason); } catch {} };
  const onCallerAbort = () => abortWith(signal?.reason);
  if (signal?.aborted) abortWith(signal?.reason);
  else signal?.addEventListener('abort', onCallerAbort, { once: true });
  const connectTimer = setTimeout(() => abortWith(new Error('elevenlabs_connect_timeout')), TTS_CONNECT_MS);
  const totalTimer = setTimeout(() => abortWith(new Error('elevenlabs_total_timeout')), TTS_TOTAL_MS);

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        'Accept': 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: resolvedModel,
        ...(cleanPreviousText ? { previous_text: cleanPreviousText } : {}),
        // Forces the model to apply the correct text-normalization pipeline.
        // Without it, mixed-script ja/zh/ko inputs frequently get
        // mis-normalized into garbled phonemes; ar loses diacritic handling.
        language_code: elevenLabsLangCode(language),
        ...(dictionaryLocators.length ? { pronunciation_dictionary_locators: dictionaryLocators } : {}),
        voice_settings: { stability, similarity_boost: similarity, style: 0.2, use_speaker_boost: true, speed: normalizeVoicePreferences({ speechSpeed }).speechSpeed ?? 1 },
      }),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    err.refundable = true;
    throw err;
  }
  // Headers received — connect phase is done either way.
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    err.refundable = true;
    throw err;
  }
  // Caller owns the body stream from here. We can't keep the total timer
  // alive without risking a mid-stream abort that cuts audio off, so we
  // clear it: post-headers stalls are caught by the route's 60s ceiling.
  clearTimeout(totalTimer);
  return {
    body: res.body, // ReadableStream<Uint8Array>
    voiceId: meta.voiceId,
    usingFallback: meta.usingFallback,
    kind: voiceKind || meta.kind,
    model: resolvedModel,
  };
}

// Variant that requests character-level alignment alongside the audio. Used
// by /api/tts when the client asks for `timestamps: true` (karaoke's "Listen"
// flow). Response body is NDJSON: each line is a JSON object containing
// `audio_base64` (the next mp3 chunk) and `alignment` with character start
// times in seconds. The route forwards the body to the browser unchanged;
// app/lib/audio.js parses it and drives word-highlight from the timestamps.
export async function streamTTSWithTimestamps({ text, language = 'en', voiceId, voiceKind, personaId, modelId, stability = 0.45, similarity = 0.75, speechSpeed = 1, latencyMode = 'normal', previousText = '', signal }) {
  const key = elevenLabsApiKey();
  const meta = resolveVoiceMeta(language, voiceId, { personaId });
  const resolvedModel = modelId
    || process.env.ELEVENLABS_MODEL
    || (latencyMode === 'low' || (typeof text === 'string' && text.length < 200) ? 'eleven_flash_v2_5' : 'eleven_turbo_v2_5');
  const optimizeLatency = String(process.env.ELEVENLABS_OPTIMIZE_STREAMING_LATENCY || '').trim();
  const params = new URLSearchParams({ output_format: 'mp3_44100_128' });
  if (optimizeLatency) params.set('optimize_streaming_latency', optimizeLatency);
  const url = `${ENDPOINT}/${meta.voiceId}/stream/with-timestamps?${params.toString()}`;
  const dictionaryLocators = pronunciationDictionaryLocators(language);

  const cleanPreviousText = String(previousText || '').trim().slice(-1000);

  const ctrl = new AbortController();
  let aborted = false;
  const abortWith = (reason) => { if (aborted) return; aborted = true; try { ctrl.abort(reason); } catch {} };
  const onCallerAbort = () => abortWith(signal?.reason);
  if (signal?.aborted) abortWith(signal?.reason);
  else signal?.addEventListener('abort', onCallerAbort, { once: true });
  const connectTimer = setTimeout(() => abortWith(new Error('elevenlabs_connect_timeout')), TTS_CONNECT_MS);
  const totalTimer = setTimeout(() => abortWith(new Error('elevenlabs_total_timeout')), TTS_TOTAL_MS);

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        // Different Accept than the audio path: server returns NDJSON.
        'Accept': 'application/x-ndjson',
      },
      body: JSON.stringify({
        text,
        model_id: resolvedModel,
        ...(cleanPreviousText ? { previous_text: cleanPreviousText } : {}),
        language_code: elevenLabsLangCode(language),
        ...(dictionaryLocators.length ? { pronunciation_dictionary_locators: dictionaryLocators } : {}),
        voice_settings: { stability, similarity_boost: similarity, style: 0.2, use_speaker_boost: true, speed: normalizeVoicePreferences({ speechSpeed }).speechSpeed ?? 1 },
      }),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    const err = new Error(`elevenlabs_fetch_failed:${e?.message || e}`);
    err.code = 'fetch_failed';
    err.refundable = true;
    throw err;
  }
  clearTimeout(connectTimer);
  if (!res.ok) {
    clearTimeout(totalTimer);
    const t = await res.text().catch(() => '');
    const err = new Error(`elevenlabs_http_${res.status}:${t.slice(0, 200)}`);
    err.code = 'upstream_error';
    err.status = res.status;
    err.refundable = true;
    throw err;
  }
  clearTimeout(totalTimer);
  return {
    body: res.body,
    voiceId: meta.voiceId,
    usingFallback: meta.usingFallback,
    kind: voiceKind || meta.kind,
    model: resolvedModel,
  };
}
