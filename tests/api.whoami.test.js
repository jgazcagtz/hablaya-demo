import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeReq, makeRes } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  adminAccessDeniedReason: vi.fn(() => 'email_not_allowlisted'),
  diagGet: vi.fn(async () => ({})),
  verifyIdToken: vi.fn(async () => null),
}));

vi.mock('../lib/auth-node.js', () => ({
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  isFirebaseCredentialError: vi.fn(() => false),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
}));

vi.mock('../lib/admin.js', () => ({
  adminAccessDeniedReason: mocks.adminAccessDeniedReason,
}));

vi.mock('../lib/firebase-admin.js', () => ({
  adminAuth: vi.fn(() => ({
    verifyIdToken: mocks.verifyIdToken,
  })),
  db: vi.fn(() => ({
    collection: vi.fn(() => ({
      limit: vi.fn(() => ({
        get: mocks.diagGet,
      })),
    })),
  })),
}));

const handler = (await import('../api/whoami.js')).default;
const originalAdminProjectId = process.env.FIREBASE_ADMIN_PROJECT_ID;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.adminAccessDeniedReason.mockReturnValue('email_not_allowlisted');
  mocks.diagGet.mockResolvedValue({});
  mocks.verifyIdToken.mockResolvedValue(null);
});

afterEach(() => {
  if (originalAdminProjectId === undefined) delete process.env.FIREBASE_ADMIN_PROJECT_ID;
  else process.env.FIREBASE_ADMIN_PROJECT_ID = originalAdminProjectId;
});

describe('/api/whoami', () => {
  it('returns only minimal liveness without a bearer token', async () => {
    const req = makeReq({
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud' },
      url: '/api/whoami',
    });
    const res = makeRes();

    await handler(req, res);
    const out = await res.done;

    expect(out.statusCode).toBe(200);
    expect(out.json.server).toBe('ok');
    expect(out.json.env).toBeUndefined();
  });

  it('uses the shared admin gate so claim-required diagnostics cannot be bypassed', async () => {
    mocks.verifyIdToken.mockResolvedValue({
      uid: 'admin-1',
      email: 'jorge@hablaya.cloud',
    });
    mocks.adminAccessDeniedReason.mockReturnValue('admin_claim_required');

    const req = makeReq({
      method: 'GET',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer token',
      },
      url: '/api/whoami',
    });
    const res = makeRes();

    await handler(req, res);
    const out = await res.done;

    expect(out.statusCode).toBe(403);
    expect(out.json).toEqual({ error: 'forbidden', reason: 'admin_claim_required' });
    expect(mocks.diagGet).not.toHaveBeenCalled();
  });

  it('returns full diagnostics for a bearer token that passes the shared admin gate', async () => {
    mocks.verifyIdToken.mockResolvedValue({
      uid: 'admin-1',
      email: 'jorge@hablaya.cloud',
      hablayaAdmin: true,
      aud: 'hablaya-79760',
    });
    mocks.adminAccessDeniedReason.mockReturnValue(null);
    process.env.FIREBASE_ADMIN_PROJECT_ID = 'hablaya-79760';

    const req = makeReq({
      method: 'GET',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer token',
      },
      url: '/api/whoami',
    });
    const res = makeRes();

    await handler(req, res);
    const out = await res.done;

    expect(out.statusCode).toBe(200);
    expect(out.json.token).toMatchObject({
      provided: true,
      verified: true,
      email: 'jorge@hablaya.cloud',
      audienceMatchesAdmin: true,
    });
    expect(out.json.adminInit.ok).toBe(true);
    expect(out.json.firestore.ok).toBe(true);
  });
});
