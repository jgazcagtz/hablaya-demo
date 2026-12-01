// Pronunciation score badge — color band, optional numeric, optional tooltip.
import { t } from '/i18n/index.js';

/**
 * @param {{ score: number, perWord?: Array<{word, score, suggestion?}> }} data
 * @returns {HTMLElement}
 */
export function createPronScoreBadge(data) {
  const score = Math.max(0, Math.min(1, data?.score ?? 0));
  const pct = Math.round(score * 100);
  const band = score >= 0.85 ? 'high' : score >= 0.6 ? 'mid' : 'low';
  const label = score >= 0.85 ? (t('voice.pron.great') || 'Great')
              : score >= 0.6  ? (t('voice.pron.ok')    || 'OK')
              : (t('voice.pron.tryAgain') || 'Try again');

  const el = document.createElement('div');
  el.className = `pron-score-badge pron-${band}`;
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', `Pronunciation: ${label} (${pct}%)`);
  const lowestWord = (data?.perWord || []).slice().sort((a, b) => a.score - b.score)[0];
  const tipHtml = lowestWord
    ? `<small class="pron-tip">${t('voice.pron.focus') || 'Focus on'}: <strong>${lowestWord.word}</strong></small>`
    : '';
  el.innerHTML = `
    <i class="fa-solid fa-volume-high" aria-hidden="true"></i>
    <span class="pron-label">${label}</span>
    <span class="pron-pct">${pct}%</span>
    ${tipHtml}
  `;
  return el;
}
