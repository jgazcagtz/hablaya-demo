import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export const MISSION_AUDIO_RECEIPT_VERSION = 1;
export const MISSION_AUDIO_RECEIPT_TTL_MS = 5 * 60 * 1000;
const RECEIPT_CLOCK_SKEW_MS = 30 * 1000;
const RECEIPT_SECRET_MIN_LENGTH = 32;
const RECEIPT_DOMAIN = 'hablaya:mission-audio-receipt:v1';

function receiptError(code = 'mission_audio_receipt_invalid', status = 409) {
  return Object.assign(new Error(code), { status });
}

function normalizeSecret(value = '') {
  return String(value || '').replace(/\\n/g, '\n').trim();
}

function signingKey(explicitSecret) {
  const secret = normalizeSecret(
    explicitSecret
      || process.env.MISSION_AUDIO_RECEIPT_SECRET
      || process.env.FIREBASE_ADMIN_PRIVATE_KEY,
  );
  if (secret.length < RECEIPT_SECRET_MIN_LENGTH) {
    throw receiptError('mission_audio_receipt_not_configured', 503);
  }
  return createHash('sha256')
    .update(`${RECEIPT_DOMAIN}\u0000${secret}`)
    .digest();
}

function cleanBinding(value, max = 160) {
  const text = String(value || '').trim();
  if (!text || text.length > max || !/^[A-Za-z0-9._:-]+$/.test(text)) {
    throw receiptError();
  }
  return text;
}

function subjectFor(uid, key) {
  return createHmac('sha256', key)
    .update(`subject\u0000${String(uid || '')}`)
    .digest('base64url')
    .slice(0, 32);
}

function signatureFor(encodedPayload, key) {
  return createHmac('sha256', key)
    .update(`${RECEIPT_DOMAIN}\u0000${encodedPayload}`)
    .digest('base64url');
}

function safeSignatureEqual(left = '', right = '') {
  const observed = Buffer.from(String(left));
  const expected = Buffer.from(String(right));
  return observed.length === expected.length && timingSafeEqual(observed, expected);
}

export function missionAudioReceiptDigest(receipt = '') {
  return createHash('sha256').update(String(receipt || '')).digest('hex');
}

export function issueMissionAudioReceipt({
  uid,
  language,
  attemptId,
  stepId,
} = {}, {
  nowMs = Date.now(),
  ttlMs = MISSION_AUDIO_RECEIPT_TTL_MS,
  nonce = randomBytes(16).toString('base64url'),
  secret,
} = {}) {
  const key = signingKey(secret);
  const issuedAtMs = Math.floor(Number(nowMs) || Date.now());
  const boundedTtlMs = Math.max(30_000, Math.min(MISSION_AUDIO_RECEIPT_TTL_MS, Number(ttlMs) || 0));
  const expiresAtMs = issuedAtMs + boundedTtlMs;
  const payload = {
    v: MISSION_AUDIO_RECEIPT_VERSION,
    k: 'mission_audio',
    sub: subjectFor(uid, key),
    lang: cleanBinding(language, 8),
    aid: cleanBinding(attemptId, 120),
    sid: cleanBinding(stepId, 80),
    iat: issuedAtMs,
    exp: expiresAtMs,
    nonce: cleanBinding(nonce, 80),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const receipt = `${encodedPayload}.${signatureFor(encodedPayload, key)}`;
  return {
    receipt,
    receiptDigest: missionAudioReceiptDigest(receipt),
    issuedAtMs,
    expiresAtMs,
  };
}

export function verifyMissionAudioReceipt(receipt, {
  uid,
  language,
  attemptId,
  stepId,
} = {}, {
  nowMs = Date.now(),
  secret,
} = {}) {
  const token = String(receipt || '').trim();
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1] || token.length > 2048) {
    throw receiptError();
  }
  const key = signingKey(secret);
  const expectedSignature = signatureFor(parts[0], key);
  if (!safeSignatureEqual(parts[1], expectedSignature)) throw receiptError();

  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    throw receiptError();
  }
  const observedNowMs = Math.floor(Number(nowMs) || Date.now());
  if (
    payload?.v !== MISSION_AUDIO_RECEIPT_VERSION
    || payload?.k !== 'mission_audio'
    || payload?.sub !== subjectFor(uid, key)
    || payload?.lang !== cleanBinding(language, 8)
    || payload?.aid !== cleanBinding(attemptId, 120)
    || payload?.sid !== cleanBinding(stepId, 80)
    || !Number.isFinite(payload?.iat)
    || !Number.isFinite(payload?.exp)
    || payload.iat > observedNowMs + RECEIPT_CLOCK_SKEW_MS
    || payload.exp <= observedNowMs
    || payload.exp - payload.iat > MISSION_AUDIO_RECEIPT_TTL_MS
  ) {
    throw receiptError();
  }
  return {
    ok: true,
    receiptDigest: missionAudioReceiptDigest(token),
    issuedAtMs: payload.iat,
    expiresAtMs: payload.exp,
  };
}

export const __missionAudioReceiptsTest = {
  normalizeSecret,
  safeSignatureEqual,
  subjectFor,
};
