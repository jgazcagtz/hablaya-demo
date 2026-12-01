// Learner-facing bridge between placement, plan generation, and the first
// course action. The server owns placement/course decisions; this component
// only presents the additive public plan fields.

import { getLang, t } from '/i18n/index.js';

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function taskLabel(task = {}) {
  const id = String(task.id || '');
  return t(`onboarding.handoffTask.${id}`) || task.label || id;
}

function placementCopy(bridge = {}) {
  const level = String(bridge.level || '');
  const topic = String(bridge.startTopicTitle || '');
  const localized = t('onboarding.handoffPlacementBody', { level, topic })
    || `Your ${level} course starts with ${topic}.`;
  // The deterministic server explanation includes exact evidence in English.
  // Other UI locales use the same structured bridge through localized copy
  // instead of unexpectedly dropping an English paragraph into onboarding.
  return getLang?.() === 'en' && bridge.explanation
    ? bridge.explanation
    : localized;
}

export function renderPlanHandoff(plan = {}) {
  const bridge = asObject(plan.placementBridge);
  const syllabus = asObject(plan.weeklySyllabus);
  const tasks = asArray(syllabus.tasks).filter((task) => task && typeof task === 'object');
  const level = String(bridge.level || plan.level || '');
  const weeklyHours = Math.max(0, Number(syllabus.hoursPerWeek || plan.hoursPerWeek) || 0);
  const placement = placementCopy({
    ...bridge,
    level,
    startTopicTitle: bridge.startTopicTitle || '',
  });
  const courseEnabled = typeof window !== 'undefined' && window.__habla?.courseV3Enabled === true;
  const handoffCta = courseEnabled
    ? (t('onboarding.handoffCta') || 'Open my roadmap')
    : (t('nav.today') || 'Today');

  return `
    <section class="onboarding-plan-handoff" aria-labelledby="onboarding-plan-ready-title">
      <header class="onboarding-plan-handoff-head">
        <span class="onboarding-plan-handoff-icon" aria-hidden="true"><i class="fa-solid fa-route"></i></span>
        <div>
          <p class="onboarding-plan-handoff-eyebrow">${escapeHtml(t('onboarding.handoffEyebrow') || 'Your course is ready')}</p>
          <h2 id="onboarding-plan-ready-title" tabindex="-1">${escapeHtml(t('onboarding.handoffTitle') || 'Here is your starting roadmap')}</h2>
          <p>${escapeHtml(t('onboarding.handoffBody') || 'Your placement and weekly rhythm now lead into one clear next step.')}</p>
        </div>
      </header>

      <article class="onboarding-handoff-placement">
        <div class="onboarding-handoff-card-title">
          <i class="fa-solid fa-location-dot" aria-hidden="true"></i>
          <h3>${escapeHtml(t('onboarding.handoffPlacementTitle') || 'Why you start here')}</h3>
          ${level ? `<span>${escapeHtml(level)}</span>` : ''}
        </div>
        <p>${escapeHtml(placement)}</p>
      </article>

      ${tasks.length ? `
        <article class="onboarding-handoff-week">
          <div class="onboarding-handoff-card-title">
            <i class="fa-regular fa-calendar-check" aria-hidden="true"></i>
            <h3>${escapeHtml(t('onboarding.handoffWeekTitle') || 'Your weekly syllabus')}</h3>
            ${weeklyHours ? `<span>${escapeHtml(t('onboarding.handoffHours', { hours: weeklyHours }) || `${weeklyHours} h/week`)}</span>` : ''}
          </div>
          <p>${escapeHtml(t('onboarding.handoffWeekBody') || 'Short sessions across the week build balanced, reusable skill.')}</p>
          <ul aria-label="${escapeHtml(t('onboarding.handoffWeekLabel') || 'Weekly course activities')}">
            ${tasks.map((task) => {
              const minutes = Math.max(0, Math.round(Number(task.minutes) || 0));
              return `
                <li>
                  <span>${escapeHtml(taskLabel(task))}</span>
                  <strong>${escapeHtml(t('onboarding.handoffMinutes', { minutes }) || `${minutes} min`)}</strong>
                </li>`;
            }).join('')}
          </ul>
        </article>` : ''}

      <div class="onboarding-plan-handoff-ctas">
        <button type="button" class="btn btn-ghost onboarding-plan-handoff-cta-talk" data-act="finish-talk">
          <i class="fa-solid fa-microphone" aria-hidden="true"></i>
          <span>${escapeHtml(t('onboarding.handoffTalk') || 'Talk to your tutor now')}</span>
        </button>
        <button type="button" class="btn btn-primary onboarding-plan-handoff-cta" data-act="finish-plan" data-finish-destination="${courseEnabled ? 'learn' : 'today'}">
          <span>${escapeHtml(handoffCta)}</span>
          <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
        </button>
      </div>
    </section>`;
}
