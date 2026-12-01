import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';
import { topicsForLevel } from '../lib/curriculum.js';
import { A0_CONTENT_REVISION } from '../lib/a0-scaffold.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  collections: new Map(),
  correctness: { total30: 0, correct30: 0, rate30: null, weakItems: [] },
  trackOverride: null,
}));

function snap(path) {
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function collectionSnap(path) {
  const rows = mocks.collections.get(path) || [];
  return {
    docs: rows.map((row) => ({
      id: row.id,
      data: () => row.data,
    })),
  };
}

function query(path) {
  const q = {
    where: vi.fn(() => q),
    orderBy: vi.fn(() => q),
    limit: vi.fn(() => q),
    get: vi.fn(async () => collectionSnap(path)),
  };
  return q;
}

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'learner@example.com' })),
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
    doc: vi.fn((path) => ({ get: vi.fn(async () => snap(path)) })),
    collection: vi.fn((path) => query(path)),
  })),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, incoming = {}) => ({
    targetLanguage: incoming.targetLanguage || 'pt',
    nativeLanguage: 'es',
    level: 'B1',
    track: { goals: ['travel'] },
    ...mocks.trackOverride,
  })),
  trackSubdocPath: vi.fn((uid, language, collection, docId) =>
    `users/${uid}/languageTracks/${language}/${collection}/${docId}`),
  trackCollectionPath: vi.fn((uid, language, collection) =>
    `users/${uid}/languageTracks/${language}/${collection}`),
}));

vi.mock('../lib/correctness.js', () => ({
  getCorrectnessSummary: vi.fn(async () => mocks.correctness),
}));

const handler = (await import('../api/next-action.js')).default;

const COURSE_CONTEXT_V3_FIELDS = [
  'targetLanguage',
  'nativeLanguage',
  'level',
  'chapterId',
  'topicId',
  'lessonId',
  'contentId',
  'contentVersion',
  'questStep',
  'courseRunId',
  'source',
  'dialect',
  'script',
  'returnTo',
  'canDoId',
  'outcomeId',
  'missionId',
];

function expectCompleteCourseContext(context, expected = {}) {
  expect(Object.keys(context).sort()).toEqual([...COURSE_CONTEXT_V3_FIELDS].sort());
  expect(context).toMatchObject(expected);
}

beforeEach(() => {
  mocks.docs.clear();
  mocks.collections.clear();
  mocks.correctness = { total30: 0, correct30: 0, rate30: null, weakItems: [] };
  mocks.trackOverride = null;
  mocks.docs.set('users/user-1/languageTracks/pt/progress/summary', {
    dailyXp: 0,
    dailyGoalXp: 50,
    skills: { speaking: 4, listening: 2 },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /api/next-action', () => {
  it.each([['en', 'es'], ['es', 'en']])('keeps the live fallback A0 %s first lesson in text when V3 is disabled', async (targetLanguage, nativeLanguage) => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('HABLAYA_COURSE_RELEASE', '0');
    mocks.trackOverride = { targetLanguage, nativeLanguage, level: 'A0' };
    const trackPath = `users/user-1/languageTracks/${targetLanguage}`;
    mocks.docs.set(`${trackPath}/plan/current`, { targetLanguage, nativeLanguage, level: 'A0', units: [{
      title: 'Greetings', topicId: 'a0-greetings', lessons: [
        { id: 'a0-greetings-core', title: 'Old title', type: 'conversation', estimatedMinutes: 20 },
        { id: 'a0-greetings-guided', title: 'Second', type: 'conversation', estimatedMinutes: 20 },
      ],
    }] });
    const request = { method: 'GET', url: `/api/next-action?language=${targetLanguage}`, headers: { authorization: 'Bearer test' } };
    const first = await invoke(handler, request);
    expect(first.statusCode, JSON.stringify(first.json)).toBe(200);
    expect(first.json.action.kind).toBe('course-lesson');
    expect(first.json.action.primary.labelKey).toBe('learn.beginnerStart');
    expect(first.json.action.estimatedMinutes).toBe(3);
    expect(first.json.action.href).toMatch(/^#talk\?/);
    expect(Object.fromEntries(new URLSearchParams(first.json.action.href.split('?')[1]))).toMatchObject({
      mode: 'text', lang: targetLanguage, nativeLanguage, lessonId: 'a0-greetings-core', questStep: 'learn',
    });
    mocks.collections.set(`${trackPath}/lessonProgress`, [{ id: 'a0-greetings-core', data: { status: 'in_progress' } }]);
    const continued = await invoke(handler, request);
    expect(continued.json.action.primary.labelKey).toBe('learn.continueLesson');
    expect(continued.json.action.lessonId).toBe('a0-greetings-core');
  });
  it.each([['en', 'es'], ['es', 'en']])('opens the authored A0 %s lesson for %s speakers and resumes completed quest steps', async (targetLanguage, nativeLanguage) => {
    mocks.trackOverride = { targetLanguage, nativeLanguage, level: 'A0' };
    const trackPath = `users/user-1/languageTracks/${targetLanguage}`;
    mocks.docs.set(`${trackPath}/plan/current`, {
      targetLanguage, nativeLanguage, level: 'A0',
      units: [{ title: 'First words', lessons: [{ id: 'first-words', title: 'Say hello', type: 'conversation' }] }],
    });
    const request = { method: 'GET', url: `/api/next-action?language=${targetLanguage}`, headers: { authorization: 'Bearer test' } };
    const first = await invoke(handler, request);
    expect(first.statusCode, JSON.stringify(first.json)).toBe(200);
    expect(first.json.action.kind).toBe('course-lesson');
    expect(first.json.action.primary.labelKey).toBe('learn.beginnerStart');
    expect(first.json.action.estimatedMinutes).toBeGreaterThan(0);
    expect(first.json.action.href.startsWith('#lesson?')).toBe(true);
    const context = first.json.action.courseContext;
    expect(context).toMatchObject({ targetLanguage, nativeLanguage, level: 'A0', questStep: 'learn', source: 'topic_quest' });
    expect(new URLSearchParams(first.json.action.href.split('?')[1]).get('courseRunId')).toBe(context.courseRunId);
    mocks.collections.set(`${trackPath}/lessonProgress`, [{
      id: context.lessonId, data: { lessonId: context.lessonId, status: 'completed', completedContentRevision: A0_CONTENT_REVISION },
    }]);
    mocks.docs.set(`${trackPath}/activitySummary/current`, { version: 1, recent: [{
      activityId: 'lesson', status: 'completed', ...context, source: 'topic_quest', questStep: 'learn', completedAtMs: 1000,
    }] });
    const resumed = await invoke(handler, request);
    expect(resumed.statusCode).toBe(200);
    expect(resumed.json.action.kind, JSON.stringify(resumed.json.courseState.reviewDue)).toBe('course-session');
    expect(resumed.json.action.primary.labelKey).toBe('topicQuest.resume');
    expect(resumed.json.action.href.startsWith('#practice?')).toBe(true);
    expect(resumed.json.action.courseContext).toMatchObject({ questStep: 'retrieve', courseRunId: context.courseRunId });
  });
  it('prioritizes due spaced repetition with localized action keys', async () => {
    mocks.collections.set('users/user-1/languageTracks/pt/vocab', Array.from({ length: 5 }, (_, i) => ({
      id: `pt_word_${i}`,
      data: { lemma: `word${i}`, archived: false, nextDueAt: { toMillis: () => Date.now() - 1000 } },
    })));

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.action).toMatchObject({
      kind: 'vocab',
      titleKey: 'home.next.vocabTitle',
      titleVars: { n: 5 },
      primary: expect.objectContaining({
        href: expect.stringContaining('#vocab?'),
        labelKey: 'home.next.openVocab',
      }),
    });
    expect(out.json.action).not.toHaveProperty('title');
    expect(out.json.action).not.toHaveProperty('sub');
    expectCompleteCourseContext(out.json.action.courseContext, {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      source: 'next_action',
      dialect: 'brazil',
      script: 'latin',
      returnTo: 'learn',
    });
    expect(out.json.signals.due).toBe(5);
    expect(out.json.primary).toMatchObject({
      kind: 'vocab',
      href: expect.stringContaining('#vocab?'),
      cta: expect.objectContaining({ href: expect.stringContaining('#vocab?') }),
    });
    // Cold learner (no conversation yet): the policy secondary plus the two
    // first-conversation Talk chips (voice + text) are always present.
    expect(out.json.alternatives).toHaveLength(3);
    expect(out.json.alternatives).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'first-talk:voice', href: '#talk?mode=voice', source: 'first_conversation' }),
      expect.objectContaining({ id: 'first-talk:text', href: '#talk?mode=text', source: 'first_conversation' }),
    ]));
    expect(out.json.courseState).toMatchObject({ schemaVersion: 1, status: 'no_plan' });
    expect(out.json.recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: expect.any(String),
        surface: expect.any(String),
        score: expect.any(Number),
        costTier: expect.any(String),
      }),
    ]));
  });

  it('uses an exact due count when the deck contains more than 200 cards', async () => {
    mocks.collections.set('users/user-1/languageTracks/pt/vocab', Array.from({ length: 237 }, (_, i) => ({
      id: `pt_due_${i}`,
      data: {
        lemma: `word${i}`,
        archived: false,
        nextDueAt: { toMillis: () => Date.now() - 1000 },
      },
    })));

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.signals.due).toBe(237);
    expect(out.json.action).toMatchObject({
      kind: 'vocab',
      titleVars: { n: 237 },
    });
  });

  it('uses prompt native hints for display copy while preserving prompt links', async () => {
    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.action).toMatchObject({
      kind: 'prompt',
      subKey: 'chat.promptCards.goal.hint',
      primary: expect.objectContaining({
        href: expect.stringContaining('promptId=goal-pt-B1'),
      }),
      secondary: expect.objectContaining({
        href: expect.stringContaining('#talk?mode=text'),
      }),
    });
    expect(out.json.action).not.toHaveProperty('sub');
    expect(out.json.recommendations.some((item) => item.surface === 'games')).toBe(true);
    expect(out.json.recommendations.some((item) => item.surface === 'vocab')).toBe(true);
  });

  it('uses the account-wide daily goal after switching language tracks', async () => {
    mocks.docs.set('users/user-1/progress/summary', {
      accountProgressVersion: 1,
      accountScope: 'account',
      xp: 320,
      streak: 6,
      dailyXp: 50,
      dailyGoalXp: 50,
      lastActiveDay: '2026-07-23',
    });
    // The selected track mirror is deliberately stale.
    mocks.docs.set('users/user-1/languageTracks/pt/progress/summary', {
      xp: 15,
      streak: 1,
      dailyXp: 0,
      dailyGoalXp: 50,
      skills: { speaking: 4 },
    });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.action.kind).toBe('first-talk');
    expect(out.json.action.kind).not.toBe('prompt');
  });

  it('prioritizes correctness repair when the rolling rate is weak', async () => {
    mocks.correctness = {
      total30: 8,
      correct30: 3,
      rate30: 0.375,
      weakItems: [{ item: 'articles', count: 3 }],
    };

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.action).toMatchObject({
      kind: 'correctness',
      titleKey: 'home.next.repairWeakTitle',
      titleVars: { item: 'articles' },
      primary: expect.objectContaining({
        href: expect.stringContaining('#practice?'),
        labelKey: 'home.next.repairCta',
      }),
    });
  });

  it('returns a voice pronunciation repair when pronunciation evidence is weak', async () => {
    mocks.correctness = {
      total30: 2,
      correct30: 1,
      rate30: 0.5,
      weakItems: [{ item: 'tones', count: 1 }],
      pronunciation: {
        total: 2,
        averageScore: 0.62,
        weakItems: [{ item: 'ma', count: 2 }],
        focusTypes: [{ type: 'tone', count: 2 }],
      },
      tone: {
        total: 2,
        averageScore: 0.55,
        weakItems: [{ item: 'ma', count: 2 }],
      },
    };

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.action).toMatchObject({
      kind: 'pronunciation-repair',
      titleVars: { item: 'ma' },
      recommendedMode: 'voice',
      focusType: 'tone',
      primary: expect.objectContaining({
        href: expect.stringContaining('#talk?mode=voice'),
        labelKey: 'home.next.pronRepairCta',
      }),
    });
  });

  it('consumes shared activity evidence for recommendation repair context', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/activitySummary/current', {
      version: 1,
      recent: [{
        activityId: 'story',
        skill: 'reading',
        score: 0.4,
        completedAtMs: 100,
        nextDueAtMs: 200,
      }],
      byActivity: {
        story: { activityId: 'story', skill: 'reading', score: 0.4 },
      },
    });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.signals.activityEvidence).toMatchObject({
      recentCount: 1,
      scoredCount: 1,
      weakSkills: ['reading'],
    });
  });

  it('returns a deterministic four-step Topic Quest bound to course context', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      units: [{
        title: 'Narratives',
        lessons: [{
          id: 'b1-narratives-core',
          title: 'Tell the story',
          topicId: 'b1-narratives',
          type: 'conversation',
          exercises: [
            { id: 'ex-1', type: 'short_answer', prompt: 'What happened?', answer: '...' },
            { id: 'ex-2', type: 'short_answer', prompt: 'Why?', answer: '...' },
          ],
        }],
      }],
    });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.action).toMatchObject({
      kind: 'course-session',
      primary: expect.objectContaining({
        labelKey: 'topicQuest.startCta',
        href: expect.stringContaining('courseRunId='),
      }),
    });
    expect(out.json.action).not.toHaveProperty('title');
    expect(out.json.action.primary).not.toHaveProperty('label');
    expect(out.json.action.titleVars).toEqual({});
    expect(out.json.action.subVars).toEqual({});
    expectCompleteCourseContext(out.json.action.courseContext, {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      chapterId: 'b1-narratives',
      topicId: 'b1-narratives',
      lessonId: 'pt-b1-narratives-discover',
      contentId: 'pt-b1-narratives-discover',
      contentVersion: '3.3.0',
      questStep: 'learn',
      courseRunId: 'topic-quest:b1-narratives:pt-b1-narratives-discover',
      source: 'topic_quest',
    });
    expect(out.json.guidedSession).toMatchObject({
      schemaVersion: 1,
      kind: 'topic_quest',
      durationMinutes: 8,
      currentStepId: 'learn',
      courseContext: {
        targetLanguage: 'pt',
        nativeLanguage: 'es',
        level: 'B1',
        topicId: 'b1-narratives',
        lessonId: 'pt-b1-narratives-discover',
        source: 'topic_quest',
      },
    });
    expect(out.json.guidedSession).not.toHaveProperty('title');
    expect(out.json.guidedSession.steps.map((step) => step.labelKey))
      .toEqual(['topicQuest.step.learn', 'topicQuest.step.retrieve', 'topicQuest.step.produce', 'topicQuest.step.review']);
    expect(out.json.guidedSession.steps.every((step) => !Object.hasOwn(step, 'label'))).toBe(true);
    expect(out.json.guidedSession.steps.every((step) => (
      step.href.includes('courseRunId=')
      && step.href.includes('canDoId=')
      && step.href.includes('source=topic_quest')
    ))).toBe(true);
    expect(out.json.courseState).toMatchObject({
      schemaVersion: 1,
      status: 'not_started',
      currentTopicId: 'b1-narratives',
      currentLessonId: 'pt-b1-narratives-discover',
    });
    expect(out.json.courseCatalog).toMatchObject({
      schema: 'CoursePackV3',
      packId: 'course-v3-pt-b1',
      reviewStatus: 'automated_pass',
      published: false,
    });
  });

  it('resumes the same Topic Quest at Retrieve after Learn completed its lesson', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      units: [{
        title: 'Narratives',
        lessons: [
          {
            id: 'b1-narratives-core',
            title: 'Tell the story',
            topicId: 'b1-narratives',
            type: 'conversation',
            exercises: [
              { id: 'ex-1', type: 'short_answer', prompt: 'What happened?', answer: '...' },
              { id: 'ex-2', type: 'short_answer', prompt: 'Why?', answer: '...' },
            ],
          },
          {
            id: 'b1-narratives-next',
            title: 'Add details',
            topicId: 'b1-narratives',
            type: 'conversation',
            exercises: [
              { id: 'ex-1', type: 'short_answer', prompt: 'When?', answer: '...' },
              { id: 'ex-2', type: 'short_answer', prompt: 'Where?', answer: '...' },
            ],
          },
        ],
      }],
    });
    mocks.collections.set('users/user-1/languageTracks/pt/lessonProgress', [{
      id: 'b1-narratives-core',
      data: { lessonId: 'b1-narratives-core', status: 'completed' },
    }]);
    mocks.docs.set('users/user-1/languageTracks/pt/activitySummary/current', {
      version: 1,
      recent: [{
        activityId: 'lesson',
        status: 'completed',
        topicId: 'b1-narratives',
        lessonId: 'b1-narratives-core',
        courseRunId: 'topic-quest:b1-narratives:b1-narratives-core',
        source: 'topic_quest',
        questStep: 'learn',
        completedAtMs: 1000,
      }],
    });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.courseState.currentLessonId).toBe('pt-b1-narratives-vocabulary_form');
    expect(out.json.courseState.activeGuidedCourseRunId)
      .toBe('topic-quest:b1-narratives:pt-b1-narratives-discover');
    expect(out.json.guidedSession).toMatchObject({
      id: 'topic-quest:b1-narratives:pt-b1-narratives-discover',
      currentStepId: 'retrieve',
      completedStepIds: ['learn'],
      courseContext: { lessonId: 'pt-b1-narratives-discover' },
    });
    expect(out.json.action).toMatchObject({
      kind: 'course-session',
      lessonId: 'pt-b1-narratives-discover',
      primary: {
        labelKey: 'topicQuest.resume',
        href: expect.stringContaining('#practice?'),
      },
    });
    expect(out.json.action.primary).not.toHaveProperty('label');
  });

  it('keeps course repair requirement and next action aligned with missing missions', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      units: [{
        title: 'Narratives',
        lessons: [{
          id: 'b1-narratives-core',
          title: 'Tell the story',
          topicId: 'b1-narratives',
          type: 'conversation',
          exercises: [
            { id: 'ex-1', type: 'short_answer', prompt: 'What happened?', answer: '...' },
            { id: 'ex-2', type: 'short_answer', prompt: 'Why?', answer: '...' },
          ],
        }],
      }],
    });
    mocks.collections.set('users/user-1/languageTracks/pt/curriculumProgress', [{
      id: 'b1-narratives',
      data: {
        topicId: 'b1-narratives',
        attempts: 1,
        weakSkill: 'grammar',
        correctnessSamples: [{ score: 0.25, correct: false }],
        missions: {},
      },
    }]);

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.courseState.currentTopic.status).toBe('repair');
    expect(out.json.courseState.nextRequirement).toMatchObject({
      type: 'repair',
      surface: 'practice',
      topicId: 'b1-narratives',
    });
    expect(out.json.action).toMatchObject({
      kind: 'course-repair',
      href: expect.stringContaining('#practice?'),
      primary: { href: expect.stringContaining('#practice?') },
      analytics: { surface: 'practice' },
    });
    for (const field of ['topicId', 'lessonId', 'canDoId', 'courseRunId', 'source']) {
      expect(new URLSearchParams(out.json.action.href.split('?')[1]).get(field)).toBeTruthy();
    }
  });

  it('carries the complete server course anchor into a topic mastery action', async () => {
    const topic = topicsForLevel('B1')[0];
    const missions = Object.fromEntries(Object.entries(topic.missionRequirements || {})
      .filter(([key]) => key !== 'masteryCheck')
      .map(([key, required]) => [key, Number(required) || 0]));
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      units: [{
        title: 'Narratives',
        topicId: topic.topicId,
        lessons: [{
          id: 'b1-narratives-core',
          title: 'Tell the story',
          topicId: topic.topicId,
          type: 'conversation',
          exercises: [
            { id: 'ex-1', type: 'short_answer', prompt: 'What happened?', answer: '...' },
            { id: 'ex-2', type: 'short_answer', prompt: 'Why?', answer: '...' },
          ],
        }],
      }],
    });
    mocks.collections.set('users/user-1/languageTracks/pt/curriculumProgress', [{
      id: topic.topicId,
      data: {
        topicId: topic.topicId,
        attempts: 1,
        missions,
      },
    }]);

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.action.kind).toBe('course-mastery');
    expect(out.json.action).toMatchObject({ titleVars: {}, subVars: {}, reasonVars: {} });
    const params = new URLSearchParams(out.json.action.href.split('?')[1]);
    expect(Object.fromEntries(params)).toMatchObject({
      activity: 'mastery-check',
      topicId: topic.topicId,
      lessonId: 'pt-b1-narratives-discover',
      canDoId: `${topic.topicId}:can-do:1`,
      courseRunId: `course:${topic.topicId}:pt-b1-narratives-discover`,
      source: 'course_roadmap',
    });
    expectCompleteCourseContext(out.json.action.courseContext, {
      lessonId: 'pt-b1-narratives-discover',
      contentId: 'pt-b1-narratives-discover',
      contentVersion: '3.3.0',
      outcomeId: 'pt-b1-narratives-outcome',
      missionId: 'pt-b1-narratives-voice-mission',
    });
  });

  it('gives a single roadmap review authority over generic recommendation thresholds', async () => {
    const now = Date.now();
    const day = 86400000;
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      units: [{
        title: 'Narratives',
        lessons: [{
          id: 'b1-narratives-core',
          title: 'Tell the story',
          topicId: 'b1-narratives',
          type: 'conversation',
          exercises: [
            { id: 'ex-1', type: 'short_answer', prompt: 'What happened?', answer: '...' },
            { id: 'ex-2', type: 'short_answer', prompt: 'Why?', answer: '...' },
          ],
        }],
      }],
    });
    mocks.collections.set('users/user-1/languageTracks/pt/curriculumProgress', [{
      id: 'b1-narratives',
      data: {
        topicId: 'b1-narratives',
        unlocked: true,
        unlockEvidenceVersion: 1,
        firstCompletedAt: now - 5 * day,
        spacedReviews: [{ reviewedAt: now - 4 * day }],
      },
    }]);

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/next-action?language=pt',
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.signals.due).toBe(0);
    expect(out.json.courseState.reviewDue[0].topicId).toBe('b1-narratives');
    expect(out.json.action).toMatchObject({
      kind: 'course-review',
      primary: expect.objectContaining({ href: expect.stringContaining('#vocab?topicId=b1-narratives') }),
    });
    const reviewParams = new URLSearchParams(out.json.action.href.split('?')[1]);
    expect(Object.fromEntries(reviewParams)).toMatchObject({
      topicId: 'b1-narratives',
      lessonId: 'pt-b1-narratives-discover',
      canDoId: 'b1-narratives:can-do:1',
      courseRunId: 'course:b1-narratives:pt-b1-narratives-discover',
      source: 'course_roadmap',
      reason: 'review',
    });
    expect(out.json.primary.kind).toBe('course-review');
  });
});
