// Server-owned referral MVP (mission WS8, 2026-11-16).
//
// Invite links look like https://hablaya.cloud/?ref=CODE where CODE is an
// opaque 8-hex sha256(salt:uid) slice — non-reversible, so a shared link
// leaks nothing about the inviter. Codes are materialized lazily into the
// server-only `referralCodes` collection when a learner shares; joins land
// in `referralJoins/{inviteeUid}` (one claim per invitee, ever) and grant
// +7 streak-freeze days to BOTH sides through the existing account-progress
// freeze counters — the same units /api/gamification burns one day at a
// time. All trust lives here; the client only forwards the captured code.
//
// Anti-abuse: self-referral rejected, invitee claim window 30 days from
// account creation, max 50 rewarded joins per inviter, and every grant is
// idempotent through the per-invitee join document.

import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { accountProgressPath } from './account-progress.js';

export const REFERRAL_FREEZE_GRANT = 7;
export const MAX_REWARDED_JOINS_PER_INVITER = 50;
export const INVITEE_CLAIM_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const CODE_PATTERN = /^[a-z0-9]{6,16}$/;

export function isValidReferralCode(value) {
  return CODE_PATTERN.test(String(value || ''));
}

// Deterministic per-uid code. Dedicated salt when provided, IP_SALT fallback
// so the feature works without new operator setup; changing either salt
// invalidates outstanding links (acceptable: links are short-lived shares).
export function referralCodeForUid(uid) {
  const salt = process.env.REFERRAL_CODE_SALT || process.env.IP_SALT || 'hablaya-referral-v1';
  return createHash('sha256').update(`${salt}:${uid}`).digest('hex').slice(0, 8);
}

export async function ensureReferralCode(uid) {
  const code = referralCodeForUid(uid);
  const ref = db().doc(`referralCodes/${code}`);
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set({ inviterUid: uid, joins: 0, createdAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  return { code, url: `https://hablaya.cloud/?ref=${code}` };
}

async function grantFreezeDays(tx, uid) {
  const accountRef = db().doc(accountProgressPath(uid));
  const snap = await tx.get(accountRef);
  const current = Number(snap.exists ? snap.data()?.streakFreezesAvailable : 2);
  const base = Number.isFinite(current) ? current : 2;
  tx.set(accountRef, {
    streakFreezesAvailable: base + REFERRAL_FREEZE_GRANT,
    referralFreezeGrants: FieldValue.increment(1),
    lastReferralAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

/**
 * Apply one invitee-side join. Idempotent per inviteeUid; rewards both
 * sides. `inviteeCreatedMs` comes from the verified Firebase Auth record —
 * never the client.
 */
export async function applyReferralJoin({ inviteeUid, code, inviteeCreatedMs = 0 }) {
  if (!inviteeUid || !isValidReferralCode(code)) return { ok: false, reason: 'invalid_code' };
  const joinRef = db().doc(`referralJoins/${inviteeUid}`);
  const codeRef = db().doc(`referralCodes/${code}`);
  const result = await db().runTransaction(async (tx) => {
    const [joinSnap, codeSnap] = await Promise.all([tx.get(joinRef), tx.get(codeRef)]);
    if (joinSnap.exists) return { ok: true, replay: true };
    if (!codeSnap.exists) return { ok: false, reason: 'unknown_code' };
    const inviterUid = String(codeSnap.data()?.inviterUid || '');
    if (!inviterUid || inviterUid === inviteeUid) return { ok: false, reason: 'self_referral' };
    if (Number(codeSnap.data()?.joins || 0) >= MAX_REWARDED_JOINS_PER_INVITER) {
      return { ok: false, reason: 'inviter_limit' };
    }
    if (inviteeCreatedMs && Date.now() - inviteeCreatedMs > INVITEE_CLAIM_WINDOW_MS) {
      return { ok: false, reason: 'claim_window_expired' };
    }
    tx.set(joinRef, {
      code, inviterUid,
      joinedAt: FieldValue.serverTimestamp(),
      freezesGranted: REFERRAL_FREEZE_GRANT,
    });
    tx.set(codeRef, { joins: FieldValue.increment(1), lastJoinAt: FieldValue.serverTimestamp() }, { merge: true });
    await grantFreezeDays(tx, inviterUid);
    await grantFreezeDays(tx, inviteeUid);
    return { ok: true, freezesGranted: REFERRAL_FREEZE_GRANT };
  });
  return result;
}
