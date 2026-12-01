// End-of-voice-call session summary card.
import { t } from '/i18n/index.js';

// Inline escape for user/model-supplied strings (e.g. stats.nextAction may
// be set by the server/model after a voice session). Cheap to dupe locally
// rather than introduce a shared helper for one call site.
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function nextActionLabel(nextAction) {
  const raw = typeof nextAction === 'object' && nextAction
    ? nextAction.label
    : nextAction;
  const label = String(raw || '').replace(/\s+/g, ' ').trim();
  // Generated can-do copy previously became a paragraph-sized button label.
  // Keep the completion decision scannable and fall back to durable UI copy.
  if (!label || label.length > 56 || label.split(' ').length > 9) {
    return t('lesson.continueLearning') || 'Continue learning';
  }
  return label;
}

const dayCount = (value) => Math.max(0, Math.round(Number(value) || 0));

/**
 * @param {{ turns: number, words: number, avgScore: number|null, minutes: number, xpEarned: number, streak?: number, streakFreezeBurned?: number, nextAction?: string|{label?: string} }} stats
 * @param {{ onContinue?: () => void, onClose?: () => void, onAgain?: () => void, onReflect?: (value: string) => void }} cbs
 * @returns {HTMLElement}
 */
export function createSessionSummary(stats, cbs = {}) {
  const el = document.createElement('div');
  el.className = 'session-summary glass';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', t('voice.summary.title') || 'Session summary');

  const hasScore = Number.isFinite(stats.avgScore) && stats.avgScore >= 0 && stats.avgScore <= 1;
  const score = hasScore ? Math.round(stats.avgScore * 100) : null;
  const band = score >= 85 ? 'high' : score >= 60 ? 'mid' : 'low';
  const tip = score >= 85 ? (t('voice.summary.great') || 'Great session!')
            : score >= 60 ? (t('voice.summary.good')  || 'Solid practice — keep going.')
            :              (t('voice.summary.keepGoing') || 'Practice makes perfect.');
  const streakDays = dayCount(stats.streak);
  const freezeSaved = dayCount(stats.streakFreezeBurned) > 0;

  el.innerHTML = `
    <header class="session-summary-head">
      <i class="fa-solid fa-circle-check" aria-hidden="true"></i>
      <h2>${t('voice.summary.title') || 'Session complete'}</h2>
    </header>
    <div class="session-summary-stats">
      <div class="ss-stat"><strong>${stats.turns ?? 0}</strong><span>${t('voice.summary.turns') || 'Turns'}</span></div>
      <div class="ss-stat"><strong>${stats.words ?? 0}</strong><span>${t('voice.summary.words') || 'Words'}</span></div>
      <div class="ss-stat"><strong>${Math.round(stats.minutes ?? 0)}m</strong><span>${t('voice.summary.minutes') || 'Minutes'}</span></div>
      ${hasScore ? `<div class="ss-stat ss-score ss-score-${band}"><strong>${score}%</strong><span>${t('voice.summary.score') || 'Speaking practice'}</span></div>` : ''}
      <div class="ss-stat ss-xp"><strong data-slot="summary-xp">+${stats.xpEarned || 0}</strong><span>${t('voice.summary.xp') || 'XP'}</span></div>
      <div class="ss-stat ss-streak" data-slot="summary-streak"${streakDays > 0 ? '' : ' hidden'}><strong>${streakDays}</strong><span>${t('voice.summary.streak') || 'Day streak'}</span></div>
    </div>
    <p class="session-summary-tip">${tip}</p>
    ${hasScore ? `<p class="session-summary-tip">${t('voice.summary.scoreNote') || 'Based on recognized words and timing, not a pronunciation assessment.'}</p>` : ''}
    <p class="session-summary-freeze" data-slot="summary-freeze"${freezeSaved ? '' : ' hidden'}>${t('voice.summary.freezeSaved')}</p>
    <p class="session-summary-upgraded-phrase" data-slot="upgraded-phrase"${stats.upgradedPhrase ? '' : ' hidden'}>
      <span>${t('voice.summary.upgradedPhrase') || 'Upgraded phrase'}</span>
      <strong lang="${escapeHtml(stats.targetLanguage || '')}">${escapeHtml(stats.upgradedPhrase || '')}</strong>
    </p>
    ${stats.reflection?.topicId ? `<fieldset class="practice-reflection" data-session-reflection>
      <legend>${t('reflection.prompt') || 'How does this can-do feel now?'}</legend>
      ${stats.reflection.canDo ? `<p>${escapeHtml(stats.reflection.canDo)}</p>` : ''}
      <div class="practice-reflection-options">
        <button type="button" class="btn btn-ghost" data-reflect="needs_help">${t('reflection.needsHelp') || 'Needs help'}</button>
        <button type="button" class="btn btn-ghost" data-reflect="almost">${t('reflection.almost') || 'Almost'}</button>
        <button type="button" class="btn btn-ghost" data-reflect="can_do">${t('reflection.canDo') || 'I can do it'}</button>
      </div>
    </fieldset>` : ''}
    <div class="session-summary-actions" data-action-cap="4">
      <button type="button" class="btn btn-primary" data-act="continue">${escapeHtml(nextActionLabel(stats.nextAction))}</button>
      <button type="button" class="btn btn-ghost" data-act="again">${t('voice.summary.again')}</button>
      <button type="button" class="btn btn-ghost" data-act="close">${t('common.dismiss') || 'Close'}</button>
    </div>
  `;
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="continue"]')) cbs.onContinue?.();
    if (e.target.closest('[data-act="again"]'))    cbs.onAgain?.();
    if (e.target.closest('[data-act="close"]'))    cbs.onClose?.();
    const reflection = e.target.closest('[data-reflect]');
    if (reflection) {
      el.querySelector('[data-session-reflection]')?.remove();
      cbs.onReflect?.(reflection.dataset.reflect);
    }
  });
  el.reconcile = (next = {}) => {
    if (Number.isFinite(Number(next.xpEarned))) {
      const xp = el.querySelector('[data-slot="summary-xp"]');
      if (xp) xp.textContent = `+${Math.max(0, Math.round(Number(next.xpEarned)))}`;
    }
    const nextStreak = dayCount(next.streak);
    if (nextStreak > 0) {
      const chip = el.querySelector('[data-slot="summary-streak"]');
      if (chip) {
        chip.querySelector('strong').textContent = nextStreak;
        chip.hidden = false;
      }
    }
    if (dayCount(next.streakFreezeBurned) > 0) {
      const saved = el.querySelector('[data-slot="summary-freeze"]');
      if (saved) saved.hidden = false;
    }
    if (next.nextAction) {
      const button = el.querySelector('[data-act="continue"]');
      if (button) button.textContent = nextActionLabel(next.nextAction);
    }
    const upgradedPhrase = String(next.upgradedPhrase || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (upgradedPhrase) {
      const phrase = el.querySelector('[data-slot="upgraded-phrase"]');
      const strong = phrase?.querySelector('strong');
      if (strong) {
        strong.textContent = upgradedPhrase;
        if (next.targetLanguage) strong.setAttribute('lang', String(next.targetLanguage).slice(0, 12));
      }
      if (phrase) phrase.hidden = false;
    }
  };
  return el;
}
