// WS8 referral MVP — server-owned join contract (api/referral.js + lib/referrals.js).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeReq, makeRes } from './helpers/http.js';
import { readFileSync } from 'node:fs';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  txSets: [],
  creationTime: new Date().toISOString(),
  requireUser: vi.fn(async () => ({ uid: 'invitee-1', email: null, claims: {} })),
}));

vi.mock('../lib/auth-node.js', () => ({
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
  AuthError: class AuthError extends Error {},
  requireUser: mocks.requireUser,
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: vi.fn(async () => {}),
  IPRateLimitError: class IPRateLimitError extends Error {},
}));

vi.mock('../lib/http.js', () => ({
  SMALL_MAX_BODY_BYTES: 2048,
  readBody: vi.fn(async (req) => req.__body ?? {}),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => ({ __ts: true }),
    increment: (n) => ({ __inc: n }),
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  adminAuth: vi.fn(() => ({ getUser: async () => ({ metadata: { creationTime: mocks.creationTime } }) })),
  db: vi.fn(() => ({
    doc: (path) => ({
      path,
      get: async () => ({ exists: mocks.docs.has(path), data: () => mocks.docs.get(path) }),
      set: async (data) => { mocks.docs.set(path, { ...(mocks.docs.get(path) || {}), ...data }); },
    }),
    runTransaction: async (fn) => {
      const tx = {
        get: async (ref) => ({ exists: mocks.docs.has(ref.path), data: () => mocks.docs.get(ref.path) }),
        set: (ref, data) => { mocks.txSets.push({ path: ref.path, data }); },
      };
      return fn(tx);
    },
  })),
}));

const { referralCodeForUid, REFERRAL_FREEZE_GRANT } = await import('../lib/referrals.js');
const handler = (await import('../api/referral.js')).default;

// The http.js mock reads the body straight off the req object; makeReq only
// wires method/headers/url, so attach __body after construction.
function makePostReq(body) {
  const req = makeReq({ url: '/api/referral', method: 'POST' });
  req.__body = body;
  return req;
}

beforeEach(() => {
  mocks.docs.clear();
  mocks.txSets = [];
  mocks.creationTime = new Date().toISOString();
  mocks.requireUser.mockClear();
});

describe('referral code derivation', () => {
  it('derives a stable opaque 8-hex code per uid', () => {
    expect(referralCodeForUid('user-a')).toMatch(/^[a-f0-9]{8}$/);
    expect(referralCodeForUid('user-a')).toBe(referralCodeForUid('user-a'));
    expect(referralCodeForUid('user-b')).not.toBe(referralCodeForUid('user-a'));
  });
});

describe('GET /api/referral', () => {
  it('materializes the inviter code document and returns the share url', async () => {
    const res = makeRes();
    await handler(makeReq({ url: '/api/referral', method: 'GET' }), res);
    expect(res.statusCode).toBe(200);
    const body = res._state.json;
    expect(body.url).toBe(`https://hablaya.cloud/?ref=${body.code}`);
    expect(body.code).toBe(referralCodeForUid('invitee-1'));
    expect([...mocks.docs.keys()]).toContain(`referralCodes/${body.code}`);
  });
});

describe('POST /api/referral (join)', () => {
  const codeOf = (uid) => referralCodeForUid(uid);

  it('rewards both sides with 7 freeze days exactly once per invitee', async () => {
    const inviterCode = codeOf('inviter-9');
    mocks.docs.set(`referralCodes/${inviterCode}`, { inviterUid: 'inviter-9', joins: 0 });
    mocks.docs.set('users/accountProgress/summary', undefined);
    const res = makeRes();
    await handler(makePostReq({ code: inviterCode.toUpperCase() }), res);
    expect(res.statusCode).toBe(200);
    expect(res._state.json).toEqual({ ok: true, freezesGranted: REFERRAL_FREEZE_GRANT });

    const joinSet = mocks.txSets.find((set) => set.path === 'referralJoins/invitee-1');
    expect(joinSet.data).toMatchObject({ code: inviterCode, inviterUid: 'inviter-9', freezesGranted: 7 });
    const accountSets = mocks.txSets.filter((set) => set.path === 'users/inviter-9/progress/summary' || set.path === 'users/invitee-1/progress/summary');
    expect(accountSets.length).toBeGreaterThanOrEqual(2);
    for (const set of accountSets) {
      expect(set.data.streakFreezesAvailable).toBe(2 + REFERRAL_FREEZE_GRANT);
    }
    const codeSet = mocks.txSets.find((set) => set.path === `referralCodes/${inviterCode}`);
    expect(codeSet.data.joins).toMatchObject({ __inc: 1 });
  });

  it('replays an already-claimed join without granting again', async () => {
    const inviterCode = codeOf('inviter-9');
    mocks.docs.set(`referralCodes/${inviterCode}`, { inviterUid: 'inviter-9', joins: 1 });
    mocks.docs.set('referralJoins/invitee-1', { code: inviterCode, inviterUid: 'inviter-9' });
    const res = makeRes();
    await handler(makePostReq({ code: inviterCode }), res);
    expect(res._state.json).toEqual({ ok: true, replay: true });
    expect(mocks.txSets).toEqual([]);
  });

  it.each([
    ['unknown code', 'deadbeef', 404, 'unknown_code', 'someone'],
    ['self referral', codeOf('invitee-1'), 409, 'self_referral', 'invitee-1'],
  ])('rejects %s', async (_label, code, status, reason, inviter) => {
    if (reason !== 'unknown_code') mocks.docs.set(`referralCodes/${code}`, { inviterUid: inviter, joins: 0 });
    const res = makeRes();
    await handler(makePostReq({ code }), res);
    expect(res.statusCode).toBe(status);
    expect(res._state.json).toMatchObject({ ok: false, reason });
  });

  it('rejects claims outside the 30-day invitee window', async () => {
    const inviterCode = codeOf('inviter-9');
    mocks.docs.set(`referralCodes/${inviterCode}`, { inviterUid: 'inviter-9', joins: 0 });
    mocks.creationTime = new Date(Date.now() - 40 * 86400_000).toISOString();
    const res = makeRes();
    await handler(makePostReq({ code: inviterCode }), res);
    expect(res._state.json).toMatchObject({ ok: false, reason: 'claim_window_expired' });
  });

  it('rejects malformed codes before any read', async () => {
    const res = makeRes();
    await handler(makePostReq({ code: '../users/invitee-1' }), res);
    expect(res.statusCode).toBe(400);
  });
});

describe('referral client wiring (source pins)', () => {
  it('shares the invite link and claims the captured code from Today', () => {
    const home = readFileSync('app/views/home.js', 'utf8');
    const events = readFileSync('lib/analytics-events.js', 'utf8');
    expect(home).toContain('referralShareUrl()');
    expect(home).toContain("api('/api/referral', { method: 'POST', body: { code }, timeoutMs: 8000, silent: true })");
    expect(home).toContain("trackEvent('referral_joined', { result: result.replay ? 'replay' : 'rewarded' })");
    expect(home).toContain('maybeClaimReferral();');
    // Both event lists carry it so enqueueEvent and GA4 forwarding agree.
    expect(events.split("'referral_joined',").length - 1).toBeGreaterThanOrEqual(2);
  });
});
