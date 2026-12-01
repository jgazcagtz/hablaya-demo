import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'u@example.com' })),
  consumeIPSafe: vi.fn(async () => ({ allowed: true })),
  forceAlign: vi.fn(),
  isolateAudio: vi.fn(),
  createSoundEffect: vi.fn(),
  streamMusic: vi.fn(),
  transcribeMedia: vi.fn(),
  createInstantVoiceClone: vi.fn(),
  deleteVoiceClone: vi.fn(),
  consume: vi.fn(async () => ({ allowed: true })),
  logError: vi.fn(),
  logWarn: vi.fn(),
  docs: new Map(),
  db: null,
}));

function featureEnabled(name, fallback = false) {
  const raw = String(process.env[name] || '').trim();
  if (!raw) return !!fallback;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  return !!fallback;
}

function makeDb() {
  const database = {
    doc: vi.fn((path) => ({
      path,
      async get() {
        const data = mocks.docs.get(path);
        return {
          exists: !!data,
          data: () => data,
        };
      },
      async set(data) {
        const prev = mocks.docs.get(path) || {};
        const next = { ...prev, ...data };
        for (const [key, value] of Object.entries(next)) {
          if (value === 'FIELD_DELETE') delete next[key];
        }
        mocks.docs.set(path, next);
      },
    })),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async (ref) => ref.get()),
      set: vi.fn(async (ref, data, opts) => ref.set(data, opts)),
    })),
  };
  return database;
}

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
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

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  MUSIC_DAILY_LIMIT: 25,
  SOUND_EFFECT_DAILY_LIMIT: 60,
  VOICE_CLONE_DAILY_LIMIT: 1,
}));

vi.mock('../lib/logger.js', () => ({
  logError: mocks.logError,
  logWarn: mocks.logWarn,
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: () => mocks.db,
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
    delete: () => 'FIELD_DELETE',
  },
}));

vi.mock('../lib/elevenlabs.js', () => ({
  ELEVENLABS_SOUND_EFFECTS_MODEL: 'eleven_text_to_sound_v2',
  elevenLabsFeatureEnabled: vi.fn((name, fallback) => featureEnabled(name, fallback)),
  elevenLabsMusicModel: vi.fn(() => process.env.ELEVENLABS_MUSIC_MODEL || 'music_v2'),
  elevenLabsVideoTranscriptionEnabled: vi.fn(() => featureEnabled(
    'ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED',
    featureEnabled('ELEVENLABS_IMAGE_VIDEO_ENABLED', false),
  )),
  elevenLabsVoiceCloneEnabled: vi.fn(() => featureEnabled('ELEVENLABS_VOICE_CLONE_ENABLED', false)),
  forceAlign: mocks.forceAlign,
  isolateAudio: mocks.isolateAudio,
  createSoundEffect: mocks.createSoundEffect,
  streamMusic: mocks.streamMusic,
  transcribeMedia: mocks.transcribeMedia,
  createInstantVoiceClone: mocks.createInstantVoiceClone,
  deleteVoiceClone: mocks.deleteVoiceClone,
}));

const alignHandler = (await import('../api/voice/align.js')).default;
const isolateHandler = (await import('../api/voice/isolate.js')).default;
const soundEffectHandler = (await import('../api/media/sound-effect.js')).default;
const musicHandler = (await import('../api/media/music.js')).default;
const mediaTranscribeHandler = (await import('../api/media/transcribe.js')).default;
const visualHandler = (await import('../api/media/visual.js')).default;
const voiceCloneHandler = (await import('../api/voice/clone.js')).default;

const originalEnv = {
  ELEVENLABS_FORCE_ALIGNMENT_ENABLED: process.env.ELEVENLABS_FORCE_ALIGNMENT_ENABLED,
  ELEVENLABS_AUDIO_ISOLATION_ENABLED: process.env.ELEVENLABS_AUDIO_ISOLATION_ENABLED,
  ELEVENLABS_SOUND_EFFECTS_ENABLED: process.env.ELEVENLABS_SOUND_EFFECTS_ENABLED,
  ELEVENLABS_MUSIC_ENABLED: process.env.ELEVENLABS_MUSIC_ENABLED,
  ELEVENLABS_IMAGE_VIDEO_ENABLED: process.env.ELEVENLABS_IMAGE_VIDEO_ENABLED,
  ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED: process.env.ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED,
  ELEVENLABS_VOICE_CLONE_ENABLED: process.env.ELEVENLABS_VOICE_CLONE_ENABLED,
};

function restoreEnv() {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function audioStream(text = 'audio') {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

function base64(text = 'audio') {
  return Buffer.from(text).toString('base64');
}

beforeEach(() => {
  vi.clearAllMocks();
  restoreEnv();
  mocks.docs.clear();
  mocks.db = makeDb();
  mocks.requireUser.mockResolvedValue({ uid: 'user-1', email: 'u@example.com' });
});

describe('ElevenLabs media API routes', () => {
  it('requires auth before alignment work', async () => {
    const err = new Error('missing_token');
    err.status = 401;
    mocks.requireUser.mockRejectedValueOnce(err);

    const out = await invoke(alignHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: { audioBase64: base64(), text: 'hello', language: 'en' },
    });

    expect(out.statusCode).toBe(401);
    expect(mocks.forceAlign).not.toHaveBeenCalled();
  });

  it('honors the forced-alignment feature flag and calls ElevenLabs when enabled', async () => {
    process.env.ELEVENLABS_FORCE_ALIGNMENT_ENABLED = 'false';
    let out = await invoke(alignHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { audioBase64: base64(), text: 'hello', language: 'en' },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'alignment_disabled' });
    expect(mocks.forceAlign).not.toHaveBeenCalled();

    process.env.ELEVENLABS_FORCE_ALIGNMENT_ENABLED = 'true';
    mocks.forceAlign.mockResolvedValue({ words: [{ text: 'hello', start: 0, end: 0.4 }] });
    out = await invoke(alignHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { audioBase64: base64(), text: 'hello', language: 'en', mime: 'audio/webm' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.ok).toBe(true);
    expect(mocks.forceAlign).toHaveBeenCalledWith(expect.objectContaining({
      audio: expect.any(Buffer),
      mime: 'audio/webm',
      text: 'hello',
    }));
  });

  it('streams isolated audio when audio isolation is enabled', async () => {
    process.env.ELEVENLABS_AUDIO_ISOLATION_ENABLED = 'true';
    mocks.isolateAudio.mockResolvedValue({
      body: audioStream('clean-audio'),
      contentType: 'audio/mpeg',
    });

    const out = await invoke(isolateHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { audioBase64: base64('noisy'), mime: 'audio/webm' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.headers['Content-Type']).toBe('audio/mpeg');
    expect(out.body).toBe('clean-audio');
    expect(mocks.isolateAudio).toHaveBeenCalledWith(expect.objectContaining({
      audio: expect.any(Buffer),
      mime: 'audio/webm',
    }));
  });

  it('keeps sound effects disabled by default and caches generated audio when enabled', async () => {
    let out = await invoke(soundEffectHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { text: 'soft cafe ambience', durationSeconds: 3 },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'sound_effects_disabled' });
    expect(mocks.createSoundEffect).not.toHaveBeenCalled();

    process.env.ELEVENLABS_SOUND_EFFECTS_ENABLED = 'true';
    mocks.createSoundEffect.mockResolvedValue({
      body: audioStream('generated-sound'),
      contentType: 'audio/mpeg',
    });

    out = await invoke(soundEffectHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { text: 'soft cafe ambience', durationSeconds: 3, loop: true },
    });

    expect(out.statusCode).toBe(200);
    expect(out.body).toBe('generated-sound');
    expect(out.headers['X-Sound-Effect-Cache']).toBe('miss');
    expect(mocks.createSoundEffect).toHaveBeenCalledTimes(1);
    expect(out.headers).toMatchObject({
      'X-Media-Provider': 'elevenlabs',
      'X-Media-Model': 'eleven_text_to_sound_v2',
      'X-Media-Cache': 'miss',
      'X-Media-Fallback': 'none',
    });

    out = await invoke(soundEffectHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { text: 'soft cafe ambience', durationSeconds: 3, loop: true },
    });

    expect(out.statusCode).toBe(200);
    expect(out.body).toBe('generated-sound');
    expect(out.headers['X-Sound-Effect-Cache']).toBe('hit');
    expect(mocks.createSoundEffect).toHaveBeenCalledTimes(1);
    expect(out.headers['X-Media-Cache']).toBe('hit');
  });

  it('keeps music disabled by default and caches generated music without provider ids', async () => {
    let out = await invoke(musicHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { prompt: 'gentle beat for coffee words', language: 'en', durationSeconds: 10 },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'music_disabled' });
    expect(mocks.streamMusic).not.toHaveBeenCalled();

    process.env.ELEVENLABS_MUSIC_ENABLED = 'true';
    mocks.streamMusic.mockResolvedValue({
      body: audioStream('generated-music'),
      contentType: 'audio/mpeg',
      songId: 'provider-song-id',
    });

    out = await invoke(musicHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        prompt: 'gentle beat for coffee words',
        language: 'en',
        level: 'A2',
        purpose: 'game_beat_builder',
        durationSeconds: 10,
        instrumental: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.body).toBe('generated-music');
    expect(out.headers['X-Music-Cache']).toBe('miss');
    expect(JSON.stringify(out.headers)).not.toContain('provider-song-id');
    expect(mocks.streamMusic).toHaveBeenCalledWith(expect.objectContaining({
      prompt: 'gentle beat for coffee words',
      durationSeconds: 10,
      instrumental: true,
      modelId: 'music_v2',
    }));

    out = await invoke(musicHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        prompt: 'gentle beat for coffee words',
        language: 'en',
        level: 'A2',
        purpose: 'game_beat_builder',
        durationSeconds: 10,
        instrumental: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.body).toBe('generated-music');
    expect(out.headers['X-Music-Cache']).toBe('hit');
    expect(mocks.streamMusic).toHaveBeenCalledTimes(1);
    expect(out.headers).toMatchObject({
      'X-Media-Provider': 'elevenlabs',
      'X-Media-Model': 'music_v2',
      'X-Media-Cache': 'hit',
      'X-Media-Fallback': 'none',
    });
  });

  it('transcribes uploaded audio and keeps video transcription behind the image-video flag', async () => {
    let out = await invoke(mediaTranscribeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { fileBase64: base64('video'), mime: 'video/mp4', language: 'fr' },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'video_transcription_disabled' });
    expect(mocks.transcribeMedia).not.toHaveBeenCalled();

    mocks.transcribeMedia.mockResolvedValue({
      text: 'bonjour',
      language_code: 'fr',
      words: [{ word: 'bonjour', start: 0, end: 0.8 }],
    });

    out = await invoke(mediaTranscribeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { fileBase64: base64('audio'), mime: 'audio/webm', language: 'fr' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      ok: true,
      language: 'fr',
      transcriptAvailable: true,
      phrases: ['bonjour'],
      wordCount: 1,
    });
    expect(out.json).not.toHaveProperty('text');
    expect(out.json).not.toHaveProperty('words');
    expect(mocks.transcribeMedia).toHaveBeenCalledWith(expect.objectContaining({
      file: expect.any(Buffer),
      mime: 'audio/webm',
      language: 'fr',
      timestamps: true,
    }));

    process.env.ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED = 'true';
    out = await invoke(mediaTranscribeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { fileBase64: base64('video'), mime: 'video/mp4', language: 'fr' },
    });
    expect(out.statusCode).toBe(200);
    expect(mocks.transcribeMedia).toHaveBeenLastCalledWith(expect.objectContaining({ mime: 'video/mp4' }));
  });

  it('binds Clip Coach transcription to its authenticated attempt and keeps the raw transcript private', async () => {
    const path = 'users/user-1/languageTracks/fr/activityAttempts/clip-attempt-media-1';
    mocks.docs.set(path, {
      attemptId: 'clip-attempt-media-1',
      uid: 'user-1',
      language: 'fr',
      type: 'practice',
      mode: 'clip_coach',
      status: 'open',
      items: [],
      metadata: {
        activityId: 'clip-coach',
        contract: { activityId: 'clip-coach' },
      },
      expiresAt: new Date(Date.now() + 60_000),
    });
    mocks.transcribeMedia.mockResolvedValue({
      text: 'Je voudrais un café. Où est la gare?',
      language_code: 'fr',
      words: [{ word: 'Je', start: 0, end: 0.2 }],
    });
    const body = {
      fileBase64: base64('audio'),
      mime: 'audio/webm',
      language: 'fr',
      practiceAttemptId: 'clip-attempt-media-1',
      requestId: 'clip-media-request-1',
    };

    const first = await invoke(mediaTranscribeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const replay = await invoke(mediaTranscribeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });

    expect(first.statusCode).toBe(200);
    expect(first.json).toMatchObject({
      ok: true,
      replay: false,
      transcriptionId: 'clip-media-request-1',
      language: 'fr',
      phrases: ['Je voudrais un café.', 'Où est la gare?'],
    });
    expect(first.json).not.toHaveProperty('text');
    expect(first.json).not.toHaveProperty('words');
    expect(replay.json).toMatchObject({ replay: true, transcriptionId: 'clip-media-request-1' });
    expect(mocks.transcribeMedia).toHaveBeenCalledTimes(1);
    expect(mocks.docs.get(path).mediaTranscriptions['clip-media-request-1']).toMatchObject({
      text: 'Je voudrais un café. Où est la gare?',
      phrases: ['Je voudrais un café.', 'Où est la gare?'],
      language: 'fr',
    });
  });

  it('builds a learner-safe Music v2 composition plan from the server-templated phrase shape', async () => {
    process.env.ELEVENLABS_MUSIC_ENABLED = 'true';
    process.env.ELEVENLABS_MUSIC_MODEL = 'music_v2';
    mocks.streamMusic.mockResolvedValue({ body: audioStream('song'), contentType: 'audio/mpeg' });

    const out = await invoke(musicHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        purpose: 'practice_song_builder',
        phrase: '¿Dónde está la estación?',
        language: 'es',
        level: 'A2',
        durationSeconds: 12,
        instrumental: false,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.headers['X-Media-Model']).toBe('music_v2');
    expect(out.headers['X-Media-Prompt-Template']).toBe('learning_music_v2_2026_07_11');
    expect(mocks.streamMusic).toHaveBeenCalledWith(expect.objectContaining({
      prompt: '',
      modelId: 'music_v2',
      instrumental: false,
      compositionPlan: {
        chunks: [expect.objectContaining({
          text: '[Chorus]\n¿Dónde está la estación?\n¿Dónde está la estación?',
          duration_ms: 12000,
          context_adherence: 'high',
        })],
      },
    }));
    expect(JSON.stringify(out.headers)).not.toMatch(/song.?id|voice.?id|api.?key/i);
  });

  it('reserves authenticated text-only visual requests and returns the static fallback contract', async () => {
    let out = await invoke(visualHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { purpose: 'story_scene', prompt: 'A calm train station at sunset' },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'visual_generation_unavailable', fallback: 'static', purpose: 'story_scene' });
    expect(out.headers).toMatchObject({
      'X-Media-Provider': 'none',
      'X-Media-Model': 'none',
      'X-Media-Cache': 'fallback',
      'X-Media-Fallback': 'static',
    });

    out = await invoke(visualHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { purpose: 'story_scene', prompt: 'A scene', imageBase64: base64('secret') },
    });
    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'visual_text_only' });
  });

  it('keeps voice clone disabled by default and requires explicit consent', async () => {
    let out = await invoke(voiceCloneHandler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      enabled: false,
      mode: 'self_voice_private_practice',
      hasClone: false,
    });

    out = await invoke(voiceCloneHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { audioBase64: base64('voice'), mime: 'audio/webm' },
    });
    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'voice_clone_disabled' });
    expect(mocks.createInstantVoiceClone).not.toHaveBeenCalled();

    process.env.ELEVENLABS_VOICE_CLONE_ENABLED = 'true';
    out = await invoke(voiceCloneHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { audioBase64: base64('voice'), mime: 'audio/webm' },
    });
    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'voice_clone_consent_required' });
    expect(mocks.consume).not.toHaveBeenCalledWith(expect.objectContaining({ bucket: 'voice_clone' }));
  });

  it('creates, reports, and deletes a private voice clone without leaking provider ids', async () => {
    process.env.ELEVENLABS_VOICE_CLONE_ENABLED = 'true';
    mocks.createInstantVoiceClone.mockResolvedValue({
      voice_id: 'provider-voice-secret',
      requires_verification: false,
    });

    let out = await invoke(voiceCloneHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        audioBase64: base64('my voice sample'),
        mime: 'audio/webm',
        consentSelfVoice: true,
        consentPrivatePractice: true,
        consentDeleteable: true,
        noThirdPartyVoice: true,
      },
    });

    expect(out.statusCode).toBe(201);
    expect(out.json).toMatchObject({
      ok: true,
      enabled: true,
      mode: 'self_voice_private_practice',
      hasClone: true,
    });
    expect(JSON.stringify(out.json)).not.toContain('provider-voice-secret');
    expect(mocks.createInstantVoiceClone).toHaveBeenCalledWith(expect.objectContaining({
      audio: expect.any(Buffer),
      mime: 'audio/webm',
      name: 'HablaYa private practice voice',
    }));

    out = await invoke(voiceCloneHandler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ enabled: true, hasClone: true });
    expect(JSON.stringify(out.json)).not.toContain('provider-voice-secret');

    mocks.deleteVoiceClone.mockResolvedValue({ ok: true });
    out = await invoke(voiceCloneHandler, {
      method: 'DELETE',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ ok: true, hasClone: false });
    expect(JSON.stringify(out.json)).not.toContain('provider-voice-secret');
    expect(mocks.deleteVoiceClone).toHaveBeenCalledWith({ voiceId: 'provider-voice-secret' });
  });
});
