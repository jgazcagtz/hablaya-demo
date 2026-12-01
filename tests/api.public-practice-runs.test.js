import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({ ensure: vi.fn(), start: vi.fn(), abandon: vi.fn() }));
vi.mock('../lib/auth-node.js', () => ({
  requireUser: async () => ({ uid: 'owner' }), corsHeaders: () => ({}),
  jsonResponse: (res, code, body) => { res.statusCode = code; res.end(JSON.stringify(body)); },
  handleError: (error, _req, res) => { res.statusCode = error.status || 500; res.end(JSON.stringify({ error: error.message })); },
}));
vi.mock('../lib/languageTracks.js', () => ({ ensureLanguageTrack: mocks.ensure }));
vi.mock('../lib/practice-runs.js', () => ({ startPracticeRun: mocks.start, abandonPracticeRun: mocks.abandon, publicPracticeRun: (run) => run, readPublicPracticeRun: vi.fn() }));
const handler = (await import('../api/practice-runs.js')).default;
function request(body) { return invoke(handler, { method: 'POST', url: '/api/practice-runs', headers: {}, body }); }
beforeEach(() => {
  vi.clearAllMocks();
  mocks.ensure.mockResolvedValue({ targetLanguage: 'fr', nativeLanguage: 'en', level: 'B1', profile: { activeTargetLanguage: 'fr', targetLanguage: 'fr' } });
  mocks.start.mockResolvedValue({ practiceRunId: 'practice-server', language: 'fr', level: 'B1' });
});

describe('public practice endpoint account boundary', () => {
  it('uses authenticated UID and current server placement/native preferences without activating another track', async () => {
    const out = await request({ publicPracticeId: 'fr-cafe-v1', launchKey: 'request-key-123', language: 'fr',
      level: 'A0', nativeLanguage: 'ko', uid: 'another', surface: 'text' });
    expect(out.statusCode).toBe(200);
    expect(mocks.ensure).toHaveBeenCalledWith('owner', { targetLanguage: 'fr' }, expect.any(Object), { create: false, activate: false });
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ uid: 'owner', effectiveLevel: 'B1',
      resolved: expect.objectContaining({ nativeLanguage: 'en' }), surface: 'text' }));
  });

  it('rejects a valid exercise that conflicts with the existing active target', async () => {
    mocks.ensure.mockResolvedValue({ targetLanguage: 'fr', nativeLanguage: 'en', level: 'B1', profile: { activeTargetLanguage: 'ko' } });
    const out = await request({ publicPracticeId: 'fr-cafe-v1', language: 'fr', launchKey: 'request-key-123' });
    expect(out.statusCode).toBe(409);
    expect(out.json).toMatchObject({ error: 'practice_target_conflict', targetLanguage: 'ko' });
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('preserves the same boundary for a D7 prompt URL without a signup intent', async () => {
    const out = await request({ promptId: 'public-fr-cafe-v1', language: 'fr', level: 'C2', surface: 'voice' });
    expect(out.statusCode).toBe(200);
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ effectiveLevel: 'B1', publicPracticeId: '', promptId: 'public-fr-cafe-v1' }));
  });

  it.each([{ publicPracticeId: 'invented' }, { promptId: 'public-invented' }])('rejects unallowlisted public IDs %j', async (input) => {
    expect((await request({ ...input, language: 'fr' })).statusCode).toBe(400);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('retains server free-target access errors without attempting a practice write', async () => {
    mocks.ensure.mockRejectedValueOnce(Object.assign(new Error('target_language_locked'), { status: 403 }));
    expect((await request({ publicPracticeId: 'fr-cafe-v1', language: 'fr', launchKey: 'request-key-123' })).statusCode).toBe(403);
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
