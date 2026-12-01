// Today / Daily Hub — first thing users see when they open the app.
//
// 2026 redesign — three zones, one prescriptive next action.
//
//   Zone 1 — One Big CTA: a single ranked next-action card. Persona
//            portrait + headline + "Start speaking" button. No carousel,
//            no four competing tiles — pick the best thing and lead with it.
//
//   Zone 2 — Today's loop: daily goal + course reviews due + course
//            completion, in a thin row. Streak stays in the greeting so
//            the dashboard does not repeat the same signal.
//
//   Zone 3 — "More for today": optional word, phrase, and tutor insight
//            behind one progressive-disclosure control.
//
// A 1-line "tutor tip" strip surfaces above Zone 1 when the system has a
// proactive suggestion (e.g. "you stumbled on subjunctive yesterday — drill?").
// Dismissible, max one per day.

import { api, apiBinary } from '../api.js';
import { loadLearnerProfile, getCachedLearnerProfilePrefs } from '../lib/profilePrefs.js';
import { t, getLang } from '/i18n/index.js';
import { navigate } from '../router.js';
import { createGoalRing } from '../components/goalRing.js';
import { skeletonHTML } from '../components/skeleton.js';
import { createErrorState } from '../components/errorState.js';
import { createEmptyState } from '../components/emptyState.js';
import { normalizeProgressSummary } from '../lib/skillProfile.js';
import { createSparkline } from '../components/sparkline.js';
import { showToast } from '../components/toast.js';
import { openModal } from '../components/modal.js';
import { mountPlacement, unmountPlacement } from './placement.js';
import { partnerPromosHTML } from '../components/partnerPromos.js';
import { staggerCards, pageEnter, floatXP, celebrate } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { nonCritical } from '../lib/errors.js';
import { DEFAULT_LEVEL, friendlyCefrLevelLabel, isValidLevel } from '/lib/levels.js';
import { getStoredPersona, getPersona } from '../lib/personas.js';
import { chooseNextAction } from '/lib/next-action-policy.js';
import { playAudioStream } from '../lib/audio.js';
import { dashboardImageForAction } from '../lib/visualMedia.js';
import { currentUser } from '../auth.js';
import { courseCompletionPercent, dueCourseReviewCount } from '../lib/dashboardSummary.js';
import {
  completePlacementPrompt,
  dismissPlacementPrompt,
  markPlacementPromptShown,
  shouldShowPlacementPrompt,
} from '../lib/placementPromptState.js';
import {
  claimSupporterDonation,
  dismissHomeSupportBanner,
  getSupporterStatus,
  homeSupportBannerHTML,
  openSupportPage,
  supportImpactCardHTML,
  shouldShowHomeSupportBanner,
} from '../lib/supporter.js';

// Streak day thresholds that unlock a celebration card. We only celebrate
// the FIRST time a user crosses each threshold (tracked via localStorage).
const STREAK_MILESTONES = [3, 7, 14, 30, 60, 100, 200, 365];

const LS_LAST_LEVEL     = 'habla:lastSeenLevel';
const LS_LAST_MILESTONE = 'habla:lastCelebratedStreak';
const LS_TIP_DISMISSED  = 'habla:lastDismissedTip'; // YYYY-MM-DD
const PLAN_READY_KEY = 'habla.activation.planReady';
const PLAN_READY_TTL_MS = 60 * 60 * 1000;

// Module-scoped state used across renders inside one mount. Reset by
// `resetState()` at the top of every `mount()` so a previous tab's
// reentry guards and stale component refs don't carry over into the next
// session.
const STATE = {
  progress: null,
  vocab: null,
  vocabAll: null,
  conversations: null,
  prompts: null,
  nextAction: null,
  activationPlanReady: null,
  topicQuest: null,
  topicQuestShown: false,
  // Tracks which API fetches rejected during the current loadAll, so
  // individual cards can render a "couldn't load" inline state instead of
  // silently showing zeros / empties.
  loadErrors: {},
};

let homeSnapshot = null;
const snapshotFields = ['progress', 'vocab', 'vocabAll', 'conversations', 'prompts', 'nextAction'];
if (typeof window !== 'undefined') window.addEventListener('habla:profile-invalidated', () => { homeSnapshot = null; });

let _mountAbort = null;
let _loadSeq = 0;

function isStale(root, seq) {
  return seq !== _loadSeq || !root?.isConnected;
}

function resetState() {
  STATE.progress = null;
  STATE.vocab = null;
  STATE.vocabAll = null;
  STATE.conversations = null;
  STATE.prompts = null;
  STATE.nextAction = null;
  STATE.activationPlanReady = null;
  STATE.topicQuest = null;
  STATE.topicQuestShown = false;
  STATE.loadErrors = {};
}

function consumePlanReadyActivation() {
  try {
    const raw = localStorage.getItem(PLAN_READY_KEY);
    if (!raw) return null;
    localStorage.removeItem(PLAN_READY_KEY);
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    if (Date.now() - Number(data.ts || 0) > PLAN_READY_TTL_MS) return null;
    return {
      targetLanguage: data.targetLanguage || '',
      nativeLanguage: data.nativeLanguage || '',
      level: data.level || '',
      goal_count: Number(data.goal_count || 0),
    };
  } catch {
    return null;
  }
}

// Localized starter phrases for users without learned vocab yet. Used by the
// Word-of-the-Day card as the "cold-start" fallback so the slot is never empty.
const STARTER_PHRASES = {
  es: { word: 'Hola', native: 'Hello', example: 'Hola, ¿cómo estás?', ipa: '/ˈo.la/' },
  en: { word: 'Hello', native: 'Hola', example: 'Hello, how are you?', ipa: '/həˈloʊ/' },
  pt: { word: 'Olá', native: 'Hello', example: 'Olá, tudo bem?', ipa: '/oˈla/' },
  fr: { word: 'Bonjour', native: 'Hello', example: 'Bonjour, comment ça va?', ipa: '/bɔ̃.ʒuʁ/' },
  it: { word: 'Ciao', native: 'Hi', example: 'Ciao, come stai?', ipa: '/ˈtʃa.o/' },
  de: { word: 'Hallo', native: 'Hello', example: 'Hallo, wie geht es dir?', ipa: '/ˈhaːloː/' },
  nl: { word: 'Hallo', native: 'Hello', example: 'Hallo, hoe gaat het?', ipa: '/ɦɑˈloː/' },
  pl: { word: 'Cześć', native: 'Hello', example: 'Cześć, jak się masz?', ipa: '/t͡ʂɛɕt͡ɕ/' },
  ru: { word: 'Привет', native: 'Hello', example: 'Привет, как дела?', ipa: '/prʲɪˈvʲet/' },
  tr: { word: 'Merhaba', native: 'Hello', example: 'Merhaba, nasılsın?', ipa: '/meɾ.haˈba/' },
  ar: { word: 'مرحبًا', native: 'Hello', example: 'مرحبًا، كيف حالك؟', ipa: '/mar.ħa.ban/' },
  hi: { word: 'नमस्ते', native: 'Hello', example: 'नमस्ते, आप कैसे हैं?', ipa: '/nə.məs.teː/' },
  id: { word: 'Halo', native: 'Hello', example: 'Halo, apa kabar?', ipa: '/ˈhalo/' },
  ja: { word: 'こんにちは', native: 'Hello', example: 'こんにちは、お元気ですか？', ipa: '/koɰ̃.ni.tɕi.wa/' },
  ko: { word: '안녕하세요', native: 'Hello', example: '안녕하세요, 잘 지내세요?', ipa: '/an.njʌŋ.ha.se.jo/' },
  zh: { word: '你好', native: 'Hello', example: '你好，你好吗？', ipa: '/ni˨˩˦ xau˨˩˦/' },
};

// Curated daily phrases (one per day-of-year mod 7). Localized via i18n with
// a baked-in fallback so the card never goes blank.
const DAILY_PHRASE_KEYS = [
  'home.dailyPhrase.0',
  'home.dailyPhrase.1',
  'home.dailyPhrase.2',
  'home.dailyPhrase.3',
  'home.dailyPhrase.4',
  'home.dailyPhrase.5',
  'home.dailyPhrase.6',
];
const DAILY_PHRASE_FALLBACKS = [
  { phrase: 'No pain, no gain.', literal: 'Without pain, no reward.', tip: 'Common in motivational contexts; emphasizes effort over comfort.' },
  { phrase: 'Más vale tarde que nunca.', literal: 'Better late than never.', tip: 'Used when something arrives delayed but still appreciated.' },
  { phrase: 'A quien madruga, Dios le ayuda.', literal: 'God helps those who rise early.', tip: 'Praises early risers and proactive people.' },
  { phrase: 'En boca cerrada no entran moscas.', literal: 'Flies don\'t enter a closed mouth.', tip: 'A reminder that staying quiet sometimes prevents trouble.' },
  { phrase: 'Querer es poder.', literal: 'To want is to be able.', tip: 'A motivational phrase: willpower makes things possible.' },
  { phrase: 'No hay mal que por bien no venga.', literal: 'Every cloud has a silver lining.', tip: 'Used to comfort; suggests good things follow setbacks.' },
  { phrase: 'A mal tiempo, buena cara.', literal: 'A good face for bad times.', tip: 'Stay positive when things go wrong.' },
];

function shellHTML() {
  return `
    <div class="home-shell home-shell-2026 home-shell-v2 tw:mx-auto tw:w-full tw:max-w-7xl tw:min-w-0 tw:pb-8">
      <!-- Compact learner context. Detailed mastery and history live in You. -->
      <section class="ui-card home-greeting ui-tilt" data-slot="greeting" aria-label="${t('home.greetingLabel') || 'Welcome'}">
        ${skeletonHTML({ kind: 'block', height: '120px' })}
      </section>

      <div class="home-milestone-slot" data-slot="milestone" hidden></div>
      <aside class="conversation-starter-slot" data-slot="conversation-starter" hidden></aside>

      <!-- Placement prompt slot kept for compatibility; the current UX is a
           cadence-controlled modal for legacy/self-rated learners. -->
      <aside class="placement-banner-slot" data-slot="placement-banner" hidden></aside>

      <!-- One ranked learning decision. -->
      <section class="ui-card home-next glass ui-tilt" data-slot="next" aria-labelledby="home-next-title">
        ${skeletonHTML({ kind: 'block', height: '220px' })}
      </section>

      <!-- Compact daily status: goal + course reviews due + course progress. -->
      <section class="home-loop home-loop-v2" aria-label="${t('home.todaysLoop') || "Today's loop"}">
        <div class="loop-cell loop-goal ui-tilt" data-slot="loop-goal"
             role="group" aria-label="${t('home.loop.goalLabel') || 'Daily XP goal'}">
          ${skeletonHTML({ kind: 'circle', count: 1, width: '56px', height: '56px' })}
        </div>
        <div class="loop-cell loop-vocab loop-reviews ui-tilt" data-slot="loop-reviews"
             role="group" aria-label="${t('learn.library.due') || 'Reviews due'}">
          ${skeletonHTML({ kind: 'block', height: '56px' })}
        </div>
        <div class="loop-cell loop-vocab loop-course ui-tilt" data-slot="loop-course"
             role="group" aria-label="${t('nav.learn') || 'Course progress'}">
          ${skeletonHTML({ kind: 'block', height: '56px' })}
        </div>
      </section>

      <aside class="support-impact-slot" data-slot="support-impact" hidden></aside>
      ${partnerPromosHTML()}

      <!-- Tutor tip lives above the fold: the lapsed-user nudge it carries was
           previously buried inside the collapsed More fold, invisible to the
           exact users it addresses. -->
      <aside class="tutor-tip-strip" data-slot="tutor-tip" hidden role="status" aria-live="polite"></aside>

      <!-- Secondary discovery and account prompts stay available without
           competing with the recommended action above. -->
      <details class="home-more ui-card glass">
        <summary class="home-more-summary ui-ripple ui-haptic-press">
          <span class="home-more-summary-icon" aria-hidden="true"><i class="fa-solid fa-compass"></i></span>
          <span class="home-more-summary-copy">
            <strong>${t('nav.more') || 'More'}</strong>
            <small>${t('home.discoverLabel') || 'Discover'}</small>
          </span>
          <i class="fa-solid fa-chevron-down home-more-chevron" aria-hidden="true"></i>
        </summary>
        <div class="home-more-content">
          <section class="ui-card home-topic-quest glass" data-slot="topic-quest" hidden></section>
          <aside class="fresh-start-slot" data-slot="fresh-start" hidden></aside>
          <aside class="support-banner-slot" data-slot="support-banner" hidden></aside>

          <section class="home-discover" aria-labelledby="home-discover-title">
            <h2 id="home-discover-title" class="sr-only">${t('home.discoverLabel') || 'Discover'}</h2>
            <article class="ui-card home-card home-word ui-tilt" data-slot="word-of-day">
              ${skeletonHTML({ kind: 'block', height: '160px' })}
            </article>
            <article class="ui-card home-card home-phrase ui-tilt" data-slot="daily-phrase">
              ${skeletonHTML({ kind: 'block', height: '160px' })}
            </article>
            <article class="ui-card home-card home-scenario ui-tilt" data-slot="scenario-card" hidden></article>
          </section>
        </div>
      </details>
    </div>`;
}

// ---------- Zone 1: next action ----------

// Keep the offline/API-failure path on the same pure policy used by
// /api/next-action so evidence always produces the same next action.
function rankNextAction({ conversations, vocab, lessons, progress, prompts, activationPlanReady }) {
  const summary = progress?.summary || progress || {};
  return chooseNextAction({
    activationPlanReady,
    progress: summary,
    vocab: vocab || {},
    prompt: prompts?.prompts?.[0] || null,
    lastConversation: conversations?.items?.[0] || null,
    correctness: summary.correctness || null,
    track: prompts?.track || summary.track || {},
    nextLesson: summary.path?.nextLesson || lessons?.next || null,
  });
}

function personaPortrait(persona) {
  if (persona?.portrait) {
    return `<img class="next-portrait-img" src="${persona.portrait}"
              srcset="${persona.portrait} 1x, ${persona.portrait2x || persona.portrait} 2x"
              width="320" height="320"
              alt="${escapeHtml(persona.name || '')}" loading="eager" decoding="async" fetchpriority="high">`;
  }
  return `<i class="fa-solid fa-graduation-cap" aria-hidden="true"></i>`;
}

// First-conversation strip — when the learner has never talked and the
// primary action points somewhere other than Talk, keep the two flagship
// entry points (speak / type) one visible tap away instead of hidden behind
// the collapsed disclosure.
function firstConversationStrip(action) {
  if (String(action?.primary?.href || '').startsWith('#talk')) return '';
  const total = Number(STATE.conversations?.total ?? STATE.conversations?.items?.length ?? 0);
  if (Number.isFinite(total) && total > 0) return '';
  if (STATE.conversations == null) return '';
  return `
    <div class="next-first-talk">
      <i class="fa-solid fa-comment-dots" aria-hidden="true"></i>
      <span>${escapeHtml(t('home.firstTalkStrip') || 'New here? Your tutor is ready — speak or type.')}</span>
      <a href="#talk?mode=voice" data-act="next-primary" data-action-kind="first-talk">
        <i class="fa-solid fa-microphone" aria-hidden="true"></i>
        <span>${escapeHtml(t('home.next.speak') || 'Speak')}</span>
      </a>
      <a href="#talk?mode=text" data-act="next-secondary" data-action-kind="first-talk">
        <i class="fa-solid fa-keyboard" aria-hidden="true"></i>
        <span>${escapeHtml(t('home.next.type') || 'Type')}</span>
      </a>
    </div>`;
}

function renderNextActionCard(host, action, persona) {
  if (!host) return;
  const accent = persona?.color || '';
  const visual = dashboardImageForAction(action?.kind);
  host.style.setProperty('--persona-accent', accent || 'var(--brand-1, #4361ee)');

  // Or-do-something-else chips — small, secondary, scoped per action kind.
  const altChips = [];
  if (action.kind !== 'vocab')      altChips.push({ label: t('home.next.altVocab')     || 'Review words', href: '#vocab', icon: 'fa-brain' });
  if (action.kind !== 'first-talk') altChips.push({ label: t('home.next.altPractice')  || 'Practice scenario', href: '#practice', icon: 'fa-puzzle-piece' });
  altChips.push({
    label: t('home.next.altPath') || 'Open path',
    href: '#learn',
    icon: 'fa-route',
  });
  const curriculum = action.curriculum || null;
  const learnerCopy = action.learnerCopy || null;
  const beginner = String(action.analytics?.level || curriculum?.level || courseSummary().track?.level || courseSummary().cefrLevel || '').toUpperCase() === 'A0';
  host.dataset.beginner = String(beginner);
  const estimatedMinutes = Number(action.estimatedMinutes);
  const skillLabels = (curriculum?.skillTargets || []).slice(0, 3).map((skill) => t(`progress.skill.${skill}`) || skill);
  const missionText = curriculum?.missionRequirements
    ? `${t('progress.courseMissions') || 'Topic mission checklist'}: ${t('progress.courseMission.lesson') || 'Lesson'} ${curriculum.missionRequirements.lesson ?? 1}, ${t('progress.courseMission.voice') || 'Voice'} ${curriculum.missionRequirements.voice ?? 1}, ${t('progress.courseMission.practice') || 'Practice'} ${curriculum.missionRequirements.practice ?? 1}`
    : '';

  host.innerHTML = `
    <div class="next-card-row">
      <div class="next-portrait" aria-hidden="true">
        ${personaPortrait(persona)}
      </div>
      <div class="next-body">
        <h2 id="home-next-title" class="next-title">${escapeHtml(action.title)}</h2>
        ${action.sub ? `<p class="next-sub">${escapeHtml(action.sub)}</p>` : ''}
        ${beginner ? `<p class="next-sub next-beginner-support">${escapeHtml(t('home.next.beginnerSupport') || 'A few words at a time. Listen first, then try with help.')}${Number.isFinite(estimatedMinutes) && estimatedMinutes > 0 ? ` · ${Math.ceil(estimatedMinutes)} ${escapeHtml(t('common.minutesShort') || 'min')}` : ''}</p>` : ''}
        ${curriculum?.topicId ? `
          <div class="next-curriculum-strip">
            <span><i class="fa-solid fa-route" aria-hidden="true"></i>${escapeHtml(learnerCopy?.title || curriculum.topicTitle || curriculum.topicId)}</span>
            ${!beginner && skillLabels.length ? `<span>${escapeHtml(skillLabels.join(' / '))}</span>` : ''}
            ${!beginner && missionText ? `<span>${escapeHtml(missionText)}</span>` : ''}
          </div>` : ''}
        <div class="next-actions">
          <a class="btn-next-primary ui-ripple ui-haptic-press" href="${action.primary.href}" data-act="next-primary" data-action-kind="${escapeHtml(action.kind)}">
            <i class="fa-solid ${action.primary.icon || 'fa-microphone'}" aria-hidden="true"></i>
            <span>${escapeHtml(action.primary.label)}</span>
          </a>
          <a class="btn-next-secondary ui-ripple ui-haptic-press" href="${action.secondary.href}" data-act="next-secondary" data-action-kind="${escapeHtml(action.kind)}">
            <i class="fa-solid ${action.secondary.icon || 'fa-keyboard'}" aria-hidden="true"></i>
            <span>${escapeHtml(action.secondary.label)}</span>
          </a>
        </div>
        ${firstConversationStrip(action)}
      </div>
      <figure class="next-media" aria-hidden="true">
        <img src="${visual}" alt="" width="1280" height="900" loading="lazy" decoding="async">
      </figure>
    </div>
    <details class="next-disclosure">
      <summary>${t('home.next.orDoSomethingElse') || 'Or do something else'}</summary>
      <div class="next-alt-chips">
        ${altChips.map((c) => `
          <a class="next-alt-chip ui-ripple" href="${c.href}" ${c.act ? `data-act="${c.act}"` : ''}>
            <i class="fa-solid ${c.icon}" aria-hidden="true"></i>
            <span>${escapeHtml(c.label)}</span>
          </a>`).join('')}
      </div>
    </details>
  `;

  trackEvent('home_next_action_shown', action.analytics || { kind: action.kind });
}

// ---------- Greeting hero ----------

function timeOfDayKey() {
  const h = new Date().getHours();
  if (h < 12) return 'morning';
  if (h < 18) return 'afternoon';
  return 'evening';
}

function greetingForLang(timeKey, displayName) {
  const fallbacks = {
    morning:   `Good morning, ${displayName}`,
    afternoon: `Good afternoon, ${displayName}`,
    evening:   `Good evening, ${displayName}`,
  };
  return t(`home.greeting.${timeKey}`, { name: displayName }) || fallbacks[timeKey];
}

function levelLabel(progress) {
  // Prefer a CEFR-like label (A1/A2/B1…) when /api/progress provides it.
  // Falls back to numeric level so the hero never renders empty.
  const cefr = progress?.cefr || progress?.cefrLevel;
  if (cefr && isValidLevel(cefr)) return friendlyCefrLevelLabel(cefr);
  const lvl = progress?.level;
  if (typeof lvl === 'number' && lvl > 0) return `Lv ${lvl}`;
  return t('home.levelNew') || 'New';
}

function renderGreetingHero(host, user, progress) {
  if (!host) return;
  const displayName = user?.displayName?.split(' ')[0]
                    || user?.email?.split('@')[0]
                    || (t('home.greetingDefaultName') || 'amigo');
  const timeKey = timeOfDayKey();
  const greeting = greetingForLang(timeKey, displayName);

  const streak = progress?.streak || 0;
  const level = levelLabel(progress);

  // 7-day XP history sparkline; if missing, synthesize from weeklyDays.
  const xpHistory = progress?.xpHistory
    || progress?.dailyXpHistory
    || (progress?.weeklyDays || []).map((d) => (d ? Math.round((progress?.dailyGoalXp || 50) * 0.7) : 0));
  const showSpark = Array.isArray(xpHistory) && xpHistory.length > 1 && xpHistory.some((v) => v > 0);

  host.innerHTML = `
    <div class="greeting-row">
      <div class="greeting-text">
        <p class="greeting-eyebrow" data-i18n="home.greetingEyebrow">${t('home.greetingEyebrow') || "Today's the day"}</p>
        <h1 class="greeting-title">${escapeHtml(greeting)}</h1>
        <div class="greeting-meta">
          <span class="meta-chip meta-level">
            <i class="fa-solid fa-graduation-cap" aria-hidden="true"></i>
            <span>${escapeHtml(level)}</span>
          </span>
          <span class="meta-chip meta-streak ${streak > 0 ? 'is-active' : ''}">
            <i class="fa-solid fa-fire" aria-hidden="true"></i>
            <strong>${streak}</strong>
            <span>${t('home.streakDays') || 'day streak'}</span>
          </span>
          <span class="meta-chip meta-free">
            <i class="fa-solid fa-heart" aria-hidden="true"></i>
            <span data-i18n="home.freeForever">${t('home.freeForever') || 'Always free'}</span>
          </span>
        </div>
      </div>
      <div class="greeting-spark" data-slot="greeting-spark"></div>
    </div>
  `;

  if (showSpark) {
    const sparkHost = host.querySelector('[data-slot="greeting-spark"]');
    if (sparkHost) {
      const recent = xpHistory.slice(-7);
      const total = recent.reduce((a, b) => a + (Number(b) || 0), 0);
      const sparkLabel = (t('home.sparkLabel', { total }) || `XP earned in the last 7 days: ${total}`);
      const spark = createSparkline(recent, { w: 120, h: 36, label: sparkLabel });
      sparkHost.appendChild(spark);
      const cap = document.createElement('span');
      cap.className = 'greeting-spark-caption';
      cap.setAttribute('aria-hidden', 'true');
      cap.textContent = t('home.last7Days') || 'Last 7 days';
      sparkHost.appendChild(cap);
    }
  }
}

// ---------- Zone 2: today's loop ----------

function renderLoopGoal(host, progress) {
  if (!host) return;
  const xp = progress?.dailyXp || 0;
  const goal = progress?.dailyGoalXp || 50;
  host.innerHTML = '';
  // The Today card already prints the exact XP value beside the chart. Keep
  // the compact ring graphical so typography sized for the full 168px ring
  // cannot crowd the 64px dashboard variant.
  const ring = createGoalRing({ value: xp, max: goal, size: 64, compact: true });
  host.appendChild(ring.el);
  const meta = document.createElement('div');
  meta.className = 'loop-goal-meta';
  meta.innerHTML = `
    <strong>${xp}<span class="loop-goal-sep">/${goal}</span></strong>
    <span>${t('home.goalLabel') || 'XP today'}</span>
  `;
  host.appendChild(meta);
}

// Fresh-start hint — appears only when the user has truly zero progress
// (no streak, no XP today). Tells them this is a fresh state and gives a
// one-click CTA so they don't read "0 / 0 / 0" as a broken dashboard.
function renderFreshStartHint(host, progress) {
  if (!host) return;
  const streak = progress?.streak || 0;
  const dailyXp = progress?.dailyXp || 0;
  if (streak > 0 || dailyXp > 0) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  host.hidden = false;
  host.innerHTML = '';
  const card = createEmptyState({
    title: t('home.freshStartTitle') || 'Your dashboard fills up as you practice',
    message: t('home.freshStartBody') || 'Streak, XP and vocab all save automatically. Start a 5-minute chat to see it move.',
    icon: 'fa-rocket',
    ctaLabel: t('home.freshStartCta') || 'Start a chat',
    ctaHref: '#talk',
  });
  // Tag the CTA so the global delegated listener can fire analytics.
  card.querySelector('.empty-state-cta')?.setAttribute('data-act', 'fresh-start-cta');
  host.appendChild(card);
  trackEvent('home_fresh_start_shown');
}

function renderLoopReviews(host, progress) {
  if (!host) return;
  const due = dueCourseReviewCount(progress);
  const href = window.__habla?.courseV3Enabled === true
    ? '#learn?tab=library&amp;status=due'
    : '#vocab';
  host.innerHTML = `
    <a class="loop-vocab-link ${due > 0 ? 'is-due' : ''} ui-ripple ui-haptic-press"
       href="${href}" data-act="open-course-reviews">
      <i class="fa-solid ${due > 0 ? 'fa-clock-rotate-left' : 'fa-circle-check'}" aria-hidden="true"></i>
      <strong>${due}</strong>
      <span>${t('learn.library.due') || 'Reviews due'}</span>
    </a>`;
}

function renderLoopCourse(host, progress) {
  if (!host) return;
  const percent = courseCompletionPercent(progress);
  const href = window.__habla?.courseV3Enabled === true ? '#learn' : '#plan';
  host.innerHTML = `
    <a class="loop-vocab-link ui-ripple ui-haptic-press" href="${href}" data-act="open-course-progress">
      <i class="fa-solid fa-route" aria-hidden="true"></i>
      <strong>${percent}%</strong>
      <span>${t('nav.learn') || 'Course'} · ${t('roadmap.complete') || 'complete'}</span>
    </a>`;
}

// ---------- Tutor tip strip ----------

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Server-persisted tutor tip — the graded Café next-step, kept fresh (7d) by
// /api/next-action. Falls back to the inferred rules when absent or stale.
function serverTutorTip() {
  const tip = STATE.nextAction?.tutorTip;
  if (!tip?.text) return null;
  return {
    icon: 'fa-mug-hot',
    text: tip.text,
    cta: { label: t('nav.cafe') || 'Café', href: '#practice?scenario=cafe' },
  };
}

// Zone 3 scenario rotation — active learners (nonzero streak) get one
// story/café card alongside word + phrase, rotating deterministically daily.
function renderScenarioRotation(host, progress) {
  if (!host) return;
  if (!(Number(progress?.streak) > 0)) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  const scenario = dayOfYear() % 2 === 0 ? 'cafe' : 'story';
  const meta = scenario === 'cafe'
    ? { icon: 'fa-mug-hot', href: '#practice?scenario=cafe', titleKey: 'practice.cafe.title', subKey: 'practice.cafe.sub' }
    : { icon: 'fa-book-open', href: '#practice?scenario=story', titleKey: 'practice.story.title', subKey: 'practice.story.sub' };
  host.hidden = false;
  host.innerHTML = `
    <a class="home-scenario-link ui-ripple ui-haptic-press" href="${meta.href}" data-act="home-scenario" data-kind="${scenario}">
      <span class="home-scenario-icon" aria-hidden="true"><i class="fa-solid ${meta.icon}"></i></span>
      <span class="home-scenario-copy">
        <strong>${escapeHtml(t(meta.titleKey) || scenario)}</strong>
        <small>${escapeHtml(t(meta.subKey) || '')}</small>
      </span>
      <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
    </a>`;
  trackEvent('activity_recommendation_shown', { kind: `scenario_${scenario}`, surface: 'today_zone3' });
}

function inferTutorTip(progress, vocab, conversations) {  // Soft tip rules — pick at most ONE. Server-side /api/next-action will
  // eventually replace this with personalized session-aware suggestions.
  const due = vocab?.due ?? 0;
  if (due >= 12) {
    return {
      icon: 'fa-brain',
      text: t('home.tip.vocabBacklog', { n: due }) || `${due} words due — a 5-minute review will keep them sticky.`,
      cta: { label: t('home.tip.review') || 'Review', href: '#vocab' },
    };
  }
  const lastConv = conversations?.items?.[0];
  if (lastConv && (Date.now() - new Date(lastConv.updatedAt || 0).getTime() > 48 * 3600 * 1000)) {
    return {
      icon: 'fa-clock-rotate-left',
      text: t('home.tip.staleConv') || 'It\'s been a couple of days. Five minutes today keeps the streak.',
      cta: { label: t('home.tip.continue') || 'Continue', href: '#talk?mode=voice' },
    };
  }
  return null;
}

function renderTutorTip(host, tip) {
  if (!host) return;
  if (!tip) { host.hidden = true; host.innerHTML = ''; return; }
  let dismissed = '';
  try { dismissed = localStorage.getItem(LS_TIP_DISMISSED) || ''; } catch {}
  if (dismissed === todayKey()) { host.hidden = true; host.innerHTML = ''; return; }
  host.hidden = false;
  host.innerHTML = `
    <span class="tip-icon" aria-hidden="true"><i class="fa-solid ${tip.icon}"></i></span>
    <span class="tip-text">${escapeHtml(tip.text)}</span>
    ${tip.cta ? `<a class="tip-cta" href="${tip.cta.href}" data-act="tip-cta">${escapeHtml(tip.cta.label)}</a>` : ''}
    <button type="button" class="tip-dismiss" data-act="tip-dismiss" aria-label="${t('home.tip.dismiss') || 'Dismiss tip'}">×</button>
  `;
  trackEvent('home_tip_shown', { kind: tip.icon });
}

// ---------- Word of the day ----------

// Deterministic day-seeded pick so the word doesn't change on every refresh.
function dayOfYear() {
  const d = new Date();
  const start = new Date(d.getFullYear(), 0, 0);
  return Math.floor((d - start) / (1000 * 60 * 60 * 24));
}

function pickWordOfDay(items, langCode) {
  const pool = (items || []).filter((it) =>
    !it.archived && (it.lemma || it.word) && (it.exampleSentence || it.nativeTranslation)
  );
  if (pool.length === 0) {
    return STARTER_PHRASES[langCode] || STARTER_PHRASES.es;
  }
  const idx = dayOfYear() % pool.length;
  const it = pool[idx];
  return {
    word: it.lemma || it.word,
    native: it.nativeTranslation || '',
    example: it.exampleSentence || '',
    ipa: it.ipa || it.pronunciation || '',
  };
}

function localizeAction(action) {
  if (!action || typeof action !== 'object') return action;
  const localized = {
    ...action,
    title: (action.titleKey ? t(action.titleKey, action.titleVars || {}) : '') || action.title,
    sub: (action.subKey ? t(action.subKey, action.subVars || {}) : '') || action.sub,
  };
  if (action.kind === 'plan-ready') {
    localized.title = `${t('onboarding.generatingSuccess') || 'Plan ready.'} ${t('home.next.firstTalkTitle') || 'Start your first conversation'}`;
  }
  if (action.primary) {
    localized.primary = {
      ...action.primary,
      label: (action.primary.labelKey ? t(action.primary.labelKey, action.primary.labelVars || {}) : '') || action.primary.label,
    };
  }
  if (action.secondary) {
    localized.secondary = {
      ...action.secondary,
      label: (action.secondary.labelKey ? t(action.secondary.labelKey, action.secondary.labelVars || {}) : '') || action.secondary.label,
    };
  }
  return localized;
}

let homeWordSpeechCtrl = null;

function stopHomeWordSpeech() {
  if (!homeWordSpeechCtrl) return;
  try { homeWordSpeechCtrl.stop?.(); } catch {}
  homeWordSpeechCtrl = null;
}

async function playHomeWordAudio(text, language, button) {
  if (!text) return;
  stopHomeWordSpeech();
  try {
    button?.classList.add('is-speaking');
    const res = await apiBinary('/api/tts', {
      text,
      language,
      latencyMode: 'low',
    }, { timeoutMs: 20_000 });
    homeWordSpeechCtrl = await playAudioStream(res, {
      onEnd: () => button?.classList.remove('is-speaking'),
      onError: () => button?.classList.remove('is-speaking'),
    });
  } catch (e) {
    button?.classList.remove('is-speaking');
    trackEvent('error_tts', {
      stage: 'home_word',
      status: e?.status || 0,
      code: String(e?.body?.error || e?.code || e?.name || 'unknown').slice(0, 80),
    });
  }
}

function renderWordOfDay(host, vocabAll, langCode) {
  if (!host) return;
  const items = vocabAll?.items || [];
  const w = pickWordOfDay(items, langCode);

  host.innerHTML = `
    <header class="card-head">
      <span class="card-eyebrow">${t('home.word.eyebrow') || 'Word of the day'}</span>
      <span class="card-flag" aria-hidden="true">
        <i class="fa-solid fa-language"></i>
      </span>
    </header>
    <div class="word-body">
      <h2 class="word-term">${escapeHtml(w.word)}</h2>
      ${w.ipa ? `<p class="word-ipa" aria-label="Pronunciation">${escapeHtml(w.ipa)}</p>` : ''}
      ${w.native ? `<p class="word-native">${escapeHtml(w.native)}</p>` : ''}
      ${w.example ? `<blockquote class="word-example"><i class="fa-solid fa-quote-left" aria-hidden="true"></i> ${escapeHtml(w.example)}</blockquote>` : ''}
    </div>
    <footer class="card-actions">
      <button type="button" class="word-listen" data-act="word-listen" aria-label="${t('home.word.listen') || 'Listen'}">
        <i class="fa-solid fa-volume-high" aria-hidden="true"></i>
        <span>${t('home.word.listen') || 'Listen'}</span>
      </button>
      <a class="word-practice" href="#vocab" data-act="word-practice">
        <span>${t('home.word.practice') || 'Practice'}</span>
        <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
      </a>
    </footer>
  `;

  // Wire up the listen button (best-effort TTS; falls back silently when the
  // browser has no voices for the active language).
  const listenBtn = host.querySelector('[data-act="word-listen"]');
  if (listenBtn) {
    listenBtn.addEventListener('click', () => {
      playHomeWordAudio(w.word, langCode, listenBtn);
      trackEvent('home_word_listen');
    });
  }
}

// ---------- Daily phrase ----------

function pickDailyPhrase() {
  const idx = dayOfYear() % DAILY_PHRASE_KEYS.length;
  const fb = DAILY_PHRASE_FALLBACKS[idx];
  return {
    phrase:  t(`${DAILY_PHRASE_KEYS[idx]}.phrase`)  || fb.phrase,
    literal: t(`${DAILY_PHRASE_KEYS[idx]}.literal`) || fb.literal,
    tip:     t(`${DAILY_PHRASE_KEYS[idx]}.tip`)     || fb.tip,
  };
}

function renderDailyPhrase(host) {
  if (!host) return;
  const p = pickDailyPhrase();
  host.innerHTML = `
    <header class="card-head">
      <span class="card-eyebrow">${t('home.phrase.eyebrow') || 'Daily phrase'}</span>
      <span class="card-flag" aria-hidden="true">
        <i class="fa-solid fa-globe"></i>
      </span>
    </header>
    <div class="phrase-body">
      <h2 class="phrase-text">${escapeHtml(p.phrase)}</h2>
      <p class="phrase-literal"><span class="phrase-literal-label">${t('home.phrase.literal') || 'Literally'}:</span> ${escapeHtml(p.literal)}</p>
      <p class="phrase-tip">${escapeHtml(p.tip)}</p>
    </div>
    <footer class="card-actions">
      <a class="phrase-cta" href="#talk?mode=voice&seed=phrase" data-act="phrase-practice">
        <i class="fa-solid fa-microphone" aria-hidden="true"></i>
        <span>${t('home.phrase.tryIt') || 'Try saying it'}</span>
      </a>
    </footer>
  `;
}

// ---------- Skill mastery radar ----------
// The Today view no longer renders a skills radar; the live skill profile
// lives in You > Progress (`app/views/progress.js` + lib/skillProfile.js).

function courseSummary() {
  return STATE.progress?.summary || STATE.progress || {};
}

const TOPIC_QUEST_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function topicQuestStorageKey(session = {}) {
  const resumeKey = String(session.resumeKey || session.id || 'topic-quest').slice(0, 160);
  const language = String(session.courseContext?.language || courseSummary().track?.targetLanguage || 'track').slice(0, 20);
  return `habla.${resumeKey}.${language}`;
}

function readTopicQuestProgress(session) {
  try {
    const value = JSON.parse(localStorage.getItem(topicQuestStorageKey(session)) || 'null');
    if (!value || value.sessionId !== session.id || Date.now() - Number(value.updatedAt || 0) > TOPIC_QUEST_TTL_MS) return {};
    return value;
  } catch {
    return {};
  }
}

function writeTopicQuestProgress(session, value) {
  try {
    localStorage.setItem(topicQuestStorageKey(session), JSON.stringify({
      ...value,
      sessionId: session.id,
      updatedAt: Date.now(),
    }));
  } catch {}
}

function recordTopicQuestSignal(event, session, stepId, signalId) {
  const context = session?.courseContext || {};
  if (!session?.id || !stepId || !signalId) return;
  api('/api/progress', {
    method: 'POST',
    silent: true,
    body: {
      event,
      language: context.language || undefined,
      eventId: `topic-quest:${event}:${signalId}`,
      payload: {
        activityId: 'topic-quest',
        mode: 'guided',
        skill: stepId === 'produce' ? 'speaking' : stepId === 'review' ? 'vocab' : '',
        responseModality: stepId === 'produce' ? 'speaking' : stepId === 'review' ? 'recall' : '',
        topicId: context.topicId || '',
        lessonId: context.lessonId || '',
        canDoId: context.canDoId || '',
        courseRunId: context.courseRunId || session.id,
        source: 'topic_quest',
        questStep: stepId,
      },
    },
  }).catch(() => {});
}

function mergeTopicQuestProgress(session = {}) {
  session = session && typeof session === 'object' ? session : {};
  const sourceSteps = Array.isArray(session.steps) ? session.steps.slice(0, 4) : [];
  if (session.kind !== 'topic_quest' || sourceSteps.length !== 4) return null;
  const ids = new Set(sourceSteps.map((step) => String(step.id || '')));
  const saved = readTopicQuestProgress(session);
  // Completion is server-evidenced only. Local state remembers which step
  // was launched so the learner can resume, but never awards progress merely
  // because navigation occurred.
  const completed = new Set(
    (Array.isArray(session.completedStepIds) ? session.completedStepIds : [])
      .map(String)
      .filter((id) => ids.has(id)),
  );
  const activeStepId = ids.has(String(saved.activeStepId || '')) ? String(saved.activeStepId) : '';
  const steps = sourceSteps.map((step, index) => ({
    ...step,
    id: String(step.id || `step-${index + 1}`),
    order: Number(step.order) || index + 1,
    status: completed.has(String(step.id)) ? 'completed' : 'pending',
  }));
  const currentStep = steps.find((step) => step.status !== 'completed') || null;
  const merged = {
    ...session,
    steps,
    completedStepIds: steps.filter((step) => step.status === 'completed').map((step) => step.id),
    currentStepId: currentStep?.id || null,
    currentStep,
    activeStepId,
    hasLocalResume: !!activeStepId && !completed.has(activeStepId),
    status: currentStep ? (completed.size ? 'in_progress' : 'ready') : 'completed',
  };
  if (activeStepId && completed.has(activeStepId)) {
    writeTopicQuestProgress(session, {
      ...saved,
      activeStepId: null,
      completedTracked: merged.status === 'completed' || saved.completedTracked === true,
    });
    trackEvent('course_session_step_completed', {
      surface: 'today_topic_quest',
      session_id: session.id,
      step_id: activeStepId,
    });
    if (merged.status === 'completed' && saved.completedTracked !== true) {
      trackEvent('course_session_completed', {
        surface: 'today_topic_quest',
        session_id: session.id,
        step_count: steps.length,
      });
    }
  } else if (activeStepId && saved.abandonedTrackedStepId !== activeStepId) {
    writeTopicQuestProgress(session, {
      ...saved,
      abandonedTrackedStepId: activeStepId,
    });
    trackEvent('course_session_abandoned', {
      surface: 'today_topic_quest',
      session_id: session.id,
      step_id: activeStepId,
    });
    recordTopicQuestSignal(
      'activity_abandoned',
      session,
      activeStepId,
      `${session.id}:${activeStepId}:${Number(saved.activeStartedAt) || 0}`,
    );
  }
  return merged;
}

function safeTopicQuestHref(step = {}) {
  const href = String(step.href || '');
  if (/^#(?:talk|practice|vocab|games)(?:\?|$)/.test(href)) return href;
  const surface = ['talk', 'practice', 'vocab', 'games'].includes(step.surface) ? step.surface : 'practice';
  return `#${surface}`;
}

function topicQuestStepLabel(step = {}) {
  return t(`topicQuest.step.${step.id}`) || step.label || step.id;
}

function renderTopicQuest(root) {
  const host = root?.querySelector?.('[data-slot="topic-quest"]');
  if (!host) return;
  const source = STATE.nextAction?.guidedSession || courseSummary().courseState?.guidedSession || null;
  const quest = mergeTopicQuestProgress(source);
  STATE.topicQuest = quest;
  if (!quest) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  const done = quest.completedStepIds.length;
  const current = quest.currentStep;
  const topicTitle = quest.courseContext?.topicTitle || t('roadmap.currentFallback') || 'your current topic';
  const statusText = quest.status === 'completed'
    ? (t('topicQuest.complete') || 'Quest complete')
    : (done || quest.hasLocalResume)
      ? (t('topicQuest.resume') || 'Resume quest')
      : (t('topicQuest.ready') || 'Ready to start');
  host.hidden = false;
  host.innerHTML = `
    <div class="topic-quest-head">
      <div>
        <span class="topic-quest-eyebrow"><i class="fa-solid fa-compass" aria-hidden="true"></i>${escapeHtml(t('topicQuest.eyebrow') || '5–10 minute guided session')}</span>
        <h2>${escapeHtml(t('topicQuest.title') || quest.title || 'Topic Quest')}</h2>
        <p>${escapeHtml(t('topicQuest.body', { topic: topicTitle }) || `Build usable skill in ${topicTitle} through four focused steps.`)}</p>
      </div>
      <span class="topic-quest-status" data-status="${quest.status}">${escapeHtml(statusText)} · ${done}/4</span>
    </div>
    <ol class="topic-quest-steps" aria-label="${escapeHtml(t('topicQuest.stepsLabel') || 'Topic Quest steps')}">
      ${quest.steps.map((step) => {
        const active = step.id === quest.currentStepId;
        return `<li class="${step.status === 'completed' ? 'is-complete' : ''} ${active ? 'is-current' : ''}" ${active ? 'aria-current="step"' : ''}>
          <span class="topic-quest-step-icon" aria-hidden="true"><i class="fa-solid ${step.status === 'completed' ? 'fa-check' : 'fa-circle'}"></i></span>
          <span><strong>${escapeHtml(topicQuestStepLabel(step))}</strong><small>${escapeHtml(t('topicQuest.minutes', { n: step.durationMinutes || 2 }) || `${step.durationMinutes || 2} min`)}</small></span>
        </li>`;
      }).join('')}
    </ol>
    ${current ? `<a class="btn btn-primary topic-quest-cta ui-ripple ui-haptic-press"
                       href="${escapeHtml(safeTopicQuestHref(current))}"
                       data-act="topic-quest-step" data-session-id="${escapeHtml(quest.id)}" data-step-id="${escapeHtml(current.id)}">
      <i class="fa-solid fa-play" aria-hidden="true"></i>
      <span>${escapeHtml((done || quest.hasLocalResume) ? (t('topicQuest.resumeCta', { step: topicQuestStepLabel(current) }) || `Resume: ${topicQuestStepLabel(current)}`) : (t('topicQuest.startCta') || 'Start Topic Quest'))}</span>
    </a>` : `<p class="topic-quest-complete" role="status"><i class="fa-solid fa-circle-check" aria-hidden="true"></i>${escapeHtml(t('topicQuest.completeBody') || 'All four steps are complete. Your roadmap has been updated.')}</p>`}
  `;
  if (!STATE.topicQuestShown) {
    STATE.topicQuestShown = true;
    trackEvent('course_session_shown', {
      surface: 'today_topic_quest',
      session_id: quest.id,
      status: quest.status,
    });
  }
}

function startTopicQuestStep(stepId) {
  const quest = STATE.topicQuest;
  const step = quest?.steps?.find((item) => item.id === stepId);
  if (!quest || !step) return;
  const saved = readTopicQuestProgress(quest);
  const firstStart = saved.sessionStarted !== true && quest.completedStepIds.length === 0;
  const activeStartedAt = Date.now();
  writeTopicQuestProgress(quest, {
    ...saved,
    sessionStarted: true,
    activeStepId: step.id,
    activeStartedAt,
    abandonedTrackedStepId: null,
  });
  recordTopicQuestSignal(
    'activity_started',
    quest,
    step.id,
    `${quest.id}:${step.id}:${activeStartedAt}`,
  );
  if (firstStart) {
    trackEvent('course_session_started', {
      surface: 'today_topic_quest',
      session_id: quest.id,
      step_count: quest.steps.length,
    });
  }
  trackEvent('roadmap_action_clicked', {
    surface: 'today_topic_quest',
    action: step.id,
    session_id: quest.id,
  });
}

// ---------- Streak milestone (kept from old design) ----------

function renderStreakMilestone(host, streak) {
  if (!host) return;
  if (!streak || streak < STREAK_MILESTONES[0]) { host.hidden = true; host.innerHTML = ''; return; }
  let lastCelebrated;
  try { lastCelebrated = +(localStorage.getItem(LS_LAST_MILESTONE) || 0); } catch { lastCelebrated = 0; }
  const reached = [...STREAK_MILESTONES].reverse().find((m) => streak >= m);
  if (!reached || reached <= lastCelebrated) { host.hidden = true; host.innerHTML = ''; return; }

  const title = t(`streak.milestone.${reached}`)
              || (t('streak.milestoneGeneric', { n: reached }) || `${reached}-day streak unlocked!`);
  host.hidden = false;
  host.innerHTML = `
    <article class="streak-milestone glass" role="status">
      <span class="streak-milestone-flame" aria-hidden="true"><i class="fa-solid fa-fire"></i></span>
      <div class="streak-milestone-text">
        <strong>${escapeHtml(title)}</strong>
        <small>${t('streak.milestoneSub') || 'Keep it going — your streak unlocks new badges.'}</small>
      </div>
      <div class="streak-milestone-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-act="milestone-share" data-streak="${reached}">
          <i class="fa-solid fa-share-nodes" aria-hidden="true"></i>
          <span>${t('streak.milestoneShare') || 'Share'}</span>
        </button>
        <button type="button" class="btn-icon-ghost" data-act="milestone-dismiss" data-streak="${reached}" aria-label="${t('streak.milestoneDismiss') || 'Dismiss'}">×</button>
      </div>
    </article>
  `;
  trackEvent('streak_milestone_view', { threshold: reached });
  setTimeout(() => {
    if (!host.hidden && host.querySelector(`[data-streak="${reached}"]`)) {
      host.classList.add('streak-milestone-fade');
    }
  }, 8000);
}

function dismissStreakMilestone(host, threshold) {
  if (!host) return;
  try { localStorage.setItem(LS_LAST_MILESTONE, String(threshold)); } catch {}
  host.hidden = true;
  host.innerHTML = '';
  host.classList.remove('streak-milestone-fade');
}

// Referral MVP (WS8): the milestone share carries the learner's invite link;
// a captured ?ref= code from localStorage is claimed once after signin.
let referralLinkPromise = null;
function referralShareUrl() {
  if (!referralLinkPromise) {
    referralLinkPromise = api('/api/referral', { method: 'GET', timeoutMs: 8000, silent: true })
      .then((result) => (result?.url && currentUser() ? result.url : 'https://hablaya.cloud'))
      .catch(() => 'https://hablaya.cloud');
  }
  return referralLinkPromise;
}

async function shareStreakMilestone(threshold) {
  const text = t(`streak.milestone.${threshold}`) || `I just hit a ${threshold}-day streak on HablaYa!`;
  const url = await referralShareUrl();
  if (navigator.share) {
    try { await navigator.share({ title: 'HablaYa!', text, url }); trackEvent('streak_milestone_share', { threshold, method: 'native' }); return; } catch {}
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    showToast(t('common.copied') || 'Copied', 'success');
    trackEvent('streak_milestone_share', { threshold, method: 'clipboard' });
  } catch {
    showToast(t('common.error') || 'Share failed', 'error');
  }
}

let referralClaimed = false;
function pendingReferralCode() {
  try {
    const value = JSON.parse(localStorage.getItem('habla.referral.v1') || 'null');
    if (value && Number.isFinite(value.expires_at) && value.expires_at > Date.now()
      && /^[a-z0-9]{6,16}$/.test(String(value.code || ''))) return String(value.code);
  } catch { /* unreadable */ }
  return '';
}
function clearPendingReferral() {
  try { localStorage.removeItem('habla.referral.v1'); } catch {}
}
async function maybeClaimReferral() {
  if (referralClaimed || !currentUser()) return;
  const code = pendingReferralCode();
  if (!code) return;
  referralClaimed = true;
  try {
    const result = await api('/api/referral', { method: 'POST', body: { code }, timeoutMs: 8000, silent: true });
    if (result?.ok) {
      trackEvent('referral_joined', { result: result.replay ? 'replay' : 'rewarded' });
      clearPendingReferral();
      if (!result.replay) showToast(t('referral.joined') || 'Invite claimed — you both got a 7-day streak shield.', 'success', { duration: 6000 });
    } else if (result?.reason === 'unknown_code' || result?.reason === 'claim_window_expired') {
      clearPendingReferral();
    }
  } catch { /* retry on a later mount */ }
}

// ---------- Level up (kept) ----------

function maybeCelebrateLevelUp(progress) {
  const level = progress?.level || 1;
  let lastSeen;
  try { lastSeen = +(localStorage.getItem(LS_LAST_LEVEL) || 0); } catch { lastSeen = 0; }
  if (!lastSeen) {
    try { localStorage.setItem(LS_LAST_LEVEL, String(level)); } catch {}
    return;
  }
  if (level <= lastSeen) return;
  celebrate({ kind: 'levelup' }).catch(() => {});
  const title = t('home.levelUpToast', { n: level }) || `Level ${level}!`;
  const sub = progress?.levelTitle || t('home.levelTitle.beginner') || '';
  showToast(sub ? `${title} · ${sub}` : title, 'success', { duration: 4500 });
  try { navigator.vibrate?.([30, 60, 30]); } catch {}
  trackEvent('level_up', { newLevel: level, prevLevel: lastSeen });
  try { localStorage.setItem(LS_LAST_LEVEL, String(level)); } catch {}
}

// ---------- Utilities ----------

function fmtRelative(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const now = Date.now();
    const diff = now - d.getTime();
    if (diff < 60_000) return t('home.justNow') || 'just now';
    if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m`;
    if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h`;
    return new Intl.DateTimeFormat(getLang?.() || undefined).format(d);
  } catch { return ''; }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

// Mark a single dashboard slot as errored — keeps the rest of the dashboard
// alive when a single API call fails (vs. the whole-page error fallback).
// `retry` is invoked when the user clicks the inline retry button.
function markSlotError(host, { message, retry } = {}) {
  if (!host) return;
  host.classList.add('is-error');
  host.hidden = false;
  const msg = message || (t('home.cardError') || "Couldn't load this card.");
  host.innerHTML = `
    <div class="home-card-error-message" role="alert">
      <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
      <span>${escapeHtml(msg)}</span>
      ${retry ? `<button type="button" class="home-card-error-retry ui-ripple ui-haptic-press" data-act="card-retry">
        ${t('common.retry') || 'Retry'}
      </button>` : ''}
    </div>
  `;
  if (retry) {
    const btn = host.querySelector('[data-act="card-retry"]');
    btn?.addEventListener('click', () => {
      host.classList.remove('is-error');
      host.innerHTML = '';
      try { retry(); } catch (e) { console.warn('[home] card retry failed', e); }
    });
  }
}

function placementPromptCopy(prompt, me = {}) {
  const current = prompt.cefrLevel || me.cefrLevel || DEFAULT_LEVEL;
  const suggested = prompt.suggestedLevel || me.cefrLevelSuggestion || '';
  if (prompt.reason === 'promotion') {
    const currentLabel = isValidLevel(current) ? friendlyCefrLevelLabel(current) : current;
    const suggestedLabel = isValidLevel(suggested) ? friendlyCefrLevelLabel(suggested) : suggested;
    return {
      title: `${t('placement.youAre') || 'Your level:'} ${currentLabel} -> ${suggestedLabel}?`,
      body: (t('placement.bannerSuggestion') || `Ready to move up to ${suggestedLabel}? Re-take the test to confirm.`).replace('{band}', suggestedLabel),
    };
  }
  if (prompt.reason === 'demotion') {
    return {
      title: t('placement.title') || 'Placement test',
      body: 'A quick placement check can tune your plan if the current level feels too hard.',
    };
  }
  if (prompt.reason === 'stale_placement') {
    return {
      title: t('placement.title') || 'Placement test',
      body: 'Refresh your level so HablaYa keeps your plan calibrated.',
    };
  }
  return {
    title: t('placement.title') || 'Placement test',
    body: t('placement.bannerNeverPlaced') || 'Take a 6-minute placement test for a more accurate plan.',
  };
}

function maybeShowPlacementPromptModal(root, me) {
  const slot = root.querySelector('[data-slot="placement-banner"]');
  if (slot) { slot.hidden = true; slot.innerHTML = ''; }
  if (!me || root.dataset.placementPromptOpened === '1') return;
  const prompt = shouldShowPlacementPrompt(me);
  if (!prompt.show) return;

  root.dataset.placementPromptOpened = '1';
  markPlacementPromptShown(prompt);
  trackEvent('placement_prompt_shown', {
    reason: prompt.reason,
    targetLanguage: prompt.targetLanguage,
    level: prompt.cefrLevel || '',
  });

  let actionTaken = false;
  const copy = placementPromptCopy(prompt, me);
  const body = document.createElement('div');
  body.className = 'placement-prompt-modal';
  body.innerHTML = `
    <p>${escapeHtml(copy.body)}</p>
    <p class="muted">${escapeHtml(t('placement.retakeBlurb') || 'Your answers update the level used for future lessons and plan regeneration.')}</p>
  `;

  let dlg;
  dlg = openModal({
    title: copy.title,
    body,
    actions: [
      {
        label: t('placement.bannerCta') || 'Take the test',
        kind: 'primary',
        close: false,
        onClick: () => {
          actionTaken = true;
          trackEvent('placement_prompt_retake_click', {
            reason: prompt.reason,
            targetLanguage: prompt.targetLanguage,
          });
          try { dlg.close(); } catch {}
          setTimeout(() => openPlacementFromHome(root, { sourcePrompt: prompt }), 0);
        },
      },
      {
        label: t('onboarding.stepTarget') || 'Learn another language',
        kind: 'ghost',
        onClick: () => {
          actionTaken = true;
          dismissPlacementPrompt(prompt);
          trackEvent('placement_prompt_language_switch_click', {
            reason: prompt.reason,
            targetLanguage: prompt.targetLanguage,
          });
          navigate('onboarding');
        },
      },
      {
        label: t('common.notNow') || 'Not now',
        kind: 'ghost',
        onClick: () => {
          actionTaken = true;
          dismissPlacementPrompt(prompt);
          trackEvent('placement_prompt_dismissed', {
            reason: prompt.reason,
            targetLanguage: prompt.targetLanguage,
            cooldownDays: '2',
          });
        },
      },
    ],
    dismissible: true,
  });
  dlg.addEventListener('close', () => {
    if (!actionTaken) {
      dismissPlacementPrompt(prompt);
      trackEvent('placement_prompt_dismissed', {
        reason: prompt.reason,
        targetLanguage: prompt.targetLanguage,
        cooldownDays: '2',
      });
    }
  }, { once: true });
}

// Module-scoped re-entry guard. The placement banner CTA dispatches through
// the delegated root click listener, so we can't use clickGuard on the button
// itself — set this flag the moment we kick off the flow and clear it when
// the modal closes (success or skip). Defends against rapid double-clicks
// causing two modals to open and the second to fail/hang.
let _placementOpening = false;

async function openPlacementFromHome(root, { sourcePrompt = null } = {}) {
  if (_placementOpening) return;
  _placementOpening = true;
  // Open the modal IMMEDIATELY with a loading skeleton so the user gets
  // instant visual feedback. Hydrating /api/me + mounting placement happens
  // async after the modal is on screen — that way a stalled request can
  // never make the click feel like a "freeze".
  const body = document.createElement('div');
  body.className = 'placement-modal-body';
  body.innerHTML = `
    <div class="placement-loading">
      <div class="generating-orb" aria-hidden="true"></div>
      <p>${t('placement.scoring') || 'Loading placement test…'}</p>
    </div>`;
  const dlg = openModal({
    title: t('placement.title') || 'Placement test',
    body,
    actions: [],
    dismissible: true,
  });
  // Clear re-entry flag whenever the modal closes via any path (X / ESC /
  // backdrop / programmatic close). 'close' fires for all of them.
  dlg.addEventListener('close', () => {
    _placementOpening = false;
    unmountPlacement(body);
  }, { once: true });

  // Hydrate user prefs with a short timeout so we don't sit on the loading
  // state if /api/me stalls. Defaults are safe — placement still works.
  let me;
  try {
    me = await api('/api/me', { method: 'GET', timeoutMs: 6000 });
  } catch (e) {
    // Non-fatal: log it and use defaults below.
    trackEvent('placement_me_fetch_failed', { code: e?.code || e?.status || 'unknown' });
  }
  const active = me?.activeTrack || {};
  const targetLanguage = active.targetLanguage || me?.activeTargetLanguage || me?.targetLanguage || 'en';
  const nativeLanguage = active.nativeLanguage || me?.nativeLanguage || getLang() || 'es';

  // If the user closed the modal while /api/me was loading, bail.
  if (!dlg.open) { _placementOpening = false; return; }

  mountPlacement({
    host: body,
    targetLanguage,
    nativeLanguage,
    regeneratePlanOnConfirm: true,
    surface: sourcePrompt?.reason === 'needs_placement' ? 'home_first_placement' : 'home_retake',
    onComplete: async (result) => {
      try { dlg.close(); } catch {}
      showToast(`${t('placement.youAre') || 'Your level:'} ${friendlyCefrLevelLabel(result.cefrLevel)}`, 'success');
      completePlacementPrompt(sourcePrompt || { uid: me?.uid, targetLanguage });
      trackEvent('placement_prompt_completed', {
        targetLanguage,
        level: result.cefrLevel || '',
      });
      const slot = root.querySelector('[data-slot="placement-banner"]');
      if (slot) { slot.hidden = true; slot.innerHTML = ''; }
      showToast(t('placement.planUpdated') || 'Plan updated.', 'success');
    },
    onSkip: () => { try { dlg.close(); } catch {} },
  });
}

// ---------- Load ----------

async function loadAll(root, seq = _loadSeq) {
  // Render the greeting hero immediately with whatever progress we already
  // have cached (from a prior visit) so the page never opens to a blank
  // skeleton — the API call can refresh it once it lands.
  const greetingHost = root.querySelector('[data-slot="greeting"]');
  if (greetingHost) renderGreetingHero(greetingHost, currentUser(), STATE.progress);

  // Daily phrase is purely client-side — render immediately.
  const phraseHost = root.querySelector('[data-slot="daily-phrase"]');
  if (phraseHost) renderDailyPhrase(phraseHost);

  // A fresh snapshot (< 30s) can paint the loop cells immediately too; the
  // /api/progress fetch refreshes them in place once it lands.
  if (STATE.progress) {
    renderLoopGoal(root.querySelector('[data-slot="loop-goal"]'), STATE.progress);
    renderLoopReviews(root.querySelector('[data-slot="loop-reviews"]'), STATE.progress);
    renderLoopCourse(root.querySelector('[data-slot="loop-course"]'), STATE.progress);
  }

  // PHASE 1 — above-the-fold critical reads. These power the greeting hero,
  // next-action card, today's-loop row, tutor tip, and placement banner.
  // /api/me is included here because the placement banner sits above Zone 1
  // (above-fold) and was previously firing as a separate request.
  const options = { method: 'GET', signal: _mountAbort?.signal };
  const progressive = (key, promise, paint) => promise.then((value) => {
    if (!isStale(root, seq)) {
      if (key !== 'me') STATE[key] = key === 'progress' ? normalizeProgressSummary(value) : value;
      paint?.(value);
    }
    return value;
  });
  const aboveFold = await Promise.allSettled([
    progressive('progress', api('/api/progress', options), () => {
      if (greetingHost) renderGreetingHero(greetingHost, currentUser(), STATE.progress);
      renderLoopGoal(root.querySelector('[data-slot="loop-goal"]'), STATE.progress);
      renderLoopReviews(root.querySelector('[data-slot="loop-reviews"]'), STATE.progress);
      renderLoopCourse(root.querySelector('[data-slot="loop-course"]'), STATE.progress);
      renderFreshStartHint(root.querySelector('[data-slot="fresh-start"]'), STATE.progress);
    }),
    progressive('vocab', api('/api/vocab?status=due&limit=1', options)),
    progressive('conversations', api('/api/conversations?limit=1', options)),
    progressive('me', loadLearnerProfile(), (me) => maybeShowPlacementPromptModal(root, me)),
    progressive('prompts', api('/api/prompts?limit=3', options)),
    progressive('nextAction', api(`/api/next-action${STATE.activationPlanReady ? '?activation=1' : ''}`, options), () => {
      renderNextActionCard(root.querySelector('[data-slot="next"]'), localizeAction(STATE.nextAction?.action || rankNextAction(STATE)), getStoredPersona());
      renderTopicQuest(root);
    }),
  ]);
  if (isStale(root, seq)) return;
  const [progress, vocab, conversations, meResp, prompts, nextAction] = aboveFold;

  // If every above-fold fetch failed, the network/server is down. Surface a
  // single error state in the next-action slot rather than rendering an
  // entire dashboard of zeros. The below-fold reads aren't even attempted.
  const aboveFailed = aboveFold.every((r) => r.status !== 'fulfilled' || r.value == null);
  if (aboveFailed) {
    const nextSlot = root.querySelector('[data-slot="next"]');
    if (nextSlot) {
      nextSlot.innerHTML = '';
      nextSlot.appendChild(createErrorState({
        title: t('home.loadFailedTitle') || 'Could not load your dashboard',
        message: t('home.loadFailedBody') || 'Check your connection and try again.',
        onRetry: () => loadAll(root, seq),
      }));
    }
    return;
  }

  STATE.progress      = progress.status === 'fulfilled'
    ? normalizeProgressSummary(progress.value)
    : null;
  STATE.vocab         = vocab.status         === 'fulfilled' ? vocab.value         : null;
  STATE.conversations = conversations.status === 'fulfilled' ? conversations.value : null;
  STATE.prompts       = prompts.status       === 'fulfilled' ? prompts.value       : null;
  STATE.nextAction    = nextAction.status    === 'fulfilled' ? nextAction.value    : null;
  const me            = meResp.status        === 'fulfilled' ? meResp.value        : null;
  STATE.loadErrors = {
    progress:      progress.status      !== 'fulfilled' || progress.value      == null,
    vocab:         vocab.status         !== 'fulfilled' || vocab.value         == null,
    conversations: conversations.status !== 'fulfilled' || conversations.value == null,
    me:            meResp.status        !== 'fulfilled',
    prompts:       prompts.status       !== 'fulfilled',
    nextAction:    nextAction.status    !== 'fulfilled',
    // Below-fold loads start as `null` (not-yet-fetched). Set after PHASE 2.
    plan:          null,
    lessons:       null,
    vocabAll:      null,
  };

  // Resolve persona (stored selection → registry; falls back to a generic icon).
  let persona = null;
  try {
    const id = getStoredPersona?.()?.id || getStoredPersona?.();
    persona = id ? (getPersona ? getPersona(id) : null) : null;
    if (!persona && getStoredPersona) {
      const stored = getStoredPersona();
      if (stored && typeof stored === 'object') persona = stored;
    }
  } catch {}

  // Greeting hero — re-render with fresh progress.
  if (greetingHost) renderGreetingHero(greetingHost, currentUser(), STATE.progress);

  // Placement prompt uses `me` from the above-fold batch — no extra RTT.
  // Placement was hydrated independently as soon as the profile arrived;

  // Zone 1
  const action = localizeAction(STATE.nextAction?.action || rankNextAction(STATE));
  renderNextActionCard(root.querySelector('[data-slot="next"]'), action, persona);
  renderTopicQuest(root);

  // Zone 2 — all three compact metrics come from the server-owned progress
  // summary so the row reflects one authoritative language track.
  if (STATE.loadErrors.progress) {
    markSlotError(root.querySelector('[data-slot="loop-goal"]'), {
      message: t('home.goalLoadError') || "Couldn't load XP goal.",
      retry: () => loadAll(root, seq),
    });
    markSlotError(root.querySelector('[data-slot="loop-reviews"]'), {
      message: t('learn.loadFailedBody') || "Couldn't load reviews.",
      retry: () => loadAll(root, seq),
    });
    markSlotError(root.querySelector('[data-slot="loop-course"]'), {
      message: t('learn.loadFailedBody') || "Couldn't load course progress.",
      retry: () => loadAll(root, seq),
    });
  } else {
    renderLoopGoal(root.querySelector('[data-slot="loop-goal"]'), STATE.progress);
    renderLoopReviews(root.querySelector('[data-slot="loop-reviews"]'), STATE.progress);
    renderLoopCourse(root.querySelector('[data-slot="loop-course"]'), STATE.progress);
  }
  renderFreshStartHint(root.querySelector('[data-slot="fresh-start"]'), STATE.progress);
  renderConversationStarterReward(root, STATE.progress);

  // Tutor tip + streak milestone (above-fold; depend only on phase-1 data).
  renderTutorTip(
    root.querySelector('[data-slot="tutor-tip"]'),
    serverTutorTip() || inferTutorTip(STATE.progress, STATE.vocab, STATE.conversations),
  );
  renderScenarioRotation(root.querySelector('[data-slot="scenario-card"]'), STATE.progress);
  renderStreakMilestone(root.querySelector('[data-slot="milestone"]'), STATE.progress?.streak || 0);

  // Stagger entrance for above-fold cells.
  staggerCards(root.querySelector('.home-loop'), { stagger: 0, fromY: 6, duration: 0.24 }).catch(() => {});

  // Fire level-up celebration once per crossed threshold.
  maybeCelebrateLevelUp(STATE.progress);

  homeSnapshot = {
    owner: `${currentUser()?.uid || ''}:${getCachedLearnerProfilePrefs()?.targetLanguage || ''}`,
    at: Date.now(),
    data: Object.fromEntries(snapshotFields.map((key) => [key, STATE[key]])),
  };

  // PHASE 2 — the collapsed discovery panel only needs saved vocabulary.
  // Course roadmap and skill history now have single owners in Learn and You,
  // so Today no longer performs the legacy plan/lesson reads.
  const idleCb = (fn) => (window.requestIdleCallback || ((cb) => setTimeout(cb, 0)))(fn, { timeout: 1500 });
  idleCb(async () => {
    // Bail if the user navigated away during the idle window.
    if (isStale(root, seq)) return;
    const [vocabAll] = await Promise.allSettled([
      api('/api/vocab?status=all&limit=50', { method: 'GET' }),
    ]);
    if (isStale(root, seq)) return;
    STATE.vocabAll = vocabAll.status === 'fulfilled' ? vocabAll.value       : null;
    STATE.loadErrors.vocabAll = vocabAll.status !== 'fulfilled' || vocabAll.value == null;

    // Render the collapsed discovery content when its data is available.
    if (STATE.loadErrors.vocabAll) {
      markSlotError(root.querySelector('[data-slot="word-of-day"]'), {
        message: t('home.wordLoadError') || "Couldn't load Word of the Day.",
        retry: () => loadAll(root, seq),
      });
    } else {
      const targetLanguage = courseSummary().track?.targetLanguage
        || getLang();
      renderWordOfDay(root.querySelector('[data-slot="word-of-day"]'), STATE.vocabAll, targetLanguage);
    }
    renderTopicQuest(root);

    // Stagger entrance for the discover row.
    staggerCards(root.querySelector('.home-discover'), { stagger: 0, fromY: 10, duration: 0.24 }).catch(() => {});
  });
}

function renderSupportSurfaces(root) {
  if (!root?.querySelector) return;
  const supporter = getSupporterStatus();
  const impactSlot = root.querySelector('[data-slot="support-impact"]');
  if (impactSlot) {
    if (supporter?.active) {
      impactSlot.hidden = true;
      impactSlot.innerHTML = '';
    } else {
      impactSlot.innerHTML = supportImpactCardHTML({ variant: 'today' });
      impactSlot.hidden = false;
    }
  }

  const supportSlot = root.querySelector('[data-slot="support-banner"]');
  if (supportSlot) {
    if (shouldShowHomeSupportBanner()) {
      supportSlot.innerHTML = homeSupportBannerHTML();
      supportSlot.hidden = false;
    } else {
      supportSlot.hidden = true;
      supportSlot.innerHTML = '';
    }
  }

}

function renderConversationStarterReward(root, progress) {
  const slot = root?.querySelector?.('[data-slot="conversation-starter"]');
  if (!slot) return;
  const summary = progress?.summary || progress || {};
  const earned = Array.isArray(summary.earnedBadgeIds) && summary.earnedBadgeIds.includes('sessions_3');
  if (!earned || Number(summary.sessions || 0) < 3) {
    slot.hidden = true;
    slot.innerHTML = '';
    return;
  }
  slot.hidden = false;
  slot.innerHTML = `
    <div class="ui-card conversation-starter-card" role="status">
      <span class="conversation-starter-icon" aria-hidden="true"><i class="fa-solid fa-comments"></i></span>
      <div>
        <strong>${escapeHtml(t('home.starter.title') || 'Conversation Starter · +50 XP')}</strong>
        <p>${escapeHtml(t('home.starter.body') || 'Three completed sessions unlocked an advanced roleplay prompt. Your regular practice options stay available.')}</p>
      </div>
      <a class="btn btn-primary" href="#talk?mode=text&amp;chatMode=roleplay" data-act="conversation-starter-cta">${escapeHtml(t('home.starter.cta') || 'Try advanced roleplay')}</a>
    </div>`;
}

export async function mount(root, params = {}) {
  _mountAbort?.abort();
  _mountAbort = new AbortController();
  const seq = ++_loadSeq;
  resetState();
  const snapshotOwner = `${currentUser()?.uid || ''}:${getCachedLearnerProfilePrefs()?.targetLanguage || ''}`;
  if (homeSnapshot?.owner === snapshotOwner && Date.now() - homeSnapshot.at < 30_000) Object.assign(STATE, homeSnapshot.data);
  STATE.activationPlanReady = consumePlanReadyActivation();
  trackEvent('today_viewed');
  maybeClaimReferral();
  root.innerHTML = shellHTML();
  renderSupportSurfaces(root);
  window.addEventListener('habla:supporter-change', () => renderSupportSurfaces(root), { signal: _mountAbort.signal });

  // Click delegation. Anchors with hashes navigate via the router; only
  // bespoke actions (milestone share/dismiss, tip dismiss) need handlers.
  root.addEventListener('click', (e) => {
    const target = e.target.closest('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    if (target.dataset.busy === '1') return;
    target.dataset.busy = '1';
    // Visible feedback while the 500ms duplicate-click guard is active. The
    // CSS rule for [data-act].is-busy dims the element and disables pointer
    // events so a frustrated user can't keep tapping for nothing.
    target.classList.add('is-busy');
    target.setAttribute('aria-busy', 'true');
    setTimeout(() => {
      delete target.dataset.busy;
      target.classList.remove('is-busy');
      target.removeAttribute('aria-busy');
    }, 500);
    if (act === 'milestone-share') {
      const threshold = +target.dataset.streak || 0;
      shareStreakMilestone(threshold);
    } else if (act === 'milestone-dismiss') {
      const threshold = +target.dataset.streak || 0;
      dismissStreakMilestone(root.querySelector('[data-slot="milestone"]'), threshold);
    } else if (act === 'tip-dismiss') {
      const tipHost = root.querySelector('[data-slot="tutor-tip"]');
      if (tipHost) { tipHost.hidden = true; tipHost.innerHTML = ''; }
      try { localStorage.setItem(LS_TIP_DISMISSED, todayKey()); } catch {}
      trackEvent('home_tip_dismiss');
    } else if (act === 'tip-cta') {
      trackEvent('home_tip_cta');
    } else if (act === 'next-primary' || act === 'next-secondary') {
      const actionKind = target.dataset.actionKind || '';
      trackEvent('home_next_click', { which: act, kind: actionKind });
      trackEvent('retention_next_action_clicked', {
        surface: 'today_next_action',
        kind: actionKind,
        result: act === 'next-primary' ? 'primary' : 'secondary',
      });
      if (actionKind === 'first-talk' || actionKind === 'plan-ready') {
        trackEvent('first_practice_start', {
          surface: 'today_next_action',
          result: act === 'next-primary' ? 'voice' : 'text',
        });
      }
    } else if (act === 'topic-quest-step') {
      startTopicQuestStep(target.dataset.stepId || '');
    } else if (act === 'word-practice') {
      trackEvent('home_word_practice');
    } else if (act === 'phrase-practice') {
      trackEvent('home_phrase_practice');
    } else if (act === 'open-vocab') {
      trackEvent('home_open_vocab');
    } else if (act === 'fresh-start-cta') {
      trackEvent('home_fresh_start_cta');
    } else if (act === 'streak-zero-cta') {
      trackEvent('home_streak_zero_cta');
    } else if (act === 'support-impact-donate') {
      e.preventDefault();
      openSupportPage(target.dataset.supportReason || 'today_support_card');
    } else if (act === 'support-impact-claim') {
      claimSupporterDonation()
        .then(() => renderSupportSurfaces(root))
        .catch((err) => {
          nonCritical(err, 'home.supportImpactClaim');
          showToast(t('support.claimFailed') || 'Could not check supporter status. Try again.', 'error');
        });
    } else if (act === 'support-banner-donate') {
      e.preventDefault();
      openSupportPage(target.dataset.supportReason || 'home_banner');
    } else if (act === 'support-banner-claim') {
      claimSupporterDonation()
        .then(() => renderSupportSurfaces(root))
        .catch((err) => {
          nonCritical(err, 'home.supportClaim');
          showToast(t('support.claimFailed') || 'Could not check supporter status. Try again.', 'error');
        });
    } else if (act === 'support-banner-dismiss') {
      dismissHomeSupportBanner();
      renderSupportSurfaces(root);
    }
  }, { signal: _mountAbort.signal });

  pageEnter(root).catch(() => {});

  await loadAll(root, seq);

  if (params?.section === 'roadmap') {
    trackEvent('learn_hub_cta_click', { surface: 'today', source: 'legacy_roadmap_deep_link' });
    navigate('learn', { tab: 'course' });
    return;
  }

  // If a previous session set window.__habla.lastXP, briefly float a celebratory
  // "+N XP" near the goal ring. Best effort; silently no-op when missing.
  const lastXP = window.__habla?.lastXP;
  if (lastXP && lastXP > 0) {
    const anchor = root.querySelector('.loop-goal .goal-ring') || root.querySelector('[data-slot="loop-goal"]');
    floatXP(lastXP, anchor, { duration: 240, color: 'var(--hy-color-success)' }).catch(() => {});
    window.__habla.lastXP = 0;
  }
}

export function unmount() {
  _mountAbort?.abort();
  _mountAbort = null;
  _loadSeq++;
  /* keep state for fast remount */
}
