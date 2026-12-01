const fixture = () => window.__onboardingFixture;
export const currentUser = () => ({ uid: 'fixture-user' });
export const onAuthChanged = () => () => {};
export const getIdToken = async () => 'fixture-token';
export const trackEvent = () => {};
export const navigate = () => {};
export async function api(path, options = {}) {
  fixture().calls.push({ path, ...options });
  if (path === '/api/me' && options.method === 'PATCH') {
    if (fixture().deferA0) return new Promise((resolve, reject) => {
      fixture().resolveA0 = resolve;
      fixture().rejectA0 = reject;
    });
    return options.body;
  }
  if (path === '/api/config') return { supportPrompts: { enabled: false } };
  throw Error(`Unexpected fixture request: ${path}`);
}
export function mountPlacement({ host, onComplete, targetLanguage }) {
  host.innerHTML = '<button type="button" data-fixture-placement>Finish placement</button>';
  fixture().placementLanguage = targetLanguage;
  fixture().completePlacement = () => onComplete({ cefrLevel: 'B1' });
  host.querySelector('button').addEventListener('click', fixture().completePlacement);
}
export function unmountPlacement() {}
