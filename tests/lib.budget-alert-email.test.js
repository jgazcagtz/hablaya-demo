// Critical cost-budget alerts must reach a human inbox (mission 2026-11-29):
// the 85% crossing fired `cost_budget_alert` to the logs daily during the
// outage week and nobody saw it. Import-based; Resend is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMock = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    constructor() { this.emails = { send: sendMock }; }
  },
}));

const { adminEmails } = await import('../lib/admin.js');
const { budgetAlertEmailConfigured, resetBudgetAlertEmailsForTests, sendBudgetCriticalEmail } = await import('../lib/budget-alert-email.js');

let savedEnv;
beforeEach(() => {
  savedEnv = { ...process.env };
  sendMock.mockReset();
  sendMock.mockResolvedValue({ data: { id: 'email-1' } });
  resetBudgetAlertEmailsForTests();
});

afterEach(() => {
  process.env = savedEnv;
});

function configureEnv() {
  process.env.RESEND_API_KEY = 'test-key';
  process.env.HABLAYA_ADMIN_EMAILS = 'owner@hablaya.cloud';
  process.env.RESEND_FROM = 'HablaYa <alerts@hablaya.cloud>';
}

describe('sendBudgetCriticalEmail', () => {
  it('sends one email per day+kind to every admin address', async () => {
    configureEnv();
    expect(budgetAlertEmailConfigured()).toBe(true);
    const first = sendBudgetCriticalEmail({
      kind: 'el_char_budget_critical',
      provider: 'elevenlabs',
      used: 4033,
      budget: 4033,
      dayKey: 'v1_2026-11-29',
      route: 'tts',
    });
    expect(first.sent).toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(1);
    const payload = sendMock.mock.calls[0][0];
    expect(payload.from).toContain('alerts@hablaya.cloud');
    expect(payload.to).toEqual(['owner@hablaya.cloud']);
    expect(payload.subject).toContain('budget critical');
    expect(payload.subject).toContain('2026-11-29');
    expect(payload.text).toContain('provider_budget_exceeded');
    await first.dispatch;
    // same day + kind again → deduped, no second email
    const second = sendBudgetCriticalEmail({
      kind: 'el_char_budget_critical',
      provider: 'elevenlabs',
      used: 4033,
      budget: 4033,
      dayKey: 'v1_2026-11-29',
      route: 'tts',
    });
    expect(second).toMatchObject({ sent: false, reason: 'deduped' });
    expect(sendMock).toHaveBeenCalledTimes(1);
    // a different kind on the same day still sends
    const third = sendBudgetCriticalEmail({
      kind: 'el_char_budget_warn',
      provider: 'elevenlabs',
      used: 4033,
      budget: 4033,
      dayKey: 'v1_2026-11-29',
      route: 'tts',
    });
    expect(third.sent).toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(2);
  });

  it('fails closed without config and never throws into the budget path', () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.HABLAYA_ADMIN_EMAILS;
    expect(budgetAlertEmailConfigured()).toBe(false);
    const result = sendBudgetCriticalEmail({ kind: 'el_char_budget_critical', dayKey: 'v1_2026-11-29' });
    expect(result).toMatchObject({ sent: false, reason: 'unconfigured' });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('releases the dedupe slot when the provider rejects so a later crossing retries', async () => {
    configureEnv();
    sendMock.mockResolvedValue({ error: { name: 'validation_error' } });
    const first = sendBudgetCriticalEmail({ kind: 'el_char_budget_critical', dayKey: 'v1_2026-11-29' });
    await expect(first.dispatch).rejects.toThrow('validation_error');
    await vi.waitFor(() => {
      const retry = sendBudgetCriticalEmail({ kind: 'el_char_budget_critical', dayKey: 'v1_2026-11-29' });
      expect(retry.sent).toBe(true);
    });
    expect(sendMock).toHaveBeenCalledTimes(2);
  });
});

describe('adminEmails', () => {
  it('parses the shared HABLAYA_ADMIN_EMAILS allowlist', () => {
    process.env.HABLAYA_ADMIN_EMAILS = 'A@Example.com , b@example.com,,';
    expect(adminEmails()).toEqual(['a@example.com', 'b@example.com']);
  });
});
