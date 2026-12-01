// Synthesized UI sound effects for the games arcade — no audio assets and
// no network. A shared AudioContext is created lazily on the first effect
// (always after a user gesture, since games only call these from click /
// key handlers). Respects the learner's sound-effects preference
// ('habla.ui.accessibility.soundEffects' = '0' opts out), matching the
// ambience gate in ambientAudio.js.
//
// Zero-import leaf by contract: the games route chunk is the only consumer,
// and the voice-critical JS budget assumes this file pulls in nothing. The
// server media capability flag and the unavailable telemetry are injected
// from games.js via configureGameSfx() instead of imported.

let ctx = null;
let externalGate = null;
let reportUnavailable = null;
let unavailableSent = false;

// games.js wires these once at import time:
//   configureGameSfx({
//     capabilityGate: () => mediaCapabilityEnabled('soundEffects'),
//     onUnavailable: (reason) => trackEvent('game_sfx_unavailable', { reason }),
//   });
export function configureGameSfx({ capabilityGate, onUnavailable } = {}) {
  if (typeof capabilityGate === 'function') externalGate = capabilityGate;
  if (typeof onUnavailable === 'function') reportUnavailable = onUnavailable;
}

function reportOnce(reason) {
  if (unavailableSent) return;
  unavailableSent = true;
  try {
    reportUnavailable?.(reason);
  } catch {}
}

function enabled() {
  try {
    if (typeof localStorage === 'undefined') return false;
    if (localStorage.getItem('habla.ui.accessibility.soundEffects') === '0') return false;
    if (externalGate && !externalGate()) {
      reportOnce('capability_disabled');
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function audio() {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!AC) {
    reportOnce('audio_context_unavailable');
    return null;
  }
  try {
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch {
    reportOnce('audio_context_failed');
    return null;
  }
}

// First-gesture unlock for the shared context (autoplay policies start it
// suspended even after a click that predates context creation). The arcade
// binds this to pointerdown/keydown once per mount.
export function unlockGameSfx() {
  const ac = audio();
  if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
}

function blip({ freq = 660, dur = 0.09, type = 'sine', gain = 0.04, delay = 0, slide = 0 }) {
  const ac = audio();
  if (!ac) return;
  // A suspended context queues everything and dumps it as a burst the moment
  // resume lands; skip this blip instead.
  if (ac.state === 'suspended') return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(40, freq), t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.03);
}

export const gameSfx = {
  // Two-tone rising "got it".
  correct() {
    if (!enabled()) return;
    blip({ freq: 620, dur: 0.08 });
    blip({ freq: 930, dur: 0.12, delay: 0.075 });
  },
  // Short low buzz — a nudge, never a punishment.
  wrong() {
    if (!enabled()) return;
    blip({ freq: 196, dur: 0.16, type: 'square', gain: 0.025, slide: -60 });
  },
  // Streak rises with the combo count (caps at 8 so it stays musical).
  combo(n = 2) {
    if (!enabled()) return;
    const base = 520 + Math.min(8, Math.max(2, n)) * 45;
    blip({ freq: base, dur: 0.07, type: 'triangle' });
    blip({ freq: base * 1.5, dur: 0.1, delay: 0.06, type: 'triangle' });
  },
  // Small fanfare when a verified score lands.
  saved() {
    if (!enabled()) return;
    [523, 659, 784].forEach((freq, i) => blip({ freq, dur: 0.11, delay: i * 0.085, type: 'triangle' }));
  },
};
