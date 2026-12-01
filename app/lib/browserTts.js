// Device speechSynthesis fallback for the tutor voice (2026-11-29 budget
// outage). Loaded ONLY via dynamic import() while the /api/tts account budget
// is degraded, so this module never joins the Talk voice JS graph (223 KiB
// gzip cap). The voice that matches the segment language is preferred; every
// path cancels cleanly off the turn signal so barge-in behaves like the
// streamed voice did.
//
// speakWithBrowserTts resolves with:
//   'spoke'       — utterance ran to its end event
//   'unavailable' — no usable speechSynthesis on this browser
//   'aborted'     — the turn signal (or another speak) cancelled the utterance
//   'failed'      — the utterance errored (voice missing, decode, engine)

export function browserTtsAvailable() {
  return typeof globalThis.speechSynthesis !== 'undefined'
    && typeof globalThis.SpeechSynthesisUtterance === 'function';
}

let currentCancel = null;

export function cancelBrowserTts() {
  try { currentCancel?.(); } catch { /* engine already gone */ }
}

function pickVoiceForLanguage(language) {
  try {
    const base = String(language || '').slice(0, 2).toLowerCase();
    if (!base) return null;
    const voices = globalThis.speechSynthesis.getVoices?.() || [];
    return voices.find((voice) => String(voice.lang || '').toLowerCase().startsWith(base)) || null;
  } catch { return null; }
}

export function speakWithBrowserTts({ text, language, signal, rate = 1, onStart, onFirstAudible } = {}) {
  return new Promise((resolve) => {
    const synth = globalThis.speechSynthesis;
    const Utterance = globalThis.SpeechSynthesisUtterance;
    if (!browserTtsAvailable()) return resolve('unavailable');
    const content = String(text || '').trim();
    if (!content) return resolve('spoke');
    try { currentCancel?.(); synth.cancel(); } catch { /* idle engine */ }
    const utterance = new Utterance(content);
    utterance.lang = String(language || 'en');
    const voice = pickVoiceForLanguage(language);
    if (voice) utterance.voice = voice;
    const rateValue = Number(rate);
    if (Number.isFinite(rateValue) && rateValue > 0) utterance.rate = Math.min(2, Math.max(0.5, rateValue));
    let settled = false;
    let firstAudible = false;
    let audibleTimer = null;
    const cancel = () => { try { synth.cancel(); } catch { /* idle engine */ } };
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(audibleTimer);
      currentCancel = null;
      signal?.removeEventListener?.('abort', onAbort);
      resolve(outcome);
    };
    const markAudible = () => {
      if (firstAudible) return;
      firstAudible = true;
      onFirstAudible?.();
    };
    const onAbort = () => { cancel(); finish('aborted'); };
    utterance.onstart = () => {
      currentCancel = cancel;
      onStart?.();
      // boundary events are the ground truth that sound is actually rendering;
      // the 250 ms timer covers engines that never fire them.
      audibleTimer = setTimeout(markAudible, 250);
    };
    utterance.onboundary = markAudible;
    utterance.onend = () => finish('spoke');
    utterance.onerror = (event) => {
      const kind = String(event?.error || '');
      if (kind === 'interrupted' || kind === 'canceled' || signal?.aborted) finish('aborted');
      else finish('failed');
    };
    currentCancel = cancel;
    signal?.addEventListener?.('abort', onAbort, { once: true });
    try { synth.speak(utterance); }
    catch { finish('failed'); }
  });
}

/**
 * Budget-degraded segment playback: captions + device voice, with the same
 * onStart/onFirstAudible/onEnd parity the streamed path drives (visuals,
 * latency marks, heard-text receipts). Resolves true when fully heard.
 * Lives in this dynamic chunk so the Talk voice graph keeps its byte budget.
 */
export async function playDegradedSegment({
  segment, turnContext, signal, stale, holder, degradation, caption, setSpeaking, onHeard,
} = {}) {
  if (stale?.()) return false;
  caption?.();
  if (!browserTtsAvailable()) {
    degradation?.notifyUnavailable(holder);
    return false;
  }
  const tracker = turnContext?.latencyTracker;
  const speak = () => setSpeaking?.();
  speak();
  tracker?.markTtsFirstByte(segment.id, Date.now());
  const outcome = await speakWithBrowserTts({
    text: segment.text,
    language: segment.language,
    signal,
    rate: turnContext?.voicePolicy?.speechSpeed || 1,
    onStart: () => { if (!stale?.()) speak(); },
    onFirstAudible: () => { tracker?.markFirstAudible(Date.now()); if (!stale?.()) speak(); },
  });
  if (stale?.() || outcome !== 'spoke') return false;
  onHeard?.();
  tracker?.markAudioEnd(Date.now());
  return true;
}

// Degraded-window guard for the /api/tts budget outage. Lives in this dynamic
// chunk on purpose so the Talk voice graph stays inside its 223 KiB gzip
// budget (main was 535 bytes under it on 2026-11-29). ONE voice2_tts_degraded
// event + toast per window; retry hint from the typed 429, else UTC midnight.
const TTS_BUDGET_ERROR_CODES = new Set(['provider_budget_exceeded', 'tts_quota_exceeded']);

export function createTtsDegradationGuard({ getState, showToast, t, trackEvent }) {
  const secondsUntilUtcMidnight = (now = new Date()) => {
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
  };
  return {
    isBudgetError(error) {
      return error?.status === 429
        && TTS_BUDGET_ERROR_CODES.has(String(error?.body?.error || error?.body?.errorCode || ''));
    },
    active() {
      const holder = getState();
      const degraded = holder?.ttsDegraded;
      if (!degraded) return false;
      if (Date.now() >= degraded.retryAtMs) { holder.ttsDegraded = null; return false; }
      return true;
    },
    mark(error, { language, personaId } = {}) {
      const holder = getState();
      if (!holder || this.active()) return;
      const hint = Math.floor(Number(error?.body?.retryAfterSeconds) || 0);
      const retryAfterSeconds = hint > 0 ? hint : secondsUntilUtcMidnight();
      holder.ttsDegraded = {
        reason: String(error?.body?.error || error?.body?.errorCode || error?.code || 'tts_budget').slice(0, 64),
        retryAtMs: Date.now() + retryAfterSeconds * 1000,
      };
      trackEvent('voice2_tts_degraded', {
        language,
        persona: personaId,
        reason: holder.ttsDegraded.reason,
        retryAfterSeconds,
        status: error?.status || 0,
      });
      showToast(t('voice2.ttsBudgetPaused') || 'Daily tutor voice budget reached — continuing with your device voice.', 'info', { duration: 6000 });
    },
    // The device cannot speak at all: captions carry the turn, one toast.
    notifyUnavailable(holder) {
      if (!holder || holder.browserTtsUnavailableNotified) return;
      holder.browserTtsUnavailableNotified = true;
      showToast(t('voice2.ttsUnavailable') || 'This browser cannot speak the tutor text aloud.', 'info');
    },
  };
}
