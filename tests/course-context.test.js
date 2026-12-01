import { describe, expect, it } from 'vitest';
import {
  authorizeActivityCourseContext,
  resolveActivityCourseContext,
  verifiedActivityCourseContext,
} from '../lib/course-context.js';
import { buildCurriculumFallbackPlan } from '../lib/curriculum.js';

const plan = buildCurriculumFallbackPlan({
  targetLanguage: 'en',
  nativeLanguage: 'es',
  level: 'A1',
});
const firstLesson = plan.units[0].lessons[0];
const firstTopicId = firstLesson.topicId;

describe('verifiedActivityCourseContext', () => {
  it('accepts an exact Topic Quest contract', () => {
    expect(verifiedActivityCourseContext({
      topicId: 'a1-self-family',
      lessonId: 'lesson-1',
      canDoId: 'a1-self-family:can-do:1',
      courseRunId: 'topic-quest:a1-self-family:lesson-1',
      source: 'topic_quest',
      questStep: 'retrieve',
    }, {
      curriculum: { topicId: 'a1-self-family', lessonId: 'lesson-1' },
      expectedQuestStep: 'retrieve',
      fallbackSource: 'practice',
    })).toMatchObject({
      topicId: 'a1-self-family',
      lessonId: 'lesson-1',
      courseRunId: 'topic-quest:a1-self-family:lesson-1',
      source: 'topic_quest',
      questStep: 'retrieve',
      verified: true,
    });
  });

  it.each([
    ['wrong run', { courseRunId: 'topic-quest:a1-self-family:lesson-2' }],
    ['wrong step', { questStep: 'produce' }],
    ['wrong topic', { topicId: 'b1-reasons-arguments' }],
    ['wrong can-do', { canDoId: 'a1-self-family:can-do:2' }],
  ])('downgrades %s instead of awarding guided evidence', (_label, patch) => {
    const value = verifiedActivityCourseContext({
      topicId: 'a1-self-family',
      lessonId: 'lesson-1',
      canDoId: 'a1-self-family:can-do:1',
      courseRunId: 'topic-quest:a1-self-family:lesson-1',
      source: 'topic_quest',
      questStep: 'retrieve',
      ...patch,
    }, {
      curriculum: { topicId: 'a1-self-family', lessonId: 'lesson-1' },
      expectedQuestStep: 'retrieve',
      fallbackSource: 'practice',
    });

    expect(value).toMatchObject({
      courseRunId: '',
      source: 'practice',
      questStep: '',
      verified: false,
    });
  });

  it('never imports course credit from another language track plan', () => {
    const context = authorizeActivityCourseContext({
      level: 'A1',
      topicId: firstTopicId,
      lessonId: firstLesson.id,
      source: 'practice',
    }, {
      plan: { ...plan, targetLanguage: 'pt' },
      trackLevel: 'A1',
      language: 'en',
      fallbackSource: 'practice',
    });

    expect(context).toMatchObject({
      creditAuthorized: false,
      authorizationReason: 'language_track_mismatch',
      curriculum: null,
    });
  });
});

describe('plan-authorized activity course context', () => {
  it.each([
    ['games', 'retrieve'],
    ['practice', 'retrieve'],
    ['vocab', 'review'],
    ['cafe', 'produce'],
    ['pronunciation', 'produce'],
    ['voice', 'produce'],
  ])('authorizes the active lesson for %s Topic Quest evidence', async (surface, questStep) => {
    const context = await resolveActivityCourseContext({
      uid: 'user-1',
      language: 'en',
      trackLevel: 'A1',
      expectedQuestStep: questStep,
      fallbackSource: surface,
      input: {
        level: 'A1',
        topicId: firstTopicId,
        lessonId: firstLesson.id,
        canDoId: `${firstTopicId}:can-do:1`,
        courseRunId: `topic-quest:${firstTopicId}:${firstLesson.id}`,
        source: 'topic_quest',
        questStep,
      },
      state: {
        plan,
        lessonProgress: [],
        curriculumProgress: [],
        activitySummary: null,
      },
    });

    expect(context).toMatchObject({
      topicId: firstTopicId,
      lessonId: firstLesson.id,
      source: 'topic_quest',
      questStep,
      verified: true,
      creditAuthorized: true,
      authorizationReason: 'active_topic_quest',
      curriculum: {
        topicId: firstTopicId,
        lessonId: firstLesson.id,
        level: 'A1',
      },
    });
  });

  it('keeps Story as authorized reading practice without Topic Quest evidence', () => {
    const context = authorizeActivityCourseContext({
      level: 'A1',
      topicId: firstTopicId,
      lessonId: firstLesson.id,
      source: 'story',
    }, {
      plan,
      trackLevel: 'A1',
      language: 'en',
      expectedQuestStep: [],
      fallbackSource: 'story',
    });

    expect(context).toMatchObject({
      topicId: firstTopicId,
      lessonId: firstLesson.id,
      source: 'story',
      courseRunId: `course:${firstTopicId}:${firstLesson.id}`,
      questStep: '',
      creditAuthorized: true,
    });
  });

  it('strips credit for a locked topic even when its IDs are canonical', () => {
    const lockedLesson = plan.units[1].lessons[0];
    const context = authorizeActivityCourseContext({
      level: 'A1',
      topicId: lockedLesson.topicId,
      lessonId: lockedLesson.id,
      source: 'practice',
      creditAuthorized: true,
    }, {
      plan,
      trackLevel: 'A1',
      language: 'en',
      fallbackSource: 'practice',
    });

    expect(context).toMatchObject({
      topicId: null,
      lessonId: null,
      courseRunId: '',
      source: 'practice',
      creditAuthorized: false,
      authorizationReason: 'topic_locked',
      curriculum: null,
    });
  });

  it('strips credit when a lesson is paired with the wrong canonical topic', () => {
    const context = authorizeActivityCourseContext({
      level: 'A1',
      topicId: plan.units[1].topicId,
      lessonId: firstLesson.id,
      source: 'games',
    }, {
      plan,
      trackLevel: 'A1',
      language: 'en',
      fallbackSource: 'games',
    });

    expect(context).toMatchObject({
      creditAuthorized: false,
      authorizationReason: 'lesson_topic_mismatch',
      curriculum: null,
    });
  });

  it.each([
    ['track band differs from plan', { trackLevel: 'B1' }, 'course_level_mismatch'],
    ['client claims another band', { trackLevel: 'A1', inputLevel: 'B1' }, 'requested_level_mismatch'],
  ])('strips cross-level credit when %s', (_label, patch, reason) => {
    const context = authorizeActivityCourseContext({
      level: patch.inputLevel || 'A1',
      topicId: firstTopicId,
      lessonId: firstLesson.id,
      source: 'vocab',
    }, {
      plan,
      trackLevel: patch.trackLevel,
      language: 'en',
      fallbackSource: 'vocab',
    });

    expect(context).toMatchObject({
      creditAuthorized: false,
      authorizationReason: reason,
      topicId: null,
      curriculum: null,
    });
  });
});
