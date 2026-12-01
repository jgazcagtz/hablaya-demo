// Send-side push dispatch. Device registration (/api/push/register) has been
// live for a while; this module turns stored FCM tokens into notifications on
// the existing hourly retention-dispatch run — no new endpoint, no new cron.
//
// Everything is gated behind PUSH_DISPATCH_ENABLED. Enabling requires the
// Firebase Console side to be ready first (Cloud Messaging API + the same
// service-account credentials the rest of Admin uses): an owner decision.
// With the flag off every function here is a no-op, so the cron stays
// read-only exactly as before.

import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db, adminMessaging } from './firebase-admin.js';
import { logWarn } from './logger.js';
import { leagueIndexOf } from './leagues.js';

const PUSH_BATCH_LIMIT = 200;
const STALE_TOKEN_ERRORS = new Set([
  'UNREGISTERED',
  'INVALID_REGISTRATION_TOKEN',
  'INVALID_ARGUMENT',
  'MESSAGING/REGISTRATION-TOKEN-NOT-REGISTERED',
]);

export function pushDispatchEnabled() {
  const flag = String(process.env.PUSH_DISPATCH_ENABLED || '').trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'on';
}

function tokenHash(token) {
  // register.js derives device doc ids as sha256(token).slice(0, 32).
  return createHash('sha256').update(String(token)).digest('hex').slice(0, 32);
}

async function sendPushToUserDevices(uid, { title, body, deepLink = '' }) {
  if (!uid || !title || !body) return { sent: 0 };
  const devicesSnap = await db().collection(`users/${uid}/devices`).limit(50).get();
  const tokens = (devicesSnap.docs || []).map((doc) => String(doc.data()?.token || '')).filter(Boolean);
  if (!tokens.length) return { sent: 0 };
  try {
    const response = await adminMessaging().sendEachForMulticast({
      tokens,
      notification: { title: String(title).slice(0, 120), body: String(body).slice(0, 240) },
      ...(deepLink ? { data: { deepLink: String(deepLink).slice(0, 180) } } : {}),
    });
    // Prune dead registrations so the fan-out list stays honest.
    const stale = [];
    (response?.responses || []).forEach((entry, index) => {
      const code = String(entry?.error?.code || '').toUpperCase();
      if (!entry?.error || !STALE_TOKEN_ERRORS.has(code)) return;
      const token = tokens[index];
      if (token) stale.push(db().doc(`users/${uid}/devices/${tokenHash(token)}`).delete());
    });
    await Promise.allSettled(stale);
    return { sent: Math.max(0, Number(response?.successCount) || 0) };
  } catch (error) {
    logWarn('push', 'dispatch_failed', { uid, err: error?.message || error });
    return { sent: 0 };
  }
}

/**
 * Mirror a delivered retention step to the learner's registered devices.
 * Only called after the email send itself was confirmed, so a push can never
 * precede (or substitute for) the consented channel.
 */
export async function dispatchRetentionStepPush(uid, { subject, body, deepLink }) {
  if (!pushDispatchEnabled() || !uid) return { enabled: false, sent: 0 };
  const result = await sendPushToUserDevices(uid, { title: subject, body, deepLink });
  return { enabled: true, ...result };
}

function leagueDigestCopy(outcome = {}) {
  const tier = String(outcome.toTier || 'bronze').toLowerCase();
  const rank = Number(outcome.rank) || 0;
  const moved = leagueIndexOf(outcome.toTier) - leagueIndexOf(outcome.fromTier);
  const verdict = moved > 0 ? `promoted to ${tier} league`
    : moved < 0 ? `dropped to ${tier} league`
      : `held your spot in ${tier} league`;
  return rank
    ? `You finished #${rank} and ${verdict}. A new week starts now.`
    : `The new league week started — your ${tier} league is waiting.`;
}

/**
 * Weekly league-results digest, piggybacked on the hourly dispatch run.
 * Idempotent per week via leagueDigestState/{week}: each pass continues from
 * the last processed member until the roster is exhausted, then records done.
 */
export async function dispatchLeagueDigestPushes({ week = '', outcomes = new Map() } = {}) {
  if (!pushDispatchEnabled()) return { enabled: false, attempted: 0, sent: 0, done: false };
  if (!week || !outcomes.size) return { enabled: true, attempted: 0, sent: 0, done: true };
  const stateRef = db().doc(`leagueDigestState/${week}`);
  const stateSnap = await stateRef.get();
  if (stateSnap.exists && stateSnap.data().done === true) {
    return { enabled: true, attempted: 0, sent: 0, done: true };
  }
  const cursor = stateSnap.exists ? String(stateSnap.data().lastUid || '') : '';
  const uids = [...outcomes.keys()].sort();
  const remaining = cursor ? uids.filter((uid) => uid > cursor) : uids;
  const batch = remaining.slice(0, PUSH_BATCH_LIMIT);
  let sent = 0;
  for (const uid of batch) {
    const result = await sendPushToUserDevices(uid, {
      title: 'Your league results are in',
      body: leagueDigestCopy(outcomes.get(uid)),
      deepLink: '/app.html#you?tab=leagues',
    });
    sent += result.sent;
  }
  const lastUid = batch.length ? batch[batch.length - 1] : cursor;
  const done = remaining.length <= PUSH_BATCH_LIMIT;
  await stateRef.set({
    week,
    lastUid: lastUid || '',
    done,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { enabled: true, attempted: batch.length, sent, done };
}
