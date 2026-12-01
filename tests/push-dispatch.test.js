import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rows: new Map(),
  sends: [],
  multicast: vi.fn(),
  deleted: [],
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => (mocks.rows.has(path)
        ? { exists: true, data: () => mocks.rows.get(path) }
        : { exists: false, data: () => ({}) })),
      set: vi.fn(async (data) => { mocks.rows.set(path, { ...(mocks.rows.get(path) || {}), ...data }); }),
      delete: vi.fn(async () => { mocks.deleted.push(path); mocks.rows.delete(path); }),
    })),
    collection: vi.fn((path) => ({
      limit: vi.fn(() => ({
        get: vi.fn(async () => ({
          docs: [...mocks.rows.entries()]
            .filter(([key]) => key.startsWith(`${path}/`))
            .map(([key, data]) => ({ data: () => data, __token: data.token })),
        })),
      })),
    })),
  })),
  adminMessaging: vi.fn(() => ({ sendEachForMulticast: mocks.multicast })),
}));

vi.mock('../lib/logger.js', () => ({ logWarn: vi.fn() }));

vi.mock('../lib/leagues.js', () => ({
  leagueIndexOf: (id) => ['bronze', 'silver', 'gold', 'platinum', 'diamond'].indexOf(String(id || '')),
}));

const {
  dispatchLeagueDigestPushes,
  dispatchRetentionStepPush,
  pushDispatchEnabled,
} = await import('../lib/push-dispatch.js');

function registerDevice(uid, token, platform = 'android') {
  const id = createHash('sha256').update(token).digest('hex').slice(0, 32);
  mocks.rows.set(`users/${uid}/devices/${id}`, { token, platform });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rows.clear();
  mocks.sends = [];
  mocks.deleted = [];
  delete process.env.PUSH_DISPATCH_ENABLED;
  mocks.multicast.mockImplementation(async ({ tokens }) => {
    mocks.sends.push(tokens);
    return { successCount: tokens.length, responses: tokens.map(() => ({ error: null })) };
  });
});

describe('push dispatch', () => {
  it('stays a no-op without the PUSH_DISPATCH_ENABLED flag', async () => {
    registerDevice('user-1', 'token-a');
    expect(pushDispatchEnabled()).toBe(false);
    await expect(dispatchRetentionStepPush('user-1', {
      subject: 'Day 10', body: 'Come back', deepLink: '/app.html#today',
    })).resolves.toEqual({ enabled: false, sent: 0 });
    await expect(dispatchLeagueDigestPushes({ week: '2026-W46', outcomes: new Map([['user-1', {}]]) }))
      .resolves.toMatchObject({ enabled: false, sent: 0 });
    expect(mocks.multicast).not.toHaveBeenCalled();
    expect(mocks.rows.has('leagueDigestState/2026-W46')).toBe(false);
  });

  it('mirrors a retention step to registered devices', async () => {
    process.env.PUSH_DISPATCH_ENABLED = '1';
    registerDevice('user-1', 'token-a');
    const result = await dispatchRetentionStepPush('user-1', {
      subject: 'Day 10: your streak freezes only stretch so far',
      body: 'One conversation keeps the streak yours.',
      deepLink: '/app.html#today',
    });
    expect(result).toEqual({ enabled: true, sent: 1 });
    expect(mocks.multicast).toHaveBeenCalledWith(expect.objectContaining({
      tokens: ['token-a'],
      notification: expect.objectContaining({ title: expect.stringContaining('Day 10') }),
      data: { deepLink: '/app.html#today' },
    }));
  });

  it('sends nothing for a user without devices', async () => {
    process.env.PUSH_DISPATCH_ENABLED = '1';
    await expect(dispatchRetentionStepPush('user-2', {
      subject: 's', body: 'b',
    })).resolves.toEqual({ enabled: true, sent: 0 });
    expect(mocks.multicast).not.toHaveBeenCalled();
  });

  it('digests a closed league week once and prunes stale registrations', async () => {
    process.env.PUSH_DISPATCH_ENABLED = '1';
    registerDevice('user-1', 'token-live');
    registerDevice('user-1', 'token-dead');
    const outcomes = new Map([
      ['user-1', { uid: 'user-1', rank: 2, fromTier: 'bronze', toTier: 'silver' }],
    ]);
    mocks.multicast.mockImplementation(async ({ tokens }) => {
      mocks.sends.push(tokens);
      const responses = tokens.map((token) => ({
        error: token === 'token-dead' ? { code: 'messaging/registration-token-not-registered' } : null,
      }));
      return { successCount: tokens.length - 1, responses };
    });

    const first = await dispatchLeagueDigestPushes({ week: '2026-W46', outcomes });
    expect(first).toMatchObject({ enabled: true, attempted: 1, sent: 1, done: true });
    expect(mocks.sends).toHaveLength(1);
    expect(mocks.sends[0]).toEqual(['token-live', 'token-dead']);
    // The dead registration doc id is sha256(token).slice(0, 32).
    expect(mocks.deleted).toEqual([
      `users/user-1/devices/${createHash('sha256').update('token-dead').digest('hex').slice(0, 32)}`,
    ]);

    // Second run the same hour/week is idempotent.
    const second = await dispatchLeagueDigestPushes({ week: '2026-W46', outcomes });
    expect(second).toMatchObject({ attempted: 0, sent: 0, done: true });
    expect(mocks.sends).toHaveLength(1);
  });

  it('promotes and demotions describe the direction honestly', async () => {
    process.env.PUSH_DISPATCH_ENABLED = '1';
    registerDevice('user-9', 'token-x');
    const outcomes = new Map([
      ['user-9', { uid: 'user-9', rank: 30, fromTier: 'gold', toTier: 'gold' }],
    ]);
    await dispatchLeagueDigestPushes({ week: '2026-W47', outcomes });
    expect(mocks.multicast).toHaveBeenCalledWith(expect.objectContaining({
      notification: expect.objectContaining({
        body: expect.stringContaining('held your spot in gold league'),
      }),
    }));
  });
});
