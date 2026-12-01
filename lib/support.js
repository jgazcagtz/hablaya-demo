import crypto from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, db } from './firebase-admin.js';
import { recordExternalRef, recordExternalRefInTransaction } from './external-refs.js';

const STRIPE_SUPPORT_SOURCE = 'stripe';
const DEFAULT_MIN_CENTS = 100;
const DEFAULT_MAX_CENTS = 50000;
const ACTIVE_RECONCILIATION_LIMIT = 2;

export function normalizeSupportEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  return clean && clean.includes('@') ? clean : null;
}

export function normalizeSupportEmailHash(value) {
  const clean = String(value || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(clean) ? clean : null;
}

export function normalizeSupportUid(value) {
  const clean = String(value || '').trim();
  return clean
    && clean.length <= 128
    && !/[\/\\\u0000-\u001f\u007f]/.test(clean)
    ? clean
    : null;
}

export function minSupportCents() {
  const n = Number(process.env.STRIPE_DONATION_MIN_CENTS || DEFAULT_MIN_CENTS);
  return Number.isFinite(n) && n >= DEFAULT_MIN_CENTS ? Math.round(n) : DEFAULT_MIN_CENTS;
}

export function maxSupportCents() {
  const minimum = minSupportCents();
  const fallback = Math.max(DEFAULT_MAX_CENTS, minimum);
  const n = Number(process.env.STRIPE_DONATION_MAX_CENTS || fallback);
  return Number.isFinite(n) && n >= minimum ? Math.round(n) : fallback;
}

export function supportCurrency() {
  const raw = String(process.env.STRIPE_DONATION_CURRENCY || 'usd').trim().toLowerCase();
  return /^[a-z]{3}$/.test(raw) ? raw : 'usd';
}

function supportHashSalt({ optional = false } = {}) {
  // This value is a durable claim-index key, not a disposable session secret.
  // Rotating it without a migration makes earlier email-hash claims unreachable.
  const salt = process.env.SUPPORT_EMAIL_HASH_SALT;
  if (salt) return salt;
  if (optional) return null;
  const err = new Error('support_hash_salt_missing');
  err.status = 503;
  throw err;
}

export function supportEmailHash(email, opts = {}) {
  const normalized = normalizeSupportEmail(email);
  if (!normalized) return null;
  const salt = supportHashSalt(opts);
  if (!salt) return null;
  return crypto.createHmac('sha256', salt).update(normalized).digest('hex');
}

function supportIdentityError(message, status = 409) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function verifiedSupportEmail(uid, assertedEmail) {
  let authUser;
  try {
    authUser = await adminAuth().getUser(uid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') throw supportIdentityError('account_deleted');
    throw error;
  }
  if (authUser?.disabled) throw supportIdentityError('account_disabled');
  if (authUser?.emailVerified !== true) {
    throw supportIdentityError('verified_email_required', 403);
  }
  const currentEmail = normalizeSupportEmail(authUser.email);
  if (!currentEmail) throw supportIdentityError('email_required', 400);
  const claimedEmail = normalizeSupportEmail(assertedEmail);
  if (claimedEmail && claimedEmail !== currentEmail) {
    throw supportIdentityError('support_email_changed');
  }
  return currentEmail;
}

export function sanitizeSupporterStatus(supporter = null) {
  if (!supporter || typeof supporter !== 'object') return { active: false };
  return {
    active: !!supporter.active,
    source: supporter.source || null,
    lifetime: !!supporter.lifetime,
    since: toMillis(supporter.since),
    amountCents: Number.isFinite(Number(supporter.amountCents)) ? Number(supporter.amountCents) : null,
    currency: supporter.currency || null,
  };
}

export function isSupporterActive(supporter = null) {
  return !!sanitizeSupporterStatus(supporter).active;
}

function toMillis(v) {
  if (!v) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  if (typeof v.toMillis === 'function') {
    try { return v.toMillis(); } catch { return null; }
  }
  if (typeof v.toDate === 'function') {
    try { return v.toDate().getTime(); } catch { return null; }
  }
  return null;
}

function providerId(value) {
  const clean = String(value || '').trim();
  return clean ? clean.slice(0, 512) : null;
}

function contributionKeyForEvent(event = {}) {
  const paymentIntentId = providerId(event.providerPaymentIntentId);
  const supportId = providerId(event.providerSupportId);
  const identity = paymentIntentId
    ? `payment_intent:${paymentIntentId}`
    : supportId
      ? `support:${supportId}`
      : null;
  if (!identity) return null;
  return `c_${crypto.createHash('sha256').update(identity).digest('hex').slice(0, 40)}`;
}

function providerTimestamp(value) {
  const millis = toMillis(value);
  return millis == null ? null : new Date(millis).toISOString();
}

function normalizeContributionEntry(value = {}) {
  const amountCents = Number(value.amountCents);
  return {
    eligible: value.eligible === true,
    refunded: value.refunded === true,
    amountCents: Number.isFinite(amountCents) ? Math.round(amountCents) : null,
    currency: providerId(value.currency)?.toUpperCase() || null,
    paidEventId: providerId(value.paidEventId),
    paidProviderEventId: providerId(value.paidProviderEventId),
    paidProviderSupportId: providerId(value.paidProviderSupportId),
    paidCreatedAtProvider: providerTimestamp(value.paidCreatedAtProvider),
    refundEventId: providerId(value.refundEventId),
    refundProviderEventId: providerId(value.refundProviderEventId),
    refundProviderSupportId: providerId(value.refundProviderSupportId),
    refundCreatedAtProvider: providerTimestamp(value.refundCreatedAtProvider),
    providerPaymentIntentId: providerId(value.providerPaymentIntentId),
  };
}

function contributionOrder(createdAtProvider, eventId) {
  return `${providerId(createdAtProvider) || ''}\u0000${providerId(eventId) || ''}`;
}

function mergeContributionEntries(left = {}, right = {}) {
  const current = normalizeContributionEntry(left);
  const candidate = normalizeContributionEntry(right);
  const next = {
    ...current,
    eligible: current.eligible || candidate.eligible,
    refunded: current.refunded || candidate.refunded,
    providerPaymentIntentId: current.providerPaymentIntentId || candidate.providerPaymentIntentId,
  };
  if (
    candidate.paidEventId
    && (!current.paidEventId || contributionOrder(candidate.paidCreatedAtProvider, candidate.paidEventId)
      >= contributionOrder(current.paidCreatedAtProvider, current.paidEventId))
  ) {
    Object.assign(next, {
      amountCents: candidate.amountCents,
      currency: candidate.currency,
      paidEventId: candidate.paidEventId,
      paidProviderEventId: candidate.paidProviderEventId,
      paidProviderSupportId: candidate.paidProviderSupportId,
      paidCreatedAtProvider: candidate.paidCreatedAtProvider,
    });
  }
  if (
    candidate.refundEventId
    && (!current.refundEventId || contributionOrder(candidate.refundCreatedAtProvider, candidate.refundEventId)
      >= contributionOrder(current.refundCreatedAtProvider, current.refundEventId))
  ) {
    Object.assign(next, {
      refundEventId: candidate.refundEventId,
      refundProviderEventId: candidate.refundProviderEventId,
      refundProviderSupportId: candidate.refundProviderSupportId,
      refundCreatedAtProvider: candidate.refundCreatedAtProvider,
    });
  }
  return next;
}

function contributionEntryFromEvent(event, { eligible = false, refund = false } = {}) {
  const createdAtProvider = event.createdAt || event.createdAtProvider || null;
  return normalizeContributionEntry({
    eligible,
    refunded: refund,
    amountCents: eligible ? event.amountCents : null,
    currency: eligible ? (event.currency || supportCurrency().toUpperCase()) : null,
    paidEventId: eligible ? event.eventId : null,
    paidProviderEventId: eligible ? event.providerEventId : null,
    paidProviderSupportId: eligible ? event.providerSupportId : null,
    paidCreatedAtProvider: eligible ? createdAtProvider : null,
    refundEventId: refund ? event.eventId : null,
    refundProviderEventId: refund ? event.providerEventId : null,
    refundProviderSupportId: refund ? event.providerSupportId : null,
    refundCreatedAtProvider: refund ? createdAtProvider : null,
    providerPaymentIntentId: event.providerPaymentIntentId,
  });
}

function contributionIsActive(entry = {}) {
  return entry.eligible === true && entry.refunded !== true;
}

function selectActiveContribution(candidates = []) {
  return candidates
    .filter((candidate) => contributionIsActive(candidate?.entry))
    .sort((a, b) => contributionOrder(a.entry.paidCreatedAtProvider, a.entry.paidEventId)
      .localeCompare(contributionOrder(b.entry.paidCreatedAtProvider, b.entry.paidEventId)))
    .at(-1) || null;
}

function selectActiveClaim(candidates = []) {
  return candidates
    .filter((candidate) => candidate?.claim?.active === true)
    .sort((a, b) => contributionOrder(a.claim.since, a.claim.eventId)
      .localeCompare(contributionOrder(b.claim.since, b.claim.eventId)))
    .at(-1) || null;
}

function snapshotDocs(snapshot) {
  return (snapshot?.docs || []).map((doc) => ({
    id: doc.id,
    data: doc.data?.() || {},
  }));
}

function supporterPatchFromContribution(entry, emailHash) {
  return {
    active: true,
    source: STRIPE_SUPPORT_SOURCE,
    lifetime: true,
    since: entry.paidCreatedAtProvider || FieldValue.serverTimestamp(),
    amountCents: entry.amountCents,
    currency: entry.currency || 'USD',
    providerEventId: entry.paidProviderEventId || null,
    providerSupportId: entry.paidProviderSupportId || null,
    providerPaymentIntentId: entry.providerPaymentIntentId || null,
    supportEventId: entry.paidEventId,
    supportEmailHash: emailHash,
    matchedAt: FieldValue.serverTimestamp(),
  };
}

function supporterPatchFromClaim(claim, emailHash) {
  return {
    active: true,
    source: claim.source || STRIPE_SUPPORT_SOURCE,
    lifetime: true,
    since: claim.since || FieldValue.serverTimestamp(),
    amountCents: claim.amountCents ?? null,
    currency: claim.currency || 'USD',
    supportEventId: claim.eventId || null,
    supportEmailHash: emailHash,
    matchedAt: FieldValue.serverTimestamp(),
  };
}

function inactivePatchFromContribution(entry, emailHash) {
  return {
    active: false,
    source: STRIPE_SUPPORT_SOURCE,
    lifetime: false,
    revokedAt: entry?.refundCreatedAtProvider || FieldValue.serverTimestamp(),
    revokeEventId: entry?.refundEventId || null,
    supportEmailHash: emailHash,
  };
}

async function findUserByEmailHash(emailHash) {
  if (!emailHash) return null;
  const snap = await db().collection('users')
    .where('supportEmailHash', '==', emailHash)
    .limit(1)
    .get();
  const doc = snap.docs?.[0];
  return doc ? { uid: doc.id, data: doc.data?.() || {} } : null;
}

async function findSupportEventByProviderSupportId(providerSupportId) {
  if (!providerSupportId) return null;
  const snap = await db().collection('supportEvents')
    .where('providerSupportId', '==', providerSupportId)
    .where('kind', '==', 'support')
    .limit(1)
    .get();
  const doc = snap.docs?.[0];
  return doc ? { eventId: doc.id, data: doc.data?.() || {} } : null;
}

async function findSupportEventByProviderPaymentIntentId(providerPaymentIntentId) {
  if (!providerPaymentIntentId) return null;
  const snap = await db().collection('supportEvents')
    .where('providerPaymentIntentId', '==', providerPaymentIntentId)
    .where('kind', '==', 'support')
    .limit(1)
    .get();
  const doc = snap.docs?.[0];
  return doc ? { eventId: doc.id, data: doc.data?.() || {} } : null;
}

function activeContributionsQuery(firestore, emailHash) {
  return firestore.collection('supportEvents')
    .where('recordType', '==', 'support_contribution')
    .where('emailHash', '==', emailHash)
    .where('eligible', '==', true)
    .where('refunded', '==', false)
    .limit(ACTIVE_RECONCILIATION_LIMIT);
}

function activeClaimsQuery(firestore, uid) {
  return firestore.collection('supportClaims')
    .where('matchedUid', '==', uid)
    .where('active', '==', true)
    .limit(ACTIVE_RECONCILIATION_LIMIT);
}

function metadataValue(metadata = {}, key) {
  const value = metadata?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// A shared Stripe account can receive payments for unrelated products.
export function isHablaYaSupportSession(session = {}) {
  const metadata = session.metadata || {};
  const uid = normalizeSupportUid(metadataValue(metadata, 'uid'));
  return session.mode === 'payment'
    && metadata.source === STRIPE_SUPPORT_SOURCE
    && metadata.entitlement === 'ai_practice_language_switching'
    && !!uid
    && (!session.client_reference_id || session.client_reference_id === uid);
}

export function stripeSupportEventFromCheckoutSession(session = {}, { eventId } = {}) {
  const metadata = session.metadata || {};
  const customer = session.customer_details || {};
  const email = normalizeSupportEmail(
    customer.email
    || session.customer_email
    || metadataValue(metadata, 'email')
  );
  const amountCents = Number.isFinite(Number(session.amount_total))
    ? Math.round(Number(session.amount_total))
    : null;
  const currency = String(session.currency || supportCurrency()).toUpperCase();
  return {
    source: STRIPE_SUPPORT_SOURCE,
    eventId: eventId ? `stripe_${eventId}` : `stripe_checkout_${session.id || crypto.randomUUID()}`,
    kind: isHablaYaSupportSession(session) && session.payment_status === 'paid' ? 'support' : 'unknown',
    email,
    emailHash: normalizeSupportEmailHash(metadataValue(metadata, 'emailHash')),
    uid: normalizeSupportUid(metadataValue(metadata, 'uid') || metadataValue(metadata, 'userId')),
    amountCents,
    currency,
    providerEventId: eventId || null,
    providerSupportId: session.id || null,
    providerPaymentIntentId: typeof session.payment_intent === 'string'
      ? session.payment_intent : (session.payment_intent?.id || null),
    createdAt: session.created ? new Date(Number(session.created) * 1000).toISOString() : null,
  };
}

export function stripeSupportEventFromChargeRefund(charge = {}, { eventId } = {}) {
  const metadata = charge.metadata || {};
  const billing = charge.billing_details || {};
  const email = normalizeSupportEmail(
    billing.email
    || metadataValue(metadata, 'email')
  );
  const amount = Number(charge.amount || 0);
  const amountRefunded = Number(charge.amount_refunded || 0);
  return {
    source: STRIPE_SUPPORT_SOURCE,
    eventId: eventId ? `stripe_${eventId}` : `stripe_refund_${charge.id || crypto.randomUUID()}`,
    kind: amount > 0 && amountRefunded >= amount ? 'refund' : 'partial_refund',
    email,
    emailHash: normalizeSupportEmailHash(metadataValue(metadata, 'emailHash')),
    uid: normalizeSupportUid(metadataValue(metadata, 'uid') || metadataValue(metadata, 'userId')),
    amountCents: Number.isFinite(amountRefunded) ? Math.round(amountRefunded) : null,
    currency: String(charge.currency || supportCurrency()).toUpperCase(),
    providerEventId: eventId || null,
    providerSupportId: charge.id || null,
    providerPaymentIntentId: typeof charge.payment_intent === 'string' ? charge.payment_intent : null,
    createdAt: charge.created ? new Date(Number(charge.created) * 1000).toISOString() : null,
  };
}

function contributionPathFromStoredEvent(event = {}) {
  const contributionKey = String(event.contributionKey || '');
  return /^c_[a-f0-9]{40}$/.test(contributionKey)
    ? `supportEvents/stripe_contribution_${contributionKey}`
    : null;
}

function recordSupportEventExternalRefs(tx, {
  uid,
  eventPath,
  contributionPath = null,
  emailHash = null,
} = {}) {
  const normalizedUid = normalizeSupportUid(uid);
  if (!normalizedUid) return;
  recordExternalRefInTransaction(tx, normalizedUid, {
    path: eventPath,
    kind: 'support_event',
  });
  if (contributionPath) {
    recordExternalRefInTransaction(tx, normalizedUid, {
      path: contributionPath,
      kind: 'support_contribution',
    });
  }
  const normalizedEmailHash = normalizeSupportEmailHash(emailHash);
  if (normalizedEmailHash) {
    recordExternalRefInTransaction(tx, normalizedUid, {
      path: `supportClaims/${normalizedEmailHash}`,
      kind: 'support_claim',
    });
  }
}

async function repairSupportEventExternalRefs(eventRef) {
  const firestore = db();
  await firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(eventRef);
    if (!snapshot.exists) return;
    const stored = snapshot.data() || {};
    recordSupportEventExternalRefs(tx, {
      uid: stored.matchedUid,
      eventPath: eventRef.path,
      contributionPath: contributionPathFromStoredEvent(stored),
      emailHash: stored.emailHash,
    });
  });
}

export async function recordStripeSupportEvent(event) {
  event.source = STRIPE_SUPPORT_SOURCE;
  event.emailHash = normalizeSupportEmailHash(event.emailHash);
  event.uid = normalizeSupportUid(event.uid);
  const firestore = db();
  const eventRef = firestore.doc(`supportEvents/${event.eventId}`);
  const existing = await eventRef.get();
  if (existing.exists) {
    await repairSupportEventExternalRefs(eventRef);
    return { ok: true, duplicate: true, eventId: event.eventId };
  }

  const eligible = event.kind === 'support'
    && event.amountCents != null
    && event.amountCents >= minSupportCents()
    && String(event.currency || '').toLowerCase() === supportCurrency();
  const refund = event.kind === 'refund';
  const reconcilesContribution = eligible || refund;
  const contributionKey = contributionKeyForEvent(event);
  const contributionPath = contributionKey ? `supportEvents/stripe_contribution_${contributionKey}` : null;
  const contributionRef = reconcilesContribution && contributionPath
    ? firestore.doc(contributionPath)
    : null;
  const preliminaryContributionSnap = contributionRef ? await contributionRef.get() : null;
  const preliminaryContribution = preliminaryContributionSnap?.exists
    ? preliminaryContributionSnap.data() || {}
    : {};
  let emailHash = normalizeSupportEmailHash(preliminaryContribution.emailHash)
    || event.emailHash
    || supportEmailHash(event.email, { optional: true });
  let previousSupport = null;

  if (refund) {
    previousSupport = await findSupportEventByProviderPaymentIntentId(event.providerPaymentIntentId)
      || await findSupportEventByProviderSupportId(event.providerSupportId);
    if (!emailHash && previousSupport?.data?.emailHash) {
      emailHash = normalizeSupportEmailHash(previousSupport.data.emailHash);
    }
    if (!event.uid && previousSupport?.data?.matchedUid) {
      event.uid = normalizeSupportUid(previousSupport.data.matchedUid);
    }
  }

  let candidateUid = normalizeSupportUid(preliminaryContribution.matchedUid)
    || event.uid
    || normalizeSupportUid(previousSupport?.data?.matchedUid);
  if (!candidateUid && emailHash) {
    const user = await findUserByEmailHash(emailHash);
    candidateUid = user?.uid || null;
  }

  const transactionResult = await firestore.runTransaction(async (tx) => {
    const eventSnap = await tx.get(eventRef);
    if (eventSnap.exists) {
      return { duplicate: true, matchedUid: null, emailHash: null };
    }

    const contributionSnap = contributionRef ? await tx.get(contributionRef) : null;
    const contribution = contributionSnap?.exists ? contributionSnap.data() || {} : {};
    const resolvedEmailHash = normalizeSupportEmailHash(contribution.emailHash) || emailHash;
    const claimRef = resolvedEmailHash ? firestore.doc(`supportClaims/${resolvedEmailHash}`) : null;
    const claimSnap = claimRef ? await tx.get(claimRef) : null;
    const claim = claimSnap?.exists ? claimSnap.data() || {} : {};
    const matchedUid = normalizeSupportUid(contribution.matchedUid)
      || event.uid
      || normalizeSupportUid(previousSupport?.data?.matchedUid)
      || normalizeSupportUid(claim.matchedUid)
      || candidateUid
      || null;
    const userRef = matchedUid ? firestore.doc(`users/${matchedUid}`) : null;

    let contributionEntry = normalizeContributionEntry(contribution);
    if (reconcilesContribution) {
      contributionEntry = mergeContributionEntries(
        contributionEntry,
        contributionEntryFromEvent(event, { eligible, refund }),
      );
    }

    // Read every materialization dependency before the first write. The two-row
    // limit is sufficient because the current claim/contribution can occupy at
    // most one row and reconciliation only needs one other active fallback.
    // Reading the UID materialization creates a transaction conflict for two
    // different claims that try to update the same user concurrently.
    if (reconcilesContribution && userRef) await tx.get(userRef);
    const activeContributionSnap = reconcilesContribution && resolvedEmailHash
      ? await tx.get(activeContributionsQuery(firestore, resolvedEmailHash))
      : null;
    const activeClaimSnap = reconcilesContribution && matchedUid
      ? await tx.get(activeClaimsQuery(firestore, matchedUid))
      : null;

    const currentContributionId = contributionPath?.split('/').at(-1) || null;
    const activeContributionCandidates = snapshotDocs(activeContributionSnap)
      .filter((doc) => doc.id !== currentContributionId)
      .map((doc) => ({
        key: providerId(doc.data.contributionKey)
          || String(doc.id).replace(/^stripe_contribution_/, ''),
        entry: normalizeContributionEntry(doc.data),
      }));
    if (reconcilesContribution && contributionIsActive(contributionEntry)) {
      activeContributionCandidates.push({ key: contributionKey, entry: contributionEntry });
    }
    const activeContribution = selectActiveContribution(activeContributionCandidates);
    const activeEntry = activeContribution?.entry || null;

    let claimPatch = null;
    if (reconcilesContribution && claimRef) {
      claimPatch = activeEntry
        ? {
            active: true,
            source: STRIPE_SUPPORT_SOURCE,
            lifetime: true,
            eventId: activeEntry.paidEventId,
            amountCents: activeEntry.amountCents,
            currency: activeEntry.currency || 'USD',
            since: activeEntry.paidCreatedAtProvider || claim.since || FieldValue.serverTimestamp(),
            revokedAt: null,
            revokeEventId: null,
            activeContributionKey: activeContribution.key,
          }
        : {
            active: false,
            source: STRIPE_SUPPORT_SOURCE,
            lifetime: false,
            eventId: contributionEntry.refundEventId || event.eventId,
            amountCents: null,
            currency: null,
            revokedAt: contributionEntry.refundCreatedAtProvider || FieldValue.serverTimestamp(),
            revokeEventId: contributionEntry.refundEventId || event.eventId,
            activeContributionKey: null,
          };
    }

    const activeClaimCandidates = snapshotDocs(activeClaimSnap)
      .filter((doc) => doc.id !== resolvedEmailHash)
      .map((doc) => ({ emailHash: doc.id, claim: doc.data }));
    if (claimPatch?.active) {
      activeClaimCandidates.push({ emailHash: resolvedEmailHash, claim: claimPatch });
    }
    const selectedClaim = selectActiveClaim(activeClaimCandidates);

    if (contributionRef) {
      tx.set(contributionRef, {
        recordType: 'support_contribution',
        source: STRIPE_SUPPORT_SOURCE,
        contributionKey,
        ...contributionEntry,
        emailHash: resolvedEmailHash,
        matchedUid,
        providerSupportId: contributionEntry.paidProviderSupportId
          || providerId(contribution.providerSupportId)
          || providerId(event.providerSupportId),
        createdAt: contribution.createdAt || FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }

    if (claimPatch && claimRef) {
      tx.set(claimRef, {
        ...claimPatch,
        contributionLedgerMode: 'per_contribution_records',
        contributionLedgerVersion: 2,
        lastContributionKey: contributionKey,
        matchedUid,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }

    if (reconcilesContribution && matchedUid) {
      const supporter = selectedClaim
        ? supporterPatchFromClaim(selectedClaim.claim, selectedClaim.emailHash)
        : activeEntry
          ? supporterPatchFromContribution(activeEntry, resolvedEmailHash)
          : inactivePatchFromContribution(contributionEntry, resolvedEmailHash);
      tx.set(userRef, {
        supporter,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }

    // The privacy-deletion inventory is part of the same commit as every
    // global support row. A provider retry can no longer observe a duplicate
    // event whose user-scoped deletion references were never persisted.
    recordSupportEventExternalRefs(tx, {
      uid: matchedUid,
      eventPath: eventRef.path,
      contributionPath: contributionRef ? contributionPath : null,
      emailHash: claimRef ? resolvedEmailHash : null,
    });

    const status = refund ? 'refund' : eligible ? 'eligible' : 'ignored';
    tx.set(eventRef, {
      recordType: 'provider_event',
      source: STRIPE_SUPPORT_SOURCE,
      kind: event.kind,
      status,
      contributionKey,
      emailHash: resolvedEmailHash,
      amountCents: event.amountCents ?? null,
      currency: event.currency || supportCurrency().toUpperCase(),
      providerEventId: event.providerEventId || null,
      providerSupportId: event.providerSupportId || null,
      providerPaymentIntentId: event.providerPaymentIntentId || null,
      createdAtProvider: event.createdAt || null,
      receivedAt: FieldValue.serverTimestamp(),
      matchedUid,
    });
    return {
      duplicate: false,
      matchedUid,
      emailHash: resolvedEmailHash,
      status,
      contributionWritten: !!contributionRef,
    };
  });

  if (transactionResult.duplicate) {
    await repairSupportEventExternalRefs(eventRef);
    return { ok: true, duplicate: true, eventId: event.eventId };
  }
  return {
    ok: true,
    duplicate: false,
    eventId: event.eventId,
    status: transactionResult.status,
    matchedUid: transactionResult.matchedUid,
  };
}

export async function applyPendingSupportForUser(uid, email, { optionalHash = false } = {}) {
  const normalizedUid = normalizeSupportUid(uid);
  if (!normalizedUid) {
    const err = new Error('invalid_support_uid');
    err.status = 400;
    throw err;
  }
  // Email-hash claims confer a paid supporter entitlement. Never trust the
  // decoded token's address alone: it can be unverified or stale for the token
  // lifetime. Re-read the current Firebase Auth identity before any claim
  // lookup or user materialization so inbox ownership is the authorization
  // boundary shared by every caller (including post-signin).
  const currentEmail = await verifiedSupportEmail(normalizedUid, email);
  const emailHash = supportEmailHash(currentEmail, { optional: optionalHash });
  if (!emailHash) {
    return {
      matched: false,
      claimStatus: 'email_unavailable',
      emailHash: null,
      supporter: { active: false },
    };
  }

  const firestore = db();
  const userRef = firestore.doc(`users/${normalizedUid}`);
  const claimRef = firestore.doc(`supportClaims/${emailHash}`);
  const result = await firestore.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const claimSnap = await tx.get(claimRef);
    const activeClaimSnap = await tx.get(activeClaimsQuery(firestore, normalizedUid));
    const profile = userSnap.exists ? userSnap.data() || {} : {};
    const storedClaim = claimSnap.exists ? claimSnap.data() || {} : null;
    const claimOwner = normalizeSupportUid(storedClaim?.matchedUid);
    // A recycled or changed email address must not transfer an existing
    // account-bound donation, or its privacy-deletion inventory, to a new UID.
    const claim = claimOwner && claimOwner !== normalizedUid ? null : storedClaim;
    const candidates = snapshotDocs(activeClaimSnap)
      .filter((doc) => doc.id !== emailHash)
      .map((doc) => ({ emailHash: doc.id, claim: doc.data }));
    if (claim?.active) candidates.push({ emailHash, claim });

    const selectedClaim = selectActiveClaim(candidates);
    const existingSupportHash = normalizeSupportEmailHash(profile.supporter?.supportEmailHash)
      || normalizeSupportEmailHash(profile.supportEmailHash);
    const legacyOtherActive = !selectedClaim
      && profile.supporter?.active === true
      && (!claim || existingSupportHash !== emailHash);

    let supporter;
    if (selectedClaim) {
      supporter = supporterPatchFromClaim(selectedClaim.claim, selectedClaim.emailHash);
    } else if (legacyOtherActive) {
      supporter = profile.supporter;
    } else {
      supporter = {
        active: false,
        source: claim?.source || profile.supporter?.source || STRIPE_SUPPORT_SOURCE,
        lifetime: false,
        revokedAt: claim?.revokedAt || FieldValue.serverTimestamp(),
        supportEmailHash: emailHash,
      };
    }

    tx.set(userRef, {
      supportEmailHash: emailHash,
      supporter,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (claim) {
      tx.set(claimRef, {
        matchedUid: normalizedUid,
        matchedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }

    const active = supporter?.active === true;
    return {
      claimExists: !!claim,
      matched: active,
      claimStatus: claim?.active
        ? 'matched'
        : active
          ? 'already_active'
          : claim
            ? 'inactive'
            : 'not_found',
      supporter: sanitizeSupporterStatus(supporter),
    };
  });

  if (result.claimExists) {
    await recordExternalRef(normalizedUid, { path: `supportClaims/${emailHash}`, kind: 'support_claim' });
  }
  return {
    matched: result.matched,
    claimStatus: result.claimStatus,
    emailHash,
    supporter: result.supporter,
  };
}
