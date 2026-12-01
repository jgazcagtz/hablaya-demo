import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  sets: [],
  writeTrack: vi.fn(async () => {}),
  consume: vi.fn(async () => {}),
  transactionTail: Promise.resolve(),
  failDoneSetOnce: false,
  profile: {},
  planJSON: vi.fn(),
}));

const baseSession = {
  done: false,
  currentIndex: 2,
  total: 2,
  targetLanguage: 'pt',
  nativeLanguage: 'es',
  band: 'A2',
  items: [
    { band: 'A2', skill: 'reading' },
    { band: 'B1', skill: 'listening' },
  ],
  answers: [
    { correct: true, band: 'A2' },
    { correct: false, band: 'B1' },
  ],
};
const session = { ...baseSession };

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  corsHeaders: vi.fn(() => ({})),
  jsonResponse: vi.fn((res, status, body) => {
    res.statusCode = status;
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
  db: vi.fn(() => {
    const snapshot = (path) => path.endsWith('/placementSessions/session-1')
      ? { exists: true, data: () => session }
      : path === 'users/user-1' ? { exists: true, data: () => mocks.profile } : { exists: false, data: () => ({}) };
    const applySet = (path, data, options) => {
      if (path.endsWith('/placementSessions/session-1') && data?.done === true && mocks.failDoneSetOnce) {
        mocks.failDoneSetOnce = false;
        throw new Error('simulated_final_session_write_failure');
      }
      mocks.sets.push({ path, data, options });
      if (path === 'users/user-1') Object.assign(mocks.profile, data);
      if (path.endsWith('/placementSessions/session-1')) {
        if (options?.merge) Object.assign(session, data);
        else {
          for (const key of Object.keys(session)) delete session[key];
          Object.assign(session, data);
        }
      }
    };
    const doc = (path) => ({
      path,
      get: vi.fn(async () => snapshot(path)),
      set: vi.fn(async (data, options) => applySet(path, data, options)),
    });
    return {
      doc: vi.fn(doc),
      runTransaction: vi.fn((callback) => {
        const run = mocks.transactionTail.then(() => callback({
          get: async (ref) => snapshot(ref.path),
          set: (ref, data, options) => applySet(ref.path, data, options),
        }));
        mocks.transactionTail = run.catch(() => {});
        return run;
      }),
    };
  }),
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
}));

vi.mock('../lib/placementPrompts.js', () => ({
  placementWritingRubricPrompt: vi.fn(() => ''),
  PLACEMENT_RUBRIC_SCHEMA: {},
  aggregateFinalBand: vi.fn(() => ({ finalBand: 'A2', receptiveBand: 'B1' })),
  skillSubScores: vi.fn(() => ({ reading: 1, listening: 0 })),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async () => ({
    targetLanguage: 'pt',
    nativeLanguage: 'es',
    level: 'A2',
  })),
  trackSubdocPath: vi.fn((uid, language, collection, docId) =>
    `users/${uid}/languageTracks/${language}/${collection}/${docId}`),
  writeTrack: mocks.writeTrack,
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: vi.fn(),
}));

const handler = (await import('../api/placement/complete.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sets = [];
  mocks.transactionTail = Promise.resolve();
  mocks.failDoneSetOnce = false;
  mocks.profile = {};
  for (const key of Object.keys(session)) delete session[key];
  Object.assign(session, baseSession);
});

describe('POST /api/placement/complete evidence persistence', () => {
  it('blocks a second pre-started free session after another assessment completed', async () => {
    mocks.profile = { placementCompletedAt: 'server-time', placementCompletedSessionId: 'another-session' };
    const out = await invoke(handler, { method: 'POST', body: { sessionId: 'session-1', targetLanguage: 'pt', skipped: true } });
    expect(out.statusCode).toBe(403);
    expect(out.json.error).toBe('placement_retake_unlock_required');
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.writeTrack).not.toHaveBeenCalled();
  });

  it('reserves the free assessment across different sessions before grading', async () => {
    mocks.profile = { placementCompletionSessionId: 'another-session', placementCompletionLeaseUntil: new Date(Date.now() + 120000) };
    const out = await invoke(handler, { method: 'POST', body: { sessionId: 'session-1', targetLanguage: 'pt', skipped: true } });
    expect(out.statusCode).toBe(409);
    expect(out.json.error).toBe('completion_in_progress');
    expect(mocks.consume).not.toHaveBeenCalled();
  });

  it('persists a voice-only estimate as provisional without fabricated receptive scores', async () => {
    Object.assign(session, { mode: 'voice_v2', currentIndex: 4, total: 4, items: [], answers: [], speaking: {
      currentIndex: 4, samples: Array.from({ length: 4 }, (_, promptIndex) => ({ promptIndex, source: 'elevenlabs_stt', transcript: `Resposta ${promptIndex}`, prompt: `Pergunta ${promptIndex}` })),
    } });
    mocks.planJSON.mockResolvedValue({ plan: { suggestedBand: 'A2', sufficientEvidence: true, evidence: [{ sampleIndex: 0, quote: 'Resposta 0' }] } });
    const out = await invoke(handler, { method: 'POST', body: { sessionId: 'session-1', targetLanguage: 'pt', skipped: true } });
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ mode: 'voice_v2', cefrLevel: 'A2', isProvisional: true, skillScores: {}, receptiveBand: null });
    expect(mocks.writeTrack).toHaveBeenCalledWith('user-1', 'pt', expect.objectContaining({ isProvisional: true, placementSpeakingBand: 'A2' }), { activate: true });
    expect(mocks.profile.placementCompletedSessionId).toBe('session-1');
  });

  it('stores compact placement evidence and marks the existing plan stale', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/placement/complete',
      headers: { authorization: 'Bearer test' },
      body: {
        sessionId: 'session-1',
        targetLanguage: 'pt',
        skipped: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      cefrLevel: 'A2',
      receptiveBand: 'B1',
      skillScores: { reading: 1, listening: 0 },
      planStale: true,
    });
    expect(mocks.writeTrack).toHaveBeenCalledWith('user-1', 'pt', expect.objectContaining({
      cefrLevel: 'A2',
      cefrSource: 'placement',
      placementSkillScores: { reading: 1, listening: 0 },
      placementEvidence: expect.objectContaining({
        skillScores: { reading: 1, listening: 0 },
        receptiveBand: 'B1',
        itemCount: 2,
        assessedAt: 'server-time',
      }),
      planStaleAt: 'server-time',
    }), { activate: true });
    expect(mocks.sets.some((entry) => entry.path.includes('/placements/'))).toBe(true);
    expect(mocks.sets.some((entry) => entry.path.endsWith('/placementSessions/session-1')
      && entry.data.done === true
      && entry.data.completionResult?.cefrLevel === 'A2')).toBe(true);
  });

  it('replays a stored completion result without repeating writes', async () => {
    Object.assign(session, {
      done: true,
      finalBand: 'A2',
      completionResult: {
        cefrLevel: 'A2',
        receptiveBand: 'B1',
        productiveBand: null,
        speakingBand: null,
        skillScores: { reading: 1, listening: 0 },
        auditId: 'audit-existing',
        planStale: true,
      },
    });

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/placement/complete',
      headers: { authorization: 'Bearer test' },
      body: {
        sessionId: 'session-1',
        targetLanguage: 'pt',
        skipped: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual(session.completionResult);
    expect(mocks.writeTrack).not.toHaveBeenCalled();
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.sets).toEqual([]);
  });

  it('leases finalization so concurrent retries do not grade or write twice', async () => {
    let releaseWrite;
    mocks.writeTrack.mockImplementationOnce(() => new Promise((resolve) => { releaseWrite = resolve; }));

    const request = () => invoke(handler, {
      method: 'POST',
      url: '/api/placement/complete',
      headers: { authorization: 'Bearer test' },
      body: {
        sessionId: 'session-1',
        targetLanguage: 'pt',
        skipped: true,
      },
    });

    const firstPromise = request();
    await vi.waitFor(() => expect(mocks.writeTrack).toHaveBeenCalledTimes(1));
    const concurrent = await request();

    expect(concurrent.statusCode).toBe(409);
    expect(concurrent.json).toEqual({ error: 'completion_in_progress', retryable: true });
    expect(mocks.consume).toHaveBeenCalledTimes(1);

    releaseWrite();
    const first = await firstPromise;
    expect(first.statusCode).toBe(200);
    expect(mocks.writeTrack).toHaveBeenCalledTimes(1);
    expect(mocks.sets.filter((entry) => entry.path.includes('/placements/'))).toHaveLength(1);
  });

  it('reuses a durable prepared result after the final session write fails', async () => {
    mocks.failDoneSetOnce = true;
    const request = () => invoke(handler, {
      method: 'POST',
      url: '/api/placement/complete',
      headers: { authorization: 'Bearer test' },
      body: {
        sessionId: 'session-1',
        targetLanguage: 'pt',
        skipped: true,
      },
    });

    const first = await request();
    expect(first.statusCode).toBe(500);
    expect(session.done).toBe(false);
    expect(session.completionPrepared).toMatchObject({
      version: 1,
      finalBand: 'A2',
      auditId: 'completion_session-1',
    });

    const preparedResult = session.completionPrepared.completionResult;
    const retry = await request();
    expect(retry.statusCode).toBe(200);
    expect(retry.json).toEqual(preparedResult);
    expect(mocks.consume).toHaveBeenCalledTimes(1);
    expect(mocks.writeTrack).toHaveBeenCalledTimes(2);
    const auditPaths = mocks.sets
      .filter((entry) => entry.path.includes('/placements/'))
      .map((entry) => entry.path);
    expect(new Set(auditPaths)).toEqual(new Set([
      'users/user-1/languageTracks/pt/placements/completion_session-1',
    ]));
    expect(session).toMatchObject({ done: true, finalBand: 'A2', completionPrepared: null });
  });

  it('rejects path-shaped session ids before touching Firestore state', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/placement/complete',
      body: { sessionId: '../session-1', targetLanguage: 'pt', skipped: true },
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'invalid_sessionId' });
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.writeTrack).not.toHaveBeenCalled();
  });
});
