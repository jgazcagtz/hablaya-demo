import { afterEach, describe, expect, it, vi } from 'vitest';

import { ALLOWED_LANGS, LANGUAGES } from '../lib/languages.js';
import {
  MissingVoiceIdError,
  createAgentCoachSession,
  createTtsWebsocketToken,
  createSoundEffect,
  streamMusic,
  elevenLabsTtsWebsocketEnabled,
  elevenLabsLangCode,
  elevenLabsSttLangCode,
  forceAlign,
  isolateAudio,
  personaVoiceEnvKeys,
  resolvePronunciationDictionary,
  resolveVoiceMeta,
  streamTTS,
  transcribeMedia,
  transcribeAudio,
  voiceReadiness,
} from '../lib/elevenlabs.js';

const VOICE_ENV_KEYS = ALLOWED_LANGS.map((code) => LANGUAGES[code].voiceEnv);
const EXTRA_KEYS = [
  'ELEVENLABS_API_KEY',
  'ELEVENLABS_VOICE_ID_EN',
  'ELEVENLABS_ALLOW_PUBLIC_FALLBACK',
  'ELEVENLABS_MODEL',
  'ELEVENLABS_STT_MODEL',
  'ELEVENLABS_VOICE_SOPHIA_JA',
  'ELEVENLABS_VOICE_SOPHIA',
  'ELEVENLABS_VOICE_MARCO',
  'ELEVENLABS_PRON_DICT_ES',
  'ELEVENLABS_PRON_DICT_EN',
  'ELEVENLABS_FORCE_ALIGNMENT_ENABLED',
  'ELEVENLABS_AUDIO_ISOLATION_ENABLED',
  'ELEVENLABS_SOUND_EFFECTS_ENABLED',
  'ELEVENLABS_TTS_WEBSOCKET_ENABLED',
  'ELEVENLABS_TTS_WEBSOCKET_MODEL',
  'ELEVENLABS_MUSIC_ENABLED',
  'ELEVENLABS_MUSIC_MODEL',
  'ELEVENLABS_MUSIC_V2_ENABLED',
  'ELEVENLABS_AGENT_COACH_ENABLED',
  'ELEVENLABS_AGENT_COACH_ID',
  'ELEVENLABS_AGENT_ID',
  'ELEVENLABS_AGENT_COACH_BRANCH_ID',
  'ELEVENLABS_AGENT_COACH_ENVIRONMENT',
  'ELEVENLABS_IMAGE_VIDEO_ENABLED',
  'ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED',
  'ELEVENLABS_VISUAL_GENERATION_ENABLED',
  'ELEVENLABS_VOICE_CLONE_ENABLED',
];
const originalEnv = Object.fromEntries([...VOICE_ENV_KEYS, ...EXTRA_KEYS].map((key) => [key, process.env[key]]));

function restoreEnv() {
  for (const key of Object.keys(originalEnv)) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
}

function clearEnv() {
  for (const key of VOICE_ENV_KEYS) delete process.env[key];
  for (const key of EXTRA_KEYS) delete process.env[key];
}

afterEach(() => {
  vi.restoreAllMocks();
  restoreEnv();
});

describe('ElevenLabs language and voice handling', () => {
  it('resolves a configured language voice for every supported language', () => {
    clearEnv();
    for (const code of ALLOWED_LANGS) {
      process.env[LANGUAGES[code].voiceEnv] = `voice-${code}`;
      const meta = resolveVoiceMeta(code);
      expect(meta).toMatchObject({
        voiceId: `voice-${code}`,
        usingFallback: false,
        kind: 'language',
      });
    }
  });

  it('prefers persona-language, then persona generic, then language default', () => {
    clearEnv();
    process.env.ELEVENLABS_VOICE_SOPHIA_JA = 'voice-sophia-ja';
    process.env.ELEVENLABS_VOICE_SOPHIA = 'voice-sophia';
    process.env.ELEVENLABS_VOICE_ID_JA = 'voice-ja';

    expect(resolveVoiceMeta('ja', null, { personaId: 'sophia' })).toMatchObject({
      voiceId: 'voice-sophia-ja',
      usingFallback: false,
      kind: 'persona',
      envVar: 'ELEVENLABS_VOICE_SOPHIA_JA',
    });

    delete process.env.ELEVENLABS_VOICE_SOPHIA_JA;
    expect(resolveVoiceMeta('ja', null, { personaId: 'sophia' })).toMatchObject({
      voiceId: 'voice-sophia',
      usingFallback: false,
      kind: 'persona_generic',
      envVar: 'ELEVENLABS_VOICE_SOPHIA',
    });

    delete process.env.ELEVENLABS_VOICE_SOPHIA;
    expect(resolveVoiceMeta('ja', null, { personaId: 'sophia' })).toMatchObject({
      voiceId: 'voice-ja',
      usingFallback: false,
      kind: 'language',
      envVar: 'ELEVENLABS_VOICE_ID_JA',
    });
  });

  it('uses Marco generic persona voice before Italian language default', () => {
    clearEnv();
    process.env.ELEVENLABS_VOICE_MARCO = 'voice-marco';
    process.env.ELEVENLABS_VOICE_ID_IT = 'voice-it';

    expect(resolveVoiceMeta('it', null, { personaId: 'marco' })).toMatchObject({
      voiceId: 'voice-marco',
      usingFallback: false,
      kind: 'persona_generic',
      envVar: 'ELEVENLABS_VOICE_MARCO',
    });
  });

  it('builds sanitized persona voice env keys', () => {
    expect(personaVoiceEnvKeys('sophia', 'ja')).toEqual({
      language: 'ELEVENLABS_VOICE_SOPHIA_JA',
      generic: 'ELEVENLABS_VOICE_SOPHIA',
    });
    expect(personaVoiceEnvKeys('Dr. Voice!', 'ar')).toEqual({
      language: 'ELEVENLABS_VOICE_DR__VOICE_AR',
      generic: 'ELEVENLABS_VOICE_DR__VOICE',
    });
  });

  it('allows English and public fallbacks only when explicitly opted in', () => {
    clearEnv();
    process.env.ELEVENLABS_VOICE_ID_EN = 'voice-en';
    expect(() => resolveVoiceMeta('ja')).toThrow(MissingVoiceIdError);

    process.env.ELEVENLABS_ALLOW_PUBLIC_FALLBACK = 'true';
    expect(resolveVoiceMeta('ja')).toMatchObject({
      voiceId: 'voice-en',
      usingFallback: true,
      kind: 'en',
    });

    delete process.env.ELEVENLABS_VOICE_ID_EN;
    expect(resolveVoiceMeta('ko')).toMatchObject({
      usingFallback: true,
      kind: 'public',
    });
  });

  it('throws a typed missing-voice error by default', () => {
    clearEnv();
    expect(() => resolveVoiceMeta('ar')).toThrow(MissingVoiceIdError);
  });

  it('reports voice readiness without leaking configured voice ids', () => {
    clearEnv();
    process.env.ELEVENLABS_VOICE_ID_EN = 'secret-language-voice';
    process.env.ELEVENLABS_VOICE_SOPHIA_JA = 'secret-persona-voice';
    process.env.ELEVENLABS_SOUND_EFFECTS_ENABLED = 'true';
    process.env.ELEVENLABS_PRON_DICT_EN = 'dict-secret';
    const readiness = voiceReadiness({ personaIds: ['sophia'] });
    const serialized = JSON.stringify(readiness);

    expect(serialized).not.toContain('secret-language-voice');
    expect(serialized).not.toContain('secret-persona-voice');
    expect(serialized).not.toContain('dict-secret');
    expect(readiness.supportedLanguages.map((l) => l.code)).toEqual(ALLOWED_LANGS);
    expect(readiness.tts.languageVoices.find((l) => l.code === 'en')).toMatchObject({
      voiceEnv: 'ELEVENLABS_VOICE_ID_EN',
      configured: true,
    });
    expect(readiness.tts.personaVoices[0].languages.find((l) => l.code === 'ja')).toMatchObject({
      envVar: 'ELEVENLABS_VOICE_SOPHIA_JA',
      configured: true,
      ready: true,
    });
    expect(readiness.tts.websocket).toMatchObject({
      enabled: false,
      tokenType: 'tts_websocket',
      supportsAutoMode: true,
      supportsSyncAlignment: true,
      fallback: 'http_stream',
    });
    expect(readiness.tts.missingPersonaVoiceCoverage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ personaId: 'sophia', code: 'en' }),
      ]),
    );
    expect(readiness.media).toMatchObject({
      forcedAlignment: true,
      audioIsolation: true,
      soundEffects: true,
      music: {
        enabled: false,
        model: 'music_v2',
        requiredEnvVars: ['ELEVENLABS_API_KEY', 'ELEVENLABS_MUSIC_ENABLED'],
      },
      videoTranscription: false,
      visualGeneration: 'unavailable',
      voiceClone: {
        enabled: false,
        configured: false,
        mode: 'self_voice_private_practice',
        requiredEnvVars: ['ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_CLONE_ENABLED'],
      },
      ttsWebsocket: false,
      agentCoach: {
        enabled: false,
        configured: false,
        requiredEnvVars: ['ELEVENLABS_API_KEY', 'ELEVENLABS_AGENT_COACH_ID'],
      },
      requiredEnvVars: {
        music: ['ELEVENLABS_API_KEY', 'ELEVENLABS_MUSIC_ENABLED'],
        voiceClone: ['ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_CLONE_ENABLED'],
        agentCoach: ['ELEVENLABS_API_KEY', 'ELEVENLABS_AGENT_COACH_ID', 'ELEVENLABS_AGENT_COACH_ENABLED'],
      },
    });
    expect(readiness.media.pronunciationDictionaries.find((l) => l.code === 'en')).toEqual({
      code: 'en',
      envVar: 'ELEVENLABS_PRON_DICT_EN',
      configured: true,
    });
  });

  it('normalizes TTS and STT language codes from the central registry', () => {
    for (const code of ALLOWED_LANGS) {
      expect(elevenLabsLangCode(code)).toBe(LANGUAGES[code].code);
      expect(elevenLabsSttLangCode(code)).toBe(LANGUAGES[code].sttCode);
    }
    expect(elevenLabsLangCode('not-real')).toBe('en');
    expect(elevenLabsSttLangCode('not-real')).toBe('en');
  });

  it('sends language_code on TTS requests for every supported language', async () => {
    clearEnv();
    process.env.ELEVENLABS_API_KEY = 'test-key';
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      calls.push(JSON.parse(init.body));
      return new Response('audio', { status: 200 });
    });

    for (const code of ALLOWED_LANGS) {
      process.env[LANGUAGES[code].voiceEnv] = `voice-${code}`;
      await streamTTS({ text: `hello ${code}`, language: code });
    }

    expect(calls.map((body) => body.language_code)).toEqual(ALLOWED_LANGS.map((code) => LANGUAGES[code].code));
  });

  it('sends configured pronunciation dictionary locators on TTS requests', async () => {
    clearEnv();
    process.env.ELEVENLABS_API_KEY = 'test-key';
    process.env.ELEVENLABS_VOICE_ID_ES = 'voice-es';
    process.env.ELEVENLABS_PRON_DICT_ES = 'dict-es:version-1';
    let body = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      body = JSON.parse(init.body);
      return new Response('audio', { status: 200 });
    });

    expect(resolvePronunciationDictionary('es')).toEqual({
      pronunciation_dictionary_id: 'dict-es',
      version_id: 'version-1',
    });

    await streamTTS({ text: 'HablaYa con Sophia', language: 'es' });

    expect(body.pronunciation_dictionary_locators).toEqual([{
      pronunciation_dictionary_id: 'dict-es',
      version_id: 'version-1',
    }]);
  });

  it('uses flash plus previous text context for low-latency voice chunks', async () => {
    clearEnv();
    process.env.ELEVENLABS_API_KEY = 'test-key';
    process.env.ELEVENLABS_VOICE_ID_EN = 'voice-en';
    let body = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      body = JSON.parse(init.body);
      return new Response('audio', { status: 200 });
    });

    await streamTTS({
      text: 'This is a longer spoken chunk that should still prefer the flash model in live voice mode.',
      language: 'en',
      latencyMode: 'low',
      previousText: 'Earlier sentence from the same spoken response.',
    });

    expect(body).toMatchObject({
      model_id: 'eleven_flash_v2_5',
      previous_text: 'Earlier sentence from the same spoken response.',
    });
  });

  it('sends central sttCode hints on STT requests for every supported language', async () => {
    clearEnv();
    process.env.ELEVENLABS_API_KEY = 'test-key';
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      calls.push(init.body.get('language_code'));
      return Response.json({ text: 'ok', language_code: init.body.get('language_code') });
    });

    for (const code of ALLOWED_LANGS) {
      await transcribeAudio({ audio: Buffer.from('audio'), language: code });
    }

    expect(calls).toEqual(ALLOWED_LANGS.map((code) => LANGUAGES[code].sttCode));
  });

  it('creates TTS websocket single-use tokens only behind the feature flag', async () => {
    clearEnv();
    expect(elevenLabsTtsWebsocketEnabled()).toBe(false);
    process.env.ELEVENLABS_TTS_WEBSOCKET_ENABLED = 'true';
    process.env.ELEVENLABS_TTS_WEBSOCKET_MODEL = 'eleven_flash_v2_5';
    process.env.ELEVENLABS_API_KEY = 'test-key';
    let call = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      call = { url: String(url), init };
      return Response.json({ token: 'sutkn_tts' });
    });

    await expect(createTtsWebsocketToken()).resolves.toEqual({
      token: 'sutkn_tts',
      expiresInSec: 900,
      model: 'eleven_flash_v2_5',
    });

    expect(elevenLabsTtsWebsocketEnabled()).toBe(true);
    expect(call.url).toContain('/v1/single-use-token/tts_websocket');
    expect(call.init.headers['xi-api-key']).toBe('test-key');
  });

  it('calls ElevenLabs media endpoints with non-secret native fetch payloads', async () => {
    clearEnv();
    process.env.ELEVENLABS_API_KEY = 'test-key';
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('/forced-alignment')) {
        return Response.json({ words: [{ text: 'hola', start: 0, end: 0.5 }] });
      }
      if (String(url).includes('/audio-isolation/stream')) {
        return new Response('clean', { headers: { 'content-type': 'audio/mpeg' } });
      }
      if (String(url).includes('/sound-generation')) {
        return new Response('sound', { headers: { 'content-type': 'audio/mpeg' } });
      }
      if (String(url).includes('/speech-to-text')) {
        return Response.json({ text: 'bonjour', language_code: 'fr', words: [] });
      }
      return new Response('not found', { status: 404 });
    });

    await expect(forceAlign({
      audio: Buffer.from('audio'),
      mime: 'audio/webm',
      text: 'hola',
    })).resolves.toMatchObject({ words: expect.any(Array) });
    await expect(isolateAudio({ audio: Buffer.from('noisy'), mime: 'audio/webm' }))
      .resolves.toMatchObject({ contentType: 'audio/mpeg' });
    await expect(createSoundEffect({ text: 'soft cafe ambience', durationSeconds: 4, loop: true }))
      .resolves.toMatchObject({ contentType: 'audio/mpeg' });
    await expect(transcribeMedia({
      file: Buffer.from('clip'),
      mime: 'video/mp4',
      language: 'fr',
      timestamps: true,
    })).resolves.toMatchObject({ text: 'bonjour', language_code: 'fr' });

    expect(calls[0].url).toContain('/v1/forced-alignment');
    expect(calls[0].init.body.get('text')).toBe('hola');
    expect(calls[0].init.headers['xi-api-key']).toBe('test-key');

    expect(calls[1].url).toContain('/v1/audio-isolation/stream');
    expect(calls[1].init.body.get('audio')).toBeInstanceOf(Blob);

    expect(calls[2].url).toContain('/v1/sound-generation');
    expect(JSON.parse(calls[2].init.body)).toMatchObject({
      text: 'soft cafe ambience',
      duration_seconds: 4,
      loop: true,
    });

    expect(calls[3].url).toContain('/v1/speech-to-text');
    expect(calls[3].init.body.get('file')).toBeInstanceOf(Blob);
    expect(calls[3].init.body.get('language_code')).toBe('fr');
  });

  it('calls ElevenLabs music and signed-agent endpoints without returning provider ids', async () => {
    clearEnv();
    process.env.ELEVENLABS_API_KEY = 'test-key';
    process.env.ELEVENLABS_MUSIC_MODEL = 'music_v1';
    process.env.ELEVENLABS_AGENT_COACH_ENABLED = 'true';
    process.env.ELEVENLABS_AGENT_COACH_ID = 'agent-secret';
    process.env.ELEVENLABS_AGENT_COACH_BRANCH_ID = 'branch-secret';
    process.env.ELEVENLABS_AGENT_COACH_ENVIRONMENT = 'production';
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('/music/stream')) {
        return new Response('music', {
          headers: { 'content-type': 'audio/mpeg', 'song-id': 'song-secret' },
        });
      }
      if (String(url).includes('/convai/conversation/get-signed-url')) {
        return Response.json({
          signed_url: 'wss://api.elevenlabs.io/v1/convai/conversation?sig=safe',
          conversation_id: 'conv_123',
        });
      }
      return new Response('not found', { status: 404 });
    });

    await expect(streamMusic({
      prompt: 'short instrumental beat for coffee words',
      durationSeconds: 11,
      instrumental: true,
    })).resolves.toMatchObject({
      contentType: 'audio/mpeg',
      model: 'music_v1',
    });
    const agentSession = await createAgentCoachSession();

    expect(agentSession).toEqual({
      signedUrl: 'wss://api.elevenlabs.io/v1/convai/conversation?sig=safe',
      conversationId: 'conv_123',
      expiresInSec: undefined,
      environment: 'production',
    });
    expect(calls[0].url).toContain('/v1/music/stream');
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      prompt: 'short instrumental beat for coffee words',
      music_length_ms: 11000,
      model_id: 'music_v1',
      force_instrumental: true,
    });
    expect(calls[0].init.headers['xi-api-key']).toBe('test-key');

    expect(calls[1].url).toContain('/v1/convai/conversation/get-signed-url');
    expect(calls[1].url).toContain('agent_id=agent-secret');
    expect(calls[1].url).toContain('branch_id=branch-secret');
    expect(JSON.stringify(agentSession)).not.toContain('agent-secret');
    expect(JSON.stringify(agentSession)).not.toContain('branch-secret');
    expect(JSON.stringify(agentSession)).not.toContain('test-key');
  });
});
