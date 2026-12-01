import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(path, 'utf8');

function between(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  if (startAt === -1 || endAt === -1) throw new Error(`missing source boundary: ${start} -> ${end}`);
  return source.slice(startAt, endAt);
}

describe('signup analytics contract', () => {
  const landing = read('script.js');

  it('measures email account creation with the canonical conversion and sync result', () => {
    const flow = between(landing, 'async function handleAuthSignUp', 'async function handleForgotPassword');
    expect(flow).toContain("trackEvent('signup_start', { flow: 'signup', method: 'email' })");
    expect(flow).toContain('createUserWithEmailAndPassword(email, password)');
    expect(flow).toContain("trackEvent('sign_up', { flow: 'signup', method: 'email' })");
    expect(flow).toContain("trackSignupSyncResult('email', result)");
    expect(flow).toContain("trackSafeAuthError('email', error)");
    expect(flow.indexOf('createUserWithEmailAndPassword')).toBeLessThan(flow.indexOf("trackEvent('sign_up'"));
  });

  it('counts only new Google accounts as sign_up and keeps returning sign-ins separate', () => {
    const flow = between(landing, 'async function handleGoogleSignIn', 'function showGoogleLinkPrompt');
    expect(flow).toContain("trackEvent('signup_start', { flow: 'combined_auth', method: 'google' })");
    expect(flow).toContain('additionalUserInfo?.isNewUser');
    expect(flow).toContain("trackEvent('sign_up', { flow: 'signup', method: 'google' })");
    expect(flow).toContain("trackEvent('signin_google', { flow: 'signin', method: 'google' })");
    expect(flow).toContain("trackSignupSyncResult('google', syncResult)");
    expect(flow).not.toContain('signup_google');
  });

  it('uses bounded retry queues and idempotent server document IDs', () => {
    const appAnalytics = read('app/lib/analytics.js');
    const sink = read('api/track.js');
    expect(appAnalytics).toContain('createAnalyticsDeliveryQueue({');
    expect(appAnalytics).toContain('DELIVERY_QUEUE.retry(batch)');
    expect(appAnalytics).toContain('DELIVERY_QUEUE.acknowledge(batch)');
    expect(landing).toContain('maxAttempts: 12');
    expect(landing).toContain('queue.retry(batch)');
    expect(sink).toContain('eventsCol.doc(clientEventId)');
    expect(sink).toContain('seenClientEventIds.has(clientEventId)');
  });
});
