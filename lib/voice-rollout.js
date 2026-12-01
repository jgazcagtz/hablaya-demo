import { createHash } from 'node:crypto';
import { experienceReleaseForUser } from './experience-release.js';

export const VOICE_LOW_LATENCY_ROLLOUT_ENV = 'HABLAYA_VOICE_LOW_LATENCY_V2_ROLLOUT_PERCENT';
export const VOICE_BILINGUAL_ROLLOUT_ENV = 'HABLAYA_VOICE_BILINGUAL_V2_ROLLOUT_PERCENT';
// scribe_v3_live + commit_strategy=turn_prediction. Default off (0%): turn
// detection changes for pause-heavy beginners — widen only after a device pass.
export const VOICE_STT_V3_ROLLOUT_ENV = 'HABLAYA_VOICE_STT_V3_ROLLOUT_PERCENT';

const ROLLOUT_BUCKETS = 10_000;

function rolloutPercent(envName) {
  const raw = String(process.env[envName] || '').trim();
  if (!raw) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

export function deterministicRolloutBucket(uid, namespace) {
  const stableUid = String(uid || '').trim();
  if (!stableUid) return ROLLOUT_BUCKETS;
  const digest = createHash('sha256')
    .update(`${String(namespace || 'voice')}\0${stableUid}`)
    .digest();
  return digest.readUInt32BE(0) % ROLLOUT_BUCKETS;
}

export function deterministicRolloutEnabled(uid, {
  envName,
  namespace = envName,
} = {}) {
  const stableUid = String(uid || '').trim();
  if (!stableUid || !envName) return false;
  const percent = rolloutPercent(envName);
  if (percent <= 0) return false;
  if (percent >= 100) return true;
  return deterministicRolloutBucket(stableUid, namespace) < Math.round(percent * 100);
}

export function voiceRolloutForUser(uid) {
  const sttV3 = deterministicRolloutEnabled(uid, {
    envName: VOICE_STT_V3_ROLLOUT_ENV,
    namespace: 'voice-stt-v3',
  });
  if (String(uid || '').trim() && experienceReleaseForUser(uid)) {
    return { lowLatencyV2: true, bilingualV2: true, sttV3 };
  }
  return {
    lowLatencyV2: deterministicRolloutEnabled(uid, {
      envName: VOICE_LOW_LATENCY_ROLLOUT_ENV,
      namespace: 'voice-low-latency-v2',
    }),
    bilingualV2: deterministicRolloutEnabled(uid, {
      envName: VOICE_BILINGUAL_ROLLOUT_ENV,
      namespace: 'voice-bilingual-v2',
    }),
    sttV3,
  };
}
