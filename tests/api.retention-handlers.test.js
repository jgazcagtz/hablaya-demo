import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  unsubscribe: vi.fn(),
  inspectUnsubscribe: vi.fn(),
  applyWebhook: vi.fn(),
  applyNewsletterWebhook: vi.fn(),
  applyLearningReminderWebhook: vi.fn(),
  verifyWebhook: vi.fn(),
}));

vi.mock('../lib/retention-email.js', () => ({
  unsubscribeRetentionToken: mocks.unsubscribe,
  inspectRetentionUnsubscribeToken: mocks.inspectUnsubscribe,
  applyResendWebhook: mocks.applyWebhook,
}));

vi.mock('../lib/newsletter.js', () => ({
  applyNewsletterResendWebhook: mocks.applyNewsletterWebhook,
}));

vi.mock('../lib/learning-reminders.js', () => ({
  applyLearningReminderResendWebhook: mocks.applyLearningReminderWebhook,
}));

vi.mock('resend', () => ({
  Resend: class {
    constructor() {
      this.webhooks = { verify: mocks.verifyWebhook };
    }
  },
}));

const unsubscribeHandler = (await import('../api/retention/unsubscribe.js')).default;
const webhookHandler = (await import('../api/webhooks/resend.js')).default;
const token = `${'a'.repeat(43)}.${'b'.repeat(22)}`;
let originalWebhookSecret;

beforeEach(() => {
  originalWebhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_test';
  mocks.unsubscribe.mockReset().mockResolvedValue({ state: 'unsubscribed' });
  mocks.inspectUnsubscribe.mockReset().mockImplementation((value) => {
    if (value === token) return value;
    throw Object.assign(new Error('invalid_unsubscribe_token'), { status: 400 });
  });
  mocks.applyWebhook.mockReset().mockResolvedValue({ ignored: false, state: 'delivered' });
  mocks.applyNewsletterWebhook.mockReset().mockResolvedValue({ ignored: true });
  mocks.applyLearningReminderWebhook.mockReset().mockResolvedValue({ ignored: true });
  mocks.verifyWebhook.mockReset().mockReturnValue({
    type: 'email.delivered',
    created_at: '2026-08-21T12:00:00.000Z',
    data: { email_id: 'provider-1' },
  });
});

afterEach(() => {
  if (originalWebhookSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
  else process.env.RESEND_WEBHOOK_SECRET = originalWebhookSecret;
});

describe('retention unsubscribe endpoint', () => {
  it('renders a non-mutating confirmation on GET to resist link scanners', async () => {
    const out = await invoke(unsubscribeHandler, {
      method: 'GET',
      url: `/api/retention/unsubscribe?token=${token}`,
    });

    expect(out.statusCode).toBe(200);
    expect(out.body).toContain('Stop challenge emails?');
    expect(out.body).toContain('method="post"');
    expect(out.body).toContain('confirm=1');
    expect(out.body).toContain('mailto:support@hablaya.cloud');
    expect(out.headers['Referrer-Policy']).toBe('no-referrer');
    expect(out.headers['Content-Security-Policy']).toContain("form-action 'self'");
    expect(mocks.inspectUnsubscribe).toHaveBeenCalledWith(token);
    expect(mocks.unsubscribe).not.toHaveBeenCalled();
  });

  it('performs one-click unsubscribe by POST and returns an empty 200 response', async () => {
    const out = await invoke(unsubscribeHandler, {
      method: 'POST',
      url: `/api/retention/unsubscribe?token=${token}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });

    expect(out.statusCode).toBe(200);
    expect(out.body).toBe('');
    expect(mocks.unsubscribe).toHaveBeenCalledWith(token);
  });

  it('shows success after the human confirmation POST', async () => {
    const out = await invoke(unsubscribeHandler, {
      method: 'POST',
      url: `/api/retention/unsubscribe?token=${token}&confirm=1`,
    });

    expect(out.statusCode).toBe(200);
    expect(out.body).toContain('Challenge emails stopped');
    expect(out.body).toContain('mailto:support@hablaya.cloud');
    expect(mocks.unsubscribe).toHaveBeenCalledWith(token);
  });

  it('rejects malformed GET tokens without touching retention state', async () => {
    const out = await invoke(unsubscribeHandler, {
      method: 'GET',
      url: '/api/retention/unsubscribe?token=short',
    });

    expect(out.statusCode).toBe(400);
    expect(out.body).toContain('Link unavailable');
    expect(mocks.unsubscribe).not.toHaveBeenCalled();
  });
});

describe('Resend retention webhook endpoint', () => {
  const headers = {
    'svix-id': 'evt_123',
    'svix-timestamp': '1787313600',
    'svix-signature': 'v1,signature',
  };

  it('fails closed before reading or applying events when the signing secret is absent', async () => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    const out = await invoke(webhookHandler, {
      method: 'POST',
      url: '/api/webhooks/resend',
      headers,
      body: '{}',
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'resend_webhook_secret_missing' });
    expect(mocks.verifyWebhook).not.toHaveBeenCalled();
    expect(mocks.applyWebhook).not.toHaveBeenCalled();
    expect(mocks.applyNewsletterWebhook).not.toHaveBeenCalled();
    expect(mocks.applyLearningReminderWebhook).not.toHaveBeenCalled();
  });

  it('verifies the raw signed body and forwards the provider event id', async () => {
    const payload = '{"type":"email.delivered"}';
    const out = await invoke(webhookHandler, {
      method: 'POST',
      url: '/api/webhooks/resend',
      headers,
      body: payload,
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.verifyWebhook).toHaveBeenCalledWith({
      payload,
      headers: {
        id: 'evt_123',
        timestamp: '1787313600',
        signature: 'v1,signature',
      },
      webhookSecret: 'whsec_test',
    });
    expect(mocks.applyWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'email.delivered' }),
      { eventId: 'evt_123' },
    );
    expect(out.json).toMatchObject({ received: true, state: 'delivered' });
  });

  it('rejects invalid signatures and preserves retryable application failures', async () => {
    mocks.verifyWebhook.mockImplementationOnce(() => { throw new Error('bad signature'); });
    const invalid = await invoke(webhookHandler, {
      method: 'POST', url: '/api/webhooks/resend', headers, body: '{}',
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json).toEqual({ error: 'invalid_signature' });

    mocks.applyWebhook.mockRejectedValueOnce(Object.assign(new Error('mapping pending'), { status: 503 }));
    const retryable = await invoke(webhookHandler, {
      method: 'POST', url: '/api/webhooks/resend', headers, body: '{}',
    });
    expect(retryable.statusCode).toBe(503);
    expect(retryable.json).toEqual({ error: 'resend_webhook_unavailable' });
  });

  it('applies the global suppression fence before a retryable retention mapping failure', async () => {
    const order = [];
    mocks.verifyWebhook.mockReturnValueOnce({
      type: 'email.bounced',
      created_at: '2026-08-21T12:00:00.000Z',
      data: { email_id: 'provider-race', to: ['learner@example.test'] },
    });
    mocks.applyNewsletterWebhook.mockImplementationOnce(async () => {
      order.push('global_suppression');
      return { ignored: false, suppressed: true, recipients: 1 };
    });
    mocks.applyWebhook.mockImplementationOnce(async () => {
      order.push('retention_mapping');
      throw Object.assign(new Error('mapping pending'), { status: 503 });
    });

    const out = await invoke(webhookHandler, {
      method: 'POST', url: '/api/webhooks/resend', headers, body: '{}',
    });

    expect(out.statusCode).toBe(503);
    expect(order).toEqual(['global_suppression', 'retention_mapping']);
    expect(mocks.applyNewsletterWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'email.bounced' }),
      { eventId: 'evt_123' },
    );
    expect(mocks.applyLearningReminderWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'email.bounced' }),
      { eventId: 'evt_123' },
    );
  });
});
