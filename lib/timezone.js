// Helpers for computing local-day keys from a client-supplied timezone offset.
//
// Streaks must roll over at the user's local midnight, not UTC midnight. Using
// UTC for everyone breaks the streak for any user east or west of UTC: a
// learner in LA who plays at 5pm Tue local + 9pm Wed local crosses a UTC day
// boundary mid-window and the `isYesterday` check trips at the wrong moment.
//
// The client sends `tzOffsetMinutes` from `new Date().getTimezoneOffset()` —
// the JS convention where east-of-UTC is negative (Tokyo UTC+9 = -540, LA
// UTC-8 = +480). Subtracting that offset from `Date.now()` yields a Date whose
// UTC date components match the user's local date.

// Real-world TZ range. Kiribati/Samoa span ~UTC+14, Baker Island UTC-12. We
// allow -840..840 (±14 h) which is the conservative envelope.
const MIN_TZ_OFFSET = -840;
const MAX_TZ_OFFSET = 840;

export function clampTzOffset(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (n < MIN_TZ_OFFSET) return MIN_TZ_OFFSET;
  if (n > MAX_TZ_OFFSET) return MAX_TZ_OFFSET;
  return Math.round(n);
}

export function localDayKey(tzOffsetMinutes = 0, now = Date.now()) {
  const ms = now - tzOffsetMinutes * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function localYesterdayKey(tzOffsetMinutes = 0, now = Date.now()) {
  return localDayKey(tzOffsetMinutes, now - 86400000);
}

// Whole days between two YYYY-MM-DD day keys (positive when `toKey` is later).
// Both keys are parsed as UTC midnights so the difference is exact; the keys
// themselves already carry the user's timezone via localDayKey.
export function dayKeyDaysBetween(fromKey, toKey) {
  const from = Date.parse(`${String(fromKey || '')}T00:00:00Z`);
  const to = Date.parse(`${String(toKey || '')}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86400000);
}
