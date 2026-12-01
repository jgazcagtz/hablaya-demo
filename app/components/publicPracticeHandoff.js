import { api } from '../api.js';
import { currentUser } from '../auth.js';
import { t, getLang } from '/i18n/index.js';
import { navigate } from '../router.js';
import { conversationStore } from '../state/conversation.js';
import { bindPublicPracticeOwner, clearPublicPracticeIntent } from '../lib/publicPracticeIntent.js';
import { launchPublicPractice } from '../lib/publicPracticeLaunch.js';

// This offer uses existing localized interface copy; new editorial translations
// remain behind their separate human-review gate.
export async function mountPublicPracticeHandoff(host, { signal } = {}) {
  const uid = currentUser()?.uid;
  const pending = bindPublicPracticeOwner(uid);
  if (!uid || !pending || pending.runId || !host?.isConnected || signal?.aborted) return;
  host.querySelector('[data-public-practice-handoff]')?.remove();
  const card = document.createElement('section');
  card.className = 'onboarding-card glass';
  card.dataset.publicPracticeHandoff = pending.id;
  const title = document.createElement('h2');
  title.textContent = t('home.next.altPractice') || 'Practice scenario';
  const description = document.createElement('p');
  const isPronunciation = pending.definition.scenarioId === 'pronunciation-retry';
  description.textContent = `${pending.targetLanguage.toUpperCase()} · ${getLang() === 'en' ? pending.definition.scenario : (t(isPronunciation ? 'chat.promptCards.pronunciation.title' : 'chat.promptCards.roleplay.title') || t('nav.practice'))}`;
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  // Do not reuse onboarding-nav: the wizard hides that navigation after its
  // roadmap mounts, which would accidentally hide this exercise's buttons.
  const actions = document.createElement('div'); actions.className = 'onboarding-level-actions';
  card.append(title, description, status, actions); host.prepend(card);
  const button = (label, onClick) => {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'btn'; el.textContent = label;
    el.addEventListener('click', onClick, signal ? { signal } : {}); actions.append(el); return el;
  };
  let profile;
  const showChoices = async () => {
    status.textContent = t('common.loading'); actions.replaceChildren();
    try {
      profile = await api('/api/me', { method: 'GET' });
      if (currentUser()?.uid !== uid || !card.isConnected || signal?.aborted) return;
      const target = profile.activeTrack?.targetLanguage || profile.activeTargetLanguage || profile.targetLanguage;
      status.textContent = '';
      if (target !== pending.targetLanguage) {
        status.textContent = `${t('onboarding.stepTarget')} ${target?.toUpperCase() || '—'} · ${t('free.body')}`;
      } else {
        if (isPronunciation && pending.definition.defaultMode === 'voice') status.textContent = t('cafe.writingReady');
        const start = async mode => {
          actions.querySelectorAll('button').forEach(el => { el.disabled = true; });
          status.textContent = t('common.loading');
          try {
            const result = await launchPublicPractice({ id: pending.id, mode, uid, profile }, {
              api, currentUid: () => currentUser()?.uid,
              isCurrent: () => !signal?.aborted && card.isConnected,
            });
            if (result.closed) { navigate('today'); return; }
            // Explicit exercise selection starts a clean conversation context;
            // the old conversation remains saved in history.
            conversationStore.reset();
            const promptKind = isPronunciation && mode === 'text' && pending.definition.defaultMode === 'voice' ? 'grammar'
              : isPronunciation ? 'pronunciation' : 'roleplay';
            const learnerTitle = t(`chat.promptCards.${promptKind}.title`);
            const learnerHint = t(`chat.promptCards.${promptKind}.hint`, { target: target.toUpperCase(), native: result.nativeLanguage.toUpperCase() });
            conversationStore.set({ language: result.language, nativeLanguage: result.nativeLanguage,
              level: result.run.level, activePrompt: { ...result.prompt,
                title: learnerTitle, topic: learnerTitle, promptText: learnerHint, nativeHint: learnerHint } });
            navigate('talk', { mode, promptId: result.run.promptId });
          } catch {
            if (currentUser()?.uid !== uid || signal?.aborted || !card.isConnected) return;
            status.textContent = t('common.errorBody');
            actions.querySelectorAll('button').forEach(el => { el.disabled = false; });
          }
        };
        button(t('home.next.speak'), () => start('voice'));
        button(t('home.next.type'), () => start('text'));
      }
      button(t('common.notNow'), () => { clearPublicPracticeIntent(); card.remove(); });
    } catch {
      if (!card.isConnected || signal?.aborted) return;
      status.textContent = t('common.errorBody'); button(t('common.retry'), showChoices);
      button(t('common.notNow'), () => { clearPublicPracticeIntent(); card.remove(); });
    }
  };
  await showChoices();
}
