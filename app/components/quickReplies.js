// Quick-reply chip row. Tap a chip → fill composer + submit.

import { t } from '/i18n/index.js';
import { once } from '../lib/clickGuard.js';

/**
 * Generate suggestion chips. Tutor can append a sentinel like
 *   ^^^suggestions: a | b | c
 * which we strip from the visible text and pass to this component.
 *
 * @param {string[]} suggestions
 * @param {(text: string) => void} onPick
 * @returns {HTMLElement|null}
 */
export function createQuickReplies(suggestions, onPick) {
  const items = (suggestions || []).map((s) => String(s || '').trim()).filter(Boolean).slice(0, 4);
  if (!items.length) return null;
  const wrap = document.createElement('div');
  // Carry both class names so the legacy .quick-replies styles and the new
  // .chat-quick-replies stagger-in animation both apply.
  wrap.className = 'quick-replies chat-quick-replies';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', t('chat.quickReplies') || 'Suggested replies');
  for (const s of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'qr-chip quick-reply';
    btn.textContent = s;
    // Chips are single-use; permanently disable after first tap so a fast
    // double-tap can't fire two sendMessage calls.
    btn.addEventListener('click', once(async () => onPick?.(s)));
    wrap.appendChild(btn);
  }
  return wrap;
}

/**
 * Strip a tutor message of any "^^^suggestions: ..." trailer and return both:
 *   { displayText, suggestions: [string,...] }
 */
export function extractSuggestions(text) {
  if (!text) return { displayText: '', suggestions: [] };
  const m = text.match(/\^{3,}\s*suggestions\s*[:：]\s*([^\n]+)/i);
  if (!m) return { displayText: text, suggestions: [] };
  const list = m[1].split('|').map((s) => s.trim()).filter(Boolean).slice(0, 4);
  const displayText = text.slice(0, m.index).trim();
  return { displayText, suggestions: list };
}
