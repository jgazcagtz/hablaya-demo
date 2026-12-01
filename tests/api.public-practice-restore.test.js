import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({ docs: new Map(), clocks: new Map(), read: vi.fn(),
  write: vi.fn(() => { throw new Error('restore_must_not_write'); }),
  requireUser: vi.fn(), ensure: vi.fn(), award: vi.fn() }));
vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser, corsHeaders: () => ({}),
  jsonResponse: (res, code, body, headers = {}) => {
    res.statusCode = code;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.end(JSON.stringify(body));
  },
  handleError: (error, _req, res) => {
    res.statusCode = error.status || 500; res.end(JSON.stringify({ error: error.status ? error.message : 'internal_error' }));
  },
}));
vi.mock('../lib/firebase-admin.js', () => ({ db: () => ({
  doc: (path) => ({ path, set: mocks.write, update: mocks.write, delete: mocks.write,
    get: async () => { mocks.read(path); return { exists: mocks.docs.has(path),
      data: () => mocks.docs.get(path), createTime: mocks.clocks.has(path) ? { toMillis: () => mocks.clocks.get(path) } : undefined }; },
  }),
  runTransaction: mocks.write, batch: mocks.write,
}) }));
vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: mocks.ensure,
  trackDocPath: (uid, language) => `users/${uid}/languageTracks/${language}`,
  trackSubdocPath: (uid, language, collection, id) => `users/${uid}/languageTracks/${language}/${collection}/${id}`,
}));
vi.mock('../lib/prompt-service.js', () => ({ findPromptForTrack: vi.fn() }));
vi.mock('../lib/course-context.js', () => ({ resolveActivityCourseContext: vi.fn() }));
vi.mock('../lib/progress-events.js', () => ({ awardProgressEvent: mocks.award }));
const handler = (await import('../api/practice-runs.js')).default;
const NOW = Date.parse('2026-09-05T23:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const TRACK = 'users/owner/languageTracks/en';
const path = (id = 'practice-anchor') => `${TRACK}/practiceRuns/${id}`;
const base = { practiceRunId: 'practice-anchor', publicPracticeId: 'en-hotel-b1-v1', language: 'en', surface: 'text' };
const context = { targetLanguage: 'en', nativeLanguage: 'es', level: 'A0', profile: { activeTargetLanguage: 'en' } };
function seed(id = 'practice-anchor', patch = {}, createdAt = NOW - 1000) {
  mocks.docs.set(path(id), { practiceRunId: id, originPracticeId: 'en-hotel-b1-v1',
    promptId: 'public-en-hotel-b1-v1', language: 'en', nativeLanguage: 'fr', level: 'B2',
    surface: 'text', status: 'started', turnIds: [], startedAt: new Date(NOW - 500),
    context: { privateInstructions: 'private-instructions' }, transcript: 'private-transcript', uid: 'private-owner',
    ...patch });
  if (createdAt !== undefined) mocks.clocks.set(path(id), createdAt);
}
function request(patch = {}, suffix = '') {
  return invoke(handler, { method: 'GET', url: `/api/practice-runs?${new URLSearchParams({ ...base, ...patch })}${suffix}` });
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.docs.clear(); mocks.clocks.clear();
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  mocks.requireUser.mockResolvedValue({ uid: 'owner' });
  mocks.ensure.mockResolvedValue(context);
  seed();
});
afterEach(() => {
  expect(mocks.write).not.toHaveBeenCalled(); expect(mocks.award).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('authenticated read-only public practice restoration', () => {
  it('uses the current server context and returns only the existing public projection', async () => {
    const before = structuredClone([...mocks.docs]);
    const out = await request();
    expect(out.statusCode).toBe(200);
    expect(out.headers['Cache-Control']).toBe('private, no-store');
    expect(out.json).toMatchObject({ requestedPracticeRunId: 'practice-anchor', restoredFromActiveMode: false,
      context: { language: 'en', nativeLanguage: 'es', level: 'A0' },
      run: { practiceRunId: 'practice-anchor', originPracticeId: 'en-hotel-b1-v1', level: 'B2', status: 'started' } });
    expect(out.body).not.toMatch(/private-instructions|private-transcript|private-owner/);
    expect(out.json.run).not.toHaveProperty('context');
    expect(mocks.ensure).toHaveBeenCalledWith('owner', { targetLanguage: 'en' },
      { targetLanguage: 'en', level: 'A2' }, { create: false, activate: false });
    expect(mocks.read.mock.calls.flat()).toEqual([path()]);
    expect([...mocks.docs]).toEqual(before);
  });

  it('authenticates before parsing or reading any practice data', async () => {
    mocks.requireUser.mockRejectedValueOnce(Object.assign(new Error('invalid_token'), { status: 401 }));
    const out = await request({}, '&uid=other');
    expect(out.statusCode).toBe(401);
    expect(out.headers['Cache-Control']).toBe('private, no-store');
    expect(mocks.ensure).not.toHaveBeenCalled(); expect(mocks.read).not.toHaveBeenCalled();
  });

  it.each([
    [{}, '&uid=other'], [{}, '&surface=voice'], [{}, '&language=en'],
    [{ practiceRunId: '../another' }, ''], [{ practiceRunId: 'practice- spaced' }, ''],
    [{ practiceRunId: 'practice-' }, ''], [{ practiceRunId: 'practice-' + 'a'.repeat(111) }, ''],
    [{ publicPracticeId: 'untrusted' }, ''], [{ language: 'fr' }, ''],
    [{ surface: 'video' }, ''], [{ surface: '' }, ''],
  ])('rejects unknown, duplicate or malformed query input %j %s', async (patch, suffix) => {
    expect((await request(patch, suffix)).statusCode).toBe(400);
    expect(mocks.ensure).not.toHaveBeenCalled(); expect(mocks.read).not.toHaveBeenCalled();
  });

  it('requires all four exact query parameters', async () => {
    const params = new URLSearchParams(base); params.delete('surface');
    expect((await invoke(handler, { url: `/api/practice-runs?${params}` })).statusCode).toBe(400);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it('cannot read a run owned by another authenticated user', async () => {
    mocks.docs.set(path().replace('users/owner/', 'users/another/'), mocks.docs.get(path()));
    mocks.docs.delete(path());
    expect((await request()).statusCode).toBe(404);
    expect(mocks.read.mock.calls.flat()).toEqual([path()]);
  });

  it.each([
    { ...context, profile: { activeTargetLanguage: 'fr', targetLanguage: 'en' } },
    { ...context, nativeLanguage: 'en' }, { ...context, nativeLanguage: 'xx' },
    { ...context, level: 'invented' }, { ...context, targetLanguage: 'fr' },
  ])('rejects changed or invalid account context without reading a run %j', async (resolved) => {
    mocks.ensure.mockResolvedValueOnce(resolved);
    expect((await request()).statusCode).toBe(409); expect(mocks.read).not.toHaveBeenCalled();
  });

  it('retains the existing free-target authorization boundary', async () => {
    mocks.ensure.mockRejectedValueOnce(Object.assign(new Error('target_language_locked'), { status: 403 }));
    expect((await request()).statusCode).toBe(403); expect(mocks.read).not.toHaveBeenCalled();
  });

  it.each([
    { originPracticeId: 'en-weekend-v1' }, { practiceRunId: 'practice-other' },
    { language: 'fr' }, { surface: 'video' }, { status: 'abandoned' }, { status: 'superseded' }, { status: 'unknown' },
  ])('refuses unrelated or closed existing work %j', async (patch) => {
    seed('practice-anchor', patch);
    expect((await request()).statusCode).toBe(409);
  });

  it.each([NOW - DAY, NOW - DAY - 1, NOW + 1, NaN])('uses the immutable clock and refuses invalid age %s', async (createdAt) => {
    seed('practice-anchor', { startedAtMs: NOW, startedAt: new Date(NOW) }, createdAt);
    expect((await request()).statusCode).toBe(410);
  });

  it('accepts the last millisecond before expiry and supports an existing server startedAt fallback', async () => {
    seed('practice-anchor', {}, NOW - DAY + 1);
    expect((await request()).statusCode).toBe(200);
    mocks.clocks.delete(path());
    expect((await request()).statusCode).toBe(200);
    mocks.docs.get(path()).startedAt = undefined;
    expect((await request()).statusCode).toBe(410);
  });

  it('returns completed status without creating, activating or rewarding another run', async () => {
    seed('practice-anchor', { status: 'completed', turnIds: ['turn-a', 'turn-b'], completedAtMs: NOW - 50 });
    const first = await request(); const replay = await request();
    expect(first.statusCode).toBe(200); expect(replay.json).toEqual(first.json);
    expect(first.json.run).toMatchObject({ status: 'completed', turnCount: 2 });
  });

  it('recovers an older Voice marker only through the current owned matching Text run', async () => {
    seed('practice-anchor', { surface: 'voice', status: 'superseded' });
    seed('practice-text', { surface: 'text', status: 'active', turnIds: ['turn-a'] });
    mocks.docs.set(TRACK, { activePracticeRunId: 'practice-text' });
    const out = await request();
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ requestedPracticeRunId: 'practice-anchor', restoredFromActiveMode: true,
      run: { practiceRunId: 'practice-text', surface: 'text', turnCount: 1 } });
    expect(mocks.read.mock.calls.flat()).toEqual([path(), TRACK, path('practice-text')]);
  });

  it.each([
    [{ originPracticeId: 'en-weekend-v1' }, NOW - 1000, 409],
    [{ surface: 'voice' }, NOW - 1000, 409],
    [{ language: 'fr' }, NOW - 1000, 409],
    [{ status: 'abandoned' }, NOW - 1000, 409],
    [{ status: 'superseded' }, NOW - 1000, 409],
    [{}, NOW - DAY, 410],
  ])('does not recover through unrelated, closed or expired current work %j', async (patch, age, status) => {
    seed('practice-anchor', { surface: 'voice', status: 'superseded' });
    seed('practice-text', patch, age); mocks.docs.set(TRACK, { activePracticeRunId: 'practice-text' });
    expect((await request()).statusCode).toBe(status);
  });

  it('never resurrects an expired or abandoned anchor via a fresh active run', async () => {
    seed('practice-anchor', { surface: 'voice', status: 'superseded' }, NOW - DAY);
    seed('practice-text'); mocks.docs.set(TRACK, { activePracticeRunId: 'practice-text' });
    expect((await request()).statusCode).toBe(410);
    seed('practice-anchor', { surface: 'voice', status: 'abandoned' });
    expect((await request()).statusCode).toBe(409);
    expect(mocks.read.mock.calls.flat()).toEqual([path(), path()]);
  });

  it.each(['', 'practice-anchor', '../another'])('refuses absent or invalid active pointers %s', async (activePracticeRunId) => {
    seed('practice-anchor', { surface: 'voice', status: 'superseded' });
    mocks.docs.set(TRACK, { activePracticeRunId });
    expect((await request()).statusCode).toBe(409);
  });
});
