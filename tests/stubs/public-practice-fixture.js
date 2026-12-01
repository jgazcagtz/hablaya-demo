// Controlled auth/API boundaries for the real handoff DOM fixture only.
export function currentUser() { return { uid: window.__publicPracticeFixture.uid }; }
export function navigate(route, params) { window.__publicPracticeFixture.navigations.push({ route, params }); }
export async function api(path, options = {}) {
  const fixture = window.__publicPracticeFixture;
  fixture.calls.push({ path, method: options.method || 'GET', body: options.body });
  if (path === '/api/me' && (!options.method || options.method === 'GET')) return fixture.profile;
  if (path === '/api/practice-runs' && options.method === 'POST') {
    const { publicPracticeId, language, surface } = options.body;
    return { run: { practiceRunId: `practice-dom-${language}`, originPracticeId: publicPracticeId,
      language, nativeLanguage: fixture.profile.nativeLanguage, level: fixture.profile.cefrLevel,
      surface, status: 'started', promptId: 'fixture-prompt', completionRule: 'text-three-user-turns' } };
  }
  throw new Error(`Unexpected fixture request: ${path}`);
}
