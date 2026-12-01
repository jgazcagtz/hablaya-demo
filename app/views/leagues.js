// Leagues — weekly XP cohort leaderboard.
//
// Renders:
//   - League shield + name + ladder of all 10 tiers (current highlighted)
//   - "Promotion zone" / "Demotion zone" markers in the cohort list
//   - Live countdown to next rollover (Sunday 23:59 UTC)
//   - Per-member row with rank, anonymized name, XP, you-pill on yourself
//
// Data: GET /api/leagues. Refreshes every 60s while the view is mounted.

import { api } from '../api.js';
import { t } from '/i18n/index.js';
import { trackEvent } from '../lib/analytics.js';
import { pageEnter } from '../lib/motion.js';
import { skeletonHTML } from '../components/skeleton.js';
import { createErrorState } from '../components/errorState.js';
import { leagueIcon } from '../components/svgIcon.js';

let state = null;

function freshState() {
  return {
    data: null,
    refreshTimer: null,
    countdownTimer: null,
  };
}

function shellHTML() {
  return `
    <div class="leagues-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <header class="ui-card leagues-hero glass" data-slot="hero">
        ${skeletonHTML({ kind: 'block', height: '180px' })}
      </header>
      <section class="ui-card leagues-ladder glass" data-slot="ladder"></section>
      <section class="ui-card leagues-cohort glass">
        <header class="leagues-cohort-head">
          <h2 data-i18n="leagues.cohortTitle">Your cohort</h2>
          <span class="leagues-cohort-meta" data-bind="cohortMeta"></span>
        </header>
        <ol class="leagues-list" data-slot="members"></ol>
      </section>
    </div>
  `;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function shieldSvg(tier, color, size = 84) {
  return `
    <svg class="league-shield" viewBox="0 0 100 110" width="${size}" height="${size * 1.1}" aria-hidden="true">
      <defs>
        <linearGradient id="lg-${tier}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"  stop-color="${color}" stop-opacity="1"/>
          <stop offset="100%" stop-color="${color}" stop-opacity="0.5"/>
        </linearGradient>
        <radialGradient id="lg-glow-${tier}" cx="50%" cy="40%" r="60%">
          <stop offset="0%"  stop-color="#fff" stop-opacity="0.6"/>
          <stop offset="100%" stop-color="#fff" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <path d="M50 4 L92 18 L92 60 Q92 92 50 106 Q8 92 8 60 L8 18 Z" fill="url(#lg-${tier})" stroke="${color}" stroke-width="2"/>
      <path d="M50 4 L92 18 L92 60 Q92 92 50 106 Q8 92 8 60 L8 18 Z" fill="url(#lg-glow-${tier})"/>
      <text x="50" y="62" text-anchor="middle" font-size="38" font-weight="900" fill="#fff" style="font-family:var(--font-display)">${tier[0].toUpperCase()}</text>
    </svg>
  `;
}

function fmtCountdown(ms) {
  if (ms <= 0) return '00d 00h 00m';
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${String(d).padStart(2, '0')}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

function renderHero(host, data) {
  if (!host || !data) return;
  const league = (data.leagues || []).find((l) => l.id === data.tier) || { id: 'bronze', name: 'Bronze', color: '#cd7f32', icon: 'league-bronze' };
  const myRank = data.me?.rank ?? '—';
  const myXp = data.me?.weeklyXp ?? 0;
  host.innerHTML = `
    <div class="leagues-hero-shield">${shieldSvg(league.id, league.color, 96)}</div>
    <div class="leagues-hero-meta">
      <span class="leagues-hero-eyebrow">${leagueIcon(league.id)} ${escapeHtml(league.name)} ${t('leagues.league') || 'League'}</span>
      <h1 class="leagues-hero-title" data-i18n="leagues.title">Leagues</h1>
      <p class="leagues-hero-sub">${t('leagues.subtitle') || 'Earn XP this week to climb the ladder.'}</p>
      <div class="leagues-hero-stats">
        <span><strong>${myRank}</strong><small>${t('leagues.rank') || 'Rank'}</small></span>
        <span><strong>${myXp}</strong><small>${t('leagues.weeklyXp') || 'Weekly XP'}</small></span>
        <span data-bind="countdown"><strong>—</strong><small>${t('leagues.resetsIn') || 'Resets in'}</small></span>
      </div>
    </div>
  `;
}

function renderLadder(host, data) {
  if (!host || !data?.leagues) return;
  const curIdx = (data.leagues || []).findIndex((l) => l.id === data.tier);
  host.innerHTML = `
    <h3 class="leagues-section-title">${t('leagues.ladder') || 'Ladder'}</h3>
    <ol class="leagues-ladder-list">
      ${data.leagues.map((l, i) => `
        <li class="ladder-rung ${i === curIdx ? 'is-current' : ''} ${i < curIdx ? 'is-past' : ''}" style="--lg-color:${l.color}">
          <span class="ladder-shield">${shieldSvg(l.id, l.color, 36)}</span>
          <span class="ladder-name">${escapeHtml(l.name)}</span>
          ${i === curIdx ? `<span class="ladder-tag" data-i18n="leagues.youAreHere">You're here</span>` : ''}
        </li>
      `).join('')}
    </ol>
  `;
}

function renderMembers(host, data) {
  if (!host) return;
  const members = data?.members || [];
  if (!members.length) {
    host.innerHTML = `<li class="leagues-empty">${t('leagues.empty') || 'No cohort yet — earn some XP this week!'}</li>`;
    return;
  }
  // The server demotes the bottom DEMOTE_BOTTOM at rollover, so the ladder
  // says so: an invisible demotion reads as a bug the first time it lands.
  const promoteCutoff = 7;
  const demoteCutoff = members.length > promoteCutoff ? members.length - 7 : members.length;
  host.innerHTML = members.map((m, idx) => {
    const isMe = m.uid === data.me?.uid;
    const zone = idx < promoteCutoff ? 'promote' : (idx >= demoteCutoff ? 'demote' : '');
    const initial = (m.displayName || 'U')[0].toUpperCase();
    const name = m.displayName ? escapeHtml(m.displayName) : (t('leagues.anonymous') || 'Anonymous');
    return `
      <li class="leagues-row ${zone ? 'zone-' + zone : ''} ${isMe ? 'is-me' : ''}">
        <span class="row-rank">${idx + 1}</span>
        <span class="row-avatar" aria-hidden="true">${initial}</span>
        <span class="row-name">${name}${isMe ? ` <span class="row-pill">${t('leagues.you') || 'You'}</span>` : ''}</span>
        <span class="row-xp">${m.weeklyXp || 0}</span>
      </li>
    `;
  }).join('') + `
    <li class="leagues-zone-divider zone-divider-promote">${t('leagues.promoteZone', { n: promoteCutoff }) || `Top ${promoteCutoff} advance`}</li>
    <li class="leagues-zone-divider zone-divider-demote">${t('leagues.demoteZone', { n: 7 }) || 'Bottom 7 demote'}</li>
  `;
}

function tickCountdown(root, target) {
  const el = root.querySelector('[data-bind="countdown"] strong');
  if (!el) return;
  const ms = target - Date.now();
  el.textContent = fmtCountdown(ms);
}

async function refresh(root) {
  // Guard against late-firing timers after unmount. `unmount()` sets state
  // to null; if a setInterval callback was already mid-microtask when the
  // tab switched, it would otherwise null-deref on `state.data = data`.
  // Also guard against a stale `root` that's been detached from the DOM.
  if (!state || !root || !root.isConnected) return;
  let data;
  try {
    data = await api('/api/leagues', { method: 'GET' });
  } catch {
    if (!state || !root.isConnected) return; // unmounted while fetching
    // First-load failure → show retry. Don't disrupt later refreshes if
    // we already have data on screen.
    if (!state.data) {
      const heroSlot = root.querySelector('[data-slot="hero"]');
      if (heroSlot) {
        heroSlot.innerHTML = '';
        heroSlot.appendChild(createErrorState({
          title: t('leagues.loadFailedTitle') || 'Could not load the leaderboard',
          message: t('leagues.loadFailedBody') || 'Check your connection and try again.',
          onRetry: () => refresh(root),
        }));
      }
    }
    return;
  }
  if (!state || !root.isConnected) return; // unmounted while fetching
  state.data = data;
  renderHero(root.querySelector('[data-slot="hero"]'), data);
  renderLadder(root.querySelector('[data-slot="ladder"]'), data);
  renderMembers(root.querySelector('[data-slot="members"]'), data);
  const meta = root.querySelector('[data-bind="cohortMeta"]');
  if (meta) meta.textContent = `${(data.members || []).length} ${t('leagues.members') || 'members'}`;

  // Cancel + restart countdown.
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  state.countdownTimer = setInterval(() => {
    if (!state || !root.isConnected) {
      // Belt-and-suspenders: tear ourselves down if unmount was missed.
      if (state?.countdownTimer) clearInterval(state.countdownTimer);
      return;
    }
    tickCountdown(root, data.nextRolloverAt);
  }, 30000);
  tickCountdown(root, data.nextRolloverAt);
}

export async function mount(root) {
  // Defensive: if a previous mount didn't unmount cleanly (router race),
  // clear any orphan timers from the previous instance before starting fresh.
  if (state?.refreshTimer)   clearInterval(state.refreshTimer);
  if (state?.countdownTimer) clearInterval(state.countdownTimer);
  state = freshState();
  root.innerHTML = shellHTML();
  trackEvent('view_changed', { view: 'leagues' });
  pageEnter(root).catch(() => {});
  await refresh(root);
  // Refresh the data every 60s so the leaderboard feels live.
  state.refreshTimer = setInterval(() => {
    if (!state || !root.isConnected) {
      if (state?.refreshTimer) clearInterval(state.refreshTimer);
      return;
    }
    refresh(root);
  }, 60000);
}

export function unmount() {
  if (state?.refreshTimer)   clearInterval(state.refreshTimer);
  if (state?.countdownTimer) clearInterval(state.countdownTimer);
  state = null;
}
