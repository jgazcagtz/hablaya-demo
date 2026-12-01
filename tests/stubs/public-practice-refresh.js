import { conversationStore } from '/app/state/conversation.js';

export const currentUser = () => ({ uid: window.__refreshFixture.uid });
export const trackEvent = () => {};
export const t = key => ({ 'chat.promptCards.roleplay.title': 'Role play',
  'chat.promptCards.roleplay.hint': 'Practise a real situation' }[key] || key);
export async function api(path, request) {
  window.__refreshFixture.calls.push({ path, method: request.method });
  if (request.method !== 'GET' || !path.startsWith('/api/practice-runs?')) throw new Error('unexpected_request');
  return { requestedPracticeRunId: 'practice-existing-text', restoredFromActiveMode: false,
    context: { language: 'en', nativeLanguage: 'es', level: 'A0' },
    run: { practiceRunId: 'practice-existing-text', originPracticeId: 'en-hotel-b1-v1',
      language: 'en', surface: 'text', status: 'active', turnCount: 1 } };
}
export async function mount(host, params) {
  const state = conversationStore.get();
  window.__refreshFixture.mounted.push({ params, activePrompt: state.activePrompt });
  host.textContent = `${state.activePrompt.id} ${state.activePrompt.practiceRunId} ${state.level}`;
  host.dataset.restoredPractice = state.activePrompt.practiceRunId;
}
export function unmount() {}
