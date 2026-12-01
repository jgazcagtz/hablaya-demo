// Onboarding wizard — 4 steps → AI generates the personalized plan.
import { api } from '../api.js';
import { t, getLang } from '/i18n/index.js';
import { createLangPicker, LANG_LIST } from '../components/langPicker.js';
import { showToast } from '../components/toast.js';
import { renderPlanHandoff } from '../components/planHandoff.js';
import { mountPlacement, unmountPlacement } from './placement.js';
import { navigate } from '../router.js';
import { trackEvent } from '../lib/analytics.js';
import { queueOnboardingSupportPrompt } from '../lib/supportPromptSignal.js';
import { getGoalsFor, isLanguageSpecificGoal, MAX_GOALS } from '/lib/languageGoals.js';
import { pickAllowed } from '/lib/languages.js';
import { ABSOLUTE_BEGINNER_LEVEL, HABLAYA_LEVELS, friendlyCefrLevelLabel } from '/lib/levels.js';
import { getPendingPublicPracticeIntent } from '../lib/publicPracticeIntent.js';
import { mountPublicPracticeHandoff } from '../components/publicPracticeHandoff.js';
import { voicePlacementCopy } from '../lib/placementVoiceCopy.js';
import { openDonationModal } from '../lib/supporter.js';

const LEVELS = HABLAYA_LEVELS;
const STEP_TITLE_KEYS = [
  'onboarding.stepTarget',
  'onboarding.stepLevel',
  'onboarding.stepGoals',
  'onboarding.generating',
];

// sessionStorage persistence so a mid-flow refresh resumes where the
// learner left off. Per-tab + cleared on sign-out by sessionCleanup, so a
// new account starting onboarding in the same tab gets a fresh slate.
//
// STORAGE_VERSION bumped to 3 when CEFR self-rating became a required
// placement checkpoint. Older saved states may contain a user-picked level
// with no placement result, so they are intentionally dropped on load.
const STORAGE_KEY = 'habla.onboarding';
const STORAGE_VERSION = 4;
const STORAGE_TTL_MS = 24 * 60 * 60 * 1000;
const PLAN_READY_KEY = 'habla.activation.planReady';

function defaultState() {
  return {
    step: 1,
    nativeLanguage: '',
    targetLanguage: '',
    level: '',
    placementCompleted: false,
    placementCheckOpen: false,
    placementResult: null,
    goals: [],
    dialectChoice: null,
    hoursPerWeek: 2,
  };
}

function hasCurrentPlacement(state = _state) {
  return state.placementCompleted === true
    && LEVELS.includes(state.level)
    && !!state.targetLanguage
    && state.placementResult?.targetLanguage === state.targetLanguage
    && state.placementResult?.cefrLevel === state.level;
}

function clearPlacement(state = _state) {
  state.placementSessionId = null;
  state.level = '';
  state.placementCompleted = false;
  state.placementCheckOpen = false;
  state.placementResult = null;
  if (state.step > 2) state.step = 2;
}

function saveState() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: STORAGE_VERSION,
      savedAt: Date.now(),
      state: _state,
    }));
  } catch { /* private mode / quota — non-fatal, resume just won't work */ }
}

function loadState() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== STORAGE_VERSION) return null;
    if (typeof parsed.savedAt !== 'number' || (Date.now() - parsed.savedAt) > STORAGE_TTL_MS) return null;
    const s = parsed.state;
    if (!s || typeof s !== 'object') return null;
    if (!Number.isInteger(s.step) || s.step < 1 || s.step > 4) return null;
    if (typeof s.nativeLanguage !== 'string') return null;
    if (typeof s.targetLanguage !== 'string') return null;
    s.placementCompleted = s.placementCompleted === true;
    s.placementCheckOpen = s.placementCheckOpen === true;
    s.selfRateOpen = s.selfRateOpen === true;
    if (!Array.isArray(s.goals)) return null;
    if (!Number.isFinite(s.hoursPerWeek) || s.hoursPerWeek < 1 || s.hoursPerWeek > 14) return null;
    // dialectChoice is optional — null when the language has no choice or the
    // learner kept the default. Missing field → coerce to null for forward-
    // compat with mid-flow saves from before this field landed.
    if (s.dialectChoice !== null && typeof s.dialectChoice !== 'string') s.dialectChoice = null;
    s.nativeLanguage = s.nativeLanguage ? pickAllowed(s.nativeLanguage, '') : '';
    s.targetLanguage = s.targetLanguage ? pickAllowed(s.targetLanguage, '') : '';
    // Older checkpoints did not record which language was assessed. Keep
    // their other choices, but repeat placement instead of guessing.
    if (!hasCurrentPlacement(s)) clearPlacement(s);
    if (!s.nativeLanguage || !s.targetLanguage || s.nativeLanguage === s.targetLanguage) s.step = 1;
    // Step 4 = generating; never resume directly into the in-flight API call.
    if (s.step === 4) s.step = 3;
    return s;
  } catch { return null; }
}

function clearState() {
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

let _state = defaultState();
let _viewAbort = null;
let _lastStepTracked = 0;
let _generationState = 'idle';

function onboardingMeta(extra = {}) {
  return {
    surface: 'onboarding',
    step: _state.step,
    nativeLanguage: _state.nativeLanguage,
    targetLanguage: _state.targetLanguage || '',
    level: _state.level,
    placement_completed: _state.placementCompleted === true,
    goal_count: _state.goals.length,
    ...extra,
  };
}

function markPlanReadyForToday() {
  try {
    localStorage.setItem(PLAN_READY_KEY, JSON.stringify({
      ts: Date.now(),
      targetLanguage: _state.targetLanguage || '',
      nativeLanguage: _state.nativeLanguage || '',
      level: _state.level || '',
      placement_completed: _state.placementCompleted === true,
      goal_count: _state.goals.length,
    }));
  } catch { /* non-critical activation hint */ }
}

function shellHTML() {
  return `
    <div class="onboarding-shell tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <h1 class="sr-only">${t('routes.onboarding') || 'Onboarding'}</h1>
      <div class="onboarding-progress" role="progressbar" aria-label="${escAttr(t('onboarding.progressLabel') || 'Onboarding progress')}" aria-valuemin="1" aria-valuemax="4"></div>
      <div class="onboarding-card glass" data-step-host></div>
      <div class="onboarding-nav">
        <button type="button" class="btn btn-ghost" data-act="back" data-i18n="common.back">Back</button>
        <button type="button" class="btn btn-primary" data-act="next" data-i18n="common.next">Next</button>
      </div>
    </div>`;
}

function paintProgress(root) {
  const p = root.querySelector('.onboarding-progress');
  p.innerHTML = '';
  for (let i = 1; i <= 4; i++) {
    const dot = document.createElement('span');
    dot.className = 'progress-dot' + (i <= _state.step ? ' active' : '');
    p.appendChild(dot);
  }
  p.setAttribute('aria-valuenow', _state.step);
  const stepTitle = t(STEP_TITLE_KEYS[_state.step - 1]) || '';
  p.setAttribute(
    'aria-valuetext',
    t('onboarding.stepProgress', { current: _state.step, total: 4, title: stepTitle })
      || `Step ${_state.step} of 4${stepTitle ? `: ${stepTitle}` : ''}`,
  );
}

function onboardingPickerLabels() {
  return {
    searchPlaceholder: t('langPicker.searchPlaceholder') || 'Search languages...',
    searchLabel: t('langPicker.searchLabel') || 'Search languages',
    noMatches: t('langPicker.noMatches') || 'No languages match "{query}".',
    voiceReady: t('langPicker.voiceReady') || 'Voice ready',
    toneBeta: t('langPicker.toneBeta') || 'Tone beta',
    structuredCourse: t('langPicker.structuredCourse') || t('learn.courseTab') || 'Structured course',
    coursePreview: t('langPicker.coursePreview') || t('learn.preview') || 'Course preview',
    aiPractice: t('langPicker.aiPractice') || t('nav.practice') || 'AI practice',
    // Expanded onboarding never displays the compact picker's label. Keep its
    // existing English default until a reviewed dictionary entry is available.
    chooseLanguage: 'Choose language',
    lockedUnlock: t('support.unlockLanguagesShort') || 'Unlock all languages',
  };
}

function renderStep1(host) {
  host.innerHTML = `
    <h2 data-i18n="onboarding.stepNative">Which language do you think in?</h2>
    <p class="muted" data-i18n="onboarding.stepNativeHint"></p>
    <div data-slot="native-picker"></div>
    <h2 class="onboarding-combined-heading" data-i18n="onboarding.stepTarget">Which language do you want to learn?</h2>
    <div data-slot="target-picker"></div>`;
  const nativePick = createLangPicker({
    value: _state.nativeLanguage,
    exclude: _state.targetLanguage ? [_state.targetLanguage] : [],
    labels: onboardingPickerLabels(),
    onChange: (v) => { _state.nativeLanguage = v; },
  });
  const targetPick = createLangPicker({
    value: _state.targetLanguage,
    exclude: [_state.nativeLanguage],
    labels: onboardingPickerLabels(),
    showCourseAvailability: true,
    courseLanguages: window.__habla?.config?.courseV3?.targetLanguages || [],
    coursePreview: window.__habla?.config?.courseV3?.mode === 'preview',
    onChange: (v) => {
      // Drop any language-specific goals/dialect when the target shifts so a
      // returning learner doesn't carry stale e.g. JLPT picks into Spanish.
      pruneStaleLanguageGoals(_state.targetLanguage, v);
      if (_state.targetLanguage !== v) clearPlacement();
      _state.targetLanguage = v;
    },
  });
  host.querySelector('[data-slot="native-picker"]').appendChild(nativePick.el);
  host.querySelector('[data-slot="target-picker"]').appendChild(targetPick.el);
}

function renderStep3(host, root) {
  if (hasCurrentPlacement() && !_state.placementCheckOpen) {
    host.innerHTML = `
      <h2>${escAttr(voicePlacementCopy('title', getLang()))}</h2>
      <div class="placement-required-result">
        <p class="eyebrow" data-i18n="placement.youAre">Your level</p>
        <strong>${escAttr(friendlyCefrLevelLabel(_state.level))}</strong>
        <p class="muted" data-i18n="onboarding.stepLevelPlaced">Great. We will use this placement result to build your first plan.</p>
      </div>
      <button type="button" class="link-btn" data-act="retake-placement" data-i18n="placement.retake">Re-take</button>
      <p class="field-error" data-slot="placement-error" hidden role="alert"></p>`;
    return;
  }

  host.innerHTML = `
    <h2>${escAttr(voicePlacementCopy('title', getLang()))}</h2>
    <p class="muted">${escAttr(voicePlacementCopy('intro', getLang()))}</p>
    <div class="placement-required-note" role="note">
      <i class="fa-solid fa-shield-check" aria-hidden="true"></i>
      <span data-i18n="onboarding.stepLevelRequired">Placement is required before we can generate your first plan.</span>
    </div>
    <div class="onboarding-level-actions" ${_state.placementCheckOpen ? 'hidden' : ''}>
      <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="check-placement">
        <i class="fa-solid fa-microphone" aria-hidden="true"></i>
        <span>${escAttr(voicePlacementCopy('start', getLang()))}</span>
      </button>
      <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="start-a0">
        <i class="fa-solid fa-seedling" aria-hidden="true"></i>
        <span data-i18n="onboarding.startA0">I'm brand new, start at A0</span>
      </button>
      <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="self-rate">
        <i class="fa-solid fa-sliders" aria-hidden="true"></i>
        <span data-i18n="onboarding.selfRate">I know some — pick my level</span>
      </button>
    </div>
    <div class="chip-group onboarding-self-rate" data-slot="self-rate-chips" ${_state.selfRateOpen ? '' : 'hidden'}>
      ${LEVELS.map((level) => `
        <button type="button" class="chip" data-act="self-rate-level" data-level="${escAttr(level)}">
          <span class="chip-label">${escAttr(friendlyCefrLevelLabel(level))}</span>
        </button>`).join('')}
    </div>
    <div class="placement-inline-host" data-slot="placement-inline" ${_state.placementCheckOpen ? '' : 'hidden'}></div>
    <p class="field-error" data-slot="placement-error" hidden role="alert"></p>`;

  const placementHost = host.querySelector('[data-slot="placement-inline"]');
  if (!_state.placementCheckOpen) return;
  mountInlinePlacement(placementHost, root);
}

function mountInlinePlacement(placementHost, root) {
  const placementState = _state;
  const signal = _viewAbort?.signal;
  const targetLanguage = _state.targetLanguage;
  mountPlacement({
    host: placementHost,
    targetLanguage: targetLanguage || 'en',
    nativeLanguage: _state.nativeLanguage || 'es',
    allowSkipToSelfRate: true,
    surface: 'onboarding',
    mode: 'voice_v2',
    resumeSessionId: _state.placementSessionId || null,
    onSessionStarted: (sessionId) => {
      if (signal?.aborted || _state !== placementState || _state.targetLanguage !== targetLanguage) return;
      _state.placementSessionId = sessionId;
      saveState();
    },
    onComplete: (result) => {
      if (signal?.aborted || _state !== placementState || _state.targetLanguage !== targetLanguage || !placementHost.isConnected) return;
      if (!result?.cefrLevel || !LEVELS.includes(result.cefrLevel)) {
        showToast(t('placement.errorTitle') || 'Could not complete placement. Please try again.', 'error');
        return;
      }
      _state.level = result.cefrLevel;
      _state.placementCompleted = true;
      _state.placementSessionId = null;
      _state.placementCheckOpen = false;
      _state.placementResult = {
        cefrLevel: result.cefrLevel,
        targetLanguage,
        source: 'placement',
        completedAt: Date.now(),
      };
      showToast(`${t('placement.youAre') || 'Your level:'} ${friendlyCefrLevelLabel(result.cefrLevel)}`, 'success');
      trackEvent('onboarding_step_complete', onboardingMeta({ result: 'placement' }));
      saveState();
      setNextEnabled(root, validate());
      setTimeout(() => {
        if (!signal?.aborted && _state === placementState && _state.step === 2 && _state.targetLanguage === targetLanguage && hasCurrentPlacement()) {
          _state.step++;
          saveState();
          renderStep(root);
        }
      }, 650);
    },
    onSkip: () => {
      if (signal?.aborted || _state !== placementState) return;
      _state.placementCheckOpen = false;
      saveState();
      renderStep(root, { focusHeading: false });
    },
  });
}

async function startAtA0(root, button) {
  await applyLevelChoice(root, ABSOLUTE_BEGINNER_LEVEL, 'a0_self_start', button);
}

// Shared by "start at A0" and the self-rate chips: persists the chosen CEFR
// level as this learner's placement result without a mic-dependent test.
async function applyLevelChoice(root, level, source, button) {
  if (hasCurrentPlacement()) return;
  if (!_state.targetLanguage || _state.targetLanguage === _state.nativeLanguage) {
    _state.step = 1;
    saveState();
    renderStep(root);
    showToast(t('onboarding.stepTarget') || 'Choose the language you want to learn.', 'warning');
    return;
  }
  const placementState = _state;
  const signal = _viewAbort?.signal;
  const targetLanguage = _state.targetLanguage;
  const nextBtn = root.querySelector('[data-act="next"]');
  const oldText = button?.textContent;
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  }
  if (nextBtn) nextBtn.disabled = true;
  try {
    await api('/api/me', {
      method: 'PATCH',
      body: {
        nativeLanguage: _state.nativeLanguage,
        targetLanguage,
        cefrLevel: level,
      },
    });
    if (signal?.aborted || _state !== placementState || _state.targetLanguage !== targetLanguage || !root.isConnected) return;
    _state.level = level;
    _state.placementCompleted = true;
    _state.placementCheckOpen = false;
    _state.placementResult = {
      cefrLevel: level,
      targetLanguage,
      source,
      completedAt: Date.now(),
    };
    showToast(`${t('placement.youAre') || 'Your level:'} ${friendlyCefrLevelLabel(level)}`, 'success');
    trackEvent('onboarding_step_complete', onboardingMeta({ result: source }));
    saveState();
    setNextEnabled(root, validate());
    setTimeout(() => {
      if (!signal?.aborted && _state === placementState && _state.step === 2 && _state.targetLanguage === targetLanguage && hasCurrentPlacement()) {
        _state.step++;
        saveState();
        renderStep(root);
      }
    }, 450);
  } catch (e) {
    if (signal?.aborted || _state !== placementState || _state.targetLanguage !== targetLanguage || !root.isConnected) return;
    if (['language_unlock_required', 'placement_retake_unlock_required'].includes(e?.body?.error || e?.code)) {
      openDonationModal('onboarding_language_unlock');
    }
    showToast(t('onboarding.generatingError') || 'Could not save your starting level. Please try again.', 'error');
    setNextEnabled(root, validate());
    if (button) button.disabled = false;
  } finally {
    if (button) {
      button.removeAttribute('aria-busy');
      if (oldText) button.setAttribute('aria-label', oldText.trim());
    }
  }
}

function escAttr(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

// Render a single goal chip. `recommended` adds the "Recommended" badge for
// exam goals whose levels include the learner's CEFR. Label resolves via
// i18n with a fallback derived from the goal id (so unknown locales still
// show a readable string).
function renderGoalChip(targetLang, group, goal) {
  const isUniversal = group === 'universal';
  const i18nKey = isUniversal
    ? `goals.universal.${goal.id}`
    : `goals.${targetLang}.${goal.id}`;
  const fallback = goal.id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const label = t(i18nKey) || fallback;
  const active = _state.goals.includes(goal.id);
  const recommended = group === 'exams'
    && Array.isArray(goal.levels)
    && goal.levels.includes(_state.level);
  return `
    <button type="button" data-goal="${escAttr(goal.id)}"
            class="chip ${active ? 'active' : ''} ${recommended ? 'goal-chip-recommended' : ''}"
            aria-pressed="${active}"
            aria-label="${escAttr(label)}${recommended ? ' — ' + (t('onboarding.recommended') || 'Recommended') : ''}">
      <i class="fa-solid fa-${escAttr(goal.icon || 'star')}" aria-hidden="true"></i>
      <span class="chip-label">${escAttr(label)}</span>
      ${recommended ? `<span class="chip-badge" aria-hidden="true">${t('onboarding.recommended') || 'Recommended'}</span>` : ''}
    </button>`;
}

function renderGoalSection(targetLang, sectionId, sectionLabel, items) {
  if (!items || !items.length) return '';
  const chips = items.map((g) => renderGoalChip(targetLang, sectionId, g)).join('');
  return `
    <fieldset class="goal-section" data-section="${sectionId}">
      <legend class="goal-section-label">${escAttr(sectionLabel)}</legend>
      <div class="chip-group">${chips}</div>
    </fieldset>`;
}

function renderDialectGroup(targetLang, dc) {
  if (!dc) return '';
  const sectionLabel = dc.key === 'register'
    ? (t('onboarding.registerLabel') || 'Speech register')
    : dc.key === 'script'
      ? (t('onboarding.scriptLabel')   || 'Script preference')
      : (t('onboarding.dialectLabel')  || 'Dialect / regional flavor');
  const current = _state.dialectChoice || dc.default;
  const opts = dc.options.map((opt) => {
    const i18nKey = `goals.${targetLang}.${dc.key}.${opt}`;
    const fallback = opt.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const label = t(i18nKey) || fallback;
    const checked = current === opt;
    return `
      <label class="dialect-pill ${checked ? 'active' : ''}">
        <input type="radio" name="dialect-choice" value="${escAttr(opt)}" ${checked ? 'checked' : ''} />
        <span>${escAttr(label)}</span>
      </label>`;
  }).join('');
  return `
    <fieldset class="goal-section" data-section="dialect">
      <legend class="goal-section-label">${escAttr(sectionLabel)}</legend>
      <div class="dialect-row" role="radiogroup">${opts}</div>
    </fieldset>`;
}

function renderStep4(host) {
  const targetLang = _state.targetLanguage || 'en';
  const groups = getGoalsFor(targetLang);
  const universalLabel = t('onboarding.section_universal') || 'Universal';
  const examsLabel     = t('onboarding.section_exams')     || 'Exams & certifications';
  const culturalLabel  = t('onboarding.section_cultural')  || 'Culture & media';
  const regionalLabel  = t('onboarding.section_regional')  || 'Regional / lifestyle';

  host.innerHTML = `
    <h2 data-i18n="onboarding.stepGoals">What are your goals?</h2>
    <p class="muted" data-i18n="onboarding.stepGoalsHint"></p>
    <div class="goal-sections" role="group"
         aria-label="${escAttr(t('onboarding.stepGoals') || 'Goals')}"
         aria-required="true"
         aria-invalid="${_state.goals.length === 0 ? 'true' : 'false'}">
      ${renderGoalSection(targetLang, 'universal', universalLabel, groups.universal)}
      ${renderGoalSection(targetLang, 'exams',     examsLabel,     groups.exams)}
      ${renderGoalSection(targetLang, 'cultural',  culturalLabel,  groups.cultural)}
      ${renderGoalSection(targetLang, 'regional',  regionalLabel,  groups.regional)}
      ${renderDialectGroup(targetLang, groups.dialectChoice)}
    </div>
    <p class="field-error" data-slot="goals-error" hidden role="alert"></p>
    <h3 id="onboarding-hours-label" style="margin-top:1.5rem" data-i18n="onboarding.stepHours">How many hours per week?</h3>
    <div class="hours-slider">
      <input id="onboarding-hours" type="range" min="1" max="14" step="1" value="${_state.hoursPerWeek}"
             aria-labelledby="onboarding-hours-label" aria-describedby="onboarding-hours-value"
             aria-valuetext="${escAttr(t('onboarding.hoursValue', { hours: _state.hoursPerWeek }) || `${_state.hoursPerWeek} hours per week`)}" required>
      <output id="onboarding-hours-value" for="onboarding-hours">${_state.hoursPerWeek}h</output>
    </div>`;

  const sections = host.querySelector('.goal-sections');
  const err = host.querySelector('[data-slot="goals-error"]');

  sections.addEventListener('click', (e) => {
    const tgt = e.target.closest('[data-goal]');
    if (!tgt) return;
    const id = tgt.dataset.goal;
    const has = _state.goals.includes(id);
    if (has) {
      _state.goals = _state.goals.filter((g) => g !== id);
    } else {
      // Cap at MAX_GOALS — the AI gets diluted if we pass too many hints, and
      // the UX gets messy. Surface a quick toast instead of silently rejecting.
      if (_state.goals.length >= MAX_GOALS) {
        showToast(
          t('onboarding.goalsCap', { max: MAX_GOALS })
            || `You can pick up to ${MAX_GOALS} goals.`,
          'warning'
        );
        return;
      }
      _state.goals = [..._state.goals, id];
    }
    const active = _state.goals.includes(id);
    tgt.classList.toggle('active', active);
    tgt.setAttribute('aria-pressed', String(active));
    const empty = _state.goals.length === 0;
    sections.setAttribute('aria-invalid', empty ? 'true' : 'false');
    if (!empty && err) err.hidden = true;
    // Custom-control click doesn't fire native change/input events, so bubble
    // a synthetic one so the wizard root listener re-evaluates Next-button state.
    sections.dispatchEvent(new Event('change', { bubbles: true }));
  });

  // Dialect/register/script radio. Native change event auto-bubbles to the
  // wizard root listener, so the validate() recompute happens for free.
  sections.addEventListener('change', (e) => {
    if (e.target?.name === 'dialect-choice') {
      _state.dialectChoice = e.target.value;
      // Repaint pill highlight.
      sections.querySelectorAll('.dialect-pill').forEach((pill) => {
        const inp = pill.querySelector('input');
        pill.classList.toggle('active', !!(inp && inp.checked));
      });
    }
  });

  const slider = host.querySelector('input[type=range]');
  const out = host.querySelector('output');
  slider.addEventListener('input', () => {
    _state.hoursPerWeek = +slider.value;
    out.textContent = `${slider.value}h`;
    slider.setAttribute(
      'aria-valuetext',
      t('onboarding.hoursValue', { hours: slider.value }) || `${slider.value} hours per week`,
    );
  });
}

// When the learner returns to step 2 and changes target language, language-
// specific goal ids no longer make sense (e.g. picking 'jlpt_n3' then
// switching to Spanish). Strip language-specific ids; keep universal ones
// (travel/work/social/move) since they apply across all languages.
function pruneStaleLanguageGoals(prevTarget, nextTarget) {
  if (prevTarget === nextTarget) return;
  _state.goals = _state.goals.filter((id) => !isLanguageSpecificGoal(prevTarget, id));
  _state.dialectChoice = null;
}

function renderStep5(host) {
  host.innerHTML = `
    <h2 data-i18n="onboarding.stepGenerate">Generating your plan…</h2>
    <p class="muted" data-i18n="onboarding.stepGenerateBody"></p>
    <div class="generating-orb" aria-hidden="true"></div>
    <pre class="generating-log" aria-live="polite"></pre>`;
}

function setGenerationState(root, state) {
  _generationState = state;
  const shell = root.querySelector('.onboarding-shell');
  const next = root.querySelector('[data-act="next"]');
  const back = root.querySelector('[data-act="back"]');
  const nav = root.querySelector('.onboarding-nav');
  const orb = root.querySelector('.generating-orb');
  if (shell) shell.dataset.generationState = state;
  if (orb) orb.hidden = state !== 'generating';

  if (state === 'generating') {
    if (nav) nav.hidden = false;
    if (next) next.hidden = true;
    if (back) back.hidden = true;
    return;
  }
  if (state === 'error') {
    if (nav) nav.hidden = false;
    if (next) {
      next.hidden = false;
      next.disabled = false;
      next.textContent = t('common.retry') || 'Retry';
      next.dataset.i18n = 'common.retry';
    }
    if (back) back.hidden = false;
  }
}

function showPlanHandoff(root, plan) {
  const host = root.querySelector('[data-step-host]');
  if (!host) return;
  host.innerHTML = renderPlanHandoff(plan);
  mountPublicPracticeHandoff(host, { signal: _viewAbort?.signal });
  const progress = root.querySelector('.onboarding-progress');
  progress?.setAttribute(
    'aria-valuetext',
    t('onboarding.handoffProgress') || 'Course ready: review your starting roadmap',
  );
  const nav = root.querySelector('.onboarding-nav');
  if (nav) nav.hidden = true;
  requestAnimationFrame(() => {
    const heading = host.querySelector('#onboarding-plan-ready-title');
    try { heading?.focus({ preventScroll: true }); } catch { heading?.focus?.(); }
  });
}

function setNextEnabled(root, enabled) {
  root.querySelector('[data-act="next"]').disabled = !enabled;
}

function validate() {
  if (_state.step === 1) return !!_state.nativeLanguage
    && !!_state.targetLanguage
    && _state.targetLanguage !== _state.nativeLanguage;
  if (_state.step === 2) return hasCurrentPlacement();
  if (_state.step === 3) {
    return _state.goals.length >= 1
      && Number.isFinite(_state.hoursPerWeek)
      && _state.hoursPerWeek >= 1
      && _state.hoursPerWeek <= 14;
  }
  return true;
}

function showFieldError(root) {
  if (_state.step === 2) {
    const err = root.querySelector('[data-slot="placement-error"]');
    if (err && !_state.placementCompleted) {
      err.hidden = false;
      err.textContent = (t && t('onboarding.stepLevelRequired')) || 'Placement is required before we can generate your first plan.';
      root.querySelector('[data-act="start-a0"], [data-act="check-placement"], [data-slot="placement-inline"] button, [data-act="retake-placement"]')?.focus();
    }
  }
  // Surfaces the *first* invalid field for the current step. Called on Next
  // click when validate() returns false. Kept lightweight — no full error
  // banner, just a single inline message + focus.
  if (_state.step === 3) {
    const err = root.querySelector('[data-slot="goals-error"]');
    if (err && _state.goals.length === 0) {
      err.hidden = false;
      err.textContent = (t && t('onboarding.goalsRequired')) || 'Pick at least one goal so we can tailor your plan.';
      const firstChip = root.querySelector('.chip-group [data-goal]');
      firstChip?.focus();
    }
  }
}

async function generatePlan(root) {
  if (_generationState === 'generating') return;
  setGenerationState(root, 'generating');
  const log = root.querySelector('.generating-log');
  if (!hasCurrentPlacement()) {
    showToast(t('onboarding.stepLevelRequired') || 'Placement is required before we can generate your first plan.', 'warning');
    _state.step = 2;
    saveState();
    renderStep(root);
    return;
  }
  if (!Array.isArray(_state.goals) || _state.goals.length < 1) {
    showToast(t('onboarding.goalsRequired') || 'Pick at least one goal so we can tailor your plan.', 'warning');
    _state.step = 3;
    saveState();
    renderStep(root);
    return;
  }
  // The previous implementation ran a fake setInterval that printed scripted
  // "Designing Unit 1…" messages every 700ms regardless of how long the API
  // actually took. That desynced from real /api/plan latency: a 400ms
  // response showed two fake lines, a 6s response looped indefinitely. Now
  // we just render an honest microcopy hint and let the orb animation carry
  // the visual progress — when /api/plan resolves we show the success line.
  log.textContent = (t('onboarding.generatingHint') || 'This usually takes a few seconds.') + '\n';
  trackEvent('onboarding_plan_generate_start', onboardingMeta({ result: 'start' }));
  try {
    const response = await api('/api/plan', {
      method: 'POST',
      body: {
        nativeLanguage: _state.nativeLanguage,
        targetLanguage: _state.targetLanguage,
        level: _state.level,
        goals: _state.goals,
        // Optional — server only honors when the target language defines a
        // dialectChoice. Missing/null here = fall back to that language's
        // default register on the server side.
        dialectChoice: _state.dialectChoice || null,
        hoursPerWeek: _state.hoursPerWeek,
      },
    });
    log.textContent += 'OK: ' + (t('onboarding.generatingSuccess') || 'Plan ready.') + '\n';
    setGenerationState(root, 'success');
    trackEvent('onboarding_plan_generate_success', onboardingMeta({ result: 'success' }));
    markPlanReadyForToday();
    showPlanHandoff(root, response?.plan || {});
    trackEvent('onboarding_step_view', onboardingMeta({ result: 'plan_handoff' }));
    clearState();
    _state = defaultState();
  } catch (e) {
    if (e.status === 429) showToast(t('chat.rateLimit'), 'error');
    else showToast(t('onboarding.generatingError') || 'Couldn\'t generate your plan. Please try again.', 'error');
    log.textContent += (t('onboarding.generatingRetryHint') || 'We could not generate the plan. Check your connection and try again.') + '\n';
    setGenerationState(root, 'error');
  }
}

// Friendly micro-copy that nudges the learner forward without sounding like
// a wizard. Falls back to silence for any step we don't have a key for.
const MICRO_COPY_KEYS = {
  2: 'onboarding.microcopyPlacement',
  3: 'onboarding.microcopyGoals',
};

function paintMicroCopy(root) {
  let host = root.querySelector('.onboarding-microcopy');
  if (!host) {
    host = document.createElement('p');
    host.className = 'onboarding-microcopy muted';
    host.setAttribute('aria-live', 'polite');
    const card = root.querySelector('.onboarding-card');
    if (card) card.parentNode.insertBefore(host, card);
  }
  const key = MICRO_COPY_KEYS[_state.step];
  if (!key) { host.hidden = true; host.textContent = ''; return; }
  host.hidden = false;
  host.textContent = t(key) || '';
}

function renderStep(root, { focusHeading = true } = {}) {
  const host = root.querySelector('[data-step-host]');
  host.querySelectorAll('[data-slot="placement-inline"]').forEach((placementHost) => {
    unmountPlacement(placementHost);
  });
  const renderers = [renderStep1, renderStep3, renderStep4, renderStep5];
  renderers[_state.step - 1](host, root);
  paintProgress(root);
  paintMicroCopy(root);
  setNextEnabled(root, validate());
  if (_lastStepTracked !== _state.step) {
    _lastStepTracked = _state.step;
    trackEvent('onboarding_step_view', onboardingMeta({ result: 'view' }));
  }
  // Re-bind translation
  host.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n) || el.textContent; });
  if (_state.step === 4) {
    generatePlan(root);
  } else {
    setGenerationState(root, 'idle');
    const next = root.querySelector('[data-act="next"]');
    next.hidden = false;
    next.textContent = t('common.next') || 'Next';
    next.dataset.i18n = 'common.next';
    root.querySelector('[data-act="back"]').hidden = _state.step === 1;
  }
  if (focusHeading) {
    const heading = host.querySelector('h2');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      requestAnimationFrame(() => {
        if (!heading.isConnected) return;
        try { heading.focus({ preventScroll: true }); } catch { heading.focus?.(); }
      });
    }
  }
}

export async function mount(root, params = {}) {
  _viewAbort?.abort();
  _viewAbort = new AbortController();
  _lastStepTracked = 0;
  _generationState = 'idle';
  // Resume from a prior in-flight onboarding if one exists in this tab.
  // loadState() validates shape, version, and TTL — anything off → fresh start.
  const restored = loadState();
  _state = restored || defaultState();
  if (restored) {
    trackEvent('returning_user_resume', onboardingMeta({ result: 'restored' }));
  }
  const requestedTarget = params?.target || getPendingPublicPracticeIntent()?.targetLanguage || '';
  const allowedTargets = new Set(LANG_LIST.map((l) => l.code));
  if (!restored && allowedTargets.has(requestedTarget)) {
    _state.targetLanguage = requestedTarget;
    if (_state.nativeLanguage === requestedTarget) {
      _state.nativeLanguage = '';
    }
  }
  root.innerHTML = shellHTML();
  if (restored && requestedTarget && requestedTarget !== restored.targetLanguage) {
    const notice = document.createElement('p'); notice.className = 'muted'; notice.setAttribute('role', 'status');
    notice.textContent = `${t('home.next.continueTitle')}: ${restored.targetLanguage.toUpperCase()} · ${t('onboarding.stepTarget')} (${requestedTarget.toUpperCase()})`;
    root.querySelector('.onboarding-shell')?.prepend(notice);
  }
  // i18n auto-applies to data-i18n
  renderStep(root, { focusHeading: false });
  root.addEventListener('click', (e) => {
    const tgt = e.target.closest('[data-act]');
    if (!tgt) return;
    if (tgt.dataset.act === 'next') {
      if (_state.step === 4 && _generationState === 'error') {
        generatePlan(root);
      } else if (_state.step < 4 && validate()) {
        trackEvent('onboarding_step_complete', onboardingMeta({ result: 'next' }));
        _state.step++;
        saveState();
        renderStep(root);
      } else if (_state.step < 4) {
        showFieldError(root);
      }
    } else if (tgt.dataset.act === 'back') {
      if (_state.step > 1) { _state.step--; saveState(); renderStep(root); }
    } else if (tgt.dataset.act === 'retake-placement') {
      _state.placementSessionId = null;
      _state.placementCheckOpen = true;
      saveState();
      renderStep(root, { focusHeading: false });
    } else if (tgt.dataset.act === 'check-placement') {
      _state.placementCheckOpen = true;
      saveState();
      renderStep(root, { focusHeading: false });
      root.querySelector('[data-slot="placement-inline"] button')?.focus();
    } else if (tgt.dataset.act === 'start-a0') {
      startAtA0(root, tgt);
    } else if (tgt.dataset.act === 'self-rate') {
      _state.selfRateOpen = !(_state.selfRateOpen === true);
      saveState();
      renderStep(root, { focusHeading: false });
    } else if (tgt.dataset.act === 'self-rate-level') {
      if (LEVELS.includes(tgt.dataset.level)) applyLevelChoice(root, tgt.dataset.level, 'self_rated', tgt);
    } else if (tgt.dataset.act === 'finish-plan') {
      trackEvent('onboarding_step_complete', { surface: 'onboarding', step: 4, result: 'plan_handoff' });
      // Learn consumes this in-memory handoff exactly once after its UI mounts.
      queueOnboardingSupportPrompt();
      navigate('learn', { tab: 'course' });
    } else if (tgt.dataset.act === 'finish-talk') {
      // First-session suggestion: the roadmap stays one tap away, but the
      // first thing a new learner is offered is a real conversation.
      trackEvent('onboarding_step_complete', { surface: 'onboarding', step: 4, result: 'plan_handoff_talk' });
      trackEvent('first_practice_start', { surface: 'onboarding_handoff', result: 'voice' });
      queueOnboardingSupportPrompt();
      navigate('talk', { mode: 'voice' });
    }
  }, { signal: _viewAbort.signal });
  // Update next-enabled on input changes; persist so a mid-step refresh resumes.
  root.addEventListener('change', () => { setNextEnabled(root, validate()); saveState(); }, { signal: _viewAbort.signal });
  root.addEventListener('input', () => { setNextEnabled(root, validate()); saveState(); }, { signal: _viewAbort.signal });
}

export function unmount() {
  document.querySelectorAll('[data-slot="placement-inline"]').forEach((host) => unmountPlacement(host));
  _viewAbort?.abort();
  _viewAbort = null;
  /* state kept across nav for resume */
}
