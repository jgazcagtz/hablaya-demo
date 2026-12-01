import { describe, expect, it } from 'vitest';

import {
  LEARNING_REMINDER_TOKEN_SECRET_MIN_LENGTH,
  learningReminderConfiguration,
} from '../lib/learning-reminders-config.js';

const configuredEnv = () => ({
  LEARNING_REMINDERS_ENABLED: 'true',
  LEARNING_REMINDERS_PROMPT_ENABLED: 'true',
  RESEND_API_KEY: 're_test',
  RESEND_WEBHOOK_SECRET: 'whsec_test',
  CRON_SECRET: 'cron-secret',
  RESEND_LEARNING_REMINDERS_FROM: 'HablaYa <learning@updates.hablaya.cloud>',
  PUBLIC_SITE_URL: 'https://hablaya.cloud',
  EMAIL_POSTAL_ADDRESS: '123 Test Street, Test City 00000',
  LEARNING_REMINDERS_TOKEN_SECRET: 'x'.repeat(LEARNING_REMINDER_TOKEN_SECRET_MIN_LENGTH),
});

describe('Smart Learning Reminder configuration', () => {
  it('requires separate send and prompt flags and the complete fail-closed provider path', () => {
    expect(learningReminderConfiguration(configuredEnv())).toEqual({
      requested: true,
      promptRequested: true,
      ready: true,
      promptReady: true,
      missing: [],
      sender: 'HablaYa <learning@updates.hablaya.cloud>',
      siteOrigin: 'https://hablaya.cloud',
      postalAddress: '123 Test Street, Test City 00000',
    });
    expect(learningReminderConfiguration({
      ...configuredEnv(),
      LEARNING_REMINDERS_ENABLED: '0',
    })).toMatchObject({ requested: false, ready: false, promptReady: false });
    expect(learningReminderConfiguration({
      ...configuredEnv(),
      LEARNING_REMINDERS_PROMPT_ENABLED: 'off',
    })).toMatchObject({ requested: true, ready: true, promptReady: false });
  });

  it.each([
    'RESEND_API_KEY',
    'RESEND_WEBHOOK_SECRET',
    'CRON_SECRET',
    'RESEND_LEARNING_REMINDERS_FROM',
    'PUBLIC_SITE_URL',
    'EMAIL_POSTAL_ADDRESS',
    'LEARNING_REMINDERS_TOKEN_SECRET',
  ])('fails closed when %s is absent', (name) => {
    const env = configuredEnv();
    delete env[name];
    const result = learningReminderConfiguration(env);
    expect(result.ready).toBe(false);
    expect(result.promptReady).toBe(false);
    expect(result.missing).toContain(name);
  });

  it('supports the shared sender fallback without returning secret values', () => {
    const env = configuredEnv();
    delete env.RESEND_LEARNING_REMINDERS_FROM;
    env.RESEND_FROM = 'HablaYa <practice@updates.hablaya.cloud>';
    expect(learningReminderConfiguration(env)).toMatchObject({
      ready: true,
      sender: 'HablaYa <practice@updates.hablaya.cloud>',
    });
    expect(JSON.stringify(learningReminderConfiguration(env))).not.toContain(env.LEARNING_REMINDERS_TOKEN_SECRET);
  });

  it('rejects weak current or previous token secrets and third-party senders', () => {
    expect(learningReminderConfiguration({
      ...configuredEnv(),
      LEARNING_REMINDERS_TOKEN_SECRET: 'too-short',
    }).missing).toContain('LEARNING_REMINDERS_TOKEN_SECRET_LENGTH');
    expect(learningReminderConfiguration({
      ...configuredEnv(),
      LEARNING_REMINDERS_TOKEN_SECRET_PREVIOUS: 'too-short',
    }).missing).toContain('LEARNING_REMINDERS_TOKEN_SECRET_PREVIOUS_LENGTH');
    expect(learningReminderConfiguration({
      ...configuredEnv(),
      RESEND_LEARNING_REMINDERS_FROM: 'HablaYa <learning@evil.example>',
    }).missing).toContain('RESEND_LEARNING_REMINDERS_FROM');
  });
});
