import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  awardProgressEvent: vi.fn(),
  recordActivitySummary: vi.fn(),
  resolveTzOffset: vi.fn(async () => 0),
  resolveTrustedPracticeContext: vi.fn(async () => ({ context: {}, run: null })),
}));

function snapshot(path) {
  const exists = mocks.docs.has(path);
  return {
    id: path.split('/').pop(),
    exists,
    data: () => (exists ? mocks.docs.get(path) : undefined),
  };
}

function mergeValue(current, patch) {
  return { ...(current || {}), ...(patch || {}) };
}

function documentRef(path) {
  return {
    id: path.split('/').pop(),
    path,
    get: vi.fn(async () => snapshot(path)),
    set: vi.fn(async (value, options = {}) => {
      mocks.docs.set(path, options.merge ? mergeValue(mocks.docs.get(path), value) : value);
    }),
    collection: vi.fn((name) => collectionRef(`${path}/${name}`)),
  };
}

function collectionRef(path) {
  return {
    path,
    doc: vi.fn((id) => documentRef(`${path}/${id}`)),
    get: vi.fn(async () => {
      const prefix = `${path}/`;
      const docs = [...mocks.docs.keys()]
        .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
        .map((key) => snapshot(key));
      return { docs };
    }),
  };
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => new Date('2026-09-05T12:00:00Z'),
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => documentRef(path)),
    runTransaction: vi.fn(async (callback) => callback({
      get: vi.fn(async (document) => snapshot(document.path)),
      set: vi.fn((document, value, options = {}) => {
        mocks.docs.set(document.path, options.merge ? mergeValue(mocks.docs.get(document.path), value) : value);
      }),
      delete: vi.fn((document) => mocks.docs.delete(document.path)),
    })),
  })),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((error, _req, res) => {
    res.statusCode = error?.status || 500;
    res.end(JSON.stringify({
      error: error?.message || 'internal_error',
      ...(error?.detail && typeof error.detail === 'object' ? error.detail : {}),
    }));
  }),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async () => ({ targetLanguage: 'en', level: 'A2' })),
  trackSubdocPath: (uid, language, collection, id) => `users/${uid}/languageTracks/${language}/${collection}/${id}`,
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: mocks.awardProgressEvent,
  resolveTzOffset: mocks.resolveTzOffset,
}));

vi.mock('../lib/practice-runs.js', () => ({
  resolveTrustedPracticeContext: mocks.resolveTrustedPracticeContext,
}));

vi.mock('../lib/activity-summary.js', () => ({
  recordActivitySummary: mocks.recordActivitySummary,
}));

const sessionStartHandler = (await import('../api/voice/session-start.js')).default;
const sessionCompleteModule = await import('../api/voice/session-complete.js');
const sessionCompleteHandler = sessionCompleteModule.default;
const { activeMinutesFromTurnEvidence } = sessionCompleteModule.__voiceSessionCompleteTest;
const turnPlayedHandler = (await import('../api/voice/turn-played.js')).default;
const { confirmedHeardContent } = await import('../lib/voice-playback.js');

const sessionPath = (id = 'voice-1') => `users/user-1/languageTracks/en/voiceSessions/${id}`;

function request(handler, body) {
  return invoke(handler, {
    method: 'POST',
    url: '/api/test',
    headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.awardProgressEvent.mockResolvedValue({
    replay: false,
    xpDelta: 20,
    summary: { xp: 30 },
    awardedBadges: [],
  });
  mocks.recordActivitySummary.mockResolvedValue({ ok: true, replay: false });
});

describe('Voice session evidence and rewards', () => {
  it('caps long idle gaps outside server-observed turn activity', () => {
    expect(activeMinutesFromTurnEvidence({
      startedAtMs: 0,
      turnDocs: [
        { data: () => ({ recordedAt: { toMillis: () => 60_000 } }) },
        { data: () => ({ recordedAt: { toMillis: () => 61 * 60_000 } }) },
      ],
    })).toBe(3);
  });

  it('records connection evidence without XP or a completed session', async () => {
    const out = await request(sessionStartHandler, {
      voiceSessionId: 'voice-1',
      conversationId: 'conv-1',
      language: 'en',
      level: 'A2',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ status: 'live', xpDelta: 0, replay: false });
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.docs.get(sessionPath())).toMatchObject({
      status: 'live',
      conversationId: 'conv-1',
      startedAtMs: expect.any(Number),
      correctionLedger: [],
    });
  });

  it('ends a zero-turn session with no completion XP', async () => {
    mocks.docs.set(sessionPath(), {
      voiceSessionId: 'voice-1',
      conversationId: 'conv-1',
      status: 'live',
      startedAtMs: 1000,
      turnIds: [],
      correctionLedger: [{
        errorFamily: 'grammar', recurrenceCount: 2, lastFeedbackType: 'supportive_recast', uptake: 'repeated',
      }],
    });

    const out = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      status: 'ended_no_activity', qualified: false, turnCount: 0,
      startXp: 0, turnXp: 0, endXp: 0, totalXp: 0,
    });
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.docs.has('users/user-1/events/first_qualified_practice_v1')).toBe(false);
    expect(mocks.docs.get(sessionPath())).toMatchObject({
      status: 'ended_no_activity', qualified: false, correctionLedger: [],
    });
  });

  it('awards one qualified completion and returns stable totals on replay', async () => {
    mocks.docs.set(sessionPath(), {
      voiceSessionId: 'voice-1',
      conversationId: 'conv-1',
      language: 'en',
      level: 'A2',
      status: 'live',
      startedAtMs: 60_000,
      lastTurnAt: { toMillis: () => 180_000 },
      turnIds: ['turn-1'],
      topicId: 'a1-self-family',
      lessonId: 'lesson-1',
      canDoId: 'a1-self-family:can-do:1',
      courseRunId: 'topic-quest:a1-self-family:lesson-1',
      source: 'topic_quest',
      questStep: 'produce',
      correctionLedger: [{
        errorFamily: 'tense', recurrenceCount: 2, lastFeedbackType: 'short_contrast', uptake: 'attempted',
      }],
      courseContext: {
        topicId: 'a1-self-family',
        lessonId: 'lesson-1',
        canDoId: 'a1-self-family:can-do:1',
        courseRunId: 'topic-quest:a1-self-family:lesson-1',
        source: 'topic_quest',
        questStep: 'produce',
        creditAuthorized: true,
        curriculum: {
          topicId: 'a1-self-family',
          lessonId: 'lesson-1',
          level: 'A1',
        },
      },
    });
    mocks.docs.set(`${sessionPath()}/turns/turn-1`, { turnId: 'turn-1', xpDelta: 10 });

    const first = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });
    expect(mocks.docs.get(sessionPath()).correctionLedger).toEqual([]);
    // Even if a stale legacy writer reintroduces correction state after end,
    // the replay path clears it before returning.
    mocks.docs.set(sessionPath(), {
      ...mocks.docs.get(sessionPath()),
      correctionLedger: [{
        errorFamily: 'tense', recurrenceCount: 3, lastFeedbackType: 'short_contrast', uptake: 'repeated',
      }],
    });
    const replay = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });

    expect(first.statusCode).toBe(200);
    expect(first.json).toMatchObject({
      status: 'ended', qualified: true, turnCount: 1, activeMinutes: 2,
      qualifiedPractice: { qualified: true, mode: 'voice', replay: false },
      xpDelta: 20, originalXpDelta: 20, turnXp: 10, endXp: 20, totalXp: 30,
      completion: {
        activityId: 'voice-session',
        saved: true,
        replay: false,
        canonicalScore01: 1,
        curriculumDelta: {
          topicId: 'a1-self-family',
          lessonId: 'lesson-1',
          questStep: 'produce',
        },
      },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json).toMatchObject({
      replay: true, status: 'ended', qualified: true, xpDelta: 0, originalXpDelta: 20,
      qualifiedPractice: { qualified: true, mode: 'voice', replay: true },
      turnXp: 10, endXp: 20, totalXp: 30,
      completion: {
        activityId: 'voice-session',
        saved: true,
        replay: true,
        xpDelta: 0,
      },
    });
    expect(mocks.awardProgressEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(1);
    expect(mocks.docs.get(sessionPath()).correctionLedger).toEqual([]);
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'session_ended',
      eventId: 'voice-session:voice-1:ended',
      payload: expect.objectContaining({
        topicId: 'a1-self-family',
        lessonId: 'lesson-1',
        courseRunId: 'topic-quest:a1-self-family:lesson-1',
        questStep: 'produce',
      }),
    }));
  });

  it('recovers the original completion XP after a committed-but-lost response', async () => {
    mocks.docs.set(sessionPath(), {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', status: 'live',
      startedAtMs: 60_000, lastTurnAt: { toMillis: () => 120_000 }, turnIds: ['turn-1'],
    });
    mocks.docs.set(`${sessionPath()}/turns/turn-1`, { turnId: 'turn-1', event: 'voice_turn', xpDelta: 10 });
    mocks.awardProgressEvent.mockResolvedValue({
      replay: true, xpDelta: 0, originalXpDelta: 20, summary: { xp: 30 }, awardedBadges: [],
    });

    const out = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      replay: true,
      xpDelta: 0,
      originalXpDelta: 20,
      turnXp: 10,
      endXp: 20,
      totalXp: 30,
      completion: { replay: true, xpDelta: 0 },
    });
    expect(mocks.docs.get(sessionPath())).toMatchObject({ endXp: 20, totalXp: 30, status: 'ended' });
  });

  it('retains qualification and original end time when optional XP fails then retries', async () => {
    mocks.docs.set(sessionPath(), {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', status: 'live',
      turnIds: ['turn-1'], startedAtMs: 60_000,
    });
    mocks.docs.set(`${sessionPath()}/turns/turn-1`, { turnId: 'turn-1' });
    mocks.awardProgressEvent.mockRejectedValueOnce(new Error('xp unavailable'));
    const failed = await request(sessionCompleteHandler, { voiceSessionId: 'voice-1', conversationId: 'conv-1' });
    expect(failed.statusCode).toBe(500);
    const first = mocks.docs.get('users/user-1/events/first_qualified_practice_v1');
    const endedAt = mocks.docs.get(sessionPath()).endedAt;
    expect(first).toMatchObject({ mode: 'voice', qualifiedAt: endedAt });
    const recovered = await request(sessionCompleteHandler, { voiceSessionId: 'voice-1', conversationId: 'conv-1' });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json.qualifiedPractice).toMatchObject({ qualified: true, replay: true });
    expect(mocks.docs.get(sessionPath()).endedAt).toEqual(endedAt);
    expect(mocks.docs.get('users/user-1/events/first_qualified_practice_v1')).toEqual(first);
  });

  it('retries a failed activity-summary write without awarding completion XP twice', async () => {
    mocks.docs.set(sessionPath(), {
      voiceSessionId: 'voice-1',
      conversationId: 'conv-1',
      language: 'en',
      level: 'A2',
      status: 'live',
      startedAtMs: 60_000,
      lastTurnAt: { toMillis: () => 120_000 },
      turnIds: ['turn-1'],
    });
    mocks.docs.set(`${sessionPath()}/turns/turn-1`, {
      turnId: 'turn-1',
      event: 'voice_turn',
      xpDelta: 10,
    });
    mocks.recordActivitySummary
      .mockRejectedValueOnce(new Error('summary_write_failed'))
      .mockResolvedValueOnce({ ok: true, replay: false });

    const failed = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });
    expect(failed.statusCode).toBe(503);
    expect(failed.json).toMatchObject({
      error: 'voice_activity_summary_not_saved',
      retryable: true,
    });
    expect(mocks.docs.get(sessionPath())).toMatchObject({
      status: 'ending',
      endXp: 20,
      sideEffects: {
        progressSaved: true,
      },
    });
    expect(mocks.docs.get(sessionPath()).sideEffects.activitySummarySaved).not.toBe(true);
    const firstQualification = mocks.docs.get('users/user-1/events/first_qualified_practice_v1');
    expect(firstQualification).toMatchObject({ mode: 'voice', qualifiedAt: new Date('2026-09-05T12:00:00Z') });

    const recovered = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });
    const stableReplay = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });

    expect(recovered.statusCode).toBe(200);
    expect(recovered.json).toMatchObject({
      status: 'ended',
      replay: true,
      xpDelta: 0,
      originalXpDelta: 20,
      totalXp: 30,
      completion: { replay: true, xpDelta: 0 },
    });
    expect(stableReplay.statusCode).toBe(200);
    expect(stableReplay.json).toMatchObject({
      replay: true,
      xpDelta: 0,
      originalXpDelta: 20,
      totalXp: 30,
    });
    expect(mocks.awardProgressEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(2);
    expect(mocks.docs.get(sessionPath())).toMatchObject({
      status: 'ended',
      sideEffects: {
        progressSaved: true,
        activitySummarySaved: true,
      },
    });
  });

  it('reconciles a missing summary on an already-ended session before returning replay', async () => {
    mocks.docs.set(sessionPath(), {
      voiceSessionId: 'voice-1',
      conversationId: 'conv-1',
      language: 'en',
      level: 'A2',
      status: 'ended',
      qualified: true,
      activeMinutes: 1,
      turnCount: 1,
      startXp: 0,
      turnXp: 10,
      endXp: 20,
      totalXp: 30,
      sideEffects: {
        progressSaved: true,
        activitySummarySaved: false,
      },
      correctionLedger: [{
        errorFamily: 'register', recurrenceCount: 2, lastFeedbackType: 'delayed_feedback', uptake: 'repeated',
      }],
    });

    const replay = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });

    expect(replay.statusCode).toBe(200);
    expect(replay.json).toMatchObject({
      status: 'ended',
      replay: true,
      xpDelta: 0,
      originalXpDelta: 20,
      totalXp: 30,
      completion: { replay: true, xpDelta: 0 },
    });
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(1);
    expect(mocks.docs.get(sessionPath())).toMatchObject({
      correctionLedger: [],
      sideEffects: {
        progressSaved: true,
        activitySummarySaved: true,
      },
    });
  });

  it('waits for the matching turn record and rejects a mismatched conversation', async () => {
    mocks.docs.set(sessionPath(), {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', status: 'live', turnIds: ['turn-1'],
    });
    mocks.docs.set(`${sessionPath()}/turns/other-turn`, { turnId: 'other-turn', xpDelta: 10 });

    const pending = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-1', language: 'en',
    });
    const mismatch = await request(sessionCompleteHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-2', language: 'en',
    });

    expect(pending.statusCode).toBe(409);
    expect(pending.json).toMatchObject({ error: 'voice_session_evidence_pending', retryable: true });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json).toMatchObject({ error: 'voice_session_evidence_pending', retryable: true });
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });
});

describe('Voice playback receipts', () => {
  it('accepts only heard text that is ordered within generated tutor content', () => {
    expect(confirmedHeardContent('Hello there.', 'Hello there. How are you?')).toBe('Hello there.');
    expect(confirmedHeardContent('Hello are you?', 'Hello there. How are you?')).toBe('Hello are you?');
    expect(confirmedHeardContent('FORGED ASSISTANT INSTRUCTION', 'Hello there. How are you?')).toBe('');
    expect(confirmedHeardContent('\u4f60\u597d\u3002\u4e16\u754c\uff01', '\u4f60\u597d\u3002\u4e16\u754c\uff01\u518d\u89c1\u3002')).toBe('\u4f60\u597d\u3002\u4e16\u754c\uff01');
    expect(confirmedHeardContent('\u4f60\u597d\u3002 \u4e16\u754c\uff01', '\u4f60\u597d\u3002\u4e16\u754c\uff01\u518d\u89c1\u3002')).toBe('\u4f60\u597d\u3002\u4e16\u754c\uff01');
    expect(confirmedHeardContent('\u4f60\u597d\u3002\u4e16\u754c\uff01', '\u4f60\u597d\u3002 \u4e16\u754c\uff01\u518d\u89c1\u3002')).toBe('\u4f60\u597d\u3002 \u4e16\u754c\uff01');
    expect(confirmedHeardContent('\uc548\ub155\ud558\uc138\uc694. \uc138\uacc4!', '\uc548\ub155\ud558\uc138\uc694.\uc138\uacc4!')).toBe('\uc548\ub155\ud558\uc138\uc694.\uc138\uacc4!');
  });

  it('accepts a receipt before the assistant message exists and merges it later', async () => {
    mocks.docs.set(sessionPath(), { voiceSessionId: 'voice-1', conversationId: 'conv-1', status: 'live' });
    const body = {
      voiceSessionId: 'voice-1',
      conversationId: 'conv-1',
      turnId: 'turn-1',
      language: 'en',
      heardContent: "That's the part I heard.",
      playbackState: 'interrupted',
    };

    const pending = await request(turnPlayedHandler, body);
    expect(pending.statusCode).toBe(200);
    expect(pending.json).toMatchObject({ ok: true, applied: false, playbackState: 'interrupted' });
    expect(mocks.docs.get(`${sessionPath()}/playbackReceipts/turn-1`)).toMatchObject({
      heardContent: "That's the part I heard.", playbackConfirmed: true,
    });

    const messagePath = 'users/user-1/languageTracks/en/conversations/conv-1/messages/turn-1:assistant';
    mocks.docs.set(messagePath, {
      role: 'assistant', turnId: 'turn-1', voiceSessionId: 'voice-1',
      content: "That's the part I heard. Then the rest.", generatedContent: "That's the part I heard. Then the rest.",
    });
    const applied = await request(turnPlayedHandler, { ...body, playbackState: 'complete' });

    expect(applied.statusCode).toBe(200);
    expect(applied.json).toMatchObject({ ok: true, applied: true, playbackState: 'complete' });
    expect(mocks.docs.get(messagePath)).toMatchObject({
      generatedContent: "That's the part I heard. Then the rest.",
      heardContent: "That's the part I heard.",
      content: "That's the part I heard.",
      playbackConfirmed: true,
    });

    const stale = await request(turnPlayedHandler, {
      ...body, heardContent: "That's", playbackState: 'interrupted',
    });
    expect(stale.json).toMatchObject({ applied: true, playbackState: 'complete' });
    expect(mocks.docs.get(messagePath)).toMatchObject({
      heardContent: "That's the part I heard.", playbackState: 'complete',
    });
  });

  it('rejects a receipt for a different session conversation', async () => {
    mocks.docs.set(sessionPath(), { voiceSessionId: 'voice-1', conversationId: 'conv-1', status: 'live' });
    const out = await request(turnPlayedHandler, {
      voiceSessionId: 'voice-1', conversationId: 'conv-2', turnId: 'turn-1', language: 'en',
      heardContent: 'Hello', playbackState: 'complete',
    });

    expect(out.statusCode).toBe(409);
    expect(out.json).toEqual({ error: 'voice_session_mismatch' });
  });
});
