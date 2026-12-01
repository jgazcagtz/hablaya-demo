// The lesson view, public catalog normalization, i18n, form elements and focus
// run unchanged. Only provider boundaries and audio playback are substituted.
const fixture = () => window.__lessonFixture;
export const loadLearnerProfilePrefs = async () => ({ targetLanguage: 'en', nativeLanguage: 'es', level: 'A0' });
export const navigate = (route, params) => fixture().navigations.push({ route, params });
export const showToast = (message, kind) => fixture().toasts.push({ message, kind });
export async function api(path, options = {}) {
  const state = fixture();
  state.calls.push({ path, body: options.body });
  if (path.startsWith('/api/course-catalog?action=')) return {};
  if (path.startsWith('/api/course-catalog?')) return {
    pack: { language: 'en', nativeLanguage: 'es', level: 'A0', contentVersion: 'fixture-v1', chapters: [{
      id: 'chapter-one', topicId: 'chapter-one', title: 'Everyday introductions',
      canDo: ['Introduce yourself.'], lessons: ['lesson-one', 'lesson-two'].map((id, index) => ({
        id, contentId: id, title: `Introduction ${index + 1}`, kind: 'discover', state: 'available',
        explanation: 'Use a greeting and share your name.',
      })),
    }] },
  };
  if (path === '/api/lessons?action=start') {
    const exercise = { id: 'exercise-one', prompt: 'Introduce yourself in a full sentence.', responseType: state.mode === 'long' ? 'writing' : 'text', hintSteps: ['Start with I am.', 'Add your name.'], audioAvailable: true };
    if (state.mode === 'choice') exercise.options = ['Hello', 'Goodbye'];
    if (state.mode === 'pairs') { exercise.pairs = [{ id: 'a', left: 'Hello' }, { id: 'b', left: 'Bye' }]; exercise.pairOptions = ['Hola', 'Adiós']; }
    if (state.mode === 'order') exercise.orderItems = ['I', 'am', 'Ana'];
    return { attemptId: `attempt-${++state.starts}`, exercises: [exercise, { id: 'exercise-two', prompt: 'Say where you live.', responseType: 'writing' }], exerciseProgress: [] };
  }
  if (path === '/api/lessons?action=grade') {
    const answer = state.gradeQueue.shift() || { complete: true, correctness: true };
    const result = () => {
      if (answer.error) throw Error('Temporary provider failure');
      return {
        correctness: answer.correctness, masteryEligible: answer.correctness,
        exerciseProgress: { complete: answer.complete, masteryEligible: answer.correctness, attemptCount: answer.attemptCount || 1 },
        retry: { remaining: answer.complete ? 0 : 1 },
        learnerLocaleSafe: true, feedback: { summary: `Feedback for ${options.body.exerciseId}: ${options.body.answer}` },
      };
    };
    if (state.gradeDeferred) return new Promise((resolve, reject) => state.gradePending.push(() => { try { resolve(result()); } catch (error) { reject(error); } }));
    return result();
  }
  if (path === '/api/lessons?action=complete') return { masteryEligible: true, needsRepair: false };
  if (path.startsWith('/api/next-action?')) return { primary: { cta: { href: '#talk?mode=text', label: 'Use this in conversation' } } };
  throw Error(`Unmocked lesson request: ${path}`);
}
export async function apiBinary(path, body) {
  fixture().calls.push({ path, body });
  if (fixture().audioFailure) throw Error('Audio temporarily unavailable');
  return new Response('fixture-audio', { status: 200 });
}
export async function playAudioStream(response, callbacks) {
  fixture().audio = callbacks;
  return { stop() {} };
}
