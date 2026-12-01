// Talk — unified conversation surface. The 2026 IA folds chat (text) and
// voice2 (real-time voice) into a single route with a mode toggle.
//
// Phase 3.4 keeps the underlying chat.js / voice2.js views intact (their
// internals haven't changed) and renders a single segmented mode toggle
// above whichever view is active. Users switch modes with one tap; the
// toggle rewrites the URL so deep-links + the back button keep working.
//
// A future iteration can collapse the two view files into one true unified
// shell. Until then, the toggle gives users the unified experience without
// the refactor risk.

import { loadAssetManifest } from '../lib/assetManifest.js';
import { t } from '/i18n/index.js';
import { trackEvent } from '../lib/analytics.js';
import { isRtl, rovingIndexForKey } from '../lib/direction.js';
import { api } from '../api.js';
import { currentUser } from '../auth.js';
import { conversationStore } from '../state/conversation.js';
import { rebindPublicPracticeMode, restorePublicPractice } from '../lib/publicPracticeLaunch.js';
import { getPublicPracticeIntent } from '../../lib/public-practice-registry.js';
import { restoreConversation } from '../lib/restoreConversation.js';
import { preferredTalkMode, rememberTalkMode } from '../lib/talkMode.js';

let _active = null;
let _activeMode = null;
let _restoreModeFocus = '';
const _modeCssLinks = new Map();
let _mountGeneration = 0;

const FALLBACK = {
  'talk.modeVoice': 'Voice',
  'talk.modeText': 'Type',
  'talk.modeVoiceAria': 'Switch to voice mode',
  'talk.modeTextAria': 'Switch to text mode',
  'talk.coachmarkBody': 'Speak live with your tutor — hands-free conversation with captions. Prefer typing? Switch to Type anytime.',
  'talk.coachmarkDismiss': 'Got it',
};
const tr = (k) => t(k) || FALLBACK[k] || k;

// One-time first-visit hint above the mode toggle so the two flagship entry
// points (live voice / text chat) are explained exactly once per learner.
function maybeShowTalkCoachMark(root, uid, mode) {
  if (!root?.isConnected || !uid) return;
  const key = `habla:talk-coachmark:v1:${uid}`;
  try { if (localStorage.getItem(key)) return; } catch { return; }
  const toggle = root.querySelector('[data-slot="toggle"]');
  if (!toggle) return;
  const note = document.createElement('div');
  note.className = 'talk-coachmark';
  note.innerHTML = `
    <i class="fa-solid fa-lightbulb" aria-hidden="true"></i>
    <span>${tr('talk.coachmarkBody')}</span>
    <button type="button" class="talk-coachmark-dismiss" data-act="talk-coachmark-dismiss">${tr('talk.coachmarkDismiss')}</button>`;
  toggle.parentNode.insertBefore(note, toggle);
  note.querySelector('[data-act="talk-coachmark-dismiss"]').addEventListener('click', () => {
    try { localStorage.setItem(key, '1'); } catch {}
    trackEvent('talk_coachmark_dismiss');
    note.remove();
  }, { once: true });
  trackEvent('talk_coachmark_shown', { mode });
}

function pickMode(params) {
  return preferredTalkMode(params, currentUser()?.uid);
}

async function loadModeModule(mode) {
  return mode === 'voice' ? import('./voice2.js') : import('./chat.js');
}

function appMain() {
  return document.querySelector('.app-main');
}

function usesProductionSplitCss() {
  return Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some((link) => {
    try { return /\/assets\/app-[^/]+\.css$/.test(new URL(link.href, location.href).pathname); }
    catch { return false; }
  });
}

function modeCssError(code, message, cause = null) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

async function talkModeManifest() {
  try { return await loadAssetManifest(); }
  catch (error) { throw modeCssError('mode_css_manifest_failed', 'Could not load the asset manifest', error); }
}

async function prefetchModeStyles(mode) {
  if (!usesProductionSplitCss()) return;
  const manifest = await talkModeManifest();
  const href = manifest?.modeCss?.talk?.[mode];
  if (!href || document.querySelector(`link[data-talk-style-prefetch="${mode}"]`)) return;
  // Fetch into the browser cache without activating another mode's cascade.
  // The normal mount still owns stylesheet readiness, errors and generation.
  const link = document.createElement('link');
  link.rel = 'preload';
  link.as = 'style';
  link.href = href;
  link.dataset.talkStylePrefetch = mode;
  link.addEventListener('error', () => link.remove(), { once: true });
  document.head.appendChild(link);
}

export async function prefetch(params = {}) {
  const mode = pickMode(params);
  const [module] = await Promise.all([
    loadModeModule(mode),
    prefetchModeStyles(mode).catch(() => {}),
  ]);
  return module;
}

function isCurrentMount(generation) {
  return generation === _mountGeneration;
}

async function ensureTalkModeCss(mode, generation) {
  if (!isCurrentMount(generation)) return false;
  appMain()?.setAttribute('data-talk-mode', mode);
  if (!usesProductionSplitCss()) return isCurrentMount(generation);

  const manifest = await talkModeManifest();
  if (!isCurrentMount(generation)) return false;
  const href = manifest?.modeCss?.talk?.[mode];
  if (!href) throw modeCssError('mode_css_missing', `No stylesheet is registered for Talk ${mode} mode`);

  let record = _modeCssLinks.get(href);
  if (!record) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.modeCss = `talk:${mode}`;
    const ready = new Promise((resolve, reject) => {
      link.addEventListener('load', resolve, { once: true });
      link.addEventListener('error', () => {
        link.remove();
        _modeCssLinks.delete(href);
        reject(modeCssError('mode_css_load_failed', `Could not load Talk ${mode} styles`));
      }, { once: true });
    });
    record = { link, ready, mode };
    _modeCssLinks.set(href, record);
    document.head.appendChild(link);
  } else {
    record.link.disabled = false;
  }

  await record.ready;
  if (!isCurrentMount(generation)) return false;
  for (const candidate of _modeCssLinks.values()) {
    candidate.link.disabled = candidate !== record;
  }
  return true;
}

function disableTalkModeCss() {
  for (const record of _modeCssLinks.values()) record.link.disabled = true;
}

function delegateParamsFor(mode, params) {
  const next = { ...(params || {}) };
  if (mode === 'text') {
    const chatMode = next.chatMode;
    delete next.chatMode;
    delete next.mode;
    if (chatMode) next.mode = chatMode;
  }
  return next;
}

function renderToggle(host, currentMode) {
  host.className = 'talk-mode-toggle';
  host.setAttribute('role', 'tablist');
  host.setAttribute('aria-label', t('talk.modeLabel') || 'Conversation mode');
  host.innerHTML = `
    <button type="button" id="talk-mode-voice"
            class="talk-mode-btn ui-ripple ui-haptic-press ${currentMode === 'voice' ? 'is-active' : ''}"
            data-mode="voice" role="tab" aria-selected="${currentMode === 'voice'}"
            tabindex="${currentMode === 'voice' ? '0' : '-1'}"
            aria-controls="talk-mode-panel"
            aria-label="${tr('talk.modeVoiceAria')}">
      <i class="fa-solid fa-microphone" aria-hidden="true"></i>
      <span>${tr('talk.modeVoice')}</span>
    </button>
    <button type="button" id="talk-mode-text"
            class="talk-mode-btn ui-ripple ui-haptic-press ${currentMode === 'text' ? 'is-active' : ''}"
            data-mode="text" role="tab" aria-selected="${currentMode === 'text'}"
            tabindex="${currentMode === 'text' ? '0' : '-1'}"
            aria-controls="talk-mode-panel"
            aria-label="${tr('talk.modeTextAria')}">
      <i class="fa-solid fa-keyboard" aria-hidden="true"></i>
      <span>${tr('talk.modeText')}</span>
    </button>
  `;
}

function navigateToMode(mode) {
  if (mode === _activeMode) return;
  _restoreModeFocus = mode;
  trackEvent('talk_mode_switch', { mode });
  const cur = new URLSearchParams((location.hash.split('?')[1] || ''));
  const shared = conversationStore.get();
  if (shared.conversationId) cur.set('cid', shared.conversationId);
  else cur.delete('cid');
  for (const [key, value] of [['lang', shared.language], ['nativeLanguage', shared.nativeLanguage], ['level', shared.level], ['promptId', shared.activePrompt?.id]]) {
    if (value) cur.set(key, value);
    else cur.delete(key);
  }
  cur.set('mode', mode);
  location.hash = `#talk?${cur.toString()}`;
}

function bindToggle(host) {
  host.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mode]');
    if (!btn) return;
    navigateToMode(btn.dataset.mode);
  });

  host.addEventListener('keydown', (e) => {
    const btn = e.target.closest('[role="tab"][data-mode]');
    if (!btn) return;
    const tabs = Array.from(host.querySelectorAll('[role="tab"][data-mode]'));
    const idx = tabs.indexOf(btn);
    if (idx < 0) return;

    const nextIndex = rovingIndexForKey({
      key: e.key,
      currentIndex: idx,
      itemCount: tabs.length,
      rtl: isRtl(host),
      vertical: false,
    });
    const next = nextIndex == null ? null : tabs[nextIndex];
    if (next) {
      e.preventDefault();
      next.focus();
      navigateToMode(next.dataset.mode);
      return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      navigateToMode(btn.dataset.mode);
    }
  });
}

export async function mount(root, params = {}) {
  const generation = ++_mountGeneration;
  const modeOwner = currentUser()?.uid;
  const mode = pickMode(params);

  // Tear down the delegated view before replacing its host. This matters for
  // same-route query changes too (#talk?mode=text&cid=...), not only voice/text
  // swaps, because the router intentionally keeps the wrapper route mounted.
  if (_active && typeof _active.unmount === 'function') {
    try { _active.unmount(); } catch {}
  }
  _active = null;
  _activeMode = null;

  // Toggle + delegate-host scaffolding. We pass a NEW sub-element to the
  // delegate so its `root.innerHTML = …` doesn't blow away our toggle.
  root.innerHTML = `
    <div class="talk-shell tw:mx-auto tw:w-full tw:max-w-7xl tw:min-w-0">
      <h1 class="sr-only">${t('talk.title') || t('nav.talk') || 'Talk'}</h1>
      <div class="talk-mode-toggle" data-slot="toggle"></div>
      <div id="talk-mode-panel" class="talk-host" data-slot="host" role="tabpanel"
           aria-labelledby="talk-mode-${mode}">
        <div class="talk-loading glass" role="status" aria-live="polite">
          <i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i>
          <span>${t('common.loading') || 'Loading...'}</span>
        </div>
      </div>
    </div>`;

  const toggleHost = root.querySelector('[data-slot="toggle"]');
  const delegateHost = root.querySelector('[data-slot="host"]');
  renderToggle(toggleHost, mode);
  bindToggle(toggleHost);

  // Import code and styles together, before any optional practice restoration.
  let cssReady;
  let nextMod;
  try {
    [cssReady, nextMod] = await Promise.all([ensureTalkModeCss(mode, generation), loadModeModule(mode)]);
  } catch (error) {
    if (!isCurrentMount(generation)) return;
    throw error;
  }
  if (!cssReady || !isCurrentMount(generation)) return;

  let restoredPractice;
  try {
    restoredPractice = await restorePublicPractice(params, { api, currentUid: () => currentUser()?.uid,
      getState: conversationStore.get, updateState: conversationStore.set,
      isCurrent: () => isCurrentMount(generation) });
  } catch (error) {
    if (!isCurrentMount(generation)) return;
    throw error;
  }
  if (!isCurrentMount(generation)) return;
  let restoredConversation = null;
  if (mode === 'voice' && params.cid && !getPublicPracticeIntent(String(params.promptId || '').replace(/^public-/, ''))) {
    try {
      restoredConversation = await restoreConversation(params, {
        api, currentUid: () => currentUser()?.uid,
        getState: conversationStore.get, updateState: conversationStore.set,
        isCurrent: () => isCurrentMount(generation),
      });
    } catch (error) {
      if (!isCurrentMount(generation)) return;
      throw error;
    }
  }
  if (!isCurrentMount(generation)) return;
  const sharedBeforeMode = conversationStore.get();
  const sameConversation = !params.cid || params.cid === sharedBeforeMode?.conversationId;
  const samePrompt = !params.promptId || params.promptId === sharedBeforeMode?.activePrompt?.id;
  let reboundPrompt = null;
  try {
    if (sameConversation && samePrompt) reboundPrompt = await rebindPublicPracticeMode(mode, {
      api, currentUid: () => currentUser()?.uid,
      getState: conversationStore.get, updateState: conversationStore.set,
      isCurrent: () => isCurrentMount(generation),
    });
  } catch (error) {
    if (!isCurrentMount(generation)) return;
    throw error;
  }
  if (!isCurrentMount(generation)) return;
  const activePrompt = conversationStore.get()?.activePrompt;
  const publicIntent = sameConversation && samePrompt ? getPublicPracticeIntent(activePrompt?.originPracticeId) : null;
  if (publicIntent) {
    const isPronunciation = publicIntent.scenarioId === 'pronunciation-retry';
    const rehearsal = isPronunciation && publicIntent.defaultMode === 'voice' && mode === 'text';
    const kind = !isPronunciation ? 'roleplay' : rehearsal ? 'grammar' : 'pronunciation';
    const learnerTitle = t(`chat.promptCards.${kind}.title`);
    const learnerHint = t(`chat.promptCards.${kind}.hint`, {
      target: (conversationStore.get()?.language || '').toUpperCase(),
      native: (conversationStore.get()?.nativeLanguage || '').toUpperCase(),
    });
    conversationStore.set({ activePrompt: { ...activePrompt,
      title: learnerTitle, topic: learnerTitle, promptText: learnerHint, nativeHint: learnerHint } });
    if (rehearsal) {
      const note = document.createElement('p'); note.className = 'muted'; note.setAttribute('role', 'status');
      note.textContent = t('cafe.writingReady');
      delegateHost.before(note);
    }
  }

  // Publish the delegate before awaiting its mount so a newer Talk mount (or
  // a route unmount) can abort partially initialized Chat/Voice resources.
  // The generation checks prevent the older promise from reclaiming module
  // ownership after that teardown.
  _activeMode = mode;
  _active = nextMod;
  delegateHost.innerHTML = '';
  let mounted;
  try {
    const delegatedParams = delegateParamsFor(mode, params);
    if (restoredConversation) {
      const trusted = restoredConversation.context;
      delegatedParams.lang = trusted.language;
      delegatedParams.nativeLanguage = trusted.nativeLanguage;
      delegatedParams.level = trusted.level;
      if (trusted.activePrompt?.id) delegatedParams.promptId = trusted.activePrompt.id;
    }
    if (reboundPrompt) delegatedParams.promptId = reboundPrompt.id;
    if (reboundPrompt && mode === 'text' && params.cid) delegatedParams.publicPracticeRebind = reboundPrompt.practiceRunId;
    if (publicIntent) {
      const trusted = conversationStore.get();
      delegatedParams.lang = trusted.language;
      delegatedParams.nativeLanguage = trusted.nativeLanguage;
      delegatedParams.level = trusted.level;
      if (restoredPractice && mode === 'text' && params.cid) delegatedParams.publicPracticeRebind = trusted.activePrompt.practiceRunId;
      if (restoredPractice?.conversation) delegatedParams.publicPracticeConversation = restoredPractice.conversation;
    }
    mounted = await nextMod.mount(delegateHost, delegatedParams);
  } catch (error) {
    if (!isCurrentMount(generation)) return;
    throw error;
  }
  if (!isCurrentMount(generation)) return;
  if (modeOwner && modeOwner === currentUser()?.uid) rememberTalkMode(mode, modeOwner);
  maybeShowTalkCoachMark(root, modeOwner, mode);
  if (_restoreModeFocus === mode && root.isConnected) {
    _restoreModeFocus = '';
    requestAnimationFrame(() => {
      root.querySelector(`[role="tab"][data-mode="${mode}"]`)?.focus({ preventScroll: true });
    });
  }
  return mounted;
}

export function unmount() {
  _mountGeneration += 1;
  if (_active && typeof _active.unmount === 'function') {
    try { _active.unmount(); } catch {}
  }
  _active = null;
  _activeMode = null;
  appMain()?.removeAttribute('data-talk-mode');
  disableTalkModeCss();
}
