// Budget-degradation contracts (mission 2026-11-29): when /api/tts answers
// 429 provider_budget_exceeded / tts_quota_exceeded, the turn must keep
// flowing on the device voice with ONE degraded event + toast instead of
// failing every segment. Import-based tests; the voice2 side is pinned with
// single-line source contracts (the 5.8k-line view is not importable).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { browserTtsAvailable, createTtsDegradationGuard, speakWithBrowserTts } from '../app/lib/browserTts.js';

const voiceSource = readFileSync('app/views/voice2.js', 'utf8');
const browserTtsSource = readFileSync('app/lib/browserTts.js', 'utf8');
const allowlist = readFileSync('lib/analytics-events.js', 'utf8');

function stubSynth({ boundary = true } = {}) {
  class Utterance {
    constructor(text) { this.text = text; }
  }
  const synth = {
    cancelled: 0,
    spoken: [],
    cancel() { this.cancelled += 1; },
    speak(u) {
      this.spoken.push(u);
      u.onstart?.();
      if (boundary) u.onboundary?.();
      u.onend?.();
    },
    getVoices: () => [{ lang: 'en-US', name: 'VoiceEN' }, { lang: 'es-ES', name: 'VoiceES' }],
  };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
  return { synth };
}

describe('browserTts device voice', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reports unavailable without speechSynthesis and resolves unavailable', async () => {
    expect(browserTtsAvailable()).toBe(false);
    expect(await speakWithBrowserTts({ text: 'Hola' })).toBe('unavailable');
  });

  it('speaks with the voice matching the segment language and resolves spoke', async () => {
    const { synth } = stubSynth();
    const onStart = vi.fn();
    const onFirstAudible = vi.fn();
    const outcome = await speakWithBrowserTts({ text: 'Hello there.', language: 'en-US', rate: 1, onStart, onFirstAudible });
    expect(outcome).toBe('spoke');
    expect(synth.spoken[0].voice?.name).toBe('VoiceEN');
    expect(synth.spoken[0].lang).toBe('en-US');
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onFirstAudible).toHaveBeenCalledTimes(1);
  });

  it('cancels off the turn signal and resolves aborted', async () => {
    const { synth } = stubSynth({ boundary: false });
    synth.speak = (u) => { synth.spoken.push(u); u.onstart?.(); }; // utterance never ends on its own
    const controller = new AbortController();
    const pending = speakWithBrowserTts({ text: 'Hello.', language: 'en', signal: controller.signal });
    controller.abort();
    expect(await pending).toBe('aborted');
    expect(synth.cancelled).toBeGreaterThanOrEqual(1);
  });

  it('maps cancelled/interrupted engine errors to aborted, never failed', async () => {
    const { synth } = stubSynth();
    synth.speak = (u) => { synth.spoken.push(u); u.onstart?.(); u.onerror?.({ error: 'interrupted' }); };
    expect(await speakWithBrowserTts({ text: 'Hola.', language: 'es' })).toBe('aborted');
  });

  it('picks the voice matching the language base even for regional tags', async () => {
    const { synth } = stubSynth();
    await speakWithBrowserTts({ text: 'Hola.', language: 'es-MX' });
    expect(synth.spoken[0].voice?.name).toBe('VoiceES');
  });

  it('empty text resolves spoke without touching the engine', async () => {
    const { synth } = stubSynth();
    expect(await speakWithBrowserTts({ text: '   ' })).toBe('spoke');
    expect(synth.spoken).toHaveLength(0);
  });
});

describe('tts degradation guard', () => {
  function makeGuard() {
    const holder = {};
    const showToast = vi.fn();
    const trackEvent = vi.fn();
    const guard = createTtsDegradationGuard({
      getState: () => holder, showToast, t: (key) => `i18n:${key}`, trackEvent,
    });
    return { holder, guard, showToast, trackEvent };
  }

  it('detects typed 429 budget errors only', () => {
    const { guard } = makeGuard();
    expect(guard.isBudgetError({ status: 429, body: { error: 'provider_budget_exceeded' } })).toBe(true);
    expect(guard.isBudgetError({ status: 429, body: { error: 'tts_quota_exceeded' } })).toBe(true);
    expect(guard.isBudgetError({ status: 429, body: { error: 'rate_limited' } })).toBe(false);
    expect(guard.isBudgetError({ status: 500, body: { error: 'provider_budget_exceeded' } })).toBe(false);
  });

  it('marks ONE window per retry hint, emits one event, shows one toast', () => {
    const { guard, holder, showToast, trackEvent } = makeGuard();
    guard.mark({ status: 429, body: { error: 'provider_budget_exceeded', retryAfterSeconds: 120 } }, { language: 'en', personaId: 'sophia' });
    expect(holder.ttsDegraded.retryAtMs).toBeGreaterThan(Date.now() + 100_000);
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent.mock.calls[0][0]).toBe('voice2_tts_degraded');
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0][0]).toBe('i18n:voice2.ttsBudgetPaused');
    // a second mark inside the window is a no-op (one event + toast per window)
    guard.mark({ status: 429, body: { error: 'provider_budget_exceeded', retryAfterSeconds: 120 } });
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(guard.active()).toBe(true);
  });

  it('expires the window and falls back to UTC midnight without a retry hint', () => {
    const { guard, holder, trackEvent } = makeGuard();
    guard.mark({ status: 429, body: { error: 'tts_quota_exceeded' } });
    expect(trackEvent.mock.calls[0][1].retryAfterSeconds).toBeGreaterThanOrEqual(60);
    holder.ttsDegraded.retryAtMs = Date.now() - 1;
    expect(guard.active()).toBe(false);
    expect(holder.ttsDegraded).toBeNull();
  });

  it('notifies unavailability once per session', () => {
    const { guard, holder, showToast } = makeGuard();
    guard.notifyUnavailable(holder);
    guard.notifyUnavailable(holder);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0][0]).toBe('i18n:voice2.ttsUnavailable');
  });
});

describe('voice2 degraded-window wiring (source pins)', () => {
  it('allowlists the two new voice events', () => {
    expect(allowlist).toContain("'voice2_tts_degraded',");
    expect(allowlist).toContain("'voice2_audio_activation_result',");
  });
  it('opens one degraded window on typed 429s and skips the provider afterwards', () => {
    expect(browserTtsSource).toContain("TTS_BUDGET_ERROR_CODES.has(String(error?.body?.error || error?.body?.errorCode || ''))");
    expect(voiceSource).toContain('if (degradation?.active()) return browserTtsFallback();');
    expect(voiceSource).toContain('if (degradation?.isBudgetError(error)) {');
    expect(voiceSource).toContain('degradation: await ttsDegradation(),');;
    expect(voiceSource).toContain('createTtsDegradationGuard({ getState: () => state, showToast, t, trackEvent })');
    expect(browserTtsSource).toContain("trackEvent('voice2_tts_degraded', {");
    expect(browserTtsSource).toContain("t('voice2.ttsBudgetPaused')");
    expect(browserTtsSource).toContain('holder.ttsDegraded = {');
  });
  it('plays degraded segments through the dynamic browserTts module', () => {
    expect(voiceSource).toContain("import('../lib/browserTts.js')");
    expect(voiceSource).toContain('if (prepared?.browserTts) return playBrowserTtsSegment(prepared, segment);');
    expect(browserTtsSource).toContain("t('voice2.ttsUnavailable')");
    expect(voiceSource).toContain('spokenAssistantText = appendHeardSpeech(spokenAssistantText, segment.text, turnContext.language);');
  });
});
