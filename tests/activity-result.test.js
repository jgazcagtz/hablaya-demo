import { describe, expect, it } from 'vitest';
import { buildActivityCompletionResult } from '../lib/activity-result.js';

describe('buildActivityCompletionResult', () => {
  it('normalizes percentage scores and returns the shared saved envelope', () => {
    expect(buildActivityCompletionResult({
      activityId: 'dictation-dash',
      attemptId: 'attempt-1',
      score: 82,
      progress: { xpDelta: 15 },
      skill: 'listening',
      topicId: 'a1-self-family',
      lessonId: 'lesson-1',
      courseRunId: 'topic-quest:a1-self-family:lesson-1',
      source: 'topic_quest',
      questStep: 'retrieve',
    })).toMatchObject({
      schemaVersion: 1,
      saved: true,
      savedStatus: 'saved',
      canonicalScore01: 0.82,
      xpDelta: 15,
      skillEvidence: { skill: 'listening', score01: 0.82, recorded: true },
      curriculumDelta: {
        topicId: 'a1-self-family',
        lessonId: 'lesson-1',
        evidenceRecorded: true,
      },
      recommendation: { kind: 'extension' },
      nextCourseAction: { kind: 'course', href: '#learn' },
    });
  });

  it('marks low-confidence results for repair without inventing mastery deltas', () => {
    const result = buildActivityCompletionResult({
      activityId: 'practice',
      score: 0.45,
      saved: false,
      skill: 'grammar',
      topicId: 'a1-self-family',
    });
    expect(result.savedStatus).toBe('not_saved');
    expect(result.recommendation.kind).toBe('repair');
    expect(result.curriculumDelta.mastery01Delta).toBeNull();
  });
});
