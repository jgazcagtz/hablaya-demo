import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';
import { buildCurriculumFallbackPlan, topicsForLevel } from '../lib/curriculum.js';

const sampleItems = [{
  id: 'ctx-1',
  prompt: 'Choose the natural answer.',
  answer: 'I would like coffee.',
  options: ['I would like coffee.', 'I coffee would like.'],
  sentence: 'I would like coffee.',
  nativeTranslation: 'Quisiera cafe.',
  explanation: 'Natural word order.',
  audioText: 'I would like coffee.',
  difficulty: 'A2',
}];

function typedPracticeItems(pattern = ['listen', 'choice', 'pronunciation', 'save'], prefix = 'practice') {
  return pattern.map((responseType, index) => {
    const answer = `${prefix} target ${index + 1}`;
    const graded = responseType === 'listen' || responseType === 'choice';
    return {
      id: `${prefix}-${index + 1}`,
      prompt: responseType === 'listen'
        ? `Escucha y elige el significado ${index + 1}.`
        : `Completa la tarea ${index + 1}.`,
      answer,
      options: graded ? [answer, `${prefix} distractor ${index + 1}`] : [],
      sentence: answer,
      nativeTranslation: `Significado ${index + 1}`,
      explanation: `Explicacion ${index + 1}`,
      audioText: answer,
      difficulty: 'A2',
      responseType,
    };
  });
}

const masteryItems = [
  {
    id: 'mastery-1', prompt: 'Elige una presentacion personal.', answer: 'My name is Ana.',
    options: ['My name is Ana.', 'Her name Ana.', 'I Ana name.'], sentence: 'My name is Ana.',
    nativeTranslation: 'Me llamo Ana.', explanation: 'Presentacion personal.', audioText: 'My name is Ana.', difficulty: 'A1',
    responseType: 'listen_choice', evidenceRole: 'receptive', skill: 'listening', acceptedAnswers: ['My name is Ana.'], rubric: '',
  },
  {
    id: 'mastery-2', prompt: 'Que frase presenta a tu hermana?', answer: 'This is my sister.',
    options: ['This is my brother.', 'This is my sister.', 'She sister is.'], sentence: 'This is my sister.',
    nativeTranslation: 'Esta es mi hermana.', explanation: 'Presentar a un familiar.', audioText: 'This is my sister.', difficulty: 'A1',
    responseType: 'typed_recall', evidenceRole: 'retrieval', skill: 'writing', acceptedAnswers: ['This is my sister.'], rubric: '',
  },
  {
    id: 'mastery-3', prompt: 'Selecciona una pregunta personal basica.', answer: 'Where do you live?',
    options: ['How old you?', 'Where you live is?', 'Where do you live?'], sentence: 'Where do you live?',
    nativeTranslation: 'Donde vives?', explanation: 'Pregunta con auxiliar.', audioText: 'Where do you live?', difficulty: 'A1',
    responseType: 'productive', evidenceRole: 'productive', skill: 'speaking', acceptedAnswers: ['Where do you live?'], rubric: 'Produces a clear basic personal question.',
  },
  {
    id: 'mastery-4', prompt: 'Presenta a otra persona en una situacion nueva.', answer: 'This is my friend Luis.',
    options: [], sentence: 'This is my friend Luis.', nativeTranslation: 'Este es mi amigo Luis.',
    explanation: 'Transferencia a una persona nueva.', audioText: 'This is my friend Luis.', difficulty: 'A1',
    responseType: 'productive', evidenceRole: 'transfer', skill: 'speaking', acceptedAnswers: ['This is my friend Luis.'], rubric: 'Introduces another person clearly and naturally.',
  },
];

const a1Topics = topicsForLevel('A1');
const levelMasteryItems = a1Topics.map((topic, index) => ({
  ...masteryItems[index % masteryItems.length],
  id: `band-${index + 1}`,
  topicId: topic.topicId,
  skill: ['listening', 'grammar', 'speaking', 'pronunciation', 'reading', 'vocab'][index],
  evidenceRole: ['receptive', 'retrieval', 'productive', 'transfer', 'retrieval', 'productive'][index],
  responseType: ['listen_choice', 'typed_recall', 'productive', 'productive', 'typed_recall', 'productive'][index],
  options: index === 0
    ? ['My name is Ana.', 'Her name Ana.', 'I Ana name.']
    : [],
  rubric: [2, 3, 5].includes(index) ? 'Demonstrates the assigned band can-do.' : '',
}));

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
  docGet: vi.fn(async () => ({ exists: false, data: () => ({}) })),
  docSet: vi.fn(async () => {}),
  docs: new Map(),
  consume: vi.fn(async () => {}),
  consumeIPSafe: vi.fn(async () => {}),
  planJSON: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  awardProgressEvent: vi.fn(async () => ({ replay: false, summary: { xp: 20 }, awardedBadges: [] })),
  resolveTzOffset: vi.fn(async () => 0),
}));

function snapshot(path) {
  if (!mocks.docs.has(path)) return null;
  return { exists: true, data: () => mocks.docs.get(path) };
}

function setStored(path, data, opts = {}) {
  const next = opts?.merge ? { ...(mocks.docs.get(path) || {}), ...data } : { ...data };
  mocks.docs.set(path, next);
}

function collectionSnapshot(path) {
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
}

function docRef(path) {
  return {
    path,
    get: vi.fn(async () => snapshot(path) || mocks.docGet()),
    set: vi.fn(async (data, opts) => {
      setStored(path, data, opts);
      return mocks.docSet(data, opts);
    }),
  };
}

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
    doc: vi.fn((path) => docRef(path)),
    collection: vi.fn((path) => ({
      path,
      get: vi.fn(async () => collectionSnapshot(path)),
    })),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async (ref) => snapshot(ref.path) || { exists: false, data: () => ({}) }),
      set: vi.fn((ref, data, opts) => setStored(ref.path, data, opts)),
    })),
  })),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, input = {}) => ({
    targetLanguage: input.targetLanguage || 'en',
    nativeLanguage: input.nativeLanguage || 'es',
    level: input.level || 'A2',
    profile: { displayName: 'Learner' },
  })),
  trackSubdocPath: vi.fn((uid, language, collection, docId) =>
    `users/${uid}/languageTracks/${language}/${collection}/${docId}`),
  trackCollectionPath: vi.fn((uid, language, collection) =>
    `users/${uid}/languageTracks/${language}/${collection}`),
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: mocks.awardProgressEvent,
  resolveTzOffset: mocks.resolveTzOffset,
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
}));

vi.mock('../lib/logger.js', () => ({
  logError: mocks.logError,
  logWarn: mocks.logWarn,
}));

const drillsModule = await import('../api/drills.js');
const drillsHandler = drillsModule.default;
const drillsTest = drillsModule.__drillsTest;

function seedLevelCheckpointReadiness(masteredTopics = 6) {
  mocks.docs.set('users/user-1/languageTracks/en/plan/current', {
    targetLanguage: 'en',
    level: 'A1',
    units: [],
  });
  a1Topics.slice(0, masteredTopics).forEach((topic) => {
    mocks.docs.set(`users/user-1/languageTracks/en/curriculumProgress/${topic.topicId}`, {
      topicId: topic.topicId,
      unlocked: true,
      unlockEvidenceVersion: 1,
    });
  });
}

function seedTopicMasteryReady(topicIndex = 0) {
  const plan = buildCurriculumFallbackPlan({
    nativeLanguage: 'es',
    targetLanguage: 'en',
    level: 'A1',
  });
  mocks.docs.set('users/user-1/languageTracks/en/plan/current', plan);
  for (const topic of plan.curriculum.topics.slice(0, topicIndex)) {
    mocks.docs.set(`users/user-1/languageTracks/en/curriculumProgress/${topic.topicId}`, {
      topicId: topic.topicId,
      unlocked: true,
      unlockEvidenceVersion: 1,
    });
  }
  const topic = plan.curriculum.topics[topicIndex];
  const missions = Object.fromEntries(Object.entries(topic.missionRequirements || {})
    .filter(([key]) => key !== 'masteryCheck')
    .map(([key, required]) => [key, Number(required) || 0]));
  mocks.docs.set(`users/user-1/languageTracks/en/curriculumProgress/${topic.topicId}`, {
    topicId: topic.topicId,
    missions,
    attempts: 1,
  });
  return {
    plan,
    topic,
    lesson: plan.units[topicIndex].lessons[0],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docGet.mockResolvedValue({ exists: false, data: () => ({}) });
  mocks.docs.clear();
  mocks.planJSON.mockImplementation(async ({ messages = [] } = {}) => {
    const prompt = messages.map((message) => message.content).join('\n');
    const match = prompt.match(/responseSequence:\s*(\[[^\n]+\])/);
    const pattern = match ? JSON.parse(match[1]) : null;
    return {
      provider: 'glm',
      model: 'glm-5.3-flash',
      plan: { items: pattern ? typedPracticeItems(pattern) : sampleItems },
    };
  });
});

describe('/api/drills', () => {
  it('generates structured drill items with the public response shape', async () => {
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'game_round',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        mode: 'context',
        seedWords: ['coffee'],
        count: 3,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      attemptId: expect.any(String),
      items: [expect.objectContaining({ id: 'ctx-1', prompt: 'Choose the natural answer.' })],
      provider: 'glm', cached: false,
    });
    expect(out.json.items[0]).not.toHaveProperty('answer');
    expect(out.json.items[0]).not.toHaveProperty('explanation');
    expect(mocks.planJSON).toHaveBeenCalledWith(expect.objectContaining({
      requested: 'glm',
      maxTokens: 2200,
      timeoutMs: 30000,
    }));
    expect(mocks.docSet).toHaveBeenCalledWith(expect.objectContaining({
      items: sampleItems,
      provider: 'glm',
      kind: 'game_round',
      language: 'en',
      nativeLanguage: 'es',
      level: 'A2',
      generatedAt: 'server-time',
    }), { merge: true });
  });

  it('passes mode-specific guidance for expanded game and practice drill modes', async () => {
    const gameOut = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'game_round',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        mode: 'grammar_fix',
        seedWords: ['coffee'],
        count: 2,
      },
    });

    const practiceOut = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        mode: 'travel_survival',
        seedWords: ['hotel'],
        count: 2,
      },
    });

    const starterOut = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'vocab_enrichment',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        mode: 'starter_pack',
        count: 2,
      },
    });

    expect(gameOut.statusCode).toBe(200);
    expect(practiceOut.statusCode).toBe(200);
    expect(starterOut.statusCode).toBe(200);
    const calls = mocks.planJSON.mock.calls.map(([arg]) => arg);
    expect(calls[0].messages[0].content).toContain('Mode focus: grammar repair.');
    expect(calls[0].messages[1].content).toContain('mode: grammar_fix');
    expect(calls[1].messages[0].content).toContain('Mode focus: travel survival.');
    expect(calls[1].messages[1].content).toContain('mode: travel_survival');
    expect(calls[1].messages[1].content).toContain('responseSequence: ["listen","choice","pronunciation","save","choice"]');
    expect(practiceOut.json.items.map((item) => item.responseType))
      .toEqual(['listen', 'choice', 'pronunciation', 'save', 'choice']);
    const publicChoice = practiceOut.json.items.find((item) => item.responseType === 'choice');
    expect(publicChoice).toMatchObject({ sentence: '', audioText: '', nativeTranslation: '' });
    expect(publicChoice).not.toHaveProperty('answer');
    expect(calls[2].messages[0].content).toContain('Mode focus: starter vocabulary.');
    expect(calls[2].messages[1].content).toContain('mode: starter_pack');
  });

  it('rejects a generated Practice sequence instead of coercing generic choice rows by position', async () => {
    const contract = drillsTest.practiceContractFor('daily_warmup');
    const genericRows = Array.from({ length: contract.pattern.length }, (_, index) => ({
      ...sampleItems[0],
      id: `generic-${index + 1}`,
      responseType: 'choice',
    }));
    expect(drillsTest.validPracticeComposition(
      drillsTest.applyPracticeContract(genericRows, contract),
      contract,
    )).toBe(false);
    mocks.planJSON.mockResolvedValue({
      provider: 'glm',
      model: 'glm-5.3-flash',
      plan: { items: genericRows },
    });

    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        mode: 'daily_warmup',
      },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'drills_unavailable', retryable: true });
  });

  it('sources Mistake Remix seeds from the active track activity summary', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/activitySummary/current', {
      recent: [
        { weakItems: ['platform', 'train ticket'] },
        { weakItems: ['platform', 'missed connection'] },
      ],
    });

    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        mode: 'mistake_remix',
        activityId: 'mistake-remix',
        seedWords: ['client fallback'],
        count: 4,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      adaptation: { source: 'activity_summary', weakItemCount: 3 },
      contract: {
        activityId: 'mistake-remix',
        skill: 'vocab',
        requires: { audio: 1, graded: 3, pronunciation: 1 },
      },
    });
    const prompt = mocks.planJSON.mock.calls.at(-1)[0].messages.map((message) => message.content).join('\n');
    expect(prompt).toContain('platform');
    expect(prompt).toContain('train ticket');
    expect(prompt).not.toContain('client fallback');
  });

  it('returns cached drill items without consuming provider budget', async () => {
    mocks.docGet.mockResolvedValue({
      exists: true,
      data: () => ({ items: typedPracticeItems(), provider: 'deepseek' }),
    });

    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { kind: 'mixed_practice', language: 'en', nativeLanguage: 'es' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      attemptId: expect.any(String),
      items: expect.arrayContaining([expect.objectContaining({ id: 'practice-1', responseType: 'listen' })]),
      provider: 'deepseek', cached: true,
    });
    expect(out.json.items[0]).not.toHaveProperty('answer');
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });

  it('rejects unknown drill kinds', async () => {
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { kind: 'chat_turn', language: 'en', nativeLanguage: 'es' },
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'invalid_kind' });
  });

  it('returns a stable retryable error when providers fail', async () => {
    mocks.planJSON.mockRejectedValue(new Error('provider stack with secret payload'));

    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { kind: 'game_round', language: 'en', nativeLanguage: 'es', mode: 'context' },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'drills_unavailable', retryable: true });
    expect(JSON.stringify(out.json)).not.toContain('secret');
    expect(mocks.logError).toHaveBeenCalledWith('drills', 'generation_failed', expect.objectContaining({
      uid: 'user-1',
      kind: 'game_round',
      mode: 'context',
      language: 'en',
      nativeLanguage: 'es',
    }));
  });

  it('requires canonical topic context and returns a redacted multimodal mastery attempt', async () => {
    const invalid = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { kind: 'mixed_practice', mode: 'mastery_check', language: 'en', nativeLanguage: 'es', count: 5 },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json).toEqual({ error: 'invalid_mastery_context' });

    mocks.planJSON.mockResolvedValue({ provider: 'glm', model: 'test', plan: { items: masteryItems } });
    const ready = seedTopicMasteryReady();
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice', mode: 'mastery_check', language: 'en', nativeLanguage: 'es',
        level: 'A1', topicId: ready.topic.topicId, lessonId: ready.lesson.id, count: 5,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.attemptId).toMatch(/^[a-zA-Z0-9_-]{16,80}$/);
    expect(out.json.items).toHaveLength(4);
    expect(out.json.items.map((item) => item.evidenceRole)).toEqual(['receptive', 'retrieval', 'productive', 'transfer']);
    expect(out.json.items.every((item) => !('answer' in item) && !('rubric' in item) && !('acceptedAnswers' in item))).toBe(true);
    expect(out.json.items[0].options).toHaveLength(3);
    expect(out.json.items.slice(1).every((item) => item.options.length === 0)).toBe(true);
    expect(mocks.planJSON.mock.calls.at(-1)[0].messages[0].content).toContain('genuine topic-bound multimodal mastery');
    expect(mocks.docSet).toHaveBeenCalledWith(expect.objectContaining({
      uid: 'user-1', status: 'open', items: expect.arrayContaining([expect.objectContaining({ answer: 'My name is Ana.' })]),
    }), undefined);
  });

  it('fails mastery closed when generated evidence is revealing or insufficient', async () => {
    const ready = seedTopicMasteryReady();
    mocks.planJSON.mockResolvedValue({
      provider: 'glm', model: 'test', plan: { items: [
        { ...masteryItems[0], prompt: `Elige: ${masteryItems[0].answer}` },
        masteryItems[1], masteryItems[2],
      ] },
    });
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice', mode: 'mastery_check', language: 'en', nativeLanguage: 'es',
        level: 'A1', topicId: ready.topic.topicId, lessonId: ready.lesson.id, count: 5,
      },
    });
    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'drills_unavailable', retryable: true });
    expect(mocks.docSet.mock.calls.some(([data]) => Array.isArray(data?.items))).toBe(false);
  });

  it('rejects a locked future topic mastery check before generation or attempt creation', async () => {
    const { plan } = seedTopicMasteryReady(0);
    const futureTopic = plan.curriculum.topics[1];
    const futureLesson = plan.units[1].lessons[0];
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice',
        mode: 'mastery_check',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A1',
        topicId: futureTopic.topicId,
        lessonId: futureLesson.id,
        count: 5,
      },
    });

    expect(out.statusCode).toBe(409);
    expect(out.json).toEqual({
      error: 'mastery_checkpoint_locked',
      reason: 'topic_locked',
    });
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect([...mocks.docs.keys()].some((path) => path.includes('/masteryAttempts/'))).toBe(false);
  });

  it('rejects topic mastery before the required missions are complete', async () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    mocks.docs.set('users/user-1/languageTracks/en/plan/current', plan);
    const topic = plan.curriculum.topics[0];
    const lesson = plan.units[0].lessons[0];
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice',
        mode: 'mastery_check',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A1',
        topicId: topic.topicId,
        lessonId: lesson.id,
        count: 5,
      },
    });

    expect(out.statusCode).toBe(409);
    expect(out.json).toEqual({
      error: 'mastery_checkpoint_locked',
      reason: 'mastery_checkpoint_locked',
    });
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });

  it('locks the CEFR band checkpoint until all six server-side topic records are mastered', async () => {
    seedLevelCheckpointReadiness(5);
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice',
        mode: 'mastery_check',
        scope: 'level',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A1',
      },
    });

    expect(out.statusCode).toBe(409);
    expect(out.json).toEqual({
      error: 'level_checkpoint_locked',
      masteredTopics: 5,
      requiredTopics: 6,
    });
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });

  it('does not count out-of-order raw unlock flags toward band readiness', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
    });
    const progressRows = plan.curriculum.topics.slice(1).map((topic) => ({
      topicId: topic.topicId,
      unlocked: true,
      unlockEvidenceVersion: 1,
    }));

    expect(drillsTest.levelCheckpointContext({
      plan,
      progressRows,
      level: 'A1',
    })).toMatchObject({
      ready: false,
      error: 'level_checkpoint_locked',
      masteredTopics: 0,
      requiredTopics: 6,
    });
  });

  it('creates a private six-topic CEFR band checkpoint only after readiness is confirmed', async () => {
    seedLevelCheckpointReadiness(6);
    const normalizedBandItems = drillsTest.normalizeItems(levelMasteryItems, {
      count: 6,
      level: 'A1',
      mastery: true,
      language: 'en',
    });
    expect(normalizedBandItems).toHaveLength(6);
    expect(drillsTest.validMasteryComposition(normalizedBandItems, {
      scope: 'level',
      topicIds: a1Topics.map((topic) => topic.topicId),
      skillTargets: [...new Set(a1Topics.flatMap((topic) => topic.skillTargets))],
    })).toBe(true);
    mocks.planJSON.mockResolvedValue({
      provider: 'glm',
      model: 'test',
      plan: { items: levelMasteryItems },
    });
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice',
        mode: 'mastery_check',
        scope: 'level',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A1',
        count: 4,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      scope: 'level',
      level: 'A1',
      items: expect.arrayContaining([
        expect.objectContaining({ topicId: a1Topics[0].topicId }),
      ]),
    });
    expect(out.json.items).toHaveLength(6);
    expect(out.json.items.every((item) => !('answer' in item)
      && !('acceptedAnswers' in item)
      && !('rubric' in item))).toBe(true);
    expect(out.json.items[0]).toMatchObject({
      responseType: 'listen_choice',
      audioText: '',
      nativeTranslation: '',
      audioAvailable: true,
    });
    const attempt = [...mocks.docs.entries()]
      .find(([path]) => path.startsWith('users/user-1/languageTracks/en/masteryAttempts/'))?.[1];
    expect(attempt).toMatchObject({
      scope: 'level',
      checkpointScope: 'level',
      level: 'A1',
      topicId: null,
      topicIds: a1Topics.map((topic) => topic.topicId),
      items: expect.arrayContaining([
        expect.objectContaining({
          topicId: a1Topics[0].topicId,
          answer: expect.any(String),
        }),
      ]),
      contractVersion: 2,
      requiredEvidence: { audioItemIds: ['band-1'] },
      evidence: { audioItems: {} },
    });
    const prompt = mocks.planJSON.mock.calls.at(-1)[0].messages.map((message) => message.content).join('\n');
    expect(prompt).toContain('Checkpoint scope: full A1 CEFR band');
    expect(prompt).toContain(a1Topics[5].topicId);
  });

  it('does not issue another CEFR band attempt after a persisted pass', async () => {
    seedLevelCheckpointReadiness(6);
    mocks.docs.set('users/user-1/languageTracks/en/levelCheckpoints/A1', {
      level: 'A1',
      passed: true,
      score: 0.88,
      itemCount: 6,
      evidenceVersion: 1,
    });
    const out = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        kind: 'mixed_practice',
        mode: 'mastery_check',
        scope: 'level',
        language: 'en',
        nativeLanguage: 'es',
        level: 'A1',
      },
    });

    expect(out.statusCode).toBe(409);
    expect(out.json.error).toBe('level_checkpoint_already_passed');
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });

  it('recycles ordinary wrong practice choices into canonical outcomes and the next action', async () => {
    const contract = drillsTest.practiceContractFor('grammar_repair');
    const items = drillsTest.applyPracticeContract(typedPracticeItems(contract.pattern, 'repair'), contract);
    const choiceItems = items.filter((item) => item.responseType === 'choice');
    expect(choiceItems).toHaveLength(2);
    const attemptId = 'grammar-repair-outcome-1';
    const path = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
    mocks.docs.set(path, {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'practice',
      sourceId: 'grammar_repair',
      mode: 'grammar_repair',
      status: 'open',
      items,
      answers: {},
      evidence: {},
      metadata: { activityId: 'grammar-repair', contract, contractVersion: contract.version, level: 'A2' },
      expiresAt: new Date(Date.now() + 60_000),
    });

    const wrong = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'answer', attemptId, language: 'en', itemId: choiceItems[0].id,
        response: 'definitely not the target',
      },
    });
    const correct = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'answer', attemptId, language: 'en', itemId: choiceItems[1].id,
        response: choiceItems[1].answer,
      },
    });
    expect(wrong.json.correct).toBe(false);
    expect(correct.json.correct).toBe(true);
    const conflictingReplay = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'answer', attemptId, language: 'en', itemId: choiceItems[0].id,
        response: choiceItems[0].answer,
        requestId: `answer:${choiceItems[0].id}:definitely-not-the-target`,
      },
    });
    expect(conflictingReplay.statusCode).toBe(409);
    expect(conflictingReplay.json.error).toBe('practice_answer_request_conflict');
    const repaired = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'answer', attemptId, language: 'en', itemId: choiceItems[0].id,
        response: choiceItems[0].answer,
        requestId: 'repair-choice-1',
      },
    });
    expect(repaired.json).toMatchObject({ correct: true, firstTryCorrect: false, repaired: true });

    const pronunciationItem = items.find((item) => item.responseType === 'pronunciation');
    const saveItem = items.find((item) => item.responseType === 'save');
    const answeredAttempt = mocks.docs.get(path);
    mocks.docs.set(path, {
      ...answeredAttempt,
      evidence: {
        ...(answeredAttempt.evidence || {}),
        pronunciationItems: {
          [pronunciationItem.id]: { score: 0.8, requestId: 'grammar-pronunciation-1', recordedAtMs: Date.now() },
        },
        pronunciationRequests: {
          'grammar-pronunciation-1': { itemId: pronunciationItem.id, score: 0.8 },
        },
        savedItems: { [saveItem.id]: Date.now() },
      },
    });

    const complete = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { action: 'complete', attemptId, language: 'en', xp: 999_999 },
    });

    expect(complete.statusCode).toBe(200);
    expect(complete.json.learning).toMatchObject({
      outcomeVersion: 1,
      persisted: true,
      persistedCount: 2,
      newCount: 2,
      weakItems: [choiceItems[0].answer],
      nextActionEligible: true,
    });
    const outcomeRows = [...mocks.docs.entries()]
      .filter(([docPath]) => docPath.includes('/learningItemOutcomes/'))
      .map(([, value]) => value);
    expect(outcomeRows).toHaveLength(2);
    expect(outcomeRows.find((row) => row.itemId === choiceItems[0].id)).toMatchObject({
      firstTryCorrect: false,
      correct: true,
      repairResult: 'repaired',
      weakItem: choiceItems[0].answer,
    });
    expect(JSON.stringify(outcomeRows)).not.toMatch(/definitely not the target|private@example\.com|"xp"/i);
    expect(mocks.docs.get('users/user-1/languageTracks/en/activitySummary/current').recent[0]).toMatchObject({
      activityId: 'grammar-repair',
      weakItems: [choiceItems[0].answer],
      learningOutcomeCount: 2,
      learningOutcomeVersion: 1,
      nextActionEligible: true,
    });
    expect(mocks.awardProgressEvent.mock.calls.at(-1)[0].payload).not.toHaveProperty('xp');
  });

  it('defines response-specific contracts and allows Shadow Studio to complete from audio plus pronunciation evidence', async () => {
    const contract = drillsTest.practiceContractFor('shadow_studio');
    expect(contract).toMatchObject({
      activityId: 'shadow-studio',
      skill: 'pronunciation',
      skillDelta: 3,
      requires: { audio: 2, pronunciation: 1 },
    });
    const items = drillsTest.applyPracticeContract(typedPracticeItems(contract.pattern, 'shadow'), contract);
    const attemptId = 'shadow-attempt-1';
    const path = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
    mocks.docs.set(path, {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'practice',
      sourceId: 'shadow_studio',
      mode: 'shadow_studio',
      status: 'open',
      items,
      answers: {},
      evidence: {},
      metadata: { activityId: 'shadow-studio', contract, contractVersion: contract.version },
      expiresAt: new Date(Date.now() + 60_000),
    });

    const forgedAudio = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'evidence',
        kind: 'audio_played',
        evidenceId: 'audio:shadow-1',
        attemptId,
        itemId: 'shadow-1',
        language: 'en',
      },
    });
    expect(forgedAudio.statusCode).toBe(409);
    expect(forgedAudio.json.error).toBe('practice_audio_stream_required');
    mocks.docs.set(path, {
      ...mocks.docs.get(path),
      evidence: {
        audioIssuedItems: {
          'shadow-1': Date.now(),
          'shadow-3': Date.now(),
        },
      },
    });
    for (const itemId of ['shadow-1', 'shadow-3']) {
      const completedAudio = await invoke(drillsHandler, {
        method: 'POST',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {
          action: 'evidence',
          kind: 'audio_played',
          evidenceId: `audio:${itemId}`,
          attemptId,
          itemId,
          language: 'en',
        },
      });
      expect(completedAudio).toMatchObject({ statusCode: 200, json: { ok: true } });
      const listenItem = items.find((item) => item.id === itemId);
      const comprehension = await invoke(drillsHandler, {
        method: 'POST',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {
          action: 'answer',
          attemptId,
          itemId,
          language: 'en',
          response: listenItem.answer,
          requestId: `listen-answer:${itemId}`,
        },
      });
      expect(comprehension).toMatchObject({ statusCode: 200, json: { correct: true } });
    }
    const forgedPronunciation = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'evidence',
        kind: 'pronunciation_scored',
        evidenceId: 'pronunciation:shadow-2',
        requestId: 'pronunciation-shadow-2',
        attemptId,
        itemId: 'shadow-2',
        language: 'en',
        score: 0.82,
        weakWords: ['forged-client-word'],
      },
    });
    expect(forgedPronunciation.statusCode).toBe(400);
    expect(forgedPronunciation.json.error).toBe('practice_pronunciation_must_be_server_scored');
    const shadowAttempt = mocks.docs.get(path);
    mocks.docs.set(path, {
      ...shadowAttempt,
      evidence: {
        ...(shadowAttempt.evidence || {}),
        pronunciationItems: {
          'shadow-2': {
            score: 0.82,
            requestId: 'pronunciation-shadow-2',
            weakWords: ['phrase'],
            recordedAtMs: Date.now(),
          },
        },
        pronunciationRequests: {
          'pronunciation-shadow-2': {
            itemId: 'shadow-2',
            score: 0.82,
            weakWords: ['phrase'],
          },
        },
        weakWords: ['phrase'],
      },
    });
    const saveItem = items.find((item) => item.responseType === 'save');
    const saved = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'evidence',
        kind: 'word_saved',
        evidenceId: `save:${saveItem.id}`,
        attemptId,
        itemId: saveItem.id,
        language: 'en',
      },
    });
    expect(saved).toMatchObject({ statusCode: 200, json: { ok: true } });

    const complete = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'complete',
        attemptId,
        language: 'en',
        courseRunId: 'course-run-practice-1',
        source: 'topic_quest',
        questStep: 'practice',
        canDoId: 'can-do-coffee-1',
      },
    });
    expect(complete.statusCode).toBe(200);
    expect(complete.json).toMatchObject({
      ok: true,
      answeredCount: 2,
      skill: 'pronunciation',
      skillDelta: 3,
      evidence: { playCount: 2, recordCount: 1 },
    });
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'practice_completed',
      eventId: `practice:en:${attemptId}`,
      payload: expect.objectContaining({ skill: 'pronunciation', skillDelta: 3 }),
    }));
  });

  it('registers Clip Coach phrases as canonical attempt items before grading and completion', async () => {
    const contract = drillsTest.practiceContractFor('clip_coach');
    const attemptId = 'clip-attempt-1';
    const path = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
    mocks.docs.set(path, {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'practice',
      sourceId: 'clip_coach',
      mode: 'clip_coach',
      status: 'open',
      items: drillsTest.applyPracticeContract(sampleItems, contract),
      answers: {},
      evidence: {
        eventIds: { 'audio:old-item': Date.now() },
        audioItems: { 'old-item': Date.now() },
        pronunciationItems: { 'old-item': { score: 1 } },
      },
      curriculum: { topicId: 'a1-self-family', lessonId: 'lesson-1' },
      metadata: {
        activityId: 'clip-coach',
        contract,
        contractVersion: 2,
        courseContext: {
          topicId: 'a1-self-family',
          lessonId: 'lesson-1',
          canDoId: 'a1-self-family:can-do:1',
          courseRunId: 'topic-quest:a1-self-family:lesson-1',
          source: 'topic_quest',
          questStep: 'retrieve',
          verified: true,
          creditAuthorized: true,
          curriculum: { topicId: 'a1-self-family', lessonId: 'lesson-1' },
        },
      },
      mediaTranscriptions: {
        'clip-transcription-1': {
          requestId: 'clip-transcription-1',
          text: 'Could I have a coffee? Where is the station? Thank you very much.',
          phrases: ['Could I have a coffee?', 'Where is the station?', 'Thank you very much.'],
          language: 'en',
        },
      },
      expiresAt: new Date(Date.now() + 60_000),
    });

    const registered = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'clip_items',
        attemptId,
        language: 'en',
        transcriptionId: 'clip-transcription-1',
        phrases: ['FORGED CLIENT PHRASE'],
      },
    });
    expect(registered.statusCode).toBe(200);
    expect(registered.json.items).toHaveLength(4);
    const stored = mocks.docs.get(path);
    expect(stored.evidence.mediaTranscribed).toBe(true);
    expect(stored.evidence.audioItems).toEqual({});
    expect(stored.evidence.pronunciationItems).toEqual({});
    expect(stored.items.every((item) => item.id.startsWith('clip-'))).toBe(true);
    expect(stored.items.some((item) => item.answer === 'FORGED CLIENT PHRASE')).toBe(false);
    expect(stored.items.some((item) => item.answer === 'Could I have a coffee?')).toBe(true);

    const invalidAnswer = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'answer',
        attemptId,
        language: 'en',
        itemId: stored.items[0].id,
        response: stored.items[0].answer,
      },
    });
    expect(invalidAnswer.statusCode).toBe(409);
    expect(invalidAnswer.json.error).toBe('practice_listen_first');

    const invalidEvidence = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'evidence',
        attemptId,
        language: 'en',
        kind: 'audio_played',
        itemId: stored.items[1].id,
        evidenceId: 'clip-audio-wrong-role',
      },
    });
    expect(invalidEvidence.statusCode).toBe(400);
    expect(invalidEvidence.json.error).toBe('invalid_practice_evidence_role');

    const choiceItem = stored.items[1];
    const answer = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'answer',
        attemptId,
        language: 'en',
        itemId: choiceItem.id,
        response: choiceItem.answer,
      },
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.json.correct).toBe(true);

    const afterAnswer = mocks.docs.get(path);
    mocks.docs.set(path, {
      ...afterAnswer,
      evidence: {
        ...(afterAnswer.evidence || {}),
        eventIds: {
          ...(afterAnswer.evidence?.eventIds || {}),
          'audio:clip-1': Date.now(),
        },
        audioItems: {
          ...(afterAnswer.evidence?.audioItems || {}),
          [stored.items[0].id]: Date.now(),
        },
      },
    });
    const listenAnswer = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'answer',
        attemptId,
        language: 'en',
        itemId: stored.items[0].id,
        response: stored.items[0].answer,
        requestId: 'clip-listen-answer-1',
      },
    });
    expect(listenAnswer).toMatchObject({ statusCode: 200, json: { correct: true } });
    const forgedPronunciation = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'evidence',
        attemptId,
        language: 'en',
        kind: 'pronunciation_scored',
        itemId: stored.items[2].id,
        evidenceId: 'clip-pronunciation-1',
        requestId: 'clip-pronunciation-1',
        score: 1,
        weakWords: [],
      },
    });
    expect(forgedPronunciation.statusCode).toBe(400);
    const clipAttempt = mocks.docs.get(path);
    mocks.docs.set(path, {
      ...clipAttempt,
      evidence: {
        ...(clipAttempt.evidence || {}),
        pronunciationItems: {
          ...(clipAttempt.evidence?.pronunciationItems || {}),
          [stored.items[2].id]: {
            score: 0.75,
            requestId: 'clip-pronunciation-1',
            weakWords: ['station'],
            recordedAtMs: Date.now(),
          },
        },
        pronunciationRequests: {
          'clip-pronunciation-1': {
            itemId: stored.items[2].id,
            score: 0.75,
            weakWords: ['station'],
          },
        },
        weakWords: ['station'],
      },
    });
    const saveItem = stored.items.find((item) => item.responseType === 'save');
    const saved = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'evidence',
        kind: 'word_saved',
        evidenceId: `save:${saveItem.id}`,
        attemptId,
        itemId: saveItem.id,
        language: 'en',
      },
    });
    expect(saved).toMatchObject({ statusCode: 200, json: { ok: true } });

    const complete = await invoke(drillsHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        action: 'complete',
        attemptId,
        language: 'en',
        courseRunId: 'course-run-practice-1',
        source: 'topic_quest',
        questStep: 'practice',
        canDoId: 'can-do-coffee-1',
      },
    });
    expect(complete.statusCode).toBe(200);
    expect(complete.json).toMatchObject({
      skill: 'listening',
      skillDelta: 2,
      evidence: {
        mediaTranscribed: true,
        playCount: 1,
        recordCount: 1,
        gradedCount: 2,
      },
    });
    expect(mocks.docs.get('users/user-1/languageTracks/en/activitySummary/current').recent[0]).toMatchObject({
      courseRunId: 'topic-quest:a1-self-family:lesson-1',
      source: 'topic_quest',
      questStep: 'retrieve',
      canDoId: 'a1-self-family:can-do:1',
    });
  });
});
