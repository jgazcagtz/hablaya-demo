export const currentUser = () => ({ uid: 'fixture-donor' });
export const onAuthChanged = () => () => {};
export const trackEvent = () => {};
export async function api(path, options = {}) {
  window.__donationFixture.calls.push({ path, method: options.method, body: options.body });
  if (path === '/api/stripe/checkout-session') {
    if (window.__donationFixture.failOnce) {
      window.__donationFixture.failOnce = false;
      throw Object.assign(new Error('checkout_provider_unavailable'), {
        status: 502, body: { error: 'checkout_provider_unavailable', retryable: true },
      });
    }
    if (window.__donationFixture.defer) return new Promise((resolve) => { window.__donationFixture.resolveCheckout = resolve; });
    return { clientSecret: 'fixture_secret', sessionId: 'cs_test_fixture' };
  }
  if (path === '/api/me') return { supporter: { active: false } };
  throw new Error('Unexpected fixture request');
}
