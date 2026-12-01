import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  listUsers: vi.fn(),
  getUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  docGet: vi.fn(),
  docSet: vi.fn(async () => {}),
  collectionDocs: new Map(),
  collectionGroupDocs: new Map(),
  collectionReads: [],
  recursiveDelete: vi.fn(async () => {}),
  auditAdd: vi.fn(async () => {}),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/auth-node.js', () => {
  class AuthError extends Error {
    constructor(msg, status = 401, detail = null) {
      super(msg);
      this.status = status;
      this.detail = detail;
    }
  }
  return {
    AuthError,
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
      res.end(JSON.stringify(err?.detail
        ? { error: err?.message || 'internal_error', ...err.detail }
        : { error: err?.message || 'internal_error' }));
    }),
  };
});

vi.mock('../lib/firebase-admin.js', () => ({
  adminAuth: vi.fn(() => ({
    listUsers: mocks.listUsers,
    getUser: mocks.getUser,
    updateUser: mocks.updateUser,
    deleteUser: mocks.deleteUser,
  })),
  db: vi.fn(() => ({
    doc: (path) => ({
      path,
      get: () => mocks.docGet(path),
      set: (data, opts) => mocks.docSet(path, data, opts),
    }),
    collection: (path) => {
      mocks.collectionReads.push(path);
      const rows = mocks.collectionDocs.get(path) || [];
      const docs = rows.map((row) => ({
        id: row.id,
        data: () => row.data,
      }));
      const query = {
        add: mocks.auditAdd,
        count: () => ({ get: vi.fn(async () => ({ data: () => ({ count: rows.length }) })) }),
        orderBy: vi.fn(() => query),
        limit: vi.fn(() => query),
        get: vi.fn(async () => ({ docs, empty: docs.length === 0 })),
      };
      return query;
    },
    collectionGroup: (name) => {
      mocks.collectionReads.push(`collectionGroup:${name}`);
      const rows = mocks.collectionGroupDocs.get(name) || [];
      return {
        count: () => ({ get: vi.fn(async () => ({ data: () => ({ count: rows.length }) })) }),
      };
    },
    recursiveDelete: mocks.recursiveDelete,
  })),
}));

const handler = (await import('../api/admin/users.js')).default;

function snap(data) {
  return data
    ? { exists: true, data: () => data }
    : { exists: false, data: () => ({}) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.collectionDocs.clear();
  mocks.collectionGroupDocs.clear();
  mocks.collectionReads = [];
  process.env.HABLAYA_ADMIN_EMAILS = 'jorge@hablaya.cloud';
  process.env.HABLAYA_ADMIN_REQUIRE_CLAIM = '';
  mocks.requireUser.mockResolvedValue({
    uid: 'admin-1',
    email: 'jorge@hablaya.cloud',
    claims: { email: 'jorge@hablaya.cloud' },
  });
  mocks.listUsers.mockResolvedValue({
    users: [{
      uid: 'student-1',
      email: 'student@example.com',
      displayName: 'Student One',
      disabled: false,
      emailVerified: true,
      providerData: [{ providerId: 'password' }],
      metadata: {
        creationTime: '2026-05-01T00:00:00.000Z',
        lastSignInTime: '2026-05-02T00:00:00.000Z',
      },
    }],
    pageToken: null,
  });
  mocks.docGet.mockImplementation(async (path) => {
    if (path === 'users/student-1') {
      return snap({
        email: 'student@example.com',
        displayName: 'Student One',
        nativeLanguage: 'es',
        targetLanguage: 'en',
        cefrLevel: 'A2',
        createdAt: '2026-05-01T00:00:00.000Z',
        lastLogin: '2026-05-02T00:00:00.000Z',
      });
    }
    if (path === 'users/student-1/progress/summary') {
      return snap({ xp: 120, streak: 3, chatTurns: 5, updatedAt: '2026-05-03T00:00:00.000Z' });
    }
    if (path === 'users/student-1/plan/current') {
      return snap({ targetLanguage: 'en', nativeLanguage: 'es', level: 'A2', units: [{ lessons: [{ id: 'l1' }] }] });
    }
    return snap(null);
  });
});

describe('/api/admin/users', () => {
  it('lists Firebase Auth users decorated with Firestore signup progress', async () => {
    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.users).toHaveLength(1);
    expect(out.json.users[0]).toMatchObject({
      uid: 'student-1',
      email: 'student@example.com',
      signup: { label: 'Active', percent: 100 },
      progress: { xp: 120, streak: 3 },
      plan: { exists: true, lessonCount: 1 },
      activeTrack: expect.objectContaining({ targetLanguage: 'en' }),
      health: expect.arrayContaining(['active']),
      healthReasons: expect.arrayContaining(['Learner has completed setup and has activity.']),
    });
  });

  it('returns an admin-only app overview when requested', async () => {
    mocks.collectionDocs.set('users', [
      { id: 'student-1', data: { email: 'student@example.com' } },
      { id: 'student-2', data: { email: 'second@example.com' } },
    ]);
    mocks.collectionGroupDocs.set('conversations', [{ id: 'conv-1', data: {} }]);
    mocks.collectionGroupDocs.set('lessonProgress', [{ id: 'lesson-1', data: {} }, { id: 'lesson-2', data: {} }]);

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users?overview=1',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.overview).toMatchObject({
      auth: { returnedUsers: 1, hasMoreUsers: false },
      students: {
        total: 1,
        active: 1,
        onboarding: 0,
        readyInactive: 0,
        disabled: 0,
        supporters: 0,
        dataWarnings: 0,
        totalXp: 120,
        attentionBuckets: expect.objectContaining({ active: 1 }),
      },
      ops: {
        pendingPersists: 0,
        persistFailures: 0,
      },
    });
    expect(out.json.overview.collections).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'users', label: 'User profiles', count: 2 }),
    ]));
    expect(out.json.overview.collectionGroups).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'conversations', count: 1 }),
      expect.objectContaining({ id: 'lessonProgress', count: 2 }),
    ]));
    expect(out.json.overview.apiSurfaces).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Tutor chat', endpoints: expect.arrayContaining(['/api/chat']) }),
      expect.objectContaining({ name: 'Support and ops', endpoints: expect.arrayContaining(['/api/admin/users']) }),
    ]));
  });

  it('surfaces the daily flagship voice-health state on the overview', async () => {
    mocks.collectionDocs.set('voiceHealthDays', [
      { id: '2026-11-16', data: { day: '2026-11-16', alert: true, turns: 52, ttsErrors: 6, ttsErrorRate: 0.1154, sttRealtime: 50, sttFallback: 2, sttRealtimeShare: 0.9615, alerts: [{ kind: 'tts_error_rate', value: 0.1154, threshold: 0.08 }], generatedAt: '2026-11-16T06:00:30.000Z' } },
      { id: '2026-11-15', data: { day: '2026-11-15', alert: false, turns: 80, ttsErrors: 1, ttsErrorRate: 0.0125, sttRealtime: 78, sttFallback: 2, sttRealtimeShare: 0.975, alerts: [], generatedAt: '2026-11-15T06:00:30.000Z' } },
    ]);

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users?overviewOnly=1',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.overview.voiceHealth).toEqual({
      daysTracked: 2,
      alertingDaysLast7: 1,
      latestDay: {
        day: '2026-11-16',
        alert: true,
        turns: 52,
        ttsErrorRate: 0.1154,
        sttRealtimeShare: 0.9615,
        alerts: ['tts_error_rate'],
        generatedAt: '2026-11-16T06:00:30.000Z',
      },
      lastAlertDay: '2026-11-16',
    });
  });

  it('keeps the overview working when voice-health days are absent', async () => {
    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users?overviewOnly=1',
    });
    expect(out.statusCode).toBe(200);
    expect(out.json.overview.voiceHealth).toEqual({
      daysTracked: 0,
      alertingDaysLast7: 0,
      latestDay: null,
      lastAlertDay: null,
    });
  });

  it('returns app overview without blocking on the auth user list', async () => {
    mocks.collectionDocs.set('users', [
      { id: 'student-1', data: { email: 'student@example.com' } },
      { id: 'student-2', data: { email: 'second@example.com' } },
    ]);
    mocks.collectionGroupDocs.set('vocab', [{ id: 'word-1', data: {} }]);

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users?overviewOnly=1',
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.listUsers).not.toHaveBeenCalled();
    expect(out.json.users).toBeUndefined();
    expect(out.json.overview).toMatchObject({
      auth: { returnedUsers: null, hasMoreUsers: false },
      students: { total: 2 },
      ops: { pendingPersists: 0, persistFailures: 0 },
    });
    expect(out.json.overview.collections).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'users', count: 2 }),
    ]));
    expect(out.json.overview.collectionGroups).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'vocab', count: 1 }),
    ]));
  });

  it('accepts protected admin client event pings without listing users', async () => {
    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users?clientEvent=screen_dashboard&source=submit&dashboardHidden=false',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({ ok: true });
    expect(mocks.listUsers).not.toHaveBeenCalled();
  });

  it('prefers active language-track progress and plan in the user list', async () => {
    mocks.docGet.mockImplementation(async (path) => {
      if (path === 'users/student-1') {
        return snap({
          email: 'student@example.com',
          displayName: 'Student One',
          nativeLanguage: 'es',
          targetLanguage: 'pt',
          activeTargetLanguage: 'pt',
          cefrLevel: 'A2',
          createdAt: '2026-05-01T00:00:00.000Z',
        });
      }
      if (path === 'users/student-1/progress/summary') {
        return snap({ xp: 120, streak: 3, chatTurns: 5, updatedAt: '2026-05-03T00:00:00.000Z' });
      }
      if (path === 'users/student-1/plan/current') {
        return snap({ targetLanguage: 'en', nativeLanguage: 'es', level: 'A2', units: [{ lessons: [{ id: 'legacy' }] }] });
      }
      if (path === 'users/student-1/languageTracks/pt') {
        return snap({ targetLanguage: 'pt', nativeLanguage: 'es', cefrLevel: 'B1' });
      }
      if (path === 'users/student-1/languageTracks/pt/progress/summary') {
        return snap({ xp: 450, streak: 9, chatTurns: 15, updatedAt: '2026-05-04T00:00:00.000Z' });
      }
      if (path === 'users/student-1/languageTracks/pt/plan/current') {
        return snap({ targetLanguage: 'pt', nativeLanguage: 'es', level: 'B1', units: [{ lessons: [{ id: 'pt-1' }, { id: 'pt-2' }] }] });
      }
      return snap(null);
    });

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.users[0]).toMatchObject({
      progress: { xp: 450, streak: 9 },
      plan: { exists: true, targetLanguage: 'pt', lessonCount: 2 },
    });
  });

  it('supports cheap admin status filters using computed health', async () => {
    mocks.listUsers.mockResolvedValueOnce({
      users: [
        {
          uid: 'student-1',
          email: 'student@example.com',
          displayName: 'Student One',
          disabled: false,
          emailVerified: true,
          providerData: [],
          metadata: {},
        },
        {
          uid: 'student-2',
          email: 'stalled@example.com',
          displayName: 'Stalled Student',
          disabled: false,
          emailVerified: true,
          providerData: [],
          metadata: {},
        },
      ],
      pageToken: null,
    });
    mocks.docGet.mockImplementation(async (path) => {
      if (path === 'users/student-1') {
        return snap({ email: 'student@example.com', nativeLanguage: 'es', targetLanguage: 'en', cefrLevel: 'A2' });
      }
      if (path === 'users/student-1/progress/summary') return snap({ xp: 20, updatedAt: '2026-05-03T00:00:00.000Z' });
      if (path === 'users/student-1/plan/current') return snap({ level: 'A2', units: [] });
      if (path === 'users/student-2') {
        return snap({ email: 'stalled@example.com', nativeLanguage: 'es' });
      }
      return snap(null);
    });

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users?status=onboarding',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.users).toHaveLength(1);
    expect(out.json.users[0]).toMatchObject({
      uid: 'student-2',
      health: expect.arrayContaining(['needs_language', 'needs_level', 'needs_plan']),
    });
  });

  it('sorts the decorated user list by requested admin ordering', async () => {
    mocks.listUsers.mockResolvedValueOnce({
      users: [
        {
          uid: 'student-1',
          email: 'low@example.com',
          displayName: 'Low XP',
          disabled: false,
          emailVerified: true,
          providerData: [],
          metadata: {},
        },
        {
          uid: 'student-2',
          email: 'high@example.com',
          displayName: 'High XP',
          disabled: false,
          emailVerified: true,
          providerData: [],
          metadata: {},
        },
      ],
      pageToken: null,
    });
    mocks.docGet.mockImplementation(async (path) => {
      if (path === 'users/student-1') {
        return snap({ email: 'low@example.com', nativeLanguage: 'es', targetLanguage: 'en', cefrLevel: 'A2' });
      }
      if (path === 'users/student-1/progress/summary') return snap({ xp: 20, updatedAt: '2026-05-03T00:00:00.000Z' });
      if (path === 'users/student-1/plan/current') return snap({ level: 'A2', units: [] });
      if (path === 'users/student-2') {
        return snap({ email: 'high@example.com', nativeLanguage: 'es', targetLanguage: 'fr', cefrLevel: 'B1' });
      }
      if (path === 'users/student-2/progress/summary') return snap({ xp: 500, updatedAt: '2026-05-04T00:00:00.000Z' });
      if (path === 'users/student-2/plan/current') return snap({ level: 'B1', units: [] });
      return snap(null);
    });

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users?sort=xp&direction=desc',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.users.map((user) => user.uid)).toEqual(['student-2', 'student-1']);
  });

  it('rejects authenticated non-admin users', async () => {
    mocks.requireUser.mockResolvedValueOnce({
      uid: 'not-admin',
      email: 'person@example.com',
      claims: { email: 'person@example.com' },
    });

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users',
    });

    expect(out.statusCode).toBe(403);
    expect(out.json).toEqual({ error: 'forbidden', reason: 'email_not_allowlisted' });
  });

  it('explains when an allowlisted admin is missing the required claim', async () => {
    process.env.HABLAYA_ADMIN_REQUIRE_CLAIM = '1';

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users',
    });

    expect(out.statusCode).toBe(403);
    expect(out.json).toEqual({ error: 'forbidden', reason: 'admin_claim_required' });
  });

  it('updates whitelisted profile fields', async () => {
    mocks.getUser.mockResolvedValue({
      uid: 'student-1',
      email: 'student@example.com',
      disabled: false,
      emailVerified: true,
      providerData: [],
      metadata: {},
    });

    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users',
      body: {
        action: 'updateProfile',
        uid: 'student-1',
        patch: { cefrLevel: 'B1', targetLanguage: 'fr' },
      },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.docSet).toHaveBeenCalledWith('users/student-1', expect.objectContaining({
      cefrLevel: 'B1',
      cefrSource: 'admin',
      targetLanguage: 'fr',
    }), { merge: true });
  });

  it('rejects target uid values that would create nested Firestore paths', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users',
      body: {
        action: 'updateProfile',
        uid: 'student-1/bad',
        patch: { cefrLevel: 'B1' },
      },
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'uid_invalid' });
    expect(mocks.docSet).not.toHaveBeenCalled();
  });

  it('writes progress edits to the active language-track summary', async () => {
    mocks.getUser.mockResolvedValue({
      uid: 'student-1',
      email: 'student@example.com',
      disabled: false,
      emailVerified: true,
      providerData: [],
      metadata: {},
    });
    mocks.docGet.mockImplementation(async (path) => {
      if (path === 'users/student-1') {
        return snap({
          email: 'student@example.com',
          displayName: 'Student One',
          nativeLanguage: 'es',
          targetLanguage: 'pt',
          activeTargetLanguage: 'pt',
          cefrLevel: 'A2',
        });
      }
      if (path === 'users/student-1/languageTracks/pt') {
        return snap({ targetLanguage: 'pt', nativeLanguage: 'es', cefrLevel: 'A2' });
      }
      if (path === 'users/student-1/languageTracks/pt/progress/summary') {
        return snap({ xp: 777, streak: 4, updatedAt: '2026-05-04T00:00:00.000Z' });
      }
      if (path === 'users/student-1/languageTracks/pt/plan/current') {
        return snap({ targetLanguage: 'pt', nativeLanguage: 'es', level: 'A2', units: [] });
      }
      return snap(null);
    });

    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users',
      body: {
        action: 'updateProgress',
        uid: 'student-1',
        patch: { xp: 777, streak: 4 },
      },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.docSet).toHaveBeenCalledWith(
      'users/student-1/languageTracks/pt/progress/summary',
      expect.objectContaining({ xp: 777, streak: 4, updatedAt: 'server-time' }),
      { merge: true },
    );
    expect(mocks.auditAdd).toHaveBeenCalledWith(expect.objectContaining({
      action: 'updateProgress',
      summary: expect.objectContaining({
        path: 'users/student-1/languageTracks/pt/progress/summary',
      }),
    }));
  });

  it('returns compact language-track summaries and active-track recent activity in detail', async () => {
    mocks.getUser.mockResolvedValue({
      uid: 'student-1',
      email: 'student@example.com',
      disabled: false,
      emailVerified: true,
      providerData: [],
      metadata: {},
    });
    mocks.docGet.mockImplementation(async (path) => {
      if (path === 'users/student-1') {
        return snap({
          email: 'student@example.com',
          displayName: 'Student One',
          nativeLanguage: 'es',
          targetLanguage: 'pt',
          activeTargetLanguage: 'pt',
          cefrLevel: 'A2',
        });
      }
      if (path === 'users/student-1/languageTracks/pt') {
        return snap({ targetLanguage: 'pt', nativeLanguage: 'es', cefrLevel: 'B1' });
      }
      if (path === 'users/student-1/languageTracks/pt/progress/summary') {
        return snap({ xp: 450, streak: 9, chatTurns: 15, updatedAt: '2026-05-04T00:00:00.000Z' });
      }
      if (path === 'users/student-1/languageTracks/pt/plan/current') {
        return snap({ targetLanguage: 'pt', nativeLanguage: 'es', level: 'B1', units: [{ lessons: [{ id: 'pt-1' }] }] });
      }
      return snap(null);
    });
    mocks.collectionDocs.set('users/student-1/languageTracks', [
      { id: 'pt', data: { targetLanguage: 'pt', nativeLanguage: 'es', cefrLevel: 'B1' } },
    ]);
    mocks.collectionDocs.set('users/student-1/languageTracks/pt/conversations', [
      { id: 'pt-conv', data: { title: 'Portuguese practice', language: 'pt', updatedAt: '2026-05-04T00:00:00.000Z' } },
    ]);
    mocks.collectionDocs.set('users/student-1/languageTracks/pt/vocab', [
      { id: 'pt_ola', data: { lemma: 'ola', firstSeenAt: '2026-05-04T00:00:00.000Z' } },
    ]);

    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      url: '/api/admin/users?uid=student-1',
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.user.progress).toMatchObject({ xp: 450, streak: 9 });
    expect(out.json.user.plan).toMatchObject({ exists: true, targetLanguage: 'pt', lessonCount: 1 });
    expect(out.json.user.activeTrack).toMatchObject({ targetLanguage: 'pt', nativeLanguage: 'es', cefrLevel: 'B1' });
    expect(out.json.user.tracks).toEqual([
      expect.objectContaining({
        targetLanguage: 'pt',
        nativeLanguage: 'es',
        cefrLevel: 'B1',
        progress: expect.objectContaining({ xp: 450 }),
        plan: expect.objectContaining({ targetLanguage: 'pt' }),
        recentConversationCount: 1,
      }),
    ]);
    expect(out.json.user.counts.conversations).toBe(1);
    expect(out.json.user.recent.conversations[0]).toMatchObject({ id: 'pt-conv' });
    expect(out.json.user.recent.vocab[0]).toMatchObject({ id: 'pt_ola' });
    expect(mocks.collectionReads).toContain('users/student-1/languageTracks/pt/conversations');
  });
});
