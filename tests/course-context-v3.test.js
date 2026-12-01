import { describe, expect, it } from 'vitest';

import {
  appendCourseContextV3,
  courseContextParamsV3,
  mergeCourseContextV3,
  parseCourseContextV3,
  resolveCourseReturnV3,
  serializeCourseContextV3,
} from '../app/lib/courseContextV3.js';
import { storySystemPrompt } from '../lib/storyPrompts.js';

const FULL_CONTEXT = {
  targetLanguage: 'ja',
  nativeLanguage: 'es',
  level: 'B1',
  chapterId: 'b1-travel',
  topicId: 'b1-travel-plans',
  lessonId: 'b1-travel-listen',
  contentId: 'listen:station-01',
  contentVersion: 'course-v3.4',
  questStep: 'listen',
  courseRunId: 'topic-quest:b1-travel-plans:b1-travel-listen',
  source: 'topic_quest',
  dialect: 'standard',
  script: 'kana_kanji',
  returnTo: '#lesson?step=4',
  canDoId: 'b1-travel-plans:can-do:1',
  outcomeId: 'b1-travel-plans:outcome:service-repair',
  missionId: 'b1-travel-plans:mission:station-help',
};

describe('CourseContextV3', () => {
  it('round-trips every canonical field in stable route order', () => {
    const serialized = serializeCourseContextV3(FULL_CONTEXT);
    expect(serialized).toBe(
      'lang=ja&nativeLanguage=es&level=B1&chapterId=b1-travel&topicId=b1-travel-plans'
      + '&lessonId=b1-travel-listen&contentId=listen%3Astation-01&contentVersion=course-v3.4'
      + '&questStep=listen&courseRunId=topic-quest%3Ab1-travel-plans%3Ab1-travel-listen'
      + '&source=topic_quest&dialect=standard&script=kana_kanji'
      + '&returnTo=%23lesson%3Fstep%3D4&canDoId=b1-travel-plans%3Acan-do%3A1'
      + '&outcomeId=b1-travel-plans%3Aoutcome%3Aservice-repair'
      + '&missionId=b1-travel-plans%3Amission%3Astation-help',
    );
    expect(parseCourseContextV3(serialized)).toEqual(FULL_CONTEXT);
  });

  it('accepts legacy aliases without duplicating them in output', () => {
    const parsed = parseCourseContextV3({
      language: 'ar',
      native: 'en',
      cefrLevel: 'A2',
      chapter: 'a2-city',
      topicId: 'a2-directions',
      lesson: 'a2-directions-2',
      content: 'reading-2',
      version: 'v3',
      quest: 'read',
      run: 'course:a2-directions:a2-directions-2',
      courseSource: 'course',
      variant: 'msa',
      writingSystem: 'arabic',
      return: '#learn?tab=course',
      canDo: 'a2-directions:can-do:1',
      learningOutcomeId: 'a2-directions:outcome:ask-followup',
      missionId: 'a2-directions:mission:find-address',
    });

    expect(parsed).toMatchObject({
      targetLanguage: 'ar',
      nativeLanguage: 'en',
      level: 'A2',
      chapterId: 'a2-city',
      contentVersion: 'v3',
      dialect: 'msa',
      script: 'arabic',
      outcomeId: 'a2-directions:outcome:ask-followup',
      missionId: 'a2-directions:mission:find-address',
    });
    expect(courseContextParamsV3(parsed)).toEqual(expect.objectContaining({
      lang: 'ar',
      nativeLanguage: 'en',
      chapterId: 'a2-city',
      contentVersion: 'v3',
    }));
    expect(courseContextParamsV3(parsed)).not.toHaveProperty('language');
  });

  it('never mistakes Cafe display-topic text for a curriculum topic id', () => {
    expect(parseCourseContextV3({ topic: 'Weekend plans' })).not.toHaveProperty('topicId');
    expect(parseCourseContextV3({
      topic: 'Weekend plans',
      topicId: 'a2-social-plans',
    }).topicId).toBe('a2-social-plans');
  });

  it('merges non-empty updates and preserves unrelated route params', () => {
    const merged = mergeCourseContextV3(
      { language: 'en', level: 'A1', topicId: 'a1-home' },
      { lang: '', lessonId: 'lesson-2', source: 'library' },
    );
    expect(merged).toEqual({
      targetLanguage: 'en',
      level: 'A1',
      topicId: 'a1-home',
      lessonId: 'lesson-2',
      source: 'library',
    });

    expect(appendCourseContextV3(
      '#story?theme=cafe&language=stale',
      merged,
      { id: 'story-7' },
    )).toBe(
      '#story?theme=cafe&lang=en&level=A1&topicId=a1-home&lessonId=lesson-2'
      + '&source=library&id=story-7',
    );
  });

  it('appends context before a normal URL fragment', () => {
    expect(appendCourseContextV3(
      '/api/story?theme=cafe#scene-2',
      { targetLanguage: 'fr', nativeLanguage: 'de', contentVersion: 'v3' },
    )).toBe('/api/story?theme=cafe&lang=fr&nativeLanguage=de&contentVersion=v3#scene-2');
  });

  it('resolves an in-app return route once and retains the course pointer', () => {
    const result = resolveCourseReturnV3(FULL_CONTEXT);
    expect(result).toEqual({
      name: 'lesson',
      params: expect.objectContaining({
        step: '4',
        lang: 'ja',
        topicId: 'b1-travel-plans',
        contentId: 'listen:station-01',
        outcomeId: 'b1-travel-plans:outcome:service-repair',
        missionId: 'b1-travel-plans:mission:station-help',
      }),
    });
    expect(result.params).not.toHaveProperty('returnTo');
  });

  it('falls back safely when returnTo is not an in-app route', () => {
    expect(resolveCourseReturnV3(
      { ...FULL_CONTEXT, returnTo: 'https://example.com' },
      'practice',
      { scenario: 'mixed' },
    )).toEqual({
      name: 'practice',
      params: expect.objectContaining({
        scenario: 'mixed',
        lang: 'ja',
        topicId: 'b1-travel-plans',
      }),
    });
  });
});

describe('Story CourseContextV3 prompt', () => {
  it('anchors generation to native language, topic, dialect, script, and content version', () => {
    const prompt = storySystemPrompt({
      targetLanguage: 'ar',
      nativeLanguage: 'es',
      level: 'B1',
      theme: 'market',
      topicId: 'b1-negotiating-services',
      dialect: 'msa',
      script: 'arabic',
      contentVersion: 'course-v3.2',
    });

    expect(prompt).toContain('learner who speaks Spanish');
    expect(prompt).toContain('b1 negotiating services');
    expect(prompt).toContain('"msa" dialect/register');
    expect(prompt).toContain('"arabic" writing-system');
    expect(prompt).toContain('content version "course-v3.2"');
    expect(prompt).toContain('must not appear in learner-visible text');
  });
});
