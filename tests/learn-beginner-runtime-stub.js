const fixture = () => window.__learnFixture;
export const trackEvent = () => {};
export const maybeShowSupportPrompt = () => {};
export const loadLearnerProfilePrefs = async () => ({ targetLanguage: fixture().target, nativeLanguage: fixture().native, level: 'A0' });
export const navigate = (route, params) => fixture().navigations.push({ route, params });
export async function api(path) {
  fixture().calls.push(path);
  const state = fixture();
  if (state.route === 'plan') {
    const lesson = { id: 'a0-greetings-core', title: state.native === 'es' ? 'Saluda' : 'Say hello', description: state.native === 'es' ? 'Puedo decir hola.' : 'I can say hello.', estimatedMinutes: 3, type: 'conversation' };
    if (path === '/api/plan') return { plan: { targetLanguage: state.target, nativeLanguage: state.native, level: 'A0', units: [{ title: 'Hello', lessons: [lesson] }] } };
    if (path === '/api/lessons') return { progress: {}, completionPct: 0 };
    return { action: { kind: 'course-lesson', title: lesson.title, sub: lesson.description, estimatedMinutes: 3,
      primary: { labelKey: 'learn.beginnerStart', href: `#talk?mode=text&lang=${state.target}&nativeLanguage=${state.native}&level=A0&lessonId=${lesson.id}` } } };
  }
  return { aiAuthoredBeta: true, pack: {
    language: state.target, nativeLanguage: state.native, level: 'A0', contentVersion: 'fixture-v1',
    review: { status: 'ai_beta' },
    chapters: [{ id: 'hello', topicId: 'hello', title: state.native === 'es' ? 'Primeras palabras' : 'First words',
      canDo: [state.native === 'es' ? 'Puedo decir hola.' : 'I can say hello.'],
      lessons: [{ id: 'hello-discover', contentId: 'hello-discover', kind: 'discover',
        title: state.native === 'es' ? 'Saluda' : 'Say hello', estimatedMinutes: 3,
        description: state.native === 'es' ? 'Escucha y elige un saludo.' : 'Listen and choose a greeting.',
        state: 'available' }],
    }],
  } };
}
