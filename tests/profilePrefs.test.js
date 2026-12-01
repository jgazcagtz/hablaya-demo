import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  api: vi.fn(async () => ({
    profile: {
      activeTargetLanguage: 'pt',
      nativeLanguage: 'es',
      cefrLevel: 'A2',
    },
  })),
}));

vi.mock('../app/api.js', () => ({
  api: mocks.api,
}));

const {
  canUsePracticeTargetLanguage,
  pickPracticeTargetLanguage,
  switchLearnerTargetLanguage,
} = await import('../app/lib/profilePrefs.js');

beforeEach(() => {
  mocks.api.mockClear();
});

describe('profile preferences language helpers', () => {
  it('keeps practice target language distinct from native language', () => {
    expect(canUsePracticeTargetLanguage('pt', 'es')).toBe(true);
    expect(canUsePracticeTargetLanguage('es', 'es')).toBe(false);
    expect(pickPracticeTargetLanguage('es', 'es', 'en')).toBe('en');
    expect(pickPracticeTargetLanguage('en', 'en', 'en')).toBe('es');
  });

  it('does not PATCH /api/me when the requested target matches native language', async () => {
    await expect(switchLearnerTargetLanguage('es', { nativeLanguage: 'es' })).resolves.toBeNull();

    expect(mocks.api).not.toHaveBeenCalled();
  });

  it('PATCHes /api/me for a valid target/native pair', async () => {
    const result = await switchLearnerTargetLanguage('pt', { nativeLanguage: 'es' });

    expect(mocks.api).toHaveBeenCalledWith('/api/me', {
      method: 'PATCH',
      body: { targetLanguage: 'pt', nativeLanguage: 'es' },
      timeoutMs: 6000,
    });
    expect(result).toMatchObject({
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'A2',
    });
  });
});
