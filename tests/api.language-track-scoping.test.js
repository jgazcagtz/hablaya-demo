import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  collectionDocs: new Map(),
  docReads: [],
  collectionReads: [],
  consumeIPSafe: vi.fn(async () => {}),
  logWarn: vi.fn(),
}));

function snapFor(path) {
  mocks.docReads.push(path);
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function docsForCollection(path) {
  mocks.collectionReads.push(path);
  const rows = mocks.collectionDocs.get(path) || [];
  return {
    docs: rows.map((row) => ({
      id: row.id,
      data: () => row.data,
    })),
  };
}

function makeQuery(path) {
  const query = {
    where: vi.fn(() => query),
    orderBy: vi.fn(() => query),
    limit: vi.fn(() => query),
    get: vi.fn(async () => docsForCollection(path)),
    add: vi.fn(async () => ({ id: 'added-doc' })),
  };
  return query;
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: (n) => ({ __increment: n }),
    serverTimestamp: () => 'server-time',
  },
  Timestamp: {
    now: () => ({ toMillis: () => Date.now() }),
    fromMillis: (ms) => ({ toMillis: () => ms }),
  },
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'u@example.com' })),
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((err, _req, res) => {
    res.statusCode = err?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => snapFor(path)),
      set: vi.fn(async (data, options = {}) => {
        mocks.docs.set(path, options.merge
          ? { ...(mocks.docs.get(path) || {}), ...data }
          : { ...data });
      }),
    })),
    collection: vi.fn((path) => makeQuery(path)),
    runTransaction: vi.fn(async (callback) => {
      const pending = [];
      const result = await callback({
        get: vi.fn(async (ref) => snapFor(ref.path)),
        set: vi.fn((ref, data, options = {}) => pending.push({ path: ref.path, data, options })),
      });
      for (const { path, data, options } of pending) {
        mocks.docs.set(path, options.merge
          ? { ...(mocks.docs.get(path) || {}), ...data }
          : { ...data });
      }
      return result;
    }),
  })),
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
  IPRateLimitError: class IPRateLimitError extends Error {},
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: mocks.logWarn,
}));

const progressModule = await import('../api/progress.js');
const progressHandler = progressModule.default;
const { validMasteryCheckPayload } = progressModule;
const vocabHandler = (await import('../api/vocab.js')).default;
const conversationsHandler = (await import('../api/conversations.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.collectionDocs.clear();
  mocks.docReads = [];
  mocks.collectionReads = [];
  mocks.docs.set('users/user-1', {
    activeTargetLanguage: 'en',
    targetLanguage: 'en',
    nativeLanguage: 'es',
    cefrLevel: 'B2',
    supporter: { active: true, source: 'stripe' },
  });
  mocks.docs.set('users/user-1/languageTracks/pt', {
    targetLanguage: 'pt',
    nativeLanguage: 'es',
    cefrLevel: 'A2',
    placementEvidence: { skillScores: { speaking: 0.8 } },
  });
});

describe('language-scoped learner routes', () => {
  it('accepts only versioned topic checkpoints with at least three graded items', () => {
    const valid = {
      topicId: 'a1-self-family',
      score: 0.8,
      itemCount: 3,
      evidenceVersion: 2,
      skillScores: { speaking: 0.75 },
    };
    expect(validMasteryCheckPayload(valid)).toBe(true);
    expect(validMasteryCheckPayload({ ...valid, score: 80, skillScores: { speaking: 80 } })).toBe(true);
    for (const payload of [
      null,
      [],
      { ...valid, topicId: 'travel-basics' },
      { ...valid, topicId: '' },
      { ...valid, evidenceVersion: 1 },
      { ...valid, itemCount: 2 },
      { ...valid, itemCount: 9 },
      { ...valid, itemCount: 3.5 },
      { ...valid, score: null },
      { ...valid, score: false },
      { ...valid, score: '0.8' },
      { ...valid, score: Number.NaN },
      { ...valid, skillScores: null },
      { ...valid, skillScores: [] },
      { ...valid, skillScores: {} },
      { ...valid, skillScores: { speaking: '0.75' } },
      { ...valid, skillScores: { unknown: 0.75 } },
    ]) expect(validMasteryCheckPayload(payload)).toBe(false);
  });

  it('reads progress from the requested language track', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/progress/summary', {
      xp: 42,
      streak: 3,
      wordsLearned: 5,
      dailyXp: 10,
      dailyGoalXp: 50,
      skills: { speaking: 5 },
    });
    mocks.collectionDocs.set('users/user-1/languageTracks/pt/conversations', [
      { id: 'pt-conv', data: { title: 'Oi', updatedAt: { toMillis: () => 123 } } },
    ]);

    const out = await invoke(progressHandler, {
      method: 'GET',
      url: '/api/progress?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.summary.xp).toBe(42);
    expect(out.json.summary.skillProfile).toMatchObject({
      schemaVersion: 1,
      scale: '0_to_1',
      exposure: expect.objectContaining({ speaking: 0.05 }),
      mastery: expect.objectContaining({ speaking: 0.8 }),
      hasMasteryEvidence: true,
    });
    expect(out.json.summary.courseState.status).toBe('no_plan');
    expect(out.json.recent[0].id).toBe('pt-conv');
    expect(mocks.docReads).toContain('users/user-1/languageTracks/pt/progress/summary');
    expect(mocks.docReads).toContain('users/user-1/progress/summary');
    expect(mocks.docReads.some((path) => path.startsWith('users/user-1/dailyXp/'))).toBe(true);
    expect(mocks.collectionReads).toContain('users/user-1/languageTracks/pt/conversations');
  });

  it('projects legacy plans onto stable V3 ids without rewriting legacy progress', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'A2',
      hoursPerWeek: 4,
      goals: ['travel'],
      units: [{
        title: 'Legacy unit',
        lessons: [{
          id: 'legacy-a2-first',
          title: 'Legacy first lesson',
          topicId: 'a2-errands-services',
          exercises: [{ id: 'legacy-exercise', type: 'speak', prompt: 'Fale.' }],
        }],
      }],
    });
    mocks.collectionDocs.set('users/user-1/languageTracks/pt/lessonProgress', [{
      id: 'legacy-a2-first',
      data: { lessonId: 'legacy-a2-first', status: 'completed' },
    }]);
    mocks.docs.set('users/user-1/languageTracks/pt/activitySummary/current', {
      version: 1,
      recent: [{
        activityId: 'lesson',
        status: 'completed',
        topicId: 'a2-errands-services',
        lessonId: 'legacy-a2-first',
        courseRunId: 'topic-quest:a2-errands-services:legacy-a2-first',
        source: 'topic_quest',
        questStep: 'learn',
        completedAtMs: 1000,
      }],
    });

    const out = await invoke(progressHandler, {
      method: 'GET',
      url: '/api/progress?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.summary.path).toMatchObject({
      completedCount: 1,
      total: 36,
      progressMigrationCount: 1,
      catalog: {
        schema: 'CoursePackV3',
        packId: 'course-v3-pt-a2',
        catalogVersion: 3,
        contentVersion: '3.3.0',
        reviewStatus: 'automated_pass',
        published: false,
      },
    });
    expect(out.json.summary.path.nextLesson.id).toMatch(/^pt-a2-/);
    expect(out.json.summary.path.nextLesson.id).not.toBe('legacy-a2-first');
    expect(out.json.summary.courseState.status).not.toBe('no_plan');
    expect(out.json.summary.courseState.activeGuidedCourseRunId)
      .toBe('topic-quest:a2-errands-services:pt-a2-errands-services-discover');
    expect(mocks.docs.get('users/user-1/languageTracks/pt/lessonProgress/legacy-a2-first')).toBeUndefined();
  });

  it('records zero-XP started and abandoned signals in the selected track summary', async () => {
    for (const [event, suffix] of [
      ['activity_started', 'start-1'],
      ['activity_abandoned', 'abandon-1'],
    ]) {
      const out = await invoke(progressHandler, {
        method: 'POST',
        url: '/api/progress',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {
          event,
          language: 'pt',
          eventId: `topic-quest:${suffix}`,
          payload: {
            activityId: 'topic-quest',
            mode: 'guided',
            topicId: 'a2-food-service',
            lessonId: 'lesson-1',
            courseRunId: 'topic-quest:a2-food-service:lesson-1',
            questStep: 'produce',
          },
        },
      });
      expect(out.statusCode).toBe(200);
      expect(out.json).toMatchObject({ ok: true, replay: false, event });
    }

    const stored = mocks.docs.get('users/user-1/languageTracks/pt/activitySummary/current');
    expect(stored.byActivity['topic-quest']).toMatchObject({
      startCount: 1,
      abandonmentCount: 1,
      completionCount: 0,
      status: 'abandoned',
      topicId: 'a2-food-service',
    });
    expect(mocks.docs.has('users/user-1/languageTracks/en/activitySummary/current')).toBe(false);
  });

  it('shares account XP and streak without leaking another language course state', async () => {
    mocks.docs.set('users/user-1/progress/summary', {
      targetLanguage: 'en',
      xp: 999,
      streak: 40,
    });
    mocks.docs.set('users/user-1/plan/current', {
      targetLanguage: 'en',
      level: 'B2',
      units: [{ title: 'English unit', lessons: [{ id: 'en-l1', title: 'English lesson' }] }],
    });

    const out = await invoke(progressHandler, {
      method: 'GET',
      url: '/api/progress?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.summary.xp).toBe(999);
    expect(out.json.summary.lifetimeXp).toBe(999);
    expect(out.json.summary.streak).toBe(40);
    expect(out.json.summary.accountLevel).toBe(out.json.summary.level);
    expect(out.json.summary.skills).toEqual({});
    expect(out.json.summary.courseState.status).toBe('no_plan');
    expect(out.json.summary.path.total).toBe(0);
  });

  it('lists vocabulary from the requested language track', async () => {
    mocks.collectionDocs.set('users/user-1/languageTracks/pt/vocab', [
      {
        id: 'pt_ola',
        data: {
          lemma: 'ola',
          language: 'pt',
          archived: false,
          firstSeenAt: { toMillis: () => 100 },
          lastReviewedAt: null,
          nextDueAt: { toMillis: () => 200 },
        },
      },
      {
        id: 'pt_archived',
        data: {
          lemma: 'apagado',
          language: 'pt',
          archived: true,
          firstSeenAt: { toMillis: () => 300 },
          lastReviewedAt: null,
          nextDueAt: { toMillis: () => 100 },
        },
      },
    ]);

    const out = await invoke(vocabHandler, {
      method: 'GET',
      url: '/api/vocab?language=pt&status=all',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.items).toHaveLength(1);
    expect(out.json.items[0]).toMatchObject({ key: 'pt_ola', language: 'pt' });
    expect(mocks.collectionReads).toContain('users/user-1/languageTracks/pt/vocab');
  });

  it('lists conversations from the requested language track', async () => {
    mocks.collectionDocs.set('users/user-1/languageTracks/pt/conversations', [
      {
        id: 'pt-c1',
        data: {
          title: 'Portuguese practice',
          language: 'pt',
          updatedAt: { toMillis: () => 300 },
          messageCount: 2,
        },
      },
    ]);

    const out = await invoke(conversationsHandler, {
      method: 'GET',
      url: '/api/conversations?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.items).toEqual([
      {
        id: 'pt-c1',
        title: 'Portuguese practice',
        language: 'pt',
        mode: '',
        updatedAt: 300,
        messageCount: 2,
      },
    ]);
    expect(mocks.collectionReads).toContain('users/user-1/languageTracks/pt/conversations');
  });

  it('falls back to legacy conversations when the requested language track is empty', async () => {
    mocks.collectionDocs.set('users/user-1/conversations', [
      {
        id: 'legacy-pt',
        data: {
          title: 'Legacy Portuguese practice',
          language: 'pt',
          updatedAt: { toMillis: () => 500 },
          messageCount: 4,
        },
      },
      {
        id: 'legacy-en',
        data: {
          title: 'Legacy English practice',
          language: 'en',
          updatedAt: { toMillis: () => 400 },
          messageCount: 3,
        },
      },
      {
        id: 'legacy-hidden',
        data: {
          title: 'Hidden',
          language: 'pt',
          hidden: true,
          updatedAt: { toMillis: () => 300 },
          messageCount: 2,
        },
      },
    ]);

    const out = await invoke(conversationsHandler, {
      method: 'GET',
      url: '/api/conversations?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.items).toEqual([
      {
        id: 'legacy-pt',
        title: 'Legacy Portuguese practice',
        language: 'pt',
        mode: '',
        updatedAt: 500,
        messageCount: 4,
      },
    ]);
    expect(mocks.collectionReads).toContain('users/user-1/languageTracks/pt/conversations');
    expect(mocks.collectionReads).toContain('users/user-1/conversations');
  });

  it('restores active practice-run metadata with conversation messages', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/conversations/pt-c1', {
      language: 'pt', nativeLanguage: 'es', level: 'A2', mode: 'conversation',
      promptId: 'daily-pt-A2', practiceRunId: 'practice-1',
    });
    mocks.docs.set('users/user-1/languageTracks/pt/practiceRuns/practice-1', {
      practiceRunId: 'practice-1', promptId: 'daily-pt-A2', status: 'active',
      category: 'daily', skill: 'speaking', turnIds: ['turn-1'],
      completionRule: { kind: 'accepted_turns', minTurns: 3, requiredSurface: 'any' },
    });
    mocks.collectionDocs.set('users/user-1/languageTracks/pt/conversations/pt-c1/messages', [
      { id: 'turn-1:user', data: { role: 'user', content: 'Olá', turnId: 'turn-1', ts: { toMillis: () => 100 } } },
      { id: 'turn-1:assistant', data: {
        role: 'assistant',
        content: '<think>private</think><speak>Tudo bem?</speak>\n[Correction] "Eu vai" -> "Eu vou"\n^^^^suggestions: Sim | Não',
        turnId: 'turn-1',
        ts: { toMillis: () => 101 },
      } },
    ]);

    const out = await invoke(conversationsHandler, {
      method: 'GET',
      url: '/api/conversations?language=pt&cid=pt-c1&action=messages',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.messages).toHaveLength(2);
    expect(out.json.messages[1]).toMatchObject({
      content: 'Tudo bem?',
      correction: { before: 'Eu vai', after: 'Eu vou', language: 'es' },
      suggestions: ['Sim', 'Não'],
      presentationVersion: 1,
    });
    expect(JSON.stringify(out.json.messages)).not.toContain('private');
    expect(out.json.conversation).toMatchObject({
      id: 'pt-c1', language: 'pt', level: 'A2', promptId: 'daily-pt-A2', practiceRunId: 'practice-1',
    });
    expect(out.json.practiceRun).toMatchObject({
      practiceRunId: 'practice-1', promptId: 'daily-pt-A2', status: 'active', turnCount: 1,
    });
  });

  it('uses message-owned surface rules when Chat and Voice share one conversation', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/conversations/mixed-c1', {
      language: 'pt', nativeLanguage: 'es', source: 'voice',
    });
    mocks.collectionDocs.set('users/user-1/languageTracks/pt/conversations/mixed-c1/messages', [
      { id: 'chat:assistant', data: {
        role: 'assistant', source: 'chat', content: 'Use **this**: https://example.com',
        turnId: 'chat', ts: { toMillis: () => 100 },
      } },
      { id: 'voice:assistant', data: {
        role: 'assistant', source: 'voice', voiceSessionId: 'voice-session',
        playbackConfirmed: true, content: 'Say **this** https://example.com',
        turnId: 'voice', ts: { toMillis: () => 101 },
      } },
    ]);

    const out = await invoke(conversationsHandler, {
      method: 'GET',
      url: '/api/conversations?language=pt&cid=mixed-c1&action=messages',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.messages[0].content).toBe('Use **this**: https://example.com');
    expect(out.json.messages[1].content).toBe('Say this');
  });
});
