// SRS flip-card. Shows the lemma; flip reveals translation + IPA + example.
// User grades 1-5 (Again / Hard / Good / Easy / Perfect).

import { t } from '/i18n/index.js';

/**
 * Build a flip card.
 * @param {object} card  Vocab card from /api/vocab.
 * @param {(grade:number) => void} onGrade
 * @returns {{ el: HTMLElement, setCard: (c: object) => void }}
 */
export function createSrsCard(card, onGrade) {
  const el = document.createElement('div');
  el.className = 'srs-card';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', t('vocab.cardAria') || 'Flashcard');

  function renderFront(c) {
    return `
      <div class="srs-card-inner">
        <div class="srs-card-face srs-card-front">
          <div class="srs-card-eyebrow">${(c?.language || '').toUpperCase()}</div>
          <strong class="srs-card-lemma">${escapeHtml(c?.lemma || c?.word || '')}</strong>
          ${c?.partOfSpeech ? `<span class="srs-card-pos">${c.partOfSpeech}</span>` : ''}
          <button type="button" class="srs-card-flip-btn btn btn-primary" data-srs-action="flip">
            ${t('vocab.flip') || 'Show meaning'}
          </button>
        </div>
        <div class="srs-card-face srs-card-back">
          <div class="srs-card-translation">${escapeHtml(c?.nativeTranslation || '—')}</div>
          ${c?.exampleSentence ? `<p class="srs-card-example">"${escapeHtml(c.exampleSentence)}"</p>` : ''}
          <div class="srs-grades" role="group" aria-label="${t('vocab.gradePrompt') || 'How well did you remember?'}">
            <button type="button" class="srs-grade srs-grade-1 ui-ripple ui-haptic-press" data-srs-grade="1">${t('vocab.again') || 'Again'}</button>
            <button type="button" class="srs-grade srs-grade-2 ui-ripple ui-haptic-press" data-srs-grade="3">${t('vocab.hard') || 'Hard'}</button>
            <button type="button" class="srs-grade srs-grade-3 ui-ripple ui-haptic-press" data-srs-grade="4">${t('vocab.good') || 'Good'}</button>
            <button type="button" class="srs-grade srs-grade-5 ui-ripple ui-haptic-press" data-srs-grade="5">${t('vocab.easy') || 'Easy'}</button>
          </div>
        </div>
      </div>`;
  }

  function setCard(c) {
    el.classList.remove('flipped');
    el.innerHTML = renderFront(c);
  }

  function setGradingBusy(busy) {
    el.dataset.grading = busy ? '1' : '0';
    el.querySelectorAll('[data-srs-grade]').forEach((btn) => {
      btn.disabled = busy;
      if (busy) btn.setAttribute('aria-busy', 'true');
      else btn.removeAttribute('aria-busy');
    });
  }

  el.addEventListener('click', async (e) => {
    const flip = e.target.closest('[data-srs-action="flip"]');
    if (flip) { el.classList.add('flipped'); return; }
    const grade = e.target.closest('[data-srs-grade]');
    if (grade) {
      if (el.dataset.grading === '1') return;
      const g = Number(grade.dataset.srsGrade);
      setGradingBusy(true);
      try {
        const result = await onGrade?.(g);
        if (result === false) setGradingBusy(false);
      } catch (err) {
        console.error('[srsCard] grade handler failed', err);
        setGradingBusy(false);
      }
    }
  });

  setCard(card);
  return { el, setCard };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}
