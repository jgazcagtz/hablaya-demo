// DOM-side word tokenization: wrapping text nodes into clickable tokens and
// their keyboard navigation. Chat-only consumers live here so the Talk voice
// JS budget graph (which needs only pure segmentation from wordTokenizer.js)
// does not carry the DOM half.

import { segmentWords } from './wordTokenizer.js';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

/**
 * Replace text content with tokenized HTML. Returns new HTML string.
 */
export function tokenizeText(text, { language } = {}) {
  const source = String(text || '');
  const words = segmentWords(source, { language });
  if (!words.length) return escapeHtml(source);

  let cursor = 0;
  let html = '';
  for (const word of words) {
    html += escapeHtml(source.slice(cursor, word.start));
    html += `<span class="word-token" data-word="${escapeHtml(word.text)}" data-start="${word.start}" data-end="${word.end}">${escapeHtml(word.text)}</span>`;
    cursor = word.end;
  }
  html += escapeHtml(source.slice(cursor));
  return html;
}

const navigableContainers = new WeakSet();

// One keyboard stop per message. The rest of its words are reached with
// arrows, keeping long tutor replies out of the page's Tab sequence.
function prepareWordNavigation(container, { wordNavigationHint, explainLabel } = {}) {
  const tokens = Array.from(container.querySelectorAll('.word-token'));
  tokens.forEach((token, index) => {
    token.setAttribute('role', 'button');
    token.tabIndex = index === 0 ? 0 : -1;
    token.setAttribute('aria-haspopup', 'dialog');
    token.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Home End Enter Space');
    if (explainLabel) token.setAttribute('aria-label', `${explainLabel}: ${token.dataset.word}`);
    if (wordNavigationHint) token.setAttribute('aria-description', wordNavigationHint);
  });
  if (navigableContainers.has(container)) return;
  navigableContainers.add(container);
  const setCurrent = (token) => {
    container.querySelectorAll('.word-token').forEach((item) => { item.tabIndex = item === token ? 0 : -1; });
  };
  container.addEventListener('focusin', (event) => {
    const token = event.target.closest('.word-token');
    if (token) setCurrent(token);
  });
  container.addEventListener('keydown', (event) => {
    const token = event.target.closest('.word-token');
    if (!token || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      token.click();
      return;
    }
    const words = Array.from(container.querySelectorAll('.word-token'));
    const index = words.indexOf(token);
    const rtl = getComputedStyle(token).direction === 'rtl';
    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = words.length - 1;
    else if (event.key === 'ArrowDown') next++;
    else if (event.key === 'ArrowUp') next--;
    else if (event.key === 'ArrowRight') next += rtl ? -1 : 1;
    else if (event.key === 'ArrowLeft') next += rtl ? 1 : -1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    // Let the browser scroll the focused word into view in long transcripts.
    words[Math.max(0, Math.min(words.length - 1, next))]?.focus();
  });
}

export function tokenizeContainer(container, options = {}) {
  if (!container || container.dataset?.tokenized === '1') return;
  // Walk text nodes.
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      if (p.closest('code, pre, script, style, a, button, input, textarea, select')) return NodeFilter.FILTER_REJECT;
      if (p.classList?.contains('word-token')) return NodeFilter.FILTER_REJECT;
      // Grammar marks (==phrase==) are explained as a single phrase, not as
      // individual word tokens — leave their text intact so the click handler
      // wired by grammarHighlight.js can fire the popover with the full term.
      if (p.classList?.contains('grammar-mark') || p.closest?.('.grammar-mark')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const node of nodes) {
    const html = tokenizeText(node.nodeValue, { language: options.language || container.getAttribute('lang') || undefined });
    if (html === node.nodeValue) continue;
    const wrap = document.createElement('span');
    wrap.innerHTML = html;
    node.parentNode.replaceChild(wrap, node);
  }
  container.dataset.tokenized = '1';
  prepareWordNavigation(container, options);
}
