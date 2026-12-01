// Session-scoped client state that should NOT survive a sign-out.
//
// localStorage keys used by the app (especially the dashboard) accumulate
// per-user state — dismissed banners, milestone celebrations, last-seen
// levels. If we don't wipe them on sign-out, the next user signing in on
// the same browser inherits the previous user's banner-dismissals and
// celebration baseline, which is both confusing and a soft privacy leak.
//
// Add new keys to USER_SCOPED_LS_KEYS as features are added. Anything that
// is genuinely device-scoped (theme preference, language UI choice) should
// stay in DEVICE_SCOPED_LS_KEYS so it persists.

import { createScopedAnalyticsMarkerKey } from '../../lib/analytics-events.js';

const LEARNING_REMINDER_PROMPT_STORAGE_BASE = 'habla.learningReminders.prompt';
const LEGACY_LEARNING_REMINDER_PROMPT_STORAGE_PREFIX = `${LEARNING_REMINDER_PROMPT_STORAGE_BASE}:`;

export function learningReminderPromptStorageKey(uid) {
  return createScopedAnalyticsMarkerKey(LEARNING_REMINDER_PROMPT_STORAGE_BASE, uid, 'v1');
}

export function legacyLearningReminderPromptStorageKey(uid) {
  const owner = String(uid || '').trim();
  return owner ? `${LEGACY_LEARNING_REMINDER_PROMPT_STORAGE_PREFIX}${encodeURIComponent(owner)}` : '';
}

function migrateLegacyLearningReminderPromptEntry(storage, legacyKey) {
  if (!legacyKey.startsWith(LEGACY_LEARNING_REMINDER_PROMPT_STORAGE_PREFIX)) return false;
  let uid = '';
  try {
    uid = decodeURIComponent(legacyKey.slice(LEGACY_LEARNING_REMINDER_PROMPT_STORAGE_PREFIX.length)).trim();
  } catch {
    return false;
  }
  const opaqueKey = learningReminderPromptStorageKey(uid);
  if (!opaqueKey) return false;
  // The server is authoritative for prompt eligibility. Best-effort preserve
  // this reminder-only cache under its opaque scope, but privacy wins if the
  // browser refuses a write (for example, quota/private mode): never retain a
  // reversible UID in a storage key merely to preserve this cache.
  try {
    const legacyValue = storage.getItem(legacyKey);
    if (legacyValue !== null && storage.getItem(opaqueKey) === null) {
      try { storage.setItem(opaqueKey, legacyValue); } catch { /* privacy-first cleanup below */ }
    }
  } catch { /* privacy-first cleanup below */ }
  try { storage.removeItem(legacyKey); return true; } catch { return false; }
}

// Keys whose value is owned by the signed-in user. Cleared on sign-out.
// Includes literal keys plus prefixes (entries ending in `:` are treated
// as prefixes; matching keys get removed too).
const USER_SCOPED_LS_KEYS = [
  // dashboard
  'habla:lastSeenLevel',
  'habla:lastCelebratedStreak',
  'habla:lastDismissedTip',
  // placement banners
  'habla:placementBannerDismissedNeverPlaced',
  'habla:placementBannerDismissedSuggestion:', // prefix — one per band
  'habla:placementPrompt:',
  // chat / talk view prefs that drive AI behavior
  'habla.engineOverride',
  'habla.ui.voice2.level',
  // ad-hoc UI state captured during the current account
  'habla:lastViewedHash',
  // Adaptive-goals refresh chip dismissal — owned by the signed-in user so
  // a different account on the same browser sees the chip independently.
  'habla.ui.goalsRefresh.dismissed',
  // Optional support prompts are user-scoped; a supporter/non-supporter state
  // from one account should not suppress prompts for another account.
  'habla.ui.supportCoffee.dismissedUntil',
  'habla.ui.supportCoffee.promptCount',
  'habla.ui.supportCoffee.homeDismissedUntil',
];

// Keys preserved across sign-out. Documented here so future code review can
// see the deliberate choice — anything not in either list is a bug.
const DEVICE_SCOPED_LS_KEYS = [
  'habla.theme',         // dark/light is a device preference
  'habla.lang',          // UI language is a device preference
  'habla.tz',            // timezone offset cache
];

export function clearUserScopedStorage({ uid = '' } = {}) {
  if (typeof localStorage === 'undefined') return 0;
  let removed = 0;
  // Reminder prompt state is scoped to one account. Compute only the current
  // account's opaque key (plus its legacy reversible key) so signing out on a
  // shared browser cannot erase another learner's 24-hour cooldown.
  const accountKeys = new Set([
    learningReminderPromptStorageKey(uid),
    legacyLearningReminderPromptStorageKey(uid),
  ].filter(Boolean));
  // Walk a snapshot of keys (not the live store) so deletions don't shift
  // indices mid-iteration.
  const allKeys = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k) allKeys.push(k);
  }
  for (const key of allKeys) {
    if (accountKeys.has(key)) {
      try { localStorage.removeItem(key); removed += 1; } catch { /* quota / private mode */ }
      continue;
    }
    if (migrateLegacyLearningReminderPromptEntry(localStorage, key)) {
      removed += 1;
      continue;
    }
    const isExact = USER_SCOPED_LS_KEYS.includes(key);
    const isPrefix = USER_SCOPED_LS_KEYS.some((entry) => entry.endsWith(':') && key.startsWith(entry));
    if (isExact || isPrefix) {
      try { localStorage.removeItem(key); removed += 1; } catch { /* quota / private mode */ }
    }
  }
  return removed;
}

// sessionStorage is per-tab and shorter-lived, but we still wipe anything that
// would carry meaning into the post-sign-out signin redirect (we deliberately
// keep `habla.justSignedOut` since that's a signal TO the signin screen).
const SESSION_KEEP = new Set(['habla.justSignedOut']);
export function clearSessionStorage() {
  if (typeof sessionStorage === 'undefined') return 0;
  let removed = 0;
  const allKeys = [];
  for (let i = 0; i < sessionStorage.length; i += 1) {
    const k = sessionStorage.key(i);
    if (k) allKeys.push(k);
  }
  for (const key of allKeys) {
    if (SESSION_KEEP.has(key)) continue;
    try { sessionStorage.removeItem(key); removed += 1; } catch { /* ignore */ }
  }
  return removed;
}
