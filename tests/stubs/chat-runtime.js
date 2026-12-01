// Only authentication/network/telemetry are substituted. Chat, composer,
// bubbles, menus, transcript state, parsing and overlays are real modules.
const fixture = () => window.__chatFixture;
export const currentUser = () => ({ uid: 'fixture-user' });
export const onAuthChanged = () => () => {};
export const getIdToken = async () => 'fixture-token';
export const getIdTokenForceRefresh = getIdToken;
export const isAuthResolved = () => true;
export const waitForAuthReady = async () => {};
export const trackEvent = () => {};
export const navigate = (route, params) => fixture().navigations.push({ route, params });
export async function api(path, options = {}) {
  const state = fixture();
  state.calls.push({ path, method: options.method || 'GET', body: options.body });
  if (path === '/api/me') {
    if (options.method === 'PATCH') Object.assign(state.profile, options.body);
    return state.profile;
  }
  if (path === '/api/config') return { supportPrompts: { enabled: false } };
  if (path.startsWith('/api/prompts')) return { prompts: [] };
  if (path.startsWith('/api/lessons')) {
    const english = state.profile.targetLanguage === 'en';
    const exercise = { id: 'a0-greetings-core-recall', type: 'short_text', responseType: 'short_text', scaffoldStage: 'recall', initiallyHideModel: true,
      publicTargetText: english ? 'Hello.' : 'Hola.', nativeTranslation: english ? 'Hola.' : 'Hello.' };
    if (path.includes('action=start')) return { attemptId: 'fixture-lesson-attempt', exercises: [exercise], exerciseProgress: [] };
    return { lesson: { id: 'a0-greetings-core', title: english ? 'Hello and goodbye' : 'Hola y adiós',
      description: state.profile.nativeLanguage === 'es' ? 'Puedo saludar y despedirme con ayuda.' : 'I can say hello and goodbye with help.',
      exercises: [exercise] } };
  }
  if (path.startsWith('/api/conversations')) {
    const params = new URL(path, location.origin).searchParams;
    if (params.get('action') === 'messages') {
      const cid = params.get('cid');
      const result = { conversation: { id: cid, language: 'en', nativeLanguage: state.profile.nativeLanguage, level: 'A2' },
        messages: [{ id: `${cid}:user`, turnId: cid, role: 'user', content: 'I goed home yesterday.' },
          { id: `${cid}:assistant`, turnId: cid, role: 'assistant', content: `You went home yesterday. ${cid} What did you do next?`, completionStatus: 'complete' }] };
      if (state.longHistory) result.messages = Array.from({ length: 20 }, (_, index) => result.messages.map((message) => ({ ...message, id: `${message.id}:${index}` }))).flat();
      if (state.historyDeferred) return new Promise((resolve) => { state.historyPending[cid] = () => resolve(result); });
      return result;
    }
    const query = params.get('query');
    if (state.listDeferred) return new Promise((resolve) => { state.listPending[query] = () => resolve({ items: [{ id: query, title: query, updatedAt: Date.now() }] }); });
    return { items: ['A', 'B'].map((id) => ({ id, title: `Conversation ${id}`, updatedAt: Date.now() })) };
  }
  if (path === '/api/explain') {
    if (state.explainFailure) throw Error('Fixture explanation unavailable');
    const result = { lemma: options.body.word, translation: `Meaning: ${options.body.word}`, examples: ['An example sentence.'] };
    if (state.explainDeferred) return new Promise((resolve) => { state.resolveExplanation = () => resolve(result); });
    return result;
  }
  if (path === '/api/message-help') {
    const { action, text, nativeLanguage, language } = options.body;
    const result = action === 'translate' ? { action, translation: `Translated: ${text}`, language: nativeLanguage }
      : action === 'explain' ? { action, explanation: `Explanation: ${text}`, example: 'I went home.', language: nativeLanguage, exampleLanguage: language }
        : { action, status: 'correction', correction: { before: 'I goed', after: 'I went', note: 'Irregular past.', language: nativeLanguage } };
    if (state.helpDeferred) return new Promise((resolve) => { state.resolveHelp = () => resolve(result); });
    return result;
  }
  if (path === '/api/practice-runs') return { run: { practiceRunId: 'fixture-run', status: 'started' } };
  throw Error(`Unmocked fixture request: ${path}`);
}
export async function apiStream(path, body, { signal } = {}) {
  const state = fixture(); state.calls.push({ path, method: 'POST', body });
  const encoder = new TextEncoder();
  const events = [
    { event: 'meta', conversationId: 'fixture-thread', turnId: body.turnId, engine: 'fast' },
    ...['You ', 'went ', 'home. ', 'What ', 'happened ', 'next?'].map((delta) => ({ delta })),
    { event: 'generation_complete', turnId: body.turnId, content: 'You went home. What happened next?' },
    { event: 'turn_persisted', status: 'persisted' },
  ];
  const stream = new ReadableStream({
    start(controller) {
      let index = 0;
      const timer = setInterval(() => {
        if (signal?.aborted) { clearInterval(timer); controller.error(new DOMException('Aborted', 'AbortError')); return; }
        if (index === events.length) { clearInterval(timer); controller.close(); return; }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(events[index++])}\n\n`));
      }, state.streamDelay || 25);
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
}
export async function apiBinary() { throw Error('Fixture audio is deliberately unavailable'); }
