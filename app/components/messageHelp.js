import { api } from '../api.js';
import { t } from '/i18n/index.js';
import { renderCorrection } from '../lib/grammarHighlight.js';

const cache = new Map();
let current = null;

export function closeMessageHelp({ restoreFocus = false } = {}) {
  if (!current) return;
  const previous = current;
  current = null;
  previous.controller.abort();
  previous.panel.remove();
  if (restoreFocus && previous.trigger?.isConnected) previous.trigger.focus();
}

export function clearMessageHelp() { closeMessageHelp(); cache.clear(); }

export async function showMessageHelp({ bubble, action, text, language, nativeLanguage, level, messageKey }) {
  closeMessageHelp();
  const host = bubble?.querySelector('.bubble-body');
  if (!host || !text) return;
  const trigger = bubble.querySelector('[data-action-menu]');
  const panel = document.createElement('section');
  panel.className = 'message-help';
  panel.setAttribute('role', 'region');
  const title = action === 'correct' ? t('chat.help.checkGrammar') : t(`chat.${action}`);
  panel.setAttribute('aria-label', title);
  const header = document.createElement('header'); header.className = 'message-help-header';
  const heading = document.createElement('strong'); heading.textContent = title;
  const close = document.createElement('button'); close.type = 'button'; close.className = 'icon-btn';
  close.textContent = '×'; close.setAttribute('aria-label', t('common.dismiss') || 'Close');
  header.append(heading, close);
  const body = document.createElement('div'); body.className = 'message-help-body'; body.setAttribute('aria-live', 'polite');
  panel.append(header, body); host.append(panel);
  const controller = new AbortController();
  const record = { panel, controller, trigger }; current = record;
  const valid = () => current === record && !controller.signal.aborted && panel.isConnected;
  close.addEventListener('click', () => closeMessageHelp({ restoreFocus: true }));
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMessageHelp({ restoreFocus: true }); } });
  close.focus({ preventScroll: true });
  // The complete immutable quote is captured now; later picker changes cannot
  // redirect a result onto another message, language, or conversation.
  const request = Object.freeze({ action, text, language, nativeLanguage, level });
  const key = JSON.stringify([messageKey, request]);
  const paragraph = (value, lang) => {
    const p = document.createElement('p'); p.textContent = value; p.dir = 'auto'; if (lang) p.lang = lang; return p;
  };
  const render = (result) => {
    body.replaceChildren();
    if (result.action === 'translate') body.append(paragraph(result.translation, result.language));
    else if (result.action === 'explain') {
      body.append(paragraph(result.explanation, result.language));
      const label = document.createElement('strong'); label.textContent = t('chat.help.example'); body.append(label, paragraph(result.example, result.exampleLanguage));
    } else if (result.status === 'no_change') body.append(paragraph(t('chat.help.noChange')));
    else body.append(renderCorrection({ original: result.correction.before, corrected: result.correction.after, note: result.correction.note, language: result.correction.language }));
  };
  const run = async () => {
    if (!valid()) return;
    body.replaceChildren(paragraph(t('chat.help.loading'))); panel.setAttribute('aria-busy', 'true');
    try {
      const result = cache.get(key) || await api('/api/message-help', { method: 'POST', body: request, signal: controller.signal, offlineQueue: false });
      if (!valid()) return;
      cache.set(key, result); if (cache.size > 100) cache.delete(cache.keys().next().value);
      render(result);
    } catch (error) {
      if (!valid()) return;
      body.replaceChildren(paragraph(error?.body?.error === 'message_too_long' ? t('chat.help.tooLong') : t('chat.help.failed')));
      const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'btn btn-ghost'; retry.textContent = t('common.retry') || 'Retry';
      retry.addEventListener('click', run); body.append(retry);
    } finally { if (valid()) panel.removeAttribute('aria-busy'); }
  };
  await run();
}
