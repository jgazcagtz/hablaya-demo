// Per-IP rate-limit overlay.
//
// The existing per-user limiter (lib/ratelimit.js) protects per-account abuse
// but doesn't help against a stolen token or a bot creating many accounts. A
// per-IP sliding-window check, applied BEFORE the per-user one, throttles
// burst traffic from any single client without persisting raw IPs (we hash
// them with a salt so logs and Firestore docs are GDPR-friendly).
//
// Storage: `ratelimits_ip/{ipHash}` Firestore doc with a fixed-size buckets
// array of { ts: epoch-min, count }. We keep the most recent 60 minutes; old
// entries are dropped on every check, capping doc size.
//
// This is intentionally lightweight and best-effort. A determined attacker
// behind a bot net will rotate IPs faster than we update; the goal here is
// to stop trivial scripted abuse from a single host.

import crypto from 'node:crypto';
import { db } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';

// Production deploys MUST set IP_SALT to a unique random secret. The default
// here exists only so local dev / preview deploys keep working without
// configuration. In prod, a hardcoded public salt makes IP hashes reversible
// by anyone with repo read access — that defeats the privacy purpose entirely.
if (process.env.VERCEL_ENV === 'production' && !process.env.IP_SALT) {
  throw new Error('[ratelimit-ip] IP_SALT must be set in production. Set a unique random secret in Vercel env vars and rotate periodically.');
}
const SALT = process.env.IP_SALT || 'hablaya-ip-salt-default-rotate-me';
let _saltWarned = false;
function warnIfDefaultSalt() {
  if (_saltWarned || process.env.IP_SALT) return;
  _saltWarned = true;
  console.warn('[ratelimit-ip] IP_SALT not set — using hardcoded default. Set a unique salt in Vercel env (and rotate periodically) for GDPR-friendly IP hashing.');
}

export class IPRateLimitError extends Error {
  constructor(bucket, retryAfterSec) {
    super(`ip_rate_limit:${bucket}`);
    this.status = 429;
    this.bucket = bucket;
    this.retryAfter = retryAfterSec;
  }
}

function clientIP(req) {
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.connection?.remoteAddress || '';
}

function hashIP(ip) {
  return crypto.createHmac('sha256', SALT).update(String(ip || '')).digest('hex').slice(0, 24);
}

// Consume one unit against a sliding-window IP bucket. Throws IPRateLimitError
// when the limit is exceeded. The bucket name lets us have separate caps for
// chat/plan.
//
// limit = max requests per windowSec window. Defaults: 60 per minute for chat.
export async function consumeIP(req, { bucket = 'chat', limit = 60, windowSec = 60 } = {}) {
  warnIfDefaultSalt();
  const ip = clientIP(req);
  if (!ip) return { allowed: true, used: 0, limit }; // can't enforce without an IP
  const ipKey = hashIP(ip);
  const ref = db().doc(`ratelimits_ip/${ipKey}`);
  const nowSec = Math.floor(Date.now() / 1000);
  const cutoff = nowSec - windowSec;

  return await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.exists ? (snap.data()[bucket] || []) : [];
    // Drop entries outside the window.
    const recent = prev.filter((e) => e && e.ts > cutoff);
    const used = recent.reduce((acc, e) => acc + (e.count || 1), 0);
    if (used + 1 > limit) {
      // Calculate how many seconds until the OLDEST entry rolls out of window.
      const oldest = recent[0]?.ts ?? nowSec;
      const retryAfterSec = Math.max(1, oldest + windowSec - nowSec);
      throw new IPRateLimitError(bucket, retryAfterSec);
    }
    recent.push({ ts: nowSec, count: 1 });
    // Hard cap: under normal conditions `recent.length` stays at most around
    // `limit`. Defensively trim back to a small ceiling so a partial filter
    // (clock skew, regional retries, future bug) can't balloon the doc past
    // Firestore's 1 MB row limit and turn the limiter into an outage vector.
    if (recent.length > limit + 8) {
      recent.splice(0, recent.length - (limit + 8));
    }
    tx.set(ref, {
      [bucket]: recent,
      lastSeen: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { allowed: true, used: used + 1, limit };
  });
}

// Best-effort version that swallows transient Firestore errors. Use this when
// the IP check is defense-in-depth and shouldn't block the request if the
// limiter itself misbehaves.
export async function consumeIPSafe(req, opts) {
  try {
    return await consumeIP(req, opts);
  } catch (e) {
    if (e instanceof IPRateLimitError) throw e;
    console.warn('[ratelimit-ip] check failed, allowing request:', e?.message || e);
    return { allowed: true, used: 0, limit: opts?.limit ?? 60 };
  }
}
