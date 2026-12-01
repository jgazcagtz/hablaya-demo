// Simple per-user, per-bucket Firestore rate limiter (Node only).
//
// HablaYa! is fully free with no plans/tiers. These counters remain only as
// silent abuse guards so a single user can't burn through live voice
// or provider budget in a single day. Limits are deliberately generous and are
// never surfaced as upgrade prompts — clients see opaque 429s only under
// genuine abuse.
import { db } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';

// Daily caps used by API endpoints. Inline constants beat env vars here:
// they document the actual ceiling and avoid silent prod misconfigs.
export const CHAT_DAILY_LIMIT          = 1000;
export const TTS_CHARS_DAILY_LIMIT     = 200000;
export const MUSIC_DAILY_LIMIT         = 25;
export const SOUND_EFFECT_DAILY_LIMIT  = 60;
export const VOICE_CLONE_DAILY_LIMIT   = 1;

export const ILLUSTRATE_DAILY_LIMIT    = 50;
export const CAFE_TURNS_DAILY_LIMIT    = 600;
export const CONVERSATIONS_DAILY_LIMIT = 2000;

export class RateLimitError extends Error {
  constructor(bucket, limit, used) {
    super(`rate_limit:${bucket}`);
    this.status = 429;
    this.bucket = bucket; this.limit = limit; this.used = used;
  }
}

function todayKey(now = new Date()) {
  return now.toISOString().slice(0, 10); // YYYY-MM-DD UTC
}
function weekKey(now = new Date()) {
  const d = new Date(now);
  const day = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

// Atomically increments and rejects when limit exceeded.
// units > 1 lets us count things like TTS characters.
// units < 0 is a refund (used when a downstream provider failed AFTER we
// pre-deducted): we floor at 0 so refunds can never put a user net-positive
// on their daily quota by triggering provider errors.
export async function consume({ uid, bucket, limit, period = 'day', units = 1 }) {
  const key = period === 'week' ? weekKey() : todayKey();
  const ref = db().doc(`users/${uid}/limits/${bucket}`);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists ? snap.data() : { period: key, count: 0 };
    const count = current.period === key ? current.count : 0;
    // Limit check applies only to consumption — refunds (units < 0) never
    // exceed the limit by definition.
    if (units > 0 && count + units > limit) return { allowed: false, used: count, limit };
    const next = Math.max(0, count + units);
    tx.set(ref, { period: key, count: next, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { allowed: true, used: next, limit };
  });
  if (!result.allowed) throw new RateLimitError(bucket, limit, result.used);
  return result;
}
