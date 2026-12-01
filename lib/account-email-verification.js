import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { Resend } from 'resend';

import { adminAuth, db } from './firebase-admin.js';
import {
  emailRecipientHash,
  isEmailRecipientSuppressed,
} from './email-suppression.js';
import {
  privacyDeletionJobDoc,
  recordExternalRefInTransaction,
} from './external-refs.js';
import { consume } from './ratelimit.js';
import { consumeIPSafe } from './ratelimit-ip.js';
import { emailVerificationConfiguration } from './email-verification-config.js';
import { HABLAYA_SUPPORT_EMAIL } from './email-program-config.js';

const USER_DAILY_LIMIT = 5;
const IP_DAILY_LIMIT = 20;
export const EMAIL_VERIFICATION_WRAPPER_TTL_MS = 60 * 60 * 1000;
const MAX_FIREBASE_ACTION_URL_LENGTH = 4096;
const OPAQUE_TOKEN_BYTES = 32;
const OPAQUE_TOKEN_LENGTH = 43;
const OPAQUE_TOKEN_MAC_LENGTH = 22;
const TOKEN_PURPOSE = 'account_email_verification';
const TOKEN_COLLECTION = 'accountEmailVerificationTokens';
const FIREBASE_ACTION_HOSTS = new Set([
  'hablaya-79760.firebaseapp.com',
  'hablaya.cloud',
  'www.hablaya.cloud',
]);

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function verificationContinueUrl(siteOrigin) {
  const url = new URL('/index.html', siteOrigin);
  url.searchParams.set('emailVerified', '1');
  url.searchParams.set('stay', '1');
  url.hash = 'signin';
  return url.toString();
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function safeFirebaseVerificationUrl(value) {
  const raw = String(value || '');
  if (!raw || raw.length > MAX_FIREBASE_ACTION_URL_LENGTH) return '';
  try {
    const url = new URL(raw);
    if (
      url.protocol !== 'https:'
      || url.username
      || url.password
      || (url.port && url.port !== '443')
      || !FIREBASE_ACTION_HOSTS.has(url.hostname.toLowerCase())
      || url.pathname !== '/__/auth/action'
      || url.searchParams.get('mode') !== 'verifyEmail'
      || !url.searchParams.get('oobCode')
      || url.hash
    ) return '';
    return url.toString();
  } catch {
    return '';
  }
}

function wrapperTokenHash(token, secret) {
  return createHmac('sha256', secret)
    .update(`account-email-verification:${token}`, 'utf8')
    .digest('hex');
}

function wrapperTokenMac(opaque, secret) {
  return createHmac('sha256', secret)
    .update(`account-email-verification:wrapper:${opaque}`, 'utf8')
    .digest('base64url')
    .slice(0, OPAQUE_TOKEN_MAC_LENGTH);
}

function tokenDocument(tokenHash) {
  return db().doc(`${TOKEN_COLLECTION}/${tokenHash}`);
}

function suppressionDocument(recipientHash) {
  return db().doc(`emailRecipientSuppressions/${recipientHash}`);
}

function dateMillis(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value?.toDate === 'function') return value.toDate().getTime();
  return Number(value || 0);
}

function normalizedOpaqueToken(token, configuration) {
  const normalized = String(token || '');
  const parts = normalized.split('.');
  if (parts.length !== 2
    || parts[0].length !== OPAQUE_TOKEN_LENGTH
    || parts[1].length !== OPAQUE_TOKEN_MAC_LENGTH
    || !/^[A-Za-z0-9_-]{43}$/.test(parts[0])
    || !/^[A-Za-z0-9_-]{22}$/.test(parts[1])) {
    throw httpError('invalid_verification_token', 400);
  }
  const expected = Buffer.from(wrapperTokenMac(parts[0], configuration.tokenSecret), 'ascii');
  const actual = Buffer.from(parts[1], 'ascii');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw httpError('invalid_verification_token', 400);
  }
  return normalized;
}

function validatedTokenRecord(data, tokenHash, now) {
  const expiresAt = dateMillis(data?.expiresAt);
  const createdAt = dateMillis(data?.createdAt);
  if (
    data?.purpose !== TOKEN_PURPOSE
    || data?.tokenHash !== tokenHash
    || data?.state !== 'pending'
    || !data?.uid
    || !/^[a-f0-9]{64}$/.test(String(data?.recipientHash || ''))
    || !Number.isFinite(createdAt)
    || !Number.isFinite(expiresAt)
    || createdAt <= 0
    || expiresAt <= createdAt
    || expiresAt - createdAt > EMAIL_VERIFICATION_WRAPPER_TTL_MS + 1_000
    || createdAt > Number(now) + 60_000
  ) throw httpError('invalid_verification_token', 400);
  if (expiresAt <= Number(now)) throw httpError('verification_token_expired', 410);
  const firebaseUrl = safeFirebaseVerificationUrl(data.actionUrl);
  if (!firebaseUrl) throw httpError('unsafe_verification_link', 400);
  return {
    firebaseUrl,
    expiresAt,
    uid: String(data.uid),
    recipientHash: String(data.recipientHash),
  };
}

export async function createEmailVerificationWrapperToken(
  firebaseLink,
  configuration,
  { uid, recipientHash, now = Date.now() } = {},
) {
  const safeLink = safeFirebaseVerificationUrl(firebaseLink);
  if (!safeLink) throw httpError('unsafe_verification_link', 502);
  if (!uid) throw httpError('invalid_verification_owner', 500);
  if (!/^[a-f0-9]{64}$/.test(String(recipientHash || ''))) {
    throw httpError('invalid_verification_recipient', 500);
  }
  const opaque = randomBytes(OPAQUE_TOKEN_BYTES).toString('base64url');
  const token = `${opaque}.${wrapperTokenMac(opaque, configuration.tokenSecret)}`;
  const tokenHash = wrapperTokenHash(token, configuration.tokenSecret);
  const tokenRef = tokenDocument(tokenHash);
  const deletionRef = privacyDeletionJobDoc(uid);
  const suppressionRef = suppressionDocument(recipientHash);
  const expiresAt = Number(now) + EMAIL_VERIFICATION_WRAPPER_TTL_MS;
  const createdAt = new Date(Number(now));
  try {
    await db().runTransaction(async (tx) => {
      const snapshot = await tx.get(tokenRef);
      const deletionSnapshot = await tx.get(deletionRef);
      const suppressionSnapshot = await tx.get(suppressionRef);
      if (snapshot.exists) throw httpError('verification_token_collision', 500);
      if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
      if (suppressionSnapshot.exists) throw httpError('email_delivery_suppressed', 409);
      tx.set(tokenRef, {
        uid: String(uid),
        recipientHash: String(recipientHash),
        purpose: TOKEN_PURPOSE,
        tokenHash,
        actionUrl: safeLink,
        state: 'pending',
        createdAt,
        expiresAt: new Date(expiresAt),
        updatedAt: createdAt,
      }, { merge: false });
      recordExternalRefInTransaction(tx, uid, {
        path: tokenRef.path,
        kind: 'account_email_verification_token',
      });
    });
  } catch (error) {
    if (error?.status) throw error;
    throw httpError('verification_token_unavailable', 503);
  }
  return token;
}

async function cancelEmailVerificationWrapperToken(token, configuration, reason) {
  const normalized = normalizedOpaqueToken(token, configuration);
  const tokenHash = wrapperTokenHash(normalized, configuration.tokenSecret);
  const tokenRef = tokenDocument(tokenHash);
  const cancelledAt = new Date();
  try {
    await db().runTransaction(async (tx) => {
      const snapshot = await tx.get(tokenRef);
      if (!snapshot.exists) return;
      const data = snapshot.data() || {};
      if (data.tokenHash !== tokenHash || data.state !== 'pending') return;
      tx.set(tokenRef, {
        state: 'cancelled',
        actionUrl: null,
        cancellationReason: String(reason || 'send_cancelled').slice(0, 80),
        cancelledAt,
        updatedAt: cancelledAt,
      }, { merge: true });
    });
  } catch (error) {
    console.error('[email-verification] token_cleanup_failed', error?.code || 'unknown');
    throw httpError('verification_token_unavailable', 503);
  }
}

export async function inspectEmailVerificationWrapperToken(token, configuration, now = Date.now()) {
  const normalized = normalizedOpaqueToken(token, configuration);
  const tokenHash = wrapperTokenHash(normalized, configuration.tokenSecret);
  let snapshot;
  try {
    snapshot = await tokenDocument(tokenHash).get();
  } catch (error) {
    throw httpError('verification_token_unavailable', 503);
  }
  if (!snapshot.exists) throw httpError('invalid_verification_token', 400);
  return validatedTokenRecord(snapshot.data() || {}, tokenHash, now);
}

async function revalidateVerificationOwner({ uid, recipientHash }) {
  let authRecord;
  let deletionSnapshot;
  try {
    [authRecord, deletionSnapshot] = await Promise.all([
      adminAuth().getUser(uid),
      privacyDeletionJobDoc(uid).get(),
    ]);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') throw httpError('invalid_verification_token', 400);
    throw httpError('verification_token_unavailable', 503);
  }
  if (deletionSnapshot.exists || authRecord?.disabled || !authRecord?.email) {
    throw httpError('invalid_verification_token', 400);
  }
  if (emailRecipientHash(authRecord.email) !== recipientHash) {
    throw httpError('invalid_verification_token', 400);
  }
  return { alreadyVerified: authRecord.emailVerified === true };
}

async function revalidateVerificationEmissionOwner(uid, recipientHash) {
  let authRecord;
  let deletionSnapshot;
  try {
    [authRecord, deletionSnapshot] = await Promise.all([
      adminAuth().getUser(uid),
      privacyDeletionJobDoc(uid).get(),
    ]);
  } catch (error) {
    console.error('[email-verification] pre_send_recheck_failed', error?.code || 'unknown');
    throw httpError('email_verification_unavailable', 503);
  }
  if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
  if (authRecord?.disabled) throw httpError('account_disabled', 403);
  if (authRecord?.emailVerified === true) return { alreadyVerified: true, record: authRecord };
  const email = String(authRecord?.email || '').trim().toLowerCase();
  if (!email || emailRecipientHash(email) !== recipientHash) {
    throw httpError('account_email_changed', 409);
  }
  if (await isEmailRecipientSuppressed(email)) throw httpError('email_delivery_suppressed', 409);
  return { alreadyVerified: false, record: authRecord };
}

export async function consumeEmailVerificationWrapperToken(token, configuration, now = Date.now()) {
  const normalized = normalizedOpaqueToken(token, configuration);
  const tokenHash = wrapperTokenHash(normalized, configuration.tokenSecret);
  const tokenRef = tokenDocument(tokenHash);
  let initialSnapshot;
  try {
    initialSnapshot = await tokenRef.get();
  } catch {
    throw httpError('verification_token_unavailable', 503);
  }
  if (!initialSnapshot.exists) throw httpError('invalid_verification_token', 400);
  const initialRecord = validatedTokenRecord(initialSnapshot.data() || {}, tokenHash, now);
  const initialOwner = await revalidateVerificationOwner(initialRecord);
  let result;
  try {
    await db().runTransaction(async (tx) => {
      const snapshot = await tx.get(tokenRef);
      if (!snapshot.exists) throw httpError('invalid_verification_token', 400);
      result = validatedTokenRecord(snapshot.data() || {}, tokenHash, now);
      const consumedAt = new Date(Number(now));
      tx.set(tokenRef, {
        state: 'consumed',
        consumedAt,
        updatedAt: consumedAt,
      }, { merge: true });
    });
  } catch (error) {
    if (error?.status) throw error;
    throw httpError('verification_token_unavailable', 503);
  }
  if (initialOwner.alreadyVerified) return { alreadyVerified: true };
  const finalOwner = await revalidateVerificationOwner(result);
  if (finalOwner.alreadyVerified) return { alreadyVerified: true };
  return { firebaseUrl: result.firebaseUrl, alreadyVerified: false };
}

export function emailVerificationWrapperUrl(token, configuration) {
  const url = new URL('/api/auth/confirm-email-verification', configuration.siteOrigin);
  url.searchParams.set('token', normalizedOpaqueToken(token, configuration));
  return url.toString();
}

export function renderAccountVerificationEmail({ displayName = '', link }) {
  const safeLink = escapeHtml(link);
  const safeSupportEmail = escapeHtml(HABLAYA_SUPPORT_EMAIL);
  const safeName = String(displayName || '').trim().slice(0, 80);
  const greeting = safeName ? `Hi ${safeName},` : 'Hi,';
  return {
    subject: 'Verify your HablaYa email',
    text: `${greeting}\n\nConfirm that this email belongs to your HablaYa account:\n${link}\n\nThis verifies your account only. It does not subscribe you to newsletters or marketing.\n\nIf you did not create a HablaYa account, you can ignore this message.\n\nSupport: ${HABLAYA_SUPPORT_EMAIL}`,
    html: `<!doctype html><html><body style="margin:0;background:#f6f8fb;color:#172033;font-family:Inter,Arial,sans-serif"><div style="max-width:560px;margin:0 auto;padding:32px 20px"><div style="background:#fff;border:1px solid #e7ebf2;border-radius:18px;padding:32px"><p style="margin:0 0 18px">${escapeHtml(greeting)}</p><h1 style="font-size:26px;line-height:1.2;margin:0 0 14px">Verify your HablaYa email</h1><p style="line-height:1.6;margin:0 0 24px">Confirm that this email belongs to your HablaYa account.</p><p style="margin:0 0 24px"><a href="${safeLink}" style="display:inline-block;background:#6d4aff;color:#fff;text-decoration:none;font-weight:700;padding:13px 20px;border-radius:10px">Verify my email</a></p><p style="font-size:14px;line-height:1.6;color:#5b6475;margin:0 0 12px">This verifies your account only. It does not subscribe you to newsletters or marketing.</p><p style="font-size:13px;line-height:1.5;color:#7b8495;margin:0 0 12px">If you did not create a HablaYa account, you can ignore this message.</p><p style="font-size:13px;line-height:1.5;color:#7b8495;margin:0">Support: <a href="mailto:${safeSupportEmail}" style="color:#5b4bdb">${safeSupportEmail}</a></p></div></div></body></html>`,
  };
}

function providerIdempotencyKey(uid, link) {
  const digest = createHash('sha256')
    .update(`${uid}\u0000${link}`, 'utf8')
    .digest('hex');
  return `auth-email-verification-${digest}`;
}

async function assertAccountDeletionNotPending(uid) {
  const snapshot = await privacyDeletionJobDoc(uid).get();
  if (snapshot.exists) throw httpError('account_deletion_pending', 409);
}

export async function requestAccountEmailVerification(uid, req) {
  const configuration = emailVerificationConfiguration();
  if (!configuration.ready) throw httpError('email_verification_unavailable', 503);

  let auth;
  let record;
  try {
    auth = adminAuth();
    record = await auth.getUser(uid);
  } catch (error) {
    console.error('[email-verification] auth_lookup_failed', error?.code || 'unknown');
    throw httpError('email_verification_unavailable', 503);
  }
  if (record?.disabled) throw httpError('account_disabled', 403);
  if (record?.emailVerified === true) return { ok: true, status: 'already_verified' };
  if (!record?.email) throw httpError('email_unavailable', 400);
  const requestedEmail = String(record.email).trim().toLowerCase();
  await assertAccountDeletionNotPending(uid);
  if (await isEmailRecipientSuppressed(record.email)) {
    throw httpError('email_delivery_suppressed', 409);
  }

  // Both guards persist only the account uid or a salted IP digest through the
  // existing rate-limit helpers. The raw email is never written to Firestore.
  await consumeIPSafe(req, {
    bucket: 'email_verification_request',
    limit: IP_DAILY_LIMIT,
    windowSec: 86400,
  });
  await consume({
    uid,
    bucket: 'email_verification_request',
    limit: USER_DAILY_LIMIT,
    period: 'day',
  });

  const verificationLinkOptions = {
    url: verificationContinueUrl(configuration.siteOrigin),
    handleCodeInApp: false,
  };
  let link;
  // Firebase Auth answers `auth/internal-error` / `auth/network-request-failed`
  // for transient backend faults, so one retry before failing the signup flow.
  // Diagnostics carry code + message only: the action link is a credential.
  for (let attempt = 0; ; attempt += 1) {
    try {
      link = await auth.generateEmailVerificationLink(record.email, verificationLinkOptions);
      break;
    } catch (error) {
      const code = error?.code || 'unknown';
      // The Firebase error message is not guaranteed to be credential-free (it
      // can embed the action URL), so URLs and query params are redacted before
      // they reach the log line.
      const detail = String(error?.message || '')
        .replace(/https?:\/\/\S+/gi, '[url]')
        .replace(/\b(oobCode|token|code|key)=[^\s&"']+/gi, '$1=[redacted]')
        .slice(0, 160);
      console.error('[email-verification] action_link_failed', { attempt, code, detail });
      const retryable = code === 'auth/internal-error' || code === 'auth/network-request-failed';
      if (attempt === 0 && retryable) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      throw httpError('verification_link_failed', 502);
    }
  }
  // Re-check every mutable authority after link generation so a deletion,
  // disable, email change, verification, or suppression that arrived during
  // the external Firebase call still fences the provider send.
  let latestRecord;
  try {
    latestRecord = await auth.getUser(uid);
  } catch (error) {
    console.error('[email-verification] auth_recheck_failed', error?.code || 'unknown');
    throw httpError('email_verification_unavailable', 503);
  }
  await assertAccountDeletionNotPending(uid);
  if (latestRecord?.disabled) throw httpError('account_disabled', 403);
  if (latestRecord?.emailVerified === true) return { ok: true, status: 'already_verified' };
  const latestEmail = String(latestRecord?.email || '').trim().toLowerCase();
  if (!latestEmail || latestEmail !== requestedEmail) throw httpError('account_email_changed', 409);
  if (await isEmailRecipientSuppressed(latestEmail)) {
    throw httpError('email_delivery_suppressed', 409);
  }
  const recipientHash = emailRecipientHash(latestEmail);
  const wrapperToken = await createEmailVerificationWrapperToken(link, configuration, {
    uid,
    recipientHash,
  });
  let sendRecord;
  try {
    const preSend = await revalidateVerificationEmissionOwner(uid, recipientHash);
    if (preSend.alreadyVerified) {
      await cancelEmailVerificationWrapperToken(wrapperToken, configuration, 'already_verified');
      return { ok: true, status: 'already_verified' };
    }
    sendRecord = preSend.record;
  } catch (error) {
    await cancelEmailVerificationWrapperToken(wrapperToken, configuration, 'pre_send_fence');
    throw error;
  }
  const wrappedLink = emailVerificationWrapperUrl(wrapperToken, configuration);
  const message = renderAccountVerificationEmail({
    displayName: sendRecord.displayName || latestRecord.displayName || record.displayName,
    link: wrappedLink,
  });
  let response;
  try {
    response = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: configuration.sender,
      to: sendRecord.email,
      replyTo: HABLAYA_SUPPORT_EMAIL,
      subject: message.subject,
      text: message.text,
      html: message.html,
      tags: [
        { name: 'category', value: 'authentication' },
        { name: 'action', value: 'verify_email' },
      ],
    }, {
      // The key is bound to the exact Firebase action link, so provider retries
      // can never reuse it with a changed recipient or payload.
      idempotencyKey: providerIdempotencyKey(uid, wrappedLink),
    });
  } catch (error) {
    await cancelEmailVerificationWrapperToken(wrapperToken, configuration, 'provider_failure');
    console.error('[email-verification] resend_failed', error?.statusCode || error?.status || 'unknown');
    throw httpError('verification_delivery_failed', 502);
  }

  if (response?.error || !response?.data?.id) {
    await cancelEmailVerificationWrapperToken(wrapperToken, configuration, 'provider_rejected');
    const providerStatus = Number(response?.error?.statusCode || response?.error?.status || 0);
    // Do not log the provider message: it can contain the destination address.
    console.error('[email-verification] resend_failed', providerStatus || 'unknown');
    throw httpError('verification_delivery_failed', providerStatus === 429 ? 429 : 502);
  }
  return { ok: true, status: 'sent' };
}
