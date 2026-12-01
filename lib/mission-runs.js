import { createHash } from 'node:crypto';
import {
  missionStep,
  publicMissionMetadata,
  publicMissionStep,
} from './mission-catalog.js';

const GRADED_TYPES = new Set(['choose', 'order', 'type']);
export const MISSION_SPEAKING_MIN_SCORE = 0.35;

export function normalizeMissionText(value = '') {
  return String(value)
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function missionResponseDigest(value) {
  const serialized = Array.isArray(value) ? JSON.stringify(value) : String(value ?? '');
  return createHash('sha256').update(serialized).digest('hex');
}

export function deterministicMissionShuffle(values = [], seed = '', { avoidIdentity = false } = {}) {
  const input = Array.isArray(values) ? [...values] : [];
  const shuffled = input
    .map((value, index) => ({
      value,
      index,
      rank: createHash('sha256')
        .update(`${String(seed)}\u0000${index}\u0000${JSON.stringify(value)}`)
        .digest('hex'),
    }))
    .sort((left, right) => left.rank.localeCompare(right.rank) || left.index - right.index)
    .map(({ value }) => value);
  if (avoidIdentity && shuffled.length > 1 && shuffled.every((value, index) => value === input[index])) {
    shuffled.push(shuffled.shift());
  }
  return shuffled;
}

export function gradeMissionStep(step, response, evidence = {}) {
  if (!step) return { valid: false, correct: false, error: 'invalid_mission_step' };
  if (step.type === 'inspect') return { valid: true, correct: true };
  if (step.type === 'branch') {
    const branch = step.choices?.find((choice) => choice.id === String(response || ''));
    return branch
      ? { valid: true, correct: true, nextStepId: branch.nextStepId, branchId: branch.id }
      : { valid: false, correct: false, error: 'invalid_mission_branch' };
  }
  if (step.type === 'listen') {
    return evidence?.kind === 'audio_played'
      && /^[a-f0-9]{64}$/.test(String(evidence.audioReceiptDigest || ''))
      && evidence.audioDeliveryAuthority === 'mission_audio_delivery'
      && evidence.serverVerifiedDelivery === true
      && Number(evidence.audioDeliveredAtMs || 0) > 0
      ? { valid: true, correct: true }
      : { valid: false, correct: false, error: 'mission_audio_evidence_required' };
  }
  if (step.type === 'speak') {
    return evidence?.kind === 'recording_completed'
      && evidence.authority === 'pronunciation_api'
      && evidence.serverScored === true
      && Boolean(evidence.pronunciationEvidenceId)
      && Number(evidence.score) >= MISSION_SPEAKING_MIN_SCORE
      ? { valid: true, correct: true }
      : { valid: false, correct: false, error: 'mission_speaking_evidence_required' };
  }
  if (step.type === 'order') {
    if (!Array.isArray(response) || response.length !== step.answer?.length) {
      return { valid: false, correct: false, error: 'invalid_mission_response' };
    }
    return {
      valid: true,
      correct: response.every((value, index) => normalizeMissionText(value) === normalizeMissionText(step.answer[index])),
    };
  }
  if (step.type === 'choose') {
    if (!String(response || '').trim()) return { valid: false, correct: false, error: 'invalid_mission_response' };
    return { valid: true, correct: normalizeMissionText(response) === normalizeMissionText(step.answer) };
  }
  if (step.type === 'type') {
    if (!String(response || '').trim()) return { valid: false, correct: false, error: 'invalid_mission_response' };
    return {
      valid: true,
      correct: (step.acceptedAnswers || [step.answer])
        .some((answer) => normalizeMissionText(response) === normalizeMissionText(answer)),
    };
  }
  return { valid: false, correct: false, error: 'invalid_mission_step_type' };
}

export function missionRunProgress(manifest, attempt = {}) {
  const visited = Array.isArray(attempt.metadata?.visitedStepIds)
    ? [...new Set(attempt.metadata.visitedStepIds.map(String))]
    : [];
  const pathStepCount = Number(attempt.metadata?.pathStepCount || 6);
  return {
    completedSteps: Math.min(pathStepCount, visited.length),
    totalSteps: pathStepCount,
    percent: Math.min(100, Math.round((visited.length / Math.max(1, pathStepCount)) * 100)),
  };
}

export function publicMissionRun(manifest, attempt = {}) {
  if (!manifest || !attempt) return null;
  const currentStepId = String(attempt.metadata?.currentStepId || '');
  const currentStep = currentStepId ? missionStep(manifest, currentStepId) : null;
  const publicStep = publicMissionStep(currentStep);
  if (publicStep?.type === 'choose') {
    publicStep.choices = deterministicMissionShuffle(
      publicStep.choices,
      `${attempt.attemptId}:${currentStepId}:choices`,
    );
  }
  if (publicStep?.type === 'order') {
    publicStep.orderItems = deterministicMissionShuffle(
      publicStep.orderItems,
      `${attempt.attemptId}:${currentStepId}:order`,
      { avoidIdentity: true },
    );
  }
  const expiresAtMs = attempt?.expiresAt?.toMillis?.()
    ?? attempt?.expiresAt?.getTime?.()
    ?? Number(attempt?.expiresAt || 0);
  return {
    schema: 'MissionRunPublicV1',
    attemptId: String(attempt.attemptId || ''),
    mission: publicMissionMetadata(manifest),
    status: attempt.status === 'submitted'
      ? 'completed'
      : currentStep ? (attempt.metadata?.savedAtMs ? 'saved' : 'active') : 'ready_to_complete',
    currentStep: publicStep,
    progress: missionRunProgress(manifest, attempt),
    expiresAtMs,
    firstTryCorrect: attempt.metadata?.firstTryCorrect !== false,
    repairCount: Math.max(0, Number(attempt.metadata?.repairCount || 0)),
    branchId: String(attempt.metadata?.branchId || ''),
  };
}

export function missionCompletionScore(manifest, attempt = {}) {
  const stepAttempts = attempt.metadata?.stepAttempts && typeof attempt.metadata.stepAttempts === 'object'
    ? attempt.metadata.stepAttempts
    : {};
  const visited = new Set(attempt.metadata?.visitedStepIds || []);
  const graded = manifest.steps.filter((step) => GRADED_TYPES.has(step.type) && visited.has(step.id));
  const correct = graded.filter((step) => stepAttempts[step.id]?.correct === true).length;
  const firstTry = graded.filter((step) => stepAttempts[step.id]?.firstTryCorrect === true).length;
  return {
    score: graded.length ? Math.round((correct / graded.length) * 100) : 100,
    accuracy: graded.length ? Math.round((correct / graded.length) * 100) : 100,
    firstTryAccuracy: graded.length ? Math.round((firstTry / graded.length) * 100) : 100,
    gradedSteps: graded.length,
    repairs: Math.max(0, Number(attempt.metadata?.repairCount || 0)),
  };
}

export function missionCorrectAnswer(step) {
  if (!step || !GRADED_TYPES.has(step.type)) return '';
  return Array.isArray(step.answer) ? step.answer.join(' ') : String(step.answer || '');
}

export const __missionRunsTest = { GRADED_TYPES };
