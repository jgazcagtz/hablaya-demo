import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { Resend } from 'resend';
import { FieldPath } from 'firebase-admin/firestore';
import { adminAuth, db } from './firebase-admin.js';
import { emailRecipientHash } from './email-suppression.js';
import {
  externalRefDoc,
  privacyDeletionJobDoc,
  recordExternalRefInTransaction,
} from './external-refs.js';
import { ALLOWED_LANGS } from './languages.js';
import { HABLAYA_SUPPORT_EMAIL } from './email-program-config.js';
import {
  NEWSLETTER_CONSENT_VERSION,
  newsletterConfiguration,
} from './newsletter-config.js';

const TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
const PROJECTION_LEASE_MS = 5 * 60 * 1000;
const CONTACT_SELF_PROJECTION_GUARD_MS = 5 * 60 * 1000;
const CONTACT_SELF_DEPROJECTION_GUARD_MS = 5 * 60 * 1000;
const CONTACT_RESERVATION_CENSUS_GUARD_MS = 5 * 60 * 1000;
const PROVIDER_CENSUS_LEASE_MS = 4 * 60 * 1000;
const PROVIDER_CENSUS_CONTRACT_VERSION = '2026-08-22-v2';
const PROJECTION_MAX_ATTEMPTS = 12;
const TOKEN_PATTERN = /^([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{32})$/;
const REQUEST_SOURCE = 'settings_explicit_opt_in';
const PURPOSE = 'newsletter';
const NEWSLETTER_LOCALES = new Set(['en', 'es']);

const STOP_EMAIL_EVENT_TYPES = new Set([
  'email.bounced',
  'email.complained',
  'email.suppressed',
  'suppression.added',
]);
const TRACKED_EMAIL_EVENT_TYPES = new Set([
  'email.delivered',
  'email.failed',
  ...STOP_EMAIL_EVENT_TYPES,
]);
const CONTACT_EVENT_TYPES = new Set([
  'contact.created',
  'contact.updated',
  'contact.deleted',
]);

const CONSENT_DOC = (uid) => db().doc(`users/${uid}/newsletter/consent`);
const CONSENT_EVENT_DOC = (uid, eventId) => db().doc(`users/${uid}/newsletterEvents/${eventId}`);
const TOKEN_DOC = (hash) => db().doc(`newsletterConfirmationTokens/${hash}`);
const DELIVERY_DOC = (hash) => db().doc(`newsletterConfirmationDeliveries/${hash}`);
const PROVIDER_DELIVERY_DOC = (providerId) => db().doc(`newsletterProviderDeliveries/${sha256(providerId)}`);
const CONTACT_DOC = (contactId) => db().doc(`newsletterResendContacts/${sha256(contactId)}`);
const CONTACT_RESERVATION_DOC = (hash) => db().doc(`newsletterContactReservations/${hash}`);
const OWNER_DOC = (hash) => db().doc(`newsletterRecipientOwners/${hash}`);
const SUPPRESSION_DOC = (hash) => db().doc(`emailRecipientSuppressions/${hash}`);
const PROJECTION_DOC = (uid) => db().doc(`newsletterProjectionQueue/${uid}`);
const RECONCILE_STATE_DOC = () => db().doc('newsletterReconcileState/activeContacts');
const CENSUS_STATE_DOC = () => db().doc('newsletterReconcileState/providerCensus');
const RETENTION_DOC = (uid) => db().doc(`users/${uid}/retention/email`);
const RETENTION_QUEUE_DOC = (uid) => db().doc(`retentionEmailQueue/${uid}`);

function httpError(message, status, detail = null) {
  const error = new Error(message);
  error.status = status;
  if (detail) error.detail = detail;
  return error;
}

function requiredEnv(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) throw httpError('newsletter_config_missing', 503);
  return value;
}

function resendClient() {
  return new Resend(requiredEnv('RESEND_API_KEY'));
}

function providerSettings() {
  return {
    segmentId: requiredEnv('RESEND_NEWSLETTER_SEGMENT_ID'),
  };
}

function requireNewsletterReady() {
  const configuration = newsletterConfiguration();
  if (!configuration.requested) throw httpError('newsletter_disabled', 503);
  if (!configuration.ready) {
    throw httpError('newsletter_config_missing', 503, { missing: configuration.missing });
  }
  return configuration;
}

export function newsletterEnabled() {
  return newsletterConfiguration().ready;
}

function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function newsletterTokenSecrets() {
  const current = requiredEnv('NEWSLETTER_TOKEN_SECRET');
  const previous = String(process.env.NEWSLETTER_TOKEN_SECRET_PREVIOUS || '').trim();
  return [current, previous]
    .filter((secret, index, values) => secret.length >= 32 && values.indexOf(secret) === index);
}

function recoveryEmailKey(secret = requiredEnv('NEWSLETTER_TOKEN_SECRET')) {
  return createHash('sha256')
    .update(`newsletter-contact-recovery:${secret}`, 'utf8')
    .digest();
}

function sealRecoveryEmail(email) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', recoveryEmailKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(email), 'utf8'),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), ciphertext]
    .map((part) => part.toString('base64url'))
    .join('.');
}

function openRecoveryEmail(value) {
  const [ivValue, tagValue, ciphertextValue, extra] = String(value || '').split('.');
  if (!ivValue || !tagValue || !ciphertextValue || extra) {
    throw httpError('newsletter_contact_recovery_invalid', 503);
  }
  for (const secret of newsletterTokenSecrets()) {
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        recoveryEmailKey(secret),
        Buffer.from(ivValue, 'base64url'),
      );
      decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertextValue, 'base64url')),
        decipher.final(),
      ]).toString('utf8').trim().toLowerCase();
    } catch {
      // Try the previous key retained for unresolved create reservations.
    }
  }
  throw httpError('newsletter_contact_recovery_invalid', 503);
}

export function newsletterRecipientHash(email) {
  return emailRecipientHash(email);
}

function normalizeLocale(value) {
  const locale = String(value || 'en').trim().toLowerCase().split('-')[0];
  if (!ALLOWED_LANGS.includes(locale)) throw httpError('invalid_locale', 400);
  if (!NEWSLETTER_LOCALES.has(locale)) throw httpError('newsletter_locale_unavailable', 400);
  return locale;
}

function dateMillis(value) {
  const raw = value?.toMillis?.() ?? new Date(value || 0).getTime();
  return Number.isFinite(raw) ? raw : 0;
}

function consentForbidsActivation(consent) {
  return consent?.activationForbidden === true || consent?.reconsentRequired === true;
}

function mappingForbidsActivation(mapping) {
  return mapping?.activationForbidden === true || mapping?.reconsentRequired === true;
}

function mappingNeedsFreshDoubleOptIn(mapping) {
  if (mappingForbidsActivation(mapping)) return true;
  if (mapping?.state === 'projection_suspended') return true;
  return ['deprojecting', 'sweep_failed'].includes(mapping?.state)
    && Boolean(mapping?.selfDeprojectionReason || mapping?.sweepReason);
}

function tokenSignature(nonce, secret = requiredEnv('NEWSLETTER_TOKEN_SECRET')) {
  return createHmac('sha256', secret)
    .update(`newsletter-confirm:${nonce}`, 'utf8')
    .digest('base64url')
    .slice(0, 32);
}

function createConfirmationToken() {
  const nonce = randomBytes(24).toString('base64url');
  return `${nonce}.${tokenSignature(nonce)}`;
}

function validConfirmationToken(token) {
  const match = TOKEN_PATTERN.exec(String(token || ''));
  if (!match) return false;
  const actualBuffer = Buffer.from(match[2]);
  try {
    return newsletterTokenSecrets().some((secret) => {
      const expectedBuffer = Buffer.from(tokenSignature(match[1], secret));
      return actualBuffer.length === expectedBuffer.length
        && timingSafeEqual(actualBuffer, expectedBuffer);
    });
  } catch {
    return false;
  }
}

function confirmationTokenHash(token) {
  if (!validConfirmationToken(token)) throw httpError('invalid_confirmation_token', 400);
  return sha256(token);
}

async function eligibleAuthUser(uid) {
  let authUser;
  try {
    authUser = await adminAuth().getUser(uid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') throw httpError('account_not_found', 404);
    throw error;
  }
  if (authUser.disabled) throw httpError('account_disabled', 409);
  if (!authUser.email) throw httpError('account_email_required', 409);
  if (authUser.emailVerified !== true) throw httpError('verified_email_required', 403);
  return authUser;
}

async function authStatus(uid) {
  try {
    const user = await adminAuth().getUser(uid);
    return {
      user,
      emailVerified: !user.disabled && Boolean(user.email) && user.emailVerified === true,
    };
  } catch (error) {
    if (error?.code === 'auth/user-not-found') return { user: null, emailVerified: false };
    throw error;
  }
}

function publicStatus(consent, emailVerified) {
  const state = String(consent?.state || 'not_subscribed');
  const status = state === 'pending' ? 'pending'
    : state === 'subscribed' ? 'subscribed'
      : ['unsubscribed', 'suppressed'].includes(state) ? 'unsubscribed'
        : 'not_subscribed';
  return {
    status,
    emailVerified: Boolean(emailVerified),
    ...(consent?.consentVersion ? { consentVersion: consent.consentVersion } : {}),
    ...(state === 'suppressed' ? { suppressed: true } : {}),
    ...(consent?.projectionState ? { projection: consent.projectionState } : {}),
  };
}

async function queueIneligibleNewsletterConsent(uid, {
  expectedRecipientHash = '',
  expectedContactId = '',
  reason,
} = {}) {
  const now = new Date();
  let queued = null;
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    if (deletionSnapshot.exists || !consentSnapshot.exists) return;
    const consent = consentSnapshot.data() || {};
    const tokenRef = consent.pendingTokenHash ? TOKEN_DOC(consent.pendingTokenHash) : null;
    const tokenSnapshot = tokenRef ? await tx.get(tokenRef) : null;
    if (!['pending', 'subscribed'].includes(consent.state)) return;
    if (expectedRecipientHash && consent.recipientHash !== expectedRecipientHash) return;
    const boundContactId = String(
      consent.providerContactId
      || consent.pendingProviderContactId
      || consent.staleProviderContactId
      || '',
    );
    if (expectedContactId && boundContactId && boundContactId !== expectedContactId) return;
    const contactId = boundContactId || String(expectedContactId || '');
    if (tokenSnapshot?.exists && tokenSnapshot.data()?.state === 'pending') {
      tx.set(tokenRef, { state: 'superseded', supersededAt: now, updatedAt: now }, { merge: true });
    }
    tx.set(consentRef, {
      state: 'unsubscribed',
      stopReason: reason || 'account_ineligible',
      unsubscribedAt: now,
      firstUnsubscribedAt: consent.firstUnsubscribedAt || consent.unsubscribedAt || now,
      lastUnsubscribedAt: now,
      pendingTokenHash: null,
      pendingTokenExpiresAt: null,
      pendingProviderContactId: contactId || null,
      projectionState: contactId ? 'pending' : 'opted_out',
      updatedAt: now,
    }, { merge: true });
    if (contactId) {
      queueProjection(tx, uid, {
        desiredState: 'unsubscribed',
        recipientHash: consent.recipientHash,
        contactId,
        projectionGeneration: consent.projectionGeneration,
        now,
      });
    }
    recordConsentEvent(
      tx,
      uid,
      sha256(`ineligible:${reason}:${consent.recipientHash}:${dateMillis(consent.consentConfirmedAt) || dateMillis(consent.requestedAt)}`),
      {
        type: 'withdrawn',
        source: 'account_eligibility_reconciliation',
        reason: reason || 'account_ineligible',
        recipientHash: consent.recipientHash || null,
        occurredAt: now,
      },
    );
    queued = { contactId, recipientHash: consent.recipientHash || '', reason };
  });
  return queued;
}

export async function getNewsletterStatus(uid) {
  const [{ user, emailVerified }, snapshot] = await Promise.all([
    authStatus(uid),
    CONSENT_DOC(uid).get(),
  ]);
  const consent = snapshot.exists ? (snapshot.data() || {}) : null;
  if (consent && ['pending', 'subscribed'].includes(consent.state)) {
    const currentHash = user?.email ? newsletterRecipientHash(user.email) : '';
    const reason = !user ? 'account_deleted'
      : user.disabled ? 'account_disabled'
        : user.emailVerified !== true ? 'verified_email_required'
          : consent.recipientHash !== currentHash ? 'auth_email_changed'
            : '';
    if (reason) {
      await queueIneligibleNewsletterConsent(uid, {
        expectedRecipientHash: consent.recipientHash,
        expectedContactId: consent.providerContactId || consent.pendingProviderContactId || '',
        reason,
      });
      return {
        ...publicStatus({ ...consent, state: 'unsubscribed', stopReason: reason }, emailVerified),
        available: newsletterConfiguration().ready,
      };
    }
  }
  if (consent?.state === 'pending'
    && dateMillis(consent.pendingTokenExpiresAt) <= Date.now()) {
    return { ...publicStatus(null, emailVerified), available: newsletterConfiguration().ready };
  }
  // An Auth email change cannot inherit consent given to the old recipient.
  return { ...publicStatus(consent, emailVerified), available: newsletterConfiguration().ready };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function renderNewsletterConfirmation({ token, locale = 'en' }) {
  const language = normalizeLocale(locale);
  const configuration = requireNewsletterReady();
  const site = configuration.siteOrigin;
  const confirmUrl = `${site}/api/newsletter/confirm?token=${encodeURIComponent(token)}`;
  const spanish = language === 'es';
  const subject = spanish ? 'Confirma tu suscripción a HablaYa Weekly' : 'Confirm your HablaYa Weekly subscription';
  const heading = spanish ? 'Confirma HablaYa Weekly' : 'Confirm HablaYa Weekly';
  const body = spanish
    ? 'Solicitaste recibir un reto breve de conversación, un consejo práctico y novedades de HablaYa una vez por semana.'
    : 'You asked to receive one short speaking challenge, one practical tip, and HablaYa updates once a week.';
  const action = spanish ? 'Confirmar suscripción' : 'Confirm subscription';
  const ignore = spanish
    ? 'Si no hiciste esta solicitud, ignora este mensaje. No quedarás suscrito.'
    : 'If you did not make this request, ignore this message. You will not be subscribed.';
  const supportLabel = spanish ? 'Soporte' : 'Support';
  const html = `<!doctype html><html lang="${escapeHtml(language)}"><body style="font-family:system-ui,-apple-system,sans-serif;color:#172033;line-height:1.55"><div style="max-width:560px;margin:0 auto;padding:32px 20px"><h1 style="font-size:24px">${escapeHtml(heading)}</h1><p>${escapeHtml(body)}</p><p><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;background:#5b4bdb;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700">${escapeHtml(action)}</a></p><p style="color:#5f6878;font-size:14px">${escapeHtml(ignore)}</p><p style="color:#5f6878;font-size:13px">${escapeHtml(supportLabel)}: <a href="mailto:${escapeHtml(HABLAYA_SUPPORT_EMAIL)}">${escapeHtml(HABLAYA_SUPPORT_EMAIL)}</a><br>HablaYa · ${escapeHtml(configuration.postalAddress)}</p></div></body></html>`;
  const text = `${heading}\n\n${body}\n\n${action}: ${confirmUrl}\n\n${ignore}\n\n${supportLabel}: ${HABLAYA_SUPPORT_EMAIL}\nHablaYa · ${configuration.postalAddress}`;
  return { subject, html, text, confirmUrl };
}

function providerError(response, operation, { allow = [] } = {}) {
  if (!response?.error) return null;
  const status = Number(response.error.statusCode || response.error.status || 0);
  if (allow.includes(status)) return null;
  const error = httpError('newsletter_provider_error', status === 429 ? 429 : 502, {
    operation,
    providerStatus: status || null,
  });
  error.providerStatus = status;
  throw error;
}

async function providerContactByEmail(client, email) {
  const response = await client.contacts.get({ email });
  if (response?.error) {
    const status = Number(response.error.statusCode || response.error.status || 0);
    if (status === 404) return null;
    providerError(response, 'contact_get');
  }
  return response?.data || null;
}

async function reserveContactProjection(uid, recipientHash, email) {
  const now = new Date();
  let reserved = null;
  await db().runTransaction(async (tx) => {
    const reservationRef = CONTACT_RESERVATION_DOC(recipientHash);
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const reservationSnapshot = await tx.get(reservationRef);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    if (consent?.state !== 'subscribed' || consent.recipientHash !== recipientHash
      || consentForbidsActivation(consent)) {
      throw httpError('newsletter_not_subscribed', 409);
    }
    const reservation = reservationSnapshot.exists ? (reservationSnapshot.data() || {}) : null;
    if (reservation && (reservation.uid !== uid || reservation.recipientHash !== recipientHash)) {
      throw httpError('newsletter_contact_reservation_conflict', 503);
    }
    const confirmationKey = String(
      consent.confirmationTokenHash
      || dateMillis(consent.consentConfirmedAt)
      || `legacy:${dateMillis(consent.requestedAt) || recipientHash}`,
    );
    const createAttemptId = sha256(`${uid}:${recipientHash}:${confirmationKey}`).slice(0, 24);
    const idempotencyKey = reservation?.createAttemptId === createAttemptId
      && String(reservation.idempotencyKey || '').startsWith('newsletter-contact-')
      ? String(reservation.idempotencyKey)
      : `newsletter-contact-${recipientHash.slice(0, 16)}-${createAttemptId}`;
    tx.set(reservationRef, {
      uid,
      recipientHash,
      state: 'reserved',
      createAttemptId,
      idempotencyKey,
      // This short-lived envelope is the only way to recover an ambiguous
      // provider create after Auth has changed or disappeared. It is removed as
      // soon as Resend returns a durable contact id and is never client-readable.
      recoveryEmailCiphertext: sealRecoveryEmail(email),
      createdAt: reservation?.createdAt || now,
      updatedAt: now,
    }, { merge: true });
    // A provider contact may be materialized immediately after this durable
    // reservation. Any older zero-failure census predates that possible change
    // to the managed segment and cannot authorize a later Broadcast.
    invalidateProviderCensusInTransaction(tx, 'newsletter_contact_projection_reserved', now);
    recordExternalRefInTransaction(tx, uid, {
      path: reservationRef.path,
      kind: 'newsletter_contact_reservation',
    });
    reserved = { createAttemptId, idempotencyKey };
  });
  return reserved;
}

async function updateContactReservation(uid, recipientHash, patch) {
  await db().runTransaction(async (tx) => {
    const ref = CONTACT_RESERVATION_DOC(recipientHash);
    const snapshot = await tx.get(ref);
    const reservation = snapshot.exists ? (snapshot.data() || {}) : null;
    if (!reservation || reservation.uid !== uid || reservation.recipientHash !== recipientHash) {
      throw httpError('newsletter_contact_reservation_missing', 503);
    }
    tx.set(ref, { ...patch, updatedAt: new Date() }, { merge: true });
  });
}

async function stageContactProjection(uid, recipientHash, contactId) {
  const now = new Date();
  const projectionGeneration = randomBytes(16).toString('hex');
  let staged = null;
  await db().runTransaction(async (tx) => {
    const contactRef = CONTACT_DOC(contactId);
    const reservationRef = CONTACT_RESERVATION_DOC(recipientHash);
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const contactSnapshot = await tx.get(contactRef);
    const reservationSnapshot = await tx.get(reservationRef);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const suppressionSnapshot = await tx.get(suppressionRef);
    if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
    if (suppressionSnapshot.exists) throw httpError('recipient_suppressed', 409);
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    if (consent?.state !== 'subscribed' || consent.recipientHash !== recipientHash
      || consentForbidsActivation(consent)) {
      throw httpError('newsletter_not_subscribed', 409);
    }
    const mapping = contactSnapshot.exists ? (contactSnapshot.data() || {}) : null;
    let priorConsent = null;
    let priorDeletionPending = false;
    const priorUid = mapping?.uid && mapping.uid !== uid ? String(mapping.uid) : '';
    if (priorUid) {
      const priorConsentSnapshot = await tx.get(CONSENT_DOC(priorUid));
      const priorDeletionSnapshot = await tx.get(privacyDeletionJobDoc(priorUid));
      priorConsent = priorConsentSnapshot.exists ? (priorConsentSnapshot.data() || {}) : null;
      priorDeletionPending = priorDeletionSnapshot.exists;
    }
    if (mapping && (mapping.uid !== uid || mapping.recipientHash !== recipientHash)) {
      const priorConsentStillOwnsRecipient = priorConsent?.recipientHash === recipientHash
        && ['pending', 'subscribed'].includes(priorConsent.state);
      const safelyDeprojected = mapping.recipientHash === recipientHash
        && ['opted_out', 'deleted'].includes(mapping.state)
        && !priorConsentStillOwnsRecipient
        && !priorDeletionPending;
      if (!safelyDeprojected) throw httpError('newsletter_contact_mapping_conflict', 503);

      // A verified address can move to a different Firebase account only after
      // the old mapping is terminal. Remove the old user's mutable external
      // references in the same transaction so later account deletion cannot
      // delete the new owner's contact or recipient-owner routing document.
      tx.delete(externalRefDoc(priorUid, contactRef.path));
      tx.delete(externalRefDoc(priorUid, OWNER_DOC(recipientHash).path));
      tx.delete(externalRefDoc(priorUid, reservationRef.path));
    }
    if (mapping?.uid === uid && mapping.recipientHash === recipientHash
      && ['deprojecting', 'sweep_failed'].includes(mapping.state)
      && mappingNeedsFreshDoubleOptIn(mapping)) {
      throw httpError('newsletter_contact_deprojection_pending', 503);
    }
    const reservation = reservationSnapshot.exists ? (reservationSnapshot.data() || {}) : null;
    if (!reservation || reservation.uid !== uid || reservation.recipientHash !== recipientHash) {
      throw httpError('newsletter_contact_reservation_missing', 503);
    }
    tx.set(reservationRef, { contactId, state: 'mapped', updatedAt: now }, { merge: true });
    tx.set(contactRef, {
      uid,
      contactId,
      recipientHash,
      projectionGeneration,
      state: 'staging_inert',
      selfStagingStartedAt: now,
      selfProjectionStartedAt: null,
      selfProjectionCompletedAt: null,
      selfProjectionGuardUntil: null,
      selfDeprojectionId: null,
      selfDeprojectionStartedAt: null,
      selfDeprojectionCompletedAt: null,
      selfDeprojectionGuardUntil: null,
      selfDeprojectionReason: null,
      activationForbidden: false,
      reconsentRequired: false,
      updatedAt: now,
    }, { merge: true });
    tx.set(consentRef, {
      pendingProviderContactId: contactId,
      projectionGeneration,
      projectionState: 'staging',
      activationForbidden: false,
      reconsentRequired: false,
      updatedAt: now,
    }, { merge: true });
    queueProjection(tx, uid, {
      desiredState: 'subscribed',
      recipientHash,
      contactId,
      projectionGeneration,
      now,
    });
    invalidateProviderCensusInTransaction(tx, 'newsletter_contact_projection_staged', now);
    recordExternalRefInTransaction(tx, uid, {
      path: contactRef.path,
      kind: 'newsletter_resend_contact',
    });
    staged = { uid, contactId, recipientHash, projectionGeneration };
  });
  return staged;
}

async function beginContactSelfProjection(uid, recipientHash, contactId, projectionGeneration) {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const contactRef = CONTACT_DOC(contactId);
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const contactSnapshot = await tx.get(contactRef);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const suppressionSnapshot = await tx.get(suppressionRef);
    if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
    if (suppressionSnapshot.exists) throw httpError('recipient_suppressed', 409);
    const mapping = contactSnapshot.exists ? (contactSnapshot.data() || {}) : null;
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    if (!mapping || mapping.uid !== uid || mapping.contactId !== contactId
      || mapping.recipientHash !== recipientHash || mapping.state !== 'staging_inert'
      || mapping.projectionGeneration !== projectionGeneration) {
      throw httpError('newsletter_contact_staging_invalid', 503);
    }
    if (consent?.state !== 'subscribed' || consent.recipientHash !== recipientHash
      || consent.pendingProviderContactId !== contactId
      || consent.projectionGeneration !== projectionGeneration
      || consentForbidsActivation(consent) || mappingForbidsActivation(mapping)) {
      throw httpError('newsletter_not_subscribed', 409);
    }
    tx.set(contactRef, {
      state: 'projecting',
      selfStagingCompletedAt: now,
      selfProjectionStartedAt: now,
      selfProjectionCompletedAt: null,
      selfProjectionGuardUntil: new Date(now.getTime() + CONTACT_SELF_PROJECTION_GUARD_MS),
      updatedAt: now,
    }, { merge: true });
    tx.set(consentRef, { projectionState: 'applying', updatedAt: now }, { merge: true });
    invalidateProviderCensusInTransaction(tx, 'newsletter_contact_projection_started', now);
  });
}

async function failContactSelfProjection(uid, recipientHash, contactId, projectionGeneration) {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const contactRef = CONTACT_DOC(contactId);
    const snapshot = await tx.get(contactRef);
    const mapping = snapshot.exists ? (snapshot.data() || {}) : null;
    if (!mapping || mapping.uid !== uid || mapping.recipientHash !== recipientHash
      || mapping.state !== 'projecting'
      || mapping.projectionGeneration !== projectionGeneration) return;
    tx.set(contactRef, {
      state: 'projection_failed',
      selfProjectionCompletedAt: now,
      selfProjectionGuardUntil: now,
      updatedAt: now,
    }, { merge: true });
  });
}

async function authorizeContactActivation(uid, recipientHash, contactId) {
  const auth = await authStatus(uid);
  if (!auth.user) return { allowed: false, reason: 'account_deleted' };
  if (auth.user.disabled) return { allowed: false, reason: 'account_disabled' };
  if (auth.user.emailVerified !== true) return { allowed: false, reason: 'verified_email_required' };
  if (!auth.user.email || newsletterRecipientHash(auth.user.email) !== recipientHash) {
    return { allowed: false, reason: 'auth_email_changed' };
  }
  let authorized = false;
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const contactRef = CONTACT_DOC(contactId);
    const deletionRef = privacyDeletionJobDoc(uid);
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const projectionRef = PROJECTION_DOC(uid);
    const consentSnapshot = await tx.get(consentRef);
    const contactSnapshot = await tx.get(contactRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const suppressionSnapshot = await tx.get(suppressionRef);
    const projectionSnapshot = await tx.get(projectionRef);
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    const mapping = contactSnapshot.exists ? (contactSnapshot.data() || {}) : null;
    const projection = projectionSnapshot.exists ? (projectionSnapshot.data() || {}) : null;
    const queueAllowsActivation = !projection
      || (projection.desiredState === 'subscribed'
        && projection.recipientHash === recipientHash
        && (!projection.contactId || projection.contactId === contactId));
    authorized = !deletionSnapshot.exists
      && !suppressionSnapshot.exists
      && consent?.state === 'subscribed'
      && consent.recipientHash === recipientHash
      && consent.pendingProviderContactId === contactId
      && !consentForbidsActivation(consent)
      && mapping?.state === 'projecting'
      && mapping.uid === uid
      && mapping.contactId === contactId
      && mapping.recipientHash === recipientHash
      && mapping.projectionGeneration === consent.projectionGeneration
      && !mappingForbidsActivation(mapping)
      && queueAllowsActivation;
    if (authorized) {
      tx.set(contactRef, { activationAuthorizedAt: now, updatedAt: now }, { merge: true });
      invalidateProviderCensusInTransaction(tx, 'newsletter_contact_activation_authorized', now);
    }
  });
  return {
    allowed: authorized,
    reason: authorized ? '' : 'newsletter_activation_cancelled',
  };
}

async function upsertProviderContact(uid, email, recipientHash) {
  const client = resendClient();
  const { segmentId } = providerSettings();
  const reservation = await reserveContactProjection(uid, recipientHash, email);
  let contact = await providerContactByEmail(client, email);
  if (!contact?.id) {
    const providerCreateStartedAt = new Date();
    await updateContactReservation(uid, recipientHash, {
      state: 'creating',
      providerCreateStartedAt,
    });
    let created;
    try {
      created = await client.contacts.create({
        email,
        // Provider state remains inert until the contact id and deletion
        // reference have been durably mapped below.
        unsubscribed: true,
        // New contacts are prepared atomically while globally unsubscribed.
        // This removes the unsafe add-to-segment write from the staging window.
        segments: [{ id: segmentId }],
      }, { idempotencyKey: reservation.idempotencyKey });
    } catch (error) {
      // A transport interruption has an unknown provider outcome. The durable
      // reservation plus idempotency key lets deletion/reconciliation recover.
      throw error;
    }
    if (created?.error && Number(created.error.statusCode || created.error.status || 0) === 409) {
      contact = await providerContactByEmail(client, email);
    } else {
      if (created?.error && Number(created.error.statusCode || created.error.status || 0) > 0) {
        await updateContactReservation(uid, recipientHash, {
          state: 'creation_failed',
          providerCreateFailedAt: new Date(),
        });
      }
      providerError(created, 'contact_create');
      contact = created?.data;
    }
  }
  if (!contact?.id) throw httpError('newsletter_provider_error', 502);
  // Persist the provider id immediately after it is resolved, before any
  // provider activation. A crash between this write and the mapping
  // transaction remains recoverable by deletion/reconciliation.
  await updateContactReservation(uid, recipientHash, {
    contactId: contact.id,
    state: 'created_inert',
    recoveryEmailCiphertext: null,
    providerContactResolvedAt: new Date(),
  });
  const mapping = await stageContactProjection(uid, recipientHash, contact.id);

  // Projection starts only from a fully inert provider contact. If an existing
  // contact is unexpectedly active, first make it safe and require a fresh DOI;
  // the same confirmation must never overwrite a provider-side withdrawal.
  const baseline = await providerContactProjectionState(contact.id, recipientHash);
  if (!baseline.exists || !baseline.emailMatches || baseline.unsubscribed !== true
    || !baseline.segmentMember) {
    await suspendIncompleteNewsletterContact(mapping, 'newsletter_reconsent_required');
    // An older/manual inert contact that was not atomically prepared cannot be
    // safely repaired and activated with the same DOI. Retire it so a future,
    // explicit DOI can create a new inert+segmented contact atomically.
    if (baseline.exists && baseline.emailMatches && baseline.unsubscribed === true
      && !baseline.segmentMember) {
      await deleteNewsletterResendContact({ contactId: contact.id });
      await CONTACT_DOC(contact.id).set({
        state: 'deleted',
        sweepReason: 'newsletter_contact_not_prepared',
        sweptAt: new Date(),
        updatedAt: new Date(),
      }, { merge: true });
    }
    throw httpError('newsletter_reconsent_required', 409);
  }

  // There are no provider writes in staging. The sole enabling write occurs
  // only after the durable self-projection marker is opened.
  await beginContactSelfProjection(
    uid,
    recipientHash,
    contact.id,
    mapping.projectionGeneration,
  );
  try {
    const staged = await providerContactProjectionState(contact.id, recipientHash);
    if (!staged.exists || !staged.emailMatches || staged.unsubscribed !== true
      || !staged.segmentMember) {
      throw httpError('newsletter_provider_state_changed', 409);
    }
    const activation = await authorizeContactActivation(uid, recipientHash, contact.id);
    if (!activation.allowed) {
      const error = httpError('newsletter_activation_cancelled', 409);
      error.activationCancelled = true;
      error.activationReason = activation.reason;
      throw error;
    }
    // This is the only provider write inside the projection window and the last
    // operation that can make the contact broadcast-eligible.
    providerError(await client.contacts.update({ id: contact.id, unsubscribed: false }), 'contact_update');
    await invalidateProviderCensus('newsletter_contact_activation_attempted');
    const active = await providerContactProjectionState(contact.id, recipientHash);
    if (!active.exists || !active.emailMatches || active.unsubscribed !== false
      || !active.segmentMember) {
      throw httpError('newsletter_provider_state_changed', 409);
    }
  } catch (error) {
    await failContactSelfProjection(
      uid,
      recipientHash,
      contact.id,
      mapping.projectionGeneration,
    );
    await suspendIncompleteNewsletterContact(
      mapping,
      error?.activationCancelled
        ? String(error.activationReason || 'newsletter_activation_cancelled')
        : 'newsletter_projection_ambiguous',
    );
    if (error?.activationCancelled) return contact.id;
    throw error;
  }
  return contact.id;
}

async function deprojectProviderContact({
  contactId = '',
  email = '',
  expectedRecipientHash = '',
} = {}) {
  if (!contactId && email && expectedRecipientHash
    && newsletterRecipientHash(email) !== expectedRecipientHash) {
    throw httpError('newsletter_contact_identity_mismatch', 503);
  }
  const identifier = contactId ? { id: contactId } : email ? { email } : null;
  if (!identifier) return { skipped: true };
  const client = resendClient();
  const { segmentId } = providerSettings();
  const update = await client.contacts.update({ ...identifier, unsubscribed: true });
  const updateStatus = Number(update?.error?.statusCode || update?.error?.status || 0);
  if (update?.error && updateStatus === 404) return { missing: true };
  providerError(update, 'contact_unsubscribe');
  const resolvedContactId = contactId || update?.data?.id;
  if (resolvedContactId) {
    providerError(
      await client.contacts.segments.remove({ contactId: resolvedContactId, segmentId }),
      'contact_segment_remove',
      { allow: [404, 409] },
    );
  }
  return { contactId: resolvedContactId || '' };
}

function providerCensusInvalidation(reason, now = new Date()) {
  return {
    eligibilityMutationEpoch: randomBytes(12).toString('hex'),
    restartRequired: true,
    complete: false,
    zeroFailures: false,
    lastInvalidationReason: String(reason || 'newsletter_eligibility_changed').slice(0, 80),
    lastInvalidatedAt: now,
    updatedAt: now,
  };
}

function invalidateProviderCensusInTransaction(tx, reason, now = new Date()) {
  tx.set(CENSUS_STATE_DOC(), providerCensusInvalidation(reason, now), { merge: true });
}

async function invalidateProviderCensus(reason, now = new Date()) {
  await CENSUS_STATE_DOC().set(providerCensusInvalidation(reason, now), { merge: true });
}

export async function beginNewsletterAccountDeletion(uid, { jobPatch = {} } = {}) {
  const normalizedUid = String(uid || '');
  if (!normalizedUid) throw httpError('newsletter_account_deletion_uid_required', 400);
  const now = new Date();
  const projectionGeneration = randomBytes(16).toString('hex');
  await db().runTransaction(async (tx) => {
    const jobRef = privacyDeletionJobDoc(normalizedUid);
    const consentRef = CONSENT_DOC(normalizedUid);
    const consentSnapshot = await tx.get(consentRef);
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    const contactId = String(
      consent?.providerContactId
      || consent?.pendingProviderContactId
      || consent?.staleProviderContactId
      || '',
    );
    const recipientHash = String(consent?.recipientHash || consent?.staleRecipientHash || '');
    const contactRef = contactId ? CONTACT_DOC(contactId) : null;
    const contactSnapshot = contactRef ? await tx.get(contactRef) : null;
    const reservationRef = /^[a-f0-9]{64}$/.test(recipientHash)
      ? CONTACT_RESERVATION_DOC(recipientHash)
      : null;
    const reservationSnapshot = reservationRef ? await tx.get(reservationRef) : null;
    const tokenRef = consent?.pendingTokenHash ? TOKEN_DOC(consent.pendingTokenHash) : null;
    const tokenSnapshot = tokenRef ? await tx.get(tokenRef) : null;

    // Persist the deletion job and revoke every local newsletter activation
    // authority in the same transaction. A later voice/provider failure can no
    // longer leave an older green census valid for this account.
    tx.set(jobRef, { ...jobPatch, updatedAt: jobPatch.updatedAt || now }, { merge: true });
    invalidateProviderCensusInTransaction(tx, 'account_deletion_pending', now);
    if (!consent) return;
    if (tokenSnapshot?.exists && tokenSnapshot.data()?.state === 'pending') {
      tx.set(tokenRef, { state: 'superseded', supersededAt: now, updatedAt: now }, { merge: true });
    }
    const mapping = contactSnapshot?.exists ? (contactSnapshot.data() || {}) : null;
    const reservation = reservationSnapshot?.exists ? (reservationSnapshot.data() || {}) : null;
    const mappingStillOwned = Boolean(
      mapping
      && mapping.uid === normalizedUid
      && mapping.contactId === contactId
      && mapping.recipientHash === recipientHash,
    );
    const reservationStillOwned = Boolean(
      reservation
      && reservation.uid === normalizedUid
      && reservation.recipientHash === recipientHash
      && (!reservation.contactId || reservation.contactId === contactId),
    );
    const providerContactId = mappingStillOwned || reservationStillOwned ? contactId : '';
    const cleanupRequired = Boolean(providerContactId || reservationStillOwned);
    tx.set(consentRef, {
      state: consent.state === 'suppressed' ? 'suppressed' : 'unsubscribed',
      projectionGeneration,
      activationForbidden: true,
      reconsentRequired: true,
      stopReason: 'account_deletion_pending',
      unsubscribedAt: consent.unsubscribedAt || now,
      firstUnsubscribedAt: consent.firstUnsubscribedAt || consent.unsubscribedAt || now,
      lastUnsubscribedAt: now,
      pendingTokenHash: null,
      pendingTokenExpiresAt: null,
      providerContactId: providerContactId || null,
      pendingProviderContactId: providerContactId || null,
      staleProviderContactId: null,
      staleRecipientHash: null,
      projectionState: cleanupRequired ? 'pending' : 'opted_out',
      updatedAt: now,
    }, { merge: true });
    if (mappingStillOwned) {
      tx.set(contactRef, {
        state: 'deletion_locked',
        projectionGeneration,
        activationForbidden: true,
        reconsentRequired: true,
        selfDeprojectionId: null,
        selfDeprojectionStartedAt: null,
        selfDeprojectionCompletedAt: null,
        selfDeprojectionGuardUntil: null,
        selfDeprojectionReason: 'account_deletion_pending',
        updatedAt: now,
      }, { merge: true });
    }
    if (cleanupRequired) {
      queueProjection(tx, normalizedUid, {
        desiredState: 'unsubscribed',
        recipientHash,
        contactId: providerContactId,
        projectionGeneration,
        now,
      });
    }
  });
}

export async function deleteNewsletterResendContact({
  contactId,
  uid,
  recipientHash = '',
  recoverInert = false,
} = {}) {
  let normalized = String(contactId || '').trim();
  if (normalized || uid || recoverInert) {
    // Account deletion and stale-contact cleanup invalidate an operational
    // Broadcast census before provider I/O, including when that I/O fails.
    await invalidateProviderCensus('newsletter_contact_delete');
  }
  const client = resendClient();
  let recoveryIdempotencyKey = '';
  if (!normalized && uid) {
    const normalizedRecipientHash = String(recipientHash || '');
    let email = '';
    if (/^[a-f0-9]{64}$/.test(normalizedRecipientHash)) {
      const reservationSnapshot = await CONTACT_RESERVATION_DOC(normalizedRecipientHash).get();
      const reservation = reservationSnapshot.exists ? (reservationSnapshot.data() || {}) : null;
      if (reservation
        && String(reservation.uid || '') === String(uid)
        && reservation.recipientHash === normalizedRecipientHash
        && reservation.recoveryEmailCiphertext) {
        email = openRecoveryEmail(reservation.recoveryEmailCiphertext);
        recoveryIdempotencyKey = String(reservation.idempotencyKey || '');
      }
    }
    if (!email) {
      let authUser;
      try {
        authUser = await adminAuth().getUser(String(uid));
      } catch (error) {
        if (error?.code === 'auth/user-not-found') {
          if (recoverInert) throw httpError('newsletter_contact_identity_unavailable', 503);
          return { missing: true };
        }
        throw error;
      }
      if (!authUser?.email) {
        if (recoverInert) throw httpError('newsletter_contact_identity_unavailable', 503);
        return { missing: true };
      }
      email = String(authUser.email).trim().toLowerCase();
    }
    if (normalizedRecipientHash && newsletterRecipientHash(email) !== normalizedRecipientHash) {
      throw httpError('newsletter_contact_identity_mismatch', 503);
    }
    let contact = await providerContactByEmail(client, email);
    if (!contact?.id && recoverInert && normalizedRecipientHash) {
      if (!recoveryIdempotencyKey) {
        throw httpError('newsletter_contact_recovery_invalid', 503);
      }
      const { segmentId } = providerSettings();
      const created = await client.contacts.create({
        email,
        unsubscribed: true,
        segments: [{ id: segmentId }],
      }, { idempotencyKey: recoveryIdempotencyKey });
      const status = Number(created?.error?.statusCode || created?.error?.status || 0);
      if (created?.error && status === 409) contact = await providerContactByEmail(client, email);
      else {
        providerError(created, 'contact_recover_for_delete');
        contact = created?.data;
      }
    }
    normalized = String(contact?.id || '').trim();
  }
  if (!normalized) return { missing: true };
  const response = await client.contacts.remove(normalized);
  const status = Number(response?.error?.statusCode || response?.error?.status || 0);
  if (response?.error && status === 404) return { missing: true };
  providerError(response, 'contact_delete');
  return { deleted: response?.data?.deleted !== false, contactId: normalized };
}

function queueProjection(tx, uid, {
  desiredState,
  recipientHash,
  contactId = null,
  projectionGeneration = '',
  now = new Date(),
}) {
  const ref = PROJECTION_DOC(uid);
  tx.set(ref, {
    uid,
    purpose: PURPOSE,
    desiredState,
    recipientHash: recipientHash || null,
    contactId: contactId || null,
    projectionGeneration: projectionGeneration || null,
    state: 'pending',
    attempts: 0,
    leaseId: null,
    leaseUntil: null,
    nextAttemptAt: now,
    updatedAt: now,
  }, { merge: true });
  if (desiredState !== 'subscribed') {
    invalidateProviderCensusInTransaction(tx, 'newsletter_delivery_withdrawn', now);
  }
  recordExternalRefInTransaction(tx, uid, {
    path: ref.path,
    kind: 'newsletter_projection_queue',
  });
}

function recordConsentEvent(tx, uid, eventId, data) {
  if (!uid || !eventId) return;
  tx.set(CONSENT_EVENT_DOC(uid, eventId), {
    purpose: PURPOSE,
    consentVersion: NEWSLETTER_CONSENT_VERSION,
    ...data,
  }, { merge: false });
}

async function settleConfirmationSend({ uid, tokenHash, state, providerId = '', failureCode = '' }) {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const deliveryRef = DELIVERY_DOC(tokenHash);
    const deletionRef = privacyDeletionJobDoc(uid);
    const deliverySnapshot = await tx.get(deliveryRef);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    if (!deliverySnapshot.exists || deletionSnapshot.exists) return;
    const delivery = deliverySnapshot.data() || {};
    if (delivery.uid !== uid || delivery.state !== 'claimed') return;
    tx.set(deliveryRef, {
      state,
      ...(providerId ? { providerId } : {}),
      ...(failureCode ? { failureCode } : {}),
      updatedAt: now,
      ...(state === 'sent' ? { sentAt: now } : {}),
    }, { merge: true });
    if (consentSnapshot.exists && consentSnapshot.data()?.pendingTokenHash === tokenHash) {
      tx.set(consentRef, { confirmationDeliveryState: state, updatedAt: now }, { merge: true });
    }
    if (providerId) {
      const providerRef = PROVIDER_DELIVERY_DOC(providerId);
      tx.set(providerRef, {
        uid,
        tokenHash,
        recipientHash: delivery.recipientHash,
        createdAt: now,
      }, { merge: false });
      recordExternalRefInTransaction(tx, uid, {
        path: providerRef.path,
        kind: 'newsletter_provider_delivery',
      });
    }
  });
}

async function cancelPendingConfirmation(uid, tokenHash, reason) {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const tokenRef = TOKEN_DOC(tokenHash);
    const deliveryRef = DELIVERY_DOC(tokenHash);
    const deletionRef = privacyDeletionJobDoc(uid);
    const consentSnapshot = await tx.get(consentRef);
    const tokenSnapshot = await tx.get(tokenRef);
    const deliverySnapshot = await tx.get(deliveryRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    if (tokenSnapshot.exists && tokenSnapshot.data()?.state === 'pending') {
      tx.set(tokenRef, { state: 'superseded', supersededAt: now, updatedAt: now }, { merge: true });
    }
    if (deliverySnapshot.exists && deliverySnapshot.data()?.state === 'claimed') {
      tx.set(deliveryRef, {
        state: 'cancelled',
        failureCode: reason,
        cancelledAt: now,
        updatedAt: now,
      }, { merge: true });
    }
    if (consent?.state === 'pending' && consent.pendingTokenHash === tokenHash) {
      const contactId = String(
        consent.providerContactId
        || consent.pendingProviderContactId
        || consent.staleProviderContactId
        || '',
      );
      tx.set(consentRef, {
        state: 'unsubscribed',
        stopReason: reason,
        cancelledAt: now,
        pendingTokenHash: null,
        pendingTokenExpiresAt: null,
        pendingProviderContactId: contactId || null,
        confirmationDeliveryState: 'cancelled',
        projectionState: contactId ? 'pending' : 'opted_out',
        updatedAt: now,
      }, { merge: true });
      if (contactId && !deletionSnapshot.exists) {
        queueProjection(tx, uid, {
          desiredState: 'unsubscribed',
          recipientHash: consent.recipientHash,
          contactId,
          projectionGeneration: consent.projectionGeneration,
          now,
        });
      }
      if (!deletionSnapshot.exists) {
        recordConsentEvent(tx, uid, `cancel-${tokenHash}`, {
          type: 'opt_in_cancelled',
          source: 'pre_send_eligibility_recheck',
          reason,
          recipientHash: consent.recipientHash || null,
          occurredAt: now,
        });
      }
    }
  });
}

async function authorizeConfirmationProviderCall({ uid, tokenHash, recipientHash }) {
  let outcome = { authorized: false, reason: 'newsletter_confirmation_no_longer_authorized' };
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const tokenRef = TOKEN_DOC(tokenHash);
    const deliveryRef = DELIVERY_DOC(tokenHash);
    const deletionRef = privacyDeletionJobDoc(uid);
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const consentSnapshot = await tx.get(consentRef);
    const tokenSnapshot = await tx.get(tokenRef);
    const deliverySnapshot = await tx.get(deliveryRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const suppressionSnapshot = await tx.get(suppressionRef);
    if (deletionSnapshot.exists) {
      outcome = { authorized: false, reason: 'account_deletion_pending' };
      return;
    }
    if (suppressionSnapshot.exists) {
      outcome = { authorized: false, reason: 'recipient_suppressed' };
      return;
    }
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    const token = tokenSnapshot.exists ? (tokenSnapshot.data() || {}) : null;
    const delivery = deliverySnapshot.exists ? (deliverySnapshot.data() || {}) : null;
    const authorized = consent?.state === 'pending'
      && consent.recipientHash === recipientHash
      && consent.pendingTokenHash === tokenHash
      && token?.state === 'pending'
      && token.uid === uid
      && token.recipientHash === recipientHash
      && delivery?.state === 'claimed'
      && delivery.uid === uid
      && delivery.recipientHash === recipientHash;
    outcome = authorized
      ? { authorized: true, reason: '' }
      : { authorized: false, reason: 'newsletter_confirmation_no_longer_authorized' };
  });
  return outcome;
}

async function sendConfirmationEmail({ uid, email, locale, token, tokenHash }) {
  const rendered = renderNewsletterConfirmation({ token, locale });
  const recipientHash = newsletterRecipientHash(email);
  const [{ user }, deletionSnapshot, suppressionSnapshot] = await Promise.all([
    authStatus(uid),
    privacyDeletionJobDoc(uid).get(),
    SUPPRESSION_DOC(recipientHash).get(),
  ]);
  const currentEmail = String(user?.email || '').trim().toLowerCase();
  const reason = deletionSnapshot.exists ? 'account_deletion_pending'
    : !user ? 'account_deleted'
      : user.disabled ? 'account_disabled'
        : user.emailVerified !== true ? 'verified_email_required'
          : currentEmail !== String(email || '').trim().toLowerCase()
            || newsletterRecipientHash(currentEmail) !== recipientHash
            ? 'auth_email_changed'
            : '';
  if (reason) {
    await cancelPendingConfirmation(uid, tokenHash, reason);
    throw httpError('newsletter_confirmation_recipient_ineligible', 409);
  }
  // This is intentionally the final local read before the provider call. A
  // bounce/complaint can arrive after the subscription transaction claimed a
  // token; it must fence even the double-opt-in message if it lands first.
  if (suppressionSnapshot.exists) {
    await fenceRecipientHash(recipientHash, 'recipient_suppressed', {
      eventAt: new Date(),
    });
    await settleConfirmationSend({
      uid,
      tokenHash,
      state: 'suppressed',
      failureCode: 'recipient_suppressed',
    });
    throw httpError('recipient_suppressed', 409);
  }
  const finalAuthorization = await authorizeConfirmationProviderCall({
    uid,
    tokenHash,
    recipientHash,
  });
  if (!finalAuthorization.authorized) {
    if (finalAuthorization.reason === 'recipient_suppressed') {
      await fenceRecipientHash(recipientHash, 'recipient_suppressed', { eventAt: new Date() });
      await settleConfirmationSend({
        uid,
        tokenHash,
        state: 'suppressed',
        failureCode: 'recipient_suppressed',
      });
      throw httpError('recipient_suppressed', 409);
    }
    await cancelPendingConfirmation(uid, tokenHash, finalAuthorization.reason);
    throw httpError('newsletter_confirmation_recipient_ineligible', 409);
  }
  let response;
  try {
    response = await resendClient().emails.send({
      from: requireNewsletterReady().sender,
      to: email,
      replyTo: HABLAYA_SUPPORT_EMAIL,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      tags: [
        { name: 'campaign', value: 'newsletter-double-opt-in' },
        { name: 'consent_version', value: NEWSLETTER_CONSENT_VERSION },
        { name: 'delivery_key', value: tokenHash },
      ],
    }, { idempotencyKey: `newsletter-optin-${tokenHash}` });
  } catch (error) {
    await settleConfirmationSend({
      uid,
      tokenHash,
      state: 'uncertain',
      failureCode: String(error?.name || 'provider_transport_error').slice(0, 80),
    });
    throw httpError('newsletter_confirmation_delivery_uncertain', 502);
  }
  if (response?.error || !response?.data?.id) {
    const status = Number(response?.error?.statusCode || response?.error?.status || 0);
    await settleConfirmationSend({
      uid,
      tokenHash,
      state: status > 0 ? 'failed' : 'uncertain',
      failureCode: String(response?.error?.name || 'provider_response_invalid').slice(0, 80),
    });
    throw httpError(status > 0 ? 'newsletter_confirmation_delivery_failed' : 'newsletter_confirmation_delivery_uncertain', 502);
  }
  await settleConfirmationSend({ uid, tokenHash, state: 'sent', providerId: response.data.id });
}

export async function requestNewsletterSubscription(uid, input = {}) {
  requireNewsletterReady();
  if (String(input.consentVersion || '') !== NEWSLETTER_CONSENT_VERSION) {
    throw httpError('newsletter_consent_version_required', 400, {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
    });
  }
  const locale = normalizeLocale(input.locale);
  const authUser = await eligibleAuthUser(uid);
  const email = String(authUser.email).trim().toLowerCase();
  const recipientHash = newsletterRecipientHash(email);
  const priorConsentSnapshot = await CONSENT_DOC(uid).get();
  const priorConsent = priorConsentSnapshot.exists ? (priorConsentSnapshot.data() || {}) : null;
  const priorContactId = String(
    priorConsent?.providerContactId || priorConsent?.pendingProviderContactId || '',
  );
  if (priorConsent?.state === 'unsubscribed'
    && priorConsent.recipientHash === recipientHash
    && (priorContactId || priorConsent.recipientHash)
    && priorConsent.projectionState !== 'opted_out') {
    // Do not issue a new DOI while a withdrawal for this same provider
    // identity can still be claimed or in flight. The old worker must first
    // prove both delivery controls stopped and settle projectionState.
    throw httpError('newsletter_previous_recipient_cleanup_pending', 503);
  }
  if (priorConsent?.state === 'unsubscribed'
    && priorConsent.recipientHash === recipientHash
    && priorContactId
    && priorConsent.projectionState === 'opted_out') {
    // A previous withdrawal removed the managed segment. Retire that inert
    // provider contact before issuing a new DOI so confirmation can create the
    // replacement atomically as unsubscribed+segmented without add/reactivate.
    try {
      await deleteNewsletterResendContact({ contactId: priorContactId });
      await CONTACT_DOC(priorContactId).set({
        state: 'deleted',
        sweepReason: 'fresh_double_opt_in_requested',
        sweptAt: new Date(),
        updatedAt: new Date(),
      }, { merge: true });
    } catch {
      throw httpError('newsletter_previous_recipient_cleanup_pending', 503);
    }
  }
  if (priorConsent?.recipientHash && priorConsent.recipientHash !== recipientHash) {
    const stale = ['pending', 'subscribed'].includes(priorConsent.state)
      ? await queueIneligibleNewsletterConsent(uid, {
          expectedRecipientHash: priorConsent.recipientHash,
          expectedContactId: priorConsent.providerContactId || priorConsent.pendingProviderContactId || '',
          reason: 'auth_email_changed',
        })
      : {
          contactId: priorConsent.projectionState === 'opted_out'
            ? ''
            : String(
                priorConsent.providerContactId
                || priorConsent.pendingProviderContactId
                || priorConsent.staleProviderContactId
                || '',
              ),
          recipientHash: priorConsent.recipientHash,
          reason: 'auth_email_changed',
        };
    if (stale?.contactId) {
      try {
        await deprojectProviderContact({ contactId: stale.contactId });
        await completeDeprojection(uid, stale.contactId);
      } catch (error) {
        throw httpError('newsletter_previous_recipient_cleanup_pending', 503);
      }
    }
  }
  const token = createConfirmationToken();
  const tokenHash = sha256(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TOKEN_TTL_MS);
  let claim = null;

  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const ownerRef = OWNER_DOC(recipientHash);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const suppressionSnapshot = await tx.get(suppressionRef);
    await tx.get(ownerRef);
    if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
    const current = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;

    if (suppressionSnapshot.exists) {
      tx.set(consentRef, {
        purpose: PURPOSE,
        consentVersion: NEWSLETTER_CONSENT_VERSION,
        state: 'suppressed',
        recipientHash,
        locale,
        stopReason: 'recipient_suppressed',
        suppressedAt: now,
        updatedAt: now,
      }, { merge: true });
      tx.set(ownerRef, { uid, recipientHash, updatedAt: now }, { merge: true });
      recordExternalRefInTransaction(tx, uid, { path: ownerRef.path, kind: 'newsletter_recipient_owner' });
      recordExternalRefInTransaction(tx, uid, {
        path: suppressionRef.path,
        kind: 'email_suppression_tombstone',
      });
      claim = { status: 'unsubscribed', suppressed: true, emailVerified: true };
      return;
    }

    const currentContactId = String(
      current?.providerContactId || current?.pendingProviderContactId || '',
    );
    if (current?.state === 'unsubscribed'
      && current.recipientHash === recipientHash
      && (currentContactId || current.recipientHash)
      && current.projectionState !== 'opted_out') {
      // The earlier read is only a fast preflight. Reassert the invariant in
      // this transaction so a newer withdrawal cannot be overwritten by an
      // opt-in request that started before its provider cleanup was claimed.
      throw httpError('newsletter_previous_recipient_cleanup_pending', 503);
    }

    if (current?.state === 'subscribed' && current.recipientHash === recipientHash) {
      claim = { status: 'subscribed', emailVerified: true, replay: true };
      return;
    }

    let currentDelivery = null;
    if (current?.state === 'pending' && current.recipientHash === recipientHash
      && current.pendingTokenHash && dateMillis(current.pendingTokenExpiresAt) > now.getTime()) {
      const currentDeliverySnapshot = await tx.get(DELIVERY_DOC(current.pendingTokenHash));
      currentDelivery = currentDeliverySnapshot.exists ? (currentDeliverySnapshot.data() || {}) : null;
      if (currentDelivery?.state !== 'failed') {
        claim = { status: 'pending', emailVerified: true, replay: true };
        return;
      }
    }

    const tokenRef = TOKEN_DOC(tokenHash);
    const deliveryRef = DELIVERY_DOC(tokenHash);
    const previousTokenRef = current?.pendingTokenHash ? TOKEN_DOC(current.pendingTokenHash) : null;
    const previousTokenSnapshot = previousTokenRef ? await tx.get(previousTokenRef) : null;
    const tokenSnapshot = await tx.get(tokenRef);
    const deliverySnapshot = await tx.get(deliveryRef);
    if (tokenSnapshot.exists || deliverySnapshot.exists) throw httpError('newsletter_token_collision', 500);

    if (previousTokenSnapshot?.exists && previousTokenSnapshot.data()?.state === 'pending') {
      tx.set(previousTokenRef, { state: 'superseded', supersededAt: now, updatedAt: now }, { merge: true });
    }

    const staleContactId = current?.recipientHash && current.recipientHash !== recipientHash
      && current.projectionState !== 'opted_out'
      ? String(
          current.providerContactId
          || current.pendingProviderContactId
          || current.staleProviderContactId
          || '',
        )
      : '';
    const staleRecipientHash = staleContactId ? current.recipientHash : null;
    tx.set(tokenRef, {
      uid,
      purpose: PURPOSE,
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      recipientHash,
      state: 'pending',
      createdAt: now,
      expiresAt,
      updatedAt: now,
    }, { merge: false });
    tx.set(deliveryRef, {
      uid,
      purpose: PURPOSE,
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      recipientHash,
      state: 'claimed',
      createdAt: now,
      updatedAt: now,
    }, { merge: false });
    tx.set(consentRef, {
      purpose: PURPOSE,
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      consentSource: REQUEST_SOURCE,
      state: 'pending',
      locale,
      recipientHash,
      pendingTokenHash: tokenHash,
      pendingTokenExpiresAt: expiresAt,
      confirmationDeliveryState: 'claimed',
      confirmationTokenHash: null,
      requestedAt: now,
      unsubscribedAt: null,
      providerContactId: null,
      pendingProviderContactId: null,
      staleProviderContactId: staleContactId || null,
      staleRecipientHash,
      stopReason: null,
      updatedAt: now,
    }, { merge: true });
    tx.set(ownerRef, { uid, recipientHash, updatedAt: now }, { merge: true });
    recordExternalRefInTransaction(tx, uid, { path: tokenRef.path, kind: 'newsletter_confirmation_token' });
    recordExternalRefInTransaction(tx, uid, { path: deliveryRef.path, kind: 'newsletter_confirmation_delivery' });
    recordExternalRefInTransaction(tx, uid, { path: ownerRef.path, kind: 'newsletter_recipient_owner' });
    recordConsentEvent(tx, uid, `request-${tokenHash}`, {
      type: 'opt_in_requested',
      source: REQUEST_SOURCE,
      recipientHash,
      locale,
      occurredAt: now,
    });
    if (staleContactId) {
      queueProjection(tx, uid, {
        desiredState: 'unsubscribed',
        recipientHash: staleRecipientHash,
        contactId: staleContactId,
        projectionGeneration: current?.projectionGeneration,
        now,
      });
    }
    claim = {
      status: 'pending',
      emailVerified: true,
      replay: false,
      shouldSend: true,
      token,
      tokenHash,
      staleContactId,
    };
  });

  if (!claim?.shouldSend) return claim;
  if (claim.staleContactId) {
    try {
      await deprojectProviderContact({ contactId: claim.staleContactId });
    } catch (error) {
      console.warn('[newsletter] stale contact deprojection queued', error?.message || error);
    }
  }
  await sendConfirmationEmail({ uid, email, locale, token: claim.token, tokenHash: claim.tokenHash });
  return { status: 'pending', emailVerified: true, replay: false, confirmation: 'sent' };
}

export async function inspectNewsletterConfirmationToken(token) {
  let hash;
  try {
    hash = confirmationTokenHash(token);
  } catch {
    return { status: 'unavailable' };
  }
  const snapshot = await TOKEN_DOC(hash).get();
  if (!snapshot.exists) return { status: 'unavailable' };
  const data = snapshot.data() || {};
  if (data.state === 'consumed') return { status: 'confirmed' };
  if (data.state !== 'pending') return { status: 'unavailable' };
  if (dateMillis(data.expiresAt) <= Date.now()) return { status: 'expired' };
  return { status: 'pending' };
}

async function settleProjectedContact(uid, recipientHash, contactId) {
  const now = new Date();
  const outcome = { keep: false, deletionPending: false };
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const contactRef = CONTACT_DOC(contactId);
    const reservationRef = CONTACT_RESERVATION_DOC(recipientHash);
    const deletionRef = privacyDeletionJobDoc(uid);
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const consentSnapshot = await tx.get(consentRef);
    const contactSnapshot = await tx.get(contactRef);
    await tx.get(reservationRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const suppressionSnapshot = await tx.get(suppressionRef);
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    if (deletionSnapshot.exists) {
      outcome.deletionPending = true;
      return;
    }
    const contact = contactSnapshot.exists ? (contactSnapshot.data() || {}) : null;
    if (suppressionSnapshot.exists
      || consent?.state !== 'subscribed' || consent.recipientHash !== recipientHash
      || consentForbidsActivation(consent)
      || !contact || contact.uid !== uid || contact.contactId !== contactId
      || contact.recipientHash !== recipientHash || contact.state !== 'projecting'
      || contact.projectionGeneration !== consent.projectionGeneration
      || mappingForbidsActivation(contact)) {
      return;
    }
    outcome.keep = true;
    const ownerRef = OWNER_DOC(recipientHash);
    tx.set(contactRef, {
      uid,
      contactId,
      recipientHash,
      state: 'active',
      ...(contact?.state === 'projecting' ? {
        selfProjectionCompletedAt: now,
        selfProjectionGuardUntil: new Date(Math.min(
          dateMillis(contact.selfProjectionGuardUntil) || now.getTime(),
          dateMillis(contact.selfProjectionStartedAt) + CONTACT_SELF_PROJECTION_GUARD_MS,
        )),
      } : {}),
      updatedAt: now,
    }, { merge: true });
    tx.set(ownerRef, { uid, recipientHash, updatedAt: now }, { merge: true });
    tx.set(consentRef, {
      providerContactId: contactId,
      pendingProviderContactId: null,
      staleProviderContactId: null,
      staleRecipientHash: null,
      projectionState: 'projected',
      projectedAt: now,
      updatedAt: now,
    }, { merge: true });
    invalidateProviderCensusInTransaction(tx, 'newsletter_contact_projection_settled', now);
    tx.delete(reservationRef);
    tx.delete(PROJECTION_DOC(uid));
    recordExternalRefInTransaction(tx, uid, { path: contactRef.path, kind: 'newsletter_resend_contact' });
    recordExternalRefInTransaction(tx, uid, { path: ownerRef.path, kind: 'newsletter_recipient_owner' });
  });
  return outcome;
}

async function revalidateProjectedContact(contactId) {
  const snapshot = await CONTACT_DOC(contactId).get();
  if (!snapshot.exists) throw httpError('newsletter_contact_mapping_missing', 503);
  return validateNewsletterContact(snapshot.data() || {});
}

export async function projectNewsletterContact(uid) {
  requireNewsletterReady();
  const authUser = await eligibleAuthUser(uid);
  const email = String(authUser.email).trim().toLowerCase();
  const recipientHash = newsletterRecipientHash(email);
  const [consentSnapshot, deletionSnapshot, suppressionSnapshot] = await Promise.all([
    CONSENT_DOC(uid).get(),
    privacyDeletionJobDoc(uid).get(),
    SUPPRESSION_DOC(recipientHash).get(),
  ]);
  const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
  if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
  if (suppressionSnapshot.exists) throw httpError('recipient_suppressed', 409);
  if (consent?.state !== 'subscribed' || consent.recipientHash !== recipientHash
    || consentForbidsActivation(consent)) {
    throw httpError('newsletter_not_subscribed', 409);
  }
  const contactId = await upsertProviderContact(uid, email, recipientHash);
  let beforeSettlement;
  try {
    beforeSettlement = await revalidateProjectedContact(contactId);
  } catch (error) {
    await deprojectProviderContact({ contactId });
    throw error;
  }
  if (!['in_progress', 'eligible'].includes(beforeSettlement?.state)) {
    return { state: 'cancelled' };
  }
  const settlement = await settleProjectedContact(uid, recipientHash, contactId);
  if (!settlement.keep) {
    if (settlement.deletionPending) await deleteNewsletterResendContact({ contactId });
    else await deprojectProviderContact({ contactId });
    return { state: 'cancelled' };
  }
  let afterSettlement;
  try {
    afterSettlement = await revalidateProjectedContact(contactId);
  } catch (error) {
    await deprojectProviderContact({ contactId });
    throw error;
  }
  if (afterSettlement?.state !== 'eligible') return { state: 'cancelled' };
  return { state: 'projected', contactId };
}

export async function confirmNewsletterToken(token) {
  requireNewsletterReady();
  const tokenHash = confirmationTokenHash(token);
  const tokenSnapshot = await TOKEN_DOC(tokenHash).get();
  if (!tokenSnapshot.exists) throw httpError('invalid_confirmation_token', 400);
  const tokenData = tokenSnapshot.data() || {};
  const uid = String(tokenData.uid || '');
  if (!uid) throw httpError('invalid_confirmation_token', 400);
  const authUser = await eligibleAuthUser(uid);
  const recipientHash = newsletterRecipientHash(authUser.email);
  if (recipientHash !== tokenData.recipientHash) throw httpError('confirmation_recipient_changed', 409);
  const now = new Date();
  let outcome = null;

  await db().runTransaction(async (tx) => {
    const tokenRef = TOKEN_DOC(tokenHash);
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const ownerRef = OWNER_DOC(recipientHash);
    const liveTokenSnapshot = await tx.get(tokenRef);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const suppressionSnapshot = await tx.get(suppressionRef);
    await tx.get(ownerRef);
    if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
    if (!liveTokenSnapshot.exists) throw httpError('invalid_confirmation_token', 400);
    const liveToken = liveTokenSnapshot.data() || {};
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;

    if (liveToken.state === 'consumed') {
      outcome = consent?.state === 'subscribed' && consent.recipientHash === recipientHash
        ? {
            status: 'subscribed',
             emailVerified: true,
             replay: true,
             projection: consent.projectionState || 'pending',
             // The bearer is single-use. A replay may report the durable
             // state, but only the request that consumed the token may start
             // the inline provider projection; retries belong to the leased
             // reconciliation queue.
             shouldProject: false,
           }
        : publicStatus(consent, true);
      return;
    }
    if (liveToken.state !== 'pending') throw httpError('confirmation_token_unavailable', 409);
    if (dateMillis(liveToken.expiresAt) <= now.getTime()) throw httpError('confirmation_token_expired', 410);
    if (liveToken.uid !== uid || liveToken.recipientHash !== recipientHash
      || liveToken.purpose !== PURPOSE || liveToken.consentVersion !== NEWSLETTER_CONSENT_VERSION
      || consent?.state !== 'pending' || consent.pendingTokenHash !== tokenHash
      || consent.recipientHash !== recipientHash) {
      throw httpError('confirmation_token_mismatch', 409);
    }
    if (suppressionSnapshot.exists) {
      tx.set(tokenRef, { state: 'consumed', consumedAt: now, updatedAt: now }, { merge: true });
      tx.set(consentRef, {
        state: 'suppressed',
        stopReason: 'recipient_suppressed',
        suppressedAt: now,
        pendingTokenHash: null,
        pendingTokenExpiresAt: null,
        updatedAt: now,
      }, { merge: true });
      outcome = { status: 'unsubscribed', emailVerified: true, suppressed: true };
      return;
    }

    tx.set(tokenRef, { state: 'consumed', consumedAt: now, updatedAt: now }, { merge: true });
    tx.set(consentRef, {
      state: 'subscribed',
      activationForbidden: false,
      reconsentRequired: false,
      confirmationTokenHash: tokenHash,
      consentConfirmedAt: now,
      confirmationSource: 'double_opt_in_email',
      unsubscribedAt: null,
      pendingTokenHash: null,
      pendingTokenExpiresAt: null,
      projectionState: 'pending',
      stopReason: null,
      updatedAt: now,
    }, { merge: true });
    tx.set(ownerRef, { uid, recipientHash, updatedAt: now }, { merge: true });
    queueProjection(tx, uid, {
      desiredState: 'subscribed',
      recipientHash,
      projectionGeneration: consent.projectionGeneration,
      now,
    });
    recordExternalRefInTransaction(tx, uid, { path: ownerRef.path, kind: 'newsletter_recipient_owner' });
    recordConsentEvent(tx, uid, `confirm-${tokenHash}`, {
      type: 'opt_in_confirmed',
      source: 'double_opt_in_email',
      recipientHash,
      locale: consent.locale || 'en',
      occurredAt: now,
    });
    outcome = { status: 'subscribed', emailVerified: true, replay: false, shouldProject: true };
  });

  if (!outcome?.shouldProject) return outcome;
  try {
    const projection = await projectNewsletterContact(uid);
    return { status: 'subscribed', emailVerified: true, replay: outcome.replay, projection: projection.state };
  } catch (error) {
    console.error('[newsletter] contact projection queued', error?.message || error);
    const consentSnapshot = await CONSENT_DOC(uid).get();
    const status = publicStatus(
      consentSnapshot.exists ? (consentSnapshot.data() || {}) : null,
      true,
    );
    return { ...status, replay: outcome.replay };
  }
}

async function completeDeprojection(uid, contactId = '') {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const projectionRef = PROJECTION_DOC(uid);
    const consentSnapshot = await tx.get(consentRef);
    const projectionSnapshot = await tx.get(projectionRef);
    if (consentSnapshot.exists && consentSnapshot.data()?.state !== 'subscribed') {
      const consent = consentSnapshot.data() || {};
      const pendingContactId = String(consent.pendingProviderContactId || '');
      const staleContactId = String(consent.staleProviderContactId || '');
      tx.set(consentRef, {
        projectionState: 'opted_out',
        providerContactId: contactId || consent.providerContactId || pendingContactId || null,
        ...(!contactId || pendingContactId === contactId ? { pendingProviderContactId: null } : {}),
        ...(!contactId || staleContactId === contactId ? {
          staleProviderContactId: null,
          staleRecipientHash: null,
        } : {}),
        updatedAt: now,
      }, { merge: true });
      const projection = projectionSnapshot.exists ? (projectionSnapshot.data() || {}) : null;
      if (projection?.desiredState === 'unsubscribed'
        && (!contactId || !projection.contactId || projection.contactId === contactId)) {
        tx.delete(projectionRef);
      }
    }
  });
}

export async function unsubscribeNewsletter(uid) {
  const now = new Date();
  const consentEventId = `withdraw-${randomBytes(12).toString('hex')}`;
  let projection = null;
  let replayProjection = '';
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    if (deletionSnapshot.exists) throw httpError('account_deletion_pending', 409);
    const current = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    const currentContactId = String(
      current?.providerContactId
      || current?.pendingProviderContactId
      || current?.staleProviderContactId
      || '',
    );
    const currentRecipientHash = current?.recipientHash || null;
    if (['unsubscribed', 'suppressed'].includes(current?.state)) {
      if (current.projectionState === 'opted_out' || (!currentContactId && !currentRecipientHash)) {
        if (current.projectionState !== 'opted_out') {
          tx.set(consentRef, { projectionState: 'opted_out', updatedAt: now }, { merge: true });
        }
        replayProjection = 'opted_out';
        return;
      }
      const existingProjection = await tx.get(PROJECTION_DOC(uid));
      if (!existingProjection.exists) {
        queueProjection(tx, uid, {
          desiredState: 'unsubscribed',
          recipientHash: currentRecipientHash,
          contactId: currentContactId,
          projectionGeneration: current.projectionGeneration,
          now,
        });
      }
      replayProjection = 'pending';
      return;
    }
    let pendingTokenSnapshot = null;
    if (current?.pendingTokenHash) pendingTokenSnapshot = await tx.get(TOKEN_DOC(current.pendingTokenHash));
    if (pendingTokenSnapshot?.exists && pendingTokenSnapshot.data()?.state === 'pending') {
      tx.set(pendingTokenSnapshot.ref || TOKEN_DOC(current.pendingTokenHash), {
        state: 'superseded',
        supersededAt: now,
        updatedAt: now,
      }, { merge: true });
    }
    const recipientHash = currentRecipientHash;
    const contactId = currentContactId;
    tx.set(consentRef, {
      purpose: PURPOSE,
      consentVersion: current?.consentVersion || NEWSLETTER_CONSENT_VERSION,
      state: 'unsubscribed',
      stopReason: 'user_request',
      unsubscribedAt: now,
      firstUnsubscribedAt: current?.firstUnsubscribedAt || current?.unsubscribedAt || now,
      lastUnsubscribedAt: now,
      pendingTokenHash: null,
      pendingTokenExpiresAt: null,
      pendingProviderContactId: contactId || null,
      projectionState: contactId || recipientHash ? 'pending' : 'opted_out',
      updatedAt: now,
    }, { merge: true });
    if (contactId || recipientHash) {
      queueProjection(tx, uid, {
        desiredState: 'unsubscribed',
        recipientHash,
        contactId,
        projectionGeneration: current?.projectionGeneration,
        now,
      });
      projection = { contactId, recipientHash };
    }
    recordConsentEvent(tx, uid, consentEventId, {
      type: 'withdrawn',
      source: 'settings_explicit_withdrawal',
      reason: 'user_request',
      recipientHash,
      occurredAt: now,
    });
  });

  if (replayProjection) {
    return {
      status: 'unsubscribed',
      emailVerified: (await authStatus(uid)).emailVerified,
      projection: replayProjection,
      replay: true,
    };
  }
  if (!projection) return { status: 'unsubscribed', emailVerified: (await authStatus(uid)).emailVerified, projection: 'opted_out' };
  let email = '';
  try {
    const auth = await authStatus(uid);
    email = auth.user?.email || '';
  } catch {
    // A stored provider id is sufficient to opt out; reconciliation retries.
  }
  try {
    await deprojectProviderContact({
      contactId: projection.contactId,
      email,
      expectedRecipientHash: projection.recipientHash,
    });
    await completeDeprojection(uid, projection.contactId);
    return { status: 'unsubscribed', emailVerified: (await authStatus(uid)).emailVerified, projection: 'opted_out' };
  } catch (error) {
    console.error('[newsletter] unsubscribe projection queued', error?.message || error);
    return { status: 'unsubscribed', emailVerified: (await authStatus(uid)).emailVerified, projection: 'pending' };
  }
}

async function fenceRecipientHash(recipientHash, reason, {
  providerEventId = '',
  providerId = '',
  eventAt = new Date(),
} = {}) {
  if (!/^[a-f0-9]{64}$/.test(recipientHash)) return { ignored: true };
  const now = new Date();
  let outcome = { ignored: false, suppressed: true, mapped: false };
  await db().runTransaction(async (tx) => {
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const ownerRef = OWNER_DOC(recipientHash);
    const suppressionSnapshot = await tx.get(suppressionRef);
    const ownerSnapshot = await tx.get(ownerRef);
    const suppression = suppressionSnapshot.exists ? (suppressionSnapshot.data() || {}) : null;
    const uid = ownerSnapshot.exists ? String(ownerSnapshot.data()?.uid || '') : '';
    const consentRef = uid ? CONSENT_DOC(uid) : null;
    const projectionRef = uid ? PROJECTION_DOC(uid) : null;
    const retentionRef = uid ? RETENTION_DOC(uid) : null;
    const retentionQueueRef = uid ? RETENTION_QUEUE_DOC(uid) : null;
    const deletionRef = uid ? privacyDeletionJobDoc(uid) : null;
    const consentSnapshot = consentRef ? await tx.get(consentRef) : null;
    const retentionSnapshot = retentionRef ? await tx.get(retentionRef) : null;
    const retentionQueueSnapshot = retentionQueueRef ? await tx.get(retentionQueueRef) : null;
    const deletionSnapshot = deletionRef ? await tx.get(deletionRef) : null;

    tx.set(suppressionRef, {
      recipientHash,
      firstReason: suppression?.firstReason || reason,
      firstSuppressedAt: suppression?.firstSuppressedAt || eventAt,
      latestReason: reason,
      latestSuppressedAt: eventAt,
      ...(providerEventId ? { providerEventId } : {}),
      ...(providerId ? { providerId } : {}),
      updatedAt: now,
    }, { merge: true });
    invalidateProviderCensusInTransaction(tx, reason, now);
    if (!uid || deletionSnapshot?.exists) return;
    outcome = { ignored: false, suppressed: true, mapped: true, uid };
    recordExternalRefInTransaction(tx, uid, {
      path: suppressionRef.path,
      kind: 'email_suppression_tombstone',
    });
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    if (consent?.recipientHash === recipientHash
      && ['pending', 'subscribed'].includes(consent.state)) {
      tx.set(consentRef, {
        state: 'suppressed',
        stopReason: reason,
        suppressedAt: eventAt,
        firstSuppressedAt: consent.firstSuppressedAt || consent.suppressedAt || eventAt,
        lastSuppressedAt: eventAt,
        pendingTokenHash: null,
        pendingTokenExpiresAt: null,
        projectionState: 'pending',
        updatedAt: now,
      }, { merge: true });
      queueProjection(tx, uid, {
        desiredState: 'unsubscribed',
        recipientHash,
        contactId: consent.providerContactId || consent.pendingProviderContactId || null,
        projectionGeneration: consent.projectionGeneration,
        now,
      });
      recordConsentEvent(
        tx,
        uid,
        `suppressed-${sha256(providerEventId || `${reason}:${recipientHash}:${eventAt.toISOString()}`)}`,
        {
          type: 'suppressed',
          source: 'resend_email_webhook',
          reason,
          recipientHash,
          occurredAt: eventAt,
        },
      );
    }
    const retention = retentionSnapshot.exists ? (retentionSnapshot.data() || {}) : null;
    if (retention?.recipientHash === recipientHash
      && ['active', 'paused', 'completed'].includes(retention.state)) {
      tx.set(retentionRef, {
        state: 'suppressed',
        stopReason: reason,
        suppressedAt: eventAt,
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      if (retentionQueueSnapshot.exists
        && retentionQueueSnapshot.data()?.recipientHash === recipientHash) {
        tx.delete(retentionQueueRef);
      }
    }
    recordExternalRefInTransaction(tx, uid, { path: projectionRef.path, kind: 'newsletter_projection_queue' });
  });
  return outcome;
}

function eventRecipients(event) {
  if (event?.type === 'suppression.added') return [event?.data?.email];
  const recipients = Array.isArray(event?.data?.to) ? event.data.to : [event?.data?.to];
  return recipients.map((value) => String(value || '').trim().toLowerCase()).filter(Boolean);
}

function providerEventTime(event) {
  const isContactEvent = String(event?.type || '').startsWith('contact.');
  const raw = isContactEvent
    ? (event?.data?.updated_at || event?.created_at || event?.data?.created_at)
    : (event?.created_at || event?.data?.created_at);
  const millis = dateMillis(raw);
  return millis ? new Date(millis) : new Date();
}

function isBoundedSelfProjectionEvent(mapping, eventAt, now = new Date()) {
  const startedAt = dateMillis(mapping?.selfProjectionStartedAt);
  if (!startedAt) return false;
  const completedAt = dateMillis(mapping?.selfProjectionCompletedAt);
  const configuredGuardUntil = dateMillis(mapping?.selfProjectionGuardUntil);
  const hardGuardUntil = startedAt + CONTACT_SELF_PROJECTION_GUARD_MS;
  const eventMillis = dateMillis(eventAt);
  if (!eventMillis || eventMillis < startedAt) return false;

  if (completedAt) {
    // Provider events can arrive much later, but their signed data.updated_at
    // still identifies whether they came from this exact projection window.
    return eventMillis <= Math.min(completedAt, hardGuardUntil);
  }

  // Attribution survives a crashed process: a signed event created inside the
  // hard projection window remains attributable after the retry lease expires.
  // The caller uses the live guard only to decide whether to ask for a retry.
  const attributionUntil = Math.min(configuredGuardUntil || hardGuardUntil, hardGuardUntil);
  return eventMillis <= attributionUntil;
}

function isSelfStagingEvent(mapping, eventAt) {
  const startedAt = dateMillis(mapping?.selfStagingStartedAt);
  const completedAt = dateMillis(
    mapping?.selfStagingCompletedAt || mapping?.selfProjectionStartedAt,
  );
  const eventMillis = dateMillis(eventAt);
  if (!startedAt || !eventMillis || eventMillis < startedAt) return false;
  return !completedAt || eventMillis < completedAt;
}

function isBoundedSelfDeprojectionEvent(mapping, eventAt, now = new Date()) {
  const startedAt = dateMillis(mapping?.selfDeprojectionStartedAt);
  if (!startedAt) return false;
  const completedAt = dateMillis(mapping?.selfDeprojectionCompletedAt);
  const configuredGuardUntil = dateMillis(mapping?.selfDeprojectionGuardUntil);
  const hardGuardUntil = startedAt + CONTACT_SELF_DEPROJECTION_GUARD_MS;
  const eventMillis = dateMillis(eventAt);
  if (!eventMillis || eventMillis < startedAt) return false;

  if (completedAt) return eventMillis <= Math.min(completedAt, hardGuardUntil);

  const liveGuardUntil = Math.min(configuredGuardUntil || 0, hardGuardUntil);
  return liveGuardUntil > 0
    && now.getTime() <= liveGuardUntil
    && eventMillis <= liveGuardUntil;
}

async function applyNewsletterEmailEvent(event, eventId) {
  const type = String(event?.type || '');
  const newsletterTagged = event?.data?.tags?.campaign === 'newsletter-double-opt-in';
  if (!STOP_EMAIL_EVENT_TYPES.has(type) && !newsletterTagged) return { ignored: true };
  const providerId = String(event?.data?.email_id || event?.data?.source_id || '');
  const eventAt = providerEventTime(event);
  const suppressions = [];
  if (STOP_EMAIL_EVENT_TYPES.has(type)) {
    for (const email of eventRecipients(event)) {
      suppressions.push(await fenceRecipientHash(newsletterRecipientHash(email), type, {
        providerEventId: eventId,
        providerId,
        eventAt,
      }));
    }
  }
  if (type === 'suppression.added') return { ignored: false, suppressed: true, recipients: suppressions.length };
  if (!providerId) return { ignored: suppressions.length === 0, suppressed: suppressions.length > 0 };

  let providerSnapshot = await PROVIDER_DELIVERY_DOC(providerId).get();
  let mapping = providerSnapshot.exists ? (providerSnapshot.data() || {}) : null;
  let fromTags = false;
  if (!mapping && event?.data?.tags?.campaign === 'newsletter-double-opt-in') {
    const tokenHash = String(event?.data?.tags?.delivery_key || '');
    if (!/^[a-f0-9]{64}$/.test(tokenHash)) throw httpError('newsletter_provider_mapping_pending', 503);
    const deliverySnapshot = await DELIVERY_DOC(tokenHash).get();
    const delivery = deliverySnapshot.exists ? (deliverySnapshot.data() || {}) : null;
    if (!delivery?.uid || delivery.recipientHash == null) throw httpError('newsletter_provider_mapping_pending', 503);
    mapping = { uid: delivery.uid, tokenHash, recipientHash: delivery.recipientHash };
    fromTags = true;
  }
  if (!mapping) return { ignored: suppressions.length === 0, suppressed: suppressions.length > 0 };

  const now = new Date();
  let outcome = { ignored: false, state: type === 'email.delivered' ? 'delivered' : type === 'email.failed' ? 'failed' : 'suppressed' };
  await db().runTransaction(async (tx) => {
    const deliveryRef = DELIVERY_DOC(mapping.tokenHash);
    const providerRef = PROVIDER_DELIVERY_DOC(providerId);
    const deliverySnapshot = await tx.get(deliveryRef);
    const liveProviderSnapshot = await tx.get(providerRef);
    if (!deliverySnapshot.exists) throw httpError('newsletter_delivery_mapping_pending', 503);
    const delivery = deliverySnapshot.data() || {};
    if (delivery.uid !== mapping.uid || delivery.recipientHash !== mapping.recipientHash) {
      throw httpError('newsletter_provider_mapping_invalid', 503);
    }
    if (eventId && delivery.providerEventId === eventId) {
      outcome = { ignored: false, duplicate: true, state: delivery.state || outcome.state };
      return;
    }
    const priorAt = dateMillis(delivery.providerEventAt);
    const terminal = delivery.state === 'suppressed';
    if (terminal || priorAt > eventAt.getTime()) {
      outcome = { ignored: false, stale: true, state: delivery.state || outcome.state };
      return;
    }
    if (!liveProviderSnapshot.exists && fromTags) {
      tx.set(providerRef, {
        uid: mapping.uid,
        tokenHash: mapping.tokenHash,
        recipientHash: mapping.recipientHash,
        createdAt: now,
      }, { merge: false });
      recordExternalRefInTransaction(tx, mapping.uid, {
        path: providerRef.path,
        kind: 'newsletter_provider_delivery',
      });
    }
    tx.set(deliveryRef, {
      state: outcome.state,
      providerEvent: type,
      providerEventAt: eventAt,
      providerEventReceivedAt: now,
      ...(eventId ? { providerEventId: eventId } : {}),
      updatedAt: now,
    }, { merge: true });
  });
  return outcome;
}

async function providerContactProjectionState(contactId, expectedRecipientHash = '') {
  const client = resendClient();
  const { segmentId } = providerSettings();
  const contactResponse = await client.contacts.get({ id: contactId });
  const contactStatus = Number(
    contactResponse?.error?.statusCode || contactResponse?.error?.status || 0,
  );
  if (contactResponse?.error && contactStatus === 404) {
    return {
      exists: false,
      emailMatches: false,
      unsubscribed: true,
      segmentMember: false,
    };
  }
  providerError(contactResponse, 'contact_get');

  const segments = [];
  const seenCursors = new Set();
  let after = '';
  let hasMore = true;
  let pages = 0;
  while (hasMore && pages < 20) {
    const segmentsResponse = await client.contacts.segments.list({
      contactId,
      limit: 100,
      ...(after ? { after } : {}),
    });
    const segmentsStatus = Number(segmentsResponse?.error?.statusCode || segmentsResponse?.error?.status || 0);
    if (segmentsResponse?.error && segmentsStatus === 404) {
      return {
        exists: false,
        emailMatches: false,
        unsubscribed: true,
        segmentMember: false,
      };
    }
    providerError(segmentsResponse, 'contact_segments_list');
    const page = segmentsResponse?.data;
    if (!page || !Array.isArray(page.data) || typeof page.has_more !== 'boolean') {
      throw httpError('newsletter_provider_segments_malformed', 502);
    }
    segments.push(...page.data);
    hasMore = page.has_more;
    pages += 1;
    if (hasMore) {
      const nextCursor = String(page.data.at(-1)?.id || '');
      if (!nextCursor || seenCursors.has(nextCursor)) {
        throw httpError('newsletter_provider_segments_cursor_stalled', 502);
      }
      seenCursors.add(nextCursor);
      after = nextCursor;
    }
  }
  if (hasMore) throw httpError('newsletter_provider_segments_pagination_exceeded', 502);
  if (typeof contactResponse?.data?.unsubscribed !== 'boolean') {
    throw httpError('newsletter_provider_contact_state_malformed', 502);
  }
  const providerEmail = String(contactResponse?.data?.email || '').trim().toLowerCase();
  return {
    exists: true,
    emailMatches: !expectedRecipientHash
      || (Boolean(providerEmail) && newsletterRecipientHash(providerEmail) === expectedRecipientHash),
    unsubscribed: contactResponse?.data?.unsubscribed === true,
    segmentMember: segments.some((candidate) => candidate.id === segmentId),
  };
}

async function providerContactStopState(contactId, expectedRecipientHash = '') {
  const state = await providerContactProjectionState(contactId, expectedRecipientHash);
  if (!state.exists) return { stopped: true, reason: 'contact.deleted', ...state };
  if (!state.emailMatches) return { stopped: true, reason: 'contact.email_changed', ...state };
  if (state.unsubscribed) return { stopped: true, reason: 'contact.unsubscribed', ...state };
  if (!state.segmentMember) {
    return { stopped: true, reason: 'contact.segment_removed' };
  }
  return { stopped: false, ...state };
}

async function withdrawNewsletterConsent(mapping, reason, {
  providerEventId = '',
  eventAt = new Date(),
  liveStopConfirmed = false,
} = {}) {
  const uid = String(mapping?.uid || '');
  const recipientHash = String(mapping?.recipientHash || '');
  if (!uid || !/^[a-f0-9]{64}$/.test(recipientHash)) return { ignored: true };
  const now = new Date();
  let outcome = { ignored: false, withdrawn: false };
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    if (deletionSnapshot.exists) return;
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    const currentContactId = String(
      consent?.providerContactId || consent?.pendingProviderContactId || '',
    );
    if (consent?.state !== 'subscribed'
      || !mapping.contactId
      || currentContactId !== mapping.contactId) {
      outcome = { ignored: false, withdrawn: false, stale: true };
      return;
    }
    const confirmedAt = dateMillis(consent?.consentConfirmedAt);
    const priorWithdrawalAt = dateMillis(consent?.providerWithdrawalAt);
    if (!liveStopConfirmed && ((confirmedAt && eventAt.getTime() <= confirmedAt)
      || (priorWithdrawalAt && eventAt.getTime() <= priorWithdrawalAt))) {
      outcome = { ignored: false, withdrawn: false, stale: true };
      return;
    }
    if (consent?.recipientHash !== recipientHash) {
      outcome = { ignored: false, withdrawn: false, duplicate: true };
      return;
    }
    tx.set(consentRef, {
      state: 'unsubscribed',
      stopReason: reason,
      unsubscribedAt: eventAt,
      firstUnsubscribedAt: consent.firstUnsubscribedAt || consent.unsubscribedAt || eventAt,
      lastUnsubscribedAt: eventAt,
      pendingTokenHash: null,
      pendingTokenExpiresAt: null,
      projectionState: 'pending',
      pendingProviderContactId: currentContactId || null,
      providerWithdrawalAt: eventAt,
      ...(providerEventId ? { providerEventId } : {}),
      updatedAt: now,
    }, { merge: true });
    queueProjection(tx, uid, {
      desiredState: 'unsubscribed',
      recipientHash,
      contactId: currentContactId || null,
      projectionGeneration: consent.projectionGeneration,
      now,
    });
    recordConsentEvent(
      tx,
      uid,
      `provider-withdraw-${sha256(providerEventId || `${mapping.contactId}:${reason}:${eventAt.toISOString()}`)}`,
      {
        type: 'withdrawn',
        source: 'resend_contact_webhook',
        reason,
        recipientHash,
        providerContactId: mapping.contactId,
        occurredAt: eventAt,
      },
    );
    outcome = { ignored: false, withdrawn: true };
  });
  return outcome;
}

async function applyNewsletterContactEvent(event, eventId) {
  const type = String(event?.type || '');
  const contactId = String(event?.data?.id || '');
  if (!contactId) return { ignored: true };
  const segmentIds = Array.isArray(event?.data?.segment_ids) ? event.data.segment_ids : null;
  const managedSegmentId = String(process.env.RESEND_NEWSLETTER_SEGMENT_ID || '').trim();
  const signedActiveManagedSnapshot = ['contact.created', 'contact.updated'].includes(type)
    && event?.data?.unsubscribed === false
    && Boolean(managedSegmentId)
    && segmentIds?.includes(managedSegmentId);
  if (signedActiveManagedSnapshot) {
    // An active provider snapshot changes the set a Broadcast could reach even
    // before mapping validation finishes. Invalidate any older census first.
    await invalidateProviderCensus('provider_active_contact_event');
  }
  const contactRef = CONTACT_DOC(contactId);
  const mappingSnapshot = await contactRef.get();
  if (!mappingSnapshot.exists) {
    if (signedActiveManagedSnapshot) {
      // Signed provider evidence says an address without a HablaYa DOI mapping
      // entered the managed segment. Remove it immediately; do not wait for the
      // bounded census or leave a manual Broadcast window open.
      await deprojectProviderContact({ contactId });
      return { ignored: false, fenced: true, reason: 'unmapped_provider_contact' };
    }
    return { ignored: true, reason: 'unmapped_contact' };
  }
  let mapping = mappingSnapshot.data() || {};
  if (!mapping.uid || !mapping.recipientHash || !mapping.contactId
    || mapping.contactId !== contactId) {
    if (signedActiveManagedSnapshot) {
      await deprojectProviderContact({ contactId });
      return { ignored: false, fenced: true, reason: 'invalid_contact_mapping' };
    }
    return { ignored: true, reason: 'contact_mapping_mismatch' };
  }
  const eventAt = providerEventTime(event);
  if (signedActiveManagedSnapshot) {
    // A provider-side activation is not consent. Re-read both sides before any
    // provider write, then atomically prove that this exact projection
    // generation is still authorized. This must also run when the event email
    // is absent/stale and before operation-window early returns.
    const reactivation = await fenceUnexpectedProviderReactivation(contactId, eventAt);
    if (!reactivation.continue) return reactivation;
    mapping = reactivation.mapping;
  }
  const rawEventEmail = String(event?.data?.email || '').trim().toLowerCase();
  const eventHash = rawEventEmail ? newsletterRecipientHash(rawEventEmail) : '';
  let reason = '';
  let liveStopConfirmed = false;
  let live = null;

  // A signed delete event may omit email. A changed/missing email on update is
  // resolved by contact id; never leave a mapped segment contact attached to an
  // address that did not receive HablaYa's DOI.
  if (type === 'contact.deleted') {
    reason = 'contact.deleted';
  } else if (!eventHash || eventHash !== mapping.recipientHash) {
    live = await providerContactStopState(contactId, mapping.recipientHash);
    if (live.reason === 'contact.deleted' || live.reason === 'contact.email_changed') {
      reason = live.reason;
      liveStopConfirmed = true;
    } else if (!live.stopped) {
      return { ignored: true, stale: true, reason: 'stale_contact_identity_event' };
    } else {
      reason = live.reason;
      liveStopConfirmed = true;
    }
  }

  // HablaYa creates contacts atomically in the managed segment while globally
  // unsubscribed. That inert contact.created snapshot is expected; only an
  // explicitly active+managed create is an activation signal.
  if (!reason && type === 'contact.created') {
    return { ignored: true, reason: 'provider_contact_created_inert' };
  }

  // There are no HablaYa provider writes during staging. Therefore a signed
  // contact.updated snapshot from that interval is external/ambiguous and must
  // durably forbid activation until a fresh DOI is completed.
  if (!reason && type === 'contact.updated' && isSelfStagingEvent(mapping, eventAt)) {
    return suspendIncompleteNewsletterContact(mapping, 'newsletter_reconsent_required');
  }

  // A signed stop snapshot newer than the DOI is sufficient evidence even if
  // the live provider state was later reactivated without HablaYa consent. The
  // withdrawal transaction still rejects snapshots at/before consent time.
  if (!reason && type === 'contact.updated') {
    if (event?.data?.unsubscribed === true) reason = 'contact.unsubscribed';
    else if (segmentIds && managedSegmentId && !segmentIds.includes(managedSegmentId)) {
      reason = 'contact.segment_removed';
    }
  }

  if (!reason && isBoundedSelfDeprojectionEvent(mapping, eventAt)) {
    if (!dateMillis(mapping.selfDeprojectionCompletedAt)) {
      // Some of the three provider controls may already be stopped. Retry the
      // signed event after the app has durably settled the full deprojection.
      throw httpError('newsletter_contact_deprojection_in_progress', 503);
    }
    if (mapping.state === 'projection_suspended' && type === 'contact.updated') {
      live = await providerContactStopState(contactId, mapping.recipientHash);
      if (live.stopped) return { ignored: true, reason: 'self_deprojection_event' };
    }
  }
  if (type === 'contact.updated' && isBoundedSelfProjectionEvent(mapping, eventAt)) {
    if (!dateMillis(mapping.selfProjectionCompletedAt) && selfProjectionGuardLive(mapping)) {
      // Ask Resend to retry after settlement. The signed snapshot is then
      // evaluated against the completed projection rather than discarded.
      throw httpError('newsletter_contact_projection_in_progress', 503);
    }
    const { segmentId } = providerSettings();
    if (event?.data?.unsubscribed === true) {
      reason = 'contact.unsubscribed';
      liveStopConfirmed = true;
    } else if (segmentIds && !segmentIds.includes(segmentId)) {
      reason = 'contact.segment_removed';
      liveStopConfirmed = true;
    }
    if (mapping.state !== 'active') {
      if (!reason && mapping.state !== 'projection_failed') {
        return { ignored: true, reason: 'self_projection_event' };
      }
      if (!reason) {
        const failedLive = await providerContactStopState(contactId, mapping.recipientHash);
        if (!failedLive.stopped) return { ignored: true, reason: 'self_projection_event' };
        reason = failedLive.reason;
        liveStopConfirmed = true;
      }
    }
    // A stop snapshot inside the window always wins: the app's only write in
    // that window is unsubscribed:false and it never removes the segment.
    if (!reason) {
      live = await providerContactStopState(contactId, mapping.recipientHash);
      if (!live.stopped) return { ignored: true, reason: 'self_projection_event' };
      reason = live.reason;
      liveStopConfirmed = true;
    }
  } else if (!reason) {
    // Outside an app-owned window, compare the signed event with both live
    // provider delivery controls and the mapped recipient identity.
    live = await providerContactStopState(contactId, mapping.recipientHash);
    if (!live.stopped) {
      return { ignored: true, stale: true, withdrawn: false, reason: 'provider_contact_active' };
    }
    reason = live.reason;
    liveStopConfirmed = true;
  }
  if (!reason) return { ignored: true, reason: 'contact_still_opted_in' };
  const outcome = await withdrawNewsletterConsent(mapping, reason, {
    providerEventId: eventId,
    eventAt,
    liveStopConfirmed,
  });
  if (outcome.withdrawn) {
    if (reason !== 'contact.deleted') {
      await deprojectProviderContact({ contactId });
    }
    await contactRef.set({
      state: reason === 'contact.deleted' ? 'deleted' : 'opted_out',
      lastProviderEvent: type,
      lastProviderEventId: eventId || null,
      lastProviderEventAt: eventAt,
      updatedAt: new Date(),
    }, { merge: true });
  }
  return { ...outcome, contactState: reason === 'contact.deleted' ? 'deleted' : 'opted_out' };
}

export async function applyNewsletterResendWebhook(event, { eventId = '' } = {}) {
  const type = String(event?.type || '');
  if (TRACKED_EMAIL_EVENT_TYPES.has(type)) return applyNewsletterEmailEvent(event, eventId);
  if (CONTACT_EVENT_TYPES.has(type)) return applyNewsletterContactEvent(event, eventId);
  return { ignored: true };
}

async function claimProjection(ref, now) {
  let claim = null;
  await db().runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return;
    const data = snapshot.data() || {};
    if (data.state !== 'pending' || dateMillis(data.nextAttemptAt) > now.getTime()
      || dateMillis(data.leaseUntil) > now.getTime()) return;
    const leaseId = randomBytes(16).toString('hex');
    claim = { ...data, uid: data.uid || ref.id, ref, leaseId };
    tx.set(ref, {
      leaseId,
      leaseUntil: new Date(now.getTime() + PROJECTION_LEASE_MS),
      updatedAt: now,
    }, { merge: true });
  });
  return claim;
}

async function retryProjection(ref, claim, error) {
  const attempts = Math.min(PROJECTION_MAX_ATTEMPTS, Number(claim.attempts || 0) + 1);
  const delay = Math.min(24 * 60 * 60 * 1000, 5 * 60 * 1000 * (2 ** Math.min(attempts - 1, 8)));
  await db().runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const live = snapshot.exists ? (snapshot.data() || {}) : null;
    if (!live || live.leaseId !== claim.leaseId) return;
    tx.set(ref, {
      state: 'pending',
      attempts,
      leaseId: null,
      leaseUntil: null,
      nextAttemptAt: new Date(Date.now() + delay),
      lastError: String(error?.message || 'projection_failed').slice(0, 100),
      updatedAt: new Date(),
    }, { merge: true });
  });
}

async function completeProjectionClaim(claim) {
  await db().runTransaction(async (tx) => {
    const snapshot = await tx.get(claim.ref);
    const live = snapshot.exists ? (snapshot.data() || {}) : null;
    if (live?.leaseId === claim.leaseId) tx.delete(claim.ref);
  });
}

async function projectionClaimStillCurrent(claim) {
  let current = false;
  await db().runTransaction(async (tx) => {
    const snapshot = await tx.get(claim.ref);
    const live = snapshot.exists ? (snapshot.data() || {}) : null;
    current = Boolean(
      live
      && live.state === 'pending'
      && live.leaseId === claim.leaseId
      && live.desiredState === claim.desiredState
      && String(live.recipientHash || '') === String(claim.recipientHash || '')
      && String(live.contactId || '') === String(claim.contactId || '')
      && String(live.projectionGeneration || '') === String(claim.projectionGeneration || ''),
    );
  });
  return current;
}

async function beginClaimedContactDeprojection(claim, {
  uid,
  contactId,
  recipientHash,
  reason,
}) {
  if (!/^[a-f0-9]{64}$/.test(recipientHash)) return null;
  const operationId = randomBytes(16).toString('hex');
  const now = new Date();
  let started = false;
  await db().runTransaction(async (tx) => {
    const queueSnapshot = await tx.get(claim.ref);
    const targetRef = contactId ? CONTACT_DOC(contactId) : CONTACT_RESERVATION_DOC(recipientHash);
    const targetSnapshot = await tx.get(targetRef);
    const queue = queueSnapshot.exists ? (queueSnapshot.data() || {}) : null;
    const mapping = targetSnapshot.exists ? (targetSnapshot.data() || {}) : null;
    const claimCurrent = queue
      && queue.state === 'pending'
      && queue.leaseId === claim.leaseId
      && queue.desiredState === claim.desiredState
      && String(queue.recipientHash || '') === String(claim.recipientHash || '')
      && String(queue.contactId || '') === String(claim.contactId || '')
      && String(queue.projectionGeneration || '') === String(claim.projectionGeneration || '');
    if (!claimCurrent) return;
    if (mapping && (mapping.uid !== uid
      || (contactId && mapping.contactId !== contactId)
      || mapping.recipientHash !== recipientHash)) return;
    if (mapping?.projectionGeneration && claim.projectionGeneration
      && mapping.projectionGeneration !== claim.projectionGeneration) return;
    tx.set(targetRef, {
      uid,
      ...(contactId ? { contactId } : {}),
      recipientHash,
      state: 'deprojecting',
      projectionGeneration: operationId,
      activationForbidden: true,
      reconsentRequired: true,
      selfDeprojectionId: operationId,
      selfDeprojectionReason: reason,
      selfDeprojectionStartedAt: now,
      selfDeprojectionCompletedAt: null,
      selfDeprojectionGuardUntil: new Date(now.getTime() + CONTACT_SELF_DEPROJECTION_GUARD_MS),
      updatedAt: now,
    }, { merge: true });
    invalidateProviderCensusInTransaction(tx, reason, now);
    recordExternalRefInTransaction(tx, uid, {
      path: targetRef.path,
      kind: contactId ? 'newsletter_resend_contact' : 'newsletter_contact_reservation',
    });
    started = true;
  });
  return started ? {
    operationId,
    startedAt: now,
    contactId,
    recipientHash,
    claimProjectionGeneration: String(claim.projectionGeneration || ''),
  } : null;
}

async function settleClaimedContactDeprojection(uid, contactId, recipientHash, operation, reason) {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const contactRef = contactId ? CONTACT_DOC(contactId) : CONTACT_RESERVATION_DOC(recipientHash);
    const snapshot = await tx.get(contactRef);
    const mapping = snapshot.exists ? (snapshot.data() || {}) : null;
    if (!mapping || mapping.uid !== uid || (contactId && mapping.contactId !== contactId)
      || mapping.recipientHash !== recipientHash
      || mapping.selfDeprojectionId !== operation.operationId
      || String(mapping.projectionGeneration || '') !== operation.operationId) {
      throw httpError('newsletter_contact_deprojection_settlement_conflict', 503);
    }
    if (!contactId) {
      tx.delete(contactRef);
      tx.delete(externalRefDoc(uid, contactRef.path));
      return;
    }
    tx.set(contactRef, {
      state: 'opted_out',
      activationForbidden: true,
      reconsentRequired: true,
      selfDeprojectionCompletedAt: now,
      selfDeprojectionGuardUntil: new Date(Math.min(
        dateMillis(mapping.selfDeprojectionGuardUntil) || now.getTime(),
        operation.startedAt.getTime() + CONTACT_SELF_DEPROJECTION_GUARD_MS,
      )),
      sweepReason: reason,
      sweptAt: now,
      updatedAt: now,
    }, { merge: true });
  });
}

async function failClaimedContactDeprojection(uid, contactId, recipientHash, operation, error) {
  if (contactId) {
    await failContactSelfDeprojection({ contactId }, operation, error);
    return;
  }
  await db().runTransaction(async (tx) => {
    const ref = CONTACT_RESERVATION_DOC(recipientHash);
    const snapshot = await tx.get(ref);
    const reservation = snapshot.exists ? (snapshot.data() || {}) : null;
    if (!reservation || reservation.uid !== uid
      || reservation.selfDeprojectionId !== operation.operationId
      || String(reservation.projectionGeneration || '') !== operation.operationId) return;
    tx.set(ref, {
      state: 'sweep_failed',
      // Preserve the durable claim generation so this same queue intent can
      // reacquire the recipient lock on retry without opening it to another uid.
      projectionGeneration: operation.claimProjectionGeneration || null,
      lastSweepError: String(error?.message || 'deprojection_failed').slice(0, 100),
      updatedAt: new Date(),
    }, { merge: true });
  });
}

async function latchSubscribedConsentWithoutMapping(uid, reason) {
  const now = new Date();
  const operationId = randomBytes(16).toString('hex');
  let latched = null;
  await db().runTransaction(async (tx) => {
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    if (deletionSnapshot.exists || !consentSnapshot.exists) return;
    const consent = consentSnapshot.data() || {};
    if (consent.state !== 'subscribed') return;
    const contactId = String(
      consent.providerContactId || consent.pendingProviderContactId || consent.staleProviderContactId || '',
    );
    const recipientHash = String(consent.recipientHash || '');
    tx.set(consentRef, {
      state: 'unsubscribed',
      projectionGeneration: operationId,
      activationForbidden: true,
      reconsentRequired: true,
      stopReason: reason,
      unsubscribedAt: now,
      firstUnsubscribedAt: consent.firstUnsubscribedAt || consent.unsubscribedAt || now,
      lastUnsubscribedAt: now,
      systemSuspendedAt: now,
      pendingTokenHash: null,
      pendingTokenExpiresAt: null,
      projectionState: 'deprojecting',
      updatedAt: now,
    }, { merge: true });
    queueProjection(tx, uid, {
      desiredState: 'unsubscribed',
      recipientHash,
      contactId,
      projectionGeneration: operationId,
      now,
    });
    recordConsentEvent(tx, uid, `suspend-${sha256(operationId)}`, {
      type: 'permission_suspended',
      source: 'system_fail_closed',
      reason,
      recipientHash: recipientHash || null,
      requiresDoubleOptIn: true,
      occurredAt: now,
    });
    latched = { contactId, recipientHash };
  });
  return latched;
}

async function reconcileProjectionClaim(claim) {
  const uid = claim.uid;
  const [consentSnapshot, deletionSnapshot] = await Promise.all([
    CONSENT_DOC(uid).get(),
    privacyDeletionJobDoc(uid).get(),
  ]);
  const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
  const currentContactId = String(
    consent?.providerContactId
    || consent?.pendingProviderContactId
    || consent?.staleProviderContactId
    || '',
  );
  if (deletionSnapshot.exists) {
    const recipientHash = String(claim.recipientHash || consent?.recipientHash || '');
    const targetContactId = String(claim.contactId || currentContactId || '');
    const reservationSnapshot = /^[a-f0-9]{64}$/.test(recipientHash)
      ? await CONTACT_RESERVATION_DOC(recipientHash).get()
      : null;
    const reservation = reservationSnapshot?.exists ? (reservationSnapshot.data() || {}) : null;
    const mappingSnapshot = targetContactId ? await CONTACT_DOC(targetContactId).get() : null;
    const targetMapping = mappingSnapshot?.exists ? (mappingSnapshot.data() || {}) : null;
    const mappingStillOwned = Boolean(
      targetMapping
      && targetMapping.uid === uid
      && targetMapping.contactId === targetContactId
      && targetMapping.recipientHash === recipientHash,
    );
    const reservationStillOwned = Boolean(
      reservation
      && reservation.uid === uid
      && reservation.recipientHash === recipientHash
      && (!reservation.contactId || reservation.contactId === targetContactId),
    );
    if ((targetContactId && !mappingStillOwned && !reservationStillOwned)
      || (!targetContactId && !reservationStillOwned)) {
      // A verified address/contact can be transferred after a completed
      // deprojection. An old account-deletion queue item must never revoke the
      // new owner's provider contact.
      await completeProjectionClaim(claim);
      return { state: 'superseded_owner' };
    }
    await deleteNewsletterResendContact({
      contactId: targetContactId,
      uid,
      recipientHash,
      recoverInert: reservation?.state === 'creating',
    });
    await completeProjectionClaim(claim);
    return { state: 'deleted' };
  }
  const mappedContactId = String(currentContactId || claim.contactId || '');
  let mapping = null;
  if (mappedContactId) {
    const mappingSnapshot = await CONTACT_DOC(mappedContactId).get();
    const candidate = mappingSnapshot.exists ? (mappingSnapshot.data() || {}) : null;
    if (candidate?.uid === uid && candidate.contactId === mappedContactId) mapping = candidate;
  }

  // Queue intent is authoritative for safety. A legacy/stale unsubscribe job
  // can only remove delivery eligibility; it must never enter an activation
  // branch merely because an older consent document still says subscribed.
  if (claim.desiredState !== 'subscribed') {
    if (!await projectionClaimStillCurrent(claim)) return { state: 'superseded' };
    const targetContactId = String(claim.contactId || currentContactId || '');
    const targetMapping = targetContactId === mappedContactId ? mapping : null;
    const targetsCurrentConsent = consent?.state === 'subscribed'
      && consent.recipientHash === String(claim.recipientHash || consent.recipientHash || '')
      && currentContactId === targetContactId;
    if (targetsCurrentConsent) {
      const reason = String(claim.reason || 'queued_unsubscribe');
      if (targetMapping) {
        const suspended = await suspendIncompleteNewsletterContact(targetMapping, reason);
        await completeProjectionClaim(claim);
        return suspended;
      }
      const latched = await latchSubscribedConsentWithoutMapping(uid, reason);
      const contactId = latched?.contactId || targetContactId;
      await deprojectProviderContact({ contactId });
      await completeDeprojection(uid, contactId);
      return { state: 'opted_out' };
    }
    if (targetMapping) {
      const suspended = await suspendIncompleteNewsletterContact(
        targetMapping,
        String(claim.reason || 'queued_unsubscribe'),
      );
      await completeProjectionClaim(claim);
      return suspended;
    }
    let email = '';
    if (!targetContactId) {
      try {
        const auth = await authStatus(uid);
        email = auth.user?.email || '';
      } catch {
        // A stored contact id is preferred; no activation is possible here.
      }
    }
    const reason = String(claim.reason || 'queued_unsubscribe');
    const operation = await beginClaimedContactDeprojection(claim, {
      uid,
      contactId: targetContactId,
      recipientHash: String(claim.recipientHash || consent?.recipientHash || ''),
      reason,
    });
    if (!operation) return { state: 'superseded_owner' };
    try {
      await deprojectProviderContact({
        contactId: targetContactId,
        email,
        expectedRecipientHash: String(claim.recipientHash || consent?.recipientHash || ''),
      });
    } catch (error) {
      if (operation) {
        await failClaimedContactDeprojection(
          uid,
          targetContactId,
          operation.recipientHash,
          operation,
          error,
        );
      }
      throw error;
    }
    if (operation) {
      await settleClaimedContactDeprojection(
        uid,
        targetContactId,
        String(claim.recipientHash || consent?.recipientHash || ''),
        operation,
        reason,
      );
    }
    if (consent?.state !== 'subscribed') await completeDeprojection(uid, targetContactId);
    await completeProjectionClaim(claim);
    return { state: 'opted_out' };
  }

  if (consent?.state === 'subscribed') {
    // The consent-bound contact is authoritative. A stale queue contact id must
    // not mask a suspended current mapping and revive it on retry.
    if (mapping && (consentForbidsActivation(consent) || mappingNeedsFreshDoubleOptIn(mapping))) {
      return suspendIncompleteNewsletterContact(mapping, 'newsletter_reconsent_required');
    }
    if (consentForbidsActivation(consent)) {
      const latched = await latchSubscribedConsentWithoutMapping(uid, 'newsletter_reconsent_required');
      const contactId = latched?.contactId || mappedContactId;
      await deprojectProviderContact({ contactId });
      await completeDeprojection(uid, contactId);
      return { state: 'opted_out' };
    }
    const staleContactId = String(claim.contactId || '');
    if (staleContactId && currentContactId && staleContactId !== currentContactId) {
      await deprojectProviderContact({ contactId: staleContactId });
    }
    const configuration = newsletterConfiguration();
    if (!configuration.ready) {
      throw httpError(configuration.requested ? 'newsletter_config_missing' : 'newsletter_disabled', 503);
    }
    const projected = await projectNewsletterContact(uid);
    await completeProjectionClaim(claim);
    return projected;
  }
  if (mapping && (consentForbidsActivation(consent) || mappingNeedsFreshDoubleOptIn(mapping))) {
    return suspendIncompleteNewsletterContact(
      mapping,
      String(mapping.selfDeprojectionReason || mapping.sweepReason || 'newsletter_reconsent_required'),
    );
  }
  let email = '';
  try {
    const auth = await authStatus(uid);
    email = auth.user?.email || '';
  } catch {
    // Stored contact IDs let privacy-sensitive deprojection continue.
  }
  const contactId = String(claim.contactId || currentContactId || '');
  const recipientHash = String(claim.recipientHash || consent?.recipientHash || '');
  const reason = 'queued_activation_cancelled';
  const operation = await beginClaimedContactDeprojection(claim, {
    uid, contactId, recipientHash, reason,
  });
  if (!operation) return { state: 'superseded_owner' };
  try {
    await deprojectProviderContact({
      contactId,
      email,
      expectedRecipientHash: recipientHash,
    });
  } catch (error) {
    await failClaimedContactDeprojection(uid, contactId, recipientHash, operation, error);
    throw error;
  }
  await settleClaimedContactDeprojection(uid, contactId, recipientHash, operation, reason);
  await completeDeprojection(uid, contactId);
  await completeProjectionClaim(claim);
  return { state: 'opted_out' };
}

function selfProjectionGuardLive(mapping, now = new Date()) {
  const startedAt = dateMillis(mapping?.selfProjectionStartedAt);
  if (!startedAt) return false;
  const hardUntil = startedAt + CONTACT_SELF_PROJECTION_GUARD_MS;
  const configuredUntil = dateMillis(mapping?.selfProjectionGuardUntil);
  return now.getTime() <= Math.min(configuredUntil || 0, hardUntil);
}

function providerActivationAuthorized({
  mapping,
  consent,
  deletionPending,
  suppressed,
  projection,
  authEligible = true,
  configurationReady = true,
}) {
  const uid = String(mapping?.uid || '');
  const contactId = String(mapping?.contactId || '');
  const recipientHash = String(mapping?.recipientHash || '');
  const mappingGeneration = String(mapping?.projectionGeneration || '');
  const consentGeneration = String(consent?.projectionGeneration || '');
  const currentContactId = String(
    consent?.providerContactId || consent?.pendingProviderContactId || '',
  );
  const queueAllowsActivation = !projection
    || (projection.desiredState === 'subscribed'
      && projection.recipientHash === recipientHash
      && (!projection.contactId || projection.contactId === contactId));
  return Boolean(
    uid
    && contactId
    && /^[a-f0-9]{64}$/.test(recipientHash)
    && !deletionPending
    && !suppressed
    && authEligible
    && configurationReady
    && consent?.state === 'subscribed'
    && consent.recipientHash === recipientHash
    && currentContactId === contactId
    && mappingGeneration
    && mappingGeneration === consentGeneration
    && ['active', 'projecting'].includes(mapping.state)
    && !consentForbidsActivation(consent)
    && !mappingForbidsActivation(mapping)
    && queueAllowsActivation
  );
}

async function beginContactSelfDeprojection(mapping, reason, {
  onlyIfActivationIneligible = false,
  activationAuthEligible = true,
  activationConfigurationReady = true,
} = {}) {
  const uid = String(mapping?.uid || '');
  const contactId = String(mapping?.contactId || '');
  const recipientHash = String(mapping?.recipientHash || '');
  const operationId = randomBytes(16).toString('hex');
  const now = new Date();
  const started = await db().runTransaction(async (tx) => {
    const contactRef = CONTACT_DOC(contactId);
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const suppressionRef = SUPPRESSION_DOC(recipientHash);
    const projectionRef = PROJECTION_DOC(uid);
    const snapshot = await tx.get(contactRef);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const suppressionSnapshot = onlyIfActivationIneligible
      ? await tx.get(suppressionRef)
      : null;
    const projectionSnapshot = onlyIfActivationIneligible
      ? await tx.get(projectionRef)
      : null;
    const live = snapshot.exists ? (snapshot.data() || {}) : null;
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    if (!live || live.uid !== uid || live.recipientHash !== recipientHash
      || String(live.contactId || '') !== contactId
      || String(live.projectionGeneration || '') !== String(mapping?.projectionGeneration || '')) {
      throw httpError('newsletter_contact_mapping_invalid', 503);
    }
    if (onlyIfActivationIneligible && providerActivationAuthorized({
      mapping: live,
      consent,
      deletionPending: deletionSnapshot.exists,
      suppressed: suppressionSnapshot?.exists === true,
      projection: projectionSnapshot?.exists ? (projectionSnapshot.data() || {}) : null,
      authEligible: activationAuthEligible,
      configurationReady: activationConfigurationReady,
    })) {
      return false;
    }
    const currentContactId = String(
      consent?.providerContactId || consent?.pendingProviderContactId || '',
    );
    const consentBoundToContact = consent?.recipientHash === recipientHash
      && currentContactId === contactId;
    const latchCurrentConsent = consentBoundToContact
      && (consent?.state === 'subscribed'
        || consent?.state === 'unsubscribed'
        || consentForbidsActivation(consent));
    tx.set(contactRef, {
      state: 'deprojecting',
      projectionGeneration: operationId,
      activationForbidden: true,
      reconsentRequired: true,
      selfDeprojectionId: operationId,
      selfDeprojectionReason: reason,
      selfDeprojectionStartedAt: now,
      selfDeprojectionCompletedAt: null,
      selfDeprojectionGuardUntil: new Date(now.getTime() + CONTACT_SELF_DEPROJECTION_GUARD_MS),
      updatedAt: now,
    }, { merge: true });
    invalidateProviderCensusInTransaction(tx, reason, now);
    if (latchCurrentConsent && !deletionSnapshot.exists) {
      tx.set(consentRef, {
        state: 'unsubscribed',
        projectionGeneration: operationId,
        activationForbidden: true,
        reconsentRequired: true,
        stopReason: consent?.state === 'unsubscribed' && consent.stopReason
          ? consent.stopReason
          : reason,
        unsubscribedAt: consent.unsubscribedAt || now,
        firstUnsubscribedAt: consent.firstUnsubscribedAt || consent.unsubscribedAt || now,
        lastUnsubscribedAt: now,
        systemSuspendedAt: consent.systemSuspendedAt || now,
        pendingTokenHash: null,
        pendingTokenExpiresAt: null,
        pendingProviderContactId: null,
        providerContactId: contactId,
        projectionState: 'deprojecting',
        updatedAt: now,
      }, { merge: true });
      recordConsentEvent(tx, uid, `suspend-${sha256(operationId)}`, {
        type: 'permission_suspended',
        source: 'system_fail_closed',
        reason,
        recipientHash,
        requiresDoubleOptIn: true,
        occurredAt: now,
      });
    }
    if (consentBoundToContact) tx.delete(PROJECTION_DOC(uid));
    return true;
  });
  return started ? { operationId, startedAt: now } : null;
}

async function failContactSelfDeprojection(mapping, operation, error) {
  const contactId = String(mapping?.contactId || '');
  if (!contactId) return;
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const contactRef = CONTACT_DOC(contactId);
    const snapshot = await tx.get(contactRef);
    const live = snapshot.exists ? (snapshot.data() || {}) : null;
    if (!live || live.selfDeprojectionId !== operation.operationId
      || String(live.projectionGeneration || '') !== operation.operationId) return;
    tx.set(contactRef, {
      state: 'sweep_failed',
      activationForbidden: true,
      reconsentRequired: true,
      selfDeprojectionCompletedAt: now,
      selfDeprojectionGuardUntil: now,
      lastSweepError: String(error?.message || 'deprojection_failed').slice(0, 100),
      lastSweepFailedAt: now,
      updatedAt: now,
    }, { merge: true });
  });
}

async function suspendIncompleteNewsletterContact(mapping, reason, {
  onlyIfActivationIneligible = false,
  activationAuthEligible = true,
  activationConfigurationReady = true,
} = {}) {
  const uid = String(mapping?.uid || '');
  const contactId = String(mapping?.contactId || '');
  const recipientHash = String(mapping?.recipientHash || '');
  if (!uid || !contactId || !/^[a-f0-9]{64}$/.test(recipientHash)) {
    throw httpError('newsletter_contact_mapping_invalid', 503);
  }
  const operation = await beginContactSelfDeprojection(mapping, reason, {
    onlyIfActivationIneligible,
    activationAuthEligible,
    activationConfigurationReady,
  });
  if (!operation) return { state: 'eligible' };
  try {
    await deprojectProviderContact({ contactId });
  } catch (error) {
    await failContactSelfDeprojection(mapping, operation, error);
    throw error;
  }
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const contactRef = CONTACT_DOC(contactId);
    const consentRef = CONSENT_DOC(uid);
    const deletionRef = privacyDeletionJobDoc(uid);
    const contactSnapshot = await tx.get(contactRef);
    const consentSnapshot = await tx.get(consentRef);
    const deletionSnapshot = await tx.get(deletionRef);
    const liveMapping = contactSnapshot.exists ? (contactSnapshot.data() || {}) : null;
    const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
    if (!liveMapping || liveMapping.uid !== uid || liveMapping.recipientHash !== recipientHash
      || liveMapping.selfDeprojectionId !== operation.operationId
      || String(liveMapping.projectionGeneration || '') !== operation.operationId) {
      throw httpError('newsletter_contact_deprojection_settlement_conflict', 503);
    }
    if (deletionSnapshot.exists) {
      tx.set(contactRef, {
        state: 'deletion_locked',
        activationForbidden: true,
        reconsentRequired: true,
        selfDeprojectionCompletedAt: now,
        selfDeprojectionGuardUntil: now,
        updatedAt: now,
      }, { merge: true });
      return;
    }
    const currentContactId = String(
      consent?.providerContactId || consent?.pendingProviderContactId || '',
    );
    const current = consent?.recipientHash === recipientHash
      && currentContactId === contactId
      && (consent?.state === 'subscribed'
        || (consent?.state === 'unsubscribed' && consentForbidsActivation(consent)));
    tx.set(contactRef, {
      state: 'opted_out',
      activationForbidden: true,
      reconsentRequired: true,
      selfDeprojectionCompletedAt: now,
      selfDeprojectionGuardUntil: new Date(Math.min(
        dateMillis(liveMapping.selfDeprojectionGuardUntil) || now.getTime(),
        operation.startedAt.getTime() + CONTACT_SELF_DEPROJECTION_GUARD_MS,
      )),
      sweepReason: reason,
      sweptAt: now,
      updatedAt: now,
    }, { merge: true });
    if (current) {
      tx.set(consentRef, {
        state: 'unsubscribed',
        activationForbidden: true,
        stopReason: consent?.state === 'unsubscribed' && consent.stopReason
          ? consent.stopReason
          : reason,
        unsubscribedAt: now,
        firstUnsubscribedAt: consent.firstUnsubscribedAt || consent.unsubscribedAt || now,
        lastUnsubscribedAt: now,
        systemSuspendedAt: now,
        reconsentRequired: true,
        pendingTokenHash: null,
        pendingTokenExpiresAt: null,
        pendingProviderContactId: null,
        providerContactId: contactId,
        projectionState: 'opted_out',
        updatedAt: now,
      }, { merge: true });
      tx.delete(PROJECTION_DOC(uid));
    }
  });
  return { state: 'suspended', reason };
}

function authRecipientEligible(auth, recipientHash) {
  return Boolean(
    auth?.user
    && !auth.user.disabled
    && auth.user.emailVerified === true
    && auth.user.email
    && newsletterRecipientHash(auth.user.email) === recipientHash,
  );
}

async function fenceUnexpectedProviderReactivation(contactId, eventAt) {
  const contactRef = CONTACT_DOC(contactId);
  const mappingSnapshot = await contactRef.get();
  const mapping = mappingSnapshot.exists ? (mappingSnapshot.data() || {}) : null;
  const uid = String(mapping?.uid || '');
  const recipientHash = String(mapping?.recipientHash || '');
  if (!uid || mapping?.contactId !== contactId || !/^[a-f0-9]{64}$/.test(recipientHash)) {
    throw httpError('newsletter_contact_mapping_invalid', 503);
  }

  // Explicitly refresh all app-side activation authorities before consulting
  // Resend. beginContactSelfDeprojection re-reads them transactionally after
  // the live provider check and uses projectionGeneration as the CAS fence.
  const [consentSnapshot, deletionSnapshot, suppressionSnapshot, projectionSnapshot, auth] = await Promise.all([
    CONSENT_DOC(uid).get(),
    privacyDeletionJobDoc(uid).get(),
    SUPPRESSION_DOC(recipientHash).get(),
    PROJECTION_DOC(uid).get(),
    authStatus(uid),
  ]);
  const authEligible = authRecipientEligible(auth, recipientHash);
  const configurationReady = newsletterConfiguration().ready;
  // Evaluate the refreshed snapshot for auditability; the transaction below
  // repeats every Firestore predicate and is the actual authority.
  providerActivationAuthorized({
    mapping,
    consent: consentSnapshot.exists ? (consentSnapshot.data() || {}) : null,
    deletionPending: deletionSnapshot.exists,
    suppressed: suppressionSnapshot.exists,
    projection: projectionSnapshot.exists ? (projectionSnapshot.data() || {}) : null,
    authEligible,
    configurationReady,
  });
  const liveProvider = await providerContactStopState(contactId, recipientHash);
  // Firebase Auth can change while the provider GET/segment pagination is in
  // flight. Refresh it after that I/O; the value passed to the transaction must
  // describe the account immediately before the authorization CAS.
  const latestAuthEligible = authRecipientEligible(await authStatus(uid), recipientHash);
  const latestConfigurationReady = newsletterConfiguration().ready;
  const suspension = await suspendIncompleteNewsletterContact(
    mapping,
    isSelfStagingEvent(mapping, eventAt)
      ? 'newsletter_reconsent_required'
      : 'unexpected_provider_reactivation',
    {
      onlyIfActivationIneligible: true,
      activationAuthEligible: latestAuthEligible,
      activationConfigurationReady: latestConfigurationReady,
    },
  );
  if (suspension.state === 'eligible') {
    // One last Auth/config read closes changes that occurred while the
    // Firestore authorization transaction was committing. If either authority
    // disappeared, run the same generation-bound fail-closed transition.
    const finalAuthEligible = authRecipientEligible(await authStatus(uid), recipientHash);
    const finalConfigurationReady = newsletterConfiguration().ready;
    if (finalAuthEligible && finalConfigurationReady) {
      return { continue: true, mapping, liveProvider };
    }
    const fenced = await suspendIncompleteNewsletterContact(
      mapping,
      'unexpected_provider_reactivation',
      {
        onlyIfActivationIneligible: true,
        activationAuthEligible: finalAuthEligible,
        activationConfigurationReady: finalConfigurationReady,
      },
    );
    if (fenced.state === 'eligible') {
      throw httpError('newsletter_contact_activation_authority_changed', 503);
    }
    const finalProvider = await providerContactProjectionState(contactId, recipientHash);
    if (finalProvider.exists
      && finalProvider.unsubscribed !== true
      && finalProvider.segmentMember !== false) {
      throw httpError('newsletter_contact_fence_unproven', 503);
    }
    return { ...fenced, ignored: false, fenced: true };
  }
  const finalProvider = await providerContactProjectionState(contactId, recipientHash);
  if (finalProvider.exists
    && finalProvider.unsubscribed !== true
    && finalProvider.segmentMember !== false) {
    throw httpError('newsletter_contact_fence_unproven', 503);
  }
  return {
    ...suspension,
    ignored: false,
    fenced: true,
  };
}

async function validateNewsletterContact(candidateMapping) {
  const candidateContactId = String(candidateMapping?.contactId || '');
  if (!candidateContactId) return { state: 'invalid_mapping' };
  const liveMappingSnapshot = await CONTACT_DOC(candidateContactId).get();
  const mapping = liveMappingSnapshot.exists ? (liveMappingSnapshot.data() || {}) : null;
  const uid = String(mapping?.uid || '');
  const contactId = String(mapping?.contactId || '');
  const recipientHash = String(mapping?.recipientHash || '');
  if (!uid || !contactId || !/^[a-f0-9]{64}$/.test(recipientHash)) {
    return { state: 'invalid_mapping' };
  }
  const [consentSnapshot, deletionSnapshot, suppressionSnapshot, auth] = await Promise.all([
    CONSENT_DOC(uid).get(),
    privacyDeletionJobDoc(uid).get(),
    SUPPRESSION_DOC(recipientHash).get(),
    authStatus(uid),
  ]);
  const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
  const authHash = auth.user?.email ? newsletterRecipientHash(auth.user.email) : '';
  const currentContactId = String(
    consent?.providerContactId || consent?.pendingProviderContactId || '',
  );
  const isCurrentConsent = consent?.state === 'subscribed'
    && consent.recipientHash === recipientHash
    && currentContactId === contactId;
  const consentTargetsMapping = consent?.recipientHash === recipientHash
    && currentContactId === contactId;
  const authEligible = auth.user
    && !auth.user.disabled
    && auth.user.emailVerified === true
    && authHash === recipientHash;
  if (deletionSnapshot.exists) {
    await deleteNewsletterResendContact({ contactId });
    await CONTACT_DOC(contactId).set({
      state: 'deleted', sweepReason: 'account_deletion_pending', sweptAt: new Date(), updatedAt: new Date(),
    }, { merge: true });
    return { state: 'deleted', reason: 'account_deletion_pending' };
  }
  if (suppressionSnapshot.exists) {
    await fenceRecipientHash(recipientHash, 'recipient_suppressed', { eventAt: new Date() });
    await deprojectProviderContact({ contactId });
    await completeDeprojection(uid, contactId);
    await CONTACT_DOC(contactId).set({
      state: 'opted_out', sweepReason: 'recipient_suppressed', sweptAt: new Date(), updatedAt: new Date(),
    }, { merge: true });
    return { state: 'opted_out', reason: 'recipient_suppressed' };
  }
  if (authEligible && consentTargetsMapping
    && (consentForbidsActivation(consent) || mappingNeedsFreshDoubleOptIn(mapping))) {
    return suspendIncompleteNewsletterContact(
      mapping,
      String(mapping.selfDeprojectionReason || mapping.sweepReason || 'newsletter_reconsent_required'),
    );
  }
  if (isCurrentConsent && authEligible) {
    // Older deployments preserved subscribed consent while the provider
    // projection was suspended. That state is ambiguous with a provider-side
    // opt-out, so migrate it fail-closed and require a fresh DOI.
    if (mappingNeedsFreshDoubleOptIn(mapping)) {
      return suspendIncompleteNewsletterContact(mapping, 'newsletter_reconsent_required');
    }
    if (!newsletterConfiguration().ready) {
      return suspendIncompleteNewsletterContact(mapping, 'newsletter_disabled');
    }
    if (mapping.state === 'active') {
      const live = await providerContactStopState(contactId, recipientHash);
      if (!live.stopped) return { state: 'eligible' };
      const withdrawal = await withdrawNewsletterConsent(mapping, live.reason, {
        eventAt: new Date(),
        liveStopConfirmed: true,
      });
      if (live.reason === 'contact.deleted') await deleteNewsletterResendContact({ contactId });
      else await deprojectProviderContact({ contactId });
      if (withdrawal.withdrawn) await completeDeprojection(uid, contactId);
      await CONTACT_DOC(contactId).set({
        state: live.reason === 'contact.deleted' ? 'deleted' : 'opted_out',
        sweepReason: live.reason,
        sweptAt: new Date(),
        updatedAt: new Date(),
      }, { merge: true });
      return { state: live.reason === 'contact.deleted' ? 'deleted' : 'opted_out', reason: live.reason };
    }
    if (mapping.state === 'projecting' && selfProjectionGuardLive(mapping)) {
      return { state: 'in_progress' };
    }
    const recovered = await projectNewsletterContact(uid);
    return { state: recovered.state === 'projected' ? 'recovered' : recovered.state };
  }

  let reason = 'consent_withdrawn';
  if (!auth.user) reason = 'account_deleted';
  else if (auth.user.disabled) reason = 'account_disabled';
  else if (auth.user.emailVerified !== true) reason = 'verified_email_required';
  else if (authHash !== recipientHash) reason = 'auth_email_changed';
  else if (currentContactId !== contactId) reason = 'stale_provider_contact';

  const queued = isCurrentConsent
    ? await queueIneligibleNewsletterConsent(uid, {
        expectedRecipientHash: recipientHash,
        expectedContactId: contactId,
        reason,
      })
    : null;
  if (!auth.user) await deleteNewsletterResendContact({ contactId });
  else await deprojectProviderContact({ contactId });
  if (queued) await completeDeprojection(uid, contactId);
  await CONTACT_DOC(contactId).set({
    state: !auth.user ? 'deleted' : 'opted_out',
    sweepReason: reason,
    sweptAt: new Date(),
    updatedAt: new Date(),
  }, { merge: true });
  return { state: !auth.user ? 'deleted' : 'opted_out', reason };
}

async function validateNewsletterContactFailClosed(mapping) {
  try {
    return await validateNewsletterContact(mapping);
  } catch (firstError) {
    try {
      return await validateNewsletterContact(mapping);
    } catch (secondError) {
      try {
        return await suspendIncompleteNewsletterContact(mapping, 'validation_failed');
      } catch (fenceError) {
        const contactId = String(mapping?.contactId || '');
        if (contactId) {
          await CONTACT_DOC(contactId).set({
            state: 'sweep_failed',
            lastSweepError: String(fenceError?.message || secondError?.message || firstError?.message || 'validation_failed').slice(0, 100),
            lastSweepFailedAt: new Date(),
            updatedAt: new Date(),
          }, { merge: true });
        }
        throw fenceError;
      }
    }
  }
}

export async function sweepActiveNewsletterContacts({ limit = 25 } = {}) {
  const boundedLimit = Math.max(1, Math.min(50, Number(limit) || 25));
  const stateRef = RECONCILE_STATE_DOC();
  const stateSnapshot = await stateRef.get();
  const reconcileState = stateSnapshot.exists ? (stateSnapshot.data() || {}) : {};
  const cursorId = String(reconcileState.cursorId || '');
  const priorFailedIds = Array.isArray(reconcileState.failedMappingIds)
    ? reconcileState.failedMappingIds.filter((id) => /^[a-f0-9]{64}$/.test(String(id))).slice(0, 50)
    : [];
  const retryIds = priorFailedIds.slice(0, boundedLimit);
  const retrySnapshots = await Promise.all(
    retryIds.map((id) => db().doc(`newsletterResendContacts/${id}`).get()),
  );
  const retryDocs = retrySnapshots.filter((snapshot) => snapshot.exists);
  const retryIdSet = new Set(retryIds);
  const remaining = Math.max(0, boundedLimit - retryDocs.length);
  let mainDocs = [];
  let rawMainDocs = [];
  if (remaining > 0) {
    let query = db().collection('newsletterResendContacts')
      .where('state', 'in', ['active', 'projecting', 'projection_failed', 'deprojecting', 'sweep_failed', 'projection_suspended'])
      .orderBy(FieldPath.documentId())
      .limit(remaining);
    if (cursorId) query = query.startAfter(cursorId);
    const snapshot = await query.get();
    rawMainDocs = snapshot.docs || [];
    mainDocs = rawMainDocs.filter((doc) => !retryIdSet.has(doc.id));
  }
  const docs = [...retryDocs, ...mainDocs];
  if (!docs.length) {
    const wrapped = Boolean(cursorId) && remaining > 0;
    const carriedFailures = priorFailedIds.slice(retryIds.length);
    await stateRef.set({
      ...(wrapped ? { cursorId: null, wrappedAt: new Date() } : {}),
      failedMappingIds: carriedFailures,
      healthy: carriedFailures.length === 0,
      ...(wrapped && carriedFailures.length === 0 ? { lastHealthyWrapAt: new Date() } : {}),
      updatedAt: new Date(),
    }, { merge: true });
    return {
      scanned: 0,
      eligible: 0,
      fenced: 0,
      failed: 0,
      wrapped,
      healthy: carriedFailures.length === 0,
    };
  }

  const outcomes = await Promise.allSettled(docs.map((doc) => validateNewsletterContactFailClosed(doc.data() || {})));
  const result = {
    scanned: docs.length,
    eligible: 0,
    fenced: 0,
    failed: 0,
    wrapped: false,
    healthy: true,
  };
  const failedMappingIds = priorFailedIds.slice(retryIds.length);
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.status === 'rejected') {
      result.failed += 1;
      if (docs[index]?.id) failedMappingIds.push(docs[index].id);
    } else if (['eligible', 'in_progress', 'recovered'].includes(outcome.value?.state)) result.eligible += 1;
    else result.fenced += 1;
  }
  const lastId = rawMainDocs.at(-1)?.id || cursorId;
  const wrapped = remaining > 0 && rawMainDocs.length < remaining;
  await stateRef.set({
    cursorId: wrapped ? null : lastId || null,
    ...(wrapped ? { wrappedAt: new Date() } : {}),
    failedMappingIds,
    healthy: failedMappingIds.length === 0,
    ...(wrapped && failedMappingIds.length === 0 ? { lastHealthyWrapAt: new Date() } : {}),
    ...(failedMappingIds.length ? { lastSweepFailedAt: new Date() } : {}),
    updatedAt: new Date(),
  }, { merge: true });
  result.wrapped = wrapped;
  result.healthy = failedMappingIds.length === 0;
  return result;
}

async function inspectProviderCensusContact(contact, configurationReady) {
  const contactId = String(contact?.id || '');
  const email = String(contact?.email || '').trim().toLowerCase();
  const recipientHash = email ? newsletterRecipientHash(email) : '';
  if (!contactId || !/^[a-f0-9]{64}$/.test(recipientHash)) {
    return { eligible: false, reason: 'provider_contact_invalid', contactId, recipientHash, mapping: null };
  }
  if (typeof contact?.unsubscribed !== 'boolean') {
    throw httpError('newsletter_census_contact_malformed', 502);
  }
  const mappingSnapshot = await CONTACT_DOC(contactId).get();
  const mapping = mappingSnapshot.exists ? (mappingSnapshot.data() || {}) : null;
  if (!mapping || mapping.contactId !== contactId || mapping.recipientHash !== recipientHash) {
    return { eligible: false, reason: 'unmapped_provider_contact', contactId, recipientHash, mapping };
  }
  const uid = String(mapping.uid || '');
  if (!uid || mapping.state !== 'active') {
    return { eligible: false, reason: 'provider_mapping_not_active', contactId, recipientHash, mapping };
  }
  const [consentSnapshot, deletionSnapshot, suppressionSnapshot, auth] = await Promise.all([
    CONSENT_DOC(uid).get(),
    privacyDeletionJobDoc(uid).get(),
    SUPPRESSION_DOC(recipientHash).get(),
    authStatus(uid),
  ]);
  const consent = consentSnapshot.exists ? (consentSnapshot.data() || {}) : null;
  const currentConsent = consent?.state === 'subscribed'
    && consent.recipientHash === recipientHash
    && consent.providerContactId === contactId
    && !consentForbidsActivation(consent)
    && !mappingForbidsActivation(mapping);
  if (deletionSnapshot.exists) {
    return { eligible: false, reason: 'account_deletion_pending', contactId, recipientHash, mapping, currentConsent };
  }
  if (suppressionSnapshot.exists) {
    return { eligible: false, reason: 'recipient_suppressed', contactId, recipientHash, mapping, currentConsent };
  }
  if (!currentConsent) {
    return { eligible: false, reason: 'consent_not_current', contactId, recipientHash, mapping, currentConsent };
  }
  if (!auth.user) {
    return { eligible: false, reason: 'account_deleted', contactId, recipientHash, mapping, currentConsent };
  }
  if (auth.user.disabled) {
    return { eligible: false, reason: 'account_disabled', contactId, recipientHash, mapping, currentConsent };
  }
  if (auth.user.emailVerified !== true) {
    return { eligible: false, reason: 'verified_email_required', contactId, recipientHash, mapping, currentConsent };
  }
  if (newsletterRecipientHash(auth.user.email) !== recipientHash) {
    return { eligible: false, reason: 'auth_email_changed', contactId, recipientHash, mapping, currentConsent };
  }
  if (contact?.unsubscribed === true) {
    return { eligible: false, reason: 'contact.unsubscribed', contactId, recipientHash, mapping, currentConsent };
  }
  if (!configurationReady) {
    return { eligible: false, reason: 'newsletter_disabled', contactId, recipientHash, mapping, currentConsent };
  }
  return { eligible: true, contactId, recipientHash, mapping, currentConsent };
}

const PROVIDER_CENSUS_AUTHORIZED_STATES = new Set(['eligible', 'recovered']);
const PROVIDER_CENSUS_REMOVED_STATES = new Set(['deleted', 'opted_out', 'suspended']);
const PROVIDER_CENSUS_RESERVATION_STATES = new Set(['reserved', 'creating', 'created_inert', 'mapped']);

function censusMappingMatches(audit) {
  return Boolean(
    audit?.mapping?.uid
    && audit.mapping.contactId === audit.contactId
    && audit.mapping.recipientHash === audit.recipientHash,
  );
}

function providerDeliveryControlsStopped(state) {
  return !state?.exists || state.unsubscribed === true || state.segmentMember === false;
}

async function providerCensusReservationInProgress(recipientHash, contactId, now = new Date()) {
  if (!/^[a-f0-9]{64}$/.test(String(recipientHash || ''))) return false;
  const snapshot = await CONTACT_RESERVATION_DOC(recipientHash).get();
  if (!snapshot.exists) return false;
  const reservation = snapshot.data() || {};
  const reservedContactId = String(reservation.contactId || '');
  const latestAt = Math.max(
    dateMillis(reservation.updatedAt),
    dateMillis(reservation.providerContactResolvedAt),
    dateMillis(reservation.providerCreateStartedAt),
    dateMillis(reservation.createdAt),
  );
  return Boolean(
    reservation.uid
    && reservation.recipientHash === recipientHash
    && PROVIDER_CENSUS_RESERVATION_STATES.has(reservation.state)
    && (!reservedContactId || reservedContactId === contactId)
    && latestAt
    && now.getTime() - latestAt <= CONTACT_RESERVATION_CENSUS_GUARD_MS
    && latestAt <= now.getTime() + 60_000,
  );
}

async function proveProviderCensusOutcome(contact, reason, configurationReady) {
  const contactId = String(contact?.id || '');
  const email = String(contact?.email || '').trim().toLowerCase();
  const recipientHash = email ? newsletterRecipientHash(email) : '';
  const provider = await providerContactProjectionState(contactId, recipientHash);
  if (providerDeliveryControlsStopped(provider)) {
    return { state: 'fenced', reason, emailPresent: Boolean(email) };
  }
  if (!provider.emailMatches) {
    // Identity drift is not a delivery stop. The contact id is still reachable
    // by a Broadcast while globally active and in the managed segment, so stop
    // both controls by id and prove the provider state again.
    await deprojectProviderContact({ contactId });
    const finalProvider = await providerContactProjectionState(contactId, recipientHash);
    if (providerDeliveryControlsStopped(finalProvider)) {
      return { state: 'fenced', reason: 'contact.email_changed', emailPresent: Boolean(email) };
    }
    throw httpError('newsletter_census_fence_unproven', 503);
  }

  // A concurrent DOI may legitimately have replaced the stale census view.
  // Count it as eligible only after re-reading the complete current contract.
  const refreshed = await inspectProviderCensusContact(contact, configurationReady);
  if (refreshed.eligible) return { state: 'eligible_after_revalidation', reason: '' };
  if (censusMappingMatches(refreshed)) {
    const revalidated = await validateNewsletterContact(refreshed.mapping);
    if (revalidated?.state === 'in_progress') {
      return { state: 'retry_after_revalidation', reason: 'contact_projection_in_progress' };
    }
    if (PROVIDER_CENSUS_AUTHORIZED_STATES.has(revalidated?.state)) {
      return { state: 'eligible_after_revalidation', reason: '' };
    }
    const finalProvider = await providerContactProjectionState(contactId, recipientHash);
    if (providerDeliveryControlsStopped(finalProvider)) {
      return {
        state: 'fenced',
        reason: revalidated?.reason || refreshed.reason || reason,
        emailPresent: Boolean(email),
      };
    }
  }
  throw httpError('newsletter_census_fence_unproven', 503);
}

async function fenceProviderCensusContact(contact, audit) {
  const { contactId, recipientHash, mapping, reason, currentConsent } = audit;
  if (!contactId) throw httpError('newsletter_provider_contact_invalid', 503);
  const configurationReady = newsletterConfiguration().ready;
  const validMapping = censusMappingMatches(audit);
  if (validMapping) {
    // Re-read consent/Auth/provider state through the normal fail-closed sweep
    // immediately before any removal. This prevents a stale census page from
    // clobbering a concurrent, freshly confirmed projection.
    const revalidated = await validateNewsletterContact(mapping);
    if (revalidated?.state === 'in_progress') {
      return { state: 'retry_after_revalidation', reason: 'contact_projection_in_progress' };
    }
    if (PROVIDER_CENSUS_AUTHORIZED_STATES.has(revalidated?.state)) {
      return { state: 'eligible_after_revalidation', reason: '' };
    }
    if (revalidated?.state === 'invalid_mapping') {
      // validateNewsletterContact intentionally performs no provider write for
      // an invalid mapping. Re-inspect once: a concurrent fresh mapping may be
      // eligible; otherwise this census row must be explicitly removed.
      const refreshed = await inspectProviderCensusContact(contact, configurationReady);
      if (refreshed.eligible) return { state: 'eligible_after_revalidation', reason: '' };
      if (censusMappingMatches(refreshed)) {
        const retry = await validateNewsletterContact(refreshed.mapping);
        if (retry?.state === 'in_progress') {
          return { state: 'retry_after_revalidation', reason: 'contact_projection_in_progress' };
        }
        if (PROVIDER_CENSUS_AUTHORIZED_STATES.has(retry?.state)) {
          return { state: 'eligible_after_revalidation', reason: '' };
        }
        if (!PROVIDER_CENSUS_REMOVED_STATES.has(retry?.state)) {
          await deprojectProviderContact({ contactId });
        }
      } else {
        if (await providerCensusReservationInProgress(recipientHash, contactId)) {
          return { state: 'retry_after_revalidation', reason: 'contact_reservation_in_progress' };
        }
        await deprojectProviderContact({ contactId });
      }
    } else if (!PROVIDER_CENSUS_REMOVED_STATES.has(revalidated?.state)) {
      await deprojectProviderContact({ contactId });
    }
    return proveProviderCensusOutcome(
      contact,
      revalidated?.reason || reason,
      configurationReady,
    );
  }
  // A provider create is intentionally inert before its id-to-uid mapping is
  // committed. Re-read both mapping and the bounded reservation immediately
  // before removing an apparently unmapped row so the census cannot cancel a
  // valid DOI that is between those two durable steps.
  if (reason === 'unmapped_provider_contact') {
    const refreshed = await inspectProviderCensusContact(contact, configurationReady);
    if (refreshed.eligible) return { state: 'eligible_after_revalidation', reason: '' };
    if (censusMappingMatches(refreshed)) {
      const revalidated = await validateNewsletterContact(refreshed.mapping);
      if (revalidated?.state === 'in_progress') {
        return { state: 'retry_after_revalidation', reason: 'contact_projection_in_progress' };
      }
      if (PROVIDER_CENSUS_AUTHORIZED_STATES.has(revalidated?.state)) {
        return { state: 'eligible_after_revalidation', reason: '' };
      }
    } else if (await providerCensusReservationInProgress(recipientHash, contactId)) {
      return { state: 'retry_after_revalidation', reason: 'contact_reservation_in_progress' };
    }
  }
  if (reason === 'newsletter_disabled' && mapping && currentConsent) {
    await suspendIncompleteNewsletterContact(mapping, reason);
    return proveProviderCensusOutcome(contact, reason, configurationReady);
  }
  let queued = null;
  if (mapping && currentConsent && reason === 'contact.unsubscribed') {
    const withdrawal = await withdrawNewsletterConsent(mapping, reason, {
      eventAt: new Date(),
      liveStopConfirmed: true,
    });
    queued = withdrawal.withdrawn ? { contactId } : null;
  } else if (mapping && currentConsent && [
    'account_deleted',
    'account_disabled',
    'verified_email_required',
    'auth_email_changed',
  ].includes(reason)) {
    queued = await queueIneligibleNewsletterConsent(mapping.uid, {
      expectedRecipientHash: recipientHash,
      expectedContactId: contactId,
      reason,
    });
  } else if (reason === 'recipient_suppressed' && recipientHash) {
    await fenceRecipientHash(recipientHash, reason, { eventAt: new Date() });
    queued = mapping ? { contactId } : null;
  }

  if (reason === 'account_deleted' || reason === 'account_deletion_pending') {
    await deleteNewsletterResendContact({ contactId });
  } else {
    await deprojectProviderContact({ contactId });
  }
  if (queued && mapping) await completeDeprojection(mapping.uid, contactId);
  return proveProviderCensusOutcome(contact, reason, configurationReady);
}

async function claimProviderCensusRun(stateRef, ownerId, now, contractFingerprint) {
  let claim = null;
  await db().runTransaction(async (tx) => {
    const snapshot = await tx.get(stateRef);
    const prior = snapshot.exists ? (snapshot.data() || {}) : {};
    if (prior.censusOwnerId && prior.censusOwnerId !== ownerId
      && dateMillis(prior.censusLeaseUntil) > now.getTime()) return;
    const resume = prior.inProgress === true
      && prior.restartRequired !== true
      && prior.contractFingerprint === contractFingerprint
      && /^[a-f0-9]{24}$/.test(String(prior.runId || ''));
    const runId = resume ? String(prior.runId) : randomBytes(12).toString('hex');
    const startedAt = resume && prior.startedAt ? prior.startedAt : now;
    const mutationEpoch = String(prior.eligibilityMutationEpoch || '')
      || randomBytes(12).toString('hex');
    claim = { prior, resume, runId, startedAt, mutationEpoch };
    tx.set(stateRef, {
      runId,
      eligibilityMutationEpoch: mutationEpoch,
      runMutationEpoch: mutationEpoch,
      contractFingerprint,
      restartRequired: false,
      censusOwnerId: ownerId,
      censusLeaseUntil: new Date(now.getTime() + PROVIDER_CENSUS_LEASE_MS),
      inProgress: true,
      complete: false,
      zeroFailures: false,
      cursorAfter: resume ? String(prior.cursorAfter || '') || null : null,
      pages: resume ? Math.max(0, Number(prior.pages) || 0) : 0,
      scanned: resume ? Math.max(0, Number(prior.scanned) || 0) : 0,
      eligible: resume ? Math.max(0, Number(prior.eligible) || 0) : 0,
      fenced: resume ? Math.max(0, Number(prior.fenced) || 0) : 0,
      failed: resume ? Math.max(0, Number(prior.failed) || 0) : 0,
      startedAt,
      lastAttemptStartedAt: now,
      lastError: null,
      updatedAt: now,
    }, { merge: true });
  });
  return claim;
}

async function writeProviderCensusState(stateRef, ownerId, patch, {
  release = false,
  expectedMutationEpoch = '',
  allowMutationEpochMismatch = false,
} = {}) {
  await db().runTransaction(async (tx) => {
    const snapshot = await tx.get(stateRef);
    const live = snapshot.exists ? (snapshot.data() || {}) : null;
    if (!live || live.censusOwnerId !== ownerId) {
      throw httpError('newsletter_census_lease_lost', 409);
    }
    if (!allowMutationEpochMismatch
      && expectedMutationEpoch
      && String(live.eligibilityMutationEpoch || '') !== expectedMutationEpoch) {
      throw httpError('newsletter_census_mutated', 409);
    }
    const now = new Date();
    tx.set(stateRef, {
      ...patch,
      censusOwnerId: release ? null : ownerId,
      censusLeaseUntil: release ? null : new Date(now.getTime() + PROVIDER_CENSUS_LEASE_MS),
      updatedAt: now,
    }, { merge: true });
  });
}

async function pendingNewsletterActivationExists() {
  const snapshot = await db().collection('newsletterProjectionQueue')
    .where('desiredState', '==', 'subscribed')
    .limit(1)
    .get();
  return (snapshot.docs || []).length > 0;
}

export async function censusNewsletterProviderSegment({ pageSize = 25, maxPages = 1 } = {}) {
  const boundedPageSize = Math.max(1, Math.min(100, Number(pageSize) || 25));
  const boundedMaxPages = Math.max(1, Math.min(100, Number(maxPages) || 1));
  const client = resendClient();
  const { segmentId } = providerSettings();
  const configurationReady = newsletterConfiguration().ready;
  const contractFingerprint = sha256(JSON.stringify({
    version: PROVIDER_CENSUS_CONTRACT_VERSION,
    consentVersion: NEWSLETTER_CONSENT_VERSION,
    segmentId,
    configurationReady,
  }));
  const stateRef = CENSUS_STATE_DOC();
  const ownerId = randomBytes(16).toString('hex');
  const claimedAt = new Date();
  const claim = await claimProviderCensusRun(
    stateRef,
    ownerId,
    claimedAt,
    contractFingerprint,
  );
  if (!claim) {
    return {
      pages: 0, scanned: 0, eligible: 0, fenced: 0, failed: 0,
      complete: false, zeroFailures: false, busy: true,
    };
  }
  const { prior, resume, runId, mutationEpoch } = claim;
  const result = resume ? {
    pages: Math.max(0, Number(prior.pages) || 0),
    scanned: Math.max(0, Number(prior.scanned) || 0),
    eligible: Math.max(0, Number(prior.eligible) || 0),
    fenced: Math.max(0, Number(prior.fenced) || 0),
    failed: Math.max(0, Number(prior.failed) || 0),
    complete: false,
    zeroFailures: false,
  } : {
    pages: 0,
    scanned: 0,
    eligible: 0,
    fenced: 0,
    failed: 0,
    complete: false,
    zeroFailures: false,
  };
  let after = resume ? String(prior.cursorAfter || '') : '';
  let hasMore = true;
  let pagesThisInvocation = 0;
  const seenCursors = new Set(after ? [after] : []);
  let released = false;
  let activationPending = false;

  try {
    while (hasMore && pagesThisInvocation < boundedMaxPages) {
      const response = await client.contacts.list({
        segmentId,
        limit: boundedPageSize,
        ...(after ? { after } : {}),
      });
      providerError(response, 'newsletter_segment_census');
      const page = response?.data;
      if (!page || !Array.isArray(page.data) || typeof page.has_more !== 'boolean') {
        throw httpError('newsletter_census_response_malformed', 502);
      }
      const contacts = page.data;
      hasMore = page.has_more;
      result.pages += 1;
      pagesThisInvocation += 1;
      for (const contact of contacts) {
        result.scanned += 1;
        try {
          const audit = await inspectProviderCensusContact(contact, configurationReady);
          if (audit.eligible) result.eligible += 1;
          else {
            const fenced = await fenceProviderCensusContact(contact, audit);
            if (fenced?.state === 'eligible_after_revalidation') result.eligible += 1;
            else if (fenced?.state === 'retry_after_revalidation') result.failed += 1;
            else result.fenced += 1;
          }
        } catch {
          result.failed += 1;
        }
      }
      if (hasMore) {
        const nextCursor = String(contacts.at(-1)?.id || '');
        if (!nextCursor || seenCursors.has(nextCursor)) {
          throw httpError('newsletter_census_cursor_stalled', 503);
        }
        seenCursors.add(nextCursor);
        after = nextCursor;
      }

      const complete = !hasMore;
      activationPending = complete ? await pendingNewsletterActivationExists() : false;
      const zeroFailures = complete && result.failed === 0 && !activationPending;
      await writeProviderCensusState(stateRef, ownerId, {
        ...result,
        runId,
        inProgress: !complete,
        complete,
        zeroFailures,
        activationPending,
        cursorAfter: complete ? null : after,
        ...(complete ? { completedAt: new Date() } : {}),
        ...(zeroFailures ? {
          lastZeroFailureCensusAt: new Date(),
          lastZeroFailureCensusRunId: runId,
        } : {}),
        lastError: null,
      }, { release: complete, expectedMutationEpoch: mutationEpoch });
      released = complete;
    }
    result.complete = !hasMore;
    result.zeroFailures = result.complete && result.failed === 0 && !activationPending;
    if (activationPending) result.activationPending = true;
    if (!released) {
      await writeProviderCensusState(stateRef, ownerId, {
        ...result,
        runId,
        inProgress: true,
        complete: false,
        zeroFailures: false,
        cursorAfter: after || null,
        lastError: null,
      }, { release: true, expectedMutationEpoch: mutationEpoch });
      released = true;
    }
    return result;
  } catch (error) {
    const censusMutated = error?.message === 'newsletter_census_mutated';
    if (!released) {
      try {
        await writeProviderCensusState(stateRef, ownerId, {
          ...result,
          runId,
          inProgress: !censusMutated,
          complete: false,
          zeroFailures: false,
          restartRequired: censusMutated,
          cursorAfter: censusMutated ? null : after || null,
          lastError: String(error?.message || 'provider_census_failed').slice(0, 100),
        }, {
          release: true,
          expectedMutationEpoch: mutationEpoch,
          allowMutationEpochMismatch: censusMutated,
        });
      } catch {
        // A newer owner has already invalidated this invocation's authority.
      }
    }
    if (censusMutated) {
      return {
        ...result,
        complete: false,
        zeroFailures: false,
        mutated: true,
      };
    }
    throw error;
  }
}

export async function reconcileNewsletterProjections({ limit = 25, now = new Date() } = {}) {
  if (!String(process.env.RESEND_API_KEY || '').trim()
    || !String(process.env.RESEND_NEWSLETTER_SEGMENT_ID || '').trim()) {
    await CENSUS_STATE_DOC().set({
      inProgress: false,
      complete: false,
      zeroFailures: false,
      censusOwnerId: null,
      censusLeaseUntil: null,
      lastError: 'newsletter_config_missing',
      updatedAt: new Date(),
    }, { merge: true });
    return {
      configured: false,
      attempted: 0,
      completed: 0,
      failed: 0,
      sweep: { scanned: 0, eligible: 0, fenced: 0, failed: 0, wrapped: false },
    };
  }
  const snapshot = await db().collection('newsletterProjectionQueue')
    .where('state', '==', 'pending')
    .where('nextAttemptAt', '<=', now)
    .orderBy('nextAttemptAt', 'asc')
    .limit(Math.max(1, Math.min(50, Number(limit) || 25)))
    .get();
  const result = { configured: true, attempted: 0, completed: 0, failed: 0 };
  for (const doc of snapshot.docs || []) {
    const claim = await claimProjection(doc.ref || PROJECTION_DOC(doc.id), now);
    if (!claim) continue;
    result.attempted += 1;
    try {
      await reconcileProjectionClaim(claim);
      result.completed += 1;
    } catch (error) {
      await retryProjection(claim.ref, claim, error);
      result.failed += 1;
    }
  }
  result.sweep = await sweepActiveNewsletterContacts({ limit });
  result.census = await censusNewsletterProviderSegment();
  return result;
}

export const __newsletterTest = {
  confirmationTokenHash,
  createConfirmationToken,
  validConfirmationToken,
  publicStatus,
  isBoundedSelfProjectionEvent,
  sendConfirmationEmail,
  TOKEN_TTL_MS,
};
