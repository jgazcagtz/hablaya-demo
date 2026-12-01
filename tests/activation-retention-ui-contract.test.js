import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newlyEligible } from '../lib/badges.js';

const read = (path) => readFileSync(path, 'utf8');

describe('activation and retention UI contracts', () => {
  it('keeps the acquisition intent allowlisted and resumes both auth methods into onboarding', () => {
    const landing = read('script.js');
    const boot = read('app/boot.js');
    const html = read('index.html');

    expect(landing).toContain("if (params.get('entry') !== 'onboarding') return null;");
    expect(landing).toContain("supported.has(requestedTarget) ? requestedTarget : ''");
    expect(landing).toContain('function authenticatedDestination()');
    expect(landing.match(/redirectToDashboard\(\);/g)?.length).toBeGreaterThanOrEqual(3);
    expect(landing).toContain("const acquisitionSignup = safeAcquisitionIntent()?.entry === 'onboarding';");
    expect(landing).toContain("callPostSignin(userCredential.user, name ? { displayName: name } : {})");
    expect(landing).toContain("window.location.href = `/index.html?entry=onboarding&target=${encodeURIComponent(lang)}#signup`");
    expect(boot).toContain('location.replace(signedOutLandingUrl());');
    expect(boot).toContain("if (supported.has(requestedTarget)) query.set('target', requestedTarget);");
    expect(html).toContain('HablaYa <span class="brand-parent">by LearnWG</span>');
    expect(html).toContain('<span data-i18n="signupButton">Sign Up</span> <span data-acquisition-language></span>');
    expect(landing.includes("signup.textContent = getTr('signupButton') || 'Sign Up';")).toBe(true);
    expect(html).not.toContain('Speak <span data-acquisition-language>your language</span> in 3 minutes');
    expect(html).toContain('No credit card');
    expect(html).not.toMatch(/returnUrl|return_url|redirect_uri|[?&]token=|[?&]email=/i);
  });

  it('compresses setup to native plus target, A0 or optional placement, and one goal with a two-hour default', () => {
    const onboarding = read('app/views/onboarding.js');
    expect(onboarding).toContain('// Onboarding wizard — 4 steps');
    expect(onboarding).toContain('aria-valuemax="4"');
    expect(onboarding).toContain('hoursPerWeek: 2');
    expect(onboarding).toContain('data-slot="native-picker"');
    expect(onboarding).toContain('data-slot="target-picker"');
    expect(onboarding).toContain('data-act="start-a0"');
    expect(onboarding).toContain('data-act="check-placement"');
    expect(onboarding).toContain('allowSkipToSelfRate: true');
    expect(onboarding).toMatch(/if \(_state\.step === 3\)[\s\S]*?_state\.goals\.length >= 1/);
    expect(onboarding).toContain('showPlanHandoff(root, response?.plan || {})');
  });

  it('shows contextual install guidance only after first practice with cooldown and standalone suppression', () => {
    const install = read('app/lib/installPrompt.js');
    const analytics = read('app/lib/analytics.js');
    const landing = read('script.js');
    const html = read('index.html');

    expect(install).toContain('14 * 24 * 60 * 60 * 1000');
    expect(install).toContain("window.matchMedia?.('(display-mode: standalone)').matches");
    expect(install).toContain('window.navigator.standalone === true');
    expect(install).toContain("window.addEventListener('beforeinstallprompt'");
    expect(install).toContain("window.addEventListener('habla:first-practice-complete'");
    expect(install).toContain('if (!firstPracticeCompleted || isStandalone() || inCooldown()) return;');
    expect(install).toContain('tap Share, then “Add to Home Screen”');
    for (const event of ['pwa_install_prompt_shown', 'pwa_install_accepted', 'pwa_install_dismissed', 'pwa_installed']) {
      expect(install).toContain(`trackEvent('${event}'`);
    }
    expect(analytics).toContain("window.dispatchEvent(new CustomEvent('habla:first-practice-complete'");
    expect(html).not.toContain('apple-itunes-app');

    // The landing mirrors the same nudge for signed-out visitors: shared
    // dismissal cooldown, standalone suppression, and install analytics.
    expect(landing).toContain("window.addEventListener('beforeinstallprompt'");
    expect(landing).toContain("'habla.pwa.installDismissedAt'");
    expect(landing).toContain("trackEvent('pwa_install_prompt_shown', { surface: 'landing', kind: 'browser' })");
  });

  it('routes signed-out demo cards into the public practice pipeline instead of the auth wall', () => {
    const landing = read('script.js');

    expect(landing).toContain('PUBLIC_PRACTICE_BY_LANGUAGE');
    expect(landing).toContain("'en-grocery-a2-v1'");
    expect(landing).toContain("'es-taxi-a2-v1'");
    expect(landing).toContain("location.href = '/app.html#onboarding?practice=' + encodeURIComponent(practiceId)");
    // The progress dashboard still needs an account — keep the honest wall.
    expect(landing).toContain('// The dashboard genuinely needs an account.');
  });

  it('gates the email opt-in behind server configuration and uses account progress for the one-time reward', () => {
    const boot = read('app/boot.js');
    const challenge = read('app/lib/retentionChallenge.js');
    const config = read('api/config.js');
    const home = read('app/views/home.js');

    expect(boot.indexOf('window.__habla.config = cfg;')).toBeLessThan(boot.indexOf("import('./lib/retentionChallenge.js')"));
    expect(challenge).toContain('emailChallengeEnabled !== true');
    expect(challenge).toContain('Want a 7-day speaking challenge?');
    expect(challenge).toContain('Email me the challenge');
    expect(challenge).toContain("t('retentionChallenge.prompt')");
    expect(challenge).toContain("t('retentionChallenge.cta')");
    expect(challenge).toContain("trackEvent('retention_challenge_queued'");
    expect(challenge).toContain("['queued', 'backoff', 'daily_cap', 'sending'].includes(delivery)");
    expect(challenge).toContain("delivery === 'sent' || delivery === 'delivered'");
    expect(challenge).toContain("api('/api/retention'");
    expect(challenge).toContain("const RETENTION_CONSENT_VERSION = '2026-08-15'");
    expect(challenge).toContain('consent: true');
    expect(challenge).toContain('consentVersion: RETENTION_CONSENT_VERSION');
    expect(challenge).toContain("currentUser()?.emailVerified !== true");
    expect(config).toContain('emailChallengeEnabled: retentionEmailConfiguration().ready');
    expect(config).not.toMatch(/RESEND_API_KEY|RETENTION_TOKEN_SECRET|RESEND_WEBHOOK_SECRET/);

    const eligible = newlyEligible({ sessions: 3, earnedBadgeIds: [] });
    expect(eligible).toContainEqual(expect.objectContaining({ id: 'sessions_3', xp: 50 }));
    expect(newlyEligible({ sessions: 3, earnedBadgeIds: ['sessions_3'] }))
      .not.toContainEqual(expect.objectContaining({ id: 'sessions_3' }));
    expect(home).toContain("earnedBadgeIds.includes('sessions_3')");
    expect(home).toContain('Try advanced roleplay');
    expect(home).toContain('Your regular practice options stay available.');
  });

  it('localizes every email challenge state across all supported interface languages', () => {
    const keys = ['ready', 'queued', 'unavailable', 'prompt', 'cta'];
    for (const locale of ['ar', 'de', 'en', 'es', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'tr', 'zh']) {
      const dictionary = JSON.parse(read(`i18n/${locale}.json`));
      expect(dictionary.retentionChallenge, locale).toBeTypeOf('object');
      for (const key of keys) {
        expect(dictionary.retentionChallenge[key], `${locale}.${key}`).toBeTypeOf('string');
        expect(dictionary.retentionChallenge[key].trim(), `${locale}.${key}`).not.toBe('');
      }
    }
  });
});
