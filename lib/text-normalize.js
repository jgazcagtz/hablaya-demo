const REPLACEMENT_CHAR_RE = /\uFFFD/g;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
// Preserve U+200C ZERO WIDTH NON-JOINER and U+200D ZERO WIDTH JOINER: both
// carry orthographic meaning in scripts such as Persian and Devanagari.
// Strip zero-width spacing plus bidi embedding/override/isolate controls that
// can reorder learner-visible text or conceal prompt/control content.
const ZERO_WIDTH_RE = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const SSML_TAG_RE = /<\/?(?:speak|break|prosody|emphasis|phoneme|sub|say-as|voice|lang|mstts:[a-z-]+)\b[^>]*>/gi;
const URL_RE = /\bhttps?:\/\/\S+|\bwww\.\S+/gi;
const SYMBOL_GARBAGE_RE = /(^|[\s([{])[$%&*@#^~_=+|\\/]{2,}(?=$|[\s,.;:!?)}\]])/g;
const MARKDOWN_HEADING_RE = /(^|\n)\s{0,3}#{1,6}\s+/g;
const MARKDOWN_RULE_RE = /(^|\n)\s{0,3}[-*_]{3,}\s*(?=\n|$)/g;
const SPEECH_CONTROL_LABEL_RE = /\[(?:correction|tip|hint|step(?:\s+\d+)?|translation|grammar)\]\s*/gi;
const SUGGESTION_SENTINEL_RE = /(?:^|\n)\s*\^\^\^suggestions\s*:[^\n]*/gi;

// Decode only entities that are useful in learner-visible prose. Keeping this
// allowlist deliberately narrow prevents encoded markup from being turned into
// HTML before the markdown renderer applies its own escaping. Two bounded
// passes repair double-encoded apostrophes such as `&amp;#39;` without making
// normalization recursive or surprising.
function decodeProseEntities(value) {
  let text = String(value ?? '');
  for (let pass = 0; pass < 2; pass += 1) {
    const next = text
      .replace(/&amp;/gi, '&')
      .replace(/&(?:#0*39|#x0*27|apos);/gi, "'")
      .replace(/&(?:#0*34|#x0*22|quot);/gi, '"');
    if (next === text) break;
    text = next;
  }
  return text;
}

function collapseSpacesPreservingEdges(text) {
  return String(text || '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

function stripMarkdownSpeechArtifacts(text) {
  return String(text || '')
    .replace(/```+/g, '')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/(^|[^_])_([^_\n]+)_/g, '$1$2')
    .replace(MARKDOWN_HEADING_RE, '$1')
    .replace(MARKDOWN_RULE_RE, '$1');
}

export function normalizeVisibleText(value, {
  trim = false,
  stripMarkdown = true,
  stripUrls = false,
  stripSsml = true,
  stripSymbolGarbage = true,
} = {}) {
  let text = decodeProseEntities(value)
    .replace(REPLACEMENT_CHAR_RE, '')
    .replace(CONTROL_RE, ' ')
    .replace(ZERO_WIDTH_RE, '');

  if (stripSsml) text = text.replace(SSML_TAG_RE, ' ');
  if (stripUrls) text = text.replace(URL_RE, '');
  if (stripMarkdown) text = stripMarkdownSpeechArtifacts(text);
  if (stripSymbolGarbage) text = text.replace(SYMBOL_GARBAGE_RE, '$1');

  text = collapseSpacesPreservingEdges(text);
  return trim ? text.trim() : text;
}

export function normalizeSpeechText(value, opts = {}) {
  const cleaned = String(value ?? '')
    .replace(SUGGESTION_SENTINEL_RE, '')
    .replace(SPEECH_CONTROL_LABEL_RE, '')
    .replace(/==([^=\n]+)==/g, '$1');
  return normalizeVisibleText(cleaned, {
    stripMarkdown: true,
    stripUrls: true,
    stripSsml: true,
    stripSymbolGarbage: true,
    ...opts,
  });
}

export function normalizeChatText(value, opts = {}) {
  return normalizeVisibleText(value, {
    stripMarkdown: false,
    stripUrls: false,
    stripSsml: false,
    stripSymbolGarbage: true,
    ...opts,
  });
}

function unstableTailStart(text, surface) {
  let start = text.length;

  // Whitespace changes meaning only once the next visible character arrives.
  // Holding it avoids emitting a space that a later garbage token would need
  // to retract.
  const whitespace = text.match(/\s+$/);
  if (whitespace) start = Math.min(start, text.length - whitespace[0].length);

  // Hold an unfinished prose entity (`&`, `&#`, `&amp;#3`, ...).
  const entityAt = text.lastIndexOf('&');
  if (entityAt >= 0) {
    const tail = text.slice(entityAt);
    if (!tail.includes(';') && /^&(?:amp;?)?(?:#(?:x[0-9a-f]*)?|a?p?o?s?|q?u?o?t?)?$/i.test(tail)) {
      start = Math.min(start, entityAt);
    }
  }

  // Garbage and markdown markers can be split at any provider chunk boundary.
  // Include the preceding whitespace so the completed run can disappear
  // without changing text that was already sent to the browser.
  const symbols = text.match(/[$%&*@#^~_=+|\\/]+$/);
  if (symbols) {
    const symbolAt = text.length - symbols[0].length;
    const before = text[symbolAt - 1] || '';
    if (!before || /[\s([{]/.test(before) || surface === 'speech') {
      start = Math.min(start, symbolAt > 0 && /\s/.test(before) ? symbolAt - 1 : symbolAt);
    }
  }

  if (surface === 'speech') {
    const bracketAt = text.lastIndexOf('[');
    if (bracketAt >= 0 && text.indexOf(']', bracketAt) < 0) start = Math.min(start, bracketAt);
  }
  const sentinelAt = text.lastIndexOf('^^^');
  if (sentinelAt >= 0 && !text.slice(sentinelAt).includes('\n')) {
    const sentinelStart = sentinelAt > 0 && /\s/.test(text[sentinelAt - 1]) ? sentinelAt - 1 : sentinelAt;
    start = Math.min(start, sentinelStart);
  }

  return start;
}

// Streaming text must be monotonic: a browser cannot retract bytes already
// rendered in a bubble or spoken as captions. This stateful normalizer holds
// only ambiguous suffixes (entities, whitespace, control markers and symbol
// runs), then emits a stable append-only delta.
export function createAssistantTextStreamNormalizer({ surface = 'chat' } = {}) {
  const speech = surface === 'speech' || surface === 'voice';
  const normalize = speech
    ? normalizeSpeechText
    : (value, opts) => normalizeChatText(String(value ?? '').replace(SUGGESTION_SENTINEL_RE, ''), opts);
  let rawStable = '';
  let pending = '';
  let emitted = '';

  function commit(raw) {
    if (!raw) return '';
    rawStable += raw;
    const next = String(normalize(rawStable, { trim: false }) || '');
    if (!next.startsWith(emitted)) return '';
    const delta = next.slice(emitted.length);
    emitted = next;
    return delta;
  }

  return {
    push(chunk) {
      pending += String(chunk ?? '');
      const boundary = unstableTailStart(pending, speech ? 'speech' : 'chat');
      const stable = pending.slice(0, boundary);
      pending = pending.slice(boundary);
      return commit(stable);
    },
    flush() {
      const tail = pending;
      pending = '';
      return commit(tail);
    },
    text() { return emitted; },
  };
}
