// You — profile + progress + preferences. The 2026 IA folds the old
// #progress, #leagues, and #settings routes into one tabbed surface so
// "everything about me" lives in one place.
//
// Progress and Settings are the primary account destinations. Leagues is
// reached from Achievements, while its legacy query route stays compatible.

import { t } from '/i18n/index.js';
import { navigate } from '../router.js';
import { pageEnter } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { createErrorState } from '../components/errorState.js';
import { isRtl, rovingIndexForKey } from '../lib/direction.js';

const TABS = [
  { id: 'progress', i18n: 'you.tabProgress', fallback: 'Progress', icon: 'fa-chart-line', loader: () => import('./progress.js') },
  { id: 'settings', i18n: 'you.tabSettings', fallback: 'Settings', icon: 'fa-sliders',    loader: () => import('./settings.js') },
];
const NESTED_ROUTES = [
  { id: 'leagues', i18n: 'you.tabLeagues', fallback: 'Leagues', loader: () => import('./leagues.js') },
];
const ROUTES = [...TABS, ...NESTED_ROUTES];

const tr = (key, fallback) => t(key) || fallback;

let _activeTab = null;
let _activeMod = null;
let _tabSeq = 0;

function shellHTML(activeId) {
  const activeTabId = activeId === 'leagues' ? 'progress' : activeId;
  const tabs = TABS.map((tb) => `
    <button type="button" class="you-tab ui-ripple ui-haptic-press ${tb.id === activeTabId ? 'is-active' : ''}"
            id="you-tab-${tb.id}" data-tab="${tb.id}" role="tab"
            data-priority="${tb.priority || 'primary'}"
            aria-selected="${tb.id === activeTabId}" aria-controls="you-pane"
            tabindex="${tb.id === activeTabId ? '0' : '-1'}">
      <i class="fa-solid ${tb.icon}" aria-hidden="true"></i>
      <span>${tr(tb.i18n, tb.fallback)}</span>
    </button>
  `).join('');

  return `
    <div class="you-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0" data-active-tab="${activeId}">
      <nav class="you-tabs" role="tablist" aria-label="${tr('you.title', 'You')}">
        ${tabs}
      </nav>
      <section id="you-pane" class="you-pane" data-slot="pane" role="tabpanel"
               aria-labelledby="you-tab-${activeTabId}"></section>
    </div>`;
}

function setTabState(tabsEl, activeId) {
  tabsEl.querySelectorAll('[data-tab]').forEach((btn) => {
    const isActive = btn.dataset.tab === activeId;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
    btn.setAttribute('tabindex', isActive ? '0' : '-1');
  });
}

function activateTab(tabsEl, paneHost, tabId, { focus = false, track = true, params = {} } = {}) {
  const btn = tabsEl.querySelector(`[data-tab="${tabId}"]`);
  if (!btn) return;

  setTabState(tabsEl, tabId);
  tabsEl.closest('.you-shell')?.setAttribute('data-active-tab', tabId);
  if (focus) {
    btn.focus({ preventScroll: true });
    btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  if (track) trackEvent('you_tab_switch', { tab: tabId });
  // Update hash without firing a full route render.
  const nextParams = new URLSearchParams({ tab: tabId });
  if (params.section) nextParams.set('section', params.section);
  const newHash = `#you?${nextParams.toString()}`;
  if (location.hash !== newHash) history.replaceState(null, '', newHash);
  mountTab(paneHost, tabId, params);
}

async function mountTab(paneHost, tabId, params = {}) {
  const tab = ROUTES.find((tb) => tb.id === tabId) || TABS[0];
  const seq = ++_tabSeq;

  // Tear down any prior tab to avoid leaks, including same-tab remounts
  // caused by manual hash/query changes.
  if (_activeMod && typeof _activeMod.unmount === 'function') {
    try { _activeMod.unmount(); } catch {}
  }

  _activeTab = tab.id;
  _activeMod = null;
  paneHost.setAttribute('aria-labelledby', `you-tab-${tab.id === 'leagues' ? 'progress' : tab.id}`);
  paneHost.innerHTML = `
    <div class="you-tab-loading glass" role="status" aria-live="polite">
      <i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i>
      <span>${t('common.loading') || 'Loading...'}</span>
    </div>`;

  try {
    const mod = await tab.loader();
    if (seq !== _tabSeq) return;
    _activeMod = mod;
    paneHost.innerHTML = '';
    if (typeof _activeMod.mount === 'function') {
      await _activeMod.mount(paneHost, params);
    }
  } catch (e) {
    if (seq !== _tabSeq) return;
    console.error('[you] tab mount failed', tab.id, e);
    _activeMod = null;
    paneHost.innerHTML = '';
    paneHost.appendChild(createErrorState({
      title: t('you.tabLoadFailed') || 'Could not load this section',
      message: t('common.errorBody') || 'Something went wrong. Please try again.',
      onRetry: () => mountTab(paneHost, tab.id, params),
      variant: 'centered',
    }));
  }
}

export async function mount(root, params = {}) {
  const requested = (params?.tab || '').toLowerCase();
  const activeId = ROUTES.find((tb) => tb.id === requested)?.id || 'progress';

  root.innerHTML = shellHTML(activeId);

  const tabsEl = root.querySelector('.you-tabs');
  const paneHost = root.querySelector('[data-slot="pane"]');

  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn || btn.classList.contains('is-active')) return;
    activateTab(tabsEl, paneHost, btn.dataset.tab);
  });

  tabsEl.addEventListener('keydown', (e) => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key)) return;

    const buttons = [...tabsEl.querySelectorAll('[data-tab]')];
    const currentIndex = Math.max(0, buttons.indexOf(document.activeElement));
    const nextIndex = rovingIndexForKey({
      key: e.key,
      currentIndex,
      itemCount: buttons.length,
      rtl: isRtl(tabsEl),
    });
    if (nextIndex == null) return;

    e.preventDefault();
    activateTab(tabsEl, paneHost, buttons[nextIndex].dataset.tab, { focus: true });
  });

  await mountTab(paneHost, activeId, params);
  pageEnter(root).catch(() => {});
}

export function unmount() {
  _tabSeq++;
  if (_activeMod && typeof _activeMod.unmount === 'function') {
    try { _activeMod.unmount(); } catch {}
  }
  _activeMod = null;
  _activeTab = null;
}
