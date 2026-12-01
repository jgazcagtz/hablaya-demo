// Pure SM-2 spaced repetition algorithm — server-side source of truth.
// Same shape as app/lib/srs.js (which is for client-side previews).

const ONE_DAY_MS = 86400000;
export const CORE_REVIEW_INTERVAL_DAYS = Object.freeze([1, 3, 7, 21]);

export function nextSchedule(card, grade, { nowMs = Date.now() } = {}) {
  const g = Math.max(0, Math.min(5, Math.round(grade)));
  let ef = card?.ef || 2.5;
  let interval = card?.interval || 0;
  let reps = card?.reps || 0;
  let lapses = card?.lapses || 0;
  let srsLevel = card?.srsLevel || 0;

  if (g < 3) {
    reps = 0;
    interval = 1;
    lapses += 1;
    srsLevel = Math.max(0, srsLevel - 1);
  } else {
    interval = reps < CORE_REVIEW_INTERVAL_DAYS.length
      ? CORE_REVIEW_INTERVAL_DAYS[reps]
      : Math.max(
          CORE_REVIEW_INTERVAL_DAYS[CORE_REVIEW_INTERVAL_DAYS.length - 1],
          Math.round(interval * ef),
        );
    reps += 1;
    srsLevel = Math.min(8, srsLevel + 1);
  }

  ef = Math.max(1.3, ef + (0.1 - (5 - g) * (0.08 + (5 - g) * 0.02)));

  const scheduleBaseMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nextDueAtMs = scheduleBaseMs + interval * ONE_DAY_MS;
  return { srsLevel, ef, interval, reps, lapses, nextDueAtMs };
}
