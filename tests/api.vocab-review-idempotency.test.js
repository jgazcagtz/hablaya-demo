import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  writes: [],
  awardProgressEvent: vi.fn(async ({ eventId }) => ({ xpDelta: 2, eventId })),
  recordActivitySummary: vi.fn(async () => ({ replay: false })),
  resolveActivityCourseContext: vi.fn(async () => ({
    topicId: null,
    lessonId: null,
    canDoId: null,
    courseRunId: '',
    source: 'vocab',
    questStep: '',
    creditAuthorized: false,
    curriculum: null,
  })),
}));

function snapshot(path) {
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function setDocument(path, data, options = {}) {
  mocks.writes.push({ path, data, options });
  mocks.docs.set(path, options.merge
    ? { ...(mocks.docs.get(path) || {}), ...data }
    : { ...data });
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
  },
  Timestamp: {
    now: () => ({ toMillis: () => Date.now() }),
    fromMillis: (value) => ({ toMillis: () => value }),
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => snapshot(path)),
      set: vi.fn(async (data, options) => setDocument(path, data, options)),
    })),
    runTransaction: vi.fn(async (fn) => {
      const pending = [];
      const result = await fn({
        get: vi.fn(async (ref) => snapshot(ref.path)),
        set: vi.fn((ref, data, options) => pending.push({ path: ref.path, data, options })),
      });
      pending.forEach(({ path, data, options }) => setDocument(path, data, options));
      return result;
    }),
    collection: vi.fn((path) => {
      const query = {
        where: vi.fn(() => query),
        limit: vi.fn(() => query),
        get: vi.fn(async () => {
          const prefix = `${path}/`;
          return {
            docs: [...mocks.docs.entries()]
              .filter(([docPath]) => docPath.startsWith(prefix)
                && !docPath.slice(prefix.length).includes('/'))
              .map(([docPath, data]) => ({
                id: docPath.slice(prefix.length),
                data: () => data,
              })),
          };
        }),
      };
      return query;
    }),
  })),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  corsHeaders: vi.fn(() => ({})),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((error, _req, res) => {
    res.statusCode = error?.status || 500;
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, incoming = {}) => ({
    targetLanguage: incoming.targetLanguage || 'en',
    nativeLanguage: 'es',
    level: 'A1',
    profile: { displayName: 'Learner' },
  })),
  trackCollectionPath: (uid, language, collection) =>
    `users/${uid}/languageTracks/${language}/${collection}`,
  trackSubdocPath: (uid, language, collection, id) =>
    `users/${uid}/languageTracks/${language}/${collection}/${id}`,
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: mocks.awardProgressEvent,
  resolveTzOffset: vi.fn(async () => 0),
}));

vi.mock('../lib/vocab-cards.js', () => ({
  saveVocabCard: vi.fn(),
}));

vi.mock('../lib/activity-summary.js', () => ({
  recordActivitySummary: mocks.recordActivitySummary,
}));

vi.mock('../lib/course-context.js', () => ({
  resolveActivityCourseContext: mocks.resolveActivityCourseContext,
}));

const handler = (await import('../api/vocab.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.recordActivitySummary.mockResolvedValue({ replay: false });
  mocks.resolveActivityCourseContext.mockResolvedValue({
    topicId: null,
    lessonId: null,
    canDoId: null,
    courseRunId: '',
    source: 'vocab',
    questStep: '',
    creditAuthorized: false,
    curriculum: null,
  });
  mocks.docs.clear();
  mocks.writes = [];
  mocks.docs.set('users/user-1/languageTracks/en/vocab/en_hello', {
    key: 'en_hello',
    lemma: 'hello',
    language: 'en',
    archived: false,
    srsLevel: 0,
    ef: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0,
  });
});

async function review(requestId, grade = 5) {
  return invoke(handler, {
    method: 'POST',
    url: '/api/vocab?action=review',
    headers: { authorization: 'Bearer test' },
    body: {
      key: 'en_hello',
      language: 'en',
      requestId,
      grade,
      mode: 'card',
    },
  });
}

describe('Vocabulary review idempotency', () => {
  it('allows an exact replay but blocks unique-ID farming until the card is due again', async () => {
    const firstA = await review('review-A');
    const firstB = await review('review-B');
    const delayedA = await review('review-A');

    expect(firstA.statusCode).toBe(200);
    expect(firstA.json).toMatchObject({ ok: true, replay: false, sched: { interval: 1 } });
    expect(firstB.statusCode).toBe(409);
    expect(firstB.json.error).toBe('vocab_review_not_due');
    expect(delayedA.json).toMatchObject({ ok: true, replay: true, sched: { interval: 1 } });

    const storedCard = mocks.docs.get('users/user-1/languageTracks/en/vocab/en_hello');
    expect(storedCard).toMatchObject({
      interval: 1,
      reps: 1,
      lastReviewRequestId: 'review-A',
    });
    const durableMarkers = [...mocks.docs.keys()]
      .filter((path) => path.includes('/vocabReviewEvents/'));
    expect(durableMarkers).toHaveLength(1);
    expect(mocks.awardProgressEvent).toHaveBeenCalledTimes(2);
    expect(mocks.awardProgressEvent.mock.calls.map(([call]) => call.eventId)).toEqual([
      'vocab-review:en:review-A',
      'vocab-review:en:review-A',
    ]);
  });

  it('rejects non-finite, fractional, and out-of-range self-reported grades', async () => {
    for (const grade of [Number.NaN, 2.5, -1, 6]) {
      const out = await review(`invalid-${String(grade)}`, grade);
      expect(out.statusCode).toBe(400);
      expect(out.json.error).toBe('invalid_review');
    }
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('returns a retryable failure until the durable activity summary reconciles', async () => {
    mocks.recordActivitySummary
      .mockRejectedValueOnce(new Error('summary unavailable'))
      .mockResolvedValueOnce({ replay: true });

    const failed = await review('review-summary-retry');
    const retried = await review('review-summary-retry');

    expect(failed.statusCode).toBe(503);
    expect(failed.json.error).toBe('activity_persistence_incomplete');
    expect(retried.statusCode).toBe(200);
    expect(retried.json).toMatchObject({ ok: true, replay: true });
    expect(mocks.docs.get('users/user-1/languageTracks/en/vocab/en_hello')).toMatchObject({
      reps: 1,
      interval: 1,
    });
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(2);
  });

  it('rejects a reused review request ID when its grade changes', async () => {
    const first = await review('review-payload-bound', 5);
    const conflict = await review('review-payload-bound', 2);

    expect(first.statusCode).toBe(200);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json.error).toBe('vocab_review_request_conflict');
    expect(mocks.docs.get('users/user-1/languageTracks/en/vocab/en_hello')).toMatchObject({ reps: 1 });
  });

  it('stores authoritative course context in the durable receipt before summary side effects', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/vocab/en_hello', {
      ...mocks.docs.get('users/user-1/languageTracks/en/vocab/en_hello'),
      topicId: 'a1-self-family',
      sourceLessonId: 'lesson-1',
      canDoId: 'can-do-1',
    });
    const courseContext = {
      topicId: 'a1-self-family',
      lessonId: 'lesson-1',
      canDoId: 'can-do-1',
      courseRunId: 'course-run-1',
      source: 'topic_quest',
      questStep: 'review',
      creditAuthorized: true,
      curriculum: { topicId: 'a1-self-family', lessonId: 'lesson-1' },
    };
    mocks.resolveActivityCourseContext.mockResolvedValue(courseContext);
    mocks.recordActivitySummary
      .mockRejectedValueOnce(new Error('summary unavailable'))
      .mockResolvedValueOnce({ replay: true });

    const failed = await review('review-course-recovery', 5);
    const event = [...mocks.docs.values()].find((value) => value.requestId === 'review-course-recovery');
    const retried = await review('review-course-recovery', 5);

    expect(failed.statusCode).toBe(503);
    expect(event.courseContext).toEqual(courseContext);
    expect(retried.statusCode).toBe(200);
    expect(mocks.awardProgressEvent).toHaveBeenLastCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ topicId: 'a1-self-family', courseRunId: 'course-run-1' }),
    }));
  });

  it('only surfaces saved Word Lab translations authored for the active native language', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/vocab/en_stale', {
      lemma: 'stale',
      language: 'en',
      nativeLanguage: 'en',
      nativeTranslation: 'wrong native language',
      exampleSentence: 'This stale translation must stay hidden.',
      archived: false,
    });
    mocks.docs.set('users/user-1/languageTracks/en/vocab/en_fresh', {
      lemma: 'fresh',
      language: 'en',
      nativeLanguage: 'es',
      nativeTranslation: 'fresco',
      exampleSentence: 'The bread is fresh.',
      archived: false,
    });

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=word_lab',
      headers: { authorization: 'Bearer test' },
      body: { language: 'en', nativeLanguage: 'es', level: 'A1', count: 8 },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.items).toEqual([
      expect.objectContaining({ answer: 'fresh', prompt: 'fresco', nativeTranslation: 'fresco' }),
    ]);
    expect(out.json.items.some((item) => item.answer === 'stale')).toBe(false);
    expect(out.json.items.some((item) => item.answer === 'hello')).toBe(false);

    mocks.docs.delete('users/user-1/languageTracks/en/vocab/en_fresh');
    const fallback = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=word_lab',
      headers: { authorization: 'Bearer test' },
      body: { language: 'en', nativeLanguage: 'es', level: 'A1', count: 1 },
    });
    expect(fallback.statusCode).toBe(200);
    expect(fallback.json.items).toEqual([
      expect.objectContaining({ answer: 'apple', prompt: 'manzana', nativeTranslation: 'manzana' }),
    ]);
    expect(fallback.json.items.some((item) => item.answer === 'stale')).toBe(false);
  });

  it('starts a private Listen challenge and requires its server audio receipt', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/vocab/en_world', {
      lemma: 'world',
      language: 'en',
      archived: false,
    });
    const start = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=listen_start',
      headers: { authorization: 'Bearer test' },
      body: {
        key: 'en_hello',
        language: 'en',
        source: 'topic_quest',
        questStep: 'review',
        courseRunId: 'topic-quest:a1-self-family:lesson-1',
      },
    });

    expect(start.statusCode).toBe(200);
    expect(start.json).toMatchObject({
      attemptId: expect.any(String),
      challenge: {
        itemId: 'listen-card',
        options: expect.arrayContaining(['hello', 'world']),
      },
    });
    expect(start.json.challenge).not.toHaveProperty('answer');
    expect(start.json.challenge).not.toHaveProperty('audioText');
    const attemptPath = `users/user-1/languageTracks/en/activityAttempts/${start.json.attemptId}`;
    expect(mocks.docs.get(attemptPath)).toMatchObject({
      type: 'vocab',
      mode: 'listen',
      sourceId: 'en_hello',
      items: [expect.objectContaining({ answer: 'hello', audioText: 'hello' })],
    });

    const body = {
      key: 'en_hello',
      language: 'en',
      requestId: 'listen-review-1',
      grade: 5,
      mode: 'listen',
      attemptId: start.json.attemptId,
      response: 'world',
      source: 'topic_quest',
      questStep: 'review',
      courseRunId: 'topic-quest:a1-self-family:lesson-1',
    };
    const missingEvidence = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=review',
      headers: { authorization: 'Bearer test' },
      body,
    });
    expect(missingEvidence.statusCode).toBe(409);
    expect(missingEvidence.json.error).toBe('vocab_listening_evidence_required');

    const attempt = mocks.docs.get(attemptPath);
    mocks.docs.set(attemptPath, {
      ...attempt,
      evidence: { audioItems: { 'listen-card': Date.now() } },
    });
    const reviewed = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=review',
      headers: { authorization: 'Bearer test' },
      body,
    });
    expect(reviewed.statusCode).toBe(200);
    expect(reviewed.json).toMatchObject({
      correct: false,
      replay: false,
      repairRequired: true,
      progress: null,
      completion: null,
    });
    expect(mocks.docs.get(attemptPath)).toMatchObject({
      status: 'open',
      result: {
        repairRequired: true,
        firstTryCorrect: false,
        firstRequestId: 'listen-review-1',
      },
    });
    expect(mocks.docs.get('users/user-1/languageTracks/en/vocab/en_hello')).toMatchObject({
      lapses: 0,
      reps: 0,
    });

    const exactFailedReplay = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=review',
      headers: { authorization: 'Bearer test' },
      body,
    });
    expect(exactFailedReplay.statusCode).toBe(200);
    expect(exactFailedReplay.json).toMatchObject({
      correct: false,
      replay: true,
      repairRequired: true,
      progress: null,
      completion: null,
    });

    const changedReplay = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=review',
      headers: { authorization: 'Bearer test' },
      body: { ...body, response: 'hello' },
    });
    expect(changedReplay.statusCode).toBe(409);
    expect(changedReplay.json.error).toBe('vocab_review_request_conflict');

    const failedRepairBody = {
      ...body,
      requestId: 'listen-review-2',
      response: 'world',
      repair: true,
    };
    const failedRepair = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=review',
      headers: { authorization: 'Bearer test' },
      body: failedRepairBody,
    });
    const exactFailedRepairReplay = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=review',
      headers: { authorization: 'Bearer test' },
      body: failedRepairBody,
    });
    const changedFailedRepair = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=review',
      headers: { authorization: 'Bearer test' },
      body: { ...failedRepairBody, response: 'hello' },
    });

    expect(failedRepair.statusCode).toBe(200);
    expect(failedRepair.json).toMatchObject({ correct: false, replay: false, repairRequired: true });
    expect(exactFailedRepairReplay.statusCode).toBe(200);
    expect(exactFailedRepairReplay.json).toMatchObject({ correct: false, replay: true, repairRequired: true });
    expect(changedFailedRepair.statusCode).toBe(409);
    expect(changedFailedRepair.json.error).toBe('vocab_review_request_conflict');
    expect([...mocks.docs.values()].find((value) => value.requestId === 'listen-review-2')).toMatchObject({
      requestFingerprint: expect.any(String),
      correct: false,
      repairRequired: true,
    });

    const repaired = await invoke(handler, {
      method: 'POST',
      url: '/api/vocab?action=review',
      headers: { authorization: 'Bearer test' },
      body: {
        ...body,
        requestId: 'listen-review-3',
        response: 'hello',
        repair: true,
      },
    });
    expect(repaired.statusCode).toBe(200);
    expect(repaired.json).toMatchObject({ correct: true, replay: false });
    expect(mocks.docs.get(attemptPath)).toMatchObject({
      status: 'submitted',
      result: {
        correct: true,
        requestId: 'listen-review-3',
        firstTryCorrect: false,
        repaired: true,
        repairRequired: false,
      },
    });
    expect(mocks.docs.get('users/user-1/languageTracks/en/vocab/en_hello')).toMatchObject({
      lapses: 1,
      reps: 0,
      interval: 1,
      lastReviewRequestId: 'listen-review-3',
    });
  });
});
