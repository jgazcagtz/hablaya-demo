// Edge runtime — public client config.
// Returns the Firebase web config from Vercel env. Cached for 1h on the CDN.
// Misconfig responses are no-store so a missing env var never gets pinned in
// the CDN for an hour.
export const config = { runtime: 'edge' };

import { corsHeadersEdge, preflightEdge } from '../lib/cors-edge.js';
import { logError } from '../lib/logger.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { publicAccessPolicy } from '../lib/access-policy.js';
import { courseV3AccessPolicy } from '../lib/course-v3-access.js';
import { publicExperienceConfig } from '../lib/experience-release.js';
import { retentionEmailConfiguration } from '../lib/retention-config.js';
import { emailVerificationConfiguration } from '../lib/email-verification-config.js';
import { learningReminderConfiguration } from '../lib/learning-reminders-config.js';

const REQUIRED_FIREBASE_VARS = [
  'PUBLIC_FIREBASE_API_KEY',
  'PUBLIC_FIREBASE_AUTH_DOMAIN',
  'PUBLIC_FIREBASE_PROJECT_ID',
  'PUBLIC_FIREBASE_STORAGE_BUCKET',
  'PUBLIC_FIREBASE_MSG_SENDER_ID',
  'PUBLIC_FIREBASE_APP_ID',
];

function normalizeFirebaseAuthDomain(value = '') {
  const domains = String(value)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return domains.find((domain) => domain.endsWith('.firebaseapp.com'))
    || domains[0]
    || '';
}

function envFlag(name, fallback = false) {
  const raw = String(process.env[name] || '').trim();
  if (!raw) return !!fallback;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  return !!fallback;
}

function envInteger(name, fallback, { min, max } = {}) {
  const raw = String(process.env[name] ?? '').trim();
  const parsed = raw ? Number(raw) : Number.NaN;
  let value = Number.isFinite(parsed) ? Math.round(parsed) : fallback;
  if (Number.isFinite(min)) value = Math.max(min, value);
  if (Number.isFinite(max)) value = Math.min(max, value);
  return value;
}

function publicStripePublishableKey() {
  const key = String(
    process.env.PUBLIC_STRIPE_PUBLISHABLE_KEY
    || process.env.STRIPE_PUBLISHABLE_KEY
    || '',
  ).trim();
  // A typo in Vercel config must never turn /api/config into a secret-key
  // disclosure endpoint. Stripe publishable keys are the only accepted form.
  return /^pk_(?:test|live)_[A-Za-z0-9]+$/.test(key) ? key : '';
}

function publicDonationConfig() {
  const donationMinCents = envInteger('STRIPE_DONATION_MIN_CENTS', 100, { min: 100 });
  const currency = String(process.env.STRIPE_DONATION_CURRENCY || 'usd').trim().toLowerCase();
  return {
    publishableKey: publicStripePublishableKey(),
    donationCurrency: /^[a-z]{3}$/.test(currency) ? currency : 'usd',
    donationMinCents,
    donationMaxCents: envInteger('STRIPE_DONATION_MAX_CENTS', 50000, { min: donationMinCents }),
  };
}

function publicSupporterPromptConfig() {
  const legacyMaxPrompts = envInteger('SUPPORT_PROMPT_MAX_PER_WINDOW', 5, { min: 1, max: 12 });
  return {
    enabled: envFlag('SUPPORT_PROMPT_ENABLED', true),
    onboardingEnabled: envFlag('SUPPORT_PROMPT_ONBOARDING_ENABLED', false),
    cooldownDays: envInteger('SUPPORT_PROMPT_COOLDOWN_DAYS', 3, { min: 1, max: 90 }),
    windowDays: envInteger('SUPPORT_PROMPT_WINDOW_DAYS', 30, { min: 1, max: 365 }),
    maxPromptsPerWindow: envInteger('SUPPORT_MAX_PROMPTS_PER_WINDOW', legacyMaxPrompts, { min: 1, max: 12 }),
    homeBannerCooldownDays: envInteger('SUPPORT_HOME_BANNER_COOLDOWN_DAYS', 3, { min: 1, max: 90 }),
  };
}

function mediaCapabilities() {
  return {
    music: envFlag('ELEVENLABS_MUSIC_ENABLED', false),
    soundEffects: envFlag('ELEVENLABS_SOUND_EFFECTS_ENABLED', false),
    videoTranscription: envFlag(
      'ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED',
      envFlag('ELEVENLABS_IMAGE_VIDEO_ENABLED', false),
    ),
    // Reserved until ElevenLabs publishes a supported visual-generation API.
    // An env flag cannot turn this on by itself.
    visualGeneration: 'unavailable',
  };
}

function publicCourseV3Config() {
  const policy = courseV3AccessPolicy();
  if (policy.mode !== 'release') {
    return {
      ...policy,
      configured: policy.enabled === true,
      requiresManifestAttestation: false,
    };
  }
  // This route runs at the Edge and deliberately does not bundle the private
  // assessment catalog just to repeat the strict server audit. A release
  // configuration is therefore only a candidate here: the browser must also
  // attest the build-emitted manifest before it exposes Course V3 navigation.
  return {
    ...policy,
    configured: policy.enabled === true,
    enabled: false,
    requiresManifestAttestation: true,
  };
}

export default async function handler(req) {
  const pre = preflightEdge(req);
  if (pre) return pre;
  const cors = corsHeadersEdge(req);
  const missing = REQUIRED_FIREBASE_VARS.filter((k) => !process.env[k]);
  if (missing.length) {
    logError('config', 'missing_env_vars', { missing: missing.join(', ') });
    return new Response(
      JSON.stringify({ error: 'config_misconfigured', missing }),
      {
        status: 500,
        headers: {
          ...cors,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
  const stripe = publicDonationConfig();
  const supporterPrompt = publicSupporterPromptConfig();
  const learningReminders = learningReminderConfiguration();
  const cfg = {
    firebase: {
      apiKey:            process.env.PUBLIC_FIREBASE_API_KEY,
      authDomain:        normalizeFirebaseAuthDomain(process.env.PUBLIC_FIREBASE_AUTH_DOMAIN),
      projectId:         process.env.PUBLIC_FIREBASE_PROJECT_ID,
      storageBucket:     process.env.PUBLIC_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: process.env.PUBLIC_FIREBASE_MSG_SENDER_ID,
      appId:             process.env.PUBLIC_FIREBASE_APP_ID,
    },
    stripe,
    // Keep the current production contract while exposing the richer policy
    // used by the new prompt lifecycle.
    support: supporterPrompt,
    supporterPrompt,
    media: mediaCapabilities(),
    experience: publicExperienceConfig(),
    accessPolicy: publicAccessPolicy({
      supportedLanguages: ALLOWED_LANGS,
      minimumCents: stripe.donationMinCents,
      currency: stripe.donationCurrency,
    }),
    courseV3: publicCourseV3Config(),
    auth: {
      emailVerificationEnabled: emailVerificationConfiguration().ready,
    },
    retention: {
      emailChallengeEnabled: retentionEmailConfiguration().ready,
    },
    learningReminders: {
      enabled: learningReminders.ready,
      promptEnabled: learningReminders.promptReady,
    },
    phoneCta: '+14198943252',
  };
  return new Response(JSON.stringify(cfg), {
    status: 200,
    headers: {
      ...cors,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
