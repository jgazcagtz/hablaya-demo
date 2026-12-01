// Tutor persona picker. Shows 5 named avatars with active state.
import { PERSONAS, getStoredPersona, setStoredPersona } from '../lib/personas.js';
import { getLang } from '/i18n/index.js';

/**
 * @param {(persona: object) => void} onChange
 * @returns {{ el: HTMLElement, getCurrent: () => object, setCurrent: (id: string) => void }}
 */
export function createAvatarPicker(onChange) {
  let current = getStoredPersona();
  const el = document.createElement('div');
  el.className = 'avatar-picker';
  el.setAttribute('role', 'radiogroup');
  el.setAttribute('aria-label', 'Tutor persona');

  function render() {
    const lang = getLang() || 'en';
    el.innerHTML = PERSONAS.map((p) => {
      const isActive = p.id === current.id;
      const bio = p.bio[lang] || p.bio.en || '';
      return `
        <button type="button"
                class="avatar-tile ${isActive ? 'active' : ''}"
                role="radio"
                aria-checked="${isActive}"
                data-persona="${p.id}"
                title="${p.name} — ${bio}">
          <span class="avatar-icon" aria-hidden="true" style="background:${p.color}22;color:${p.color}"><i class="${p.icon || 'fa-solid fa-user'}"></i></span>
          <strong class="avatar-name">${p.name}</strong>
        </button>`;
    }).join('');
  }

  el.addEventListener('click', (e) => {
    const tile = e.target.closest('[data-persona]');
    if (!tile) return;
    const id = tile.dataset.persona;
    if (id === current.id) return;
    const p = PERSONAS.find((x) => x.id === id);
    if (!p) return;
    current = p;
    setStoredPersona(id);
    render();
    onChange?.(p);
  });

  render();

  return {
    el,
    getCurrent: () => current,
    setCurrent: (id) => {
      const p = PERSONAS.find((x) => x.id === id);
      if (p) { current = p; setStoredPersona(id); render(); }
    },
  };
}
