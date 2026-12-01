// Tap-to-explain word popover. Calls /api/explain with the tapped word and
// the message content as context. Lets the user save the word to their deck.

import { api } from '../api.js';
import { t } from '/i18n/index.js';
import { showToast } from './toast.js';
import { DEFAULT_LEVEL } from '/lib/levels.js';

let _open = null;
let _opener = null;

export function closeWordPopover({ restoreFocus = true } = {}) {
  if (_open) { _open.remove(); _open = null; }
  _opener?.removeAttribute('aria-expanded');
  if (restoreFocus && _opener && document.contains(_opener)) _opener.focus?.({ preventScroll: true });
  _opener = null;
}

document.addEventListener('click', (e) => {
  if (!_open) return;
  if (_open.contains(e.target)) return;
  if (e.target.closest('.word-token')) return;
  closeWordPopover({ restoreFocus: false });
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !_open) return;
  e.preventDefault();
  closeWordPopover();
});

/**
 * Show the explain popover anchored to a word element.
 * @param {HTMLElement} anchor   The .word-token element.
 * @param {{ word: string, contextSentence?: string, language: string, nativeLanguage: string, level?: string, conversationId?: string }} req
 */
export async function showWordPopover(anchor, req) {
  closeWordPopover({ restoreFocus: false });
  if (!anchor) return;
  _opener = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  const pop = document.createElement('div');
  pop.className = 'word-popover glass';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', `${t('chat.explainAria')}: ${req.word}`);
  pop.innerHTML = `
    <div class="word-popover-arrow" aria-hidden="true"></div>
    <header class="word-popover-head">
      <strong class="word-popover-lemma">${escapeHtml(req.word)}</strong>
      <button type="button" class="word-popover-close" aria-label="${t('common.cancel') || 'Close'}">×</button>
    </header>
    <div class="word-popover-body" role="status" aria-live="polite" aria-atomic="true" aria-busy="true">
      <div class="word-popover-loading">
        <div class="dot-pulse" aria-hidden="true"></div>
        <span>${t('chat.explaining') || 'Explaining…'}</span>
      </div>
    </div>
    <footer class="word-popover-actions" hidden>
      <button type="button" class="btn btn-primary btn-sm" data-act="save">${t('chat.saveToVocab') || 'Save to vocab'}</button>
      <button type="button" class="btn btn-ghost  btn-sm" data-act="speak">${t('chat.speakIt') || 'Speak'}</button>
    </footer>
  `;
  document.body.appendChild(pop);
  _open = pop;
  positionNear(pop, anchor);

  const closeButton = pop.querySelector('.word-popover-close');
  closeButton.addEventListener('click', () => closeWordPopover());
  closeButton.focus({ preventScroll: true });
  pop.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const controls = Array.from(pop.querySelectorAll('button:not(:disabled)')).filter((control) => !control.closest('[hidden]'));
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first?.focus();
    }
  });

  let payload = null;
  try {
    payload = await api('/api/explain', {
      method: 'POST',
      body: {
        word: req.word,
        contextSentence: req.contextSentence || '',
        language: req.language,
        nativeLanguage: req.nativeLanguage,
        level: req.level || DEFAULT_LEVEL,
        save: false,
        sourceConversationId: req.conversationId || null,
      },
    });
  } catch (e) {
    if (_open !== pop) return;
    const body = pop.querySelector('.word-popover-body');
    body.setAttribute('aria-busy', 'false');
    body.setAttribute('role', 'alert');
    body.setAttribute('aria-live', 'assertive');
    body.innerHTML = `<p class="word-popover-error">${t('common.error') || 'Could not explain.'}</p>`;
    return;
  }
  if (_open !== pop) return; // closed or replaced during fetch

  const examplesHtml = (payload.examples || []).map((ex) => `<li>${escapeHtml(ex)}</li>`).join('');
  pop.querySelector('.word-popover-lemma').textContent = payload.lemma || req.word;
  pop.querySelector('.word-popover-body').innerHTML = `
    <p class="word-popover-translation">${escapeHtml(payload.translation || '—')}</p>
    ${payload.partOfSpeech ? `<p class="word-popover-pos"><em>${escapeHtml(payload.partOfSpeech)}</em>${payload.ipa ? ` · /${escapeHtml(payload.ipa)}/` : ''}</p>` : ''}
    ${examplesHtml ? `<ul class="word-popover-examples">${examplesHtml}</ul>` : ''}
    ${payload.note ? `<p class="word-popover-note">${escapeHtml(payload.note)}</p>` : ''}
  `;
  pop.querySelector('.word-popover-body').setAttribute('aria-busy', 'false');
  positionNear(pop, anchor);
  const actions = pop.querySelector('.word-popover-actions');
  actions.hidden = false;
  actions.addEventListener('click', async (e) => {
    if (e.target.closest('[data-act="save"]')) {
      try {
        const result = await api('/api/vocab', { method: 'POST', body: {
          lemma: payload.lemma || req.word,
          word: req.word,
          language: req.language,
          nativeTranslation: payload.translation,
          partOfSpeech: payload.partOfSpeech,
          exampleSentence: (payload.examples && payload.examples[0]) || '',
          sourceConversationId: req.conversationId || null,
          source: 'manual',
          sourceRole: 'mixed',
          sourceText: req.contextSentence || req.word || '',
          cefrLevel: req.level || DEFAULT_LEVEL,
        } });
        showToast(
          result?.queued === true
            ? (t('common.queueDeferred', { n: 1 }) || 'Saved on this device and waiting to sync.')
            : (t('chat.savedToVocab') || 'Saved to your vocabulary list'),
          result?.queued === true ? 'info' : 'success',
        );
        if (_open === pop) closeWordPopover();
      } catch {
        showToast(t('common.error'), 'error');
      }
    } else if (e.target.closest('[data-act="speak"]')) {
      const speechText = String(payload.lemma || req.word || '').trim();
      if (!speechText) return;
      try {
        const { getIdToken } = await import('../auth.js');
        const token = await getIdToken();
        const r = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ text: speechText, language: req.language }),
        });
        if (r.ok) {
          const blob = await r.blob();
          new Audio(URL.createObjectURL(blob)).play().catch(() => {});
        }
      } catch {}
    }
  });
}

function positionNear(pop, anchor) {
  const r = anchor.getBoundingClientRect();
  const viewport = window.visualViewport;
  const vw = viewport?.width || window.innerWidth;
  const vh = viewport?.height || window.innerHeight;
  const popW = Math.min(320, Math.max(240, vw - 24));
  const popH = Math.min(420, pop.offsetHeight || 280);
  const below = r.bottom + 8;
  const above = r.top - popH - 8;
  const topInViewport = below + popH <= vh - 12 || above < 12 ? below : above;
  let left = window.scrollX + r.left + (r.width / 2) - (popW / 2);
  left = Math.max(window.scrollX + 12, Math.min(window.scrollX + vw - popW - 12, left));
  pop.style.top = `${window.scrollY + Math.max(12, topInViewport)}px`;
  pop.style.left = `${left}px`;
  pop.style.width = `${popW}px`;
  pop.classList.toggle('is-above', topInViewport === above);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}
