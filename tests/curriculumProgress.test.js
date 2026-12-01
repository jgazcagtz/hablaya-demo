import { describe, expect, it } from 'vitest';

import { topicById } from '../lib/curriculum.js';
import {
  computeTopicMastery,
  isTopicUnlocked,
  missionKeyForEvent,
  nextRepairAction,
  progressPatchForEvent,
  spacedReviewStatus,
  summarizeCurriculumProgress,
} from '../lib/curriculumProgress.js';

describe('curriculum mastery scoring', () => {
  it('maps activity events to mission buckets', () => {
    expect(missionKeyForEvent('lesson_completed')).toBe('lesson');
    expect(missionKeyForEvent('mastery_check_completed')).toBe('masteryCheck');
    expect(missionKeyForEvent('voice_turn')).toBe('voice');
    expect(missionKeyForEvent('practice_completed')).toBe('practice');
    expect(missionKeyForEvent('game_completed')).toBe('games');
    expect(missionKeyForEvent('vocab_review')).toBe('vocab');
  });

  it('unlocks a topic only when mastery score and mastery check pass', () => {
    const topic = topicById('a2-opinions');
    let progress = {};
    const now = Date.UTC(2026, 6, 1);

    progress = progressPatchForEvent(progress, {
      event: 'lesson_completed',
      payload: { lessonId: 'l1', score: 0.86, skill: 'speaking' },
      topic,
      now,
    });
    expect(computeTopicMastery(progress, topic, now).masteryCheckPassed).toBe(false);
    progress = progressPatchForEvent(progress, {
      event: 'mastery_check_completed',
      payload: { lessonId: 'l1', score: 0.86, itemCount: 5, evidenceVersion: 2, skill: 'speaking' },
      topic,
      now: now + 500,
    });
    progress = progressPatchForEvent(progress, {
      event: 'chat_turn',
      payload: { score: 1 },
      topic,
      now: now + 1000,
    });
    progress = progressPatchForEvent(progress, {
      event: 'voice_turn',
      payload: { score: 1 },
      topic,
      now: now + 2000,
    });
    progress = progressPatchForEvent(progress, {
      event: 'practice_completed',
      payload: { score: 1, skill: 'speaking' },
      topic,
      now: now + 3000,
    });
    progress = progressPatchForEvent(progress, {
      event: 'game_completed',
      payload: { score: 100, skill: 'vocab' },
      topic,
      now: now + 4000,
    });
    for (let i = 0; i < 3; i++) {
      progress = progressPatchForEvent(progress, {
        event: 'vocab_review',
        payload: { score: 1, spacedReview: i === 2 },
        topic,
        now: now + (i === 2 ? 2 : 0) * 86400000 + 5000 + i,
      });
    }

    const mastery = computeTopicMastery(progress, topic, now + 2 * 86400000 + 6000);
    expect(mastery.masteryCheckPassed).toBe(true);
    expect(mastery.missionRatio).toBe(1);
    expect(mastery.spacedReviewDone).toBe(true);
    expect(mastery.score).toBeGreaterThanOrEqual(75);
    expect(isTopicUnlocked(progress, topic, now + 2 * 86400000 + 6000)).toBe(true);
  });

  it('routes failed mastery toward the weakest skill repair', () => {
    const topic = topicById('b2-negotiation');
    const progress = progressPatchForEvent({}, {
      event: 'practice_completed',
      payload: { score: 0.4, skill: 'grammar' },
      topic,
      now: Date.UTC(2026, 6, 1),
    });

    const mastery = computeTopicMastery(progress, topic);
    const repair = nextRepairAction(progress, topic);
    expect(mastery.unlocked).toBe(false);
    expect(repair).toMatchObject({ skill: 'grammar', surface: 'practice', topicId: 'b2-negotiation' });
  });

  it('records failed explicit checkpoints without unlocking the topic', () => {
    const topic = topicById('a1-self-family');
    const progress = progressPatchForEvent({}, {
      event: 'mastery_check_completed',
      payload: {
        score: 0.45,
        itemCount: 4,
        evidenceVersion: 2,
        skillScores: { speaking: 0.5, listening: 0.4 },
      },
      topic,
      now: Date.UTC(2026, 6, 1),
    });

    expect(progress.masteryCheck).toMatchObject({
      passed: false,
      itemCount: 4,
      evidenceVersion: 2,
      source: 'explicit_checkpoint',
    });
    expect(progress.masteryCheck.skillScores).toEqual({ speaking: 0.5, listening: 0.4 });
    expect(progress.unlocked).toBe(false);
  });

  it('normalizes legacy 0-100 mastery and correctness evidence before scoring', () => {
    const topic = topicById('a1-self-family');
    const mastery = computeTopicMastery({
      masteryCheck: {
        score: 80,
        passed: true,
        evidenceVersion: 2,
        source: 'explicit_checkpoint',
      },
      correctnessSamples: [{ score: 75, correct: true }],
    }, topic);

    expect(mastery.masteryCheckScore).toBe(0.8);
    expect(mastery.recentCorrectness).toBe(0.75);
    expect(mastery.score).toBeLessThanOrEqual(100);
  });

  it('grandfathers stored unlocks and marks them as legacy on the next write', () => {
    const topic = topicById('a1-self-family');
    const legacy = { unlocked: true, missions: { lesson: 1 } };

    expect(computeTopicMastery(legacy, topic)).toMatchObject({
      unlocked: true,
      legacyUnlocked: true,
      evidenceVersion: 1,
    });

    const next = progressPatchForEvent(legacy, {
      event: 'chat_turn',
      payload: { score: 0.8 },
      topic,
      now: Date.UTC(2026, 6, 1),
    });
    expect(next).toMatchObject({ unlocked: true, legacyUnlocked: true, unlockEvidenceVersion: 1 });
  });

  it('stores can-do reflection without treating confidence as mastery evidence', () => {
    const topic = topicById('b1-reasons-arguments');
    const before = progressPatchForEvent({}, {
      event: 'practice_completed', payload: { score: 0.8, skill: 'speaking' }, topic,
    });
    const next = progressPatchForEvent(before, {
      event: 'can_do_reflection', payload: { reflection: 'can_do', skill: 'speaking' }, topic,
    });
    expect(next.reflection).toMatchObject({ value: 'can_do', skill: 'speaking' });
    expect(next.correctnessSamples).toEqual(before.correctnessSamples);
    expect(next.masteryCheck).toBe(before.masteryCheck);
    expect(next.unlocked).toBe(false);
  });

  it('enforces the 1/3/7/21-day spaced-review cadence', () => {
    const day = 86400000;
    const start = Date.UTC(2026, 6, 1);
    const early = {
      firstCompletedAt: start,
      spacedReviews: [{ reviewedAt: start + 2 * 60 * 60 * 1000 }],
    };
    expect(spacedReviewStatus(early, start + day - 1)).toMatchObject({
      completedCount: 0,
      nextIntervalDays: 1,
      due: false,
    });

    const scheduled = {
      firstCompletedAt: start,
      spacedReviews: [
        { reviewedAt: start + day },
        { reviewedAt: start + 4 * day },
        { reviewedAt: start + 11 * day },
        { reviewedAt: start + 32 * day },
      ],
    };
    expect(spacedReviewStatus(scheduled, start + 32 * day, 4)).toMatchObject({
      completedCount: 4,
      requiredCount: 4,
      done: true,
      scheduleComplete: true,
      nextIntervalDays: null,
      dueAt: null,
    });
    expect(spacedReviewStatus({
      ...scheduled,
      spacedReviews: scheduled.spacedReviews.slice(0, 1),
    }, start + 4 * day)).toMatchObject({
      completedCount: 1,
      nextIntervalDays: 3,
      due: true,
    });
  });

  it('does not advance cadence on a failed review and schedules a one-day repair', () => {
    const day = 86400000;
    const start = Date.UTC(2026, 6, 1);
    const topic = topicById('a1-self-family');
    const failed = progressPatchForEvent({
      topicId: topic.topicId,
      firstCompletedAt: start,
    }, {
      event: 'vocab_review',
      payload: { grade: 1, spacedReview: true, skill: 'vocab' },
      topic,
      now: start + day,
    });

    expect(failed.spacedReviews[0]).toMatchObject({
      passed: false,
      grade: 1,
      intervalDays: 1,
      source: 'vocab_review',
    });
    expect(spacedReviewStatus(failed, start + day)).toMatchObject({
      completedCount: 0,
      nextIntervalDays: 1,
      dueAt: start + 2 * day,
      due: false,
      repair: true,
    });
    expect(spacedReviewStatus(failed, start + 2 * day)).toMatchObject({
      completedCount: 0,
      due: true,
      repair: true,
    });
  });

  it('summarizes a learner-facing topic track with missions and checkpoint context', () => {
    const topic = topicById('a1-self-family');
    const plan = {
      curriculum: {
        topics: [
          topic,
          topicById('a1-routines'),
        ],
      },
    };
    const summary = summarizeCurriculumProgress([{
      topicId: topic.topicId,
      missions: { lesson: 1, talk: 1 },
      masteryCheck: { score: 0.5, passed: false },
      mastery: { score: 35, unlocked: false, masteryCheckPassed: false, missionRatio: 0.3, spacedReviewDone: false },
      weakSkill: 'speaking',
    }], plan);

    expect(summary.currentTopic).toMatchObject({
      topicId: 'a1-self-family',
      title: 'Self and Family',
      weakSkill: 'speaking',
    });
    expect(summary.currentTopic.canDo.length).toBeGreaterThan(0);
    expect(summary.currentTopic.skillTargets).toContain('speaking');
    expect(summary.currentTopic.missionChecklist.some((mission) => mission.key === 'lesson' && mission.complete)).toBe(true);
    expect(summary.currentTopic.checkpoint.needs).toContain('mastery_check');
    expect(summary.upcomingTopic.topicId).toBe('a1-routines');
  });
});
