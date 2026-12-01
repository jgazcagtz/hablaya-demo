// Server-only acquisition evidence. A client analytics event can never create
// a receipt. The outbox is committed with the actual practice evidence, then
// drained here (or by persist-reconcile) without changing its original clock.
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { ALLOWED_LANGS } from './languages.js';
import { logWarn } from './logger.js';
import { externalRefDoc, recordExternalRefInTransaction } from './external-refs.js';

export const QUALIFIED_PRACTICE_POLICY_VERSION = 1;
export const QUALIFIED_PRACTICE_TYPE = 'qualified_practice_v1';
export const FIRST_QUALIFIED_PRACTICE_TYPE = 'first_qualified_practice_v1';
const OUTBOX = 'pending_qualified_practice';

function safeId(value, max = 160) {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && /^[A-Za-z0-9._:-]+$/.test(value) ? value : '';
}

function evidenceMillis(value) {
  const millis = value instanceof Date ? value.getTime()
    : typeof value?.toMillis === 'function' ? value.toMillis() : NaN;
  return Number.isFinite(millis) && millis > 0 ? millis : 0;
}

function normalize(input = {}) {
  const uid = safeId(input.uid, 128);
  const language = ALLOWED_LANGS.includes(input.language) ? input.language : '';
  const supplied = input.evidence || {};
  const kind = supplied.kind;
  const conversationId = safeId(supplied.conversationId);
  const turnId = safeId(supplied.turnId, 120);
  const voiceSessionId = safeId(supplied.voiceSessionId);
  if (!uid || !language || (kind === 'chat_exchange' ? !conversationId || !turnId
    : kind === 'voice_session' ? !voiceSessionId : true)) return null;
  const evidence = kind === 'chat_exchange'
    ? { kind, conversationId, turnId } : { kind, voiceSessionId };
  const evidenceKey = JSON.stringify([kind, language,
    kind === 'chat_exchange' ? conversationId : voiceSessionId,
    kind === 'chat_exchange' ? turnId : '',
  ]);
  const receiptId = createHash('sha256').update(evidenceKey).digest('hex');
  const outboxId = createHash('sha256').update(`${uid}:${receiptId}`).digest('hex');
  return { uid, language, evidence, receiptId, outboxId };
}

// writer is a Firestore WriteBatch or transaction. It must be the same atomic
// write that persists the eligibility-marked messages/session, not a UI claim.
export function appendQualifiedPracticeOutbox(writer, input) {
  const normalized = normalize(input);
  if (!normalized) return false;
  const { uid, language, evidence, outboxId } = normalized;
  const outboxPath = `${OUTBOX}/${outboxId}`;
  writer.set(db().doc(outboxPath), {
    uid, language, evidence,
    policyVersion: QUALIFIED_PRACTICE_POLICY_VERSION,
    queuedAt: FieldValue.serverTimestamp(),
  });
  recordExternalRefInTransaction(writer, uid, {
    path: outboxPath, kind: 'pending_qualified_practice', metadata: { language, policyVersion: QUALIFIED_PRACTICE_POLICY_VERSION },
  });
  return true;
}

function publicReceipt(receipt, receiptId, first, replay) {
  return {
    qualified: true, receiptId, first, replay,
    mode: receipt.mode,
    targetLanguage: receipt.targetLanguage,
    qualifiedAt: new Date(evidenceMillis(receipt.qualifiedAt)).toISOString(),
  };
}

async function readEvidence(tx, normalized) {
  const { uid, language, evidence } = normalized;
  const track = `users/${uid}/languageTracks/${language}`;
  if (evidence.kind === 'chat_exchange') {
    const conversation = `${track}/conversations/${evidence.conversationId}`;
    const userPath = `${conversation}/messages/${evidence.turnId}:user`;
    const tutorPath = `${conversation}/messages/${evidence.turnId}:assistant`;
    const [userSnap, tutorSnap, turnSnap] = await Promise.all([
      tx.get(db().doc(userPath)), tx.get(db().doc(tutorPath)),
      tx.get(db().doc(`${conversation}/turns/${evidence.turnId}`)),
    ]);
    const learner = userSnap.data() || {};
    const tutor = tutorSnap.data() || {};
    if (!userSnap.exists || !tutorSnap.exists || !turnSnap.exists
      || turnSnap.data()?.status !== 'complete'
      || turnSnap.data()?.qualificationPolicyVersion !== QUALIFIED_PRACTICE_POLICY_VERSION
      || learner.role !== 'user' || tutor.role !== 'assistant'
      || learner.turnId !== evidence.turnId || tutor.turnId !== evidence.turnId
      || learner.source !== 'chat' || tutor.source !== 'chat'
      || learner.turnStatus !== 'complete' || tutor.completionStatus !== 'complete'
      || learner.qualificationPolicyVersion !== QUALIFIED_PRACTICE_POLICY_VERSION
      || tutor.qualificationPolicyVersion !== QUALIFIED_PRACTICE_POLICY_VERSION
      || typeof learner.content !== 'string' || !learner.content.trim()
      || typeof tutor.content !== 'string' || !tutor.content.trim()) return null;
    // Firestore createTime survives retries which overwrite message.ts. The
    // pair first became durable when the later of these two documents existed.
    const userAt = evidenceMillis(userSnap.createTime);
    const tutorAt = evidenceMillis(tutorSnap.createTime);
    if (!userAt || !tutorAt) return null;
    return {
      mode: 'text', qualifiedAt: new Date(Math.max(userAt, tutorAt)),
      conversationId: evidence.conversationId, turnId: evidence.turnId,
      evidenceRefs: { learnerMessage: userPath, tutorMessage: tutorPath },
    };
  }
  const sessionPath = `${track}/voiceSessions/${evidence.voiceSessionId}`;
  const sessionSnap = await tx.get(db().doc(sessionPath));
  const session = sessionSnap.data() || {};
  const turnIds = Array.isArray(session.turnIds) ? [...new Set(session.turnIds)] : [];
  if (!sessionSnap.exists || session.qualified !== true
    || session.qualificationPolicyVersion !== QUALIFIED_PRACTICE_POLICY_VERSION
    || !['ending', 'ended'].includes(session.status)
    || !turnIds.length || turnIds.some((id) => !safeId(id, 120))
    || !evidenceMillis(session.endedAt)) return null;
  const turns = await Promise.all(turnIds.map((id) => tx.get(db().doc(`${sessionPath}/turns/${id}`))));
  if (turns.some((snap, index) => !snap.exists || (snap.data()?.turnId || snap.id) !== turnIds[index])) return null;
  return {
    mode: 'voice', qualifiedAt: new Date(evidenceMillis(session.endedAt)),
    voiceSessionId: evidence.voiceSessionId,
    evidenceRefs: { voiceSession: sessionPath },
  };
}

export async function recordQualifiedPractice(input) {
  const normalized = normalize(input);
  if (!normalized) return { qualified: false, reason: 'invalid_evidence_reference' };
  const { uid, language, evidence, receiptId, outboxId } = normalized;
  const receiptRef = db().doc(`users/${uid}/qualifiedPractice/${receiptId}`);
  const firstRef = db().doc(`users/${uid}/events/${FIRST_QUALIFIED_PRACTICE_TYPE}`);
  const outboxRef = db().doc(`${OUTBOX}/${outboxId}`);
  const externalRef = externalRefDoc(uid, outboxRef.path);
  return db().runTransaction(async (tx) => {
    const [existingSnap, firstSnap] = await Promise.all([tx.get(receiptRef), tx.get(firstRef)]);
    const existing = existingSnap.exists ? existingSnap.data() : null;
    const proof = existing || await readEvidence(tx, normalized);
    if (!proof || !evidenceMillis(proof.qualifiedAt)) {
      tx.delete(outboxRef);
      tx.delete(externalRef);
      return { qualified: false, reason: 'evidence_not_qualified' };
    }
    const receipt = existing || {
      ...proof,
      type: QUALIFIED_PRACTICE_TYPE,
      policyVersion: QUALIFIED_PRACTICE_POLICY_VERSION,
      evidenceKind: evidence.kind,
      targetLanguage: language,
      ts: proof.qualifiedAt,
      recordedAt: FieldValue.serverTimestamp(),
    };
    const prior = firstSnap.exists ? firstSnap.data() : null;
    // This milestone means first recorded qualifying receipt, not a mutable
    // projection of earliest evidence. Reporting derives earliest practice from
    // all eligible receipts, including earlier evidence reconciled later.
    // Even an existing malformed milestone is never silently overwritten.
    const becomesFirst = !firstSnap.exists;
    if (!existing) tx.set(receiptRef, receipt);
    if (becomesFirst) {
      tx.set(firstRef, {
        ...receipt, type: FIRST_QUALIFIED_PRACTICE_TYPE, receiptId,
        recordedAt: FieldValue.serverTimestamp(),
      });
    }
    tx.delete(outboxRef);
    tx.delete(externalRef);
    return publicReceipt(receipt, receiptId, becomesFirst || prior?.receiptId === receiptId, Boolean(existing));
  });
}

// Evidence/outbox are already durable. Qualification failure must not turn a
// completed learner exchange into a false "not saved" UI state.
export async function tryRecordQualifiedPractice(input) {
  try { return await recordQualifiedPractice(input); }
  catch (error) {
    logWarn('qualified-practice', 'ledger_pending', { reason: String(error?.code || 'write_failed') });
    return { qualified: false, pending: true };
  }
}

export async function reconcileQualifiedPractice({ limit = 50 } = {}) {
  const bounded = Math.max(1, Math.min(50, Math.floor(Number(limit) || 50)));
  const queued = await db().collection(OUTBOX).limit(bounded).get();
  const result = { processed: queued.docs.length, qualified: 0, pending: 0, rejected: 0 };
  for (const snap of queued.docs) {
    const entry = snap.data() || {};
    const normalized = normalize(entry);
    if (!normalized || normalized.outboxId !== snap.id || entry.policyVersion !== QUALIFIED_PRACTICE_POLICY_VERSION) {
      const cleanup = db().batch();
      cleanup.delete(snap.ref);
      const uid = safeId(entry.uid, 128);
      if (uid) cleanup.delete(externalRefDoc(uid, `${OUTBOX}/${snap.id}`));
      await cleanup.commit();
      result.rejected++;
      continue;
    }
    const outcome = await tryRecordQualifiedPractice(entry);
    if (outcome.qualified) result.qualified++;
    else if (outcome.pending) result.pending++;
    else result.rejected++;
  }
  return result;
}
