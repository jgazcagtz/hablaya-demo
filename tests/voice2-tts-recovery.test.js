// WS1 acceptance pins for the Talk chunk pipeline's documented TTS recovery.
//
// Production triage (14d, 2026-11-16): terminal playback failures before any
// audible audio were usually truncated byte streams. The chunk pipeline now
// re-fetches fresh bytes exactly once before reporting `error_tts`
// stage=playback_terminal. This file follows the same first-party source
// slicing pattern as tests/voice-audio-output.test.js.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

// Executing a slice of the repo's own view source keeps the test free of a
// duplicated reimplementation; nothing here executes external input.
const source = readFileSync('app/views/voice2.js', 'utf8');
const slice = source.slice(
  source.indexOf('async function streamChatWithSentenceTTSLegacy'),
  source.indexOf('function delayValue'),
);

function buildRuntime({ apiBinary, playAudioStream, reportTtsError }) {
  const runtime = createContext({
    AbortController, setTimeout, clearTimeout, console, Set, performance,
    state: {}, conversationStore: { get: () => ({}), set: vi.fn() },
    apiStream: vi.fn(async () => ({})),
    sseEvents: async function* () { yield { delta: 'Hello there. ' }; },
    recentChatMessages: () => [],
    voicePromptTopicForTurn: () => null,
    voicePromptIdForTurn: () => null,
    resolveVoiceModeForTurn: () => null,
    normalizeSpeechText: (text) => text,
    normalizeTtsChunkForDuplicate: (text) => String(text).trim(),
    ttsChunkDuplicateReason: () => null,
    appendHeardSpeech: (current, next) => (current ? `${current} ${next}` : next),
    confirmPlayedVoiceTurn: vi.fn(async () => {}),
    voiceAudioCallbacks: (callbacks) => callbacks,
    getTtsWebSocketInfo: vi.fn(async () => null),
    apiBinary, playAudioStream,
    reportPersonaVoiceFallback: vi.fn(), reportTtsError,
    preserveUnheardVoiceText: vi.fn(), hideUnheardAudioNote: vi.fn(),
    captions: { append: vi.fn(), setLanguages: vi.fn(), startWordHighlight: vi.fn(), setCharAlignment: vi.fn(), finalizeAssistantLine: vi.fn() },
    setVisualState: vi.fn(), t: () => '', speakingLabel: () => '',
    reconcileUnheardVoiceText: () => true,
    releaseAudioCleanup: vi.fn(), bindActiveAudio: vi.fn(), stopAudioPlayback: vi.fn(),
    trackEvent: vi.fn(),
  });
  runInContext(slice, runtime);
  return runtime;
}

describe('Talk TTS playback recovery', () => {
  it('recovers a terminal playback failure with one fresh re-fetch before reporting error_tts', async () => {
    vi.useFakeTimers();
    try {
      const reportTtsError = vi.fn();
      let playCalls = 0;
      const playAudioStream = vi.fn(async (_res, callbacks) => {
        playCalls += 1;
        if (playCalls === 1) return { outcome: 'terminal_failure', audio: null, stop() {}, error: new Error('mse_terminal') };
        setTimeout(() => { callbacks.onStart(); callbacks.onFirstAudible(); callbacks.onEnd(); }, 0);
        return { outcome: 'playing', audio: { src: 'retry' }, stop() {} };
      });
      const apiBinary = vi.fn(async () => ({ ok: true }));
      const runtime = buildRuntime({ apiBinary, playAudioStream, reportTtsError });
      const heardPromise = runtime.streamChatWithSentenceTTSLegacy(new AbortController().signal, { language: 'en', personaId: 'sophia', turnId: 'turn-1', conversationId: 'c-1' });
      await vi.advanceTimersByTimeAsync(50);
      const heard = await heardPromise;
      expect(apiBinary).toHaveBeenCalledTimes(2);
      expect(playCalls).toBe(2);
      expect(reportTtsError).not.toHaveBeenCalled();
      expect(heard).toBe('Hello there.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports the terminal error only after the re-fetch also fails', async () => {
    vi.useFakeTimers();
    try {
      const reportTtsError = vi.fn();
      const playAudioStream = vi.fn(async () => ({ outcome: 'terminal_failure', audio: null, stop() {}, error: new Error('mse_terminal') }));
      const apiBinary = vi.fn(async () => ({ ok: true }));
      const runtime = buildRuntime({ apiBinary, playAudioStream, reportTtsError });
      const heardPromise = runtime.streamChatWithSentenceTTSLegacy(new AbortController().signal, { language: 'en', personaId: 'sophia', turnId: 'turn-1', conversationId: 'c-1' });
      await vi.advanceTimersByTimeAsync(50);
      const heard = await heardPromise;
      expect(apiBinary).toHaveBeenCalledTimes(2);
      expect(reportTtsError).toHaveBeenCalledTimes(1);
      expect(reportTtsError).toHaveBeenCalledWith(expect.objectContaining({ message: 'mse_terminal' }), 'playback_terminal');
      expect(heard).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not re-fetch a second time when the first attempt already played audible audio', async () => {
    vi.useFakeTimers();
    try {
      const reportTtsError = vi.fn();
      const playAudioStream = vi.fn(async (_res, callbacks) => {
        // Audible audio started, then the stream died mid-playback.
        callbacks.onStart();
        callbacks.onFirstAudible();
        return { outcome: 'terminal_failure', audio: null, stop() {}, error: new Error('midstream') };
      });
      const apiBinary = vi.fn(async () => ({ ok: true }));
      const runtime = buildRuntime({ apiBinary, playAudioStream, reportTtsError });
      const heardPromise = runtime.streamChatWithSentenceTTSLegacy(new AbortController().signal, { language: 'en', personaId: 'sophia', turnId: 'turn-1', conversationId: 'c-1' });
      await vi.advanceTimersByTimeAsync(50);
      await heardPromise;
      expect(apiBinary).toHaveBeenCalledTimes(1);
      expect(reportTtsError).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // Live case 2026-11-16: a quota-exhausted provider answers 4xx — retrying
  // it only doubles provider load during the outage.
  it('does not retry a 4xx TTS failure', async () => {
    vi.useFakeTimers();
    try {
      const reportTtsError = vi.fn();
      const quotaError = Object.assign(new Error('elevenlabs_http_401 quota_exceeded'), { status: 401 });
      const apiBinary = vi.fn(async () => { throw quotaError; });
      const playAudioStream = vi.fn();
      const runtime = buildRuntime({ apiBinary, playAudioStream, reportTtsError });
      const heardPromise = runtime.streamChatWithSentenceTTSLegacy(new AbortController().signal, { language: 'es', personaId: 'sophia', turnId: 'turn-1', conversationId: 'c-1' });
      await vi.advanceTimersByTimeAsync(50);
      await heardPromise;
      expect(apiBinary).toHaveBeenCalledTimes(1);
      expect(playAudioStream).not.toHaveBeenCalled();
      expect(reportTtsError).toHaveBeenCalledTimes(1);
      expect(reportTtsError).toHaveBeenCalledWith(quotaError, 'tts_chunk');
    } finally {
      vi.useRealTimers();
    }
  });
});
