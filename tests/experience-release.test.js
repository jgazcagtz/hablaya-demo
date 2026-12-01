import { describe, expect, it } from 'vitest';
import {
  publicExperienceConfig,
  experienceAssigned,
  experienceReleaseForUser,
  stablePercentAssigned,
} from '../lib/experience-release.js';
import { parseCourseV3RolloutPercent, courseV3AccessPolicy } from '../lib/course-v3-access.js';
import { normalizeVoicePreferences, validateVoicePreferences } from '../lib/voice-preferences.js';

describe('coordinated experience release', () => {
  it('keeps the release disabled unless explicitly configured', () => {
    for (const value of [undefined, '', '0', 'false', 'next', '100']) {
      expect(publicExperienceConfig({ HABLAYA_EXPERIENCE_V3_ENABLED: value })).toEqual({ enabled: false, version: '3', rolloutPercent: 100 });
    }
    expect(publicExperienceConfig({ HABLAYA_EXPERIENCE_V3_ENABLED: 'true' }).enabled).toBe(true);
  });
  it('assigns the same stable cohort on client and server, expanding monotonically', () => {
    const cohort = (percent) => {
      const env = { HABLAYA_EXPERIENCE_V3_ENABLED: 'true', HABLAYA_EXPERIENCE_V3_ROLLOUT_PERCENT: String(percent) };
      return Array.from({ length: 500 }, (_, i) => `learner-${i}`).filter((uid) => {
        const client = experienceAssigned(uid, publicExperienceConfig(env));
        expect(client).toBe(experienceReleaseForUser(uid, env));
        return client;
      });
    };
    const small = cohort(5), larger = cohort(25);
    expect(small.length).toBeGreaterThan(0);
    expect(small.every((uid) => larger.includes(uid))).toBe(true);
    expect(cohort(100)).toHaveLength(500);
    expect(cohort(0)).toHaveLength(0);
    expect(experienceAssigned(null, { enabled: true, version: '3', rolloutPercent: 100 })).toBe(false);
  });
  it('buckets any release salt deterministically for the staged course ramp', () => {
    // Same uid + salt + percent → same verdict on every call.
    for (let i = 0; i < 100; i++) {
      const uid = `learner-${i}`;
      expect(stablePercentAssigned('hablaya-course-v3', uid, 50))
        .toBe(stablePercentAssigned('hablaya-course-v3', uid, 50));
    }
    // Boundary percentages behave like the experience cohort.
    expect(stablePercentAssigned('s', 'u', 100)).toBe(true);
    expect(stablePercentAssigned('s', 'u', 0)).toBe(false);
    expect(stablePercentAssigned('', 'u', 50)).toBe(false);
    expect(stablePercentAssigned('s', '', 50)).toBe(false);
    // Monotonic expansion: the 5% cohort is a subset of the 50% cohort.
    const at = (percent) => Array.from({ length: 400 }, (_, i) => `learner-${i}`)
      .filter((uid) => stablePercentAssigned('hablaya-course-v3', uid, percent));
    const small = at(5);
    const wide = at(50);
    expect(small.length).toBeGreaterThan(0);
    expect(small.length).toBeLessThan(wide.length);
    expect(small.every((uid) => wide.includes(uid))).toBe(true);
  });

  it('parses the staged course rollout percent and fails closed on garbage', () => {
    expect(parseCourseV3RolloutPercent(undefined)).toBe(100);
    expect(parseCourseV3RolloutPercent('')).toBe(100);
    expect(parseCourseV3RolloutPercent('5')).toBe(5);
    expect(parseCourseV3RolloutPercent('50')).toBe(50);
    expect(parseCourseV3RolloutPercent('100')).toBe(100);
    expect(parseCourseV3RolloutPercent('250')).toBe(100);
    expect(parseCourseV3RolloutPercent('-3')).toBe(0);
    expect(parseCourseV3RolloutPercent('half')).toBe(0);
    // The release policy carries the ramp; the off/preview modes never do.
    const releaseEnv = {
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es',
    };
    expect(courseV3AccessPolicy(releaseEnv)).toMatchObject({ mode: 'release', rolloutPercent: 100 });
    expect(courseV3AccessPolicy({ ...releaseEnv, HABLAYA_COURSE_RELEASE_ROLLOUT_PERCENT: '5' }))
      .toMatchObject({ mode: 'release', rolloutPercent: 5 });
    expect(courseV3AccessPolicy({ ...releaseEnv, HABLAYA_COURSE_RELEASE_ROLLOUT_PERCENT: 'junk' }))
      .toMatchObject({ mode: 'release', rolloutPercent: 0 });
    expect(courseV3AccessPolicy({ VERCEL_ENV: 'production' })).toMatchObject({ mode: 'off' });
  });

  it('preserves partial updates and supports resetting level-derived defaults', () => {
    expect(validateVoicePreferences({ speechSpeed: 0.85 })).toEqual({ value: { speechSpeed: 0.85 } });
    expect(validateVoicePreferences({ thinkingTimeMs: null })).toEqual({ value: { thinkingTimeMs: null } });
    expect(validateVoicePreferences(null).value).toEqual(normalizeVoicePreferences(null));
    expect(normalizeVoicePreferences({ speechSpeed: Infinity, inputMode: 'capture-all' })).toEqual({ speechSpeed: null, thinkingTimeMs: null, inputMode: 'auto' });
  });
});
