// Focused tests for api/push/register.js — happy path + payload validation.
// Mocks firebase-admin (db + auth) and the rate limiter so we can exercise the
// handler without standing up a Firestore emulator.

import { describe, it, expect, beforeAll, vi } from 'vitest';

// Stub Firebase env vars early so module-load doesn't print the missing-env warning.
beforeAll(() => {
  process.env.FIREBASE_ADMIN_PROJECT_ID = process.env.FIREBASE_ADMIN_PROJECT_ID || 'test-project';
  process.env.FIREBASE_ADMIN_CLIENT_EMAIL = process.env.FIREBASE_ADMIN_CLIENT_EMAIL || 'test@example.com';
  process.env.FIREBASE_ADMIN_PRIVATE_KEY = process.env.FIREBASE_ADMIN_PRIVATE_KEY || 'test-key';
  process.env.ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || 'https://hablaya.cloud';
});

// Capture writes so we can assert the document shape.
const capturedSets = [];
let consumeShouldThrow = false;

vi.mock('../lib/firebase-admin.js', () => {
  const docRef = {
    set: vi.fn(async (data, opts) => {
      capturedSets.push({ data, opts });
    }),
  };
  const dbApi = {
    doc: vi.fn(() => docRef),
  };
  return {
    db: () => dbApi,
    adminAuth: () => ({
      verifyIdToken: vi.fn(async (token) => {
        if (token === 'good') return { uid: 'user-123', email: 'u@example.com' };
        const err = new Error('invalid');
        err.code = 'auth/argument-error';
        throw err;
      }),
    }),
    getAdminApp: () => ({}),
  };
});

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => '__SERVER_TIMESTAMP__' },
}));

vi.mock('../lib/ratelimit.js', () => {
  // The handler does `if (e instanceof RateLimitError)` after `consume()` throws,
  // so `consume` must throw an instance of the SAME class that's exported from
  // this mock. Defining the class inside the factory and reusing it keeps the
  // identity check honest.
  class RateLimitError extends Error {
    constructor(bucket = 'push_register_daily', limit = 20, used = 20) {
      super(`rate_limit:${bucket}`);
      this.status = 429;
      this.bucket = bucket; this.limit = limit; this.used = used;
    }
  }
  return {
    RateLimitError,
    consume: vi.fn(async () => {
      if (consumeShouldThrow) throw new RateLimitError();
      return { allowed: true, used: 1, limit: 20 };
    }),
  };
});

// Import AFTER mocks are registered.
const { invoke } = await import('./helpers/http.js');
const handler = (await import('../api/push/register.js')).default;

describe('POST /api/push/register', () => {
  it('rejects POST without auth (401)', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: { token: 'apns-device-token-abc', platform: 'ios' },
    });
    expect(out.statusCode).toBe(401);
    expect(out.json?.error).toBe('missing_token');
  });

  it('rejects malformed JSON body (400)', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer good' },
      body: '{not json',
    });
    expect(out.statusCode).toBe(400);
    expect(out.json?.error).toBe('invalid_json');
  });

  it('rejects missing token (400)', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer good' },
      body: { platform: 'ios' },
    });
    expect(out.statusCode).toBe(400);
    expect(out.json?.error).toBe('invalid_token');
  });

  it('rejects unknown platform (400)', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer good' },
      body: { token: 'tok', platform: 'symbian' },
    });
    expect(out.statusCode).toBe(400);
    expect(out.json?.error).toBe('invalid_platform');
  });

  it('writes the device document on happy path (200)', async () => {
    capturedSets.length = 0;
    const out = await invoke(handler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer good',
        'user-agent': 'HablaYa-iOS/1.0',
      },
      body: { token: 'apns-device-token-xyz', platform: 'ios' },
    });
    expect(out.statusCode).toBe(200);
    expect(out.json?.ok).toBe(true);
    expect(out.json?.deviceId).toMatch(/^[0-9a-f]{32}$/);
    expect(capturedSets).toHaveLength(1);
    expect(capturedSets[0].data).toMatchObject({
      token: 'apns-device-token-xyz',
      platform: 'ios',
      userAgent: 'HablaYa-iOS/1.0',
    });
    expect(capturedSets[0].opts).toEqual({ merge: true });
  });

  it('returns 429 when rate-limited', async () => {
    consumeShouldThrow = true;
    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer good' },
      body: { token: 'apns-device-token-spam', platform: 'android' },
    });
    consumeShouldThrow = false;
    expect(out.statusCode).toBe(429);
    expect(out.json?.error).toBe('rate_limited');
  });

  it('returns 405 for non-POST methods', async () => {
    const out = await invoke(handler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud' },
    });
    expect(out.statusCode).toBe(405);
  });

  it('returns 204 for OPTIONS preflight', async () => {
    const out = await invoke(handler, {
      method: 'OPTIONS',
      headers: { origin: 'https://hablaya.cloud' },
    });
    expect(out.statusCode).toBe(204);
  });
});
