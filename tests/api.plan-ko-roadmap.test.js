import { Firestore } from 'firebase-admin/firestore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';
import { getCoursePackV3 } from '../lib/course-v3.js';

const mocks = vi.hoisted(() => ({ writes: [], validate: vi.fn(), writeTrack: vi.fn(async () => {}) }));
vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'isolated-plan-fixture' })),
  corsHeaders: () => ({}),
  jsonResponse: (res, status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); },
  handleError: (error, _req, res) => { res.statusCode = error.status || 500; res.end(JSON.stringify({ error: 'plan_failed' })); },
}));
vi.mock('../lib/firebase-admin.js', () => ({ db: () => ({ doc: path => ({
  get: async () => ({ exists: false }),
  set: async (data, options) => { mocks.validate(path, data, options); mocks.writes.push({ path, data }); },
}) }) }));
vi.mock('../lib/userProfile.js', () => ({ getProfile: async () => ({
  targetLanguage: 'ko', activeTargetLanguage: 'ko', nativeLanguage: 'en', cefrLevel: 'A0', hoursPerWeek: 2,
}) }));
vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: async () => ({ targetLanguage: 'ko', nativeLanguage: 'en', level: 'A0' }),
  readTrack: async () => ({ exists: true, data: { targetLanguage: 'ko', nativeLanguage: 'en', cefrLevel: 'A0', cefrSource: 'placement' } }),
  trackSubdocPath: (uid, language, collection, id) => `users/${uid}/languageTracks/${language}/${collection}/${id}`,
  writeTrack: mocks.writeTrack,
}));
vi.mock('../lib/learner-state.js', () => ({ readPlanForTrack: async () => ({ plan: null }) }));
vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: async () => {} }));
import handler from '../api/plan.js';

let validator;
beforeEach(() => {
  vi.clearAllMocks(); mocks.writes = [];
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('HABLAYA_COURSE_PREVIEW', '1');
  vi.stubEnv('HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE', '0');
  vi.stubEnv('HABLAYA_COURSE_RELEASE', '0');
  validator = new Firestore({ projectId: 'demo-plan-shape-validation', preferRest: true });
  // batch.set performs the installed SDK's exact recursive validation without
  // committing, contacting Google, or requiring a service-account credential.
  mocks.validate.mockImplementation((path, data, options) => validator.batch().set(validator.doc(path), data, options));
});
afterEach(async () => { await validator.terminate(); vi.unstubAllEnvs(); });

describe('KO A0 roadmap persistence', () => {
  it('persists the actual preview roadmap while keeping an unauthored voice goal absent', async () => {
    const out = await invoke(handler, { method: 'POST', url: '/api/plan', body: {
      targetLanguage: 'ko', nativeLanguage: 'en', level: 'A0', goals: ['travel'], hoursPerWeek: 2,
    } });
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ source: 'course_catalog', plan: { targetLanguage: 'ko', nativeLanguage: 'en', level: 'A0' } });
    expect(mocks.writes).toHaveLength(2);
    expect(mocks.writes.map(row => row.path)).toEqual([
      'users/isolated-plan-fixture/languageTracks/ko/plan/current', 'users/isolated-plan-fixture/plan/current',
    ]);
    for (const { data } of mocks.writes) {
      expect(data.curriculum.topics[0].voiceMission).not.toHaveProperty('communicativeGoal');
      expect(data.units[0].voiceMission).not.toHaveProperty('communicativeGoal');
      expect(data.units[0].scenario).toEqual([]);
    }
    expect(mocks.writeTrack).toHaveBeenLastCalledWith('isolated-plan-fixture', 'ko',
      expect.objectContaining({ planStaleAt: expect.anything() }), { activate: true });
  });

  it('preserves authored mission goals and retains strict SDK rejection of unrelated undefined data', () => {
    for (const language of ['en', 'es']) {
      const chapter = getCoursePackV3(language, 'A0').chapters[0];
      const scenario = chapter.scenarioVariants.find(item => item.id === `${chapter.topicId}:everyday-transfer`)
        || chapter.scenarioVariants[0];
      expect(chapter.voiceMission.communicativeGoal).toBe(scenario?.scenario?.[2] || chapter.scenario[2]);
      expect(chapter.voiceMission.communicativeGoal).toBeTruthy();
    }
    expect(() => mocks.validate('checks/undefined', { nested: { requiredValue: undefined } })).toThrow(/undefined/);
  });
});
