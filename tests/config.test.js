import { describe, it, expect, afterEach } from 'vitest';

import handler from '../api/config.js';

const ENV_KEYS = [
  'PUBLIC_FIREBASE_API_KEY',
  'PUBLIC_FIREBASE_AUTH_DOMAIN',
  'PUBLIC_FIREBASE_PROJECT_ID',
  'PUBLIC_FIREBASE_STORAGE_BUCKET',
  'PUBLIC_FIREBASE_MSG_SENDER_ID',
  'PUBLIC_FIREBASE_APP_ID',
  'ALLOWED_ORIGINS',
  'ELEVENLABS_MUSIC_ENABLED',
  'ELEVENLABS_SOUND_EFFECTS_ENABLED',
  'ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED',
  'ELEVENLABS_IMAGE_VIDEO_ENABLED',
  'ELEVENLABS_VISUAL_GENERATION_ENABLED',
  'PUBLIC_STRIPE_PUBLISHABLE_KEY',
  'STRIPE_PUBLISHABLE_KEY',
  'STRIPE_DONATION_CURRENCY',
  'STRIPE_DONATION_MIN_CENTS',
  'STRIPE_DONATION_MAX_CENTS',
  'SUPPORT_PROMPT_ENABLED',
  'SUPPORT_PROMPT_ONBOARDING_ENABLED',
  'SUPPORT_PROMPT_COOLDOWN_DAYS',
  'SUPPORT_PROMPT_WINDOW_DAYS',
  'SUPPORT_MAX_PROMPTS_PER_WINDOW',
  'SUPPORT_HOME_BANNER_COOLDOWN_DAYS',
  'RETENTION_EMAIL_ENABLED',
  'LEARNING_REMINDERS_ENABLED',
  'LEARNING_REMINDERS_PROMPT_ENABLED',
  'EMAIL_VERIFICATION_ENABLED',
  'NEWSLETTER_ENABLED',
  'RESEND_API_KEY',
  'RESEND_WEBHOOK_SECRET',
  'RESEND_FROM',
  'RESEND_LEARNING_REMINDERS_FROM',
  'RESEND_AUTH_FROM',
  'RESEND_NEWSLETTER_FROM',
  'RESEND_NEWSLETTER_SEGMENT_ID',
  'RESEND_NEWSLETTER_TOPIC_ID',
  'RETENTION_TOKEN_SECRET',
  'LEARNING_REMINDERS_TOKEN_SECRET',
  'LEARNING_REMINDERS_TOKEN_SECRET_PREVIOUS',
  'EMAIL_VERIFICATION_TOKEN_SECRET',
  'NEWSLETTER_TOKEN_SECRET',
  'NEWSLETTER_TOKEN_SECRET_PREVIOUS',
  'PUBLIC_SITE_URL',
  'EMAIL_POSTAL_ADDRESS',
  'FIREBASE_ADMIN_PROJECT_ID',
  'FIREBASE_ADMIN_CLIENT_EMAIL',
  'FIREBASE_ADMIN_PRIVATE_KEY',
  'CRON_SECRET',
];

const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function setPublicFirebaseEnv(overrides = {}) {
  process.env.PUBLIC_FIREBASE_API_KEY = 'api-key';
  process.env.PUBLIC_FIREBASE_AUTH_DOMAIN = 'hablaya.cloud';
  process.env.PUBLIC_FIREBASE_PROJECT_ID = 'hablaya-79760';
  process.env.PUBLIC_FIREBASE_STORAGE_BUCKET = 'hablaya-79760.firebasestorage.app';
  process.env.PUBLIC_FIREBASE_MSG_SENDER_ID = '933344055830';
  process.env.PUBLIC_FIREBASE_APP_ID = '1:933344055830:web:test';
  process.env.ALLOWED_ORIGINS = 'http://localhost:3000';
  Object.assign(process.env, overrides);
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

describe('/api/config', () => {
  it('prefers the Firebase authDomain when env contains a comma-separated allowlist', async () => {
    setPublicFirebaseEnv({
      PUBLIC_FIREBASE_AUTH_DOMAIN: ' hablaya.cloud, hablaya-79760.firebaseapp.com, www.hablaya.cloud ',
    });

    const res = await handler(new Request('http://localhost:3000/api/config', {
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
    }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.firebase.authDomain).toBe('hablaya-79760.firebaseapp.com');
    expect(body.media).toEqual({
      music: false,
      soundEffects: false,
      videoTranscription: false,
      visualGeneration: 'unavailable',
    });
  });

  it('exposes only non-secret media capabilities and honors the temporary video alias', async () => {
    setPublicFirebaseEnv({
      ELEVENLABS_MUSIC_ENABLED: 'true',
      ELEVENLABS_SOUND_EFFECTS_ENABLED: 'true',
      ELEVENLABS_IMAGE_VIDEO_ENABLED: 'true',
      ELEVENLABS_VISUAL_GENERATION_ENABLED: 'true',
    });

    const res = await handler(new Request('http://localhost:3000/api/config', { method: 'GET' }));
    const body = await res.json();

    expect(body.media).toEqual({
      music: true,
      soundEffects: true,
      videoTranscription: true,
      visualGeneration: 'unavailable',
    });
    expect(JSON.stringify(body.media)).not.toMatch(/api.?key|voice.?id|song.?id|job.?secret/i);
  });

  it('exposes bounded supporter prompt knobs and only a Stripe publishable key', async () => {
    setPublicFirebaseEnv({
      PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_public123',
      STRIPE_DONATION_CURRENCY: 'USD',
      STRIPE_DONATION_MIN_CENTS: '25',
      STRIPE_DONATION_MAX_CENTS: '10',
      SUPPORT_PROMPT_ENABLED: 'false',
      SUPPORT_PROMPT_ONBOARDING_ENABLED: 'true',
      SUPPORT_PROMPT_COOLDOWN_DAYS: '0',
      SUPPORT_PROMPT_WINDOW_DAYS: '900',
      SUPPORT_MAX_PROMPTS_PER_WINDOW: '99',
      SUPPORT_HOME_BANNER_COOLDOWN_DAYS: '-10',
    });

    const res = await handler(new Request('http://localhost:3000/api/config', { method: 'GET' }));
    const body = await res.json();

    expect(body.stripe).toEqual({
      publishableKey: 'pk_test_public123',
      donationCurrency: 'usd',
      donationMinCents: 100,
      donationMaxCents: 100,
    });
    expect(body.supporterPrompt).toEqual({
      enabled: false,
      onboardingEnabled: true,
      cooldownDays: 1,
      windowDays: 365,
      maxPromptsPerWindow: 12,
      homeBannerCooldownDays: 1,
    });
    expect(body.support).toEqual(body.supporterPrompt);
  });

  it('never reflects a secret-shaped Stripe key through public config', async () => {
    setPublicFirebaseEnv({
      PUBLIC_STRIPE_PUBLISHABLE_KEY: 'sk_live_misconfigured_secret',
    });

    const res = await handler(new Request('http://localhost:3000/api/config', { method: 'GET' }));
    const body = await res.json();

    expect(body.stripe.publishableKey).toBe('');
    expect(JSON.stringify(body)).not.toContain('sk_live_misconfigured_secret');
  });

  it('exposes retention email capability only when the full server configuration is ready', async () => {
    setPublicFirebaseEnv({
      RETENTION_EMAIL_ENABLED: '1',
      RESEND_API_KEY: 'resend-private-test-value',
      RESEND_WEBHOOK_SECRET: 'webhook-private-test-value',
      RESEND_FROM: 'HablaYa <practice@updates.hablaya.cloud>',
      PUBLIC_SITE_URL: 'https://hablaya.cloud',
      EMAIL_POSTAL_ADDRESS: '123 Test Street, Test City 00000',
      RETENTION_TOKEN_SECRET: 'short',
      CRON_SECRET: 'cron-private-test-value',
    });

    const incomplete = await handler(new Request('http://localhost:3000/api/config', { method: 'GET' }));
    const incompleteBody = await incomplete.json();
    expect(incompleteBody.retention).toEqual({ emailChallengeEnabled: false });

    process.env.RETENTION_TOKEN_SECRET = 't'.repeat(32);
    const ready = await handler(new Request('http://localhost:3000/api/config', { method: 'GET' }));
    const readyBody = await ready.json();
    expect(readyBody.retention).toEqual({ emailChallengeEnabled: true });
    expect(JSON.stringify(readyBody)).not.toMatch(/resend-private|webhook-private|cron-private|t{32}/);
  });

  it('keeps Smart Learning Reminder send and prompt capabilities independently off until fully ready', async () => {
    setPublicFirebaseEnv({
      LEARNING_REMINDERS_ENABLED: '1',
      LEARNING_REMINDERS_PROMPT_ENABLED: '1',
      RESEND_API_KEY: 'resend-private-test-value',
      RESEND_WEBHOOK_SECRET: 'webhook-private-test-value',
      RESEND_LEARNING_REMINDERS_FROM: 'HablaYa <learning@updates.hablaya.cloud>',
      PUBLIC_SITE_URL: 'https://hablaya.cloud',
      EMAIL_POSTAL_ADDRESS: '123 Test Street, Test City 00000',
      LEARNING_REMINDERS_TOKEN_SECRET: 'short',
      CRON_SECRET: 'cron-private-test-value',
    });

    const incomplete = await handler(new Request('http://localhost:3000/api/config', { method: 'GET' }));
    expect((await incomplete.json()).learningReminders).toEqual({ enabled: false, promptEnabled: false });

    process.env.LEARNING_REMINDERS_TOKEN_SECRET = 'l'.repeat(32);
    const ready = await handler(new Request('http://localhost:3000/api/config', { method: 'GET' }));
    expect((await ready.json()).learningReminders).toEqual({ enabled: true, promptEnabled: true });

    process.env.LEARNING_REMINDERS_PROMPT_ENABLED = '0';
    const promptOff = await handler(new Request('http://localhost:3000/api/config', { method: 'GET' }));
    expect((await promptOff.json()).learningReminders).toEqual({ enabled: true, promptEnabled: false });
  });

  it('returns missing public Firebase env names without exposing values', async () => {
    setPublicFirebaseEnv();
    delete process.env.PUBLIC_FIREBASE_APP_ID;

    const res = await handler(new Request('http://localhost:3000/api/config', {
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
    }));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({
      error: 'config_misconfigured',
      missing: ['PUBLIC_FIREBASE_APP_ID'],
    });
    expect(JSON.stringify(body)).not.toContain('api-key');
  });

  it('allows the language header on Edge preflight responses', async () => {
    setPublicFirebaseEnv();

    const res = await handler(new Request('http://localhost:3000/api/config', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-headers': 'X-Language',
      },
    }));

    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('X-Language');
  });

  it('omits Access-Control-Allow-Origin for disallowed Edge origins', async () => {
    setPublicFirebaseEnv();

    const res = await handler(new Request('http://localhost:3000/api/config', {
      method: 'GET',
      headers: { origin: 'https://evil.example' },
    }));

    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(res.headers.get('Vary')).toBe('Origin');
  });
});
