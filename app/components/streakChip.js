import { svgIcon } from './svgIcon.js';

export function createStreakChip(count = 0) {
  const el = document.createElement('div');
  el.className = 'streak-chip';
  el.innerHTML = `<span class="streak-flame" aria-hidden="true">${svgIcon('fire')}</span><span class="streak-count">${count}</span>`;
  return {
    el,
    set(n) { el.querySelector('.streak-count').textContent = String(n); },
  };
}
