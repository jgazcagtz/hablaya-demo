// Pure SM-2 spaced repetition algorithm. Mirrors server lib/srs.js so the
// client can preview "Next: in 4 days" without a round-trip.

const ONE_DAY_MS = 86400000;
export const CORE_REVIEW_INTERVAL_DAYS = Object.freeze([1, 3, 7, 21]);

/**
 * Apply a grade (0–5) to a card and compute next schedule.
 * @param {{ srsLevel?: number, ef?: number, interval?: number, reps?: number, lapses?: number }} card
 * @param {number} grade  0..5 (Anki/SM-2 scale; <3 = lapse)
 * @returns {{ srsLevel: number, ef: number, interval: number, reps: number, lapses: number, nextDueAtMs: number }}
 */
export function nextSchedule(card, grade) {
  const g = Math.max(0, Math.min(5, Math.round(grade)));
  let ef = card?.ef || 2.5;
  let interval = card?.interval || 0;
  let reps = card?.reps || 0;
  let lapses = card?.lapses || 0;
  let srsLevel = card?.srsLevel || 0;

  if (g < 3) {
    // Lapse — reset interval, count lapse.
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

  // Update EF.
  ef = Math.max(1.3, ef + (0.1 - (5 - g) * (0.08 + (5 - g) * 0.02)));

  const nextDueAtMs = Date.now() + interval * ONE_DAY_MS;
  return { srsLevel, ef, interval, reps, lapses, nextDueAtMs };
}

export function isDue(card, now = Date.now()) {
  if (!card) return false;
  const due = card.nextDueAt?.toMillis ? card.nextDueAt.toMillis() : (card.nextDueAtMs || 0);
  return due <= now;
}
