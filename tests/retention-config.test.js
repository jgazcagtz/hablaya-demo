import { describe, expect, it } from 'vitest';
import {
  RETENTION_TOKEN_SECRET_MIN_LENGTH,
  retentionEmailConfiguration,
} from '../lib/retention-config.js';

const configuredEnv = () => ({
  RETENTION_EMAIL_ENABLED: 'true',
  RESEND_API_KEY: 're_test',
  RESEND_WEBHOOK_SECRET: 'whsec_test',
  RESEND_FROM: 'HablaYa <practice@updates.hablaya.cloud>',
  PUBLIC_SITE_URL: 'https://hablaya.cloud',
  EMAIL_POSTAL_ADDRESS: '123 Test Street, Test City 00000',
  CRON_SECRET: 'cron-secret',
  RETENTION_TOKEN_SECRET: 'x'.repeat(RETENTION_TOKEN_SECRET_MIN_LENGTH),
});

describe('retention email configuration', () => {
  it('reports ready only when activation is requested and every send-side guard is configured', () => {
    expect(retentionEmailConfiguration(configuredEnv())).toEqual({
      requested: true,
      ready: true,
      missing: [],
      sender: 'HablaYa <practice@updates.hablaya.cloud>',
      siteOrigin: 'https://hablaya.cloud',
      postalAddress: '123 Test Street, Test City 00000',
    });

    expect(retentionEmailConfiguration({
      ...configuredEnv(),
      RETENTION_EMAIL_ENABLED: 'off',
    })).toMatchObject({ requested: false, ready: false });
  });

  it.each([
    'RESEND_API_KEY',
    'RESEND_WEBHOOK_SECRET',
    'RESEND_FROM',
    'PUBLIC_SITE_URL',
    'EMAIL_POSTAL_ADDRESS',
    'CRON_SECRET',
    'RETENTION_TOKEN_SECRET',
  ])('fails closed when %s is absent', (name) => {
    const env = configuredEnv();
    delete env[name];
    const result = retentionEmailConfiguration(env);
    expect(result.ready).toBe(false);
    expect(result.missing).toContain(name);
  });

  it('rejects a low-entropy token signing secret without returning secret values', () => {
    const result = retentionEmailConfiguration({
      ...configuredEnv(),
      RETENTION_TOKEN_SECRET: 'too-short',
    });

    expect(result).toMatchObject({
      requested: true,
      ready: false,
      missing: ['RETENTION_TOKEN_SECRET_LENGTH'],
    });
    expect(JSON.stringify(result)).not.toContain('too-short');
  });

  it('accepts an optional previous signing secret only when it is strong enough for the rotation grace window', () => {
    expect(retentionEmailConfiguration({
      ...configuredEnv(),
      RETENTION_TOKEN_SECRET_PREVIOUS: 'p'.repeat(RETENTION_TOKEN_SECRET_MIN_LENGTH),
    })).toMatchObject({ ready: true, missing: [] });

    const result = retentionEmailConfiguration({
      ...configuredEnv(),
      RETENTION_TOKEN_SECRET_PREVIOUS: 'too-short',
    });
    expect(result).toMatchObject({
      ready: false,
      missing: ['RETENTION_TOKEN_SECRET_PREVIOUS_LENGTH'],
    });
    expect(JSON.stringify(result)).not.toContain('too-short');
  });

  it('rejects non-HablaYa action origins and injectable or third-party senders', () => {
    expect(retentionEmailConfiguration({
      ...configuredEnv(),
      PUBLIC_SITE_URL: 'https://evil.example/collect',
    })).toMatchObject({ ready: false, missing: expect.arrayContaining(['PUBLIC_SITE_URL']) });
    expect(retentionEmailConfiguration({
      ...configuredEnv(),
      RESEND_FROM: 'HablaYa <practice@evil.example>\r\nBcc: x@example.test',
    })).toMatchObject({ ready: false, missing: expect.arrayContaining(['RESEND_FROM']) });
    expect(retentionEmailConfiguration({
      ...configuredEnv(),
      EMAIL_POSTAL_ADDRESS: 'not a real address',
    })).toMatchObject({ ready: false, missing: expect.arrayContaining(['EMAIL_POSTAL_ADDRESS']) });
  });
});
