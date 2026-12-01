export * from './voice-runtime.js';
import { api as voiceApi } from './voice-runtime.js';

export async function api(path, options = {}) {
  if (!path.startsWith('/api/conversations')) return voiceApi(path, options);
  const state = window.__voiceFixture;
  state.calls.push({ path, method: options.method || 'GET', body: options.body,
    voiceMounted: !!document.querySelector('.voice2-shell') });
  const params = new URL(path, location.origin).searchParams;
  if (params.get('action') !== 'messages') {
    return { items: ['A', 'B'].map(id => ({ id, title: `Conversation ${id}`, updatedAt: Date.now() })) };
  }
  const cid = params.get('cid');
  return { cid, conversation: { id: cid, language: 'en', nativeLanguage: 'de', level: 'A0' },
    messages: [{ id: `${cid}:user`, role: 'user', content: `I live in ${cid === 'B' ? 'Leeds' : 'Bristol'}.`, source: 'chat' },
      { id: `${cid}:assistant`, role: 'assistant', content: `You live in ${cid === 'B' ? 'Leeds' : 'Bristol'}.`, source: 'voice',
        heardContent: `You live in ${cid === 'B' ? 'Leeds' : 'Bristol'}.`, generatedContent: 'UNHEARD GENERATED CONTINUATION',
        playbackConfirmed: true, playbackState: 'completed', completionStatus: 'complete' }] };
}
