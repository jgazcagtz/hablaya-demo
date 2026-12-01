import { describe, expect, it } from 'vitest';

import {
  ACTIVITY_CATALOG,
  VOCAB_ACTIVITY_IDS,
  __activityCatalogTest,
  buildActivityRecommendations,
} from '../lib/activity-catalog.js';
import { GAME_MODES } from '../lib/game-arcade.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { starterPackLanguages, starterRows, starterSeedWords } from '../lib/starter-packs.js';

describe('activity catalog and starter packs', () => {
  it('represents every shipped game, practice activity, scenario, and vocab mode', () => {
    const ids = ACTIVITY_CATALOG.map((activity) => activity.id);

    for (const mode of GAME_MODES) expect(ids).toContain(`game:${mode}`);
    for (const id of [
      'mastery-check',
      'daily-warmup',
      'pronunciation-tuneup',
      'grammar-repair',
      'mistake-remix',
      'travel-survival',
      'work-interview',
      'listening-boost',
      'shadow-studio',
      'clip-coach',
      'music-memory',
      'song-builder',
    ]) expect(ids).toContain(`practice:${id}`);
    for (const id of ['mixed', 'story', 'cafe', 'karaoke', 'mirror']) expect(ids).toContain(`practice:${id}`);
    for (const id of ['card', 'cloze', 'listen', 'speak', 'word-lab']) expect(ids).toContain(`vocab:${id}`);
  });

  it('marks vocabulary-relevant games and reviews for the Vocabulary hub', () => {
    expect(VOCAB_ACTIVITY_IDS).toEqual(expect.arrayContaining([
      'vocab:card',
      'vocab:cloze',
      'vocab:listen',
      'vocab:speak',
      'vocab:word-lab',
      'game:image-quest',
      'game:memory',
      'game:sound-pop',
      'game:sprint',
      'game:cloze-rush',
      'game:sound-check',
      'game:beat-builder',
    ]));
  });

  it('ranks recommendations from progress signals while keeping all requested choices visible', () => {
    const recs = buildActivityRecommendations({
      surface: 'vocab',
      due: 8,
      totalVocab: 12,
      correctness: {
        pronunciation: { total: 2, averageScore: 0.62, weakItems: [{ item: 'r' }] },
      },
      gameSummary: { modeRuns: { 'image-quest': 3 } },
      audioBoost: true,
    }, { surface: 'vocab', limit: 20 });

    expect(recs.length).toBeGreaterThan(10);
    expect(recs[0].score).toBeGreaterThanOrEqual(recs[1].score);
    expect(recs.some((item) => item.id === 'vocab:speak')).toBe(true);
    expect(recs.some((item) => item.id === 'game:sound-pop' && item.audioEnhanced)).toBe(true);
  });

  it('adds localized reasons and topic-bound URLs to server-ranked recommendations', () => {
    const recs = buildActivityRecommendations({
      due: 4,
      nextLesson: {
        id: 'lesson-3',
        learnerCopy: { title: 'En la estación', canDo: 'Puedo pedir un boleto.' },
        curriculum: {
          topicId: 'train-station',
          skillTargets: ['speaking', 'listening'],
        },
      },
    }, { surface: 'practice', limit: 8 });

    expect(recs).not.toHaveLength(0);
    for (const rec of recs) {
      expect(rec.reasonKey).toBeTruthy();
      expect(rec.reasonVars).toBeTypeOf('object');
      expect(rec.href).toContain('topicId=train-station');
      expect(rec.href).toContain('lessonId=lesson-3');
      expect(rec.curriculum).toMatchObject({ topicId: 'train-station', lessonId: 'lesson-3' });
      expect(rec.learnerCopy).toEqual({ title: 'En la estación', canDo: 'Puedo pedir un boleto.' });
    }
  });

  it('uses CEFR fit across all seven levels without hiding simpler activities', () => {
    const expectedTop = {
      A0: ['game:image-quest', 'game:sound-pop', 'game:listening', 'game:sound-check'],
      A1: ['game:image-quest', 'game:sound-pop', 'game:listening', 'game:sound-check'],
      A2: ['game:context', 'game:cloze-rush', 'game:grammar-fix', 'game:roleplay-replies'],
      B1: ['game:context', 'game:cloze-rush', 'game:grammar-fix', 'game:roleplay-replies'],
      B2: ['game:context', 'game:listening', 'game:chat-quest', 'game:echo-rush', 'game:roleplay-replies'],
      C1: ['game:context', 'game:listening', 'game:chat-quest', 'game:echo-rush', 'game:roleplay-replies'],
      C2: ['game:context', 'game:listening', 'game:chat-quest', 'game:echo-rush', 'game:roleplay-replies'],
    };
    for (const [level, fit] of Object.entries(expectedTop)) {
      const recs = buildActivityRecommendations({ level, audioBoost: false }, { surface: 'games', limit: 14 });
      expect(recs.slice(0, 5).some((item) => fit.includes(item.id)), level).toBe(true);
      expect(recs.some((item) => item.id === 'game:image-quest'), level).toBe(true);
    }
  });

  it('uses low can-do confidence only as a repair-ranking signal', () => {
    const recs = buildActivityRecommendations({
      level: 'B1',
      reflection: { value: 'needs_help', skill: 'grammar' },
      nextLesson: { curriculum: { topicId: 'b1-reasons-arguments', skillTargets: ['grammar'] } },
    }, { surface: 'practice', limit: 12 });
    expect(recs.find((item) => item.id === 'practice:grammar-repair').score)
      .toBeGreaterThan(recs.find((item) => item.id === 'practice:music-memory').score);
  });

  it('promotes Mistake Remix when recent activity summaries contain weak items', () => {
    const recs = buildActivityRecommendations({
      level: 'A2',
      activitySummary: {
        recent: [
          { weakItems: ['station', 'ticket', 'platform'] },
          { weakItems: ['past tense', 'station'] },
        ],
      },
    }, { surface: 'practice', limit: 20 });

    expect(recs.find((item) => item.id === 'practice:mistake-remix').score)
      .toBeGreaterThan(recs.find((item) => item.id === 'practice:daily-warmup').score);
  });

  it('uses completion, abandonment, modality, repetition, and next-due history', () => {
    const now = Date.UTC(2026, 6, 23);
    const daily = ACTIVITY_CATALOG.find((item) => item.id === 'practice:daily-warmup');
    const clip = ACTIVITY_CATALOG.find((item) => item.id === 'practice:clip-coach');
    const listening = ACTIVITY_CATALOG.find((item) => item.id === 'practice:listening-boost');
    const summary = {
      recent: [
        {
          activityId: 'daily-warmup',
          status: 'completed',
          responseModality: 'speaking',
          nextDueAtMs: now + 86400000,
        },
        {
          activityId: 'clip-coach',
          status: 'abandoned',
          responseModality: 'speaking',
        },
        {
          activityId: 'clip-coach',
          status: 'abandoned',
          responseModality: 'speaking',
        },
      ],
    };

    expect(__activityCatalogTest.activityHistoryScore(daily, summary, now)).toBeLessThan(0);
    expect(__activityCatalogTest.activityHistoryScore(clip, summary, now)).toBeLessThan(
      __activityCatalogTest.activityHistoryScore(listening, summary, now),
    );

    const due = {
      recent: [{
        activityId: 'listening-boost',
        status: 'completed',
        responseModality: 'listening',
        nextDueAtMs: now - 1,
      }],
    };
    expect(__activityCatalogTest.activityHistoryScore(listening, due, now)).toBeGreaterThan(0);
  });

  it('ships starter rows and seed words for all supported languages', () => {
    expect(starterPackLanguages()).toEqual(ALLOWED_LANGS);
    for (const lang of ALLOWED_LANGS) {
      expect(starterRows(lang), lang).toHaveLength(8);
      expect(starterSeedWords(lang, 8), lang).toHaveLength(8);
    }
  });
});
