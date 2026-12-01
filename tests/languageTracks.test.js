import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => {
        if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
        return { exists: true, data: () => mocks.docs.get(path) };
      }),
      set: vi.fn(async (patch, opts = {}) => {
        const prev = opts.merge && mocks.docs.has(path) ? mocks.docs.get(path) : {};
        mocks.docs.set(path, { ...prev, ...patch });
      }),
    })),
    runTransaction: vi.fn(async (callback) => callback({
      get: async (ref) => ({ exists: mocks.docs.has(ref.path), data: () => mocks.docs.get(ref.path) || {} }),
      set: (ref, patch) => mocks.docs.set(ref.path, { ...(mocks.docs.get(ref.path) || {}), ...patch }),
    })),
    collection: vi.fn((path) => ({
      get: vi.fn(async () => {
        const prefix = `${path}/`;
        const docs = [];
        for (const [key, value] of mocks.docs.entries()) {
          if (!key.startsWith(prefix)) continue;
          const rest = key.slice(prefix.length);
          if (rest.includes('/')) continue;
          docs.push({ id: rest, data: () => value });
        }
        return { docs };
      }),
    })),
  })),
}));

const {
  compactTrack,
  ensureLanguageTrack,
  setActiveLanguageTrack,
  trackDocPath,
} = await import('../lib/languageTracks.js');

beforeEach(() => {
  mocks.docs.clear();
});

describe('language track resolution', () => {
  it('keeps explicit voice comfort settings scoped to their language without changing proficiency', async () => {
    mocks.docs.set('users/u1', { targetLanguage: 'en', activeTargetLanguage: 'en', nativeLanguage: 'es', cefrLevel: 'B2', voicePreferences: { speechSpeed: 0.85, thinkingTimeMs: 1400, inputMode: 'push-to-talk' } });
    mocks.docs.set(trackDocPath('u1', 'fr'), { targetLanguage: 'fr', nativeLanguage: 'es', cefrLevel: 'A1' });
    const french = await setActiveLanguageTrack('u1', { targetLanguage: 'fr' }, {}, { enforceEntitlement: false });
    expect(french.track.voicePreferences).toEqual({ speechSpeed: null, thinkingTimeMs: null, inputMode: 'auto' });
    expect(french.level).toBe('A1');
    expect(mocks.docs.get('users/u1').voicePreferences.speechSpeed).toBeNull();
  });

  it('projects only compact placement evidence to learner-facing track responses', () => {
    const track = compactTrack('pt', {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      cefrLevel: 'B1',
      placementEvidence: {
        auditId: 'private-audit-id',
        skillScores: { reading: 82, listening: 120, privateSkill: 99 },
        receptiveBand: 'B1',
        productiveBand: 'A2',
        speakingBand: 'not-a-level',
        itemCount: 12,
        writingSampleSkipped: false,
        speakingSampleSkipped: true,
        assessedAt: { toMillis: () => 1234 },
        answers: [{ correct: false }],
        writingSample: 'raw learner writing',
        speakingSamples: [{ transcript: 'raw learner speech' }],
      },
    });

    expect(track.placementEvidence).toEqual({
      skillScores: { reading: 82, listening: 100 },
      receptiveBand: 'B1',
      productiveBand: 'A2',
      speakingBand: null,
      itemCount: 12,
      writingSampleSkipped: false,
      speakingSampleSkipped: true,
      assessedAt: 1234,
    });
    expect(track.placementEvidence).not.toHaveProperty('auditId');
    expect(track.placementEvidence).not.toHaveProperty('answers');
    expect(track.placementEvidence).not.toHaveProperty('writingSample');
    expect(track.placementEvidence).not.toHaveProperty('speakingSamples');
  });

  it('locks the first requested language for a free learner', async () => {
    const resolved = await ensureLanguageTrack('u1', { targetLanguage: 'pt' }, {
      level: 'A2',
      targetLanguage: 'en',
      nativeLanguage: 'es',
    }, { create: true, activate: false });

    expect(resolved).toMatchObject({
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'A2',
      trackCreated: true,
    });
    expect(mocks.docs.get(trackDocPath('u1', 'pt'))).toMatchObject({
      targetLanguage: 'pt',
      cefrLevel: 'A2',
      cefrSource: 'provisional',
      isProvisional: true,
    });
    expect(mocks.docs.get('users/u1')).toMatchObject({
      freeTargetLanguage: 'pt',
      freeTargetLanguageSource: 'language_track',
    });
  });

  it('blocks a free learner from activating a second target language', async () => {
    mocks.docs.set('users/u1', {
      activeTargetLanguage: 'en',
      targetLanguage: 'en',
      nativeLanguage: 'es',
      freeTargetLanguage: 'en',
      cefrLevel: 'B2',
    });

    await expect(ensureLanguageTrack('u1', { targetLanguage: 'pt' }, {
      level: 'A2',
      targetLanguage: 'en',
      nativeLanguage: 'es',
    }, { create: true, activate: false })).rejects.toMatchObject({
      message: 'language_unlock_required',
      status: 403,
      detail: { freeTargetLanguage: 'en', requestedLanguage: 'pt' },
    });
  });

  it('rejects native and target language collisions through shared track resolution', async () => {
    await expect(ensureLanguageTrack('u1', { targetLanguage: 'es', nativeLanguage: 'es' }, {
      level: 'A2',
      targetLanguage: 'en',
      nativeLanguage: 'es',
    }, { create: true, activate: false })).rejects.toMatchObject({
      message: 'validation_failed',
      status: 400,
      detail: { details: ['native_and_target_must_differ'] },
    });
    expect(mocks.docs.has(trackDocPath('u1', 'es'))).toBe(false);
  });

  it('recovers read-only routes from a legacy stored native/target collision', async () => {
    mocks.docs.set('users/u1', {
      activeTargetLanguage: 'es',
      targetLanguage: 'es',
      nativeLanguage: 'es',
      cefrLevel: 'A1',
    });

    const resolved = await ensureLanguageTrack('u1', {}, {
      level: 'A0',
      targetLanguage: 'en',
      nativeLanguage: 'es',
    }, { create: false, activate: false });

    expect(resolved).toMatchObject({
      targetLanguage: 'es',
      nativeLanguage: 'en',
      level: 'A1',
    });
    // Read-only recovery must not silently mutate the stored learner profile.
    expect(mocks.docs.get('users/u1').nativeLanguage).toBe('es');
  });

  it('uses an existing language track level when a supporter switches back', async () => {
    mocks.docs.set('users/u1', {
      activeTargetLanguage: 'en',
      targetLanguage: 'en',
      nativeLanguage: 'es',
      cefrLevel: 'B2',
      supporter: { active: true, source: 'stripe' },
    });
    mocks.docs.set(trackDocPath('u1', 'pt'), {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      cefrLevel: 'B1',
      cefrSource: 'placement',
    });

    const resolved = await setActiveLanguageTrack('u1', { targetLanguage: 'pt' }, {
      level: 'A2',
      targetLanguage: 'en',
      nativeLanguage: 'es',
    });

    expect(resolved).toMatchObject({
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      trackExists: true,
    });
    expect(mocks.docs.get('users/u1')).toMatchObject({
      activeTargetLanguage: 'pt',
      targetLanguage: 'pt',
      cefrLevel: 'B1',
    });
  });
});
