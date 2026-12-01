// Shared language picker. Sourced from the central language registry so chat,
// voice, onboarding, and settings all expose the same supported languages.
import { LANG_LIST as REGISTRY_LANGS } from '/lib/languages.js';
import { languageIcon } from './svgIcon.js';

const LANGS = REGISTRY_LANGS.map((l) => ({
  code: l.code,
  icon: l.icon || `language-${l.code}`,
  name: l.name,
  english: l.english,
  rtl: !!l.rtl,
  tonal: !!l.tonal,
  features: l.features || {},
}));

const FILTER_THRESHOLD = 8;
const DEFAULT_LABELS = {
  searchPlaceholder: 'Search languages...',
  searchLabel: 'Search languages',
  noMatches: 'No languages match "{query}".',
  voiceReady: 'Voice ready',
  toneBeta: 'Tone beta',
  structuredCourse: 'Structured course',
  coursePreview: 'Course preview',
  aiPractice: 'AI practice',
  chooseLanguage: 'Choose language',
  lockedUnlock: 'Unlock all languages',
};

let pickerSeq = 0;

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function selectedLang(selected) {
  const code = Array.isArray(selected) ? selected[0] : selected;
  return LANGS.find((l) => l.code === code) || LANGS.find((l) => l.code === 'en') || LANGS[0];
}

function badgeHtml(lang, labels, {
  showCourseAvailability = false,
  courseLanguages = [],
  coursePreview = false,
} = {}) {
  const bits = [];
  if (showCourseAvailability) {
    const hasCourse = courseLanguages.includes(lang.code);
    const label = hasCourse
      ? (coursePreview ? labels.coursePreview : labels.structuredCourse)
      : labels.aiPractice;
    bits.push(`<span class="lang-feature-badge ${hasCourse ? 'lang-feature-course' : 'lang-feature-ai'}">${escapeHtml(label)}</span>`);
  }
  if (lang.features?.voice) {
    bits.push(`<span class="lang-feature-badge lang-feature-voice">${escapeHtml(labels.voiceReady)}</span>`);
  }
  if (lang.tonal) {
    bits.push(`<span class="lang-feature-badge lang-feature-tonal" title="${escapeHtml(labels.toneBeta)}">${escapeHtml(labels.toneBeta)}</span>`);
  }
  return bits.length ? `<span class="lang-feature-row">${bits.join('')}</span>` : '';
}

export function createLangPicker({
  value,
  exclude,
  onChange,
  multiple = false,
  compact = false,
  labels = {},
  locked = [],
  onLocked,
  showCourseAvailability = false,
  courseLanguages = [],
  coursePreview = false,
} = {}) {
  const wrap = document.createElement('div');
  wrap.className = `lang-picker${compact ? ' lang-picker-compact' : ''}`;
  const pickerId = `lang-picker-panel-${++pickerSeq}`;
  const text = { ...DEFAULT_LABELS, ...labels };
  let filterText = '';
  let open = !compact;
  let cur = value;

  function visibleLangs() {
    if (!filterText) return LANGS;
    const q = filterText.toLowerCase();
    return LANGS.filter((l) =>
      l.code.toLowerCase().includes(q)
      || l.name.toLowerCase().includes(q)
      || l.english.toLowerCase().includes(q)
    );
  }

  function tileHtml(lang, selected) {
    const disabled = exclude && exclude.includes(lang.code);
    const lockedLanguage = !disabled && locked && locked.includes(lang.code);
    const active = multiple
      ? Array.isArray(selected) && selected.includes(lang.code)
      : selected === lang.code;
    const dirAttr = lang.rtl ? ' dir="rtl"' : '';
    return `<button type="button" class="lang-tile ${active ? 'active' : ''} ${lockedLanguage ? 'is-locked' : ''}" data-code="${lang.code}" aria-pressed="${active}" lang="${lang.code}"${dirAttr}${disabled ? ' disabled aria-disabled="true"' : ''}${lockedLanguage ? ' data-locked="1" aria-describedby="' + pickerId + '-locked"' : ''}>
      <span class="lang-flag" aria-hidden="true">${languageIcon(lang.code)}</span>
      <span class="lang-labels">
        <span class="lang-name">${escapeHtml(lang.name)}</span>
        <span class="lang-english">${escapeHtml(lang.english)}</span>
      </span>
      ${badgeHtml(lang, text, { showCourseAvailability, courseLanguages, coursePreview })}
      ${lockedLanguage ? `<span class="lang-feature-row"><span class="lang-feature-badge lang-feature-locked"><i class="fa-solid fa-lock" aria-hidden="true"></i>${escapeHtml(text.lockedUnlock)}</span></span>` : ''}
    </button>`;
  }

  function panelHtml(selected) {
    const showFilter = LANGS.length > FILTER_THRESHOLD;
    const list = visibleLangs();
    const searchId = `${pickerId}-search`;
    const filterHTML = showFilter
      ? `<div class="lang-picker-filter">
          <input id="${searchId}" name="language-search" type="search" class="lang-picker-search" placeholder="${escapeHtml(text.searchPlaceholder)}" aria-label="${escapeHtml(text.searchLabel)}" value="${escapeHtml(filterText)}">
        </div>`
      : '';
    const emptyState = (showFilter && list.length === 0)
      ? `<p class="lang-picker-empty muted">${escapeHtml(text.noMatches).replace('{query}', escapeHtml(filterText))}</p>`
      : '';
    return `${filterHTML}<span id="${pickerId}-locked" class="sr-only">${escapeHtml(text.lockedUnlock)}</span><div class="lang-picker-grid">${list.map((l) => tileHtml(l, selected)).join('')}</div>${emptyState}`;
  }

  function paint(selected = cur) {
    const active = wrap.contains(document.activeElement) ? document.activeElement : null;
    const focusedCode = active?.closest('[data-code]')?.dataset.code;
    const searchFocused = active?.matches('.lang-picker-search');
    const restoreFocus = () => {
      const target = searchFocused ? wrap.querySelector('.lang-picker-search')
        : focusedCode ? wrap.querySelector(`[data-code="${focusedCode}"]`) : null;
      if (target && !target.disabled && !target.closest('[hidden]')) target.focus({ preventScroll: true });
    };
    if (!compact) {
      wrap.innerHTML = panelHtml(selected);
      restoreFocus();
      return;
    }
    const chosen = selectedLang(selected);
    const dirAttr = chosen?.rtl ? ' dir="rtl"' : '';
    wrap.innerHTML = `
      <button type="button" class="lang-picker-trigger" data-act="lang-picker-toggle" aria-haspopup="dialog" aria-expanded="${open}" aria-controls="${pickerId}" lang="${chosen?.code || 'en'}"${dirAttr}>
        <span class="lang-flag" aria-hidden="true">${languageIcon(chosen?.code || 'en')}</span>
        <span class="lang-trigger-copy">
          <span class="lang-trigger-kicker">${escapeHtml(text.chooseLanguage)}</span>
          <strong>${escapeHtml(chosen?.name || chosen?.english || 'English')}</strong>
        </span>
        <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
      </button>
      <div class="lang-picker-panel" id="${pickerId}" role="dialog" aria-label="${escapeHtml(text.chooseLanguage)}" ${open ? '' : 'hidden'}>
        ${panelHtml(selected)}
      </div>`;
    restoreFocus();
  }

  function focusTrigger() {
    if (!compact) return;
    const nextTrigger = wrap.querySelector('[data-act="lang-picker-toggle"]');
    try { nextTrigger?.focus({ preventScroll: true }); }
    catch { nextTrigger?.focus(); }
  }

  paint(cur);

  wrap.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-act="lang-picker-toggle"]');
    if (trigger) {
      e.preventDefault();
      open = !open;
      paint(cur);
      focusTrigger();
      return;
    }
    const tile = e.target.closest('[data-code]');
    if (!tile || tile.disabled) return;
    if (tile.dataset.locked === '1') {
      e.preventDefault();
      onLocked?.(tile.dataset.code);
      return;
    }
    if (multiple) {
      cur = Array.isArray(cur) ? cur : [];
      if (cur.includes(tile.dataset.code)) cur = cur.filter((c) => c !== tile.dataset.code);
      else cur = [...cur, tile.dataset.code];
    } else {
      cur = tile.dataset.code;
      if (compact) open = false;
    }
    paint(cur);
    if (compact && !open) focusTrigger();
    onChange?.(cur);
    wrap.dispatchEvent(new Event('change', { bubbles: true }));
  });

  wrap.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !compact || !open) return;
    open = false;
    paint(cur);
    focusTrigger();
  });

  wrap.addEventListener('focusout', () => {
    if (!compact || !open) return;
    setTimeout(() => {
      if (!open) return;
      if (wrap.matches(':focus-within') || wrap.contains(document.activeElement)) return;
      open = false;
      paint(cur);
    }, 0);
  });

  let raf = 0;
  wrap.addEventListener('input', (e) => {
    const inp = e.target.closest('.lang-picker-search');
    if (!inp) return;
    filterText = inp.value;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (compact) open = true;
      paint(cur);
      const newInp = wrap.querySelector('.lang-picker-search');
      if (newInp) {
        newInp.focus();
        try { newInp.setSelectionRange(filterText.length, filterText.length); } catch {}
      }
    });
  });

  return {
    el: wrap,
    get() { return cur; },
    set(v) { cur = v; paint(cur); },
  };
}

export const LANG_LIST = LANGS;
