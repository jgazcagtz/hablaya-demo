// Live Voice 2.0 — turn-based voice tutor over ElevenLabs STT/TTS + DeepSeek/GLM chat.
//
// Cinematic redesign (2026 overhaul):
//   - Pixar-quality persona portrait + audio-reactive aura/rim as centerpiece
//   - Apple-TV-style large live captions (toggleable)
//   - Persona carousel (replaces pill-style avatar picker for this view only)
//   - Pre-flight: language + level pickers shown before connecting
//   - Floating dock: mute · captions toggle · help · connect/end
//   - Tap-to-interrupt: tap the portrait while assistant is speaking -> stop audio
//
// Flow:
//   1. User mic is captured locally and segmented with a lightweight VAD
//      (300 ms silence timeout for faster turn detection).
//   2. Each utterance posts to /api/stt (ElevenLabs Scribe v2).
//   3. The transcript streams through /api/chat (DeepSeek voice task, GLM failover).
//   4. Sentence-level TTS: as each sentence boundary is detected in the
//      tutor SSE stream, TTS starts immediately via /api/tts (ElevenLabs)
//      with MSE playback. This pipelines LLM generation with audio playback
//      — the user hears the first sentence while later ones are still being
//      generated, cutting perceived latency by 50-70%.

import { api, apiStream, apiBinary } from '../api.js';
import { currentUser } from '../auth.js';
import { sseEvents } from '../lib/stream.js';
import { createCinemaStage } from '../components/cinemaStage.js';
// Rig-side cue enums — one copy shared with personaPortrait (already in
// this graph via cinemaStage), not a second literal set.
import { ACT_EMOTIONS, ACT_GESTURES } from '../components/personaPortrait.js';
import { createCaptionStream } from '../components/captionStream.js';
import { createPersonaCarousel } from '../components/personaCarousel.js';
import { createSessionSummary } from '../components/sessionSummary.js';
import { showToast } from '../components/toast.js';
import { skeletonHTML } from '../components/skeleton.js';
import { getStoredPersona } from '../lib/personas.js';
import { applyBackdrop } from '../lib/sceneBackdrops.js';
import { nonCritical } from '../lib/errors.js';
import { createLangPicker, LANG_LIST } from '../components/langPicker.js';
import { trackEvent } from '../lib/analytics.js';
import { pageEnter, celebrate } from '../lib/motion.js';
import { maybeShowSupportPrompt, openSupportPage } from '../lib/supporter.js';
import { t, getLang } from '/i18n/index.js';
import { navigate } from '../router.js';
import { uiState } from '../lib/uiState.js';
import { bindOverlay, prepareUiPrimitives } from '../lib/uiPrimitives.js';
import { conversationStore } from '../state/conversation.js';
import {
  canUsePracticeTargetLanguage,
  loadLearnerProfilePrefs,
  getCachedLearnerProfilePrefs,
  lockedTargetLanguagesForProfile,
  pickPracticeTargetLanguage,
  switchLearnerTargetLanguage,
} from '../lib/profilePrefs.js';
import { attachVad } from '../lib/speech.js';
import {
  courseContextParamsV3,
  detachCourseBindingV3,
  mergeCourseContextV3,
  parseCourseContextV3,
  resolveCourseReturnV3,
} from '../lib/courseContextV3.js';
import {
  canUseMSE,
  createTtsWebSocketSession,
  playAudioStream,
  playAudioStreamWithTimestamps,
  playTtsWebSocket,
} from '../lib/audio.js';
import { loadVoiceClipManifest, pickVoiceClip } from '../lib/voiceClips.js';
import { createRealtimeScribeClient } from '../lib/realtimeStt.js';
import { createVoiceAudioOutput } from '../lib/voiceAudioOutput.js';
import { beginnerTeaching } from '/lib/beginner-teaching.js';
import {
  createAudioWatchdogs,
  createPlaybackReceiptQueue,
  createSynthesizeAheadQueue,
  createRealtimeDeafnessGuard,
  createVoiceLatencyTracker,
  createVoiceSentenceChunker,
  createVoiceSpeechSegment,
  firstAudioBudgetMs,
} from '../lib/voiceTurnPipeline.js';
import {
  activeVoicePromptForTurn,
  normalizeTtsChunkForDuplicate,
  resolveVoiceModeForTurn,
  ttsChunkDuplicateReason,
  voiceTurnFingerprint,
} from '../lib/voiceNaturalness.js';
import { getLanguage, isAllowedLang, pickAllowed } from '/lib/languages.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS, friendlyCefrLevelLabel, friendlyLevelName, normalizeLevel } from '/lib/levels.js';
import { normalizeSpeechText, normalizeVisibleText } from '/lib/text-normalize.js';
import { experienceEnabled } from '../lib/experience.js';
import { normalizeVoicePreferences, resolveVoiceInteractionPolicy } from '/lib/interaction-policy.js';
import { analyserRms, createVoiceActivityTracker, createVoiceInterruptionGuard } from '../lib/voiceActivity.js';

let state = null;
let stage = null;
let captions = null;
let carousel = null;
let _voiceLangPicker = null;
let _moreControlsOverlay = null;
let _moreControlsDropdown = null;
let _moreControlsSelectHandler = null;

const LEVELS = HABLAYA_LEVELS;
const REALTIME_RECONNECT_LIMIT = 2;
const REALTIME_RECONNECT_WINDOW_MS = 20_000;
const DUPLICATE_FINAL_SUPPRESS_MS = 8_000;
const DUPLICATE_TURN_SUPPRESS_MS = 8_000;
const REALTIME_AUDIO_MAX_BYTES = 1_500_000;
const REALTIME_RETRY_COOLDOWN_MS = 45_000;
const VOICE_TURN_HARD_TIMEOUT_MS = 180_000;
// Pronunciation scoring follows every structured voice mode — the server
// accepts them all. Only free conversation stays exempt: there is no target
// sentence to score against, and inventing one would be noise.
const PRONUNCIATION_SKIP_MODES = new Set(['free_talk']);
const BILINGUAL_STT_MODES = new Set(['free_talk', 'a0_survival', 'listen_answer', 'roleplay_quest', 'story_relay', 'clarify_confirm', 'explain_compare']);
// canUseMSE() is the single MediaSource gate: iOS 17.1+ ships window.MediaSource
// but WebKit cannot stream raw audio/mpeg through it, so those clients must take
// the buffered budget/chunker instead of inheriting the desktop MSE ones.
// Without MediaSource (iPhone Safari) playback buffers a whole segment before
// first sound; firstAudioBudgetMs() raises the budget for those clients.
function ttsFirstAudioBudgetMs() {
  return firstAudioBudgetMs({ hasMediaSource: canUseMSE() });
}
// First-BYTE budget for the /api/tts fetch itself, uniform for every client:
// under load the server may need >5 s to answer — even with a 429 — and the
// audio-presentation watchdog (5 s MSE / 12 s buffered) only arms afterwards.
const V2_TTS_FIRST_BYTE_BUDGET_MS = 12_000;
// Budget degradation (2026-11-29 outage): typed 429s open ONE window that
// skips provider requests and speaks segments with the device voice. The
// guard lives in the dynamic browserTts chunk — the Talk voice graph sits
// ~0.5 KiB under its 223 KiB gzip budget and cannot absorb the guard's bytes.
let _ttsDegradation = false;
async function ttsDegradation() {
  if (_ttsDegradation !== false) return _ttsDegradation;
  try {
    const browserTts = await import('../lib/browserTts.js');
    _ttsDegradation = browserTts.createTtsDegradationGuard({ getState: () => state, showToast, t, trackEvent }) || null;
  } catch { _ttsDegradation = null; }
  return _ttsDegradation;
}
const V2_TTS_WEBSOCKET_READY_BUDGET_MS = 1_200;
const NATIVE_AUDIO_READY_GRACE_MS = 200;
const VOICE_FEEDBACK_FAMILIES = new Set([
  'none', 'grammar', 'agreement', 'tense', 'word_order', 'vocabulary',
  'lexical_precision', 'pronunciation', 'register', 'pragmatics',
  'meaning', 'fluency', 'other',
]);
const VOICE_FEEDBACK_TYPES = new Set([
  'none', 'supportive_recast', 'short_contrast', 'uptake_prompt',
  'delayed_feedback', 'outcome_interrupt',
]);
const VOICE_UPTAKE_VALUES = new Set(['not_observed', 'attempted', 'repaired', 'repeated']);

const playbackReceiptQueue = createPlaybackReceiptQueue({
  send: sendPlayedVoiceReceipt,
  retryDelaysMs: [0, 200, 600, 1200],
  onError: (error) => nonCritical(error, 'voice2.playback.confirm'),
});

function newOpaqueId(prefix) {
  if (globalThis.crypto?.randomUUID) return `${prefix}-${globalThis.crypto.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function countLearnerWords(text, language) {
  const value = String(text || '').trim();
  if (!value) return 0;
  try {
    if (globalThis.Intl?.Segmenter) {
      const segmenter = new Intl.Segmenter(language || 'en', { granularity: 'word' });
      return [...segmenter.segment(value)].filter((part) => part.isWordLike).length;
    }
  } catch { /* whitespace fallback */ }
  if (['ja', 'zh', 'ko'].includes(String(language || '').slice(0, 2))) {
    return Array.from(value.replace(/[\s\p{P}\p{S}]/gu, '')).length;
  }
  return value.split(/\s+/).filter(Boolean).length;
}

function languagePickerLabels() {
  return {
    searchPlaceholder: t('langPicker.searchPlaceholder') || 'Search languages...',
    searchLabel: t('langPicker.searchLabel') || 'Search languages',
    noMatches: t('langPicker.noMatches') || 'No languages match "{query}".',
    voiceReady: t('langPicker.voiceReady') || 'Voice ready',
    toneBeta: t('langPicker.toneBeta') || 'Tone beta',
    chooseLanguage: t('voice2.targetLang') || 'I want to speak',
    lockedUnlock: t('support.unlockLanguagesShort') || 'Unlock all',
  };
}

function freshState() {
  return {
    language: pickAllowed(uiState.getVoice2Lang() || 'en', 'en'),
    nativeLanguage: pickAllowed(getLang(), 'es'),
    restoredNativeLanguage: null,
    voicePreferences: normalizeVoicePreferences(),
    activityTracker: createVoiceActivityTracker(),
    interruptionGuard: createVoiceInterruptionGuard(),
    inputMonitorRaf: null,
    inputMonitorSource: null,
    ttsDegraded: null,
    browserTtsUnavailableNotified: false,
    pushToTalkHeld: false,
    interruptionPreRoll: false,
    lockedLanguages: [],
    level: normalizeLevel(uiState.getVoice2Level() || DEFAULT_LEVEL),
    persona: getStoredPersona(),
    pc: null,
    dc: null,
    micStream: null,
    vad: null,
    mediaRecorder: null,
    mediaChunks: [],
    realtimeStt: null,
    realtimeSttStarting: false,
    realtimeSttUnavailable: false,
    realtimeSttStandby: false,
    realtimeRetryAtMs: 0,
    deafnessGuard: createRealtimeDeafnessGuard(),
    realtimeReconnects: 0,
    realtimeReconnectWindowAt: 0,
    realtimeLineOpen: false,
    realtimeAudioChunks: [],
    realtimeAudioBytes: 0,
    captureEpoch: 0,
    recordingEpoch: 0,
    lastRealtimePartialAtMs: 0,
    lastDetectedInputLanguage: '',
    sttMode: 'fallback',
    activeLanguageSegmentId: 0,
    personaSegmentId: 0,
    pendingLanguageSwitch: null,
    languageSwitchNeedsReconcile: false,
    lastRealtimeCommitText: '',
    lastRealtimeCommitAt: 0,
    lastSettledTurnText: '',
    lastSettledTurnAt: 0,
    activeTurnKey: '',
    activeTurnStartedAt: 0,
    lastSubmittedTurnKey: '',
    lastSubmittedTurnAt: 0,
    lastSettledTurnKey: '',
    remoteAudioEl: null,
    remoteAnalyserBinding: null,
    sessionInfo: null,
    activeAudio: null,
    activeAudioStop: null,
    turnController: null,
    transcriptionController: null,
    lastTtsErrorAt: 0,
    voiceBusy: false,
    recording: false,
    discardRecording: false,
    recordingStartedAt: 0,
    connecting: false,
    connected: false,
    ending: false,
    startedAt: null,
    voiceSessionId: null,
    sessionStartPromise: null,
    sessionCompletionPromise: null,
    lessonAttemptPromise: null,
    lessonAttempt: null,
    lessonEvidence: null,
    timerId: null,
    minuteExtenderId: null,
    turns: 0,
    userWords: 0,
    transcripts: [],
    pendingUserItem: null,
    pendingAssistantItem: null,
    muted: false,
    audioContext: null,
    audioActivationRequired: false,
    audioOutput: null,
    audioRecoveryRequired: false,
    remoteAnalyserSources: new WeakMap(),
    captionsOn: uiState.getCaptionsOn(),
    captionMode: uiState.getCaptionBilingual?.() || 'target',
    setupOpen: false,
    visualState: 'idle',
    activePrompt: null,
    activePromptExplicit: false,
    courseContext: {},
    ttsWebSocketTokenPromise: null,
    ttsWebSocketStatusPromise: null,
    ttsWebSocketStatusLoaded: false,
    ttsWebSocketEnabled: false,
    ttsWebSocketUnavailable: false,
    rolloutLowLatencyV2: false,
    rolloutBilingualV2: false,
    pendingLatencySummary: null,
    activeLatencySummary: null,
    activeVoiceTurnContext: null,
    lastVoiceTarget: null,
    upgradedPhrase: '',
    sessionOpenerState: null,
    lifecyclePaused: false,
    wakeLock: null,
    sessionFailureCode: '',
    realtimeFallbacks: 0,
    ttsErrorCount: 0,
    minFirstAudioMs: null,
    lifecycleParks: 0,
    voicePronunciationScores: [],
    voicePronunciationPromises: [],
  };
}

function languageMenuHTML() {
  return LANG_LIST.filter((lang) => lang.code !== state.nativeLanguage).map((lang) => {
    const dir = lang.rtl ? ' dir="rtl"' : '';
    const locked = state.lockedLanguages?.includes(lang.code);
    const checked = lang.code === state.language ? ' checked' : '';
    return `
      <wa-dropdown-item slot="submenu" type="checkbox" value="language:${lang.code}" data-live-lang="${lang.code}" class="${locked ? 'is-locked' : ''}" lang="${lang.code}"${dir}${checked}${locked ? ' data-locked="1"' : ''}>
        <span slot="icon" class="voice2-menu-code">${escapeText(lang.code.toUpperCase())}</span>
        <strong>${escapeText(lang.name)}</strong>
        <small slot="details">${locked ? escapeText(t('support.unlockLanguagesShort') || 'Unlock all') : escapeText(lang.english)}</small>
      </wa-dropdown-item>
    `;
  }).join('');
}

function captionMenuHTML() {
  const modes = [
    ['target', t('voice2.captionsTarget') || 'Target'],
    ['target+native', t('voice2.captionsBilingual') || 'Target + native'],
    ['native', t('voice2.captionsNative') || 'Native'],
  ];
  return modes.map(([mode, label]) => {
    const checked = state.captionMode === mode ? ' checked' : '';
    return `
      <wa-dropdown-item slot="submenu" type="checkbox" value="captions:${mode}" data-caption-mode="${mode}"${checked}>
        <i slot="icon" class="fa-solid ${mode === 'target+native' ? 'fa-language' : 'fa-closed-captioning'}" aria-hidden="true"></i>
        <strong>${escapeText(label)}</strong>
      </wa-dropdown-item>
    `;
  }).join('');
}

function languageName(code) {
  const lang = LANG_LIST.find((item) => item.code === code);
  return lang?.name || lang?.english || String(code || '').toUpperCase();
}

function voiceSettingsLine() {
  return `${languageName(state.language)} · ${friendlyCefrLevelLabel(state.level || DEFAULT_LEVEL)}`;
}

function shellHTML() {
  const levelPills = LEVELS.map((lv) => `
    <button type="button" class="voice2-pill voice2-pill-level ui-ripple ui-haptic-press ${lv === state.level ? 'active' : ''}" data-pre="level" data-code="${lv}" role="radio" aria-checked="${lv === state.level}" aria-label="${friendlyCefrLevelLabel(lv)}">
      <span class="level-pill-friendly">${friendlyLevelName(lv)}</span>
      <span class="level-pill-cefr">CEFR ${lv}</span>
    </button>
  `).join('');

  const personaName = state.persona?.name || t('voice2.defaultPersonaName') || 'Tutor';
  const personaTitle = state.persona?.title || state.persona?.role || '';
  const personaAccent = state.persona?.accent || '';

  return `
    <div class="voice2-shell cinema voice2-shell-2026 ${experienceEnabled() ? 'voice2-focused' : ''} voice-surface tw:mx-auto tw:w-full tw:max-w-7xl tw:min-w-0 tw:overflow-hidden" data-density="ultra-minimal" data-state="idle" data-captions="${state.captionsOn ? 'on' : 'off'}" data-setup="${state.setupOpen ? 'expanded' : 'collapsed'}" data-persona-carousel="collapsed">
      <div class="cinema-backdrop" aria-hidden="true"></div>
      <div class="cinema-ambient" aria-hidden="true"></div>

      <header class="voice2-header glass minimal">
        <button type="button" class="icon-btn voice2-back ui-ripple ui-haptic-press" data-act="back" aria-label="${t('common.back') || 'Back'}">
          <i class="fa-solid fa-chevron-left"></i>
        </button>
        <div class="voice2-header-mid">
          <div class="voice2-pair"><span data-slot="pair"></span></div>
          <div class="voice2-status" data-slot="status">
            <span class="status-dot" aria-hidden="true"></span>
            <span class="status-label" data-i18n="voice2.idle">${t('voice2.idle') || 'Ready'}</span>
          </div>
        </div>
        <div class="voice2-header-actions">
          <div class="voice2-timer" data-slot="timer" aria-label="${t('voice2.elapsed') || 'Elapsed time'}">00:00</div>
        </div>
      </header>

      <section class="cinema-stage" data-slot="stage"></section>

      <section class="voice2-tap-hint" data-slot="tap-hint" aria-hidden="true">
        <span class="voice2-tap-ring"></span>
        <span class="voice2-tap-label">${t('voice2.tapToInterrupt') || 'Tap to interrupt'}</span>
      </section>

      <section class="caption-stream" data-slot="captions"></section>
      <div class="sr-only" data-slot="voice-live" role="status" aria-live="polite" aria-atomic="true"></div>

      <section class="voice2-preflight voice2-preflight-2026 voice2-setup-surface" data-slot="preflight" data-setup="${state.setupOpen ? 'expanded' : 'collapsed'}" aria-label="${t('voice2.setupTitle') || 'Voice setup'}">
        <div id="voice2-setup-sheet" class="voice2-preflight-card voice2-setup-sheet glass ui-tilt" data-slot="setup-sheet" ${state.setupOpen ? '' : 'hidden'}>
          <div class="voice2-persona-preview" data-slot="persona-preview">
            <span class="voice2-persona-eyebrow">${t('voice2.personaWith') || 'With'}</span>
            <strong class="voice2-persona-name" data-slot="persona-name">${escapeText(personaName)}</strong>
            <button type="button" class="voice2-setup-close ui-ripple ui-haptic-press" data-act="setup-close" aria-label="${t('common.dismiss') || 'Close'}">
              <i class="fa-solid fa-xmark" aria-hidden="true"></i>
            </button>
            <span class="voice2-persona-meta" data-slot="persona-meta">${escapeText([personaTitle, personaAccent].filter(Boolean).join(' · '))}</span>
          </div>
          <section class="persona-carousel-host" data-slot="personas">
            ${skeletonHTML({ kind: 'block', height: '120px' })}
          </section>
          <div class="voice2-preflight-row">
            <span class="voice2-preflight-label">
              <i class="fa-solid fa-globe" aria-hidden="true"></i>
              ${t('voice2.targetLang') || 'I want to speak'}
            </span>
            <div class="voice2-lang-picker-host" data-slot="voice-lang-picker"></div>
          </div>
          <div class="voice2-preflight-row">
            <span class="voice2-preflight-label">
              <i class="fa-solid fa-graduation-cap" aria-hidden="true"></i>
              ${t('voice2.level') || 'My level'}
            </span>
            <div class="voice2-pill-row" role="radiogroup" aria-label="${t('voice2.level') || 'Level'}">${levelPills}</div>
          </div>
          <p class="voice2-setup-helper">${t('voice2.levelHelper') || 'Keep your current level or choose the level you want the tutor to use today.'}</p>
          <button type="button" class="voice2-use-settings ui-ripple ui-haptic-press" data-act="setup-use">
            <i class="fa-solid fa-check" aria-hidden="true"></i>
            <span>${t('voice2.useSettings') || 'Use these settings'}</span>
          </button>
        </div>
      </section>

      <section class="ui-card voice2-prompt-card glass" data-slot="voice-prompt" hidden></section>

      ${experienceEnabled() ? `<section class="voice2-conversation-controls" data-slot="conversation-controls">
        <div class="voice2-learner-actions" hidden>
          <button type="button" data-act="voice-repeat">${t('voice2.repeat') || 'Repeat'}</button>
          <button type="button" data-act="voice-slower">${t('voice2.slower') || 'Slower'}</button>
          <button type="button" data-act="voice-help-answer">${t('voice2.helpAnswer') || 'Help me answer'}</button>
          <button type="button" data-act="voice-done">${t('voice2.doneSpeaking') || 'Done speaking'}</button>
        </div>
        <button type="button" data-act="voice-hold" aria-pressed="false" hidden>${t('voice2.holdToTalk') || 'Hold to talk'}</button>
        <details class="voice2-comfort-settings">
        <summary>${t('settings.title') || 'Settings'}</summary>
        <div class="voice2-comfort-settings-body">
        <label>${t('voice2.speechSpeed') || t('voice2.slower') || 'Speaking speed'}
          <select data-voice-pref="speechSpeed">
            <option value="">${t('voice2.levelDefault') || 'Level default'}</option>
            <option value="0.85">0.85×</option>
            <option value="0.92">0.92×</option>
            <option value="1">${t('voice2.normalSpeed') || 'Normal speed'}</option>
          </select>
        </label>
        <label>${t('voice2.thinkingTime') || 'Thinking time'}
          <select data-voice-pref="thinkingTimeMs">
            <option value="">${t('voice2.levelDefault') || 'Level default'}</option>
            <option value="1500">${t('voice2.moreTime') || 'More time'}</option>
            <option value="2500">${t('voice2.extraTime') || 'Extra time'}</option>
          </select>
        </label>
        <label>${t('voice2.inputMode') || 'Microphone mode'}
          <select data-voice-pref="inputMode">
            <option value="auto">${t('voice2.handsFree') || 'Hands-free'}</option>
            <option value="push-to-talk">${t('voice2.pushToTalk') || 'Push to talk'}</option>
          </select>
        </label>
        <button type="button" data-act="voice-reset-preferences">${t('voice2.levelDefault') || 'Level default'}</button>
        </div>
        </details>
      </section>` : ''}

      <p class="voice2-audio-display-note" data-slot="audio-note" role="status" hidden>${t('voice2.audioNotPlayed') || 'Audio not played'}</p>
      <section class="voice2-audio-recovery" data-slot="audio-recovery" hidden>
        <p role="status" aria-live="polite" data-slot="audio-recovery-status">${t('voice2.audioPaused') || 'Sound is paused. Tap to continue.'}</p>
        <button type="button" class="btn btn-primary" data-act="voice-resume-audio">${t('voice2.resumeAudio') || 'Tap to resume sound'}</button>
      </section>
      <footer class="voice2-dock floating voice2-dock-2026">
        <button type="button" class="dock-btn dock-cancel-recording ui-ripple ui-haptic-press" data-act="cancel-recording" aria-label="${t('voice2.cancelRecording') || 'Cancel recording and try again'}" title="${t('voice2.cancelRecording') || 'Cancel recording and try again'}" hidden>
          <i class="fa-solid fa-circle-stop" aria-hidden="true"></i>
        </button>
        <button type="button" class="dock-btn dock-end ui-ripple ui-haptic-press" data-act="end" aria-label="${t('voice2.end') || 'End call'}" title="${t('voice2.end') || 'End call'}" hidden>
          <i class="fa-solid fa-phone-slash" aria-hidden="true"></i>
        </button>
        <button type="button" class="dock-cta dock-connect ui-ripple ui-haptic-press" data-act="connect" aria-label="${t('voice2.connect') || 'Start live conversation'}" title="${t('voice2.connect') || 'Start live conversation'}">
          <span class="dock-cta-aura" aria-hidden="true"></span>
          <span class="dock-cta-ring" aria-hidden="true"></span>
          <i class="fa-solid fa-bolt" aria-hidden="true"></i>
          <span data-i18n="voice2.connect">${t('voice2.connect') || 'Start live conversation'}</span>
        </button>
        <wa-dropdown class="voice2-more-dropdown dock-more" data-slot="more-controls-menu" placement="top-end" distance="12">
          <button slot="trigger" type="button" class="dock-btn ui-ripple ui-haptic-press" data-act="more-controls" aria-label="${t('voice2.moreControls') || 'More controls'}" title="${t('voice2.moreControls') || 'More controls'}">
            <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
          </button>

          <wa-dropdown-item value="setup" data-act="setup-open" aria-controls="voice2-setup-sheet">
            <i slot="icon" class="fa-solid fa-sliders" aria-hidden="true"></i>
            <strong>${t('voice2.changeSettings') || 'Change settings'}</strong>
            <small slot="details" data-slot="settings-line">${escapeText(voiceSettingsLine())}</small>
          </wa-dropdown-item>

          <wa-dropdown-item value="language-menu" data-menu-submenu="language">
            <i slot="icon" class="fa-solid fa-globe" aria-hidden="true"></i>
            <strong>${t('voice2.changeLanguage') || 'Change language'}</strong>
            <small slot="details" data-slot="live-lang-code">${escapeText(state.language.toUpperCase())}</small>
            ${languageMenuHTML()}
          </wa-dropdown-item>

          <wa-dropdown-item type="checkbox" value="mute" data-act="mute"${state.muted ? ' checked' : ''}>
            <i slot="icon" class="fa-solid fa-microphone" aria-hidden="true"></i>
            <strong>${t('voice2.mute') || 'Mute mic'}</strong>
          </wa-dropdown-item>

          <wa-dropdown-item type="checkbox" value="captions" data-act="captions" class="${state.captionsOn ? '' : 'off'}"${state.captionsOn ? ' checked' : ''}>
            <i slot="icon" class="fa-solid ${state.captionsOn ? 'fa-closed-captioning' : 'fa-eye-slash'}" aria-hidden="true"></i>
            <strong>${t('voice2.captions') || 'Captions'}</strong>
          </wa-dropdown-item>

          <wa-dropdown-item value="caption-menu" data-menu-submenu="captions">
            <i slot="icon" class="fa-solid fa-language" aria-hidden="true"></i>
            <strong>${t('voice2.captionMode') || 'Caption mode'}</strong>
            ${captionMenuHTML()}
          </wa-dropdown-item>

          <wa-dropdown-item value="fullscreen" data-act="fullscreen-toggle">
            <i slot="icon" class="fa-solid fa-expand" aria-hidden="true"></i>
            <strong>${t('voice2.fullscreen') || 'Fullscreen'}</strong>
          </wa-dropdown-item>

          <wa-dropdown-item value="help" data-act="help">
            <i slot="icon" class="fa-solid fa-circle-question" aria-hidden="true"></i>
            <strong>${t('voice2.help') || 'How it works'}</strong>
          </wa-dropdown-item>
        </wa-dropdown>
      </footer>

      <div class="voice2-hint" data-slot="hint">
        <i class="fa-solid fa-circle-info" aria-hidden="true"></i>
        <span data-i18n="voice2.hint">${t('voice2.hint') || 'Speak naturally. Tap the portrait to interrupt — your tutor will listen.'}</span>
      </div>
    </div>`;
}

// Plain-text escaper for interpolation into HTML literals — used by the
// persona preview card for the persona's name/title/accent which come from
// data files but could in theory contain angle brackets.
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const escapeText = escapeHtml;

function promptTitle(prompt) {
  if (!prompt) return '';
  return (prompt.titleKey ? t(prompt.titleKey, prompt.titleVars || {}) : '') || prompt.title || '';
}

function promptHint(prompt) {
  if (!prompt) return '';
  return (prompt.nativeHintKey ? t(prompt.nativeHintKey, prompt.nativeHintVars || {}) : '') || prompt.nativeHint || '';
}

function promptDisplayText(prompt) {
  if (!prompt) return '';
  return (prompt.displayTextKey ? t(prompt.displayTextKey, prompt.displayVars || {}) : '')
    || prompt.targetPhrase
    || promptHint(prompt)
    || promptTitle(prompt);
}

function abandonVoicePracticeRun(reason = 'dismissed', language = state?.language) {
  const prompt = state?.activePrompt;
  if (!prompt?.practiceRunId || ['completed', 'abandoned', 'superseded'].includes(prompt.practiceStatus)) return;
  api('/api/practice-runs', {
    method: 'POST',
    quietErrors: true,
    body: {
      action: 'abandon',
      practiceRunId: prompt.practiceRunId,
      language,
      reason,
    },
  }).catch((err) => nonCritical(err, 'voice2.practiceRun.abandon'));
}

async function startVoicePracticeRun(prompt) {
  if (!prompt || prompt.practiceRunId) return prompt;
  try {
    const result = await api('/api/practice-runs', {
      method: 'POST',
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
        surface: 'voice',
      },
    });
    return {
      ...prompt,
      practiceRunId: result?.run?.practiceRunId || '',
      originPracticeId: result?.run?.originPracticeId || '',
      practiceSurface: result?.run?.surface || 'voice',
      practiceStatus: result?.run?.status || 'started',
      teaching: result?.run?.teaching || prompt.teaching || null,
      completionRule: result?.run?.completionRule || prompt.completionRule || null,
      practiceStartedAt: prompt.practiceStartedAt || Date.now(),
    };
  } catch (err) {
    nonCritical(err, 'voice2.practiceRun.start');
    return { ...prompt, practiceStatus: prompt.practiceStatus || 'started' };
  }
}

function voicePromptTopicForTurn(turnContext = {}) {
  const prompt = activeVoicePromptForTurn(turnContext);
  return prompt ? (prompt.topic || prompt.title || '') : '';
}

function voicePromptIdForTurn(turnContext = {}) {
  return activeVoicePromptForTurn(turnContext)?.id || '';
}

function coursePromptFromParams(params = {}) {
  const topicId = String(params.topicId || '').trim();
  if (!topicId) return null;
  const voiceMode = String(params.voiceMode || '').trim();
  return {
    id: `course-topic-${topicId}`,
    title: t('chat.promptCards.nextLesson.title') || 'Next lesson',
    promptText: params.topic || topicId,
    topic: params.topic || topicId,
    category: 'next_lesson',
    skill: voiceMode === 'shadow_sprint' ? 'pronunciation' : voiceMode === 'listen_answer' ? 'listening' : 'speaking',
    voiceMode: voiceMode || 'roleplay_quest',
    nativeHint: t('voice2.courseTopicHint') || 'Voice mission for your current course topic.',
    curriculum: {
      topicId,
      lessonId: params.lessonId || null,
      topicTitle: params.topic || topicId,
      canDoId: params.canDoId || null,
      courseRunId: params.courseRunId || null,
      source: params.source || 'voice',
      questStep: params.questStep || null,
    },
  };
}

function voiceBeginnerTeaching() {
  if (!state || state.level !== 'A0') return null;
  const runTeaching = state.activePrompt?.teaching;
  if (!state.lessonAttempt && runTeaching?.targetLanguage === state.language && runTeaching?.currentPhrase?.target) {
    return { ...runTeaching, initiallyHideModel: runTeaching.step === 'recall' };
  }
  const completed = new Set((state.lessonAttempt?.exerciseProgress || []).filter((item) => item.complete).map((item) => item.id));
  const exercise = state.lessonAttempt?.exercises?.find((item) => !completed.has(item.id));
  const step = exercise?.scaffoldStage || (exercise?.responseType === 'single_choice' ? 'choose' : exercise?.responseType === 'audio_recording' ? 'repeat' : exercise ? 'copy' : 'see');
  const teaching = beginnerTeaching({ ...state.courseContext, level: state.level, language: state.language, targetLanguage: state.language, nativeLanguage: state.nativeLanguage, step });
  return teaching ? { ...teaching,
    currentPhrase: { ...teaching.currentPhrase,
      target: exercise?.publicTargetText || teaching.currentPhrase.target,
      meaning: exercise?.nativeTranslation || teaching.currentPhrase.meaning },
    instruction: exercise?.nativeInstruction || teaching.instruction,
    initiallyHideModel: exercise?.initiallyHideModel === true || step === 'recall' } : null;
}

function renderVoicePrompt(root) {
  const slot = root?.querySelector?.('[data-slot="voice-prompt"]');
  if (!slot) return;
  const prompt = state?.activePrompt;
  const teaching = voiceBeginnerTeaching();
  if (!prompt && !teaching) {
    slot.hidden = true;
    slot.innerHTML = '';
    return;
  }
  const title = teaching?.objective || promptTitle(prompt);
  const hint = teaching?.currentPhrase.meaning || promptHint(prompt);
  const reason = teaching?.instruction || (prompt?.reasonCode ? t(prompt.reasonCode, prompt.reasonVars || {}) : '');
  slot.hidden = false;
  slot.innerHTML = `
    <div class="voice2-prompt-icon" aria-hidden="true"><i class="fa-solid fa-layer-group"></i></div>
    <div class="voice2-prompt-copy">
      <span>${escapeHtml(title || t('chat.prompts.title') || 'Prompt')}</span>
      ${teaching?.initiallyHideModel ? `<details class="voice2-model-reveal"><summary dir="auto" lang="${escapeText(state.nativeLanguage)}">${escapeText(teaching.helpCue)}</summary><strong dir="auto" lang="${escapeText(state.language)}">${escapeText(teaching.currentPhrase.target)}</strong></details>`
        : `<strong dir="auto" lang="${escapeText(state.language)}">${escapeText(teaching?.currentPhrase.target || promptDisplayText(prompt))}</strong>`}
      ${(reason || hint) ? `<small dir="auto" lang="${escapeText(state.nativeLanguage)}">${escapeText([reason, hint].filter((value, index, list) => value && list.indexOf(value) === index).join(' · '))}</small>` : ''}
    </div>
    <div class="voice2-prompt-actions">
      <button type="button" class="icon-btn ui-ripple" data-act="voice-prompt-text" aria-label="${escapeText(t('voice2.continueInChat') || 'Continue in chat')}">
        <i class="fa-solid fa-keyboard" aria-hidden="true"></i>
      </button>
      <button type="button" class="icon-btn ui-ripple" data-act="voice-prompt-dismiss" aria-label="${escapeText(t('common.dismiss') || 'Dismiss')}"${teaching ? ' hidden' : ''}>
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </div>`;
}

async function hydratePromptFromParams(root, params = {}) {
  const incoming = conversationStore.get()?.activePrompt;
  if (incoming && params.promptId && incoming.id === params.promptId) {
    state.activePrompt = await startVoicePracticeRun(incoming);
    state.activePromptExplicit = true;
    renderVoicePrompt(root);
    return;
  }
  const coursePrompt = coursePromptFromParams(params);
  if (coursePrompt && !params.promptId) {
    state.activePrompt = await startVoicePracticeRun({
      ...coursePrompt,
      practiceStatus: coursePrompt.practiceStatus || 'started',
      practiceStartedAt: coursePrompt.practiceStartedAt || Date.now(),
    });
    state.activePromptExplicit = true;
    conversationStore.set({ activePrompt: state.activePrompt });
    renderVoicePrompt(root);
    return;
  }
  if (!params.promptId) {
    state.activePrompt = null;
    state.activePromptExplicit = false;
    conversationStore.set({ activePrompt: null });
    renderVoicePrompt(root);
    return;
  }
  try {
    const resp = await api(`/api/prompts?language=${encodeURIComponent(state.language)}&level=${encodeURIComponent(state.level)}&limit=12`, { method: 'GET' });
    const match = (resp?.prompts || []).find((prompt) => prompt.id === params.promptId);
    state.activePrompt = match || {
      id: params.promptId,
      title: t('chat.prompts.title') || 'Prompt',
      promptText: params.topic || '',
      topic: params.topic || '',
      category: 'prompt',
      skill: 'speaking',
    };
    state.activePrompt = await startVoicePracticeRun(state.activePrompt);
    state.activePromptExplicit = true;
    conversationStore.set({ activePrompt: state.activePrompt });
    trackEvent('prompt_used_voice', {
      language: state.language,
      level: state.level,
      category: state.activePrompt.category || '',
      skill: state.activePrompt.skill || '',
      surface: 'voice',
    });
    renderVoicePrompt(root);
  } catch (err) {
    nonCritical(err, 'voice2.prompts.hydrate');
  }
}

// Re-render the pre-flight persona preview card when the user picks a new
// persona from the carousel. Idempotent — safe to call when the slot is
// missing (e.g. during view teardown).
function refreshPersonaPreview(root) {
  const nameEl = root.querySelector('[data-slot="persona-name"]');
  const railNameEl = root.querySelector('[data-slot="settings-persona-name"]');
  const metaEl = root.querySelector('[data-slot="persona-meta"]');
  const personaName = state.persona?.name || t('voice2.defaultPersonaName') || 'Tutor';
  const personaTitle = state.persona?.title || state.persona?.role || '';
  const personaAccent = state.persona?.accent || '';
  if (nameEl) nameEl.textContent = personaName;
  if (railNameEl) railNameEl.textContent = personaName;
  if (metaEl) metaEl.textContent = [personaTitle, personaAccent].filter(Boolean).join(' · ');
  refreshVoiceSetup(root);
}

function refreshVoiceSetup(root) {
  if (!root || !state) return;
  const shell = root.querySelector('.voice2-shell-2026');
  const surface = root.querySelector('[data-slot="preflight"]');
  const sheet = root.querySelector('[data-slot="setup-sheet"]');
  const line = root.querySelector('[data-slot="settings-line"]');
  const openBtn = root.querySelector('[data-act="setup-open"]');
  const expanded = !!state.setupOpen && !state.connected;
  if (shell) shell.dataset.setup = expanded ? 'expanded' : 'collapsed';
  if (surface) surface.dataset.setup = expanded ? 'expanded' : 'collapsed';
  if (line) line.textContent = voiceSettingsLine();
  if (sheet) sheet.hidden = !expanded;
  if (openBtn) openBtn.setAttribute('aria-expanded', String(expanded));
}

function focusVoiceControl(element) {
  if (!element || typeof element.focus !== 'function' || element.isConnected === false) return;
  try { element.focus({ preventScroll: true }); } catch { element.focus(); }
}

function scheduleVoiceSetupFocus(root, open) {
  requestAnimationFrame(() => {
    if (!state || Boolean(state.setupOpen) !== Boolean(open) || root?.isConnected === false) return;
    const target = open
      ? root.querySelector('[data-slot="setup-sheet"] [data-act="setup-close"]')
      : root.querySelector('[data-act="more-controls"]');
    focusVoiceControl(target);
  });
}

function setSetupOpen(root, open, { track = true } = {}) {
  if (!state) return;
  const wasOpen = Boolean(state.setupOpen);
  state.setupOpen = Boolean(open) && !state.connected;
  refreshVoiceSetup(root);
  if (state.setupOpen !== wasOpen) {
    scheduleVoiceSetupFocus(root, state.setupOpen);
    if (track) {
      trackEvent(state.setupOpen ? 'voice2_setup_open' : 'voice2_setup_close', {
        language: state.language,
        level: state.level,
      });
    }
  }
}

function setStatus(label, kind = 'idle') {
  const slot = document.querySelector('[data-slot="status"]');
  if (!slot) return;
  slot.dataset.kind = kind;
  const lab = slot.querySelector('.status-label');
  if (lab) lab.textContent = label;
}

function speakingLabel() {
  return t('voice2.speaking') || 'Speaking...';
}

function setVisualState(name, label = '') {
  if (!state) return;
  state.visualState = name;
  const shell = document.querySelector('.voice2-shell.cinema');
  if (shell) {
    shell.dataset.state = name;
    shell.classList.toggle('is-ended', name === 'ended');
    if (name === 'ended') shell.classList.remove('is-live');
  }
  stage?.setState(name);
  captions?.setState(name);
  syncCaptionsVisibility(document);
  const cancelRecording = document.querySelector('[data-act="cancel-recording"]');
  if (cancelRecording) cancelRecording.hidden = !(state.connected && name === 'listening' && state.recording);
  syncVoiceInteractionControls();

  if (name === 'connecting') captions?.setHint(label || (t('voice2.connecting') || 'Connecting…'));
  else if (name === 'celebrating' && label) captions?.setHint(label);
  else if (name === 'idle' && !state.connected) captions?.setHint(t('voice2.hint') || 'Speak naturally. Tap the portrait to interrupt.');
  else if (name === 'idle' && state.connected) captions?.setHint('');

  // Silent-mic detector: when we've been idle/listening for 8s+ while
  // connected without the server hearing speech, surface a hint so the
  // user knows the mic is alive but not catching anything.
  armSilentMicTimer(name);
}

function voiceAudioCallbacks(callbacks) {
  return state?.audioOutput?.callbacks(callbacks) || callbacks;
}

function preserveUnheardVoiceText(turnContext, text, heardText = '', render = true) {
  const content = normalizeVisibleText(text || '', { trim: true }).slice(0, 4000);
  if (!content || !turnContext) return;
  const shared = conversationStore.get();
  if (shared.conversationId && shared.conversationId !== turnContext.conversationId) return;
  const previous = shared.pendingVoiceDisplay;
  const display = { conversationId: turnContext.conversationId, turnId: turnContext.turnId,
    language: turnContext.language, nativeLanguage: turnContext.nativeLanguage, content,
    playbackState: heardText ? 'interrupted' : 'unheard' };
  conversationStore.set({ pendingVoiceDisplay: display });
  if (!render || !state || state.activeLanguageSegmentId !== turnContext.languageSegmentId) return;
  const note = _dockRoot?.querySelector('[data-slot="audio-note"]');
  if (note) note.hidden = false;
  captions?.setState?.('idle');
  const segmentId = `unheard-${turnContext.turnId}`;
  if (previous?.turnId === turnContext.turnId && captions?.getCurrentSegment?.()?.id === segmentId) {
    captions?.update?.({ text: content, segmentId, language: turnContext.language });
  } else {
    captions?.append?.({ role: 'assistant', text: content, segmentId, language: turnContext.language, persona: turnContext.persona });
  }
  setStatus(t('voice2.audioNotPlayed') || 'Audio not played', 'idle');
}

function reconcileUnheardVoiceText(turnContext, heardText) {
  const pending = conversationStore.get().pendingVoiceDisplay;
  if (pending?.turnId !== turnContext.turnId) return true;
  if (normalizeTtsChunkForDuplicate(pending.content) !== normalizeTtsChunkForDuplicate(heardText)) return false;
  conversationStore.set({ pendingVoiceDisplay: null });
  const note = _dockRoot?.querySelector('[data-slot="audio-note"]');
  if (note) note.hidden = true;
  return true;
}

function ensureVoiceAudioOutput(root) {
  if (state.audioOutput) return state.audioOutput;
  const ownerState = state;
  state.audioOutput = createVoiceAudioOutput({
    context: state.audioContext,
    elementDirect: voiceElementDirectAudio(),
    onActivationResult: (meta) => trackEvent('voice2_audio_activation_result', meta),
    onBlocked: ({ reason, retained }) => {
      if (state !== ownerState || !state.connected) return;
      state.audioRecoveryRequired = true;
      stopVoiceCapture({ discard: true });
      const panel = root.querySelector('[data-slot="audio-recovery"]');
      if (panel) panel.hidden = false;
      const message = t('voice2.audioPaused') || 'Sound is paused. Tap to continue.';
      setVisualState('idle');
      setStatus(message, 'idle');
      captions?.setHint(message);
      trackEvent('voice2_audio_recovery_required', { reason, retained });
    },
    onRecovered: ({ retained }) => {
      if (state !== ownerState) return;
      state.audioRecoveryRequired = false;
      const panel = root.querySelector('[data-slot="audio-recovery"]');
      if (panel) panel.hidden = true;
      if (!state.connected) return;
      captions?.setHint('');
      setVisualState(retained ? 'thinking' : 'idle');
      if (!retained && !state.voiceBusy) startVoiceCapture();
      trackEvent('voice2_audio_recovered', { retained });
    },
  });
  return state.audioOutput;
}

async function resumeVoiceAudio(root) {
  const owner = state;
  if (!owner?.connected) return;
  const ready = await ensureVoiceAudioOutput(root).activate();
  if (state !== owner || ready) return;
  showToast(t('voice2.audioRetryFailed') || 'Sound could not restart. Tap again or end the conversation.', 'error');
}

async function unlockVoiceAudio(root) {
  if (!state) return false;
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextCtor) return false;
  if (!state.audioContext || state.audioContext.state === 'closed') {
    try { state.audioContext = new AudioContextCtor(); }
    catch { return false; }
  }
  const running = await ensureVoiceAudioOutput(root).activate();
  state.audioActivationRequired = !running;
  const shell = root?.querySelector?.('.voice2-shell');
  if (shell) shell.dataset.audioActivation = running ? 'ready' : 'required';
  const connectButton = root?.querySelector?.('[data-act="connect"]');
  const label = connectButton?.querySelector?.('[data-i18n="voice2.connect"]');
  if (label) {
    label.textContent = running
      ? (t('voice2.connect') || 'Start live conversation')
      : (t('voice2.enableAudio') || 'Tap to enable audio');
  }
  if (!running) {
    const message = t('voice2.enableAudio') || 'Tap to enable audio';
    setStatus(message, 'idle');
    setVisualState('idle');
    captions?.setHint(message);
    showToast(message, 'info', { duration: 3200 });
    trackEvent('voice2_audio_activation_required', { state: state.audioContext?.state || 'unknown' });
  }
  return running;
}

let _silentMicTimer = null;
function armSilentMicTimer(name) {
  if (_silentMicTimer) { clearTimeout(_silentMicTimer); _silentMicTimer = null; }
  if (!state?.connected) return;
  // Only arm in 'idle' (waiting for user to speak) or 'listening' that
  // never resolved into a speech_stopped event (very quiet input).
  if (name !== 'idle' && name !== 'listening') return;
  _silentMicTimer = setTimeout(() => {
    if (!state?.connected) return;
    if (state.muted || state.audioRecoveryRequired) return;
    if (state.visualState !== 'idle' && state.visualState !== 'listening') return;
    captions?.setHint(t('voice2.cantHearYou') || "Can you speak up? I can't hear you.");
  }, 8000);
}

function startTimer(root) {
  const el = root.querySelector('[data-slot="timer"]');
  if (!el) return;
  state.timerId = setInterval(() => {
    const s = state.startedAt ? Math.floor((Date.now() - state.startedAt) / 1000) : 0;
    const m = String(Math.floor(s / 60)).padStart(2, '0');
    const sec = String(s % 60).padStart(2, '0');
    el.textContent = `${m}:${sec}`;
  }, 1000);
}

async function getMic() {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 24000,
      },
    });
  } catch (e) {
    showToast(t('voice2.micDenied') || 'Microphone access denied.', 'error');
    trackEvent('error_voice2', { stage: 'getusermedia', name: e?.name || 'unknown' });
    return null;
  }
}

// A blocked microphone must not dead-end a first voice session. Offer an
// explicit recovery path: retry the permission prompt, or keep the same
// conversation going by typing instead.
function showMicHelp(root) {
  const connectBtn = root?.querySelector('[data-act="connect"]');
  if (!connectBtn) return;
  let banner = root.querySelector('.voice2-mic-help');
  if (!banner) {
    banner = document.createElement('div');
    banner.className = 'voice2-mic-help';
    banner.setAttribute('role', 'alert');
    connectBtn.parentNode.insertBefore(banner, connectBtn);
  }
  banner.hidden = false;
  trackEvent('voice2_mic_help_shown', { persona: state?.persona?.id || '' });
  // iOS cannot re-prompt from the page, and in-app browsers often block the
  // mic entirely — give each case its own recovery instruction.
  const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
  const inAppBrowser = /FBAN|FBAV|Instagram|Line\/|Pinterest\/|LinkedInApp/.test(ua);
  const deviceHint = inAppBrowser
    ? (t('voice2.micInAppBrowser') || 'This looks like an in-app browser. Open HablaYa in Safari, then allow the microphone.')
    : isIOSVoiceDevice()
      ? (t('voice2.micDeniedIOS') || 'On iPhone: Settings → Safari → Microphone, allow websites, then reload this page.')
      : '';
  banner.innerHTML = `
    <p>
      <strong>${escapeHtml(t('voice2.micDeniedTitle') || 'Microphone access was blocked')}</strong>
      <span>${escapeHtml(t('voice2.micDeniedBody') || 'Allow the microphone in your browser settings, or keep practicing by typing.')}</span>
      ${deviceHint ? `<span class="voice2-mic-help-note">${escapeHtml(deviceHint)}</span>` : ''}
    </p>
    <div class="voice2-mic-help-actions">
      <button type="button" class="btn btn-ghost" data-act="mic-help-chat">${escapeHtml(t('voice2.micContinueChat') || 'Continue in chat')}</button>
      <button type="button" class="btn btn-primary" data-act="mic-help-retry">${escapeHtml(t('voice2.micRetry') || 'Try again')}</button>
    </div>`;
}

function releaseRemoteAnalyserBinding() {
  const binding = state?.remoteAnalyserBinding;
  if (binding) {
    try { binding.source?.disconnect?.(); } catch {}
    try { binding.analyser?.disconnect?.(); } catch {}
  }
  if (state) state.remoteAnalyserBinding = null;
  try { stage?.setAnalyser(null); } catch {}
}

// iOS mutes Web Audio output under the ringer switch but keeps plain media
// elements audible, so routing the tutor element through the shared context
// would silence the tutor. iPad desktop-mode UAs are included.
function isIOSVoiceDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '');
  const iPadDesktopMode = navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
  return /iP(hone|ad|od)/.test(ua) || iPadDesktopMode;
}

// On-device A/B escape hatch for the silent-switch fix: append
// ?voiceWebAudio=1 to force desktop (Web Audio) routing on iOS.
const FORCE_TUTOR_WEB_AUDIO = typeof location !== 'undefined'
  && location.search.includes('voiceWebAudio=1');

// iOS plays tutor audio straight from the <audio> element (silent-switch
// fix), so activation/blocked logic must never gate on the AudioContext.
function voiceElementDirectAudio() {
  return isIOSVoiceDevice() && !FORCE_TUTOR_WEB_AUDIO;
}

function attachAnalyserToAudioElement(audioEl) {
  releaseRemoteAnalyserBinding();
  // Keep iOS playback on the plain element: Web Audio is muted by the silent
  // switch there. The aura loses audio reactivity; lipsync already runs off
  // the transcript cursor, and tap interruption stays available. Device A/B:
  // ?voiceWebAudio=1 forces the desktop routing on iOS for comparison.
  if (isIOSVoiceDevice() && !FORCE_TUTOR_WEB_AUDIO) return false;
  const ctx = state?.audioContext;
  // Fail open: an analyser is optional. Never claim the media element unless
  // the context unlocked by the Connect gesture is already running.
  if (!audioEl || !ctx || ctx.state !== 'running') return false;
  let src = null;
  let an = null;
  try {
    an = ctx.createAnalyser();
    an.fftSize = 1024;
    state.remoteAnalyserSources ||= new WeakMap();
    src = state.remoteAnalyserSources.get(audioEl) || ctx.createMediaElementSource(audioEl);
    state.remoteAnalyserSources.set(audioEl, src);
    src.connect(an);
    an.connect(ctx.destination);
    state.remoteAnalyserBinding = { context: ctx, source: src, analyser: an };
    stage?.setAnalyser(an);
    return true;
  } catch (e) {
    // createMediaElementSource permanently routes this element through Web
    // Audio. If a later analyser step fails, connect it straight to output so
    // tutor speech remains audible, and retain the binding for teardown.
    try { an?.disconnect?.(); } catch {}
    if (src) {
      try {
        src.disconnect();
        src.connect(ctx.destination);
        if (state) state.remoteAnalyserBinding = { context: ctx, source: src, analyser: null };
      } catch {}
    }
    // Analyser binding is optional polish — fail silently.
    return false;
  }
}

// Attach a separate analyser node to the user's local mic to drive the
// listening ring. It shares the user-unlocked context with tutor playback,
// while distinct analyser nodes keep input and output animation independent.
function attachInputAnalyser(micStream) {
  try {
    const ctx = state?.audioContext || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') throw new Error('audio_context_not_running');
    const src = ctx.createMediaStreamSource(micStream);
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    // Don't connect to ctx.destination — we don't want to route mic to
    // speakers (would create echo). Analyser nodes work without sinking.
    state.inputAnalyserCtx = ctx;
    state.inputMonitorSource = src;
    if (experienceEnabled()) startInputMonitor(an);
    stage?.setInputAnalyser?.(an);
  } catch { /* input ring animation is optional */ }
}

function flashTapHint() {
  const hint = document.querySelector('[data-slot="tap-hint"]');
  if (!hint) return;
  hint.classList.remove('voice2-tap-flash');
  void hint.offsetWidth;
  hint.classList.add('voice2-tap-flash');
  setTimeout(() => hint.classList.remove('voice2-tap-flash'), 700);
}

function interactionPolicy() {
  return resolveVoiceInteractionPolicy({ level: state?.level, language: state?.language, voicePreferences: state?.voicePreferences });
}

function observeTtsFirstByte(response, tracker, segmentId) {
  if (!response?.body?.pipeThrough || typeof TransformStream !== 'function') return response;
  let observed = false;
  const body = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      if (!observed && chunk?.byteLength) { observed = true; tracker?.markTtsFirstByte(segmentId, Date.now()); }
      controller.enqueue(chunk);
    },
  }));
  return new Response(body, { status: response.status, headers: response.headers });
}

function syncVoiceInteractionControls() {
  if (!state || !experienceEnabled()) return;
  const manual = interactionPolicy().inputMode === 'push-to-talk';
  const actions = document.querySelector('.voice2-learner-actions');
  if (actions) actions.hidden = !state.connected;
  const hold = document.querySelector('[data-act="voice-hold"]');
  if (hold) { hold.hidden = !state.connected || !manual; hold.disabled = !state.connected || state.muted || state.audioRecoveryRequired; hold.setAttribute('aria-pressed', String(state.pushToTalkHeld)); }
  const done = document.querySelector('[data-act="voice-done"]');
  if (done) done.disabled = !state.connected || state.voiceBusy || state.muted || !(state.realtimeLineOpen || state.recording);
  for (const action of ['voice-repeat', 'voice-help-answer']) {
    const button = document.querySelector(`[data-act="${action}"]`);
    const hasAssistant = conversationStore.get().messages?.some((message) => message.role === 'assistant');
    const model = !hasAssistant && voiceBeginnerTeaching();
    if (button) {
      button.disabled = !state.connected || state.ending || (state.audioRecoveryRequired && action === 'voice-help-answer') || (action === 'voice-repeat' && !hasAssistant && !model);
      if (action === 'voice-repeat') button.textContent = model ? (t('voice2.hearModel') || 'Hear the phrase') : (t('voice2.repeat') || 'Repeat');
    }
  }
  for (const select of document.querySelectorAll('[data-voice-pref]')) {
    const value = String(state.voicePreferences[select.dataset.voicePref] ?? '');
    if (select.dataset.voicePref === 'speechSpeed') {
      select.querySelector('[data-current-pace]')?.remove();
      if (value && ![...select.options].some((option) => option.value === value)) {
        const option = document.createElement('option'); option.dataset.currentPace = 'true'; option.value = value; option.textContent = `${value}×`; select.append(option);
      }
    }
    select.value = value;
  }
}

// The fallback VAD is torn down when realtime activates, so nothing proves
// the socket can actually hear us. Sustained mic energy with no partial
// transcript means a deaf recognizer (seen on iOS worklet/ScriptProcessor
// paths) — fail over to the recorder fallback instead of stranding the
// learner on a "Live" meter that never hears.
function watchRealtimeDeafness(inputRms, at) {
  if (state.sttMode !== 'realtime' || state.recording || state.realtimeSttStandby || state.voiceBusy) return;
  if (state.deafnessGuard.sample(inputRms, at)) {
    handleRealtimeSttFailure({ code: 'deaf_realtime_recognizer' });
  }
}

function startInputMonitor(analyser) {
  const owner = state;
  const input = new Float32Array(analyser.fftSize);
  let output = null;
  // A 100 ms timer, not rAF: rAF stops while the page is hidden and stutters
  // under phone load, and both failure modes blind the activity tracker.
  const tick = () => {
    if (state !== owner || !state?.micStream) return;
    const at = Date.now();
    const inputRms = analyserRms(analyser, input);
    if (state.connected && !state.voiceBusy && !state.muted && (interactionPolicy().inputMode !== 'push-to-talk' || state.pushToTalkHeld)) {
      state.activityTracker.sample(inputRms, at);
    }
    if (state.connected && !state.muted && !state.ending) watchRealtimeDeafness(inputRms, at);
    const remote = state.remoteAnalyserBinding?.analyser;
    if (remote && output?.length !== remote.fftSize) output = new Float32Array(remote.fftSize);
    const outputRms = remote ? analyserRms(remote, output) : 0;
    const echoCancellation = state.micStream.getAudioTracks?.()[0]?.getSettings?.().echoCancellation === true;
    if (state.interruptionGuard.sample({ inputRms, outputRms, at,
      speaking: state.visualState === 'speaking', enabled: interactionPolicy().inputMode === 'auto' && !state.muted && !!state.realtimeStt,
      echoCancellation, outputAvailable: !!remote,
    })) {
      state.interruptionPreRoll = true;
      sendInterrupt();
      trackEvent('voice2_speech_interrupt', { language: state.language, level: state.level });
    }
  };
  // ONE interval for the monitor's lifetime; cleanup clears
  // state.inputMonitorRaf. Re-arming inside tick() spawned a fresh
  // setInterval every 100 ms — the count doubled ten times a second and the
  // guards sampled on an exponentially duplicated clock.
  tick();
  state.inputMonitorRaf = setInterval(tick, 100);
}

async function saveVoicePreferences(patch) {
  if (!state) return;
  const owner = state;
  owner.preferencesEdited = true;
  const language = state.language;
  const result = await api('/api/me', { method: 'PATCH', body: { targetLanguage: language, voicePreferences: patch } });
  if (state !== owner || state.language !== language) return;
  const profile = result?.profile || result;
  state.voicePreferences = normalizeVoicePreferences(profile?.activeTrack?.voicePreferences || { ...state.voicePreferences, ...patch });
  resetTtsWebSocketCache();
  if (state.connected && !state.voiceBusy && !state.recording && !state.realtimeLineOpen) {
    invalidateCaptureEpoch();
    stopVoiceCapture({ discard: true });
    stopRealtimeStt();
    state.pushToTalkHeld = false;
    state.activityTracker.reset();
    startVoiceCapture();
  }
  syncVoiceInteractionControls();
}

function finishLearnerTurn() {
  if (!state?.connected || state.voiceBusy || state.muted) return;
  if (state.realtimeStt && state.realtimeLineOpen) state.realtimeStt.commit?.();
  else if (state.recording) finishRecording();
}

function startPushToTalk() {
  if (!state?.connected || state.muted || state.audioRecoveryRequired || !experienceEnabled()) return;
  if (canInterruptTutor()) sendInterrupt();
  if (state.pushToTalkHeld) return;
  state.pushToTalkHeld = true;
  state.activityTracker.reset();
  // Recorder ownership guarantees a release submits only this utterance, even
  // when a realtime socket is unavailable or reconnecting.
  stopRealtimeStt();
  stopVoiceCapture({ discard: true });
  beginRecording();
  syncVoiceInteractionControls();
}

function endPushToTalk({ discard = false } = {}) {
  if (!state?.pushToTalkHeld) return;
  state.pushToTalkHeld = false;
  if (discard) stopVoiceCapture({ discard: true });
  else finishRecording();
  syncVoiceInteractionControls();
}

async function replayVoicePhrase() {
  if (!state?.connected) return;
  if (state.audioRecoveryRequired && state.audioOutput?.retained) {
    await resumeVoiceAudio(_dockRoot);
    return;
  }
  const text = [...conversationStore.get().messages || []].reverse().find((message) => message.role === 'assistant')?.content
    || voiceBeginnerTeaching()?.currentPhrase.target;
  if (!text) return;
  if (canInterruptTutor()) sendInterrupt();
  const owner = state;
  const controller = new AbortController();
  state.turnController = controller;
  state.voiceBusy = true;
  stopVoiceCapture({ discard: true });
  setVisualState('thinking');
  try {
    const response = await apiBinary('/api/tts', { text: normalizeSpeechText(text, { trim: true }).slice(0, 1500), language: state.language, personaId: state.persona?.id, latencyMode: 'low', speechSpeed: interactionPolicy().speechSpeed }, { signal: controller.signal });
    if (state !== owner || controller.signal.aborted) return;
    await new Promise((resolve) => {
      const finish = () => { clearTimeout(timeout); controller.signal.removeEventListener('abort', finish); resolve(); };
      let timeout = setTimeout(() => { reportTtsError(new Error('repeat_audio_timeout'), 'repeat'); finish(); }, 60_000);
      controller.signal.addEventListener('abort', finish, { once: true });
      playAudioStream(response, voiceAudioCallbacks({
        signal: controller.signal,
        onPlaybackBlocked: () => clearTimeout(timeout),
        onPlaybackResumed: () => { timeout = setTimeout(finish, 60_000); },
        onAudioReady: (audio, stop) => {
          if (state !== owner || controller.signal.aborted || state.turnController !== controller) { stop?.(); return; }
          bindActiveAudio(audio, stop);
        },
        onFirstAudible: () => { if (state === owner && !controller.signal.aborted && state.turnController === controller) setVisualState('speaking'); },
        onStart: () => { if (state === owner && !controller.signal.aborted && state.turnController === controller) setVisualState('speaking'); },
        onEnd: finish,
        onError: (error) => { reportTtsError(error, 'repeat'); finish(); },
      })).then((result) => { if (!result?.audio) { reportTtsError(result?.error || new Error('repeat_audio_unavailable'), 'repeat'); finish(); } })
        .catch((error) => { reportTtsError(error, 'repeat'); finish(); });
    });
  } finally {
    if (state === owner && state.turnController === controller) {
      state.turnController = null;
      state.voiceBusy = false;
      stopActiveAudio();
      setVisualState('idle');
      startVoiceCapture();
    }
  }
}

function chooseRecorderMimeType() {
  if (typeof window === 'undefined' || typeof window.MediaRecorder !== 'function') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mpeg'];
  return candidates.find((type) => {
    try { return window.MediaRecorder.isTypeSupported(type); } catch { return false; }
  }) || '';
}

function resetRealtimeDuplicateGuard() {
  if (!state) return;
  state.lastRealtimeCommitText = '';
  state.lastRealtimeCommitAt = 0;
  state.lastSettledTurnText = '';
  state.lastSettledTurnAt = 0;
  state.activeTurnKey = '';
  state.activeTurnStartedAt = 0;
  state.lastSubmittedTurnKey = '';
  state.lastSubmittedTurnAt = 0;
  state.lastSettledTurnKey = '';
}

function shouldSuppressDuplicateVoiceTurn(text, now = Date.now()) {
  if (!state) return { suppress: false, key: '' };
  const key = voiceTurnFingerprint(text);
  if (!key) return { suppress: false, key: '' };
  if (state.activeTurnKey === key) return { suppress: true, key, reason: 'active' };
  if (state.lastSubmittedTurnKey === key && now - (state.lastSubmittedTurnAt || 0) < DUPLICATE_TURN_SUPPRESS_MS) {
    return { suppress: true, key, reason: 'recent' };
  }
  if (state.lastSettledTurnKey === key && now - (state.lastSettledTurnAt || 0) < DUPLICATE_TURN_SUPPRESS_MS) {
    return { suppress: true, key, reason: 'settled' };
  }
  return { suppress: false, key };
}

function trackSuppressedVoiceTurnDuplicate(decision, source = 'voice') {
  trackEvent('voice2_turn_duplicate_suppressed', {
    language: state?.language,
    source,
    reason: decision?.reason || 'unknown',
    windowMs: DUPLICATE_TURN_SUPPRESS_MS,
  });
}

function markVoiceTurnSubmitted(text, key = voiceTurnFingerprint(text)) {
  if (!state || !key) return key;
  const now = Date.now();
  state.activeTurnKey = key;
  state.activeTurnStartedAt = now;
  state.lastSubmittedTurnKey = key;
  state.lastSubmittedTurnAt = now;
  return key;
}

function markVoiceTurnSettled(text) {
  if (!state) return;
  const clean = normalizeVisibleText(text || '', { trim: true });
  if (!clean) return;
  const key = voiceTurnFingerprint(clean);
  state.lastSettledTurnText = clean;
  state.lastSettledTurnAt = Date.now();
  state.lastSettledTurnKey = key;
  if (!key || state.activeTurnKey === key) {
    state.activeTurnKey = '';
    state.activeTurnStartedAt = 0;
  }
}

function isDuplicateFinalAfterTurn(clean, now = Date.now()) {
  return !!(
    state?.lastSettledTurnText
    && clean
    && state.lastSettledTurnText === clean
    && now - (state.lastSettledTurnAt || 0) < DUPLICATE_FINAL_SUPPRESS_MS
  );
}

function stopAudioPlayback(audio, finish) {
  try { audio?.pause?.(); if (audio) audio.currentTime = 0; } catch {}
  if (typeof finish === 'function') {
    try { finish(); } catch {}
  }
}

function stopActiveAudio() {
  if (!state?.activeAudio) return;
  const audio = state.activeAudio;
  const finish = state.activeAudioStop;
  state.activeAudioStop = null;
  stopAudioPlayback(audio, finish);
  releaseAudioCleanup();
}

function captureEpochIsCurrent(epoch) {
  return !!state
    && Number(epoch) === Number(state.captureEpoch)
    && state.connected
    && !state.muted
    && !state.ending;
}

function invalidateCaptureEpoch({ discardLearnerCaption = true } = {}) {
  if (!state) return 0;
  abortPendingTranscription();
  state.captureEpoch = (Number(state.captureEpoch) || 0) + 1;
  state.recordingEpoch = state.captureEpoch;
  state.lastRealtimePartialAtMs = 0;
  state.lastDetectedInputLanguage = '';
  state.realtimeLineOpen = false;
  resetRealtimeAudioBuffer();
  if (discardLearnerCaption) captions?.discardLearnerLine?.();
  return state.captureEpoch;
}

function stopCurrentRecording({ discard = false } = {}) {
  if (!state?.mediaRecorder) return;
  const recorder = state.mediaRecorder;
  const epoch = state.recordingEpoch;
  state.discardRecording = state.discardRecording || discard;
  try {
    if (recorder.state === 'recording') {
      recorder.requestData?.();
      recorder.stop();
    }
  } catch (e) {
    recoverRecorderFailure(recorder, e, epoch, 'recording_stop');
  }
}

function canInterruptTutor() {
  return !!(state?.connected && ['thinking', 'speaking'].includes(state.visualState));
}

function abortPendingTranscription() {
  const controller = state?.transcriptionController;
  if (!controller) return;
  state.transcriptionController = null;
  controller.abort('capture_cancelled');
}

function sendInterrupt() {
  if (!canInterruptTutor()) return false;
  // MediaRecorder can deliver its final stop event after this interruption.
  if (state.recording) state.discardRecording = true;
  abortPendingTranscription();
  state.turnController?.abort?.();
  if (!state.interruptionPreRoll) state.realtimeStt?.pause?.();
  stopActiveAudio();
  state.voiceBusy = false;
  if (state.connected) {
    setVisualState('idle');
    startVoiceCapture();
    markRecognizerActive();
  }
  trackEvent('voice2_user_interrupt', { persona: state.persona?.id });
  flashTapHint();
  return true;
}

function cancelLearnerRecording() {
  if (!state?.connected || (!state.recording && state.visualState !== 'listening')) return false;
  invalidateCaptureEpoch();
  stopVoiceCapture({ discard: true });
  stopRealtimeStt();
  state.voiceBusy = false;
  setVisualState('idle');
  startVoiceCapture();
  markRecognizerActive();
  trackEvent('voice2_recording_cancelled', { language: state.language, retry: true });
  return true;
}

function stopRealtimeStt() {
  const client = state?.realtimeStt;
  if (client) {
    try { client.stop(); } catch {}
  }
  if (!state) return;
  state.realtimeStt = null;
  state.realtimeSttStarting = false;
  state.realtimeSttStandby = false;
  state.realtimeLineOpen = false;
  resetRealtimeAudioBuffer();
}

function baseLanguageCode(value) {
  return String(value || '').trim().toLowerCase().split(/[-_]/)[0];
}

function currentVoiceTurnContext() {
  if (!state) return {};
  return {
    activePrompt: state.activePrompt,
    activePromptExplicit: state.activePromptExplicit,
    language: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
  };
}

function bilingualSttEnabled(turnContext = currentVoiceTurnContext()) {
  if (!state?.rolloutBilingualV2) return false;
  if (baseLanguageCode(turnContext.language) === baseLanguageCode(turnContext.nativeLanguage)) return false;
  return BILINGUAL_STT_MODES.has(resolveVoiceModeForTurn(turnContext));
}

function recognizerIsActive() {
  if (!state?.connected || state.muted) return false;
  if (experienceEnabled() && interactionPolicy().inputMode === 'push-to-talk') return !!state.micStream;
  if (state.vad) return true;
  return isRealtimeSttOpen(state.realtimeStt)
    && !state.realtimeStt?.paused
    && !state.realtimeSttStandby;
}

function emitLatencySummary(pending = state?.pendingLatencySummary) {
  if (!pending || pending.emitted) return;
  pending.emitted = true;
  const metrics = pending.tracker.summary();
  if (Number.isFinite(metrics.first_audio_ms)) {
    state.minFirstAudioMs = state.minFirstAudioMs === null
      ? metrics.first_audio_ms
      : Math.min(state.minFirstAudioMs, metrics.first_audio_ms);
  }
  trackEvent('voice2_latency_summary', {
    ...metrics,
    language: pending.turnContext.language,
    level: pending.turnContext.level,
    transport: pending.transport || 'none',
    stt_mode: pending.sttMode || state?.sttMode || 'unknown',
    low_latency_v2: !!pending.turnContext.lowLatencyV2,
    bilingual_v2: !!pending.turnContext.bilingualV2,
  });
  if (state?.pendingLatencySummary === pending) state.pendingLatencySummary = null;
  if (state?.activeLatencySummary === pending) state.activeLatencySummary = null;
}

function markRecognizerActive() {
  if (!state?.connected || !recognizerIsActive()) return false;
  setStatus(t('voice2.live') || 'Live', 'live');
  const pending = state.pendingLatencySummary;
  if (pending && !pending.emitted) {
    pending.tracker.markMicrophoneRearmed(Date.now());
    emitLatencySummary(pending);
  }
  return true;
}

function activateRealtimeRecognizer(client = state?.realtimeStt) {
  if (!state || !client || state.realtimeStt !== client || !isRealtimeSttOpen(client)) return false;
  if (state.recording || state.voiceBusy) {
    state.realtimeSttStandby = true;
    client.pause?.();
    return false;
  }
  if (state.vad) {
    try { state.vad.stop(); } catch {}
    state.vad = null;
  }
  state.realtimeSttStandby = false;
  state.sttMode = 'realtime';
  state.deafnessGuard.activate();
  state.lastRealtimePartialAtMs = 0;
  resetRealtimeAudioBuffer();
  client.resume?.({ includePreRoll: state.interruptionPreRoll });
  state.interruptionPreRoll = false;
  captions?.setHint(t('voice2.hint') || 'Speak naturally. Tap the portrait to interrupt.');
  markRecognizerActive();
  return true;
}

function handleRealtimeSttFailure(error, epoch = state?.captureEpoch) {
  if (!state) return;
  if (Number(epoch) !== Number(state.captureEpoch) || state.muted || state.ending) return;
  const code = error?.body?.error || error?.code || error?.name || 'unknown';
  stopRealtimeStt();
  state.realtimeSttUnavailable = true;
  state.realtimeRetryAtMs = Date.now() + REALTIME_RETRY_COOLDOWN_MS;
  state.sttMode = 'fallback';
  state.realtimeFallbacks += 1;
  state.sessionFailureCode ||= `stt_${String(code).slice(0, 40)}`;
  captions?.setHint(t('voice2.realtimeFallback') || 'Live subtitles are warming up through fallback mode.');
  trackEvent('voice2_realtime_stt_fallback', {
    language: state.language,
    code: String(code).slice(0, 80),
  });
  if (state.connected && !state.voiceBusy) startFallbackVoiceCapture();
}

function realtimeOpenState() {
  return typeof WebSocket === 'function' && typeof WebSocket.OPEN === 'number'
    ? WebSocket.OPEN
    : 1;
}

function isRealtimeSttOpen(client) {
  return !!client && client.readyState === realtimeOpenState();
}

function resetRealtimeAudioBuffer() {
  if (!state) return;
  state.realtimeAudioChunks = [];
  state.realtimeAudioBytes = 0;
}

function bufferRealtimeAudioChunk(packet = {}, epoch = state?.captureEpoch) {
  if (!captureEpochIsCurrent(epoch)) return;
  if (!state?.connected || state.voiceBusy || state.muted || state.realtimeSttStandby) return;
  const pcm16Base64 = String(packet.pcm16Base64 || packet.audioBase64 || '').trim();
  if (!pcm16Base64) return;
  const byteLength = Number(packet.byteLength) || Math.floor(pcm16Base64.length * 3 / 4);
  while (state.realtimeAudioBytes + byteLength > REALTIME_AUDIO_MAX_BYTES && state.realtimeAudioChunks.length) {
    const old = state.realtimeAudioChunks.shift();
    state.realtimeAudioBytes = Math.max(0, state.realtimeAudioBytes - (old?.byteLength || 0));
  }
  if (byteLength > REALTIME_AUDIO_MAX_BYTES) return;
  state.realtimeAudioChunks.push({ pcm16Base64, byteLength });
  state.realtimeAudioBytes += byteLength;
}

function base64ToBytes(base64) {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(base64, 'base64'));
  return new Uint8Array(0);
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

function realtimePcmToWavBlob(chunks = [], sampleRate = 16000) {
  const pcmParts = chunks.map((chunk) => base64ToBytes(chunk.pcm16Base64)).filter((part) => part.length);
  const pcmLength = pcmParts.reduce((sum, part) => sum + part.length, 0);
  if (!pcmLength) return null;
  const buffer = new ArrayBuffer(44 + pcmLength);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + pcmLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, pcmLength, true);
  let offset = 44;
  for (const part of pcmParts) {
    new Uint8Array(buffer, offset, part.length).set(part);
    offset += part.length;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function takeRealtimeAudioBlob() {
  if (!state?.realtimeAudioChunks?.length) return null;
  const chunks = state.realtimeAudioChunks.slice();
  resetRealtimeAudioBuffer();
  return realtimePcmToWavBlob(chunks);
}

function recordRealtimeReconnectAttempt() {
  if (!state) return { allowed: false, attempt: 0 };
  const now = Date.now();
  if (!state.realtimeReconnectWindowAt || now - state.realtimeReconnectWindowAt > REALTIME_RECONNECT_WINDOW_MS) {
    state.realtimeReconnectWindowAt = now;
    state.realtimeReconnects = 0;
  }
  state.realtimeReconnects += 1;
  return {
    allowed: state.realtimeReconnects <= REALTIME_RECONNECT_LIMIT,
    attempt: state.realtimeReconnects,
  };
}

function handleRealtimeSttClose(client, details = {}, segment = {}) {
  if (!state || state.realtimeStt !== client || details.intentional || !details.opened) return;
  if (segment.captureEpoch !== state.captureEpoch || state.muted || state.ending) return;
  if (segment.personaSegmentId !== state.personaSegmentId || segment.languageSegmentId !== state.activeLanguageSegmentId) return;

  state.realtimeStt = null;
  state.realtimeSttStarting = false;
  state.realtimeLineOpen = false;
  if (!state.connected || state.voiceBusy) return;

  const { allowed, attempt } = recordRealtimeReconnectAttempt();
  if (allowed && !state.realtimeSttUnavailable && typeof WebSocket === 'function') {
    trackEvent('voice2_realtime_stt_reconnect', {
      language: state.language,
      attempt,
      code: details.code || 0,
    });
    startRealtimeVoiceCapture().catch(handleRealtimeSttFailure);
    return;
  }

  state.realtimeSttUnavailable = true;
  state.realtimeRetryAtMs = Date.now() + REALTIME_RETRY_COOLDOWN_MS;
  state.sttMode = 'fallback';
  state.realtimeFallbacks += 1;
  state.sessionFailureCode ||= 'stt_reconnect_limit';
  captions?.setHint(t('voice2.realtimeFallback') || 'Live subtitles are warming up through fallback mode.');
  trackEvent('voice2_realtime_stt_fallback', {
    language: state.language,
    code: 'reconnect_limit',
  });
  startFallbackVoiceCapture();
}

function handleRealtimePartial(text, epoch = state?.captureEpoch) {
  if (!captureEpochIsCurrent(epoch)) return;
  if (!state?.connected || state.voiceBusy || state.muted || state.realtimeSttStandby) return;
  const clean = normalizeVisibleText(text || '', { trim: true });
  if (!clean) return;
  state.lastRealtimePartialAtMs = Date.now();
  state.deafnessGuard.notePartial();
  if (!state.realtimeLineOpen) {
    captions?.append({ role: 'user', text: clean, persona: state.persona, announce: false });
    state.realtimeLineOpen = true;
  } else {
    captions?.update({ role: 'user', text: clean, isDelta: true });
  }
  setVisualState('listening', t('voice2.listening') || 'Listening...');
}

function realtimeDetectedLanguage(value = {}) {
  return baseLanguageCode(
    value.language
    || value.language_code
    || value.detected_language
    || value.detected_language_code,
  );
}

function realtimeTranscriptAssociationKey(value) {
  return normalizeVisibleText(value || '', { trim: true })
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

function handleRealtimeMetadata(metadata = {}, epoch = state?.captureEpoch) {
  if (!captureEpochIsCurrent(epoch)) return;
  if (!state?.connected || !state.rolloutBilingualV2) return;
  const detected = realtimeDetectedLanguage(metadata);
  const target = baseLanguageCode(state.language);
  const native = baseLanguageCode(state.nativeLanguage);
  if (!detected || ![target, native].includes(detected)) return;
  const metadataText = realtimeTranscriptAssociationKey(metadata.text);
  const activeTurn = state.activeVoiceTurnContext;
  const activeText = realtimeTranscriptAssociationKey(activeTurn?.userText);
  const lastCommit = realtimeTranscriptAssociationKey(state.lastRealtimeCommitText);
  const matchesActive = !!activeTurn && (!metadataText || metadataText === activeText);
  const matchesLatestCommit = !!lastCommit && (!metadataText || metadataText === lastCommit)
    && Date.now() - (state.lastRealtimeCommitAt || 0) <= 12_000;
  if (!matchesActive && !matchesLatestCommit) return;
  state.lastDetectedInputLanguage = detected;
  if (matchesActive) activeTurn?.updateDetectedInputLanguage?.(detected);
}

function handleRealtimeFinal(text, raw = {}, epoch = state?.captureEpoch) {
  if (!captureEpochIsCurrent(epoch)) return;
  if (!state?.connected || state.muted || state.realtimeSttStandby) return;
  const now = Date.now();
  const acoustic = state.activityTracker.snapshot();
  const speechEndedAtMs = experienceEnabled() ? acoustic.speechEndedAtMs : (state.lastRealtimePartialAtMs || now);
  state.lastRealtimePartialAtMs = 0;
  const clean = normalizeVisibleText(text || '', { trim: true });
  if (!clean) {
    state.realtimeLineOpen = false;
    resetRealtimeAudioBuffer();
    setVisualState('idle');
    return;
  }
  if (state.voiceBusy) {
    const duplicate = shouldSuppressDuplicateVoiceTurn(clean, now);
    if (duplicate.suppress) {
      state.lastRealtimeCommitText = clean;
      state.lastRealtimeCommitAt = now;
      state.realtimeLineOpen = false;
      resetRealtimeAudioBuffer();
      trackSuppressedVoiceTurnDuplicate(duplicate, 'realtime');
    }
    return;
  }
  if (state.lastRealtimeCommitText === clean && now - state.lastRealtimeCommitAt < 1800) return;
  const duplicate = shouldSuppressDuplicateVoiceTurn(clean, now);
  if (duplicate.suppress) {
    state.lastRealtimeCommitText = clean;
    state.lastRealtimeCommitAt = now;
    state.realtimeLineOpen = false;
    resetRealtimeAudioBuffer();
    setVisualState('idle');
    trackSuppressedVoiceTurnDuplicate(duplicate, 'realtime');
    return;
  }
  if (isDuplicateFinalAfterTurn(clean, now)) {
    state.lastRealtimeCommitText = clean;
    state.lastRealtimeCommitAt = now;
    state.realtimeLineOpen = false;
    resetRealtimeAudioBuffer();
    setVisualState('idle');
    trackEvent('voice2_realtime_final_duplicate_suppressed', {
      language: state.language,
      windowMs: DUPLICATE_FINAL_SUPPRESS_MS,
    });
    return;
  }
  state.lastRealtimeCommitText = clean;
  state.lastRealtimeCommitAt = now;
  const rawDetectedLanguage = realtimeDetectedLanguage(raw);
  const immediateDetectedLanguage = [baseLanguageCode(state.language), baseLanguageCode(state.nativeLanguage)]
    .includes(rawDetectedLanguage) ? rawDetectedLanguage : '';
  if (immediateDetectedLanguage) state.lastDetectedInputLanguage = immediateDetectedLanguage;
  const audioBlob = takeRealtimeAudioBlob();
  state.voiceBusy = true;
  state.realtimeStt?.pause?.();
  if (state.realtimeLineOpen) {
    captions?.update({ role: 'user', text: clean, isDelta: false });
    captions?.finalizeLearnerLine?.(clean);
  }
  runVoiceTurn(clean, {
    busyAlreadySet: true,
    userCaptionAlreadyShown: state.realtimeLineOpen,
    audioBlob,
    speechEndedAtMs,
    detectedInputLanguage: immediateDetectedLanguage,
    captureEpoch: epoch,
  }).catch((e) => {
    trackEvent('error_voice2', { stage: 'realtime_turn', name: e?.name || 'unknown' });
  }).finally(() => {
    if (state) state.realtimeLineOpen = false;
  });
}

async function startRealtimeVoiceCapture() {
  if (experienceEnabled() && interactionPolicy().inputMode === 'push-to-talk') return false;
  if (!state?.micStream || !state.connected || state.muted || state.ending
      || state.realtimeStt || state.realtimeSttStarting || state.realtimeSttUnavailable) return false;
  if (typeof WebSocket !== 'function') return false;
  const startState = state;
  const startCaptureEpoch = state.captureEpoch;
  const startPersonaSegmentId = state.personaSegmentId;
  const startLanguageSegmentId = state.activeLanguageSegmentId;
  const stillCurrent = () => state === startState
    && !!state?.connected
    && !!state?.micStream
    && !state.muted
    && !state.ending
    && state.captureEpoch === startCaptureEpoch
    && state.personaSegmentId === startPersonaSegmentId
    && state.activeLanguageSegmentId === startLanguageSegmentId;
  let realtimeFailureHandled = false;
  let restartForRolloutPolicy = false;
  state.realtimeSttStarting = true;
  const standbyForFallback = !!((
    !state.ttsWebSocketStatusLoaded
    || state.rolloutLowLatencyV2
    || state.rolloutBilingualV2
  ) && (state.vad || state.voiceBusy));
  state.realtimeSttStandby = standbyForFallback;
  resetRealtimeAudioBuffer();
  try {
    const tokenInfo = await api('/api/voice/realtime-token', { method: 'POST', timeoutMs: 10_000 });
    if (!stillCurrent()) return false;
    const bilingual = bilingualSttEnabled({
      ...currentVoiceTurnContext(),
      activePrompt: state.activePrompt,
      activePromptExplicit: state.activePromptExplicit,
    });
    const client = createRealtimeScribeClient({
      stream: state.micStream,
      token: tokenInfo?.token,
      audioContext: state.audioContext,
      model: tokenInfo?.model || 'scribe_v2_realtime',
      commitStrategy: tokenInfo?.commitStrategy || 'vad',
      endpointSilenceMs: interactionPolicy().endpointSilenceMs,
      language: state.language,
      secondaryLanguages: bilingual ? [state.nativeLanguage] : [],
      includeLanguageDetection: bilingual,
      strictLanguage: !bilingual,
      onPartial: (text) => handleRealtimePartial(text, startCaptureEpoch),
      onFinal: (text, raw) => handleRealtimeFinal(text, raw, startCaptureEpoch),
      onMetadata: (metadata) => handleRealtimeMetadata(metadata, startCaptureEpoch),
      onAudioChunk: (packet) => bufferRealtimeAudioChunk(packet, startCaptureEpoch),
      onClose: (details) => handleRealtimeSttClose(client, details, {
        personaSegmentId: startPersonaSegmentId,
        languageSegmentId: startLanguageSegmentId,
        captureEpoch: startCaptureEpoch,
      }),
      onError: (err) => {
        realtimeFailureHandled = true;
        handleRealtimeSttFailure(err, startCaptureEpoch);
      },
    });
    client.hablayaBilingualPolicy = bilingual;
    client.hablayaEndpointSilenceMs = interactionPolicy().endpointSilenceMs;
    state.realtimeStt = client;
    if (standbyForFallback) client.pause?.();
    await client.ready;
    if (!stillCurrent() || state.realtimeStt !== client) {
      client.stop();
      return false;
    }
    if (state.ttsWebSocketStatusLoaded && bilingualSttEnabled() !== bilingual) {
      restartForRolloutPolicy = true;
      realtimeFailureHandled = true;
      client.stop();
      if (state.realtimeStt === client) state.realtimeStt = null;
      return false;
    }
    if (!state.ttsWebSocketStatusLoaded && state.vad) {
      trackEvent('voice2_realtime_stt_started', {
        language: state.language,
        bilingual,
        standby: true,
      });
      return true;
    }
    const activated = activateRealtimeRecognizer(client);
    trackEvent('voice2_realtime_stt_started', {
      language: state.language,
      bilingual,
      standby: !activated,
    });
    return true;
  } catch (e) {
    if (state === startState && !realtimeFailureHandled) handleRealtimeSttFailure(e, startCaptureEpoch);
    return false;
  } finally {
    if (state === startState) state.realtimeSttStarting = false;
    if (state === startState && restartForRolloutPolicy && state.connected) {
      startRealtimeVoiceCapture().catch(handleRealtimeSttFailure);
    }
  }
}

// realtimeSttUnavailable must not be sticky for the whole session: once the
// cooldown elapses, the next capture start retries realtime so a transient
// phone network failure recovers without a manual reconnect.
function realtimeRetryAllowed() {
  if (!state?.realtimeSttUnavailable) return true;
  if (Date.now() < (state.realtimeRetryAtMs || 0)) return false;
  state.realtimeSttUnavailable = false;
  return true;
}

function reconcileVoiceCaptureAfterRollout() {
  if (!state?.connected || !state.micStream) return;
  if (state.realtimeSttStarting) return;
  const expectedBilingual = bilingualSttEnabled();
  if (state.realtimeStt && state.realtimeStt.hablayaBilingualPolicy !== expectedBilingual) {
    stopRealtimeStt();
  }
  startVoiceCapture();
}

function startVoiceCapture() {
  if (state?.audioRecoveryRequired) return false;
  if (experienceEnabled() && interactionPolicy().inputMode === 'push-to-talk') {
    if (!state?.connected || !state.micStream || state.muted || state.ending || state.voiceBusy) return false;
    stopRealtimeStt();
    if (state.vad) { try { state.vad.stop(); } catch {} state.vad = null; }
    syncVoiceInteractionControls();
    markRecognizerActive();
    return true;
  }
  if (state?.realtimeStt && state.realtimeStt.hablayaEndpointSilenceMs !== interactionPolicy().endpointSilenceMs) stopRealtimeStt();
  if (!state?.micStream || !state.connected || state.muted || state.ending || state.voiceBusy) return false;
  if (state.realtimeStt) {
    if (!isRealtimeSttOpen(state.realtimeStt)) {
      stopRealtimeStt();
      if (realtimeRetryAllowed() && typeof WebSocket === 'function') {
        startRealtimeVoiceCapture().catch(handleRealtimeSttFailure);
        return true;
      }
      return startFallbackVoiceCapture();
    }
    activateRealtimeRecognizer(state.realtimeStt);
    return true;
  }
  if (realtimeRetryAllowed() && !state.realtimeSttStarting && typeof WebSocket === 'function') {
    if (
      typeof window.MediaRecorder === 'function'
      && (!state.ttsWebSocketStatusLoaded || state.rolloutLowLatencyV2 || state.rolloutBilingualV2)
    ) {
      startFallbackVoiceCapture();
    }
    else if (state.vad) {
      // A fallback recognizer may have been attached while the authenticated
      // rollout assignment was loading. Flag-off users return to the existing
      // realtime path before the session becomes live.
      try { state.vad.stop(); } catch {}
      state.vad = null;
    }
    startRealtimeVoiceCapture().catch(handleRealtimeSttFailure);
    return true;
  }
  return startFallbackVoiceCapture();
}

function startFallbackVoiceCapture() {
  if (experienceEnabled() && interactionPolicy().inputMode === 'push-to-talk') return false;
  if (!state?.micStream || !state.connected || state.muted || state.ending || state.voiceBusy) return false;
  if (state.vad) return true;
  if (typeof window.MediaRecorder !== 'function') {
    showToast(t('voice2.connectError') || 'Could not start Live Voice.', 'error');
    trackEvent('error_voice2', { stage: 'mediarecorder_missing' });
    return false;
  }
  try {
    const captureEpoch = state.captureEpoch;
    const vad = attachVad(state.micStream, {
      audioContext: state.audioContext,
      threshold: 0.025,
      silenceMs: interactionPolicy().endpointSilenceMs,
      onSpeech: () => { if (captureEpochIsCurrent(captureEpoch)) beginRecording(captureEpoch); },
      onSilence: () => { if (captureEpochIsCurrent(captureEpoch)) finishRecording(captureEpoch); },
    });
    if (!vad) throw new Error('voice_audio_context_not_running');
    state.vad = vad;
    state.sttMode = 'fallback';
    captions?.setHint(t('voice2.hint') || 'Speak naturally. Tap the portrait to interrupt.');
    markRecognizerActive();
    return true;
  } catch (e) {
    trackEvent('error_voice2', { stage: 'vad_start', name: e?.name || 'unknown' });
    state.sessionFailureCode ||= 'capture_vad_start';
    // A silent dead-end here leaves "Live" over a dead mic. Say so and keep
    // a recovery action available.
    captions?.setHint(t('voice2.captureFailedHint') || 'Microphone capture failed. Tap End, then Connect to retry.');
    showToast(t('voice2.connectError') || 'Could not start Live Voice.', 'error');
    return false;
  }
}

function stopVoiceCapture({ discard = false } = {}) {
  if (state?.realtimeStt) state.realtimeStt.pause?.();
  if (state?.vad) {
    try { state.vad.stop(); } catch {}
    state.vad = null;
  }
  stopCurrentRecording({ discard });
}

function recoverRecorderFailure(recorder, error, epoch, stageName = 'recording_error') {
  if (!state || state.mediaRecorder !== recorder) return;
  state.discardRecording = true;
  state.mediaRecorder = null;
  state.mediaChunks = [];
  state.recording = false;
  state.recordingStartedAt = 0;
  state.voiceBusy = false;
  if (state.vad) {
    try { state.vad.stop(); } catch {}
    state.vad = null;
  }
  try {
    if (recorder?.state === 'recording') recorder.stop();
  } catch {}
  trackEvent('error_voice2', { stage: stageName, name: error?.name || 'unknown' });
  if (captureEpochIsCurrent(epoch)) {
    setVisualState('idle');
    queueMicrotask(() => {
      if (captureEpochIsCurrent(epoch) && !state.voiceBusy) {
        startVoiceCapture();
        markRecognizerActive();
      }
    });
  }
}

function beginRecording(epoch = state?.captureEpoch) {
  if (!captureEpochIsCurrent(epoch) || state.voiceBusy || state.recording) return;
  const recordingState = state;
  const mimeType = chooseRecorderMimeType();
  try {
    const recorder = new window.MediaRecorder(state.micStream, mimeType ? { mimeType } : undefined);
    let recorderSettled = false;
    state.mediaRecorder = recorder;
    state.mediaChunks = [];
    state.discardRecording = false;
    state.recording = true;
    state.recordingEpoch = epoch;
    state.recordingStartedAt = Date.now();
    recorder.addEventListener('dataavailable', (ev) => {
      if (state === recordingState && state.mediaRecorder === recorder
          && captureEpochIsCurrent(epoch) && ev.data && ev.data.size > 0) state.mediaChunks.push(ev.data);
    });
    recorder.addEventListener('stop', () => {
      if (recorderSettled) return;
      recorderSettled = true;
      if (state !== recordingState || state.mediaRecorder !== recorder) return;
      const chunks = state.mediaChunks.slice();
      const discard = state.discardRecording
        || !captureEpochIsCurrent(epoch)
        || Date.now() - state.recordingStartedAt < 350;
      const type = recorder.mimeType || mimeType || 'audio/webm';
      if (state.mediaRecorder === recorder) state.mediaRecorder = null;
      state.mediaChunks = [];
      state.recording = false;
      state.recordingStartedAt = 0;
      state.discardRecording = false;
      if (discard || !chunks.length) {
        state.voiceBusy = false;
        if (captureEpochIsCurrent(epoch)) {
          setVisualState('idle');
          startVoiceCapture();
        }
        return;
      }
      const blob = new Blob(chunks, { type });
      if (blob.size < 500) {
        state.voiceBusy = false;
        if (captureEpochIsCurrent(epoch)) {
          setVisualState('idle');
          startVoiceCapture();
        }
        return;
      }
      handleRecordedSpeech(blob, epoch).catch((e) => {
        trackEvent('error_voice2', { stage: 'recorded_speech', name: e?.name || 'unknown' });
      });
    }, { once: true });
    recorder.addEventListener('error', (ev) => {
      if (recorderSettled) return;
      recorderSettled = true;
      recoverRecorderFailure(recorder, ev?.error || new Error('media_recorder_error'), epoch);
    });
    recorder.start(100);
    setVisualState('listening', t('voice2.listening') || 'Listening...');
  } catch (e) {
    recoverRecorderFailure(state.mediaRecorder, e, epoch, 'recording_start');
  }
}

function finishRecording(epoch = state?.captureEpoch) {
  if (!captureEpochIsCurrent(epoch) || state.recordingEpoch !== epoch) return;
  if (!state?.mediaRecorder || state.mediaRecorder.state !== 'recording') return;
  state.voiceBusy = true;
  state.lastSpeechEndedAtMs = experienceEnabled() ? state.activityTracker.snapshot().speechEndedAtMs : Math.max(0, Date.now() - 300);
  setStatus(t('voice2.thinking') || 'Thinking…', 'connecting');
  setVisualState('thinking', t('voice2.thinking') || 'Thinking...');
  stopVoiceCapture();
}

async function transcribeRecordedBlob(blob, signal) {
  const fd = new FormData();
  const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('mpeg') ? 'mp3' : 'webm';
  fd.append('audio', blob, `voice.${ext}`);
  const headers = { 'x-language': state.language };
  if (bilingualSttEnabled()) headers['x-stt-mode'] = 'bilingual';
  const out = await api('/api/stt', {
    method: 'POST',
    headers,
    body: fd,
    signal,
    timeoutMs: 30000,
  });
  return {
    text: normalizeVisibleText(out?.text || '', { trim: true }),
    detectedLanguage: baseLanguageCode(out?.detectedLanguage),
  };
}

async function handleRecordedSpeech(blob, epoch = state?.captureEpoch) {
  if (!captureEpochIsCurrent(epoch)) return;
  const transcriptionState = state;
  abortPendingTranscription();
  const controller = new AbortController();
  state.transcriptionController = controller;
  const stillCurrent = () => state === transcriptionState
    && state.transcriptionController === controller
    && !controller.signal.aborted
    && captureEpochIsCurrent(epoch);
  let submitted = false;
  try {
    const transcript = await transcribeRecordedBlob(blob, controller.signal);
    if (!stillCurrent()) return;
    const text = transcript.text;
    if (!text) {
      captions?.setHint(t('voice2.cantHearYou') || "Can you speak up? I can't hear you.");
      return;
    }
    if (transcript.detectedLanguage) state.lastDetectedInputLanguage = transcript.detectedLanguage;
    submitted = true;
    await runVoiceTurn(text, {
      busyAlreadySet: true,
      audioBlob: blob,
      speechEndedAtMs: state.lastSpeechEndedAtMs || undefined,
      detectedInputLanguage: transcript.detectedLanguage,
      captureEpoch: epoch,
    });
  } catch (e) {
    if (!stillCurrent()) return;
    showToast(t('voice2.serverError') || 'Tutor connection hiccup.', 'error');
    trackEvent('error_voice2', {
      stage: 'stt',
      status: e?.status || 0,
      code: e?.body?.error || e?.code || 'unknown',
    });
  } finally {
    const recoverCapture = !submitted && stillCurrent();
    if (state === transcriptionState && state.transcriptionController === controller) {
      state.transcriptionController = null;
    }
    if (recoverCapture) {
      state.voiceBusy = false;
      if (state.connected) {
        setVisualState('idle');
        startVoiceCapture();
      }
    }
  }
}

function recentChatMessages() {
  return conversationStore.get().messages
    .slice(-20)
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '').slice(0, 4000),
    }))
    .filter((m) => m.content);
}

function releaseAudioCleanup() {
  state.activeAudio = null;
  state.activeAudioStop = null;
  captions?.setAudioElement?.(null);
  releaseRemoteAnalyserBinding();
  if (state.audioRecoveryRequired && !state.audioOutput?.retained) {
    state.audioRecoveryRequired = false;
    const panel = _dockRoot?.querySelector('[data-slot="audio-recovery"]');
    if (panel) panel.hidden = true;
  }
}

function bindActiveAudio(audio, stop) {
  if (!state || !audio) return false;
  if (state.activeAudio && state.activeAudio !== audio) {
    const previousAudio = state.activeAudio;
    const previousStop = state.activeAudioStop;
    state.activeAudioStop = null;
    stopAudioPlayback(previousAudio, previousStop);
    releaseAudioCleanup();
  }
  state.activeAudio = audio;
  state.activeAudioStop = typeof stop === 'function' ? stop : null;
  captions?.setAudioElement?.(audio);
  attachAnalyserToAudioElement(audio);
  state.audioOutput?.setContextRouting(!!state.remoteAnalyserBinding?.source);
  return true;
}

function reportTtsError(error, stageName = 'playback') {
  const code = error?.body?.error || error?.code || error?.name || 'unknown';
  trackEvent('error_tts', {
    stage: stageName,
    status: error?.status || 0,
    code: String(code).slice(0, 80),
  });
  if (code === 'tts_voice_not_configured') {
    trackEvent('voice2_voice_config_missing', {
      language: state?.language,
      persona: state?.persona?.id,
    });
  }
  const now = Date.now();
  if (state) {
    state.ttsErrorCount += 1;
    state.sessionFailureCode ||= `tts_${String(code).slice(0, 40)}`;
  }
  if (!state || now - (state.lastTtsErrorAt || 0) < 8000) return;
  state.lastTtsErrorAt = now;
  showToast(t('voice2.audioError') || 'Tutor audio could not play.', 'error');
}

function reportPersonaVoiceFallback(ttsRes, turnContext) {
  const kind = String(ttsRes?.headers?.get?.('X-TTS-Voice-Kind') || ttsRes?.voiceKind || ttsRes?.kind || '').trim().toLowerCase();
  if (!kind || kind === 'persona' || kind === 'persona_generic') return;
  trackEvent('voice2_persona_voice_fallback', {
    persona: turnContext?.personaId || 'unknown',
    language: turnContext?.language || state?.language || 'unknown',
    voiceKind: kind.slice(0, 40),
    fallback: ttsRes?.headers?.get?.('X-TTS-Fallback') === '1' || !!ttsRes?.usingFallback,
  });
}

// Pipelined chat → TTS: starts playing audio for each sentence as soon as
// the LLM produces it, rather than waiting for the full response. This cuts
// time-to-first-audio from ~6-11s down to ~2-4s by overlapping LLM generation
// with TTS playback. Sentence boundaries are detected from punctuation or
// forced at short thresholds so the user hears the first audio quickly.
function resetTtsWebSocketCache() {
  if (!state) return;
  state.ttsWebSocketTokenPromise = null;
  state.ttsWebSocketUnavailable = false;
}

function markTtsWebSocketReadiness(readiness = null) {
  if (!state) return false;
  const enabled = readiness?.tts?.websocket?.enabled === true || readiness?.media?.ttsWebsocket === true;
  state.rolloutLowLatencyV2 = readiness?.rollout?.lowLatencyV2 === true;
  state.rolloutBilingualV2 = readiness?.rollout?.bilingualV2 === true;
  state.ttsWebSocketEnabled = !!enabled;
  state.ttsWebSocketStatusLoaded = true;
  if (!enabled) {
    state.ttsWebSocketTokenPromise = null;
    state.ttsWebSocketUnavailable = true;
  }
  return !!enabled;
}

function warmTtsWebSocketReadiness() {
  if (!state) return Promise.resolve(false);
  if (state.ttsWebSocketStatusLoaded) return Promise.resolve(!!state.ttsWebSocketEnabled);
  if (state.ttsWebSocketStatusPromise) return state.ttsWebSocketStatusPromise;
  const statusState = state;
  state.ttsWebSocketStatusPromise = api('/api/voice/status', {
    method: 'GET',
    silent: true,
    timeoutMs: 8000,
  })
    .then((readiness) => {
      if (state !== statusState) return false;
      return markTtsWebSocketReadiness(readiness);
    })
    .catch((err) => {
      if (state === statusState) markTtsWebSocketReadiness(null);
      nonCritical(err, 'voice2.ttsWebSocketReadiness');
      return false;
    })
    .finally(() => {
      if (state === statusState) state.ttsWebSocketStatusPromise = null;
    });
  return state.ttsWebSocketStatusPromise;
}

async function getTtsWebSocketInfo(turnContext = {}, signal = null) {
  if (!state || typeof WebSocket !== 'function') return null;
  if (!state.ttsWebSocketStatusLoaded) warmTtsWebSocketReadiness();
  if (state.ttsWebSocketEnabled !== true || state.ttsWebSocketUnavailable) return null;
  if (state.ttsWebSocketTokenPromise) return state.ttsWebSocketTokenPromise;
  state.ttsWebSocketTokenPromise = api('/api/voice/tts-token', {
    method: 'POST',
    body: {
      language: turnContext.language || state.language,
      personaId: turnContext.personaId || state.persona?.id || 'sophia',
      speechSpeed: turnContext.voicePolicy?.speechSpeed || interactionPolicy().speechSpeed,
    },
    silent: true,
    signal,
    timeoutMs: 8000,
  })
    .then((info) => {
      trackEvent('voice2_tts_websocket_ready', {
        language: info?.language || turnContext.language || state?.language,
        voiceKind: info?.voiceKind || 'unknown',
      });
      return info;
    })
    .catch((err) => {
      if (err?.name === 'AbortError' || err?.code === 'timeout') return null;
      if (err?.status === 503 || err?.body?.error === 'tts_websocket_disabled') {
        if (state) {
          state.ttsWebSocketEnabled = false;
          state.ttsWebSocketStatusLoaded = true;
          state.ttsWebSocketUnavailable = true;
        }
      }
      trackEvent('voice2_tts_websocket_fallback', {
        language: turnContext.language || state?.language,
        code: String(err?.body?.error || err?.code || err?.status || 'unknown').slice(0, 80),
      });
      return null;
    })
    .finally(() => {
      if (state) state.ttsWebSocketTokenPromise = null;
    });
  return state.ttsWebSocketTokenPromise;
}

// Voice pronunciation evidence helpers.
async function blobToBase64(blob) {
  const reader = new FileReader();
  return await new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function voiceModeForTurn(turnContext = {}) {
  return resolveVoiceModeForTurn(turnContext);
}

function activePromptScoresPronunciation(prompt = null) {
  const skill = String(prompt?.skill || prompt?.category || '').toLowerCase();
  return skill === 'pronunciation' || String(prompt?.id || '').startsWith('pronunciation-');
}

function shouldScoreVoiceTarget(target = null) {
  if (!target?.text) return false;
  return target.lessonEvidence === true
    || !PRONUNCIATION_SKIP_MODES.has(String(target.mode || ''))
    || activePromptScoresPronunciation(target.prompt);
}

function extractPronunciationTarget(text, language = 'en') {
  const clean = normalizeSpeechText(text || '', { trim: true }).replace(/\s+/g, ' ');
  if (!clean) return '';
  const quoted = clean.match(/["'“”]([^"'“”]{2,140})["'“”]/);
  if (quoted?.[1]) return quoted[1].trim();
  const prompted = clean.match(/(?:repeat|say|shadow|try|repite|di|repita|pronounce)[:：-]\s*([^.!?。！？]{2,140})/i);
  if (prompted?.[1]) return prompted[1].trim();
  const sentenceParts = clean
    .split(/(?<=[.!?。！？])\s+|\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const maxWords = ['zh', 'ja', 'ko'].includes(language) ? 28 : 14;
  for (const part of sentenceParts) {
    const words = part.split(/\s+/).filter(Boolean);
    if (part.length >= 2 && part.length <= 140 && words.length <= maxWords) return part.replace(/[.!?。！？]+$/, '');
  }
  return clean.slice(0, 140);
}

function rememberAssistantPronunciationTarget(assistantText, turnContext = {}) {
  if (!state) return;
  const mode = voiceModeForTurn(turnContext);
  const prompt = turnContext.activePrompt || null;
  if (PRONUNCIATION_SKIP_MODES.has(mode) && !activePromptScoresPronunciation(prompt)) {
    state.lastVoiceTarget = null;
    return;
  }
  const targetText = extractPronunciationTarget(assistantText, turnContext.language);
  state.lastVoiceTarget = targetText
    ? {
        text: targetText,
        language: turnContext.language,
        mode,
        prompt,
        ts: Date.now(),
      }
    : null;
}

async function scoreVoicePronunciation({ audioBlob, target }) {
  if (!state || !audioBlob?.size || !shouldScoreVoiceTarget(target)) return null;
  if (Date.now() - Number(target.ts || 0) > 10 * 60 * 1000) return null;
  const scoringState = state;
  const voiceSessionId = String(scoringState.voiceSessionId || '');
  try {
    if (scoringState.sessionStartPromise) await scoringState.sessionStartPromise;
    const audioBase64 = await blobToBase64(audioBlob);
    const result = await api('/api/pronunciation', {
      method: 'POST',
      body: {
        audioBase64,
        targetText: target.text,
        language: target.language || state.language,
        mime: audioBlob.type || 'audio/webm',
        requestId: crypto.randomUUID(),
        activityKind: 'voice_pronunciation',
        ...scoringState.courseContext,
        ...(voiceSessionId ? { voiceSessionId } : {}),
      },
      timeoutMs: 30000,
    });
    if (state !== scoringState) return result;
    const score = Number(result?.score || result?.overallScore || 0) || 0;
    const focus = result?.focus || null;
    const weakItems = (Array.isArray(result?.weakItems) ? result.weakItems : Array.isArray(result?.weakWords) ? result.weakWords : [])
      .map((item) => String(item?.word || item || '').trim())
      .filter(Boolean)
      .slice(0, 8);
    const pronunciationEvidenceId = (
      result?.evidence?.kind === 'pronunciation_scored'
      && result?.evidence?.authority === 'pronunciation_api'
      && result?.evidence?.verified === true
      && String(result?.evidence?.voiceSessionId || '') === voiceSessionId
    )
      ? String(result.evidence.id || '')
      : '';
    state.voicePronunciationScores.push({
      score,
      focus,
      weakItems,
      pronunciationEvidenceId,
      voiceSessionId,
      targetText: target.text,
      mode: target.mode,
      ts: Date.now(),
    });
    state.voicePronunciationScores = state.voicePronunciationScores.slice(-12);
    const focusItem = String(focus?.item || weakItems[0] || '').trim();
    if (focusItem) captions?.setHint(`${t('practice.activities.pronunciationTuneup.tag') || 'Sound focus'}: ${focusItem}`);
    trackEvent('voice2_pronunciation_scored', {
      language: target.language || state.language,
      mode: target.mode,
      score: Math.round(score * 100),
      focusType: focus?.type || '',
    });
    return result;
  } catch (e) {
    trackEvent('error_voice2', {
      stage: 'pronunciation_score',
      status: e?.status || 0,
      code: e?.body?.error || e?.code || 'unknown',
    });
    return null;
  }
}

function voicePronunciationAverage() {
  const scores = (state?.voicePronunciationScores || [])
    .map((item) => Number(item.score))
    .filter(Number.isFinite);
  if (!scores.length) return null;
  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

function voicePronunciationNextAction() {
  const latest = (state?.voicePronunciationScores || []).slice().reverse()
    .find((item) => item?.focus?.item || item?.weakItems?.length);
  const item = String(latest?.focus?.item || latest?.weakItems?.[0] || '').trim();
  if (!item) return null;
  return `${t('practice.activities.pronunciationTuneup.tag') || 'Sound focus'}: ${item}`;
}

function applyVoiceFeedbackEvent(event, turnContext) {
  if (!state || !event || event.event !== 'voice_feedback') return;
  const errorFamily = VOICE_FEEDBACK_FAMILIES.has(event.errorFamily)
    ? event.errorFamily
    : 'none';
  const feedbackType = VOICE_FEEDBACK_TYPES.has(event.feedbackType)
    ? event.feedbackType
    : 'none';
  const uptake = VOICE_UPTAKE_VALUES.has(event.uptake)
    ? event.uptake
    : 'not_observed';
  const recurrenceCount = Math.max(0, Math.min(9, Math.trunc(Number(event.recurrenceCount) || 0)));
  const upgradedPhrase = normalizeSpeechText(event.upgradedPhrase || '', { trim: true })
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);

  // Only the server's private structured feedback event can populate this
  // summary field. Never infer a correction from raw learner/tutor captions.
  if (upgradedPhrase) state.upgradedPhrase = upgradedPhrase;
  if (errorFamily !== 'none' || uptake !== 'not_observed') {
    trackEvent('voice2_correction_uptake', {
      language: turnContext?.language || state.language,
      level: turnContext?.level || state.level,
      errorFamily,
      feedbackType,
      uptake,
      recurrenceCount,
    });
  }
  if (uptake === 'repaired') {
    trackEvent('voice2_self_repair', {
      language: turnContext?.language || state.language,
      level: turnContext?.level || state.level,
      errorFamily,
    });
  }
}

// Avatar delivery cue from the tutor LLM (emotion + one-shot gesture).
// The server strips the private `^^^act:` line from the reply and emits it
// as an SSE `acting` event; here we re-validate and drive the portrait rig.
function applyActingCue(event, turnContext) {
  if (!state || !event || event.event !== 'acting') return;
  const emotion = ACT_EMOTIONS.has(event.emotion) ? event.emotion : null;
  const gesture = ACT_GESTURES.has(event.gesture) ? event.gesture : 'none';
  if (!emotion && gesture === 'none') return;
  try { stage?.setActing?.({ emotion, gesture }); } catch { /* rig is optional polish */ }
  trackEvent('voice2_acting_cue', {
    language: turnContext?.language || state.language,
    persona: turnContext?.personaId || state.personaId,
    emotion: emotion || 'none',
    gesture,
  });
}

// Pipelined chat -> TTS: starts playing audio for each sentence as soon as
// the LLM produces it, rather than waiting for the full response.
async function streamChatWithSentenceTTSLegacy(signal, turnContext) {
  turnContext.latencyTracker?.markRequest(Date.now());
  const res = await apiStream('/api/chat', {
    messages: recentChatMessages(),
    language: turnContext.language,
    nativeLanguage: turnContext.nativeLanguage,
    level: turnContext.level,
    mode: 'conversation',
    source: 'voice',
    conversationId: turnContext.conversationId,
    requestedEngine: 'fast',
    topic: voicePromptTopicForTurn(turnContext),
    promptId: voicePromptIdForTurn(turnContext),
    practiceRunId: turnContext.activePrompt?.practiceRunId || '',
    voiceMode: resolveVoiceModeForTurn(turnContext),
    topicId: turnContext.activePrompt?.curriculum?.topicId || null,
    persona: turnContext.personaId,
    turnId: turnContext.turnId,
    turnStartedAtMs: turnContext.turnStartedAtMs,
    voiceSessionId: turnContext.voiceSessionId,
    courseContext: turnContext.courseContext || undefined,
    turnEvidence: turnContext.turnEvidence || undefined,
  }, { signal });

  let fullText = '';
  let spokenAssistantText = '';
  let buffer = '';
  let assistantCaptionShown = false;
  let prevChunk = Promise.resolve();
  let playbackReceiptChain = Promise.resolve();
  let stopped = false;
  const spokenChunkKeys = new Set();
  signal.addEventListener('abort', () => {
    stopped = true;
    if (fullText.trim() && normalizeTtsChunkForDuplicate(fullText) !== normalizeTtsChunkForDuplicate(spokenAssistantText)) preserveUnheardVoiceText(turnContext, fullText, spokenAssistantText);
    playbackReceiptChain = playbackReceiptChain.then(() => confirmPlayedVoiceTurn(
      turnContext,
      spokenAssistantText,
      spokenAssistantText ? 'interrupted' : 'failed',
    ));
  }, { once: true });
  const isStale = () => stopped
    || signal.aborted
    || !state
    || state.personaSegmentId !== turnContext.personaSegmentId
    || state.activeLanguageSegmentId !== turnContext.languageSegmentId;

  const SENTENCE_RE = /[.!?。！？\n]\s*/;
  const FAST_CHUNK_TARGET = 96;
  const MIN_FAST_CHUNK = 32;
  let ttsPreviousText = '';

  function ttsChunkFingerprint(text) {
    return normalizeTtsChunkForDuplicate(text);
  }

  function extractSentence() {
    const m = buffer.match(SENTENCE_RE);
    if (!m) {
      if (buffer.length > FAST_CHUNK_TARGET) {
        const sp = buffer.lastIndexOf(' ', FAST_CHUNK_TARGET);
        if (sp > MIN_FAST_CHUNK) {
          const part = buffer.slice(0, sp);
          buffer = buffer.slice(sp);
          return part;
        }
        if (['ja', 'zh', 'ko'].includes(turnContext.language) && buffer.length > FAST_CHUNK_TARGET + 24) {
          const part = buffer.slice(0, FAST_CHUNK_TARGET);
          buffer = buffer.slice(FAST_CHUNK_TARGET);
          return part;
        }
      }
      return null;
    }
    const end = m.index + m[0].length;
    const s = buffer.slice(0, end);
    buffer = buffer.slice(end);
    return s;
  }

  const playChunk = (text) => {
    const chunkText = normalizeSpeechText(text, { trim: true });
    if (!chunkText || chunkText.length < 2) return;
    const chunkKey = ttsChunkFingerprint(chunkText);
    const duplicateReason = ttsChunkDuplicateReason(chunkText, spokenAssistantText, spokenChunkKeys);
    if (duplicateReason) {
      trackEvent('voice2_tts_chunk_duplicate_suppressed', {
        language: turnContext.language,
        persona: turnContext.personaId,
        chars: chunkText.length,
        reason: duplicateReason,
      });
      return;
    }
    if (chunkKey) spokenChunkKeys.add(chunkKey);
    let recordedAsSpoken = false;
    let captionShownForChunk = false;
    const pendingTtsAlignments = [];
    function showSpokenCaption() {
      if (captionShownForChunk || isStale()) return;
      captionShownForChunk = true;
      assistantCaptionShown = true;
      captions?.append({ role: 'assistant', text: chunkText, persona: turnContext.persona });
      pendingTtsAlignments.forEach((alignment) => captions?.setCharAlignment?.(alignment));
    }
    prevChunk = prevChunk.then(async () => {
      if (isStale()) return;
      let audioRef = null;
      try {
        const previousText = ttsPreviousText;
        let first = false;
        let settleAudio;
        let audioWaitTimer = null;
        let suppressPreAudioPlaybackError = false;
        const audioSettled = new Promise((resolve) => { settleAudio = resolve; });
        const finishAudioWait = ({ forceStop = false, reason = 'settled' } = {}) => {
          if (forceStop && audioRef && state?.activeAudio === audioRef) {
            const stop = state.activeAudioStop;
            state.activeAudioStop = null;
            trackEvent('voice2_audio_watchdog_stop', {
              language: turnContext.language,
              persona: turnContext.personaId,
              reason,
            });
            stopAudioPlayback(audioRef, stop);
            releaseAudioCleanup();
          }
          if (audioWaitTimer) clearTimeout(audioWaitTimer);
          try { settleAudio?.(); } catch {}
          audioWaitTimer = null;
          settleAudio = null;
        };
        audioWaitTimer = setTimeout(
          () => finishAudioWait({ forceStop: true, reason: 'timeout' }),
          Math.min(60_000, Math.max(12_000, chunkText.length * 140)),
        );
        const bindAudio = (audio, stop) => {
          audioRef = audio;
          if (isStale()) {
            try { stop?.(); } catch {}
            finishAudioWait({ reason: 'stale' });
            return;
          }
          bindActiveAudio(audio, stop);
        };
        const playbackCallbacks = voiceAudioCallbacks({
          signal,
          onPlaybackBlocked: () => { if (audioWaitTimer) clearTimeout(audioWaitTimer); preserveUnheardVoiceText(turnContext, fullText || chunkText, spokenAssistantText); },
          onPlaybackResumed: () => { audioWaitTimer = setTimeout(() => finishAudioWait({ forceStop: true, reason: 'timeout' }), Math.min(60_000, Math.max(12_000, chunkText.length * 140))); },
          onStart: () => setVisualState('speaking', speakingLabel()),
          onFirstAudible: () => {
            if (first) return; first = true;
            hideUnheardAudioNote();
            turnContext.latencyTracker?.markFirstAudible(Date.now());
            showSpokenCaption();
            captions?.startWordHighlight?.(performance.now());
            setVisualState('speaking', speakingLabel());
          },
          onEnd: () => {
            if (first) turnContext.latencyTracker?.markAudioEnd(Date.now());
            if (first && !recordedAsSpoken) {
              showSpokenCaption();
              recordedAsSpoken = true;
              spokenAssistantText = appendHeardSpeech(spokenAssistantText, chunkText, turnContext.language);
              // Checkpoint completed chunks. If a later chunk is interrupted,
              // these words remain durable; the final call upgrades the state
              // to complete when the whole response finishes.
              playbackReceiptChain = playbackReceiptChain
                .then(() => confirmPlayedVoiceTurn(turnContext, spokenAssistantText, 'interrupted'));
            }
            if (state?.activeAudio === audioRef) releaseAudioCleanup();
            finishAudioWait({ reason: 'end' });
          },
          onError: (e) => {
            if (suppressPreAudioPlaybackError && !first) {
              if (state?.activeAudio === audioRef) releaseAudioCleanup();
              audioRef = null;
              trackEvent('voice2_tts_websocket_fallback', {
                language: turnContext.language,
                code: String(e?.code || e?.name || 'playback_error').slice(0, 80),
              });
              return;
            }
            // Turn-aborted reads no longer reach this callback (the stream
            // player and the gesture owner both filter signal aborts), so
            // anything arriving here — including fetch timeouts — is real.
            reportTtsError(e, 'playback');
            preserveUnheardVoiceText(turnContext, fullText || chunkText, spokenAssistantText);
            if (state?.activeAudio === audioRef) releaseAudioCleanup();
            finishAudioWait({ reason: 'error' });
          },
          onAudioReady: bindAudio,
        });
        let result = null;
        const wsInfo = await getTtsWebSocketInfo(turnContext, signal);
        if (wsInfo && !isStale()) {
          reportPersonaVoiceFallback(wsInfo, turnContext);
          suppressPreAudioPlaybackError = true;
          try {
            result = await playTtsWebSocket(wsInfo, chunkText, {
              ...playbackCallbacks,
              signal,
              onAlignment: (alignment) => {
                pendingTtsAlignments.push(alignment);
                if (captionShownForChunk) captions?.setCharAlignment?.(alignment);
              },
            });
            if (result?.outcome === 'terminal_failure' || !result?.audio) result = null;
            if (result) {
              trackEvent('voice2_tts_websocket_chunk', {
                language: turnContext.language,
                persona: turnContext.personaId,
                chars: chunkText.length,
              });
            }
          } catch (e) {
            if (e?.name === 'AbortError') throw e;
            trackEvent('voice2_tts_websocket_fallback', {
              language: turnContext.language,
              code: String(e?.code || e?.name || e?.message || 'socket_error').slice(0, 80),
            });
          } finally {
            suppressPreAudioPlaybackError = false;
          }
        }
        let terminalError = null;
        if (!result && !first) {
          // Documented WS1 recovery: a terminal playback failure before any
          // audible audio is usually a truncated byte stream. One silent
          // re-fetch with fresh bytes recovers the chunk without the learner
          // noticing; a second failure falls through to the terminal report.
          for (let attempt = 0; attempt < 2 && !result && !first; attempt += 1) {
            try {
              const ttsRes = await apiBinary('/api/tts', {
                text: chunkText,
                language: turnContext.language,
                personaId: turnContext.personaId,
                latencyMode: 'low',
                speechSpeed: turnContext.voicePolicy?.speech_speed || 1,
                previousText,
              }, { signal, timeoutMs: 20_000 });
              reportPersonaVoiceFallback(ttsRes, turnContext);
              if (isStale()) return;
              const played = await playAudioStream(ttsRes, playbackCallbacks);
              if (played?.audio && played.outcome !== 'terminal_failure') result = played;
              else terminalError = played?.error;
            } catch (e) {
              // 4xx responses (quota, auth, validation) are not transient —
              // retrying them only doubles provider load during an outage.
              if (e?.name === 'AbortError' || attempt === 1 || (e?.status >= 400 && e?.status < 500)) throw e;
            }
          }
        }
        if (!result) {
          reportTtsError(terminalError || new Error('tts_playback_unavailable'), terminalError ? 'playback_terminal' : 'playback_unavailable');
          return;
        }
        if (isStale()) {
          try { result.stop?.(); } catch {}
          if (state?.activeAudio === audioRef) releaseAudioCleanup();
          finishAudioWait({ reason: 'stale' });
          return;
        }
        if (!audioRef) bindAudio(result.audio, result.stop);
        await audioSettled;
        ttsPreviousText = `${ttsPreviousText} ${chunkText}`.trim().slice(-1000);
      } catch (e) {
        if (e?.name !== 'AbortError') {
          reportTtsError(e, 'tts_chunk');
          preserveUnheardVoiceText(turnContext, fullText || chunkText, spokenAssistantText);
        }
      }
    });
  };

  for await (const evt of sseEvents(res)) {
    if (isStale()) break;
    if (evt.event === 'meta') {
      state.conversationId = evt.conversationId || state.conversationId;
      turnContext.conversationId = state.conversationId;
      conversationStore.set({ conversationId: state.conversationId });
      captions?.setLanguages({
        target: turnContext.language,
        native: turnContext.nativeLanguage,
        level: turnContext.level,
        conversationId: state.conversationId,
      });
    } else if (evt.event === 'voice_feedback') {
      applyVoiceFeedbackEvent(evt, turnContext);
    } else if (evt.event === 'acting') {
      applyActingCue(evt, turnContext);
    } else if (evt.event === 'turn_persisted' && evt.practiceRun) {
      applyTurnPersistedEvent(evt);
    } else if (evt.event === 'generation_complete') {
      turnContext.latencyTracker?.markModelComplete(Date.now());
      turnContext.latencyTracker?.markServerTiming(evt.timing);
    } else if (evt.delta) {
      turnContext.latencyTracker?.markFirstToken(Date.now());
      const cleanDelta = normalizeSpeechText(evt.delta, { trim: false });
      if (!cleanDelta) continue;
      fullText += cleanDelta;
      if (conversationStore.get().pendingVoiceDisplay?.turnId === turnContext.turnId) preserveUnheardVoiceText(turnContext, fullText, spokenAssistantText, !!state?.audioRecoveryRequired);
      buffer += cleanDelta;
      let s;
      while ((s = extractSentence())) playChunk(s);
    } else if (evt.event === 'error') {
      // Let runVoiceTurn handle this as a recoverable empty turn, not a fatal stream error.
      if (evt.error === 'empty_assistant_reply') {
        break;
      }
      throw new Error(evt.error || 'chat_stream_error');
    }
  }

  if (buffer.trim()) playChunk(buffer);
  await prevChunk;
  await playbackReceiptChain;
  if (isStale()) return '';
  if (reconcileUnheardVoiceText(turnContext, spokenAssistantText) && assistantCaptionShown) captions?.finalizeAssistantLine?.(null, { preserveCurrent: true });
  // The Voice transcript is an audio truth record: generated-but-unplayed
  // text must not be handed to the next turn as though the learner heard it.
  return spokenAssistantText.trim();
}

function delayValue(ms, value = null) {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

// Both stream consumers (chunked playback + the generation pipe) apply the
// same practice-run persistence onto the active prompt.
function hideUnheardAudioNote() {
  const note = _dockRoot?.querySelector('[data-slot="audio-note"]');
  if (note) note.hidden = true;
}

function applyTurnPersistedEvent(evt) {
  if (state.activePrompt?.practiceRunId === evt.practiceRun.practiceRunId) {
    state.activePrompt = {
      ...state.activePrompt,
      practiceStatus: evt.practiceRun.status || state.activePrompt.practiceStatus,
      practiceTurnCount: evt.practiceRun.turnCount ?? state.activePrompt.practiceTurnCount,
      teaching: evt.practiceRun.teaching || state.activePrompt.teaching || null,
    };
    conversationStore.set({ activePrompt: state.activePrompt });
    renderVoicePrompt(_dockRoot);
  }
}

function nativeScaffoldText(value, language) {
  const text = normalizeSpeechText(value || '', { trim: true });
  if (!text) return '';
  const code = baseLanguageCode(language);
  try {
    if (globalThis.Intl?.Segmenter) {
      const parts = [...new Intl.Segmenter(language || 'en', { granularity: 'word' }).segment(text)];
      let words = 0;
      let end = 0;
      for (const part of parts) {
        end = part.index + part.segment.length;
        if (part.isWordLike) words += 1;
        if (words >= 7) break;
      }
      if (words >= 3 && end > 0) return text.slice(0, end).trim();
      if (!['ja', 'zh', 'ko'].includes(code)) return '';
    }
  } catch { /* whitespace/code-point fallback */ }
  if (['ja', 'zh', 'ko'].includes(code)) {
    const points = Array.from(text);
    return points.length >= 3 ? points.slice(0, 7).join('').trim() : '';
  }
  const words = text.split(/\s+/).filter(Boolean);
  return words.length >= 3 ? words.slice(0, 7).join(' ').trim() : '';
}

function appendHeardSpeech(current, next, language) {
  const prior = normalizeSpeechText(current || '', { trim: true });
  const segment = normalizeSpeechText(next || '', { trim: true });
  if (!prior) return segment.slice(0, 4000);
  if (!segment || prior.length >= 4000) return prior.slice(0, 4000);
  const separator = ['zh', 'ja', 'ko'].includes(baseLanguageCode(language)) ? '' : ' ';
  return `${prior}${separator}${segment}`.slice(0, 4000);
}

function createLinkedTransportController(signal) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener?.('abort', abort, { once: true });
  return {
    controller,
    dispose: () => signal?.removeEventListener?.('abort', abort),
  };
}

function receiptKey(turnContext = {}) {
  return [turnContext.conversationId, turnContext.voiceSessionId, turnContext.turnId].join('|');
}

function queuePlayedVoiceReceipt(turnContext, heardContent, playbackState = 'complete') {
  if (!turnContext?.conversationId || !turnContext?.turnId || !turnContext?.voiceSessionId) return;
  if (!heardContent && playbackState !== 'failed') return;
  playbackReceiptQueue.enqueue(receiptKey(turnContext), {
    conversationId: turnContext.conversationId,
    voiceSessionId: turnContext.voiceSessionId,
    turnId: turnContext.turnId,
    language: turnContext.language,
    heardContent,
    playbackState,
  });
}

async function sendPlayedVoiceReceipt(receipt = {}) {
  try {
    await api('/api/voice/turn-played', {
      method: 'POST',
      timeoutMs: 5000,
      quietErrors: true,
      body: receipt,
    });
    return true;
  } catch (error) {
    error.retryable = (error?.status === 409 && error?.body?.retryable)
      || !error?.status
      || error.status >= 500;
    throw error;
  }
}

async function streamChatWithSentenceTTSV2(signal, turnContext) {
  let websocketSession = null;
  const websocketSessionPromise = (
    turnContext.lowLatencyV2
    && state?.ttsWebSocketEnabled
    && typeof WebSocket === 'function'
  )
    ? getTtsWebSocketInfo(turnContext, signal).then((info) => {
        if (!info || signal.aborted) return null;
        reportPersonaVoiceFallback(info, turnContext);
        return createTtsWebSocketSession(info, {
          signal,
          firstAudioTimeoutMs: ttsFirstAudioBudgetMs(),
        });
      }).catch((error) => {
        if (error?.name !== 'AbortError') {
          trackEvent('voice2_tts_websocket_fallback', {
            language: turnContext.language,
            code: String(error?.code || error?.name || 'session_error').slice(0, 80),
          });
        }
        return null;
      })
    : Promise.resolve(null);

  try {
  turnContext.latencyTracker?.markRequest(Date.now());
  const res = await apiStream('/api/chat', {
    messages: recentChatMessages(),
    language: turnContext.language,
    nativeLanguage: turnContext.nativeLanguage,
    level: turnContext.level,
    mode: 'conversation',
    source: 'voice',
    conversationId: turnContext.conversationId,
    requestedEngine: 'fast',
    topic: voicePromptTopicForTurn(turnContext),
    promptId: voicePromptIdForTurn(turnContext),
    practiceRunId: turnContext.activePrompt?.practiceRunId || '',
    voiceMode: resolveVoiceModeForTurn(turnContext),
    topicId: turnContext.activePrompt?.curriculum?.topicId || null,
    persona: turnContext.personaId,
    turnId: turnContext.turnId,
    turnStartedAtMs: turnContext.turnStartedAtMs,
    voiceSessionId: turnContext.voiceSessionId,
    courseContext: turnContext.courseContext || undefined,
    turnEvidence: turnContext.turnEvidence || undefined,
  }, { signal });

  const chunker = createVoiceSentenceChunker({
    language: turnContext.language,
    // Buffered clients (no MSE — iPhone Safari, incl. iOS 17.1+ whose
    // MediaSource cannot stream audio/mpeg) download each segment whole before
    // it can sound; shorter segments make first audio arrive sooner on phone
    // networks without changing any words.
    ...(!canUseMSE() ? { targetChars: 64, minChars: 24 } : {}),
  });
  const spokenChunkKeys = new Set();
  const transportKinds = new Set();
  let spokenAssistantText = '';
  let generatedText = '';
  let scheduledTargetText = '';
  let assistantCaptionShown = false;
  let stopped = false;
  let generationSettled = false;
  let generationError = null;
  let resolveGeneration;
  let segmentNumber = 0;
  let websocketUnavailable = false;
  const generationReady = new Promise((resolve) => { resolveGeneration = resolve; });
  const isStale = () => stopped
    || signal.aborted
    || !state
    || state.personaSegmentId !== turnContext.personaSegmentId
    || state.activeLanguageSegmentId !== turnContext.languageSegmentId;

  const settleGeneration = () => {
    if (generationSettled) return;
    generationSettled = true;
    turnContext.latencyTracker?.markModelComplete(Date.now());
    resolveGeneration();
  };

  const getWebsocketSession = async () => {
    if (websocketUnavailable) return null;
    const session = await Promise.race([
      websocketSessionPromise,
      delayValue(V2_TTS_WEBSOCKET_READY_BUDGET_MS, null),
    ]);
    if (!session) {
      websocketUnavailable = true;
      websocketSessionPromise.then((lateSession) => lateSession?.close?.()).catch(() => {});
      return null;
    }
    websocketSession = session;
    return session;
  };

  const prepareTargetSegment = async (segment, { signal: queueSignal }) => {
    turnContext.latencyTracker?.markTtsStarted(segment.id, Date.now());
    const linked = createLinkedTransportController(queueSignal);
    const abort = () => linked.controller.abort('segment_cancelled');
    // No provider request while the budget window is degraded: captions,
    // receipts and the turn lifecycle keep working on the device voice.
    const browserTtsFallback = () => ({
      response: null,
      browserTts: { text: segment.text, language: segment.language },
      abort,
      dispose: linked.dispose,
      transport: 'browser_tts',
    });
    const degradation = await ttsDegradation();
    if (degradation?.active()) return browserTtsFallback();
    let session = null;
    if (!websocketUnavailable) session = await getWebsocketSession();
    if (session && !linked.controller.signal.aborted) {
      try {
        const response = await session.synthesize(segment.text, {
          segmentId: segment.id,
          signal: linked.controller.signal,
          onAlignment: (alignment) => {
            segment.alignment = alignment;
            if (segment.captionShown) captions?.setCharAlignment?.(alignment);
          },
        });
        turnContext.latencyTracker?.markTtsFirstByte(segment.id, Date.now());
        transportKinds.add('websocket');
        return { response, abort, dispose: linked.dispose, transport: 'websocket' };
      } catch (error) {
        if (error?.name === 'AbortError' && queueSignal.aborted) throw error;
        websocketUnavailable = true;
        session.close?.();
        trackEvent('voice2_tts_websocket_fallback', {
          language: turnContext.language,
          code: String(error?.code || error?.name || error?.message || 'first_audio_error').slice(0, 80),
        });
      }
    }
    if (linked.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const responseTimeout = setTimeout(
      () => linked.controller.abort('first_audio_timeout'),
      V2_TTS_FIRST_BYTE_BUDGET_MS,
    );
    let response;
    let timestamps = experienceEnabled();
    const requestAudio = () => apiBinary('/api/tts', {
        text: segment.text,
        language: segment.language,
        personaId: turnContext.personaId,
        latencyMode: 'low',
        speechSpeed: turnContext.voicePolicy?.speechSpeed || 1,
        previousText: segment.previousText,
        ...(timestamps ? { timestamps: true } : {}),
      }, { signal: linked.controller.signal, timeoutMs: 20_000 });
    try {
      try { response = await requestAudio(); }
      catch (error) {
        // Retry once through the same metered proxy if timestamp synthesis is
        // unavailable. Authorization, quota and cancellation never fall back.
        if (!timestamps || linked.controller.signal.aborted || ![400, 404, 422, 500, 502, 503].includes(error?.status)) throw error;
        timestamps = false;
        response = await requestAudio();
      }
      response = observeTtsFirstByte(response, turnContext.latencyTracker, segment.id);
    } catch (error) {
      if (linked.controller.signal.reason === 'first_audio_timeout') {
        const timeoutError = new Error('tts_first_audio_timeout');
        timeoutError.code = 'first_audio_timeout';
        throw timeoutError;
      }
      // Typed 429 from the account budget / per-user quota: open the ONE
      // degraded window (single event + toast) and speak this segment locally
      // instead of erroring the turn.
      if (degradation?.isBudgetError(error)) {
        degradation.mark(error, turnContext);
        linked.dispose();
        return browserTtsFallback();
      }
      throw error;
    } finally {
      clearTimeout(responseTimeout);
    }
    reportPersonaVoiceFallback(response, turnContext);
    transportKinds.add('http');
    return { response, abort, dispose: linked.dispose, transport: 'http', timestamps };
  };

  const prepareNativeAudio = async (segment, translationPromise) => {
    const translated = await translationPromise;
    if (translated?.status !== 'ready' || !translated.translation || isStale() || segment.nativeAudioCancelled) return null;
    const scaffold = nativeScaffoldText(translated.translation, turnContext.nativeLanguage);
    if (!scaffold) return null;
    const linked = createLinkedTransportController(signal);
    segment.nativeAudioAbort = () => linked.controller.abort('native_cancelled');
    if (segment.nativeAudioCancelled) segment.nativeAudioAbort();
    try {
      const response = await apiBinary('/api/tts', {
        text: scaffold,
        language: turnContext.nativeLanguage,
        personaId: turnContext.personaId,
        latencyMode: 'low',
      speechSpeed: turnContext.voicePolicy?.speechSpeed || 1,
      }, { signal: linked.controller.signal, timeoutMs: 12_000 });
      transportKinds.add('http_native');
      return {
        segment: createVoiceSpeechSegment({
          id: `${segment.id}-native`,
          text: scaffold,
          language: turnContext.nativeLanguage,
          kind: 'native',
          translation: segment.text,
        }),
        response,
        abort: () => linked.controller.abort('native_cancelled'),
        dispose: linked.dispose,
        transport: 'http_native',
      };
    } catch (error) {
      linked.dispose();
      if (error?.name !== 'AbortError') nonCritical(error, 'voice2.nativeScaffoldTts');
      return null;
    }
  };

  const cancelPreparedAudio = async (prepared) => {
    prepared?.abort?.();
    try { await prepared?.response?.body?.cancel?.(); } catch {}
    prepared?.dispose?.();
  };

  const cancelNativePromise = (segment) => {
    if (!segment || segment.nativeAudioCancelled) return;
    segment.nativeAudioCancelled = true;
    segment.nativeAudioAbort?.();
    segment.nativeAudioPromise?.then((prepared) => cancelPreparedAudio(prepared)).catch(() => {});
  };

  const appendTargetCaption = (segment) => {
    if (segment.captionShown || isStale()) return;
    segment.captionShown = true;
    assistantCaptionShown = true;
    captions?.append({
      role: 'assistant',
      text: segment.text,
      persona: turnContext.persona,
      segmentId: segment.id,
      language: segment.language,
    });
    if (segment.alignment) captions?.setCharAlignment?.(segment.alignment);
    for (const alignment of segment.alignmentBlocks?.splice(0) || []) captions?.setCharAlignment?.(alignment);
  };

  // Budget-degraded playback: captions + the device voice (provider skipped
  // for the whole window); subtitles, receipts and turn completion keep
  // working via parity callbacks into the dynamic browserTts chunk.
  const playBrowserTtsSegment = async (prepared, segment) => {
    prepared?.abort?.();
    prepared?.dispose?.();
    const browserTts = await import('../lib/browserTts.js').catch(() => null);
    if (!browserTts?.playDegradedSegment) return false;
    return browserTts.playDegradedSegment({
      segment,
      turnContext,
      signal,
      stale: isStale,
      holder: state,
      degradation: await ttsDegradation(),
      caption: () => appendTargetCaption(segment),
      setSpeaking: () => setVisualState('speaking', speakingLabel()),
      onHeard: () => {
        spokenAssistantText = appendHeardSpeech(spokenAssistantText, segment.text, turnContext.language);
        if (turnContext.lowLatencyV2) queuePlayedVoiceReceipt(turnContext, spokenAssistantText, 'interrupted');
      },
    });
  };

  const playPreparedAudio = async (prepared, segment, { native = false } = {}) => {
    if (prepared?.browserTts) return playBrowserTtsSegment(prepared, segment);
    if (!prepared?.response || isStale()) {
      prepared?.abort?.();
      prepared?.dispose?.();
      return false;
    }
    let audioRef = null;
    let firstAudible = false;
    let settled = false;
    let resolveSettled;
    let onTurnAbort = null;
    const audioSettled = new Promise((resolve) => { resolveSettled = resolve; });
    const finish = (reason) => {
      if (settled) return;
      settled = true;
      watchdogs.finish();
      if (onTurnAbort) signal.removeEventListener?.('abort', onTurnAbort);
      if (state?.activeAudio === audioRef) releaseAudioCleanup();
      prepared.dispose?.();
      resolveSettled(reason);
    };
    const stopPreparedAudio = (reason) => {
      prepared.abort?.();
      if (audioRef && state?.activeAudio === audioRef) {
        const stop = state.activeAudioStop;
        state.activeAudioStop = null;
        stopAudioPlayback(audioRef, stop);
      }
      finish(reason);
    };
    const playbackTimeoutMs = Math.min(60_000, Math.max(12_000, segment.text.length * 160));
    const stopForWatchdog = (reason) => {
      trackEvent('voice2_audio_watchdog_stop', {
        language: segment.language,
        persona: turnContext.personaId,
        reason,
      });
      const error = new Error(`tts_${reason}`);
      error.code = reason;
      reportTtsError(error, native ? `native_${reason}` : reason);
      stopPreparedAudio(reason);
    };
    const watchdogs = createAudioWatchdogs({
      firstAudioTimeoutMs: ttsFirstAudioBudgetMs(),
      playbackTimeoutMs,
      onFirstAudioTimeout: () => stopForWatchdog('first_audio_timeout'),
      onPlaybackTimeout: () => stopForWatchdog('playback_timeout'),
    });
    onTurnAbort = () => stopPreparedAudio('aborted');
    signal.addEventListener?.('abort', onTurnAbort, { once: true });
    const showTargetCaption = () => {
      if (native || segment.captionShown || isStale()) return;
      appendTargetCaption(segment);
    };
    const callbacks = voiceAudioCallbacks({
      signal,
      onPlaybackBlocked: () => { watchdogs.finish(); if (!native) preserveUnheardVoiceText(turnContext, generatedText || segment.text, spokenAssistantText); },
      onPlaybackResumed: () => { watchdogs.start(); if (firstAudible) watchdogs.markAudible(); },
      onAlignment: (alignment) => {
        if (native || isStale()) return;
        if (segment.captionShown) captions?.setCharAlignment?.(alignment);
        else (segment.alignmentBlocks ||= []).push(alignment);
      },
      onStart: () => { if (!isStale()) setVisualState('speaking', speakingLabel()); },
      onFirstAudible: () => {
        if (firstAudible || isStale()) return;
        firstAudible = true;
        hideUnheardAudioNote();
        watchdogs.markAudible();
        turnContext.latencyTracker?.markFirstAudible(Date.now());
        showTargetCaption();
        if (!native) captions?.startWordHighlight?.(performance.now());
        setVisualState('speaking', speakingLabel());
      },
      onEnd: () => {
        if (isStale()) { finish('stale'); return; }
        if (!native && firstAudible) {
          showTargetCaption();
          spokenAssistantText = appendHeardSpeech(spokenAssistantText, segment.text, turnContext.language);
          if (turnContext.lowLatencyV2) {
            queuePlayedVoiceReceipt(turnContext, spokenAssistantText, 'interrupted');
          }
        }
        if (firstAudible) turnContext.latencyTracker?.markAudioEnd(Date.now());
        finish('end');
      },
      onError: (error) => {
        if (!native) preserveUnheardVoiceText(turnContext, generatedText || segment.text, spokenAssistantText);
        if (!isStale()) reportTtsError(error, native ? 'native_playback' : 'playback');
        finish('error');
      },
      onAudioReady: (audio, stop) => {
        const priorAudio = audioRef;
        if (priorAudio && priorAudio !== audio && state?.activeAudio === priorAudio) {
          // playAudioStream is replacing a failed MSE instance with its
          // buffered fallback. The helper already paused the old element;
          // detach it without treating that internal migration as an
          // interrupted learner-visible segment.
          state.activeAudioStop = null;
          releaseAudioCleanup();
        }
        audioRef = audio;
        if (isStale()) {
          try { stop?.(); } catch {}
          finish('stale');
          return;
        }
        bindActiveAudio(audio, () => {
          try { stop?.(); } finally { finish('stopped'); }
        });
      },
    });
    watchdogs.start();
    try {
      const play = prepared.timestamps ? playAudioStreamWithTimestamps : playAudioStream;
      const result = await play(prepared.response, callbacks);
      if (!result || result.outcome === 'terminal_failure' || !result.audio) {
        if (result?.error && !settled) callbacks.onError(result.error);
        finish('unavailable');
      }
      else if (!audioRef) callbacks.onAudioReady(result.audio, result.stop);
    } catch (error) {
      callbacks.onError(error);
    }
    const outcome = await audioSettled;
    return outcome === 'end' && firstAudible && !native;
  };

  const playbackQueue = createSynthesizeAheadQueue({
    signal,
    lookahead: turnContext.lowLatencyV2,
    prepare: prepareTargetSegment,
    play: async (prepared, segment) => {
      const heardTarget = await playPreparedAudio(prepared, segment);
      if (!heardTarget || isStale()) {
        cancelNativePromise(segment);
        return heardTarget;
      }
      if (!segment.nativeAudioPromise) return heardTarget;
      const grace = Symbol('native_audio_timeout');
      const nativePrepared = await Promise.race([
        segment.nativeAudioPromise,
        delayValue(NATIVE_AUDIO_READY_GRACE_MS, grace),
      ]);
      if (nativePrepared === grace) {
        cancelNativePromise(segment);
        return heardTarget;
      }
      if (nativePrepared) await playPreparedAudio(nativePrepared, nativePrepared.segment, { native: true });
      return heardTarget;
    },
    cancelPrepared: cancelPreparedAudio,
    onError: (error, segment, phase) => {
      cancelNativePromise(segment);
      if (error?.name !== 'AbortError') {
        preserveUnheardVoiceText(turnContext, generatedText || segment.text, spokenAssistantText);
        reportTtsError(error, `v2_${phase}`);
      }
    },
  });

  const scheduleSegment = (rawText) => {
    const text = normalizeSpeechText(rawText || '', { trim: true });
    if (!text || text.length < 2) return;
    const duplicateReason = ttsChunkDuplicateReason(text, spokenAssistantText, spokenChunkKeys);
    if (duplicateReason) {
      trackEvent('voice2_tts_chunk_duplicate_suppressed', {
        language: turnContext.language,
        persona: turnContext.personaId,
        chars: text.length,
        reason: duplicateReason,
      });
      return;
    }
    const fingerprint = normalizeTtsChunkForDuplicate(text);
    if (fingerprint) spokenChunkKeys.add(fingerprint);
    const segment = createVoiceSpeechSegment({
      id: `${turnContext.turnId}-segment-${segmentNumber += 1}`,
      text,
      language: turnContext.language,
      kind: 'target',
    });
    segment.previousText = scheduledTargetText.slice(-1000);
    scheduledTargetText = `${scheduledTargetText} ${text}`.trim().slice(-1000);
    const translationPromise = turnContext.bilingualV2
      ? captions?.prefetchTranslation?.({
          segmentId: segment.id,
          text: segment.text,
          from: turnContext.language,
          to: turnContext.nativeLanguage,
        }) || Promise.resolve({ status: 'unavailable', translation: '' })
      : Promise.resolve({ status: 'skipped', translation: '' });
    const maySpeakNative = segmentNumber === 1
      && turnContext.bilingualV2
      && baseLanguageCode(turnContext.language) !== baseLanguageCode(turnContext.nativeLanguage);
    if (maySpeakNative) {
      const nativeCode = baseLanguageCode(turnContext.nativeLanguage);
      const eligibility = String(turnContext.level).toUpperCase() === 'A0'
        || baseLanguageCode(turnContext.detectedInputLanguage) === nativeCode
        ? Promise.resolve(true)
        : turnContext.detectedInputLanguagePromise.then(
            (language) => baseLanguageCode(language) === nativeCode,
          );
      segment.nativeAudioPromise = eligibility.then((eligible) => (
        eligible && !segment.nativeAudioCancelled ? prepareNativeAudio(segment, translationPromise) : null
      ));
    }
    playbackQueue.enqueue(segment);
  };

  const flushGenerationTail = () => {
    for (const sentence of chunker.flush()) scheduleSegment(sentence);
  };

  signal.addEventListener('abort', () => {
    stopped = true;
    if (generatedText.trim() && normalizeTtsChunkForDuplicate(generatedText) !== normalizeTtsChunkForDuplicate(spokenAssistantText)) preserveUnheardVoiceText(turnContext, generatedText, spokenAssistantText);
    playbackQueue.cancel('turn_aborted');
    const playbackState = spokenAssistantText ? 'interrupted' : 'failed';
    if (turnContext.lowLatencyV2) {
      queuePlayedVoiceReceipt(turnContext, spokenAssistantText, playbackState);
    } else {
      confirmPlayedVoiceTurn(turnContext, spokenAssistantText, playbackState)
        .catch((error) => nonCritical(error, 'voice2.playback.confirmInterrupted'));
    }
    settleGeneration();
  }, { once: true });

  const persistencePump = (async () => {
    try {
      for await (const evt of sseEvents(res)) {
        if (isStale()) break;
        if (evt.event === 'meta') {
          turnContext.latencyTracker?.markServerTiming(evt.timing);
          if (evt.voicePolicy?.version === 1) turnContext.voicePolicy = evt.voicePolicy;
          state.conversationId = evt.conversationId || state.conversationId;
          turnContext.conversationId = state.conversationId;
          conversationStore.set({ conversationId: state.conversationId });
          captions?.setLanguages({
            target: turnContext.language,
            native: turnContext.nativeLanguage,
            level: turnContext.level,
            conversationId: state.conversationId,
          });
        } else if (evt.event === 'voice_feedback') {
          applyVoiceFeedbackEvent(evt, turnContext);
        } else if (evt.event === 'acting') {
          applyActingCue(evt, turnContext);
        } else if (evt.event === 'generation_complete') {
          turnContext.latencyTracker?.markServerTiming(evt.timing);
          if (!generatedText.trim() && evt.content) {
            generatedText = normalizeSpeechText(evt.content, { trim: false });
            for (const sentence of chunker.push(generatedText)) scheduleSegment(sentence);
          }
          flushGenerationTail();
          settleGeneration();
        } else if (evt.event === 'turn_persisted' && evt.practiceRun) {
          applyTurnPersistedEvent(evt);
        } else if (evt.delta) {
          turnContext.latencyTracker?.markFirstToken(Date.now());
          const cleanDelta = normalizeSpeechText(evt.delta, { trim: false });
          if (!cleanDelta) continue;
          generatedText += cleanDelta;
          if (conversationStore.get().pendingVoiceDisplay?.turnId === turnContext.turnId) preserveUnheardVoiceText(turnContext, generatedText, spokenAssistantText, !!state?.audioRecoveryRequired);
          for (const sentence of chunker.push(cleanDelta)) scheduleSegment(sentence);
        } else if (evt.event === 'error') {
          if (evt.error !== 'empty_assistant_reply') generationError = new Error(evt.error || 'chat_stream_error');
          break;
        }
      }
    } catch (error) {
      if (!signal.aborted) generationError = error;
    } finally {
      if (!generationSettled) {
        flushGenerationTail();
        settleGeneration();
      }
    }
  })();

  await generationReady;
  await playbackQueue.drain();
  if (generationError && !signal.aborted) throw generationError;
  if (isStale()) return { text: '', transport: 'none' };
  if (reconcileUnheardVoiceText(turnContext, spokenAssistantText) && assistantCaptionShown) captions?.finalizeAssistantLine?.(null, {
    preserveCurrent: true,
    language: turnContext.language,
  });
  // Continue consuming persistence status without holding microphone rearm.
  persistencePump.catch((error) => nonCritical(error, 'voice2.persistenceStream'));
  return {
    text: spokenAssistantText.trim(),
    transport: [...transportKinds].sort().join('+') || 'none',
  };
  } finally {
    websocketSession?.close?.();
    websocketSessionPromise.then((lateSession) => {
      if (lateSession && lateSession !== websocketSession) lateSession.close?.();
    }).catch(() => {});
  }
}

async function streamChatWithSentenceTTS(signal, turnContext) {
  if (!turnContext.lowLatencyV2 && !turnContext.bilingualV2) {
    return {
      text: await streamChatWithSentenceTTSLegacy(signal, turnContext),
      transport: state?.ttsWebSocketEnabled ? 'legacy_auto' : 'legacy_http',
    };
  }
  return streamChatWithSentenceTTSV2(signal, turnContext);
}

async function confirmPlayedVoiceTurn(turnContext, heardContent, playbackState = 'complete') {
  if (!turnContext?.conversationId || !turnContext?.turnId || !turnContext?.voiceSessionId) return false;
  if (!heardContent && playbackState !== 'failed') return false;
  const waits = [0, 200, 600, 1200];
  for (const waitMs of waits) {
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
    try {
      await api('/api/voice/turn-played', {
        method: 'POST',
        timeoutMs: 5000,
        quietErrors: true,
        body: {
          conversationId: turnContext.conversationId,
          voiceSessionId: turnContext.voiceSessionId,
          turnId: turnContext.turnId,
          language: turnContext.language,
          heardContent,
          playbackState,
        },
      });
      return true;
    } catch (err) {
      const retryable = (err?.status === 409 && err?.body?.retryable)
        || !err?.status
        || err.status >= 500;
      if (!retryable) {
        nonCritical(err, 'voice2.playback.confirm');
        return false;
      }
    }
  }
  return false;
}

async function runVoiceTurn(userText, {
  busyAlreadySet = false,
  userCaptionAlreadyShown = false,
  audioBlob = null,
  speechEndedAtMs,
  detectedInputLanguage = '',
  captureEpoch = null,
  action = null,
} = {}) {
  const text = normalizeVisibleText(userText || '', { trim: true });
  if (!text || !state || state.audioRecoveryRequired) return;
  if (captureEpoch !== null && !captureEpochIsCurrent(captureEpoch)) return;
  const turnState = state;
  const duplicate = shouldSuppressDuplicateVoiceTurn(text);
  if (duplicate.suppress) {
    trackSuppressedVoiceTurnDuplicate(duplicate, 'turn');
    if (busyAlreadySet && duplicate.reason !== 'active') {
      state.voiceBusy = false;
      if (state.connected) {
        setVisualState('idle');
        startVoiceCapture();
      }
    }
    return;
  }
  if (!busyAlreadySet) {
    if (state.voiceBusy) return;
    state.voiceBusy = true;
    stopVoiceCapture({ discard: true });
  }
  const turnKey = markVoiceTurnSubmitted(text, duplicate.key);
  // Session setup starts the lesson attempt in parallel with microphone setup.
  // Carry its authoritative current-step pointer even when the learner speaks
  // immediately; a cancelled or replaced turn must not resume after this wait.
  if (hasVoiceLessonContext(state.courseContext) && state.lessonAttemptPromise) {
    await state.lessonAttemptPromise;
    if (state !== turnState || !state.connected || !state.voiceBusy || state.audioRecoveryRequired || state.activeTurnKey !== turnKey) return;
  }

  const turnStartedAtMs = Date.now();
  const latencyStartedAt = Number.isFinite(speechEndedAtMs) ? speechEndedAtMs : turnStartedAtMs;
  const latencyTracker = createVoiceLatencyTracker({ now: Date.now, startedAt: latencyStartedAt });
  latencyTracker.markStt({ speechEndedAt: speechEndedAtMs, committedAt: turnStartedAtMs });
  let resolveDetectedInputLanguage;
  let detectedInputLanguageSettled = false;
  const detectedInputLanguagePromise = new Promise((resolve) => {
    resolveDetectedInputLanguage = resolve;
  });
  const initialDetectedInputLanguage = baseLanguageCode(detectedInputLanguage);
  const turnContext = {
    persona: state.persona,
    personaId: state.persona?.id || 'sophia',
    personaSegmentId: state.personaSegmentId,
    languageSegmentId: state.activeLanguageSegmentId,
    language: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    conversationId: state.conversationId,
    activePrompt: state.activePrompt ? { ...state.activePrompt, practiceStatus: 'active' } : null,
    activePromptExplicit: state.activePromptExplicit,
    turnId: newOpaqueId('turn'),
    turnStartedAtMs,
    voiceSessionId: state.voiceSessionId,
    courseContext: { ...state.courseContext },
    lowLatencyV2: state.rolloutLowLatencyV2 === true,
    bilingualV2: state.rolloutBilingualV2 === true,
    userText: text,
    voicePolicy: interactionPolicy(),
    turnEvidence: { ...state.activityTracker.snapshot().evidence, ...(action ? { action } : {}) },
    detectedInputLanguage: initialDetectedInputLanguage,
    detectedInputLanguagePromise,
    latencyTracker,
  };
  turnContext.updateDetectedInputLanguage = (language) => {
    const detected = baseLanguageCode(language);
    if (!detected) return;
    turnContext.detectedInputLanguage = detected;
    if (!detectedInputLanguageSettled) {
      detectedInputLanguageSettled = true;
      resolveDetectedInputLanguage(detected);
    }
  };
  if (initialDetectedInputLanguage) turnContext.updateDetectedInputLanguage(initialDetectedInputLanguage);
  state.activeVoiceTurnContext = turnContext;
  const controller = new AbortController();
  state.turnController = controller;
  const hardTimeout = setTimeout(() => {
    if (!state || state !== turnState || state.turnController !== controller || controller.signal.aborted) return;
    controller.abort();
    stopActiveAudio();
    captions?.setHint(t('voice2.serverError') || 'Tutor connection hiccup. Please try again.');
    trackEvent('voice2_turn_timeout', {
      language: turnContext.language,
      level: turnContext.level,
      persona: turnContext.personaId,
    });
  }, VOICE_TURN_HARD_TIMEOUT_MS);
  if (!userCaptionAlreadyShown) captions?.append({ role: 'user', text, persona: turnContext.persona });
  state.transcripts.push({ role: 'user', text, ts: Date.now() });
  conversationStore.appendMessage({ role: 'user', content: text, source: 'voice' });
  if (!action) state.userWords += countLearnerWords(text, turnContext.language);
  state.activityTracker.reset();
  const lessonPronunciationTarget = hasVoiceLessonContext(turnContext.courseContext)
    ? {
        text,
        language: turnContext.language,
        mode: 'lesson_voice_evidence',
        prompt: turnContext.activePrompt,
        lessonEvidence: true,
        ts: Date.now(),
      }
    : null;
  const pronunciationPromise = scoreVoicePronunciation({
    audioBlob,
    target: state.lastVoiceTarget || lessonPronunciationTarget,
  }).catch((e) => nonCritical(e, 'voice2.pronunciationScore'));
  state.voicePronunciationPromises.push(pronunciationPromise);
  state.voicePronunciationPromises = state.voicePronunciationPromises.slice(-12);
  setStatus(t('voice2.thinking') || 'Thinking…', 'connecting');
  setVisualState('thinking', t('voice2.thinking') || 'Thinking...');

  let turnTransport = 'none';
  const turnSttMode = state.sttMode;
  const latencyPending = {
    tracker: latencyTracker,
    turnContext,
    transport: turnTransport,
    sttMode: turnSttMode,
    emitted: false,
  };
  state.activeLatencySummary = latencyPending;

  try {
    const streamed = await streamChatWithSentenceTTS(controller.signal, turnContext);
    const assistantText = streamed?.text || '';
    turnTransport = streamed?.transport || 'none';
    if (
      controller.signal.aborted
      || !state
      || state.personaSegmentId !== turnContext.personaSegmentId
      || state.activeLanguageSegmentId !== turnContext.languageSegmentId
    ) return;
    if (!assistantText) {
      captions?.setHint(t('voice2.serverError') || 'Tutor connection hiccup. Please try again.');
      trackEvent('error_voice2', {
        stage: 'turn_empty',
        name: 'empty_assistant_reply',
        status: 0,
        message: 'empty_assistant_reply',
      });
      return;
    }
    const playbackState = reconcileUnheardVoiceText(turnContext, assistantText) ? 'complete' : 'interrupted';
    if (turnContext.lowLatencyV2) queuePlayedVoiceReceipt(turnContext, assistantText, playbackState);
    else await confirmPlayedVoiceTurn(turnContext, assistantText, playbackState);
    if (!state
        || state.personaSegmentId !== turnContext.personaSegmentId
        || state.activeLanguageSegmentId !== turnContext.languageSegmentId) return;
    state.transcripts.push({ role: 'assistant', text: assistantText, ts: Date.now() });
    conversationStore.appendMessage({ role: 'assistant', content: assistantText, source: 'voice' });
    rememberAssistantPronunciationTarget(assistantText, turnContext);
    if (!action) state.turns += 1;
    trackEvent('voice2_turn_complete', { turns: state.turns, persona: state.persona?.id });
  } catch (e) {
    if (controller.signal.aborted) {
      return;
    }
    showToast(t('voice2.serverError') || 'Tutor connection hiccup.', 'error');
    trackEvent('error_voice2', {
      stage: 'turn',
      name: e?.name || 'unknown',
      status: e?.status || 0,
      message: (e?.message || '').slice(0, 120),
    });
  } finally {
    clearTimeout(hardTimeout);
    if (!detectedInputLanguageSettled) {
      detectedInputLanguageSettled = true;
      resolveDetectedInputLanguage(turnContext.detectedInputLanguage || '');
    }
    if (state !== turnState) return;
    if (state.turnController !== controller) {
      latencyPending.transport = turnTransport;
      emitLatencySummary(latencyPending);
      return;
    }
    if (state.activeVoiceTurnContext === turnContext) state.activeVoiceTurnContext = null;
    markVoiceTurnSettled(text);
    if (state.activeTurnKey === turnKey) {
      state.activeTurnKey = '';
      state.activeTurnStartedAt = 0;
    }
    if (state?.turnController === controller) state.turnController = null;
    state.voiceBusy = false;
    latencyPending.transport = turnTransport;
    state.pendingLatencySummary = latencyPending;
    if (state.activeLatencySummary === latencyPending) state.activeLatencySummary = null;
    if (state.connected) {
      setVisualState('idle');
      startVoiceCapture();
      if (recognizerIsActive()) markRecognizerActive();
    } else {
      emitLatencySummary(latencyPending);
    }
  }
}

const LESSON_VOICE_RESPONSE_TYPES = new Set([
  'speak',
  'speaking',
  'audio_recording',
  'voice_recording',
  'roleplay',
  'text_or_speech',
  'pronunciation',
  'record',
]);

const LESSON_VOICE_ALTERNATIVE_TEXT_TYPES = new Set([
  'writing',
  'long_text',
  'open_text',
  'short_text',
]);

function hasVoiceLessonContext(context = {}) {
  return Boolean(
    (context.lessonId || context.contentId)
    && context.targetLanguage
    && context.source !== 'library_preview',
  );
}

function voiceLessonRequestBody(context = {}) {
  return {
    language: context.targetLanguage || state?.language,
    targetLanguage: context.targetLanguage || state?.language,
    nativeLanguage: context.nativeLanguage || state?.nativeLanguage,
    level: context.level || state?.level,
    lessonId: context.lessonId || context.contentId,
    contentId: context.contentId || context.lessonId,
    contentVersion: context.contentVersion,
    chapterId: context.chapterId,
    topicId: context.topicId,
    courseContext: context,
  };
}

function restartVoiceLessonAttempt() {
  if (!state) return Promise.resolve(null);
  state.lessonAttemptPromise = null;
  state.lessonAttempt = null;
  return ensureVoiceLessonAttempt();
}

function ensureVoiceLessonAttempt() {
  if (!state || !hasVoiceLessonContext(state.courseContext)) return Promise.resolve(null);
  if (state.lessonAttemptPromise) return state.lessonAttemptPromise;
  const voiceState = state;
  const attemptContext = { ...state.courseContext };
  const lessonAttemptPromise = api('/api/lessons?action=start', {
    method: 'POST',
    timeoutMs: 10_000,
    quietErrors: true,
    body: voiceLessonRequestBody(attemptContext),
  }).then((attempt) => {
    if (state === voiceState && state.lessonAttemptPromise === lessonAttemptPromise) {
      state.lessonAttempt = attempt;
      state.courseContext = {
        ...state.courseContext,
        ...(attempt?.courseContext || {}),
        ...(attempt?.attemptId ? { lessonAttemptId: attempt.attemptId } : {}),
      };
      renderVoicePrompt(_dockRoot);
    }
    return attempt;
  }).catch((error) => {
    nonCritical(error, 'voice2.lessonAttempt.start');
    return null;
  });
  state.lessonAttemptPromise = lessonAttemptPromise;
  return lessonAttemptPromise;
}

async function gradeVoiceLessonExercise(body) {
  const waits = [0, 250, 750];
  let lastError = null;
  for (const waitMs of waits) {
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
    try {
      return await api('/api/lessons?action=grade', {
        method: 'POST',
        timeoutMs: 30_000,
        quietErrors: true,
        body,
      });
    } catch (error) {
      lastError = error;
      const code = String(error?.body?.error || error?.message || '');
      const retryable = !error?.status
        || error.status >= 500
        || (error.status === 409 && (
          error?.body?.retryable === true
          || code === 'lesson_voice_evidence_incomplete'
        ));
      if (!retryable) throw error;
    }
  }
  throw lastError || new Error('lesson_voice_grade_unavailable');
}

async function completeVoiceLessonEvidence(snapshot, voiceCompletion) {
  if (
    voiceCompletion?.qualified !== true
    || !snapshot?.voiceSessionId
    || !hasVoiceLessonContext(snapshot.courseContext)
  ) return null;
  let attempt = null;
  try {
    attempt = await snapshot.lessonAttemptPromise;
  } catch {
    attempt = null;
  }
  if (!attempt?.attemptId || attempt.replay === true) {
    return attempt?.replay ? { replay: true, alreadyCompleted: true } : null;
  }
  const pronunciationEvidenceResults = await Promise.allSettled(
    Array.isArray(snapshot.voicePronunciationPromises)
      ? snapshot.voicePronunciationPromises
      : [],
  );
  const pronunciationEvidenceIds = [...new Set([
    ...(Array.isArray(snapshot.voicePronunciationScores)
      ? snapshot.voicePronunciationScores.map((item) => item?.pronunciationEvidenceId)
      : []),
    ...pronunciationEvidenceResults.map((entry) => (
      entry.status === 'fulfilled'
        ? entry.value?.evidence?.id
        : ''
    )),
  ].map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 12);
  const progress = new Map((attempt.exerciseProgress || []).map((item) => [item.id, { ...item }]));
  const productionLesson = String(
    attempt?.courseContext?.lessonKind
    || snapshot.courseContext?.lessonKind
    || '',
  ).toLowerCase() === 'production';
  const eligible = (attempt.exercises || []).filter((exercise) => (
    (
      LESSON_VOICE_RESPONSE_TYPES.has(String(exercise.responseType || exercise.type || '').toLowerCase())
      || (
        productionLesson
        && LESSON_VOICE_ALTERNATIVE_TEXT_TYPES.has(
          String(exercise.responseType || exercise.type || '').toLowerCase(),
        )
      )
    )
    && progress.get(exercise.id)?.complete !== true
  ));
  if (!eligible.length) return null;

  const requestBody = voiceLessonRequestBody(snapshot.courseContext);
  const gradeResults = [];
  for (const exercise of eligible) {
    const initialProgress = progress.get(exercise.id) || {};
    const remainingAttempts = Math.max(1, Math.min(
      2,
      Number(initialProgress.retryRemaining) || 2,
    ));
    for (let gradeAttempt = 1; gradeAttempt <= remainingAttempts; gradeAttempt += 1) {
      const requestId = `voice-${snapshot.voiceSessionId}-${exercise.id}-${gradeAttempt}`
        .replace(/[^a-zA-Z0-9._:-]/g, '_')
        .slice(0, 120);
      try {
        const grade = await gradeVoiceLessonExercise({
          ...requestBody,
          attemptId: attempt.attemptId,
          requestId,
          exerciseId: exercise.id,
          evidence: {
            type: 'voice_session',
            id: snapshot.voiceSessionId,
            pronunciationEvidenceIds,
          },
          modality: 'voice',
          allowModalityAlternative: true,
        });
        gradeResults.push(grade);
        const nextProgress = {
          ...(progress.get(exercise.id) || { id: exercise.id }),
          ...(grade.exerciseProgress || {}),
        };
        progress.set(exercise.id, nextProgress);
        if (nextProgress.complete === true || grade.retry?.allowed !== true) break;
      } catch (error) {
        nonCritical(error, 'voice2.lessonAttempt.grade');
        break;
      }
    }
  }

  const requiredVoice = (attempt.exercises || []).filter((exercise) => (
    LESSON_VOICE_RESPONSE_TYPES.has(String(exercise.responseType || exercise.type || '').toLowerCase())
  ));
  const settledVoiceCount = requiredVoice.filter(
    (exercise) => progress.get(exercise.id)?.complete === true,
  ).length;
  const allSettled = (attempt.exercises || []).length > 0
    && (attempt.exercises || []).every((exercise) => progress.get(exercise.id)?.complete === true);
  let lessonCompletion = null;
  if (allSettled) {
    try {
      lessonCompletion = await api('/api/lessons?action=complete', {
        method: 'POST',
        timeoutMs: 15_000,
        quietErrors: true,
        body: {
          ...requestBody,
          attemptId: attempt.attemptId,
          durationSec: Math.max(
            1,
            Math.round((Date.now() - Number(snapshot.startedAt || Date.now())) / 1000),
          ),
        },
      });
    } catch (error) {
      nonCritical(error, 'voice2.lessonAttempt.complete');
    }
  }
  return {
    attemptId: attempt.attemptId,
    gradedCount: gradeResults.length,
    requiredVoiceCount: requiredVoice.length,
    settledVoiceCount,
    remainingCount: Math.max(
      0,
      (attempt.exercises || []).filter(
        (exercise) => progress.get(exercise.id)?.complete !== true,
      ).length,
    ),
    allSettled,
    masteryEligible: lessonCompletion?.masteryEligible === true,
    needsRepair: lessonCompletion?.needsRepair === true
      || gradeResults.some((result) => result?.repairActivity?.required === true),
    completion: lessonCompletion,
  };
}

function beginVoiceSessionProgress({ restartLessonAttempt = false } = {}) {
  state.startedAt = Date.now();
  state.voiceSessionId = newOpaqueId('voice');
  state.upgradedPhrase = '';
  const lessonAttemptPromise = restartLessonAttempt
    ? restartVoiceLessonAttempt()
    : ensureVoiceLessonAttempt();
  state.sessionStartPromise = Promise.resolve(lessonAttemptPromise).then(() => api('/api/voice/session-start', {
    method: 'POST',
    timeoutMs: 8000,
    body: {
      voiceSessionId: state.voiceSessionId,
      conversationId: state.conversationId,
      language: state.language,
      level: state.level,
      practiceRunId: state.activePrompt?.practiceRunId || '',
      promptId: state.activePrompt?.id || '',
      ...state.courseContext,
      tzOffsetMinutes: -new Date().getTimezoneOffset(),
    },
  })).then((result) => {
    if (state && result?.startedAtMs && result.voiceSessionId === state.voiceSessionId) {
      state.startedAt = result.startedAtMs;
    }
    return result;
  }).catch((err) => {
    nonCritical(err, 'voice2.progress.sessionStarted');
    return null;
  });
}

// Pre-rendered session opener (cinematic clip). When a clip exists for the
// active persona+language the tutor greets first, instantly — no LLM, no
// live TTS call; a static file played through the normal audio owner, so
// the analyser lip-sync rig animates it and barge-in interruption works.
// Without a clip the session stays learner-first, exactly as before.
async function maybePlaySessionOpener(sessionState) {
  if (!state || state !== sessionState || !state.connected || state.ending) return;
  if (state.sessionOpenerState) return;
  if ((state.transcripts || []).length > 0) {
    state.sessionOpenerState = 'skipped-history';
    return;
  }
  const personaId = state.persona?.id || 'sophia';
  const language = baseLanguageCode(state.language) || 'en';
  state.sessionOpenerState = 'resolving';
  const manifest = await loadVoiceClipManifest();
  if (!state || state !== sessionState || !state.connected || state.ending) return;
  const clip = manifest && pickVoiceClip(manifest, 'greeting', personaId, language);
  if (!clip) {
    state.sessionOpenerState = 'unavailable';
    trackEvent('voice2_opener_clip_unavailable', { persona: personaId, language });
    return;
  }
  state.sessionOpenerState = 'playing';
  // The greeting would play into an open mic on speakerphone and the tutor
  // could transcribe (and answer) itself. Park capture for the clip exactly
  // as a tutor turn does; finish() re-arms.
  stopVoiceCapture({ discard: true });
  let captionShown = false;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    // Re-arm the mic parked for the greeting; skip when a barge-in turn or
    // manual mute already owns the capture state.
    if (state === sessionState && state.connected && !state.ending && !state.voiceBusy && !state.muted) {
      startVoiceCapture();
      markRecognizerActive();
    }
    // Only demote speaking→listening when nothing newer (a barge-in turn)
    // has already taken over the visual state machine.
    if (state === sessionState && state.connected && !state.ending && state.visualState === 'speaking') {
      setVisualState('listening', t('voice2.listening') || 'Listening…');
    }
  };
  const showCaption = () => {
    if (captionShown) return;
    captionShown = true;
    captions?.append({ role: 'assistant', text: clip.text, persona: state.persona });
    if (clip.align) {
      fetch(clip.align, { credentials: 'omit' })
        .then((res) => (res.ok ? res.json() : null))
        .then((alignment) => { if (alignment) captions?.setCharAlignment?.(alignment); })
        .catch(() => {});
    }
    captions?.startWordHighlight?.(performance.now());
  };
  try {
    const res = await fetch(clip.audio, { credentials: 'omit' });
    if (!res.ok) throw new Error(`opener_fetch_${res.status}`);
    if (!state || state !== sessionState || state.ending) { try { res.body?.cancel?.(); } catch {} return; }
    const result = await playAudioStream(res, {
      onStart: () => { if (state === sessionState) setVisualState('speaking', speakingLabel()); },
      onFirstAudible: () => {
        showCaption();
        if (state === sessionState) setVisualState('speaking', speakingLabel());
      },
      onEnd: () => {
        if (captionShown && state === sessionState) {
          state.transcripts.push({ role: 'assistant', text: clip.text, ts: Date.now() });
          conversationStore.appendMessage({ role: 'assistant', content: clip.text, source: 'voice' });
        }
        finish();
        trackEvent('voice2_opener_clip_played', { persona: personaId, language, chars: clip.text.length });
      },
      onError: (error) => {
        finish();
        trackEvent('voice2_opener_clip_failed', { persona: personaId, language, code: String(error?.code || error?.name || 'playback').slice(0, 80) });
      },
      onAudioReady: (audio, stop) => {
        if (state !== sessionState || state.ending) {
          try { stop?.(); } catch {}
          return;
        }
        bindActiveAudio(audio, stop);
      },
    });
    if (!result || result.outcome === 'terminal_failure' || !result.audio) {
      finish();
      trackEvent('voice2_opener_clip_failed', { persona: personaId, language, code: 'terminal' });
    }
  } catch (error) {
    state.sessionOpenerState = 'failed';
    finish();
    nonCritical(error, 'voice2.openerClip');
    trackEvent('voice2_opener_clip_failed', { persona: personaId, language, code: String(error?.message || 'fetch').slice(0, 80) });
  }
}

function markConnected(root) {
  state.connecting = false;
  state.connected = true;
  setSetupOpen(root, false, { track: false });
  resetRealtimeDuplicateGuard();
  setStatus(t('voice2.settling', { persona: state.persona?.name || 'Tutor' }) || 'Starting microphone…', 'connecting');
  setVisualState('idle');
  carousel?.collapse?.();
  const shell = root.querySelector('.voice2-shell');
  if (shell) shell.classList.add('is-live');
  root.querySelector('[data-act="connect"]').hidden = true;
  root.querySelector('[data-act="end"]').hidden = false;
  if (!startVoiceCapture()) {
    cleanup();
    setVisualState('idle');
    // Restore the dock instead of leaving Connect hidden with End visible
    // (the pre-fix zombie state with no recovery action).
    root.querySelector('[data-act="connect"]').hidden = false;
    root.querySelector('[data-act="end"]').hidden = true;
    root.querySelector('.voice2-shell')?.classList.remove('is-live');
    setStatus(t('voice2.tapToReconnect') || 'Tap Connect to try again.', 'idle');
    showToast(t('voice2.connectError') || 'Could not start Live Voice.', 'error');
    trackEvent('voice2_connect_failed', { stage: 'capture_start', language: state.language });
    return;
  }
  markRecognizerActive();
  const teaching = voiceBeginnerTeaching();
  captions?.setHint(teaching
    ? `${teaching.instruction} ${teaching.initiallyHideModel ? teaching.currentPhrase.meaning : `${teaching.currentPhrase.target} — ${teaching.currentPhrase.meaning}`}`
    : (t('voice2.speakFirst') || 'Your turn. Speak when you are ready.'));
  beginVoiceSessionProgress();
  requestVoiceWakeLock();
  trackEvent('voice2_session_start', { persona: state.persona?.id, language: state.language, level: state.level });
  celebrate({ kind: 'streak', originX: window.innerWidth / 2, originY: 80 }).catch(() => {});
  maybePlaySessionOpener(state).catch((error) => nonCritical(error, 'voice2.openerClip'));
}

async function connect(root) {
  if (state.connecting || state.connected) return;

  const hasMedia = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  const hasAudioCtx = !!(window.AudioContext || window.webkitAudioContext);
  const hasRecorder = typeof window.MediaRecorder === 'function';
  const hasRealtimeSocket = typeof WebSocket === 'function';
  if (!hasMedia || !hasAudioCtx || (!hasRecorder && !hasRealtimeSocket)) {
    showToast(t('voice2.connectError') || 'Could not start Live Voice.', 'error');
    trackEvent('error_voice2', {
      stage: 'feature_detect',
      hasMedia: String(hasMedia),
      hasAudioCtx: String(hasAudioCtx),
      hasRecorder: String(hasRecorder),
      hasRealtimeSocket: String(hasRealtimeSocket),
    });
    return;
  }

  state.connecting = true;
  const connectState = state;
  const audioReady = await unlockVoiceAudio(root);
  if (state !== connectState) return;
  if (!audioReady) {
    state.connecting = false;
    return;
  }
  let freshPrefs = await loadLearnerProfilePrefs({ timeoutMs: 8000, force: true });
  if (state !== connectState) return;
  // A timed-out profile fetch must not block the mic on phones: fall back to
  // the cached profile the view was mounted with, then reconcile later.
  if (!freshPrefs) freshPrefs = getCachedLearnerProfilePrefs();
  if (!freshPrefs) { state.connecting = false; showToast(t('voice2.connectError') || 'Could not start Live Voice.', 'error'); return; }
  state.nativeLanguage = state.restoredNativeLanguage || freshPrefs.nativeLanguage || state.nativeLanguage;
  state.lockedLanguages = lockedTargetLanguagesForProfile(freshPrefs, freshPrefs.nativeLanguage || state.nativeLanguage);
  if (state.lockedLanguages.includes(state.language)) { state.connecting = false; openSupportPage('voice_language_locked'); return; }
  state.voicePreferences = normalizeVoicePreferences(freshPrefs.tracks?.find((track) => track.targetLanguage === state.language)?.voicePreferences || freshPrefs.voicePreferences);
  refreshLanguageControls(root);
  syncVoiceInteractionControls();
  if (state.languageSwitchNeedsReconcile) {
    const previous = snapshotLanguageState();
    const authoritativePrefs = await loadLearnerProfilePrefs({ timeoutMs: 8000, force: true });
    if (state !== connectState) return;
    if (!authoritativePrefs?.targetLanguage) {
      state.connecting = false;
      setStatus(t('voice2.tapToReconnect') || 'Language state changed. Tap Connect to resume safely.', 'idle');
      showToast(t('voice2.languageSwitchFailed') || 'Language change could not be confirmed. Tap Connect to retry safely.', 'error');
      return;
    }
    applyAuthoritativeDisconnectedLanguage(root, authoritativePrefs, previous);
  }
  // The authenticated assignment and microphone permission proceed together.
  // If mic access wins, the connected session starts fallback capture and
  // realtime token/socket setup immediately while the server-owned assignment
  // continues in parallel.
  const rolloutReadiness = warmTtsWebSocketReadiness();
  const personaName = state.persona?.name || t('voice2.defaultPersonaName') || 'Tutor';
  const settlingLabel = t('voice2.settling', { persona: personaName }) || `${personaName} is joining...`;
  setStatus(settlingLabel, 'connecting');
  setVisualState('connecting', settlingLabel);

  const micStream = await getMic();
  if (state !== connectState) {
    micStream?.getTracks?.().forEach((track) => { try { track.stop(); } catch {} });
    return;
  }
  state.micStream = micStream;
  if (!state.micStream) {
    state.connecting = false;
    setStatus(t('voice2.idle') || 'Ready', 'idle');
    setVisualState('idle');
    showMicHelp(root);
    return;
  }
  attachInputAnalyser(state.micStream);
  markConnected(root);
  rolloutReadiness.finally(() => {
    if (state === connectState && state.connected && state.micStream) {
      reconcileVoiceCaptureAfterRollout();
    }
  });
}

async function completeVoiceSession(snapshot) {
  if (!snapshot.voiceSessionId) return null;
  try { await snapshot.sessionStartPromise; } catch {}
  const waits = [0, 250, 700, 1400];
  let lastError = null;
  for (const waitMs of waits) {
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
    try {
      return await api('/api/voice/session-complete', {
        method: 'POST',
        timeoutMs: 7000,
        quietErrors: true,
        body: {
          conversationId: snapshot.conversationId,
          voiceSessionId: snapshot.voiceSessionId,
          language: snapshot.language,
          startedAtMs: snapshot.startedAt,
          practiceRunId: snapshot.activePrompt?.practiceRunId || '',
          ...snapshot.courseContext,
          tzOffsetMinutes: -new Date().getTimezoneOffset(),
        },
      });
    } catch (err) {
      lastError = err;
      if (![409, 503].includes(err?.status) || !err?.body?.retryable) break;
    }
  }
  if (lastError) nonCritical(lastError, 'voice2.progress.sessionEnded');
  return null;
}

const VOICE_NEXT_ACTION_ROUTES = new Set(['today', 'learn', 'talk', 'practice', 'games', 'vocab', 'you', 'lesson']);

function normalizedVoiceNextAction(response = null) {
  const action = response?.primary || response?.action || null;
  const cta = action?.cta || action?.primary || action;
  const href = String(cta?.href || action?.href || '').trim();
  if (!href.startsWith('#')) return null;
  const [name] = href.slice(1).split('?');
  if (!VOICE_NEXT_ACTION_ROUTES.has(name)) return null;
  const localized = cta?.labelKey ? t(cta.labelKey, cta.labelVars || {}) : '';
  return {
    href,
    label: String(localized || cta?.label || t('lesson.continueLearning') || 'Continue learning').trim(),
  };
}

function navigateVoiceHref(href, fallback) {
  const value = String(href || '').trim();
  if (!value.startsWith('#')) {
    navigate(fallback.name, fallback.params);
    return;
  }
  const [name, query = ''] = value.slice(1).split('?');
  if (!VOICE_NEXT_ACTION_ROUTES.has(name)) {
    navigate(fallback.name, fallback.params);
    return;
  }
  navigate(name, Object.fromEntries(new URLSearchParams(query)));
}

async function fetchVoiceNextAction(snapshot) {
  const params = new URLSearchParams({
    language: snapshot.language || '',
    nativeLanguage: snapshot.courseContext?.nativeLanguage || '',
    level: snapshot.courseContext?.level || state?.level || '',
  });
  const response = await api(`/api/next-action?${params.toString()}`, {
    method: 'GET',
    timeoutMs: 10_000,
    quietErrors: true,
  });
  return normalizedVoiceNextAction(response);
}

// Detached copy of the live session fields both end-of-session and unmount
// hand to completeVoiceSession — the state object keeps mutating while the
// async completion and lesson-evidence writes are in flight.
function snapshotForCompletion() {
  return {
    ownerUid: currentUser()?.uid,
    conversationId: state.conversationId,
    voiceSessionId: state.voiceSessionId,
    language: state.language,
    level: state.level,
    startedAt: state.startedAt,
    turns: state.turns,
    activePrompt: state.activePrompt ? { ...state.activePrompt } : null,
    courseContext: { ...state.courseContext },
    sessionStartPromise: state.sessionStartPromise,
    lessonAttemptPromise: state.lessonAttemptPromise,
    voicePronunciationScores: state.voicePronunciationScores.map((item) => ({ ...item })),
    voicePronunciationPromises: state.voicePronunciationPromises.slice(),
  };
}

// Peak-motivation ask when the learner acts on the recap; the coordinator
// owns eligibility, cooldowns, and duplicate suppression.
function offerSessionEndReminders() {
  import('../lib/learningReminders.js').then((m) =>
    m.offerLearningReminderAfterValueMoment({ valueMoment: 'activity_completed', surface: 'voice_session' })).catch(() => {});
}

function endSession(root, reason = 'user') {
  if (!state || state.ending) return;
  const endingState = state;
  state.ending = true;
  const minutes = (Date.now() - (state.startedAt || Date.now())) / 60000;
  const shouldPromptForSupport = state.turns >= 1;
  const sessionSnapshot = snapshotForCompletion();
  sessionSnapshot.lessonAttemptPromise ||= ensureVoiceLessonAttempt();
  trackEvent('voice2_session_end', { turns: state.turns, minutes: Math.round(minutes), reason });
  // One health event per session gives mobile triage a failure code without
  // waiting on latency summaries.
  trackEvent('voice2_session_health', {
    turns: state.turns,
    stt_mode: state.sttMode || 'unknown',
    realtime_fallbacks: state.realtimeFallbacks,
    tts_errors: state.ttsErrorCount,
    lifecycle_parks: state.lifecycleParks,
    first_audio_ms: state.minFirstAudioMs,
    failure_code: state.sessionFailureCode || '',
    reason,
  });
  const remoteCompletionPromise = completeVoiceSession(sessionSnapshot);
  state.sessionCompletionPromise = remoteCompletionPromise.then(async (completion) => {
    trackQualifiedVoiceSessionCompletion(sessionSnapshot, completion);
    const lessonEvidence = await completeVoiceLessonEvidence(sessionSnapshot, completion);
    if (state === endingState) state.lessonEvidence = lessonEvidence;
    return completion ? { ...completion, lessonEvidence } : completion;
  });
  const completionPromise = state.sessionCompletionPromise;
  invalidateCaptureEpoch();
  state.connected = false;
  try { state.turnController?.abort?.('session_end'); } catch {}
  stopVoiceCapture({ discard: true });
  stopRealtimeStt();
  stopActiveAudio();
  if (state.micStream) {
    state.micStream.getTracks().forEach((track) => { try { track.stop(); } catch {} });
    state.micStream = null;
  }

  const showSummary = () => {
    if (!state || state !== endingState) return;
    setVisualState('ended');
    const shell = root.querySelector('.voice2-shell');
    if (shell) {
      shell.classList.add('is-ended');
      shell.classList.remove('is-live');
    }
    const prompt = root.querySelector('[data-slot="voice-prompt"]');
    if (prompt) prompt.hidden = true;
    const stageHost = root.querySelector('[data-slot="stage"]');
    if (stageHost) {
      stageHost.innerHTML = '';
      stageHost.classList.add('is-summary-mode');
      stageHost.setAttribute('aria-live', 'polite');
      const courseReturn = hasVoiceLessonContext(sessionSnapshot.courseContext)
        ? resolveCourseReturnV3(sessionSnapshot.courseContext, 'today')
        : { name: 'today', params: {} };
      let returnTarget = { ...courseReturn, params: { ...(courseReturn.params || {}) } };
      let continueTarget = { ...returnTarget, params: { ...(returnTarget.params || {}) } };
      // Optimistic local XP so the recap never opens at +0; reconcile() corrects.
      const localXp = (state.turns || 0) * 10 + 20;
      const summary = createSessionSummary({
        turns: state.turns,
        words: state.userWords,
        avgScore: voicePronunciationAverage(),
        minutes,
        xpEarned: localXp,
        upgradedPhrase: state.upgradedPhrase || '',
        targetLanguage: sessionSnapshot.language,
        nextAction: voicePronunciationNextAction()
          || state.activePrompt?.curriculum?.canDo?.[0]
          || state.activePrompt?.promptText
          || undefined,
        reflection: state.activePrompt?.curriculum?.topicId ? {
          topicId: state.activePrompt.curriculum.topicId,
          canDo: state.activePrompt.curriculum.canDo?.[0] || state.activePrompt.promptText || '',
        } : null,
      }, {
        onContinue: () => {
          offerSessionEndReminders();
          if (continueTarget.href) navigateVoiceHref(continueTarget.href, returnTarget);
          else navigate(continueTarget.name, continueTarget.params);
        },
        onClose: () => {
          offerSessionEndReminders();
          navigate(returnTarget.name, returnTarget.params);
        },
        // Full unmount+mount restart: timers/bindings stay symmetrical with a
        // route change; persona + languages survive via the conversation store.
        onAgain: () => { unmount(); mount(root, {}); },
        onReflect: (reflection) => api('/api/progress', {
          method: 'POST',
          body: {
            event: 'can_do_reflection',
            language: state.language,
            eventId: `voice:${state.conversationId || Date.now()}:reflection`,
            payload: {
              reflection,
              skill: 'speaking',
              curriculum: state.activePrompt?.curriculum,
              topicId: state.activePrompt?.curriculum?.topicId,
            },
          },
        }).catch((e) => nonCritical(e, 'voice2.reflection')),
      });
      // Spring slide-in via the CSS keyframe added in the 2026 block.
      summary.classList.add('cinema-session-summary');
      // "Continue in chat" — bridges back to chat mode with the same
      // persona + conversationId. The conversation store already mirrors
      // the voice transcripts, so chat picks up the thread on mount.
      const continueChatBtn = document.createElement('button');
      continueChatBtn.type = 'button';
      continueChatBtn.className = 'btn btn-ghost cinema-summary-continue-chat';
      continueChatBtn.innerHTML = `<i class="fa-solid fa-comments" aria-hidden="true"></i> ${t('voice2.continueInChat') || 'Continue in chat'}`;
      continueChatBtn.addEventListener('click', () => {
        trackEvent('voice2_continue_in_chat', {
          persona: state?.persona?.id,
          turns:   state?.turns || 0,
        });
        navigate('talk', courseContextParamsV3(mergeCourseContextV3(state?.courseContext || {}, {
          targetLanguage: state?.language,
          nativeLanguage: state?.nativeLanguage,
          level: state?.level,
          source: state?.courseContext?.source || 'voice',
        }), { mode: 'text' }));
      });
      // The shared summary already owns the primary Continue action and a
      // secondary Close action. Add only this context-preserving handoff so
      // the completion decision remains capped at one primary + two secondary.
      const actions = summary.querySelector('.session-summary-actions');
      (actions || summary).appendChild(continueChatBtn);
      stageHost.appendChild(summary);

      remoteCompletionPromise.then((completion) => {
        if (!completion || !state || state !== endingState || summary.parentNode !== stageHost) return;
        summary.reconcile({
          xpEarned: Number(completion.sessionXp || 0),
          streak: completion.progress?.streak || 0,
          streakFreezeBurned: completion.progress?.streakFreezeBurned || 0,
          upgradedPhrase: completion.upgradedPhrase || state.upgradedPhrase || '',
          targetLanguage: sessionSnapshot.language,
        });
      }).catch((error) => nonCritical(error, 'voice2.summary.remoteReconcile'));

      completionPromise.then(async (completion) => {
        if (!state || state !== endingState || summary.parentNode !== stageHost) return;
        const evidence = completion?.lessonEvidence || null;
        const completed = evidence?.allSettled === true
          && evidence?.masteryEligible === true
          && evidence?.needsRepair !== true;
        if (completed) {
          if (hasVoiceLessonContext(sessionSnapshot.courseContext)) {
            returnTarget = {
              ...courseReturn,
              params: { ...(courseReturn.params || {}), voiceResult: 'completed' },
            };
            continueTarget = returnTarget;
          }
          try {
            const nextAction = await fetchVoiceNextAction(sessionSnapshot);
            if (!state || state !== endingState || summary.parentNode !== stageHost || !nextAction) return;
            continueTarget = { href: nextAction.href };
            summary.reconcile({ nextAction });
            return;
          } catch (error) {
            nonCritical(error, 'voice2.summary.nextAction');
          }
        }
        if (hasVoiceLessonContext(sessionSnapshot.courseContext)) {
          returnTarget = {
            ...courseReturn,
            params: {
              ...(courseReturn.params || {}),
              voiceResult: evidence?.needsRepair ? 'repair' : 'partial',
            },
          };
          continueTarget = returnTarget;
        }
      }).catch((error) => nonCritical(error, 'voice2.summary.lessonReconcile'));
    }
    cleanup();
    try {
      if (shouldPromptForSupport) {
        maybeShowSupportPrompt('voice_session_end');
      }
    } catch (err) {
      nonCritical(err, 'voice2.supportPrompt');
    }
  };

  showSummary();
}

function trackQualifiedVoiceSessionCompletion(snapshot, completion) {
  if (completion?.qualified !== true || !snapshot.ownerUid || currentUser()?.uid !== snapshot.ownerUid) return;
  trackEvent('voice2_session_completed', {
    turns: completion.turnCount,
    minutes: completion.activeMinutes,
    language: snapshot.language,
    level: snapshot.level,
  });
}

function cleanup() {
  if (!state) return;
  invalidateCaptureEpoch();
  releaseVoiceWakeLock();
  state.lifecyclePaused = false;
  if (state.activeLatencySummary && !state.activeLatencySummary.emitted) {
    emitLatencySummary(state.activeLatencySummary);
  }
  state.connected = false;
  if (state.inputMonitorRaf !== null) clearInterval(state.inputMonitorRaf);
  state.inputMonitorRaf = null;
  try { state.inputMonitorSource?.disconnect(); } catch {}
  state.inputMonitorSource = null;
  state.connecting = false;
  state.voiceBusy = false;
  state.realtimeSttStarting = false;
  state.realtimeLineOpen = false;
  resetRealtimeDuplicateGuard();
  if (state.minuteExtenderId) { clearInterval(state.minuteExtenderId); state.minuteExtenderId = null; }
  if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
  if (state._expiryWarnTimer) { clearTimeout(state._expiryWarnTimer); state._expiryWarnTimer = null; }
  try { state.turnController?.abort?.('voice_cleanup'); } catch {}
  stopVoiceCapture({ discard: true });
  stopRealtimeStt();
  stopActiveAudio();
  state.audioOutput?.dispose();
  state.audioOutput = null;
  state.audioRecoveryRequired = false;
  state.remoteAnalyserSources = new WeakMap();
  const recoveryPanel = _dockRoot?.querySelector('[data-slot="audio-recovery"]');
  if (recoveryPanel) recoveryPanel.hidden = true;
  const displayNote = _dockRoot?.querySelector('[data-slot="audio-note"]');
  if (displayNote) displayNote.hidden = true;
  try { state.dc?.close(); } catch (e) {
    trackEvent('error_voice2', { stage: 'cleanup_dc_close', name: e?.name || 'unknown' });
  }
  try { state.pc?.close(); } catch (e) {
    trackEvent('error_voice2', { stage: 'cleanup_pc_close', name: e?.name || 'unknown' });
  }
  state.dc = null;
  state.pc = null;
  if (state.remoteAudioEl) {
    try { state.remoteAudioEl.srcObject = null; } catch {}
  }
  if (state.micStream) {
    state.micStream.getTracks().forEach((tk) => { try { tk.stop(); } catch {} });
    state.micStream = null;
  }
  releaseRemoteAnalyserBinding();
  if (state.inputAnalyserCtx && state.inputAnalyserCtx !== state.audioContext) {
    try { state.inputAnalyserCtx.close(); } catch (e) {
      trackEvent('error_voice2', { stage: 'cleanup_input_audioctx_close', name: e?.name || 'unknown' });
    }
    state.inputAnalyserCtx = null;
  }
  if (state.audioContext) {
    try { state.audioContext.close(); } catch (e) {
      trackEvent('error_voice2', { stage: 'cleanup_audio_unlock_ctx_close', name: e?.name || 'unknown' });
    }
    state.audioContext = null;
    state.inputAnalyserCtx = null;
  }
  if (stage) {
    try { stage.setAnalyser(null); } catch {}
    try { stage.setInputAnalyser?.(null); } catch {}
  }
}

function refreshVoiceLanguagePair(root) {
  if (!root || !state) return;
  const pair = root.querySelector('[data-slot="pair"]');
  if (!pair) return;
  const name = (code) => (LANG_LIST.find((language) => language.code === code) || { name: code }).name;
  const display = (code) => experienceEnabled() ? name(code) : name(code).slice(0, 3).toUpperCase();
  pair.textContent = `${display(state.nativeLanguage)} ↔ ${display(state.language)}`;
  pair.dataset.nativeLanguage = state.nativeLanguage;
  pair.dataset.targetLanguage = state.language;
}

function refreshVoiceLanguagePicker(root) {
  const host = root?.querySelector('[data-slot="voice-lang-picker"]');
  if (!host || !state) return;
  const scope = JSON.stringify([state.nativeLanguage, state.lockedLanguages]);
  if (_voiceLangPicker?.scope === scope) { _voiceLangPicker.set(state.language); return; }
  _voiceLangPicker = createLangPicker({
    value: state.language,
    exclude: [state.nativeLanguage],
    locked: state.lockedLanguages,
    labels: languagePickerLabels(),
    showCourseAvailability: true,
    courseLanguages: window.__habla?.config?.courseV3?.targetLanguages || [],
    coursePreview: window.__habla?.config?.courseV3?.mode === 'preview',
    onLocked: () => {
      showToast(t('support.unlockLanguagesToast') || 'Donate US$1+ (USD) to unlock AI practice in all 16 languages.', 'info');
      openSupportPage('voice_language_locked');
    },
    onChange: (code) => setLanguage(root, code),
  });
  _voiceLangPicker.scope = scope;
  _voiceLangPicker.el.classList.add('voice2-lang-picker');
  host.replaceChildren(_voiceLangPicker.el);
}

function refreshLanguageControls(root) {
  if (!root || !state) return;
  root.querySelectorAll('[data-pre="lang"], [data-live-lang]').forEach((b) => {
    const active = b.dataset.code === state.language || b.dataset.liveLang === state.language;
    b.classList.toggle('active', active);
    if (b.localName === 'wa-dropdown-item') {
      b.checked = active;
      b.toggleAttribute('checked', active);
    } else {
      b.setAttribute('aria-pressed', String(active));
      if (b.hasAttribute('role')) b.setAttribute('aria-checked', String(active));
    }
  });
  const codeEl = root.querySelector('[data-slot="live-lang-code"]');
  if (codeEl) codeEl.textContent = state.language.toUpperCase();
  refreshVoiceLanguagePair(root);
  refreshVoiceLanguagePicker(root);
  refreshVoiceSetup(root);
}

function refreshLevelControls(root) {
  if (!root || !state) return;
  root.querySelectorAll('[data-pre="level"]').forEach((b) => {
    const active = b.dataset.code === state.level;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
  });
  refreshVoiceSetup(root);
}

function applyLanguageNow(root, code, { previousLanguage = state?.language } = {}) {
  abandonVoicePracticeRun('language_changed', previousLanguage);
  state.language = code;
  state.activePrompt = null;
  state.activePromptExplicit = false;
  resetTtsWebSocketCache();
  state.courseContext = mergeCourseContextV3(state.courseContext || {}, {
    targetLanguage: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
  });
  uiState.setVoice2Lang(code);
  conversationStore.set({ language: code, activePrompt: null });
  const targetName = (LANG_LIST.find((l) => l.code === code) || { name: code }).name;
  captions?.setLanguages({ target: state.language, native: state.nativeLanguage, level: state.level, conversationId: state.conversationId });
  applyTargetLanguageAttrs(root);
  refreshLanguageControls(root);
  renderVoicePrompt(root);
  ensureLangAnnouncer(root).textContent = (
    t('voice2.languageChangedAnnounce', { name: targetName })
    || `Tutor language changed to ${targetName}.`
  );
  trackEvent('voice2_lang_change', { language: code });
}

function reportLanguageSwitchFailure(error, { live = false } = {}) {
  if (error?.status === 403 && error?.body?.error === 'language_unlock_required') {
    showToast(t('support.unlockLanguagesToast') || 'Donate US$1+ (USD) to unlock AI practice in all 16 languages.', 'info');
    openSupportPage(live ? 'voice_live_language_switch_denied' : 'voice_language_switch_denied');
    return;
  }
  showToast(t('voice2.languageSwitchFailed') || 'Language change did not complete. Your previous language is still active.', 'error');
  nonCritical(error, 'voice2.languageTrack.switch');
}

function snapshotLanguageState() {
  const store = conversationStore.get();
  return {
    connected: state.connected,
    language: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    voicePreferences: { ...state.voicePreferences },
    courseContext: { ...state.courseContext },
    activePrompt: state.activePrompt ? { ...state.activePrompt } : null,
    activePromptExplicit: state.activePromptExplicit,
    conversationId: state.conversationId,
    voiceSessionId: state.voiceSessionId,
    sessionStartPromise: state.sessionStartPromise,
    lessonAttemptPromise: state.lessonAttemptPromise,
    lessonAttempt: state.lessonAttempt,
    startedAt: state.startedAt,
    turns: state.turns,
    userWords: state.userWords,
    transcripts: state.transcripts.slice(),
    voicePronunciationScores: state.voicePronunciationScores.map((item) => ({ ...item })),
    voicePronunciationPromises: state.voicePronunciationPromises.slice(),
    lastVoiceTarget: state.lastVoiceTarget ? { ...state.lastVoiceTarget } : null,
    upgradedPhrase: state.upgradedPhrase,
    store: { ...store, messages: Array.isArray(store.messages) ? store.messages.slice() : [] },
  };
}

function restoreLanguageState(root, snapshot) {
  if (!state || !snapshot) return;
  invalidateCaptureEpoch();
  stopVoiceCapture({ discard: true });
  stopRealtimeStt();
  state.connected = snapshot.connected === true;
  state.language = snapshot.language;
  state.nativeLanguage = snapshot.nativeLanguage;
  state.level = snapshot.level;
  state.voicePreferences = normalizeVoicePreferences(snapshot.voicePreferences);
  state.courseContext = { ...snapshot.courseContext };
  state.activePrompt = snapshot.activePrompt ? { ...snapshot.activePrompt } : null;
  state.activePromptExplicit = snapshot.activePromptExplicit;
  state.conversationId = snapshot.conversationId;
  state.voiceSessionId = snapshot.voiceSessionId;
  state.sessionStartPromise = snapshot.sessionStartPromise;
  state.lessonAttemptPromise = snapshot.lessonAttemptPromise;
  state.lessonAttempt = snapshot.lessonAttempt;
  state.startedAt = snapshot.startedAt;
  state.turns = snapshot.turns;
  state.userWords = snapshot.userWords;
  state.transcripts = snapshot.transcripts.slice();
  state.voicePronunciationScores = snapshot.voicePronunciationScores.slice();
  state.voicePronunciationPromises = snapshot.voicePronunciationPromises.slice();
  state.lastVoiceTarget = snapshot.lastVoiceTarget;
  state.upgradedPhrase = snapshot.upgradedPhrase || '';
  state.realtimeSttUnavailable = false;
  state.voiceBusy = false;
  state.languageSwitchNeedsReconcile = false;
  resetTtsWebSocketCache();
  resetRealtimeDuplicateGuard();
  conversationStore.set(snapshot.store);
  captions?.clear?.();
  captions?.setLanguages({
    target: state.language,
    native: state.nativeLanguage,
    level: state.level,
    conversationId: state.conversationId,
  });
  applyTargetLanguageAttrs(root);
  refreshLanguageControls(root);
  refreshLevelControls(root);
  renderVoicePrompt(root);
  setVisualState('idle');
  if (state.connected) {
    startVoiceCapture();
    markRecognizerActive();
  }
}

// Language switches re-adopt the authoritative profile in four places; one
// helper keeps the drift out of the graph (and the bundle).
function adoptProfilePrefs(prefs) {
  if (prefs?.nativeLanguage) state.nativeLanguage = prefs.nativeLanguage;
  if (prefs?.level) state.level = prefs.level;
  state.voicePreferences = normalizeVoicePreferences(prefs?.voicePreferences);
}

function applyAuthoritativeDisconnectedLanguage(root, prefs, previous) {
  if (!state || state.connected || !prefs?.targetLanguage) return false;
  const authoritativeLanguage = pickAllowed(prefs.targetLanguage, previous.language);
  adoptProfilePrefs(prefs);
  state.languageSwitchNeedsReconcile = false;
  resetRealtimeDuplicateGuard();
  applyLanguageNow(root, authoritativeLanguage, { previousLanguage: previous.language });
  refreshLevelControls(root);
  return true;
}

function failClosedLanguageSwitch(root, prefs, previous, segmentSnapshot) {
  if (!state) return;
  const authoritativeLanguage = pickAllowed(
    prefs?.targetLanguage || state.language || previous.language,
    previous.language,
  );
  cleanup();
  state.ending = false;
  state.languageSwitchNeedsReconcile = false;
  state.language = authoritativeLanguage;
  adoptProfilePrefs(prefs);
  state.courseContext = authoritativeLanguage === previous.language
    ? mergeCourseContextV3(previous.courseContext, {
        targetLanguage: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
      })
    : detachCourseBindingV3(previous.courseContext, {
        targetLanguage: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
        source: 'voice',
      });
  state.conversationId = null;
  state.voiceSessionId = null;
  state.sessionStartPromise = null;
  state.lessonAttemptPromise = null;
  state.lessonAttempt = null;
  state.lessonEvidence = null;
  state.startedAt = null;
  state.turns = 0;
  state.userWords = 0;
  state.transcripts = [];
  state.voicePronunciationScores = [];
  state.voicePronunciationPromises = [];
  state.lastVoiceTarget = null;
  state.upgradedPhrase = '';
  state.pendingAssistantItem = null;
  state.pendingUserItem = null;
  conversationStore.reset();
  applyLanguageNow(root, authoritativeLanguage, { previousLanguage: previous.language });
  conversationStore.set({
    persona: state.persona,
    language: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    mode: 'voice',
    conversationId: null,
  });
  captions?.clear?.();
  captions?.setLanguages({
    target: state.language,
    native: state.nativeLanguage,
    level: state.level,
    conversationId: null,
  });
  const shell = root.querySelector('.voice2-shell');
  shell?.classList.remove('is-live');
  const connect = root.querySelector('[data-act="connect"]');
  const end = root.querySelector('[data-act="end"]');
  if (connect) { connect.hidden = false; connect.disabled = false; }
  if (end) end.hidden = true;
  setVisualState('idle');
  setStatus(t('voice2.tapToReconnect') || 'Language state changed. Tap Connect to resume safely.', 'idle');
  completeVoiceSession(segmentSnapshot)
    .then((completion) => completeVoiceLessonEvidence(segmentSnapshot, completion))
    .catch((error) => nonCritical(error, 'voice2.progress.failedLanguageSwitchSegment'));
}

async function switchLiveLanguage(root, code) {
  if (!state?.connected || state.pendingLanguageSwitch) return;
  const next = pickAllowed(String(code || '').slice(0, 5), state.language || 'en');
  if (!next || next === state.language) return;
  if (!canUsePracticeTargetLanguage(next, state.nativeLanguage)) return;
  if (state.lockedLanguages?.includes(next)) {
    showToast(t('support.unlockLanguagesToast') || 'Donate US$1+ (USD) to unlock AI practice in all 16 languages.', 'info');
    openSupportPage('voice_live_language_locked');
    return;
  }
  const switchToken = newOpaqueId('language-switch');
  const previous = snapshotLanguageState();
  state.pendingLanguageSwitch = { token: switchToken, from: previous.language, to: next };
  const targetName = (LANG_LIST.find((l) => l.code === next) || { name: next }).name;
  let serverCommitted = false;
  let committedPrefs = null;
  const segmentSnapshot = {
    conversationId: previous.conversationId,
    voiceSessionId: previous.voiceSessionId,
    language: previous.language,
    startedAt: previous.startedAt,
    turns: previous.turns,
    activePrompt: previous.activePrompt,
    courseContext: previous.courseContext,
    sessionStartPromise: previous.sessionStartPromise,
    lessonAttemptPromise: previous.lessonAttemptPromise,
    voicePronunciationScores: previous.voicePronunciationScores,
    voicePronunciationPromises: previous.voicePronunciationPromises,
  };
  try {
    // Freeze the old capture before validation. The visible language remains
    // unchanged until the server confirms both entitlement and track state.
    invalidateCaptureEpoch();
    state.turnController?.abort?.();
    stopVoiceCapture({ discard: true });
    stopRealtimeStt();
    stopActiveAudio();
    state.voiceBusy = false;
    setStatus(t('voice2.languageSwitching') || 'Checking language access…', 'connecting');
    setVisualState('connecting', t('voice2.languageSwitching') || 'Checking language access…');

    const prefs = await switchLearnerTargetLanguage(next, {
      nativeLanguage: previous.nativeLanguage,
      timeoutMs: 8000,
    });
    if (!state || state.pendingLanguageSwitch?.token !== switchToken) return;
    if (!prefs || prefs.targetLanguage !== next) {
      const error = new Error('language_switch_not_authoritative');
      error.code = 'language_switch_not_authoritative';
      throw error;
    }
    serverCommitted = true;
    committedPrefs = prefs;

    state.language = next;
    adoptProfilePrefs(prefs);
    state.courseContext = detachCourseBindingV3(previous.courseContext, {
      targetLanguage: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      source: 'voice',
    });
    state.activeLanguageSegmentId += 1;
    state.realtimeSttUnavailable = false;
    state.voiceBusy = false;
    resetTtsWebSocketCache();
    resetRealtimeDuplicateGuard();
    state.conversationId = null;
    state.pendingAssistantItem = null;
    state.pendingUserItem = null;
    state.turns = 0;
    state.userWords = 0;
    state.transcripts = [];
    state.voicePronunciationScores = [];
    state.voicePronunciationPromises = [];
    state.lastVoiceTarget = null;
    state.upgradedPhrase = '';
    conversationStore.reset();
    applyLanguageNow(root, next, { previousLanguage: previous.language });
    beginVoiceSessionProgress({ restartLessonAttempt: true });
    conversationStore.set({
      persona: state.persona,
      language: state.language,
      nativeLanguage: state.nativeLanguage,
      level: state.level,
      mode: 'voice',
      conversationId: null,
    });
    captions?.clear?.();
    captions?.setLanguages({ target: state.language, native: state.nativeLanguage, level: state.level, conversationId: null });
    setVisualState('idle');
    if (!startVoiceCapture()) throw new Error('language_switch_capture_failed');
    markRecognizerActive();
    completeVoiceSession(segmentSnapshot)
      .then((completion) => completeVoiceLessonEvidence(segmentSnapshot, completion))
      .catch((err) => nonCritical(err, 'voice2.progress.languageSegmentEnded'));
    showToast(
      t('voice2.languageChangeNotice', { name: targetName }) || `Switched live voice to ${targetName}.`,
      'info',
      { duration: 2600 },
    );
    trackEvent('voice2_language_switch', { language: state.language, segment: state.activeLanguageSegmentId });
  } catch (error) {
    if (state?.pendingLanguageSwitch?.token === switchToken) {
      let authoritativePrefs = null;
      let rollbackConfirmed = false;
      let rollbackError = null;
      if (serverCommitted) {
        try {
          const rollback = await switchLearnerTargetLanguage(previous.language, {
            nativeLanguage: previous.nativeLanguage,
            timeoutMs: 8000,
          });
          rollbackConfirmed = rollback?.targetLanguage === previous.language;
          if (!rollbackConfirmed) throw new Error('language_switch_rollback_not_authoritative');
        } catch (caughtRollbackError) {
          rollbackError = caughtRollbackError;
        }
      } else if ([400, 403].includes(Number(error?.status))) {
        rollbackConfirmed = true;
      }

      if (!rollbackConfirmed) {
        authoritativePrefs = await loadLearnerProfilePrefs({ timeoutMs: 8000, force: true });
        rollbackConfirmed = authoritativePrefs?.targetLanguage === previous.language;
      }

      if (!state || state.pendingLanguageSwitch?.token !== switchToken) return;
      if (rollbackConfirmed) {
        // Rearm the old microphone only after the server is authoritatively
        // back on the old language (or definitively rejected the switch).
        restoreLanguageState(root, previous);
        reportLanguageSwitchFailure(error, { live: true });
      } else {
        // A timeout can be commit-ambiguous. Keep the best server-confirmed
        // language, stop every capture path, and require a fresh user gesture.
        failClosedLanguageSwitch(
          root,
          authoritativePrefs || committedPrefs || { targetLanguage: next },
          previous,
          segmentSnapshot,
        );
        showToast(
          t('voice2.languageSwitchReconnect') || 'Language changed, but audio could not be restored. Tap Connect to continue safely.',
          'error',
        );
        if (rollbackError) nonCritical(rollbackError, 'voice2.languageTrack.rollback');
      }
      trackEvent('voice2_language_switch_failed', {
        from: previous.language,
        to: next,
        code: String(error?.body?.error || error?.code || error?.status || 'unknown').slice(0, 80),
      });
    }
  } finally {
    if (state?.pendingLanguageSwitch?.token === switchToken) state.pendingLanguageSwitch = null;
  }
}

function applyPersonaSelection(root, shell, persona) {
  state.persona = persona;
  conversationStore.set({ persona });
  applyBackdrop(shell, persona);
  stage?.setPersona(persona);
  refreshPersonaPreview(root);
}

function switchPersonaNow(root, shell, persona) {
  if (!state || !persona) return;
  const wasConnected = !!state.connected;
  state.personaSegmentId += 1;
  resetTtsWebSocketCache();

  if (wasConnected) {
    try { state.turnController?.abort?.('persona_switch'); } catch {}
    stopVoiceCapture({ discard: true });
    stopActiveAudio();
    state.voiceBusy = false;
    state.realtimeLineOpen = false;
    resetRealtimeDuplicateGuard();
    state.pendingAssistantItem = null;
    state.pendingUserItem = null;
  }

  applyPersonaSelection(root, shell, persona);

  if (wasConnected) {
    carousel?.collapse?.();
    captions?.clear?.();
    captions?.setHint(
      t('voice2.personaChanged', { persona: persona.name })
        || `${persona.name || 'Tutor'} is now your live tutor.`,
    );
    setVisualState('idle');
    startVoiceCapture();
    markRecognizerActive();
    showToast(
      t('voice2.personaChanged', { persona: persona.name })
        || `${persona.name || 'Tutor'} is now your live tutor.`,
      'info',
      { duration: 2200 },
    );
  }
}

async function setLanguage(root, code) {
  code = pickAllowed(String(code || '').slice(0, 5), state.language || 'en');
  if (!code || code === state.language) return;
  if (!canUsePracticeTargetLanguage(code, state.nativeLanguage)) return;
  if (state.lockedLanguages?.includes(code)) {
    showToast(t('support.unlockLanguagesToast') || 'Donate US$1+ (USD) to unlock AI practice in all 16 languages.', 'info');
    openSupportPage('voice_language_locked');
    return;
  }
  if (state.connected) {
    await switchLiveLanguage(root, code);
    return;
  }
  if (state.pendingLanguageSwitch) return;
  const previous = snapshotLanguageState();
  const switchToken = newOpaqueId('language-switch');
  state.pendingLanguageSwitch = { token: switchToken, from: previous.language, to: code };
  refreshLanguageControls(root);
  try {
    const prefs = await switchLearnerTargetLanguage(code, {
      nativeLanguage: previous.nativeLanguage,
      timeoutMs: 8000,
    });
    if (!state || state.pendingLanguageSwitch?.token !== switchToken) return;
    if (!prefs || prefs.targetLanguage !== code) throw new Error('language_switch_not_authoritative');
    adoptProfilePrefs(prefs);
    resetRealtimeDuplicateGuard();
    applyLanguageNow(root, code);
    state.languageSwitchNeedsReconcile = false;
    refreshLevelControls(root);
  } catch (error) {
    if (state?.pendingLanguageSwitch?.token === switchToken) {
      let authoritativePrefs = null;
      let rollbackConfirmed = [400, 403].includes(Number(error?.status));
      if (!rollbackConfirmed) {
        authoritativePrefs = await loadLearnerProfilePrefs({ timeoutMs: 8000, force: true });
        rollbackConfirmed = authoritativePrefs?.targetLanguage === previous.language;
      }
      if (!rollbackConfirmed && !authoritativePrefs?.targetLanguage) {
        try {
          const rollback = await switchLearnerTargetLanguage(previous.language, {
            nativeLanguage: previous.nativeLanguage,
            timeoutMs: 8000,
          });
          rollbackConfirmed = rollback?.targetLanguage === previous.language;
          authoritativePrefs = rollback || null;
        } catch (rollbackError) {
          nonCritical(rollbackError, 'voice2.languageTrack.disconnectedRollback');
        }
      }
      if (!state || state.pendingLanguageSwitch?.token !== switchToken) return;
      if (rollbackConfirmed) {
        restoreLanguageState(root, previous);
        state.languageSwitchNeedsReconcile = false;
        reportLanguageSwitchFailure(error);
      } else if (authoritativePrefs?.targetLanguage) {
        applyAuthoritativeDisconnectedLanguage(root, authoritativePrefs, previous);
        showToast(
          t('voice2.languageSwitchReconnect') || 'Language changed, but audio could not be restored. Tap Connect to continue safely.',
          'error',
        );
      } else {
        restoreLanguageState(root, previous);
        state.languageSwitchNeedsReconcile = true;
        setStatus(t('voice2.tapToReconnect') || 'Language state changed. Tap Connect to resume safely.', 'idle');
        showToast(t('voice2.languageSwitchFailed') || 'Language change could not be confirmed. Tap Connect to retry safely.', 'error');
      }
    }
  } finally {
    if (state?.pendingLanguageSwitch?.token === switchToken) state.pendingLanguageSwitch = null;
  }
}

function applyTargetLanguageAttrs(root) {
  const lang = getLanguage(state?.language);
  const dir = lang?.rtl ? 'rtl' : 'ltr';
  const shell = root.querySelector('.voice2-shell');
  const captionHost = root.querySelector('[data-slot="captions"]');
  shell?.setAttribute('data-target-dir', dir);
  captionHost?.setAttribute('lang', state?.language || 'en');
  captionHost?.setAttribute('dir', dir);
}

// Lazily mounted aria-live region for language-change announcements.
// Visually hidden but still in the accessibility tree.
function ensureLangAnnouncer(root) {
  let el = root.querySelector('[data-slot="lang-announcer"]');
  if (el) return el;
  el = document.createElement('span');
  el.dataset.slot = 'lang-announcer';
  el.className = 'sr-only';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-atomic', 'true');
  root.appendChild(el);
  return el;
}

function setLevel(root, code) {
  const nextLevel = normalizeLevel(code, state.level);
  if (!nextLevel || nextLevel === state.level) return;
  abandonVoicePracticeRun('level_changed', state.language);
  state.activePrompt = null;
  state.activePromptExplicit = false;
  state.level = nextLevel;
  uiState.setVoice2Level(nextLevel);
  conversationStore.set({ level: nextLevel, activePrompt: null });
  refreshLevelControls(root);
  renderVoicePrompt(root);
  captions?.setLanguages({ target: state.language, native: state.nativeLanguage, level: state.level, conversationId: state.conversationId });
  trackEvent('voice2_level_change', { level: nextLevel });
}

function syncCaptionsVisibility(root) {
  if (!root || !state) return;
  const captionsOn = !!state.captionsOn;
  const visible = captionsOn && (!!state.connected || experienceEnabled()) && state.visualState !== 'ended';
  const shell = root.querySelector('.voice2-shell');
  if (shell) shell.dataset.captions = captionsOn ? 'on' : 'off';
  const captionHost = root.querySelector('[data-slot="captions"]');
  if (captionHost) {
    captionHost.hidden = !visible;
    captionHost.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }
  const btn = root.querySelector('[data-act="captions"]');
  if (btn) {
    btn.checked = captionsOn;
    btn.toggleAttribute('checked', captionsOn);
    btn.classList.toggle('off', !captionsOn);
    const icon = btn.querySelector('i');
    if (icon) icon.className = captionsOn ? 'fa-solid fa-closed-captioning' : 'fa-solid fa-eye-slash';
  }
}

function setCaptionsOn(root, captionsOn) {
  state.captionsOn = Boolean(captionsOn);
  uiState.setCaptionsOn(state.captionsOn);
  syncCaptionsVisibility(root);
  closeVoiceMenus(root, { reason: 'selection' });
  trackEvent('voice2_captions_toggle', { on: state.captionsOn });
}

function setMuted(root, muted) {
  const nextMuted = Boolean(muted);
  if (!state || state.muted === nextMuted) {
    closeVoiceMenus(root, { reason: 'selection' });
    return;
  }
  // Privacy boundary: mark muted first, then invalidate every callback that
  // could still deliver PCM, a partial, a recorder stop, or an STT final.
  state.muted = nextMuted;
  invalidateCaptureEpoch();
  if (state.muted) {
    stopVoiceCapture({ discard: true });
    stopRealtimeStt();
    if (!state.turnController && !state.activeAudio) state.voiceBusy = false;
  }
  const tracks = state.micStream?.getAudioTracks() || [];
  tracks.forEach((track) => { track.enabled = !state.muted; });
  const item = root.querySelector('[data-act="mute"]');
  if (item) {
    item.checked = state.muted;
    item.toggleAttribute('checked', state.muted);
    item.classList.toggle('active', state.muted);
    const icon = item.querySelector('i');
    if (icon) icon.className = state.muted ? 'fa-solid fa-microphone-slash' : 'fa-solid fa-microphone';
  }
  stage?.setMuted(state.muted);
  if (state.connected) {
    if (state.muted) setStatus(t('voice2.mute') || 'Microphone off', 'idle');
    else if (!state.voiceBusy) {
      setVisualState('idle');
      startVoiceCapture();
      markRecognizerActive();
    }
  }
  closeVoiceMenus(root, { reason: 'selection' });
}

function handleMoreControlsSelection(root, item) {
  const liveLanguage = item.dataset.liveLang;
  if (liveLanguage) {
    setLanguage(root, liveLanguage);
    // Web Awesome checkboxes toggle before `wa-select`; restore the
    // single-selection language invariant when the current/locked item was
    // chosen, and let a successful async switch repaint again on completion.
    refreshLanguageControls(root);
    closeVoiceMenus(root, { reason: 'language' });
    return;
  }
  const captionMode = item.dataset.captionMode;
  if (captionMode) {
    setCaptionMode(root, captionMode);
    closeVoiceMenus(root, { reason: 'caption-mode' });
    return;
  }

  const act = item.dataset.act;
  if (act === 'setup-open') {
    closeVoiceMenus(root, { reason: 'setup' });
    setSetupOpen(root, true);
  } else if (act === 'mute') {
    setMuted(root, item.checked);
  } else if (act === 'captions') {
    setCaptionsOn(root, item.checked);
  } else if (act === 'fullscreen-toggle') {
    closeVoiceMenus(root, { reason: 'fullscreen' });
    window.dispatchEvent(new CustomEvent('habla:fullscreen-toggle', { detail: { source: 'voice_more' } }));
  } else if (act === 'help') {
    closeVoiceMenus(root, { reason: 'help' });
    showHelp();
  }
}

function bindMoreControlsDropdown(root) {
  cleanupMoreControlsDropdown();
  const dropdown = root.querySelector('wa-dropdown[data-slot="more-controls-menu"]');
  const trigger = dropdown?.querySelector('[data-act="more-controls"]');
  if (!dropdown || !trigger) return;
  _moreControlsDropdown = dropdown;
  _moreControlsSelectHandler = (event) => {
    const item = event.detail?.item;
    if (item) handleMoreControlsSelection(root, item);
  };
  dropdown.addEventListener('wa-select', _moreControlsSelectHandler);
  _moreControlsOverlay = bindOverlay({
    element: dropdown,
    trigger,
    initialFocus: 'wa-dropdown-item:not([disabled])',
  });
}

function closeVoiceMenus(root, { reason = 'programmatic', restoreFocus = false } = {}) {
  const dropdown = root?.querySelector?.('wa-dropdown[data-slot="more-controls-menu"]');
  const wasOpen = Boolean(_moreControlsOverlay?.isOpen || dropdown?.open);
  if (_moreControlsOverlay) {
    _moreControlsOverlay.close({ reason, restoreFocus: false });
  } else if (dropdown) {
    dropdown.open = false;
  }
  if (restoreFocus) {
    const trigger = dropdown?.querySelector('[data-act="more-controls"]');
    try { trigger?.focus({ preventScroll: true }); } catch { trigger?.focus?.(); }
  }
  return wasOpen;
}

function cleanupMoreControlsDropdown() {
  if (_moreControlsDropdown && _moreControlsSelectHandler) {
    _moreControlsDropdown.removeEventListener('wa-select', _moreControlsSelectHandler);
  }
  _moreControlsOverlay?.cleanup();
  _moreControlsOverlay = null;
  _moreControlsDropdown = null;
  _moreControlsSelectHandler = null;
}

function refreshCaptionMenu(root) {
  root.querySelectorAll('[data-caption-mode]').forEach((b) => {
    const active = b.dataset.captionMode === state.captionMode;
    b.classList.toggle('active', active);
    b.checked = active;
    b.toggleAttribute('checked', active);
  });
}

function setCaptionMode(root, mode) {
  if (!['target', 'target+native', 'native'].includes(mode)) return;
  state.captionMode = mode;
  captions?.setBilingual?.(mode);
  uiState.setCaptionBilingual?.(mode);
  refreshCaptionMenu(root);
  const labels = {
    target: t('voice2.captionsTarget') || 'Captions: target language',
    'target+native': t('voice2.captionsBilingual') || 'Captions: target + native',
    native: t('voice2.captionsNative') || 'Captions: native language',
  };
  showToast(labels[mode] || mode, 'info', { duration: 1800 });
  trackEvent('voice2_captions_bilingual', { mode });
}

function showHelp() {
  const interruptKey = t('voice2.shortcuts.interrupt') || 'Space — interrupt the tutor';
  const muteKey      = t('voice2.shortcuts.mute')      || 'M — toggle mute';
  const endKey       = t('voice2.shortcuts.end')       || 'Esc — end the call';
  const tip = t('voice2.helpToast') || 'Tap the portrait to interrupt. Mute the mic for a private moment.';
  showToast(`${tip}\n\n⌨ ${interruptKey} · ${muteKey} · ${endKey}`, 'info', { duration: 6500 });
}

// Keyboard shortcuts: Space = interrupt, M = mute, Esc = end.
// Bound on document so they work regardless of focus location, but skipped
// when the user is typing in a text field so we don't hijack input.
let _keydownHandler = null;
function bindKeyboardShortcuts(root) {
  unbindKeyboardShortcuts();
  _keydownHandler = (e) => {
    if (e.key === 'Escape') {
      if (closeVoiceMenus(root, { reason: 'escape', restoreFocus: true })) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (state?.setupOpen) {
        e.preventDefault();
        e.stopPropagation();
        setSetupOpen(root, false);
        return;
      }
      if (state?.connected) {
        e.preventDefault();
        endSession(root, 'keyboard');
        return;
      }
    }

    // Don't steal keys from inputs / contenteditable.
    const target = e.target;
    if (target?.closest?.('wa-dropdown')) return;
    const tag = (target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === 'Space' && canInterruptTutor()) {
      e.preventDefault();
      sendInterrupt();
      return;
    }
    if ((e.key === 'm' || e.key === 'M') && state?.connected) {
      e.preventDefault();
      const muteBtn = root.querySelector('[data-act="mute"]');
      if (muteBtn) muteBtn.click();
    }
  };
  document.addEventListener('keydown', _keydownHandler);
}
function unbindKeyboardShortcuts() {
  if (_keydownHandler) document.removeEventListener('keydown', _keydownHandler);
  _keydownHandler = null;
}

// Dock click handler is bound to `root` — the persistent <section data-view="talk">
// element that the router reuses across remounts. Keep a module-scope reference
// so unmount() can remove the listener; otherwise each navigate-away-and-back
// cycle would leak one handler.
let _dockHandler = null;
let _dockRoot = null;
let _voiceControlsAbort = null;
// Phones auto-lock and drop sockets mid-conversation. Park capture while the
// page is hidden or the network is gone; on return, re-arm capture and refresh
// the wake lock (audio resume stays behind the existing tap-to-continue panel).
function onVoiceLifecycleEvent(event) {
  if (!state?.connected) return;
  const park = event.type === 'pagehide'
    || event.type === 'offline'
    || (event.type === 'visibilitychange' && document.visibilityState === 'hidden');
  if (park) {
    if (state.lifecyclePaused && event.type !== 'offline') return;
    state.lifecyclePaused = true;
    state.lifecycleParks += 1;
    state.sessionFailureCode ||= event.type === 'offline' ? 'lifecycle_offline' : 'lifecycle_hidden';
    stopVoiceCapture({ discard: true });
    stopRealtimeStt();
    trackEvent('voice2_lifecycle_park', { reason: event.type === 'offline' ? 'offline' : 'hidden' });
    return;
  }
  if (event.type === 'visibilitychange' && document.visibilityState !== 'visible') return;
  if (!state.lifecyclePaused) {
    requestVoiceWakeLock();
    return;
  }
  state.lifecyclePaused = false;
  if (!state.voiceBusy && !state.muted) {
    startVoiceCapture();
    markRecognizerActive();
  }
  requestVoiceWakeLock();
}

async function requestVoiceWakeLock() {
  if (!state?.connected || state.wakeLock || typeof navigator?.wakeLock?.request !== 'function') return;
  try {
    state.wakeLock = await navigator.wakeLock.request('screen');
  } catch { /* denied or unsupported — auto-lock simply resumes */ }
}

function releaseVoiceWakeLock() {
  try { state?.wakeLock?.release?.(); } catch {}
  if (state) state.wakeLock = null;
}

function bindDock(root) {
  unbindDock();
  _dockRoot = root;
  _dockHandler = (e) => {
    // Pointer and keyboard selection inside Web Awesome both converge on
    // `wa-select`; ignoring the original click prevents duplicate actions.
    if (e.target.closest('wa-dropdown-item')) return;
    const btn = e.target.closest('[data-act]');
    if (btn) {
      const act = btn.dataset.act;
      if (act === 'setup-close')  { setSetupOpen(root, false); return; }
      if (act === 'setup-use')    { setSetupOpen(root, false); return; }
      if (act === 'connect')       { connect(root); return; }
      if (act === 'mic-help-retry') {
        root.querySelector('.voice2-mic-help')?.remove();
        connect(root);
        return;
      }
      if (act === 'mic-help-chat') {
        trackEvent('voice2_continue_in_chat', { persona: state?.persona?.id, turns: 0 });
        navigate('talk', { mode: 'text' });
        return;
      }
      if (act === 'voice-resume-audio') { resumeVoiceAudio(root); return; }
      if (act === 'end')           { endSession(root, 'user'); return; }
      if (act === 'cancel-recording') { cancelLearnerRecording(); return; }
      if (act === 'voice-done') { finishLearnerTurn(); return; }
      if (act === 'voice-repeat') { replayVoicePhrase().catch((error) => reportTtsError(error)); return; }
      if (act === 'voice-slower') {
        saveVoicePreferences({ speechSpeed: Math.max(0.7, Math.round((interactionPolicy().speechSpeed - 0.1) * 100) / 100) })
          .then(() => showToast(t('voice2.slowerApplied') || 'Speech slowed down', 'info'))
          .catch((error) => nonCritical(error, 'voice2.preferences'));
        return;
      }
      if (act === 'voice-reset-preferences') {
        saveVoicePreferences({ speechSpeed: null, thinkingTimeMs: null, inputMode: 'auto' }).catch((error) => nonCritical(error, 'voice2.preferences'));
        return;
      }
      if (act === 'voice-help-answer') {
        if (canInterruptTutor()) sendInterrupt();
        runVoiceTurn(t('voice2.helpAnswer') || 'Help me answer', { action: 'help' }).catch((error) => nonCritical(error, 'voice2.help'));
        return;
      }
      // The slotted trigger is owned by wa-dropdown; its native click and
      // keyboard handling opens the menu and focuses the first enabled item.
      if (act === 'more-controls') return;
      if (act === 'voice-prompt-text') {
        trackEvent('retention_next_action_clicked', { surface: 'voice_prompt', language: state.language, level: state.level });
        navigate('talk', courseContextParamsV3(mergeCourseContextV3(state.courseContext || {}, {
          targetLanguage: state.language,
          nativeLanguage: state.nativeLanguage,
          level: state.level,
          source: state.courseContext?.source || 'voice',
        }), { mode: 'text', promptId: state.activePrompt?.id }));
        return;
      }
      if (act === 'voice-prompt-dismiss') {
        if (state.activePrompt?.practiceRunId && state.activePrompt.practiceStatus !== 'completed') {
          trackEvent('prompt_abandoned', {
            promptId: state.activePrompt.id,
            practiceRunId: state.activePrompt.practiceRunId,
            surface: 'voice',
          });
          api('/api/practice-runs', {
            method: 'POST',
            quietErrors: true,
            body: {
              action: 'abandon',
              practiceRunId: state.activePrompt.practiceRunId,
              language: state.language,
              reason: 'dismissed',
            },
          }).catch((err) => nonCritical(err, 'voice2.practiceRun.abandon'));
        }
        state.activePrompt = null;
        state.activePromptExplicit = false;
        conversationStore.set({ activePrompt: null });
        trackEvent('prompt_dismissed', { language: state.language, level: state.level, surface: 'voice' });
        renderVoicePrompt(root);
        return;
      }
      if (act === 'back')     { navigate('today'); return; }
    }
    const pre = e.target.closest('[data-pre]');
    if (pre) {
      const kind = pre.dataset.pre;
      const code = pre.dataset.code;
      if (kind === 'lang')  setLanguage(root, code);
      if (kind === 'level' && !state.connected) setLevel(root, code);
      return;
    }
    if (!e.target.closest('wa-dropdown')) closeVoiceMenus(root, { reason: 'outside' });
  };
  root.addEventListener('click', _dockHandler);
  _voiceControlsAbort = new AbortController();
  const options = { signal: _voiceControlsAbort.signal };
  root.addEventListener('change', (event) => {
    const key = event.target.dataset?.voicePref;
    if (!key) return;
    const value = key === 'inputMode' ? event.target.value : (event.target.value ? Number(event.target.value) : null);
    saveVoicePreferences({ [key]: value }).catch((error) => nonCritical(error, 'voice2.preferences'));
  }, options);
  const hold = root.querySelector('[data-act="voice-hold"]');
  hold?.addEventListener('pointerdown', (event) => { event.preventDefault(); hold.setPointerCapture?.(event.pointerId); startPushToTalk(); }, options);
  hold?.addEventListener('pointerup', () => endPushToTalk(), options);
  hold?.addEventListener('pointercancel', () => endPushToTalk({ discard: true }), options);
  hold?.addEventListener('lostpointercapture', () => endPushToTalk(), options);
  hold?.addEventListener('keydown', (event) => { if ([' ', 'Enter'].includes(event.key)) { event.preventDefault(); if (!event.repeat) startPushToTalk(); } }, options);
  hold?.addEventListener('keyup', (event) => { if ([' ', 'Enter'].includes(event.key)) { event.preventDefault(); endPushToTalk(); } }, options);
  hold?.addEventListener('blur', () => endPushToTalk({ discard: true }), options);
  document.addEventListener('visibilitychange', onVoiceLifecycleEvent, options);
  window.addEventListener('pagehide', onVoiceLifecycleEvent, options);
  window.addEventListener('offline', onVoiceLifecycleEvent, options);
  window.addEventListener('online', onVoiceLifecycleEvent, options);
  syncVoiceInteractionControls();
}
function unbindDock() {
  _voiceControlsAbort?.abort();
  _voiceControlsAbort = null;
  if (_dockHandler && _dockRoot) {
    try { _dockRoot.removeEventListener('click', _dockHandler); } catch {}
  }
  _dockHandler = null;
  _dockRoot = null;
}

export async function mount(root, params = {}) {
  const storedVoiceLang = uiState.getVoice2Lang();
  const storedVoiceLevel = uiState.getVoice2Level();
  state = freshState();
  const mountState = state;
  prepareUiPrimitives(['dropdown']);
  if (!state || state !== mountState) return;
  const profileReady = loadLearnerProfilePrefs();
  const profilePrefs = getCachedLearnerProfilePrefs();
  state.profileReady = profileReady;
  if (!state || state !== mountState) return;
  if (profilePrefs) {
    if (!storedVoiceLang && profilePrefs.targetLanguage) state.language = profilePrefs.targetLanguage;
    if (profilePrefs.nativeLanguage) state.nativeLanguage = profilePrefs.nativeLanguage;
    state.voicePreferences = normalizeVoicePreferences(profilePrefs.voicePreferences);
    if (!storedVoiceLevel && profilePrefs.level) state.level = normalizeLevel(profilePrefs.level, state.level);
  }
  if (params.lang) state.language = pickAllowed(String(params.lang).slice(0, 5), state.language);
  if (params.nativeLanguage) state.nativeLanguage = pickAllowed(String(params.nativeLanguage).slice(0, 5), state.nativeLanguage);
  if (params.cid && isAllowedLang(params.nativeLanguage) && params.nativeLanguage !== state.language) {
    state.restoredNativeLanguage = params.nativeLanguage;
  }
  if (params.level) state.level = normalizeLevel(params.level, state.level);
  state.courseContext = mergeCourseContextV3(parseCourseContextV3(params), {
    targetLanguage: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    source: params.source || 'voice',
  });

  // Adopt cross-mode context: if the user just came from chat (or a prior
  // voice session) the conversation store has a persona + language + level
  // + recent message history. Use them so the voice tutor picks up exactly
  // where chat left off — same tutor, same topic, same target language.
  const incoming = conversationStore.get();
  if (incoming.persona && !params.lang && !params.level) {
    // Only adopt persona/language when the URL didn't override.
    state.persona = incoming.persona;
    if (incoming.language) state.language = pickAllowed(incoming.language, state.language);
    if (incoming.level)    state.level    = normalizeLevel(incoming.level, state.level);
  }
  state.language = pickAllowed(state.language, 'en');
  state.nativeLanguage = pickAllowed(state.nativeLanguage, 'es');
  state.lockedLanguages = lockedTargetLanguagesForProfile(profilePrefs, state.nativeLanguage);
  if (profilePrefs && state.lockedLanguages.includes(state.language)) {
    state.language = profilePrefs?.freeTargetLanguage || profilePrefs?.targetLanguage || pickPracticeTargetLanguage('en', state.nativeLanguage, 'en') || 'en';
  }
  // The interface locale is only a rendering hint until the profile arrives;
  // do not silently replace an explicit practice language on that guess.
  if (profilePrefs) state.language = pickPracticeTargetLanguage(state.language, state.nativeLanguage, 'en') || 'en';
  // Always carry the conversationId across so the server can append voice
  // turns to the same conversation doc that chat was writing to.
  if (incoming.conversationId) {
    state.conversationId = incoming.conversationId;
  }
  if (params.promptId && incoming.activePrompt?.id === params.promptId) {
    state.activePrompt = incoming.activePrompt;
    state.activePromptExplicit = true;
  }
  // Stamp our own state into the store so a subsequent return-to-chat
  // hand-off carries the right shape (and so the voice transcripts will
  // append onto the same in-memory log).
  conversationStore.set({
    persona:        state.persona,
    language:       state.language,
    nativeLanguage: state.nativeLanguage,
    level:          state.level,
    mode:           'voice',
    activePrompt:   state.activePrompt,
  });

  root.innerHTML = shellHTML();
  bindMoreControlsDropdown(root);
  refreshVoiceLanguagePicker(root);

  const shell = root.querySelector('.voice2-shell.cinema');
  if (!experienceEnabled()) applyBackdrop(shell, state.persona);
  applyTargetLanguageAttrs(root);

  stage = createCinemaStage(root.querySelector('[data-slot="stage"]'), { compact: experienceEnabled() });
  stage.setPersona(state.persona);
  stage.onTapInterrupt(sendInterrupt);

  captions = createCaptionStream(root.querySelector('[data-slot="captions"]'), {
    liveRegion: root.querySelector('[data-slot="voice-live"]'),
  });
  captions.setHint(t('voice2.hint') || 'Speak naturally. Tap the portrait to interrupt.');
  captions.setLanguages({
    target: state.language,
    native: state.nativeLanguage,
    level: state.level,
  });
  state.captionMode = uiState.getCaptionBilingual?.() || 'target';
  captions.setBilingual(state.captionMode);
  syncCaptionsVisibility(root);
  refreshCaptionMenu(root);
  refreshLanguageControls(root);

  // Bind the transcript cursor to the portrait's lip-sync engine. The
  // engine reads it once per RAF tick and blends the grapheme-derived
  // shape with formant analysis — sharper phoneme alignment without
  // shipping an ML model or a sprite atlas.
  stage?.setTranscriptCursorProvider?.(() => captions?.getCursor?.() || null);

  carousel = createPersonaCarousel((p) => {
    switchPersonaNow(root, shell, p);
    trackEvent('voice2_persona_changed', { persona: p?.id });
  });
  carousel.setCurrent?.(state.persona?.id);
  const personasHost = root.querySelector('[data-slot="personas"]');
  // Replace the loading skeleton with the real carousel.
  personasHost.innerHTML = '';
  personasHost.appendChild(carousel.el);

  setVisualState('idle');
  warmTtsWebSocketReadiness();

  refreshVoiceLanguagePair(root);

  const initialLanguage = state.language;
  const initialLevel = state.level;
  profileReady.then((prefs) => {
    if (state !== mountState || !prefs || state.connected || state.connecting || state.pendingLanguageSwitch) return;
    if (state.language === initialLanguage && !storedVoiceLang && !params.lang && !incoming.conversationId) state.language = prefs.targetLanguage || state.language;
    if (state.level === initialLevel && !storedVoiceLevel && !params.level && !incoming.conversationId) state.level = normalizeLevel(prefs.level || state.level);
    if (!params.nativeLanguage) state.nativeLanguage = prefs.nativeLanguage || state.nativeLanguage;
    state.lockedLanguages = lockedTargetLanguagesForProfile(prefs, state.nativeLanguage);
    if (state.lockedLanguages.includes(state.language)) state.language = prefs.freeTargetLanguage || prefs.targetLanguage || state.language;
    state.language = pickPracticeTargetLanguage(state.language, state.nativeLanguage, prefs.targetLanguage || 'en') || 'en';
    if (!state.preferencesEdited) state.voicePreferences = normalizeVoicePreferences(prefs.tracks?.find((track) => track.targetLanguage === state.language)?.voicePreferences || prefs.voicePreferences);
    state.courseContext = mergeCourseContextV3(state.courseContext, { targetLanguage: state.language, nativeLanguage: state.nativeLanguage, level: state.level });
    conversationStore.set({ language: state.language, nativeLanguage: state.nativeLanguage, level: state.level });
    captions?.setLanguages({ target: state.language, native: state.nativeLanguage, level: state.level, conversationId: state.conversationId });
    refreshLanguageControls(root);
    refreshLevelControls(root);
    applyTargetLanguageAttrs(root);
    syncVoiceInteractionControls();
  }).finally(() => {
    if (state === mountState) hydratePromptFromParams(root, params).catch((err) => nonCritical(err, 'voice2.prompts.mount'));
  });
  startTimer(root);
  bindDock(root);
  bindKeyboardShortcuts(root);
  pageEnter(root).catch(() => {});
}

export function unmount() {
  if (_dockRoot) closeVoiceMenus(_dockRoot, { reason: 'unmount' });
  cleanupMoreControlsDropdown();
  unbindKeyboardShortcuts();
  unbindDock();
  if (state?.voiceSessionId && !state.ending) {
    const unmountSnapshot = snapshotForCompletion();
    completeVoiceSession(unmountSnapshot)
      .then((completion) => completeVoiceLessonEvidence(unmountSnapshot, completion))
      .catch((err) => nonCritical(err, 'voice2.progress.unmountEnded'));
  }
  cleanup();
  if (stage) try { stage.destroy(); } catch {}
  stage = null;
  captions = null;
  carousel = null;
  _voiceLangPicker = null;
  state = null;
}
