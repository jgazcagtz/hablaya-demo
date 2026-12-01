import { describe, expect, it, vi, beforeEach } from 'vitest';

import { invoke } from './helpers/http.js';
import { missionManifest } from '../lib/mission-catalog.js';

const mocks = vi.hoisted(() => ({
  streamTTS: vi.fn(),
  streamTTSWithTimestamps: vi.fn(),
  transcribeAudio: vi.fn(),
  isolateAudio: vi.fn(),
  elevenLabsFeatureEnabled: vi.fn(),
  // The pronunciation isolation retry is opt-in in production
  // (ELEVENLABS_ISOLATION_RETRY_ENABLED); these route tests exercise the
  // retry branch itself, so the mock defaults it ON.
  elevenLabsIsolationRetryEnabled: vi.fn(() => true),
  createRealtimeScribeToken: vi.fn(),
  createTtsWebsocketToken: vi.fn(),
  createAgentCoachSession: vi.fn(),
  elevenLabsAgentCoachEnabled: vi.fn(),
  elevenLabsTtsWebsocketEnabled: vi.fn(),
  resolveVoiceMeta: vi.fn(),
  elevenLabsLangCode: vi.fn(),
  resolvePronunciationDictionary: vi.fn(),
  voiceReadiness: vi.fn(),
  voiceRolloutForUser: vi.fn(),
  consume: vi.fn(),
  consumeIPSafe: vi.fn(),
  recordCorrectness: vi.fn(async () => {}),
  recordActivitySummary: vi.fn(async () => ({ ok: true })),
  awardProgressEvent: vi.fn(async () => ({ replay: false, summary: { xp: 10 }, awardedBadges: [] })),
  logError: vi.fn(),
  logWarn: vi.fn(),
  docs: new Map(),
  MissingVoiceIdError: class MissingVoiceIdError extends Error {
    constructor(language = 'ja', envVar = 'ELEVENLABS_VOICE_ID_JA') {
      super('missing_voice_id');
      this.language = language;
      this.envVar = envVar;
    }
  },
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'u@example.com' })),
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((err, _req, res) => {
    res.statusCode = err?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
  TTS_CHARS_DAILY_LIMIT: 10000,
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
}));

vi.mock('../lib/logger.js', () => ({
  logError: mocks.logError,
  logWarn: mocks.logWarn,
}));

vi.mock('../lib/elevenlabs.js', () => ({
  streamTTS: mocks.streamTTS,
  streamTTSWithTimestamps: mocks.streamTTSWithTimestamps,
  transcribeAudio: mocks.transcribeAudio,
  isolateAudio: mocks.isolateAudio,
  elevenLabsFeatureEnabled: mocks.elevenLabsFeatureEnabled,
  elevenLabsIsolationRetryEnabled: mocks.elevenLabsIsolationRetryEnabled,
  createRealtimeScribeToken: mocks.createRealtimeScribeToken,
  createTtsWebsocketToken: mocks.createTtsWebsocketToken,
  createAgentCoachSession: mocks.createAgentCoachSession,
  elevenLabsAgentCoachEnabled: mocks.elevenLabsAgentCoachEnabled,
  elevenLabsTtsWebsocketEnabled: mocks.elevenLabsTtsWebsocketEnabled,
  resolveVoiceMeta: mocks.resolveVoiceMeta,
  elevenLabsLangCode: mocks.elevenLabsLangCode,
  resolvePronunciationDictionary: mocks.resolvePronunciationDictionary,
  voiceReadiness: mocks.voiceReadiness,
  MissingVoiceIdError: mocks.MissingVoiceIdError,
}));

vi.mock('../lib/voice-rollout.js', () => ({
  voiceRolloutForUser: mocks.voiceRolloutForUser,
}));

vi.mock('../lib/correctness.js', () => ({
  recordCorrectness: mocks.recordCorrectness,
}));

function practiceDocRef(path) {
  return {
    path,
    get: vi.fn(async () => {
      const value = mocks.docs.get(path);
      return { exists: Boolean(value), data: () => value };
    }),
    set: vi.fn(async (data, opts) => {
      const next = opts?.merge ? { ...(mocks.docs.get(path) || {}), ...data } : { ...data };
      mocks.docs.set(path, next);
    }),
    collection: vi.fn((name) => ({
      doc: vi.fn((id) => practiceDocRef(`${path}/${name}/${id}`)),
    })),
  };
}

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => practiceDocRef(path)),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async (ref) => ref.get()),
      set: vi.fn(async (ref, data, opts) => ref.set(data, opts)),
    })),
  })),
}));

vi.mock('../lib/userProfile.js', () => ({
  getProfile: vi.fn(async () => ({})),
}));

vi.mock('../lib/entitlements.js', () => ({
  assertTargetLanguageAccess: vi.fn(async () => ({ allowed: true })),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, input = {}) => ({
    targetLanguage: input.targetLanguage || 'en',
    nativeLanguage: input.nativeLanguage || 'es',
    level: input.level || 'A2',
    profile: {},
  })),
  trackSubdocPath: vi.fn((uid, language, collection, id) =>
    `users/${uid}/languageTracks/${language}/${collection}/${id}`),
}));

vi.mock('../lib/course-context.js', () => ({
  resolveActivityCourseContext: vi.fn(async ({ input = {}, fallbackSource = 'pronunciation' }) => ({
    topicId: null,
    lessonId: null,
    canDoId: null,
    courseRunId: '',
    source: input.source || fallbackSource,
    questStep: '',
    creditAuthorized: false,
    curriculum: null,
  })),
}));

vi.mock('../lib/activity-summary.js', () => ({
  recordActivitySummary: mocks.recordActivitySummary,
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: mocks.awardProgressEvent,
  resolveTzOffset: vi.fn(async () => 0),
}));

const ttsHandler = (await import('../api/tts.js')).default;
const sttHandler = (await import('../api/stt.js')).default;
const pronunciationHandler = (await import('../api/pronunciation.js')).default;
const realtimeTokenHandler = (await import('../api/voice/realtime-token.js')).default;
const ttsTokenHandler = (await import('../api/voice/tts-token.js')).default;
const agentSessionHandler = (await import('../api/voice/agent-session.js')).default;
const voiceStatusHandler = (await import('../api/voice/status.js')).default;

function audioStream() {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('audio'));
      controller.close();
    },
  });
}

function multipartAudio() {
  const boundary = 'test-boundary';
  const body = [
    `--${boundary}`,
    'Content-Disposition: form-data; name="audio"; filename="voice.webm"',
    'Content-Type: audio/webm',
    '',
    'abc123',
    `--${boundary}--`,
    '',
  ].join('\r\n');
  return { boundary, body };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.recordActivitySummary.mockResolvedValue({ ok: true });
  mocks.docs.clear();
  delete process.env.ELEVENLABS_VOICE_SOPHIA_JA;
  mocks.elevenLabsTtsWebsocketEnabled.mockReturnValue(false);
  mocks.elevenLabsAgentCoachEnabled.mockReturnValue(false);
  mocks.elevenLabsFeatureEnabled.mockReturnValue(false);
  mocks.elevenLabsLangCode.mockImplementation((language) => language || 'en');
  mocks.resolvePronunciationDictionary.mockReturnValue(null);
  mocks.resolveVoiceMeta.mockReturnValue({
    voiceId: 'voice-safe',
    kind: 'persona',
    usingFallback: false,
  });
  mocks.voiceRolloutForUser.mockReturnValue({ lowLatencyV2: false, bilingualV2: false });
});

describe('voice API routes', () => {
  it('sets safe TTS diagnostics headers without exposing voice ids', async () => {
    mocks.streamTTS.mockImplementation(async (args) => ({
      body: audioStream(),
      usingFallback: false,
      kind: args.personaId ? 'persona' : 'language',
    }));

    const out = await invoke(ttsHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { text: 'こんにちは', language: 'ja', personaId: 'sophia' },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.streamTTS).toHaveBeenCalledWith(expect.objectContaining({
      language: 'ja',
      personaId: 'sophia',
    }));
    expect(out.headers['X-TTS-Voice-Kind']).toBe('persona');
    expect(out.headers['X-TTS-Language']).toBe('ja');
    expect(out.body).toContain('audio');
    expect(out.body).not.toContain('voice_');
  });

  it('passes low-latency voice context through to ElevenLabs TTS', async () => {
    mocks.streamTTS.mockImplementation(async () => ({
      body: audioStream(),
      usingFallback: false,
      kind: 'persona',
    }));

    const out = await invoke(ttsHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        text: 'hello',
        language: 'en',
        personaId: 'marco',
        latencyMode: 'low',
        previousText: 'earlier line',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.streamTTS).toHaveBeenCalledWith(expect.objectContaining({
      language: 'en',
      personaId: 'marco',
      latencyMode: 'low',
      previousText: 'earlier line',
    }));
  });

  it('rejects empty TTS text with safe diagnostics before charging quota', async () => {
    const out = await invoke(ttsHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { text: '   ', language: 'es', personaId: 'sophia' },
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'text_required' });
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.streamTTS).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith('tts', 'text_required', expect.objectContaining({
      language: 'es',
      personaId: 'sophia',
      hasTextField: true,
      rawTextType: 'string',
      rawTextLength: 3,
    }));
  });

  it('rejects oversized TTS text instead of silently truncating it', async () => {
    const privateText = 'x'.repeat(1501);
    const out = await invoke(ttsHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { text: privateText, language: 'en', personaId: 'sophia' },
    });

    expect(out.statusCode).toBe(422);
    expect(out.json).toEqual({ error: 'tts_text_too_long', maxChars: 1500 });
    expect(JSON.stringify(out.json)).not.toContain(privateText);
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.streamTTS).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith('tts', 'text_too_long', {
      language: 'en',
      personaId: 'sophia',
      normalizedLength: 1501,
      maxChars: 1500,
    });
  });

  it('passes the exact TTS length boundary without losing text', async () => {
    const text = 'x'.repeat(1500);
    mocks.streamTTS.mockResolvedValue({
      body: audioStream(),
      usingFallback: false,
      kind: 'language',
    });

    const out = await invoke(ttsHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { text, language: 'en' },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.streamTTS).toHaveBeenCalledWith(expect.objectContaining({ text }));
    expect(mocks.consume).toHaveBeenCalledWith(expect.objectContaining({ units: 1500 }));
  });

  it('logs invalid TTS JSON as a searchable 400 reason', async () => {
    const out = await invoke(ttsHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
        'content-type': 'application/json',
        'content-length': '1',
      },
      body: '{',
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'invalid_json' });
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.streamTTS).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith('tts', 'invalid_json', expect.objectContaining({
      contentType: 'application/json',
      contentLength: 1,
    }));
  });

  it('returns a safe missing-voice error from TTS without leaking env values', async () => {
    mocks.streamTTS.mockRejectedValue(new mocks.MissingVoiceIdError('ja', 'ELEVENLABS_VOICE_ID_JA'));

    const out = await invoke(ttsHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { text: 'hello', language: 'ja', personaId: 'sophia' },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'tts_voice_not_configured', language: 'ja' });
    expect(JSON.stringify(out.json)).not.toContain('ELEVENLABS_VOICE_ID_JA');
    expect(mocks.logError).toHaveBeenCalledWith('tts', 'missing_voice_id', expect.objectContaining({
      language: 'ja',
      envVar: 'ELEVENLABS_VOICE_ID_JA',
    }));
  });

  it('creates a realtime STT token without exposing the API key', async () => {
    mocks.createRealtimeScribeToken.mockResolvedValue({
      token: 'sutkn_test',
      expiresInSec: 900,
      model: 'scribe_v2_realtime',
    });

    const out = await invoke(realtimeTokenHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({
      token: 'sutkn_test',
      expiresInSec: 900,
      model: 'scribe_v2_realtime',
      commitStrategy: 'vad',
    });
    expect(JSON.stringify(out.json)).not.toContain('ELEVENLABS_API_KEY');
  });

  it('stamps scribe v3 live + turn_prediction only for rollout users', async () => {
    mocks.createRealtimeScribeToken.mockResolvedValue({
      token: 'sutkn_v3',
      expiresInSec: 900,
      model: 'scribe_v2_realtime',
    });
    // The route trusts the server-owned rollout assignment; the client cannot
    // self-select a model.
    mocks.voiceRolloutForUser.mockReturnValue({ lowLatencyV2: true, bilingualV2: true, sttV3: true });
    try {
      const out = await invoke(realtimeTokenHandler, {
        method: 'POST',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      });
      expect(out.statusCode).toBe(200);
      expect(out.json).toEqual({
        token: 'sutkn_v3',
        expiresInSec: 900,
        model: 'scribe_v3_live',
        commitStrategy: 'turn_prediction',
      });
    } finally {
      mocks.voiceRolloutForUser.mockReturnValue({ lowLatencyV2: false, bilingualV2: false });
    }
  });

  it('returns opaque realtime-token provider errors', async () => {
    const err = new Error('provider secret detail');
    err.code = 'upstream_error';
    err.status = 500;
    mocks.createRealtimeScribeToken.mockRejectedValue(err);

    const out = await invoke(realtimeTokenHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'realtime_stt_token_failed', retryable: true });
    expect(JSON.stringify(out.json)).not.toContain('provider secret detail');
  });

  it('keeps TTS websocket tokens disabled by default', async () => {
    const out = await invoke(ttsTokenHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { language: 'en', personaId: 'sophia' },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'tts_websocket_disabled' });
    expect(mocks.createTtsWebsocketToken).not.toHaveBeenCalled();
  });

  it('keeps ElevenAgents coach sessions disabled by default', async () => {
    const out = await invoke(agentSessionHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { language: 'en', level: 'A2' },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'agent_coach_disabled' });
    expect(mocks.createAgentCoachSession).not.toHaveBeenCalled();
  });

  it('creates a signed ElevenAgents coach session without leaking keys or agent ids', async () => {
    mocks.elevenLabsAgentCoachEnabled.mockReturnValue(true);
    mocks.createAgentCoachSession.mockResolvedValue({
      signedUrl: 'wss://api.elevenlabs.io/v1/convai/conversation?sig=safe',
      conversationId: 'conv_123',
      expiresInSec: 900,
    });

    const out = await invoke(agentSessionHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { language: 'ja', level: 'A2' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      ok: true,
      mode: 'coach',
      signedUrl: 'wss://api.elevenlabs.io/v1/convai/conversation?sig=safe',
      conversationId: 'conv_123',
      language: 'ja',
      level: 'A2',
      clientTools: ['openPracticeActivity', 'startGameMode', 'saveWeakWord'],
    });
    expect(JSON.stringify(out.json)).not.toContain('ELEVENLABS_API_KEY');
    expect(JSON.stringify(out.json)).not.toContain('agent_');
    expect(mocks.createAgentCoachSession).toHaveBeenCalledWith({ includeConversationId: true });
  });

  it('creates a TTS websocket token with safe voice metadata when enabled', async () => {
    mocks.elevenLabsTtsWebsocketEnabled.mockReturnValue(true);
    mocks.createTtsWebsocketToken.mockResolvedValue({
      token: 'sutkn_tts',
      expiresInSec: 900,
      model: 'eleven_flash_v2_5',
    });
    mocks.resolvePronunciationDictionary.mockReturnValue({
      pronunciation_dictionary_id: 'dict-secret',
    });

    const out = await invoke(ttsTokenHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: { language: 'ja', personaId: 'sophia' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      token: 'sutkn_tts',
      tokenType: 'tts_websocket',
      voiceId: 'voice-safe',
      voiceKind: 'persona',
      language: 'ja',
      model: 'eleven_flash_v2_5',
      outputFormat: 'mp3_44100_128',
      autoMode: true,
      syncAlignment: true,
      pronunciationDictionaryConfigured: true,
    });
    expect(JSON.stringify(out.json)).not.toContain('ELEVENLABS_API_KEY');
    expect(JSON.stringify(out.json)).not.toContain('dict-secret');
    expect(mocks.resolveVoiceMeta).toHaveBeenCalledWith('ja', null, { personaId: 'sophia' });
  });

  it('returns non-secret voice readiness metadata', async () => {
    mocks.voiceReadiness.mockReturnValue({
      supportedLanguages: [{ code: 'ja', english: 'Japanese', voiceEnv: 'ELEVENLABS_VOICE_ID_JA' }],
      stt: { provider: 'elevenlabs', model: 'scribe_v2', realtimeModel: 'scribe_v2_realtime' },
      tts: {
        provider: 'elevenlabs',
        fallbackAllowed: false,
        strictVoiceConfig: true,
        missingVoiceEnvKeys: ['ELEVENLABS_VOICE_ID_JA'],
        languageVoices: [{ code: 'ja', voiceEnv: 'ELEVENLABS_VOICE_ID_JA', configured: false }],
        personaVoices: [{
          personaId: 'sophia',
          languages: [{ code: 'ja', envVar: 'ELEVENLABS_VOICE_SOPHIA_JA', configured: false, ready: false }],
        }],
      },
    });

    const out = await invoke(voiceStatusHandler, {
      method: 'GET',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.rollout).toEqual({ lowLatencyV2: false, bilingualV2: false });
    expect(mocks.voiceRolloutForUser).toHaveBeenCalledWith('user-1');
    expect(out.json.tts.strictVoiceConfig).toBe(true);
    expect(out.json.tts.missingVoiceEnvKeys).toContain('ELEVENLABS_VOICE_ID_JA');
    expect(JSON.stringify(out.json)).not.toContain('voice-');
    expect(JSON.stringify(out.json)).not.toContain('sutkn_');
  });

  it('returns deterministic server-owned Voice V2 assignments from status', async () => {
    mocks.voiceReadiness.mockReturnValue({ stt: { provider: 'elevenlabs' } });
    mocks.voiceRolloutForUser.mockReturnValue({ lowLatencyV2: true, bilingualV2: true });

    const out = await invoke(voiceStatusHandler, {
      method: 'GET',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({
      stt: { provider: 'elevenlabs' },
      rollout: { lowLatencyV2: true, bilingualV2: true },
    });
  });

  it('uses batch STT auto-detection only for users assigned to bilingual Voice V2', async () => {
    mocks.voiceRolloutForUser.mockReturnValue({ lowLatencyV2: false, bilingualV2: true });
    mocks.transcribeAudio.mockResolvedValue({
      text: 'hola mundo',
      language_code: 'es-MX',
    });
    const { boundary, body } = multipartAudio();

    const out = await invoke(sttHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'x-language': 'en',
        'x-stt-mode': 'bilingual',
      },
      body,
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.transcribeAudio).toHaveBeenCalledWith(expect.objectContaining({
      language: undefined,
    }));
    expect(out.json).toMatchObject({
      text: 'hola mundo',
      language: 'es',
      detectedLanguage: 'es',
      isolatedRetry: false,
    });
  });

  it('keeps batch STT target-locked when the bilingual rollout is off', async () => {
    mocks.transcribeAudio.mockResolvedValue({ text: 'hello world' });
    const { boundary, body } = multipartAudio();

    const out = await invoke(sttHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'x-language': 'en',
        'x-stt-mode': 'bilingual',
      },
      body,
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.transcribeAudio).toHaveBeenCalledWith(expect.objectContaining({ language: 'en' }));
    expect(out.json).toMatchObject({ language: 'en', detectedLanguage: null });
  });

  it('returns opaque STT provider errors', async () => {
    mocks.transcribeAudio.mockRejectedValue(new Error('upstream secret details'));
    const { boundary, body } = multipartAudio();

    const out = await invoke(sttHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'x-language': 'ar',
      },
      body,
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'elevenlabs_stt_failed', retryable: true });
    expect(JSON.stringify(out.json)).not.toContain('upstream secret');
  });

  it('returns opaque pronunciation provider errors', async () => {
    mocks.transcribeAudio.mockRejectedValue(new Error('upstream secret details'));

    const out = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        audioBase64: Buffer.from('audio').toString('base64'),
        targetText: 'hello',
        language: 'zh',
        requestId: 'pronunciation-test-error',
      },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'elevenlabs_stt_failed', retryable: true });
    expect(JSON.stringify(out.json)).not.toContain('upstream secret');
  });

  it('fails closed with a retryable 503 when the pronunciation budget is already gone', async () => {
    process.env.PRONUNCIATION_BUDGET_MS = '1';

    const out = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: Buffer.from('audio').toString('base64'),
        targetText: 'hello',
        language: 'en',
        requestId: 'pronunciation-budget-exhausted',
      },
    });

    delete process.env.PRONUNCIATION_BUDGET_MS;
    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'pronunciation_timeout', retryable: true });
    expect(mocks.transcribeAudio).not.toHaveBeenCalled();
  });

  it('skips the audio-isolation retry when the remaining budget cannot pay for it', async () => {
    process.env.PRONUNCIATION_BUDGET_MS = '13500';
    mocks.elevenLabsFeatureEnabled.mockImplementation(
      (name, fallback) => (name === 'ELEVENLABS_AUDIO_ISOLATION_ENABLED' ? true : fallback),
    );
    mocks.transcribeAudio.mockResolvedValue({ text: '', words: [] });

    const out = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: Buffer.from('audio').toString('base64'),
        targetText: 'hello world',
        language: 'en',
        requestId: 'pronunciation-isolation-skipped',
      },
    });

    delete process.env.PRONUNCIATION_BUDGET_MS;
    expect(out.statusCode).toBe(200);
    expect(mocks.isolateAudio).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'pronunciation',
      'audio_isolation_skipped_no_budget',
      expect.objectContaining({ requiredMs: expect.any(Number) }),
    );
  });

  it('buffers the isolation stream and re-transcribes the isolated audio', async () => {
    mocks.elevenLabsFeatureEnabled.mockImplementation(
      (name, fallback) => (name === 'ELEVENLABS_AUDIO_ISOLATION_ENABLED' ? true : fallback),
    );
    mocks.transcribeAudio
      .mockResolvedValueOnce({ text: '', words: [] })
      .mockResolvedValueOnce({ text: 'hola', words: [{ word: 'hola', start: 0, end: 0.4 }] });
    mocks.isolateAudio.mockResolvedValue({ body: audioStream(), contentType: 'audio/mpeg' });

    const out = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: Buffer.from('audio').toString('base64'),
        targetText: 'hola mundo',
        language: 'es',
        requestId: 'pronunciation-isolation-buffered',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.isolateAudio).toHaveBeenCalledTimes(1);
    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(2);
    expect(mocks.transcribeAudio).toHaveBeenNthCalledWith(2, expect.objectContaining({
      audio: expect.any(Buffer),
      filename: 'speech-isolated.mp3',
      timeoutMs: expect.any(Number),
    }));
  });

  it('records pronunciation correctness with weak words on successful scoring', async () => {
    mocks.transcribeAudio.mockResolvedValue({
      text: 'hello wurld',
      words: [
        { word: 'hello', start: 0, end: 0.4 },
        { word: 'wurld', start: 0.5, end: 0.9 },
      ],
    });

    const out = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        audioBase64: Buffer.from('audio').toString('base64'),
        targetText: 'hello world today',
        language: 'en',
        requestId: 'pronunciation-test-success',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      perWord: expect.any(Array),
      weakItems: expect.arrayContaining(['today']),
      weakWords: expect.arrayContaining(['today']),
      focus: expect.objectContaining({
        type: expect.any(String),
        item: expect.any(String),
        hint: expect.any(String),
      }),
      feedbackVersion: 1,
    });
    expect(out.json).not.toHaveProperty('transcription');
    expect(out.json).not.toHaveProperty('wordTimings');
    expect(mocks.recordCorrectness).toHaveBeenCalledWith('user-1', expect.objectContaining({
      source: 'pronunciation',
      correct: false,
      language: 'en',
      skill: 'pronunciation',
      weakItems: expect.arrayContaining(['today']),
      focusType: expect.any(String),
    }));
  });

  it('replays standalone pronunciation from a payload-bound durable receipt', async () => {
    mocks.transcribeAudio.mockResolvedValue({
      text: 'hello world',
      words: [
        { word: 'hello', start: 0, end: 0.4 },
        { word: 'world', start: 0.5, end: 0.9 },
      ],
    });
    const request = {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: Buffer.from('receipt-audio').toString('base64'),
        targetText: 'hello world',
        language: 'en',
        requestId: 'pronunciation-receipt-1',
        activityKind: 'karaoke',
      },
    };

    const first = await invoke(pronunciationHandler, request);
    const replay = await invoke(pronunciationHandler, request);
    const conflict = await invoke(pronunciationHandler, {
      ...request,
      body: { ...request.body, targetText: 'different target' },
    });

    expect(first).toMatchObject({ statusCode: 200, json: { replay: false } });
    expect(replay).toMatchObject({
      statusCode: 200,
      json: { replay: true, progress: { replay: true }, completion: { replay: true } },
    });
    expect(conflict).toMatchObject({
      statusCode: 409,
      json: { error: 'pronunciation_request_conflict' },
    });
    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(1);
    expect(mocks.recordCorrectness).toHaveBeenCalledTimes(1);
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(1);
  });

  it('rejects unbounded pronunciation targets before transcription', async () => {
    const out = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: Buffer.from('audio').toString('base64'),
        targetText: 'x'.repeat(601),
        language: 'en',
        requestId: 'pronunciation-target-limit-1',
      },
    });

    expect(out).toMatchObject({ statusCode: 400, json: { error: 'target_text_too_long' } });
    expect(mocks.transcribeAudio).not.toHaveBeenCalled();
  });

  it('persists server-scored pronunciation evidence for a verified voice session', async () => {
    const voiceSessionId = 'voice-pronunciation-session-1';
    const sessionPath = `users/user-1/languageTracks/en/voiceSessions/${voiceSessionId}`;
    mocks.docs.set(sessionPath, {
      voiceSessionId,
      language: 'en',
      status: 'live',
    });
    mocks.transcribeAudio.mockResolvedValue({
      text: 'hello world',
      words: [
        { word: 'hello', start: 0, end: 0.4 },
        { word: 'world', start: 0.5, end: 0.9 },
      ],
    });

    const out = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: Buffer.from('audio').toString('base64'),
        targetText: 'hello world',
        language: 'en',
        requestId: 'voice-pronunciation-request-1',
        voiceSessionId,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.evidence).toMatchObject({
      id: 'voice-pronunciation-request-1',
      replay: false,
      verified: true,
    });
    expect(mocks.docs.get(
      `${sessionPath}/pronunciationEvidence/voice-pronunciation-request-1`,
    )).toMatchObject({
      authority: 'pronunciation_api',
      serverScored: true,
      voiceSessionId,
      requestId: 'voice-pronunciation-request-1',
    });
  });

  it('does not report standalone pronunciation saved until its summary reconciles', async () => {
    mocks.transcribeAudio.mockResolvedValue({
      text: 'hello world',
      words: [
        { word: 'hello', start: 0, end: 0.4 },
        { word: 'world', start: 0.5, end: 0.9 },
      ],
    });
    mocks.recordActivitySummary
      .mockRejectedValueOnce(new Error('summary unavailable'))
      .mockResolvedValueOnce({ ok: true, replay: true });
    const request = {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        audioBase64: Buffer.from('audio').toString('base64'),
        targetText: 'hello world',
        language: 'en',
        requestId: 'pronunciation-summary-retry',
      },
    };

    const failed = await invoke(pronunciationHandler, request);
    const retried = await invoke(pronunciationHandler, request);

    expect(failed.statusCode).toBe(503);
    expect(failed.json.error).toBe('activity_persistence_incomplete');
    expect(retried.statusCode).toBe(200);
    expect(retried.json.completion).toMatchObject({ saved: true });
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(2);
    expect(mocks.awardProgressEvent.mock.calls.map(([call]) => call.eventId)).toEqual([
      'pronunciation:en:pronunciation-summary-retry',
      'pronunciation:en:pronunciation-summary-retry',
    ]);
  });

  it('writes Practice pronunciation evidence from the server score and ignores forged client evidence', async () => {
    const attemptId = 'practice-pronunciation-attempt-1';
    const path = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
    mocks.docs.set(path, {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'practice',
      mode: 'pronunciation_tuneup',
      status: 'open',
      items: [{
        id: 'practice-speak-1',
        responseType: 'pronunciation',
        publicTargetText: 'hello world today',
        answer: 'hello world today',
      }],
      evidence: {},
      metadata: {
        activityId: 'pronunciation-tuneup',
        contractVersion: 2,
        contract: { activityId: 'pronunciation-tuneup' },
      },
      expiresAt: new Date(Date.now() + 60_000),
    });
    mocks.transcribeAudio.mockResolvedValue({
      text: 'hello world today',
      words: [
        { word: 'hello', start: 0, end: 0.4 },
        { word: 'world', start: 0.5, end: 0.9 },
        { word: 'today', start: 1, end: 1.4 },
      ],
    });
    const body = {
      audioBase64: Buffer.from('audio').toString('base64'),
      targetText: 'forged easy target',
      language: 'en',
      requestId: 'practice-pronunciation-request-1',
      practiceAttemptId: attemptId,
      practiceItemId: 'practice-speak-1',
      score: 0,
      weakWords: ['forged-client-word'],
    };
    const first = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const replay = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });

    expect(first.statusCode).toBe(200);
    expect(first.json.score).toBeGreaterThan(0.7);
    expect(first.json).toMatchObject({
      progress: {
        xpDelta: 0,
        evidenceOnly: true,
        replay: false,
      },
    });
    expect(first.json).not.toHaveProperty('completion');
    expect(first.json).not.toHaveProperty('transcription');
    expect(first.json).not.toHaveProperty('wordTimings');
    expect(replay.statusCode).toBe(200);
    expect(replay.json).toMatchObject({ replay: true, score: first.json.score });
    const evidence = mocks.docs.get(path).evidence;
    expect(Object.keys(evidence.pronunciationRequests)).toEqual(['practice-pronunciation-request-1']);
    expect(evidence.pronunciationItems['practice-speak-1']).toMatchObject({
      score: first.json.score,
      requestId: 'practice-pronunciation-request-1',
    });
    expect(evidence.weakWords).not.toContain('forged-client-word');
    expect(mocks.recordCorrectness).toHaveBeenCalledTimes(1);
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.recordActivitySummary).not.toHaveBeenCalled();
  });

  it('does not persist Practice speaking evidence when no speech is detected', async () => {
    const attemptId = 'practice-silent-attempt-1';
    const path = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
    mocks.docs.set(path, {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'practice',
      mode: 'pronunciation_tuneup',
      status: 'open',
      items: [{
        id: 'practice-silent-item-1',
        responseType: 'pronunciation',
        publicTargetText: 'hello world',
        answer: 'hello world',
      }],
      evidence: {},
      expiresAt: new Date(Date.now() + 60_000),
    });
    mocks.transcribeAudio.mockResolvedValue({ text: '', words: [] });

    const out = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: Buffer.from('silent-audio').toString('base64'),
        targetText: 'forged target',
        language: 'en',
        requestId: 'practice-silent-request-1',
        practiceAttemptId: attemptId,
        practiceItemId: 'practice-silent-item-1',
      },
    });

    expect(out).toMatchObject({
      statusCode: 409,
      json: { error: 'practice_pronunciation_no_speech' },
    });
    expect(mocks.docs.get(path).evidence).toEqual({});
    expect(mocks.recordCorrectness).not.toHaveBeenCalled();
  });

  it('verifies Cafe speech without inventing a pronunciation score from its own transcript', async () => {
    const attemptId = 'cafe-speech-attempt-1';
    const path = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
    mocks.docs.set(path, {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'cafe',
      mode: 'roleplay',
      status: 'open',
      evidence: {},
      expiresAt: new Date(Date.now() + 60_000),
    });
    mocks.transcribeAudio.mockResolvedValue({
      text: 'A small coffee, please.',
      words: [
        { word: 'A', start: 0, end: 0.1 },
        { word: 'small', start: 0.15, end: 0.4 },
        { word: 'coffee', start: 0.45, end: 0.8 },
        { word: 'please', start: 0.85, end: 1.1 },
      ],
    });
    const request = {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: Buffer.from('private-cafe-audio').toString('base64'),
        language: 'en',
        requestId: 'cafe-speech-request-1',
        cafeAttemptId: attemptId,
      },
    };

    const first = await invoke(pronunciationHandler, request);
    const replay = await invoke(pronunciationHandler, request);
    const conflict = await invoke(pronunciationHandler, {
      ...request,
      body: {
        ...request.body,
        audioBase64: Buffer.from('different-cafe-audio').toString('base64'),
      },
    });

    expect(first).toMatchObject({
      statusCode: 200,
      json: {
        overallScore: null,
        score: null,
        transcript: 'A small coffee, please.',
        replay: false,
        evidence: {
          kind: 'cafe_speech_verified',
          verified: true,
          scored: false,
          attemptId,
        },
      },
    });
    expect(replay).toMatchObject({ statusCode: 200, json: { replay: true, score: null } });
    expect(conflict).toMatchObject({
      statusCode: 409,
      json: { error: 'cafe_speech_request_conflict' },
    });
    const evidence = mocks.docs.get(path).evidence.speechTurns['cafe-speech-request-1'];
    expect(evidence).toMatchObject({
      authority: 'pronunciation_api',
      speechVerified: true,
      serverScored: false,
      verificationKind: 'transcription',
      speechDetected: true,
      transcript: 'A small coffee, please.',
      audioDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(evidence).not.toHaveProperty('score');
    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(1);
    expect(mocks.recordCorrectness).not.toHaveBeenCalled();
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('persists replay-safe mission pronunciation evidence from provider transcription without raw media', async () => {
    const attemptId = 'mission-pronunciation-attempt-1';
    const stepId = 'speak-reply';
    const path = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
    const targetText = missionManifest('city-quest', 'en').steps
      .find((step) => step.id === stepId).targetText;
    mocks.docs.set(path, {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'scenario_mission',
      sourceId: 'city-quest',
      mode: 'city-quest',
      status: 'open',
      evidence: {},
      metadata: { currentStepId: stepId },
      expiresAt: new Date(Date.now() + 60_000),
    });
    mocks.transcribeAudio.mockResolvedValue({
      text: targetText,
      words: targetText.split(/\s+/).map((word, index) => ({
        word,
        start: index * 0.3,
        end: index * 0.3 + 0.25,
      })),
    });
    const body = {
      audioBase64: Buffer.from('private-mission-audio').toString('base64'),
      targetText: 'forged easy target',
      language: 'en',
      requestId: 'mission-pronunciation-request-1',
      missionAttemptId: attemptId,
      missionStepId: stepId,
      score: 1,
    };

    const first = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const replay = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const conflict = await invoke(pronunciationHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { ...body, audioBase64: Buffer.from('different-private-audio').toString('base64') },
    });

    expect(first).toMatchObject({
      statusCode: 200,
      json: {
        replay: false,
        progress: { xpDelta: 0, evidenceOnly: true },
        evidence: {
          id: 'mission-pronunciation-request-1',
          attemptId,
          stepId,
          authority: 'pronunciation_api',
          verified: true,
          replay: false,
        },
      },
    });
    expect(first.json).not.toHaveProperty('completion');
    expect(replay).toMatchObject({ statusCode: 200, json: { replay: true } });
    expect(conflict).toMatchObject({
      statusCode: 409,
      json: { error: 'mission_pronunciation_request_conflict' },
    });
    const evidence = mocks.docs.get(path).evidence.pronunciationRequests['mission-pronunciation-request-1'];
    expect(evidence).toMatchObject({
      stepId,
      authority: 'pronunciation_api',
      serverScored: true,
      speechDetected: true,
      audioDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(JSON.stringify(evidence)).not.toContain('private-mission-audio');
    expect(JSON.stringify(evidence)).not.toContain(targetText);
    expect(evidence).not.toHaveProperty('transcriptDigest');
    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(1);
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.recordActivitySummary).not.toHaveBeenCalled();
    expect(mocks.recordCorrectness).not.toHaveBeenCalled();
  });
});
