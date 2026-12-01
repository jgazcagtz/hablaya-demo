const fixture = () => window.__placementVoiceFixture;
export const trackEvent = (event, detail) => fixture().events.push({ event, detail });
export async function apiBinary(path, body, options = {}) {
  fixture().calls.push({ path, body, signal: options.signal });
  return new Response(new Blob(['fixture-audio'], { type: 'audio/mpeg' }));
}
export async function playAudioStream(_response, options = {}) {
  fixture().playbacks += 1;
  let stopped = false;
  const stop = () => { if (!stopped) { stopped = true; fixture().playbackStops += 1; } };
  options.signal?.addEventListener('abort', stop, { once: true });
  return { stop };
}
export const regeneratePlacementPlan = async () => ({});
export function openDonationModal(reason) {
  fixture().donationReason = reason;
  document.querySelector('[data-fixture-donation]').textContent = `Donation action: ${reason}`;
}
const prompt = index => ({ idx: index, text: ['Tell me your name and one thing you like.', 'Describe what you did yesterday.', 'Explain a small problem and how you solved it.', 'Compare two ways of learning and explain your preference.'][index],
  help: fixture().language === 'ar' ? 'أجب بصوتك باللغة التي تتعلمها. يمكنك إعطاء إجابة قصيرة.' : 'Responde en el idioma que aprendes. Una respuesta corta está bien.' });
export async function api(path, options = {}) {
  const f = fixture();
  f.calls.push({ path, body: options.body, signal: options.signal });
  if (path === '/api/placement/start') {
    f.starts += 1;
    if (f.blockRetake && f.starts > 1) throw Object.assign(new Error('placement_retake_unlock_required'), { status: 403, body: { error: 'placement_retake_unlock_required' } });
    f.index = 0;
    return { mode: 'voice_v2', sessionId: 'fixture-session-1', total: 4, prompt: prompt(0) };
  }
  if (path === '/api/placement/speaking/start') return { mode: 'voice_v2', total: 4, prompt: prompt(f.index), done: f.index >= 4 };
  if (path === '/api/placement/speaking/answer') {
    const response = () => { f.index += 1; return { mode: 'voice_v2', total: 4, done: f.index >= 4, prompt: f.index < 4 ? prompt(f.index) : null }; };
    if (!f.deferUpload) return response();
    return new Promise((resolve, reject) => {
      f.resolveUpload = () => resolve(response());
      options.signal?.addEventListener('abort', () => { f.uploadAborts += 1; reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
    });
  }
  if (path === '/api/placement/complete') return { mode: 'voice_v2', cefrLevel: 'A2', speakingBand: 'A2', receptiveBand: null, productiveBand: null, skillScores: {}, isProvisional: true, planStale: true };
  throw new Error(`Unexpected placement fixture request: ${path}`);
}
