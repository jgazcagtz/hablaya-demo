import { describe, expect, it } from 'vitest';
import { missionManifest } from '../lib/mission-catalog.js';
import {
  deterministicMissionShuffle,
  gradeMissionStep,
  missionCompletionScore,
  missionResponseDigest,
  normalizeMissionText,
  publicMissionRun,
} from '../lib/mission-runs.js';

function step(manifest, id) {
  return manifest.steps.find((item) => item.id === id);
}

describe('scenario mission run contract', () => {
  const manifest = missionManifest('city-quest', 'es');

  it('grades choices and typed recall using normalized Unicode and punctuation', () => {
    const choose = step(manifest, 'choose-reply');
    const typed = step(manifest, 'type-recall');
    expect(gradeMissionStep(choose, choose.answer)).toMatchObject({ valid: true, correct: true });
    expect(gradeMissionStep(choose, choose.choices[1])).toMatchObject({ valid: true, correct: false });
    expect(gradeMissionStep(typed, `  ${typed.answer.toLocaleUpperCase('es-ES').replace(/[.!?]+$/u, '')}  `))
      .toMatchObject({ valid: true, correct: true });
    expect(normalizeMissionText('¡Hola!')).toBe('hola');
  });

  it('grades ordered construction and validates branch topology', () => {
    const order = step(manifest, 'order-reply');
    const branch = step(manifest, 'choose-route');
    expect(gradeMissionStep(order, [...order.answer])).toMatchObject({ valid: true, correct: true });
    expect(gradeMissionStep(order, [...order.answer].reverse()).correct).toBe(false);
    expect(gradeMissionStep(branch, 'listen')).toMatchObject({ valid: true, correct: true, nextStepId: 'listen-clue' });
    expect(gradeMissionStep(branch, 'unknown')).toMatchObject({ valid: false, error: 'invalid_mission_branch' });
  });

  it('requires recorded evidence before listen or speak steps advance', () => {
    expect(gradeMissionStep(step(manifest, 'listen-clue'), '', null)).toMatchObject({ valid: false, error: 'mission_audio_evidence_required' });
    expect(gradeMissionStep(step(manifest, 'listen-clue'), '', { kind: 'audio_played' }).correct).toBe(false);
    expect(gradeMissionStep(step(manifest, 'listen-clue'), '', {
      kind: 'audio_played',
      audioReceiptDigest: 'a'.repeat(64),
    }).correct).toBe(false);
    expect(gradeMissionStep(step(manifest, 'listen-clue'), '', {
      kind: 'audio_played',
      audioReceiptDigest: 'a'.repeat(64),
      audioDeliveryAuthority: 'mission_audio_delivery',
      serverVerifiedDelivery: true,
      audioDeliveredAtMs: 123456,
    }).correct).toBe(true);
    expect(gradeMissionStep(step(manifest, 'speak-reply'), '', { kind: 'recording_completed' }).correct).toBe(false);
    expect(gradeMissionStep(step(manifest, 'speak-reply'), '', {
      kind: 'recording_completed',
      authority: 'pronunciation_api',
      serverScored: true,
      pronunciationEvidenceId: 'pronunciation-1',
      score: 0.1,
    }).correct).toBe(false);
    expect(gradeMissionStep(step(manifest, 'speak-reply'), '', {
      kind: 'recording_completed',
      authority: 'pronunciation_api',
      serverScored: true,
      pronunciationEvidenceId: 'pronunciation-1',
      score: 0.8,
    }).correct).toBe(true);
  });

  it('publishes only the current step and resumable progress', () => {
    const attempt = {
      attemptId: 'mission_123',
      status: 'open',
      expiresAt: new Date(Date.now() + 60_000),
      metadata: {
        currentStepId: 'order-reply',
        visitedStepIds: ['inspect-clue', 'choose-reply'],
        pathStepCount: 6,
        firstTryCorrect: false,
        repairCount: 1,
      },
    };
    const run = publicMissionRun(manifest, attempt);
    expect(run).toMatchObject({
      schema: 'MissionRunPublicV1',
      attemptId: 'mission_123',
      status: 'active',
      progress: { completedSteps: 2, totalSteps: 6, percent: 33 },
      firstTryCorrect: false,
      repairCount: 1,
    });
    expect(run.currentStep).not.toHaveProperty('answer');
    expect(run.currentStep.orderItems).not.toEqual(step(manifest, 'order-reply').answer);
  });

  it('deterministically scrambles learner-facing options without changing authored keys', () => {
    const values = ['answer', 'distractor-a', 'distractor-b'];
    expect(deterministicMissionShuffle(values, 'attempt-1'))
      .toEqual(deterministicMissionShuffle(values, 'attempt-1'));
    expect(deterministicMissionShuffle(['one', 'two'], 'identity-safe', { avoidIdentity: true }))
      .not.toEqual(['one', 'two']);
    expect(values).toEqual(['answer', 'distractor-a', 'distractor-b']);
  });

  it('computes server-owned completion and hashes raw responses', () => {
    const attempt = {
      metadata: {
        visitedStepIds: ['inspect-clue', 'choose-reply', 'order-reply', 'choose-route', 'listen-clue', 'type-recall'],
        repairCount: 1,
        stepAttempts: {
          'choose-reply': { correct: true, firstTryCorrect: false },
          'order-reply': { correct: true, firstTryCorrect: true },
          'type-recall': { correct: true, firstTryCorrect: true },
        },
      },
    };
    expect(missionCompletionScore(manifest, attempt)).toEqual({
      score: 100,
      accuracy: 100,
      firstTryAccuracy: 67,
      gradedSteps: 3,
      repairs: 1,
    });
    expect(missionResponseDigest('private learner answer')).toMatch(/^[a-f0-9]{64}$/);
    expect(missionResponseDigest('private learner answer')).not.toContain('private');
  });
});
