import { afterEach, describe, expect, it } from 'vitest';

import {
  deterministicRolloutBucket,
  deterministicRolloutEnabled,
  voiceRolloutForUser,
  VOICE_BILINGUAL_ROLLOUT_ENV,
  VOICE_LOW_LATENCY_ROLLOUT_ENV,
  VOICE_STT_V3_ROLLOUT_ENV,
} from '../lib/voice-rollout.js';

const originalLowLatency = process.env[VOICE_LOW_LATENCY_ROLLOUT_ENV];
const originalBilingual = process.env[VOICE_BILINGUAL_ROLLOUT_ENV];
const originalSttV3 = process.env[VOICE_STT_V3_ROLLOUT_ENV];

function restore(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

afterEach(() => {
  restore(VOICE_LOW_LATENCY_ROLLOUT_ENV, originalLowLatency);
  restore(VOICE_BILINGUAL_ROLLOUT_ENV, originalBilingual);
  restore(VOICE_STT_V3_ROLLOUT_ENV, originalSttV3);
});

describe('deterministic Voice V2 rollout assignment', () => {
  it('fails closed for missing, invalid, and zero percentages', () => {
    delete process.env[VOICE_LOW_LATENCY_ROLLOUT_ENV];
    process.env[VOICE_BILINGUAL_ROLLOUT_ENV] = 'not-a-number';

    expect(voiceRolloutForUser('user-1')).toEqual({
      lowLatencyV2: false,
      bilingualV2: false,
      sttV3: false,
    });
    expect(deterministicRolloutEnabled('', {
      envName: VOICE_LOW_LATENCY_ROLLOUT_ENV,
    })).toBe(false);
  });

  it('assigns every authenticated user at 100 percent and clamps larger values', () => {
    process.env[VOICE_LOW_LATENCY_ROLLOUT_ENV] = '100';
    process.env[VOICE_BILINGUAL_ROLLOUT_ENV] = '250';

    expect(voiceRolloutForUser('user-1')).toEqual({
      lowLatencyV2: true,
      bilingualV2: true,
      sttV3: false,
    });
  });

  it('gates scribe v3 live behind its own env and stays off by default', () => {
    delete process.env[VOICE_STT_V3_ROLLOUT_ENV];
    expect(voiceRolloutForUser('user-1').sttV3).toBe(false);
    process.env[VOICE_STT_V3_ROLLOUT_ENV] = '100';
    expect(voiceRolloutForUser('user-1').sttV3).toBe(true);
    process.env[VOICE_STT_V3_ROLLOUT_ENV] = '0';
    expect(voiceRolloutForUser('user-1').sttV3).toBe(false);
    // Feature-specific bucket: a user in v3 is not automatically in v2 cohorts.
    process.env[VOICE_STT_V3_ROLLOUT_ENV] = '100';
    process.env[VOICE_LOW_LATENCY_ROLLOUT_ENV] = '0';
    process.env[VOICE_BILINGUAL_ROLLOUT_ENV] = '0';
    expect(voiceRolloutForUser('bucket-user')).toEqual({
      lowLatencyV2: false,
      bilingualV2: false,
      sttV3: true,
    });
  });

  it('keeps a user stable within a feature and uses feature-specific buckets', () => {
    process.env[VOICE_LOW_LATENCY_ROLLOUT_ENV] = '37.5';
    const firstBucket = deterministicRolloutBucket('stable-user', 'voice-low-latency-v2');
    const secondBucket = deterministicRolloutBucket('stable-user', 'voice-low-latency-v2');

    expect(firstBucket).toBe(secondBucket);
    expect(firstBucket).toBeGreaterThanOrEqual(0);
    expect(firstBucket).toBeLessThan(10_000);
    expect(deterministicRolloutBucket('stable-user', 'voice-bilingual-v2')).not.toBe(firstBucket);
    expect(deterministicRolloutEnabled('stable-user', {
      envName: VOICE_LOW_LATENCY_ROLLOUT_ENV,
      namespace: 'voice-low-latency-v2',
    })).toBe(firstBucket < 3_750);
  });
});
