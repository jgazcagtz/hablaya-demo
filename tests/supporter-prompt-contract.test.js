import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  consumeOnboardingSupportPrompt,
  queueOnboardingSupportPrompt,
} from '../app/lib/supportPromptSignal.js';

const read = (file) => readFileSync(file, 'utf8');

const APP_LOCALES = [
  'ar', 'de', 'en', 'es', 'fr', 'hi', 'id', 'it',
  'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'tr', 'zh',
];

describe('supporter conversion contracts', () => {
  it('uses public bounded prompt policy and gates the onboarding value moment through it', () => {
    const config = read('api/config.js');
    const supporter = read('app/lib/supporter.js');
    const onboarding = read('app/views/onboarding.js');
    const learn = read('app/views/learn.js');

    for (const envName of [
      'SUPPORT_PROMPT_ENABLED',
      'SUPPORT_PROMPT_ONBOARDING_ENABLED',
      'SUPPORT_PROMPT_COOLDOWN_DAYS',
      'SUPPORT_PROMPT_WINDOW_DAYS',
      'SUPPORT_MAX_PROMPTS_PER_WINDOW',
      'SUPPORT_HOME_BANNER_COOLDOWN_DAYS',
    ]) {
      expect(config).toContain(envName);
    }
    expect(config).toContain('support: supporterPrompt');
    expect(config).toContain('supporterPrompt,');
    expect(supporter).toContain('window.__habla?.config?.supporterPrompt');
    expect(supporter).toContain("reason === 'onboarding_complete' && !policy.onboardingEnabled");
    expect(supporter).toContain('windowState.count >= policy.maxPromptsPerWindow');
    expect(supporter).toContain('setPromptCooldown(policy.cooldownDays)');
    expect(supporter).toMatch(/shouldShowHomeSupportBanner\(\)[\s\S]*?!supportPromptPolicy\(\)\.enabled/);
    expect(onboarding).toContain('queueOnboardingSupportPrompt()');
    expect(onboarding).not.toContain('setTimeout(() => maybeShowSupportPrompt');
    expect(learn).toContain('consumeOnboardingSupportPrompt()');
    expect(learn).toContain("maybeShowSupportPrompt('onboarding_complete')");
    expect(learn).toMatch(/requestAnimationFrame\([\s\S]*?maybeShowSupportPrompt\('onboarding_complete'\)/);
  });

  it('consumes the onboarding-to-Learn prompt handoff only once', () => {
    expect(consumeOnboardingSupportPrompt()).toBe(false);
    queueOnboardingSupportPrompt();
    queueOnboardingSupportPrompt();
    expect(consumeOnboardingSupportPrompt()).toBe(true);
    expect(consumeOnboardingSupportPrompt()).toBe(false);
  });

  it('keeps the supporter offer scoped to AI-practice language switching, not courses', () => {
    const accessPolicy = read('lib/access-policy.js');
    const checkout = read('api/stripe/checkout-session.js');
    const supporter = read('app/lib/supporter.js');

    expect(accessPolicy).toContain('supporterUnlocksAllLanguages: false');
    expect(accessPolicy).toContain('supporterUnlocksAllAiPracticeLanguages: true');
    expect(accessPolicy).toContain('Structured course availability is separate');
    expect(checkout).toContain("entitlement: 'ai_practice_language_switching'");
    expect(checkout).not.toContain("entitlement: 'all_languages'");
    expect(checkout).toContain('HablaYa: 16 AI practice languages + placement retakes');
    expect(supporter).toContain('switch your AI-practice language among all 16 languages');
  });

  it('localizes the inactive/refunded claim state in every app locale', () => {
    for (const locale of APP_LOCALES) {
      const messages = JSON.parse(read(`i18n/${locale}.json`));
      expect(messages.support?.claimInactiveStripe, locale).toBeTruthy();
      expect(messages.support.claimInactiveStripe, locale).toMatch(/support@hablaya\.cloud/);
    }
  });

  it('returns explicit email-hash claim states without returning raw claim identifiers', () => {
    const claim = read('api/support/claim.js');
    const support = read('lib/support.js');

    expect(claim).toContain('claimStatus: result.claimStatus');
    expect(claim).not.toContain('matchMethod');
    expect(claim).not.toMatch(/emailHash:\s*result/);
    expect(support).toContain("? 'matched'");
    expect(support).toContain("? 'already_active'");
    expect(support).toContain("? 'inactive'");
    expect(support).toContain(": 'not_found'");
    expect(support).toContain('runTransaction(async (tx) =>');
    expect(support).toContain('activeClaimsQuery(firestore, normalizedUid)');
  });

  // WS5: the revenue funnel is instrumented end to end — the ask impression
  // at the voice session summary, checkout start on the created Stripe
  // session, and completion/abandonment through the post-return verification.
  // Amounts ride only the whitelisted value/unit meta pair.
  it('instruments the donation funnel from ask to verified completion', () => {
    const supporter = read('app/lib/supporter.js');
    const voice = read('app/views/voice2.js');
    const events = read('lib/analytics-events.js');

    expect(supporter).toContain("if (reason === 'voice_session_end') trackEvent('voice_summary_donate');");
    expect(voice).toContain("maybeShowSupportPrompt('voice_session_end')");
    expect(supporter).toContain("trackEvent('checkout_started', { flow: 'donation', value: amountCents });");
    expect(supporter).toContain("trackEvent('checkout_completed', { flow: 'donation', result: 'verified' });");
    expect(supporter).toContain("result: result.paymentStatus === 'refunded' ? 'refunded' : 'expired',");
    // Both event lists carry the funnel so enqueueEvent never drops it.
    for (const name of ['checkout_started', 'checkout_completed', 'checkout_abandoned', 'support_claim_failed', 'voice_summary_donate']) {
      const occurrences = events.split(`'${name}',`).length - 1;
      expect(occurrences, name).toBeGreaterThanOrEqual(2);
    }
  });
});
