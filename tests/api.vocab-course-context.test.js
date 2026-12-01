import { describe, expect, it } from 'vitest';
import { __vocabTest, vocabCourseInput } from '../api/vocab.js';

describe('Vocabulary server-owned course context', () => {
  it('binds review credit to the saved card instead of client curriculum claims', () => {
    expect(vocabCourseInput({
      topicId: 'c2-style-register',
      lessonId: 'forged-lesson',
      canDoId: 'forged-can-do',
      curriculum: {
        topicId: 'c2-style-register',
        lessonId: 'forged-lesson',
      },
      courseRunId: 'topic-quest:a1-self-family:a1-self-family-core',
      source: 'topic_quest',
      questStep: 'review',
    }, {
      topicId: 'a1-self-family',
      lessonId: 'a1-self-family-core',
      canDoId: 'a1-self-family:can-do:1',
      level: 'A1',
    })).toMatchObject({
      curriculum: null,
      topicId: 'a1-self-family',
      lessonId: 'a1-self-family-core',
      canDoId: 'a1-self-family:can-do:1',
      level: 'A1',
      courseRunId: 'topic-quest:a1-self-family:a1-self-family-core',
      source: 'topic_quest',
      questStep: 'review',
    });
  });

  it('keeps legacy cards without stored course identity exploratory', () => {
    expect(vocabCourseInput({
      topicId: 'a1-self-family',
      lessonId: 'a1-self-family-core',
      curriculum: { topicId: 'a1-self-family' },
    }, null)).toMatchObject({
      curriculum: null,
      topicId: null,
      lessonId: null,
      canDoId: null,
    });
  });
});

describe('Vocabulary index fallback', () => {
  it('counts due active cards from a bounded raw scan when the composite index is unavailable', async () => {
    const indexError = Object.assign(new Error('index required'), { status: 400 });
    const compositeQuery = {
      count: () => ({ get: async () => { throw indexError; } }),
      limit: () => ({ get: async () => { throw indexError; } }),
    };
    const fallbackCollection = {
      limit: () => ({
        get: async () => ({
          docs: [
            { data: () => ({ archived: false, nextDueAtMs: 10 }) },
            { data: () => ({ archived: true, nextDueAtMs: 5 }) },
            { data: () => ({ archived: false, nextDueAtMs: 1000 }) },
          ],
        }),
      }),
    };

    await expect(__vocabTest.exactCount(compositeQuery, {
      fallbackCollection,
      fallbackPredicate: (card) => __vocabTest.isDueVocabCard(card, 100),
    })).resolves.toBe(1);
  });

  it('preserves numeric due timestamps after Firestore rows are serialized', () => {
    expect(__vocabTest.isDueVocabCard({ archived: false, nextDueAt: 101 }, 100)).toBe(false);
    expect(__vocabTest.isDueVocabCard({ archived: false, nextDueAt: 100 }, 100)).toBe(true);
    expect(__vocabTest.isDueVocabCard({ archived: true, nextDueAt: 1 }, 100)).toBe(false);
  });
});
