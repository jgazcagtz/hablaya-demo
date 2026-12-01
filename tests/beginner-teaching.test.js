import { describe, expect, it, vi } from 'vitest';
import { beginnerTeaching, beginnerPromptBlock, isSupportedBeginnerReply } from '../lib/beginner-teaching.js';
import { buildPromptCards } from '../lib/promptCatalog.js';

const storage = vi.hoisted(() => ({ attempt: null, read: vi.fn() }));
vi.mock('../lib/activity-attempts.js', () => ({
  activityAttemptRef: (...args) => ({ get: async () => { storage.read(...args); return { exists: !!storage.attempt, data: () => storage.attempt }; } }),
  attemptExpiryMs: (attempt) => attempt.expiresAt,
}));
const { resolveBeginnerLessonContext } = await import('../lib/beginner-lesson-context.js');

describe('complete beginner support', () => {
  it.each([['en', 'es', 'Hello.'], ['es', 'en', 'Hola.']])('models the same %s phrase through Chat, Voice, and help', (language, nativeLanguage, expected) => {
    const teaching = beginnerTeaching({ level: 'A0', language, nativeLanguage });
    expect(teaching.currentPhrase.target).toBe(expected);
    expect(teaching.phraseSet.length).toBeLessThanOrEqual(5);
    expect(isSupportedBeginnerReply(expected, teaching)).toBe(true);
    expect(isSupportedBeginnerReply(expected.replace('.', '').toUpperCase(), teaching)).toBe(true);
    expect(isSupportedBeginnerReply('help please', teaching)).toBe(false);
    expect(isSupportedBeginnerReply('banana', teaching)).toBe(false);
    expect(beginnerPromptBlock(teaching)).toContain(teaching.currentPhrase.meaning);
    expect(beginnerPromptBlock(teaching, { voice: true })).toContain('Wait for the learner');
    expect(teaching).not.toHaveProperty('acceptedAnswers');
  });

  it('keeps higher levels and unrelated language pairs unchanged', () => {
    expect(beginnerTeaching({ level: 'A1', language: 'en', nativeLanguage: 'es' })).toBeNull();
    expect(beginnerTeaching({ level: 'A0', language: 'ja', nativeLanguage: 'es' })).toBeNull();
  });

  it('gives every A0 practice card a modeled opening and honest surface requirements', () => {
    for (const language of ['en', 'es']) {
      const cards = buildPromptCards({ language, nativeLanguage: language === 'en' ? 'es' : 'en', level: 'A0', goals: ['travel'], summary: { skills: { writing: 0, speaking: 3 } } });
      expect(cards.length).toBeGreaterThan(5);
      for (const card of cards) {
        expect(card.targetPhrase).toBe(card.teaching.currentPhrase.target);
        expect(card.promptText).not.toMatch(/three things|realistic scenario|make my own/i);
        expect(card.starterTurns).toEqual([card.targetPhrase]);
        expect(card.completionRule.requiredSurface).toBe(['speaking', 'pronunciation', 'listening'].includes(card.skill) ? 'voice' : 'any');
      }
    }
  });

  it('uses only this learner’s live server attempt to resume the current exercise', async () => {
    const args = { uid: 'learner', language: 'en', nativeLanguage: 'es', level: 'A0',
      courseContext: { lessonId: 'a0-greetings-core', lessonAttemptId: 'attempt-1', step: 'repeat', targetText: 'injected' } };
    const model = beginnerTeaching({ ...args, lessonId: args.courseContext.lessonId });
    storage.attempt = { uid: 'learner', language: 'en', type: 'lesson', sourceId: 'a0-greetings-core', status: 'open',
      expiresAt: Date.now() + 10000, metadata: { contentRevision: model.revision },
      items: [{ id: 'choose', responseType: 'single_choice' }, { id: 'copy', responseType: 'short_text' }, { id: 'say', responseType: 'audio_recording' }],
      answers: { choose: { correct: true } } };
    expect(await resolveBeginnerLessonContext(args)).toMatchObject({ step: 'copy', currentPhrase: model.currentPhrase });
    storage.attempt.answers.copy = { correct: true };
    expect(await resolveBeginnerLessonContext(args)).toMatchObject({ step: 'repeat' });
    storage.attempt.uid = 'other';
    expect(await resolveBeginnerLessonContext(args)).toMatchObject({ step: 'see' });
    storage.attempt.uid = 'learner'; storage.attempt.expiresAt = 1;
    expect(await resolveBeginnerLessonContext(args)).toMatchObject({ step: 'see' });
    storage.read.mockClear();
    await resolveBeginnerLessonContext({ ...args, courseContext: { ...args.courseContext, lessonAttemptId: '../other' } });
    expect(storage.read).not.toHaveBeenCalled();
  });

  it.each([['en', 'es', 'Good morning.'], ['es', 'en', 'Buenos días.']])('retains the trusted %s structured lesson and its server exercise across modes', async (language, nativeLanguage, target) => {
    const lessonId = `${language}-a0-greetings-reading`;
    const trustedCourse = { lessonId, contentId: lessonId, topicId: 'a0-greetings', lessonKind: 'reading', contentVersion: 'current-pack' };
    const args = { uid: 'learner', language, nativeLanguage, level: 'A0', trustedCourse,
      courseContext: { lessonId, lessonAttemptId: 'v3-attempt', topicId: 'a0-cafe-basics', lessonKind: 'mastery', step: 'use', targetText: 'FORGED' } };
    const baseline = await resolveBeginnerLessonContext({ ...args, courseContext: { lessonId } });
    expect(baseline).toMatchObject({ lessonId, step: 'see', currentPhrase: { target } });
    storage.attempt = { uid: 'learner', language, type: 'lesson', sourceId: lessonId, status: 'open', expiresAt: Date.now() + 10000,
      metadata: { contentId: lessonId, contentVersion: 'current-pack', contentRevision: baseline.revision },
      items: [{ id: 'choose', responseType: 'single_choice' }, { id: 'copy', responseType: 'short_text' }, { id: 'use', responseType: 'short_text', scaffoldStage: 'use' }, { id: 'recall', responseType: 'short_text', scaffoldStage: 'recall' }],
      answers: { choose: { correct: true } } };
    expect(await resolveBeginnerLessonContext(args)).toMatchObject({ step: 'copy', currentPhrase: { target } });
    storage.attempt.answers.copy = { correct: true };
    expect(await resolveBeginnerLessonContext(args)).toMatchObject({ step: 'use', currentPhrase: { target: language === 'en' ? 'Hello.' : 'Hola.' } });
    storage.attempt.answers.use = { correct: true };
    expect(await resolveBeginnerLessonContext(args)).toMatchObject({ step: 'recall', currentPhrase: { target } });
    storage.attempt.metadata.contentVersion = 'stale-pack';
    expect(await resolveBeginnerLessonContext(args)).toMatchObject({ step: 'see', currentPhrase: { target } });
    storage.read.mockClear();
    const untrusted = await resolveBeginnerLessonContext({ ...args, trustedCourse: null });
    expect(untrusted).toMatchObject({ step: 'see', currentPhrase: { target: language === 'en' ? 'Hello.' : 'Hola.' } });
    expect(storage.read).not.toHaveBeenCalled();
  });
});
