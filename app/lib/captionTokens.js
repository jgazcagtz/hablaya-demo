import { segmentWords } from './wordTokenizer.js';

const previous = new WeakMap();

// Keep stable word nodes (and their highlight/focus state) while a segment
// streams. Re-tokenize the text to respect Intl.Segmenter's CJK boundaries,
// replacing only changed ranges when a partial word becomes a complete word.
export function reconcileCaptionTokens(container, text, { language, segmentId = '' } = {}) {
  const source = String(text || '');
  const parts = [];
  let cursor = 0;
  for (const word of segmentWords(source, { language })) {
    if (word.start > cursor) parts.push({ start: cursor, end: word.start, text: source.slice(cursor, word.start), word: false });
    parts.push({ ...word, word: true });
    cursor = word.end;
  }
  if (cursor < source.length) parts.push({ start: cursor, end: source.length, text: source.slice(cursor), word: false });
  const old = previous.get(container);
  const nodes = old?.segmentId === segmentId && old?.language === language ? old.nodes : new Map();
  const next = new Map();
  const doc = container.ownerDocument;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    const key = `${part.word ? 'word' : 'text'}:${part.start}:${part.end}:${part.text}`;
    let node = nodes.get(key);
    if (!node || node.parentNode !== container) {
      node = part.word ? doc.createElement('span') : doc.createTextNode(part.text);
      if (part.word) {
        node.className = 'word-token';
        node.dataset.word = part.text;
        node.dataset.start = String(part.start);
        node.dataset.end = String(part.end);
        node.textContent = part.text;
      }
    }
    const current = container.childNodes[index] || null;
    if (current !== node) container.insertBefore(node, current);
    next.set(key, node);
  }
  while (container.childNodes.length > parts.length) container.removeChild(container.lastChild);
  previous.set(container, { segmentId, language, nodes: next });
}
