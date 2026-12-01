import { describe, expect, it } from 'vitest';
import { canReplayRecord, isQueueableUrl } from '../app/lib/offlineQueue.js';

describe('offline queue activity integrity', () => {
  it('keeps ordinary vocab writes queueable but never defers attempt-bound listening', () => {
    expect(isQueueableUrl('/api/vocab', 'POST', { word: 'hello' })).toBe(true);
    expect(isQueueableUrl('/api/vocab?action=review', 'POST', {
      key: 'en_hello',
      mode: 'card',
    })).toBe(true);
    expect(isQueueableUrl('/api/vocab?action=listen_start', 'POST', {
      key: 'en_hello',
    })).toBe(false);
    expect(isQueueableUrl('/api/vocab?action=review', 'POST', {
      key: 'en_hello',
      mode: 'listen',
      attemptId: 'attempt-1',
    })).toBe(false);
    expect(isQueueableUrl('/api/vocab?action=review', 'POST', {
      key: 'en_hello',
      questStep: 'review',
    })).toBe(false);
  });

  it('queues replay-safe lesson completions, mission steps, and drill submits', () => {
    // Completions are attempt-gated and replay-aware server-side.
    expect(isQueueableUrl('/api/lessons?action=complete', 'POST', { attemptId: 'a1' })).toBe(true);
    // Lesson starts mint fresh attempts — they must never replay.
    expect(isQueueableUrl('/api/lessons?action=start', 'POST', {})).toBe(false);
    expect(isQueueableUrl('/api/lessons', 'POST', {})).toBe(false);
    // Missions dedupe through the deterministic attempt + request ledger;
    // drills return stored evidence on replay.
    expect(isQueueableUrl('/api/missions', 'POST', { requestId: 'r1', action: 'step' })).toBe(true);
    expect(isQueueableUrl('/api/drills', 'POST', { requestId: 'r1', kind: 'answers' })).toBe(true);
    expect(isQueueableUrl('/api/missions', 'GET')).toBe(false);
  });

  it('never replays an ownerless or cross-account write', () => {
    expect(canReplayRecord({ ownerUid: 'user-a' }, 'user-a', 100)).toBe(true);
    expect(canReplayRecord({ ownerUid: 'user-a' }, 'user-b', 100)).toBe(false);
    expect(canReplayRecord({ ownerUid: '' }, 'user-a', 100)).toBe(false);
    expect(canReplayRecord({}, 'user-a', 100)).toBe(false);
  });

  it('retains a deferred record until its retry window opens', () => {
    const record = {
      ownerUid: 'user-a',
      syncState: 'failed',
      nextAttemptAt: 200,
    };
    expect(canReplayRecord(record, 'user-a', 100)).toBe(false);
    expect(canReplayRecord(record, 'user-a', 200)).toBe(true);
  });
});
