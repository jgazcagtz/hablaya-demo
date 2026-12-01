import { describe, expect, it } from 'vitest';

import {
  buildCourseState,
  buildGuidedSession,
  buildSkillProfile,
  summarizeActivityEvidence,
} from '../lib/course-state.js';
import { buildCurriculumFallbackPlan } from '../lib/curriculum.js';

describe('unified course state', () => {
  it('makes due or weak canonical learning items eligible for the next action', () => {
    const now = Date.UTC(2026, 7, 27, 12);
    const evidence = summarizeActivityEvidence({
      learningItems: {
        item_due: {
          nextDueAt: now - 1,
          weakItem: 'station',
          firstTryCorrect: false,
          lastCorrect: true,
        },
        item_later: {
          nextDueAt: now + 86_400_000,
          firstTryCorrect: true,
          lastCorrect: true,
        },
      },
    }, now);

    expect(evidence).toMatchObject({
      dueCount: 1,
      activityDueCount: 0,
      learningItemDueCount: 1,
      learningItemCount: 2,
      weakItemCount: 1,
      nextLearningItemDueAtMs: now - 1,
      nextActionEligible: true,
    });
  });

  it('starts at the first topic and prerequisite-locks the next topic', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const state = buildCourseState({
      plan,
      activitySummary: {
        version: 1,
        recent: [{
          skill: 'listening',
          status: 'completed',
          score: 0.5,
          completedAtMs: 100,
          nextDueAtMs: 200,
        }],
      },
      now: 300,
    });

    expect(state).toMatchObject({
      schemaVersion: 1,
      status: 'not_started',
      currentTopicId: 'a1-self-family',
      totalTopics: 6,
      totalLessons: 24,
      weeklyTarget: {
        hoursPerWeek: 5,
        minutesPerWeek: 300,
        currentTopicId: 'a1-self-family',
      },
    });
    expect(state.currentLesson.topicId).toBe('a1-self-family');
    expect(state.nextRequirement).toMatchObject({
      type: 'mission',
      surface: 'plan',
      missionKey: 'lesson',
      topicId: 'a1-self-family',
    });
    expect(state.topics[0].status).toBe('current');
    expect(state.topics[1]).toMatchObject({
      topicId: 'a1-routines',
      status: 'locked',
      prerequisiteMet: false,
    });
    expect(state.activityEvidence).toMatchObject({
      recentCount: 1,
      dueCount: 1,
      weakSkills: ['listening'],
    });
  });

  it('advances by mastery and prioritizes an overdue scheduled review', () => {
    const day = 86400000;
    const now = Date.UTC(2026, 6, 6);
    const firstCompletedAt = now - 5 * day;
    const firstReviewAt = firstCompletedAt + day;
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const firstLessons = plan.units[0].lessons;
    const lessonProgress = Object.fromEntries(firstLessons.map((lesson) => [
      lesson.id,
      { lessonId: lesson.id, status: 'completed' },
    ]));
    const curriculumProgress = [{
      topicId: 'a1-self-family',
      unlocked: true,
      unlockEvidenceVersion: 1,
      firstCompletedAt,
      spacedReviews: [{ reviewedAt: firstReviewAt, intervalDays: 1 }],
    }];

    const state = buildCourseState({
      plan,
      lessonProgress,
      curriculumProgress,
      now,
    });

    expect(state.currentTopicId).toBe('a1-routines');
    expect(state.topics[1].prerequisiteMet).toBe(true);
    expect(state.reviewDue[0]).toMatchObject({
      topicId: 'a1-self-family',
      intervalDays: 3,
      surface: 'vocab',
    });
    expect(state.nextRequirement).toMatchObject({
      type: 'review',
      topicId: 'a1-self-family',
      reasonCode: 'course.review_due',
    });
    expect(state.completionPct).toBeCloseTo((firstLessons.length / 24) * 100, 5);
  });

  it('does not let out-of-order stored mastery bypass topic prerequisites', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const curriculumProgress = plan.curriculum.topics.slice(1).map((topic) => ({
      topicId: topic.topicId,
      unlocked: true,
      unlockEvidenceVersion: 1,
    }));

    const state = buildCourseState({ plan, curriculumProgress });

    expect(state.currentTopicId).toBe(plan.curriculum.topics[0].topicId);
    expect(state.masteredTopics).toBe(0);
    expect(state.levelReadiness.allCoreTopicsMastered).toBe(false);
    expect(state.levelReadiness.readyForCheckpoint).toBe(false);
    expect(state.topics.slice(1).every((topic) => (
      topic.unlocked === false
      && topic.prerequisiteMet === false
      && topic.status === 'locked'
    ))).toBe(true);
  });

  it('keeps an authorized lesson anchor for a remaining non-lesson mission', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const topic = plan.curriculum.topics[0];
    const topicLessons = plan.units[0].lessons;
    const lessonProgress = Object.fromEntries(topicLessons.map((lesson) => [
      lesson.id,
      { lessonId: lesson.id, status: 'completed' },
    ]));
    const state = buildCourseState({
      plan,
      lessonProgress,
      curriculumProgress: [{
        topicId: topic.topicId,
        attempts: topicLessons.length,
        missions: { lesson: topic.missionRequirements.lesson },
      }],
    });

    expect(state.currentLesson).toBeNull();
    expect(state.nextRequirement).toMatchObject({
      type: 'mission',
      topicId: topic.topicId,
      lessonId: topicLessons.at(-1).id,
      canDoId: `${topic.topicId}:can-do:1`,
      courseRunId: `course:${topic.topicId}:${topicLessons.at(-1).id}`,
      source: 'course_roadmap',
    });
    expect(state.nextRequirement.missionKey).not.toBe('lesson');
  });

  it('builds a deterministic four-step Topic Quest with resumable course context', () => {
    const session = buildGuidedSession({
      level: 'B1',
      language: 'pt',
      currentTopic: {
        topicId: 'b1-travel',
        title: 'Travel',
        canDo: ['Handle a travel problem'],
      },
      currentLesson: {
        id: 'b1-travel-core',
        title: 'Solve the delay',
        unitIndex: 1,
        lessonIndex: 2,
      },
      completedStepIds: ['review'],
      activitySummary: {
        recent: [{
          courseRunId: 'topic-quest:b1-travel:b1-travel-core',
          source: 'topic_quest',
          status: 'completed',
          questStep: 'learn',
        }],
      },
    });

    expect(session).toMatchObject({
      schemaVersion: 1,
      id: 'topic-quest:b1-travel:b1-travel-core',
      kind: 'topic_quest',
      durationMinutes: 8,
      durationRange: { min: 5, max: 10 },
      status: 'in_progress',
      currentStepId: 'retrieve',
      completedStepIds: ['learn'],
      courseContext: {
        level: 'B1',
        language: 'pt',
        topicId: 'b1-travel',
        lessonId: 'b1-travel-core',
        canDoId: 'b1-travel:can-do:1',
        courseRunId: 'topic-quest:b1-travel:b1-travel-core',
        source: 'topic_quest',
      },
    });
    expect(session.steps.map((step) => step.label)).toEqual(['Learn', 'Retrieve', 'Produce', 'Review']);
    expect(session.steps.map((step) => step.durationMinutes)).toEqual([2, 2, 2, 2]);
    expect(session.steps.every((step) => (
      step.href.includes('topicId=b1-travel')
      && step.href.includes('lessonId=b1-travel-core')
      && step.href.includes('canDoId=b1-travel%3Acan-do%3A1')
      && step.href.includes('courseRunId=topic-quest%3Ab1-travel%3Ab1-travel-core')
      && step.href.includes('source=topic_quest')
      && step.courseContext.topicId === 'b1-travel'
    ))).toBe(true);
  });

  it('prefers localized learner copy in the Topic Quest context', () => {
    const session = buildGuidedSession({
      level: 'A1',
      language: 'de',
      currentTopic: {
        topicId: 'a1-self-family',
        title: 'Self and family',
        canDo: ['Introduce yourself'],
        learnerCopy: {
          title: 'Ich und meine Familie',
          canDo: 'Ich kann mich vorstellen.',
        },
      },
      currentLesson: {
        id: 'a1-self-family-core',
        title: 'Vorstellungen',
      },
    });

    expect(session.courseContext).toMatchObject({
      topicTitle: 'Ich und meine Familie',
      canDo: ['Ich kann mich vorstellen.'],
    });
  });

  it('keeps an unfinished Topic Quest anchored after Learn advances lesson progress', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const firstLesson = plan.units[0].lessons[0];
    const secondLesson = plan.units[0].lessons[1];
    const courseRunId = `topic-quest:${firstLesson.topicId}:${firstLesson.id}`;
    const state = buildCourseState({
      plan,
      lessonProgress: {
        [firstLesson.id]: { lessonId: firstLesson.id, status: 'completed' },
      },
      curriculumProgress: [{
        topicId: firstLesson.topicId,
        attempts: 1,
        missions: { lesson: 1 },
      }],
      activitySummary: {
        recent: [{
          activityId: 'lesson',
          status: 'completed',
          topicId: firstLesson.topicId,
          lessonId: firstLesson.id,
          courseRunId,
          source: 'topic_quest',
          status: 'completed',
          questStep: 'learn',
          completedAtMs: 1000,
        }],
      },
    });

    expect(state.currentLessonId).toBe(secondLesson.id);
    expect(state.activeGuidedCourseRunId).toBe(courseRunId);
    expect(state.guidedSession).toMatchObject({
      id: courseRunId,
      currentStepId: 'retrieve',
      completedStepIds: ['learn'],
      status: 'in_progress',
      courseContext: {
        topicId: firstLesson.topicId,
        lessonId: firstLesson.id,
        courseRunId,
      },
    });
    expect(state.guidedSession.steps.find((step) => step.id === 'retrieve')?.href)
      .toContain(`courseRunId=${encodeURIComponent(courseRunId)}`);

    const completed = buildCourseState({
      plan,
      lessonProgress: {
        [firstLesson.id]: { lessonId: firstLesson.id, status: 'completed' },
      },
      curriculumProgress: [{
        topicId: firstLesson.topicId,
        attempts: 4,
        missions: { lesson: 1 },
      }],
      activitySummary: {
        recent: ['learn', 'retrieve', 'produce', 'review'].map((questStep, index) => ({
          activityId: questStep,
          status: 'completed',
          topicId: firstLesson.topicId,
          lessonId: firstLesson.id,
          courseRunId,
          source: 'topic_quest',
          questStep,
          completedAtMs: 1000 + index,
        })),
      },
    });
    expect(completed.activeGuidedCourseRunId).toBeNull();
    expect(completed.guidedSession).toMatchObject({
      id: `topic-quest:${secondLesson.topicId}:${secondLesson.id}`,
      currentStepId: 'learn',
      completedStepIds: [],
    });
  });

  it('does not complete Topic Quest steps from started or abandoned signals', () => {
    const session = buildGuidedSession({
      level: 'A1',
      language: 'en',
      currentTopic: {
        topicId: 'a1-self-family',
        title: 'Self and family',
        canDo: ['Introduce yourself'],
      },
      currentLesson: {
        id: 'a1-self-family-core',
        title: 'Introductions',
      },
      activitySummary: {
        recent: [
          {
            activityId: 'topic-quest',
            status: 'started',
            courseRunId: 'topic-quest:a1-self-family:a1-self-family-core',
            source: 'topic_quest',
            questStep: 'learn',
          },
          {
            activityId: 'topic-quest',
            status: 'abandoned',
            courseRunId: 'topic-quest:a1-self-family:a1-self-family-core',
            source: 'topic_quest',
            questStep: 'learn',
          },
        ],
      },
    });

    expect(session.completedStepIds).toEqual([]);
    expect(session.currentStepId).toBe('learn');
    expect(session.status).toBe('ready');
  });

  it('does not count started or abandoned activity signals as due or completed', () => {
    const now = Date.now();
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const state = buildCourseState({
      plan,
      activitySummary: {
        recent: [
          { status: 'started', activityId: 'topic-quest', nextDueAtMs: now - 1, completedAtMs: now - 2 },
          { status: 'abandoned', activityId: 'practice', nextDueAtMs: now - 1, completedAtMs: now - 3 },
        ],
      },
      now,
    });

    expect(state.activityEvidence).toMatchObject({
      completedCount: 0,
      abandonedCount: 1,
      dueCount: 0,
      lastCompletedAtMs: 0,
    });
  });

  it('emits mastery-ready and repair states for the active topic', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const topic = plan.curriculum.topics[0];
    const completedMissions = Object.fromEntries(
      Object.entries(topic.missionRequirements || {})
        .filter(([key, required]) => key !== 'masteryCheck' && Number(required) > 0)
        .map(([key, required]) => [key, Number(required)]),
    );
    const ready = buildCourseState({
      plan,
      curriculumProgress: [{
        topicId: topic.topicId,
        attempts: 1,
        missions: completedMissions,
      }],
    });
    expect(ready.topics[0].status).toBe('mastery_ready');
    expect(ready.topics[0].checkpoint).toMatchObject({ ready: true, code: 'ready' });

    const repair = buildCourseState({
      plan,
      curriculumProgress: [{
        topicId: topic.topicId,
        attempts: 1,
        missions: completedMissions,
        correctnessSamples: [{ score: 40, correct: false }],
      }],
    });
    expect(repair.topics[0].status).toBe('repair');
    expect(repair.nextRequirement).toMatchObject({
      type: 'repair',
      topicId: topic.topicId,
      surface: repair.topics[0].repair.surface,
    });
    expect(repair.nextRequirement.missionKey).toBeNull();
  });

  it('makes repair the next requirement even while course missions are missing', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const topic = plan.curriculum.topics[0];
    const state = buildCourseState({
      plan,
      curriculumProgress: [{
        topicId: topic.topicId,
        attempts: 1,
        weakSkill: 'grammar',
        correctnessSamples: [{ score: 0.25, correct: false }],
        missions: {},
      }],
    });

    expect(state.currentTopic.status).toBe('repair');
    expect(state.currentTopic.missionChecklist.some((mission) => !mission.complete)).toBe(true);
    expect(state.nextRequirement).toMatchObject({
      type: 'repair',
      surface: 'practice',
      skill: 'grammar',
      repairCode: 'grammar_repair',
      topicId: topic.topicId,
    });
  });

  it('requires a separate evidence-backed band checkpoint after all six core topics', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const curriculumProgress = plan.curriculum.topics.map((topic) => ({
      topicId: topic.topicId,
      unlocked: true,
      unlockEvidenceVersion: 1,
    }));

    const ready = buildCourseState({ plan, curriculumProgress });
    expect(ready.status).toBe('checkpoint_ready');
    expect(ready.levelReadiness).toMatchObject({
      level: 'A1',
      coreTopicsMastered: 6,
      coreTopicCount: 6,
      allCoreTopicsMastered: true,
      readyForCheckpoint: true,
      promoted: false,
      checkpoint: {
        status: 'ready',
        passed: false,
      },
    });
    expect(ready.nextRequirement).toMatchObject({
      type: 'band_checkpoint',
      surface: 'mastery_check',
      level: 'A1',
      scope: 'level',
    });

    const repair = buildCourseState({
      plan,
      curriculumProgress,
      levelCheckpoint: {
        evidenceVersion: 1,
        itemCount: 6,
        score: 0.58,
        passed: false,
        weakSkill: 'listening',
      },
    });
    expect(repair.status).toBe('checkpoint_ready');
    expect(repair.levelReadiness.checkpoint).toMatchObject({
      status: 'repair',
      score01: 0.58,
      weakSkill: 'listening',
    });
    expect(repair.nextRequirement).toMatchObject({
      type: 'band_checkpoint_repair',
      skill: 'listening',
    });

    const complete = buildCourseState({
      plan,
      curriculumProgress,
      levelCheckpoint: {
        evidenceVersion: 1,
        itemCount: 6,
        score: 0.84,
        passed: true,
      },
    });
    expect(complete.status).toBe('level_complete');
    expect(complete.levelReadiness).toMatchObject({
      readyForCheckpoint: false,
      promoted: true,
      checkpoint: { status: 'passed', passed: true },
    });
    expect(complete.nextRequirement).toBeNull();
  });
});

describe('skill profile', () => {
  it('separates normalized exposure from evidence-backed mastery', () => {
    const profile = buildSkillProfile({
      legacySkills: { speaking: 5, vocab: 100 },
      placementEvidence: { skillScores: { speaking: 0.8, listening: 75 } },
      activitySummary: {
        byActivity: {
          story: { skill: 'reading', score: 0.7 },
        },
      },
      curriculumProgress: [],
    });

    expect(profile).toMatchObject({
      schemaVersion: 1,
      scale: '0_to_1',
      hasMasteryEvidence: true,
    });
    expect(profile.exposure.speaking).toBe(0.05);
    expect(profile.exposure.vocab).toBe(1);
    expect(profile.exposurePct.speaking).toBe(5);
    expect(profile.exposurePct.vocab).toBe(100);
    expect(profile.mastery.speaking).toBe(0.8);
    expect(profile.mastery.listening).toBe(0.75);
    expect(profile.mastery.reading).toBe(0.7);
    expect(profile.mastery01).toEqual(profile.mastery);
    expect(profile.evidenceCounts.speaking).toBe(1);
  });

  it('normalizes 0-100 checkpoint and topic mastery evidence into mastery01', () => {
    const profile = buildSkillProfile({
      placementEvidence: { skillScores: { reading: 82 } },
      curriculumProgress: [{
        topicId: 'a1-self-family',
        attempts: 1,
        masteryCheck: {
          score: 80,
          skillScores: { listening: 76 },
          evidenceVersion: 2,
          source: 'explicit_checkpoint',
        },
        missions: { lesson: 1 },
      }],
    });

    expect(profile.mastery01.reading).toBe(0.82);
    // Listening has both the explicit 0.76 skill score and the topic-level
    // 0.38 mastery sample, so the evidence aggregator deliberately averages.
    expect(profile.mastery01.listening).toBeCloseTo((0.76 + 0.38) / 2, 5);
    expect(profile.mastery01.grammar).toBeGreaterThan(0);
    expect(profile.mastery01.grammar).toBeLessThanOrEqual(1);
  });
});
