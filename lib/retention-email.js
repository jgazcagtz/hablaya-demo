import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Resend } from 'resend';
import { adminAuth, db } from './firebase-admin.js';
import { isEmailRecipientSuppressed } from './email-suppression.js';
import {
  privacyDeletionJobDoc,
  recordExternalRefInTransaction,
} from './external-refs.js';
import { ALLOWED_LANGS, LANGUAGES } from './languages.js';
import { HABLAYA_SUPPORT_EMAIL } from './email-program-config.js';
import {
  RETENTION_TOKEN_SECRET_MIN_LENGTH,
  retentionEmailConfiguration,
} from './retention-config.js';
import { dispatchRetentionStepPush, pushDispatchEnabled } from './push-dispatch.js';

export const RETENTION_CONSENT_VERSION = '2026-08-15';
export const RETENTION_DAILY_CAP = 90;
export const RETENTION_START_DAILY_CAP = 3;
const RETENTION_SEND_LEASE_MS = 15 * 60 * 1000;
const RETENTION_IDEMPOTENCY_RECOVERY_MS = 23 * 60 * 60 * 1000;
const RETENTION_PROVIDER_RETRY_MS = 60 * 60 * 1000;
const RETENTION_PROVIDER_MAX_ATTEMPTS = 3;
const RETENTION_UNSUBSCRIBE_TOKEN_TTL_MS = 45 * 24 * 60 * 60 * 1000;

export const RETENTION_STEPS = Object.freeze([
  {
    day: 0,
    subject: (language) => `Your 7-day ${language} speaking challenge starts now`,
    body: 'Finish one three-minute conversation today. Use text to warm up or voice when you are ready. HablaYa will save the session and suggest what to practise next.',
    cta: 'Start day 1',
  },
  {
    day: 2,
    subject: () => 'Day 2: say it once, then say it better',
    body: 'Open your next practice, answer naturally, and retry one sentence after the correction. One useful improvement is enough today.',
    cta: 'Continue my challenge',
  },
  {
    day: 4,
    subject: () => 'Day 4: turn one correction into a new sentence',
    body: 'Choose one correction from your last session and reuse it in a different situation. That small variation helps make the phrase yours.',
    cta: 'Practise the next scenario',
  },
  {
    day: 7,
    subject: () => 'Day 7: finish your week with a real conversation',
    body: 'Complete one final conversation, then review your saved progress and next recommended action. Consistency matters more than session length.',
    cta: 'Finish the challenge',
  },
  {
    day: 10,
    subject: () => 'Day 10: your streak freezes only stretch so far',
    body: 'HablaYa automatically spends a streak freeze when you miss a day, but the stash is small. One three-minute conversation today keeps the streak yours.',
    cta: 'Keep my streak',
  },
  {
    day: 14,
    subject: () => 'Day 14: a 40 XP welcome-back bonus is waiting',
    body: 'Come back for one conversation and your first practice of the day earns a 40 XP welcome-back bonus on top of the usual rewards. It applies automatically.',
    cta: 'Claim my bonus',
  },
]);

const STATUS_ACTIVE = 'active';
const USER_DOC = (uid) => db().doc(`users/${uid}/retention/email`);
const QUEUE_DOC = (uid) => db().doc(`retentionEmailQueue/${uid}`);
const DELIVERY_DOC = (key) => db().doc(`retentionEmailDeliveries/${key}`);
const TOKEN_DOC = (hash) => db().doc(`retentionUnsubscribeTokens/${hash}`);
const PROVIDER_DOC = (providerId) => db().doc(`retentionProviderDeliveries/${sha256(providerId)}`);
const DISPATCH_DAY_DOC = (day) => db().doc(`retentionDispatchDays/${day}`);
const SUPPRESSION_DOC = (hash) => db().doc(`emailRecipientSuppressions/${hash}`);

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function accountDeletionPendingError() {
  return httpError('retention_account_deletion_pending', 409);
}

export function retentionEmailEnabled() {
  return retentionEmailConfiguration().ready;
}

function requireRetentionEmailReady() {
  const configuration = retentionEmailConfiguration();
  if (!configuration.requested) throw httpError('retention_email_disabled', 503);
  if (!configuration.ready) throw httpError('retention_config_missing', 503);
  return configuration;
}

function requiredSecret(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) throw httpError('retention_config_missing', 503);
  return value;
}

function signingSecret() {
  return requiredSecret('RETENTION_TOKEN_SECRET');
}

function signingSecrets() {
  const current = signingSecret();
  const previous = String(process.env.RETENTION_TOKEN_SECRET_PREVIOUS || '').trim();
  return previous.length >= RETENTION_TOKEN_SECRET_MIN_LENGTH && previous !== current
    ? [current, previous]
    : [current];
}

function resendClient() {
  return new Resend(requiredSecret('RESEND_API_KEY'));
}

function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function recipientHash(email) {
  return sha256(String(email || '').trim().toLowerCase());
}

function hmacWithSecret(value, secret, bytes = 32) {
  return createHmac('sha256', secret)
    .update(String(value), 'utf8')
    .digest('base64url')
    .slice(0, bytes);
}

function hmac(value, bytes = 32) {
  return hmacWithSecret(value, signingSecret(), bytes);
}

function tokenFor(uid, challengeId) {
  const opaque = hmac(`unsubscribe:${uid}:${challengeId}`, 43);
  return `${opaque}.${hmac(`retention-unsubscribe:wrapper:${opaque}`, 22)}`;
}

export function inspectRetentionUnsubscribeToken(token) {
  const normalized = String(token || '').trim();
  const parts = normalized.split('.');
  if (parts.length !== 2
    || !/^[A-Za-z0-9_-]{43}$/.test(parts[0])
    || !/^[A-Za-z0-9_-]{22}$/.test(parts[1])) {
    throw httpError('invalid_unsubscribe_token', 400);
  }
  const actual = Buffer.from(parts[1], 'ascii');
  let valid = false;
  for (const secret of signingSecrets()) {
    const expected = Buffer.from(
      hmacWithSecret(`retention-unsubscribe:wrapper:${parts[0]}`, secret, 22),
      'ascii',
    );
    if (actual.length === expected.length) valid = timingSafeEqual(actual, expected) || valid;
  }
  if (!valid) {
    throw httpError('invalid_unsubscribe_token', 400);
  }
  return normalized;
}

async function persistUnsubscribeToken(uid, challengeId, token) {
  const hash = sha256(token);
  const now = new Date();
  const ref = TOKEN_DOC(hash);
  await db().runTransaction(async (tx) => {
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const snapshot = await tx.get(ref);
    if (deletionSnapshot.exists) throw accountDeletionPendingError();
    const current = snapshot.exists ? snapshot.data() : null;
    if (current && (current.uid !== uid || current.challengeId !== challengeId)) {
      throw httpError('unsubscribe_token_collision', 500);
    }
    tx.set(ref, {
      uid,
      challengeId,
      createdAt: current?.createdAt || now,
      lastIssuedAt: now,
      expiresAt: new Date(now.getTime() + RETENTION_UNSUBSCRIBE_TOKEN_TTL_MS),
    }, { merge: true });
    recordExternalRefInTransaction(tx, uid, {
      path: ref.path,
      kind: 'retention_unsubscribe_token',
    });
  });
  return hash;
}

function deliveryKey(challengeId, step) {
  return `${challengeId}_${step}`;
}

function providerIdempotencyKey(challengeId, step) {
  return `retention-${hmac(`delivery:${challengeId}:${step}`, 32)}`;
}

function normalizeTargetLanguage(value) {
  const language = String(value || '').trim().toLowerCase();
  if (!ALLOWED_LANGS.includes(language)) throw httpError('invalid_target_language', 400);
  return language;
}

function normalizeTimezone(value) {
  const timezone = String(value || 'UTC').trim().slice(0, 80) || 'UTC';
  try { Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date()); }
  catch { throw httpError('invalid_timezone', 400); }
  return timezone;
}

function normalizeRequestId(value) {
  const requestId = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{8,120}$/.test(requestId)) throw httpError('invalid_request_id', 400);
  return requestId;
}

function publicSiteOrigin() {
  const origin = retentionEmailConfiguration().siteOrigin;
  if (!origin) throw httpError('retention_config_missing', 503);
  return origin;
}

function retentionPostalAddress() {
  const address = retentionEmailConfiguration().postalAddress;
  if (!address) throw httpError('retention_config_missing', 503);
  return address;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function renderRetentionEmail({ step, targetLanguage, unsubscribeToken }) {
  const definition = RETENTION_STEPS[step];
  if (!definition) throw httpError('invalid_retention_step', 400);
  const languageName = LANGUAGES[targetLanguage]?.english || 'language';
  const subject = definition.subject(languageName);
  const practiceUrl = `${publicSiteOrigin()}/app.html#today`;
  const unsubscribeUrl = `${publicSiteOrigin()}/api/retention/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`;
  const postalAddress = retentionPostalAddress();
  const body = definition.body;
  const text = `${subject}\n\n${body}\n\n${definition.cta}: ${practiceUrl}\n\nSupport: ${HABLAYA_SUPPORT_EMAIL}\nHablaYa · ${postalAddress}\nUnsubscribe: ${unsubscribeUrl}`;
  const html = `<!doctype html>
<html lang="en"><body style="margin:0;background:#f6f7fb;color:#172033;font-family:Arial,sans-serif">
  <div style="max-width:600px;margin:0 auto;padding:32px 20px">
    <div style="background:#fff;border:1px solid #e4e7ef;border-radius:16px;padding:28px">
      <p style="margin:0 0 12px;color:#6b7280;font-size:14px">HablaYa 7-day speaking challenge</p>
      <h1 style="font-size:24px;line-height:1.25;margin:0 0 16px">${escapeHtml(subject)}</h1>
      <p style="font-size:17px;line-height:1.6;margin:0 0 24px">${escapeHtml(body)}</p>
      <p style="margin:0 0 24px"><a href="${escapeHtml(practiceUrl)}" style="display:inline-block;background:#6c4cf1;color:#fff;text-decoration:none;border-radius:10px;padding:13px 18px;font-weight:700">${escapeHtml(definition.cta)}</a></p>
      <p style="font-size:13px;line-height:1.5;color:#6b7280;margin:0">Your progress stays in your HablaYa account. <a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe anytime</a>.<br>Support: <a href="mailto:${escapeHtml(HABLAYA_SUPPORT_EMAIL)}">${escapeHtml(HABLAYA_SUPPORT_EMAIL)}</a><br>HablaYa · ${escapeHtml(postalAddress)}</p>
    </div>
  </div>
</body></html>`;
  return { subject, body, cta: definition.cta, text, html, practiceUrl, unsubscribeUrl };
}

function statusProjection(data = {}) {
  return {
    enabled: retentionEmailEnabled(),
    state: data.state || 'not_started',
    targetLanguage: data.targetLanguage || null,
    timezone: data.timezone || null,
    nextStep: Number.isInteger(data.nextStep) ? data.nextStep : null,
    nextSendAt: data.nextSendAt?.toDate?.().toISOString?.()
      || (data.nextSendAt instanceof Date ? data.nextSendAt.toISOString() : null),
    consentVersion: data.consentVersion || null,
  };
}

export async function getRetentionStatus(uid) {
  const snapshot = await USER_DOC(uid).get();
  return statusProjection(snapshot.exists ? snapshot.data() : {});
}

export async function startRetentionChallenge(uid, input = {}) {
  requireRetentionEmailReady();
  if (input.consent !== true) throw httpError('retention_consent_required', 400);
  if (String(input.consentVersion || '') !== RETENTION_CONSENT_VERSION) {
    throw httpError('retention_consent_version_required', 400);
  }
  const requestId = normalizeRequestId(input.requestId);
  const requestIdHash = sha256(requestId);
  const targetLanguage = normalizeTargetLanguage(input.targetLanguage);
  const timezone = normalizeTimezone(input.timezone);
  const authUser = await adminAuth().getUser(uid);
  if (authUser.disabled) throw httpError('account_disabled', 409);
  if (!authUser.email) throw httpError('account_email_missing', 409);
  if (authUser.emailVerified !== true) throw httpError('verified_email_required', 403);
  const currentRecipientHash = recipientHash(authUser.email);

  const now = new Date();
  const startDay = now.toISOString().slice(0, 10);
  let result;
  await db().runTransaction(async (tx) => {
    const ref = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const existing = await tx.get(ref);
    if (deletionSnapshot.exists) throw accountDeletionPendingError();
    const current = existing.exists ? existing.data() : {};
    const providerSuppression = current.providerSuppressions?.[currentRecipientHash];
    if (providerSuppression
      || (current.state === 'suppressed' && current.recipientHash === currentRecipientHash)) {
      throw httpError('retention_recipient_suppressed', 409);
    }
    if (current.requestIdHash === requestIdHash && current.challengeId
      && current.consentVersion === RETENTION_CONSENT_VERSION
      && current.recipientHash === currentRecipientHash) {
      result = {
        replay: true,
        challengeId: current.challengeId,
        targetLanguage: current.targetLanguage,
        unsubscribeTokenHash: current.unsubscribeTokenHash || null,
      };
      return;
    }
    if (current.state === STATUS_ACTIVE && current.challengeId
      && current.consentVersion === RETENTION_CONSENT_VERSION
      && current.recipientHash === currentRecipientHash) {
      result = {
        replay: true,
        alreadyActive: true,
        challengeId: current.challengeId,
        targetLanguage: current.targetLanguage,
        unsubscribeTokenHash: current.unsubscribeTokenHash || null,
      };
      return;
    }

    const startsToday = current.startDay === startDay
      ? Math.max(0, Number(current.startCount || 0))
      : 0;
    if (startsToday >= RETENTION_START_DAILY_CAP) {
      throw httpError('retention_start_rate_limited', 429);
    }

    const challengeId = hmac(`challenge:${uid}:${currentRecipientHash}:${requestId}`, 24);
    const unsubscribeToken = tokenFor(uid, challengeId);
    const unsubscribeTokenHash = sha256(unsubscribeToken);
    const unsubscribeTokenExpiresAt = new Date(now.getTime() + RETENTION_UNSUBSCRIBE_TOKEN_TTL_MS);
    const row = {
      consentVersion: RETENTION_CONSENT_VERSION,
      consentSource: 'post_practice_cta',
      consentedAt: now,
      state: STATUS_ACTIVE,
      targetLanguage,
      timezone,
      challengeId,
      requestIdHash,
      startedAt: now,
      nextStep: 0,
      nextSendAt: now,
      unsubscribeTokenHash,
      recipientHash: currentRecipientHash,
      startDay,
      startCount: startsToday + 1,
      updatedAt: now,
    };
    tx.set(ref, row, { merge: true });
    tx.set(QUEUE_DOC(uid), { uid, ...row }, { merge: false });
    tx.set(TOKEN_DOC(unsubscribeTokenHash), {
      uid,
      challengeId,
      createdAt: now,
      expiresAt: unsubscribeTokenExpiresAt,
    }, { merge: false });
    recordExternalRefInTransaction(tx, uid, {
      path: QUEUE_DOC(uid).path,
      kind: 'retention_queue',
    });
    recordExternalRefInTransaction(tx, uid, {
      path: TOKEN_DOC(unsubscribeTokenHash).path,
      kind: 'retention_unsubscribe_token',
    });
    result = { replay: false, challengeId, targetLanguage, unsubscribeTokenHash };
  });

  let delivery = { state: 'queued' };
  if (!result.replay) {
    delivery = await deliverRetentionStep(uid, 0).catch((error) => ({
      state: error?.deliveryState || 'queued',
      error: error?.message || 'send_failed',
    }));
  }
  return {
    replay: result.replay,
    alreadyActive: result.alreadyActive === true,
    targetLanguage: result.targetLanguage,
    delivery: delivery.state,
  };
}

export async function stopRetentionChallenge(uid, reason = 'user_stop') {
  const now = new Date();
  let ignored = false;
  await db().runTransaction(async (tx) => {
    const userRef = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const snapshot = await tx.get(userRef);
    if (deletionSnapshot.exists) {
      ignored = true;
      return;
    }
    if (snapshot.exists) tx.set(userRef, { state: 'stopped', stoppedAt: now, stopReason: reason, nextSendAt: null, updatedAt: now }, { merge: true });
    tx.delete(QUEUE_DOC(uid));
  });
  return ignored
    ? { state: 'stopped', ignored: true, reason: 'account_deletion_pending' }
    : { state: 'stopped' };
}

export async function unsubscribeRetentionToken(token, reason = 'unsubscribe') {
  const normalized = inspectRetentionUnsubscribeToken(token);
  const hash = sha256(normalized);
  const now = new Date();
  let outcome = 'invalid';
  await db().runTransaction(async (tx) => {
    const tokenRef = TOKEN_DOC(hash);
    const tokenSnapshot = await tx.get(tokenRef);
    if (!tokenSnapshot.exists) return;
    const { uid, challengeId, expiresAt, createdAt } = tokenSnapshot.data() || {};
    if (!uid) return;
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    if (deletionSnapshot.exists) {
      outcome = 'deletion_pending';
      return;
    }
    const explicitExpiry = expiresAt == null ? null : dateMillis(expiresAt);
    const inferredExpiry = dateMillis(createdAt)
      ? dateMillis(createdAt) + RETENTION_UNSUBSCRIBE_TOKEN_TTL_MS
      : 0;
    const expiry = explicitExpiry ?? inferredExpiry;
    const hasExpiry = explicitExpiry !== null || inferredExpiry > 0;
    if (hasExpiry && expiry <= now.getTime()) {
      tx.delete(tokenRef);
      outcome = 'expired';
      return;
    }
    outcome = 'stale';
    const userRef = USER_DOC(uid);
    const current = await tx.get(userRef);
    if (current.exists) {
      tx.set(userRef, {
        state: 'unsubscribed',
        unsubscribedAt: now,
        stopReason: reason,
        unsubscribeSourceChallengeId: challengeId || null,
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      tx.delete(QUEUE_DOC(uid));
      tx.set(tokenRef, { lastUsedAt: now }, { merge: true });
      recordExternalRefInTransaction(tx, uid, {
        path: tokenRef.path,
        kind: 'retention_unsubscribe_token',
      });
      outcome = 'applied';
    }
  });
  if (outcome === 'invalid') throw httpError('invalid_unsubscribe_token', 404);
  if (outcome === 'expired') throw httpError('expired_unsubscribe_token', 410);
  if (outcome === 'deletion_pending') throw accountDeletionPendingError();
  if (outcome !== 'applied') throw httpError('stale_unsubscribe_token', 409);
  return { state: 'unsubscribed' };
}

async function claimDelivery(uid, expectedStep, currentRecipientHash) {
  const now = new Date();
  const utcDay = now.toISOString().slice(0, 10);
  let claim;
  await db().runTransaction(async (tx) => {
    const queueRef = QUEUE_DOC(uid);
    const userRef = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    if (deletionSnapshot.exists) {
      claim = { state: 'deletion_pending' };
      return;
    }
    const queueSnapshot = await tx.get(queueRef);
    if (!queueSnapshot.exists) {
      claim = { state: 'not_queued' };
      return;
    }
    const queue = queueSnapshot.data();
    const userSnapshot = await tx.get(userRef);
    const user = userSnapshot.exists ? userSnapshot.data() : null;
    if (queue.state === 'paused' && queue.pauseReason === 'delivery_uncertain' && queue.nextStep === expectedStep) {
      claim = { state: 'uncertain', key: deliveryKey(queue.challengeId, expectedStep) };
      return;
    }
    if (queue.state !== STATUS_ACTIVE || queue.nextStep !== expectedStep || queue.nextSendAt?.toMillis?.() > now.getTime()) {
      claim = { state: 'not_due' };
      return;
    }
    if (user?.state !== STATUS_ACTIVE || user.challengeId !== queue.challengeId) {
      tx.set(queueRef, { state: 'paused', pauseReason: 'stale_queue', nextSendAt: null, updatedAt: now }, { merge: true });
      recordExternalRefInTransaction(tx, uid, {
        path: queueRef.path,
        kind: 'retention_queue',
      });
      claim = { state: 'stale_queue' };
      return;
    }
    if (user.consentVersion !== RETENTION_CONSENT_VERSION
      || queue.consentVersion !== RETENTION_CONSENT_VERSION) {
      tx.delete(queueRef);
      tx.set(userRef, {
        state: 'paused',
        stopReason: 'consent_version_stale',
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      claim = { state: 'consent_version_stale' };
      return;
    }
    // Consent is bound to the verified Auth address present at start. Never
    // migrate an active challenge to a later address merely because Auth now
    // returns a different email; a fresh CTA and consent are required.
    if (user.recipientHash !== currentRecipientHash || queue.recipientHash !== currentRecipientHash) {
      tx.delete(queueRef);
      tx.set(userRef, {
        state: 'paused',
        stopReason: 'auth_email_changed',
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      claim = { state: 'auth_email_changed' };
      return;
    }
    const providerSuppression = user.providerSuppressions?.[currentRecipientHash];
    if (providerSuppression) {
      tx.delete(queueRef);
      tx.set(userRef, {
        state: 'suppressed',
        stopReason: providerSuppression.reason || 'provider_suppressed',
        suppressedAt: providerSuppression.at || now,
        recipientHash: currentRecipientHash,
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      claim = { state: 'suppressed' };
      return;
    }
    const key = deliveryKey(queue.challengeId, expectedStep);
    const deliveryRef = DELIVERY_DOC(key);
    const deliverySnapshot = await tx.get(deliveryRef);
    const prior = deliverySnapshot.exists ? deliverySnapshot.data() : null;
    const stableProviderIdempotencyKey = prior?.providerIdempotencyKey
      || providerIdempotencyKey(queue.challengeId, expectedStep);
    const stableUnsubscribeToken = prior?.unsubscribeToken
      || tokenFor(uid, queue.challengeId);
    if (prior?.state === 'uncertain') {
      tx.set(queueRef, { state: 'paused', pauseReason: 'delivery_uncertain', nextSendAt: null, updatedAt: now }, { merge: true });
      tx.set(userRef, { state: 'paused', stopReason: 'delivery_uncertain', nextSendAt: null, updatedAt: now }, { merge: true });
      recordExternalRefInTransaction(tx, uid, {
        path: queueRef.path,
        kind: 'retention_queue',
      });
      claim = { state: 'uncertain', key };
      return;
    }
    if (prior?.state === 'failed') {
      if (prior.retryable !== true || Number(prior.attemptCount || 0) >= RETENTION_PROVIDER_MAX_ATTEMPTS) {
        const reason = Number(prior.attemptCount || 0) >= RETENTION_PROVIDER_MAX_ATTEMPTS
          ? 'provider_retry_exhausted'
          : 'provider_rejected';
        tx.set(queueRef, { state: 'paused', pauseReason: reason, nextSendAt: null, updatedAt: now }, { merge: true });
        tx.set(userRef, { state: 'paused', stopReason: reason, nextSendAt: null, updatedAt: now }, { merge: true });
        recordExternalRefInTransaction(tx, uid, {
          path: queueRef.path,
          kind: 'retention_queue',
        });
        claim = { state: 'paused', key: deliveryKey(queue.challengeId, expectedStep) };
        return;
      }
      if (dateMillis(prior.retryAfterAt) > now.getTime()) {
        claim = { state: 'backoff', key: deliveryKey(queue.challengeId, expectedStep) };
        return;
      }
    }
    let reclaimingLease = false;
    if (prior?.state === 'sending') {
      const leaseUntil = dateMillis(prior.leaseUntil);
      const firstClaimedAt = dateMillis(prior.firstClaimedAt || prior.claimedAt);
      if (leaseUntil > now.getTime()) {
        claim = { state: 'sending', key };
        return;
      }
      if (!firstClaimedAt || now.getTime() - firstClaimedAt >= RETENTION_IDEMPOTENCY_RECOVERY_MS) {
        tx.set(deliveryRef, { state: 'uncertain', failureCode: 'send_lease_expired', updatedAt: now }, { merge: true });
        tx.set(queueRef, { state: 'paused', pauseReason: 'delivery_uncertain', nextSendAt: null, updatedAt: now }, { merge: true });
        tx.set(userRef, { state: 'paused', stopReason: 'delivery_uncertain', nextSendAt: null, updatedAt: now }, { merge: true });
        recordExternalRefInTransaction(tx, uid, {
          path: deliveryRef.path,
          kind: 'retention_delivery',
        });
        recordExternalRefInTransaction(tx, uid, {
          path: queueRef.path,
          kind: 'retention_queue',
        });
        claim = { state: 'uncertain', key };
        return;
      }
      reclaimingLease = true;
    } else if (prior && ['sent', 'delivered', 'suppressed'].includes(prior.state)) {
      claim = { state: prior.state, key };
      return;
    }
    let dispatchDayRef = null;
    let dispatched = 0;
    if (!reclaimingLease) {
      dispatchDayRef = DISPATCH_DAY_DOC(utcDay);
      const dispatchDaySnapshot = await tx.get(dispatchDayRef);
      dispatched = Number(dispatchDaySnapshot.data()?.count || 0);
      if (dispatched >= RETENTION_DAILY_CAP) {
        claim = { state: 'daily_cap', key };
        return;
      }
    }
    tx.set(deliveryRef, {
      uid,
      challengeId: queue.challengeId,
      recipientHash: currentRecipientHash,
      step: expectedStep,
      providerIdempotencyKey: stableProviderIdempotencyKey,
      unsubscribeToken: stableUnsubscribeToken,
      state: 'sending',
      claimedAt: now,
      firstClaimedAt: prior?.firstClaimedAt || prior?.claimedAt || now,
      leaseUntil: new Date(now.getTime() + RETENTION_SEND_LEASE_MS),
      attemptCount: Number(prior?.attemptCount || 0) + 1,
      failureCode: null,
      retryable: false,
      retryAfterAt: null,
      updatedAt: now,
    }, { merge: true });
    if (dispatchDayRef) {
      tx.set(dispatchDayRef, { day: utcDay, count: dispatched + 1, updatedAt: now }, { merge: true });
    }
    tx.set(queueRef, { updatedAt: now }, { merge: true });
    tx.set(userRef, { updatedAt: now }, { merge: true });
    recordExternalRefInTransaction(tx, uid, {
      path: deliveryRef.path,
      kind: 'retention_delivery',
    });
    recordExternalRefInTransaction(tx, uid, {
      path: queueRef.path,
      kind: 'retention_queue',
    });
    claim = {
      state: 'claimed',
      key,
      queue,
      providerIdempotencyKey: stableProviderIdempotencyKey,
      unsubscribeToken: stableUnsubscribeToken,
    };
  });
  return claim;
}

async function pauseIneligibleRecipient(uid, reason) {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const queueRef = QUEUE_DOC(uid);
    const userRef = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const queueSnapshot = await tx.get(queueRef);
    const userSnapshot = await tx.get(userRef);
    if (deletionSnapshot.exists) return;
    const queue = queueSnapshot.exists ? queueSnapshot.data() : null;
    const user = userSnapshot.exists ? userSnapshot.data() : null;
    if (queue?.state !== STATUS_ACTIVE) return;
    if (user?.challengeId && user.challengeId !== queue.challengeId) return;
    tx.set(queueRef, {
      state: 'paused', pauseReason: reason, nextSendAt: null, updatedAt: now,
    }, { merge: true });
    recordExternalRefInTransaction(tx, uid, {
      path: queueRef.path,
      kind: 'retention_queue',
    });
    if (userSnapshot.exists) {
      tx.set(userRef, {
        state: 'paused', stopReason: reason, nextSendAt: null, updatedAt: now,
      }, { merge: true });
    }
  });
}

async function eligibleDeliveryRecipient(uid) {
  let authUser;
  try {
    authUser = await adminAuth().getUser(uid);
  } catch (error) {
    if (['auth/user-not-found', 'auth/user-disabled'].includes(error?.code)) {
      await pauseIneligibleRecipient(uid, error.code === 'auth/user-not-found' ? 'account_deleted' : 'account_disabled');
      throw httpError('retention_account_ineligible', 409);
    }
    throw error;
  }
  const reason = authUser.disabled ? 'account_disabled'
    : !authUser.email ? 'account_email_missing'
      : authUser.emailVerified !== true ? 'verified_email_required'
        : '';
  if (reason) {
    await pauseIneligibleRecipient(uid, reason);
    throw httpError(reason, reason === 'verified_email_required' ? 403 : 409);
  }
  if (await isEmailRecipientSuppressed(authUser.email)) {
    await pauseIneligibleRecipient(uid, 'provider_suppressed');
    throw httpError('retention_recipient_suppressed', 409);
  }
  return authUser;
}

async function settleProviderSendFailure({
  uid,
  challengeId,
  key,
  failureCode,
  ambiguous,
  retryable = false,
  pauseReason = '',
}) {
  const now = new Date();
  let outcome = { applied: false, state: 'unknown' };
  await db().runTransaction(async (tx) => {
    const deliveryRef = DELIVERY_DOC(key);
    const queueRef = QUEUE_DOC(uid);
    const userRef = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    if (deletionSnapshot.exists) {
      outcome = { applied: false, state: 'deletion_pending' };
      return;
    }
    const deliverySnapshot = await tx.get(deliveryRef);
    const queueSnapshot = await tx.get(queueRef);
    const userSnapshot = await tx.get(userRef);
    const delivery = deliverySnapshot.exists ? deliverySnapshot.data() : null;
    const queue = queueSnapshot.exists ? queueSnapshot.data() : null;
    const user = userSnapshot.exists ? userSnapshot.data() : null;

    // A signed webhook may settle and advance this delivery while the send
    // Promise is still unresolved. Only the live sending lease can be changed
    // here; terminal provider evidence always wins.
    if (delivery?.state !== 'sending'
      || delivery.challengeId !== challengeId
      || delivery.uid !== uid) {
      outcome = { applied: false, state: delivery?.state || 'missing' };
      return;
    }

    const state = ambiguous ? 'uncertain' : 'failed';
    const exhausted = retryable && Number(delivery.attemptCount || 0) >= RETENTION_PROVIDER_MAX_ATTEMPTS;
    const shouldPause = ambiguous || !!pauseReason || exhausted;
    const retryAfterAt = retryable && !exhausted
      ? new Date(now.getTime() + RETENTION_PROVIDER_RETRY_MS)
      : null;
    tx.set(deliveryRef, {
      state,
      failureCode,
      leaseUntil: null,
      retryable: retryable && !exhausted,
      retryAfterAt,
      ...(retryAfterAt ? {} : { unsubscribeToken: null }),
      updatedAt: now,
    }, { merge: true });
    recordExternalRefInTransaction(tx, uid, {
      path: deliveryRef.path,
      kind: 'retention_delivery',
    });
    if (shouldPause) {
      const effectivePauseReason = ambiguous
        ? 'delivery_uncertain'
        : exhausted ? 'provider_retry_exhausted' : pauseReason;
      if (queue?.challengeId === challengeId
        && queue.state === STATUS_ACTIVE
        && queue.nextStep === delivery.step) {
        tx.set(queueRef, { state: 'paused', pauseReason: effectivePauseReason, nextSendAt: null, updatedAt: now }, { merge: true });
        recordExternalRefInTransaction(tx, uid, {
          path: queueRef.path,
          kind: 'retention_queue',
        });
      }
      if (user?.challengeId === challengeId && user.state === STATUS_ACTIVE) {
        tx.set(userRef, { state: 'paused', stopReason: effectivePauseReason, nextSendAt: null, updatedAt: now }, { merge: true });
      }
    } else if (retryAfterAt
      && queue?.challengeId === challengeId
      && queue.state === STATUS_ACTIVE
      && queue.nextStep === delivery.step) {
      tx.set(queueRef, { nextSendAt: retryAfterAt, updatedAt: now }, { merge: true });
      recordExternalRefInTransaction(tx, uid, {
        path: queueRef.path,
        kind: 'retention_queue',
      });
      if (user?.challengeId === challengeId && user.state === STATUS_ACTIVE) {
        tx.set(userRef, { nextSendAt: retryAfterAt, updatedAt: now }, { merge: true });
      }
    }
    outcome = { applied: true, state, paused: shouldPause };
  });
  return outcome;
}

async function assertStableProviderPayload({ uid, challengeId, key, payload }) {
  const payloadHash = sha256(JSON.stringify(payload));
  const now = new Date();
  let mismatch = false;
  let cancelledState = '';
  await db().runTransaction(async (tx) => {
    const deliveryRef = DELIVERY_DOC(key);
    const queueRef = QUEUE_DOC(uid);
    const userRef = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    if (deletionSnapshot.exists) {
      cancelledState = 'deletion_pending';
      return;
    }
    const deliverySnapshot = await tx.get(deliveryRef);
    const queueSnapshot = await tx.get(queueRef);
    const userSnapshot = await tx.get(userRef);
    const delivery = deliverySnapshot.exists ? deliverySnapshot.data() : null;
    const queue = queueSnapshot.exists ? queueSnapshot.data() : null;
    const user = userSnapshot.exists ? userSnapshot.data() : null;
    if (!delivery || delivery.challengeId !== challengeId || delivery.uid !== uid) {
      throw httpError('retention_delivery_mapping_invalid', 503);
    }
    const suppressionSnapshot = delivery.recipientHash
      ? await tx.get(SUPPRESSION_DOC(delivery.recipientHash))
      : null;
    const recipientSuppressed = Boolean(
      delivery.recipientHash
      && (user?.providerSuppressions?.[delivery.recipientHash]
        || suppressionSnapshot?.exists),
    );
    const stillAuthorized = delivery.state === 'sending'
      && queue?.state === STATUS_ACTIVE
      && queue.challengeId === challengeId
      && queue.nextStep === delivery.step
      && user?.state === STATUS_ACTIVE
      && user.challengeId === challengeId
      && !recipientSuppressed;
    if (!stillAuthorized) {
      cancelledState = recipientSuppressed ? 'suppressed' : delivery.state || user?.state || 'cancelled';
      if (delivery.state === 'sending') {
        tx.set(deliveryRef, {
          state: 'failed',
          failureCode: recipientSuppressed ? 'recipient_suppressed' : 'challenge_not_active',
          leaseUntil: null,
          retryable: false,
          retryAfterAt: null,
          unsubscribeToken: null,
          updatedAt: now,
        }, { merge: true });
        recordExternalRefInTransaction(tx, uid, {
          path: deliveryRef.path,
          kind: 'retention_delivery',
        });
      } else if (delivery.unsubscribeToken) {
        tx.set(deliveryRef, { unsubscribeToken: null, updatedAt: now }, { merge: true });
        recordExternalRefInTransaction(tx, uid, {
          path: deliveryRef.path,
          kind: 'retention_delivery',
        });
      }
      if (recipientSuppressed && queue?.challengeId === challengeId) {
        tx.set(queueRef, {
          state: 'paused', pauseReason: 'provider_suppressed', nextSendAt: null, updatedAt: now,
        }, { merge: true });
        recordExternalRefInTransaction(tx, uid, {
          path: queueRef.path,
          kind: 'retention_queue',
        });
      }
      if (recipientSuppressed && user?.challengeId === challengeId) {
        tx.set(userRef, {
          state: 'paused', stopReason: 'provider_suppressed', nextSendAt: null, updatedAt: now,
        }, { merge: true });
      }
      return;
    }
    if (!delivery.providerPayloadHash) {
      tx.set(deliveryRef, { providerPayloadHash: payloadHash, updatedAt: now }, { merge: true });
      recordExternalRefInTransaction(tx, uid, {
        path: deliveryRef.path,
        kind: 'retention_delivery',
      });
      return;
    }
    if (delivery.providerPayloadHash === payloadHash) return;
    mismatch = true;
    tx.set(deliveryRef, {
      state: 'failed',
      failureCode: 'provider_payload_changed',
      leaseUntil: null,
      retryable: false,
      retryAfterAt: null,
      unsubscribeToken: null,
      updatedAt: now,
    }, { merge: true });
    recordExternalRefInTransaction(tx, uid, {
      path: deliveryRef.path,
      kind: 'retention_delivery',
    });
    if (queue?.challengeId === challengeId) {
      tx.set(queueRef, {
        state: 'paused', pauseReason: 'provider_payload_changed', nextSendAt: null, updatedAt: now,
      }, { merge: true });
      recordExternalRefInTransaction(tx, uid, {
        path: queueRef.path,
        kind: 'retention_queue',
      });
    }
    if (user?.challengeId === challengeId) {
      tx.set(userRef, {
        state: 'paused', stopReason: 'provider_payload_changed', nextSendAt: null, updatedAt: now,
      }, { merge: true });
    }
  });
  if (mismatch) {
    const error = httpError('retention_provider_payload_changed', 409);
    error.deliveryState = 'paused';
    throw error;
  }
  if (cancelledState) {
    const error = httpError('retention_send_cancelled', 409);
    error.deliveryState = cancelledState === 'suppressed' ? 'suppressed' : 'stopped';
    throw error;
  }
  return payloadHash;
}

async function assertCurrentDeliveryRecipient({ uid, challengeId, key, expectedRecipientHash }) {
  const [deletionSnapshot, authOutcome] = await Promise.all([
    privacyDeletionJobDoc(uid).get(),
    adminAuth().getUser(uid)
      .then((user) => ({ user, error: null }))
      .catch((error) => ({ user: null, error })),
  ]);
  if (authOutcome.error && !['auth/user-not-found', 'auth/user-disabled'].includes(authOutcome.error?.code)) {
    // Transient Auth failures are not evidence that the address is safe. Leave
    // the leased delivery unsent so the reconciler can retry after the lease.
    throw authOutcome.error;
  }
  const authUser = authOutcome.user;
  const reason = deletionSnapshot.exists ? 'account_deletion_pending'
    : authOutcome.error?.code === 'auth/user-not-found' ? 'account_deleted'
      : authOutcome.error?.code === 'auth/user-disabled' || authUser?.disabled ? 'account_disabled'
        : !authUser?.email ? 'account_email_missing'
          : authUser.emailVerified !== true ? 'verified_email_required'
            : recipientHash(authUser.email) !== expectedRecipientHash ? 'auth_email_changed'
              : '';
  if (!reason) return authUser;

  const settled = await settleProviderSendFailure({
    uid,
    challengeId,
    key,
    failureCode: reason,
    ambiguous: false,
    pauseReason: reason,
  });
  const error = httpError('retention_recipient_no_longer_eligible', 409);
  error.deliveryState = settled.state === 'deletion_pending' ? 'stopped' : 'paused';
  error.failureCode = reason;
  throw error;
}

export async function deliverRetentionStep(uid, expectedStep) {
  const configuration = requireRetentionEmailReady();
  const authUser = await eligibleDeliveryRecipient(uid);
  const currentRecipientHash = recipientHash(authUser.email);
  const claim = await claimDelivery(uid, expectedStep, currentRecipientHash);
  if (claim.state !== 'claimed') return claim;
  const { queue, key } = claim;
  const unsubscribeToken = claim.unsubscribeToken;
  await persistUnsubscribeToken(uid, queue.challengeId, unsubscribeToken);
  const email = renderRetentionEmail({ step: expectedStep, targetLanguage: queue.targetLanguage, unsubscribeToken });
  const providerPayload = {
    from: configuration.sender,
    to: authUser.email,
    replyTo: HABLAYA_SUPPORT_EMAIL,
    subject: email.subject,
    html: email.html,
    text: email.text,
    headers: {
      'List-Unsubscribe': `<${email.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    tags: [
      { name: 'campaign', value: 'speaking-challenge-7d' },
      { name: 'step', value: String(expectedStep) },
      { name: 'delivery_key', value: key },
    ],
  };
  await assertStableProviderPayload({
    uid,
    challengeId: queue.challengeId,
    key,
    payload: providerPayload,
  });
  // Auth is mutable independently of the Firestore delivery lease. Re-read it
  // after payload stabilization so an email change, disable, verification
  // rollback, deletion, or account deletion cannot send to the stale address.
  await assertCurrentDeliveryRecipient({
    uid,
    challengeId: queue.challengeId,
    key,
    expectedRecipientHash: currentRecipientHash,
  });
  // Global bounce/complaint state can arrive after the initial Auth check and
  // payload lease. Re-read the shared hash-only fence as the final operation
  // before the provider call so no email program can race a suppression.
  if (await isEmailRecipientSuppressed(authUser.email)) {
    await settleProviderSendFailure({
      uid,
      challengeId: queue.challengeId,
      key,
      failureCode: 'recipient_suppressed',
      ambiguous: false,
      pauseReason: 'provider_suppressed',
    });
    const suppressed = httpError('retention_recipient_suppressed', 409);
    suppressed.deliveryState = 'suppressed';
    throw suppressed;
  }
  // The Auth and suppression checks above perform external reads. Re-run the
  // complete Firestore authorization transaction after those awaits and as the
  // final operation before Resend so a concurrent stop, unsubscribe, deletion,
  // queue replacement, or suppression cannot use the existing send lease.
  await assertStableProviderPayload({
    uid,
    challengeId: queue.challengeId,
    key,
    payload: providerPayload,
  });
  let response;
  try {
    response = await resendClient().emails.send(providerPayload, {
      idempotencyKey: claim.providerIdempotencyKey,
    });
  } catch (error) {
    // A transport interruption has an unknown provider outcome. Keep this
    // permanently non-retryable until an operator reconciles it, which
    // favors one missed reminder over a duplicate after Resend's 24h window.
    const settled = await settleProviderSendFailure({
      uid,
      challengeId: queue.challengeId,
      key,
      failureCode: String(error?.name || 'provider_transport_error').slice(0, 80),
      ambiguous: true,
    });
    if (settled.state === 'uncertain') error.deliveryState = 'paused';
    else if (!settled.applied && ['delivered', 'failed', 'suppressed'].includes(settled.state)) {
      error.deliveryState = settled.state;
    }
    throw error;
  }
  if (response?.error || !response?.data?.id) {
    // Resend 6.x resolves transport failures as application_error with a null
    // statusCode instead of rejecting the Promise. That outcome is ambiguous:
    // the provider may have accepted the idempotent request before the client
    // lost its response, so it must receive the same non-retryable treatment as
    // a thrown transport error. An explicit HTTP status is a definitive reject.
    const providerStatus = Number(response?.error?.statusCode);
    const ambiguous = !Number.isFinite(providerStatus) || providerStatus <= 0;
    const retryable = !ambiguous && (providerStatus === 429 || providerStatus >= 500);
    const settled = await settleProviderSendFailure({
      uid,
      challengeId: queue.challengeId,
      key,
      failureCode: String(response?.error?.name || 'provider_response_invalid').slice(0, 80),
      ambiguous,
      retryable,
      pauseReason: !ambiguous && !retryable ? 'provider_rejected' : '',
    });
    const providerError = httpError('retention_provider_error', 502);
    if (settled.state === 'uncertain' || settled.paused) providerError.deliveryState = 'paused';
    else if (retryable && settled.applied) providerError.deliveryState = 'backoff';
    else if (!settled.applied && ['delivered', 'failed', 'suppressed'].includes(settled.state)) {
      providerError.deliveryState = settled.state;
    }
    throw providerError;
  }

  const providerId = response.data.id;
  const nextStep = expectedStep + 1;
  const nextDefinition = RETENTION_STEPS[nextStep];
  const nextSendAt = nextDefinition
    ? new Date(new Date(queue.startedAt?.toDate?.() || queue.startedAt || Date.now()).getTime() + nextDefinition.day * 86400000)
    : null;
  const now = new Date();
  let advanced = false;
  let settlementBlocked = '';
  await db().runTransaction(async (tx) => {
    const queueRef = QUEUE_DOC(uid);
    const userRef = USER_DOC(uid);
    const deliveryRef = DELIVERY_DOC(key);
    const providerRef = PROVIDER_DOC(providerId);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const liveQueueSnapshot = await tx.get(queueRef);
    const liveUserSnapshot = await tx.get(userRef);
    const liveDeliverySnapshot = await tx.get(deliveryRef);
    if (deletionSnapshot.exists) {
      settlementBlocked = 'account_deletion_pending';
      return;
    }
    const liveQueue = liveQueueSnapshot.exists ? liveQueueSnapshot.data() : null;
    const liveUser = liveUserSnapshot.exists ? liveUserSnapshot.data() : null;
    const liveDelivery = liveDeliverySnapshot.exists ? liveDeliverySnapshot.data() : null;
    if (!liveDelivery
      || liveDelivery.uid !== uid
      || liveDelivery.challengeId !== queue.challengeId
      || liveDelivery.step !== expectedStep) {
      settlementBlocked = 'delivery_mapping_invalid';
      return;
    }
    const stillActive = liveQueue?.state === STATUS_ACTIVE
      && liveQueue.challengeId === queue.challengeId
      && liveQueue.nextStep === expectedStep
      && liveUser?.state === STATUS_ACTIVE
      && liveUser.challengeId === queue.challengeId;

    if (!['delivered', 'failed', 'suppressed'].includes(liveDelivery?.state)) {
      tx.set(deliveryRef, {
        state: 'sent',
        providerId,
        sentAt: now,
        leaseUntil: null,
        failureCode: null,
        retryable: false,
        retryAfterAt: null,
        unsubscribeToken: null,
        updatedAt: now,
      }, { merge: true });
    }
    tx.set(providerRef, { deliveryKey: key, uid, createdAt: now }, { merge: false });
    recordExternalRefInTransaction(tx, uid, {
      path: deliveryRef.path,
      kind: 'retention_delivery',
    });
    recordExternalRefInTransaction(tx, uid, {
      path: providerRef.path,
      kind: 'retention_provider_delivery',
    });
    if (stillActive) {
      advanced = true;
      if (nextDefinition) {
        tx.set(queueRef, { nextStep, nextSendAt, updatedAt: now }, { merge: true });
        tx.set(userRef, { nextStep, nextSendAt, updatedAt: now }, { merge: true });
        recordExternalRefInTransaction(tx, uid, {
          path: queueRef.path,
          kind: 'retention_queue',
        });
      } else {
        tx.delete(queueRef);
        tx.set(userRef, { state: 'completed', completedAt: now, nextStep: RETENTION_STEPS.length, nextSendAt: null, updatedAt: now }, { merge: true });
      }
    }
  });
  if (settlementBlocked === 'delivery_mapping_invalid') {
    const error = httpError('retention_delivery_mapping_invalid', 503);
    error.deliveryState = 'uncertain';
    throw error;
  }
  return {
    state: 'sent',
    step: expectedStep,
    providerId,
    advanced,
    ...(settlementBlocked ? { ignored: true, reason: settlementBlocked } : {}),
  };
}

export async function dispatchDueRetention({ limit = RETENTION_DAILY_CAP } = {}) {
  const configuration = retentionEmailConfiguration();
  if (!configuration.requested) return { enabled: false, attempted: 0, sent: 0, skipped: 0, failed: 0 };
  requireRetentionEmailReady();
  const expiredTokens = await db().collection('retentionUnsubscribeTokens')
    .where('expiresAt', '<=', new Date())
    .limit(100)
    .get();
  await Promise.all((expiredTokens.docs || []).map((row) => TOKEN_DOC(row.id).delete()));
  const cappedLimit = Math.min(RETENTION_DAILY_CAP, Math.max(1, Number(limit) || RETENTION_DAILY_CAP));
  const due = await db().collection('retentionEmailQueue')
    .where('state', '==', STATUS_ACTIVE)
    .where('nextSendAt', '<=', new Date())
    .orderBy('nextSendAt', 'asc')
    .limit(cappedLimit)
    .get();
  const summary = { enabled: true, attempted: due.size, sent: 0, skipped: 0, failed: 0 };
  const pushEnabled = pushDispatchEnabled();
  for (const row of due.docs) {
    try {
      const result = await deliverRetentionStep(row.id, row.data().nextStep);
      if (result.state === 'sent') {
        summary.sent += 1;
        // Mobile mirror of the just-confirmed email, behind PUSH_DISPATCH_ENABLED.
        const definition = RETENTION_STEPS[result.step];
        if (pushEnabled && definition) {
          dispatchRetentionStepPush(row.id, {
            subject: definition.subject(LANGUAGES[row.data().targetLanguage]?.english || 'language'),
            body: definition.body,
            deepLink: '/app.html#today',
          }).catch(() => {});
        }
      } else {
        summary.skipped += 1;
      }
    } catch {
      summary.failed += 1;
    }
  }
  return summary;
}

const RESEND_RETENTION_EVENT_TYPES = new Set([
  'email.delivered',
  'email.bounced',
  'email.complained',
  'email.suppressed',
  'email.failed',
]);
const RESEND_STOP_EVENT_TYPES = new Set([
  'email.bounced',
  'email.complained',
  'email.suppressed',
]);

function dateMillis(value) {
  const raw = value?.toMillis?.() ?? new Date(value || 0).getTime();
  return Number.isFinite(raw) ? raw : 0;
}

function eventPrecedence(type) {
  if (['email.bounced', 'email.complained', 'email.suppressed'].includes(type)) return 3;
  if (type === 'email.failed') return 2;
  if (type === 'email.delivered') return 1;
  return 0;
}

function taggedDeliveryKey(event) {
  const value = String(event?.data?.tags?.delivery_key || '').trim();
  return /^[A-Za-z0-9_-]{24}_[0-5]$/.test(value) ? value : '';
}

export async function applyResendWebhook(event, { eventId = '' } = {}) {
  const type = String(event?.type || '');
  const providerId = String(event?.data?.email_id || '');
  if (!providerId || !RESEND_RETENTION_EVENT_TYPES.has(type)) {
    return { ignored: true };
  }
  const providerSnapshot = await PROVIDER_DOC(providerId).get();
  let mappingFromTags = false;
  let mapping = providerSnapshot.exists ? providerSnapshot.data() : null;
  if (!providerSnapshot.exists) {
    if (event?.data?.tags?.campaign === 'speaking-challenge-7d') {
      const candidateKey = taggedDeliveryKey(event);
      if (!candidateKey) throw httpError('retention_provider_mapping_pending', 503);
      const candidateSnapshot = await DELIVERY_DOC(candidateKey).get();
      const candidate = candidateSnapshot.exists ? candidateSnapshot.data() : null;
      if (!candidate?.uid || deliveryKey(candidate.challengeId, candidate.step) !== candidateKey) {
        throw httpError('retention_provider_mapping_pending', 503);
      }
      mapping = { deliveryKey: candidateKey, uid: candidate.uid };
      mappingFromTags = true;
    } else {
      return { ignored: true };
    }
  }
  const { deliveryKey: key, uid } = mapping || {};
  if (!key || !uid) throw httpError('retention_provider_mapping_invalid', 503);
  const eventAtMillis = dateMillis(event?.created_at);
  if (!eventAtMillis) throw httpError('invalid_provider_event_time', 400);
  const eventAt = new Date(eventAtMillis);
  const normalizedEventId = String(eventId || '').trim().slice(0, 200);
  const now = new Date();
  const nextState = type === 'email.delivered' ? 'delivered'
    : type === 'email.failed' ? 'failed'
      : 'suppressed';
  let outcome = { ignored: false, state: nextState };
  await db().runTransaction(async (tx) => {
    const deliveryRef = DELIVERY_DOC(key);
    const userRef = USER_DOC(uid);
    const queueRef = QUEUE_DOC(uid);
    const providerRef = PROVIDER_DOC(providerId);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const liveProviderSnapshot = await tx.get(providerRef);
    const deliverySnapshot = await tx.get(deliveryRef);
    const userSnapshot = await tx.get(userRef);
    const queueSnapshot = await tx.get(queueRef);
    if (deletionSnapshot.exists) {
      outcome = { ignored: true, reason: 'account_deletion_pending' };
      return;
    }
    if (!deliverySnapshot.exists) throw httpError('retention_delivery_mapping_pending', 503);

    const delivery = deliverySnapshot.data();
    if (delivery.uid !== uid || !delivery.challengeId) throw httpError('retention_delivery_mapping_invalid', 503);
    if (liveProviderSnapshot.exists) {
      const liveMapping = liveProviderSnapshot.data() || {};
      if (liveMapping.deliveryKey !== key || liveMapping.uid !== uid) {
        throw httpError('retention_provider_mapping_invalid', 503);
      }
    }
    if (normalizedEventId && delivery.providerEventId === normalizedEventId) {
      outcome = { ignored: false, duplicate: true, state: delivery.state || nextState };
      return;
    }
    const previousEventAt = dateMillis(delivery.providerEventAt);
    const staleByTime = previousEventAt > eventAtMillis;
    const previousPrecedence = eventPrecedence(delivery.providerEvent);
    const nextPrecedence = eventPrecedence(type);
    // Recipient suppression is irrevocable for this challenge. Generic
    // provider failure is operational, so a newer delivered event may correct
    // it; delivery/failure ordering otherwise follows the provider timestamp.
    const lowerPrecedence = previousPrecedence === 3 && nextPrecedence < 3;
    const staleAtSameTime = previousEventAt === eventAtMillis
      && previousPrecedence >= nextPrecedence;
    if (staleByTime || lowerPrecedence || staleAtSameTime) {
      outcome = { ignored: false, stale: true, state: delivery.state || nextState };
      return;
    }

    if (!liveProviderSnapshot.exists && mappingFromTags) {
      tx.set(providerRef, { deliveryKey: key, uid, createdAt: now }, { merge: false });
    }

    tx.set(deliveryRef, {
      state: nextState,
      leaseUntil: null,
      retryable: false,
      retryAfterAt: null,
      unsubscribeToken: null,
      providerEvent: type,
      providerEventAt: eventAt,
      providerEventReceivedAt: now,
      ...(normalizedEventId ? { providerEventId: normalizedEventId } : {}),
      updatedAt: now,
    }, { merge: true });
    recordExternalRefInTransaction(tx, uid, {
      path: deliveryRef.path,
      kind: 'retention_delivery',
    });
    recordExternalRefInTransaction(tx, uid, {
      path: providerRef.path,
      kind: 'retention_provider_delivery',
    });

    if (RESEND_STOP_EVENT_TYPES.has(type)) {
      const user = userSnapshot.exists ? userSnapshot.data() : null;
      const queue = queueSnapshot.exists ? queueSnapshot.data() : null;
      const suppressedRecipientHash = String(delivery.recipientHash || '').trim();
      const providerSuppressions = suppressedRecipientHash
        ? {
            ...(user?.providerSuppressions || {}),
            [suppressedRecipientHash]: { reason: type, at: now },
          }
        : user?.providerSuppressions;
      const sameChallenge = user?.challengeId === delivery.challengeId;
      const sameRecipient = suppressedRecipientHash
        && user?.recipientHash === suppressedRecipientHash;
      const shouldStopCurrent = (sameRecipient || (!suppressedRecipientHash && sameChallenge))
        && ['active', 'paused', 'completed'].includes(user?.state);
      if (userSnapshot.exists && (suppressedRecipientHash || shouldStopCurrent)) {
        tx.set(userRef, {
          ...(providerSuppressions ? { providerSuppressions } : {}),
          ...(shouldStopCurrent ? {
            state: 'suppressed',
            stopReason: type,
            suppressedAt: now,
            nextSendAt: null,
          } : {}),
          updatedAt: now,
        }, { merge: true });
      }
      if ((suppressedRecipientHash && queue?.recipientHash === suppressedRecipientHash)
        || (!suppressedRecipientHash && queue?.challengeId === delivery.challengeId)) {
        tx.delete(queueRef);
      }
      return;
    }

    const user = userSnapshot.exists ? userSnapshot.data() : null;
    const queue = queueSnapshot.exists ? queueSnapshot.data() : null;
    const activeDelivery = user?.state === STATUS_ACTIVE && queue?.state === STATUS_ACTIVE;
    const recoverableProviderReasons = new Set([
      'delivery_uncertain',
      'provider_rejected',
      'provider_retry_exhausted',
    ]);
    const recoverableDelivery = user?.state === 'paused'
      && queue?.state === 'paused'
      && user.stopReason === queue.pauseReason
      && recoverableProviderReasons.has(user.stopReason);
    const matchesCurrentStep = user?.challengeId === delivery.challengeId
      && queue?.challengeId === delivery.challengeId
      && queue.nextStep === delivery.step;

    // A definitive generic failure ends this reminder but not the challenge.
    // Advancing avoids replaying the same Resend idempotency key as though it
    // created a second email; the next scheduled reminder remains eligible.
    if (['email.delivered', 'email.failed'].includes(type)
      && matchesCurrentStep
      && (activeDelivery || recoverableDelivery)) {
      const nextStep = delivery.step + 1;
      const nextDefinition = RETENTION_STEPS[nextStep];
      if (nextDefinition) {
        const startedAt = dateMillis(queue.startedAt || user.startedAt) || now.getTime();
        const nextSendAt = new Date(startedAt + nextDefinition.day * 86400000);
        tx.set(queueRef, {
          state: STATUS_ACTIVE,
          pauseReason: null,
          nextStep,
          nextSendAt,
          updatedAt: now,
        }, { merge: true });
        recordExternalRefInTransaction(tx, uid, {
          path: queueRef.path,
          kind: 'retention_queue',
        });
        tx.set(userRef, {
          state: STATUS_ACTIVE,
          stopReason: null,
          nextStep,
          nextSendAt,
          updatedAt: now,
        }, { merge: true });
      } else {
        tx.delete(queueRef);
        tx.set(userRef, {
          state: 'completed',
          stopReason: null,
          completedAt: now,
          nextStep: RETENTION_STEPS.length,
          nextSendAt: null,
          updatedAt: now,
        }, { merge: true });
      }
    }
  });
  return outcome;
}
