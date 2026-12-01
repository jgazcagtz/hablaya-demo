import { apiBinary } from '../api.js';
import { playAudioStream } from './audio.js';
import { trackEvent } from './analytics.js';
import { mediaCapabilityEnabled, mediaFailureCategory, mediaResponseMeta } from './mediaCapabilities.js';

const STORAGE_KEY = 'habla.media.ambience.enabled';
let activeHandle = null;
let activeScenario = '';

export function ambienceEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
      && localStorage.getItem('habla.ui.accessibility.soundEffects') !== '0';
  } catch { return false; }
}

export function stopAmbience() {
  try { activeHandle?.stop?.(); } catch {}
  activeHandle = null;
  activeScenario = '';
}

export function duckAmbience(ducked) {
  const audio = activeHandle?.audio;
  if (audio) audio.volume = ducked ? 0.04 : 0.16;
}

export async function setAmbienceEnabled(enabled, scenario, { surface = scenario } = {}) {
  try { localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0'); } catch {}
  if (!enabled) {
    stopAmbience();
    return false;
  }
  if (!mediaCapabilityEnabled('soundEffects')) {
    trackEvent('media_capability_blocked', { surface, feature: 'sound_effects', fallback_reason: 'silent_ambience' });
    stopAmbience();
    return false;
  }

  stopAmbience();
  const startedAt = performance.now();
  try {
    const response = await apiBinary('/api/media/sound-effect', { scenario, durationSeconds: 12, loop: true }, { timeoutMs: 30000 });
    trackEvent('media_generation_result', {
      surface,
      feature: 'sound_effects',
      outcome: 'success',
      ...mediaResponseMeta(response, startedAt),
    });
    const handle = await playAudioStream(response, {
      onAudioReady: (audio) => {
        audio.loop = true;
        audio.volume = 0.16;
      },
    });
    if (!ambienceEnabled()) {
      handle?.stop?.();
      return false;
    }
    activeHandle = handle;
    activeScenario = scenario;
    return true;
  } catch (error) {
    trackEvent('media_audio_fallback', {
      surface,
      feature: 'sound_effects',
      failure_category: mediaFailureCategory(error),
      fallback_reason: 'silent_ambience',
      latency_ms: Math.round(performance.now() - startedAt),
    });
    stopAmbience();
    return false;
  }
}

export async function toggleAmbience(scenario, options) {
  if (ambienceEnabled() && activeScenario === scenario) return setAmbienceEnabled(false, scenario, options);
  return setAmbienceEnabled(true, scenario, options);
}
