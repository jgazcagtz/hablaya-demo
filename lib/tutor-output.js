import {
  createAssistantTextStreamNormalizer,
  normalizeChatText,
  normalizeSpeechText,
} from './text-normalize.js';
import { sanitizeVoiceFeedback } from './voice-correction-ledger.js';

export const TUTOR_PRESENTATION_VERSION = 1;

const HIDDEN_TAG_RE = /<\/?(?:think|reasoning|analysis)\b[^>]*>/gi;
const SSML_TAG_RE = /<\/?(?:speak|break|prosody|emphasis|phoneme|sub|say-as|voice|lang|audio|p|s|mark|desc|lexicon|lookup|token|w|(?:mstts|amazon):[a-z-]+)\b[^>]*>/gi;
const SSML_BOUNDARY_TAG_RE = /<\/?(?:break|audio|p|s|mark|desc)\b[^>]*>/gi;
const PRIVATE_LINE_RE = /^\s*(?:\^{3,}\s*)?(?:role|stage|metadata|system|internal|reasoning|analysis)(?:[\s_-]+[a-z0-9_-]+)?\s*[:\uFF1A].*$/i;
const PRIVATE_BRACKET_LINE_RE = /^\s*\[(?:role|stage|metadata|system|internal|reasoning|analysis)(?:\s+\d+)?(?:\s*[:\uFF1A][^\]]*)?\]\s*.*$/i;
const CORRECTION_CONTROL_RE = /^\s*\^{3,}\s*correction[\s_-]*(before|after|note)\s*[:\uFF1A]\s*(.*?)\s*$/i;
const SUGGESTIONS_CONTROL_RE = /^\s*\^{3,}\s*suggestions\s*[:\uFF1A]\s*(.*?)\s*$/i;
const VOICE_FEEDBACK_PRIVATE_RE = /^\s*\^{3,}\s*voice[\s_-]*feedback\s*[:\uFF1A]/i;
// Delivery cue for the avatar acting layer: one private line at the very end
// of a voice reply, e.g. `^^^act: {"e":"warm","g":"nod"}`. The enum sets are
// shared with the client rig (personaPortrait.js) — keep them in sync.
const ACT_CONTROL_RE = /^\s*\^{3,}\s*act[\s_-]*[:\uFF1A]\s*(.*?)\s*$/i;
const ACT_EMOTIONS = new Set(['warm', 'excited', 'curious', 'thoughtful', 'encouraging', 'apologetic', 'playful', 'proud']);
const ACT_GESTURES = new Set(['nod', 'tilt', 'shake', 'lean', 'none']);
const LEGACY_CORRECTION_LABEL_RE = /^\s*\[?(?:correction|correcci[o\u00F3]n|corre[c\u00E7][a\u00E3]o|correzione)\]?\s*[:\uFF1A]?\s*/i;
const LEGACY_CORRECTION_RE = /^\s*\[?(?:correction|correcci[o\u00F3]n|corre[c\u00E7][a\u00E3]o|correzione)\]?\s*[:\uFF1A]?\s*["'\u201C\u2018]?(.+?)["'\u201D\u2019]?\s*(?:->|\u2192|\u21D2|\u27F6)\s*["'\u201C\u2018]?(.+?)["'\u201D\u2019]?\s*$/i;
const PUBLIC_LABEL_RE = /^\s*\[(?:tip|hint|step(?:\s+\d+)?|translation|grammar)\]\s*/i;
const UNSAFE_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
// Preserve U+200C/U+200D because they are orthographic characters in several
// supported scripts. Remove only invisible separators and bidi controls that
// can reorder or conceal tutor output.
const UNSAFE_FORMAT_RE = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\u206A-\u206F\uFEFF]/g;
const KNOWN_MARKUP_TAGS = [
  'think', 'reasoning', 'analysis', 'speak', 'break', 'prosody', 'emphasis',
  'phoneme', 'sub', 'say-as', 'voice', 'lang', 'audio', 'p', 's', 'mark',
  'desc', 'lexicon', 'lookup', 'token', 'w', 'mstts:', 'amazon:',
];
const ENCODED_KNOWN_TAG_RE = /(?:&lt;|&#0*60;|&#x0*3c;)\s*(\/?\s*(?:think|reasoning|analysis|speak|break|prosody|emphasis|phoneme|sub|say-as|voice|lang|audio|p|s|mark|desc|lexicon|lookup|token|w|(?:mstts|amazon):[a-z-]+)\b[\s\S]*?)(?:&gt;|&#0*62;|&#x0*3e;)/gi;

function boundedText(value, max = 500) {
  return String(value ?? '')
    .replace(UNSAFE_CONTROL_RE, ' ')
    .replace(UNSAFE_FORMAT_RE, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .trim()
    .slice(0, max);
}

export function sanitizeTutorSuggestions(value) {
  const items = Array.isArray(value) ? value : [];
  return Array.from(new Set(items
    .map((item) => boundedText(normalizeSpeechText(item, { trim: true }), 120))
    .filter(Boolean)))
    .slice(0, 3);
}

export function sanitizeTutorActing(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rawEmotion = value.emotion ?? value.e;
  const rawGesture = value.gesture ?? value.g;
  const emotion = ACT_EMOTIONS.has(rawEmotion) ? rawEmotion : null;
  const gesture = ACT_GESTURES.has(rawGesture) ? rawGesture : null;
  if (!emotion && (!gesture || gesture === 'none')) return null;
  return { emotion, gesture: gesture || 'none' };
}

export function sanitizeTutorCorrection(value, { language = '' } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const before = boundedText(normalizeChatText(value.before ?? value.original ?? '', { trim: true }), 500);
  const after = boundedText(normalizeChatText(value.after ?? value.corrected ?? '', { trim: true }), 500);
  if (!before || !after) return null;
  const note = boundedText(normalizeChatText(value.note || '', { trim: true }), 500);
  const safeLanguage = boundedText(value.language || language, 12).toLowerCase();
  return {
    before,
    after,
    note,
    language: safeLanguage,
  };
}

function stripMarkup(raw, { final }) {
  let text = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_CONTROL_RE, ' ')
    .replace(UNSAFE_FORMAT_RE, '');

  // Providers occasionally entity-encode their wrappers. Decode only the
  // allowlisted private/SSML tag syntax so ordinary learner prose such as
  // `two &lt; three` keeps its original safe representation.
  text = text.replace(ENCODED_KNOWN_TAG_RE, (_match, tag) => `<${tag}>`);

  // An incomplete tag at the current stream boundary is ambiguous. Hold it
  // until the provider closes the tag so a split `<thi` or `<pros` can never
  // flash in the learner-visible stream.
  if (!final) {
    const entityAt = text.lastIndexOf('&');
    if (entityAt >= 0) {
      const entityTail = text.slice(entityAt).toLowerCase();
      const openPrefixes = ['&lt;', '&#60;', '&#x3c;'];
      if (openPrefixes.some((prefix) => prefix.startsWith(entityTail))) text = text.slice(0, entityAt);
    }
    const encodedStart = Math.max(
      text.toLowerCase().lastIndexOf('&lt;'),
      text.toLowerCase().lastIndexOf('&#60;'),
      text.toLowerCase().lastIndexOf('&#x3c;'),
    );
    if (encodedStart >= 0) {
      const tail = text.slice(encodedStart);
      const afterOpen = tail.replace(/^(?:&lt;|&#0*60;|&#x0*3c;)\s*\/?\s*/i, '').toLowerCase();
      const tagName = afterOpen.split(/[\s&]/, 1)[0];
      const hasClose = /(?:&gt;|&#0*62;|&#x0*3e;)/i.test(tail);
      const potentialKnownTag = Boolean(tagName)
        && KNOWN_MARKUP_TAGS.some((known) => known.startsWith(tagName) || tagName.startsWith(known));
      if (!hasClose && potentialKnownTag) text = text.slice(0, encodedStart);
    }
    const lastOpen = text.lastIndexOf('<');
    if (lastOpen >= 0 && text.indexOf('>', lastOpen) < 0) text = text.slice(0, lastOpen);
  }

  let depth = 0;
  let cursor = 0;
  let visible = '';
  HIDDEN_TAG_RE.lastIndex = 0;
  let match;
  while ((match = HIDDEN_TAG_RE.exec(text))) {
    if (depth === 0) visible += text.slice(cursor, match.index);
    if (/^<\//.test(match[0])) depth = Math.max(0, depth - 1);
    else depth += 1;
    cursor = HIDDEN_TAG_RE.lastIndex;
  }
  // Fail closed on an unclosed private block: its remaining content is never
  // copied. A stray closing tag is removed without hiding surrounding prose.
  if (depth === 0) visible += text.slice(cursor);
  return visible.replace(SSML_BOUNDARY_TAG_RE, ' ').replace(SSML_TAG_RE, '');
}

function isPotentialPrivateTail(line) {
  const value = String(line || '').trimStart();
  if (!value) return true;
  if (value.startsWith('^')) return true;

  const lower = value.toLowerCase();
  const bracketPrefixes = [
    '[correction', '[correcci', '[corre\u00E7', '[correz',
    '[role', '[stage', '[metadata', '[system', '[internal', '[reasoning', '[analysis',
    '[tip', '[hint', '[step', '[translation', '[grammar',
  ];
  if (lower.startsWith('[') && bracketPrefixes.some((prefix) => prefix.startsWith(lower) || lower.startsWith(prefix))) {
    return !lower.includes(']') || LEGACY_CORRECTION_LABEL_RE.test(value);
  }

  const privatePrefixes = ['role:', 'stage:', 'metadata:', 'system:', 'internal:', 'reasoning:', 'analysis:'];
  if (privatePrefixes.some((prefix) => prefix.startsWith(lower))) return true;
  const legacyCorrectionPrefixes = ['correction', 'corrección', 'correção', 'correzione'];
  return legacyCorrectionPrefixes.some((prefix) => prefix.startsWith(lower) || lower.startsWith(prefix));
}

function consumeVoiceFeedbackBlock(lines, startIndex) {
  const firstLine = String(lines[startIndex] || '');
  const payloadStart = firstLine.replace(VOICE_FEEDBACK_PRIVATE_RE, '');
  const collected = [];
  let depth = 0;
  let sawObject = false;
  let inString = false;
  let escaped = false;
  let endIndex = lines.length - 1;

  for (let index = startIndex; index < lines.length; index += 1) {
    const part = index === startIndex ? payloadStart : String(lines[index] || '');
    collected.push(part);
    for (const character of part) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (inString && character === '\\') {
        escaped = true;
        continue;
      }
      if (character === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (character === '{') {
        sawObject = true;
        depth += 1;
      } else if (character === '}' && sawObject) {
        depth -= 1;
        if (depth <= 0) {
          endIndex = index;
          break;
        }
      }
    }
    if (sawObject && depth <= 0) break;
  }

  let voiceFeedback = null;
  if (sawObject && depth <= 0) {
    try {
      voiceFeedback = sanitizeVoiceFeedback(JSON.parse(collected.join('\n')));
    } catch {
      voiceFeedback = null;
    }
  }
  return { endIndex, voiceFeedback };
}

function parseVisibleLines(markupFree, { final, language }) {
  let controlSafe = String(markupFree || '')
    // A provider may omit the required newline before a private sentinel.
    // Isolate it before line parsing so controls cannot flash or persist.
    .replace(/([^\n])[\t ]+(?=\^{3,})/g, '$1\n')
    .replace(/([^\n^])(?=\^{3,})/g, '$1\n');
  if (!final) controlSafe = controlSafe.replace(/([^\n^])(?=\^+$)/g, '$1\n');
  const lines = controlSafe.split('\n');
  const visible = [];
  const correctionParts = { before: '', after: '', note: '', language };
  let legacyCorrection = null;
  let suggestions = [];
  let voiceFeedback = null;
  let acting = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const incompleteTail = !final && index === lines.length - 1;
    const correctionControl = line.match(CORRECTION_CONTROL_RE);
    if (correctionControl) {
      correctionParts[correctionControl[1].toLowerCase()] = boundedText(correctionControl[2]);
      continue;
    }

    const suggestionControl = line.match(SUGGESTIONS_CONTROL_RE);
    if (suggestionControl) {
      suggestions = sanitizeTutorSuggestions(suggestionControl[1].split('|'));
      continue;
    }

    // Acting cue — single-line JSON. A provider that breaks the JSON across
    // lines would leak the continuation as prose, so an unterminated payload
    // also consumes the following lines up to its closing brace (bounded).
    if (ACT_CONTROL_RE.test(line)) {
      let payload = line.replace(/^\s*\^{3,}\s*act[\s_-]*[:\uFF1A]\s*/i, '');
      let seekClose = payload.length > 0 && !payload.includes('}');
      let guard = 0;
      while (seekClose && guard < 5) {
        const nextLine = lines[index + 1] ?? '';
        payload = `${payload}\n${nextLine}`;
        index += 1;
        guard += 1;
        seekClose = !nextLine.includes('}');
        if (!nextLine.trim() && !payload.trim()) break;
      }
      try {
        acting = sanitizeTutorActing(JSON.parse(payload)) || acting;
      } catch {
        // Malformed cue stays private either way — never surfaced as speech.
      }
      continue;
    }

    // Parse a one-line or pretty-printed private feedback object as one block.
    // Malformed or incomplete blocks consume the remaining private tail so
    // JSON continuation lines can never reach captions, SSE, TTS, or storage.
    if (VOICE_FEEDBACK_PRIVATE_RE.test(line)) {
      const block = consumeVoiceFeedbackBlock(lines, index);
      voiceFeedback = block.voiceFeedback;
      index = block.endIndex;
      continue;
    }

    if (PRIVATE_LINE_RE.test(line) || PRIVATE_BRACKET_LINE_RE.test(line)) continue;

    const legacy = line.match(LEGACY_CORRECTION_RE);
    if (legacy) {
      legacyCorrection = sanitizeTutorCorrection({
        before: legacy[1],
        after: legacy[2],
        language,
      }, { language });
      continue;
    }

    if (incompleteTail && isPotentialPrivateTail(line)) continue;

    // A historical free-form correction cannot be represented as a safe diff.
    // Keep the learner-facing explanation, but remove the private UI label.
    const withoutLegacyLabel = line.replace(LEGACY_CORRECTION_LABEL_RE, '');
    visible.push(withoutLegacyLabel.replace(PUBLIC_LABEL_RE, ''));
  }

  let text = visible.join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimStart();
  // Hold trailing whitespace in a live stream. It is emitted together with the
  // next visible token, and disappears at finalization without retraction.
  text = final ? text.trim() : text.replace(/\s+$/g, '');

  return {
    text,
    correction: sanitizeTutorCorrection(correctionParts, { language }) || legacyCorrection,
    suggestions,
    voiceFeedback,
    ...(acting ? { acting } : {}),
  };
}

function presentationFromRaw(value, { final = true, language = '' } = {}) {
  return parseVisibleLines(stripMarkup(value, { final }), { final, language });
}

export function parseTutorOutput(value, {
  surface = 'chat',
  language = '',
  final = true,
} = {}) {
  const parsed = presentationFromRaw(value, { final, language });
  const speech = surface === 'speech' || surface === 'voice';
  const text = speech
    ? normalizeSpeechText(parsed.text, { trim: final })
    : normalizeChatText(parsed.text, { trim: final });
  return {
    text,
    correction: parsed.correction,
    suggestions: parsed.suggestions,
    ...(parsed.voiceFeedback ? { voiceFeedback: parsed.voiceFeedback } : {}),
    ...(parsed.acting ? { acting: parsed.acting } : {}),
    presentationVersion: TUTOR_PRESENTATION_VERSION,
  };
}

export function canonicalTutorMessage(message, {
  surface = 'chat',
  language = '',
} = {}) {
  const source = message && typeof message === 'object' ? message : { content: message };
  const parsed = parseTutorOutput(source.content || '', { surface, language, final: true });
  const storedCorrection = sanitizeTutorCorrection(source.correction, { language });
  const storedSuggestions = sanitizeTutorSuggestions(source.suggestions);
  const completionStatus = ['complete', 'stopped', 'failed'].includes(source.completionStatus)
    ? source.completionStatus
    : 'complete';
  return {
    content: parsed.text,
    correction: storedCorrection || parsed.correction,
    suggestions: storedSuggestions.length ? storedSuggestions : parsed.suggestions,
    presentationVersion: TUTOR_PRESENTATION_VERSION,
    completionStatus,
  };
}

// Stateful, append-only parser for provider and browser streams. Presentation
// controls are removed before the existing text normalizer sees them, while
// the inner normalizer retains its entity/symbol boundary guarantees.
export function createTutorOutputStreamParser({ surface = 'chat', language = '' } = {}) {
  const normalizer = createAssistantTextStreamNormalizer({ surface });
  let raw = '';
  let visibleStable = '';
  let latest = parseTutorOutput('', { surface, language, final: false });

  function acceptVisible(nextVisible) {
    if (!String(nextVisible).startsWith(visibleStable)) return '';
    const delta = String(nextVisible).slice(visibleStable.length);
    visibleStable = String(nextVisible);
    return normalizer.push(delta);
  }

  return {
    push(chunk) {
      raw += String(chunk ?? '');
      const rawPresentation = presentationFromRaw(raw, { final: false, language });
      latest = {
        ...rawPresentation,
        presentationVersion: TUTOR_PRESENTATION_VERSION,
      };
      return acceptVisible(rawPresentation.text);
    },
    flush() {
      const rawPresentation = presentationFromRaw(raw, { final: true, language });
      latest = {
        ...rawPresentation,
        presentationVersion: TUTOR_PRESENTATION_VERSION,
      };
      const delta = acceptVisible(rawPresentation.text);
      return delta + normalizer.flush();
    },
    text() { return normalizer.text(); },
    presentation() {
      return {
        text: normalizer.text(),
        correction: latest.correction || null,
        suggestions: latest.suggestions || [],
        voiceFeedback: latest.voiceFeedback || null,
        acting: latest.acting || null,
        presentationVersion: TUTOR_PRESENTATION_VERSION,
      };
    },
    rawText() { return raw; },
  };
}
