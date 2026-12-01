// Caption stream — Apple-TV-style large captions for the cinematic voice
// mode, with word-by-word highlight, optional bilingual translation, and
// tap-to-explain on every word.
//
// Layout slots:
//   .caption-prev        — previous line (faded, half-size)
//   .caption-now         — current line, tokenized into <span class="word-token">
//   .caption-translation — native-language line under .caption-now (toggleable)
//   .caption-think       — three pulsing dots while assistant thinks
//
// Bilingual modes (cycle on long-press of the dock CC button — Voz mode
// owns the long-press handler; this component just exposes setBilingual()):
//   - 'target'        : target language only (default)
//   - 'target+native' : both lines visible
//   - 'native'        : native only (rare, for accessibility)
//
// Word highlight is driven by captionWordHighlighter.js — it walks the
// .word-token spans and toggles `--spoken` / `--current` classes based on
// time elapsed since the first audio frame and the rate of recent
// transcript-delta arrivals.
//
// Tap-to-explain reuses the existing wordPopover + /api/explain pipeline.

import { reconcileCaptionTokens } from '../lib/captionTokens.js';
import { createCaptionTranslationRegistry } from '../lib/captionTranslationState.js';
import { createCaptionWordHighlighter } from './captionWordHighlighter.js';
import { showWordPopover } from './wordPopover.js';
import { api } from '../api.js';
import { getLanguage, pickAllowed } from '/lib/languages.js';
import { DEFAULT_LEVEL } from '/lib/levels.js';
import { normalizeVisibleText } from '/lib/text-normalize.js';

// Cache last-N translations in memory to avoid round-trips when the same
// caption replays (toggling bilingual on/off, language switch, repeats).
const TRANSLATE_CACHE_MAX = 50;
const _translateCache = new Map();
function tCacheKey(from, to, text) { return `${from}|${to}|${text}`; }
function tCacheGet(k) {
  if (!_translateCache.has(k)) return null;
  const v = _translateCache.get(k);
  _translateCache.delete(k); _translateCache.set(k, v);
  return v;
}
function tCacheSet(k, v) {
  if (_translateCache.has(k)) _translateCache.delete(k);
  _translateCache.set(k, v);
  while (_translateCache.size > TRANSLATE_CACHE_MAX) {
    _translateCache.delete(_translateCache.keys().next().value);
  }
}

const CAPTION_STATUS_COPY = {
  en: { translating: 'Translating…', unavailable: 'Translation unavailable' },
  es: { translating: 'Traduciendo…', unavailable: 'Traducción no disponible' },
  pt: { translating: 'Traduzindo…', unavailable: 'Tradução indisponível' },
  fr: { translating: 'Traduction…', unavailable: 'Traduction indisponible' },
  it: { translating: 'Traduzione…', unavailable: 'Traduzione non disponibile' },
  de: { translating: 'Übersetzung…', unavailable: 'Übersetzung nicht verfügbar' },
  ja: { translating: '翻訳中…', unavailable: '翻訳を利用できません' },
  zh: { translating: '正在翻译…', unavailable: '翻译暂不可用' },
  ko: { translating: '번역 중…', unavailable: '번역을 사용할 수 없습니다' },
  ar: { translating: 'جارٍ الترجمة…', unavailable: 'الترجمة غير متاحة' },
  hi: { translating: 'अनुवाद हो रहा है…', unavailable: 'अनुवाद उपलब्ध नहीं है' },
  nl: { translating: 'Vertalen…', unavailable: 'Vertaling niet beschikbaar' },
  pl: { translating: 'Tłumaczenie…', unavailable: 'Tłumaczenie niedostępne' },
  tr: { translating: 'Çevriliyor…', unavailable: 'Çeviri kullanılamıyor' },
  id: { translating: 'Menerjemahkan…', unavailable: 'Terjemahan tidak tersedia' },
  ru: { translating: 'Перевод…', unavailable: 'Перевод недоступен' },
};

function baseLanguage(value, fallback = 'en') {
  const base = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
  return pickAllowed(base, fallback);
}

function captionStatusCopy(language, status) {
  return CAPTION_STATUS_COPY[baseLanguage(language)]?.[status]
    || CAPTION_STATUS_COPY.en[status]
    || '';
}

export function createCaptionStream(host, { liveRegion = null } = {}) {
  if (!host) return null;
  host.innerHTML = `
    <div class="caption-prev" data-slot="prev"></div>
    <div class="caption-now" data-slot="now"></div>
    <div class="caption-translation" data-slot="translation" hidden></div>
    <div class="caption-think" data-slot="think" hidden>
      <span></span><span></span><span></span>
    </div>
    <div class="caption-live visually-hidden" data-slot="live" aria-live="polite" aria-atomic="true"></div>
  `;

  const prevEl   = host.querySelector('[data-slot="prev"]');
  const nowEl    = host.querySelector('[data-slot="now"]');
  const transEl  = host.querySelector('[data-slot="translation"]');
  const thinkEl  = host.querySelector('[data-slot="think"]');
  const internalLiveEl = host.querySelector('[data-slot="live"]');
  const liveEl = liveRegion || internalLiveEl;
  if (liveRegion && internalLiveEl) {
    internalLiveEl.removeAttribute('aria-live');
    internalLiveEl.setAttribute('aria-hidden', 'true');
  }

  let segmentSequence = 0;
  let current  = { id: null, role: null, text: '', persona: null, language: 'en' };
  let hint     = '';
  let state    = 'idle';
  let renderedText = null;
  let renderedRole = null;
  let renderedHint = null;
  let lastAnnouncement = '';
  // Bilingual config: { mode: 'target'|'target+native'|'native', target, native, level, conversationId }
  const config = {
    mode: 'target',
    target: 'en',
    native: 'es',
    level: DEFAULT_LEVEL,
    conversationId: null,
  };

  const highlighter = createCaptionWordHighlighter(nowEl);
  highlighter.setHost(nowEl);
  const translationRequests = new Map();
  const translations = createCaptionTranslationRegistry({
    onChange(record) {
      if (record?.segmentId === current.id) render();
    },
  });

  function nextSegmentId(candidate) {
    const supplied = String(candidate || '').trim().slice(0, 160);
    return supplied || `caption-${++segmentSequence}`;
  }

  function lineLanguage(value, fallback = config.target) {
    return baseLanguage(value, fallback);
  }

  function setElementLanguage(el, language) {
    const lang = lineLanguage(language);
    const meta = getLanguage(lang);
    el.setAttribute('lang', lang);
    el.setAttribute('dir', meta?.rtl ? 'rtl' : 'ltr');
  }

  function announce(text, language, key) {
    const clean = normalizeVisibleText(text || '', { trim: true });
    if (!clean) return;
    const signature = `${key || ''}|${language || ''}|${clean}`;
    if (signature === lastAnnouncement) return;
    lastAnnouncement = signature;
    const span = document.createElement('span');
    setElementLanguage(span, language);
    span.textContent = clean;
    liveEl.replaceChildren(span);
  }

  function translationForCurrent() {
    const record = translations.get(current.id);
    const sourceText = normalizeVisibleText(current.text || '', { trim: true });
    if (!record
        || (record.sourceText && record.sourceText !== sourceText)
        || (record.from && record.from !== config.target)
        || (record.to && record.to !== config.native)) return null;
    return record;
  }

  function announceCurrentPresentation() {
    const nativeOnly = config.mode === 'native'
      && current.role === 'assistant'
      && config.target !== config.native;
    if (!nativeOnly) {
      announce(current.text, current.language || config.target, `${current.id}:source`);
      return;
    }
    const record = translationForCurrent();
    if (record?.status === 'ready' && record.translation) {
      announce(record.translation, record.language || config.native, `${current.id}:translation`);
      return;
    }
    const status = record?.status === 'unavailable' ? 'unavailable' : 'translating';
    announce(captionStatusCopy(config.native, status), config.native, `${current.id}:${status}`);
  }

  function renderTranslation() {
    const wantsNative = config.mode !== 'target';
    const sameLanguage = config.target === config.native;
    let text = '';
    let language = config.native;
    let status = 'idle';

    if (wantsNative && state !== 'thinking' && current.text) {
      if (sameLanguage) {
        text = current.text;
        language = current.language || config.target;
        status = 'ready';
      } else if (current.role === 'assistant') {
        const record = translationForCurrent();
        status = record?.status || 'pending';
        if (status === 'ready' && record?.translation) {
          text = record.translation;
          language = record.language || config.native;
        } else {
          text = captionStatusCopy(config.native, status === 'unavailable' ? 'unavailable' : 'translating');
          language = config.native;
        }
      } else if (config.mode === 'native') {
        // User/detected-language lines stay in the main slot because no tutor
        // translation contract exists for them. This avoids a duplicate line.
        status = 'source';
      }
    }

    transEl.textContent = normalizeVisibleText(text, { trim: true });
    transEl.dataset.status = status;
    setElementLanguage(transEl, language);
    transEl.hidden = !wantsNative || !text || sameLanguage;
  }

  function applyBilingualVisibility() {
    if (!host) return;
    host.dataset.bilingual = config.mode;
    const hideTarget = config.mode === 'native'
      && current.role === 'assistant'
      && config.target !== config.native;
    nowEl.hidden = hideTarget;
    prevEl.hidden = config.mode === 'native' && config.target !== config.native;
    renderTranslation();
  }
  applyBilingualVisibility();

  // Tap-to-explain delegation. Bound on the host so it survives token
  // re-renders without per-token listener churn. Suppressed during
  // 'speaking' state (tap-to-interrupt wins on the cinema portrait).
  host.addEventListener('click', (ev) => {
    if (state === 'speaking') return;
    const tk = ev.target?.closest?.('.word-token');
    if (!tk) return;
    const word = tk.dataset?.word || tk.textContent || '';
    if (!word) return;
    showWordPopover(tk, {
      word,
      contextSentence: current.text || '',
      language: config.target,
      nativeLanguage: config.native,
      level: config.level,
      conversationId: config.conversationId,
    });
  });

  function renderCurrentText() {
    if (!current.text) {
      const nextHint = normalizeVisibleText(hint || '', { trim: true });
      if (renderedHint !== nextHint || nowEl.dataset.role !== 'hint' || nowEl.dataset.tokenized) {
        nowEl.textContent = nextHint;
        nowEl.dataset.role = 'hint';
        nowEl.dataset.tokenized = '';
        nowEl.dataset.segmentId = '';
        setElementLanguage(nowEl, config.target);
        renderedHint = nextHint;
        renderedText = null;
        renderedRole = null;
      }
      highlighter.setText?.('');
      return;
    }
    // Always tokenize — the user may tap any word for explanation, and
    // the word-by-word highlighter walks .word-token spans.
    current.text = normalizeVisibleText(current.text, { trim: false });
    if (renderedText === current.text
        && renderedRole === current.role
        && nowEl.dataset.segmentId === current.id
        && nowEl.dataset.tokenized === '1') {
      highlighter.setText?.(current.text);
      return;
    }
    reconcileCaptionTokens(nowEl, current.text, { language: current.language || config.target, segmentId: current.id });
    nowEl.dataset.role = current.role || '';
    nowEl.dataset.segmentId = current.id || '';
    nowEl.dataset.tokenized = '1';
    setElementLanguage(nowEl, current.language || config.target);
    renderedText = current.text;
    renderedRole = current.role || '';
    renderedHint = null;
    // Keep the highlighter's text in sync so lip-sync consumers can read
    // the grapheme at the active cursor.
    highlighter.setText?.(current.text);
  }

  function render() {
    thinkEl.hidden = (state !== 'thinking');
    if (state === 'thinking') {
      nowEl.textContent = '';
      nowEl.dataset.role = '';
      nowEl.dataset.tokenized = '';
      nowEl.dataset.segmentId = '';
      transEl.hidden = true;
      transEl.textContent = '';
      renderedText = null;
      renderedRole = null;
      renderedHint = null;
      highlighter.setText?.('');
      return;
    }
    renderCurrentText();
    applyBilingualVisibility();
  }

  function promoteCurrent() {
    if (current.text) {
      // Promote current → prev (plain text — prev never gets word tokens).
      prevEl.textContent = normalizeVisibleText(current.text, { trim: true });
      prevEl.dataset.role = current.role || '';
      prevEl.dataset.segmentId = current.id || '';
      setElementLanguage(prevEl, current.language || config.target);
    }
  }

  function append({ role, text, persona, segmentId, id, language, announce: shouldAnnounce = true } = {}) {
    promoteCurrent();
    current = {
      id: nextSegmentId(segmentId || id),
      role,
      text: normalizeVisibleText(text || '', { trim: false }),
      persona: persona || null,
      language: lineLanguage(language, config.target),
    };
    highlighter.reset();
    render();
    if (shouldAnnounce) announceCurrentPresentation();
    if (config.mode !== 'target' && current.role === 'assistant' && current.text) {
      fetchTranslation(current.text, { segmentId: current.id });
    }
    return current.id;
  }

  /**
   * Apply an in-flight delta. `isDelta` lets the highlighter record the
   * arrival timestamp for cps estimation — pass `true` when this update
   * is a streaming chunk, `false` for a finalized line.
   */
  function update({ role, text, isDelta, segmentId, id, language } = {}) {
    const requestedId = String(segmentId || id || '').trim();
    if (current.role !== role || (requestedId && requestedId !== current.id)) {
      // Role change implies a new line — promote and start fresh.
      return append({ role, text, segmentId: requestedId, language });
    }
    const nextText = normalizeVisibleText(text || '', { trim: false });
    if (nextText === current.text) return;
    current.text = nextText;
    if (language) current.language = lineLanguage(language, current.language || config.target);
    render();
    if (isDelta && role === 'assistant') {
      highlighter.pushDelta(current.text.length);
    }
  }

  function commit() {
    if (!current.text) return;
    promoteCurrent();
    current = { id: null, role: null, text: '', persona: null, language: config.target };
    transEl.textContent = '';
    transEl.hidden = true;
    highlighter.stop();
    render();
  }

  function finalizeLearnerLine(text) {
    if (current.role !== 'user') return false;
    if (text) current.text = normalizeVisibleText(text, { trim: false });
    render();
    announce(current.text, current.language || config.target, `${current.id}:learner-final`);
    return true;
  }

  function discardLearnerLine() {
    if (current.role !== 'user') return false;
    current = { id: null, role: null, text: '', persona: null, language: config.target };
    transEl.textContent = '';
    transEl.hidden = true;
    highlighter.stop();
    render();
    return true;
  }

  function setHint(text) {
    hint = normalizeVisibleText(text || '', { trim: false });
    render();
  }

  function setState(name) {
    state = name || 'idle';
    host.dataset.state = state;
    if (state === 'speaking') {
      // Owner should call startWordHighlight() on first audio delta —
      // this is a safety net so the cursor walks even if the explicit
      // signal is missed.
      if (!highlighter._state.running) highlighter.start();
    } else {
      highlighter.stop();
    }
    render();
  }

  function clear() {
    prevEl.textContent = '';
    prevEl.dataset.role = '';
    prevEl.dataset.segmentId = '';
    current = { id: null, role: null, text: '', persona: null, language: config.target };
    transEl.textContent = '';
    transEl.hidden = true;
    hint = '';
    renderedText = null;
    renderedRole = null;
    renderedHint = null;
    lastAnnouncement = '';
    liveEl.textContent = '';
    translationRequests.clear();
    translations.clear();
    highlighter.stop();
    render();
  }

  /**
   * Voz mode calls this on the FIRST `response.audio_transcript.delta` of
   * a new assistant turn (or, if available, on the first remote-audio
   * frame for tighter sync). Resets the timeline and starts the RAF tick.
   */
  function startWordHighlight(audioStartedAt) {
    highlighter.start(audioStartedAt);
  }

  /**
   * Bind the remote `<audio>` element so the word highlighter can drive
   * its cursor from playback `currentTime` instead of wall-clock + delta
   * arrival rate. Eliminates sentence-end drift on jittery networks.
   */
  function setAudioElement(el) {
    highlighter.setAudioElement?.(el);
  }

  function setCharAlignment(alignment) {
    highlighter.setAlignment?.(alignment);
  }

  /**
   * Snapshot of the active caption cursor for lip-sync consumers. Returns
   * the assistant's current text, the float char index the cursor sits
   * at, and the target language (used to pick a per-language grapheme
   * map in visemeMap).
   */
  function getCursor() {
    const c = highlighter.getCursor?.() || { text: '', char: 0 };
    return { text: c.text, char: c.char, language: current.language || config.target };
  }

  /** Cycle through bilingual modes. Returns the new mode. */
  function cycleBilingual() {
    const order = ['target', 'target+native', 'native'];
    const idx = order.indexOf(config.mode);
    config.mode = order[(idx + 1) % order.length];
    render();
    if (current.text) announceCurrentPresentation();
    // If we just turned the translation line on and we have a finalized
    // assistant line, fetch immediately.
    if (config.mode !== 'target' && current.role === 'assistant' && current.text) {
      fetchTranslation(current.text, { segmentId: current.id });
    }
    return config.mode;
  }

  function setBilingual(mode) {
    if (!['target', 'target+native', 'native'].includes(mode)) return;
    config.mode = mode;
    render();
    if (current.text) announceCurrentPresentation();
    if (config.mode !== 'target' && current.role === 'assistant' && current.text) {
      fetchTranslation(current.text, { segmentId: current.id });
    }
  }

  function setLanguages({ target, native, level, conversationId }) {
    if (target) config.target = baseLanguage(target, config.target);
    if (native) config.native = baseLanguage(native, config.native);
    if (level)  config.level  = String(level);
    if (conversationId !== undefined) config.conversationId = conversationId;
    if (!current.text) current.language = config.target;
    setElementLanguage(nowEl, current.language || config.target);
    if (!prevEl.getAttribute('lang')) setElementLanguage(prevEl, config.target);
    setElementLanguage(transEl, config.native);
    render();
    if (config.mode !== 'target' && current.role === 'assistant' && current.text) {
      fetchTranslation(current.text, { segmentId: current.id });
    }
  }

  /**
   * Store a caller-prepared translation. A direct write advances the segment
   * revision, so any older network request for the same ID becomes stale.
   */
  function setTranslation(segmentId, translation, options = {}) {
    const id = String(segmentId || current.id || '').trim().slice(0, 160);
    if (!id) return false;
    const clean = normalizeVisibleText(translation || '', { trim: true });
    const status = options.status || (clean ? 'ready' : 'unavailable');
    const sourceText = normalizeVisibleText(
      options.sourceText ?? (id === current.id ? current.text : ''),
      { trim: true },
    );
    const targetLanguage = baseLanguage(options.to || config.native, config.native);
    const applied = translations.set(id, {
      status,
      translation: clean,
      sourceText,
      from: baseLanguage(options.from || config.target, config.target),
      to: targetLanguage,
      language: baseLanguage(options.language || targetLanguage, targetLanguage),
    });
    if (applied && id === current.id) {
      if (status === 'ready' && clean && config.mode !== 'target') {
        announce(clean, options.language || targetLanguage, `${id}:translation`);
      } else if (status === 'unavailable' && config.mode === 'native') {
        announce(captionStatusCopy(targetLanguage, 'unavailable'), targetLanguage, `${id}:unavailable`);
      }
    }
    return applied;
  }

  /**
   * Begin translation before playback completes. Results are keyed by segment
   * ID and can never replace a newer revision or a different active segment.
   */
  function prefetchTranslation({ segmentId, text, from, to } = {}) {
    const trimmed = normalizeVisibleText(text || '', { trim: true });
    const currentText = normalizeVisibleText(current.text || '', { trim: true });
    const id = nextSegmentId(segmentId || (trimmed === currentText ? current.id : ''));
    const sourceLanguage = baseLanguage(from || config.target, config.target);
    const targetLanguage = baseLanguage(to || config.native, config.native);
    if (!trimmed) return Promise.resolve({ segmentId: id, status: 'unavailable', translation: '' });

    if (sourceLanguage === targetLanguage) {
      setTranslation(id, trimmed, {
        sourceText: trimmed,
        from: sourceLanguage,
        to: targetLanguage,
        language: targetLanguage,
      });
      return Promise.resolve({ segmentId: id, status: 'ready', translation: trimmed });
    }

    const key = tCacheKey(sourceLanguage, targetLanguage, trimmed);
    const cached = tCacheGet(key);
    if (cached) {
      setTranslation(id, cached, {
        sourceText: trimmed,
        from: sourceLanguage,
        to: targetLanguage,
        language: targetLanguage,
      });
      return Promise.resolve({ segmentId: id, status: 'ready', translation: cached, cached: true });
    }

    const requestKey = `${id}|${key}`;
    const inFlight = translationRequests.get(id);
    if (inFlight?.key === requestKey) return inFlight.promise;

    const token = translations.begin({
      segmentId: id,
      sourceText: trimmed,
      from: sourceLanguage,
      to: targetLanguage,
    });
    if (id === current.id && config.mode === 'native') {
      announce(captionStatusCopy(targetLanguage, 'translating'), targetLanguage, `${id}:pending`);
    }

    const promise = api('/api/translate', {
        method: 'POST',
        body: { text: trimmed, from: sourceLanguage, to: targetLanguage },
        timeoutMs: 14_000,
        silent: true,
      })
      .then((resp) => {
        const translation = normalizeVisibleText(resp?.translation || '', { trim: true });
        if (!translation) throw new Error('empty_translation');
        tCacheSet(key, translation);
        const applied = translations.settle(token, {
          status: 'ready',
          translation,
          language: targetLanguage,
        });
        if (applied && id === current.id && config.mode !== 'target') {
          announce(translation, targetLanguage, `${id}:translation`);
        }
        return { segmentId: id, status: applied ? 'ready' : 'stale', translation };
      })
      .catch(() => {
        const applied = translations.settle(token, {
          status: 'unavailable',
          language: targetLanguage,
        });
        if (applied && id === current.id && config.mode === 'native') {
          announce(captionStatusCopy(targetLanguage, 'unavailable'), targetLanguage, `${id}:unavailable`);
        }
        return { segmentId: id, status: applied ? 'unavailable' : 'stale', translation: '' };
      })
      .finally(() => {
        if (translationRequests.get(id)?.promise === promise) translationRequests.delete(id);
      });
    translationRequests.set(id, { key: requestKey, promise });
    return promise;
  }

  // Backwards-compatible internal trigger used by bilingual toggles and the
  // legacy transcript.done path. Explicit prefetchTranslation() works even in
  // target-only mode so Voice can translate ahead of playback.
  function fetchTranslation(text, options = {}) {
    if (config.mode === 'target' && !options.force) {
      return Promise.resolve({ segmentId: options.segmentId || current.id, status: 'skipped', translation: '' });
    }
    return prefetchTranslation({
      segmentId: options.segmentId || current.id,
      text,
      from: options.from || config.target,
      to: options.to || config.native,
    });
  }

  function getTranslation(segmentId) {
    return translations.get(segmentId || current.id);
  }

  function getCurrentSegment() {
    return { ...current };
  }

  /**
   * Voz mode calls this on `response.audio_transcript.done`. Stops the
   * word-highlight cursor (whole line is "spoken") and triggers a
   * translation fetch if bilingual is enabled.
   */
  function finalizeAssistantLine(text, options = {}) {
    const expectedId = String(options.segmentId || '').trim();
    if (expectedId && current.id && expectedId !== current.id) return false;
    if (expectedId && !current.id) current.id = nextSegmentId(expectedId);
    if (options.language) current.language = lineLanguage(options.language, config.target);
    if (text && !options?.preserveCurrent) current.text = normalizeVisibleText(text, { trim: false });
    render();
    // Mark every token as spoken to remove the lingering cursor.
    nowEl.querySelectorAll('.word-token').forEach((tokenEl) => {
      tokenEl.classList.add('word-token--spoken');
      tokenEl.classList.remove('word-token--current');
    });
    highlighter.stop({ preserveClasses: true });
    announceCurrentPresentation();
    if (options.translation !== undefined) {
      setTranslation(current.id, options.translation, {
        sourceText: current.text,
        language: options.translationLanguage || config.native,
        status: options.translation ? 'ready' : 'unavailable',
      });
    } else {
      fetchTranslation(current.text, { segmentId: current.id });
    }
    return true;
  }

  return {
    el: host,
    append,
    update,
    commit,
    finalizeLearnerLine,
    discardLearnerLine,
    setHint,
    setState,
    clear,
    startWordHighlight,
    setAudioElement,
    setCharAlignment,
    getCursor,
    finalizeAssistantLine,
    prefetchTranslation,
    setTranslation,
    getTranslation,
    getCurrentSegment,
    cycleBilingual,
    setBilingual,
    setLanguages,
    getBilingual: () => config.mode,
  };
}
