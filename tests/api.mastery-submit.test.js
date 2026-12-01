import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';
import { topicsForLevel } from '../lib/curriculum.js';

const mocks = vi.hoisted(() => ({
  attempt: null,
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  consume: vi.fn(async () => {}),
  consumeIPSafe: vi.fn(async () => {}),
  planJSON: vi.fn(),
  awardProgressEvent: vi.fn(),
  recordCorrectness: vi.fn(async () => {}),
  streamTTS: vi.fn(),
  authorizeTopicMasteryContext: vi.fn(async () => ({ authorized: true })),
  promoteCompletedLevel: vi.fn(async ({ fromLevel }) => ({
    status: 'promoted',
    promoted: true,
    terminal: false,
    replay: false,
    fromLevel,
    toLevel: 'A2',
  })),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
  corsHeaders: () => ({}),
  jsonResponse: (res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  },
  handleError: (error, _req, res) => {
    res.statusCode = error?.status || 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: () => ({
    doc: (path) => ({
      path,
      get: vi.fn(async () => ({
        exists: Boolean(mocks.attempt),
        data: () => mocks.attempt || {},
      })),
    }),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async () => ({
        exists: Boolean(mocks.attempt),
        data: () => mocks.attempt || {},
      })),
      set: vi.fn((_ref, data) => {
        mocks.attempt = { ...(mocks.attempt || {}), ...data };
      }),
    })),
  }),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async () => ({
    targetLanguage: 'en', nativeLanguage: 'es', level: 'A1', profile: { displayName: 'Learner' },
  })),
  trackSubdocPath: (uid, language, collection, id) => `users/${uid}/languageTracks/${language}/${collection}/${id}`,
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
  TTS_CHARS_DAILY_LIMIT: 100000,
}));
vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: mocks.consumeIPSafe }));
vi.mock('../lib/providers.js', () => ({ planJSON: mocks.planJSON }));
vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: mocks.awardProgressEvent,
  resolveTzOffset: vi.fn(async () => 0),
}));
vi.mock('../lib/correctness.js', () => ({ recordCorrectness: mocks.recordCorrectness }));
vi.mock('../lib/logger.js', () => ({ logError: vi.fn(), logWarn: vi.fn() }));
vi.mock('../lib/mastery-authorization.js', () => ({
  authorizeTopicMasteryContext: mocks.authorizeTopicMasteryContext,
}));
vi.mock('../lib/level-promotion.js', () => ({
  promoteCompletedLevel: mocks.promoteCompletedLevel,
}));
vi.mock('../lib/elevenlabs.js', () => ({
  streamTTS: mocks.streamTTS,
  MissingVoiceIdError: class MissingVoiceIdError extends Error {},
}));

const { default: handler, __masterySubmitTest } = await import('../api/mastery/submit.js');
const { default: masteryAudioHandler } = await import('../api/mastery/audio.js');

const privateItems = [
  { id: 'one', responseType: 'listen_choice', evidenceRole: 'receptive', skill: 'listening', answer: 'Hello', acceptedAnswers: ['Hello'], rubric: '' },
  { id: 'two', responseType: 'typed_recall', evidenceRole: 'retrieval', skill: 'writing', answer: 'My name is Ana', acceptedAnswers: ['My name is Ana'], rubric: '' },
  { id: 'three', responseType: 'productive', evidenceRole: 'productive', skill: 'speaking', answer: 'I am Ana', acceptedAnswers: ['I am Ana'], rubric: 'Introduces self clearly.' },
  { id: 'four', responseType: 'productive', evidenceRole: 'transfer', skill: 'speaking', answer: 'This is Luis', acceptedAnswers: ['This is Luis'], rubric: 'Introduces another person.' },
];
const levelTopicIds = topicsForLevel('A1').map((topic) => topic.topicId);
const levelPrivateItems = [
  ...privateItems.map((item, index) => ({ ...item, topicId: levelTopicIds[index] })),
  {
    ...privateItems[1],
    id: 'five',
    topicId: levelTopicIds[4],
    skill: 'reading',
  },
  {
    ...privateItems[0],
    id: 'six',
    topicId: levelTopicIds[5],
    skill: 'vocab',
  },
];

function openAttempt(overrides = {}) {
  return {
    attemptId: 'attempt_1234567890', uid: 'user-1', language: 'en', nativeLanguage: 'es', level: 'A1',
    topicId: 'a1-self-family', curriculum: { topicId: 'a1-self-family', skillTargets: ['speaking', 'listening'] },
    items: privateItems, status: 'open', expiresAt: new Date(Date.now() + 60000), ...overrides,
  };
}

function submissionBody() {
  return {
    attemptId: 'attempt_1234567890', language: 'en', responses: [
      { itemId: 'one', value: 'Hello' },
      { itemId: 'two', value: 'My name is Ana' },
      { itemId: 'three', value: 'I am Ana', inputMode: 'speech' },
      { itemId: 'four', value: 'This is my friend Luis' },
    ],
  };
}

function levelSubmissionBody() {
  return {
    attemptId: 'attempt_1234567890',
    language: 'en',
    scope: 'level',
    responses: [
      { itemId: 'one', value: 'Hello' },
      { itemId: 'two', value: 'My name is Ana' },
      { itemId: 'three', value: 'I am Ana', inputMode: 'speech' },
      { itemId: 'four', value: 'This is my friend Luis' },
      { itemId: 'five', value: 'My name is Ana' },
      { itemId: 'six', value: 'Hello' },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.attempt = openAttempt();
  mocks.planJSON.mockResolvedValue({ plan: { results: [
    { itemId: 'three', score: 80, skill: 'speaking', feedbackCode: 'mastery.feedback.secure', weakItems: [] },
    { itemId: 'four', score: 60, skill: 'speaking', feedbackCode: 'mastery.feedback.developing', weakItems: ['introductions'] },
  ] } });
  mocks.awardProgressEvent.mockImplementation(async ({ masteryAttempt, levelCheckpoint }) => {
    mocks.attempt = {
      ...mocks.attempt,
      status: 'submitted',
      result: masteryAttempt?.result || levelCheckpoint?.attemptResult || levelCheckpoint?.result,
    };
    return { replay: false, summary: { xp: 55 } };
  });
  mocks.authorizeTopicMasteryContext.mockResolvedValue({ authorized: true });
  mocks.promoteCompletedLevel.mockResolvedValue({
    status: 'promoted',
    promoted: true,
    terminal: false,
    replay: false,
    fromLevel: 'A1',
    toLevel: 'A2',
  });
  mocks.streamTTS.mockResolvedValue({
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('secure-audio'));
        controller.close();
      },
    }),
  });
});

describe('/api/mastery/submit', () => {
  it('grades objective evidence from private answers only', () => {
    expect(__masterySubmitTest.gradeObjective(privateItems[0], { value: 'Hello' }, 'en').score).toBe(1);
    expect(__masterySubmitTest.gradeObjective(privateItems[0], { value: 'Goodbye' }, 'en').score).toBe(0);
    expect(__masterySubmitTest.levelRepairAction('grammar', 'A1')).toMatchObject({
      scope: 'level',
      level: 'A1',
      skill: 'grammar',
    });
    expect(__masterySubmitTest.levelRepairAction('grammar', 'A1').href)
      .toContain('activity=grammar-repair');
  });

  it('rejects expired and wrong-owner attempts before grading', async () => {
    mocks.attempt = openAttempt({ expiresAt: new Date(Date.now() - 1) });
    const expired = await invoke(handler, { method: 'POST', headers: { authorization: 'Bearer x' }, body: submissionBody() });
    expect(expired.statusCode).toBe(410);
    mocks.attempt = openAttempt({ uid: 'other-user' });
    const owner = await invoke(handler, { method: 'POST', headers: { authorization: 'Bearer x' }, body: submissionBody() });
    expect(owner.statusCode).toBe(403);
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('leaves the attempt retryable when productive grading fails', async () => {
    mocks.planJSON.mockRejectedValue(new Error('provider_down'));
    const out = await invoke(handler, { method: 'POST', headers: { authorization: 'Bearer x' }, body: submissionBody() });
    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'mastery_grading_unavailable', retryable: true });
    expect(mocks.attempt.status).toBe('open');
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('rechecks active course authorization before grading a topic checkpoint', async () => {
    mocks.authorizeTopicMasteryContext.mockResolvedValue({
      authorized: false,
      error: 'topic_locked',
    });
    const out = await invoke(handler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: submissionBody(),
    });

    expect(out.statusCode).toBe(409);
    expect(out.json).toEqual({ error: 'mastery_attempt_no_longer_authorized' });
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('requires server-recorded playback evidence for new listening checkpoint items', async () => {
    mocks.attempt = openAttempt({
      contractVersion: 2,
      requiredEvidence: { audioItemIds: ['one'] },
      evidence: { audioItems: {} },
    });
    const missing = await invoke(handler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: submissionBody(),
    });
    expect(missing.statusCode).toBe(409);
    expect(missing.json).toEqual({ error: 'mastery_listening_evidence_required' });
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();

    mocks.attempt = openAttempt({
      contractVersion: 2,
      requiredEvidence: { audioItemIds: ['one'] },
      evidence: { audioItems: { one: Date.now() } },
    });
    const recorded = await invoke(handler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: submissionBody(),
    });
    expect(recorded.statusCode).toBe(200);
  });

  it('derives skill scores and commits through the atomic mastery boundary', async () => {
    const out = await invoke(handler, { method: 'POST', headers: { authorization: 'Bearer x' }, body: submissionBody() });
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ score: 0.85, passed: true, replay: false, skillScores: { listening: 1, writing: 1, speaking: 0.7 } });
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'mastery_check_completed', eventId: 'mastery:attempt_1234567890',
      masteryAttempt: expect.objectContaining({ result: expect.objectContaining({ score: 0.85 }) }),
    }));
  });

  it('returns the stored result on replay without grading or consuming provider budget', async () => {
    mocks.attempt = openAttempt({ status: 'submitted', result: { attemptId: 'attempt_1234567890', score: 0.9, passed: true } });
    const out = await invoke(handler, { method: 'POST', headers: { authorization: 'Bearer x' }, body: submissionBody() });
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      attemptId: 'attempt_1234567890',
      score: 0.9,
      passed: true,
      replay: true,
      completion: {
        activityId: 'mastery-check',
        saved: true,
        canonicalScore01: 0.9,
      },
    });
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('persists a passed level checkpoint without awarding any topic mastery mission', async () => {
    mocks.attempt = openAttempt({
      scope: 'level',
      topicId: null,
      topicIds: levelTopicIds,
      curriculum: {
        checkpointScope: 'level',
        level: 'A1',
        title: 'A1 band checkpoint',
        canDo: ['Demonstrate the full A1 band.'],
      },
      items: levelPrivateItems,
    });
    const out = await invoke(handler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: levelSubmissionBody(),
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      scope: 'level',
      level: 'A1',
      topicId: null,
      topicIds: levelTopicIds,
      score: 0.9,
      passed: true,
      repair: null,
      replay: false,
      completion: {
        activityId: 'mastery-check',
        saved: true,
        canonicalScore01: 0.9,
        curriculumDelta: null,
      },
      promotion: {
        status: 'promoted',
        fromLevel: 'A1',
        toLevel: 'A2',
      },
      nextAction: {
        type: 'level_started',
        level: 'A2',
        href: '#learn',
      },
    });
    expect(mocks.promoteCompletedLevel).toHaveBeenCalledWith({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'A1',
    });
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'level_checkpoint_completed',
      eventId: 'level-checkpoint:en:attempt_1234567890',
      payload: expect.objectContaining({
        scope: 'level',
        level: 'A1',
        topicIds: levelTopicIds,
        evidenceVersion: 1,
      }),
      levelCheckpoint: expect.objectContaining({
        ref: expect.objectContaining({
          path: 'users/user-1/languageTracks/en/levelCheckpoints/A1',
        }),
        attemptRef: expect.objectContaining({
          path: 'users/user-1/languageTracks/en/masteryAttempts/attempt_1234567890',
        }),
      }),
    }));
    const call = mocks.awardProgressEvent.mock.calls.at(-1)[0];
    expect(call).not.toHaveProperty('masteryAttempt');
    expect(call.payload).not.toHaveProperty('topicId');
    expect(call.payload).not.toHaveProperty('curriculum');
  });

  it('replays a submitted level checkpoint without grading or awarding twice', async () => {
    mocks.attempt = openAttempt({
      scope: 'level',
      topicId: null,
      topicIds: levelTopicIds,
      items: levelPrivateItems,
      status: 'submitted',
      result: {
        attemptId: 'attempt_1234567890',
        scope: 'level',
        level: 'A1',
        topicId: null,
        topicIds: levelTopicIds,
        score: 0.82,
        passed: true,
      },
    });
    const out = await invoke(handler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: levelSubmissionBody(),
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      scope: 'level',
      level: 'A1',
      score: 0.82,
      passed: true,
      replay: true,
      promotion: {
        status: 'promoted',
        toLevel: 'A2',
      },
    });
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.promoteCompletedLevel).toHaveBeenCalledTimes(1);
  });

  it('returns an explicit terminal action after a passed C2 checkpoint', async () => {
    mocks.attempt = openAttempt({
      scope: 'level',
      level: 'C2',
      topicId: null,
      topicIds: topicsForLevel('C2').map((topic) => topic.topicId),
      items: levelPrivateItems.map((item, index) => ({
        ...item,
        topicId: topicsForLevel('C2')[index].topicId,
      })),
      status: 'submitted',
      result: {
        attemptId: 'attempt_1234567890',
        scope: 'level',
        level: 'C2',
        score: 0.9,
        passed: true,
      },
    });
    mocks.promoteCompletedLevel.mockResolvedValue({
      status: 'terminal',
      promoted: false,
      terminal: true,
      replay: false,
      fromLevel: 'C2',
      toLevel: null,
    });
    const out = await invoke(handler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: levelSubmissionBody(),
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      promotion: { status: 'terminal', terminal: true, fromLevel: 'C2' },
      nextAction: {
        type: 'course_complete',
        level: 'C2',
        href: '#you?tab=progress',
      },
    });
  });
});

describe('/api/mastery/audio', () => {
  it('separates server-issued private audio from natural playback completion', async () => {
    mocks.attempt = openAttempt({
      contractVersion: 2,
      requiredEvidence: { audioItemIds: ['one'] },
      evidence: { audioItems: {} },
    });
    const out = await invoke(masteryAudioHandler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: {
        attemptId: 'attempt_1234567890',
        itemId: 'one',
        language: 'en',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.headers['Content-Type']).toBe('audio/mpeg');
    expect(out.json).toBeNull();
    expect(out.body).not.toContain('Hello');
    expect(mocks.streamTTS).toHaveBeenCalledWith({
      text: 'Hello',
      language: 'en',
      latencyMode: 'low',
    });
    expect(mocks.attempt.evidence.audioIssuedItems.one).toEqual(expect.any(Number));
    expect(mocks.attempt.evidence.audioItems.one).toBeUndefined();

    const completed = await invoke(masteryAudioHandler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: {
        action: 'complete_playback',
        attemptId: 'attempt_1234567890',
        itemId: 'one',
        language: 'en',
      },
    });
    expect(completed).toMatchObject({ statusCode: 200, json: { ok: true, saved: true } });
    expect(mocks.attempt.evidence.audioItems.one).toEqual(expect.any(Number));
  });

  it('refuses non-listening items from a valid mastery attempt', async () => {
    mocks.attempt = openAttempt();
    const out = await invoke(masteryAudioHandler, {
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: {
        attemptId: 'attempt_1234567890',
        itemId: 'two',
        language: 'en',
      },
    });
    expect(out.statusCode).toBe(404);
    expect(mocks.streamTTS).not.toHaveBeenCalled();
  });
});
