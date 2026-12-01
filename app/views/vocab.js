// Vocab Smart Review - SM-2 scheduling stays on /api/vocab?action=review.

import { api, apiBinary } from '../api.js';
import { t } from '/i18n/index.js';
import { navigate } from '../router.js';
import { createSrsCard } from '../components/srsCard.js';
import { showToast } from '../components/toast.js';
import { skeletonHTML } from '../components/skeleton.js';
import { createErrorState } from '../components/errorState.js';
import { LANG_LIST } from '../components/langPicker.js';
import { playAudioStream } from '../lib/audio.js';
import { pageEnter, shake } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { ACTIVITY_CATALOG, buildActivityRecommendations } from '/lib/activity-catalog.js';
import { DEFAULT_LEVEL, friendlyCefrLevelLabel, normalizeLevel, validLevelOrNull } from '/lib/levels.js';
import { starterLabItems, starterSeedWords } from '/lib/starter-packs.js';
import {
  courseContextParamsV3,
  mergeCourseContextV3,
  parseCourseContextV3,
  resolveCourseReturnV3,
} from '../lib/courseContextV3.js';

const REVIEW_MODES = [
  { id: 'card', icon: 'fa-clone', key: 'vocab.mode.card', fallback: 'Card' },
  { id: 'cloze', icon: 'fa-keyboard', key: 'vocab.mode.cloze', fallback: 'Cloze' },
  { id: 'listen', icon: 'fa-headphones-simple', key: 'vocab.mode.listen', fallback: 'Listen' },
  { id: 'speak', icon: 'fa-microphone-lines', key: 'vocab.mode.speak', fallback: 'Speak' },
];
const LAB_LIMIT = 4;

let session = {
  cards: [],
  allCards: [],
  index: 0,
  reviewed: 0,
  xpEarned: 0,
  pendingSaves: 0,
  pendingQueueIds: new Set(),
  syncFailures: 0,
  reviewStartedTracked: false,
  mode: 'card',
  dueCount: 0,
  totalCount: 0,
  prefs: { language: 'en', nativeLanguage: 'es', level: DEFAULT_LEVEL },
  tracks: [],
  curriculum: null,
  courseContext: {},
  recommendations: [],
  lab: { items: [], busy: false, source: null },
  busy: false,
  recording: false,
  recorder: null,
  chunks: [],
  micStream: null,
  audioHandle: null,
  listenedCardKey: null,
  listenAttempts: {},
  repair: null,
};
let _viewAbort = null;
let _loadSeq = 0;

function tr(key, fallback, vars = {}) {
  const raw = t(key, vars) || fallback || key;
  return String(raw).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function vocabCourseContext(input = {}, prefs = null) {
  return mergeCourseContextV3(
    { source: 'vocab' },
    input,
    prefs ? {
      targetLanguage: prefs.language,
      nativeLanguage: prefs.nativeLanguage,
      level: prefs.level,
    } : {},
  );
}

function courseContextRequestFields(context = session.courseContext) {
  const normalized = parseCourseContextV3(context);
  return {
    ...normalized,
    courseSource: normalized.source || '',
    courseContext: normalized,
  };
}

function resetSession({ courseContext = {}, mode = session.mode || 'card' } = {}) {
  session.audioHandle?.stop?.();
  session.micStream?.getTracks?.().forEach((track) => track.stop());
  session = {
    cards: [],
    allCards: [],
    index: 0,
    reviewed: 0,
    xpEarned: 0,
    pendingSaves: 0,
    pendingQueueIds: new Set(),
    syncFailures: 0,
    reviewStartedTracked: false,
    mode,
    dueCount: 0,
    totalCount: 0,
    prefs: { language: 'en', nativeLanguage: 'es', level: DEFAULT_LEVEL },
    tracks: [],
    curriculum: null,
    courseContext: parseCourseContextV3(courseContext),
    recommendations: [],
    lab: { items: [], busy: false, source: null },
    busy: false,
    recording: false,
    recorder: null,
    chunks: [],
    micStream: null,
    audioHandle: null,
    listenedCardKey: null,
    listenAttempts: {},
    repair: null,
  };
}

function curriculumFromParams(params = {}) {
  const context = vocabCourseContext(params);
  const topicId = String(context.topicId || '').trim();
  if (!topicId) return null;
  return {
    topicId,
    lessonId: context.lessonId || null,
    chapterId: context.chapterId || null,
    contentId: context.contentId || null,
    contentVersion: context.contentVersion || null,
    topicTitle: params.topic || topicId,
    canDoId: context.canDoId || null,
    courseRunId: context.courseRunId || null,
    source: context.source || 'vocab',
    questStep: context.questStep || null,
    dialect: context.dialect || null,
    script: context.script || null,
  };
}

function isGuidedReview(curriculum = null) {
  return curriculum?.source === 'topic_quest'
    && curriculum?.questStep === 'review'
    && Boolean(curriculum?.topicId && curriculum?.lessonId && curriculum?.courseRunId);
}

export function guidedReviewDeck(dueCards = [], allCards = [], curriculum = null, limit = 5) {
  const due = Array.isArray(dueCards) ? dueCards : [];
  const topicId = String(curriculum?.topicId || '');
  if (!topicId) return due;
  const all = Array.isArray(allCards) ? allCards : [];
  const lessonId = String(curriculum.lessonId || '');
  const guided = isGuidedReview(curriculum);
  const matchesCourse = (card) => (
    String(card?.topicId || '') === topicId
    || (guided && lessonId && String(card?.sourceLessonId || '') === lessonId)
  );
  // Ordinary roadmap reviews stay on the requested due topic. Topic Quest may
  // also use a saved same-topic card, but never silently substitutes another
  // topic; an empty result activates the existing course-bound fallback card.
  const candidates = guided
    ? [...due.filter(matchesCourse), ...all.filter(matchesCourse)]
    : due.filter(matchesCourse);
  const seen = new Set();
  return candidates.filter((card) => {
    const key = String(card?.key || card?.id || card?.lemma || card?.word || '');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, Math.max(1, Math.min(10, Number(limit) || 5)));
}

function isStale(root, seq) {
  return seq !== _loadSeq || !root?.isConnected;
}

function normalizeText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clozeText(card) {
  const target = String(card?.lemma || card?.word || '').trim();
  const sentence = String(card?.exampleSentence || card?.sentence || '').trim();
  if (!target) return { prompt: sentence || '', answer: '' };
  const serverMasked = String(card?.maskedText || '').trim();
  if (serverMasked) return { prompt: serverMasked, answer: target };
  if (!sentence) return { prompt: '____', answer: target };
  const sentenceFolded = sentence.toLocaleLowerCase(card?.language || undefined);
  const targetFolded = target.toLocaleLowerCase(card?.language || undefined);
  const index = sentenceFolded.indexOf(targetFolded);
  const prompt = index >= 0
    ? `${sentence.slice(0, index)}____${sentence.slice(index + target.length)}`
    : `${sentence}  ____`;
  return { prompt, answer: target };
}

export function gradeFromScore(score) {
  const n = Number(score || 0);
  if (n >= 0.86) return 5;
  if (n >= 0.7) return 4;
  if (n >= 0.45) return 3;
  return 1;
}

export function buildReviewOptions(cards = [], index = 0, count = 4, language = '') {
  const current = cards[index] || {};
  const answer = String(current.lemma || current.word || '').trim();
  const options = [answer];
  for (const card of cards) {
    const word = String(card?.lemma || card?.word || '').trim();
    if (word && normalizeText(word) !== normalizeText(answer) && !options.includes(word)) {
      options.push(word);
    }
    if (options.length >= count) break;
  }
  const starter = starterSeedWords(current.language || language || 'en', Math.max(count * 2, 8));
  for (const word of starter) {
    if (options.length >= count) break;
    if (!options.includes(word)) options.push(word);
  }
  return options.slice(0, count);
}

export function deckHealth(dueCount = 0, totalCount = 0) {
  const total = Math.max(0, Number(totalCount) || 0);
  const due = Math.max(0, Number(dueCount) || 0);
  if (!total) return { pct: 0, state: 'empty' };
  const pct = Math.max(0, Math.min(100, Math.round(((total - due) / total) * 100)));
  const state = pct >= 90 ? 'strong' : pct >= 60 ? 'steady' : 'needsReview';
  return { pct, state };
}

function languageCode(value, fallback = 'en') {
  const raw = String(value || fallback || '').trim();
  return raw.slice(0, 5) || fallback || 'en';
}

function languageName(code) {
  const lang = LANG_LIST.find((item) => item.code === code);
  return lang?.name || lang?.english || String(code || '').toUpperCase();
}

function visibleLevelLabel(value) {
  const level = validLevelOrNull(value);
  return level ? friendlyCefrLevelLabel(level) : String(value || '');
}

export function vocabPrefsFromProfile(profile = null, cards = [], params = {}) {
  const active = profile?.activeTrack || {};
  const cardList = Array.isArray(cards) ? cards : [];
  const first = cardList.find((card) => card?.language || card?.cefrLevel || card?.difficulty) || {};
  const requested = parseCourseContextV3(params);
  return {
    language: languageCode(
      requested.targetLanguage || active.targetLanguage || profile?.activeTargetLanguage || profile?.targetLanguage || first.language,
      'en',
    ),
    nativeLanguage: languageCode(
      requested.nativeLanguage || active.nativeLanguage || profile?.nativeLanguage || profile?.nativeLanguageCode,
      'es',
    ),
    level: normalizeLevel(requested.level || active.cefrLevel || profile?.cefrLevel || first.cefrLevel || first.difficulty, DEFAULT_LEVEL),
  };
}

export function vocabApiUrl({ status = 'due', limit = 20, language = 'en' } = {}) {
  const qs = new URLSearchParams({
    status,
    limit: String(limit),
    language: languageCode(language, 'en'),
  });
  return `/api/vocab?${qs.toString()}`;
}

function vocabDecksFromProfile(profile = null, selectedLanguage = 'en') {
  const tracks = Array.isArray(profile?.tracks) ? profile.tracks : [];
  const active = profile?.activeTrack || {};
  const seen = new Set();
  return [
    active,
    ...tracks,
    { targetLanguage: selectedLanguage, cefrLevel: active.cefrLevel || profile?.cefrLevel || DEFAULT_LEVEL },
  ]
    .map((track) => ({
      language: languageCode(track?.targetLanguage, ''),
      level: normalizeLevel(track?.cefrLevel || profile?.cefrLevel, DEFAULT_LEVEL),
    }))
    .filter((track) => track.language && !seen.has(track.language) && seen.add(track.language));
}

function cardLanguage(card, fallback = session.prefs?.language || 'en') {
  return languageCode(card?.language, fallback);
}

function labSeedWords(cards = [], count = 8) {
  return (Array.isArray(cards) ? cards : [])
    .map((card) => String(card?.lemma || card?.word || '').trim())
    .filter(Boolean)
    .slice(0, count);
}

export function createLabRequestBody(
  cards = [],
  prefs = {},
  count = LAB_LIMIT,
  curriculum = null,
  courseContext = null,
) {
  const cardList = Array.isArray(cards) ? cards : [];
  const first = cardList[0] || {};
  const seedWords = labSeedWords(cardList);
  const contextFields = courseContext ? courseContextRequestFields(courseContext) : {};
  return {
    kind: 'vocab_enrichment',
    language: cardLanguage(first, prefs.language || 'en'),
    nativeLanguage: languageCode(prefs.nativeLanguage, 'es'),
    level: normalizeLevel(first.cefrLevel || first.difficulty || prefs.level, DEFAULT_LEVEL),
    ...contextFields,
    mode: seedWords.length ? 'word_lab' : 'starter_pack',
    ...(curriculum?.topicId ? {
      curriculum,
      topicId: curriculum.topicId,
      lessonId: curriculum.lessonId || null,
    } : {}),
    seedWords: seedWords.length ? seedWords : starterSeedWords(prefs.language || 'en', Math.max(4, count)),
    count,
  };
}

export function normalizeLabItems(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item, index) => {
      const answer = String(item?.answer || item?.word || '').trim();
      if (!answer) return null;
      return {
        id: String(item?.id || `lab-${index + 1}`),
        answer,
        prompt: String(item?.prompt || item?.nativeTranslation || answer).trim(),
        sentence: String(item?.sentence || item?.audioText || answer).trim(),
        nativeTranslation: String(item?.nativeTranslation || '').trim(),
        explanation: String(item?.explanation || '').trim(),
        difficulty: String(item?.difficulty || ''),
      };
    })
    .filter(Boolean)
    .slice(0, LAB_LIMIT);
}

function shellHTML() {
  return `
    <div class="vocab-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-5xl tw:min-w-0">
      <header class="vocab-header ui-page-header glass">
        <div>
          <span class="vocab-eyebrow"><i class="fa-solid fa-brain" aria-hidden="true"></i>${escapeHtml(tr('vocab.smartEyebrow', 'Smart Review'))}</span>
          <h1 data-i18n="vocab.title">Vocabulary</h1>
          <p class="muted" data-bind="vocab-subtitle">${escapeHtml(tr('vocab.smartSubtitle', 'Review with cards, cloze recall, listening, and speaking.'))}</p>
          <div class="vocab-deck-control" data-slot="vocab-deck"></div>
        </div>
        <figure class="vocab-hero-visual">
          <img src="/characters/sophia-256.webp" alt="${escapeHtml(tr('vocab.heroAlt', 'HablaYa tutor beside a vocabulary deck'))}" loading="lazy" decoding="async">
        </figure>
        <div class="vocab-stats">
          <div class="vocab-stat">
            <strong data-bind="vocab-due">0</strong>
            <span data-i18n="vocab.due">Due</span>
          </div>
          <div class="vocab-stat">
            <strong data-bind="vocab-total">0</strong>
            <span data-i18n="vocab.total">Total</span>
          </div>
        </div>
      </header>

      <section class="vocab-primary-review" aria-label="${escapeHtml(tr('vocab.reviewNow', 'Due now - 5 minute review'))}">
        <div class="vocab-mode-bar" data-slot="vocab-modes" aria-label="${escapeHtml(tr('vocab.modeLabel', 'Review mode'))}"></div>
        <section class="vocab-area" data-slot="card-area" tabindex="-1" aria-live="polite">
          ${skeletonHTML({ kind: 'block', height: '280px' })}
        </section>
      </section>

      <section class="ui-card vocab-health glass" data-slot="vocab-health" aria-live="polite"></section>

      <details class="vocab-explore ui-section-card">
        <summary>${escapeHtml(t('vocab.activities.title') || 'Explore more vocabulary practice')}</summary>
        <div class="vocab-explore-body">
          <section class="ui-card vocab-activity-hub glass" data-slot="vocab-activity-hub" aria-live="polite"></section>
          <section class="ui-card vocab-lab glass" data-slot="vocab-lab" aria-live="polite"></section>
        </div>
      </details>

      <footer class="vocab-footer">
        <p class="vocab-progress muted" data-bind="vocab-progress"></p>
      </footer>
    </div>`;
}

function renderDeckSelector(root) {
  const host = root.querySelector('[data-slot="vocab-deck"]');
  if (!host) return;
  const decks = session.tracks || [];
  if (decks.length <= 1) {
    host.innerHTML = `
      <span class="vocab-deck-pill">
        <i class="fa-solid fa-language" aria-hidden="true"></i>
        ${escapeHtml(tr('vocab.deckLabel', '{language} deck', { language: languageName(session.prefs.language) }))}
      </span>`;
    return;
  }
  host.innerHTML = `
    <label class="vocab-deck-picker">
      <span>${escapeHtml(tr('vocab.deckPicker', 'Deck'))}</span>
      <select data-vocab-deck aria-label="${escapeHtml(tr('vocab.deckPicker', 'Deck'))}">
        ${decks.map((deck) => `
          <option value="${escapeHtml(deck.language)}" ${deck.language === session.prefs.language ? 'selected' : ''}>
            ${escapeHtml(languageName(deck.language))} - ${escapeHtml(visibleLevelLabel(deck.level))}
          </option>`).join('')}
      </select>
    </label>`;
}

function renderModeControls(root) {
  const host = root.querySelector('[data-slot="vocab-modes"]');
  if (!host) return;
  host.innerHTML = REVIEW_MODES.map((mode) => `
    <button type="button" class="vocab-mode-btn ui-ripple ${session.mode === mode.id ? 'is-active' : ''}"
            data-vocab-mode="${mode.id}" aria-pressed="${session.mode === mode.id}">
      <i class="fa-solid ${mode.icon}" aria-hidden="true"></i>
      <span>${escapeHtml(tr(mode.key, mode.fallback))}</span>
    </button>
  `).join('');
}

function renderHealth(root) {
  const host = root.querySelector('[data-slot="vocab-health"]');
  if (!host) return;
  const health = deckHealth(session.dueCount, session.totalCount);
  const labelKey = `vocab.health.${health.state}`;
  const label = tr(labelKey, health.state === 'empty' ? 'Start your deck' : health.state === 'strong' ? 'Strong deck' : health.state === 'steady' ? 'Steady deck' : 'Review ready');
  host.innerHTML = `
    <div class="vocab-health-copy">
      <span class="vocab-eyebrow"><i class="fa-solid fa-chart-simple" aria-hidden="true"></i>${escapeHtml(tr('vocab.healthTitle', 'Deck health'))}</span>
      <strong>${escapeHtml(label)}</strong>
      <small>${escapeHtml(tr('vocab.healthBody', '{pct}% of your deck is not due right now.', { pct: health.pct }))}</small>
    </div>
    <div class="vocab-health-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${health.pct}">
      <span style="transform:scaleX(${(health.pct / 100).toFixed(3)})"></span>
    </div>`;
}

function catalogTitle(activity = {}) {
  return t(activity.titleKey) || activity.fallbackTitle || activity.targetId || activity.id;
}

function catalogReason(activity = {}) {
  return t(activity.reasonKey) || activity.fallbackReason || '';
}

function vocabularyActivities() {
  const recs = Array.isArray(session.recommendations) && session.recommendations.length
    ? session.recommendations
    : buildActivityRecommendations({
      surface: 'vocab',
      due: session.dueCount,
      totalVocab: session.totalCount,
      savedVocabCount: session.allCards.length,
      nextLesson: session.curriculum ? { curriculum: session.curriculum } : null,
      language: session.prefs.language,
      level: session.prefs.level,
      audioBoost: true,
    }, { surface: 'vocab', limit: 24 });
  const byId = new Map(recs.map((item) => [item.id, item]));
  return ACTIVITY_CATALOG
    .filter((activity) => activity.surface === 'vocab' || activity.vocabRelevant)
    .map((activity) => byId.get(activity.id) || {
      ...activity,
      score: 0,
    })
    .sort((a, b) => (b.score - a.score) || (a.order - b.order) || a.id.localeCompare(b.id));
}

function renderActivityHub(root) {
  const host = root.querySelector('[data-slot="vocab-activity-hub"]');
  if (!host) return;
  const activities = vocabularyActivities();
  const topId = activities[0]?.id || '';
  host.innerHTML = `
    <div class="vocab-activity-head">
      <div>
        <span class="vocab-eyebrow"><i class="fa-solid fa-layer-group" aria-hidden="true"></i>${escapeHtml(t('vocab.activities.eyebrow') || 'Vocabulary hub')}</span>
        <h2>${escapeHtml(t('vocab.activities.title') || 'Vocabulary games and activities')}</h2>
        <p>${escapeHtml(t('vocab.activities.body') || 'Review, listen, speak, and play with words ranked by your progress.')}</p>
      </div>
      <span class="vocab-activity-count">${activities.length}</span>
    </div>
    <div class="vocab-activity-grid">
      ${activities.map((activity) => `
        <button type="button" class="vocab-activity-card ui-ripple ${activity.id === topId ? 'is-recommended' : ''}"
                data-vocab-activity="${escapeHtml(activity.surface)}"
                data-vocab-target="${escapeHtml(activity.targetId)}"
                data-vocab-activity-id="${escapeHtml(activity.id)}">
          <span class="vocab-activity-icon" aria-hidden="true"><i class="fa-solid ${escapeHtml(activity.icon || 'fa-brain')}"></i></span>
          <span class="vocab-activity-copy">
            <strong>${escapeHtml(catalogTitle(activity))}</strong>
            <small>${escapeHtml(activity.id === topId ? (t('games.recommendedShort') || 'Next') : catalogReason(activity))}</small>
          </span>
          ${activity.audioEnhanced ? `<em>${escapeHtml(t('activity.audioEnhanced') || 'Audio-ready')}</em>` : ''}
        </button>
      `).join('')}
    </div>`;
  if (topId) {
    const top = activities[0];
    trackEvent('activity_recommendation_shown', { surface: 'vocab', mode: top.targetId, score: top.score || 0 });
  }
}

function renderLab(root) {
  const host = root.querySelector('[data-slot="vocab-lab"]');
  if (!host) return;
  const seed = session.allCards[0] || session.cards[0] || null;
  const seedWord = seed ? String(seed.lemma || seed.word || '').trim() : '';
  const results = session.lab.items.length
    ? `<div class="vocab-lab-results">
        ${session.lab.items.map((item, index) => `
          <article class="vocab-lab-card">
            <span class="vocab-lab-level">${escapeHtml(visibleLevelLabel(item.difficulty) || cardLanguage(seed))}</span>
            <strong>${escapeHtml(item.answer)}</strong>
            <p>${escapeHtml(item.sentence || item.prompt)}</p>
            ${item.explanation ? `<small>${escapeHtml(item.explanation)}</small>` : ''}
            <button type="button" class="btn btn-ghost-light ui-ripple" data-act="lab-save" data-lab-index="${index}">
              <i class="fa-solid fa-bookmark" aria-hidden="true"></i>
              <span>${escapeHtml(tr('vocab.lab.save', 'Save'))}</span>
            </button>
          </article>
        `).join('')}
      </div>`
    : `<div class="vocab-lab-empty">
        <i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i>
        <span>${escapeHtml(seedWord || tr('vocab.lab.noSeed', 'Your next useful phrase'))}</span>
      </div>`;
  host.innerHTML = `
    <div class="vocab-lab-head">
      <div>
        <span class="vocab-eyebrow"><i class="fa-solid fa-flask" aria-hidden="true"></i>${escapeHtml(tr('vocab.lab.eyebrow', 'Word Lab'))}</span>
        <h2>${escapeHtml(tr('vocab.lab.title', 'Generate smarter examples'))}</h2>
        <p>${escapeHtml(tr('vocab.lab.body', 'Turn saved words into fresh examples, clues, and speaking prompts.'))}</p>
        ${session.curriculum?.topicId ? `<div class="vocab-topic-chip"><i class="fa-solid fa-route" aria-hidden="true"></i><span>${escapeHtml(session.curriculum.topicTitle || session.curriculum.topicId)}</span></div>` : ''}
      </div>
      <button type="button" class="btn btn-primary ui-ripple" data-act="lab-generate" ${session.lab.busy ? 'disabled' : ''}>
        <i class="fa-solid ${session.lab.busy ? 'fa-spinner fa-spin' : 'fa-wand-magic-sparkles'}" aria-hidden="true"></i>
        <span>${escapeHtml(session.lab.busy ? tr('vocab.lab.loading', 'Building...') : tr('vocab.lab.cta', 'Build lab'))}</span>
      </button>
    </div>
    ${results}`;
}

function showEmpty(root, totalCount) {
  const area = root.querySelector('[data-slot="card-area"]');
  area?.classList.add('is-empty');
  const language = languageName(session.prefs.language);
  if (totalCount === 0) {
    area.innerHTML = `
      <div class="vocab-empty vocab-empty-compact glass">
        <span class="vocab-empty-icon" aria-hidden="true"><i class="fa-solid fa-comments"></i></span>
        <div class="vocab-empty-copy">
          <h2>${escapeHtml(tr('vocab.emptyTitleForLanguage', 'Your {language} vocabulary list is empty', { language }))}</h2>
          <p>${escapeHtml(tr('vocab.emptyBodyForLanguage', 'Useful {language} words appear here automatically as you chat or talk with the tutor.', { language }))}</p>
        </div>
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="open-chat">${escapeHtml(t('home.startChat') || 'Start a chat')}</button>
      </div>`;
  } else {
    area.innerHTML = `
      <div class="vocab-empty glass">
        <img src="/characters/lucas-256.webp" alt="${escapeHtml(tr('vocab.caughtUpImageAlt', 'HablaYa tutor celebrating a complete review deck'))}" loading="lazy" decoding="async">
        <h2 data-i18n="vocab.allCaughtTitle">All caught up</h2>
        <p data-i18n="vocab.allCaughtBody">Come back later - we'll let you know when more words are due.</p>
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="open-home">${escapeHtml(t('nav.home') || 'Home')}</button>
      </div>`;
  }
}

function showSummary(root) {
  const area = root.querySelector('[data-slot="card-area"]');
  const pending = session.pendingSaves > 0
    ? `<p class="muted" role="status">${escapeHtml(
        t('vocab.pendingReviews', { n: session.pendingSaves })
          || `${session.pendingSaves} review(s) waiting to sync; XP will update after sync.`,
      )}</p>`
    : '';
  const syncFailure = session.syncFailures > 0
    ? `<p class="vocab-sync-failure" role="alert">${escapeHtml(
        t('vocab.reviewSaveFailed') || "Couldn't save that review. Try again.",
      )}</p>`
    : '';
  area.innerHTML = `
    <div class="vocab-empty glass">
      <i class="fa-solid fa-trophy" aria-hidden="true"></i>
      <h2>${escapeHtml(t('vocab.summaryTitle') || 'Session complete!')}</h2>
      <p>${escapeHtml(t('vocab.summaryBody', { n: session.reviewed, xp: session.xpEarned }) || (`Reviewed ${session.reviewed} cards - +${session.xpEarned} XP`))}</p>
      ${pending}
      ${syncFailure}
      <div class="row" style="justify-content:center;gap:10px">
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="review-more">${escapeHtml(t('vocab.reviewMore') || 'Review more')}</button>
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="open-home">${escapeHtml(t('nav.home') || 'Home')}</button>
      </div>
    </div>`;
}

function renderCounters(root, due = session.dueCount, total = session.totalCount) {
  session.dueCount = due;
  session.totalCount = total;
  root.querySelector('[data-bind="vocab-due"]').textContent = String(Math.max(0, due));
  root.querySelector('[data-bind="vocab-total"]').textContent = String(total);
  root.querySelector('[data-bind="vocab-progress"]').textContent = session.cards.length
    ? `${Math.min(session.index + 1, session.cards.length)} / ${session.cards.length}`
    : '';
  renderHealth(root);
}

async function loadRecommendations() {
  try {
    const query = new URLSearchParams(courseContextParamsV3(session.courseContext, {
      language: session.prefs.language,
      recommendationLimit: '24',
    }));
    const resp = await api(`/api/next-action?${query.toString()}`, {
      method: 'GET',
      timeoutMs: 12000,
    });
    session.recommendations = Array.isArray(resp?.recommendations) ? resp.recommendations : [];
  } catch {
    session.recommendations = buildActivityRecommendations({
      surface: 'vocab',
      due: session.dueCount,
      totalVocab: session.totalCount,
      savedVocabCount: session.allCards.length,
      nextLesson: session.curriculum ? { curriculum: session.curriculum } : null,
      language: session.prefs.language,
      level: session.prefs.level,
      audioBoost: true,
    }, { surface: 'vocab', limit: 24 });
  }
}

async function loadAndStart(root, seq = _loadSeq, params = {}) {
  const me = await api('/api/me', { method: 'GET' }).catch(() => null);
  const requestedContext = mergeCourseContextV3(session.courseContext, params);
  const prefs = vocabPrefsFromProfile(me, [], requestedContext);
  session.courseContext = vocabCourseContext(requestedContext, prefs);
  const [data, all] = await Promise.all([
    api(vocabApiUrl({ status: 'due', limit: 20, language: prefs.language }), { method: 'GET' }).catch(() => null),
    api(vocabApiUrl({ status: 'all', limit: 200, language: prefs.language }), { method: 'GET' }).catch(() => null),
  ]);
  if (isStale(root, seq)) return;
  if (!data && !all) {
    const area = root.querySelector('[data-slot="card-area"]');
    area.innerHTML = '';
    area.appendChild(createErrorState({
      title: t('vocab.loadFailedTitle') || 'Could not load your vocabulary list',
      message: t('vocab.loadFailedBody') || 'Check your connection and try again.',
      onRetry: () => loadAndStart(root, seq, params),
      variant: 'centered',
    }));
    return;
  }
  const dueCount = data?.due ?? data?.total ?? 0;
  const totalCount = all?.total ?? 0;
  const dueCards = data?.items || [];
  session.allCards = all?.items || [];
  session.prefs = vocabPrefsFromProfile(me, [...session.allCards, ...dueCards], session.courseContext);
  session.courseContext = vocabCourseContext(session.courseContext, session.prefs);
  session.curriculum = session.curriculum
    ? {
        ...session.curriculum,
        ...curriculumFromParams({
          ...session.courseContext,
          topic: session.curriculum.topicTitle,
        }),
      }
    : curriculumFromParams(session.courseContext);
  session.cards = guidedReviewDeck(dueCards, session.allCards, session.curriculum);
  if (!session.cards.length && isGuidedReview(session.curriculum)) {
    const fallbackCard = await createGuidedReviewFallbackCard();
    if (isStale(root, seq)) return;
    if (fallbackCard) {
      session.cards = [fallbackCard];
      session.allCards = [fallbackCard, ...session.allCards];
    }
  }
  session.tracks = vocabDecksFromProfile(me, session.prefs.language);
  session.index = 0;
  session.reviewed = 0;
  session.xpEarned = 0;
  session.pendingSaves = 0;
  renderDeckSelector(root);
  renderCounters(root, dueCount, totalCount);
  if (dueCount > 0 && !session.reviewStartedTracked) {
    session.reviewStartedTracked = true;
    trackEvent('review_due_started', {
      surface: 'vocab',
      language: session.prefs.language,
      value: dueCount,
      source: session.curriculum?.source || 'vocab',
    });
  }
  await loadRecommendations();
  if (isStale(root, seq)) return;
  renderActivityHub(root);
  renderModeControls(root);
  renderLab(root);

  if (!session.cards.length) {
    showEmpty(root, totalCount);
    if (params.lab === 'word-lab') runLab(root);
    return;
  }

  showCurrentCard(root);
  if (params.lab === 'word-lab') runLab(root);
}

async function createGuidedReviewFallbackCard() {
  if (!isGuidedReview(session.curriculum)) return null;
  try {
    const lab = await api('/api/vocab?action=word_lab', {
      method: 'POST',
      offlineQueue: false,
      body: createLabRequestBody(
        [],
        session.prefs,
        1,
        session.curriculum,
        session.courseContext,
      ),
    });
    const starter = normalizeLabItems(lab?.items || [])[0];
    if (!starter?.answer) return null;
    const saved = await api('/api/vocab', {
      method: 'POST',
      offlineQueue: false,
      body: {
        word: starter.answer,
        lemma: starter.answer,
        language: session.prefs.language,
        ...courseContextRequestFields(session.courseContext),
        nativeTranslation: starter.nativeTranslation || starter.prompt || '',
        exampleSentence: starter.sentence || starter.answer,
        partOfSpeech: 'phrase',
        source: 'topic_quest',
        topicId: session.curriculum.topicId,
        lessonId: session.curriculum.lessonId,
        canDoId: session.curriculum.canDoId || null,
        courseRunId: session.curriculum.courseRunId,
        questStep: 'review',
      },
    });
    if (!saved?.ok || !saved?.key) return null;
    return {
      key: saved.key,
      word: starter.answer,
      lemma: starter.answer,
      language: session.prefs.language,
      nativeLanguage: session.prefs.nativeLanguage,
      nativeTranslation: starter.nativeTranslation || starter.prompt || '',
      exampleSentence: starter.sentence || starter.answer,
      partOfSpeech: 'phrase',
      cefrLevel: session.prefs.level,
      topicId: session.curriculum.topicId,
      sourceLessonId: session.curriculum.lessonId,
      courseRunId: session.curriculum.courseRunId,
      guidedFallback: true,
      maskedText: clozeText({
        lemma: starter.answer,
        language: session.prefs.language,
        exampleSentence: starter.sentence || starter.answer,
      }).prompt,
    };
  } catch {
    showToast(tr('vocab.courseReviewUnavailable', 'No reviewed vocabulary is ready for this lesson yet.'), 'info');
    return null;
  }
}

async function runLab(root) {
  if (session.lab.busy) return;
  const cards = session.allCards.length ? session.allCards : session.cards;
  const body = createLabRequestBody(
    cards,
    session.prefs,
    LAB_LIMIT,
    session.curriculum,
    session.courseContext,
  );
  session.lab.busy = true;
  renderLab(root);
  try {
    const resp = await api('/api/vocab?action=word_lab', {
      method: 'POST',
      body,
      timeoutMs: 30000,
    });
    session.lab.items = normalizeLabItems(resp?.items || []);
    session.lab.source = resp?.source || 'word_lab';
    if (!session.lab.items.length) throw new Error('empty_lab');
    trackEvent('vocab_lab_generated', { count: session.lab.items.length, source: session.lab.source });
  } catch (error) {
    if (session.curriculum?.topicId && error?.status === 409) {
      session.lab.items = [];
      session.lab.source = 'unavailable';
      showToast(tr('vocab.lab.courseUnavailable', 'No reviewed words are ready for this course topic yet.'), 'info');
      return;
    }
    const localItems = cards.length
      ? cards.slice(0, LAB_LIMIT).map((card, index) => ({
        id: `local-lab-${index}`,
        answer: card.lemma || card.word,
        prompt: card.nativeTranslation || card.translation || card.word,
        sentence: card.exampleSentence || card.sentence || card.lemma || card.word,
        nativeTranslation: card.nativeTranslation || card.translation || '',
        explanation: tr('vocab.lab.localFallback', 'Practice this word in a short sentence.'),
        difficulty: normalizeLevel(card.difficulty || card.cefrLevel, DEFAULT_LEVEL),
      }))
      : starterLabItems(session.prefs.language, LAB_LIMIT, session.prefs.level);
    session.lab.items = normalizeLabItems(localItems);
    session.lab.source = 'starter';
    showToast(tr('vocab.lab.fallback', 'Starter lab loaded.'), 'info');
  } finally {
    session.lab.busy = false;
    renderLab(root);
  }
}

async function saveLabItem(root, index) {
  const item = session.lab.items[Number(index)];
  if (!item) return;
  const sourceCard = session.allCards[0] || session.cards[0] || {};
  try {
    const result = await api('/api/vocab', {
      method: 'POST',
      body: {
        word: item.answer,
        lemma: item.answer,
        language: cardLanguage(sourceCard, session.prefs.language),
        ...courseContextRequestFields(session.courseContext),
        nativeTranslation: item.nativeTranslation || item.prompt,
        exampleSentence: item.sentence,
        partOfSpeech: 'phrase',
      },
    });
    if (result?.queued === true) {
      showToast(
        t('common.queueDeferred', { n: 1 }) || 'Saved on this device and waiting to sync.',
        'info',
      );
    } else {
      showToast(t('practice.mixed.saved') || 'Saved', 'success');
      trackEvent('vocab_lab_saved', { source: session.lab.source || 'unknown' });
    }
  } catch {
    showToast(t('vocab.reviewSaveFailed') || "Couldn't save that review. Try again.", 'error');
  }
  renderLab(root);
}

async function saveReview(root, card, grade, evidence = {}) {
  if (session.busy) return false;
  session.busy = true;
  const requestId = `vocab-review-${card?.key || card?.lemma || card?.word || 'card'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    .replace(/[^A-Za-z0-9._:-]/g, '-')
    .slice(0, 120);
  try {
    const result = await api('/api/vocab?action=review', {
      method: 'POST',
      body: {
        key: card.key,
        grade,
        mode: session.mode,
        language: card.language,
        ...courseContextRequestFields(session.courseContext),
        requestId,
        topicId: session.curriculum?.topicId || null,
        lessonId: session.curriculum?.lessonId || null,
        canDoId: session.curriculum?.canDoId || null,
        courseRunId: session.curriculum?.courseRunId || null,
        source: session.curriculum?.source || 'vocab',
        questStep: session.curriculum?.questStep || null,
        ...(evidence.attemptId ? { attemptId: evidence.attemptId } : {}),
        ...(typeof evidence.response === 'string' ? { response: evidence.response } : {}),
        ...(evidence.repair === true ? { repair: true } : {}),
      },
    });
    if (result?.repairRequired === true) {
      session.busy = false;
      return result;
    }
    const queued = result?.queued === true;
    session.reviewed++;
    session.index++;
    if (queued) {
      if (result.queueId !== null && result.queueId !== undefined) {
        session.pendingQueueIds.add(String(result.queueId));
      }
      session.pendingSaves = session.pendingQueueIds.size;
      showToast(
        t('vocab.reviewQueued') || 'Review saved on this device and waiting to sync.',
        'info',
      );
    } else {
      session.xpEarned += Number(result?.completion?.xpDelta ?? 2) || 0;
      trackEvent('review_due_completed', {
        surface: 'vocab',
        language: session.prefs.language,
        score: Math.max(0, Math.min(1, Number(grade) / 5)),
        topicId: result?.completion?.curriculumDelta?.topicId || card?.topicId || '',
        source: session.curriculum?.source || 'vocab',
      });
    }
    session.busy = false;
    renderCounters(
      root,
      queued ? session.dueCount : Math.max(0, session.dueCount - 1),
      session.totalCount,
    );
    try {
      window.dispatchEvent(new CustomEvent('habla:vocab-progressed', {
        detail: {
          remaining: Math.max(0, session.cards.length - session.index),
          graded: queued ? 0 : 1,
          queued,
        },
      }));
    } catch {}
    showCurrentCard(root);
    return result;
  } catch (error) {
    session.busy = false;
    trackEvent('activity_save_failed', {
      surface: 'vocab',
      language: session.prefs.language,
      reason: error?.code || error?.name || 'review_save_failed',
    });
    showToast(t('vocab.reviewSaveFailed') || "Couldn't save that review. Try again.", 'error');
    return false;
  }
}

function showCurrentCard(root) {
  session.audioHandle?.stop?.();
  session.audioHandle = null;
  const area = root.querySelector('[data-slot="card-area"]');
  area.innerHTML = '';
  renderModeControls(root);
  const card = session.cards[session.index];
  if (!card) {
    showSummary(root);
    return;
  }
  if (session.mode === 'card') return renderSrsMode(root, area, card);
  if (session.mode === 'cloze') return renderClozeMode(root, area, card);
  if (session.mode === 'listen') return renderListenMode(root, area, card);
  return renderSpeakMode(root, area, card);
}

function focusReviewArea(root, { scroll = false } = {}) {
  const area = root.querySelector('[data-slot="card-area"]');
  area?.focus?.({ preventScroll: true });
  if (scroll) {
    const reduced = document.documentElement.dataset.motion === 'reduced'
      || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    area?.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }
}

function renderSrsMode(root, area, card) {
  const srs = createSrsCard(card, async (grade) => saveReview(root, card, grade));
  area.appendChild(srs.el);
}

function renderReviewFrame(card, bodyHTML, { revealTarget = true } = {}) {
  return `
    <div class="vocab-smart-card glass">
      <div class="vocab-smart-top">
        <span>${escapeHtml((card.language || '').toUpperCase())}</span>
        <strong ${revealTarget ? '' : `aria-label="${escapeHtml(tr('vocab.answerHidden', 'Answer hidden until you respond'))}"`}>
          ${revealTarget ? escapeHtml(card.lemma || card.word || '') : '<span aria-hidden="true">••••</span>'}
        </strong>
        ${card.partOfSpeech ? `<em>${escapeHtml(card.partOfSpeech)}</em>` : ''}
      </div>
      ${bodyHTML}
    </div>`;
}

function renderClozeMode(root, area, card) {
  const cloze = clozeText(card);
  area.innerHTML = renderReviewFrame(card, `
    <div class="vocab-cloze">
      <p>${escapeHtml(tr('vocab.clozePrompt', 'Type the missing word.'))}</p>
      <strong>${escapeHtml(cloze.prompt)}</strong>
      <input class="vocab-cloze-input" data-slot="cloze-input" autocomplete="off" spellcheck="false"
             placeholder="${escapeHtml(tr('vocab.clozePlaceholder', 'Missing word'))}">
      <button type="button" class="btn btn-primary ui-ripple" data-act="cloze-check">
        <i class="fa-solid fa-check" aria-hidden="true"></i><span>${escapeHtml(t('games.check') || 'Check')}</span>
      </button>
    </div>`, { revealTarget: false });
  area.querySelector('[data-slot="cloze-input"]')?.focus();
}

function renderListenMode(root, area, card) {
  const cardKey = card.key || card.lemma || card.word;
  const challenge = session.listenAttempts?.[cardKey]?.challenge || null;
  const options = Array.isArray(challenge?.options) ? challenge.options : [];
  const listened = session.listenedCardKey === cardKey;
  area.innerHTML = renderReviewFrame(card, `
    <div class="vocab-listen">
      <p>${escapeHtml(tr('vocab.listenPrompt', 'Listen and choose the word you heard.'))}</p>
      <button type="button" class="btn btn-primary ui-ripple" data-act="listen-play" ${session.busy ? 'disabled' : ''}>
        <i class="fa-solid fa-volume-high" aria-hidden="true"></i>
        <span>${escapeHtml(tr('vocab.listenPlay', 'Play audio'))}</span>
      </button>
      <div class="sprint-options">
        ${options.map((option) => `
          <button type="button" class="sprint-option" data-vocab-option="${escapeHtml(option)}" ${session.busy || !listened ? 'disabled' : ''}>${escapeHtml(option)}</button>
        `).join('')}
      </div>
      ${!listened ? `<p class="muted" role="status">${escapeHtml(tr('vocab.listenFirst', 'Play the audio before choosing.'))}</p>` : ''}
    </div>`, { revealTarget: false });
}

function renderSpeakMode(root, area, card) {
  const target = String(card.exampleSentence || card.sentence || card.lemma || card.word || '').trim();
  area.innerHTML = renderReviewFrame(card, `
    <div class="vocab-speak">
      <p>${escapeHtml(tr('vocab.speakPrompt', 'Say it out loud and get pronunciation feedback.'))}</p>
      <strong>${escapeHtml(target)}</strong>
      <div class="vocab-smart-actions">
        <button type="button" class="btn btn-primary ui-ripple ${session.recording ? 'is-recording' : ''}" data-act="speak-record" ${session.busy ? 'disabled' : ''}>
          <i class="fa-solid fa-microphone-lines" aria-hidden="true"></i>
          <span>${escapeHtml(session.recording ? tr('vocab.speakStop', 'Stop') : tr('vocab.speakRecord', 'Record'))}</span>
        </button>
        <button type="button" class="btn btn-ghost-light ui-ripple" data-act="speak-skip" ${session.busy ? 'disabled' : ''}>
          ${escapeHtml(tr('vocab.speakSkip', 'Review as card'))}
        </button>
      </div>
    </div>`);
}

async function onClozeCheck(root) {
  const card = session.cards[session.index];
  const input = root.querySelector('[data-slot="cloze-input"]');
  const value = input?.value || '';
  const answer = clozeText(card).answer;
  const correct = normalizeText(value) === normalizeText(answer);
  const cardKey = String(card?.key || card?.lemma || card?.word || '');
  const repairing = session.repair?.mode === 'cloze' && session.repair.cardKey === cardKey;
  if (repairing) {
    if (!correct) {
      shake(root.querySelector('[data-slot="card-area"]'), { intensity: 4 }).catch(() => {});
      showToast(tr('vocab.repairAgain', 'Type the correction exactly once more.'), 'error');
      input?.focus();
      return;
    }
    const saved = await saveReview(root, card, 2, { repair: true });
    if (saved) session.repair = null;
    return;
  }
  if (!correct) {
    shake(root.querySelector('[data-slot="card-area"]'), { intensity: 5 }).catch(() => {});
    session.repair = { mode: 'cloze', cardKey, answer };
    showToast(`${tr('vocab.correctAnswer', 'Answer')}: ${answer}. ${tr('vocab.typeCorrection', 'Now type the correction.')}`, 'error');
    if (input) {
      input.value = '';
      input.placeholder = tr('vocab.typeCorrection', 'Type the correction');
      input.focus();
    }
    return;
  }
  await saveReview(root, card, 4);
}

async function playCurrentCard(root) {
  const card = session.cards[session.index];
  if (!card || session.busy) return;
  session.busy = true;
  showCurrentCard(root);
  try {
    const cardKey = card.key || card.lemma || card.word;
    let attempt = session.listenAttempts?.[cardKey] || null;
    if (!attempt) {
      attempt = await api('/api/vocab?action=listen_start', {
        method: 'POST',
        body: {
          key: card.key,
          language: card.language || session.prefs.language,
          ...courseContextRequestFields(session.courseContext),
          topicId: session.curriculum?.topicId || null,
          lessonId: session.curriculum?.lessonId || null,
          canDoId: session.curriculum?.canDoId || null,
          courseRunId: session.curriculum?.courseRunId || null,
          source: session.curriculum?.source || 'vocab',
          questStep: session.curriculum?.questStep || null,
        },
      });
      session.listenAttempts[cardKey] = attempt;
    }
    const res = await apiBinary('/api/vocab-audio', {
      attemptId: attempt.attemptId,
      itemId: attempt.challenge?.itemId,
      language: card.language || session.prefs.language,
      ...courseContextRequestFields(session.courseContext),
    }, { timeoutMs: 30000 });
    session.audioHandle = await playAudioStream(res, {
      onEnd: () => {
        session.listenedCardKey = cardKey || null;
        session.busy = false;
        showCurrentCard(root);
      },
    });
  } catch {
    session.busy = false;
    showToast(t('karaoke.ttsError') || 'Could not play audio.', 'error');
    showCurrentCard(root);
  }
}

async function onListenOption(root, option) {
  const card = session.cards[session.index];
  if (session.listenedCardKey !== (card?.key || card?.lemma || card?.word)) {
    showToast(tr('vocab.listenFirst', 'Play the audio before choosing.'), 'info');
    return;
  }
  const cardKey = card?.key || card?.lemma || card?.word;
  const attempt = session.listenAttempts?.[cardKey];
  if (!attempt?.attemptId) {
    showToast(tr('vocab.listenFirst', 'Play the audio before choosing.'), 'info');
    return;
  }
  const result = await saveReview(root, card, 4, {
    attemptId: attempt.attemptId,
    response: String(option || ''),
    repair: session.repair?.mode === 'listen' && session.repair.cardKey === cardKey,
  });
  if (result && result.correct === false) {
    session.repair = { mode: 'listen', cardKey };
    shake(root.querySelector('[data-slot="card-area"]'), { intensity: 5 }).catch(() => {});
    showToast(tr('vocab.listenRepair', 'Not quite. Listen again, then choose the correction.'), 'error');
    session.listenedCardKey = null;
    showCurrentCard(root);
  } else if (result?.correct === true) {
    session.repair = null;
  }
}

async function blobToBase64(blob) {
  const reader = new FileReader();
  return await new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function createRecordingBlob(recorder, chunks = []) {
  const parts = Array.isArray(chunks) ? chunks.filter(Boolean) : [];
  const chunkType = parts.find((part) => String(part?.type || '').trim())?.type;
  const mimeType = String(chunkType || recorder?.mimeType || '').trim();
  return mimeType ? new Blob(parts, { type: mimeType }) : new Blob(parts);
}

function recordingMimeForRequest(blob) {
  return String(blob?.type || '').split(';', 1)[0].trim().toLowerCase();
}

async function ensureMic() {
  if (session.micStream) return true;
  try {
    session.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return true;
  } catch {
    showToast(t('mirror.micDenied') || 'Microphone access is required.', 'error');
    return false;
  }
}

async function toggleSpeakRecording(root) {
  if (session.recording) {
    const recorder = session.recorder;
    const chunks = session.chunks || [];
    const blob = await new Promise((resolve) => {
      recorder.onstop = () => resolve(createRecordingBlob(recorder, chunks));
      try { recorder.stop(); } catch { resolve(null); }
    });
    session.recording = false;
    session.recorder = null;
    session.chunks = [];
    await scoreSpeak(root, blob);
    return;
  }
  if (typeof MediaRecorder !== 'function') {
    showToast(t('chat.micUnsupported') || 'Voice input is not available in this browser.', 'error');
    return;
  }
  if (!await ensureMic()) return;
  session.chunks = [];
  try {
    session.recorder = new MediaRecorder(session.micStream, { mimeType: 'audio/webm' });
  } catch {
    try { session.recorder = new MediaRecorder(session.micStream); } catch { return; }
  }
  session.recorder.ondataavailable = (e) => { if (e.data?.size > 0) session.chunks.push(e.data); };
  session.recorder.start(250);
  session.recording = true;
  showCurrentCard(root);
}

async function scoreSpeak(root, blob) {
  const card = session.cards[session.index];
  if (!blob || !blob.size || !card) {
    showCurrentCard(root);
    return;
  }
  const targetText = String(card.exampleSentence || card.sentence || card.lemma || card.word || '').trim();
  session.busy = true;
  showCurrentCard(root);
  try {
    const audioBase64 = await blobToBase64(blob);
    const result = await api('/api/pronunciation', {
      method: 'POST',
      body: {
        audioBase64,
        mime: recordingMimeForRequest(blob),
        targetText,
        language: card.language || session.prefs.language,
        requestId: crypto.randomUUID(),
        activityKind: 'vocab_pronunciation',
        ...courseContextRequestFields(session.courseContext),
      },
      timeoutMs: 30000,
    });
    const grade = gradeFromScore(result?.score || result?.overallScore || 0);
    const weakItems = (Array.isArray(result?.weakItems) ? result.weakItems : Array.isArray(result?.weakWords) ? result.weakWords : [])
      .map((item) => String(item?.word || item || '').trim())
      .filter(Boolean);
    const focusItem = String(result?.focus?.item || weakItems[0] || '').trim();
    if (focusItem && grade < 5) {
      showToast(`${tr('practice.activities.pronunciationTuneup.tag', 'Sound focus')}: ${focusItem}`, 'info');
    }
    session.busy = false;
    await saveReview(root, card, grade);
  } catch {
    session.busy = false;
    showToast(t('karaoke.scoreError') || 'Could not score audio.', 'error');
    showCurrentCard(root);
  }
}

function openVocabActivity(root, btn) {
  const surface = btn.dataset.vocabActivity || '';
  const target = btn.dataset.vocabTarget || '';
  const activityId = btn.dataset.vocabActivityId || '';
  const rec = vocabularyActivities().find((item) => item.id === activityId);
  const activityContext = vocabCourseContext(mergeCourseContextV3(
    session.courseContext,
    rec?.curriculum,
    rec?.courseContext,
    rec?.href,
  ), session.prefs);
  session.courseContext = activityContext;
  if (activityContext.topicId) {
    session.curriculum = {
      ...(session.curriculum || {}),
      ...(rec?.curriculum || {}),
      ...curriculumFromParams(activityContext),
    };
  }
  trackEvent('vocab_activity_opened', { surface, mode: target, score: rec?.score || 0 });
  if (rec) trackEvent('activity_recommendation_clicked', { surface: 'vocab', mode: target, score: rec.score || 0 });
  if (surface === 'vocab') {
    if (target === 'word-lab') {
      runLab(root);
      root.querySelector('[data-slot="vocab-lab"]')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (REVIEW_MODES.some((mode) => mode.id === target)) {
      session.mode = isGuidedReview(session.curriculum) ? 'listen' : target;
      renderActivityHub(root);
      if (session.cards.length && session.index < session.cards.length) {
        showCurrentCard(root);
        if (session.mode === 'listen') playCurrentCard(root);
        focusReviewArea(root, { scroll: true });
      } else {
        showEmpty(root, session.totalCount);
      }
    }
    return;
  }
  const params = courseContextParamsV3(activityContext, {
    ...(session.curriculum?.topicId ? {
      topic: session.curriculum.topicTitle || session.curriculum.topicId,
    } : {}),
  });
  if (surface === 'games') {
    navigate('games', { ...params, mode: target });
    return;
  }
  if (surface === 'practice') {
    navigate('practice', {
      ...params,
      scenario: target === 'mixed' ? 'mixed' : 'mixed',
      activity: target,
    });
  }
}

function bind(root, seq) {
  root.addEventListener('click', (e) => {
    const activity = e.target.closest('[data-vocab-activity]');
    if (activity) {
      openVocabActivity(root, activity);
      return;
    }
    const mode = e.target.closest('[data-vocab-mode]');
    if (mode) {
      session.mode = isGuidedReview(session.curriculum)
        ? 'listen'
        : mode.dataset.vocabMode || 'card';
      trackEvent('vocab_mode_changed', { mode: session.mode });
      showCurrentCard(root);
      if (session.mode === 'listen') playCurrentCard(root);
      focusReviewArea(root, { scroll: true });
      return;
    }
    const option = e.target.closest('[data-vocab-option]');
    if (option) {
      onListenOption(root, option.dataset.vocabOption);
      return;
    }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'open-chat') navigate('talk', courseContextParamsV3(session.courseContext, { mode: 'text' }));
    else if (act === 'open-home') {
      const destination = resolveCourseReturnV3(session.courseContext, 'today');
      navigate(destination.name, destination.params);
    }
    else if (act === 'review-more') {
      const courseContext = session.courseContext;
      const mode = session.mode;
      resetSession({ courseContext, mode });
      session.curriculum = curriculumFromParams(courseContext);
      loadAndStart(root, seq, courseContextParamsV3(courseContext));
    } else if (act === 'cloze-check') onClozeCheck(root);
    else if (act === 'listen-play') playCurrentCard(root);
    else if (act === 'speak-record') toggleSpeakRecording(root);
    else if (act === 'speak-skip') {
      session.mode = isGuidedReview(session.curriculum) ? 'listen' : 'card';
      showCurrentCard(root);
    } else if (act === 'lab-generate') {
      runLab(root);
    } else if (act === 'lab-save') {
      saveLabItem(root, btn.dataset.labIndex);
    }
  }, { signal: _viewAbort.signal });

  root.addEventListener('change', (e) => {
    const deck = e.target.closest('[data-vocab-deck]');
    if (!deck) return;
    const lang = languageCode(deck.value, session.prefs.language);
    trackEvent('vocab_deck_changed', { language: lang });
    navigate('vocab', courseContextParamsV3(
      mergeCourseContextV3(session.courseContext, { targetLanguage: lang }),
    ));
  }, { signal: _viewAbort.signal });
}

export async function mount(root, params = {}) {
  _viewAbort?.abort();
  _viewAbort = new AbortController();
  const seq = ++_loadSeq;
  const courseContext = vocabCourseContext(params);
  resetSession({ courseContext });
  session.curriculum = curriculumFromParams(courseContextParamsV3(courseContext, {
    topic: params.topic,
  }));
  if (isGuidedReview(session.curriculum)) {
    session.mode = 'listen';
  } else if (REVIEW_MODES.some((mode) => mode.id === params.mode)) {
    session.mode = params.mode;
  }
  root.innerHTML = shellHTML();
  if (params.lab === 'word-lab') root.querySelector('.vocab-explore')?.setAttribute('open', '');
  window.addEventListener('habla:offline-queue-result', (event) => {
    const results = Array.isArray(event?.detail?.results) ? event.detail.results : [];
    let changed = false;
    let failed = 0;
    for (const result of results) {
      if (!String(result?.url || '').startsWith('/api/vocab?action=review')) continue;
      const queueId = String(result?.queueId ?? '');
      if (!queueId || !session.pendingQueueIds.has(queueId)) continue;
      if (result.status === 'synced') {
        session.pendingQueueIds.delete(queueId);
        changed = true;
      }
      if (result.status === 'synced') {
        session.xpEarned += Math.max(0, Number(result.xpDelta) || 0);
      } else if (result.status === 'failed') {
        session.syncFailures += 1;
        failed += 1;
        changed = true;
      }
    }
    if (!changed) return;
    session.pendingSaves = session.pendingQueueIds.size;
    if (failed > 0) {
      showToast(t('vocab.reviewSaveFailed') || "Couldn't save that review. Try again.", 'error', {
        duration: 10000,
      });
    }
    if (session.index >= session.cards.length) showSummary(root);
  }, { signal: _viewAbort.signal });
  renderModeControls(root);
  renderHealth(root);
  renderActivityHub(root);
  renderLab(root);
  bind(root, seq);
  pageEnter(root).catch(() => {});
  trackEvent('vocab_opened', {});
  await loadAndStart(root, seq, params);
}

export function unmount() {
  _viewAbort?.abort();
  _viewAbort = null;
  _loadSeq++;
  resetSession();
  session.mode = 'card';
}

export const __vocabTest = {
  REVIEW_MODES: () => REVIEW_MODES.map((mode) => mode.id),
  vocabularyActivityIds: () => vocabularyActivities().map((activity) => activity.id),
  clozeText,
  gradeFromScore,
  buildReviewOptions,
  guidedReviewDeck,
  deckHealth,
  vocabPrefsFromProfile,
  vocabApiUrl,
  createLabRequestBody,
  normalizeLabItems,
  courseContextFromParams: vocabCourseContext,
  curriculumFromParams,
  courseContextRequestFields,
  createRecordingBlob,
  recordingMimeForRequest,
};
