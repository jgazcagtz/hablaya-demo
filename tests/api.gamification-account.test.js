import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  writes: [],
}));

function snap(path) {
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function setDoc(path, data, options = {}) {
  mocks.writes.push({ path, data, options });
  mocks.docs.set(path, options.merge
    ? { ...(mocks.docs.get(path) || {}), ...data }
    : { ...data });
}

function collectionSnap(path) {
  const prefix = `${path}/`;
  const docs = [];
  for (const [docPath, data] of mocks.docs.entries()) {
    if (!docPath.startsWith(prefix)) continue;
    const id = docPath.slice(prefix.length);
    if (!id || id.includes('/')) continue;
    docs.push({ id, data: () => data });
  }
  return { docs };
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => snap(path)),
      set: vi.fn(async (data, options) => setDoc(path, data, options)),
    })),
    collection: vi.fn((path) => ({
      get: vi.fn(async () => collectionSnap(path)),
    })),
    runTransaction: vi.fn(async (fn) => {
      const pending = [];
      const result = await fn({
        get: vi.fn(async (ref) => snap(ref.path)),
        set: vi.fn((ref, data, options) => pending.push({ path: ref.path, data, options })),
      });
      pending.forEach(({ path, data, options }) => setDoc(path, data, options));
      return result;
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
    targetLanguage: incoming.targetLanguage || incoming.language || 'en',
  })),
  trackCollectionPath: (uid, language, collection) =>
    `users/${uid}/languageTracks/${language}/${collection}`,
  trackSubdocPath: (uid, language, collection, id) =>
    `users/${uid}/languageTracks/${language}/${collection}/${id}`,
}));

const handler = (await import('../api/gamification.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.writes = [];
});

describe('account-wide gamification settings', () => {
  it('stores the daily goal at account authority and mirrors the active track', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/gamification',
      body: {
        action: 'set_daily_goal',
        language: 'pt',
        dailyGoalXp: 90,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.docs.get('users/user-1/progress/summary')).toMatchObject({
      accountProgressVersion: 1,
      accountScope: 'account',
      dailyGoalXp: 90,
    });
    expect(mocks.docs.get('users/user-1/languageTracks/pt/progress/summary')).toMatchObject({
      dailyGoalXp: 90,
    });
  });

  it('dedupes a streak-freeze request after switching languages', async () => {
    const first = await invoke(handler, {
      method: 'POST',
      url: '/api/gamification',
      body: {
        action: 'streak_freeze',
        language: 'pt',
        requestId: 'freeze-1',
      },
    });
    const replay = await invoke(handler, {
      method: 'POST',
      url: '/api/gamification',
      body: {
        action: 'streak_freeze',
        language: 'en',
        requestId: 'freeze-1',
      },
    });

    expect(first.json).toMatchObject({ ok: true, remaining: 1 });
    expect(replay.json).toMatchObject({ ok: true, remaining: 1, replay: true });
    expect(mocks.docs.get('users/user-1/progress/summary')).toMatchObject({
      streakFreezesAvailable: 1,
      streakFreezesUsed: 1,
      lastFreezeRequestId: 'freeze-1',
    });
    expect(mocks.docs.has('users/user-1/languageTracks/en/progress/summary')).toBe(false);
  });

  it('shows account badges in every language while retaining legacy track badges', async () => {
    mocks.docs.set('users/user-1/badges/streak_3', {
      awardedAt: { toMillis: () => 100 },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/badges/first_word', {
      awardedAt: { toMillis: () => 50 },
    });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/gamification?action=badges&language=pt',
    });

    expect(out.statusCode).toBe(200);
    const byId = new Map(out.json.items.map((item) => [item.id, item]));
    expect(byId.get('streak_3')).toMatchObject({ earned: true, awardedAt: 100 });
    expect(byId.get('first_word')).toMatchObject({ earned: true, awardedAt: 50 });
  });
});
