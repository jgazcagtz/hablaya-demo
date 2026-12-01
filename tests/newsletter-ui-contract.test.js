import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(path, 'utf8');
const locales = ['ar', 'de', 'en', 'es', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'tr', 'zh'];

describe('account email and newsletter preference UI contracts', () => {
  it('keeps verification separate from an explicit, initially unchecked newsletter opt-in', () => {
    const settings = read('app/views/settings.js');
    const checkbox = settings.match(/<input type="checkbox" id="newsletter-opt-in"[^>]*>/)?.[0] || '';

    expect(settings).toContain('data-slot="account-email-card"');
    expect(settings).toContain('data-slot="newsletter-card"');
    expect(settings).toContain('Account verification protects your account. It does not subscribe you');
    expect(settings).toContain('accepting the separate 7-day challenge do not subscribe you');
    expect(settings).toContain('href="mailto:support@hablaya.cloud"');
    expect(checkbox).not.toBe('');
    expect(checkbox).not.toMatch(/\schecked(?:\s|=|>)/i);
    expect(checkbox).toContain('disabled');
    expect(settings).toContain("currentUser()?.emailVerified");
    expect(settings).toContain("emailVerified !== false");
  });

  it('uses authenticated server state and purpose-bound subscribe and withdraw actions', () => {
    const settings = read('app/views/settings.js');

    expect(settings).toContain("api('/api/newsletter', {");
    expect(settings).toContain("method: 'GET'");
    expect(settings).toContain("action: 'subscribe'");
    expect(settings).toContain("consentVersion: NEWSLETTER_CONSENT_VERSION");
    expect(settings).toContain("const NEWSLETTER_CONSENT_VERSION = '2026-08-21'");
    expect(settings).toContain("action: 'unsubscribe'");
    for (const state of ['not_subscribed', 'pending', 'subscribed', 'unsubscribed']) {
      expect(settings).toContain(state);
    }
    expect(settings).not.toMatch(/localStorage\.(?:setItem|getItem)\([^\n]*newsletter/i);
  });

  it('keeps withdrawal available while new opt-in is unavailable', () => {
    const settings = read('app/views/settings.js');

    expect(settings).toContain('const persistedState = normalizeNewsletterState(payload)');
    expect(settings).toContain("!['pending', 'subscribed'].includes(persistedState)");
    expect(settings).toContain('withdrawalAvailable = active || payload?.withdrawalAvailable === true');
    expect(settings).toContain('withdraw.hidden = !withdrawalAvailable');
    expect(settings).toContain('...newsletterSnapshot(root)');
    expect(settings).toContain('withdrawalAvailable: true');
    expect(settings).toContain("const NEWSLETTER_LAUNCH_LOCALES = new Set(['en', 'es'])");
    expect(settings).toContain('const unavailable = serviceUnavailable || !localeAvailable');
  });

  it('requests account verification without sending an email address from the browser', () => {
    const settings = read('app/views/settings.js');
    const start = settings.indexOf('async function requestEmailVerification');
    const end = settings.indexOf('\nfunction normalizeNewsletterState', start);
    const handler = settings.slice(start, end);

    expect(handler).toContain("api('/api/auth/request-email-verification'");
    expect(handler).toContain("method: 'POST'");
    expect(handler).toContain('body: {}');
    expect(handler).not.toMatch(/body:\s*\{[^}]*email/i);
    expect(handler).toContain("result?.status === 'already_verified'");
    expect(handler).toContain("result?.status === 'cooldown'");
    expect(handler).toContain("error?.status === 429");
  });

  it('localizes all verification and newsletter states in every supported UI locale', () => {
    const verificationKeys = [
      'title', 'body', 'checking', 'separateConsent', 'verified', 'unverified',
      'requestCta', 'alreadyVerified', 'sent', 'cooldown', 'failed',
    ];
    const newsletterKeys = [
      'title', 'purpose', 'optInTitle', 'optInBody', 'separateConsent', 'privacyLink',
      'stateLoading', 'stateNotSubscribed', 'statePending', 'stateSubscribed',
      'stateUnsubscribed', 'stateUnavailable', 'emailUnverified', 'requestCta',
      'withdrawCta', 'consentRequired', 'requestedToast', 'withdrawnToast',
      'requestFailed', 'withdrawFailed',
    ];

    for (const locale of locales) {
      const dictionary = JSON.parse(read(`i18n/${locale}.json`));
      for (const key of verificationKeys) {
        expect(dictionary.emailVerification?.[key], `${locale}.emailVerification.${key}`).toBeTypeOf('string');
        expect(dictionary.emailVerification[key].trim(), `${locale}.emailVerification.${key}`).not.toBe('');
      }
      for (const key of newsletterKeys) {
        expect(dictionary.newsletter?.[key], `${locale}.newsletter.${key}`).toBeTypeOf('string');
        expect(dictionary.newsletter[key].trim(), `${locale}.newsletter.${key}`).not.toBe('');
      }
    }
  });

  it('documents Resend processing, double opt-in, withdrawal, US processing, and transactional separation', () => {
    const privacy = read('privacy.html');

    expect(privacy).toContain('id="email-communications"');
    expect(privacy).toMatch(/Resend act&uacute;a como proveedor de procesamiento y entrega de correo/i);
    expect(privacy).toMatch(/doble confirmaci&oacute;n/i);
    expect(privacy).toMatch(/Verificar el correo de tu cuenta no equivale a aceptar marketing/i);
    expect(privacy).toMatch(/Configura(?:ci&oacute;n|ción).*enlace de baja/s);
    expect(privacy).toMatch(/procesamiento en Estados Unidos/i);
    expect(privacy).toMatch(/double opt-in/i);
    expect(privacy).toMatch(/transactional or security messages/i);
    expect(privacy).toMatch(/processing in the United States/i);
  });

  it('provides visible focus and a single-column mobile action layout', () => {
    const css = read('style.css');

    expect(css).toContain('body.app-shell .newsletter-consent input[type="checkbox"]:focus-visible');
    expect(css).toContain('body.app-shell .newsletter-actions');
    expect(css).toContain('body.app-shell .account-email-actions');
    expect(css).toMatch(/@media \(max-width: 520px\)[\s\S]*?\.newsletter-card-heading[\s\S]*?flex-direction: column/);
    expect(css).toMatch(/@media \(max-width: 520px\)[\s\S]*?\.newsletter-actions \.btn[\s\S]*?inline-size: 100%/);
  });
});
