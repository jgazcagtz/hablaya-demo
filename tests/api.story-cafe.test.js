import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const sampleStory = {
  title: 'Una tarde tranquila',
  summary: 'A short cafe story.',
  theme: 'cafe',
  targetLanguage: 'en',
  nativeLanguage: 'es',
  level: 'A2',
  characters: [
    { id: 'sam', name: 'Sam', personaId: 'sophia', color: '#f72585', bio: 'Guide' },
    { id: 'marco', name: 'Marco', personaId: 'marco', color: '#4895ef', bio: 'Friend' },
  ],
  scenes: Array.from({ length: 6 }, (_, index) => ({
    id: `scene-${index + 1}`,
    title: index ? `Cafe scene ${index + 1}` : 'At the counter',
    backdrop: { palette: 'cafe', icon: 'cafe', caption: 'A warm cafe' },
    dialogue: [
      { characterId: 'sam', text: index ? `This is cafe scene ${index + 1}.` : 'Good morning!', gloss: 'Saludo sencillo' },
      { characterId: 'marco', text: index ? 'Let us keep talking.' : 'Would you like coffee?' },
    ],
    ...([0, 3].includes(index) ? {
      choice: {
        prompt: 'Choose the natural answer.',
        options: [
          { text: 'Yes, please.', correct: true, feedback: 'Natural and polite.' },
          { text: 'Yes, you coffee.', correct: false, feedback: 'Word order is off.' },
        ],
      },
    } : {}),
  })),
  vocab: [
    { lemma: 'coffee', translation: 'cafe', partOfSpeech: 'noun' },
    { lemma: 'counter', translation: 'mostrador', partOfSpeech: 'noun' },
    { lemma: 'please', translation: 'por favor', partOfSpeech: 'adverb' },
    { lemma: 'morning', translation: 'manana', partOfSpeech: 'noun' },
    { lemma: 'warm', translation: 'calido', partOfSpeech: 'adjective' },
    { lemma: 'friend', translation: 'amigo', partOfSpeech: 'noun' },
    { lemma: 'answer', translation: 'respuesta', partOfSpeech: 'noun' },
    { lemma: 'natural', translation: 'natural', partOfSpeech: 'adjective' },
  ],
};

const mocks = vi.hoisted(() => ({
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
  collectionGet: vi.fn(async () => ({ docs: [], empty: true })),
  docGet: vi.fn(async () => ({ exists: true, id: 'story-1', data: () => sampleStory })),
  docPaths: [],
  collectionPaths: [],
  docSet: vi.fn(async () => {}),
  storyDocSet: vi.fn(async () => {}),
  consume: vi.fn(async () => {}),
  consumeIPSafe: vi.fn(async () => {}),
  planJSON: vi.fn(),
  chatText: vi.fn(),
  engineAlias: vi.fn((provider) => (provider === 'glm' ? 'fast' : 'reasoning')),
  getProfile: vi.fn(async () => ({})),
  resolveLanguagePrefs: vi.fn((_profile, incoming, defaults) => ({
    level: incoming.level || defaults.level,
    targetLanguage: incoming.targetLanguage || defaults.targetLanguage,
    nativeLanguage: incoming.nativeLanguage || defaults.nativeLanguage,
  })),
  recordCorrectness: vi.fn(async () => {}),
  awardProgressEvent: vi.fn(async () => ({ replay: false, summary: { xp: 10 }, awardedBadges: [] })),
  activityAttempt: null,
  activityAttemptSet: vi.fn(async () => {}),
  recordActivitySummary: vi.fn(async () => ({ ok: true })),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
  corsHeaders: mocks.corsHeaders,
  jsonResponse: mocks.jsonResponse,
  handleError: mocks.handleError,
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    collection: vi.fn((path) => {
      mocks.collectionPaths.push(path);
      return ({
      orderBy: vi.fn(() => ({
        limit: vi.fn(() => ({ get: mocks.collectionGet })),
      })),
      doc: vi.fn(() => ({ id: 'story-new-1', set: mocks.storyDocSet })),
      });
    }),
    doc: vi.fn((path) => {
      mocks.docPaths.push(path);
      return ({ get: () => mocks.docGet(path), set: mocks.docSet });
    }),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async () => ({
        exists: true,
        data: () => mocks.activityAttempt,
      })),
      set: vi.fn((_ref, patch) => {
        mocks.activityAttempt = { ...mocks.activityAttempt, ...patch };
      }),
    })),
  })),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async () => ({
    targetLanguage: 'en', nativeLanguage: 'es', level: 'A2', profile: {},
  })),
  trackSubdocPath: vi.fn((uid, language, collection, id) => `users/${uid}/languageTracks/${language}/${collection}/${id}`),
}));

vi.mock('../lib/activity-attempts.js', () => ({
  createActivityAttempt: vi.fn(async ({ uid, language, type, sourceId, mode, metadata }) => {
    mocks.activityAttempt = {
      uid, language, type, sourceId, mode, metadata, status: 'open', answers: {},
      expiresAt: new Date(Date.now() + 60000),
    };
    return { attemptId: 'story-attempt-1' };
  }),
  activityAttemptRef: vi.fn(() => ({
    path: 'story-attempts/story-attempt-1',
    get: vi.fn(async () => ({ exists: Boolean(mocks.activityAttempt), data: () => mocks.activityAttempt })),
    set: vi.fn(async (patch) => {
      mocks.activityAttempt = { ...mocks.activityAttempt, ...patch };
      await mocks.activityAttemptSet(patch);
    }),
  })),
  assertOpenActivityAttempt: vi.fn((attempt) => attempt),
}));

vi.mock('../lib/activity-summary.js', () => ({
  recordActivitySummary: mocks.recordActivitySummary,
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: mocks.awardProgressEvent,
  resolveTzOffset: vi.fn(async () => 0),
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  CAFE_TURNS_DAILY_LIMIT: 600,
  RateLimitError: class RateLimitError extends Error {},
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
  chatText: mocks.chatText,
  engineAlias: mocks.engineAlias,
}));

vi.mock('../lib/userProfile.js', () => ({
  getProfile: mocks.getProfile,
  resolveLanguagePrefs: mocks.resolveLanguagePrefs,
}));

vi.mock('../lib/correctness.js', () => ({
  recordCorrectness: mocks.recordCorrectness,
}));

vi.mock('../lib/logger.js', () => ({
  logError: mocks.logError,
  logWarn: mocks.logWarn,
}));

const storyHandler = (await import('../api/story.js')).default;
const storyAnswerHandler = (await import('../api/story/answer.js')).default;
const cafeHandler = (await import('../api/cafe.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.recordActivitySummary.mockResolvedValue({ ok: true });
  mocks.docPaths.length = 0;
  mocks.collectionPaths.length = 0;
  mocks.collectionGet.mockResolvedValue({ docs: [], empty: true });
  mocks.docGet.mockResolvedValue({ exists: true, id: 'story-1', data: () => sampleStory });
  mocks.activityAttempt = {
    uid: 'user-1',
    language: 'en',
    type: 'story',
    mode: 'cafe',
    sourceId: 'story-1',
    status: 'open',
    answers: {},
    metadata: {},
    expiresAt: new Date(Date.now() + 60000),
  };
  mocks.planJSON.mockResolvedValue({ plan: sampleStory, provider: 'glm', model: 'glm-5.3-flash' });
  mocks.chatText.mockResolvedValue({ text: ' Hello there. ', provider: 'glm', model: 'glm-5.3-flash' });
});

describe('/api/story', () => {
  it('generates, caches, and returns a story without changing the success shape', async () => {
    const out = await invoke(storyHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { theme: 'cafe', language: 'en', nativeLanguage: 'es', level: 'A2', force: true },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.source).toBe('generated');
    expect(out.json.story).toEqual(expect.objectContaining({
      id: 'story-new-1',
      title: sampleStory.title,
    }));
    expect(out.json.story).not.toHaveProperty('provider');
    expect(out.json.story).not.toHaveProperty('model');
    expect(mocks.storyDocSet).toHaveBeenCalledWith(expect.objectContaining({
      theme: 'cafe',
      language: 'en',
      level: 'A2',
      generatedAt: 'server-time',
    }));
    expect(mocks.collectionPaths).toContain('storyTemplates/en__es__A2__cafe__general__default__default__legacy/items');
    expect(mocks.activityAttempt.metadata.storyRef).toMatchObject({
      version: 2,
      storyId: 'story-new-1',
      path: 'storyTemplates/en__es__A2__cafe__general__default__default__legacy/items/story-new-1',
    });
  });

  it('returns a retryable story_unavailable response when generation fails', async () => {
    mocks.planJSON.mockRejectedValue(new Error('provider down'));

    const out = await invoke(storyHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { theme: 'cafe', language: 'en', nativeLanguage: 'es', level: 'A2', force: true },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'story_unavailable', retryable: true });
    expect(mocks.logError).toHaveBeenCalledWith('story', 'generation_failed', expect.objectContaining({
      uid: 'user-1',
      language: 'en',
      nativeLanguage: 'es',
      level: 'A2',
      theme: 'cafe',
    }));
  });

  it('rejects malformed generated stories before caching or creating an attempt', async () => {
    mocks.planJSON.mockResolvedValue({
      plan: { ...sampleStory, scenes: [] },
      provider: 'glm',
      model: 'glm-5.3-flash',
    });

    const out = await invoke(storyHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { theme: 'cafe', language: 'en', nativeLanguage: 'es', level: 'A2', force: true },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'story_unavailable', retryable: true });
    expect(mocks.storyDocSet).not.toHaveBeenCalled();
  });
});

describe('/api/story/answer', () => {
  it('grades a story choice and records correctness', async () => {
    const out = await invoke(storyAnswerHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        language: 'en',
        level: 'A2',
        theme: 'cafe',
        storyId: 'story-1',
        attemptId: 'story-attempt-1',
        sceneIndex: 0,
        choiceIndex: 0,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({
      correct: true,
      feedback: 'Natural and polite.',
      correctText: 'Yes, please.',
      correctIndex: 0,
      replay: false,
      firstTryCorrect: true,
    });
    expect(mocks.recordCorrectness).toHaveBeenCalledWith('user-1', {
      source: 'story',
      correct: true,
      language: 'en',
    });
    expect(mocks.docPaths).toContain('storyTemplates/en__es__A2__cafe__general__default__default__legacy/items/story-1');
  });

  it('uses the attempt-owned scoped story ref and only falls back to legacy for an old attempt', async () => {
    const scopedPath = 'storyTemplates/en__es__A2__cafe__a1-coffee__default__default__v3/items/story-1';
    mocks.activityAttempt.metadata = {
      storyRef: {
        version: 2,
        storyId: 'story-1',
        tupleId: 'en__es__A2__cafe__a1-coffee__default__default__v3',
        path: scopedPath,
        identity: {
          language: 'en', nativeLanguage: 'es', level: 'A2', theme: 'cafe',
          topicId: 'a1-coffee', dialect: '', script: '', contentVersion: 'v3',
        },
      },
    };

    const scoped = await invoke(storyAnswerHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        language: 'en', level: 'A2', theme: 'cafe', storyId: 'story-1',
        attemptId: 'story-attempt-1', sceneIndex: 0, choiceIndex: 0,
      },
    });
    expect(scoped.statusCode).toBe(200);
    expect(mocks.docPaths).toContain(scopedPath);
    expect(mocks.docPaths.some((path) => path === 'storyTemplates/en_A2_cafe/items/story-1')).toBe(false);

    mocks.docPaths.length = 0;
    mocks.activityAttempt.answers = {};
    mocks.activityAttempt.metadata = {};
    mocks.docGet.mockImplementation(async (path) => ({
      exists: path === 'storyTemplates/en_A2_cafe/items/story-1',
      id: 'story-1',
      data: () => sampleStory,
    }));
    const legacy = await invoke(storyAnswerHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        language: 'en', level: 'A2', theme: 'cafe', storyId: 'story-1',
        attemptId: 'story-attempt-1', sceneIndex: 0, choiceIndex: 0,
      },
    });
    expect(legacy.statusCode).toBe(200);
    expect(mocks.docPaths).toEqual([
      'storyTemplates/en__es__A2__cafe__general__default__default__legacy/items/story-1',
      'storyTemplates/en_A2_cafe/items/story-1',
    ]);
  });

  it('allows a wrong story choice to be corrected while preserving first-try evidence', async () => {
    const wrong = await invoke(storyAnswerHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        language: 'en',
        level: 'A2',
        theme: 'cafe',
        storyId: 'story-1',
        attemptId: 'story-attempt-1',
        sceneIndex: 0,
        choiceIndex: 1,
        requestId: 'wrong-1',
      },
    });
    const corrected = await invoke(storyAnswerHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        language: 'en',
        level: 'A2',
        theme: 'cafe',
        storyId: 'story-1',
        attemptId: 'story-attempt-1',
        sceneIndex: 0,
        choiceIndex: 0,
        requestId: 'correct-1',
      },
    });
    const wrongReplay = await invoke(storyAnswerHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        language: 'en',
        level: 'A2',
        theme: 'cafe',
        storyId: 'story-1',
        attemptId: 'story-attempt-1',
        sceneIndex: 0,
        choiceIndex: 1,
        requestId: 'wrong-1',
      },
    });

    expect(wrong.json).toMatchObject({ correct: false, firstTryCorrect: false });
    expect(wrong.json).not.toHaveProperty('correctText');
    expect(wrong.json).not.toHaveProperty('correctIndex');
    expect(corrected.json).toMatchObject({ correct: true, firstTryCorrect: false });
    expect(corrected.json).toMatchObject({
      correctText: 'Yes, please.',
      correctIndex: 0,
    });
    expect(wrongReplay.json).toMatchObject({
      correct: false,
      feedback: 'Word order is off.',
      replay: true,
      firstTryCorrect: false,
    });
    expect(wrongReplay.json).not.toHaveProperty('correctText');
    expect(wrongReplay.json).not.toHaveProperty('correctIndex');
    expect(mocks.activityAttempt.answers['0']).toMatchObject({
      correct: true,
      firstTryCorrect: false,
    });
    expect(mocks.activityAttempt.answers['0'].attempts).toHaveLength(2);
    expect(mocks.recordCorrectness).toHaveBeenCalledTimes(1);
    expect(mocks.recordCorrectness).toHaveBeenCalledWith('user-1', {
      source: 'story',
      correct: false,
      language: 'en',
    });
  });

  it('keeps Story completion retryable until its activity summary is saved', async () => {
    mocks.activityAttempt.answers = {
      0: { correct: true, firstTryCorrect: true, attempts: [{ requestId: 'story-answer-1', correct: true }] },
      3: { correct: true, firstTryCorrect: true, attempts: [{ requestId: 'story-answer-2', correct: true }] },
    };
    mocks.recordActivitySummary
      .mockRejectedValueOnce(new Error('summary unavailable'))
      .mockResolvedValueOnce({ ok: true, replay: true });
    const request = {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'complete',
        language: 'en',
        level: 'A2',
        theme: 'cafe',
        storyId: 'story-1',
        attemptId: 'story-attempt-1',
      },
    };

    const failed = await invoke(storyAnswerHandler, request);
    const retried = await invoke(storyAnswerHandler, request);

    expect(failed.statusCode).toBe(503);
    expect(failed.json.error).toBe('activity_persistence_incomplete');
    expect(retried.statusCode).toBe(200);
    expect(retried.json).toMatchObject({ ok: true, replay: true });
    expect(mocks.activityAttempt.status).toBe('submitted');
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(2);
  });
});

describe('/api/cafe', () => {
  it('returns the next persona turn with the existing success shape', async () => {
    const out = await invoke(cafeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        topic: 'coffee',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        requestId: 'cafe-turn-0001',
        expectedTurnCount: 0,
        history: [],
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual(expect.objectContaining({
      speaker: { id: 'sophia', name: 'Sophia', color: '#f72585' },
      partner: { id: 'marco', name: 'Marco', color: '#4895ef' },
      text: 'Hello there.',
      engine: 'fast',
    }));
    expect(typeof out.json.ts).toBe('number');
  });

  it('returns a retryable cafe_unavailable response when providers fail', async () => {
    mocks.chatText.mockRejectedValue(new Error('all providers failed'));

    const out = await invoke(cafeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        topic: 'coffee',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        requestId: 'cafe-turn-failed',
        expectedTurnCount: 0,
        history: [],
      },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'cafe_unavailable', retryable: true });
    expect(mocks.logError).toHaveBeenCalledWith('cafe', 'turn_failed', expect.objectContaining({
      uid: 'user-1',
      language: 'en',
      nativeLanguage: 'es',
      level: 'A2',
      topic: 'coffee',
    }));
  });

  it('returns end-session feedback and records cafe correctness', async () => {
    mocks.planJSON.mockResolvedValueOnce({
      provider: 'glm',
      model: 'glm-5.3-flash',
      plan: {
        score: 0.82,
        correctness: true,
        feedback: 'Clear and polite ordering.',
        nextStep: 'Add one extra detail next time.',
        weakItems: ['article agreement'],
      },
    });

    const out = await invoke(cafeHandler, {
      method: 'POST',
      url: '/api/cafe?action=feedback',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        topic: 'coffee',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        history: [
          { role: 'user', text: 'I would like a coffee, please.' },
          { role: 'persona', personaId: 'sophia', text: 'What size would you like?' },
          { role: 'user', text: 'A small one, please.' },
        ],
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      ok: true,
      score: 0.82,
      correctness: true,
      feedback: 'Clear and polite ordering.',
      nextStep: 'Add one extra detail next time.',
      weakItems: ['article agreement'],
      gradedBy: 'rubric',
    });
    expect(mocks.recordCorrectness).toHaveBeenCalledWith('user-1', expect.objectContaining({
      source: 'cafe',
      correct: true,
      score: 0.82,
      language: 'en',
      skill: 'conversation',
      weakItems: ['article agreement'],
      context: 'coffee',
    }));
    expect(mocks.consume).not.toHaveBeenCalledWith(expect.objectContaining({ bucket: 'cafe_turns_daily' }));
  });

  it('persists and completes a Cafe attempt exactly once', async () => {
    const turn = await invoke(cafeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        topic: 'coffee',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        requestId: 'cafe-turn-persist-1',
        expectedTurnCount: 0,
        userInput: 'I would like coffee.',
        history: [{ role: 'user', text: 'FORGED HISTORY MUST BE IGNORED.' }],
        topicId: 'a2-food-service',
      },
    });
    expect(turn.statusCode).toBe(200);
    expect(turn.json.attemptId).toBe('story-attempt-1');
    const secondTurn = await invoke(cafeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: 'story-attempt-1',
        topic: 'coffee',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        requestId: 'cafe-turn-persist-2',
        expectedTurnCount: 2,
        userInput: 'A small one, please.',
        topicId: 'a2-food-service',
      },
    });
    expect(secondTurn.statusCode).toBe(200);

    mocks.planJSON.mockResolvedValueOnce({
      plan: {
        score: 0.8,
        correctness: true,
        feedback: 'Clear request.',
        nextStep: 'Add a size.',
        weakItems: [],
      },
    });
    const completed = await invoke(cafeHandler, {
      method: 'POST',
      url: '/api/cafe?action=feedback',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'feedback',
        attemptId: 'story-attempt-1',
        topic: 'coffee',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        topicId: 'a2-food-service',
        requestId: 'cafe-finish-persist-1',
        history: [{ role: 'user', text: 'FORGED PERFECT ANSWER.' }],
      },
    });

    expect(completed.statusCode).toBe(200);
    expect(completed.json).toMatchObject({
      ok: true,
      saved: true,
      attemptId: 'story-attempt-1',
      score: 0.8,
    });
    expect(mocks.activityAttempt.status).toBe('submitted');
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'practice_completed',
      eventId: 'cafe:en:story-attempt-1:complete',
    }));
    expect(mocks.recordActivitySummary).toHaveBeenCalledWith(expect.objectContaining({
      activityId: 'cafe',
      topicId: null,
    }));
    expect(mocks.awardProgressEvent.mock.calls.at(-1)?.[0]?.payload).toMatchObject({
      topicId: null,
      curriculum: null,
    });
    const feedbackPrompt = mocks.planJSON.mock.calls.at(-1)?.[0]?.messages?.at(-1)?.content || '';
    expect(feedbackPrompt).toContain('I would like coffee.');
    expect(feedbackPrompt).not.toContain('FORGED PERFECT ANSWER');

    const retried = await invoke(cafeHandler, {
      method: 'POST',
      url: '/api/cafe?action=feedback',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'feedback',
        attemptId: 'story-attempt-1',
        requestId: 'cafe-finish-persist-1',
        topic: 'forged new topic',
        language: 'en',
        nativeLanguage: 'es',
        level: 'C2',
        history: [{ role: 'user', text: 'FORGED RETRY HISTORY.' }],
      },
    });
    expect(retried.statusCode).toBe(200);
    expect(retried.json).toMatchObject({ replay: true, score: 0.8 });
    expect(mocks.planJSON).toHaveBeenCalledTimes(1);
    expect(mocks.recordCorrectness).toHaveBeenCalledTimes(1);
  });

  it('reconciles Cafe completion after a summary failure without reporting false success', async () => {
    mocks.activityAttempt = {
      uid: 'user-1',
      language: 'en',
      type: 'cafe',
      mode: 'roleplay',
      sourceId: 'coffee',
      status: 'open',
      transcript: [
        { role: 'user', text: 'Coffee please.' },
        { role: 'persona', personaId: 'sophia', text: 'What size?' },
        { role: 'user', text: 'A small one, please.' },
      ],
      metadata: { topic: 'coffee', level: 'A2', nativeLanguage: 'es' },
      expiresAt: new Date(Date.now() + 60_000),
    };
    mocks.planJSON.mockResolvedValueOnce({
      plan: {
        score: 0.8,
        correctness: true,
        feedback: 'Clear request.',
        nextStep: 'Add a size.',
        weakItems: [],
      },
    });
    mocks.recordActivitySummary
      .mockRejectedValueOnce(new Error('summary unavailable'))
      .mockResolvedValueOnce({ ok: true, replay: true });
    const request = {
      method: 'POST',
      url: '/api/cafe?action=feedback',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'feedback',
        attemptId: 'story-attempt-1',
        requestId: 'cafe-finish-summary-retry',
        language: 'en',
      },
    };

    const failed = await invoke(cafeHandler, request);
    const retried = await invoke(cafeHandler, request);

    expect(failed.statusCode).toBe(503);
    expect(failed.json.error).toBe('activity_persistence_incomplete');
    expect(retried.statusCode).toBe(200);
    expect(retried.json).toMatchObject({ saved: true, replay: true, score: 0.8 });
    expect(mocks.planJSON).toHaveBeenCalledTimes(1);
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(2);
  });

  it('resumes the same Cafe finish request and reclaims a stale crashed lease', async () => {
    const finishingAttempt = (finishRequestId, finishStartedAtMs) => ({
      uid: 'user-1',
      language: 'en',
      type: 'cafe',
      mode: 'roleplay',
      sourceId: 'coffee',
      status: 'finishing',
      finishRequestId,
      finishStartedAtMs,
      completion: null,
      transcript: [
        { role: 'user', text: 'Coffee please.' },
        { role: 'persona', personaId: 'sophia', text: 'Anything else?' },
        { role: 'user', text: 'That is all, thank you.' },
      ],
      metadata: { topic: 'coffee', level: 'A2', nativeLanguage: 'es' },
      expiresAt: new Date(Date.now() + 60_000),
    });
    mocks.planJSON.mockResolvedValue({
      plan: {
        score: 0.75,
        correctness: true,
        feedback: 'Good recovery.',
        nextStep: 'Add a greeting.',
        weakItems: [],
      },
    });

    mocks.activityAttempt = finishingAttempt('same-finish-request', Date.now());
    const resumed = await invoke(cafeHandler, {
      method: 'POST',
      url: '/api/cafe?action=feedback',
      headers: { authorization: 'Bearer test' },
      body: {
        action: 'feedback',
        attemptId: 'story-attempt-1',
        requestId: 'same-finish-request',
        language: 'en',
      },
    });
    expect(resumed.statusCode).toBe(200);
    expect(resumed.json).toMatchObject({ saved: true, replay: false });

    mocks.activityAttempt = finishingAttempt('crashed-old-request', Date.now() - 31_000);
    const reclaimed = await invoke(cafeHandler, {
      method: 'POST',
      url: '/api/cafe?action=feedback',
      headers: { authorization: 'Bearer test' },
      body: {
        action: 'feedback',
        attemptId: 'story-attempt-1',
        requestId: 'replacement-finish-request',
        language: 'en',
      },
    });
    expect(reclaimed.statusCode).toBe(200);
    expect(reclaimed.json).toMatchObject({ saved: true, replay: false });
    expect(mocks.activityAttempt.finishRequestId).toBe('replacement-finish-request');
  });

  it('consumes unscored server-verified Cafe speech exactly once', async () => {
    mocks.activityAttempt = {
      uid: 'user-1',
      language: 'en',
      type: 'cafe',
      mode: 'roleplay',
      sourceId: 'coffee',
      status: 'open',
      transcript: [],
      turnRequests: {},
      turnVersion: 0,
      metadata: {
        topic: 'coffee',
        level: 'A2',
        nativeLanguage: 'es',
        personas: ['sophia', 'marco'],
      },
      evidence: {
        speechTurns: {
          'cafe-speech-evidence-1': {
            authority: 'pronunciation_api',
            speechVerified: true,
            serverScored: false,
            verificationKind: 'transcription',
            speechDetected: true,
            transcript: 'A small coffee, please.',
            audioDigest: 'private-audio-digest',
            consumed: false,
          },
        },
      },
      expiresAt: new Date(Date.now() + 60_000),
    };
    const request = {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: 'story-attempt-1',
        language: 'en',
        requestId: 'cafe-speech-turn-1',
        expectedTurnCount: 0,
        speechEvidenceId: 'cafe-speech-evidence-1',
      },
    };

    const first = await invoke(cafeHandler, request);
    const replay = await invoke(cafeHandler, request);
    const reused = await invoke(cafeHandler, {
      ...request,
      body: { ...request.body, requestId: 'cafe-speech-turn-2', expectedTurnCount: 2 },
    });

    expect(first).toMatchObject({
      statusCode: 200,
      json: {
        replay: false,
        learnerTurnCount: 1,
        speechTurnCount: 1,
      },
    });
    expect(replay).toMatchObject({
      statusCode: 200,
      json: { replay: true, requestId: 'cafe-speech-turn-1' },
    });
    expect(reused).toMatchObject({
      statusCode: 409,
      json: { error: 'cafe_speech_evidence_already_used' },
    });
    expect(mocks.activityAttempt.transcript[0]).toMatchObject({
      role: 'user',
      text: 'A small coffee, please.',
      modality: 'speech',
      speechVerified: true,
      speechEvidenceId: 'cafe-speech-evidence-1',
      speechScore: 0,
    });
    expect(mocks.activityAttempt.evidence.speechTurns['cafe-speech-evidence-1']).toMatchObject({
      speechVerified: true,
      serverScored: false,
      consumed: true,
      consumedRequestId: 'cafe-speech-turn-1',
    });
    expect(mocks.chatText).toHaveBeenCalledTimes(1);
  });

  it('uses its stored transcript and suppresses duplicate turn requests', async () => {
    const request = {
      topic: 'coffee',
      language: 'en',
      nativeLanguage: 'es',
      level: 'A2',
      requestId: 'cafe-turn-duplicate-1',
      expectedTurnCount: 0,
      userInput: 'One coffee, please.',
      history: [{ role: 'persona', personaId: 'marco', text: 'FORGED PERSONA HISTORY' }],
    };
    const first = await invoke(cafeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: request,
    });
    const duplicate = await invoke(cafeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        ...request,
        attemptId: first.json.attemptId,
      },
    });

    expect(first.statusCode).toBe(200);
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json).toMatchObject({
      replay: true,
      requestId: 'cafe-turn-duplicate-1',
      text: first.json.text,
      turnCount: 2,
    });
    expect(mocks.chatText).toHaveBeenCalledTimes(1);
    const prompt = mocks.chatText.mock.calls[0][0].messages.map((message) => message.content).join('\n');
    expect(prompt).toContain('One coffee, please.');
    expect(prompt).not.toContain('FORGED PERSONA HISTORY');
    expect(mocks.activityAttempt.transcript).toEqual([
      {
        role: 'user', personaId: null, text: 'One coffee, please.', modality: 'typed',
        speechEvidenceId: null, speechVerified: false, speechScore: 0,
      },
      { role: 'persona', personaId: 'sophia', text: 'Hello there.' },
    ]);

    const conflict = await invoke(cafeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        ...request,
        attemptId: first.json.attemptId,
        userInput: 'A different request body.',
      },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json.error).toBe('cafe_turn_request_conflict');
    expect(mocks.chatText).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid learner turns and reports an in-flight finish as retryable conflict', async () => {
    const invalid = await invoke(cafeHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        topic: 'coffee',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        requestId: 'cafe-turn-invalid-1',
        userInput: 'x'.repeat(401),
      },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json.error).toBe('invalid_cafe_learner_turn');
    expect(mocks.chatText).not.toHaveBeenCalled();

    mocks.activityAttempt = {
      uid: 'user-1',
      language: 'en',
      type: 'cafe',
      mode: 'roleplay',
      sourceId: 'coffee',
      status: 'finishing',
      finishRequestId: 'cafe-finish-in-flight',
      finishStartedAtMs: Date.now(),
      completion: null,
      transcript: [
        { role: 'user', text: 'Coffee please.' },
        { role: 'persona', personaId: 'sophia', text: 'Anything else?' },
        { role: 'user', text: 'That is all, thank you.' },
      ],
      metadata: { topic: 'coffee', level: 'A2', nativeLanguage: 'es' },
      expiresAt: new Date(Date.now() + 60_000),
    };
    const finishing = await invoke(cafeHandler, {
      method: 'POST',
      url: '/api/cafe?action=feedback',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'feedback',
        attemptId: 'story-attempt-1',
        requestId: 'different-cafe-finish-request',
        language: 'en',
      },
    });
    expect(finishing.statusCode).toBe(409);
    expect(finishing.json.error).toBe('cafe_finish_request_conflict');
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });

  it('rejects Cafe completion until the learner contributes two turns', async () => {
    mocks.activityAttempt = {
      uid: 'user-1',
      language: 'en',
      type: 'cafe',
      mode: 'roleplay',
      sourceId: 'coffee',
      status: 'open',
      transcript: [{ role: 'user', text: 'Coffee please.' }],
      metadata: { topic: 'coffee', level: 'A2', nativeLanguage: 'es' },
      expiresAt: new Date(Date.now() + 60_000),
    };
    const out = await invoke(cafeHandler, {
      method: 'POST',
      url: '/api/cafe?action=feedback',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'feedback',
        attemptId: 'story-attempt-1',
        requestId: 'cafe-finish-too-early',
        language: 'en',
      },
    });
    expect(out.statusCode).toBe(409);
    expect(out.json.error).toBe('cafe_minimum_participation_required');
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });
});
