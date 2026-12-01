import { validLevelOrNull } from '/lib/levels.js';

const PROMPT_PREFIX = 'habla:placementPrompt:';
export const DISMISS_COOLDOWN_DAYS = 2;
export const COMPLETED_COOLDOWN_DAYS = 21;
export const STALE_PLACEMENT_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const ROADMAP_READY_CEFR_SOURCES = new Set(['placement', 'a0_self_start']);

function nowMs(now = Date.now()) {
  if (now instanceof Date) return now.getTime();
  const n = Number(now);
  return Number.isFinite(n) ? n : Date.now();
}

function readMillis(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value?.toMillis === 'function') {
    const parsed = value.toMillis();
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function storageOrNull(storage) {
  if (storage) return storage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

function readJson(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeJson(storage, key, value) {
  try {
    storage?.setItem?.(key, JSON.stringify(value));
  } catch {
    // Private-mode/quota failures should not block the core learning flow.
  }
}

function cleanLanguage(value) {
  return String(value || '').trim().toLowerCase() || 'unknown';
}

function cleanUid(value) {
  return String(value || '').trim() || 'anonymous';
}

function profileFrom(subject = {}) {
  const activeTrack = subject.activeTrack || {};
  const targetLanguage = cleanLanguage(
    activeTrack.targetLanguage
      || subject.activeTargetLanguage
      || subject.targetLanguage
      || subject.activeLanguage
  );
  const cefrLevel = validLevelOrNull(activeTrack.cefrLevel)
    || validLevelOrNull(subject.cefrLevel);
  const cefrSource = activeTrack.cefrSource || subject.cefrSource || null;
  const promotion = validLevelOrNull(activeTrack.cefrLevelSuggestion)
    || validLevelOrNull(subject.cefrLevelSuggestion);
  const demotion = validLevelOrNull(activeTrack.cefrLevelDemotionSuggestion)
    || validLevelOrNull(subject.cefrLevelDemotionSuggestion);
  return {
    uid: cleanUid(subject.uid || subject.userId),
    targetLanguage,
    cefrLevel,
    cefrSource,
    promotion,
    demotion,
    assessedAt: readMillis(activeTrack.cefrAssessedAt ?? subject.cefrAssessedAt),
    isProvisional: activeTrack.isProvisional === true || subject.isProvisional === true || cefrSource === 'provisional',
  };
}

export function placementPromptStorageKey(subject = {}) {
  const profile = profileFrom(subject);
  return `${PROMPT_PREFIX}${encodeURIComponent(profile.uid)}:${encodeURIComponent(profile.targetLanguage)}`;
}

export function readPlacementPromptState(subject = {}, { storage } = {}) {
  const store = storageOrNull(storage);
  const key = placementPromptStorageKey(subject);
  const state = readJson(store, key);
  return {
    key,
    dismissedUntil: readMillis(state.dismissedUntil),
    completedUntil: readMillis(state.completedUntil),
    lastShownAt: readMillis(state.lastShownAt),
    activeLanguage: cleanLanguage(state.activeLanguage || profileFrom(subject).targetLanguage),
  };
}

export function writePlacementPromptState(subject = {}, patch = {}, { storage } = {}) {
  const store = storageOrNull(storage);
  const key = placementPromptStorageKey(subject);
  const previous = readJson(store, key);
  const next = {
    ...previous,
    ...patch,
    activeLanguage: cleanLanguage(patch.activeLanguage || previous.activeLanguage || profileFrom(subject).targetLanguage),
  };
  writeJson(store, key, next);
  return next;
}

export function markPlacementPromptShown(subject = {}, { now = Date.now(), storage } = {}) {
  return writePlacementPromptState(subject, {
    lastShownAt: nowMs(now),
    activeLanguage: profileFrom(subject).targetLanguage,
  }, { storage });
}

export function dismissPlacementPrompt(subject = {}, { now = Date.now(), storage, days = DISMISS_COOLDOWN_DAYS } = {}) {
  return writePlacementPromptState(subject, {
    dismissedUntil: nowMs(now) + days * DAY_MS,
    lastShownAt: nowMs(now),
    activeLanguage: profileFrom(subject).targetLanguage,
  }, { storage });
}

export function completePlacementPrompt(subject = {}, { now = Date.now(), storage, days = COMPLETED_COOLDOWN_DAYS } = {}) {
  return writePlacementPromptState(subject, {
    completedUntil: nowMs(now) + days * DAY_MS,
    dismissedUntil: null,
    lastShownAt: nowMs(now),
    activeLanguage: profileFrom(subject).targetLanguage,
  }, { storage });
}

export function shouldShowPlacementPrompt(subject = {}, {
  now = Date.now(),
  storage,
  staleDays = STALE_PLACEMENT_DAYS,
} = {}) {
  const profile = profileFrom(subject);
  const current = nowMs(now);
  const state = readPlacementPromptState(profile, { storage });

  if (state.completedUntil && state.completedUntil > current) {
    return { show: false, reason: 'completed_cooldown', ...profile, ...state };
  }
  if (state.dismissedUntil && state.dismissedUntil > current) {
    return { show: false, reason: 'dismissed_cooldown', ...profile, ...state };
  }

  if (profile.promotion && profile.promotion !== profile.cefrLevel) {
    return { show: true, reason: 'promotion', suggestedLevel: profile.promotion, ...profile, ...state };
  }
  if (profile.demotion && profile.demotion !== profile.cefrLevel) {
    return { show: true, reason: 'demotion', suggestedLevel: profile.demotion, ...profile, ...state };
  }
  const roadmapReady = !!profile.cefrLevel
    && ROADMAP_READY_CEFR_SOURCES.has(profile.cefrSource)
    && !profile.isProvisional;
  if (!roadmapReady) {
    return { show: true, reason: 'needs_placement', ...profile, ...state };
  }
  if (profile.cefrSource === 'placement' && profile.assessedAt && (current - profile.assessedAt) >= staleDays * DAY_MS) {
    return { show: true, reason: 'stale_placement', ...profile, ...state };
  }

  return { show: false, reason: 'current', ...profile, ...state };
}
