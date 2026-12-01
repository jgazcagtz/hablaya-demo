import { beforeEach, describe, expect, it, vi } from 'vitest';

import { makeReq, makeRes } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  collectionDocs: new Map(),
  consumeIPSafe: vi.fn(async () => {}),
  adminAccessDeniedReason: vi.fn(() => 'email_not_allowlisted'),
  verifyIdToken: vi.fn(async () => ({ email: 'not-admin@example.com' })),
}));

vi.mock('../lib/auth-node.js', () => ({
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
  IPRateLimitError: class IPRateLimitError extends Error {},
}));

vi.mock('../lib/admin.js', () => ({
  adminAccessDeniedReason: mocks.adminAccessDeniedReason,
  assertAdminUid: vi.fn((uid) => {
    const clean = String(uid || '').trim();
    if (!clean || clean.length > 128) {
      const err = new Error('uid_required');
      err.status = 400;
      throw err;
    }
    if (/[\/\\\u0000-\u001f\u007f]/.test(clean)) {
      const err = new Error('uid_invalid');
      err.status = 400;
      throw err;
    }
    return clean;
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    collection: (path) => {
      if (path === 'users') {
        return {
          doc: (uid) => ({
            get: vi.fn(async () => {
              const data = mocks.collectionDocs.get(`users/${uid}`)?.[0]?.data;
              return data ? { exists: true, data: () => data } : { exists: false, data: () => ({}) };
            }),
          }),
        };
      }
      const rows = mocks.collectionDocs.get(path) || [];
      const docs = rows.map((row) => ({
        id: row.id,
        data: () => row.data,
      }));
      const query = {
        count: () => ({ get: vi.fn(async () => ({ data: () => ({ count: rows.length }) })) }),
        orderBy: vi.fn(() => query),
        limit: vi.fn(() => query),
        get: vi.fn(async () => ({ docs, empty: docs.length === 0 })),
      };
      return query;
    },
  })),
  adminAuth: vi.fn(() => ({
    verifyIdToken: mocks.verifyIdToken,
  })),
}));

const handler = (await import('../api/admin-diag.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.collectionDocs.clear();
  mocks.adminAccessDeniedReason.mockReturnValue('email_not_allowlisted');
  mocks.verifyIdToken.mockResolvedValue({ email: 'not-admin@example.com' });
  process.env.ADMIN_DIAG_TOKEN = 'diag-secret';
  process.env.VERCEL_ENV = '';
});

describe('/api/admin-diag', () => {
  it('counts legacy and language-track data and reports the newest conversation across both', async () => {
    mocks.collectionDocs.set('users/user-1', [{
      id: 'user-1',
      data: {
        email: 'student@example.com',
        displayName: 'Student One',
        nativeLanguage: 'es',
        targetLanguage: 'pt',
      },
    }]);
    mocks.collectionDocs.set('users/user-1/languageTracks', [
      { id: 'pt', data: { targetLanguage: 'pt', nativeLanguage: 'es', cefrLevel: 'B1' } },
    ]);
    mocks.collectionDocs.set('users/user-1/conversations', [
      {
        id: 'legacy-conv',
        data: {
          language: 'en',
          mode: 'conversation',
          messageCount: 2,
          updatedAt: { toMillis: () => 1000, toDate: () => new Date(1000) },
        },
      },
    ]);
    mocks.collectionDocs.set('users/user-1/languageTracks/pt/conversations', [
      {
        id: 'pt-conv',
        data: {
          language: 'pt',
          mode: 'lesson',
          messageCount: 4,
          updatedAt: { toMillis: () => 3000, toDate: () => new Date(3000) },
        },
      },
    ]);
    mocks.collectionDocs.set('users/user-1/vocab', [
      { id: 'legacy_word', data: {} },
    ]);
    mocks.collectionDocs.set('users/user-1/languageTracks/pt/vocab', [
      { id: 'pt_ola', data: {} },
      { id: 'pt_tudo', data: {} },
    ]);

    const req = makeReq({
      method: 'GET',
      headers: {
        origin: 'https://hablaya.cloud',
        'x-admin-diag-token': 'diag-secret',
      },
      url: '/api/admin-diag?uid=user-1',
    });
    req.query = { uid: 'user-1' };
    const res = makeRes();
    await handler(req, res);
    const out = await res.done;

    expect(out.statusCode).toBe(200);
    expect(out.json.counts.conversations).toBe(2);
    expect(out.json.counts.vocab).toBe(3);
    expect(out.json.countBreakdown.conversations).toMatchObject({
      legacy: 1,
      tracks: { pt: 1 },
      total: 2,
    });
    expect(out.json.tracks).toEqual([
      { targetLanguage: 'pt', nativeLanguage: 'es', cefrLevel: 'B1' },
    ]);
    expect(out.json.latestConversation).toMatchObject({
      id: 'pt-conv',
      language: 'pt',
      mode: 'lesson',
      messageCount: 4,
      source: 'languageTrack',
    });
  });

  it('accepts a bearer token that passes the shared admin gate', async () => {
    mocks.adminAccessDeniedReason.mockReturnValue(null);
    mocks.verifyIdToken.mockResolvedValue({
      uid: 'admin-1',
      email: 'jorge@hablaya.cloud',
      hablayaAdmin: true,
    });
    mocks.collectionDocs.set('users/user-1', [{
      id: 'user-1',
      data: { email: 'student@example.com' },
    }]);

    const req = makeReq({
      method: 'GET',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer token',
      },
      url: '/api/admin-diag?uid=user-1',
    });
    req.query = { uid: 'user-1' };
    const res = makeRes();
    await handler(req, res);
    const out = await res.done;

    expect(out.statusCode).toBe(200);
    expect(out.json.via).toBe('email');
    expect(mocks.adminAccessDeniedReason).toHaveBeenCalledWith('jorge@hablaya.cloud', expect.objectContaining({
      hablayaAdmin: true,
    }));
  });

  it('rejects a bearer token that is allowlisted but missing the required admin claim', async () => {
    mocks.adminAccessDeniedReason.mockReturnValue('admin_claim_required');
    mocks.verifyIdToken.mockResolvedValue({
      uid: 'admin-1',
      email: 'jorge@hablaya.cloud',
    });

    const req = makeReq({
      method: 'GET',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer token',
      },
      url: '/api/admin-diag?uid=user-1',
    });
    req.query = { uid: 'user-1' };
    const res = makeRes();
    await handler(req, res);
    const out = await res.done;

    expect(out.statusCode).toBe(403);
    expect(out.json).toEqual({ error: 'forbidden' });
  });

  it('rejects uid values that would create nested Firestore paths', async () => {
    const req = makeReq({
      method: 'GET',
      headers: {
        origin: 'https://hablaya.cloud',
        'x-admin-diag-token': 'diag-secret',
      },
      url: '/api/admin-diag?uid=user-1/bad',
    });
    req.query = { uid: 'user-1/bad' };
    const res = makeRes();
    await handler(req, res);
    const out = await res.done;

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'uid_invalid' });
  });
});
