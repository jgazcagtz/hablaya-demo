// Persona carousel for the cinematic voice mode (#voice2).
//
// Cards: Pixar-quality portrait + name + scene tag + 1-line bio + level badge.
// Horizontal scroll-snap; selecting a card calls onChange(persona) and re-renders
// the active state. Mirrors createAvatarPicker's public shape so voice2 view code
// reads naturally:
//
//   const carousel = createPersonaCarousel(onChange);
//   host.appendChild(carousel.el);
//   carousel.getCurrent();          // → persona object
//   carousel.setCurrent(personaId); // updates UI without firing onChange
//   carousel.collapse();             // shrinks deck after selection
//   carousel.expand();               // re-shows full deck
//
// The collapsed state shows just the active card as a chip; tapping it expands.

import { PERSONAS, getStoredPersona, setStoredPersona } from '../lib/personas.js';
import { friendlyCefrLevelLabel, validLevelOrNull } from '/lib/levels.js';
import { getLang } from '/i18n/index.js';
import { personaIcon } from './svgIcon.js';

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function personaLevelLabel(range = '') {
  const [start, end] = String(range || '').split(/[–-]/).map((part) => validLevelOrNull(part));
  if (start && end && start !== end) {
    return `${friendlyCefrLevelLabel(start)} to ${friendlyCefrLevelLabel(end)}`;
  }
  if (start) return friendlyCefrLevelLabel(start);
  return String(range || '');
}

export function createPersonaCarousel(onChange) {
  let current = getStoredPersona();
  let collapsed = false;
  let busy = false;
  let pendingRaf = null;

  const el = document.createElement('div');
  el.className = 'persona-carousel';
  el.dataset.collapsed = 'false';
  el.setAttribute('role', 'radiogroup');
  el.setAttribute('aria-label', 'Tutor persona');

  // Debounce rapid clicks during the CSS expand/collapse + persona-swap
  // animation. Without this, mashing cards races backdrop transitions.
  function withBusy(fn) {
    if (busy) return;
    busy = true;
    fn();
    setTimeout(() => { busy = false; }, 240);
  }

  function cardHtml(p, isActive) {
    const lang = getLang() || 'en';
    const bio = (p.bio && (p.bio[lang] || p.bio.en)) || '';
    const portrait = p.portrait || '';
    const portrait2x = p.portrait2x || portrait;
    const ariaSel = isActive ? 'true' : 'false';
    const loading = isActive ? 'eager' : 'lazy';
    const fetchPriority = isActive ? 'high' : 'auto';
    const aura = p.palette?.aura || '#7c3aed';
    const ambient = p.palette?.ambient || '#0f1729';
    const cardStyle = `--aura-color: ${aura}; --ambient-color: ${ambient};`;
    const iconHtml = personaIcon(p.id);
    const level = personaLevelLabel(p.level);
    const imgTag = portrait
      ? `<img alt="${escapeHTML(p.name)}" src="${portrait}" srcset="${portrait} 1x, ${portrait2x} 2x" width="320" height="320" loading="${loading}" decoding="async" fetchpriority="${fetchPriority}">`
      : '';
    const fallbackHidden = portrait ? 'hidden' : '';
    return `
      <button type="button"
              class="persona-card"
              role="radio"
              aria-selected="${ariaSel}"
              aria-checked="${ariaSel}"
              data-persona="${p.id}"
              style="${cardStyle}"
              title="${escapeHTML(p.name)} - ${escapeHTML(bio)}">
        <div class="persona-card-portrait">
          ${imgTag}
          <span class="persona-card-fallback" ${fallbackHidden} aria-hidden="true">${iconHtml}</span>
          <span class="persona-card-flag" aria-hidden="true">${personaIcon(p.id)}</span>
          <span class="persona-card-level">${escapeHTML(level)}</span>
        </div>
        <div class="persona-card-meta">
          <strong class="persona-card-name">${escapeHTML(p.name)}</strong>
          <span class="persona-card-scene">${escapeHTML(p.scene || '')}</span>
          <span class="persona-card-bio">${escapeHTML(bio)}</span>
        </div>
      </button>`;
  }

  // Delegated portrait error handler — survives re-renders without the
  // orphan-node throws that the inline `onerror` attribute could trigger
  // when an image's decode lands after the carousel has already swapped.
  function bindPortraitErrors() {
    el.querySelectorAll('img').forEach((img) => {
      img.addEventListener('error', () => {
        img.style.display = 'none';
        const fb = img.parentElement?.querySelector('.persona-card-fallback, [aria-hidden="true"]');
        if (fb) fb.hidden = false;
      }, { once: true });
    });
  }

  function render() {
    el.dataset.collapsed = collapsed ? 'true' : 'false';
    requestAnimationFrame(() => {
      el.closest('.voice2-shell')?.setAttribute('data-persona-carousel', collapsed ? 'collapsed' : 'expanded');
    });
    if (collapsed) {
      const aura = current.palette?.aura || '#7c3aed';
      const iconHtml = personaIcon(current.id);
      const scene = current.scene || '';
      const chipImg = current.portrait
        ? `<img alt="${escapeHTML(current.name)}" src="${current.portrait}" width="96" height="96" loading="lazy" decoding="async">`
        : '';
      const chipFallbackHidden = current.portrait ? 'hidden' : '';
      el.innerHTML = `
        <button type="button" class="persona-chip" data-act="expand" aria-label="Choose tutor. Current tutor: ${escapeHTML(current.name)}" style="--aura-color: ${aura};">
          <span class="persona-chip-portrait">
            ${chipImg}
            <span ${chipFallbackHidden} aria-hidden="true">${iconHtml}</span>
          </span>
          <span class="persona-chip-copy">
            <span class="persona-chip-name">${escapeHTML(current.name)}</span>
            <span class="persona-chip-scene">${escapeHTML(scene)}</span>
          </span>
          <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
        </button>`;
      bindPortraitErrors();
      return;
    }
    el.innerHTML = `
      <div class="persona-carousel-track" data-slot="track">
        ${PERSONAS.map((p) => cardHtml(p, p.id === current.id)).join('')}
      </div>`;
    bindPortraitErrors();

    // Scroll the active card into view (especially relevant on mobile).
    // Cancel any prior rAF so a fast re-render doesn't run scrollIntoView
    // against a node that's already been replaced.
    if (pendingRaf) cancelAnimationFrame(pendingRaf);
    pendingRaf = requestAnimationFrame(() => {
      pendingRaf = null;
      const active = el.querySelector('.persona-card[aria-selected="true"]');
      active?.scrollIntoView({ behavior: 'instant', inline: 'center', block: 'nearest' });
    });
  }

  el.addEventListener('click', (e) => {
    const expandBtn = e.target.closest('[data-act="expand"]');
    if (expandBtn) {
      withBusy(() => { collapsed = false; render(); });
      return;
    }
    const card = e.target.closest('[data-persona]');
    if (!card) return;
    const id = card.dataset.persona;
    if (id === current.id) {
      // Tapping the active card collapses the deck (declutters the stage).
      withBusy(() => { collapsed = true; render(); });
      return;
    }
    const p = PERSONAS.find((x) => x.id === id);
    if (!p) return;
    withBusy(() => {
      current = p;
      setStoredPersona(id);
      render();
      onChange?.(p);
    });
  });

  render();

  return {
    el,
    getCurrent: () => current,
    setCurrent: (id) => {
      // Idempotent — avoids redundant re-render + storage write when a
      // caller forces the selection that's already active.
      if (id === current.id) return;
      const p = PERSONAS.find((x) => x.id === id);
      if (p) { current = p; setStoredPersona(id); render(); }
    },
    collapse: () => { collapsed = true; render(); },
    expand:   () => { collapsed = false; render(); },
  };
}
