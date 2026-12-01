import { api } from '../api.js';
import { nonCritical } from './errors.js';
import { ALLOWED_LANGS, pickAllowed, isAllowedLang } from '/lib/languages.js';
import { validLevelOrNull } from '/lib/levels.js';
import { currentUser, onAuthChanged } from '../auth.js';
import { createLearnerProfileCache } from './learnerProfileCache.js';

const profileCache = createLearnerProfileCache({
  owner: () => currentUser()?.uid,
  load: ({ timeoutMs = 6000 } = {}) => api('/api/me', { method: 'GET', timeoutMs }),
});
export const invalidateLearnerProfilePrefs = () => profileCache.invalidate();
export const loadLearnerProfile = (options) => profileCache.get(options);
export const getCachedLearnerProfilePrefs = () => profilePrefs(profileCache.peek());
onAuthChanged(invalidateLearnerProfilePrefs);
if (typeof window !== 'undefined') {
  window.addEventListener('habla:profile-invalidated', invalidateLearnerProfilePrefs);
  window.addEventListener('habla:supporter-change', (event) => {
    const cached = profileCache.peek();
    if (cached && JSON.stringify(cached.supporter || { active: false }) !== JSON.stringify(event.detail?.supporter || { active: false })) invalidateLearnerProfilePrefs();
  });
}

function voicePreferences(value = {}) {
  const speed = value?.speechSpeed;
  const thinking = value?.thinkingTimeMs;
  return {
    speechSpeed: typeof speed === 'number' && speed >= 0.7 && speed <= 1.2 ? speed : null,
    thinkingTimeMs: typeof thinking === 'number' && thinking >= 300 && thinking <= 3000 ? thinking : null,
    inputMode: value?.inputMode === 'push-to-talk' ? 'push-to-talk' : 'auto',
  };
}

function profilePrefs(me) {
  if (!me) return null;
  const activeTrack = me.activeTrack || null;
  return {
    targetLanguage: validLang(activeTrack?.targetLanguage || me.activeTargetLanguage || me.targetLanguage),
    nativeLanguage: validLang(activeTrack?.nativeLanguage || me.nativeLanguage),
    level: validLevel(activeTrack?.cefrLevel || me.cefrLevel),
    persona: me.persona || null,
    activeTrack,
    tracks: Array.isArray(me.tracks) ? me.tracks : [],
    languageAccess: me.languageAccess || null,
    freeTargetLanguage: validLang(me.freeTargetLanguage || me.languageAccess?.freeTargetLanguage),
    voicePreferences: voicePreferences(activeTrack?.voicePreferences || me.voicePreferences),
  };
}

function validLang(code) {
  return isAllowedLang(code) ? pickAllowed(code) : null;
}

function validLevel(level) {
  return validLevelOrNull(level);
}

export function pickPracticeTargetLanguage(code, nativeLanguage, fallback = 'en') {
  const native = validLang(nativeLanguage);
  const preferred = validLang(code);
  if (preferred && preferred !== native) return preferred;
  const fallbackLang = validLang(fallback);
  if (fallbackLang && fallbackLang !== native) return fallbackLang;
  return ALLOWED_LANGS.find((lang) => lang !== native) || null;
}

export function canUsePracticeTargetLanguage(code, nativeLanguage) {
  const target = validLang(code);
  const native = validLang(nativeLanguage);
  return !!target && (!native || target !== native);
}

export async function loadLearnerProfilePrefs(options = {}) {
  try {
    return profilePrefs(await loadLearnerProfile(options));
  } catch (err) {
    nonCritical(err, 'profilePrefs.load');
    return null;
  }
}

export async function switchLearnerTargetLanguage(code, { nativeLanguage, timeoutMs = 6000 } = {}) {
  const targetLanguage = validLang(code);
  if (!targetLanguage) return null;
  if (nativeLanguage && !canUsePracticeTargetLanguage(targetLanguage, nativeLanguage)) return null;
  const body = { targetLanguage };
  if (nativeLanguage && validLang(nativeLanguage) && nativeLanguage !== targetLanguage) {
    body.nativeLanguage = nativeLanguage;
  }
  const result = await api('/api/me', { method: 'PATCH', body, timeoutMs });
  invalidateLearnerProfilePrefs();
  const profile = result?.profile || result;
  const activeTrack = profile?.activeTrack || null;
  return {
    targetLanguage: validLang(activeTrack?.targetLanguage || profile?.activeTargetLanguage || profile?.targetLanguage) || targetLanguage,
    nativeLanguage: validLang(activeTrack?.nativeLanguage || profile?.nativeLanguage),
    level: validLevel(activeTrack?.cefrLevel || profile?.cefrLevel),
    activeTrack,
    tracks: Array.isArray(profile?.tracks) ? profile.tracks : [],
    languageAccess: profile?.languageAccess || null,
    freeTargetLanguage: validLang(profile?.freeTargetLanguage || profile?.languageAccess?.freeTargetLanguage),
    planStale: !!result?.planStale,
    voicePreferences: voicePreferences(activeTrack?.voicePreferences || profile?.voicePreferences),
  };
}

export function lockedTargetLanguagesForProfile(profile = {}, nativeLanguage = null) {
  const access = profile?.languageAccess || null;
  if (access?.allLanguages) return [];
  const freeTargetLanguage = validLang(profile?.freeTargetLanguage || access?.freeTargetLanguage || profile?.targetLanguage);
  return ALLOWED_LANGS.filter((code) => code !== freeTargetLanguage && code !== validLang(nativeLanguage));
}
