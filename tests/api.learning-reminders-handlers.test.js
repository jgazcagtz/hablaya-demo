import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  consumeIP: vi.fn(),
  status: vi.fn(),
  claimPrompt: vi.fn(),
  dismissPrompt: vi.fn(),
  neverAsk: vi.fn(),
  start: vi.fn(),
  update: vi.fn(),
  stop: vi.fn(),
  inspectToken: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
  corsHeaders: () => ({ 'Cache-Control': 'no-store' }),
  jsonResponse(res, status, body, headers = {}) {
    res.statusCode = status;
    Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  },
  handleError(error, req, res) {
    res.statusCode = error?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  },
}));

vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: mocks.consumeIP }));

vi.mock('../lib/learning-reminders.js', () => ({
  getLearningReminderStatus: mocks.status,
  claimLearningReminderPrompt: mocks.claimPrompt,
  dismissLearningReminderPrompt: mocks.dismissPrompt,
  neverAskLearningReminder: mocks.neverAsk,
  startLearningReminders: mocks.start,
  updateLearningReminders: mocks.update,
  stopLearningReminders: mocks.stop,
  inspectLearningReminderUnsubscribeToken: mocks.inspectToken,
  unsubscribeLearningReminderToken: mocks.unsubscribe,
}));

const apiHandler = (await import('../api/learning-reminders.js')).default;
const unsubscribeHandler = (await import('../api/learning-reminders/unsubscribe.js')).default;
const token = `${'a'.repeat(43)}.${'b'.repeat(22)}`;

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.requireUser.mockResolvedValue({ uid: 'learner-1' });
  mocks.consumeIP.mockResolvedValue(undefined);
  mocks.status.mockResolvedValue({ enabled: true, state: 'not_started' });
  mocks.claimPrompt.mockResolvedValue({ show: true, promptId: 'p'.repeat(32) });
  mocks.dismissPrompt.mockResolvedValue({ state: 'dismissed', dismissCount: 1 });
  mocks.neverAsk.mockResolvedValue({ state: 'never_ask', neverAsk: true });
  mocks.start.mockResolvedValue({ state: 'active', frequency: 'smart' });
  mocks.update.mockResolvedValue({ state: 'paused' });
  mocks.stop.mockResolvedValue({ state: 'stopped' });
  mocks.inspectToken.mockImplementation((value) => {
    if (value === token) return value;
    throw Object.assign(new Error('invalid_unsubscribe_token'), { status: 400 });
  });
  mocks.unsubscribe.mockResolvedValue({ state: 'unsubscribed' });
});

describe('/api/learning-reminders', () => {
  it('requires authentication for status and exposes GET plus POST status', async () => {
    expect((await invoke(apiHandler, {
      method: 'GET', url: '/api/learning-reminders', headers: { authorization: 'Bearer test' },
    })).json).toMatchObject({ enabled: true, state: 'not_started' });

    expect((await invoke(apiHandler, {
      method: 'POST',
      url: '/api/learning-reminders',
      headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
    })).statusCode).toBe(200);
    expect(mocks.status).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['claim_prompt', 'claimPrompt', { valueMoment: 'activity_completed' }],
    ['dismiss_prompt', 'dismissPrompt', { promptId: 'p'.repeat(32) }],
    ['never_ask', 'neverAsk', {}],
    ['start', 'start', { consent: true, consentVersion: '2026-08-27' }],
    ['update', 'update', { paused: true }],
    ['stop', 'stop', {}],
  ])('routes the %s action only to its bounded service', async (action, mockName, fields) => {
    const out = await invoke(apiHandler, {
      method: 'POST',
      url: '/api/learning-reminders',
      headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...fields }),
    });
    expect(out.statusCode).toBe(200);
    expect(mocks[mockName]).toHaveBeenCalledWith(
      'learner-1',
      ...(action === 'never_ask' || action === 'stop' ? [] : [expect.objectContaining({ action })]),
    );
  });

  it('rate-limits prompt claims and fresh starts but not preference reads or stops', async () => {
    for (const action of ['claim_prompt', 'start', 'stop']) {
      await invoke(apiHandler, {
        method: 'POST',
        url: '/api/learning-reminders',
        headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
        body: JSON.stringify({ action, valueMoment: 'activity_completed' }),
      });
    }
    expect(mocks.consumeIP).toHaveBeenCalledTimes(2);
    expect(mocks.consumeIP.mock.calls.map((call) => call[1].bucket)).toEqual([
      'learning_reminder_prompt',
      'learning_reminder_start',
    ]);
  });

  it('rejects unknown actions without changing reminder state', async () => {
    const out = await invoke(apiHandler, {
      method: 'POST',
      url: '/api/learning-reminders',
      headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'subscribe_newsletter' }),
    });
    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'invalid_action' });
    expect(mocks.start).not.toHaveBeenCalled();
  });
});

describe('scanner-safe Smart Learning Reminder unsubscribe', () => {
  it('validates but never mutates on GET', async () => {
    const out = await invoke(unsubscribeHandler, {
      method: 'GET', url: `/api/learning-reminders/unsubscribe?token=${token}`,
    });
    expect(out.statusCode).toBe(200);
    expect(out.body).toContain('Stop learning reminders?');
    expect(out.body).toContain('method="post"');
    expect(out.body).toContain('confirm=1');
    expect(out.headers['Referrer-Policy']).toBe('no-referrer');
    expect(mocks.inspectToken).toHaveBeenCalledWith(token);
    expect(mocks.unsubscribe).not.toHaveBeenCalled();
  });

  it('uses POST for both one-click and human-confirmed unsubscribe', async () => {
    const oneClick = await invoke(unsubscribeHandler, {
      method: 'POST',
      url: `/api/learning-reminders/unsubscribe?token=${token}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    expect(oneClick.statusCode).toBe(200);
    expect(oneClick.body).toBe('');

    const confirmed = await invoke(unsubscribeHandler, {
      method: 'POST',
      url: `/api/learning-reminders/unsubscribe?token=${token}&confirm=1`,
    });
    expect(confirmed.body).toContain('Learning reminders stopped');
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed scanner GETs without touching consent', async () => {
    const out = await invoke(unsubscribeHandler, {
      method: 'GET', url: '/api/learning-reminders/unsubscribe?token=short',
    });
    expect(out.statusCode).toBe(400);
    expect(out.body).toContain('Link unavailable');
    expect(mocks.unsubscribe).not.toHaveBeenCalled();
  });
});
