import { DEFAULT_LEVEL } from '/lib/levels.js';

export function createLevelBadge({ level = DEFAULT_LEVEL, xp = 0, xpToNext = 100 } = {}) {
  const el = document.createElement('div');
  el.className = 'level-badge';
  function paint(state) {
    const ratio = Math.max(0, Math.min(1, state.xp / Math.max(1, state.xpToNext)));
    const pct = Math.round(ratio * 100);
    el.innerHTML = `
      <div class="level-pill" data-level="${state.level}">${state.level}</div>
      <div class="level-track" role="progressbar"
           aria-label="XP ${state.xp}/${state.xpToNext}"
           aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
        <div class="level-fill" style="--xp-progress:${ratio.toFixed(3)}"></div>
      </div>
      <span class="level-xp">${state.xp}/${state.xpToNext} XP</span>`;
  }
  let s = { level, xp, xpToNext };
  paint(s);
  return { el, set(next) { s = { ...s, ...next }; paint(s); } };
}
