// Badge tile + grid renderer.

import { getLang } from '/i18n/index.js';

/**
 * Build a single badge tile.
 * @param {{ id: string, name: string, icon: string, earned: boolean, awardedAt?: number, xp?: number }} badge
 * @returns {HTMLElement}
 */
export function createBadgeTile(badge) {
  const el = document.createElement('div');
  el.className = `badge-tile ${badge.earned ? 'earned' : 'locked'}`;
  el.setAttribute('role', 'listitem');
  el.setAttribute('aria-label', `${badge.name} ${badge.earned ? 'earned' : 'locked'}`);
  let dateLine = '';
  if (badge.earned && badge.awardedAt) {
    const date = new Date(badge.awardedAt);
    let formatted = '';
    try {
      formatted = new Intl.DateTimeFormat(getLang?.() || undefined).format(date);
    } catch {
      formatted = date.toLocaleDateString();
    }
    dateLine = `<small class="badge-date">${formatted}</small>`;
  }
  el.innerHTML = `
    <div class="badge-icon"><i class="fa-solid ${badge.icon || 'fa-medal'}" aria-hidden="true"></i></div>
    <strong class="badge-name">${badge.name}</strong>
    ${dateLine}
    ${badge.xp ? `<span class="badge-xp">+${badge.xp} XP</span>` : ''}
  `;
  return el;
}

/**
 * Build a badge grid.
 * @param {Array<object>} badges
 * @returns {HTMLElement}
 */
export function createBadgesGrid(badges) {
  const wrap = document.createElement('div');
  wrap.className = 'badges-grid';
  wrap.setAttribute('role', 'list');
  badges.forEach((b) => wrap.appendChild(createBadgeTile(b)));
  return wrap;
}
