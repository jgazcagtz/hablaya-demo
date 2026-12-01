import { renderMarkdown } from '../lib/markdown.js';
import { showToast } from './toast.js';
import { tokenizeContainer } from '../lib/wordTokenInteraction.js';
import { wireGrammarMarks } from '../lib/grammarHighlight.js';
import { t } from '/i18n/index.js';
import { announceStreamComplete } from '../lib/a11y.js';
import { normalizeChatText } from '/lib/text-normalize.js';
import { experienceEnabled } from '../lib/experience.js';
// Side-effect import — defines the <persona-portrait> custom element used
// by every assistant bubble. Importing the file is enough; the constructor
// auto-registers via customElements.define().
import './personaPortrait.js';

function escapeAttr(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

// Engine alias → human-readable label for the bubble footer.
// Anything we don't recognise (legacy provider rows
// from older Firestore docs, or unknown future engines) renders as no badge —
// we never leak the raw provider name into the DOM.
const ENGINE_LABEL = { fast: 'Fast', accurate: 'Accurate', reasoning: 'Reasoning' };
function engineLabel(engine) {
  return ENGINE_LABEL[engine] || '';
}

export function createBubble({ role, content = '', engine, streaming = false, tokenize = false, persona = null, grammarCtx = null, messageKey = '' }) {
  const helpEnabled = experienceEnabled();
  const li = document.createElement('li');
  li.className = `bubble bubble-${role} bubble-fresh`;
  li.dataset.role = role;
  if (messageKey) li.dataset.messageKey = messageKey;
  if (streaming) li.classList.add('bubble-streaming');
  // Drop the bubble-fresh class once the spring entrance has settled so
  // a re-render (e.g. setContent on edit) doesn't re-fire the animation.
  // 360 ms covers the 320 ms keyframe + a tiny buffer for browser jitter.
  setTimeout(() => li.classList.remove('bubble-fresh'), 360);
  if (role === 'assistant') {
    if (persona?.color) li.style.setProperty('--persona-accent', persona.color);
    // <persona-portrait> handles its own image + SVG fallback chain. We
    // keep the host element fixed at 36 px (explicit width/height avoid CLS)
    // and let the component pick the chip-sized 256² portrait.
    const personaId = escapeAttr(persona?.id || 'sophia');
    // dir="auto" lets the browser detect text direction from the first
    // strong-direction character, so Arabic / Hebrew / Persian content
    // automatically renders right-to-left without us having to know the
    // target language at this layer. Same trick on the user bubble below
    // (bilingual user messages stay readable). lang attr is set later in
    // setContent based on grammarCtx so screen readers + font shapers pick
    // the right voice.
    li.innerHTML = `
      <div class="avatar avatar-tutor" aria-hidden="true">
        <persona-portrait variant="chip" persona-id="${personaId}" size="36"></persona-portrait>
      </div>
      <div class="bubble-body glass">
        <div class="bubble-content" dir="auto"></div>
        <div class="bubble-correction-host"></div>
        <div class="bubble-quick-replies-host"></div>
        <div class="bubble-footer">
          <span class="bubble-meta">${engineLabel(engine)}</span>
          <button type="button" class="bubble-more ui-ripple" data-action-menu aria-haspopup="menu" aria-expanded="false" aria-label="${t('voice2.moreControls') || 'More controls'}">
            <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
          </button>
          <div class="bubble-actions">
            ${helpEnabled ? `<button type="button" class="ui-ripple" data-action="translate" aria-label="${t('chat.translate') || 'Translate'}"><i class="fa-solid fa-language"></i></button>
            <button type="button" class="ui-ripple" data-action="explain" aria-label="${t('chat.explain') || 'Explain'}"><i class="fa-solid fa-circle-info"></i></button>` : ''}
            <button type="button" class="ui-ripple" data-action="copy"      aria-label="${t('chat.copy')      || 'Copy'}"     ><i class="fa-regular fa-copy"></i></button>
            <button type="button" class="ui-ripple" data-action="speak"     aria-label="${t('chat.speak')     || 'Speak'}"    ><i class="fa-solid fa-volume-high"></i></button>
            <button type="button" class="ui-ripple" data-action="shadow"    aria-label="${t('chat.shadow')    || 'Shadow'}"   ><i class="fa-solid fa-headphones-simple"></i></button>
            <button type="button" class="ui-ripple" data-action="game"      aria-label="${t('chat.turnIntoGame') || 'Turn into game'}"><i class="fa-solid fa-gamepad"></i></button>
            <button type="button" class="ui-ripple" data-action="save"      aria-label="${t('chat.save')      || 'Save'}"     ><i class="fa-regular fa-bookmark"></i></button>
            <button type="button" class="ui-ripple" data-action="regenerate" aria-label="${t('chat.regenerate') || 'Regenerate'}"><i class="fa-solid fa-rotate-right"></i></button>
          </div>
        </div>
        <div class="bubble-error-host" hidden></div>
      </div>`;
  } else {
    li.innerHTML = `
      <div class="bubble-body bubble-user">
        <div class="bubble-content" dir="auto"></div>
        <div class="bubble-footer">
          <button type="button" class="bubble-more ui-ripple" data-action-menu aria-haspopup="menu" aria-expanded="false" aria-label="${t('voice2.moreControls') || 'More controls'}"><i class="fa-solid fa-ellipsis" aria-hidden="true"></i></button>
          <div class="bubble-actions">
            ${helpEnabled ? `<button type="button" class="ui-ripple" data-action="correct" aria-label="${t('chat.help.checkGrammar') || 'Check grammar'}"><i class="fa-solid fa-spell-check" aria-hidden="true"></i></button>` : ''}
            <button type="button" class="ui-ripple" data-action="copy" aria-label="${t('chat.copy') || 'Copy'}"><i class="fa-regular fa-copy" aria-hidden="true"></i></button>
          </div>
        </div>
      </div>`;
  }
  // Set the target-language hint on the assistant bubble so screen readers
  // pronounce Spanish/Japanese/Arabic content with the correct voice.
  if (role === 'assistant' && grammarCtx?.language) {
    const cc = li.querySelector('.bubble-content');
    if (cc) cc.setAttribute('lang', grammarCtx.language);
  }
  // setPersona on the freshly-mounted <persona-portrait> ensures the
  // imperative API (setAnalyser etc.) is wired up, not just the attribute.
  if (role === 'assistant' && persona) {
    const portrait = li.querySelector('persona-portrait');
    if (portrait?.setPersona) portrait.setPersona(persona);
  }

  const contentEl = li.querySelector('.bubble-content');
  content = normalizeChatText(content, { trim: false });
  contentEl._raw = content;
  contentEl.innerHTML = renderMarkdown(content);
  const actions = li.querySelector('.bubble-actions');
  actions?.setAttribute('role', 'menu');
  actions?.querySelectorAll('button').forEach((button) => button.setAttribute('role', 'menuitem'));
  if (streaming) actions?.querySelectorAll('button').forEach((button) => { button.disabled = true; });
  let renderFrame = 0;
  function cancelRender() { if (renderFrame) cancelAnimationFrame(renderFrame); renderFrame = 0; }
  function renderStream() {
    renderFrame = 0;
    if (!li.isConnected) return;
    contentEl.innerHTML = renderMarkdown(contentEl._raw || '');
    li.dispatchEvent(new CustomEvent('bubble:render', { bubbles: true }));
  }
  // Mark the streaming content node so the caret-pill CSS picks it up;
  // finish() clears the attribute so the caret disappears with the last
  // delta. Hover-only (handled by CSS).
  if (streaming && role === 'assistant') contentEl.dataset.streaming = '1';
  if (tokenize && role === 'assistant') tokenizeContainer(contentEl, { wordNavigationHint: t('chat.wordNavigationHint'), explainLabel: t('chat.explainAria') });
  // Bind any ==grammar phrases== to the explain popover. Best-effort: if the
  // caller didn't supply ctx (language etc.), the marks render visually but
  // no click handler is attached.
  if (role === 'assistant' && grammarCtx) wireGrammarMarks(contentEl, grammarCtx).catch(() => {});

  // Long-press to reveal action row on touch devices. Bubble-actions are
  // CSS-hidden on hover-capable hardware (revealed on hover) — touch users
  // need an explicit gesture so the icons aren't permanently visible.
  let longPressTimer = 0;
  li.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    if (e.target.closest('[data-action]')) return; // tapping an icon doesn't toggle
    longPressTimer = setTimeout(() => {
      li.classList.toggle('bubble-actions-open');
      li.querySelector('[data-action-menu]')?.setAttribute('aria-expanded', String(li.classList.contains('bubble-actions-open')));
      longPressTimer = 0;
    }, 380);
  });
  li.addEventListener('pointerup', () => {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = 0; }
  });
  li.addEventListener('pointercancel', () => {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = 0; }
  });

  li.addEventListener('pointermove', () => { if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = 0; } });
  li.addEventListener('keydown', (event) => {
    if (!li.classList.contains('bubble-actions-open') || event.target.closest('.message-help')) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); li.classList.remove('bubble-actions-open');
      const trigger = li.querySelector('[data-action-menu]'); trigger?.setAttribute('aria-expanded', 'false'); trigger?.focus(); return;
    }
    const buttons = [...(actions?.querySelectorAll('button') || [])];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % buttons.length : event.key === 'ArrowUp' ? (index - 1 + buttons.length) % buttons.length : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : null;
    if (next !== null && buttons[next]) { event.preventDefault(); event.stopPropagation(); buttons[next].focus(); }
  });
  li.addEventListener('focusout', (event) => {
    if (event.relatedTarget && !li.contains(event.relatedTarget)) {
      li.classList.remove('bubble-actions-open'); li.querySelector('[data-action-menu]')?.setAttribute('aria-expanded', 'false');
    }
  });
  li.addEventListener('click', (e) => {
    const menuBtn = e.target.closest('[data-action-menu]');
    if (menuBtn) {
      const nextOpen = !li.classList.contains('bubble-actions-open');
      li.classList.toggle('bubble-actions-open', nextOpen);
      menuBtn.setAttribute('aria-expanded', String(nextOpen));
      if (nextOpen) {
        actions?.querySelector('button')?.focus({ preventScroll: true });
        requestAnimationFrame(() => {
          if (li.isConnected && li.classList.contains('bubble-actions-open')) actions?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        });
      }
      return;
    }
    const tBtn = e.target.closest('[data-action]');
    if (!tBtn) return;
    const action = tBtn.dataset.action;
    if (action === 'copy') {
      navigator.clipboard.writeText(contentEl.innerText || '').then(() => showToast(t('common.copied') || 'Copied', 'success')).catch(() => showToast(t('common.error'), 'error'));
    }
    li.dispatchEvent(new CustomEvent('bubble:action', {
      detail: { action, messageKey: li.dataset.messageKey || '', text: contentEl._raw || contentEl.innerText || '' },
      bubbles: true,
    }));
    li.classList.remove('bubble-actions-open');
    li.querySelector('[data-action-menu]')?.setAttribute('aria-expanded', 'false');
  });

  return {
    el: li,
    contentEl,
    setPersona(p) {
      if (!p) return;
      const portrait = li.querySelector('persona-portrait');
      if (portrait) {
        portrait.setAttribute('persona-id', p.id || 'sophia');
        if (portrait.setPersona) portrait.setPersona(p);
      }
      if (p.color) li.style.setProperty('--persona-accent', p.color);
    },
    setThinking(on) {
      // Three-dot bouncing indicator while the model is composing. Cleared
      // automatically as soon as the first delta lands (chat.js calls
      // setThinking(false) inside the SSE loop).
      if (on) {
        li.classList.add('bubble-thinking');
        contentEl.innerHTML = `<span class="bubble-thinking-dots" role="status" aria-label="${t('chat.thinking') || 'Tutor is thinking'}"><span></span><span></span><span></span></span>`;
        contentEl._raw = '';
      } else {
        li.classList.remove('bubble-thinking');
        // Don't wipe content on off — appendDelta/setContent will overwrite.
        const dots = contentEl.querySelector('.bubble-thinking-dots');
        if (dots) dots.remove();
      }
    },
    appendDelta(text) {
      text = normalizeChatText(text, { trim: false });
      // First delta: clear the thinking placeholder before rendering.
      if (li.classList.contains('bubble-thinking')) {
        li.classList.remove('bubble-thinking');
        contentEl.innerHTML = '';
        contentEl._raw = '';
      }
      contentEl._raw = (contentEl._raw || '') + text;
      if (!renderFrame) renderFrame = requestAnimationFrame(renderStream);
    },
    setContent(text) {
      cancelRender();
      text = normalizeChatText(text, { trim: false });
      contentEl._raw = text;
      contentEl.innerHTML = renderMarkdown(text);
      if (tokenize && role === 'assistant' && !li.classList.contains('bubble-streaming')) {
        delete contentEl.dataset.tokenized;
        tokenizeContainer(contentEl, { wordNavigationHint: t('chat.wordNavigationHint'), explainLabel: t('chat.explainAria') });
      }
      if (role === 'assistant' && grammarCtx) wireGrammarMarks(contentEl, grammarCtx).catch(() => {});
    },
    setMeta({ engine } = {}) {
      const m = li.querySelector('.bubble-meta');
      if (m) m.textContent = engineLabel(engine);
    },
    finish() {
      cancelRender();
      if (li.classList.contains('bubble-streaming')) contentEl.innerHTML = renderMarkdown(contentEl._raw || '');
      actions?.querySelectorAll('button').forEach((button) => { button.disabled = false; });
      li.classList.remove('bubble-streaming');
      // Drop the streaming marker so the soft caret pill stops pulsing.
      delete contentEl.dataset.streaming;
      if (tokenize && role === 'assistant') {
        delete contentEl.dataset.tokenized;
        tokenizeContainer(contentEl, { wordNavigationHint: t('chat.wordNavigationHint'), explainLabel: t('chat.explainAria') });
      }
      // Wire any new grammar marks that landed in the final delta. wireGrammarMarks
      // is idempotent so already-bound marks aren't re-bound.
      if (role === 'assistant' && grammarCtx) wireGrammarMarks(contentEl, grammarCtx).catch(() => {});
      // Announce ONCE per assistant turn (not per delta — the chat-stream
      // spams hundreds of tokens). Polite priority so it queues behind the
      // user's current keyboard interaction.
      if (role === 'assistant') {
        announceStreamComplete(contentEl?.innerText || contentEl?._raw || '', t('chat.srTutorFinished') || 'Tutor finished');
      }
    },
    setCorrection(node) {
      const host = li.querySelector('.bubble-correction-host');
      if (!host) return;
      host.innerHTML = '';
      if (node) host.appendChild(node);
    },
    setQuickReplies(node) {
      const host = li.querySelector('.bubble-quick-replies-host');
      if (!host) return;
      host.innerHTML = '';
      if (node) host.appendChild(node);
    },
    setError(message, onRetry) {
      const host = li.querySelector('.bubble-error-host');
      if (!host) return;
      host.hidden = false;
      host.innerHTML = `<span class="bubble-error-text">${message || (t('common.error') || 'Error')}</span>${onRetry ? `<button type="button" class="btn btn-ghost btn-sm">${t('common.retry') || 'Retry'}</button>` : ''}`;
      const btn = host.querySelector('button');
      if (btn && onRetry) btn.addEventListener('click', onRetry);
      li.classList.add('bubble-error');
    },
  };
}
