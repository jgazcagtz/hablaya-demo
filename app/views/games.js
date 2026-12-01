// Games - vocab-powered practice arcade. Every round is built and graded by
// the server attempt (start_run → answer → complete_run); the view renders
// and juices it, and only ever displays server-verified results.

import { api, apiBinary } from '../api.js';
import { showToast } from '../components/toast.js';
import { createErrorState } from '../components/errorState.js';
import { skeletonHTML } from '../components/skeleton.js';
import { celebrate, pageEnter, shake } from '../lib/motion.js';
import { playAudioStream } from '../lib/audio.js';
import { trackEvent } from '../lib/analytics.js';
import { navigate } from '../router.js';
import { conversationStore } from '../state/conversation.js';
import { t } from '/i18n/index.js';
import { announce } from '../lib/a11y.js';
import { configureGameSfx, gameSfx, unlockGameSfx } from '../lib/gameSfx.js';
import { DEFAULT_LEVEL, normalizeLevel } from '/lib/levels.js';
import { BETA_GAME_MODES, GAME_LEARNING_PROFILES } from '/lib/game-arcade.js';
import { buildActivityRecommendations } from '/lib/activity-catalog.js';
import { starterLanguage, starterRows } from '/lib/starter-packs.js';
import { GAME_VISUAL_ALIASES, GAME_VISUAL_MANIFEST } from '../lib/visualMedia.js';
import { mediaCapabilityEnabled, mediaFailureCategory, mediaResponseMeta } from '../lib/mediaCapabilities.js';
import { offerLearningReminderAfterValueMoment } from '../lib/learningReminders.js';
import {
  courseContextParamsV3,
  mergeCourseContextV3,
  parseCourseContextV3,
} from '../lib/courseContextV3.js';

const DEFAULT_GAME_MODE = 'image-quest';
const MEMORY_PAIR_COUNT = 6;
const IMAGE_QUEST_ROUNDS = 5;
const SOUND_POP_ROUNDS = 5;
const SPRINT_QUESTION_COUNT = 8;
const SPRINT_SECONDS = 45;
const SENTENCE_ROUNDS = 4;
const GENERATED_ROUNDS = 5;

// gameSfx stays a zero-import lazy leaf: inject the server media capability
// gate and the unavailable telemetry here instead of importing them there.
configureGameSfx({
  capabilityGate: () => mediaCapabilityEnabled('soundEffects'),
  onUnavailable: (reason) => trackEvent('game_sfx_unavailable', { surface: 'games', reason }),
});

const GAME_MODES = [
  {
    id: 'image-quest',
    icon: 'fa-images',
    title: 'games.imageQuest.title',
    fallbackTitle: 'Image Quest',
    sub: 'games.imageQuest.sub',
    fallbackSub: 'Match a vivid scene to the right word.',
  },
  {
    id: 'memory',
    icon: 'fa-clone',
    title: 'games.memory.title',
    fallbackTitle: 'Emoji Memory Match',
    sub: 'games.memory.sub',
    fallbackSub: 'Match words with emoji and image clues.',
  },
  {
    id: 'sound-pop',
    icon: 'fa-bullseye',
    title: 'games.soundPop.title',
    fallbackTitle: 'Sound Pop',
    sub: 'games.soundPop.sub',
    fallbackSub: 'Listen, then pop the matching word bubble.',
  },
  {
    id: 'sprint',
    icon: 'fa-gauge-high',
    title: 'games.sprint.title',
    fallbackTitle: 'Word Sprint',
    sub: 'games.sprint.sub',
    fallbackSub: 'Pick the target word before time runs out.',
  },
  {
    id: 'sentence',
    icon: 'fa-grip-lines',
    title: 'games.sentence.title',
    fallbackTitle: 'Sentence Builder',
    sub: 'games.sentence.sub',
    fallbackSub: 'Build sentences in the right order.',
  },
  {
    id: 'context',
    icon: 'fa-compass',
    title: 'games.context.title',
    fallbackTitle: 'Context Quest',
    sub: 'games.context.sub',
    fallbackSub: 'Use context clues to pick the right phrase.',
  },
  {
    id: 'listening',
    icon: 'fa-headphones-simple',
    title: 'games.listening.title',
    fallbackTitle: 'Listening Match',
    sub: 'games.listening.sub',
    fallbackSub: 'Hear the sentence, then match what it means.',
  },
  {
    id: 'chat-quest',
    icon: 'fa-comments',
    title: 'games.chatQuest.title',
    fallbackTitle: 'Chat Quest',
    sub: 'games.chatQuest.sub',
    fallbackSub: 'Turn recent chat lines into fast reply challenges.',
  },
  {
    id: 'echo-rush',
    icon: 'fa-wave-square',
    title: 'games.echoRush.title',
    fallbackTitle: 'Echo Rush',
    sub: 'games.echoRush.sub',
    fallbackSub: 'Replay voice phrases as listen-and-match rounds.',
  },
  {
    id: 'grammar-fix',
    icon: 'fa-screwdriver-wrench',
    title: 'games.grammarFix.title',
    fallbackTitle: 'Grammar Fix',
    sub: 'games.grammarFix.sub',
    fallbackSub: 'Repair tiny sentence mistakes with fast feedback.',
  },
  {
    id: 'cloze-rush',
    icon: 'fa-keyboard',
    title: 'games.clozeRush.title',
    fallbackTitle: 'Cloze Rush',
    sub: 'games.clozeRush.sub',
    fallbackSub: 'Fill the missing word from context clues.',
  },
  {
    id: 'roleplay-replies',
    icon: 'fa-user-group',
    title: 'games.roleplayReplies.title',
    fallbackTitle: 'Roleplay Replies',
    sub: 'games.roleplayReplies.sub',
    fallbackSub: 'Choose the most natural reply for real situations.',
  },
  {
    id: 'sound-check',
    icon: 'fa-ear-listen',
    title: 'games.soundCheck.title',
    fallbackTitle: 'Sound Check',
    sub: 'games.soundCheck.sub',
    fallbackSub: 'Hear a phrase and catch the exact wording.',
  },
  {
    id: 'dictation-dash',
    icon: 'fa-pen-to-square',
    title: 'games.dictationDash.title',
    fallbackTitle: 'Dictation Dash',
    sub: 'games.dictationDash.sub',
    fallbackSub: 'Listen carefully, then type the phrase you heard.',
  },
  {
    id: 'beat-builder',
    icon: 'fa-music',
    title: 'games.beatBuilder.title',
    fallbackTitle: 'Beat Builder',
    sub: 'games.beatBuilder.sub',
    fallbackSub: 'Listen to a short beat, then rebuild the phrase from memory.',
  },
];

const GENERATED_MODE_TEMPLATES = {
  context: {
    title: 'games.context.title',
    fallbackTitle: 'Context Quest',
    icon: 'fa-compass',
    prompt: 'games.context.prompt',
    fallbackPrompt: 'Use the sentence clue.',
    completeTitle: 'games.context.completeTitle',
    fallbackCompleteTitle: 'Context quest complete',
    completeBody: 'games.context.completeBody',
    fallbackCompleteBody: 'You solved {n} context clues.',
    drillMode: 'context_quest',
    needsAudio: false,
  },
  listening: {
    title: 'games.listening.title',
    fallbackTitle: 'Listening Match',
    icon: 'fa-headphones-simple',
    prompt: 'games.listening.prompt',
    fallbackPrompt: 'Listen and match',
    completeTitle: 'games.listening.completeTitle',
    fallbackCompleteTitle: 'Listening round complete',
    completeBody: 'games.listening.completeBody',
    fallbackCompleteBody: 'You matched {n} listening prompts.',
    drillMode: 'listening_match',
    needsAudio: true,
    play: 'games.listening.play',
    fallbackPlay: 'Play audio',
    playing: 'games.listening.playing',
    fallbackPlaying: 'Playing...',
  },
  'chat-quest': {
    title: 'games.chatQuest.title',
    fallbackTitle: 'Chat Quest',
    icon: 'fa-comments',
    prompt: 'games.chatQuest.prompt',
    fallbackPrompt: 'Choose the chat phrase',
    completeTitle: 'games.chatQuest.completeTitle',
    fallbackCompleteTitle: 'Chat quest complete',
    completeBody: 'games.chatQuest.completeBody',
    fallbackCompleteBody: 'You transformed {n} chat lines into practice.',
    bridge: 'chat',
    needsAudio: false,
  },
  'echo-rush': {
    title: 'games.echoRush.title',
    fallbackTitle: 'Echo Rush',
    icon: 'fa-wave-square',
    prompt: 'games.echoRush.prompt',
    fallbackPrompt: 'Listen, then pick the phrase',
    completeTitle: 'games.echoRush.completeTitle',
    fallbackCompleteTitle: 'Echo Rush complete',
    completeBody: 'games.echoRush.completeBody',
    fallbackCompleteBody: 'You replayed {n} voice phrases.',
    bridge: 'voice',
    needsAudio: true,
    play: 'games.echoRush.play',
    fallbackPlay: 'Play audio',
    playing: 'games.echoRush.playing',
    fallbackPlaying: 'Playing...',
  },
  'grammar-fix': {
    title: 'games.grammarFix.title',
    fallbackTitle: 'Grammar Fix',
    icon: 'fa-screwdriver-wrench',
    prompt: 'games.grammarFix.prompt',
    fallbackPrompt: 'Choose the corrected sentence.',
    completeTitle: 'games.grammarFix.completeTitle',
    fallbackCompleteTitle: 'Grammar fixed',
    completeBody: 'games.grammarFix.completeBody',
    fallbackCompleteBody: 'You repaired {n} sentence patterns.',
    drillMode: 'grammar_fix',
    needsAudio: false,
  },
  'cloze-rush': {
    title: 'games.clozeRush.title',
    fallbackTitle: 'Cloze Rush',
    icon: 'fa-keyboard',
    prompt: 'games.clozeRush.prompt',
    fallbackPrompt: 'Pick the word that completes the sentence.',
    completeTitle: 'games.clozeRush.completeTitle',
    fallbackCompleteTitle: 'Cloze rush complete',
    completeBody: 'games.clozeRush.completeBody',
    fallbackCompleteBody: 'You filled {n} context gaps.',
    drillMode: 'cloze_rush',
    needsAudio: false,
  },
  'roleplay-replies': {
    title: 'games.roleplayReplies.title',
    fallbackTitle: 'Roleplay Replies',
    icon: 'fa-user-group',
    prompt: 'games.roleplayReplies.prompt',
    fallbackPrompt: 'Choose the most natural reply.',
    completeTitle: 'games.roleplayReplies.completeTitle',
    fallbackCompleteTitle: 'Roleplay replies complete',
    completeBody: 'games.roleplayReplies.completeBody',
    fallbackCompleteBody: 'You answered {n} real-life prompts.',
    drillMode: 'roleplay_replies',
    needsAudio: false,
  },
  'sound-check': {
    title: 'games.soundCheck.title',
    fallbackTitle: 'Sound Check',
    icon: 'fa-ear-listen',
    prompt: 'games.soundCheck.prompt',
    fallbackPrompt: 'Listen and catch the exact phrase.',
    completeTitle: 'games.soundCheck.completeTitle',
    fallbackCompleteTitle: 'Sound check complete',
    completeBody: 'games.soundCheck.completeBody',
    fallbackCompleteBody: 'You identified {n} heard phrases.',
    drillMode: 'sound_check',
    needsAudio: true,
    play: 'games.soundCheck.play',
    fallbackPlay: 'Play phrase',
    playing: 'games.soundCheck.playing',
    fallbackPlaying: 'Playing...',
  },
  'dictation-dash': {
    title: 'games.dictationDash.title',
    fallbackTitle: 'Dictation Dash',
    icon: 'fa-pen-to-square',
    prompt: 'games.dictationDash.prompt',
    fallbackPrompt: 'Listen, then type the exact phrase.',
    completeTitle: 'games.dictationDash.completeTitle',
    fallbackCompleteTitle: 'Dictation dash complete',
    completeBody: 'games.dictationDash.completeBody',
    fallbackCompleteBody: 'You typed {n} phrases from listening.',
    needsAudio: true,
    typed: true,
    play: 'games.dictationDash.play',
    fallbackPlay: 'Play phrase',
    playing: 'games.dictationDash.playing',
    fallbackPlaying: 'Playing...',
  },
  'beat-builder': {
    title: 'games.beatBuilder.title',
    fallbackTitle: 'Beat Builder',
    icon: 'fa-music',
    prompt: 'games.beatBuilder.prompt',
    fallbackPrompt: 'Listen to the beat, then choose the phrase.',
    completeTitle: 'games.beatBuilder.completeTitle',
    fallbackCompleteTitle: 'Beat built',
    completeBody: 'games.beatBuilder.completeBody',
    fallbackCompleteBody: 'You remembered {n} music-backed phrases.',
    drillMode: 'beat_builder',
    needsAudio: true,
    needsMusic: true,
    play: 'games.beatBuilder.play',
    fallbackPlay: 'Play beat',
    playing: 'games.beatBuilder.playing',
    fallbackPlaying: 'Playing beat...',
  },
};

let state = null;
let _abort = null;
let _loadSeq = 0;

function validModeId(id) {
  return GAME_MODES.some((mode) => mode.id === id) ? id : null;
}

function gamesCourseContext(input = {}, prefs = null) {
  return mergeCourseContextV3(
    { source: 'games' },
    input,
    prefs ? {
      targetLanguage: prefs.language,
      nativeLanguage: prefs.nativeLanguage,
      level: prefs.level,
    } : {},
  );
}

function courseContextRequestFields(context = state?.courseContext) {
  const normalized = parseCourseContextV3(context);
  return {
    ...normalized,
    courseSource: normalized.source || '',
    courseContext: normalized,
  };
}

function curriculumFromCourseContext(context = {}, legacy = {}) {
  const normalized = parseCourseContextV3(context);
  if (!normalized.topicId) return null;
  return {
    topicId: normalized.topicId,
    lessonId: normalized.lessonId || null,
    chapterId: normalized.chapterId || null,
    contentId: normalized.contentId || null,
    contentVersion: normalized.contentVersion || null,
    canDoId: normalized.canDoId || null,
    courseRunId: normalized.courseRunId || null,
    source: normalized.source || 'games',
    questStep: normalized.questStep || null,
    dialect: normalized.dialect || null,
    script: normalized.script || null,
    topicTitle: legacy.topicTitle || legacy.topic || normalized.topicId,
  };
}

function freshState(params = {}) {
  const initialMode = validModeId(params.mode) || DEFAULT_GAME_MODE;
  const courseContext = gamesCourseContext(params);
  const source = ['chat', 'voice'].includes(courseContext.source) ? courseContext.source : 'games';
  const curriculum = curriculumFromCourseContext(courseContext, params);
  return {
    language: courseContext.targetLanguage || 'en',
    nativeLanguage: courseContext.nativeLanguage || 'es',
    level: normalizeLevel(courseContext.level, DEFAULT_LEVEL),
    deck: [],
    source: 'starter',
    bridgeSource: source,
    arcade: null,
    leaderboard: [],
    publicProfile: null,
    rank: null,
    savedCount: 0,
    mode: initialMode,
    timer: null,
    roundId: 0,
    completedRoundId: 0,
    roundStartedAt: 0,
    runId: '',
    attemptId: null,
    attemptPromise: null,
    challenge: null,
    starting: false,
    savingCompletion: false,
    imageQuest: null,
    memory: null,
    soundPop: null,
    sprint: null,
    sentence: null,
    generated: {},
    curriculum,
    courseContext,
    pendingCompletion: null,
    audioHandle: null,
    recommendations: [],
    pendingAnswerRequests: new Map(),
  };
}

function tr(key, fallback, vars = {}) {
  const raw = t(key, vars) || fallback || key;
  return String(raw).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function newRunId(mode = 'game') {
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${mode}-${id}`.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 120);
}

function pendingGameAnswerRequestId(session, key) {
  if (!session?.pendingAnswerRequests) return globalThis.crypto?.randomUUID?.() || newRunId('answer');
  const existing = session.pendingAnswerRequests.get(key);
  if (existing) return existing;
  const created = globalThis.crypto?.randomUUID?.() || newRunId('answer');
  session.pendingAnswerRequests.set(key, created);
  return created;
}

function roundDurationMs() {
  return Math.max(0, Date.now() - (state?.roundStartedAt || Date.now()));
}

async function beginGameAttempt() {
  if (!state?.runId || !state?.mode) return null;
  const session = state;
  const runId = session.runId;
  try {
    const result = await api('/api/games?action=start_run', {
      method: 'POST',
      body: {
        ...courseContextRequestFields(session.courseContext),
        runId,
        mode: session.mode,
        language: session.language,
        curriculum: session.curriculum,
        contentHints: {
          savedCount: session.savedCount || 0,
          preferredSource: session.bridgeSource || 'games',
        },
      },
    });
    if (state === session && state.runId === runId) state.attemptId = result?.attemptId || null;
    return result || null;
  } catch {
    return null;
  }
}

function accuracyPercent(correct, total) {
  const denom = Math.max(1, Number(total) || 0);
  return Math.max(0, Math.min(100, Math.round((Math.max(0, Number(correct) || 0) / denom) * 100)));
}

function arcadeFallbackSummary() {
  return {
    runs: 0,
    totalScore: 0,
    arcadeLevel: 1,
    bestScores: {},
    modeRuns: {},
    missionsCompleted: 0,
    perfectRuns: 0,
    daily: {
      runs: 0,
      score: 0,
      comboMax: 0,
      completedMissionIds: [],
    },
  };
}

function arcadeSummary() {
  return state?.arcade?.summary || arcadeFallbackSummary();
}

function recommendedModeId() {
  const ranked = Array.isArray(state?.recommendations) ? state.recommendations : [];
  const recommended = ranked.find((item) => item.surface === 'games' && validModeId(item.targetId));
  if (recommended) return recommended.targetId;
  if (state?.bridgeSource === 'chat') return 'chat-quest';
  if (state?.bridgeSource === 'voice') return 'echo-rush';
  const runs = arcadeSummary().modeRuns || {};
  const currentIds = GAME_MODES.map((mode) => mode.id);
  return currentIds.find((id) => !runs[id]) || currentIds
    .slice()
    .sort((a, b) => (runs[a] || 0) - (runs[b] || 0))[0] || DEFAULT_GAME_MODE;
}

function sourceForMode(mode) {
  if (mode === 'chat-quest') return 'chat';
  if (mode === 'echo-rush') return 'voice';
  return 'games';
}

function generatedTemplate(type = 'context') {
  return GENERATED_MODE_TEMPLATES[type] || GENERATED_MODE_TEMPLATES.context;
}

function shortNumber(value) {
  const n = Math.max(0, Math.round(Number(value) || 0));
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

function normalizeText(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Stable IDs only. Never use this hash to choose learning content or visuals.
function hashString(s) {
  let h = 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function isDictationCorrect(response = '', answer = '') {
  const expected = normalizeText(answer);
  return Boolean(expected) && normalizeText(response) === expected;
}

function semanticVisualKey(entry = {}) {
  const candidates = [entry.visualKey, entry.icon, entry.word, entry.lemma, entry.nativeTranslation]
    .map((value) => normalizeText(value))
    .filter(Boolean);
  for (const candidate of candidates) {
    if (candidate !== 'fallback' && GAME_VISUAL_MANIFEST[candidate]) return candidate;
    if (GAME_VISUAL_ALIASES[candidate] && GAME_VISUAL_ALIASES[candidate] !== 'fallback') return GAME_VISUAL_ALIASES[candidate];
  }
  return '';
}

function visualFor(entry = {}) {
  const visualKey = semanticVisualKey(entry);
  const picked = visualKey ? GAME_VISUAL_MANIFEST[visualKey] : null;
  const explicitEmoji = String(entry.emoji || entry.visualEmoji || '').trim();
  const emoji = picked?.emoji || (/\p{Extended_Pictographic}/u.test(explicitEmoji) ? explicitEmoji : '');
  if (!picked && !emoji) return null;
  return {
    key: visualKey || 'emoji',
    emoji,
    image: picked?.image || '',
    label: String(picked?.label || entry.word || entry.lemma || 'visual clue'),
  };
}

function visualHTML(visual = null, className = 'games-visual-token') {
  if (!visual?.emoji && !visual?.image) return '';
  const image = String(visual.image || '').trim();
  return `
    <span class="${className}${image ? '' : ' is-emoji-only'}">
      ${image ? `<img src="${escapeHtml(image)}" alt="" aria-hidden="true" loading="lazy" decoding="async">` : ''}
      ${visual.emoji ? `<span class="${className}-emoji" aria-hidden="true">${escapeHtml(visual.emoji)}</span>` : ''}
    </span>`;
}

function learningProfileForMode(mode = DEFAULT_GAME_MODE) {
  return GAME_LEARNING_PROFILES[mode] || GAME_LEARNING_PROFILES[DEFAULT_GAME_MODE];
}

function itemFeedbackHTML(item = {}, visual = null, tone = 'correct', message = '') {
  const clue = visual || item.visual || visualFor(item);
  const hasVisual = Boolean(clue?.emoji || clue?.image);
  const sentence = String(item.sentence || item.exampleSentence || '').trim();
  return `
    <aside class="game-learning-feedback ${hasVisual ? '' : 'is-text-only'} ${tone === 'wrong' ? 'is-wrong' : 'is-correct'}" aria-live="polite">
      ${hasVisual ? visualHTML(clue, 'game-feedback-visual') : ''}
      <div class="game-learning-feedback-copy">
        <span>${escapeHtml(message || (tone === 'wrong' ? tr('games.feedback.tryAgain', 'Study the clue, then keep going.') : tr('games.feedback.correct', 'Good match.')))}</span>
        <strong>${escapeHtml(item.word || item.lemma || '')}</strong>
        ${item.nativeTranslation ? `<small>${escapeHtml(tr('games.feedback.meaning', 'Meaning'))}: ${escapeHtml(item.nativeTranslation)}</small>` : ''}
        ${sentence ? `<small>${escapeHtml(tr('games.feedback.example', 'Example'))}: ${escapeHtml(sentence)}</small>` : ''}
        <button type="button" class="btn btn-ghost-light ui-ripple" data-game-act="play-feedback-audio">
          <i class="fa-solid fa-volume-high" aria-hidden="true"></i>
          <span>${escapeHtml(tr('games.feedback.hear', 'Hear it'))}</span>
        </button>
      </div>
    </aside>`;
}

function visualFeedbackHTML(q = {}, type = 'image-quest') {
  if (!q?.answered) return '';
  const correct = q.correct === true;
  const item = q.item || {};
  const message = correct
    ? tr('games.feedback.correct', 'Good match.')
    : tr('games.feedback.wrong', 'Correct answer: {answer}', { answer: q.answer || item.word || '' });
  return `${itemFeedbackHTML(item, q.visual, correct ? 'correct' : 'wrong', message)}
    <button type="button" class="btn btn-primary game-feedback-next ui-ripple" data-game-act="next-visual" data-visual-type="${escapeHtml(type)}">
      <span>${escapeHtml(t('practice.mixed.next') || 'Next step')}</span><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
    </button>`;
}

function memoryFeedbackHTML(game = {}) {
  const feedback = game.feedback;
  if (!feedback?.item) return '';
  const message = feedback.kind === 'match'
    ? tr('games.feedback.match', 'Pair locked into memory.')
    : tr('games.feedback.tryPair', 'Not a pair yet. Compare the word and visual clue.');
  return itemFeedbackHTML(feedback.item, feedback.visual, feedback.kind === 'miss' ? 'wrong' : 'correct', message);
}

function canAnswerVisualOption(type, q = {}, game = {}) {
  if (game.locked) return false;
  if (type === 'sound-pop') return q.played === true;
  return true;
}

export function shuffle(list, rand = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function getFallbackPack(language = 'en') {
  const safeLanguage = starterLanguage(language);
  const rows = starterRows(safeLanguage);
  return rows.map(([word, nativeTranslation, icon, sentence], index) => {
    const entry = {
      id: `starter-${safeLanguage}-${index}`,
      key: null,
      source: 'starter',
      language: safeLanguage,
      word,
      lemma: word,
      nativeTranslation,
      icon,
      visualKey: icon,
      sentence,
    };
    entry.visual = visualFor(entry);
    return entry;
  });
}

function updateRecommendations() {
  if (!state) return;
  state.recommendations = buildActivityRecommendations({
    surface: 'games',
    gameSummary: arcadeSummary(),
    savedVocabCount: state.savedCount || 0,
    totalVocab: state.savedCount || 0,
    bridgeSource: state.bridgeSource,
    language: state.language,
    level: state.level,
    audioBoost: true,
  }, { surface: 'games', limit: GAME_MODES.length });
}

async function loadServerRecommendations() {
  const session = state;
  if (!session) return false;
  try {
    const query = new URLSearchParams(courseContextParamsV3(session.courseContext, {
      language: session.language,
      recommendationLimit: '40',
    }));
    const response = await api(`/api/next-action?${query.toString()}`, {
      method: 'GET',
      timeoutMs: 12000,
      signal: _abort?.signal,
    });
    if (state !== session) return false;
    const ranked = validServerGameRecommendations(response?.recommendations);
    if (ranked.length) {
      state.recommendations = ranked;
      return true;
    }
  } catch {}
  return false;
}

function validServerGameRecommendations(recommendations = []) {
  return (Array.isArray(recommendations) ? recommendations : [])
    .filter((item) => item?.surface === 'games' && validModeId(item.targetId));
}

export function normalizeVocabItems(items = [], language = 'en') {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(items) ? items : []) {
    const word = String(item?.word || item?.lemma || '').trim();
    if (!word || word.length > 48) continue;
    const nativeTranslation = String(
      item?.nativeTranslation || item?.translation || item?.gloss || item?.lemma || word
    ).trim();
    const id = String(item?.key || `${language}-${word}`);
    const dedupe = normalizeText(word);
    if (!dedupe || seen.has(dedupe)) continue;
    seen.add(dedupe);
    const entry = {
      id,
      key: item?.key || null,
      source: 'vocab',
      language: item?.language || language,
      word,
      lemma: item?.lemma || word,
      nativeTranslation: nativeTranslation || word,
      icon: String(item?.icon || '').trim(),
      visualKey: String(item?.visualKey || item?.visual_key || '').trim(),
      emoji: String(item?.emoji || item?.visualEmoji || '').trim(),
      sentence: String(item?.exampleSentence || item?.sentence || '').trim(),
    };
    entry.visualKey = semanticVisualKey(entry);
    entry.visual = visualFor(entry);
    out.push(entry);
  }
  return out.slice(0, 40);
}

export function buildGameDeck(items = [], language = 'en') {
  const saved = normalizeVocabItems(items, language);
  const fallback = getFallbackPack(language);
  if (!saved.length) return { deck: fallback, savedCount: 0, source: 'starter' };
  const seen = new Set(saved.map((entry) => normalizeText(entry.word)));
  const merged = [...saved];
  for (const entry of fallback) {
    const key = normalizeText(entry.word);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(entry);
    }
  }
  return { deck: merged.slice(0, 48), savedCount: saved.length, source: 'mixed' };
}

function itemSentence(entry) {
  const explicit = String(entry?.sentence || '').trim();
  if (tokenizeSentence(explicit, entry?.language).length >= 2) return explicit;
  return String(entry?.word || '').trim();
}

export function tokenizeSentence(sentence, language = '') {
  const raw = String(sentence || '').trim();
  if (!raw) return [];
  if (/\s/.test(raw)) return raw.split(/\s+/).filter(Boolean);
  try {
    const segments = [...new Intl.Segmenter(language || undefined, { granularity: 'word' }).segment(raw)]
      .filter((part) => part.isWordLike)
      .map((part) => part.segment.trim())
      .filter(Boolean);
    if (segments.length > 1) return segments;
  } catch {}
  // A whole phrase is safer than pretending every character is a word.
  return [raw];
}

function visualReadyDeck(deck = []) {
  const source = Array.isArray(deck) ? deck : [];
  const language = source.find((entry) => entry?.language)?.language || 'en';
  const seen = new Set();
  const candidates = source.length ? source : getFallbackPack(language);
  return candidates.reduce((out, entry) => {
    const key = normalizeText(entry?.word || entry?.lemma);
    if (!key || seen.has(key)) return out;
    const visual = entry?.visual?.emoji || entry?.visual?.image ? entry.visual : visualFor(entry);
    if (!visual) return out;
    seen.add(key);
    out.push({ ...entry, visual });
    return out;
  }, []);
}

export function createMemoryRound(deck, rand = Math.random, pairCount = MEMORY_PAIR_COUNT) {
  const safeDeck = visualReadyDeck(deck);
  const pairs = shuffle(safeDeck, rand).slice(0, Math.min(pairCount, safeDeck.length));
  const cards = pairs.flatMap((item, index) => {
    const pairId = `${item.id || item.word}-${index}`;
    const visual = item.visual || visualFor(item);
    return [
      { id: `${pairId}-word`, pairId, kind: 'word', label: item.word, item, flipped: false, matched: false },
      { id: `${pairId}-visual`, pairId, kind: 'visual', label: visual.emoji, visual, item, flipped: false, matched: false },
    ];
  });
  return {
    cards: shuffle(cards, rand),
    attempts: 0,
    matches: 0,
    score: 0,
    streak: 0,
    maxStreak: 0,
    busy: false,
    feedback: null,
    feedbackShown: false,
    firstTryCorrect: true,
  };
}

function createVisualChoiceRound(deck = [], mode = 'image-quest', rand = Math.random, count = IMAGE_QUEST_ROUNDS) {
  const safeDeck = visualReadyDeck(deck);
  const picked = shuffle(safeDeck, rand).slice(0, Math.min(count, safeDeck.length));
  return {
    items: picked.map((item, index) => {
      const answer = String(item.word || item.lemma || '').trim();
      const distractors = shuffle(safeDeck.filter((entry) => (
        normalizeText(entry.word || entry.lemma) !== normalizeText(answer)
      )), rand).slice(0, 3);
      const optionItems = [item, ...distractors];
      const options = shuffle(optionItems.map((entry) => String(entry.word || entry.lemma || '').trim()).filter(Boolean), rand).slice(0, 4);
      return {
        id: `${mode}-${item.id || answer}-${index}`,
        item,
        visual: item.visual,
        prompt: String(item.nativeTranslation || item.sentence || answer).trim(),
        answer,
        options,
        optionVisuals: Object.fromEntries(optionItems.map((entry) => [
          String(entry.word || entry.lemma || '').trim(),
          entry.visual,
        ])),
        audioText: String(item.sentence || answer).trim(),
        answered: null,
        correct: null,
        played: false,
      };
    }),
    index: 0,
    score: 0,
    streak: 0,
    maxStreak: 0,
    correct: 0,
    locked: false,
    playing: false,
    playCount: 0,
    listenedBeforeAnswer: false,
    feedbackShown: false,
    firstTryCorrect: true,
    source: 'starter',
  };
}

export function createImageQuestRound(deck = [], rand = Math.random, count = IMAGE_QUEST_ROUNDS) {
  return createVisualChoiceRound(deck, 'image-quest', rand, count);
}

export function createSoundPopRound(deck = [], rand = Math.random, count = SOUND_POP_ROUNDS) {
  return createVisualChoiceRound(deck, 'sound-pop', rand, count);
}

export function createSprintQuestions(deck, rand = Math.random, count = SPRINT_QUESTION_COUNT) {
  const source = shuffle(deck, rand);
  const questions = [];
  for (let i = 0; i < count; i++) {
    const item = source[i % source.length];
    const distractors = shuffle(deck.filter((entry) => entry.id !== item.id), rand)
      .slice(0, 3)
      .map((entry) => entry.word);
    questions.push({
      id: `${item.id || item.word}-${i}`,
      item,
      options: shuffle([item.word, ...distractors], rand),
      answered: null,
      correct: null,
    });
  }
  return questions;
}

export function scoreSprintAnswer(isCorrect, streak = 0) {
  if (!isCorrect) return { delta: 0, streak: 0 };
  const nextStreak = streak + 1;
  return { delta: 10 + Math.min(10, nextStreak * 2), streak: nextStreak };
}

export function createSentencePrompts(deck, rand = Math.random, count = SENTENCE_ROUNDS, language = '') {
  const source = Array.isArray(deck) ? deck : [];
  const deckLanguage = source.find((entry) => entry?.language)?.language || language || 'en';
  const seen = new Set();
  const promptSource = source.length ? source : getFallbackPack(deckLanguage);
  const candidates = promptSource
    .map((item) => {
      const answerText = itemSentence(item);
      return { item, answerText, tokens: tokenizeSentence(answerText, item?.language || deckLanguage) };
    })
    .filter((row) => {
      const key = normalizeText(row.answerText);
      if (!key || seen.has(key) || row.tokens.length < 2 || row.tokens.length > 10) return false;
      seen.add(key);
      return true;
    });
  const picked = shuffle(candidates, rand).slice(0, count);
  return picked.map((row, index) => ({
    id: `${row.item.id || row.item.word}-${index}`,
    item: row.item,
    answerText: row.answerText,
    answer: row.tokens,
    bank: shuffle(row.tokens.map((token, i) => ({ id: `${index}-${i}`, token })), rand),
    built: [],
    checked: false,
    correct: null,
  }));
}

function joinSentenceTokens(tokens = [], original = '') {
  return tokens.join(/\s/.test(String(original || '')) ? ' ' : '');
}

export function isSentenceCorrect(prompt) {
  return normalizeText(joinSentenceTokens(prompt?.built?.map((token) => token.token), prompt?.answerText))
    === normalizeText(prompt?.answerText || joinSentenceTokens(prompt?.answer || []));
}

export function createLocalDrillItems(deck, mode = 'context', rand = Math.random, count = GENERATED_ROUNDS) {
  const safeDeck = Array.isArray(deck) && deck.length ? deck : getFallbackPack('en');
  return shuffle(safeDeck, rand).slice(0, Math.min(count, safeDeck.length)).map((item, index) => {
    const answer = String(item.word || item.lemma || '').trim();
    const distractors = shuffle(
      safeDeck.filter((entry) => normalizeText(entry.word) !== normalizeText(answer)),
      rand,
    ).slice(0, 3).map((entry) => entry.word);
    const options = shuffle([answer, ...distractors].filter(Boolean), rand).slice(0, 4);
    return {
      id: `local-${mode}-${item.id || answer}-${index}`,
      item,
      prompt: mode === 'listening'
        ? String(item.nativeTranslation || item.sentence || answer)
        : String(item.sentence || item.nativeTranslation || answer),
      answer,
      options: options.length >= 2 ? options : [answer, item.nativeTranslation || answer].filter(Boolean),
      sentence: String(item.sentence || answer),
      nativeTranslation: String(item.nativeTranslation || ''),
      explanation: String(item.sentence || item.nativeTranslation || ''),
      audioText: String(item.sentence || answer),
      answered: null,
      correct: null,
      source: 'starter',
    };
  });
}

export function normalizeDrillItems(items = [], deck = [], mode = 'context', count = GENERATED_ROUNDS) {
  const out = [];
  for (const [index, item] of (Array.isArray(items) ? items : []).entries()) {
    const answer = String(item?.answer || '').trim();
    const options = (Array.isArray(item?.options) ? item.options : [])
      .map((option) => String(option || '').trim())
      .filter(Boolean);
    if (answer && !options.includes(answer)) options.unshift(answer);
    const uniqueOptions = [...new Set(options)].slice(0, 4);
    if (!answer || uniqueOptions.length < 2) continue;
    out.push({
      id: String(item?.id || `drill-${mode}-${index}`),
      item: null,
      prompt: String(item?.prompt || item?.nativeTranslation || answer).trim(),
      answer,
      options: uniqueOptions,
      sentence: String(item?.sentence || item?.audioText || answer).trim(),
      nativeTranslation: String(item?.nativeTranslation || '').trim(),
      explanation: String(item?.explanation || '').trim(),
      audioText: String(item?.audioText || item?.sentence || answer).trim(),
      answered: null,
      correct: null,
      source: 'ai',
    });
  }
  const fallback = createLocalDrillItems(deck, mode, Math.random, count);
  return [...out, ...fallback].slice(0, count);
}

export function normalizeServerChallengeItems(items = [], mode = 'context', count = GENERATED_ROUNDS) {
  return (Array.isArray(items) ? items : [])
    .map((item, index) => {
      const responseType = String(item?.responseType || 'choice');
      const typed = responseType === 'typed_recall';
      const options = [...new Set((Array.isArray(item?.options) ? item.options : [])
        .map((option) => String(option || '').trim())
        .filter(Boolean))].slice(0, 4);
      if (!typed && options.length < 2) return null;
      const id = String(item?.id || `server-${mode}-${index}`);
      const sourceItem = {
        id,
        nativeTranslation: String(item?.nativeTranslation || '').trim(),
        source: String(item?.source || 'server'),
      };
      return {
        id,
        item: sourceItem,
        responseType,
        prompt: String(item?.prompt || item?.nativeTranslation || '').trim(),
        answer: '',
        options: options.slice(0, 4),
        nativeTranslation: sourceItem.nativeTranslation,
        explanation: '',
        audioText: '',
        answered: null,
        correct: null,
        played: false,
        source: String(item?.source || 'server'),
        requiresAudio: item?.requiresAudio === true,
      };
    })
    .filter(Boolean)
    .slice(0, count);
}

function stripPracticeText(value = '') {
  return String(value || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_`>~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function recentPhrases(storeState = {}, preferredSource = 'chat') {
  const messages = Array.isArray(storeState.messages) ? storeState.messages : [];
  const picked = [];
  const seen = new Set();
  for (const msg of messages.slice(-24).reverse()) {
    if (preferredSource && msg.source && msg.source !== preferredSource) continue;
    const text = stripPracticeText(msg.content);
    if (!text) continue;
    const parts = text
      .split(/[\n.!?。！？]+/)
      .map((part) => part.trim())
      .filter((part) => part.length >= 3 && part.length <= 90);
    for (const phrase of parts.length ? parts : [text.slice(0, 90)]) {
      const key = normalizeText(phrase);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      picked.push(phrase);
      if (picked.length >= GENERATED_ROUNDS) return picked;
    }
  }
  return picked;
}

function createBridgeItems(storeState = {}, deck = [], mode = 'chat-quest', rand = Math.random, count = GENERATED_ROUNDS) {
  const preferredSource = mode === 'echo-rush' ? 'voice' : 'chat';
  const phrases = recentPhrases(storeState, preferredSource);
  const fallbackPhrases = recentPhrases(storeState, '');
  const phrasePool = phrases.length ? phrases : fallbackPhrases;
  const safeDeck = Array.isArray(deck) && deck.length ? deck : getFallbackPack('en');
  if (!phrasePool.length) return createLocalDrillItems(safeDeck, mode, rand, count);

  return phrasePool.slice(0, count).map((phrase, index) => {
    const item = safeDeck[index % safeDeck.length] || {};
    const distractors = shuffle([
      ...phrasePool.filter((entry) => normalizeText(entry) !== normalizeText(phrase)),
      ...safeDeck.map((entry) => entry.sentence || entry.word).filter(Boolean),
    ], rand)
      .filter((entry, i, arr) => normalizeText(entry) && arr.findIndex((x) => normalizeText(x) === normalizeText(entry)) === i)
      .slice(0, 3);
    while (distractors.length < 3) {
      const fallback = safeDeck[(index + distractors.length + 1) % safeDeck.length]?.word;
      if (!fallback || normalizeText(fallback) === normalizeText(phrase)) break;
      distractors.push(fallback);
    }
    const options = shuffle([phrase, ...distractors].filter(Boolean), rand).slice(0, 4);
    return {
      id: `${mode}-${index}-${hashString(phrase)}`,
      item,
      prompt: mode === 'echo-rush'
        ? tr('games.bridge.echoPrompt', 'Listen and pick the line you practiced.')
        : tr('games.bridge.chatPrompt', 'Pick the line from your recent chat.'),
      answer: phrase,
      options: options.length >= 2 ? options : [phrase, item.word || item.nativeTranslation || phrase],
      sentence: phrase,
      nativeTranslation: item.nativeTranslation || item.word || '',
      explanation: mode === 'echo-rush' ? tr('games.bridge.echoExplain', 'Echo the phrase after listening.') : tr('games.bridge.chatExplain', 'Recent chat phrase.'),
      audioText: phrase,
      answered: null,
      correct: null,
      source: preferredSource,
    };
  });
}

export function createChatQuestItems(storeState = {}, deck = [], rand = Math.random, count = GENERATED_ROUNDS) {
  return createBridgeItems(storeState, deck, 'chat-quest', rand, count);
}

export function createEchoRushItems(storeState = {}, deck = [], rand = Math.random, count = GENERATED_ROUNDS) {
  return createBridgeItems(storeState, deck, 'echo-rush', rand, count);
}

export function scoreGeneratedAnswer(isCorrect, streak = 0) {
  if (!isCorrect) return { delta: 4, streak: 0 };
  const nextStreak = streak + 1;
  return { delta: 14 + Math.min(16, nextStreak * 3), streak: nextStreak };
}

export function gameSourceLabelKey(source = 'starter') {
  return source === 'starter' || source === 'mixed'
    ? 'games.sourceStarter'
    : 'games.sourceAi';
}

function gameSourceLabel(source = 'starter') {
  const key = gameSourceLabelKey(source);
  return tr(key, key === 'games.sourceStarter' ? 'Starter pack' : 'AI coach');
}

export function shouldAwardGameCompletion(currentState) {
  return Boolean(currentState && currentState.completedRoundId !== currentState.roundId);
}

function modeMeta(id) {
  return GAME_MODES.find((mode) => mode.id === id) || GAME_MODES[0];
}

function betaBadgeHTML(mode = '') {
  if (!BETA_GAME_MODES.includes(mode)) return '';
  return `<span class="games-beta-badge">${escapeHtml(tr('games.beta', 'Beta'))}</span>`;
}

function clearTimer() {
  if (state?.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
}

function shellHTML() {
  return `
    <div class="games-shell games-arcade-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-7xl tw:min-w-0">
      <header class="games-hero games-arcade-hero ui-page-header">
        <div class="games-hero-copy">
          <span class="games-eyebrow"><i class="fa-solid fa-gamepad" aria-hidden="true"></i> ${tr('games.eyebrow', 'Games')}</span>
          <h1>${tr('games.arcadeTitle', 'HablaYa Arcade')}</h1>
          <p class="muted">${tr('games.subtitle', 'Fast practice rounds powered by your saved words.')}</p>
        </div>
        <div class="games-status games-arcade-status" data-slot="status" aria-live="polite">
          ${skeletonHTML({ kind: 'line', width: '140px' })}
        </div>
      </header>
      <section class="games-recommendation" data-slot="recommended"></section>
      <div class="games-play-layout">
        <section class="ui-card ui-section-card games-stage glass" data-slot="stage">
          ${skeletonHTML({ kind: 'block', height: '320px' })}
        </section>
        <details class="games-progress-more ui-section-card" open>
          <summary>${escapeHtml(`${t('games.dailyMissions') || 'Missions'} · ${t('games.leaderboard') || 'Leaderboard'}`)}</summary>
          <section class="games-arcade-grid" aria-label="${escapeHtml(tr('games.arcadeTitle', 'HablaYa Arcade'))}">
            <article class="ui-card games-mission-panel glass" data-slot="missions">
              ${skeletonHTML({ kind: 'block', height: '160px' })}
            </article>
            <article class="ui-card games-leaderboard-panel glass" data-slot="leaderboard">
              ${skeletonHTML({ kind: 'block', height: '160px' })}
            </article>
          </section>
        </details>
      </div>
      <section class="games-browse-all ui-section-card" aria-labelledby="games-mode-picker-title">
        <header class="games-mode-browser-head">
          <h2 id="games-mode-picker-title">${escapeHtml(tr('games.modePicker', 'Choose a game mode'))}</h2>
        </header>
        <section class="games-mode-rail" data-slot="modes" aria-label="${escapeHtml(tr('games.modePicker', 'Choose a game mode'))}"></section>
      </section>
    </div>`;
}

function renderGamesFixture(root, { compact = globalThis.matchMedia?.('(max-width: 720px)').matches === true } = {}) {
  const built = buildGameDeck([], 'en');
  state = freshState({ mode: 'image-quest', targetLanguage: 'en', nativeLanguage: 'es', level: 'A2' });
  state.deck = built.deck;
  state.source = built.source;
  state.savedCount = built.savedCount;
  // Synthetic fixture state is opt-in so no fabricated engagement metrics are
  // reachable from the prod bundle: the layout-fixture harness sets
  // __hablaFixtureMode before calling renderFixture; prod never does.
  if (globalThis.__hablaFixtureMode === true) {
    state.rank = 8;
    state.arcade = {
      summary: {
        ...arcadeFallbackSummary(),
        runs: 6,
        totalScore: 1800,
        arcadeLevel: 4,
        bestScores: { 'image-quest': 320, memory: 180, 'sound-pop': 260, 'chat-quest': 240 },
        modeRuns: { 'image-quest': 2, memory: 1, 'sound-pop': 1 },
        missionsCompleted: 2,
      },
    missions: [
      { id: 'daily_play', emoji: '&#127918;', labelKey: 'games.missions.play.label', fallbackLabel: 'Play one arcade round', value: 1, target: 1, complete: true },
      { id: 'daily_score', emoji: '&#11088;', labelKey: 'games.missions.score.label', fallbackLabel: 'Score 100 points', value: 100, target: 100, complete: true },
      { id: 'daily_combo', emoji: '&#128293;', labelKey: 'games.missions.combo.label', fallbackLabel: 'Hit a 3x combo', value: 2, target: 3, complete: false },
    ],
    };
    state.leaderboard = [
      { rank: 1, handle: 'Sample Nova', avatarKey: 'nova', score: 3400 },
      { rank: 2, handle: 'Sample Bolt', avatarKey: 'bolt', score: 2900 },
      { rank: 3, handle: 'Sample Comet', avatarKey: 'comet', score: 2500 },
    ];
    state.recommendations = [{ surface: 'games', targetId: 'chat-quest', score: 90 }];
  } else {
    state.arcade = { summary: arcadeFallbackSummary(), missions: [] };
    state.leaderboard = [];
    state.publicProfile = null;
    state.rank = null;
  }

  root.innerHTML = shellHTML();
  if (compact) root.querySelector('.games-progress-more')?.removeAttribute('open');
  renderArcadePanels(root);
  renderModes(root);

  const round = createImageQuestRound(state.deck, () => 0.31, IMAGE_QUEST_ROUNDS);
  round.index = Math.min(2, Math.max(0, round.items.length - 1));
  round.score = 84;
  round.streak = 2;
  round.maxStreak = 2;
  round.locked = true;
  round.source = state.source;
  const question = round.items[round.index];
  if (question) {
    question.answered = question.answer;
    question.correct = true;
  }
  state.imageQuest = round;
  renderImageQuest(root);
  root.dataset.fixtureRenderer = 'games';
  return root;
}

function renderStatus(root) {
  const host = root.querySelector('[data-slot="status"]');
  if (!host) return;
  const source = state.source === 'starter'
    ? tr('games.sourceStarter', 'Starter pack')
    : tr('games.sourceMixed', 'Your vocabulary list + starter pack');
  const summary = arcadeSummary();
  host.innerHTML = `
    <span><i class="fa-solid fa-layer-group" aria-hidden="true"></i> ${escapeHtml(source)}</span>
    <span><i class="fa-solid fa-book-open" aria-hidden="true"></i> ${state.deck.length}</span>
    <span><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> ${tr('games.level', 'Lv.')} ${summary.arcadeLevel || 1}</span>
    <span><i class="fa-solid fa-trophy" aria-hidden="true"></i> ${shortNumber(summary.totalScore)}</span>
  `;
}

// Daily missions roll at the learner's local midnight — the same boundary
// the server now uses — so show exactly how long the current set lasts.
function missionResetCountdown() {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const ms = Math.max(0, midnight - now);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function renderMissions(root) {
  const host = root.querySelector('[data-slot="missions"]');
  if (!host) return;
  const missions = state.arcade?.missions || [
    { id: 'daily_play', emoji: '&#127918;', labelKey: 'games.missions.play.label', fallbackLabel: 'Play one arcade round', value: 0, target: 1, complete: false },
    { id: 'daily_score', emoji: '&#11088;', labelKey: 'games.missions.score.label', fallbackLabel: 'Score 100 points', value: 0, target: 100, complete: false },
    { id: 'daily_combo', emoji: '&#128293;', labelKey: 'games.missions.combo.label', fallbackLabel: 'Hit a 3x combo', value: 0, target: 3, complete: false },
  ];
  host.innerHTML = `
    <header class="games-panel-head">
      <span><i class="fa-solid fa-bullseye" aria-hidden="true"></i> ${tr('games.dailyMissions', 'Daily missions')}</span>
      <small class="games-mission-reset">${tr('games.missions.resetsIn', 'Resets in')} ${missionResetCountdown()}</small>
      <strong>${missions.filter((m) => m.complete).length}/${missions.length}</strong>
    </header>
    <div class="games-mission-list">
      ${missions.map((mission) => {
        const value = Math.max(0, Math.round(mission.value || 0));
        const target = Math.max(1, Math.round(mission.target || 1));
        const pct = Math.min(1, value / target);
        const label = tr(mission.labelKey, mission.fallbackLabel || mission.id);
        return `
          <div class="games-mission ${mission.complete ? 'is-complete' : ''}">
            <span class="games-mission-emoji" aria-hidden="true">${mission.emoji || '&#127918;'}</span>
            <span class="games-mission-copy">
              <strong>${escapeHtml(label)}</strong>
              <small>${value}/${target}</small>
            </span>
            <span class="games-mission-meter" aria-hidden="true"><span style="transform:scaleX(${pct.toFixed(3)})"></span></span>
          </div>`;
      }).join('')}
    </div>`;
}

function renderLeaderboard(root) {
  const host = root.querySelector('[data-slot="leaderboard"]');
  if (!host) return;
  const rows = state.leaderboard || [];
  const optedIn = state.publicProfile?.publicRankingsEnabled === true;
  host.innerHTML = `
    <header class="games-panel-head">
      <span><i class="fa-solid fa-ranking-star" aria-hidden="true"></i> ${tr('games.leaderboard', 'Weekly leaderboard')}</span>
      <strong>${optedIn ? (state.rank ? `#${state.rank}` : tr('games.publicRankings', 'Public')) : escapeHtml(t('games.rankPrivate') || 'Private')}</strong>
    </header>
    ${!optedIn ? `<div class="games-ranking-consent">
      <i class="fa-solid fa-user-shield" aria-hidden="true"></i>
      <p><strong>${escapeHtml(t('games.rankPrivateTitle') || 'Your score is private')}</strong><span>${escapeHtml(t('games.rankPrivateBody') || 'Join the pseudonymous weekly board only if you want other learners to see your arcade handle and score.')}</span></p>
      <button type="button" class="btn btn-ghost-light ui-ripple" data-game-act="enable-rankings">${escapeHtml(t('games.rankJoin') || 'Join leaderboard')}</button>
    </div>` : `<div class="games-ranking-consent is-enabled">
      <span>${escapeHtml(t('games.rankPublicNote') || 'Your pseudonymous handle and best score are public on this board.')}</span>
      <button type="button" class="btn btn-ghost-light ui-ripple" data-game-act="disable-rankings">${escapeHtml(t('games.rankLeave') || 'Make private')}</button>
    </div>`}
    <div class="games-rank-list" ${optedIn ? '' : `aria-label="${escapeHtml(tr('games.rankBoardAria', 'Public leaderboard'))}"`}>
      ${rows.length ? rows.slice(0, 5).map((row) => `
        <div class="games-rank-row">
          <span class="games-rank-pos">#${row.rank}</span>
          <span class="games-rank-avatar" data-avatar="${escapeHtml(row.avatarKey || 'nova')}" aria-hidden="true"></span>
          <span class="games-rank-name">${escapeHtml(row.handle || tr('games.playerFallback', 'Player'))}</span>
          <strong>${shortNumber(row.score)}</strong>
        </div>`).join('') : `
        <p class="games-rank-empty">${escapeHtml(tr('games.rankEmpty', 'Be the first learner on this board this week.'))}</p>`}
    </div>`;
}

async function updateRankingPreference(root, enabled) {
  const session = state;
  const action = root.querySelector(`[data-game-act="${enabled ? 'enable' : 'disable'}-rankings"]`);
  if (action) {
    action.disabled = true;
    action.setAttribute('aria-busy', 'true');
  }
  try {
    const response = await api('/api/games?action=public_profile', {
      method: 'POST',
      body: {
        handle: session?.publicProfile?.handle || '',
        avatarKey: session?.publicProfile?.avatarKey || '',
        publicRankingsEnabled: enabled === true,
      },
      signal: _abort?.signal,
    });
    if (state !== session) return;
    state.publicProfile = response.publicProfile;
    if (!enabled) state.rank = null;
    renderLeaderboard(root);
    // The consent toggle button is re-created by the rerender; put focus back
    // on its replacement so keyboard users keep their place.
    refocusAfterRender(root, [`[data-game-act="${enabled ? 'disable' : 'enable'}-rankings"]`]);
    showToast(enabled
      ? (t('games.rankJoined') || 'You joined the pseudonymous leaderboard.')
      : (t('games.rankLeft') || 'Your public ranking rows were removed.'), 'success');
  } catch {
    if (state !== session) return;
    renderLeaderboard(root);
    showToast(tr('games.scoreSaveFailed', 'Could not save that setting. Try again.'), 'error');
  }
}

function renderRecommendation(root) {
  const host = root.querySelector('[data-slot="recommended"]');
  if (!host) return;
  if (!state.recommendations?.length) updateRecommendations();
  const id = recommendedModeId();
  const mode = modeMeta(id);
  const recommendation = state?.recommendations?.find((item) => item.targetId === id);
  const best = arcadeSummary().bestScores?.[id] || 0;
  host.innerHTML = `
    <button type="button" class="games-next-card ui-ripple" data-game-mode="${mode.id}">
      <span class="games-next-badge"><span aria-hidden="true">&#9889;</span> ${tr('games.recommended', 'Recommended next')}</span>
      <span class="games-next-main">
        <i class="fa-solid ${mode.icon}" aria-hidden="true"></i>
        <span><strong>${escapeHtml(tr(mode.title, mode.fallbackTitle))} ${betaBadgeHTML(mode.id)}</strong><small>${escapeHtml(tr(mode.sub, mode.fallbackSub))}</small></span>
      </span>
      <span class="games-next-score">${recommendation?.reasonKey ? tr(recommendation.reasonKey, recommendation.fallbackReason, recommendation.reasonVars || {}) : (recommendation?.audioEnhanced ? tr('activity.audioEnhanced', 'Audio-ready') : `${tr('games.bestScore', 'Best')} ${shortNumber(best)}`)}</span>
    </button>`;
  // Telemetry honesty: the recommendation card rerenders on every arcade
  // panel pass, so the impression must fire once per mount, not per render.
  if (!state.recommendationImpressionSent) {
    state.recommendationImpressionSent = true;
    trackEvent('activity_recommendation_shown', { surface: 'games', mode: id, score: recommendation?.score || 0 });
  }
}

function renderArcadePanels(root) {
  renderStatus(root);
  renderMissions(root);
  renderLeaderboard(root);
  renderRecommendation(root);
}

function renderModes(root) {
  const host = root.querySelector('[data-slot="modes"]');
  if (!host) return;
  const summary = arcadeSummary();
  const bestScores = summary.bestScores || {};
  const recommended = recommendedModeId();
  const cardHTML = (mode) => `
    <button type="button" class="games-mode-card ui-ripple ${state.mode === mode.id ? 'is-active' : ''} ${recommended === mode.id ? 'is-recommended' : ''}"
            data-game-mode="${mode.id}" aria-pressed="${state.mode === mode.id}">
      <span class="games-mode-icon" aria-hidden="true"><i class="fa-solid ${mode.icon}"></i></span>
      <span class="games-mode-copy">
        <strong>${escapeHtml(tr(mode.title, mode.fallbackTitle))} ${betaBadgeHTML(mode.id)}</strong>
        <small>${escapeHtml(tr(mode.sub, mode.fallbackSub))}</small>
      </span>
      <span class="games-mode-meta">
        ${recommended === mode.id ? `<span aria-hidden="true">&#127919;</span> ${tr('games.recommendedShort', 'Next')}` : `${tr('games.bestScore', 'Best')} ${shortNumber(bestScores[mode.id] || 0)}`}
      </span>
    </button>`;
  const stableModes = GAME_MODES.filter((mode) => !BETA_GAME_MODES.includes(mode.id));
  const betaModes = GAME_MODES.filter((mode) => BETA_GAME_MODES.includes(mode.id));
  host.innerHTML = `
    <section class="games-mode-shelf" aria-labelledby="games-mode-core-title">
      <h3 id="games-mode-core-title">${escapeHtml(tr('games.readyModes', 'Ready to play'))}</h3>
      <div class="games-mode-shelf-grid">${stableModes.map(cardHTML).join('')}</div>
    </section>
    <details class="games-mode-shelf games-mode-beta-shelf is-beta" ${BETA_GAME_MODES.includes(state.mode) ? 'open' : ''}>
      <summary class="games-mode-shelf-heading">
        <span>
          <strong id="games-mode-beta-title">${escapeHtml(tr('games.betaModes', 'Beta modes'))}</strong>
          <small>${escapeHtml(tr('games.betaModesBody', 'Preview modes. Results stay separate from mastery and rankings.'))}</small>
        </span>
        <span class="games-beta-badge">${escapeHtml(tr('games.beta', 'Beta'))}</span>
      </summary>
      <div class="games-mode-shelf-grid">${betaModes.map(cardHTML).join('')}</div>
    </details>`;
}

function updateModeRail(root) {
  const host = root.querySelector('[data-slot="modes"]');
  if (!host || !host.querySelector('[data-game-mode]')) return renderModes(root);
  const bestScores = arcadeSummary().bestScores || {};
  const recommended = recommendedModeId();
  for (const button of host.querySelectorAll('[data-game-mode]')) {
    const modeId = button.dataset.gameMode;
    const isActive = state.mode === modeId;
    const isRecommended = recommended === modeId;
    button.classList.toggle('is-active', isActive);
    button.classList.toggle('is-recommended', isRecommended);
    button.setAttribute('aria-pressed', String(isActive));
    const meta = button.querySelector('.games-mode-meta');
    if (meta) {
      meta.innerHTML = isRecommended
        ? `<span aria-hidden="true">&#127938;</span> ${escapeHtml(tr('games.recommendedShort', 'Next'))}`
        : `${escapeHtml(tr('games.bestScore', 'Best'))} ${shortNumber(bestScores[modeId] || 0)}`;
    }
  }
  host.querySelector('.games-mode-beta-shelf')?.toggleAttribute('open', BETA_GAME_MODES.includes(state.mode));
}

function stage(root) {
  return root.querySelector('[data-slot="stage"]');
}

// Shared "render then refocus": stage renders replace innerHTML wholesale,
// which wipes the focused node — this made Memory keyboard-unplayable and
// strands keyboard users after every round advance. Restore focus to the
// first matching selector once the replacement is in the DOM.
function refocusAfterRender(host, selectors = []) {
  queueMicrotask(() => {
    if (!host?.isConnected) return;
    for (const selector of selectors) {
      const target = host.querySelector(selector);
      if (target) {
        target.focus({ preventScroll: true });
        return;
      }
    }
  });
}

function memoryCardSelector(cardId = '') {
  const safe = globalThis.CSS?.escape?.(String(cardId)) || String(cardId);
  return `[data-memory-id="${safe}"]`;
}

// Shared post-answer feedback: synthesized SFX (streak-aware) + a screen-
// reader announcement. Called only after the server has graded the answer.
function answerFeedbackFx(correct, streak = 0) {
  if (streak >= 2) gameSfx.combo(streak);
  else if (correct) gameSfx.correct();
  else gameSfx.wrong();
  announce(correct ? tr('games.announceCorrect', 'Correct!') : tr('games.announceWrong', 'Not quite.'), 'polite');
}

function stageHeaderHTML({ title, score = 0, meta = '', metaSlot = '', icon = 'fa-gamepad', combo = 0 }) {
  return `
    <header class="games-stage-head">
      <div>
        <span class="games-stage-kicker"><i class="fa-solid ${icon}" aria-hidden="true"></i> ${escapeHtml(title)}</span>
        ${meta ? `<p class="muted"${metaSlot ? ` data-slot="${escapeHtml(metaSlot)}" aria-live="off"` : ''}>${escapeHtml(meta)}</p>` : ''}
      </div>
      <div class="games-stage-stats">
        ${combo > 1 ? `<div class="games-combo-pill"><i class="fa-solid fa-fire" aria-hidden="true"></i> ${combo}x</div>` : ''}
        <div class="games-score-pill"><i class="fa-solid fa-star" aria-hidden="true"></i> ${Math.max(0, Math.round(score))}</div>
      </div>
    </header>`;
}

function recordAnswerTrace({ kind = 'choice', itemId = '', response = '' } = {}) {
  if (!state) return;
  state.answerTrace = Array.isArray(state.answerTrace) ? state.answerTrace : [];
  if (state.answerTrace.length < 50) state.answerTrace.push({ kind, itemId, response });
}

async function recordAudioPlaybackComplete(itemId = '') {
  const session = state;
  if (!session) return false;
  const attemptResult = await session.attemptPromise;
  const attemptId = session.attemptId || attemptResult?.attemptId;
  if (!attemptId || !itemId) return false;
  await api('/api/games?action=record_evidence', {
    method: 'POST',
    body: {
      attemptId,
      itemId,
      kind: 'audio_played',
      language: session.language,
      ...courseContextRequestFields(session.courseContext),
    },
  });
  return state === session;
}

export function verifiedRunSummary(raw = {}) {
  const score = Number(raw?.score);
  const accuracy = Number(raw?.accuracy);
  if (!Number.isFinite(score) || !Number.isFinite(accuracy)) return null;
  const finalAccuracy = Number(raw?.finalAccuracy);
  const combo = Number(raw?.combo);
  const repairCount = Number(raw?.repairCount);
  return {
    score: Math.max(0, Math.round(score)),
    accuracy: Math.max(0, Math.min(100, Math.round(accuracy))),
    finalAccuracy: Number.isFinite(finalAccuracy)
      ? Math.max(0, Math.min(100, Math.round(finalAccuracy)))
      : Math.max(0, Math.min(100, Math.round(accuracy))),
    combo: Number.isFinite(combo) ? Math.max(0, Math.round(combo)) : 0,
    repairCount: Number.isFinite(repairCount) ? Math.max(0, Math.round(repairCount)) : 0,
  };
}

function applyVerifiedRunToSummary(root, raw = {}) {
  const verified = verifiedRunSummary(raw);
  const summary = stage(root)?.querySelector('.games-summary');
  if (!verified || !summary) return null;
  const score = summary.querySelector('[data-game-summary-score]');
  const combo = summary.querySelector('[data-game-summary-combo]');
  const accuracy = summary.querySelector('[data-game-summary-accuracy]');
  if (!score || !combo || !accuracy) return null;
  score.textContent = String(verified.score);
  combo.textContent = `${verified.combo}x`;
  accuracy.textContent = `${verified.accuracy}%`;
  summary.querySelector('[data-game-summary-stats]')?.removeAttribute('aria-busy');
  summary.dataset.verificationState = 'verified';
  return verified;
}

// Verified server rewards that arrive alongside the run result: earned XP,
// the SRS items this run scheduled, and the score count-up ceremony. Only
// called with the complete_run response, never with client-side numbers.
function fillVerifiedRewards(root, resp = {}) {
  const summary = stage(root)?.querySelector('.games-summary');
  if (!summary || !resp || resp.rewardsEnabled === false) return;
  const score = summary.querySelector('[data-game-summary-score]');
  if (score) countUp(score, Number(score.textContent) || 0);
  const xp = summary.querySelector('[data-game-summary-xp]');
  const xpDelta = Math.max(0, Math.round(Number(resp.xpDelta) || 0));
  if (xp && xpDelta > 0) xp.textContent = `+${xpDelta}`;
  const learningCount = Math.max(0, Math.round(Number(resp.learning?.persistedCount) || 0));
  if (learningCount > 0) {
    const host = summary.querySelector('[data-game-summary-rewards]');
    if (host) {
      host.hidden = false;
      host.innerHTML = `<i class="fa-solid fa-rotate" aria-hidden="true"></i> ${escapeHtml(tr('games.reviewScheduled', '{n} words scheduled for review', { n: learningCount }))}`;
    }
  }
}

function countUp(el, target, ms = 650) {
  if (!el || !(target > 0)) return;
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = String(target);
    return;
  }
  const startedAt = performance.now();
  const step = (now) => {
    if (!el.isConnected) return;
    const p = Math.min(1, (now - startedAt) / ms);
    el.textContent = String(Math.round(target * (1 - Math.pow(1 - p, 3))));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function summaryHTML({ title, body, buttonLabel, mode = state?.mode, source = 'games', feedback = '' }) {
  const modeTitle = tr(modeMeta(mode).title, modeMeta(mode).fallbackTitle);
  const skill = learningProfileForMode(mode).skill || 'vocab';
  const skillLabel = t(`progress.skill.${skill}`) || skill;
  const canDo = state?.curriculum?.learnerCopy?.canDo || state?.curriculum?.canDo?.[0] || modeTitle;
  return `
    <div class="games-summary">
      <span class="games-summary-emoji" aria-hidden="true">&#127942;</span>
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(body)}</p>
      ${feedback}
      <p class="games-learning-feedback"><strong>${escapeHtml(skillLabel)}:</strong> ${escapeHtml(canDo)}</p>
      <span class="games-summary-mode">${escapeHtml(modeTitle)} ${betaBadgeHTML(mode)}</span>
      <div class="games-summary-stats" data-game-summary-stats aria-busy="true">
        <span><strong data-game-summary-score>&mdash;</strong><small>${tr('games.score', 'score')}</small></span>
        <span><strong data-game-summary-combo>&mdash;</strong><small>${tr('games.combo', 'combo')}</small></span>
        <span><strong data-game-summary-accuracy>&mdash;</strong><small>${tr('games.accuracy', 'accuracy')}</small></span>
        <span><strong data-game-summary-xp>&mdash;</strong><small>${tr('games.xpEarned', 'XP')}</small></span>
      </div>
      <p class="games-summary-rewards muted" data-game-summary-rewards hidden></p>
      <p class="games-save-status muted" data-game-save-status hidden></p>
      <div class="games-summary-actions">
        <button type="button" class="btn btn-primary ui-ripple" data-game-act="restart">
          <i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
          <span>${escapeHtml(buttonLabel)}</span>
        </button>
        <button type="button" class="btn btn-ghost-light ui-ripple" data-game-act="summary-leagues">
          <i class="fa-solid fa-trophy" aria-hidden="true"></i>
          <span>${escapeHtml(tr('games.seeLeagues', 'See leagues'))}</span>
        </button>
        <button type="button" class="btn btn-ghost-light ui-ripple" data-game-act="summary-chat">
          <i class="fa-solid fa-comments" aria-hidden="true"></i>
          <span>${escapeHtml(source === 'chat' ? tr('games.nextChatReturn', 'Back to chat') : tr('games.nextChat', 'Practice in chat'))}</span>
        </button>
        <button type="button" class="btn btn-ghost-light ui-ripple" data-game-act="summary-voice">
          <i class="fa-solid fa-microphone" aria-hidden="true"></i>
          <span>${escapeHtml(source === 'voice' ? tr('games.nextVoiceReturn', 'Back to voice') : tr('games.nextVoice', 'Replay in voice'))}</span>
        </button>
      </div>
    </div>`;
}

async function awardCompletion(root, mode, score, detail = {}) {
  if (!shouldAwardGameCompletion(state)) return;
  state.completedRoundId = state.roundId;
  const accuracy = Math.max(0, Math.min(100, Math.round(detail.accuracy || 0)));
  const combo = Math.max(0, Math.round(detail.combo || 0));
  const source = detail.source || sourceForMode(mode);
  const profile = learningProfileForMode(mode);
  const completion = {
    mode,
    source,
    score: Math.max(0, Math.round(score)),
    accuracy,
    combo,
    body: {
      ...courseContextRequestFields(state.courseContext),
      runId: state.runId || newRunId(mode),
      mode,
      language: state.language,
      score: Math.max(0, Math.round(score)),
      accuracy,
      combo,
      durationMs: roundDurationMs(),
      source,
      playCount: Math.max(0, Math.round(Number(detail.playCount) || 0)),
      firstTryCorrect: detail.firstTryCorrect === true,
      listenedBeforeAnswer: detail.listenedBeforeAnswer === true,
      feedbackShown: detail.feedbackShown === true,
      trace: Array.isArray(state.answerTrace) ? state.answerTrace.slice(0, 50) : [],
      learningProfile: profile.id,
      curriculum: state.curriculum,
      topicId: state.curriculum?.topicId || null,
      lessonId: state.curriculum?.lessonId || null,
    },
  };
  state.pendingCompletion = completion;
  await persistCompletion(root, completion);
}

function setSaveStatus(root, html, { failed = false, hidden = false } = {}) {
  const status = stage(root)?.querySelector('[data-game-save-status]');
  if (!status) return;
  status.hidden = hidden;
  status.classList.toggle('is-error', failed);
  status.setAttribute('role', failed ? 'alert' : 'status');
  status.setAttribute('aria-live', failed ? 'assertive' : 'polite');
  status.innerHTML = html;
}

async function persistCompletion(root, completion) {
  if (!completion || !state || state.savingCompletion) return;
  const session = state;
  session.savingCompletion = true;
  const stageEl = stage(root);
  stageEl?.querySelectorAll('[data-game-act="restart"], [data-game-act="summary-chat"], [data-game-act="summary-voice"], [data-game-act="summary-leagues"], [data-game-act="retry-save"]')
    .forEach((button) => {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    });
  setSaveStatus(root, escapeHtml(tr('games.savingScore', 'Saving score...')));
  try {
    const attemptResult = await session.attemptPromise;
    const attemptId = session.attemptId || attemptResult?.attemptId;
    if (!attemptId) throw new Error('game_attempt_required');
    const resp = await api('/api/games?action=complete_run', {
      method: 'POST',
      body: { ...completion.body, attemptId },
    });
    if (!resp) throw new Error('empty_game_completion_response');
    if (state !== session) return;
    const verifiedSummary = applyVerifiedRunToSummary(root, resp.verifiedRun);
    if (!verifiedSummary) throw new Error('invalid_verified_game_result');
    fillVerifiedRewards(root, resp);
    state.pendingCompletion = null;
    state.saveDiscardAcknowledged = false;
    state.arcade = {
      summary: resp.summary || state.arcade?.summary,
      missions: resp.missions || state.arcade?.missions,
    };
    state.leaderboard = resp.leaderboard || state.leaderboard;
    state.publicProfile = resp.publicProfile || state.publicProfile;
    state.rank = resp.rank ?? state.rank;
    trackEvent('game_completed', {
      game: completion.body?.mode || state.mode,
      score: verifiedSummary.score,
      accuracy: verifiedSummary.accuracy,
      final_accuracy: verifiedSummary.finalAccuracy,
      repair_count: verifiedSummary.repairCount,
      combo: verifiedSummary.combo,
      source: completion.body?.source || 'game',
      language: state.language,
    });
    renderArcadePanels(root);
    updateModeRail(root);
    if (resp.rewardsEnabled !== false && (resp.newlyCompletedMissions || []).length) {
      showToast(tr('games.missionComplete', 'Daily mission complete!'), 'success', { duration: 2800 });
    }
    setSaveStatus(root, escapeHtml(resp.rewardsEnabled === false
      ? tr('games.betaResultSaved', 'Beta result saved. No XP or leaderboard credit.')
      : tr('games.scoreSaved', 'Score saved.')));
    if (resp.rewardsEnabled !== false) {
      if (verifiedSummary.accuracy === 100) {
        showToast(tr('games.perfectRun', 'Perfect run!'), 'success', { duration: 3200 });
      }
      gameSfx.saved();
      celebrate({ kind: 'lesson_complete' }).catch(() => {});
      offerLearningReminderAfterValueMoment({
        valueMoment: 'activity_completed',
        surface: `game:${completion.body?.mode || state.mode || 'unknown'}`,
      }).catch(() => {});
    }
  } catch {
    if (state === session) state.pendingCompletion = completion;
    // The summary stats stay aria-busy from the pending state; a failed save
    // must clear the flag or screen readers keep waiting on a stalled region.
    stage(root)?.querySelector('[data-game-summary-stats]')?.removeAttribute('aria-busy');
    setSaveStatus(root, `
      <span>${escapeHtml(tr('games.scoreSaveFailed', 'Could not save your score.'))}</span>
      <button type="button" class="btn btn-ghost-light ui-ripple" data-game-act="retry-save">
        <i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
        <span>${escapeHtml(tr('games.retrySave', 'Retry save'))}</span>
      </button>
    `, { failed: true });
    queueMicrotask(() => stage(root)?.querySelector('[data-game-act="retry-save"]')?.focus());
  } finally {
    if (state === session) {
      session.savingCompletion = false;
      stage(root)?.querySelectorAll('[data-game-act="restart"], [data-game-act="summary-chat"], [data-game-act="summary-voice"], [data-game-act="summary-leagues"], [data-game-act="retry-save"]')
        .forEach((button) => {
          button.disabled = false;
          button.removeAttribute('aria-busy');
        });
    }
  }
}

async function startMode(root, mode = state.mode) {
  if (!state || state.starting || state.savingCompletion) return;
  // A failed completion save used to be silently discarded by the next
  // round. Block once with a warning (the summary shows "Retry save"), and
  // only discard on an explicit second press.
  if (state.pendingCompletion) {
    if (!state.saveDiscardAcknowledged) {
      state.saveDiscardAcknowledged = true;
      showToast(tr('games.scoreNotSavedWarning', 'Your previous score has not saved yet. Use "Retry save" so it counts, or press again to discard it.'), 'error');
      return;
    }
    state.saveDiscardAcknowledged = false;
  }
  const session = state;
  session.starting = true;
  clearTimer();
  state.audioHandle?.stop?.();
  state.audioHandle = null;
  state.mode = modeMeta(mode).id;
  state.roundId += 1;
  state.completedRoundId = 0;
  state.roundStartedAt = Date.now();
  state.runId = newRunId(state.mode);
  state.answerTrace = [];
  state.attemptId = null;
  state.challenge = null;
  state.attemptPromise = beginGameAttempt();
  state.imageQuest = null;
  state.memory = null;
  state.soundPop = null;
  state.sprint = null;
  state.sentence = null;
  state.generated = {};
  state.pendingCompletion = null;
  // Mode-card clicks patch the rail in place; preserving the nodes also
  // preserves keyboard focus on the card that was chosen.
  renderArcadePanels(root);
  updateModeRail(root);
  trackEvent('game_opened', { game: state.mode, language: state.language });

  const runId = state.runId;
  const attemptResult = await state.attemptPromise;
  if (state !== session || state.runId !== runId) return;
  if (!attemptResult?.attemptId || !Array.isArray(attemptResult?.challenge?.deck)) {
    showToast(tr('games.scoreSaveFailed', 'Could not start a verified game. Try again.'), 'error');
    session.starting = false;
    const host = stage(root);
    if (host) {
      host.innerHTML = `
        <div class="games-summary" role="alert">
          <h2>${escapeHtml(tr('games.scoreSaveFailed', 'Could not start a verified game.'))}</h2>
          <button type="button" class="btn btn-primary ui-ripple" data-game-act="retry-start">
            <i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
            <span>${escapeHtml(tr('common.retry', 'Retry'))}</span>
          </button>
        </div>`;
      queueMicrotask(() => host.querySelector('[data-game-act="retry-start"]')?.focus());
    }
    return;
  }
  state.challenge = attemptResult.challenge;
  const courseBinding = attemptResult.challenge.courseBinding;
  state.courseContext = courseBinding
    ? mergeCourseContextV3({
        targetLanguage: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
        returnTo: state.courseContext?.returnTo,
      }, courseBinding)
    : mergeCourseContextV3({
        targetLanguage: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
        returnTo: state.courseContext?.returnTo,
        source: 'games',
      });
  state.curriculum = courseBinding
    ? { ...(state.curriculum || {}), ...courseBinding }
    : null;
  state.deck = attemptResult.challenge.deck;
  state.source = attemptResult.challenge.source || state.source;
  state.roundStartedAt = Date.now();
  session.starting = false;

  if (state.mode === 'image-quest') startImageQuest(root);
  else if (state.mode === 'memory') startMemory(root);
  else if (state.mode === 'sound-pop') startSoundPop(root);
  else if (state.mode === 'sprint') startSprint(root);
  else if (state.mode === 'sentence') startSentence(root);
  else startGenerated(root, state.mode);
}

function visualRoundState(type) {
  if (type === 'sound-pop') return state?.soundPop || null;
  return state?.imageQuest || null;
}

function setVisualRoundState(type, round) {
  if (type === 'sound-pop') state.soundPop = round;
  else state.imageQuest = round;
}

function currentVisualItem(type) {
  const game = visualRoundState(type);
  return game?.items?.[game.index] || null;
}

function visualRoundMeta(type, game) {
  const source = gameSourceLabel(game?.source || state?.source || 'starter');
  const key = type === 'sound-pop' ? 'games.soundPop.meta' : 'games.imageQuest.meta';
  return tr(key, '{n}/{total} - {source}', {
    n: Math.min((game?.index || 0) + 1, Math.max(1, game?.items?.length || 1)),
    total: game?.items?.length || 0,
    source,
  });
}

function visualOptionHTML(type, q, option, game) {
  const picked = q.answered === option;
  const isCorrect = q.answer === option;
  const tone = q.answered ? (isCorrect ? 'is-correct' : picked ? 'is-wrong' : '') : '';
  const visual = q.optionVisuals?.[option] || (option === q.answer ? q.visual : null);
  const buttonClass = type === 'sound-pop' ? 'sound-pop-bubble' : 'image-quest-option';
  const canAnswer = canAnswerVisualOption(type, q, game);
  return `
    <button type="button" class="${buttonClass} ui-ripple ${tone}" data-visual-option="${escapeHtml(option)}" data-visual-type="${type}" dir="auto"
            ${canAnswer ? '' : 'disabled aria-disabled="true"'} aria-label="${escapeHtml(option)}">
      ${type === 'sound-pop' ? visualHTML(visual, 'sound-pop-token') : ''}
      <strong>${escapeHtml(option)}</strong>
    </button>`;
}

function startImageQuest(root) {
  const round = createImageQuestRound(state.deck, Math.random, IMAGE_QUEST_ROUNDS);
  round.source = state.source;
  setVisualRoundState('image-quest', round);
  if (round.items.length < IMAGE_QUEST_ROUNDS) return renderVisualModeUnavailable(root, 'image-quest');
  renderImageQuest(root);
}

function startSoundPop(root) {
  const round = createSoundPopRound(state.deck, Math.random, SOUND_POP_ROUNDS);
  round.source = state.source;
  setVisualRoundState('sound-pop', round);
  if (round.items.length < SOUND_POP_ROUNDS) return renderVisualModeUnavailable(root, 'sound-pop');
  renderSoundPop(root);
}

function renderVisualModeUnavailable(root, mode) {
  const host = stage(root);
  if (!host) return;
  host.innerHTML = `
    <div class="games-summary" role="status">
      <span class="games-summary-emoji" aria-hidden="true">&#128161;</span>
      <h2>${escapeHtml(tr('games.visualUnavailableTitle', 'Not enough visual-ready words'))}</h2>
      <p>${escapeHtml(tr('games.visualUnavailableBody', 'This round only uses clues that clearly match the answer. Try again after adding visual-ready vocabulary.'))}</p>
      <button type="button" class="btn btn-primary ui-ripple" data-game-act="restart">
        <i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
        <span>${escapeHtml(tr('common.retry', 'Retry'))}</span>
      </button>
    </div>`;
  // Fire once per mode attempt (round), not once per render.
  const impressionKey = `${state?.roundId || 0}:${mode}`;
  if (state && state.contentUnavailableSent !== impressionKey) {
    state.contentUnavailableSent = impressionKey;
    trackEvent('game_content_unavailable', { game: mode, reason: 'visual_contract' });
  }
}

function renderImageQuest(root) {
  const host = stage(root);
  const game = state.imageQuest;
  const q = currentVisualItem('image-quest');
  if (!host || !game || !q) return endVisualRound(root, 'image-quest');
  host.innerHTML = `
    ${stageHeaderHTML({
      title: tr('games.imageQuest.title', 'Image Quest'),
      score: game.score,
      meta: visualRoundMeta('image-quest', game),
      icon: 'fa-images',
      combo: game.streak || 0,
    })}
    <div class="image-quest-board">
      <div class="image-quest-scene" role="img" aria-label="${escapeHtml(q.visual?.label || tr('games.memory.clue', 'visual clue'))}">
        ${visualHTML(q.visual, 'image-quest-visual')}
        <div class="image-quest-copy">
          <span>${escapeHtml(tr('games.imageQuest.prompt', 'Which word matches this scene?'))}</span>
        </div>
      </div>
      <div class="image-quest-options">
        ${q.options.map((option) => visualOptionHTML('image-quest', q, option, game)).join('')}
      </div>
      ${visualFeedbackHTML(q, 'image-quest')}
      <div class="games-progressbar" role="progressbar" aria-valuemin="0" aria-valuemax="${game.items.length}" aria-valuenow="${game.index}">
        <span style="transform:scaleX(${Math.min(1, game.index / game.items.length).toFixed(3)})"></span>
      </div>
    </div>`;
}

function renderSoundPop(root) {
  const host = stage(root);
  const game = state.soundPop;
  const q = currentVisualItem('sound-pop');
  if (!host || !game || !q) return endVisualRound(root, 'sound-pop');
  host.innerHTML = `
    ${stageHeaderHTML({
      title: tr('games.soundPop.title', 'Sound Pop'),
      score: game.score,
      meta: visualRoundMeta('sound-pop', game),
      icon: 'fa-bullseye',
      combo: game.streak || 0,
    })}
    <div class="sound-pop-board">
      <div class="sound-pop-listen">
        <button type="button" class="btn btn-primary ui-ripple" data-game-act="play-sound-pop" ${game.playing ? 'disabled' : ''}>
          <i class="fa-solid ${game.playing ? 'fa-spinner fa-spin' : 'fa-volume-high'}" aria-hidden="true"></i>
          <span>${escapeHtml(game.playing ? tr('games.soundPop.playing', 'Playing...') : tr('games.soundPop.play', 'Play sound'))}</span>
        </button>
        <p>${escapeHtml(q.played ? tr('games.soundPop.prompt', 'Listen, then pop the matching bubble.') : tr('games.soundPop.listenFirst', 'Play the sound first, then choose.'))}</p>
      </div>
      <div class="sound-pop-bubbles">
        ${q.options.map((option) => visualOptionHTML('sound-pop', q, option, game)).join('')}
      </div>
      ${visualFeedbackHTML(q, 'sound-pop')}
      <div class="games-progressbar" role="progressbar" aria-valuemin="0" aria-valuemax="${game.items.length}" aria-valuenow="${game.index}">
        <span style="transform:scaleX(${Math.min(1, game.index / game.items.length).toFixed(3)})"></span>
      </div>
    </div>`;
}

async function onVisualOption(root, type, option) {
  const game = visualRoundState(type);
  const q = currentVisualItem(type);
  if (!game || !q || game.locked) return;
  if (!canAnswerVisualOption(type, q, game)) {
    showToast(tr('games.soundPop.listenFirst', 'Play the sound first, then choose.'), 'info');
    return;
  }
  game.locked = true;
  // Lock the options in place instead of a full stage render; the answer
  // reveal below is the render that matters.
  stage(root)?.querySelectorAll('[data-visual-option]').forEach((button) => {
    button.disabled = true;
    button.setAttribute('aria-disabled', 'true');
  });
  let result;
  try {
    result = await gradeGameItem(q, option, 'choice');
  } catch {
    if (!state || visualRoundState(type) !== game || currentVisualItem(type) !== q) return;
    game.locked = false;
    if (type === 'sound-pop') renderSoundPop(root);
    else renderImageQuest(root);
    showToast(tr('games.scoreSaveFailed', 'Could not check that answer. Try again.'), 'error');
    return;
  }
  if (!state || visualRoundState(type) !== game || currentVisualItem(type) !== q) return;
  const correct = result?.correct === true;
  answerFeedbackFx(correct, game.streak);
  q.answer = String(result?.correctAnswer || q.answer || '');
  recordAnswerTrace({ itemId: q.item?.id, response: option });
  q.answered = option;
  q.correct = correct;
  const scored = scoreGeneratedAnswer(correct, game.streak);
  game.score += scored.delta;
  game.streak = scored.streak;
  game.maxStreak = Math.max(game.maxStreak || 0, scored.streak || 0);
  if (correct) game.correct += 1;
  if (!correct) game.firstTryCorrect = false;
  game.feedbackShown = true;
  if (type === 'sound-pop') renderSoundPop(root);
  else renderImageQuest(root);
  if (!correct) shake(stage(root), { intensity: 4 }).catch(() => {});
  refocusAfterRender(stage(root), ['.game-feedback-next']);
}

function advanceVisualRound(root, type) {
  const game = visualRoundState(type);
  const q = currentVisualItem(type);
  if (!game || !q?.answered || state?.mode !== type) return;
  game.index += 1;
  game.locked = false;
  if (game.index >= game.items.length) endVisualRound(root, type);
  else if (type === 'sound-pop') renderSoundPop(root);
  else renderImageQuest(root);
  refocusAfterRender(stage(root), type === 'sound-pop'
    ? ['[data-game-act="play-sound-pop"]:not([disabled])', '[data-visual-option]:not([disabled])']
    : ['[data-visual-option]:not([disabled])']);
}

// Hot-loop patch: toggle the Sound Pop play button without a full stage
// render while playback starts/stops.
function updateSoundPopPlayButton(root, game) {
  const host = stage(root);
  const button = host?.querySelector('[data-game-act="play-sound-pop"]');
  if (!button) return false;
  button.disabled = game.playing === true;
  const icon = button.querySelector('i');
  if (icon) icon.className = `fa-solid ${game.playing ? 'fa-spinner fa-spin' : 'fa-volume-high'}`;
  const label = button.querySelector('span');
  if (label) {
    label.textContent = game.playing
      ? tr('games.soundPop.playing', 'Playing...')
      : tr('games.soundPop.play', 'Play sound');
  }
  return true;
}

async function playSoundPopAudio(root) {
  const game = state?.soundPop;
  const q = currentVisualItem('sound-pop');
  if (!game || !q || game.playing) return;
  game.playing = true;
  if (!updateSoundPopPlayButton(root, game)) renderSoundPop(root);
  try {
    state.audioHandle?.stop?.();
    const attemptResult = await state.attemptPromise;
    const attemptId = state.attemptId || attemptResult?.attemptId;
    if (!attemptId || !q.item?.id) throw new Error('game_attempt_required');
    const response = await apiBinary('/api/game-audio', {
      attemptId,
      itemId: q.item.id,
      language: state.language,
      ...courseContextRequestFields(state.courseContext),
    }, { timeoutMs: 30000 });
    const audioHandle = await playAudioStream(response, {
      onEnd: async () => {
        try {
          const evidenceSaved = await recordAudioPlaybackComplete(q.item.id);
          if (!evidenceSaved || state?.soundPop !== game) return;
          q.played = true;
          game.playCount += 1;
          game.listenedBeforeAnswer = true;
        } catch {
          if (state?.soundPop === game) showToast(tr('games.scoreSaveFailed', 'Could not save playback. Play it again.'), 'error');
        } finally {
          if (state?.soundPop === game) {
            game.playing = false;
            renderSoundPop(root);
          }
        }
      },
      onError: () => {
        if (state?.soundPop !== game) return;
        game.playing = false;
        renderSoundPop(root);
        showToast(tr('karaoke.ttsError', 'Could not play audio.'), 'error');
      },
    });
    if (state?.soundPop !== game) {
      audioHandle?.stop?.();
      return;
    }
    if (!audioHandle) throw new Error('audio_playback_unavailable');
    state.audioHandle = audioHandle;
    renderSoundPop(root);
  } catch {
    showToast(tr('karaoke.ttsError', 'Could not play audio.'), 'error');
    game.playing = false;
    renderSoundPop(root);
  }
}

function currentFeedbackItem() {
  if (!state) return null;
  if (state.mode === 'image-quest') return currentVisualItem('image-quest')?.item || null;
  if (state.mode === 'sound-pop') return currentVisualItem('sound-pop')?.item || null;
  if (state.mode === 'memory') return state.memory?.feedback?.item || null;
  return null;
}

async function playFeedbackAudio(root) {
  const session = state;
  const item = currentFeedbackItem();
  if (!session || !item || session.audioHandle?.playing) return;
  try {
    session.audioHandle?.stop?.();
    const response = await apiBinary('/api/tts', {
      text: item.sentence || item.word || item.lemma,
      language: session.language,
      latencyMode: 'low',
      ...courseContextRequestFields(session.courseContext),
    }, { timeoutMs: 30000 });
    // Never park a handle on a newer session; unmount stops the current
    // session's handle and a late assignment would leak playing audio.
    if (state === session) state.audioHandle = await playAudioStream(response);
    else playAudioStream(response).then((handle) => handle?.stop?.()).catch(() => {});
  } catch {
    if (state === session) showToast(tr('karaoke.ttsError', 'Could not play audio.'), 'error');
  }
}

function endVisualRound(root, type) {
  const game = visualRoundState(type);
  if (!game) return;
  const isSound = type === 'sound-pop';
  const titleKey = isSound ? 'games.soundPop.completeTitle' : 'games.imageQuest.completeTitle';
  const bodyKey = isSound ? 'games.soundPop.completeBody' : 'games.imageQuest.completeBody';
  const fallbackTitle = isSound ? 'Sound Pop complete' : 'Image Quest complete';
  const fallbackBody = isSound ? 'You popped {n} sound bubbles.' : 'You matched {n} visual clues.';
  const accuracy = accuracyPercent(game.correct || 0, game.items.length);
  stage(root).innerHTML = summaryHTML({
    title: tr(titleKey, fallbackTitle),
    body: tr(bodyKey, fallbackBody, { n: game.items.length }),
    buttonLabel: tr('games.playAgain', 'Play again'),
    mode: type,
    source: sourceForMode(type),
  });
  awardCompletion(root, type, game.score, {
    combo: game.maxStreak || game.streak || 0,
    accuracy,
    source: sourceForMode(type),
    playCount: game.playCount || 0,
    firstTryCorrect: game.firstTryCorrect === true,
    listenedBeforeAnswer: game.listenedBeforeAnswer === true,
    feedbackShown: game.feedbackShown === true,
  });
}

function startMemory(root) {
  state.memory = createMemoryRound(state.deck);
  if (state.memory.cards.length < MEMORY_PAIR_COUNT * 2) return renderVisualModeUnavailable(root, 'memory');
  renderMemory(root);
  // Land keyboard users on the board; Memory was keyboard-unplayable before
  // the render-then-refocus helper because every flip wiped focus.
  refocusAfterRender(stage(root), ['.memory-card:not(.is-open)']);
}

function memoryCardHTML(card, cardIndex, total) {
  const open = card.flipped || card.matched;
  const label = open ? card.label : '';
  const isVisual = card.kind === 'visual';
  const ariaLabel = isVisual
    ? (card.visual?.label || tr('games.memory.clue', 'visual clue'))
    : card.label;
  // Twelve identical "Hidden card" labels force screen-reader users to
  // reopen cards to build a mental map; position makes each target
  // distinct without revealing anything.
  const hiddenLabel = tr('games.memory.hiddenCard', 'Hidden card {n} of {total}', {
    n: cardIndex + 1,
    total,
  });
  const content = isVisual && open
    ? visualHTML(card.visual, 'memory-card-visual')
    : escapeHtml(label);
  return `
    <button type="button" class="memory-card ${open ? 'is-open' : ''} ${card.matched ? 'is-matched' : ''}"
            data-memory-id="${escapeHtml(card.id)}" dir="auto"
            aria-label="${escapeHtml(open ? ariaLabel : hiddenLabel)}">
      <span>${content}</span>
      ${open ? '' : '<i class="fa-solid fa-question" aria-hidden="true"></i>'}
    </button>`;
}

function renderMemory(root) {
  const host = stage(root);
  const game = state.memory;
  if (!host || !game) return;
  const meta = tr('games.memory.meta', '{matches}/{total} pairs', {
    matches: game.matches,
    total: Math.floor(game.cards.length / 2),
  });
  host.innerHTML = `
    ${stageHeaderHTML({
      title: tr('games.memory.title', 'Emoji Memory Match'),
      score: game.score,
      meta,
      icon: 'fa-clone',
      combo: game.streak || 0,
    })}
    <div class="memory-grid">
      ${game.cards.map((card, cardIndex) => memoryCardHTML(card, cardIndex, game.cards.length)).join('')}
    </div>
    <div data-slot="memory-feedback">${memoryFeedbackHTML(game)}</div>`;
}

// Hot-loop patch for one card: flips re-patch classes/label/content instead
// of rebuilding the whole grid (the grid used to render 2-3 times per
// missed pair). Falls back to false so the caller can do a full render.
function updateMemoryCard(root, card) {
  const host = stage(root);
  const game = state.memory;
  const button = host?.querySelector(memoryCardSelector(card.id));
  if (!host || !game || !button) return false;
  const cardIndex = game.cards.indexOf(card);
  if (cardIndex < 0) return false;
  const fresh = memoryCardHTML(card, cardIndex, game.cards.length);
  // Reuse the shared renderer output so the patched card can never drift
  // from a full render; class/label/content are the only mutable parts.
  const template = document.createElement('template');
  template.innerHTML = fresh.trim();
  const freshButton = template.content.firstElementChild;
  if (!freshButton) return false;
  for (const attribute of ['class', 'aria-label']) {
    const value = freshButton.getAttribute(attribute);
    if (value === null) button.removeAttribute(attribute);
    else button.setAttribute(attribute, value);
  }
  button.innerHTML = freshButton.innerHTML;
  return true;
}

function updateMemoryFeedback(root) {
  const host = stage(root);
  const game = state.memory;
  const slot = host?.querySelector('[data-slot="memory-feedback"]');
  if (!slot) return false;
  slot.innerHTML = memoryFeedbackHTML(game);
  return true;
}

async function onMemoryCard(root, id) {
  const game = state.memory;
  if (!game || game.busy) return;
  const card = game.cards.find((entry) => entry.id === id);
  if (!card || card.flipped || card.matched) return;
  card.flipped = true;
  const flipped = game.cards.filter((entry) => entry.flipped && !entry.matched);
  if (flipped.length === 2) {
    game.attempts += 1;
    game.busy = true;
    if (!updateMemoryCard(root, flipped[1])) renderMemory(root);
    let result;
    try {
      result = await gradeGameItem(
        { serverItemId: flipped[0].item?.id },
        flipped[1].item?.id,
        'pair',
      );
    } catch {
      if (!state?.memory || state.memory !== game) return;
      flipped.forEach((entry) => { entry.flipped = false; });
      game.attempts = Math.max(0, game.attempts - 1);
      game.busy = false;
      if (!updateMemoryCard(root, flipped[0])) renderMemory(root);
      if (!updateMemoryCard(root, flipped[1])) renderMemory(root);
      showToast(tr('games.scoreSaveFailed', 'Could not check that pair. Try again.'), 'error');
      return;
    }
    if (!state?.memory || state.memory !== game) return;
    recordAnswerTrace({
      kind: 'pair',
      itemId: flipped[0].item?.id,
      response: flipped[1].item?.id,
    });
    if (result?.correct === true) {
      flipped.forEach((entry) => { entry.matched = true; });
      game.matches += 1;
      game.score += 20;
      game.streak += 1;
      game.maxStreak = Math.max(game.maxStreak || 0, game.streak);
      game.feedback = { kind: 'match', item: flipped[0].item, visual: flipped.find((entry) => entry.kind === 'visual')?.visual || flipped[0].item?.visual };
      game.feedbackShown = true;
      game.busy = false;
      answerFeedbackFx(true, game.streak);
      if (game.matches === Math.floor(game.cards.length / 2)) {
        const score = Math.max(0, game.score - Math.max(0, game.attempts - game.matches) * 2);
        const accuracy = accuracyPercent(game.matches, game.attempts || game.matches);
        stage(root).innerHTML = summaryHTML({
          title: tr('games.memory.completeTitle', 'Memory round complete'),
          body: tr('games.memory.completeBody', 'You matched every pair.'),
          buttonLabel: tr('games.playAgain', 'Play again'),
          mode: 'memory',
          source: sourceForMode('memory'),
          feedback: memoryFeedbackHTML(game),
        });
        awardCompletion(root, 'memory', score, {
          combo: game.maxStreak || game.streak || 0,
          accuracy,
          source: sourceForMode('memory'),
          firstTryCorrect: game.firstTryCorrect === true,
          feedbackShown: game.feedbackShown === true,
        });
        return;
      }
      renderMemory(root);
      return;
    }
    game.streak = 0;
    game.firstTryCorrect = false;
    game.feedback = { kind: 'miss', item: flipped[0].item, visual: flipped.find((entry) => entry.kind === 'visual')?.visual || flipped[0].item?.visual };
    game.feedbackShown = true;
    answerFeedbackFx(false);
    updateMemoryFeedback(root);
    setTimeout(() => {
      if (!state?.memory || state.memory !== game) return;
      flipped.forEach((entry) => { entry.flipped = false; });
      game.busy = false;
      if (!updateMemoryCard(root, flipped[0])) renderMemory(root);
      if (!updateMemoryCard(root, flipped[1])) renderMemory(root);
    }, 650);
    return;
  }
  if (!updateMemoryCard(root, card)) renderMemory(root);
}

function startSprint(root) {
  state.sprint = {
    questions: createSprintQuestions(state.deck),
    index: 0,
    score: 0,
    streak: 0,
    maxStreak: 0,
    correct: 0,
    deadline: Date.now() + SPRINT_SECONDS * 1000,
    pauseStartedAt: 0,
    locked: false,
  };
  state.timer = setInterval(() => {
    if (!state?.sprint || state.mode !== 'sprint') return clearTimer();
    updateSprintTimer(root);
  }, 1000);
  renderSprint(root);
}

function sprintRemaining(game) {
  return Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000));
}

function updateSprintTimer(root) {
  const game = state?.sprint;
  if (!game || game.ended || game.locked) return;
  const remaining = sprintRemaining(game);
  const timer = root.querySelector('[data-slot="sprint-timer"]');
  if (timer) {
    timer.textContent = tr('games.sprint.meta', '{n}s left', { n: remaining });
    timer.classList.toggle('is-low', remaining <= 10);
  }
  if (remaining <= 0) endSprint(root, { timedOut: true });
}

function renderSprint(root) {
  const host = stage(root);
  const game = state.sprint;
  if (!host || !game) return;
  const q = game.questions[game.index];
  if (!q) return endSprint(root);
  const remaining = sprintRemaining(game);
  const optionsHTML = q.options.map((option) => {
    const picked = q.answered === option;
    const isCorrect = q.item.word === option;
    const tone = q.answered ? (isCorrect ? 'is-correct' : picked ? 'is-wrong' : '') : '';
    return `
      <button type="button" class="sprint-option ${tone}" data-sprint-option="${escapeHtml(option)}" dir="auto"
              ${game.locked ? 'disabled' : ''}>
        ${escapeHtml(option)}
      </button>`;
  }).join('');
  host.innerHTML = `
    ${stageHeaderHTML({
      title: tr('games.sprint.title', 'Word Sprint'),
      score: game.score,
      meta: tr('games.sprint.meta', '{n}s left', { n: remaining }),
      metaSlot: 'sprint-timer',
      icon: 'fa-gauge-high',
      combo: game.streak || 0,
    })}
    <div class="sprint-board">
      <div class="sprint-prompt">
        <span class="sprint-icon" aria-hidden="true">${visualHTML(q.item.visual, 'game-prompt-visual')}</span>
        <strong>${escapeHtml(q.item.nativeTranslation)}</strong>
        <small>${tr('games.sprint.prompt', 'Choose the target word')}</small>
      </div>
      <div class="sprint-options">
        ${optionsHTML}
      </div>
      ${q.answered ? `${itemFeedbackHTML(
        q.item,
        q.item.visual,
        q.correct ? 'correct' : 'wrong',
        q.correct
          ? tr('games.feedback.correct', 'Good match.')
          : tr('games.feedback.wrong', 'Correct answer: {answer}', { answer: q.item.word }),
      )}<button type="button" class="btn btn-primary game-feedback-next ui-ripple" data-game-act="next-sprint"><span>${escapeHtml(t('practice.mixed.next') || 'Next step')}</span><i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>` : ''}
      <div class="games-progressbar" role="progressbar" aria-valuemin="0" aria-valuemax="${SPRINT_QUESTION_COUNT}" aria-valuenow="${game.index}">
        <span style="transform:scaleX(${Math.min(1, game.index / SPRINT_QUESTION_COUNT).toFixed(3)})"></span>
      </div>
    </div>`;
}

async function onSprintOption(root, option) {
  const game = state.sprint;
  if (!game || game.locked) return;
  if (sprintRemaining(game) <= 0) return endSprint(root, { timedOut: true });
  const q = game.questions[game.index];
  if (!q) return;
  game.locked = true;
  game.pauseStartedAt = Date.now();
  renderSprint(root);
  let result;
  try {
    result = await gradeGameItem(q, option, 'choice');
  } catch {
    if (!state?.sprint || state.sprint !== game || game.questions[game.index] !== q) return;
    if (game.pauseStartedAt) game.deadline += Math.max(0, Date.now() - game.pauseStartedAt);
    game.pauseStartedAt = 0;
    game.locked = false;
    renderSprint(root);
    showToast(tr('games.scoreSaveFailed', 'Could not check that answer. Try again.'), 'error');
    return;
  }
  if (!state?.sprint || state.sprint !== game || game.questions[game.index] !== q) return;
  const correct = result?.correct === true;
  recordAnswerTrace({ itemId: q.item?.id, response: option });
  q.answered = option;
  q.correct = correct;
  const scored = scoreSprintAnswer(correct, game.streak);
  game.score += scored.delta;
  game.streak = scored.streak;
  game.maxStreak = Math.max(game.maxStreak || 0, scored.streak || 0);
  if (correct) game.correct += 1;
  game.feedbackShown = true;
  answerFeedbackFx(correct, game.streak);
  renderSprint(root);
  refocusAfterRender(stage(root), ['.game-feedback-next']);
  if (!correct) shake(stage(root), { intensity: 4 }).catch(() => {});
}

function advanceSprint(root) {
  const game = state?.sprint;
  const q = game?.questions?.[game.index];
  if (!game || !q?.answered) return;
  if (game.pauseStartedAt) game.deadline += Math.max(0, Date.now() - game.pauseStartedAt);
  game.index += 1;
  game.locked = false;
  game.pauseStartedAt = 0;
  if (game.index >= game.questions.length) endSprint(root);
  else renderSprint(root);
  refocusAfterRender(stage(root), ['[data-sprint-option]:not([disabled])']);
}

function endSprint(root, { timedOut = false } = {}) {
  const game = state?.sprint;
  if (!game || game.ended) return;
  game.ended = true;
  clearTimer();
  const answered = game.questions.filter((q) => q.answered).length;
  const complete = !timedOut && answered === game.questions.length;
  const accuracy = accuracyPercent(game.correct || 0, complete ? game.questions.length : Math.max(1, answered));
  if (timedOut) {
    // The summary replaces the whole stage, so its aria-live regions never
    // fire; route the timeout through the persistent document announcer.
    announce(tr('games.sprint.timeUpAnnounce', "Time's up. Answered {n} of {total}.", { n: answered, total: game.questions.length }), 'polite');
  }
  stage(root).innerHTML = summaryHTML({
    title: complete
      ? tr('games.sprint.completeTitle', 'Sprint complete')
      : tr('games.sprint.timeUpTitle', "Time's up"),
    body: complete
      ? tr('games.sprint.completeBody', 'Answered {n} prompts.', { n: answered })
      : tr('games.sprint.timeUpBody', 'Answered {n} of {total}. This partial run was not saved.', { n: answered, total: game.questions.length }),
    buttonLabel: tr('games.playAgain', 'Play again'),
    mode: 'sprint',
    source: sourceForMode('sprint'),
  });
  if (!complete) return;
  awardCompletion(root, 'sprint', game.score, {
    combo: game.maxStreak || game.streak || 0,
    accuracy,
    source: sourceForMode('sprint'),
  });
}

function startSentence(root) {
  state.sentence = {
    prompts: createSentencePrompts(state.deck, Math.random, SENTENCE_ROUNDS, state.language),
    index: 0,
    score: 0,
    streak: 0,
    maxStreak: 0,
    correct: 0,
    mistakes: 0,
    checking: false,
  };
  renderSentence(root);
}

function currentSentencePrompt() {
  return state?.sentence?.prompts?.[state.sentence.index] || null;
}

function renderSentence(root) {
  const host = stage(root);
  const game = state.sentence;
  const prompt = currentSentencePrompt();
  if (!host || !game || !prompt) return endSentence(root);
  const locked = game.checking || prompt.checked;
  const builtText = joinSentenceTokens(prompt.built.map((token) => token.token), prompt.answerText);
  const expectedText = prompt.correction || prompt.answerText || joinSentenceTokens(prompt.answer);
  host.innerHTML = `
    ${stageHeaderHTML({
      title: tr('games.sentence.title', 'Sentence Builder'),
      score: game.score,
      meta: tr('games.sentence.meta', '{n}/{total}', { n: game.index + 1, total: game.prompts.length }),
      icon: 'fa-grip-lines',
      combo: game.streak || 0,
    })}
    <div class="sentence-board">
      <div class="sentence-clue">
        ${prompt.item.visual ? `<span aria-hidden="true">${visualHTML(prompt.item.visual, 'game-prompt-visual')}</span>` : ''}
        <strong>${escapeHtml(prompt.item.nativeTranslation)}</strong>
      </div>
      <div class="sentence-slots" aria-label="${escapeHtml(tr('games.sentence.answer', 'Answer'))}">
        ${prompt.answer.map((_, index) => `
          <span class="sentence-slot ${prompt.built[index] ? 'is-filled' : ''}" dir="auto">
            ${escapeHtml(prompt.built[index]?.token || '')}
          </span>
        `).join('')}
      </div>
      <div class="sentence-bank">
        ${prompt.bank.map((token) => `
          <button type="button" class="sentence-token" data-token-id="${escapeHtml(token.id)}" dir="auto" ${locked ? 'disabled' : ''}>
            ${escapeHtml(token.token)}
          </button>
        `).join('')}
      </div>
      ${prompt.checked ? `
        <aside class="sentence-correction ${prompt.correct ? 'is-correct' : 'is-wrong'}" aria-live="polite">
          <span>${escapeHtml(prompt.correct
            ? tr('games.sentence.correct', 'Correct order.')
            : tr('games.sentence.correction', 'Compare your order with the correction.'))}</span>
          ${prompt.correct ? '' : `<small>${escapeHtml(tr('games.sentence.yourOrder', 'Your order'))}: ${escapeHtml(builtText)}</small>`}
          <strong>${escapeHtml(tr('games.sentence.expectedOrder', 'Correct order'))}</strong>
          <p>${escapeHtml(expectedText)}</p>
        </aside>` : ''}
      <div class="sentence-actions">
        ${prompt.checked ? `
          <button type="button" class="btn ${prompt.correct ? 'btn-primary' : 'btn-ghost-light'}" data-game-act="${prompt.correct ? 'sentence-next' : 'sentence-repair'}">
            <i class="fa-solid ${prompt.correct ? 'fa-arrow-right' : 'fa-rotate-left'}" aria-hidden="true"></i>
            <span>${escapeHtml(prompt.correct ? (t('practice.mixed.next') || 'Next step') : tr('games.sentence.tryAgain', 'Try again'))}</span>
          </button>` : `
          <button type="button" class="icon-btn" data-game-act="sentence-undo" aria-label="${escapeHtml(tr('games.undo', 'Undo'))}" ${locked ? 'disabled' : ''}>
            <i class="fa-solid fa-arrow-rotate-left" aria-hidden="true"></i>
          </button>
          <button type="button" class="btn btn-ghost-light" data-game-act="sentence-reset" ${locked ? 'disabled' : ''}>
            <i class="fa-solid fa-eraser" aria-hidden="true"></i>
            <span>${escapeHtml(tr('games.reset', 'Reset'))}</span>
          </button>
          <button type="button" class="btn btn-primary" data-game-act="sentence-check" ${game.checking || prompt.built.length !== prompt.answer.length ? 'disabled' : ''}>
            <i class="fa-solid fa-check" aria-hidden="true"></i>
            <span>${escapeHtml(tr('games.check', 'Check'))}</span>
          </button>`}
      </div>
    </div>`;
}

function onSentenceToken(root, tokenId) {
  if (state?.sentence?.checking) return;
  const prompt = currentSentencePrompt();
  if (!prompt || prompt.checked || prompt.built.length >= prompt.answer.length) return;
  const idx = prompt.bank.findIndex((token) => token.id === tokenId);
  if (idx < 0) return;
  const [token] = prompt.bank.splice(idx, 1);
  prompt.built.push(token);
  renderSentence(root);
}

function resetSentencePrompt(root, prompt = currentSentencePrompt()) {
  if (!prompt) return;
  prompt.bank = shuffle([...prompt.bank, ...prompt.built]);
  prompt.built = [];
  prompt.checked = false;
  prompt.correct = null;
  prompt.correction = '';
  renderSentence(root);
}

async function checkSentence(root) {
  const game = state.sentence;
  const prompt = currentSentencePrompt();
  if (!game || !prompt || game.checking || prompt.built.length !== prompt.answer.length) return;
  const response = joinSentenceTokens(prompt.built.map((token) => token.token), prompt.answerText);
  game.checking = true;
  renderSentence(root);
  let result;
  try {
    result = await gradeGameItem(prompt, response, 'sentence');
  } catch {
    if (!state?.sentence || state.sentence !== game || currentSentencePrompt() !== prompt) return;
    game.checking = false;
    renderSentence(root);
    showToast(tr('games.scoreSaveFailed', 'Could not check that sentence. Try again.'), 'error');
    return;
  }
  if (!state?.sentence || state.sentence !== game || currentSentencePrompt() !== prompt) return;
  const correct = result?.correct === true;
  recordAnswerTrace({
    kind: 'sentence',
    itemId: prompt.item?.id,
    response,
  });
  game.checking = false;
  prompt.checked = true;
  prompt.correct = correct;
  prompt.correction = String(result?.correctAnswer || prompt.answerText || '').trim();
  if (correct) {
    game.score += 25;
    game.correct += 1;
    game.streak += 1;
    game.maxStreak = Math.max(game.maxStreak || 0, game.streak);
    answerFeedbackFx(true, game.streak);
    renderSentence(root);
    return;
  }
  game.streak = 0;
  game.mistakes += 1;
  answerFeedbackFx(false);
  renderSentence(root);
  shake(stage(root), { intensity: 5 }).catch(() => {});
}

function advanceSentence(root) {
  const game = state?.sentence;
  const prompt = currentSentencePrompt();
  if (!game || !prompt?.checked || prompt.correct !== true) return;
  game.index += 1;
  if (game.index >= game.prompts.length) endSentence(root);
  else renderSentence(root);
  refocusAfterRender(stage(root), ['[data-token-id]:not([disabled])']);
}

function endSentence(root) {
  const game = state?.sentence;
  if (!game) return;
  const accuracy = accuracyPercent(game.correct || 0, (game.correct || 0) + (game.mistakes || 0) || game.prompts.length);
  stage(root).innerHTML = summaryHTML({
    title: tr('games.sentence.completeTitle', 'Sentences complete'),
    body: tr('games.sentence.completeBody', 'You built {n} sentences.', { n: game.prompts.length }),
    buttonLabel: tr('games.playAgain', 'Play again'),
    mode: 'sentence',
    source: sourceForMode('sentence'),
  });
  awardCompletion(root, 'sentence', game.score, {
    combo: game.maxStreak || game.streak || 0,
    accuracy,
    source: sourceForMode('sentence'),
  });
}

function generatedState(type) {
  return state?.generated?.[type] || null;
}

function setGeneratedState(type, value) {
  if (!state) return;
  state.generated = state.generated || {};
  state.generated[type] = value;
}

function generatedTitle(type) {
  const template = generatedTemplate(type);
  return tr(template.title, template.fallbackTitle);
}

function generatedIcon(type) {
  return generatedTemplate(type).icon || 'fa-compass';
}

function generatedNeedsAudio(type) {
  return !!generatedTemplate(type).needsAudio;
}

function generatedPromptCopy(type, item = {}) {
  const template = generatedTemplate(type);
  const needsAudio = !!template.needsAudio;
  const promptFallback = tr(template.prompt, template.fallbackPrompt);
  const promptText = template.typed
    ? promptFallback
    : needsAudio
    ? item.nativeTranslation || promptFallback
    : item.prompt || promptFallback;
  const promptHint = needsAudio
    ? promptFallback
    : item.explanation || promptFallback;
  return { needsAudio, promptText, promptHint };
}

function generatedSourceLabel(type, source) {
  if (type === 'chat-quest' && source === 'chat') return tr('games.sourceChat', 'Recent chat');
  if (type === 'echo-rush' && source === 'voice') return tr('games.sourceVoice', 'Recent voice');
  return gameSourceLabel(source);
}

function renderGeneratedLoading(root, type) {
  const host = stage(root);
  if (!host) return;
  host.innerHTML = `
    ${stageHeaderHTML({
      title: generatedTitle(type),
      meta: tr('games.generating', 'Building a fresh round...'),
      icon: generatedIcon(type),
    })}
    ${skeletonHTML({ kind: 'block', height: '260px' })}`;
}

async function fetchGeneratedItems(type) {
  const template = generatedTemplate(type);
  if (Number(state?.challenge?.scoringVersion || 0) >= 2) {
    return {
      source: state.challenge.source || 'server',
      items: normalizeServerChallengeItems(state.challenge.items, type, GENERATED_ROUNDS),
    };
  }
  if (state?.challenge?.scoringVersion === 1) {
    return {
      source: 'server',
      items: createLocalDrillItems(state.deck, type, Math.random, GENERATED_ROUNDS),
    };
  }
  if (template.bridge === 'chat') {
    const items = createChatQuestItems(conversationStore.get(), state.deck, Math.random, GENERATED_ROUNDS);
    return {
      source: items.some((item) => item.source === 'chat') ? 'chat' : 'starter',
      items,
    };
  }
  if (template.bridge === 'voice') {
    const items = createEchoRushItems(conversationStore.get(), state.deck, Math.random, GENERATED_ROUNDS);
    return {
      source: items.some((item) => item.source === 'voice') ? 'voice' : 'starter',
      items,
    };
  }
  const seedWords = state.deck.map((entry) => entry.word || entry.lemma).filter(Boolean).slice(0, 10);
  try {
    const resp = await api('/api/drills', {
      method: 'POST',
      body: {
        ...courseContextRequestFields(state.courseContext),
        kind: 'game_round',
        language: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
        mode: template.drillMode || type,
        curriculum: state.curriculum,
        topicId: state.curriculum?.topicId || null,
        lessonId: state.curriculum?.lessonId || null,
        seedWords,
        count: GENERATED_ROUNDS,
      },
      timeoutMs: 35000,
    });
    return {
      source: resp?.cached ? 'cache' : resp?.provider || 'ai',
      items: normalizeDrillItems(resp?.items || [], state.deck, type, GENERATED_ROUNDS),
    };
  } catch {
    return {
      source: 'starter',
      items: normalizeDrillItems([], state.deck, type, GENERATED_ROUNDS),
    };
  }
}

async function startGenerated(root, type) {
  const roundId = state.roundId;
  setGeneratedState(type, {
    items: [],
    index: 0,
    score: 0,
    streak: 0,
    maxStreak: 0,
    correct: 0,
    locked: true,
    source: 'loading',
    playing: false,
    playCount: 0,
    listenedBeforeAnswer: false,
    firstTryCorrect: true,
    feedbackShown: false,
  });
  renderGeneratedLoading(root, type);
  const loaded = await fetchGeneratedItems(type);
  if (!state || state.roundId !== roundId || state.mode !== type) return;
  setGeneratedState(type, {
    items: loaded.items,
    index: 0,
    score: 0,
    streak: 0,
    maxStreak: 0,
    correct: 0,
    locked: false,
    source: loaded.source,
    playing: false,
    playCount: 0,
    listenedBeforeAnswer: false,
    firstTryCorrect: true,
    feedbackShown: false,
  });
  if (loaded.source === 'starter') {
    showToast(tr('games.fallbackRound', 'Starter round loaded.'), 'info');
  }
  renderGenerated(root, type);
}

function currentGeneratedItem(type) {
  const game = generatedState(type);
  return game?.items?.[game.index] || null;
}

function renderGenerated(root, type) {
  const host = stage(root);
  const game = generatedState(type);
  const q = currentGeneratedItem(type);
  if (!host || !game || !q) return endGenerated(root, type);
  const template = generatedTemplate(type);
  const typed = template.typed === true || q.responseType === 'typed_recall';
  const needsAudio = generatedNeedsAudio(type) || q.requiresAudio === true;
  const answerReady = !needsAudio || q.played === true;
  const optionsHTML = q.options.map((option) => {
    const picked = q.answered === option;
    const isCorrect = q.answer === option;
    const tone = q.answered ? (isCorrect ? 'is-correct' : picked ? 'is-wrong' : '') : '';
    return `
      <button type="button" class="sprint-option ${tone}" data-generated-option="${escapeHtml(option)}" data-generated-type="${type}" dir="auto"
              ${game.locked || !answerReady ? 'disabled aria-disabled="true"' : ''}>
        ${escapeHtml(option)}
      </button>`;
  }).join('');
  const responseHTML = typed
    ? `
      <form class="practice-mastery-response" data-generated-typed-form data-generated-type="${escapeHtml(type)}">
        <label>
          <span>${escapeHtml(tr('games.dictationDash.inputLabel', 'Type what you heard'))}</span>
          <input type="text" autocomplete="off" autocapitalize="sentences" spellcheck="false" dir="auto"
                 data-generated-typed-input value="${escapeHtml(q.answered || '')}"
                 ${game.locked || !answerReady ? 'disabled' : ''}>
        </label>
        <button type="submit" class="btn btn-primary ui-ripple"
                ${game.locked || !answerReady ? 'disabled aria-disabled="true"' : ''}>
          <i class="fa-solid fa-check" aria-hidden="true"></i>
          <span>${escapeHtml(tr('games.dictationDash.submit', 'Check answer'))}</span>
        </button>
        ${q.answered != null ? `<p role="status" class="${q.correct ? 'is-correct' : 'is-wrong'}">
          ${escapeHtml(q.correct
            ? tr('games.dictationDash.correct', 'Correct')
            : tr('games.dictationDash.answer', 'Answer: {answer}', { answer: q.answer }))}
        </p>` : ''}
      </form>`
    : `<div class="sprint-options">${optionsHTML}</div>`;
  const { promptText, promptHint } = generatedPromptCopy(type, q);
  host.innerHTML = `
    ${stageHeaderHTML({
      title: generatedTitle(type),
      score: game.score,
      meta: tr('games.generatedMeta', '{n}/{total} · {source}', {
        n: game.index + 1,
        total: game.items.length,
        source: generatedSourceLabel(type, game.source),
      }),
      icon: generatedIcon(type),
      combo: game.streak || 0,
    })}
    <div class="generated-board ${generatedNeedsAudio(type) ? 'is-listening' : ''} is-${type}">
      <div class="sprint-prompt generated-prompt">
        <span class="sprint-icon" aria-hidden="true"><i class="fa-solid ${generatedIcon(type)}"></i></span>
        <strong>${escapeHtml(promptText)}</strong>
        <small>${escapeHtml(promptHint)}</small>
        ${needsAudio ? `
          <button type="button" class="btn btn-primary ui-ripple" data-game-act="play-generated-audio" data-generated-type="${type}" ${game.playing ? 'disabled' : ''}>
            <i class="fa-solid fa-volume-high" aria-hidden="true"></i>
            <span>${escapeHtml(game.playing
              ? tr(generatedTemplate(type).playing || 'games.listening.playing', generatedTemplate(type).fallbackPlaying || 'Playing...')
              : tr(generatedTemplate(type).play || 'games.listening.play', generatedTemplate(type).fallbackPlay || 'Play audio'))}</span>
          </button>` : ''}
      </div>
      ${responseHTML}
      ${q.answered != null || q.repairing ? `<aside class="game-learning-feedback ${q.correct ? 'is-correct' : 'is-wrong'}" aria-live="polite">
        <i class="fa-solid ${q.correct ? 'fa-circle-check' : 'fa-screwdriver-wrench'}" aria-hidden="true"></i>
        <div class="game-learning-feedback-copy">
          <span>${escapeHtml(q.repairing
            ? tr('games.feedback.tryAgain', 'Use the correction, then answer once more.')
            : q.correct
            ? tr('games.feedback.correct', 'Good answer.')
            : tr('games.feedback.wrong', 'Correct answer: {answer}', { answer: q.answer }))}</span>
          ${q.explanation ? `<small>${escapeHtml(q.explanation)}</small>` : ''}
          ${!q.correct && q.answer ? `<strong>${escapeHtml(q.answer)}</strong>` : ''}
        </div>
      </aside>
      ${q.answered != null ? `<button type="button" class="btn btn-primary game-feedback-next ui-ripple" data-game-act="${!q.correct && !q.repairAttempted ? 'repair-generated' : 'next-generated'}" data-generated-type="${escapeHtml(type)}">
        <span>${escapeHtml(!q.correct && !q.repairAttempted ? (t('practice.mixed.repairNow') || 'Repair now') : (t('practice.mixed.next') || 'Next step'))}</span><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
      </button>` : ''}` : ''}
      <div class="games-progressbar" role="progressbar" aria-valuemin="0" aria-valuemax="${game.items.length}" aria-valuenow="${game.index}">
        <span style="transform:scaleX(${Math.min(1, game.index / game.items.length).toFixed(3)})"></span>
      </div>
    </div>`;
  queueMicrotask(() => {
    if (q.answered != null) {
      host.querySelector('.game-feedback-next')?.focus();
      return;
    }
    if (typed && answerReady && !game.locked) {
      host.querySelector('[data-generated-typed-input]')?.focus();
      return;
    }
    if (q.repairing && answerReady && !game.locked) {
      host.querySelector('[data-generated-option]:not([disabled])')?.focus();
    }
  });
}

async function gradeGameItem(q, response, kind = 'choice') {
  const session = state;
  const attemptResult = await session?.attemptPromise;
  const attemptId = session?.attemptId || attemptResult?.attemptId;
  const itemId = q?.serverItemId || q?.item?.id || q?.id;
  if (!session || state !== session || !attemptId || !itemId) {
    throw new Error('game_attempt_required');
  }
  const requestKey = `${attemptId}:${itemId}:${kind}:${String(response ?? '')}`;
  const answerRequestId = pendingGameAnswerRequestId(session, requestKey);
  try {
    const result = await api('/api/games?action=answer', {
      method: 'POST',
      body: {
        ...courseContextRequestFields(session.courseContext),
        attemptId,
        itemId,
        requestId: answerRequestId,
        kind,
        response,
        language: session.language,
      },
    });
    if (state === session) session.pendingAnswerRequests.delete(requestKey);
    return result;
  } catch (error) {
    // Keep the logical request ID after an ambiguous failure. A retry of the
    // same answer must not consume a generated repair or append a duplicate.
    throw error;
  }
}

function applyGeneratedAnswer(root, type, game, q, response, result) {
  if (!state || generatedState(type) !== game || currentGeneratedItem(type) !== q) return;
  const correct = result?.correct === true;
  const wasRepairing = q.repairing === true;
  q.answered = response;
  q.correct = correct;
  q.repairing = false;
  q.repairAttempted = q.repairAttempted === true || wasRepairing;
  q.answer = String(result?.correctAnswer || '');
  q.explanation = String(result?.explanation || '');
  recordAnswerTrace({ kind: type === 'dictation-dash' ? 'typed' : 'choice', itemId: q.id, response });
  const scored = scoreGeneratedAnswer(correct, game.streak);
  game.score += scored.delta;
  game.streak = scored.streak;
  game.maxStreak = Math.max(game.maxStreak || 0, scored.streak || 0);
  if (correct) game.correct += 1;
  if (!correct) game.firstTryCorrect = false;
  game.feedbackShown = true;
  answerFeedbackFx(correct, game.streak);
  renderGenerated(root, type);
  if (!correct) shake(stage(root), { intensity: 4 }).catch(() => {});
}

function advanceGenerated(root, type) {
  const game = generatedState(type);
  const q = currentGeneratedItem(type);
  if (!game || q?.answered == null || state?.mode !== type) return;
  game.index += 1;
  game.locked = false;
  if (game.index >= game.items.length) endGenerated(root, type);
  else renderGenerated(root, type);
  const template = generatedTemplate(type);
  refocusAfterRender(stage(root), template.typed === true
    ? ['[data-generated-typed-input]:not([disabled])']
    : ['[data-generated-option]:not([disabled])', '[data-game-act="play-generated-audio"]:not([disabled])']);
}

function beginGeneratedRepair(root, type) {
  const game = generatedState(type);
  const q = currentGeneratedItem(type);
  if (!game || q?.answered == null || q.correct || q.repairAttempted || state?.mode !== type) return;
  q.answered = null;
  q.repairing = true;
  game.locked = false;
  renderGenerated(root, type);
}

async function onGeneratedOption(root, type, option) {
  const game = generatedState(type);
  const q = currentGeneratedItem(type);
  if (!game || !q || game.locked) return;
  if ((generatedNeedsAudio(type) || q.requiresAudio === true) && q.played !== true) {
    showToast(tr('games.soundPop.listenFirst', 'Play the audio first, then choose.'), 'info');
    return;
  }
  game.locked = true;
  renderGenerated(root, type);
  try {
    const result = await gradeGameItem(q, option, 'choice');
    applyGeneratedAnswer(root, type, game, q, option, result);
  } catch {
    if (!state || generatedState(type) !== game) return;
    game.locked = false;
    renderGenerated(root, type);
    showToast(tr('games.scoreSaveFailed', 'Could not check that answer. Try again.'), 'error');
  }
}

async function onGeneratedTyped(root, type, response = '') {
  const game = generatedState(type);
  const q = currentGeneratedItem(type);
  if (!game || !q || game.locked) return;
  if ((generatedNeedsAudio(type) || q.requiresAudio === true) && q.played !== true) {
    showToast(tr('games.soundPop.listenFirst', 'Play the audio first, then type what you heard.'), 'info');
    return;
  }
  const cleanResponse = String(response || '').replace(/\s+/g, ' ').trim();
  if (!cleanResponse) {
    showToast(tr('practice.mixed.responseRequired', 'Type an answer first.'), 'info');
    stage(root)?.querySelector('[data-generated-typed-input]')?.focus();
    return;
  }
  game.locked = true;
  renderGenerated(root, type);
  try {
    const result = await gradeGameItem(q, cleanResponse, 'typed');
    applyGeneratedAnswer(root, type, game, q, cleanResponse, result);
  } catch {
    if (!state || generatedState(type) !== game) return;
    game.locked = false;
    renderGenerated(root, type);
    showToast(tr('games.scoreSaveFailed', 'Could not check that answer. Try again.'), 'error');
  }
}

async function playGeneratedAudio(root, type = 'listening') {
  const game = generatedState(type);
  const q = currentGeneratedItem(type);
  if (!game || !q || game.playing) return;
  game.playing = true;
  renderGenerated(root, type);
  let settled = false;
  const finishPlayback = async () => {
    if (settled) return;
    settled = true;
    try {
      const evidenceSaved = await recordAudioPlaybackComplete(q.id || q.item?.id);
      if (!evidenceSaved || !state || generatedState(type) !== game) return;
      q.played = true;
      game.playCount += 1;
      game.listenedBeforeAnswer = true;
    } catch {
      if (state && generatedState(type) === game) {
        showToast(tr('games.scoreSaveFailed', 'Could not save playback. Play it again.'), 'error');
      }
    } finally {
      if (state && generatedState(type) === game) {
        game.playing = false;
        renderGenerated(root, type);
      }
    }
  };
  const failPlayback = () => {
    if (settled) return;
    settled = true;
    if (!state || generatedState(type) !== game) return;
    showToast(tr('karaoke.ttsError', 'Could not play audio.'), 'error');
    game.playing = false;
    renderGenerated(root, type);
  };
  try {
    state.audioHandle?.stop?.();
    const attemptResult = await state.attemptPromise;
    const attemptId = state.attemptId || attemptResult?.attemptId;
    if (Number(state?.challenge?.scoringVersion || 0) >= 3 && attemptId && q.id) {
      const secureResponse = await apiBinary('/api/game-audio', {
        attemptId,
        itemId: q.id,
        language: state.language,
        ...courseContextRequestFields(state.courseContext),
      }, { timeoutMs: 30000 });
      if (!state || generatedState(type) !== game) return;
      const secureHandle = await playAudioStream(secureResponse, {
        onEnd: () => { finishPlayback().catch(failPlayback); },
        onError: failPlayback,
      });
      if (!state || generatedState(type) !== game) {
        secureHandle?.stop?.();
        return;
      }
      state.audioHandle = secureHandle;
      if (!state || generatedState(type) !== game) return;
      if (!state.audioHandle) throw new Error('audio_playback_unavailable');
      return;
    }
    const template = generatedTemplate(type);
    let response = null;
    if (template.needsMusic) {
      if (mediaCapabilityEnabled('music')) {
        const startedAt = performance.now();
        try {
          response = await apiBinary('/api/media/music', {
            phrase: q.audioText || q.sentence || q.answer,
            language: state.language,
            level: state.level,
            ...courseContextRequestFields(state.courseContext),
            purpose: `game_${type}`,
            durationSeconds: 12,
            instrumental: true,
          }, { timeoutMs: 45000 });
          trackEvent('media_generation_result', {
            surface: 'games',
            feature: 'music',
            outcome: 'success',
            ...mediaResponseMeta(response, startedAt),
          });
        } catch (error) {
          trackEvent('media_audio_fallback', {
            surface: 'games',
            feature: 'music',
            failure_category: mediaFailureCategory(error),
            fallback_reason: 'tts_phrase',
            latency_ms: Math.round(performance.now() - startedAt),
          });
          showToast(t('activity.musicFallback') || 'Music is unavailable, so the exact phrase will play instead.', 'info');
        }
      } else {
        trackEvent('media_capability_blocked', { surface: 'games', feature: 'music', fallback_reason: 'tts_phrase' });
      }
    }

    const playPhrase = async () => {
      const phraseResponse = await apiBinary('/api/tts', {
        text: q.audioText || q.sentence || q.answer,
        language: state.language,
        latencyMode: 'low',
        ...courseContextRequestFields(state.courseContext),
      }, { timeoutMs: 30000 });
      if (!state || generatedState(type) !== game) return;
      const phraseHandle = await playAudioStream(phraseResponse, {
        onEnd: () => { finishPlayback().catch(failPlayback); },
        onError: failPlayback,
      });
      if (!state || generatedState(type) !== game) {
        phraseHandle?.stop?.();
        return;
      }
      if (!phraseHandle) throw new Error('audio_playback_unavailable');
      state.audioHandle = phraseHandle;
    };
    if (response) {
      const audioHandle = await playAudioStream(response, {
        onEnd: () => { playPhrase().catch(failPlayback); },
        onError: failPlayback,
      });
      if (!state || generatedState(type) !== game) {
        audioHandle?.stop?.();
        return;
      }
      if (!audioHandle) throw new Error('audio_playback_unavailable');
      state.audioHandle = audioHandle;
    } else {
      await playPhrase();
    }
  } catch {
    failPlayback();
  }
}

function endGenerated(root, type) {
  const game = generatedState(type);
  if (!game) return;
  const template = generatedTemplate(type);
  const accuracy = accuracyPercent(game.correct || 0, game.items.length);
  stage(root).innerHTML = summaryHTML({
    title: tr(template.completeTitle, template.fallbackCompleteTitle),
    body: tr(template.completeBody, template.fallbackCompleteBody, { n: game.items.length }),
    buttonLabel: tr('games.playAgain', 'Play again'),
    mode: type,
    source: sourceForMode(type),
  });
  awardCompletion(root, type, game.score, {
    combo: game.maxStreak || game.streak || 0,
    accuracy,
    source: sourceForMode(type),
    playCount: game.playCount || 0,
    firstTryCorrect: game.firstTryCorrect === true,
    listenedBeforeAnswer: game.listenedBeforeAnswer === true,
    feedbackShown: game.feedbackShown === true,
  });
}

async function resolvePrefs(params = {}) {
  const requested = parseCourseContextV3(params);
  try {
    const me = await api('/api/me', { method: 'GET', signal: _abort?.signal });
    const active = me?.activeTrack || {};
    return {
      language: requested.targetLanguage || active.targetLanguage || me?.activeTargetLanguage || me?.targetLanguage || 'en',
      nativeLanguage: requested.nativeLanguage || active.nativeLanguage || me?.nativeLanguage || 'es',
      level: normalizeLevel(requested.level || active.cefrLevel || me?.cefrLevel, DEFAULT_LEVEL),
    };
  } catch {
    return {
      language: requested.targetLanguage || window.__habla?.billing?.language || 'en',
      nativeLanguage: requested.nativeLanguage || 'es',
      level: normalizeLevel(requested.level, DEFAULT_LEVEL),
    };
  }
}

// Prefetch handoff: the router warms the games chunk and route CSS on hover;
// this primes the mount's first data request and hands the in-flight promise
// to loadArcadeState when the language still matches.
let prefetchedArcadeState = null;

function takePrefetchedArcadeState(language) {
  const cached = prefetchedArcadeState;
  prefetchedArcadeState = null;
  if (!cached || cached.language !== language) return null;
  return cached.promise.catch(() => null);
}

export async function prefetch(params = {}) {
  const language = parseCourseContextV3(params).targetLanguage
    || globalThis.window?.__habla?.billing?.language
    || 'en';
  try {
    const promise = api(`/api/games?action=state&language=${encodeURIComponent(language)}`, { method: 'GET', timeoutMs: 12000 });
    prefetchedArcadeState = { language, promise };
    await promise;
  } catch {
    prefetchedArcadeState = null;
  }
}

async function loadArcadeState(root) {
  const session = state;
  if (!session) return;
  try {
    const [arcade, rankings] = await Promise.all([
      takePrefetchedArcadeState(session.language)
        || api(`/api/games?action=state&language=${encodeURIComponent(session.language)}`, { method: 'GET', timeoutMs: 12000, signal: _abort?.signal }),
      api(`/api/game-rankings?language=${encodeURIComponent(session.language)}&period=weekly&mode=all`, { method: 'GET', auth: false, timeoutMs: 10000, signal: _abort?.signal }),
    ]);
    if (state !== session) return;
    state.arcade = {
      summary: arcade?.summary || arcadeFallbackSummary(),
      missions: arcade?.missions || [],
    };
    state.publicProfile = arcade?.publicProfile || null;
    state.leaderboard = rankings?.items || arcade?.leaderboard || [];
    state.rank = arcade?.rank || null;
  } catch {
    if (state !== session) return;
    state.arcade = { summary: arcadeFallbackSummary(), missions: [] };
    state.leaderboard = [];
    state.rank = null;
  }
  renderArcadePanels(root);
}

async function loadDeck(root, seq, params = {}) {
  // The mount chain used to be five sequential HTTP stages. Fire everything
  // concurrently with the last-cached language and hydrate panels in place;
  // if the resolved language differs from the cache, the language-scoped
  // fetches rerun once against the right track.
  const cachedLanguage = state.language;
  const prefsPromise = resolvePrefs(mergeCourseContextV3(state.courseContext, params));
  const arcadePromise = loadArcadeState(root);
  const vocabPromise = (async () => {
    try {
      return await api(`/api/vocab?status=all&limit=200&language=${encodeURIComponent(cachedLanguage)}`, { method: 'GET', signal: _abort?.signal });
    } catch {
      return null;
    }
  })();
  const recommendationsPromise = loadServerRecommendations();

  const prefs = await prefsPromise;
  state.language = prefs.language;
  state.nativeLanguage = prefs.nativeLanguage;
  state.level = prefs.level;
  state.courseContext = gamesCourseContext(state.courseContext, prefs);
  state.curriculum = state.curriculum
    ? { ...state.curriculum, ...curriculumFromCourseContext(state.courseContext, state.curriculum) }
    : curriculumFromCourseContext(state.courseContext, params);
  if (seq !== _loadSeq || !root.isConnected) return;

  let vocabResp = null;
  if (prefs.language !== cachedLanguage) {
    // The prefetched language-scoped data belongs to another track: refetch.
    await Promise.all([
      loadArcadeState(root),
      (async () => {
        try {
          vocabResp = await api(`/api/vocab?status=all&limit=200&language=${encodeURIComponent(state.language)}`, { method: 'GET', signal: _abort?.signal });
        } catch {
          vocabResp = null;
        }
      })(),
      loadServerRecommendations(),
    ]);
  } else {
    vocabResp = await vocabPromise;
    if (!await recommendationsPromise) updateRecommendations();
  }
  if (seq !== _loadSeq || !root.isConnected) return;
  const built = buildGameDeck(vocabResp?.items || [], state.language);
  state.deck = built.deck;
  state.source = built.source;
  state.savedCount = built.savedCount;
  renderStatus(root);
  renderModes(root);
  startMode(root, state.mode);
}

function bind(root) {
  // One first-gesture unlock per mount satisfies autoplay policies before
  // the first SFX schedules oscillators.
  root.addEventListener('pointerdown', unlockGameSfx, { once: true, capture: true, signal: _abort.signal });
  root.addEventListener('keydown', unlockGameSfx, { once: true, capture: true, signal: _abort.signal });
  root.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-generated-typed-form]');
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector('[data-generated-typed-input]');
    onGeneratedTyped(root, form.dataset.generatedType || state?.mode, input?.value || '');
  }, { signal: _abort.signal });
  root.addEventListener('click', (e) => {
    const modeBtn = e.target.closest('[data-game-mode]');
    if (modeBtn) {
      const modeId = modeBtn.dataset.gameMode;
      const recommendation = state.recommendations?.find((item) => item.targetId === modeId);
      if (recommendation) {
        state.courseContext = gamesCourseContext(mergeCourseContextV3(
          state.courseContext,
          recommendation.curriculum,
          recommendation.courseContext,
          recommendation.href,
        ), {
          language: state.language,
          nativeLanguage: state.nativeLanguage,
          level: state.level,
        });
      }
      if (recommendation?.curriculum?.topicId || state.courseContext?.topicId) {
        state.curriculum = {
          ...(state.curriculum || {}),
          ...recommendation.curriculum,
          ...curriculumFromCourseContext(state.courseContext, recommendation.curriculum || {}),
          learnerCopy: recommendation.learnerCopy || null,
        };
      }
      if (modeId === recommendedModeId()) {
        trackEvent('activity_recommendation_clicked', { surface: 'games', mode: modeId });
      }
      startMode(root, modeId);
      return;
    }
    const restart = e.target.closest('[data-game-act="restart"]');
    if (restart) {
      startMode(root, state.mode);
      return;
    }
    const memory = e.target.closest('[data-memory-id]');
    if (memory) {
      onMemoryCard(root, memory.dataset.memoryId);
      return;
    }
    const sprint = e.target.closest('[data-sprint-option]');
    if (sprint) {
      onSprintOption(root, sprint.dataset.sprintOption);
      return;
    }
    const generated = e.target.closest('[data-generated-option]');
    if (generated) {
      onGeneratedOption(root, generated.dataset.generatedType || state.mode, generated.dataset.generatedOption);
      return;
    }
    const visual = e.target.closest('[data-visual-option]');
    if (visual) {
      onVisualOption(root, visual.dataset.visualType || state.mode, visual.dataset.visualOption);
      return;
    }
    const token = e.target.closest('[data-token-id]');
    if (token) {
      onSentenceToken(root, token.dataset.tokenId);
      return;
    }
    const action = e.target.closest('[data-game-act]');
    if (!action) return;
    if (action.dataset.gameAct === 'sentence-undo') {
      const prompt = currentSentencePrompt();
      const last = prompt?.built?.pop();
      if (last) prompt.bank.push(last);
      renderSentence(root);
    } else if (action.dataset.gameAct === 'sentence-reset') {
      resetSentencePrompt(root);
    } else if (action.dataset.gameAct === 'sentence-check') {
      checkSentence(root);
    } else if (action.dataset.gameAct === 'sentence-repair') {
      resetSentencePrompt(root);
    } else if (action.dataset.gameAct === 'sentence-next') {
      advanceSentence(root);
    } else if (action.dataset.gameAct === 'play-generated-audio') {
      playGeneratedAudio(root, action.dataset.generatedType || state.mode);
    } else if (action.dataset.gameAct === 'repair-generated') {
      beginGeneratedRepair(root, action.dataset.generatedType || state.mode);
    } else if (action.dataset.gameAct === 'next-generated') {
      advanceGenerated(root, action.dataset.generatedType || state.mode);
    } else if (action.dataset.gameAct === 'next-visual') {
      advanceVisualRound(root, action.dataset.visualType || state.mode);
    } else if (action.dataset.gameAct === 'next-sprint') {
      advanceSprint(root);
    } else if (action.dataset.gameAct === 'enable-rankings') {
      updateRankingPreference(root, true);
    } else if (action.dataset.gameAct === 'disable-rankings') {
      updateRankingPreference(root, false);
    } else if (action.dataset.gameAct === 'play-sound-pop') {
      playSoundPopAudio(root);
    } else if (action.dataset.gameAct === 'play-feedback-audio') {
      playFeedbackAudio(root);
    } else if (action.dataset.gameAct === 'retry-save') {
      persistCompletion(root, state?.pendingCompletion);
    } else if (action.dataset.gameAct === 'retry-start') {
      startMode(root, state?.mode);
    } else if (action.dataset.gameAct === 'summary-chat') {
      navigate('talk', courseContextParamsV3(state.courseContext, { mode: 'text' }));
    } else if (action.dataset.gameAct === 'summary-voice') {
      navigate('talk', courseContextParamsV3(state.courseContext, { mode: 'voice' }));
    } else if (action.dataset.gameAct === 'summary-leagues') {
      navigate('leagues');
    }
  }, { signal: _abort.signal });

  // Keyboard play: 1–4 pick the visible answer options (or flip hidden
  // Memory cards); Enter/Space advances when a Next/repair button is showing
  // (only when focus is outside the stage, so native button/textarea
  // keyboard behavior is never hijacked). Digits share the text-entry guard:
  // typing "2" into the dictation input must never pop option two.
  root.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const host = stage(root);
    if (!host || !state?.mode) return;
    const active = document.activeElement;
    if (active && host.contains(active) && active.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (e.key >= '1' && e.key <= '4') {
      const index = Number(e.key) - 1;
      const option = host.querySelectorAll('[data-sprint-option]:not([disabled]), [data-generated-option]:not([disabled]), [data-visual-option]:not([disabled]), [data-memory-id]:not(.is-open)')[index];
      if (option) {
        e.preventDefault();
        option.click();
      }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (active && host.contains(active) && active.closest('button, input, textarea, select, a, summary')) return;
      const next = host.querySelector('.game-feedback-next, [data-game-act="sentence-next"], [data-game-act="sentence-repair"]');
      if (next) {
        e.preventDefault();
        next.click();
      }
    }
  }, { signal: _abort.signal });
}

export async function mount(root, params = {}) {
  _abort?.abort();
  _abort = new AbortController();
  const seq = ++_loadSeq;
  state = freshState(params);
  root.innerHTML = shellHTML();
  if (window.matchMedia?.('(max-width: 720px)').matches) root.querySelector('.games-progress-more')?.removeAttribute('open');
  // Hydrate the mode rail immediately; panels fill in as their data lands.
  renderModes(root);
  bind(root);
  pageEnter(root).catch(() => {});
  trackEvent('view_changed', { view: 'games' });
  try {
    await loadDeck(root, seq, params);
  } catch (err) {
    if (seq !== _loadSeq || !root.isConnected) return;
    const host = stage(root);
    host.innerHTML = '';
    host.appendChild(createErrorState({
      title: tr('games.loadFailedTitle', 'Could not load games'),
      message: tr('games.loadFailedBody', 'Check your connection and try again.'),
      onRetry: () => mount(root, params),
      variant: 'centered',
    }));
  }
}

export function unmount() {
  clearTimer();
  state?.audioHandle?.stop?.();
  _abort?.abort();
  _abort = null;
  _loadSeq++;
  state = null;
}

export const __gamesTest = {
  GAME_MODES: () => GAME_MODES.map((mode) => mode.id),
  BETA_GAME_MODES: () => [...BETA_GAME_MODES],
  learningProfiles: () => ({ ...GAME_LEARNING_PROFILES }),
  visualManifestEntries: () => Object.entries(GAME_VISUAL_MANIFEST).map(([key, value]) => ({ key, ...value })),
  semanticVisualKey,
  visualFor,
  getFallbackPack,
  normalizeVocabItems,
  validServerGameRecommendations,
  buildGameDeck,
  createMemoryRound,
  createImageQuestRound,
  createSoundPopRound,
  createSprintQuestions,
  createSentencePrompts,
  createLocalDrillItems,
  createChatQuestItems,
  createEchoRushItems,
  normalizeDrillItems,
  normalizeServerChallengeItems,
  isDictationCorrect,
  generatedPromptCopy,
  isSentenceCorrect,
  scoreSprintAnswer,
  scoreGeneratedAnswer,
  pendingGameAnswerRequestId,
  canAnswerVisualOption,
  visualFeedbackHTML,
  memoryFeedbackHTML,
  gameSourceLabelKey,
  shouldAwardGameCompletion,
  verifiedRunSummary,
  tokenizeSentence,
  shuffle,
  courseContextFromParams: (params) => freshState(params).courseContext,
  curriculumFromCourseContext,
  courseContextRequestFields,
  renderFixture: renderGamesFixture,
};
