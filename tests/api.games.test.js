import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  setCalls: [],
  readCalls: [],
  transactionSetCalls: [],
  collectionReads: [],
  batchDeleteCalls: [],
  awardProgressEvent: vi.fn(async () => ({
    awardedBadges: [],
    summary: { xp: 15, level: 1 },
  })),
  resolveTzOffset: vi.fn(async () => 0),
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'private@example.com' })),
  consumeIPSafe: vi.fn(async () => {}),
  consume: vi.fn(async () => ({ allowed: true })),
  streamTTS: vi.fn(),
}));

function snap(path) {
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function mergeData(prev, next, opts = {}) {
  return opts?.merge ? { ...(prev || {}), ...next } : { ...next };
}

function setDoc(path, data, opts = {}) {
  mocks.setCalls.push({ path, data, opts });
  mocks.docs.set(path, mergeData(mocks.docs.get(path), data, opts));
}

function docsForCollection(path, order = null, cap = 100, filters = []) {
  const prefix = `${path}/`;
  let rows = [...mocks.docs.entries()]
    .filter(([docPath]) => docPath.startsWith(prefix) && !docPath.slice(prefix.length).includes('/'))
    .filter(([, data]) => filters.every(({ field, operator, value }) => {
      if (operator !== '==') throw new Error(`unsupported mock query operator: ${operator}`);
      return data?.[field] === value;
    }))
    .map(([docPath, data]) => ({
      id: docPath.slice(prefix.length),
      data: () => data,
    }));
  if (order?.field === 'score') {
    rows = rows.sort((a, b) => (b.data().score || 0) - (a.data().score || 0));
  }
  return { docs: rows.slice(0, cap) };
}

function docRef(path) {
  return {
    path,
    id: path.split('/').pop(),
    get: vi.fn(async () => {
      mocks.readCalls.push({ path, source: 'direct' });
      return snap(path);
    }),
    set: vi.fn(async (data, opts) => setDoc(path, data, opts)),
  };
}

function makeCollection(path) {
  let order = null;
  let cap = 100;
  const filters = [];
  const query = {
    where(field, operator, value) {
      filters.push({ field, operator, value });
      return query;
    },
    orderBy(field, direction) {
      order = { field, direction };
      return query;
    },
    limit(n) {
      cap = n;
      return query;
    },
    async get() {
      mocks.collectionReads.push({ path, order, cap, filters: [...filters] });
      return docsForCollection(path, order, cap, filters);
    },
  };
  return query;
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: (n) => ({ __increment: n }),
    serverTimestamp: () => 'server-time',
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => docRef(path)),
    collection: vi.fn((path) => makeCollection(path)),
    batch: vi.fn(() => {
      const pendingDeletes = [];
      return {
        delete: vi.fn((ref) => {
          pendingDeletes.push(ref.path);
          mocks.batchDeleteCalls.push(ref.path);
        }),
        commit: vi.fn(async () => {
          pendingDeletes.forEach((path) => mocks.docs.delete(path));
        }),
      };
    }),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async (ref) => {
        mocks.readCalls.push({ path: ref.path, source: 'transaction' });
        return snap(ref.path);
      }),
      set: vi.fn((ref, data, opts) => {
        mocks.transactionSetCalls.push(ref.path);
        setDoc(ref.path, data, opts);
      }),
      create: vi.fn((ref, data) => {
        if (mocks.docs.has(ref.path)) throw new Error('already_exists');
        setDoc(ref.path, data);
      }),
    })),
  })),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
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

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, input = {}) => ({
    targetLanguage: input.targetLanguage || 'en',
    nativeLanguage: 'es',
    level: 'A2',
    profile: { displayName: 'Private Display Name' },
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

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  TTS_CHARS_DAILY_LIMIT: 100000,
  RateLimitError: class RateLimitError extends Error {},
}));

vi.mock('../lib/elevenlabs.js', () => ({
  streamTTS: mocks.streamTTS,
  MissingVoiceIdError: class MissingVoiceIdError extends Error {},
}));

const gamesHandler = (await import('../api/games.js')).default;
const gamesTest = (await import('../api/games.js')).__gamesTest;
const gameAudioHandler = (await import('../api/game-audio.js')).default;
const rankingsHandler = (await import('../api/game-rankings.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.setCalls = [];
  mocks.readCalls = [];
  mocks.transactionSetCalls = [];
  mocks.collectionReads = [];
  mocks.batchDeleteCalls = [];
  mocks.awardProgressEvent.mockResolvedValue({
    awardedBadges: [],
    summary: { xp: 15, level: 1 },
  });
  mocks.consume.mockResolvedValue({ allowed: true });
  mocks.consumeIPSafe.mockResolvedValue({ allowed: true });
  mocks.streamTTS.mockImplementation(async () => ({
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('server-game-audio'));
        controller.close();
      },
    }),
  }));
});

function seedGameAttempt(runId, mode, attemptId = `attempt-${runId}`, options = {}) {
  const items = Array.from({ length: 10 }, (_, index) => ({
    id: `item-${index + 1}`, word: `word-${index + 1}`, sentence: `sentence ${index + 1} here`,
  }));
  mocks.docs.set(`users/user-1/languageTracks/en/activityAttempts/${attemptId}`, {
    attemptId, uid: 'user-1', language: 'en', type: 'game', sourceId: runId, mode,
    status: 'open', expiresAt: new Date(Date.now() + 60000),
    metadata: {
      startedAtMs: Date.now() - 2000,
      maxScore: 5000,
      ...(options.metadata || {}),
    },
    items,
    ...(options.evidence ? { evidence: options.evidence } : {}),
    ...(options.responseHistory ? { responseHistory: options.responseHistory } : {}),
    ...(options.curriculum ? { curriculum: options.curriculum } : {}),
  });
  return attemptId;
}

function correctTrace(count) {
  return Array.from({ length: count }, (_, index) => ({
    kind: 'choice', itemId: `item-${index + 1}`, response: `word-${index + 1}`,
  }));
}

describe('/api/games', () => {
  it('keeps the daily score mission reachable within one five-item run', async () => {
    // A five-item generated run caps at 17+20+23+26+29 = 115 points, so the
    // previous 120-point target could never be met by most arcade modes.
    const { buildDailyMissions } = await import('../lib/game-arcade.js');
    const missions = buildDailyMissions({ day: '2026-10-31', runs: 1, score: 115, comboMax: 0 });
    const score = missions.find((mission) => mission.id === 'daily_score');
    expect(score.target).toBe(100);
    expect(score.complete).toBe(true);
    expect(score.labelKey).toBe('games.missions.score.label');
  });

  it('sets a canonical completion count for every arcade mode, including pair games', () => {
    expect({
      'image-quest': gamesTest.canonicalRequiredAnswers('image-quest', 24),
      memory: gamesTest.canonicalRequiredAnswers('memory', 24),
      'sound-pop': gamesTest.canonicalRequiredAnswers('sound-pop', 24),
      sprint: gamesTest.canonicalRequiredAnswers('sprint', 24),
      sentence: gamesTest.canonicalRequiredAnswers('sentence', 24),
      context: gamesTest.canonicalRequiredAnswers('context', 5),
      listening: gamesTest.canonicalRequiredAnswers('listening', 5),
    }).toEqual({
      'image-quest': 5,
      memory: 6,
      'sound-pop': 5,
      sprint: 8,
      sentence: 4,
      context: 5,
      listening: 5,
    });
  });

  it('issues a server-owned challenge deck without correctness flags', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/vocab/en_window', {
      word: 'window',
      lemma: 'window',
      nativeTranslation: 'ventana',
      exampleSentence: 'The window is open.',
      archived: false,
      nextDueAt: new Date(Date.now() - 60_000),
    });
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        runId: 'verified-run-1',
        mode: 'sprint',
        language: 'en',
        seedItems: [{ word: 'FORGED_EASY_ANSWER', source: 'vocab' }],
        weakItems: ['FORGED_WEAK_ITEM'],
      },
    });

    expect(out.statusCode).toBe(201);
    expect(out.json.attemptId).toEqual(expect.any(String));
    expect(out.json.challenge.deck.length).toBeGreaterThanOrEqual(8);
    expect(JSON.stringify(out.json.challenge)).not.toContain('correct');
    expect(JSON.stringify(out.json.challenge)).not.toContain('FORGED_EASY_ANSWER');
    expect(JSON.stringify(out.json.challenge)).not.toContain('FORGED_WEAK_ITEM');
    expect(out.json.challenge.deck).toEqual(expect.arrayContaining([
      expect.objectContaining({ word: 'window', source: 'due', provenance: 'due' }),
    ]));
    expect(out.json.challenge).toMatchObject({
      version: 5,
      scoringVersion: 5,
      contentContractVersion: 5,
      generatorVersion: 'games-v5',
      targetLanguage: 'en',
      nativeLanguage: 'es',
      level: 'A2',
      assessmentSkill: 'vocab',
      rewardsEnabled: true,
    });
    expect(mocks.docs.get(`users/user-1/languageTracks/en/activityAttempts/${out.json.attemptId}`)).toMatchObject({
      uid: 'user-1', type: 'game', sourceId: 'verified-run-1', mode: 'sprint', status: 'open',
    });
  });

  it('replays the original challenge for the same start request and fences payload changes', async () => {
    const request = {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { runId: 'idempotent-start-run-1', mode: 'sprint', language: 'en' },
    };

    const first = await invoke(gamesHandler, request);
    const replay = await invoke(gamesHandler, request);
    const conflict = await invoke(gamesHandler, {
      ...request,
      body: { ...request.body, mode: 'memory' },
    });
    const courseBindingConflict = await invoke(gamesHandler, {
      ...request,
      body: {
        ...request.body,
        courseSource: 'course',
        courseRunId: 'course-run-other',
        questStep: 'practice',
        level: 'B1',
      },
    });

    expect(first.statusCode).toBe(201);
    expect(first.json.replay).toBe(false);
    expect(replay.statusCode).toBe(200);
    expect(replay.json.replay).toBe(true);
    expect(replay.json.attemptId).toBe(first.json.attemptId);
    expect(replay.json.challenge).toEqual(first.json.challenge);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json.error).toBe('game_request_conflict');
    expect(courseBindingConflict).toMatchObject({
      statusCode: 409,
      json: { error: 'game_request_conflict' },
    });
    expect([...mocks.docs.keys()].filter((path) => path.includes('/activityAttempts/'))).toHaveLength(1);
  });

  it('answers an expired stored attempt with a fresh-run signal instead of an unsavable replay', async () => {
    const request = {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { runId: 'stale-start-run-1', mode: 'sprint', language: 'en' },
    };

    const first = await invoke(gamesHandler, request);
    expect(first.statusCode).toBe(201);
    const attemptPath = `users/user-1/languageTracks/en/activityAttempts/${first.json.attemptId}`;
    const attempt = mocks.docs.get(attemptPath);
    mocks.docs.set(attemptPath, { ...attempt, expiresAt: new Date(Date.now() - 1000) });

    const stale = await invoke(gamesHandler, request);
    expect(stale).toMatchObject({ statusCode: 409, json: { error: 'game_run_stale', freshRun: true } });
    expect([...mocks.docs.keys()].filter((path) => path.includes('/activityAttempts/'))).toHaveLength(1);
  });

  it('skips re-running learning and activity persistence on a complete_run replay', async () => {
    const attemptId = seedGameAttempt('replay-short-circuit-run-1', 'chat-quest');
    const body = {
      runId: 'replay-short-circuit-run-1',
      mode: 'chat-quest',
      language: 'en',
      attemptId,
      trace: correctTrace(5),
      score: 115,
      accuracy: 100,
      combo: 5,
      durationMs: 18000,
      source: 'chat',
    };

    const first = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const second = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });

    expect(first.statusCode).toBe(200);
    expect(first.json.learning.persisted).toBe(true);
    expect(second.statusCode).toBe(200);
    expect(second.json.replay).toBe(true);
    // The replay returns the stored result without re-running the two steps
    // that can return 503, so a transient failure can never trap the client
    // in a complete_run retry loop.
    expect(second.json.learning).toMatchObject({ persisted: false, replay: true });
    expect(second.json.xpDelta).toBe(0);
    expect(second.json.verifiedRun.score).toBe(first.json.verifiedRun.score);
  });

  it('replays an already-issued V4 challenge after the V5 rollout', async () => {
    const body = { runId: 'legacy-v4-start-replay-1', mode: 'sprint', language: 'en' };
    const first = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const path = `users/user-1/languageTracks/en/activityAttempts/${first.json.attemptId}`;
    const attempt = mocks.docs.get(path);
    attempt.metadata.scoringVersion = 4;
    attempt.metadata.publicChallenge = {
      ...attempt.metadata.publicChallenge,
      version: 4,
      scoringVersion: 4,
    };
    attempt.metadata.startRequestDigest = gamesTest.gameStartRequestDigestV4({
      mode: 'sprint',
      curriculum: null,
      input: body,
    });

    const replay = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });

    expect(replay).toMatchObject({
      statusCode: 200,
      json: { replay: true, challenge: { version: 4, scoringVersion: 4 } },
    });
  });

  it('prioritizes current-topic cards and server-recorded mistakes without trusting request hints', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/vocab/en_platform', {
      word: 'platform',
      lemma: 'platform',
      nativeTranslation: 'anden',
      exampleSentence: 'The train leaves from this platform.',
      topicId: 'a2-travel',
      archived: false,
      nextDueAt: new Date(Date.now() + 60_000),
    });
    mocks.docs.set('users/user-1/languageTracks/en/activitySummary/current', {
      recent: [{ activityId: 'practice:mistake-remix', weakItems: ['platform', 'departure'] }],
    });

    const signals = await gamesTest.readAuthoritativeChallengeSignals({
      uid: 'user-1',
      language: 'en',
      level: 'A2',
      profile: {},
      courseContext: {
        creditAuthorized: true,
        topicId: 'a2-travel',
      },
    });
    expect(signals.topicItems).toEqual([
      expect.objectContaining({ word: 'platform', source: 'topic', provenance: 'course', topicId: 'a2-travel' }),
    ]);
    expect(signals.weakItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ word: 'platform', source: 'error' }),
      expect.objectContaining({ word: 'departure', source: 'error' }),
    ]));
    expect(gamesTest.authoritativeRowsForMode('grammar-fix', signals).slice(0, 2))
      .toEqual(signals.weakItems.slice(0, 2));
  });

  it('rejects weak-word junk from semantic modes and validates every generated item', () => {
    const challenge = gamesTest.buildGameChallenge({
      language: 'en',
      nativeLanguage: 'fr',
      level: 'B1',
      topicId: 'b1-travel',
      mode: 'grammar-fix',
      seed: 'semantic-quality-seed',
      signals: {
        weakItems: [{ word: 'departure', source: 'error', provenance: 'repair' }],
        savedItems: [{
          word: 'platform',
          sentence: 'The train leaves from this platform.',
          nativeTranslation: 'quai',
          source: 'vocab',
          provenance: 'saved',
        }],
      },
    });

    expect(challenge.privateItems).toHaveLength(5);
    expect(challenge.privateItems.every((item) =>
      gamesTest.validateGeneratedChallengeItem(item))).toBe(true);
    expect(challenge.privateItems.every((item) => item.prompt !== item.answer)).toBe(true);
    expect(challenge.privateItems.every((item) =>
      item.options.filter((option) => option.toLowerCase() === item.answer.toLowerCase()).length === 1)).toBe(true);
    expect(challenge.privateItems.some((item) => item.word === 'departure')).toBe(false);
    const projectedDeck = gamesTest.challengeDeck('en', {}, 'sprint', {
      nativeLanguage: 'fr', level: 'B1', topicId: 'b1-travel',
    });
    expect(challenge.publicDeck).toEqual([]);
    expect(projectedDeck).toEqual(expect.arrayContaining([
      expect.objectContaining({
        word: 'apple', nativeTranslation: 'pomme', level: 'A0', provenance: 'curated', topicId: '',
      }),
    ]));
  });

  it('builds cloze prompts from whole lexical units instead of substrings', () => {
    expect(gamesTest.sentenceContainsWord('The party starts now.', 'art', 'en')).toBe(false);
    expect(gamesTest.clozeSentence('The party starts now.', 'art', 'en')).toBe('The party starts now. ____');
    expect(gamesTest.sentenceContainsWord('The art starts now.', 'art', 'en')).toBe(true);
    expect(gamesTest.clozeSentence('The art starts now.', 'art', 'en')).toBe('The ____ starts now.');
    expect(gamesTest.clozeSentence('電車は4番線から出発します。', '4番線', 'ja')).toContain('____');
  });

  it('validates the full candidate pool before capping and keeps curated fallback behind incompatible saved rows', () => {
    const incompatibleSaved = Array.from({ length: 40 }, (_, index) => ({
      word: `isolated-${index}`,
      sentence: `isolated-${index}`,
      nativeTranslation: '',
      source: 'vocab',
      provenance: 'saved',
    }));
    const fallbackModes = [
      'context', 'listening', 'echo-rush', 'grammar-fix', 'cloze-rush',
      'sound-check', 'dictation-dash', 'beat-builder',
    ];

    expect(gamesTest.challengeCandidates('en', { savedItems: incompatibleSaved }, 'grammar-fix', {
      nativeLanguage: 'es', level: 'A2',
    }).length).toBeGreaterThan(24);
    for (const mode of fallbackModes) {
      const challenge = gamesTest.buildGameChallenge({
        language: 'en', nativeLanguage: 'es', level: 'A2', mode,
        seed: `validate-before-cap-${mode}`,
        signals: { savedItems: incompatibleSaved },
      });
      expect(challenge.privateItems.length, mode).toBe(5);
      expect(challenge.privateItems.every((item) =>
        gamesTest.validateGeneratedChallengeItem(item)), mode).toBe(true);
      expect(challenge.privateItems.every((item) => item.provenance === 'curated'), mode).toBe(true);
    }
  });

  it('stratifies eligible course, adaptive, saved, and curated rows deterministically', () => {
    const sentenceRows = (prefix, provenance, source, count = 12) => Array.from(
      { length: count },
      (_, index) => ({
        word: `${prefix}${index}`,
        sentence: `I practiced ${prefix}${index} in a complete sentence.`,
        nativeTranslation: `${prefix}-translation-${index}`,
        provenance,
        source,
        topicId: provenance === 'course' ? 'a2-travel' : '',
      }),
    );
    const input = {
      language: 'en', nativeLanguage: 'es', level: 'A2', topicId: 'a2-travel',
      mode: 'grammar-fix', seed: 'stratified-generated-selection',
      signals: {
        topicItems: sentenceRows('course', 'course', 'topic'),
        dueItems: sentenceRows('due', 'due', 'due'),
        savedItems: sentenceRows('saved', 'saved', 'vocab'),
      },
    };

    const first = gamesTest.buildGameChallenge(input);
    const replay = gamesTest.buildGameChallenge(input);
    const provenances = new Set(first.privateItems.map((item) => item.provenance));

    expect(first.privateItems).toEqual(replay.privateItems);
    expect(first.privateItems).toHaveLength(5);
    expect(provenances).toEqual(new Set(['course', 'due', 'saved', 'curated']));
    expect(first.privateItems.filter((item) => item.provenance === 'course')).toHaveLength(2);
  });

  it('binds current-course vocabulary to the authoritative target/native pair', () => {
    const rows = gamesTest.authoritativeCourseRows({
      language: 'en', nativeLanguage: 'es', level: 'A2', topicId: 'a2-errands-services',
    });

    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(rows[0]).toMatchObject({
      word: 'address',
      nativeTranslation: 'dirección',
      nativeLanguage: 'es',
      level: 'A2',
      topicId: 'a2-errands-services',
      source: 'topic',
      provenance: 'course',
      contentBinding: {
        kind: 'course_vocabulary',
        conceptId: 'a2-errands-services:01',
      },
    });
    expect(rows[0].sentence.toLowerCase()).toContain('address');
  });

  it('builds a valid mode-specific contract for every generated game mode', () => {
    const generatedModes = [
      'context', 'listening', 'chat-quest', 'echo-rush', 'grammar-fix', 'cloze-rush',
      'roleplay-replies', 'sound-check', 'dictation-dash', 'beat-builder',
    ];
    const conversationItems = [
      {
        word: 'The station is nearby.', sentence: 'The station is nearby.',
        conversationPrompt: 'Where is the station?', source: 'conversation', provenance: 'conversation',
      },
      {
        word: 'I would like a ticket.', sentence: 'I would like a ticket.',
        conversationPrompt: 'How can I help you?', source: 'conversation', provenance: 'conversation',
      },
    ];

    for (const mode of generatedModes) {
      const challenge = gamesTest.buildGameChallenge({
        language: 'en', nativeLanguage: 'es', level: 'A2', mode,
        seed: `all-modes-${mode}`,
        signals: { conversationItems },
      });
      expect(challenge.privateItems.length, mode).toBeGreaterThanOrEqual(2);
      expect(challenge.privateItems.every((item) =>
        gamesTest.validateGeneratedChallengeItem(item)), mode).toBe(true);
      expect(JSON.stringify(challenge.publicItems), mode).not.toContain('"answer"');
      expect(JSON.stringify(challenge.publicItems), mode).not.toContain('"audioText"');
      if (mode === 'listening') {
        expect(challenge.publicItems.every((item) => item.nativeTranslation === '')).toBe(true);
      }
    }
  });

  it('scores a repaired V5 answer below the same first-try answer', () => {
    const item = { id: 'item-1', answer: 'correct', word: 'correct' };
    const firstTry = gamesTest.recomputeRunV5({
      mode: 'grammar-fix',
      trace: [{ kind: 'choice', itemId: item.id, response: 'correct' }],
    }, { mode: 'grammar-fix', items: [item] }, [true]);
    const repaired = gamesTest.recomputeRunV5({
      mode: 'grammar-fix',
      trace: [
        { kind: 'choice', itemId: item.id, response: 'wrong' },
        { kind: 'choice', itemId: item.id, response: 'correct' },
      ],
    }, { mode: 'grammar-fix', items: [item] }, [false, true]);

    expect(repaired.score).toBeLessThan(firstTry.score);
    expect(repaired).toMatchObject({
      accuracy: 0,
      finalAccuracy: 100,
      repairCount: 1,
      combo: 0,
      perfect: false,
    });
  });

  it('maps choice-only beta modes away from speaking and disables V5 rewards', async () => {
    const arcade = await import('../lib/game-arcade.js');
    expect(arcade.gameSkillForMode('chat-quest')).toBe('reading');
    expect(arcade.gameSkillForMode('roleplay-replies')).toBe('reading');
    expect(arcade.gameSkillForMode('echo-rush')).toBe('listening');
    expect(arcade.gameRewardsEnabled('chat-quest', 5)).toBe(false);
    expect(arcade.gameRewardsEnabled('chat-quest', 4)).toBe(true);
  });

  it('builds mode-specific bridge challenges from recent learner phrases', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/conversations/conversation-1', {
      title: 'Coffee practice',
      summary: 'PRIVATE SUMMARY IS NOT A GAME ROW',
      updatedAt: Date.now(),
    });
    mocks.docs.set('users/user-1/languageTracks/en/conversations/conversation-1/messages/turn-1', {
      role: 'user',
      content: 'I would like coffee, please. Where is the station?',
      ts: Date.now(),
    });
    mocks.docs.set('users/user-1/languageTracks/en/conversations/conversation-1/messages/turn-2', {
      role: 'assistant',
      content: 'The station is beside the cafe.',
      ts: Date.now() + 1,
    });
    mocks.docs.set('users/user-1/languageTracks/en/conversations/conversation-1/messages/turn-3', {
      role: 'user',
      content: 'Yes, I can see it now.',
      ts: Date.now() + 2,
    });
    mocks.docs.set('users/user-1/languageTracks/en/conversations/conversation-1/messages/turn-4', {
      role: 'system',
      content: 'feedback: email me at private@example.com',
      ts: Date.now() + 3,
    });
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        runId: 'verified-chat-run-1',
        mode: 'chat-quest',
        language: 'en',
        seedItems: [{ word: 'FORGED_WINDOW', nativeTranslation: 'ventana', source: 'vocab' }],
        bridgePhrases: ['FORGED_CHAT_PHRASE'],
      },
    });

    expect(out.statusCode).toBe(201);
    expect(out.json.challenge).toMatchObject({
      scoringVersion: 5,
      source: 'chat',
      provenance: 'conversation',
      beta: true,
      rewardsEnabled: false,
      items: expect.arrayContaining([
        expect.objectContaining({
          mode: 'chat-quest',
          source: 'conversation',
          provenance: 'conversation',
          prompt: 'I would like coffee, please',
          options: expect.arrayContaining(['The station is beside the cafe']),
        }),
      ]),
    });
    const stored = mocks.docs.get(`users/user-1/languageTracks/en/activityAttempts/${out.json.attemptId}`);
    expect(JSON.stringify(out.json.challenge.items)).not.toContain('"answer"');
    expect(JSON.stringify(out.json.challenge.items)).not.toContain('"audioText"');
    expect(JSON.stringify(out.json.challenge)).not.toContain('FORGED_CHAT_PHRASE');
    expect(JSON.stringify(out.json.challenge)).not.toContain('FORGED_WINDOW');
    expect(JSON.stringify(out.json.challenge)).not.toContain('PRIVATE SUMMARY');
    expect(JSON.stringify(out.json.challenge)).not.toContain('private@example.com');
    expect(stored.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        mode: 'chat-quest',
        answer: expect.any(String),
        acceptedAnswers: expect.any(Array),
      }),
    ]));
  });

  it('builds Dictation Dash as a typed server challenge with required audio evidence', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/vocab/en_station', {
      word: 'station',
      sentence: 'Where is the station?',
      nativeTranslation: 'estacion',
      archived: false,
      nextDueAt: new Date(Date.now() - 60_000),
    });
    mocks.docs.set('users/user-1/languageTracks/en/vocab/en_ticket', {
      word: 'ticket',
      sentence: 'I need a train ticket.',
      nativeTranslation: 'boleto',
      archived: false,
      nextDueAt: new Date(Date.now() + 60_000),
    });
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        runId: 'verified-dictation-run-1',
        mode: 'dictation-dash',
        language: 'en',
        seedItems: [
          { word: 'station', sentence: 'Where is the station?', source: 'vocab' },
          { word: 'ticket', sentence: 'I need a train ticket.', source: 'vocab' },
        ],
      },
    });

    expect(out.statusCode).toBe(201);
    expect(out.json.challenge).toMatchObject({
      scoringVersion: 5,
      requiresAudio: true,
      // Dictation Dash was promoted out of BETA_GAME_MODES: no beta flag and
      // rewards unlocked, while the audio-evidence contract stays enforced.
      beta: false,
      rewardsEnabled: true,
      items: expect.arrayContaining([
        expect.objectContaining({
          mode: 'dictation-dash',
          responseType: 'typed_recall',
          requiresAudio: true,
        }),
      ]),
    });
    const stored = mocks.docs.get(`users/user-1/languageTracks/en/activityAttempts/${out.json.attemptId}`);
    expect(stored.metadata.requiredAnswers).toBe(out.json.challenge.items.length);
    expect(stored.items.every((item) => item.answer && item.requiresAudio)).toBe(true);
    expect(out.json.challenge.deck).toEqual([]);
    expect(JSON.stringify(out.json.challenge)).not.toContain(stored.items[0].answer);
    stored.metadata.startedAtMs = Date.now() - 2_000;

    const forgedEvidence = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=record_evidence',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: out.json.attemptId,
        language: 'en',
        kind: 'audio_played',
        itemId: out.json.challenge.items[0].id,
      },
    });
    expect(forgedEvidence.statusCode).toBe(409);
    expect(forgedEvidence.json.error).toBe('game_audio_route_required');
    expect(mocks.docs.get(`users/user-1/languageTracks/en/activityAttempts/${out.json.attemptId}`).evidence)
      .toBeUndefined();

    for (const item of out.json.challenge.items) {
      const issued = await invoke(gameAudioHandler, {
        method: 'POST',
        url: '/api/game-audio',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {
          attemptId: out.json.attemptId,
          language: 'en',
          itemId: item.id,
        },
      });
      expect(issued).toMatchObject({ statusCode: 200 });
      expect(issued.body).toBe('server-game-audio');
      const completed = await invoke(gamesHandler, {
        method: 'POST',
        url: '/api/games?action=record_evidence',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {
          attemptId: out.json.attemptId,
          language: 'en',
          kind: 'audio_played',
          itemId: item.id,
        },
      });
      expect(completed).toMatchObject({ statusCode: 200, json: { ok: true } });
    }
    expect(mocks.docs.get(`users/user-1/languageTracks/en/activityAttempts/${out.json.attemptId}`).evidence)
      .toMatchObject({
        evidenceAuthority: 'playback_completed_after_game_audio_route',
        audioIssueCount: out.json.challenge.items.length,
        audioPlayCount: out.json.challenge.items.length,
      });

    const trace = [];
    for (const [index, item] of out.json.challenge.items.entries()) {
      const privateItem = stored.items.find((candidate) => candidate.id === item.id);
      const response = index === 0
        ? privateItem.answer.toUpperCase().replace(/[?!.]/g, '')
        : privateItem.answer;
      const answer = await invoke(gamesHandler, {
        method: 'POST',
        url: '/api/games?action=answer',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {
          attemptId: out.json.attemptId,
          language: 'en',
          itemId: item.id,
          requestId: `dictation-answer-${index + 1}`,
          kind: 'typed',
          response,
        },
      });
      expect(answer.statusCode).toBe(200);
      expect(answer.json).toMatchObject({ saved: true, correct: true });
      trace.push({ kind: 'typed', itemId: item.id, response });
    }
    const complete = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: out.json.attemptId,
        runId: 'verified-dictation-run-1',
        mode: 'dictation-dash',
        language: 'en',
        source: 'games',
        trace,
        score: 115,
        accuracy: 100,
        combo: 5,
        durationMs: 2_000,
      },
    });
    expect(complete.statusCode).toBe(200);
    expect(complete.json.replay).toBe(false);
    expect(complete.json).toMatchObject({
      beta: false,
      rewardsEnabled: true,
      rank: null,
      leaderboard: [],
      verifiedRun: {
        accuracy: 100,
        finalAccuracy: 100,
        skill: 'listening',
        scoringVersion: 5,
      },
    });
    // Promoted out of beta: the verified run now earns durable learning credit.
    expect(complete.json.learning).toMatchObject({
      outcomeVersion: 1,
      persisted: true,
      weakItems: [],
      nextActionEligible: false,
      creditEligible: true,
    });
    expect(complete.json.learning.newCount).toBe(complete.json.learning.persistedCount);
    const outcomeRows = [...mocks.docs.entries()]
      .filter(([path]) => path.includes('/learningItemOutcomes/'))
      .map(([, value]) => value);
    expect(outcomeRows).toHaveLength(complete.json.learning.persistedCount);
    expect(mocks.docs.get('users/user-1/languageTracks/en/activitySummary/current')).toBeDefined();
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'game_completed',
      payload: expect.objectContaining({ mode: 'dictation-dash', accuracy: 100 }),
    }));
  });

  it('allows one idempotent corrective retry in generated modes and records the repair', async () => {
    const start = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { runId: 'generated-repair-run-1', mode: 'grammar-fix', language: 'en' },
    });
    expect(start.statusCode).toBe(201);
    const attemptPath = `users/user-1/languageTracks/en/activityAttempts/${start.json.attemptId}`;
    const attempt = mocks.docs.get(attemptPath);
    attempt.metadata.startedAtMs = Date.now() - 2_000;
    const [first, second, ...rest] = attempt.items;

    const miss = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=answer',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: start.json.attemptId,
        language: 'en',
        itemId: first.id,
        requestId: 'generated-miss-1',
        kind: 'choice',
        response: 'not the target',
      },
    });
    const repairBody = {
      attemptId: start.json.attemptId,
      language: 'en',
      itemId: first.id,
      requestId: 'generated-repair-1',
      kind: 'choice',
      response: first.answer,
    };
    const repair = await invoke(gamesHandler, {
      method: 'POST', url: '/api/games?action=answer',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: repairBody,
    });
    const repairReplay = await invoke(gamesHandler, {
      method: 'POST', url: '/api/games?action=answer',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: repairBody,
    });
    const requestConflict = await invoke(gamesHandler, {
      method: 'POST', url: '/api/games?action=answer',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { ...repairBody, response: 'changed after persistence' },
    });
    expect(miss.json).toMatchObject({ replay: false, correct: false });
    expect(repair.json).toMatchObject({ replay: false, correct: true });
    expect(repairReplay.json).toMatchObject({ replay: true, correct: true });
    expect(requestConflict).toMatchObject({ statusCode: 409, json: { error: 'game_answer_idempotency_conflict' } });

    for (const [index, response] of ['wrong once', 'wrong twice'].entries()) {
      const missAgain = await invoke(gamesHandler, {
        method: 'POST', url: '/api/games?action=answer',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {
          attemptId: start.json.attemptId,
          language: 'en',
          itemId: second.id,
          requestId: `generated-second-miss-${index + 1}`,
          kind: 'choice',
          response,
        },
      });
      expect(missAgain.json).toMatchObject({ replay: false, correct: false });
    }
    const blockedThirdAttempt = await invoke(gamesHandler, {
      method: 'POST', url: '/api/games?action=answer',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: start.json.attemptId,
        language: 'en',
        itemId: second.id,
        requestId: 'generated-second-third-attempt',
        kind: 'choice',
        response: second.answer,
      },
    });
    expect(blockedThirdAttempt.json).toMatchObject({ replay: true, correct: false });

    for (const [index, item] of rest.entries()) {
      const answer = await invoke(gamesHandler, {
        method: 'POST',
        url: '/api/games?action=answer',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {
          attemptId: start.json.attemptId,
          language: 'en',
          itemId: item.id,
          requestId: `generated-correct-${index + 1}`,
          kind: 'choice',
          response: item.answer,
        },
      });
      expect(answer.json.correct).toBe(true);
    }

    const complete = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: start.json.attemptId,
        runId: 'generated-repair-run-1',
        mode: 'grammar-fix',
        language: 'en',
        source: 'games',
        trace: [],
        score: 0,
        accuracy: 0,
        combo: 0,
        durationMs: 2_000,
      },
    });
    expect(complete.statusCode).toBe(200);
    expect(complete.json).toMatchObject({
      beta: true,
      rewardsEnabled: false,
      verifiedRun: {
        score: 65,
        accuracy: 60,
        finalAccuracy: 80,
        combo: 3,
        repairCount: 1,
        source: 'games',
        skill: 'grammar',
      },
      learning: { persisted: false, persistedCount: 0, creditEligible: false },
    });
    expect([...mocks.docs.keys()].some((path) => path.includes('/learningItemOutcomes/'))).toBe(false);
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.docs.get(attemptPath).responseHistory).toHaveLength(attempt.items.length + 2);
  });

  it('requires every canonical Memory pair and preserves wrong-to-correct server evidence', async () => {
    const start = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=start_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { runId: 'verified-memory-run-1', mode: 'memory', language: 'en' },
    });
    expect(start.statusCode).toBe(201);
    expect(start.json.challenge.requiredAnswers).toBe(6);
    const attemptPath = `users/user-1/languageTracks/en/activityAttempts/${start.json.attemptId}`;
    const attempt = mocks.docs.get(attemptPath);
    attempt.metadata.startedAtMs = Date.now() - 2_000;
    const [first, second] = attempt.items;

    const miss = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=answer',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: start.json.attemptId,
        language: 'en',
        itemId: first.id,
        requestId: 'memory-answer-miss-1',
        kind: 'pair',
        response: second.id,
      },
    });
    const repair = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=answer',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: start.json.attemptId,
        language: 'en',
        itemId: first.id,
        requestId: 'memory-answer-repair-1',
        kind: 'pair',
        response: first.id,
      },
    });

    expect(miss.json).toMatchObject({ saved: true, correct: false });
    expect(repair.json).toMatchObject({ saved: true, correct: true });
    expect(mocks.docs.get(attemptPath).responseHistory).toHaveLength(2);

    const incomplete = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId: start.json.attemptId,
        runId: 'verified-memory-run-1',
        mode: 'memory',
        language: 'en',
        source: 'games',
        trace: [
          { kind: 'pair', itemId: first.id, response: second.id },
          { kind: 'pair', itemId: first.id, response: first.id },
        ],
        score: 18,
        accuracy: 50,
        combo: 1,
        durationMs: 2_000,
      },
    });
    expect(incomplete.statusCode).toBe(400);
    expect(incomplete.json.error).toBe('game_answer_trace_required');
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('keeps V5 completion evidence after more than 50 retry responses', async () => {
    const attemptId = seedGameAttempt('long-memory-repair-run-1', 'memory', undefined, {
      metadata: {
        scoringVersion: 5,
        requiredAnswers: 6,
        challengeSource: 'games',
      },
    });
    const attemptPath = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
    const attempt = mocks.docs.get(attemptPath);
    const [first, second, wrongPair, ...remaining] = attempt.items;
    const answer = (itemId, response, requestId) => invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=answer',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { attemptId, language: 'en', itemId, requestId, kind: 'pair', response },
    });

    expect((await answer(first.id, first.id, 'long-first-correct')).json.correct).toBe(true);
    for (let index = 0; index < 51; index += 1) {
      const miss = await answer(second.id, wrongPair.id, `long-second-miss-${index}`);
      expect(miss.json.correct).toBe(false);
    }
    expect((await answer(second.id, second.id, 'long-second-repair')).json.correct).toBe(true);
    for (const [index, item] of remaining.slice(0, 4).entries()) {
      expect((await answer(item.id, item.id, `long-rest-correct-${index}`)).json.correct).toBe(true);
    }

    const stored = mocks.docs.get(attemptPath);
    expect(stored.responseHistory).toHaveLength(50);
    expect(stored.responseHistory.some((row) => row.itemId === first.id)).toBe(false);
    expect(stored.answerEvidence).toHaveLength(6);
    expect(stored.answerEvidence.every((row) => !('response' in row) && !('requestId' in row))).toBe(true);
    expect(stored.answerEvidence.find((row) => row.itemId === first.id)).toMatchObject({
      attempts: 1,
      firstCorrect: true,
      finalCorrect: true,
    });
    expect(stored.answerEvidence.find((row) => row.itemId === second.id)).toMatchObject({
      attempts: 52,
      firstCorrect: false,
      finalCorrect: true,
    });
    expect(stored.answerReceipts).toHaveLength(57);
    expect(stored.answerReceipts.every((row) => (
      !('response' in row)
      && !('requestId' in row)
      && /^[a-f0-9]{64}$/.test(row.requestIdDigest)
      && /^[a-f0-9]{64}$/.test(row.fingerprint)
    ))).toBe(true);

    const evictedWrongReplay = await answer(second.id, wrongPair.id, 'long-second-miss-0');
    const evictedWrongConflict = await answer(second.id, second.id, 'long-second-miss-0');
    expect(evictedWrongReplay.json).toMatchObject({ replay: true, correct: false });
    expect(evictedWrongConflict).toMatchObject({
      statusCode: 409,
      json: { error: 'game_answer_idempotency_conflict' },
    });

    const completeBody = {
      attemptId,
      runId: 'long-memory-repair-run-1',
      mode: 'memory',
      language: 'en',
      source: 'games',
      trace: [],
      score: 0,
      accuracy: 0,
      combo: 0,
      durationMs: 2_000,
    };
    const completed = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: completeBody,
    });
    const replay = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: completeBody,
    });

    expect(completed.statusCode).toBe(200);
    expect(completed.json).toMatchObject({
      replay: false,
      verifiedRun: {
        accuracy: 83,
        finalAccuracy: 100,
        repairCount: 1,
      },
    });
    expect(replay).toMatchObject({ statusCode: 200, json: { replay: true } });
  });

  it('rejects a forged score when selected answers do not match the stored challenge', async () => {
    const attemptId = seedGameAttempt('forged-run-1', 'sprint');
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId, runId: 'forged-run-1', mode: 'sprint', language: 'en',
        trace: [{ kind: 'choice', itemId: 'item-1', response: 'wrong' }],
        score: 20, accuracy: 100, combo: 1,
      },
    });
    expect(out.statusCode).toBe(409);
    expect(out.json.error).toBe('game_score_mismatch');
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('derives V5 source, score, accuracy, skill, and XP input only from server evidence', async () => {
    const answeredAtMs = Date.now() - 500;
    const responseHistory = correctTrace(5).map((entry, index) => ({
      ...entry,
      requestId: `server-authority-${index + 1}`,
      correct: true,
      answeredAtMs,
    }));
    const attemptId = seedGameAttempt('server-authority-run-1', 'context', undefined, {
      metadata: {
        scoringVersion: 5,
        contentContractVersion: 5,
        challengeSource: 'games',
        challengeProvenance: 'due',
        requiredAnswers: 5,
      },
      responseHistory,
    });
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId,
        runId: 'server-authority-run-1',
        mode: 'context',
        language: 'en',
        source: 'chat',
        score: 99999,
        accuracy: 0,
        combo: 999,
        trace: [],
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.verifiedRun).toMatchObject({
      source: 'games', score: 115, accuracy: 100, combo: 5, skill: 'reading', scoringVersion: 5,
    });
    expect(mocks.docs.get('users/user-1/languageTracks/en/gameRuns/server-authority-run-1')).toMatchObject({
      source: 'games', score: 115, accuracy: 100, combo: 5, assessmentSkill: 'reading', provenance: 'due',
    });
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'game_completed',
      payload: expect.objectContaining({
        source: 'games', score: 115, accuracy: 100, combo: 5, skill: 'reading',
      }),
    }));
  });

  it('returns authenticated game state scoped to the requested language while preserving historical mode scores', async () => {
    const { localDayKey } = await import('../lib/timezone.js');
    const today = localDayKey(0);
    mocks.docs.set('users/user-1/languageTracks/pt/games/summary', {
      runs: 3,
      totalScore: 360,
      bestScores: { flight: 180 },
      daily: { day: today, runs: 1, score: 130, comboMax: 4, completedMissionIds: ['daily_play'] },
    });

    const out = await invoke(gamesHandler, {
      method: 'GET',
      url: '/api/games?action=state&language=pt',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.language).toBe('pt');
    expect(out.json.summary.bestScores.flight).toBe(180);
    expect(out.json.missions.some((mission) => mission.id === 'daily_score' && mission.complete)).toBe(true);
    expect(out.json.publicProfile.publicRankingsEnabled).toBe(false);
  });

  it('rolls a stale daily mission set to the learner-local day instead of showing yesterday\'s completions', async () => {
    mocks.docs.set('users/user-1/languageTracks/en/games/summary', {
      runs: 2,
      daily: { day: '2026-06-26', runs: 1, score: 130, comboMax: 4, completedMissionIds: ['daily_play', 'daily_score'] },
    });
    const out = await invoke(gamesHandler, {
      method: 'GET',
      url: '/api/games?action=state&language=en',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });
    expect(out.statusCode).toBe(200);
    const { localDayKey } = await import('../lib/timezone.js');
    expect(out.json.summary.daily.day).toBe(localDayKey(0));
    expect(out.json.summary.daily.completedMissionIds).toEqual([]);
    expect(out.json.missions.every((mission) => !mission.complete)).toBe(true);
  });

  it('bounds authenticated ranking reads without profile fanout and applies a user quota', async () => {
    const week = (await import('../lib/game-arcade.js')).weekKeyForDate();
    const bucket = `${week}_en_all`;
    mocks.docs.set('users/user-1/gameProfile/public', {
      handle: 'Current Learner', avatarKey: 'nova', publicRankingsEnabled: true,
    });
    mocks.docs.set(`gameRankings/${bucket}/rows/user-2`, {
      handle: 'Visible Learner', avatarKey: 'bolt', publicRankingsEnabled: true,
      score: 210, accuracy: 90, combo: 4, runCount: 2, language: 'en', mode: 'all',
    });
    mocks.docs.set(`gameRankings/${bucket}/rows/legacy-user`, {
      handle: 'Legacy Learner', score: 999, language: 'en', mode: 'all',
    });
    mocks.docs.set('users/user-2/gameProfile/public', { publicRankingsEnabled: true });
    mocks.docs.set('users/legacy-user/gameProfile/public', { publicRankingsEnabled: true });

    const out = await invoke(gamesHandler, {
      method: 'GET',
      url: '/api/games?action=state&language=en',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    // The client fetches /api/game-rankings itself, so the state endpoint no
    // longer projects a leaderboard — the same Firestore query used to run
    // twice on every arcade mount.
    expect(out.json.leaderboard).toBeUndefined();
    expect(mocks.readCalls
      .filter(({ path }) => path.includes('/gameProfile/public'))
      .map(({ path }) => path)).toEqual(['users/user-1/gameProfile/public']);
    expect(mocks.collectionReads
      .filter(({ path }) => path.startsWith('gameRankings/'))).toEqual([]);
    expect(mocks.consume).toHaveBeenCalledWith({
      uid: 'user-1', bucket: 'games_state_daily', limit: 500, units: 1,
    });
  });

  it('rate-limits every mutating games action before mutation work', async () => {
    for (const action of ['start_run', 'record_evidence', 'answer', 'complete_run', 'public_profile']) {
      await invoke(gamesHandler, {
        method: 'POST',
        url: `/api/games?action=${action}`,
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
        body: {},
      });
    }

    expect(mocks.consume.mock.calls.map(([call]) => call.bucket)).toEqual([
      'games_start_run_daily',
      'games_record_evidence_daily',
      'games_answer_daily',
      'games_complete_run_daily',
      'games_public_profile_daily',
    ]);
  });

  it('records arcade missions and activity completion on the learner local day', async () => {
    const utcHour = new Date().getUTCHours();
    const offset = utcHour < 14 ? 840 : -840;
    const expectedDay = new Date(Date.now() - offset * 60_000).toISOString().slice(0, 10);
    expect(expectedDay).not.toBe(new Date().toISOString().slice(0, 10));
    mocks.resolveTzOffset.mockResolvedValueOnce(offset);
    const attemptId = seedGameAttempt('timezone-run-1', 'grammar-fix');
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        attemptId,
        runId: 'timezone-run-1',
        mode: 'grammar-fix',
        language: 'en',
        trace: correctTrace(4),
        score: 86,
        accuracy: 100,
        combo: 4,
        durationMs: 8_000,
        tzOffsetMinutes: offset,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.summary.daily.day).toBe(expectedDay);
    expect(mocks.docs.get('users/user-1/languageTracks/en/activitySummary/current').recent[0].activityDay)
      .toBe(expectedDay);
  });

  it('rejects invalid modes before writing progress or rankings', async () => {
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        runId: 'run-invalid-1',
        mode: 'raw-transcript-mode',
        language: 'en',
        score: 10,
      },
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'invalid_mode' });
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.setCalls).toEqual([]);
  });

  it('maps new visual arcade modes to server-owned progress skills', async () => {
    const answeredAtMs = Date.now();
    const audioItems = Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`item-${index + 1}`, answeredAtMs - 500]));
    const responseHistory = correctTrace(5).map((entry, index) => ({
      ...entry,
      requestId: `sound-pop-answer-${index + 1}`,
      correct: true,
      answeredAtMs,
    }));
    const attemptId = seedGameAttempt('sound-pop-run-1', 'sound-pop', 'attempt-sound-pop-run-1', {
      evidence: { audioItems, audioPlayCount: 5 },
      responseHistory,
      metadata: { scoringVersion: 4, requiredAnswers: 5 },
    });
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        runId: 'sound-pop-run-1',
        mode: 'sound-pop',
        language: 'en',
        attemptId,
        trace: correctTrace(5),
        score: 115,
        accuracy: 100,
        combo: 5,
        source: 'games',
        playCount: 5,
        listenedBeforeAnswer: false,
        firstTryCorrect: false,
        feedbackShown: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({
        mode: 'sound-pop',
        skill: 'listening',
        skillDelta: 2,
        playCount: 5,
        listenedBeforeAnswer: true,
        firstTryCorrect: true,
        feedbackShown: false,
        learningProfile: expect.objectContaining({
          id: 'sound-pop',
          evidenceRequired: 'audio_played',
        }),
      }),
    }));
    expect(mocks.docs.get('users/user-1/languageTracks/en/gameRuns/sound-pop-run-1')).toMatchObject({
      playCount: 5,
      listenedBeforeAnswer: true,
      firstTryCorrect: true,
      feedbackShown: false,
      learningProfile: 'sound-pop',
    });
  });

  it('rejects Sound Pop runs without server-recorded playback evidence', async () => {
    const attemptId = seedGameAttempt('sound-pop-no-audio-1', 'sound-pop');
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        runId: 'sound-pop-no-audio-1',
        mode: 'sound-pop',
        language: 'en',
        attemptId,
        trace: [correctTrace(1)[0], { kind: 'choice', itemId: 'item-2', response: 'wrong' }],
        score: 21,
        accuracy: 50,
        combo: 1,
        source: 'games',
      },
    });

    expect(out.statusCode).toBe(409);
    expect(out.json.error).toBe('game_audio_evidence_required');
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('accepts expanded content-heavy arcade modes for saved runs and rankings', async () => {
    mocks.docs.set('users/user-1/gameProfile/public', {
      handle: 'Opted In Learner', avatarKey: 'nova', publicRankingsEnabled: true,
    });
    const attemptId = seedGameAttempt('grammar-fix-run-1', 'grammar-fix', undefined, {
      curriculum: { topicId: 'a1-self-family', lessonId: 'lesson-1' },
      metadata: {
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
    });
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        runId: 'grammar-fix-run-1',
        mode: 'grammar-fix',
        language: 'en',
        attemptId,
        trace: correctTrace(6),
        score: 145,
        accuracy: 100,
        combo: 6,
        durationMs: 16000,
        source: 'games',
        courseRunId: 'course-run-games-1',
        courseSource: 'topic_quest',
        questStep: 'game',
        canDoId: 'can-do-station-1',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.replay).toBe(false);
    expect(out.json.summary.bestScores['grammar-fix']).toBe(145);
    expect(mocks.awardProgressEvent).toHaveBeenCalledTimes(1);
    expect(mocks.awardProgressEvent.mock.calls[0][0].eventId).toBe('game:en:grammar-fix-run-1');
    expect(mocks.docs.get(`gameRankings/${(await import('../lib/game-arcade.js')).weekKeyForDate()}_en_all/rows/user-1`).runCount).toBe(1);
    expect(mocks.docs.get('users/user-1/languageTracks/en/gameRuns/grammar-fix-run-1')).toMatchObject({
      mode: 'grammar-fix',
      source: 'games',
      score: 145,
      language: 'en',
    });
    expect(mocks.docs.get('users/user-1/languageTracks/en/activitySummary/current').recent[0]).toMatchObject({
      courseRunId: 'topic-quest:a1-self-family:lesson-1',
      source: 'topic_quest',
      questStep: 'retrieve',
      canDoId: 'a1-self-family:can-do:1',
    });
  });

  it('reconciles fixed-id progress and ranking side effects after a post-commit failure', async () => {
    mocks.docs.set('users/user-1/gameProfile/public', {
      handle: 'Opted In Learner', avatarKey: 'nova', publicRankingsEnabled: true,
    });
    const attemptId = seedGameAttempt('repair-run-1', 'grammar-fix');
    const body = {
      runId: 'repair-run-1',
      mode: 'grammar-fix',
      language: 'en',
      attemptId,
      trace: correctTrace(4),
      score: 86,
      accuracy: 100,
      combo: 4,
      durationMs: 8000,
      source: 'games',
    };
    mocks.awardProgressEvent.mockRejectedValueOnce(new Error('progress temporarily unavailable'));

    const first = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const retry = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });

    expect(first.statusCode).toBe(500);
    expect(retry.statusCode).toBe(200);
    expect(retry.json.replay).toBe(true);
    expect(mocks.awardProgressEvent).toHaveBeenCalledTimes(2);
    expect(mocks.awardProgressEvent.mock.calls.map(([call]) => call.eventId))
      .toEqual(['game:en:repair-run-1', 'game:en:repair-run-1']);
    const week = (await import('../lib/game-arcade.js')).weekKeyForDate();
    expect(mocks.docs.get(`gameRankings/${week}_en_all/rows/user-1`)).toMatchObject({ runCount: 1, score: 86 });
    expect(mocks.docs.get(`gameRankings/${week}_en_grammar-fix/rows/user-1`)).toMatchObject({ runCount: 1, score: 86 });
  });

  it('completes a run once, writes only sanitized summaries, and dedupes replay awards', async () => {
    const attemptId = seedGameAttempt('chat-quest-run-1', 'chat-quest');
    const body = {
      runId: 'chat-quest-run-1',
      mode: 'chat-quest',
      language: 'en',
      attemptId,
      trace: correctTrace(5),
      score: 115,
      accuracy: 100,
      combo: 5,
      durationMs: 18000,
      source: 'chat',
      transcript: 'PRIVATE RAW CHAT CONTENT',
      email: 'private@example.com',
    };

    const first = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const second = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });

    expect(first.statusCode).toBe(200);
    expect(first.json.replay).toBe(false);
    expect(second.statusCode).toBe(200);
    expect(second.json.replay).toBe(true);
    expect(mocks.awardProgressEvent).toHaveBeenCalledTimes(2);
    expect(mocks.awardProgressEvent.mock.calls.map(([call]) => call.eventId))
      .toEqual(['game:en:chat-quest-run-1', 'game:en:chat-quest-run-1']);
    expect(mocks.docs.get('users/user-1/languageTracks/en/gameRuns/chat-quest-run-1')).toMatchObject({
      attemptId,
      mode: 'chat-quest',
      source: 'chat',
      score: 115,
      language: 'en',
    });
    const allWritten = JSON.stringify([...mocks.docs.values()]);
    expect(allWritten).not.toContain('PRIVATE RAW CHAT CONTENT');
    expect(allWritten).not.toContain('private@example.com');
    expect(allWritten).not.toContain('Private Display Name');
  });

  it('fails closed when a legacy run replay has no durable attempt binding', async () => {
    const attemptId = seedGameAttempt('legacy-unbound-run-1', 'chat-quest');
    const body = {
      runId: 'legacy-unbound-run-1',
      mode: 'chat-quest',
      language: 'en',
      attemptId,
      trace: correctTrace(5),
      score: 115,
      accuracy: 100,
      combo: 5,
      durationMs: 18000,
      source: 'chat',
    };
    const first = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const runPath = 'users/user-1/languageTracks/en/gameRuns/legacy-unbound-run-1';
    const { attemptId: _removed, ...legacyRun } = mocks.docs.get(runPath);
    mocks.docs.set(runPath, legacyRun);
    const replay = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });

    expect(first.statusCode).toBe(200);
    expect(replay).toMatchObject({ statusCode: 400, json: { error: 'invalid_game_attempt' } });
  });

  it('rejects a completion replay that supplies a different attempt', async () => {
    const originalAttemptId = seedGameAttempt('bound-replay-run-1', 'chat-quest');
    const body = {
      runId: 'bound-replay-run-1',
      mode: 'chat-quest',
      language: 'en',
      attemptId: originalAttemptId,
      trace: correctTrace(5),
      score: 115,
      accuracy: 100,
      combo: 5,
      durationMs: 18000,
      source: 'chat',
    };
    const first = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body,
    });
    const unrelatedAttemptId = seedGameAttempt(
      'bound-replay-run-1',
      'chat-quest',
      'attempt-bound-replay-orphan',
    );
    const forgedReplay = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=complete_run',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { ...body, attemptId: unrelatedAttemptId },
    });

    expect(first.statusCode).toBe(200);
    expect(forgedReplay.statusCode).toBe(400);
    expect(forgedReplay.json.error).toBe('invalid_game_attempt');
    expect(mocks.docs.get(`users/user-1/languageTracks/en/activityAttempts/${unrelatedAttemptId}`).status)
      .toBe('open');
  });

  it('sanitizes public profile handles and never reflects email identity', async () => {
    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=public_profile',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        handle: '  <script>Nova Player!!!</script>  ',
        avatarKey: 'bolt',
        publicRankingsEnabled: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.publicProfile).toMatchObject({
      handle: 'Nova Player',
      avatarKey: 'bolt',
      publicRankingsEnabled: true,
    });
    expect(JSON.stringify(out.json)).not.toContain('private@example.com');
  });

  it('writes consent-projected ranking rows and external refs in the same transaction', async () => {
    mocks.docs.set('users/user-1/gameProfile/public', {
      handle: 'Transaction Learner', avatarKey: 'comet', publicRankingsEnabled: true,
    });
    const run = {
      runId: 'ranking-transaction-1', mode: 'context', score: 120, accuracy: 92, combo: 4,
    };

    const result = await gamesTest.writeRankingRows({
      uid: 'user-1',
      profile: { handle: 'Stale Handle', avatarKey: 'nova', publicRankingsEnabled: true },
      run,
      language: 'en',
    });

    expect(result.skipped).toBe(false);
    const week = (await import('../lib/game-arcade.js')).weekKeyForDate();
    const allRowPath = `gameRankings/${week}_en_all/rows/user-1`;
    expect(mocks.docs.get(allRowPath)).toMatchObject({
      handle: 'Transaction Learner',
      avatarKey: 'comet',
      publicRankingsEnabled: true,
      score: 120,
    });
    const externalRefPaths = [...mocks.docs.keys()]
      .filter((path) => path.startsWith('users/user-1/externalRefs/'));
    expect(externalRefPaths).toHaveLength(2);
    expect(externalRefPaths.every((path) => mocks.transactionSetCalls.includes(path))).toBe(true);
    expect(mocks.readCalls.filter(({ path, source }) =>
      path === 'users/user-1/gameProfile/public' && source === 'transaction')).toHaveLength(2);
  });

  it('fails closed when consent changes after the caller read its profile', async () => {
    mocks.docs.set('users/user-1/gameProfile/public', {
      handle: 'Former Learner', avatarKey: 'nova', publicRankingsEnabled: false,
    });

    const result = await gamesTest.writeRankingRows({
      uid: 'user-1',
      profile: { handle: 'Stale Opt In', avatarKey: 'bolt', publicRankingsEnabled: true },
      run: {
        runId: 'ranking-revoked-1', mode: 'context', score: 500, accuracy: 100, combo: 9,
      },
      language: 'en',
    });

    expect(result.results.every((entry) => entry.consentRevoked === true)).toBe(true);
    expect([...mocks.docs.keys()].some((path) => path.startsWith('gameRankings/'))).toBe(false);
    expect([...mocks.docs.keys()].some((path) => path.startsWith('users/user-1/externalRefs/'))).toBe(false);
  });

  it('sets consent false before removing tracked ranking rows and references', async () => {
    const rankingPath = 'gameRankings/2026-W30_en_all/rows/user-1';
    const externalRefPath = (await import('../lib/external-refs.js'))
      .externalRefDoc('user-1', rankingPath).path;
    mocks.docs.set('users/user-1/gameProfile/public', {
      handle: 'Opted In Learner', avatarKey: 'nova', publicRankingsEnabled: true,
    });
    mocks.docs.set(rankingPath, {
      handle: 'Opted In Learner', publicRankingsEnabled: true, score: 300,
    });
    mocks.docs.set(externalRefPath, {
      path: rankingPath, kind: 'game_ranking', metadata: { mode: 'all', language: 'en' },
    });

    const out = await invoke(gamesHandler, {
      method: 'POST',
      url: '/api/games?action=public_profile',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: { handle: 'Private Learner', avatarKey: 'nova', publicRankingsEnabled: false },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.docs.get('users/user-1/gameProfile/public').publicRankingsEnabled).toBe(false);
    expect(mocks.docs.has(rankingPath)).toBe(false);
    expect(mocks.docs.has(externalRefPath)).toBe(false);
    expect(mocks.batchDeleteCalls).toEqual(expect.arrayContaining([rankingPath, externalRefPath]));
  });
});

describe('/api/game-rankings', () => {
  it('returns short-cacheable sanitized ranking rows without account identifiers or raw content', async () => {
    const week = (await import('../lib/game-arcade.js')).weekKeyForDate();
    const bucket = `${week}_en_all`;
    mocks.docs.set(`gameRankings/${bucket}/rows/user-1`, {
      handle: 'Nova',
      avatarKey: 'comet',
      publicRankingsEnabled: true,
      score: 330,
      accuracy: 98,
      combo: 7,
      runCount: 4,
      language: 'en',
      mode: 'all',
      uid: 'user-1',
      email: 'private@example.com',
      transcript: 'secret phrase',
    });

    const out = await invoke(rankingsHandler, {
      method: 'GET',
      url: '/api/game-rankings?language=en&period=weekly&mode=all',
      headers: { origin: 'https://hablaya.cloud' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.headers['Cache-Control']).toContain('s-maxage=60');
    expect(out.json.items).toEqual([{
      rank: 1,
      handle: 'Nova',
      avatarKey: 'comet',
      score: 330,
      accuracy: 98,
      combo: 7,
      runCount: 4,
      language: 'en',
      mode: 'all',
    }]);
    expect(JSON.stringify(out.json)).not.toContain('user-1');
    expect(JSON.stringify(out.json)).not.toContain('private@example.com');
    expect(JSON.stringify(out.json)).not.toContain('secret phrase');
    expect(mocks.readCalls.filter(({ path }) => path.includes('/gameProfile/public'))).toEqual([]);
    expect(mocks.collectionReads).toContainEqual(expect.objectContaining({
      path: `gameRankings/${bucket}/rows`,
      cap: 20,
      filters: [{ field: 'publicRankingsEnabled', operator: '==', value: true }],
    }));
  });

  it('filters legacy ranking rows unless the current profile explicitly opts in', async () => {
    const week = (await import('../lib/game-arcade.js')).weekKeyForDate();
    const bucket = `${week}_en_all`;
    mocks.docs.set(`gameRankings/${bucket}/rows/legacy-user`, {
      handle: 'Legacy', score: 999, language: 'en', mode: 'all',
    });
    mocks.docs.set('users/legacy-user/gameProfile/public', {
      handle: 'Legacy',
      // A missing boolean is a legacy implicit state, not consent.
    });

    const out = await invoke(rankingsHandler, {
      method: 'GET',
      url: '/api/game-rankings?language=en&period=weekly&mode=all',
      headers: { origin: 'https://hablaya.cloud' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.items).toEqual([]);
    expect(mocks.readCalls.filter(({ path }) => path.includes('/gameProfile/public'))).toEqual([]);
  });

  it('rejects cache-busting, duplicate, and invalid mode parameters before Firestore work', async () => {
    const urls = [
      '/api/game-rankings?language=en&cacheBust=1',
      '/api/game-rankings?language=en&mode=all&mode=context',
      '/api/game-rankings?language=en&mode=not-a-game',
      '/api/game-rankings?language=en&mode=all+',
      '/api/game-rankings?language=en&mode=all%20%20',
      '/api/game-rankings?language=en&mode=ALL',
    ];

    for (const url of urls) {
      const out = await invoke(rankingsHandler, {
        method: 'GET',
        url,
        headers: { origin: 'https://hablaya.cloud' },
      });
      expect(out.statusCode).toBe(400);
    }

    expect(mocks.consumeIPSafe).not.toHaveBeenCalled();
    expect(mocks.collectionReads).toEqual([]);
  });
});
