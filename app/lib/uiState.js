// Persisted UI state — single source of truth for non-content preferences
// (sidenav collapsed, voice2 lang/level/captions, last chat conversation).
//
// All keys are namespaced under `habla.ui.` so they don't collide with
// business-data keys (habla.persona, habla.theme, sessionStorage flags, etc.).
// Failures are silent — localStorage may be disabled in private modes.

const PREFIX = 'habla.ui.';

function safeGet(k, fallback) {
  try {
    const v = localStorage.getItem(PREFIX + k);
    return v == null ? fallback : v;
  } catch { return fallback; }
}
function safeSet(k, v) {
  try { localStorage.setItem(PREFIX + k, String(v)); } catch {}
}

export const uiState = {
  // Sidenav collapsed state (desktop only — bottombar swap on mobile bypasses).
  getSidenavCollapsed: () => safeGet('sidenav.collapsed', '0') === '1',
  setSidenavCollapsed: (b) => safeSet('sidenav.collapsed', b ? '1' : '0'),

  // Voice2 preflight prefs.
  getVoice2Lang:  () => safeGet('voice2.lang', null),
  setVoice2Lang:  (v) => v && safeSet('voice2.lang', v),
  getVoice2Level: () => safeGet('voice2.level', null),
  setVoice2Level: (v) => v && safeSet('voice2.level', v),

  // Captions toggle. Migrated from raw `habla.voice2.captions` so all UI
  // state funnels through this module.
  getCaptionsOn: () => safeGet('voice2.captions', '1') !== '0',
  setCaptionsOn: (b) => safeSet('voice2.captions', b ? '1' : '0'),

  // Bilingual caption mode for Voz mode. Default 'target' (immersion-first
  // — language-learning best practice). Cycle: target → target+native →
  // native → target. Long-press the dock CC button to advance.
  getCaptionBilingual: () => {
    const v = safeGet('voice2.captionBilingual', 'target');
    return ['target', 'target+native', 'native'].includes(v) ? v : 'target';
  },
  setCaptionBilingual: (v) => {
    if (['target', 'target+native', 'native'].includes(v)) safeSet('voice2.captionBilingual', v);
  },

  // Last conversation per language. Currently write-only — auto-restore is a
  // separate UX decision (would surprise users with stale conversations).
  // Intended use: surface a "Continue last conversation" chip in the welcome card.
  getLastChatCid: (lang) => safeGet(`chat.lastCid.${lang || 'any'}`, null),
  setLastChatCid: (lang, cid) => cid && safeSet(`chat.lastCid.${lang || 'any'}`, cid),

  // "Refresh goals for X" opt-in chip on /you?tab=settings. Persisted so a
  // user who clicked "Not now" doesn't see the chip again on every visit.
  // Cleared on sign-out by sessionCleanup so a different account in the
  // same browser sees the chip again.
  getGoalsRefreshDismissed: () => safeGet('goalsRefresh.dismissed', '0') === '1',
  setGoalsRefreshDismissed: (b) => safeSet('goalsRefresh.dismissed', b ? '1' : '0'),

  // Device-local comfort and sensory preferences. These intentionally stay
  // off the learner profile so a shared account can feel right on each device.
  getMotionPreference: () => safeGet('accessibility.motion', 'system') === 'reduced' ? 'reduced' : 'system',
  setMotionPreference: (value) => safeSet('accessibility.motion', value === 'reduced' ? 'reduced' : 'system'),
  getCelebrationsOn: () => safeGet('accessibility.celebrations', '1') !== '0',
  setCelebrationsOn: (value) => safeSet('accessibility.celebrations', value ? '1' : '0'),
  getHapticsOn: () => safeGet('accessibility.haptics', '1') !== '0',
  setHapticsOn: (value) => safeSet('accessibility.haptics', value ? '1' : '0'),
  getSoundEffectsOn: () => safeGet('accessibility.soundEffects', '1') !== '0',
  setSoundEffectsOn: (value) => safeSet('accessibility.soundEffects', value ? '1' : '0'),
};
