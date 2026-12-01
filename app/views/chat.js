// Chat view — message list, composer, streaming SSE, history sidebar,
// tap-to-explain, inline grammar correction, quick-reply chips, lesson mode.
//
// 2026 overhaul: persona-aware topbar, icon-segmented mode tabs, welcome
// hero with quick-start chips, history sidebar with date grouping,
// floating composer with smart action chips.

import { apiStream, api, apiBinary } from '../api.js';
import { sseEvents } from '../lib/stream.js';
import { createBubble } from '../components/messageBubble.js';
import { createComposer } from '../components/composer.js';
import { createLangPicker, LANG_LIST } from '../components/langPicker.js';
import { createConversationList } from '../components/conversationList.js';
import { showToast } from '../components/toast.js';
import { showWordPopover, closeWordPopover } from '../components/wordPopover.js';
import { renderCorrection } from '../lib/grammarHighlight.js';
import { createQuickReplies } from '../components/quickReplies.js';
import { personaIcon, svgIcon } from '../components/svgIcon.js';
import { renderMarkdown } from '../lib/markdown.js';
import { skeletonHTML } from '../components/skeleton.js';
import { t, getLang } from '/i18n/index.js';
import { getStoredPersona, PERSONAS, setStoredPersona } from '../lib/personas.js';
import { pageEnter } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { nonCritical } from '../lib/errors.js';
import { uiState } from '../lib/uiState.js';
import { playAudioStream, playAudioStreamWithTimestamps } from '../lib/audio.js';
import { navigate } from '../router.js';
import { conversationStore } from '../state/conversation.js';
import { createChatOperations } from '../lib/chatOperations.js';
import { showMessageHelp, clearMessageHelp } from '../components/messageHelp.js';
import { maybeShowSupportPrompt, openSupportPage } from '../lib/supporter.js';
import {
  canUsePracticeTargetLanguage,
  loadLearnerProfilePrefs,
  lockedTargetLanguagesForProfile,
  pickPracticeTargetLanguage,
  switchLearnerTargetLanguage,
} from '../lib/profilePrefs.js';
import '../components/personaPortrait.js'; // registers <persona-portrait>
import { getLanguage, pickAllowed } from '/lib/languages.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS, friendlyCefrLevelLabel, normalizeLevel } from '/lib/levels.js';
import { normalizeChatText, normalizeSpeechText } from '/lib/text-normalize.js';
import { beginnerTeaching } from '/lib/beginner-teaching.js';
import {
  canonicalTutorMessage,
  createTutorOutputStreamParser,
  sanitizeTutorCorrection,
  sanitizeTutorSuggestions,
} from '/lib/tutor-output.js';
import { buildClipCoachPrompt, suggestClipPhrases, transcribeClip } from '../lib/clipCoach.js';
import { isRtl, rovingIndexForKey } from '../lib/direction.js';
import { bindOverlay, prepareUiPrimitives } from '../lib/uiPrimitives.js';
import {
  courseContextParamsV3,
  mergeCourseContextV3,
  parseCourseContextV3,
} from '../lib/courseContextV3.js';

const operations = createChatOperations();
let chatRoot = null;
let followingLatest = true;
let scrollFrame = 0;
let forceNextScroll = false;
function resetChatWork() {
  closeWordPopover({ restoreFocus: false });
  operations.reset();
  clearMessageHelp();
  state.abortController?.abort();
  state.audioHandle?.stop?.();
  state.abortController = null;
  state.audioHandle = null;
  state.practiceRunStartPromise = null;
  state.busy = false;
  state.lessonGrading = false;
  state.lessonCompleting = false;
  activeComposer?.setStatus?.(null);
  chatRoot?.querySelectorAll('.bubble-streaming').forEach((bubble) => bubble.remove());
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;
  forceNextScroll = false;
}
let successfulChatsThisSession = 0;
let convList = null;
let mountController = null;
let activeComposer = null;
let historyOverlay = null;
let settingsOverlay = null;
let historyMediaQuery = null;
let historyMediaCleanup = null;

const HISTORY_COMPACT_MEDIA = '(max-width: 1023px), (max-height: 640px)';

let state = {
  messages: [],
  language: 'en',
  nativeLanguage: getLang(),
  level: DEFAULT_LEVEL,
  mode: 'conversation',
  conversationId: null,
  busy: false,
  persona: getStoredPersona(),
  prompts: [],
  promptsLoadedFor: '',
  activePrompt: null,
  promptsOpen: false,
  promptsTrigger: null,
  promptsRoot: null,
  promptsInertNodes: [],
  practiceRunStartPromise: null,
  activeLesson: null,
  lessonAttempt: null,
  lessonCourseContext: null,
  lessonTurns: 0,
  lessonStartedAt: 0,
  lessonGrade: null,
  lessonLastGradedMessageIndex: -1,
  lessonPendingGrade: null,
  lessonGrading: false,
  lessonCompleting: false,
};

const MODES = [
  { id: 'conversation',  i18n: 'chat.modeConversation', icon: 'fa-comments',     fallback: 'Chat' },
  { id: 'grammar',       i18n: 'chat.modeGrammar',      icon: 'fa-spell-check',  fallback: 'Grammar' },
  { id: 'pronunciation', i18n: 'chat.modePronunciation',icon: 'fa-volume-high',  fallback: 'Pronunciation' },
  { id: 'roleplay',      i18n: 'chat.modeRoleplay',     icon: 'fa-masks-theater',fallback: 'Roleplay' },
];

const LEVELS = HABLAYA_LEVELS;

// Opaque engine aliases from the meta frame → human labels for the failover
// notice. Unmapped aliases fall back to the raw string; we never leak
// provider names.
const ENGINE_DISPLAY = { fast: 'Fast', accurate: 'Accurate', reasoning: 'Reasoning' };

function levelLabel(level = state.level) {
  return friendlyCefrLevelLabel(level);
}

function languagePickerLabels() {
  return {
    searchPlaceholder: t('langPicker.searchPlaceholder') || 'Search languages...',
    searchLabel: t('langPicker.searchLabel') || 'Search languages',
    noMatches: t('langPicker.noMatches') || 'No languages match "{query}".',
    voiceReady: t('langPicker.voiceReady') || 'Voice ready',
    toneBeta: t('langPicker.toneBeta') || 'Tone beta',
    structuredCourse: t('langPicker.structuredCourse') || t('learn.courseTab') || 'Structured course',
    coursePreview: t('langPicker.coursePreview') || t('learn.preview') || 'Course preview',
    aiPractice: t('langPicker.aiPractice') || t('nav.practice') || 'AI practice',
    chooseLanguage: t('chat.language') || 'Practice language',
    lockedUnlock: t('support.unlockLanguagesShort') || 'Unlock all',
  };
}

function isChatMode(mode) {
  return MODES.some((m) => m.id === mode);
}

function shellHTML() {
  return `
    <div class="chat-shell chat-shell-2026 chat-shell-2026b tw:mx-auto tw:w-full tw:max-w-7xl tw:min-w-0 tw:overflow-hidden" data-density="ultra-minimal">
      <div class="chat-history-host tw:min-w-0" data-slot="history" data-history-surface="sidebar"></div>
      <wa-drawer id="chat-history-drawer" class="chat-history-drawer" data-slot="history-drawer" data-ui-overlay="chat-history" data-overlay-state="closed" placement="start" light-dismiss label="${escAttr(t('chat.history.title') || 'Conversation history')}">
        <div class="chat-history-drawer-content" data-slot="history-drawer-content" data-history-surface="drawer"></div>
      </wa-drawer>
      <div class="chat-main tw:min-w-0">
        <header class="chat-topbar chat-topbar-2026 glass">
          <button type="button" class="icon-btn chat-history-toggle ui-ripple ui-haptic-press" data-act="toggle-history" aria-controls="chat-history-drawer" aria-haspopup="dialog" aria-expanded="false" aria-label="${t('chat.history.title') || 'History'}">
            <i class="fa-solid fa-bars"></i>
          </button>
          <button type="button" class="chat-persona-chip ui-ripple ui-haptic-press" data-act="chat-settings-open" data-slot="persona-chip" aria-controls="chat-settings-dialog" aria-haspopup="dialog" aria-expanded="false" aria-label="${t('chat.changeTutor') || 'Change tutor'}">
            <span class="chat-persona-avatar" data-slot="persona-avatar"></span>
            <span class="chat-persona-meta">
              <strong data-slot="persona-name">—</strong>
              <small data-slot="persona-scene">—</small>
            </span>
            <i class="fa-solid fa-chevron-down chat-persona-cue" aria-hidden="true"></i>
          </button>
          <div class="chat-topbar-spacer"></div>
          <button type="button" class="chip-btn chat-settings-btn ui-ripple ui-haptic-press" data-act="chat-settings-open" aria-controls="chat-settings-dialog" aria-haspopup="dialog" aria-expanded="false" aria-label="${t('voice2.changeSettings') || 'Settings'}">
            <i class="fa-solid fa-sliders" aria-hidden="true"></i>
          </button>
        </header>

        <div class="chat-mode-bar" data-slot="modes"></div>

      <section class="ui-card chat-lesson-banner glass" data-slot="lesson-banner" hidden></section>
      <section class="ui-card chat-prompt-strip glass" data-slot="prompt-strip" hidden></section>

        <ol class="message-stream" role="log" aria-live="polite" aria-relevant="additions" aria-label="${t('chat.title') || 'Conversation'}"></ol>

        <button type="button" class="chat-jump-latest btn btn-ghost" data-act="jump-latest" hidden>${escAttr(t('chat.jumpLatest') || 'Jump to latest')}</button>
        <div class="chat-composer-host"></div>
      </div>
      <div class="chat-prompts-backdrop" data-act="close-prompts" hidden></div>
      <aside id="chat-prompts-dialog" class="chat-prompts-sheet glass" data-slot="prompts-sheet" data-open="false" role="dialog" aria-modal="true" aria-hidden="true" aria-labelledby="chat-prompts-title" tabindex="-1" hidden>
        <header class="chat-prompts-head">
          <div>
            <span class="chat-prompt-kicker" data-slot="prompts-meta"></span>
            <h2 id="chat-prompts-title" data-slot="prompts-title">${escAttr(t('chat.prompts.title') || 'Prompts')}</h2>
          </div>
          <button type="button" class="icon-btn ui-ripple" data-act="close-prompts" aria-label="${escAttr(t('common.dismiss') || 'Close')}">
            ${svgIcon('close', { size: 18 })}
          </button>
        </header>
        <div class="chat-prompts-list" data-slot="prompts-list">
          <p class="muted">${escAttr(t('chat.prompts.empty') || 'Prompts are loading.')}</p>
        </div>
      </aside>
      <wa-dialog id="chat-settings-dialog" class="chat-settings-sheet glass" data-slot="chat-settings" data-ui-overlay="chat-settings" data-overlay-state="closed" light-dismiss label="${escAttr(t('voice2.changeSettings') || 'Settings')}">
        <div class="chat-settings-content">
          <label class="chat-settings-row">
            <span>${escAttr(t('chat.tutor') || 'Tutor')}</span>
            <select class="chat-setting-select" data-act="select-persona">${PERSONAS.map((persona) => '<option value="' + escAttr(persona.id) + '"' + (persona.id === state.persona?.id ? ' selected' : '') + '>' + escAttr(persona.name) + '</option>').join('')}</select>
          </label>
          <div class="chat-settings-row">
            <span>${t('chat.language') || 'Practice language'}</span>
            <div data-slot="lang"></div>
          </div>
          <label class="chat-settings-row">
            <span>${escAttr(t('chat.level') || 'Level')}</span>
            <select class="chat-setting-select chat-level-chip" data-act="select-level">${LEVELS.map((level) => '<option value="' + level + '"' + (level === state.level ? ' selected' : '') + '>' + escAttr(levelLabel(level)) + '</option>').join('')}</select>
          </label>
        </div>
      </wa-dialog>
    </div>`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

const escAttr = escapeHtml;

function renderPersonaChip(root) {
  const p = state.persona;
  if (!p) return;
  // Single source of truth for the persona avatar — same web component as
  // the message-bubble chip and the Voz cinema stage. Lifecycle (404
  // fallback to SVG, persona swap without flash) is handled internally.
  root.querySelectorAll('[data-slot="persona-avatar"], [data-slot="settings-persona-avatar"]').forEach((avatar) => {
    let portrait = avatar.querySelector('persona-portrait');
    if (!portrait) {
      avatar.innerHTML = '';
      portrait = document.createElement('persona-portrait');
      portrait.setAttribute('variant', 'chip');
      portrait.setAttribute('size', '36');
      avatar.appendChild(portrait);
    }
    portrait.setAttribute('persona-id', p.id);
    portrait.setPersona?.(p);
  });
  root.querySelectorAll('[data-slot="persona-name"], [data-slot="settings-persona-name"]').forEach((name) => {
    name.textContent = p.name || '—';
  });
  root.querySelectorAll('[data-slot="persona-scene"], [data-slot="settings-persona-scene"]').forEach((scene) => {
    scene.textContent = p.scene || '';
  });
  // Apply persona accent color to topbar.
  const topbar = root.querySelector('.chat-topbar-2026');
  if (topbar && p.color) topbar.style.setProperty('--persona-accent', p.color);
}

function renderModeBar(root) {
  const host = root.querySelector('[data-slot="modes"]');
  if (!host) return;
  const current = MODES.find((m) => m.id === state.mode) || MODES[0];
  const currentLabel = t(current.i18n) || current.fallback;
  host.innerHTML = `
    <button type="button" class="chat-mode-current ui-ripple ui-haptic-press" data-act="chat-mode-menu" aria-haspopup="menu" aria-expanded="false">
      <i class="fa-solid ${current.icon}" aria-hidden="true"></i>
      <span data-slot="mode-label">${escAttr(currentLabel)}</span>
      <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
    </button>
    <div class="chat-mode-menu glass" data-slot="mode-menu" role="menu" hidden>
      ${MODES.map((m) => {
        const label = t(m.i18n) || m.fallback;
        const active = state.mode === m.id;
        return `
          <button type="button" role="menuitemradio" aria-checked="${active}" tabindex="${active ? '0' : '-1'}" class="chat-mode-tab ui-ripple ${active ? 'active' : ''}" data-mode="${m.id}">
            <i class="fa-solid ${m.icon}" aria-hidden="true"></i>
            <span>${escAttr(label)}</span>
          </button>`;
      }).join('')}
    </div>`;
}

function closeChatModeMenu(root) {
  const menu = root.querySelector('[data-slot="mode-menu"]');
  const btn = root.querySelector('[data-act="chat-mode-menu"]');
  if (menu) menu.hidden = true;
  btn?.setAttribute('aria-expanded', 'false');
}

function toggleChatModeMenu(root) {
  const menu = root.querySelector('[data-slot="mode-menu"]');
  const btn = root.querySelector('[data-act="chat-mode-menu"]');
  if (!menu) return;
  const nextOpen = menu.hidden;
  menu.hidden = !nextOpen;
  btn?.setAttribute('aria-expanded', String(nextOpen));
}

function setChatSettingsOpen(root, open, trigger = null, { reason = 'programmatic', restoreFocus = true } = {}) {
  if (open && state.promptsOpen) setPromptsOpen(root, false);
  if (open) {
    historyOverlay?.close({ reason: 'settings-open', restoreFocus: false });
    settingsOverlay?.open(trigger);
  }
  else settingsOverlay?.close({ reason, restoreFocus });
}

function cleanupChatOverlays() {
  historyMediaCleanup?.();
  historyMediaCleanup = null;
  historyMediaQuery = null;
  historyOverlay?.cleanup();
  historyOverlay = null;
  settingsOverlay?.cleanup();
  settingsOverlay = null;
}

function bindChatOverlays(root, signal) {
  const shell = root.querySelector('.chat-shell-2026b');
  const drawer = root.querySelector('[data-slot="history-drawer"]');
  const dialog = root.querySelector('[data-slot="chat-settings"]');
  const desktopHost = root.querySelector('[data-slot="history"]');
  const drawerHost = root.querySelector('[data-slot="history-drawer-content"]');
  if (!shell || !drawer || !dialog || !desktopHost || !drawerHost || !convList) return;

  historyOverlay = bindOverlay({
    element: drawer,
    trigger: () => root.querySelectorAll('[data-act="toggle-history"]'),
    initialFocus: () => convList?.el?.querySelector('.conv-search-input') || null,
  });
  settingsOverlay = bindOverlay({
    element: dialog,
    trigger: () => root.querySelectorAll('[data-act="chat-settings-open"]'),
    initialFocus: '[data-act="select-persona"]',
  });

  historyMediaQuery = window.matchMedia?.(HISTORY_COMPACT_MEDIA) || null;
  const syncHistoryPlacement = () => {
    if (!convList?.el) return;
    const inDrawer = Boolean(historyMediaQuery?.matches);
    const header = convList.el.querySelector('.conv-list-head');
    shell.dataset.historyMode = inDrawer ? 'compact' : 'inline';
    convList.el.dataset.historyContext = inDrawer ? 'drawer' : 'sidebar';
    convList.el.classList.remove('collapsed');
    if (header) header.hidden = inDrawer;
    (inDrawer ? drawerHost : desktopHost).appendChild(convList.el);
    if (!inDrawer) historyOverlay?.close({ reason: 'viewport-change', restoreFocus: false });
  };

  historyMediaQuery?.addEventListener?.('change', syncHistoryPlacement);
  let cleaned = false;
  historyMediaCleanup = () => {
    if (cleaned) return;
    cleaned = true;
    historyMediaQuery?.removeEventListener?.('change', syncHistoryPlacement);
  };
  signal?.addEventListener?.('abort', historyMediaCleanup, { once: true });
  syncHistoryPlacement();
}

function setMode(modeId, root) {
  if (!MODES.find((m) => m.id === modeId)) return;
  if (state.mode !== modeId) resetChatWork();
  state.mode = modeId;
  conversationStore.set({ mode: modeId });
  const current = MODES.find((m) => m.id === state.mode) || MODES[0];
  const label = t(current.i18n) || current.fallback;
  const modeLabel = root.querySelector('[data-slot="mode-label"]');
  if (modeLabel) modeLabel.textContent = label;
  const modeBtn = root.querySelector('[data-act="chat-mode-menu"]');
  const modeIcon = modeBtn?.querySelector('i:first-child');
  if (modeIcon) modeIcon.className = `fa-solid ${current.icon}`;
  root.querySelectorAll('.chat-mode-tab[data-mode]').forEach((b) => {
    const active = b.dataset.mode === state.mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
    b.setAttribute('aria-checked', String(active));
    b.tabIndex = active ? 0 : -1;
  });
  closeChatModeMenu(root);
  trackEvent('chat_mode_change', { mode: modeId });
}

function promptCardHTML(prompt, index, { featured = false } = {}) {
  const modeIcon = svgIcon(prompt.recommendedMode === 'voice' ? 'microphone' : 'keyboard', {
    className: 'chat-prompt-icon',
    size: 16,
  });
  const title = promptTitle(prompt);
  const hint = promptHint(prompt);
  const reason = prompt.reasonCode ? t(prompt.reasonCode, prompt.reasonVars || {}) : '';
  return `
    <article class="${featured ? 'chat-prompt-feature' : 'chat-prompt-card'}" data-prompt-index="${index}">
      <div class="chat-prompt-copy">
        <span class="chat-prompt-kicker">
          ${modeIcon}
          ${escAttr(promptCategoryLabel(prompt))} · ${escAttr(promptSkillLabel(prompt))} · ${escAttr(levelLabel(prompt.level || state.level))}
        </span>
        <h3>${escAttr(title || 'Practice prompt')}</h3>
        <p dir="auto">${escAttr(promptDisplayText(prompt))}</p>
        <small>${escAttr([reason, hint].filter((value, index, list) => value && list.indexOf(value) === index).join(' · '))}</small>
      </div>
      <div class="chat-prompt-actions">
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-prompt-use="text" data-prompt-index="${index}">
          ${svgIcon('keyboard', { size: 16 })}<span>${escAttr(t('chat.prompts.useText') || 'Use in text')}</span>
        </button>
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-prompt-use="voice" data-prompt-index="${index}">
          ${svgIcon('microphone', { size: 16 })}<span>${escAttr(t('chat.prompts.useVoice') || 'Use in voice')}</span>
        </button>
      </div>
    </article>`;
}

function promptTitle(prompt) {
  if (!prompt) return '';
  return (prompt.titleKey ? t(prompt.titleKey, prompt.titleVars || {}) : '') || prompt.title || '';
}

function promptHint(prompt) {
  if (!prompt) return '';
  if (prompt.teaching) return `${prompt.teaching.instruction} ${prompt.teaching.currentPhrase.meaning}`;
  return (prompt.nativeHintKey ? t(prompt.nativeHintKey, prompt.nativeHintVars || {}) : '') || prompt.nativeHint || '';
}

function promptDisplayText(prompt) {
  if (!prompt) return '';
  if (prompt.teaching?.currentPhrase?.target) return prompt.teaching.currentPhrase.target;
  return (prompt.displayTextKey ? t(prompt.displayTextKey, prompt.displayVars || {}) : '')
    || prompt.targetPhrase
    || promptHint(prompt)
    || promptTitle(prompt);
}

function promptTopic(prompt) {
  if (!prompt) return '';
  return (prompt.topicKey ? t(prompt.topicKey, prompt.topicVars || {}) : '') || prompt.topic || promptTitle(prompt);
}

function renderPromptStrip(root) {
  const slot = root.querySelector('[data-slot="prompt-strip"]');
  if (!slot) return;
  const featured = state.prompts?.[0];
  if (!featured) {
    slot.hidden = true;
    slot.innerHTML = '';
    return;
  }
  const featuredTitle = promptTitle(featured);
  slot.hidden = false;
  slot.innerHTML = `
    <div class="chat-prompt-strip-main">
      <span class="chat-prompt-strip-icon" aria-hidden="true">${svgIcon('route', { size: 20 })}</span>
      <div>
        <strong>${escAttr(t('chat.prompts.title') || 'Prompts')}</strong>
        <p>${escapeHtml(featuredTitle || '')}: <span dir="auto">${escAttr(promptDisplayText(featured))}</span></p>
      </div>
    </div>
    <div class="chat-prompt-strip-actions">
      <button type="button" class="btn btn-primary btn-sm ui-ripple" data-prompt-use="text" data-prompt-index="0">
        ${svgIcon('keyboard', { size: 16 })}<span>${escAttr(t('chat.prompts.try') || 'Try it')}</span>
      </button>
      <button type="button" class="btn btn-ghost btn-sm ui-ripple" data-act="open-prompts">
        ${svgIcon('layers', { size: 16 })}<span>${escAttr(t('chat.prompts.browse') || 'Browse')}</span>
      </button>
    </div>`;
}

function renderPromptsSheet(root) {
  const sheet = root.querySelector('[data-slot="prompts-sheet"]');
  if (!sheet) return;
  const meta = sheet.querySelector('[data-slot="prompts-meta"]');
  const title = sheet.querySelector('[data-slot="prompts-title"]');
  const list = sheet.querySelector('[data-slot="prompts-list"]');
  const cards = (state.prompts || []).map((prompt, index) => promptCardHTML(prompt, index)).join('');
  if (meta) meta.innerHTML = `${svgIcon('language', { size: 16 })}${escAttr(getLanguageName(state.language))} · ${escAttr(levelLabel())}`;
  if (title) title.textContent = t('chat.prompts.title') || 'Prompts';
  if (list) list.innerHTML = cards || `<p class="muted">${escAttr(t('chat.prompts.empty') || 'Prompts are loading.')}</p>`;
}

const PROMPT_CATEGORY_KEYS = {
  daily: 'chat.promptCards.daily.title',
  roleplay: 'chat.promptCards.roleplay.title',
  pronunciation: 'chat.promptCards.pronunciation.title',
  grammar: 'chat.promptCards.grammar.title',
  vocab: 'chat.promptCards.vocab.title',
  listening: 'chat.promptCards.listening.title',
  confidence: 'chat.promptCards.confidence.title',
  next_lesson: 'chat.promptCards.nextLesson.title',
  goal: 'chat.promptCards.goal.title',
  a0_survival: 'chat.promptCards.a0Survival.title',
};

function promptCategoryLabel(prompt = {}) {
  const key = PROMPT_CATEGORY_KEYS[prompt.category];
  return (key ? t(key) : '') || promptTitle(prompt) || t('chat.prompts.title') || 'Prompt';
}

function promptSkillLabel(prompt = {}) {
  const skill = String(prompt.skill || '').trim();
  return (skill ? t(`progress.skill.${skill}`) : '') || 'Practice';
}

function setPromptsInteractionLock(root, locked) {
  const shell = root.querySelector('.chat-shell-2026b');
  if (!shell) return;
  if (locked) {
    state.promptsInertNodes = [
      root.querySelector('.chat-history-host'),
      root.querySelector('.chat-main'),
    ].filter(Boolean).map((node) => ({
      node,
      inert: !!node.inert,
      ariaHidden: node.getAttribute('aria-hidden'),
    }));
    state.promptsInertNodes.forEach(({ node }) => {
      node.inert = true;
      node.setAttribute('aria-hidden', 'true');
    });
    shell.classList.add('prompts-open');
    document.documentElement.classList.add('chat-prompts-open');
    document.body?.classList.add('chat-prompts-open');
    return;
  }
  state.promptsInertNodes.forEach(({ node, inert, ariaHidden }) => {
    node.inert = inert;
    if (ariaHidden == null) node.removeAttribute('aria-hidden');
    else node.setAttribute('aria-hidden', ariaHidden);
  });
  state.promptsInertNodes = [];
  shell.classList.remove('prompts-open');
  document.documentElement.classList.remove('chat-prompts-open');
  document.body?.classList.remove('chat-prompts-open');
}

function setPromptsOpen(root, open, trigger = null) {
  const shell = root.querySelector('.chat-shell-2026b');
  const sheet = root.querySelector('[data-slot="prompts-sheet"]');
  const backdrop = root.querySelector('.chat-prompts-backdrop');
  if (!sheet || !backdrop) return;
  const expanded = !!open;
  if (expanded) {
    // Prompt browsing and tutor settings share a backdrop. Close settings
    // first so a stale overlay can never sit above the sheet and intercept
    // the close button.
    historyOverlay?.close({ reason: 'prompts-open', restoreFocus: false });
    setChatSettingsOpen(root, false, null, { reason: 'prompts-open', restoreFocus: false });
    if (!state.promptsOpen) {
      const active = trigger || document.activeElement;
      state.promptsTrigger = active?.nodeType === 1 && typeof active.focus === 'function' ? active : null;
      state.promptsRoot = root;
      state.promptsOpen = true;
      setPromptsInteractionLock(root, true);
    }
    shell?.classList.add('prompts-open');
    sheet.hidden = false;
    sheet.dataset.open = 'true';
    sheet.setAttribute('aria-hidden', 'false');
    backdrop.hidden = false;
    backdrop.setAttribute('aria-hidden', 'false');
    state.promptsTrigger?.setAttribute?.('aria-expanded', 'true');
    state.promptsTrigger?.setAttribute?.('aria-controls', 'chat-prompts-dialog');
    renderPromptsSheet(root);
    trackEvent('prompt_library_opened', { language: state.language, level: state.level, surface: 'talk' });
    sheet.querySelector('[data-act="close-prompts"], button, [href], [tabindex]:not([tabindex="-1"])')?.focus?.();
    return;
  }
  const focusTarget = state.promptsTrigger;
  state.promptsOpen = false;
  state.promptsTrigger = null;
  state.promptsRoot = null;
  sheet.hidden = true;
  sheet.dataset.open = 'false';
  sheet.setAttribute('aria-hidden', 'true');
  backdrop.hidden = true;
  backdrop.setAttribute('aria-hidden', 'true');
  setPromptsInteractionLock(root, false);
  focusTarget?.removeAttribute?.('aria-expanded');
  focusTarget?.removeAttribute?.('aria-controls');
  if (focusTarget?.isConnected && typeof focusTarget.focus === 'function') focusTarget.focus({ preventScroll: true });
}

function dismissPrompts(root, reason = 'control') {
  if (!state.promptsOpen) return;
  trackEvent('prompt_dismissed', {
    language: state.language,
    level: state.level,
    surface: 'talk',
    reason,
  });
  setPromptsOpen(root, false);
}

async function loadPrompts(root, { force = false } = {}) {
  const operation = operations.begin('prompts');
  const key = `${state.language}:${state.level}`;
  if (!force && state.promptsLoadedFor === key && state.prompts?.length) {
    renderPromptStrip(root);
    return state.prompts;
  }
  try {
    const resp = await api(`/api/prompts?language=${encodeURIComponent(state.language)}&level=${encodeURIComponent(state.level)}&limit=9`, { method: 'GET', signal: operation.signal });
    if (!operation.current() || !root.isConnected) return [];
    state.prompts = Array.isArray(resp?.prompts) ? resp.prompts : [];
    state.promptsLoadedFor = key;
    renderPromptStrip(root);
    renderPromptsSheet(root);
  } catch (err) {
    if (!operation.current()) return [];
    nonCritical(err, 'chat.prompts.load');
  }
  return state.prompts;
}

function newTurnId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `turn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function abandonActivePracticeRun(reason = 'dismissed', language = state.language) {
  const prompt = state.activePrompt;
  if (!prompt?.practiceRunId || ['completed', 'abandoned', 'superseded'].includes(prompt.practiceStatus)) return;
  trackEvent('prompt_abandoned', {
    promptId: prompt.id,
    practiceRunId: prompt.practiceRunId,
    surface: 'talk',
    reason,
  });
  api('/api/practice-runs', {
    method: 'POST',
    quietErrors: true,
    body: {
      action: 'abandon',
      practiceRunId: prompt.practiceRunId,
      language,
      reason,
    },
  }).catch((err) => nonCritical(err, 'chat.practiceRun.abandon'));
}

async function usePrompt(root, prompt, mode, composer) {
  if (!prompt) return;
  resetChatWork();
  const operation = operations.begin('promptSelection');
  abandonActivePracticeRun('superseded');
  state.activePrompt = {
    ...prompt,
    practiceStatus: 'started',
    practiceStartedAt: Date.now(),
  };
  conversationStore.set({ activePrompt: state.activePrompt, language: state.language, nativeLanguage: state.nativeLanguage, level: state.level });
  const startPromise = api('/api/practice-runs', {
    method: 'POST',
    signal: operation.signal,
    body: {
      action: 'start',
      promptId: prompt.id,
      topicId: prompt.curriculum?.topicId || '',
      lessonId: prompt.curriculum?.lessonId || '',
      canDoId: prompt.curriculum?.canDoId || '',
      courseRunId: prompt.curriculum?.courseRunId || '',
      source: prompt.curriculum?.source || 'prompt',
      questStep: prompt.curriculum?.questStep || '',
      language: state.language,
      level: state.level,
      surface: mode === 'voice' ? 'voice' : 'text',
    },
  }).then((result) => {
    if (!operation.current() || state.activePrompt?.id !== prompt.id) return null;
    state.activePrompt = {
      ...state.activePrompt,
      practiceRunId: result?.run?.practiceRunId || '',
      originPracticeId: result?.run?.originPracticeId || '',
      practiceSurface: result?.run?.surface || (mode === 'voice' ? 'voice' : 'text'),
      practiceStatus: result?.run?.status || 'started',
      completionRule: result?.run?.completionRule || state.activePrompt.completionRule || null,
    };
    conversationStore.set({ activePrompt: state.activePrompt });
    return result?.run || null;
  }).catch((err) => {
    nonCritical(err, 'chat.practiceRun.start');
    return null;
  }).finally(() => {
    if (state.practiceRunStartPromise === startPromise) state.practiceRunStartPromise = null;
  });
  state.practiceRunStartPromise = startPromise;
  await startPromise;
  if (!operation.current()) return;
  trackEvent('prompt_selected', {
    language: state.language,
    level: state.level,
    category: prompt.category || '',
    skill: prompt.skill || '',
    surface: 'talk',
  });
  if (mode === 'voice') {
    trackEvent('prompt_used_voice', { language: state.language, level: state.level, category: prompt.category || '', skill: prompt.skill || '' });
    setPromptsOpen(root, false);
    navigate('talk', {
      mode: 'voice',
      lang: state.language,
      level: state.level,
      promptId: prompt.id,
      topic: promptTopic(prompt),
      ...(prompt.curriculum?.topicId ? { topicId: prompt.curriculum.topicId } : {}),
    });
    return;
  }
  trackEvent('prompt_used_text', { language: state.language, level: state.level, category: prompt.category || '', skill: prompt.skill || '' });
  composer?.set?.(promptDisplayText(prompt));
  setPromptsOpen(root, false);
}

function localizedLessonGradeCopy(grade) {
  if (!grade || typeof grade !== 'object') return '';
  const keyed = [
    [grade.feedbackKey, grade.feedbackVars],
    [grade.nextStepKey, grade.nextStepVars],
    [grade.retry?.promptKey, grade.retry?.promptVars],
  ].map(([key, vars]) => (key ? t(key, vars || {}) : ''))
    .filter((value, index, values) => value && values.indexOf(value) === index);
  if (keyed.length) return keyed.join(' ');
  const declaredLanguage = String(grade.feedbackLanguage || grade.language || '').trim().toLowerCase();
  const localeSafe = grade.learnerLocaleSafe === true
    || [state.nativeLanguage, state.language].includes(declaredLanguage);
  if (!localeSafe) return '';
  return [grade.feedback, grade.retry?.prompt, grade.nextStep]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
}

function renderLessonBanner(root) {
  const slot = root.querySelector('[data-slot="lesson-banner"]');
  const lesson = state.activeLesson;
  if (!slot || !lesson) {
    if (slot) {
      slot.hidden = true;
      slot.innerHTML = '';
    }
    return;
  }
  const completed = lesson.status === 'completed';
  const attempt = state.lessonAttempt;
  const exercises = Array.isArray(attempt?.exercises) && attempt.exercises.length
    ? attempt.exercises
    : Array.isArray(lesson.exercises) ? lesson.exercises : [];
  const progress = Array.isArray(attempt?.exerciseProgress) ? attempt.exerciseProgress : [];
  const progressById = new Map(progress.map((item) => [String(item.id), item]));
  const exercise = exercises.find((item) => !progressById.get(String(item.id))?.complete) || null;
  const exerciseIndex = exercise ? exercises.findIndex((item) => item.id === exercise.id) : exercises.length;
  const audioObjective = ['audio_recording', 'audio_response', 'spoken_response', 'spoken_answer'].includes(exercise?.responseType)
    || ['speak', 'pronunciation'].includes(exercise?.type);
  const settledCount = progress.filter((item) => item.complete).length;
  const allSettled = exercises.length > 0 && settledCount >= exercises.length;
  const grade = state.lessonGrade?.lessonId === lesson.id ? state.lessonGrade : null;
  const latestAnswer = latestLearnerAnswerRecord();
  const hasFreshAnswer = latestAnswer.index > state.lessonLastGradedMessageIndex;
  const canGrade = Boolean(
    attempt?.attemptId
    && exercise
    && hasFreshAnswer
    && !audioObjective
    && !completed
    && !state.lessonGrading,
  );
  const canComplete = Boolean(attempt?.attemptId && allSettled && !completed && !state.lessonCompleting);
  const checkPrompt = exercise?.nativeInstruction || exercise?.prompt || lesson.description || t('chat.lesson.checkPrompt') || 'Answer once in the chat, then check your mastery.';
  const curriculum = lesson.curriculum || {};
  const canDo = Array.isArray(curriculum.canDo) ? curriculum.canDo[0] : '';
  const skills = Array.isArray(curriculum.skillTargets) ? curriculum.skillTargets.slice(0, 4) : [];
  const missions = curriculum.missionRequirements || {};
  const repair = skills[0] || lesson.type || 'speaking';
  const gradeCopy = localizedLessonGradeCopy(grade);
  const teaching = beginnerTeaching({ level: state.level, language: state.language,
    nativeLanguage: state.nativeLanguage, lessonId: lesson.id });
  const model = teaching ? exercise?.publicTargetText || exercise?.sourceText || teaching.currentPhrase.target : '';
  slot.hidden = false;
  slot.innerHTML = `
    <div class="chat-lesson-copy">
      <span class="chat-prompt-kicker">${svgIcon('route', { size: 16 })}${escAttr(lesson.unitTitle || t('plan.title') || 'Lesson path')}</span>
      <strong>${escapeHtml(lesson.title || t('chat.lesson.title') || 'Guided lesson')}</strong>
      <small>${escapeHtml(lesson.description || t('chat.lesson.helper') || 'Practice with the tutor, then complete the lesson when you are done.')}</small>
      ${curriculum.topicId && !teaching ? `
        <div class="chat-lesson-curriculum">
          <span><i class="fa-solid fa-location-dot" aria-hidden="true"></i>${escapeHtml(curriculum.topicTitle || curriculum.topicId)}</span>
          ${canDo ? `<span>${escapeHtml(canDo)}</span>` : ''}
          ${skills.length ? `<span>${escapeHtml(skills.join(' / '))}</span>` : ''}
          <span>${escapeHtml(`Mission: lesson ${missions.lesson ?? 1}, voice ${missions.voice ?? 1}, practice ${missions.practice ?? 1}`)}</span>
          <span>${escapeHtml(`Repair if needed: ${repair}`)}</span>
        </div>` : ''}
      ${exercises.length ? `<small class="chat-lesson-progress">${escapeHtml(`${Math.min(settledCount + 1, exercises.length)}/${exercises.length}`)} · ${escapeHtml(exercise ? `Exercise ${exerciseIndex + 1}` : (t('chat.lesson.completed') || 'Completed'))}</small>` : ''}
      ${!completed ? `<small class="chat-lesson-check">${escapeHtml(checkPrompt)}</small>` : ''}
      ${teaching && !completed ? `${exercise?.initiallyHideModel ? `<details class="lesson-model-reveal"><summary class="btn btn-ghost">${escapeHtml(teaching.helpCue)}</summary>` : ''}<p class="chat-lesson-model" lang="${escAttr(state.language)}" dir="auto">${escapeHtml(model)}</p>${exercise?.initiallyHideModel ? '</details>' : ''}<small lang="${escAttr(state.nativeLanguage)}" dir="auto">${escapeHtml(exercise?.nativeTranslation || teaching.currentPhrase.meaning)}</small>` : ''}
      ${teaching && exercise?.options?.length ? `<div class="chat-welcome-chips">${exercise.options.map((option) => {
        const text = typeof option === 'string' ? option : option.text || option.label || '';
        return `<button type="button" class="btn btn-secondary" data-quickstart="${escAttr(text)}" ${state.busy ? 'disabled' : ''}>${escapeHtml(text)}</button>`;
      }).join('')}</div>` : ''}
      ${gradeCopy ? `<small class="chat-lesson-feedback ${grade.correctness ? 'is-pass' : 'is-retry'}">${escapeHtml(gradeCopy)}</small>` : ''}
    </div>
    ${!completed && audioObjective ? `<button type="button" class="btn btn-primary" data-act="lesson-voice">${escAttr(t('chat.switchToVoice') || 'Voice')}</button>` : ''}
    ${!completed && exercise && !audioObjective ? `
      <button type="button" class="btn ${canGrade ? 'btn-primary' : 'btn-ghost'} ui-ripple ui-haptic-press" data-act="grade-lesson" ${canGrade ? '' : 'disabled'}>
        <i class="fa-solid ${state.lessonGrading ? 'fa-spinner fa-spin' : 'fa-clipboard-check'}" aria-hidden="true"></i>
        <span>${escAttr(state.lessonGrading ? (t('chat.lesson.checking') || 'Checking...') : (hasFreshAnswer ? (t('chat.lesson.check') || 'Check answer') : (t('chat.lesson.needAnswer') || 'Answer in chat first')))}</span>
      </button>` : ''}
    <button type="button" class="btn ${canComplete ? 'btn-primary' : 'btn-ghost'} ui-ripple ui-haptic-press" data-act="complete-lesson" ${canComplete ? '' : 'disabled'}>
      <i class="fa-solid ${state.lessonCompleting ? 'fa-spinner fa-spin' : 'fa-circle-check'}" aria-hidden="true"></i>
      <span>${escAttr(completed ? (t('chat.lesson.completed') || 'Completed') : (allSettled ? (t('chat.lesson.complete') || 'Complete lesson') : `${settledCount}/${exercises.length || 0} ${(t('chat.lesson.completed') || 'completed').toLowerCase()}`))}</span>
    </button>`;
}

function latestLearnerAnswerRecord() {
  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index];
    if (message?.role === 'user' && String(message.content || '').trim()) {
      return { answer: message.content, index };
    }
  }
  return { answer: '', index: -1 };
}

function renderPendingVoiceReply(root) {
  const stream = root?.querySelector('.message-stream');
  if (!stream) return;
  stream.querySelector('[data-pending-voice]')?.remove();
  const pending = conversationStore.get().pendingVoiceDisplay;
  if (!pending?.content || pending.conversationId !== state.conversationId
    || pending.language !== state.language || pending.nativeLanguage !== state.nativeLanguage) return;
  const row = document.createElement('li');
  row.className = 'chat-welcome chat-welcome-minimal';
  row.dataset.pendingVoice = pending.turnId || '';
  row.innerHTML = `<div class="chat-welcome-card"><small>${escAttr(t('voice2.audioNotPlayed') || 'Audio not played')}</small><p lang="${escAttr(state.language)}" dir="auto">${escapeHtml(pending.content)}</p></div>`;
  stream.appendChild(row);
}

function mergeLessonExerciseProgress(grade) {
  const attempt = state.lessonAttempt;
  const exerciseId = String(grade?.exercise?.id || '');
  if (!attempt || !exerciseId) return;
  const byId = new Map(
    (Array.isArray(attempt.exerciseProgress) ? attempt.exerciseProgress : [])
      .map((item) => [String(item.id), { ...item }]),
  );
  const previous = byId.get(exerciseId) || { id: exerciseId, attemptCount: 0, complete: false };
  byId.set(exerciseId, {
    ...previous,
    ...grade.exerciseProgress,
    id: exerciseId,
    correctness: grade.correctness === true,
    retryRemaining: Number(grade.retry?.remaining || 0),
  });
  const exerciseProgress = (attempt.exercises || []).map((exercise) => (
    byId.get(String(exercise.id)) || { id: exercise.id, attemptCount: 0, complete: false, correctness: null }
  ));
  const settledCount = exerciseProgress.filter((item) => item.complete).length;
  state.lessonAttempt = {
    ...attempt,
    exerciseProgress,
    attemptedCount: exerciseProgress.filter((item) => item.attemptCount > 0).length,
    settledCount,
    remainingCount: Math.max(0, exerciseProgress.length - settledCount),
    nextExerciseId: exerciseProgress.find((item) => !item.complete)?.id || null,
  };
}

async function gradeActiveLesson(root) {
  const lesson = state.activeLesson;
  const attempt = state.lessonAttempt;
  if (!lesson || !attempt?.attemptId || state.lessonGrading) return;
  const progressById = new Map((attempt.exerciseProgress || []).map((item) => [String(item.id), item]));
  const exercise = (attempt.exercises || []).find((item) => !progressById.get(String(item.id))?.complete);
  if (!exercise) return;
  const latest = latestLearnerAnswerRecord();
  const answer = latest.answer;
  if (!answer) {
    showToast(t('chat.lesson.needAnswer') || 'Answer once in the chat first.', 'info');
    return;
  }
  if (latest.index <= state.lessonLastGradedMessageIndex) {
    showToast(t('chat.lesson.needAnswer') || 'Write your next answer in chat first.', 'info');
    return;
  }
  const pending = state.lessonPendingGrade;
  const requestId = pending?.exerciseId === exercise.id && pending?.answer === answer
    ? pending.requestId
    : globalThis.crypto?.randomUUID?.() || `lesson-grade-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  state.lessonPendingGrade = { exerciseId: exercise.id, answer, requestId };
  const operation = operations.begin('lessonGrade');
  state.lessonGrading = true;
  renderLessonBanner(root);
  try {
    const grade = await api('/api/lessons?action=grade', {
      method: 'POST',
      signal: operation.signal,
      body: {
        lessonId: lesson.id,
        attemptId: attempt.attemptId,
        requestId,
        language: state.language,
        answer,
        exerciseId: exercise?.id || null,
        modality: 'text',
        allowModalityAlternative: true,
      },
    });
    if (!operation.current()) return;
    state.lessonGrade = { ...grade, lessonId: lesson.id };
    state.lessonLastGradedMessageIndex = latest.index;
    state.lessonPendingGrade = null;
    mergeLessonExerciseProgress(grade);
    trackEvent('lesson_mastery_checked', {
      language: state.language,
      level: state.level,
      passed: !!grade?.correctness,
      score: grade?.score,
    });
    showToast(
      grade?.correctness
        ? (t('chat.lesson.checkPassed') || 'Mastery check passed.')
        : grade?.retry?.allowed
          ? (t('chat.lesson.checkRetry') || 'Almost. Try the feedback and check again.')
          : (t('chat.lesson.checkRetry') || 'Saved. Continue to the next exercise.'),
      grade?.correctness ? 'success' : 'info',
    );
  } catch (err) {
    if (!operation.current()) return;
    nonCritical(err, 'chat.lesson.grade');
    showToast(t('common.error') || 'Error', 'error');
  } finally {
    if (operation.current()) { operation.finish(); state.lessonGrading = false; renderLessonBanner(root); }
  }
}

async function completeActiveLesson(root) {
  const lesson = state.activeLesson;
  const attempt = state.lessonAttempt;
  if (!lesson || !attempt?.attemptId || state.lessonCompleting) return;
  if (Number(attempt.settledCount || 0) < Number(attempt.exerciseCount || attempt.exercises?.length || 0)) {
    showToast(t('chat.lesson.checkFirstToast') || 'Finish each lesson exercise first.', 'info');
    return;
  }
  const operation = operations.begin('lessonComplete');
  state.lessonCompleting = true;
  renderLessonBanner(root);
  try {
    const durationSec = Math.max(1, Math.round((Date.now() - (state.lessonStartedAt || Date.now())) / 1000));
    const resp = await api('/api/lessons?action=complete', {
      method: 'POST',
      signal: operation.signal,
      body: {
        lessonId: lesson.id,
        attemptId: attempt.attemptId,
        language: state.language,
        durationSec,
        skill: lesson.type || 'grammar',
        curriculum: lesson.curriculum || null,
        topicId: lesson.topicId || lesson.curriculum?.topicId || null,
        eventId: `lesson:${state.language}:${lesson.id}:${attempt.attemptId}`,
      },
    });
    if (!operation.current()) return;
    state.activeLesson = { ...lesson, status: 'completed', progress: resp?.progress || null };
    trackEvent('lesson_complete', { language: state.language, level: state.level, surface: 'talk' });
    trackEvent('retention_next_action_clicked', { surface: 'lesson_complete', language: state.language, level: state.level });
    showToast(t('chat.lesson.completedToast') || 'Lesson complete. Progress updated.', 'success', {
      actions: [{
        label: t('nav.progress') || 'Progress',
        onClick: () => navigate('you', { tab: 'progress' }),
      }],
    });
    try {
      maybeShowSupportPrompt('lesson_complete');
    } catch (promptErr) {
      nonCritical(promptErr, 'chat.lesson.supportPrompt');
    }
  } catch (err) {
    if (!operation.current()) return;
    nonCritical(err, 'chat.lesson.complete');
    showToast(t('common.error') || 'Error', 'error');
  } finally {
    if (operation.current()) { operation.finish(); state.lessonCompleting = false; renderLessonBanner(root); }
  }
}

function bindModeBarKeyboard(modeHost, root) {
  modeHost.addEventListener('keydown', (e) => {
    const btn = e.target.closest('.chat-mode-tab[data-mode]');
    if (!btn) return;
    const tabs = Array.from(modeHost.querySelectorAll('.chat-mode-tab[data-mode]'));
    const idx = tabs.indexOf(btn);
    if (idx < 0) return;

    const nextIndex = rovingIndexForKey({
      key: e.key,
      currentIndex: idx,
      itemCount: tabs.length,
      rtl: isRtl(modeHost),
      vertical: false,
    });
    const next = nextIndex == null ? null : tabs[nextIndex];
    if (next) {
      e.preventDefault();
      setMode(next.dataset.mode, root);
      next.focus();
      return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setMode(btn.dataset.mode, root);
    }
  });
}

function selectPersona(root, id) {
  const next = PERSONAS.find((persona) => persona.id === id);
  if (!next || next.id === state.persona?.id) return;
  resetChatWork();
  state.persona = next;
  setStoredPersona(next.id);
  conversationStore.set({ persona: next });
  renderPersonaChip(root);
  // If still on the welcome screen, refresh greeting to reflect new persona.
  const stream = root.querySelector('.message-stream');
  if (stream && stream.children.length <= 1 && !state.conversationId) {
    stream.innerHTML = '';
    greet(root);
  }
  trackEvent('chat_persona_change', { persona: next.id });
}

function selectLevel(root, level) {
  if (!LEVELS.includes(level) || level === state.level) return;
  resetChatWork();
  abandonActivePracticeRun('level_changed');
  state.activePrompt = null;
  state.level = level;
  conversationStore.set({ level: state.level, activePrompt: null });
  state.prompts = [];
  state.promptsLoadedFor = '';
  loadPrompts(root, { force: true }).catch((err) => nonCritical(err, 'chat.prompts.levelRefresh'));
  trackEvent('chat_level_change', { level: state.level });
}

function applyTargetLanguageAttrs(root) {
  const lang = getLanguage(state.language);
  const dir = lang?.rtl ? 'rtl' : 'ltr';
  const shell = root.querySelector('.chat-shell');
  const stream = root.querySelector('.message-stream');
  shell?.setAttribute('data-target-dir', dir);
  stream?.setAttribute('lang', state.language);
  stream?.setAttribute('dir', dir);
}

function setChatLanguage(root, code) {
  const next = pickAllowed(String(code || '').slice(0, 5), state.language || 'en');
  if (!next || next === state.language) return;
  if (!canUsePracticeTargetLanguage(next, state.nativeLanguage)) return;
  resetChatWork();
  const isCurrent = operations.capture();
  followingLatest = true;
  abandonActivePracticeRun('language_changed', state.language);
  state.language = next;
  state.prompts = [];
  state.promptsLoadedFor = '';
  state.activePrompt = null;
  uiState.setVoice2Lang(next);
  state.conversationId = null;
  state.messages = [];
  conversationStore.reset();
  conversationStore.set({ language: next, nativeLanguage: state.nativeLanguage, level: state.level, conversationId: null });
  activeComposer?.setLang?.(next);
  activeComposer?.setPlaceholder?.(
    t('chat.placeholder', { lang: getLanguageName(next) })
      || `Message ${state.persona?.name || 'tutor'}...`,
  );
  const stream = root.querySelector('.message-stream');
  if (stream) {
    stream.innerHTML = '';
    greet(root);
  }
  setChatSettingsOpen(root, false, null, { reason: 'language-change' });
  applyTargetLanguageAttrs(root);
  loadPrompts(root, { force: true }).catch((err) => nonCritical(err, 'chat.prompts.langRefresh'));
  switchLearnerTargetLanguage(next, { nativeLanguage: state.nativeLanguage })
    .then((prefs) => {
      if (!isCurrent() || !prefs || state.language !== next) return;
      if (prefs.nativeLanguage) state.nativeLanguage = prefs.nativeLanguage;
      if (prefs.level) {
        state.level = prefs.level;
      }
      conversationStore.set({ language: next, nativeLanguage: state.nativeLanguage, level: state.level });
      convList?.refresh?.().catch((err) => nonCritical(err, 'chat.convList.langRefresh'));
    })
    .catch((err) => {
      if (err?.status === 403 && err?.body?.error === 'language_unlock_required') {
        showToast(t('support.unlockLanguagesToast') || 'Donate US$1+ (USD) to unlock AI practice in all 16 languages.', 'info');
        openSupportPage('chat_language_switch_denied');
        return;
      }
      if (isCurrent()) nonCritical(err, 'chat.languageTrack.switch');
    });
  trackEvent('chat_lang_change', { language: next });
}

function conversationUrl(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') query.set(key, value);
  });
  if (state.language) query.set('language', state.language);
  const qs = query.toString();
  return '/api/conversations' + (qs ? `?${qs}` : '');
}

function appendUser(text, messageKey) {
  const b = createBubble({ messageKey, role: 'user', content: text });
  const stream = document.querySelector('.message-stream');
  // Make every bubble keyboard-focusable. The roving-tabindex handler in
  // bindMessageStreamKeyboard() upgrades the active item's tabindex to 0
  // and the rest to -1, so Tab takes you into the log once and arrow keys
  // move within it.
  b.el.tabIndex = -1;
  stream.appendChild(b.el);
  scrollToBottom();
  return b;
}

function appendAssistant(messageKey) {
  const b = createBubble({
    messageKey,
    role: 'assistant',
    content: '',
    streaming: true,
    tokenize: true,
    persona: state.persona,
    grammarCtx: {
      language: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      conversationId: state.conversationId,
    },
  });
  const stream = document.querySelector('.message-stream');
  b.el.tabIndex = -1;
  stream.appendChild(b.el);
  scrollToBottom();
  return b;
}

function setTutorSyncStatus(tutor, status) {
  const footer = tutor?.el?.querySelector?.('.bubble-footer');
  if (!footer) return;
  let label = footer.querySelector('.bubble-sync-status');
  if (status === 'persisted' || !status) {
    label?.remove();
    tutor.el.removeAttribute('aria-busy');
    delete tutor.el.dataset.syncStatus;
    return;
  }
  if (!label) {
    label = document.createElement('span');
    label.className = 'bubble-sync-status muted';
    label.setAttribute('aria-live', 'polite');
    footer.insertBefore(label, footer.querySelector('[data-action-menu]'));
  }
  const copy = {
    pending: t('chat.savePending') || 'Saving…',
    queued: t('chat.saveQueued') || 'Save queued',
    failed: t('chat.notSaved') || 'Not saved',
  };
  label.textContent = copy[status] || copy.pending;
  tutor.el.dataset.syncStatus = status;
  tutor.el.setAttribute('aria-busy', status === 'pending' ? 'true' : 'false');
}

function appendTurnMarker(kind = 'stopped') {
  const stream = document.querySelector('.message-stream');
  if (!stream) return null;
  const marker = document.createElement('li');
  marker.className = `muted chat-turn-marker chat-turn-marker-${kind}`;
  marker.setAttribute('role', 'status');
  marker.dataset.message = 'false';
  marker.textContent = kind === 'interrupted'
    ? (t('chat.interrupted') || 'Response interrupted.')
    : (t('chat.stopped') || 'Stopped.');
  stream.appendChild(marker);
  scrollToBottom();
  return marker;
}

// Roving-tabindex keyboard nav for the message log. ArrowUp/Down move focus
// through bubbles; Home/End jump to first/last; Tab leaves the log entirely.
// We attach once per stream — listeners are scoped to the OL so unmounting
// the chat view tears them down with the DOM.
function bindMessageStreamKeyboard(stream) {
  if (!stream || stream.dataset.kbBound === '1') return;
  stream.dataset.kbBound = '1';
  // Make the OL itself focusable so keyboard users have an anchor when the
  // log is empty (skeletons, brand-new conversation).
  if (!stream.hasAttribute('tabindex')) stream.tabIndex = 0;
  stream.addEventListener('keydown', (e) => {
    if (e.target.closest('[role="menu"], .message-help')) return;
    const items = Array.from(stream.querySelectorAll('li.bubble'));
    if (items.length === 0) return;
    const cur = document.activeElement?.closest('li.bubble');
    const idx = cur ? items.indexOf(cur) : -1;
    let next = -1;
    if (e.key === 'ArrowDown') next = Math.min(items.length - 1, idx + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, idx - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End')  next = items.length - 1;
    else return;
    e.preventDefault();
    items.forEach((el, i) => { el.tabIndex = i === next ? 0 : -1; });
    items[next]?.focus();
  });
}

function scrollToBottom({ force = false } = {}) {
  forceNextScroll ||= force;
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    const stream = chatRoot?.querySelector('.message-stream');
    if (!stream) return;
    // A queued scroll event can precede this frame; an explicit jump still wins.
    if (forceNextScroll) followingLatest = true;
    forceNextScroll = false;
    const jump = chatRoot.querySelector('[data-act="jump-latest"]');
    if (jump) jump.hidden = followingLatest;
    if (followingLatest) {
      // Realize the last bubble before reading height: content-visibility can
      // replace estimated offscreen sizes as this target comes into view.
      stream.lastElementChild?.scrollIntoView({ block: 'end', inline: 'nearest', behavior: 'instant' });
      stream.scrollTop = stream.scrollHeight;
    }
  });
}

function retryFailedMessage(text, composer, turnId, turnStartedAtMs) {
  sendMessage(text, composer, { reuseUser: true, turnId, turnStartedAtMs });
}

async function sendMessage(text, composer, {
  reuseUser = false,
  turnId = newTurnId(),
  turnStartedAtMs = Date.now(),
} = {}) {
  if (state.busy) return;
  text = normalizeChatText(text, { trim: true });
  if (!text) return;
  const operation = operations.begin('generation');
  const controller = operation.controller;
  state.abortController = controller;
  state.busy = true;
  composer?.setStatus?.('sending');
  if (state.practiceRunStartPromise) {
    try { await state.practiceRunStartPromise; } catch { /* start fallback is non-fatal */ }
  }
  if (!operation.current()) return;
  trackEvent('chat_turn_start', {
    language: state.language,
    level: state.level,
    surface: 'chat',
  });

  // Clear welcome card on first user message.
  const welcome = document.querySelector('.chat-welcome');
  if (welcome) welcome.remove();

  if (!reuseUser) {
    state.messages.push({ id: `${turnId}:user`, role: 'user', content: text, turnId, sortAtMs: turnStartedAtMs });
    conversationStore.appendMessage({ id: `${turnId}:user`, role: 'user', content: text, source: 'chat', turnId, sortAtMs: turnStartedAtMs });
    followingLatest = true;
    appendUser(text, `${turnId}:user`);
  }
  const tutor = appendAssistant(`${turnId}:assistant`);
  // Show the bouncing-dot thinking placeholder until the first token arrives.
  tutor.setThinking(true);

  // Per-turn AbortController so the user can stop a long generation.
  // This controller already owns the operation before any asynchronous work.
  // Hard timeout: auto-stop the stream after 3 minutes. Defends against
  // the (rare) case where the SSE stream keeps delivering data slowly
  // enough to avoid the 30 s idle watchdog but never completes.
  const hardTimeout = setTimeout(() => {
    if (!controller.signal.aborted) controller.abort();
  }, 180_000);

  let buf = '';
  let structuredQuickReplies = [];
  let structuredCorrection = null;
  let generationComplete = false;
  let assistantCommitted = false;
  let correctionCtaShown = false;
  let turnPersistStatus = null;
  let outputFlushed = false;
  const outputParser = createTutorOutputStreamParser({
    surface: 'chat',
    language: state.nativeLanguage,
  });

  const installQuickReplies = () => {
    if (!assistantCommitted || !structuredQuickReplies.length) return;
    const qr = createQuickReplies(structuredQuickReplies, (txt) => {
      composer?.set?.(txt);
      sendMessage(txt, composer);
    });
    if (qr) tutor.setQuickReplies(qr);
  };

  const installCorrection = () => {
    if (!assistantCommitted || !structuredCorrection) return;
    tutor.setCorrection(renderCorrection({
      original: structuredCorrection.before,
      corrected: structuredCorrection.after,
      note: structuredCorrection.note,
      language: structuredCorrection.language,
    }));
    if (correctionCtaShown) return;
    correctionCtaShown = true;
    showToast(t('chat.playCorrectionGame') || 'Turn this correction into a game?', 'info', {
      duration: 6500,
      actions: [{
        label: t('chat.playAsGame') || 'Play as game',
        onClick: () => {
          trackEvent('chat_correction_game_cta', { language: state.language, level: state.level });
          navigate('games', { mode: 'chat-quest', source: 'chat', lang: state.language, level: state.level });
        },
      }],
    });
  };

  const commitGeneratedResponse = (contentOverride) => {
    if (!operation.current()) return false;
    if (assistantCommitted) return true;
    const canonical = canonicalTutorMessage({
      content: contentOverride ?? outputParser.text() ?? buf,
      correction: structuredCorrection,
      suggestions: structuredQuickReplies,
      completionStatus: 'complete',
    }, { surface: 'chat', language: state.nativeLanguage });
    buf = canonical.content;
    structuredCorrection = canonical.correction;
    structuredQuickReplies = canonical.suggestions;
    if (!buf) return false;
    tutor.setThinking(false);
    tutor.setContent(buf);
    tutor.finish();
    state.messages.push({
      id: `${turnId}:assistant`,
      role: 'assistant',
      content: buf,
      turnId,
      correction: structuredCorrection,
      suggestions: structuredQuickReplies,
      completionStatus: 'complete',
    });
    conversationStore.appendMessage({
      id: `${turnId}:assistant`,
      role: 'assistant',
      content: buf,
      source: 'chat',
      turnId,
      correction: structuredCorrection,
      suggestions: structuredQuickReplies,
      completionStatus: 'complete',
    });
    assistantCommitted = true;
    if (state.activePrompt?.practiceStatus === 'started') {
      state.activePrompt = { ...state.activePrompt, practiceStatus: 'active' };
      conversationStore.set({ activePrompt: state.activePrompt });
    }
    installCorrection();
    installQuickReplies();
    return true;
  };
  try {
    const res = await apiStream('/api/chat', {
      messages: state.messages.slice(-60),
      language: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      mode: state.mode,
      conversationId: state.conversationId,
      promptId: state.activePrompt?.id || (state.activeLesson?.curriculum?.topicId
        ? `course-topic-${state.activeLesson.curriculum.topicId}`
        : undefined),
      practiceRunId: state.activePrompt?.practiceRunId || '',
      turnId,
      turnStartedAtMs,
      topicId: state.activeLesson?.topicId || state.activeLesson?.curriculum?.topicId || state.activePrompt?.curriculum?.topicId || null,
      courseContext: state.lessonCourseContext || undefined,
      persona: state.persona?.id,
    }, { signal: controller.signal });
    let activeEngine = null;
    let firstDelta = true;
    for await (const evt of sseEvents(res)) {
      if (!operation.current()) return;
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (evt.event === 'meta') {
        const previousEngine = activeEngine;
        activeEngine = evt.engine || null;
        state.conversationId = evt.conversationId;
        // Mirror to cross-mode store so voice2 can pick up the same thread.
        conversationStore.set({ conversationId: state.conversationId });
        // Remember the active conversation per learning language so the
        // welcome card can offer "Continue last conversation" later.
        try { uiState.setLastChatCid(state.language, state.conversationId); } catch {}
        tutor.setMeta({ engine: activeEngine });
        // The server retried mid-stream on its next provider. Surface the
        // handoff once so a long pause is explained instead of feeling dead.
        if (evt.retry && previousEngine && activeEngine && previousEngine !== activeEngine) {
          showToast(t('chat.providerFailover', {
            from: ENGINE_DISPLAY[previousEngine] || previousEngine,
            to: ENGINE_DISPLAY[activeEngine] || activeEngine,
          }), 'info');
        }
      } else if (evt.delta) {
        const cleanDelta = outputParser.push(evt.delta);
        buf = outputParser.text();
        if (cleanDelta && firstDelta) {
          tutor.setThinking(false);
          firstDelta = false;
        }
        if (cleanDelta) {
          tutor.appendDelta(cleanDelta);
          scrollToBottom();
        }
      } else if (evt.event === 'correction') {
        structuredCorrection = sanitizeTutorCorrection(evt, { language: state.nativeLanguage });
        installCorrection();
      } else if (evt.event === 'suggestions' && Array.isArray(evt.suggestions)) {
        structuredQuickReplies = sanitizeTutorSuggestions(evt.suggestions);
        installQuickReplies();
      } else if (evt.event === 'generation_complete') {
        if (!outputFlushed) {
          const finalDelta = outputParser.flush();
          outputFlushed = true;
          if (finalDelta) tutor.appendDelta(finalDelta);
        }
        buf = outputParser.text();
        generationComplete = true;
        commitGeneratedResponse(evt.content || buf);
        setTutorSyncStatus(tutor, 'pending');
      } else if (evt.event === 'turn_persisted') {
        turnPersistStatus = ['persisted', 'queued', 'failed'].includes(evt.status)
          ? evt.status
          : (evt.persisted ? 'persisted' : 'failed');
        setTutorSyncStatus(tutor, turnPersistStatus);
        if (evt.practiceRun && state.activePrompt?.practiceRunId === evt.practiceRun.practiceRunId) {
          state.activePrompt = {
            ...state.activePrompt,
            practiceStatus: evt.practiceRun.status || state.activePrompt.practiceStatus,
            practiceTurnCount: evt.practiceRun.turnCount ?? state.activePrompt.practiceTurnCount,
            ...(evt.practiceRun.teaching ? { teaching: evt.practiceRun.teaching } : {}),
          };
          conversationStore.set({ activePrompt: state.activePrompt });
        }
      } else if (evt.event === 'error') {
        // Throw so the existing catch block tears down cleanly: clears the
        // thinking spinner, attaches a retry handler, and the finally block
        // resets state.busy. Without this, the empty assistant bubble stayed
        // in a "thinking" state and the user couldn't tell the turn failed.
        const err = new Error(evt.error || 'stream_error');
        err.fromStream = true;
        err.retryable = evt.retryable === true;
        throw err;
      }
    }
    if (!operation.current()) return;
    if (!outputFlushed) {
      const finalDelta = outputParser.flush();
      outputFlushed = true;
      if (finalDelta) tutor.appendDelta(finalDelta);
      buf = outputParser.text();
    }
    if (!generationComplete) {
      const interrupted = new Error('stream_closed_before_generation_complete');
      interrupted.fromStream = true;
      throw interrupted;
    }
    if (!commitGeneratedResponse(buf)) throw new Error('empty_assistant_reply');

    successfulChatsThisSession++;
    if (state.activeLesson && state.activeLesson.status !== 'completed') {
      state.lessonTurns += 1;
      const shell = document.querySelector('.chat-shell-2026b');
      if (shell) renderLessonBanner(shell);
    }
    try {
      if (successfulChatsThisSession === 1) {
        maybeShowSupportPrompt('chat_first_value_moment');
      }
    } catch (err) {
      nonCritical(err, 'chat.supportPrompt');
    }
    trackEvent('chat_turn_complete', {
      language: state.language,
      level: state.level,
      surface: 'chat',
    });
    convList?.refresh?.()
      .catch((err) => nonCritical(err, 'chat.convList.refreshAfterTurn'));

    // First acknowledged-save confirmation. The local flag prevents repeats
    // and is written only after the server reports `persisted`; queued/failed
    // turns remain eligible for an honest confirmation on a later success.
    try {
      if (turnPersistStatus === 'persisted'
        && localStorage.getItem('habla.seenSavedHint') !== '1') {
        localStorage.setItem('habla.seenSavedHint', '1');
        showToast(
          t('home.savedHint.message') || 'Progress saved to your account',
          'success',
          {
            duration: 5000,
            actions: [{
              label: t('home.savedHint.cta') || 'View profile',
              onClick: () => navigate('you', { tab: 'progress' }),
            }],
          },
        );
      }
    } catch (err) {
      nonCritical(err, 'chat.firstSavedHint');
    }
  } catch (e) {
    if (!operation.current()) return;
    // AbortController throws DOMException with name "AbortError" on .abort().
    const aborted = e?.name === 'AbortError' || controller.signal.aborted;
    if (generationComplete) {
      commitGeneratedResponse(buf);
      // The tutor reply is complete; only its server sync acknowledgement was
      // interrupted. Keep the canonical bubble and never mislabel it stopped.
      setTutorSyncStatus(tutor, turnPersistStatus || 'pending');
    } else if (aborted) {
      tutor.setThinking(false);
      tutor.el.remove();
      appendTurnMarker('stopped');
    } else {
      tutor.setThinking(false);
      if (buf || e.fromStream) {
        // A partial provider response is not a durable assistant message. Drop
        // it from both the DOM and conversation context, then retain only a
        // localized non-message marker.
        tutor.el.remove();
        appendTurnMarker('interrupted');
      } else if (e.status === 429) {
        tutor.finish();
        tutor.setError(t('chat.rateLimit'), () => retryFailedMessage(text, composer, turnId, turnStartedAtMs));
      } else if (e.retryable || e.status === 504 || e.message === 'generation_timeout') {
        // The server gave up inside its deadline (generation_timeout) or the
        // gateway timed out. The turn never started producing durable text,
        // so a retry is safe and expected — say so instead of a bare error.
        tutor.finish();
        tutor.setError(t('chat.generationTimeout'), () => retryFailedMessage(text, composer, turnId, turnStartedAtMs));
      } else {
        tutor.finish();
        tutor.setError(t('common.error'), () => retryFailedMessage(text, composer, turnId, turnStartedAtMs));
      }
    }
  } finally {
    clearTimeout(hardTimeout);
    if (operation.current()) {
      operation.finish();
      state.abortController = null;
      state.busy = false;
      composer?.setStatus?.(null);
    }
  }
}

// Cleared on every loadConversation call so a stale retry-prompt timer from
// a previous invocation can't fire onto the new request.
let _loadConvTimer = null;
async function loadConversation(cid, reboundPracticeRunId = '', prefetchedConversation = null) {
  resetChatWork();
  followingLatest = true;
  const operation = operations.begin('history');
  if (_loadConvTimer) { clearTimeout(_loadConvTimer); _loadConvTimer = null; }
  if (!cid) {
    state.messages = [];
    state.conversationId = null;
    conversationStore.reset();
    conversationStore.set({
      conversationId: null,
      language: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      mode: state.mode,
    });
    const emptyStream = document.querySelector('.message-stream');
    if (emptyStream) emptyStream.innerHTML = '';
    const shell = document.querySelector('.chat-shell-2026b');
    if (shell) greet(shell);
    return;
  }
  state.conversationId = cid;
  state.messages = [];
  const stream = document.querySelector('.message-stream');
  // View unmounted (e.g. user navigated away) before the async hop returned.
  // Bail rather than throwing on `.innerHTML` of null.
  if (!stream) return;
  // Skeleton placeholder reserves layout for the bubbles that are about to
  // arrive — prevents the jarring shift the dot loader caused.
  stream.innerHTML = `<li class="message-skeleton">${skeletonHTML({ kind: 'block', count: 3, height: '52px' })}</li>`;
  // If the request hangs short of the 20s api() timeout, swap the skeleton
  // for a "still loading… retry" affordance so the user has a way out.
  _loadConvTimer = setTimeout(() => {
    const s = chatRoot?.querySelector('.message-stream');
    if (!operation.current() || !s || !s.querySelector('.message-skeleton')) return;
    const stillLoading = t('common.stillLoading') || 'Still loading… your connection may be slow.';
    const retryLabel = t('common.retry') || 'Retry';
    s.innerHTML = `
      <li class="muted chat-load-retry">
        <p>${stillLoading}</p>
        <button type="button" class="btn btn-ghost btn-sm" data-act="chat-load-retry">${retryLabel}</button>
      </li>`;
    const btn = s.querySelector('[data-act="chat-load-retry"]');
    if (btn) btn.addEventListener('click', () => loadConversation(cid), { once: true });
  }, 8000);
  try {
    const data = prefetchedConversation && typeof prefetchedConversation === 'object'
      && prefetchedConversation.cid === cid && prefetchedConversation.conversation?.id === cid
      ? prefetchedConversation : await api(conversationUrl({ cid, action: 'messages' }), { method: 'GET', signal: operation.signal });
    if (!operation.current()) return;
    if (_loadConvTimer) { clearTimeout(_loadConvTimer); _loadConvTimer = null; }
    const liveStream = document.querySelector('.message-stream');
    if (!liveStream) return;
    liveStream.innerHTML = '';
    const loadedMessages = [];
    (data?.messages || []).forEach((m) => {
      const canonical = m.role === 'assistant'
        ? canonicalTutorMessage(m, { surface: 'chat', language: state.nativeLanguage })
        : null;
      const content = m.role === 'assistant'
        ? canonical.content
        : normalizeChatText(m.content || '', { trim: false });
      const b = createBubble({
        messageKey: m.id || (m.turnId ? `${m.turnId}:${m.role}` : `legacy:${loadedMessages.length}`),
        role: m.role || 'assistant',
        content,
        engine: m.engine,
        tokenize: m.role === 'assistant',
        persona: state.persona,
        grammarCtx: m.role === 'assistant' ? {
          language: state.language,
          nativeLanguage: state.nativeLanguage,
          level: state.level,
          conversationId: state.conversationId,
        } : null,
      });
      liveStream.appendChild(b.el);
      if (m.role === 'user' && ['stopped', 'failed'].includes(m.turnStatus)) {
        appendTurnMarker(m.turnStatus === 'failed' ? 'interrupted' : 'stopped');
      }
      if (canonical?.correction) {
        b.setCorrection(renderCorrection({
          original: canonical.correction.before,
          corrected: canonical.correction.after,
          note: canonical.correction.note,
          language: canonical.correction.language,
        }));
      }
      if (canonical?.suggestions?.length) {
        const qr = createQuickReplies(canonical.suggestions, (reply) => {
          activeComposer?.set?.(reply);
          if (activeComposer) sendMessage(reply, activeComposer);
        });
        if (qr) b.setQuickReplies(qr);
      }
      const loaded = {
        id: b.el.dataset.messageKey,
        role: m.role,
        content,
        turnId: m.turnId || '',
        ...(m.turnStatus ? { turnStatus: m.turnStatus } : {}),
        ...(canonical ? {
          correction: canonical.correction,
          suggestions: canonical.suggestions,
          completionStatus: canonical.completionStatus,
        } : {}),
      };
      state.messages.push(loaded);
      loadedMessages.push({ ...loaded, source: m.source || 'chat' });
    });
    const restoredRun = data?.practiceRun;
    const reboundPrompt = conversationStore.get()?.activePrompt;
    const hasRebound = reboundPracticeRunId && reboundPrompt?.practiceRunId === reboundPracticeRunId
      && reboundPrompt.practiceSurface === 'text' && conversationStore.get()?.conversationId === cid;
    if (hasRebound) {
      // The mode transition already created the new trusted run. The saved
      // conversation still references its previous run until the next turn.
      state.activePrompt = reboundPrompt;
    } else if (restoredRun && ['started', 'active'].includes(restoredRun.status)) {
      const catalogPrompt = state.prompts.find((prompt) => prompt.id === restoredRun.promptId) || {
        id: restoredRun.promptId,
        category: restoredRun.category || '',
        skill: restoredRun.skill || '',
      };
      state.activePrompt = {
        ...catalogPrompt,
        practiceRunId: restoredRun.practiceRunId,
        originPracticeId: restoredRun.originPracticeId || '',
        ...(restoredRun.teaching ? { teaching: restoredRun.teaching } : {}),
        practiceSurface: restoredRun.surface || '',
        practiceStatus: restoredRun.status,
        practiceTurnCount: restoredRun.turnCount || 0,
        completionRule: restoredRun.completionRule || catalogPrompt.completionRule || null,
      };
    } else {
      state.activePrompt = null;
    }
    conversationStore.set({
      conversationId: cid,
      language: data?.conversation?.language || state.language,
      nativeLanguage: hasRebound ? state.nativeLanguage : data?.conversation?.nativeLanguage || state.nativeLanguage,
      level: hasRebound ? state.level : data?.conversation?.level || state.level,
      mode: data?.conversation?.mode || state.mode,
      activePrompt: state.activePrompt,
    });
    conversationStore.setMessages(loadedMessages);
    renderPendingVoiceReply(chatRoot);
    scrollToBottom();
  } catch {
    if (!operation.current()) return;
    if (_loadConvTimer) { clearTimeout(_loadConvTimer); _loadConvTimer = null; }
    const errStream = document.querySelector('.message-stream');
    if (!errStream) return;
    errStream.innerHTML = `
      <li class="muted chat-load-retry">
        <p role="alert">${t('common.error') || 'Error'}</p>
        <button type="button" class="btn btn-ghost btn-sm" data-act="chat-load-retry">${t('common.retry') || 'Retry'}</button>
      </li>`;
    errStream.querySelector('[data-act="chat-load-retry"]')?.addEventListener(
      'click', () => loadConversation(cid, reboundPracticeRunId), { once: true },
    );
  }
}

export async function mount(root, params = {}) {
  resetChatWork();
  chatRoot = root;
  followingLatest = true;
  if (state.promptsOpen && state.promptsRoot) dismissPrompts(state.promptsRoot, 'route-change');
  try { state.abortController?.abort(); } catch {}
  activeComposer?.destroy?.();
  activeComposer = null;
  cleanupChatOverlays();
  convList?.destroy?.();
  convList = null;

  mountController?.abort();
  mountController = new AbortController();
  const signal = mountController.signal;

  // Paint navigation/settings immediately. The composer is created only once
  // profile identity and entitlement defaults have resolved.
  root.innerHTML = shellHTML();
  root.querySelector('.message-stream').innerHTML = skeletonHTML({ kind: 'block', count: 2, height: '52px' });
  prepareUiPrimitives(['drawer', 'dialog']);
  const profilePrefs = await loadLearnerProfilePrefs();
  if (signal.aborted) return;
  state.nativeLanguage = pickAllowed(getLang(), 'es');
  if (profilePrefs) {
    if (profilePrefs.targetLanguage) state.language = pickAllowed(profilePrefs.targetLanguage, state.language);
    if (profilePrefs.nativeLanguage) state.nativeLanguage = pickAllowed(profilePrefs.nativeLanguage, state.nativeLanguage);
    if (profilePrefs.level) state.level = normalizeLevel(profilePrefs.level, state.level);
  }

  if (params.lang) state.language = pickAllowed(String(params.lang).slice(0, 5), state.language);
  if (params.level) state.level = normalizeLevel(params.level, state.level);
  state.activeLesson = null;
  state.lessonAttempt = null;
  state.lessonCourseContext = null;
  state.lessonTurns = 0;
  state.lessonStartedAt = 0;
  state.lessonGrade = null;
  state.lessonLastGradedMessageIndex = -1;
  state.lessonPendingGrade = null;
  state.lessonGrading = false;
  state.lessonCompleting = false;
  const requestedMode = params.chatMode || params.mode;
  if (isChatMode(requestedMode)) state.mode = requestedMode;
  state.persona = getStoredPersona();

  // Hand off / hand back from voice mode. If the conversation store already
  // has an active thread (the user came from voice2 via the "Continue in
  // chat" CTA), adopt its conversationId + messages so the chat view picks
  // up exactly where the voice session left off. Otherwise stamp this
  // chat's identity onto the store so a future voice handoff inherits it.
  const incoming = conversationStore.get();
  state.activePrompt = incoming.activePrompt && (!params.cid
    || params.cid === incoming.conversationId)
    && (!params.publicPracticeRebind || params.publicPracticeRebind === incoming.activePrompt.practiceRunId) ? incoming.activePrompt : null;
  if (!params.lang && incoming.language) state.language = pickAllowed(incoming.language, state.language);
  if (!params.level && incoming.level) state.level = normalizeLevel(incoming.level, state.level);
  if (incoming.nativeLanguage) state.nativeLanguage = pickAllowed(incoming.nativeLanguage, state.nativeLanguage);
  if (incoming.persona && !params.cid) state.persona = incoming.persona;
  if (incoming.conversationId) {
    state.conversationId = incoming.conversationId;
    if (Array.isArray(incoming.messages) && incoming.messages.length) {
      state.messages = incoming.messages.map((m) => ({ ...m }));
    }
  }
  state.language = pickAllowed(state.language, 'en');
  state.nativeLanguage = pickAllowed(state.nativeLanguage, 'es');
  const lockedLanguages = lockedTargetLanguagesForProfile(profilePrefs, state.nativeLanguage);
  if (lockedLanguages.includes(state.language)) {
    state.language = profilePrefs?.freeTargetLanguage || profilePrefs?.targetLanguage || pickPracticeTargetLanguage('en', state.nativeLanguage, 'en') || 'en';
  }
  state.language = pickPracticeTargetLanguage(state.language, state.nativeLanguage, 'en') || 'en';
  conversationStore.set({
    persona:        state.persona,
    language:       state.language,
    nativeLanguage: state.nativeLanguage,
    level:          state.level,
    mode:           state.mode,
    activePrompt:   state.activePrompt,
  });

  root.innerHTML = shellHTML();

  // Keep the prompt library modal usable with keyboard and assistive
  // technology. The underlying chat is inert while the sheet is open, and
  // Escape/Tab are handled here so the behavior is consistent across desktop,
  // mobile Safari, and browsers without native dialog focus management.
  root.addEventListener('keydown', (e) => {
    if (!state.promptsOpen) return;
    const sheet = root.querySelector('[data-slot="prompts-sheet"]');
    if (!sheet || sheet.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      dismissPrompts(root, 'escape');
      return;
    }
    if (e.key !== 'Tab') return;
    const focusable = [...sheet.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((el) => !el.hidden && el.getClientRects().length);
    if (!focusable.length) {
      e.preventDefault();
      sheet.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }, { signal });

  // Keyboard nav inside the message log. Bound once per mount so it tears
  // down with the DOM when the view unmounts.
  const messageStream = root.querySelector('.message-stream');
  if (messageStream) {
    bindMessageStreamKeyboard(messageStream);
    messageStream.addEventListener('scroll', () => {
      followingLatest = messageStream.scrollHeight - messageStream.scrollTop - messageStream.clientHeight < 120;
      const jump = root.querySelector('[data-act="jump-latest"]'); if (jump) jump.hidden = followingLatest;
    }, { signal, passive: true });
    messageStream.addEventListener('bubble:render', scrollToBottom, { signal });
  }
  root.querySelector('[data-act="jump-latest"]')?.addEventListener('click', () => scrollToBottom({ force: true }), { signal });
  root.addEventListener('change', (event) => {
    if (event.target.matches('[data-act="select-persona"]')) selectPersona(root, event.target.value);
    if (event.target.matches('[data-act="select-level"]')) selectLevel(root, event.target.value);
  }, { signal });

  // History sidebar (desktop) / drawer (mobile).
  convList = createConversationList({
    activeId: params.cid || null,
    getLanguage: () => state.language,
    onError: (err) => nonCritical(err, 'chat.convList.refresh'),
    onPick: (cid) => {
      historyOverlay?.close({ reason: cid ? 'conversation-selection' : 'new-chat' });
      loadConversation(cid);
    },
    onDismiss: () => {
      if (root.querySelector('.chat-shell-2026b')?.dataset.historyMode !== 'compact') return false;
      historyOverlay?.close({ reason: 'inner-control' });
      return true;
    },
  });
  bindChatOverlays(root, signal);
  convList.refresh().catch((err) => nonCritical(err, 'chat.convList.initialRefresh'));

  // Persona chip.
  renderPersonaChip(root);

  // Mode bar (segmented icon tabs).
  renderModeBar(root);
  const modeHost = root.querySelector('[data-slot="modes"]');
  modeHost.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="chat-mode-menu"]')) {
      toggleChatModeMenu(root);
      return;
    }
    const btn = e.target.closest('[data-mode]');
    if (!btn) return;
    setMode(btn.dataset.mode, root);
  });
  bindModeBarKeyboard(modeHost, root);

  // Lang picker (compact).
  const langPicker = createLangPicker({
    value: state.language || 'en',
    exclude: [state.nativeLanguage],
    compact: true,
    labels: languagePickerLabels(),
    showCourseAvailability: true,
    courseLanguages: window.__habla?.config?.courseV3?.targetLanguages || [],
    coursePreview: window.__habla?.config?.courseV3?.mode === 'preview',
    locked: lockedLanguages,
    onLocked: () => {
      showToast(t('support.unlockLanguagesToast') || 'Donate US$1+ (USD) to unlock AI practice in all 16 languages.', 'info');
      openSupportPage('chat_language_locked');
    },
    onChange: (v) => setChatLanguage(root, v),
  });
  langPicker.el.classList.add('chat-lang-picker');
  root.querySelector('[data-slot="lang"]').appendChild(langPicker.el);
  applyTargetLanguageAttrs(root);

  // Composer.
  const composer = createComposer({
    placeholder: t('chat.placeholder', { lang: getLanguageName(state.language) }) || `Message ${state.persona?.name || 'tutor'}…`,
    lang: state.language,
    onSubmit: (text) => sendMessage(text, composer),
    onStop: () => {
      // Stop button click while a stream is in flight — abort the controller
      // sendMessage created. The catch block in sendMessage handles cleanup.
      try { state.abortController?.abort(); } catch {}
    },
  });
  activeComposer = composer;
  const clipInput = document.createElement('input');
  clipInput.type = 'file';
  clipInput.accept = 'audio/*,video/*';
  clipInput.hidden = true;
  clipInput.addEventListener('change', () => {
    const file = clipInput.files?.[0];
    clipInput.value = '';
    if (file) handleClipCoachFile(file, composer).catch((err) => nonCritical(err, 'chat.clipCoach'));
  }, { signal });
  const switchToVoice = () => {
    trackEvent('chat_switch_to_voice', { persona: state.persona?.id, language: state.language });
    navigate('talk', courseContextParamsV3(mergeCourseContextV3(state.lessonCourseContext || {}, {
      targetLanguage: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      source: state.lessonCourseContext?.source || 'chat',
    }), {
      mode: 'voice',
      promptId: state.activePrompt?.id,
      topic: state.activePrompt?.topic,
      ...(state.activePrompt?.curriculum?.topicId ? { topicId: state.activePrompt.curriculum.topicId } : {}),
    }));
  };
  root.addEventListener('click', (event) => {
    if (event.target.closest('[data-act="lesson-voice"]')) switchToVoice();
  }, { signal });
  composer.setQuickActions([
    {
      label: t('chat.switchToVoice') || 'Voice',
      iconHtml: '<i class="fa-solid fa-microphone-lines" aria-hidden="true"></i>',
      onClick: switchToVoice,
    },
    {
      label: t('chat.mic') || 'Dictate',
      iconHtml: '<i class="fa-solid fa-microphone" aria-hidden="true"></i>',
      onClick: () => composer.el.querySelector('.mic-btn')?.click(),
    },
    {
      label: t('chat.prompts.title') || 'Prompts',
      iconHtml: svgIcon('layers', { size: 18 }),
      onClick: () => {
        loadPrompts(root).catch((err) => nonCritical(err, 'chat.prompts.quickAction'));
        setPromptsOpen(root, true);
      },
    },
    {
      label: t('chat.clipCoach') || 'Clip Coach',
      iconHtml: '<i class="fa-solid fa-film" aria-hidden="true"></i>',
      onClick: () => clipInput.click(),
    },
    { label: t('chat.translate') || 'Translate', iconHtml: svgIcon('translate'), onClick: () => composer.insert('Translate this to ' + getLanguageName(state.language) + ': ') },
    { label: t('chat.explain') || 'Explain', iconHtml: svgIcon('explain'), onClick: () => composer.insert('Explain this: ') },
    { label: t('chat.correct') || 'Fix grammar', iconHtml: svgIcon('correct'), onClick: () => composer.insert('Fix the grammar of this sentence: ') },
    {
      label: t('chat.playAsGame') || 'Play as game',
      iconHtml: '<i class="fa-solid fa-gamepad" aria-hidden="true"></i>',
      onClick: () => {
        trackEvent('chat_play_as_game', { language: state.language, level: state.level });
        navigate('games', { mode: 'chat-quest', source: 'chat', lang: state.language, level: state.level });
      },
    },
  ]);
  const composerHost = root.querySelector('.chat-composer-host');
  composerHost?.appendChild(clipInput);
  composerHost?.appendChild(composer.el);

  loadPrompts(root).then((prompts) => {
    if (!params.promptId) return;
    if (state.activePrompt?.id === params.promptId && state.activePrompt.practiceRunId) return;
    const match = prompts.find((prompt) => prompt.id === params.promptId);
    if (match) usePrompt(root, match, 'text', composer);
  }).catch((err) => nonCritical(err, 'chat.prompts.initial'));

  // Bubble action delegation.
  root.addEventListener('bubble:action', (e) => {
    const action = e.detail.action;
    const clickedText = normalizeSpeechText(e.detail.text || '', { trim: true });
    if (['translate', 'explain', 'correct'].includes(action)) {
      const bubble = e.target.closest('.bubble');
      const record = state.messages.find((message) => message.id === e.detail.messageKey || (!message.id && message.turnId && `${message.turnId}:${message.role}` === e.detail.messageKey));
      if (!record || (action === 'correct' ? record.role !== 'user' : record.role !== 'assistant')) return;
      showMessageHelp({ bubble, action, text: record.content, language: state.language, nativeLanguage: state.nativeLanguage,
        level: state.level, messageKey: e.detail.messageKey });
    } else if (action === 'speak') {
      const last = clickedText || state.messages.slice().reverse().find((m) => m.role === 'assistant')?.content;
      if (last) speak(last);
    } else if (action === 'shadow') {
      const last = clickedText || state.messages.slice().reverse().find((m) => m.role === 'assistant')?.content;
      if (last) shadowSpeech(last);
    } else if (action === 'game') {
      const last = clickedText || state.messages.slice().reverse().find((m) => m.role === 'assistant')?.content;
      if (last) conversationStore.appendMessage({ role: 'assistant', content: last, source: 'chat' });
      trackEvent('chat_bubble_game', { language: state.language, level: state.level });
      navigate('games', { mode: 'chat-quest', source: 'chat', lang: state.language, level: state.level });
    } else if (action === 'regenerate') {
      const lastUser = state.messages.slice().reverse().find((m) => m.role === 'user');
      if (lastUser) sendMessage(lastUser.content, composer, { reuseUser: true });
    } else if (action === 'save') {
      const last = clickedText || state.messages.slice().reverse().find((m) => m.role === 'assistant')?.content;
      if (last) {
        api('/api/vocab', {
          method: 'POST',
          body: {
            word: String(last).slice(0, 120),
            lemma: String(last).slice(0, 120),
            language: state.language,
            nativeTranslation: '',
            exampleSentence: String(last).slice(0, 500),
            partOfSpeech: 'phrase',
            sourceConversationId: state.conversationId || null,
            source: 'manual',
            sourceRole: 'tutor',
            sourceText: String(last).slice(0, 500),
            cefrLevel: state.level,
          },
        }).then((result) => showToast(
          result?.queued === true
            ? (t('common.queueDeferred', { n: 1 }) || 'Saved on this device and waiting to sync.')
            : (t('chat.savedToVocab') || 'Saved to your vocabulary list'),
          result?.queued === true ? 'info' : 'success',
        ))
          .catch(() => showToast(t('common.error'), 'error'));
      }
    }
  }, { signal });

  // Persona / level toggles + history toggle + tap-to-explain.
  root.addEventListener('click', (e) => {
    root.querySelectorAll('.bubble-actions-open').forEach((bubble) => {
      if (!bubble.contains(e.target)) { bubble.classList.remove('bubble-actions-open'); bubble.querySelector('[data-action-menu]')?.setAttribute('aria-expanded', 'false'); }
    });
    const settingsOpenTrigger = e.target.closest('[data-act="chat-settings-open"]');
    if (settingsOpenTrigger) {
      setChatSettingsOpen(root, true, settingsOpenTrigger);
      return;
    }
    if (e.target.closest('[data-act="chat-settings-close"]')) {
      setChatSettingsOpen(root, false, null, { reason: 'inner-control' });
      return;
    }
    const historyTrigger = e.target.closest('[data-act="toggle-history"]');
    if (historyTrigger) {
      settingsOverlay?.close({ reason: 'history-open', restoreFocus: false });
      historyOverlay?.toggle(historyTrigger);
      return;
    }
    if (e.target.closest('[data-act="complete-lesson"]')) {
      completeActiveLesson(root);
      return;
    }
    if (e.target.closest('[data-act="grade-lesson"]')) {
      gradeActiveLesson(root);
      return;
    }
    if (e.target.closest('[data-act="open-prompts"]')) {
      loadPrompts(root).catch((err) => nonCritical(err, 'chat.prompts.open'));
      setPromptsOpen(root, true, e.target.closest('[data-act="open-prompts"]'));
      return;
    }
    if (e.target.closest('[data-act="close-prompts"]')) {
      e.preventDefault();
      dismissPrompts(root, e.target.closest('.chat-prompts-backdrop') ? 'backdrop' : 'control');
      return;
    }
    const promptUse = e.target.closest('[data-prompt-use]');
    if (promptUse) {
      const index = Number(promptUse.dataset.promptIndex);
      usePrompt(root, state.prompts?.[index], promptUse.dataset.promptUse, composer);
      return;
    }
    const startBtn = e.target.closest('[data-quickstart]');
    if (startBtn) {
      const text = startBtn.dataset.quickstart;
      if (text) {
        composer.set(text);
        sendMessage(text, composer);
      }
      return;
    }
    const wt = e.target.closest('.word-token');
    if (!wt) return;
    const bubble = wt.closest('.bubble-assistant') || wt.closest('.bubble');
    if (!bubble) return;
    const sentence = (wt.closest('p, li, div')?.innerText || '').slice(0, 200);
    showWordPopover(wt, {
      word: wt.dataset.word,
      contextSentence: sentence,
      language: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      conversationId: state.conversationId,
    });
  }, { signal });

  // Lesson mode is route context, not a learner-authored chat turn. The server
  // resolves stable course content privately when the learner sends a message.
  if (params.lessonId) {
    const lessonCurrent = operations.capture();
    state.lessonStartedAt = Date.now();
    state.lessonCourseContext = mergeCourseContextV3(parseCourseContextV3(params), {
      targetLanguage: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      lessonId: params.lessonId,
      source: params.source || 'lesson',
    });
    state.activeLesson = {
      id: params.lessonId,
      unitIndex: Number(params.unit || 0),
      lessonIndex: Number(params.lesson || 0),
      topicId: params.topicId || null,
      title: t('chat.lesson.title') || 'Guided lesson',
      unitTitle: t('plan.title') || 'Lesson path',
      type: 'conversation',
    };
    renderLessonBanner(root);
    if (String(params.preview || '') !== 'true') {
      api('/api/lessons?action=start', {
        method: 'POST',
        body: {
          ...courseContextParamsV3(state.lessonCourseContext),
          unitIndex: Number(params.unit || 0),
          lessonIndex: Number(params.lesson || 0),
          courseContext: state.lessonCourseContext,
        },
      }).then((attempt) => {
        if (signal.aborted || !lessonCurrent() || !state.activeLesson || state.activeLesson.id !== params.lessonId) return;
        state.lessonAttempt = attempt;
        state.lessonCourseContext = mergeCourseContextV3(state.lessonCourseContext, { lessonAttemptId: attempt.attemptId });
        state.lessonLastGradedMessageIndex = latestLearnerAnswerRecord().index;
        renderLessonBanner(root);
      }).catch((err) => {
        if (signal.aborted || !lessonCurrent()) return;
        nonCritical(err, 'chat.lessons.start');
        showToast(t('common.error') || 'Could not start the lesson. Try again.', 'error');
        renderLessonBanner(root);
      });
    }

    // Fetch display metadata without fabricating an invisible learner prompt.
    const lessonQuery = new URLSearchParams({
      id: params.lessonId,
      language: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      ...(params.contentId ? { contentId: params.contentId } : {}),
      ...(params.contentVersion ? { contentVersion: params.contentVersion } : {}),
    });
    api(`/api/lessons?${lessonQuery.toString()}`, { method: 'GET' })
      .then((resp) => {
        if (signal.aborted || !lessonCurrent()) return;
        const lesson = resp?.lesson;
        if (lesson) state.activeLesson = { ...state.activeLesson, ...lesson };
        renderLessonBanner(root);
        // The learner's first visible turn remains learner-authored. Reviewed
        // lesson guidance is resolved privately by /api/chat from this context.
      })
      .catch((err) => {
        if (signal.aborted || !lessonCurrent()) return;
        nonCritical(err, 'chat.lessons.detail');
        renderLessonBanner(root);
      });
  } else if (params.cid) {
    loadConversation(params.cid, params.publicPracticeRebind, params.publicPracticeConversation);
  } else if (incoming.conversationId && incoming.messages?.length) {
    loadConversation(incoming.conversationId, '', { cid: incoming.conversationId,
      conversation: { id: incoming.conversationId, language: state.language, nativeLanguage: state.nativeLanguage, level: state.level, mode: state.mode },
      messages: incoming.messages,
      practiceRun: incoming.activePrompt?.practiceRunId ? { ...incoming.activePrompt, promptId: incoming.activePrompt.id,
        status: incoming.activePrompt.practiceStatus, surface: incoming.activePrompt.practiceSurface } : null });
  } else {
    greet(root);
  }
  renderPendingVoiceReply(root);
  const unsubscribePendingVoice = conversationStore.subscribe(() => renderPendingVoiceReply(root));
  signal.addEventListener('abort', unsubscribePendingVoice, { once: true });

  pageEnter(root).catch(() => {});
  composer.focus();
}

async function handleClipCoachFile(file, composer) {
  if (!file) return;
  const operation = operations.begin('clip');
  showToast(t('chat.clipCoachLoading') || 'Transcribing clip...', 'info');
  let result;
  try {
    result = await transcribeClip(file, { language: state.language, signal: operation.signal });
  } catch (error) {
    if (!operation.current()) return;
    if (error?.code === 'clip_too_large') showToast(t('chat.clipCoachTooLarge') || 'Clip must be under 25 MB.', 'error');
    else if (error?.code === 'video_transcription_disabled') showToast(t('chat.clipCoachUnsupported') || 'Video transcription is not enabled. Choose an audio clip instead.', 'info');
    else showToast(t('chat.clipCoachUnsupported') || 'Choose a short audio or video clip.', 'error');
    return;
  }
  if (!operation.current()) return;
  const phrases = suggestClipPhrases(result, 3);
  if (!phrases.length) {
    showToast(t('chat.clipCoachEmpty') || 'No clear speech found in that clip.', 'error');
    return;
  }
  const prompt = buildClipCoachPrompt({
    phrases,
    languageName: getLanguageName(state.language),
    level: state.level,
  });
  composer?.set?.(prompt);
  trackEvent('chat_clip_coach_ready', { language: state.language, level: state.level, mime: file.type || '' });
  showToast(t('chat.clipCoachReady') || 'Clip transcript is ready in the composer.', 'success');
}

async function playChatSpeech(text, timestamps = false) {
  const speechText = normalizeSpeechText(text, { trim: true });
  if (!speechText) return;
  const operation = operations.begin('speech');
  state.audioHandle?.stop?.();
  state.audioHandle = null;
  const language = state.language;
  try {
    const response = await apiBinary('/api/tts', { text: speechText, language, personaId: state.persona?.id,
      ...(timestamps ? { timestamps: true } : {}), latencyMode: 'low' }, { timeoutMs: 30000, signal: operation.signal });
    if (!operation.current()) { response.body?.cancel?.().catch(() => {}); return; }
    const onAudioReady = (_audio, stop) => {
      if (!operation.current() || operation.signal.aborted) { stop(); return; }
      operation.signal.addEventListener('abort', stop, { once: true });
    };
    const handle = await (timestamps ? playAudioStreamWithTimestamps : playAudioStream)(response, { onAudioReady });
    if (!operation.current() || operation.signal.aborted) { handle?.stop?.(); return; }
    state.audioHandle = handle;
    if (timestamps && handle) {
      trackEvent('chat_shadow_started', { language, level: state.level });
      showToast(t('chat.shadowStarted') || 'Shadowing started.', 'info');
    }
  } catch {
    if (!operation.current() || operation.signal.aborted) return;
    showToast(t('karaoke.ttsError') || 'Could not play audio.', 'error');
  }
}
async function speak(text) { return playChatSpeech(text); }
async function shadowSpeech(text) { return playChatSpeech(text, true); }

function quickStartPrompts() {
  const langName = getLanguageName(state.language);
  return [
    { icon: 'fa-mug-hot', key: 'chat.qs.coffee', fallback: `Order coffee in ${langName}` },
    { icon: 'fa-suitcase', key: 'chat.qs.travel', fallback: 'Travel small talk' },
    { icon: 'fa-book-open', key: 'chat.qs.grammar', fallback: 'Grammar tip' },
    { icon: 'fa-comments', key: 'chat.qs.daily', fallback: 'Daily check-in' },
  ].map((item) => {
    const label = t(item.key) || item.fallback;
    // Keep the learner-visible user bubble localized. These are ordinary
    // custom messages (no curriculum credit); catalog prompts use a
    // server-owned practice run for their private mission instructions.
    return { icon: item.icon, label, text: label };
  });
}

function greet(root) {
  const stream = root?.querySelector?.('.message-stream') || document.querySelector('.message-stream');
  if (!stream || stream.children.length) return;
  const tutorName = state.persona?.name || t('chat.defaultPersonaName') || 'Tutor';
  // Native-language greeting in every supported target language.
  // Tone matches each i18n stub's register (de uses du, ja/ko stay polite,
  // ar uses MSA). Falls back to English on unrecognised codes.
  const greetingMap = {
    es: `¡Hola! Soy ${tutorName}. ¿Sobre qué quieres practicar hoy?`,
    en: `Hi! I'm ${tutorName}. What would you like to practice today?`,
    pt: `Oi! Sou ${tutorName}. O que você quer praticar hoje?`,
    fr: `Salut ! Je suis ${tutorName}. Que veux-tu pratiquer aujourd'hui ?`,
    it: `Ciao! Sono ${tutorName}. Cosa vuoi praticare oggi?`,
    de: `Hallo! Ich bin ${tutorName}. Was möchtest du heute üben?`,
    ja: `こんにちは！${tutorName}です。今日は何を練習しましょうか？`,
    zh: `你好！我是${tutorName}。今天想练习什么？`,
    ko: `안녕하세요! 저는 ${tutorName}이에요. 오늘 무엇을 연습하고 싶나요?`,
    ar: `مرحبًا! أنا ${tutorName}. ماذا تريد أن تتدرب عليه اليوم؟`,
    hi: `नमस्ते! मैं ${tutorName} हूँ। आज आप क्या अभ्यास करना चाहेंगे?`,
    nl: `Hoi! Ik ben ${tutorName}. Wat wil je vandaag oefenen?`,
    pl: `Cześć! Jestem ${tutorName}. Co chcesz dzisiaj poćwiczyć?`,
    tr: `Merhaba! Ben ${tutorName}. Bugün ne çalışmak istersin?`,
    id: `Halo! Saya ${tutorName}. Apa yang ingin kamu latih hari ini?`,
    ru: `Привет! Я ${tutorName}. Что ты хочешь сегодня потренировать?`,
  };
  const teaching = beginnerTeaching({ level: state.level, language: state.language, nativeLanguage: state.nativeLanguage });
  const intro = teaching?.currentPhrase.target || greetingMap[state.language] || `Hi! I'm ${tutorName}.`;

  const persona = state.persona || {};
  const prompts = teaching ? teaching.phraseSet.slice(0, 2).map((phrase) => ({
    text: phrase.target, label: `${phrase.target} · ${phrase.meaning}`, icon: 'fa-comment',
  })) : quickStartPrompts().slice(0, 2);
  const promptsHtml = prompts.map((p) => `
    <button type="button" class="chat-welcome-chip ui-ripple ui-haptic-press" data-quickstart="${escAttr(p.text)}">
      <span class="chat-welcome-chip-icon"><i class="fa-solid ${p.icon}" aria-hidden="true"></i></span>
      <span>${escAttr(p.label)}</span>
    </button>
  `).join('');

  const li = document.createElement('li');
  li.className = 'chat-welcome chat-welcome-minimal';
  li.innerHTML = `
    <div class="chat-welcome-card glass">
      <div class="chat-welcome-text">
        <span class="chat-welcome-eyebrow">
          <span aria-hidden="true">${personaIcon(persona.id)}</span>
          ${escAttr(persona.scene || (t('chat.welcomeEyebrow') || 'Practice with your tutor'))}
        </span>
        <p class="chat-welcome-title" lang="${escAttr(state.language)}" dir="auto">${escAttr(intro)}</p>
        <p class="chat-welcome-sub">${escAttr(teaching ? `${teaching.currentPhrase.meaning} · ${teaching.instruction}` : (t('chat.welcomeSub') || 'Tap a starter or just type to begin — I will match your level.'))}</p>
        <div class="chat-welcome-chips">${promptsHtml}</div>
      </div>
    </div>
  `;
  stream.appendChild(li);
}

function getLanguageName(code) {
  return (LANG_LIST.find((l) => l.code === code) || {}).name || code;
}

export function unmount() {
  resetChatWork();
  chatRoot = null;
  if (state.promptsOpen && state.promptsRoot) dismissPrompts(state.promptsRoot, 'unmount');
  cleanupChatOverlays();
  mountController?.abort();
  mountController = null;
  try { state.abortController?.abort(); } catch {}
  try { state.audioHandle?.stop?.(); } catch {}
  state.abortController = null;
  state.audioHandle = null;
  state.busy = false;
  if (_loadConvTimer) { clearTimeout(_loadConvTimer); _loadConvTimer = null; }
  activeComposer?.destroy?.();
  activeComposer = null;
  convList?.destroy?.();
  convList = null;
}
