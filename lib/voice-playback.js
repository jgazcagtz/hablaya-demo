// Durable Voice playback receipts. A receipt is written independently from
// conversation persistence, then merged into the assistant message whenever
// that message exists or is later replayed from the persistence DLQ.

import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { trackSubdocPath } from './languageTracks.js';
import { normalizeSpeechText } from './text-normalize.js';

const PLAYBACK_STATES = new Set(['complete', 'interrupted', 'failed']);
const PLAYBACK_STATE_RANK = { failed: 0, interrupted: 1, complete: 2 };
const CJK_SCRIPT_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u;

function originalCjkPrefixIgnoringWhitespace(heard, generated) {
  const compactHeard = String(heard || '').replace(/\s+/gu, '');
  if (!compactHeard || !CJK_SCRIPT_RE.test(compactHeard) || !CJK_SCRIPT_RE.test(generated)) return '';
  const compactGenerated = String(generated || '').replace(/\s+/gu, '');
  if (!compactGenerated.startsWith(compactHeard)) return '';
  let compactPrefix = '';
  let sourceEnd = 0;
  for (const character of generated) {
    sourceEnd += character.length;
    if (/\s/u.test(character)) continue;
    compactPrefix += character;
    if (compactPrefix === compactHeard) return generated.slice(0, sourceEnd).trim();
  }
  return '';
}

export function normalizePlaybackReceipt(input = {}) {
  const heardContent = normalizeSpeechText(input.heardContent || input.spokenText || '', { trim: true }).slice(0, 4000);
  const requestedState = String(input.playbackState || '').toLowerCase();
  const playbackState = PLAYBACK_STATES.has(requestedState)
    ? requestedState
    : (heardContent ? 'complete' : 'failed');
  return {
    heardContent,
    playbackState,
    playbackConfirmed: heardContent.length > 0,
  };
}

export function playbackReceiptRef(uid, language, voiceSessionId, turnId) {
  return db().doc(trackSubdocPath(uid, language, 'voiceSessions', voiceSessionId))
    .collection('playbackReceipts').doc(turnId);
}

export async function readPlaybackReceipt({ uid, language, voiceSessionId, turnId }) {
  if (!uid || !language || !voiceSessionId || !turnId) return null;
  const snap = await playbackReceiptRef(uid, language, voiceSessionId, turnId).get();
  return snap.exists ? (snap.data() || {}) : null;
}

export function confirmedHeardContent(heardContent, generatedContent) {
  const heard = normalizeSpeechText(heardContent || '', { trim: true }).slice(0, 4000);
  const generated = normalizeSpeechText(generatedContent || '', { trim: true }).slice(0, 4000);
  if (!heard || !generated) return generated ? '' : heard;
  if (generated.startsWith(heard)) return heard;
  const cjkPrefix = originalCjkPrefixIgnoringWhitespace(heard, generated);
  if (cjkPrefix) return cjkPrefix;
  const heardTokens = heard.split(/\s+/).filter(Boolean);
  const generatedTokens = generated.split(/\s+/).filter(Boolean);
  if (heardTokens.length < 2) return '';
  let cursor = 0;
  for (const token of heardTokens) {
    const index = generatedTokens.indexOf(token, cursor);
    if (index < 0) return '';
    cursor = index + 1;
  }
  return heard;
}

export function playbackMessagePatch(receipt = {}, generatedContent = '') {
  const normalized = normalizePlaybackReceipt(receipt);
  const generated = String(generatedContent || receipt.generatedContent || '').slice(0, 4000);
  const heardContent = confirmedHeardContent(normalized.heardContent, generated);
  const playbackState = heardContent
    ? normalized.playbackState
    : 'failed';
  return {
    generatedContent: generated,
    heardContent,
    content: heardContent,
    playbackState,
    playbackConfirmed: heardContent.length > 0,
  };
}

export function mergePlaybackReceipt(existing = null, incoming = {}) {
  const next = normalizePlaybackReceipt(incoming);
  if (!existing || typeof existing !== 'object') return next;
  const prior = normalizePlaybackReceipt(existing);
  const priorRank = PLAYBACK_STATE_RANK[prior.playbackState] ?? 0;
  const nextRank = PLAYBACK_STATE_RANK[next.playbackState] ?? 0;
  const playbackState = nextRank >= priorRank ? next.playbackState : prior.playbackState;
  const heardContent = next.heardContent.length >= prior.heardContent.length
    ? next.heardContent
    : prior.heardContent;
  return {
    heardContent,
    playbackState,
    playbackConfirmed: heardContent.length > 0,
  };
}

export async function writePlaybackReceipt({
  uid,
  language,
  voiceSessionId,
  conversationId,
  turnId,
  heardContent,
  spokenText,
  playbackState,
}) {
  const normalized = normalizePlaybackReceipt({ heardContent, spokenText, playbackState });
  const receiptRef = playbackReceiptRef(uid, language, voiceSessionId, turnId);
  const stored = await db().runTransaction(async (tx) => {
    const receiptSnap = await tx.get(receiptRef);
    const existing = receiptSnap.exists ? (receiptSnap.data() || {}) : null;
    const merged = mergePlaybackReceipt(existing, normalized);
    tx.set(receiptRef, {
      voiceSessionId,
      conversationId,
      turnId,
      ...merged,
      updatedAt: FieldValue.serverTimestamp(),
      ...(!receiptSnap.exists ? { createdAt: FieldValue.serverTimestamp() } : {}),
    }, { merge: true });
    return merged;
  });
  const messageRef = db().doc(trackSubdocPath(uid, language, 'conversations', conversationId))
    .collection('messages').doc(`${turnId}:assistant`);
  const messageSnap = await messageRef.get();
  if (!messageSnap.exists) return { applied: false, ...stored };
  const message = messageSnap.data() || {};
  if (message.role !== 'assistant' || message.turnId !== turnId) return { applied: false, ...stored };
  if (message.voiceSessionId && message.voiceSessionId !== voiceSessionId) {
    const err = new Error('voice_session_mismatch');
    err.status = 409;
    throw err;
  }
  await messageRef.set({
    ...playbackMessagePatch(stored, message.generatedContent || message.content),
    playbackConfirmedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { applied: true, ...stored };
}
