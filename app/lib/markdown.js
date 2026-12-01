// Tiny safe-ish markdown renderer for chat bubbles.
// Supports: **bold**, *italic*, `code`, > quote, - list items, line breaks.
// Escapes HTML; never executes. No images, no links to keep XSS surface tiny.

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(s) { return s.replace(/[&<>"']/g, (c) => ESC_MAP[c]); }

export function renderMarkdown(src) {
  if (!src) return '';
  const lines = escapeHtml(src).split('\n');
  const out = [];
  let inList = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*[-*]\s+/.test(line)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push('<li>' + inline(line.replace(/^\s*[-*]\s+/, '')) + '</li>');
    } else if (/^\s*&gt;\s+/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push('<blockquote>' + inline(line.replace(/^\s*&gt;\s+/, '')) + '</blockquote>');
    } else if (line === '') {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push('');
    } else {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push('<p>' + inline(line) + '</p>');
    }
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}

function inline(s) {
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    // ==text== → <mark class="grammar-mark">text</mark> — convention used by
    // the tutor to flag a grammar feature ("the ==subjunctive== form here").
    // Click handler is wired by app/lib/grammarHighlight.js → wireGrammarMarks
    // and routes through the existing /api/explain popover. Safe-by-default:
    // text was HTML-escaped by escapeHtml() on the line above, so no XSS path
    // through this transform.
    .replace(/==([^=\n][^=\n]*?)==/g, '<mark class="grammar-mark" tabindex="0" role="button">$1</mark>');
}
