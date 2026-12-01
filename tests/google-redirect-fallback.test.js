// Regression coverage for the mobile Google sign-in failure.
//
// Symptom this guards: GA4 recorded a single `signin_google` on mobile against
// twelve on desktop, and four of six `auth_error` events on mobile. Root cause
// was that the landing page only ever tried `signInWithPopup`, which mobile
// Safari and in-app webviews refuse outright — the user got an inline error and
// no way to continue.
//
// The gate below is extracted from the shipped source and *executed*, so this
// test fails when the decision logic changes, not merely when a comment moves.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  ANALYTICS_EVENT_TYPES,
  classifyFirebaseAuthError,
  shouldForwardToGa4,
} from '../lib/analytics-events.js';

const landing = readFileSync('script.js', 'utf8');

function between(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  if (startAt === -1 || endAt === -1) throw new Error(`missing source boundary: ${start} -> ${end}`);
  return source.slice(startAt, endAt);
}

function countOccurrences(source, needle) {
  return source.split(needle).length - 1;
}

// Evaluates the real popup-support gate from script.js in isolation.
function loadPopupGate() {
  const setSource = between(landing, 'const GOOGLE_POPUP_UNSUPPORTED_CODES', 'function googlePopupUnsupported');
  const functionSource = between(landing, 'function googlePopupUnsupported', '// Last-resort sign-in path');
  return new Function(`${setSource}\n${functionSource}\nreturn googlePopupUnsupported;`)();
}

const googleFlow = between(landing, 'async function handleGoogleSignIn', 'async function showGoogleLinkPrompt');

describe('Google sign-in popup fallback', () => {
  it('treats the three popup-refusing environments as recoverable', () => {
    const gate = loadPopupGate();
    expect(gate({ code: 'auth/popup-blocked' })).toBe(true);
    expect(gate({ code: 'auth/operation-not-supported-in-this-environment' })).toBe(true);
    expect(gate({ code: 'auth/web-storage-unsupported' })).toBe(true);
  });

  it('keeps a deliberate cancellation a no-op instead of bouncing the user', () => {
    const gate = loadPopupGate();
    expect(gate({ code: 'auth/popup-closed-by-user' })).toBe(false);
    expect(gate({ code: 'auth/cancelled-popup-request' })).toBe(false);
    expect(gate({ code: 'auth/account-exists-with-different-credential' })).toBe(false);
    expect(gate({ code: 'auth/network-request-failed' })).toBe(false);
    expect(gate({ code: 'auth/unauthorized-domain' })).toBe(false);
    expect(gate(undefined)).toBe(false);
    expect(gate(null)).toBe(false);
    expect(gate({})).toBe(false);
    expect(gate({ code: '' })).toBe(false);
  });

  it('routes a popup-refusing environment into the redirect fallback', () => {
    expect(googleFlow).toContain('if (googlePopupUnsupported(error))');
    expect(googleFlow).toContain('await startGoogleRedirectFallback()');
    // The recoverable-environment check must run before the cancel handling,
    // otherwise a blocked popup would be reported as "user cancelled".
    expect(googleFlow.indexOf('googlePopupUnsupported(error)'))
      .toBeLessThan(googleFlow.indexOf("'auth/popup-closed-by-user'"));
  });

  it('completes both entry paths through one instrumentation path', () => {
    expect(googleFlow).toContain('await completeGoogleSignInResult(result)');
    expect(googleFlow).toContain('await completeGoogleSignInResult(result, { viaRedirect: true })');
    // Exactly one source of truth for the conversion events, so the popup and
    // redirect flows cannot drift apart.
    expect(countOccurrences(landing, "trackEvent('sign_up', { flow: 'signup', method: 'google' })")).toBe(1);
    expect(countOccurrences(landing, "trackEvent('signin_google', { flow: 'signin', method: 'google' })")).toBe(1);
    // Ordering inside the shared completion: sign_up/signin_google after the
    // new-user check, and the server sync after the conversion event.
    expect(googleFlow).toContain('additionalUserInfo?.isNewUser');
    expect(googleFlow.indexOf('additionalUserInfo?.isNewUser'))
      .toBeLessThan(googleFlow.indexOf("trackEvent('signin_google'"));
  });

  it('does not re-navigate a user who is already being routed by the auth observer', () => {
    expect(googleFlow).toContain('if (!viaRedirect) redirectToDashboard();');
  });

  it('resolves the redirect result when the landing page boots', () => {
    expect(landing).toContain('resolvePendingGoogleRedirect();');
    const observer = between(landing, 'function wireLandingAuthObserver', '// Recover from bfcache restores');
    expect(observer).toContain('resolvePendingGoogleRedirect();');
    const resolver = between(landing, 'async function resolvePendingGoogleRedirect', 'async function showGoogleLinkPrompt');
    expect(resolver).toContain('auth.getRedirectResult()');
    expect(resolver).toContain('if (!result?.user) return;');
    // Landing twice must not fire the completion twice.
    expect(resolver).toContain('_googleRedirectResolved');
  });

  it('instruments the fallback separately so the mobile rate is measurable', () => {
    const fallback = between(landing, 'async function startGoogleRedirectFallback', 'let _googleRedirectResolved');
    expect(fallback).toContain("trackEvent('auth_redirect_fallback', { flow: 'combined_auth', method: 'google' })");
    expect(fallback).toContain('auth.signInWithRedirect(provider)');
    // The fallback event must be emitted before navigating away, otherwise it
    // never reaches the collector.
    expect(fallback.indexOf('auth_redirect_fallback')).toBeLessThan(fallback.indexOf('signInWithRedirect'));
  });
});

describe('analytics contract for the redirect fallback', () => {
  it('registers the new event in both the registry and the GA4 allowlist', () => {
    expect(ANALYTICS_EVENT_TYPES).toContain('auth_redirect_fallback');
    expect(shouldForwardToGa4('auth_redirect_fallback')).toBe(true);
    expect(shouldForwardToGa4('auth_redirect_fallback_typo')).toBe(false);
  });

  it('classifies the popup-refusing codes apart from a user cancel', () => {
    expect(classifyFirebaseAuthError('auth/popup-blocked')).toBe('popup_blocked');
    expect(classifyFirebaseAuthError('auth/operation-not-supported-in-this-environment')).toBe('popup_unsupported');
    expect(classifyFirebaseAuthError('auth/web-storage-unsupported')).toBe('storage_unsupported');
    expect(classifyFirebaseAuthError('auth/popup-closed-by-user')).toBe('cancelled');
  });
});
