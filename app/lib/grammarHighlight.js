// Parse tutor correction lines into structured diff markup.
// Convention used by tutorSystemPrompt: tutor adds a final line like
//   [Correction] "your sentence" -> "corrected sentence"
// We render that as inline <del>old</del> <ins>new</ins>.

const PATTERN = /(?:\[?(?:Correction|Correzione|Correção|Corrección)\]?:?|->\s*)\s*["']?([^"'→]+?)["']?\s*(?:→|->)\s*["']?([^"']+?)["']?\s*$/im;

/**
 * Try to extract a correction from the assistant text.
 * @param {string} text
 * @returns {{ original: string, corrected: string } | null}
 */
export function parseCorrection(text) {
  if (!text) return null;
  const m = text.match(PATTERN);
  if (!m) return null;
  const original = m[1]?.trim();
  const corrected = m[2]?.trim();
  if (!original || !corrected) return null;
  return { original, corrected };
}

/**
 * Build a small inline correction strip element.
 */
export function renderCorrection({ original, corrected, note = '', language = '' }) {
  const wrap = document.createElement('div');
  wrap.className = 'grammar-correction';
  wrap.setAttribute('role', 'note');
  wrap.innerHTML = `
    <i class="fa-solid fa-pen-to-square" aria-hidden="true"></i>
    <del class="grammar-del">${escapeHtml(original)}</del>
    <span class="grammar-arrow">→</span>
    <ins class="grammar-ins">${escapeHtml(corrected)}</ins>
  `;
  if (note) {
    const explanation = document.createElement('span');
    explanation.className = 'grammar-note muted';
    explanation.textContent = String(note);
    explanation.setAttribute('dir', 'auto');
    if (language) explanation.setAttribute('lang', String(language).slice(0, 12));
    wrap.appendChild(explanation);
  }
  return wrap;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

/**
 * Wire grammar-highlight `<mark class="grammar-mark">` elements (produced by
 * the markdown renderer when the tutor uses `==term==`) so a click opens the
 * existing /api/explain popover with the highlighted phrase.
 *
 * Idempotent — re-running on the same container is a no-op (we tag wired
 * elements with data-grammar-wired="1").
 *
 * @param {HTMLElement} container — message-content element containing the marks.
 * @param {{ language: string, nativeLanguage: string, level?: string, conversationId?: string }} ctx
 */
export async function wireGrammarMarks(container, ctx) {
  if (!container) return;
  const marks = container.querySelectorAll('mark.grammar-mark:not([data-grammar-wired="1"])');
  if (marks.length === 0) return;

  // Lazy-load wordPopover (it pulls toast + i18n + auth) — only worth the
  // cost when there's actually a grammar mark to wire up.
  let showWordPopover;
  try {
    ({ showWordPopover } = await import('../components/wordPopover.js'));
  } catch (_) { return; }

  for (const mk of marks) {
    mk.dataset.grammarWired = '1';
    // Pull the surrounding sentence for context — same pattern as the
    // single-word tokenizer popover.
    const sentence = mk.closest('p, li, blockquote, .bubble-content')?.innerText?.trim() || '';
    const open = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const phrase = mk.textContent || '';
      if (!phrase.trim()) return;
      showWordPopover(mk, {
        word: phrase,
        contextSentence: sentence,
        language: ctx.language,
        nativeLanguage: ctx.nativeLanguage,
        level: ctx.level || 'A2',
        conversationId: ctx.conversationId || null,
      });
    };
    mk.addEventListener('click', open);
    mk.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') open(e);
    });
  }
}
