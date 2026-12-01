import { describe, expect, it } from 'vitest';
import {
  issueMissionAudioReceipt,
  missionAudioReceiptDigest,
  verifyMissionAudioReceipt,
} from '../lib/mission-audio-receipts.js';

const SECRET = 'receipt-test-secret-that-is-longer-than-thirty-two-bytes';
const BINDING = {
  uid: 'private-user-1',
  language: 'en',
  attemptId: 'mission_attempt_1',
  stepId: 'listen-clue',
};

describe('mission audio receipts', () => {
  it('issues a short-lived opaque receipt bound to user, language, attempt, and step', () => {
    const issued = issueMissionAudioReceipt(BINDING, {
      secret: SECRET,
      nowMs: 1_000_000,
      nonce: 'fixed-test-nonce',
    });
    const verified = verifyMissionAudioReceipt(issued.receipt, BINDING, {
      secret: SECRET,
      nowMs: 1_001_000,
    });

    expect(verified).toMatchObject({
      ok: true,
      receiptDigest: missionAudioReceiptDigest(issued.receipt),
      issuedAtMs: 1_000_000,
      expiresAtMs: 1_300_000,
    });
    expect(issued.receipt).not.toContain(BINDING.uid);
  });

  it.each([
    ['user', { uid: 'other-user' }],
    ['language', { language: 'es' }],
    ['attempt', { attemptId: 'mission_attempt_2' }],
    ['step', { stepId: 'other-step' }],
  ])('rejects a receipt replayed against another %s', (_label, changed) => {
    const issued = issueMissionAudioReceipt(BINDING, { secret: SECRET, nowMs: 2_000_000 });
    expect(() => verifyMissionAudioReceipt(issued.receipt, { ...BINDING, ...changed }, {
      secret: SECRET,
      nowMs: 2_001_000,
    })).toThrow('mission_audio_receipt_invalid');
  });

  it('rejects tampering, expiration, and missing signing configuration', () => {
    const issued = issueMissionAudioReceipt(BINDING, { secret: SECRET, nowMs: 3_000_000 });
    const tampered = `${issued.receipt.slice(0, -1)}${issued.receipt.endsWith('a') ? 'b' : 'a'}`;
    expect(() => verifyMissionAudioReceipt(tampered, BINDING, {
      secret: SECRET,
      nowMs: 3_001_000,
    })).toThrow('mission_audio_receipt_invalid');
    expect(() => verifyMissionAudioReceipt(issued.receipt, BINDING, {
      secret: SECRET,
      nowMs: issued.expiresAtMs,
    })).toThrow('mission_audio_receipt_invalid');
    expect(() => issueMissionAudioReceipt(BINDING, { secret: 'too-short' }))
      .toThrow('mission_audio_receipt_not_configured');
  });
});
