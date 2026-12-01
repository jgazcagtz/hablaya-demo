// Bundle the same npm Firebase SDK the SPA uses (package.json: firebase 12.16.0)
// instead of a pinned gstatic CDN copy. scripts/build.mjs bundles this entry.
import { initializeApp, getApps } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';

const LANGS = ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
const LEVELS = ['', 'A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const FILTERS = ['all', 'onboarding', 'inactive', 'active', 'supporter', 'disabled', 'errors'];
const SORT_OPTIONS = ['attention', 'xp', 'activity', 'signup', 'name'];
const ATTENTION_BUCKET_ROWS = [
  ['needs-profile', 'Needs profile', 'fa-user-pen'],
  ['needs-language', 'Needs language', 'fa-language'],
  ['needs-level', 'Needs level', 'fa-layer-group'],
  ['needs-plan', 'Needs plan', 'fa-list-check'],
  ['ready-inactive', 'Ready inactive', 'fa-pause-circle'],
  ['active', 'Active', 'fa-signal'],
  ['disabled', 'Disabled', 'fa-ban'],
  ['errors', 'Errors', 'fa-triangle-exclamation'],
];
const DETAIL_TABS = [
  ['overview', 'Overview', 'fa-id-card'],
  ['learning', 'Learning', 'fa-graduation-cap'],
  ['activity', 'Activity', 'fa-clock-rotate-left'],
  ['controls', 'Controls', 'fa-sliders'],
  ['signals', 'Signals', 'fa-database'],
];
const DIRECTION_OPTIONS = ['asc', 'desc'];
const DETAIL_PANEL_PREFIX = 'admin-detail-panel';
const DETAIL_TAB_IDS = DETAIL_TABS.map(([id]) => id);
const INLINE_DETAIL_QUERY = '(max-width: 1180px)';

const state = {
  auth: null,
  user: null,
  users: [],
  detail: null,
  overview: null,
  overviewLoading: false,
  courseReview: null,
  courseReviewLoading: false,
  filter: 'all',
  sort: 'attention',
  direction: 'desc',
  q: '',
  nextPageToken: null,
  loading: false,
  actionBusy: false,
  dashboardOpening: false,
  dashboardUid: null,
  detailTab: 'overview',
};

const root = document.getElementById('admin-root');
const toastRoot = document.getElementById('toast-root');

function qs(sel, host = document) {
  return host.querySelector(sel);
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function initials(name, email) {
  const s = (name || email || '?').trim();
  return (s[0] || '?').toUpperCase();
}

function number(n, digits = 0) {
  const v = Number(n || 0);
  return new Intl.NumberFormat('en', { maximumFractionDigits: digits }).format(v);
}

function countLabel(value) {
  if (value == null || value === '') return '-';
  const n = Number(value);
  if (Number.isFinite(n)) return number(n);
  if (value?.error) return 'Error';
  return '-';
}

function percent(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function fmtDate(value) {
  if (!value) return 'Never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Never';
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

function relTime(value) {
  if (!value) return 'Never';
  const t = new Date(value).getTime();
  if (!Number.isFinite(t)) return 'Never';
  const diff = t - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (abs < 60_000) return 'Just now';
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour');
  return rtf.format(Math.round(diff / 86_400_000), 'day');
}

function normalizeFilter(value) {
  const filter = String(value || '').trim().toLowerCase();
  return FILTERS.includes(filter) ? filter : 'all';
}

function normalizeSort(value) {
  const sort = String(value || '').trim().toLowerCase();
  return SORT_OPTIONS.includes(sort) ? sort : 'attention';
}

function normalizeDirection(value) {
  const direction = String(value || '').trim().toLowerCase();
  return DIRECTION_OPTIONS.includes(direction) ? direction : 'desc';
}

function toAbsoluteSearchParams() {
  const params = new URLSearchParams(location.search);
  if (state.q) params.set('q', state.q);
  else params.delete('q');
  if (state.filter !== 'all') params.set('filter', state.filter);
  else params.delete('filter');
  if (state.sort) params.set('sort', state.sort);
  else params.delete('sort');
  if (state.direction) params.set('direction', state.direction);
  else params.delete('direction');
  return params;
}

function detailPanelId(tabId) {
  return `${DETAIL_PANEL_PREFIX}-${tabId}`;
}

function detailTabId(tabId = '') {
  const normalized = String(tabId || '').trim().toLowerCase();
  return DETAIL_TAB_IDS.includes(normalized) ? normalized : 'overview';
}

function setUrlState({ replace = true } = {}) {
  try {
    const params = toAbsoluteSearchParams().toString();
    const query = params ? `?${params}` : '';
    const target = `${location.pathname}${query}${location.hash || ''}`;
    if (replace) history.replaceState(null, '', target);
    else history.pushState(null, '', target);
  } catch {
    // Best effort URL sync.
  }
}

function parseStateFromUrl() {
  const params = new URLSearchParams(location.search);
  state.q = String(params.get('q') || '').trim();
  state.filter = normalizeFilter(params.get('filter'));
  state.sort = normalizeSort(params.get('sort'));
  state.direction = normalizeDirection(params.get('direction'));
}

function applyControlsFromState() {
  const search = qs('[data-slot="search"]');
  const sortSelect = qs('[data-slot="sort-select"]');
  const directionSelect = qs('[data-slot="direction-select"]');
  if (search) search.value = state.q;
  if (sortSelect) sortSelect.value = state.sort;
  if (directionSelect) directionSelect.value = state.direction;
  const filterButtons = [...document.querySelectorAll('[data-filter]')];
  for (const button of filterButtons) {
    const active = button.dataset.filter === state.filter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function syncUrlState({ replace = true } = {}) {
  try {
    setUrlState({ replace });
  } catch {
    // Best effort URL sync.
  }
}

function resetSearchAndFilters() {
  state.q = '';
  state.filter = 'all';
  state.nextPageToken = null;
  applyControlsFromState();
  renderFilterCounts();
  syncUrlState();
}

function applyDetailTabState() {
  const tabButtons = root ? root.querySelectorAll('.detail-tab') : [];
  const panels = root ? root.querySelectorAll('[data-tab-panel]') : [];
  if (!tabButtons.length) return;
  tabButtons.forEach((button) => {
    const active = button.dataset.detailTab === state.detailTab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    button.setAttribute('tabindex', active ? '0' : '-1');
  });
  panels.forEach((panel) => {
    const active = panel.dataset.tabPanel === state.detailTab;
    if (active) {
      panel.hidden = false;
      panel.setAttribute('aria-hidden', 'false');
      panel.setAttribute('tabindex', '0');
    } else {
      panel.hidden = true;
      panel.setAttribute('aria-hidden', 'true');
      panel.removeAttribute('tabindex');
    }
  });
}

function nextDetailTab(current, direction) {
  const index = DETAIL_TAB_IDS.indexOf(current || 'overview');
  if (index < 0) return 'overview';
  if (direction === 'next') return DETAIL_TAB_IDS[(index + 1) % DETAIL_TAB_IDS.length];
  return DETAIL_TAB_IDS[(index - 1 + DETAIL_TAB_IDS.length) % DETAIL_TAB_IDS.length];
}

function detailActionBlockedReason(action) {
  if (!state.detail?.uid) return 'Action blocked: no learner selected.';
  if (action === 'setAuthDisabled') {
    if (!state.detail.auth || state.detail.auth.error) return 'Action blocked: auth read unavailable for selected learner.';
  }
  if (action === 'deleteUser' && !state.detail.uid) return 'Action blocked: no learner selected.';
  if (action === 'deleteUser' && state.detail.auth?.error) return 'Action blocked: account auth record could not be read.';
  if (action === 'clear' || action === 'refresh' || action === 'load-more' || action === 'copy-admin-context') return '';
  return '';
}

function renderActionBlockMessage(action = null) {
  const blocked = action ? detailActionBlockedReason(action) : detailActionBlockedReason('setAuthDisabled');
  if (!blocked) return '';
  return `
    <div class="admin-action-block" role="status" data-action-block="${action || 'generic'}">
      <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
      <span>${esc(blocked)}</span>
    </div>
  `;
}

function renderAdminChangeRows(changes = []) {
  if (!Array.isArray(changes) || !changes.length) {
    return '<p class="muted">No admin changes in the last few actions.</p>';
  }
  return `
    <ul class="recent-list">
      ${changes.map((item) => {
    const adminLabel = item.adminEmail || item.adminUid || 'unknown admin';
    const summary = item.summary ? JSON.stringify(item.summary) : '-';
    return `
      <li>
        <strong>${esc(item.action || 'action')}</strong>
        <span class="muted">${esc(adminLabel)} - ${esc(fmtDate(item.createdAt))}</span>
        <span class="mono">${esc(summary)}</span>
      </li>`;
  }).join('')}
    </ul>
  `;
}

function renderReadErrors(errors = []) {
  if (!Array.isArray(errors) || !errors.length) {
    return '<p class="muted">No read warnings for this learner.</p>';
  }
  return `
    <ul class="recent-list">
      ${errors.map((error) => `
        <li>
          <strong>${esc(error.path || 'Unknown path')}</strong>
          <span class="muted">${esc(error.code || error.message || 'Read failed')}</span>
        </li>
      `).join('')}
    </ul>
  `;
}

function tabPanelAttrs(id) {
  const active = state.detailTab === id;
  return [
    `class="detail-block detail-tab-panel"`,
    `data-tab-panel="${esc(id)}"`,
    `id="${esc(detailPanelId(id))}"`,
    'role="tabpanel"',
    `aria-labelledby="${esc(`${detailPanelId(id)}-tab`)}"`,
    `aria-hidden="${active ? 'false' : 'true'}"`,
    active ? 'tabindex="0"' : 'hidden',
  ].join(' ');
}

function adminContextPayload() {
  return {
    page: location.href,
    adminEmail: state.user?.email || null,
    filter: state.filter,
    search: state.q || null,
    sort: state.sort,
    direction: state.direction,
    usersLoaded: state.users.length,
    nextPageToken: state.nextPageToken || null,
    selectedUid: state.detail?.uid || null,
    selectedEmail: state.detail?.profile?.email || state.detail?.auth?.email || null,
    overviewGeneratedAt: state.overview?.generatedAt || null,
    authUsersReturned: state.overview?.auth?.returnedUsers ?? null,
    persistFailures: state.overview?.ops?.persistFailures ?? null,
    pendingPersists: state.overview?.ops?.pendingPersists ?? null,
  };
}

async function copyAdminContext() {
  const text = JSON.stringify(adminContextPayload(), null, 2);
  try {
    await navigator.clipboard.writeText(text);
    toast('Admin context copied', 'success');
  } catch {
    console.info('[admin] context', text);
    toast('Context printed to console', 'info');
  }
}

function toast(message, kind = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function showLoginError(message) {
  const error = qs('[data-slot="login-error"]');
  if (!error) return;
  error.textContent = message;
  error.hidden = false;
}

function clearLoginError() {
  const error = qs('[data-slot="login-error"]');
  if (!error) return;
  error.textContent = '';
  error.hidden = true;
}

function resolveThemePreference() {
  if (window.HablaTheme) return window.HablaTheme.readPreference();
  const stored = localStorage.getItem('habla.themePreference')
    || localStorage.getItem('habla.theme')
    || localStorage.getItem('theme')
    || localStorage.getItem('admin.theme');
  return stored === 'system' || stored === 'dark' || stored === 'light' ? stored : 'system';
}

function applyTheme(preference = resolveThemePreference()) {
  const state = window.HablaTheme
    ? window.HablaTheme.apply(preference, { persistPreference: false, emit: false })
    : {
        preference,
        resolvedTheme: preference === 'system'
          ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
          : preference,
      };
  document.documentElement.dataset.themePreference = state.preference;
  document.documentElement.dataset.theme = state.resolvedTheme;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', state.resolvedTheme === 'dark' ? '#0f172a' : '#f8fafc');
  const iconClass = state.resolvedTheme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
  const label = 'Change theme preference';
  document.querySelectorAll('[data-action="theme"]').forEach((button) => {
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.setAttribute('data-theme-preference', state.preference);
    button.querySelectorAll('i').forEach((icon) => { icon.className = iconClass; });
  });
}

window.addEventListener('habla:theme-change', (event) => {
  applyTheme(event.detail?.preference || resolveThemePreference());
});

function syncDeleteButtonState() {
  const form = qs('form[data-form="delete"]', root);
  if (!form) return;
  const input = form.elements.confirm;
  const button = qs('[data-danger-delete]', form);
  if (!input || !button) return;
  const ok = input.value.trim() === input.dataset.deleteConfirm && !detailActionBlockedReason('deleteUser');
  button.disabled = state.actionBusy || !ok;
  button.setAttribute('aria-disabled', String(button.disabled));
}

function setActionBusy(trigger, busy) {
  state.actionBusy = busy;
  if (root) root.setAttribute('aria-busy', String(busy));

  root.querySelectorAll('button[data-action], form[data-form] button[type="submit"]').forEach((button) => {
    if (busy) {
      button.dataset.wasDisabled = String(button.disabled);
      button.disabled = true;
    } else {
      button.disabled = button.dataset.wasDisabled === 'true';
      delete button.dataset.wasDisabled;
    }
  });

  if (trigger) {
    if (busy) trigger.setAttribute('aria-busy', 'true');
    else trigger.removeAttribute('aria-busy');
  }
  if (!busy) syncDeleteButtonState();
}

async function withActionBusy(trigger, task) {
  if (state.actionBusy) return undefined;
  setActionBusy(trigger, true);
  try {
    return await task();
  } finally {
    setActionBusy(trigger, false);
  }
}

async function initFirebase() {
  const res = await fetch('/api/config', { cache: 'no-store' });
  if (!res.ok) throw new Error('config_failed');
  const cfg = await res.json();
  if (!getApps().length) initializeApp(cfg.firebase);
  state.auth = getAuth();
}

function screenState() {
  const auth = qs('[data-screen="auth"]');
  const dashboard = qs('[data-screen="dashboard"]');
  return {
    authHidden: auth ? String(auth.hidden) : 'missing',
    dashboardHidden: dashboard ? String(dashboard.hidden) : 'missing',
    hash: window.location.hash || '',
    filter: state.filter,
    sort: state.sort,
    direction: state.direction,
    q: state.q ? 'present' : '',
  };
}

function adminClientLog(event, meta = {}) {
  console.info(`[admin] ${event}`, meta);
  if (!state.user) return;
  const params = new URLSearchParams({ clientEvent: event });
  for (const [key, value] of Object.entries(meta)) {
    if (value == null) continue;
    params.set(key, String(value).slice(0, 80));
  }
  adminApi(`/api/admin/users?${params.toString()}`).catch(() => {});
}

function showScreen(name) {
  const auth = qs('[data-screen="auth"]');
  const dashboard = qs('[data-screen="dashboard"]');
  document.body.dataset.adminScreen = name;
  if (auth) {
    auth.hidden = name !== 'auth';
    auth.setAttribute('aria-hidden', String(name !== 'auth'));
  }
  if (dashboard) {
    dashboard.hidden = name !== 'dashboard';
    dashboard.setAttribute('aria-hidden', String(name !== 'dashboard'));
  }
  if (name === 'dashboard') {
    history.replaceState(null, '', `${location.pathname}${location.search}#dashboard`);
    dashboard?.scrollIntoView({ block: 'start' });
  }
}

async function token(forceRefresh = false) {
  if (!state.user) throw new Error('not_signed_in');
  return state.user.getIdToken(forceRefresh);
}

async function adminApi(path, opts = {}) {
  const { forceRefreshToken = false, ...fetchOpts } = opts;
  const idToken = await token(forceRefreshToken);
  const headers = {
    Authorization: `Bearer ${idToken}`,
    ...(fetchOpts.headers || {}),
  };
  const init = { ...fetchOpts, headers };
  if (init.body && typeof init.body === 'object') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(init.body);
  }
  const res = await fetch(path, init);
  const text = await res.text().catch(() => '');
  let body = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      const err = new Error('invalid_admin_response');
      err.status = res.status;
      err.body = {
        error: 'invalid_admin_response',
        details: ['Admin API did not return JSON. Refresh and try again.'],
      };
      throw err;
    }
  }
  if (!res.ok) {
    const err = new Error(body.error || `http_${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

function renderCourseReview() {
  const status = qs('[data-slot="course-review-status"]');
  const table = qs('[data-slot="course-review-table"]');
  if (!status || !table) return;
  const report = state.courseReview;
  if (!report) {
    status.textContent = state.courseReviewLoading
      ? 'Checking all 112 language-level packs…'
      : 'Content review data is unavailable.';
    table.hidden = true;
    table.innerHTML = '';
    return;
  }
  const structuralOk = report.structural?.ok === true;
  const releaseReady = report.release?.ready === true;
  const packReviews = report.reviews?.packs || {};
  const chapterReviews = report.reviews?.chapters || {};
  status.innerHTML = `
    <strong>${structuralOk ? 'Structural gate passed' : 'Structural gate failed'}</strong>
    · ${releaseReady ? 'Production catalog is ready' : 'Production release remains locked'}
    · ${number(packReviews.published)}/112 packs and ${number(chapterReviews.published)}/672 chapters published
    ${report.release?.issueCount ? `· ${number(report.release.issueCount)} release issue${report.release.issueCount === 1 ? '' : 's'}` : ''}
  `;
  const rows = Array.isArray(report.packs) ? report.packs : [];
  table.hidden = false;
  table.innerHTML = `
    <table class="students-table course-review-table">
      <thead>
        <tr>
          <th>Language</th>
          <th>Level</th>
          <th>Pack status</th>
          <th>Linguist reviewed</th>
          <th>Published</th>
          <th>Release</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((row) => `
          <tr>
            <td><strong>${esc(String(row.language || '').toUpperCase())}</strong></td>
            <td>${esc(row.level)}</td>
            <td><span class="status-pill">${esc(String(row.status || 'draft').replaceAll('_', ' '))}</span></td>
            <td>${number(row.linguistReviewedChapters)}/${number(row.chapters)}</td>
            <td>${number(row.publishedChapters)}/${number(row.chapters)}</td>
            <td>${row.ready ? 'Ready' : 'Blocked'}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

async function loadCourseReview({ forceRefreshToken = false } = {}) {
  if (state.courseReviewLoading) return;
  state.courseReviewLoading = true;
  renderCourseReview();
  try {
    state.courseReview = await adminApi('/api/admin/course-content', { forceRefreshToken });
  } catch (err) {
    console.error('[admin] course_review_load_failed', err);
    toast(adminErrorMessage(err, 'Could not load course review matrix'), 'error');
  } finally {
    state.courseReviewLoading = false;
    renderCourseReview();
  }
}

function adminErrorMessage(err, fallback = 'Admin request failed') {
  const code = err?.body?.error || err?.message || '';
  const reason = err?.body?.reason || '';
  if (err?.status === 503 && code === 'auth_misconfigured') {
    if (reason === 'firebase_admin_credentials_rejected') {
      return 'Firebase Admin credentials are rejected. Rotate the FIREBASE_ADMIN_* values in Vercel from one Firebase service-account JSON key, then redeploy.';
    }
    return 'Firebase Admin is not configured on the server. Check FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, and FIREBASE_ADMIN_PRIVATE_KEY in Vercel, then redeploy.';
  }
  if (err?.status === 401) return 'Your admin session expired. Sign out and sign in again.';
  if (err?.status === 403) {
    if (reason === 'admin_claim_required') {
      return 'Admin email is allowlisted, but this session is missing the required admin claim. Run the admin provisioning script or disable HABLAYA_ADMIN_REQUIRE_CLAIM, then sign in again.';
    }
    if (reason === 'email_not_allowlisted') {
      return 'Admin access denied. Add this email to HABLAYA_ADMIN_EMAILS in Vercel, redeploy, then sign in again.';
    }
    return 'Admin access denied. Confirm this email is listed in HABLAYA_ADMIN_EMAILS.';
  }
  if (code === 'invalid_admin_response') {
    return err?.body?.details?.join(', ') || 'Admin API returned an unexpected response. Refresh and try again.';
  }
  return err?.body?.details?.join(', ') || err?.message || fallback;
}

function isAccessError(err) {
  return err?.status === 401 || err?.status === 403;
}

function statusClass(user) {
  if (user.disabled) return 'status-disabled';
  if (user.signup?.label === 'Active') return 'status-active';
  return 'status-warning';
}

const HEALTH_META = {
  needs_profile: ['Needs profile', 'fa-id-card', 'status-warning'],
  needs_language: ['Needs language', 'fa-language', 'status-warning'],
  needs_level: ['Needs level', 'fa-layer-group', 'status-warning'],
  needs_plan: ['Needs plan', 'fa-map', 'status-warning'],
  ready_inactive: ['Ready inactive', 'fa-pause-circle', 'status-warning'],
  active: ['Active', 'fa-circle-check', 'status-active'],
  disabled: ['Disabled', 'fa-ban', 'status-disabled'],
  supporter: ['Supporter', 'fa-mug-hot', 'status-supporter'],
  data_warning: ['Data warning', 'fa-triangle-exclamation', 'status-disabled'],
};

function healthItems(user = {}) {
  const items = Array.isArray(user.health) ? user.health : [];
  if (items.length) return items;
  if (user.disabled) return ['disabled'];
  if (user.signup?.label === 'Active') return ['active'];
  if (user.signup?.label === 'Ready, inactive') return ['ready_inactive'];
  return ['needs_plan'];
}

function healthChips(user = {}, limit = 3) {
  const items = healthItems(user).slice(0, limit);
  return items.map((key) => {
    const [label, icon, cls] = HEALTH_META[key] || [key, 'fa-circle-info', 'status-warning'];
    return `<span class="status-pill health-chip ${cls}" title="${esc(label)}"><i class="fa-solid ${icon}" aria-hidden="true"></i>${esc(label)}</span>`;
  }).join('');
}

function isNeedsSetup(user) {
  return healthItems(user).some((item) => ['needs_profile', 'needs_language', 'needs_level', 'needs_plan'].includes(item));
}

function overviewStudentTotalsFallback() {
  const users = state.users;
  const totals = users.reduce((bucket, user) => {
    const buckets = user.attentionBucket || 'warnings';
    bucket.attentionBuckets[buckets] = (bucket.attentionBuckets[buckets] || 0) + 1;
    return bucket;
  }, {
    total: users.length,
    active: users.filter((u) => u.signup?.label === 'Active').length,
    onboarding: users.filter(isNeedsSetup).length,
    readyInactive: users.filter((u) => u.signup?.label === 'Ready, inactive').length,
    disabled: users.filter((u) => u.disabled).length,
    supporters: users.filter((u) => u.supporter?.active).length,
    dataWarnings: users.filter((u) => u.health?.includes('data_warning')).length,
    totalXp: users.reduce((sum, u) => sum + (u.progress?.xp || 0), 0),
    attentionBuckets: {},
  });
  return totals;
}

function ensureOverviewTotals() {
  return state.overview?.students || overviewStudentTotalsFallback();
}

function supporterLabel(supporter) {
  return supporter?.active ? 'Supporter' : 'Free';
}

function passesFilter(user) {
  if (state.filter === 'all') return true;
  if (state.filter === 'disabled') return user.disabled;
  if (state.filter === 'active') return !user.disabled && healthItems(user).includes('active');
  if (state.filter === 'onboarding') return !user.disabled && isNeedsSetup(user);
  if (state.filter === 'inactive') return !user.disabled && healthItems(user).includes('ready_inactive');
  if (state.filter === 'supporter') return healthItems(user).includes('supporter');
  if (state.filter === 'errors') return healthItems(user).includes('data_warning');
  return true;
}

function filteredUsers() {
  return state.users.filter(passesFilter);
}

function renderFilterCounts() {
  const totals = ensureOverviewTotals();
  const counts = {
    all: totals.total || 0,
    onboarding: totals.attentionBuckets ? [
      'needs-profile',
      'needs-language',
      'needs-level',
      'needs-plan',
    ].reduce((sum, key) => sum + Number(totals.attentionBuckets[key] || 0), 0) : 0,
    inactive: totals.attentionBuckets?.['ready-inactive'] || 0,
    active: totals.attentionBuckets?.active || 0,
    supporter: totals.supporters || 0,
    disabled: totals.attentionBuckets?.disabled || 0,
    errors: totals.attentionBuckets?.errors || 0,
  };
  for (const [filter, count] of Object.entries(counts)) {
    const target = qs(`[data-filter-count="${filter}"]`);
    if (target) target.textContent = number(count);
  }
}

function filterLabel(filter) {
  switch (filter) {
    case 'onboarding':
      return 'Needs setup';
    case 'inactive':
      return 'Ready inactive';
    case 'active':
      return 'Active';
    case 'supporter':
      return 'Supporters';
    case 'disabled':
      return 'Disabled';
    case 'errors':
      return 'Errors';
    default:
      return 'Students';
  }
}

function noResultState() {
  const label = filterLabel(state.filter);
  const query = state.q ? `Search "${state.q}"` : `Filter ${label}`;
  const filterHint = state.q && state.filter !== 'all' ? ` and ${label}` : '';
  return {
    text: `No learners matched ${query}${filterHint}.`,
    cta: state.q || state.filter !== 'all',
  };
}

function renderNoResults() {
  const noResultsSlot = qs('[data-slot="no-results"]');
  if (!noResultsSlot) return;
  const users = filteredUsers();
  if (users.length) {
    noResultsSlot.hidden = true;
    noResultsSlot.innerHTML = '';
    return;
  }
  const noResultInfo = noResultState();
  noResultsSlot.hidden = false;
  noResultsSlot.innerHTML = `
    <div class="admin-empty-state-card">
      <h3>No matching learners</h3>
      <p>${esc(noResultInfo.text)}<br>Try clearing your search and filter for a full list.</p>
      ${noResultInfo.cta ? '<button type="button" class="secondary-btn" data-action="clear-results"><i class="fa-solid fa-eraser" aria-hidden="true"></i><span>Clear filters</span></button>' : ''}
    </div>
  `;
}

function renderMetrics() {
  const users = filteredUsers();
  const totals = state.overview?.students || {};
  const active = users.filter((u) => healthItems(u).includes('active')).length;
  const onboarding = users.filter(isNeedsSetup).length;
  const inactive = users.filter((u) => healthItems(u).includes('ready_inactive')).length;
  const warnings = users.filter((u) => healthItems(u).includes('data_warning')).length;
  const xp = users.reduce((sum, u) => sum + (u.progress?.xp || 0), 0);
  const avg = users.length
    ? Math.round(users.reduce((sum, u) => sum + percent(u.signup?.percent), 0) / users.length)
    : 0;
  const ops = state.overview?.ops || {};
  const persistFailures = Number.isFinite(Number(ops.persistFailures)) ? Number(ops.persistFailures) : 0;
  const pendingPersists = Number.isFinite(Number(ops.pendingPersists)) ? Number(ops.pendingPersists) : 0;
  const invalidAttempts = Number.isFinite(Number(ops.invalidActivityAttempts)) ? Number(ops.invalidActivityAttempts) : 0;
  const privacyJobs = (Number(ops.exportJobs) || 0) + (Number(ops.deletionJobs) || 0);
  const stripeFailures = Number.isFinite(Number(ops.stripeCheckoutFailures)) ? Number(ops.stripeCheckoutFailures) : 0;
  const source = totals?.total ? totals : {};
  qs('[data-slot="metrics"]').innerHTML = [
    ['Students', number(source.total || users.length), 'Loaded learner accounts', 'fa-users'],
    ['Active', number(source.active ?? active), 'Completed setup and learning', 'fa-signal'],
    ['Needs setup', number(source.onboarding ?? onboarding), 'Profile, level, language, or plan gaps', 'fa-route'],
    ['Ready inactive', number(source.readyInactive ?? inactive), 'Ready but not practicing yet', 'fa-pause-circle'],
    ['Persistence failures', number(persistFailures), `${state.overview?.ops ? 'App-level persist failures' : 'Loading from backend'}`, 'fa-triangle-exclamation'],
    ['Pending persists', number(pendingPersists), `${state.overview?.ops ? 'Persist queue depth' : 'Loading from backend'}`, 'fa-spinner'],
    ['Invalid attempts', number(invalidAttempts), 'Rejected or replayed learner activity attempts', 'fa-shield-halved'],
    ['Privacy jobs', number(privacyJobs), 'Export and deletion lifecycle jobs', 'fa-user-shield'],
    ['Checkout failures', number(stripeFailures), 'Retryable Stripe session failures', 'fa-credit-card'],
    ['Total XP', number(source.totalXp ?? xp), 'Current loaded cohort', 'fa-bolt'],
    ['Warnings', number(warnings), `${source.totalXp != null ? 'Users with data warnings' : 'Data warning signals'}`, 'fa-circle-exclamation'],
  ].map(([label, value, helper, icon]) => `
    <article class="metric">
      <span><i class="fa-solid ${icon}" aria-hidden="true"></i> ${esc(label)}</span>
      <strong>${esc(value)}</strong>
      <small>${esc(helper)}</small>
    </article>
  `).join('');
}

function renderStudentCards(users) {
  const slot = qs('[data-slot="student-cards"]');
  if (!slot) return;
  const detailPanel = qs('[data-slot="detail"]');
  if (detailPanel && slot.contains(detailPanel)) {
    detailPanel.remove();
  }
  if (!users.length) {
    slot.innerHTML = '';
    placeDetailPanel();
    return;
  }
  slot.innerHTML = users.map((u) => {
    const active = state.detail?.uid === u.uid ? 'active' : '';
    const pct = percent(u.signup?.percent);
    const track = u.activeTrack?.targetLanguage || u.profile?.targetLanguage || '-';
    return `
      <button type="button" class="student-card ${active}" data-uid="${esc(u.uid)}">
        <span class="student-card-top">
          <span class="student-avatar">${esc(initials(u.displayName, u.email))}</span>
          <span>
            <strong>${esc(u.displayName || 'Unnamed student')}</strong>
            <small>${esc(u.email || u.uid)}</small>
          </span>
        </span>
        <span class="health-row">${healthChips(u, 2)}</span>
        <span class="student-card-grid">
          <span><b>${pct}%</b><small>Signup</small></span>
          <span><b>${number(u.progress?.xp)}</b><small>XP</small></span>
          <span><b>${esc(track)}</b><small>Track</small></span>
        </span>
        <span class="activity-time">${esc(relTime(u.lastActivityAt))}</span>
      </button>
    `;
  }).join('');
  placeDetailPanel();
}

function renderStudents() {
  const tbody = qs('[data-slot="students"]');
  const users = filteredUsers();
  if (!users.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="muted">No matching students</td></tr>`;
    renderStudentCards([]);
    renderMetrics();
    renderNoResults();
    return;
  }
  renderStudentCards(users);
  tbody.innerHTML = users.map((u) => {
    const active = state.detail?.uid === u.uid ? 'active' : '';
    const pct = percent(u.signup?.percent);
    return `
      <tr class="${active}" data-uid="${esc(u.uid)}">
        <td>
          <div class="student-main">
            <span class="student-avatar">${esc(initials(u.displayName, u.email))}</span>
            <div>
              <strong>${esc(u.displayName || 'Unnamed student')}</strong>
              <span>${esc(u.email || u.uid)}</span>
              ${u.supporter?.active ? '<span class="supporter-mini"><i class="fa-solid fa-mug-hot" aria-hidden="true"></i> Supporter</span>' : ''}
            </div>
          </div>
        </td>
        <td>
          <div class="health-row">${healthChips(u, 3)}</div>
        </td>
        <td>
          <div class="progress-cell">
            <div class="progress-track" aria-label="Signup ${pct}%"><span style="--pct:${pct}%"></span></div>
            <span class="muted">${pct}% - ${u.signup?.completed || 0}/${u.signup?.total || 6}</span>
          </div>
        </td>
        <td>
          <strong>${esc(u.activeTrack?.nativeLanguage || u.profile?.nativeLanguage || '-')} -> ${esc(u.activeTrack?.targetLanguage || u.profile?.targetLanguage || '-')}</strong>
          <span class="muted">${esc(u.activeTrack?.cefrLevel || u.profile?.cefrLevel || u.plan?.level || 'No level')} | ${u.plan?.exists ? 'Plan ready' : 'No plan'}</span>
        </td>
        <td>
          <strong>${number(u.progress?.xp)} XP</strong>
          <span class="muted">${number(u.progress?.streak)} day streak</span>
        </td>
        <td>
          <strong>${esc(relTime(u.lastActivityAt))}</strong>
          <span class="activity-time">${esc(fmtDate(u.lastActivityAt))}</span>
        </td>
      </tr>
    `;
  }).join('');
  renderNoResults();
  renderMetrics();
}

function renderDetailEmpty() {
  const panel = qs('[data-slot="detail"]');
  panel.dataset.empty = 'true';
  panel.innerHTML = `
    <div class="detail-empty">
      <div>
        <i class="fa-solid fa-user-graduate" aria-hidden="true"></i>
        <p>Select a student</p>
      </div>
    </div>
  `;
  placeDetailPanel();
}

function optionList(items, current) {
  return items.map((it) => `<option value="${esc(it)}" ${it === current ? 'selected' : ''}>${esc(it || 'None')}</option>`).join('');
}

function kv(label, value) {
  return `<div class="kv"><span>${esc(label)}</span><strong>${esc(value ?? '-')}</strong></div>`;
}

function kvWide(label, value) {
  return `<div class="kv kv-wide"><span>${esc(label)}</span><strong>${esc(value ?? '-')}</strong></div>`;
}

function formatList(items) {
  return Array.isArray(items) && items.length ? items.join(', ') : '-';
}

function formatClaims(claims) {
  if (!claims || typeof claims !== 'object') return '-';
  const entries = Object.entries(claims)
    .filter(([key]) => !['iat', 'exp', 'auth_time', 'firebase', 'sub', 'aud', 'iss'].includes(key))
    .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
  return entries.length ? entries.join(', ') : '-';
}

function renderOpsOverview() {
  const panel = qs('[data-slot="ops-overview"]');
  if (!panel) return;
  const overview = state.overview;
  if (!overview) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }
  const collections = Array.isArray(overview.collections) ? overview.collections : [];
  const groups = Array.isArray(overview.collectionGroups) ? overview.collectionGroups : [];
  const surfaces = Array.isArray(overview.apiSurfaces) ? overview.apiSurfaces : [];
  const students = overview.students || {};
  const keyCounts = [
    ['Auth users loaded', overview.auth?.hasMoreUsers ? `${countLabel(overview.auth?.returnedUsers)}+` : countLabel(overview.auth?.returnedUsers), 'fa-user-shield'],
    ['Profiles', countLabel(collections.find((item) => item.id === 'users')?.count), 'fa-id-card'],
    ['Active', number(students.active || 0), 'fa-signal'],
    ['Inactive learners', number(students.readyInactive || 0), 'fa-pause-circle'],
    ['Conversations', countLabel(groups.find((item) => item.id === 'conversations')?.count), 'fa-comments'],
    ['Lessons', countLabel(groups.find((item) => item.id === 'lessonProgress')?.count), 'fa-book-open'],
    ['Vocab cards', countLabel(groups.find((item) => item.id === 'vocab')?.count), 'fa-layer-group'],
    ['Persist failures', countLabel(overview.ops?.persistFailures), 'fa-triangle-exclamation'],
    ['Pending persists', countLabel(overview.ops?.pendingPersists), 'fa-clock-rotate-left'],
  ];
  panel.hidden = false;
  panel.innerHTML = `
    <div class="section-heading">
      <div>
        <p class="eyebrow">Operations</p>
        <h2 id="ops-title">App Overview</h2>
      </div>
      <span class="muted">Synced ${esc(fmtDate(overview.generatedAt))}</span>
    </div>
    <div class="ops-body">
      <div class="ops-grid">
        ${keyCounts.map(([label, value, icon]) => `
          <article class="ops-stat">
            <i class="fa-solid ${icon}" aria-hidden="true"></i>
            <span>${esc(label)}</span>
            <strong>${esc(value)}</strong>
          </article>
        `).join('')}
      </div>
      <div class="ops-split">
        <section>
          <h3>Attention Buckets</h3>
          <div class="ops-grid ops-grid-compact">
            ${ATTENTION_BUCKET_ROWS.map(([bucket, label, icon]) => `
                <article class="ops-stat">
                  <i class="fa-solid ${icon}" aria-hidden="true"></i>
                  <span>${esc(label)}</span>
                  <strong>${number((students.attentionBuckets?.[bucket] || 0))}</strong>
                </article>
            `).join('')}
          </div>
        </section>
        <section>
          <h3>Data Stores</h3>
          <div class="compact-grid">
            ${[...collections, ...groups].map((item) => kv(item.label || item.id, countLabel(item.count))).join('')}
          </div>
        </section>
        <section>
          <h3>API Surfaces</h3>
          <ul class="api-surface-list">
            ${surfaces.map((surface) => `
              <li>
                <strong>${esc(surface.name)}</strong>
                <span>${esc(formatList(surface.endpoints))}</span>
              </li>
            `).join('')}
          </ul>
        </section>
      </div>
    </div>
  `;
}

function renderAdminDiagnostic(err = null) {
  const panel = qs('[data-slot="admin-diagnostic"]');
  if (!panel) return;
  const mismatch = state.overview
    && state.overview.auth
    && state.overview.auth.returnedUsers != null
    && !state.q
    && !state.nextPageToken
    && state.users.length !== state.overview.auth.returnedUsers;

  if (!err && !mismatch) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }

  const code = err?.body?.error || err?.message || 'admin_error';
  const reason = err?.body?.reason || '';
  const message = err ? adminErrorMessage(err, 'Admin dashboard needs attention') : '';
  const action = (name) => `
    <button type="button" class="text-btn" data-action="${name}">
      <i class="fa-solid fa-arrow-rotate-right" aria-hidden="true"></i>
      <span>${name === 'retry' ? 'Retry' : 'Re-auth'}</span>
    </button>`;
  const cards = [];

  if (err) {
    const severity = err.status === 503 || err.status === 401 || err.status === 403 ? 'danger' : 'warn';
    let title = 'Admin gate needs attention';
    let body = message;
    let codeText = [code, reason].filter(Boolean).join(' / ');
    if (code === 'auth_misconfigured' && err.status === 503) {
      title = 'Server init health-check failed';
      body = 'Firebase Admin could not start with the configured credentials.';
    } else if (err.status === 401) {
      title = 'Auth session issue';
      body = 'You may need to sign in again, or refresh this browser tab.';
    } else if (err.status === 403) {
      title = 'Admin entitlement blocked';
      body = message;
    }
    cards.push(`
      <article class="admin-diagnostic-card admin-diagnostic-${severity}" data-severity="${severity}">
        <h3><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${title}</h3>
        <p>${esc(body)}</p>
        <span class="mono">${esc(codeText)}</span>
        <p class="admin-diagnostic-actions">
          ${action('retry')}
          ${action('re-auth')}
          <button type="button" class="text-btn" data-action="copy-admin-context"><i class="fa-solid fa-clipboard" aria-hidden="true"></i><span>Copy context</span></button>
        </p>
      </article>
    `);
  }

  if (mismatch) {
    cards.push(`
      <article class="admin-diagnostic-card admin-diagnostic-warn" data-severity="warn">
        <h3><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Overview count mismatch</h3>
        <p>Loaded learner count (${state.users.length}) does not match backend user count (${state.overview.auth.returnedUsers}).
        This can happen if paging is in effect or when read windows are filtered.</p>
        <span class="mono">q=${state.q || '-'}, filter=${state.filter}, sort=${state.sort}, direction=${state.direction}</span>
      </article>
    `);
  }

  panel.hidden = false;
  panel.innerHTML = `
    <div class="admin-diagnostic-grid">
      ${cards.join('')}
    </div>
  `;
}

function renderCounts(counts = {}) {
  const labels = {
    conversations: 'Conversations',
    plan: 'Plan docs',
    progress: 'Progress docs',
    lessonProgress: 'Lesson records',
    vocab: 'Vocab cards',
    wordsLearned: 'Words learned',
    placementSessions: 'Placement sessions',
    placements: 'Placement results',
    badges: 'Badges',
    devices: 'Push devices',
    voice2Sessions: 'Voice sessions',
    dailyXp: 'Daily XP records',
    events: 'Activity events',
  };
  return Object.entries(labels)
    .map(([key, label]) => kv(label, countLabel(counts[key])))
    .join('');
}

function renderTrackList(tracks = []) {
  if (!Array.isArray(tracks) || !tracks.length) return '<p class="muted">No language tracks</p>';
  return `
    <ul class="track-list">
      ${tracks.map((track) => `
        <li>
          <div>
            <strong>${esc(track.nativeLanguage || '-')} -> ${esc(track.targetLanguage || '-')}</strong>
            <span class="muted">${esc(track.cefrLevel || 'No level')} | ${number(track.progress?.xp)} XP | ${number(track.recentConversationCount)} conversations</span>
          </div>
          <span class="status-pill ${track.plan?.exists ? 'status-active' : 'status-warning'}">${track.plan?.exists ? 'Plan' : 'No plan'}</span>
        </li>
      `).join('')}
    </ul>
  `;
}

function renderDailyXp(items = []) {
  if (!Array.isArray(items) || !items.length) return '<p class="muted">No daily XP records</p>';
  return `
    <ul class="recent-list">
      ${items.slice(0, 10).map((item) => {
        const d = item.data || {};
        return `<li><strong>${esc(item.id)}</strong><span class="muted">${number(d.xp || d.totalXp || 0)} XP</span></li>`;
      }).join('')}
    </ul>
  `;
}

function renderVocabList(items = []) {
  if (!Array.isArray(items) || !items.length) return '<p class="muted">No vocab records</p>';
  return `
    <ul class="recent-list">
      ${items.slice(0, 10).map((item) => {
        const d = item.data || {};
        return `<li><strong>${esc(d.lemma || d.term || d.word || item.id)}</strong><span class="muted">${esc(d.status || d.bucket || relTime(d.firstSeenAt || d.updatedAt))}</span></li>`;
      }).join('')}
    </ul>
  `;
}

function renderRecentList(items, kind) {
  if (!Array.isArray(items) || !items.length) return `<p class="muted">No records</p>`;
  return `
    <ul class="recent-list">
      ${items.slice(0, 8).map((item) => {
        const d = item.data || {};
        const title = kind === 'events'
          ? d.type
          : kind === 'conversations'
            ? (d.title || d.mode || item.id)
            : (d.badgeId || d.finalBand || d.status || item.id);
        const time = d.ts || d.updatedAt || d.createdAt || d.completedAt || d.awardedAt;
        return `<li><strong>${esc(title || item.id)}</strong><span class="muted">${esc(relTime(time))}</span></li>`;
      }).join('')}
    </ul>
  `;
}

function renderDetail() {
  const detail = state.detail;
  const panel = qs('[data-slot="detail"]');
  if (!detail) {
    renderDetailEmpty();
    return;
  }
  panel.dataset.empty = 'false';
  const profile = detail.profile || {};
  const progress = detail.progress || {};
  const auth = detail.auth || {};
  const plan = detail.plan || {};
  const supporter = detail.supporter || { active: false };
  const counts = detail.counts || {};
  const recent = detail.recent || {};
  const lessonStats = detail.lessonStats || {};
  const disabled = !!auth.disabled;
  const signupPercent = percent(detail.signup?.percent);
  const deleteConfirm = `DELETE ${detail.uid}`;
  const activeTrack = detail.activeTrack || {};
  const detailHealth = healthChips({
    disabled,
    signup: detail.signup,
    supporter,
    health: detail.health,
  }, 6);
  state.detailTab = detailTabId(state.detailTab);
  const tab = state.detailTab;
  const authActionBlock = renderActionBlockMessage('setAuthDisabled');
  const deleteActionBlock = renderActionBlockMessage('deleteUser');
  const actionBlock = authActionBlock || deleteActionBlock;
  const activeTrackLabel = `${activeTrack.nativeLanguage || profile.nativeLanguage || '-'} -> ${activeTrack.targetLanguage || profile.targetLanguage || '-'}`;
  panel.innerHTML = `
    <div class="detail-title">
      <span class="student-avatar">${esc(initials(profile.displayName || auth.displayName, profile.email || auth.email))}</span>
      <div>
        <h2>${esc(profile.displayName || auth.displayName || 'Unnamed student')}</h2>
        <p>${esc(profile.email || auth.email || detail.uid)}</p>
      </div>
      <div class="detail-title-actions">
        <button type="button" class="icon-btn" data-action="refresh-detail" title="Refresh learner" aria-label="Refresh selected learner">
          <i class="fa-solid fa-rotate" aria-hidden="true"></i>
        </button>
        <button type="button" class="icon-btn" data-action="copy-admin-context" title="Copy admin context" aria-label="Copy admin context">
          <i class="fa-solid fa-clipboard" aria-hidden="true"></i>
        </button>
      </div>
    </div>
    ${actionBlock}
    <div class="detail-hero">
      <div class="health-row">${detailHealth}</div>
      <div class="detail-hero-grid">
        ${kv('Signup', `${signupPercent}% ${detail.signup?.label || 'Unknown'}`)}
        ${kv('Active track', activeTrackLabel)}
        ${kv('Last activity', relTime(detail.lastActivityAt))}
        ${kv('Supporter', supporterLabel(supporter))}
      </div>
    </div>
    <div class="detail-tabs" role="tablist" aria-label="Student detail sections">
      ${DETAIL_TABS.map(([id, label, icon]) => `
        <button type="button" class="detail-tab ${tab === id ? 'active' : ''}" id="${esc(`${detailPanelId(id)}-tab`)}"
                data-detail-tab="${id}" role="tab" aria-selected="${tab === id}" aria-controls="${detailPanelId(id)}" tabindex="${tab === id ? '0' : '-1'}">
          <i class="fa-solid ${icon}" aria-hidden="true"></i><span>${esc(label)}</span>
        </button>
      `).join('')}
    </div>
    <div class="detail-stack">
      <section ${tabPanelAttrs('overview')}>
        <div class="detail-section">
          <h3>Signup</h3>
          <div class="progress-cell">
            <div class="progress-track" aria-label="Signup ${signupPercent}%"><span style="--pct:${signupPercent}%"></span></div>
            <strong>${esc(detail.signup?.label || 'Unknown')} - ${signupPercent}%</strong>
          </div>
          <div class="steps">
            ${(detail.signup.steps || []).map((s) => `
              <div class="step-row ${s.done ? 'done' : ''}">
                <i class="fa-solid ${s.done ? 'fa-circle-check' : 'fa-circle'}" aria-hidden="true"></i>
                <span>${esc(s.label)}</span>
              </div>
            `).join('')}
          </div>
        </div>
        <div class="detail-section">
          <h3>Profile</h3>
          <div class="kv-grid">
            ${kv('UID', detail.uid)}
            ${kv('Auth', disabled ? 'Disabled' : 'Enabled')}
            ${kv('Email verified', auth.emailVerified ? 'Yes' : 'No')}
            ${kv('Last activity', relTime(detail.lastActivityAt))}
            ${kv('Plan', plan.exists ? `${plan.unitCount} units / ${plan.lessonCount} lessons` : 'None')}
            ${kv('CEFR', profile.cefrLevel || '-')}
            ${kv('Supporter', supporterLabel(supporter))}
            ${kv('Support amount', supporter.active && supporter.amountCents ? `${supporter.currency || 'USD'} ${(supporter.amountCents / 100).toFixed(2)}` : '-')}
            ${kv('Native / target', `${profile.nativeLanguage || '-'} -> ${profile.targetLanguage || '-'}`)}
            ${kv('Goals', formatList(profile.goals))}
          </div>
        </div>
      </section>

      <section ${tabPanelAttrs('learning')}>
        <div class="detail-section">
          <h3>Progress</h3>
          <div class="kv-grid">
            ${kv('XP', number(progress.xp))}
            ${kv('Streak', `${number(progress.streak)} days`)}
            ${kv('Lessons', `${number(progress.lessonsCompleted)} completed`)}
            ${kv('Turns', `${number(progress.chatTurns)} chat / ${number(progress.voiceTurns)} voice`)}
            ${kv('Words', number(progress.wordsLearned))}
            ${kv('Hours', number(progress.hoursTotal, 1))}
            ${kv('Daily XP', `${number(progress.dailyXp)} / ${number(progress.dailyGoalXp || 50)}`)}
            ${kv('Updated', fmtDate(progress.updatedAt))}
          </div>
        </div>
        <div class="detail-section">
          <h3>Learning Plan</h3>
          <div class="kv-grid">
            ${kv('Status', plan.exists ? 'Generated' : 'Missing')}
            ${kv('Level', plan.level || profile.cefrLevel || '-')}
            ${kv('Units', number(plan.unitCount))}
            ${kv('Lessons', number(plan.lessonCount))}
            ${kv('Provider', plan.provider || '-')}
            ${kv('Model', plan.model || '-')}
            ${kv('Generated', fmtDate(plan.generatedAt))}
            ${kv('Stale at', fmtDate(plan.staleAt))}
          </div>
        </div>
        <div class="detail-section">
          <h3>Lesson Stats</h3>
          <div class="kv-grid">
            ${kv('Completed', number(lessonStats.completed))}
            ${kv('In progress', number(lessonStats.inProgress))}
            ${kv('Records', number(lessonStats.totalRecords))}
            ${kv('Plan lessons', number(lessonStats.totalPlanLessons))}
            ${kv('Completion', `${number(lessonStats.completionPct)}%`)}
          </div>
        </div>
        <div class="detail-section">
          <h3>Language Tracks</h3>
          ${renderTrackList(detail.tracks)}
        </div>
      </section>

      <section ${tabPanelAttrs('activity')}>
        <div class="detail-section">
          <h3>Recent Activity</h3>
          ${renderRecentList(recent.events, 'events')}
        </div>
        <div class="detail-section">
          <h3>Conversations</h3>
          ${renderRecentList(recent.conversations, 'conversations')}
        </div>
        <div class="detail-section">
          <h3>Placement</h3>
          ${renderRecentList(recent.placements, 'placements')}
        </div>
        <div class="detail-section">
          <h3>Placement Sessions</h3>
          ${renderRecentList(recent.placementSessions, 'placementSessions')}
        </div>
        <div class="detail-section">
          <h3>Daily XP</h3>
          ${renderDailyXp(recent.dailyXp)}
        </div>
        <div class="detail-section">
          <h3>Vocab</h3>
          ${renderVocabList(recent.vocab)}
        </div>
        <div class="detail-section">
          <h3>Lesson Records</h3>
          ${renderRecentList(recent.lessonProgress, 'lessonProgress')}
        </div>
        <div class="detail-section">
          <h3>Badges</h3>
          ${renderRecentList(recent.badges, 'badges')}
        </div>
      </section>

      <section ${tabPanelAttrs('controls')}>
        <div class="detail-section">
          <h3>Profile Controls</h3>
          <form class="control-grid" data-form="profile">
            <label><span>Name</span><input name="displayName" value="${esc(profile.displayName || '')}"></label>
            <label><span>Native</span><select name="nativeLanguage">${optionList(['', ...LANGS], profile.nativeLanguage || '')}</select></label>
            <label><span>Target</span><select name="targetLanguage">${optionList(['', ...LANGS], profile.targetLanguage || '')}</select></label>
            <label><span>Level</span><select name="cefrLevel">${optionList(LEVELS, profile.cefrLevel || '')}</select></label>
            <label><span>Hours / week</span><input name="hoursPerWeek" type="number" min="1" max="50" value="${esc(profile.hoursPerWeek || '')}"></label>
            <label><span>Goals</span><textarea name="goals" rows="2">${esc(Array.isArray(profile.goals) ? profile.goals.join(', ') : '')}</textarea></label>
            <div class="control-actions">
              <button type="submit" class="primary-btn"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i><span>Save profile</span></button>
            </div>
          </form>
        </div>
        <div class="detail-section">
          <h3>Progress Controls</h3>
          <form class="control-grid" data-form="progress">
            <label><span>XP</span><input name="xp" type="number" min="0" value="${esc(progress.xp || 0)}"></label>
            <label><span>Streak</span><input name="streak" type="number" min="0" value="${esc(progress.streak || 0)}"></label>
            <label><span>Daily goal XP</span><input name="dailyGoalXp" type="number" min="10" value="${esc(progress.dailyGoalXp || 50)}"></label>
            <label><span>Lessons completed</span><input name="lessonsCompleted" type="number" min="0" value="${esc(progress.lessonsCompleted || 0)}"></label>
            <div class="control-actions">
              <button type="submit" class="primary-btn"><i class="fa-solid fa-gauge-high" aria-hidden="true"></i><span>Save progress</span></button>
            </div>
          </form>
        </div>
        <div class="detail-section">
          <h3>Auth Controls</h3>
          ${authActionBlock}
          <div class="control-actions">
            <button type="button" class="${disabled ? 'primary-btn' : 'danger-btn'}" data-action="toggle-disabled" ${authActionBlock ? 'disabled' : ''}>
              <i class="fa-solid ${disabled ? 'fa-circle-check' : 'fa-ban'}" aria-hidden="true"></i>
              <span>${disabled ? 'Enable account' : 'Disable account'}</span>
            </button>
          </div>
          <form class="control-grid" data-form="delete">
            <label>
              <span>Delete confirm</span>
              <input name="confirm" autocomplete="off" data-delete-confirm="${esc(deleteConfirm)}"
                     aria-describedby="delete-confirm-help" placeholder="${esc(deleteConfirm)}">
            </label>
            <p class="danger-help" id="delete-confirm-help">Type <strong>${esc(deleteConfirm)}</strong> to enable permanent deletion.</p>
            <div class="control-actions">
              <button type="submit" class="danger-btn" data-danger-delete disabled aria-disabled="true"><i class="fa-solid fa-trash" aria-hidden="true"></i><span>Delete student</span></button>
            </div>
          </form>
        </div>
      </section>

      <section ${tabPanelAttrs('signals')}>
        <div class="detail-section">
          <h3>Auth and Session</h3>
          <div class="kv-grid">
            ${kv('Providers', formatList(auth.providers))}
            ${kv('Created', fmtDate(auth.createdAt || profile.createdAt))}
            ${kv('Last sign in', fmtDate(auth.lastSignInAt))}
            ${kv('Last refresh', fmtDate(auth.lastRefreshAt))}
            ${kvWide('Claims', formatClaims(auth.customClaims))}
          </div>
        </div>
        <div class="detail-section">
          <h3>Signal Counts</h3>
          <div class="compact-grid">
            ${renderCounts(counts)}
          </div>
        </div>
        <div class="detail-section">
          <h3>Read Warnings</h3>
          ${renderReadErrors(detail.readErrors)}
        </div>
        <div class="detail-section">
          <h3>Recent Admin Changes</h3>
          ${renderAdminChangeRows(recent.adminChanges)}
        </div>
      </section>
    </div>
  `;
  syncDeleteButtonState();
  applyDetailTabState();
  placeDetailPanel();
}

function prefersInlineDetail() {
  return !!window.matchMedia?.(INLINE_DETAIL_QUERY).matches;
}

function placeDetailPanel() {
  const panel = qs('[data-slot="detail"]');
  const layout = qs('.admin-layout');
  const cards = qs('[data-slot="student-cards"]');
  if (!panel || !layout) return;

  if (prefersInlineDetail() && cards) {
    const activeCard = cards.querySelector('.student-card.active');
    if (activeCard) activeCard.insertAdjacentElement('afterend', panel);
    else cards.after(panel);
    panel.dataset.placement = 'inline';
    return;
  }

  if (panel.parentElement !== layout) {
    layout.appendChild(panel);
  }
  panel.dataset.placement = 'side';
}

async function loadUsers({
  append = false,
  pageToken = null,
  forceRefreshToken = false,
  includeOverview = false,
  throwOnError = false,
} = {}) {
  if (state.loading) return;
  state.loading = true;
  if (root) root.setAttribute('aria-busy', 'true');
  try {
    const params = new URLSearchParams({ limit: '50' });
    if (state.q) params.set('q', state.q);
    if (state.filter !== 'all') {
      const statusMap = {
        onboarding: 'onboarding',
        inactive: 'inactive',
        active: 'active',
        supporter: 'supporter',
        disabled: 'disabled',
        errors: 'errors',
      };
      if (statusMap[state.filter]) params.set('status', statusMap[state.filter]);
    }
    if (state.sort) params.set('sort', state.sort);
    if (state.direction) params.set('direction', state.direction);
    if (pageToken) params.set('pageToken', pageToken);
    if (includeOverview && !state.q && !pageToken) params.set('overview', '1');
    const data = await adminApi(`/api/admin/users?${params.toString()}`, { forceRefreshToken });
    if (!Array.isArray(data.users)) {
      const err = new Error('invalid_admin_users_response');
      err.status = 200;
      err.body = {
        error: 'invalid_admin_response',
        details: ['Admin API returned 200 without a users list. Refresh and try again.'],
      };
      throw err;
    }
    state.users = append ? [...state.users, ...data.users] : data.users;
    if (data.overview) state.overview = data.overview;
    state.nextPageToken = data.nextPageToken || null;
    qs('[data-action="load-more"]').hidden = !state.nextPageToken;
    qs('[data-slot="server-time"]').textContent = `Synced ${fmtDate(data.serverTime)}`;
    renderStudents();
    renderOpsOverview();
    renderAdminDiagnostic(null);
    if (!state.detail) renderDetailEmpty();
    adminClientLog('list_rendered', { returned: state.users.length, ...screenState() });
  } catch (err) {
    toast(adminErrorMessage(err, 'Could not load students'), 'error');
    renderAdminDiagnostic(err);
    const tbody = qs('[data-slot="students"]');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted table-error">Could not load students. Check the server auth message, then refresh.</td></tr>`;
    }
    renderMetrics();
    renderOpsOverview();
    if (throwOnError) throw err;
  } finally {
    state.loading = false;
    if (!state.actionBusy && root) root.setAttribute('aria-busy', 'false');
  }
}

async function loadOverview({ forceRefreshToken = false, throwOnError = false } = {}) {
  if (state.overviewLoading) return;
  state.overviewLoading = true;
  try {
    const data = await adminApi('/api/admin/users?overviewOnly=1', { forceRefreshToken });
    if (!data.overview) {
      const err = new Error('invalid_admin_overview_response');
      err.status = 200;
      err.body = {
        error: 'invalid_admin_response',
        details: ['Admin API returned 200 without an overview. Refresh and try again.'],
      };
      throw err;
    }
    state.overview = data.overview;
    if (state.overview.auth && state.overview.auth.returnedUsers == null) {
      state.overview.auth.returnedUsers = state.users.length;
      state.overview.auth.hasMoreUsers = !!state.nextPageToken;
    }
    renderOpsOverview();
    adminClientLog('overview_rendered', screenState());
  } catch (err) {
    console.error('[admin] overview_load_failed', err);
    toast(adminErrorMessage(err, 'Could not load app overview'), 'error');
    if (throwOnError) throw err;
  } finally {
    state.overviewLoading = false;
  }
}

async function loadDetail(uid) {
  try {
    state.detailTab = 'overview';
    const panel = qs('[data-slot="detail"]');
    panel.dataset.empty = 'false';
    panel.innerHTML = `<div class="detail-empty"><div class="admin-skeleton"></div><p>Loading student...</p></div>`;
    placeDetailPanel();
    const data = await adminApi(`/api/admin/users?uid=${encodeURIComponent(uid)}`);
    state.detail = data.user;
    renderStudents();
    renderDetail();
  } catch (err) {
    const message = adminErrorMessage(err, 'Could not load student');
    toast(message, 'error');
    qs('[data-slot="detail"]').innerHTML = `
      <div class="detail-empty detail-error">
        <div>
          <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
          <p>Could not load this student</p>
          <span class="muted">${esc(message)}</span>
        </div>
      </div>
    `;
  }
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function runAction(body) {
  const data = await adminApi('/api/admin/users', { method: 'POST', body });
  if (data.user) state.detail = data.user;
  if (data.deleted) state.detail = null;
  await loadUsers();
  if (state.detail) renderDetail();
  else renderDetailEmpty();
  toast('Saved', 'success');
}

function bindDashboard() {
  qs('[data-slot="admin-email"]').textContent = state.user.email || 'Admin';
  qs('[data-slot="admin-initial"]').textContent = initials('', state.user.email);

  root.addEventListener('click', async (e) => {
    const tabButton = e.target.closest('[data-detail-tab]');
    if (tabButton) {
      e.preventDefault();
      state.detailTab = tabButton.dataset.detailTab || 'overview';
      applyDetailTabState();
      document.getElementById(detailPanelId(state.detailTab))?.focus({ preventScroll: true });
      return;
    }

    const row = e.target.closest('[data-uid]');
    if (row && !e.target.closest('[data-action]')) {
      if (state.actionBusy) return;
      await loadDetail(row.dataset.uid);
      return;
    }

    const actionEl = e.target.closest('[data-action]');
    const action = actionEl?.dataset.action;
    if (!action) return;
    if (state.actionBusy) return;

    if (action === 'refresh' || action === 'retry') {
      await withActionBusy(actionEl, async () => {
        await loadUsers({ forceRefreshToken: action === 'retry', includeOverview: !state.q });
        loadOverview({ forceRefreshToken: action === 'retry' });
        loadCourseReview({ forceRefreshToken: action === 'retry' });
      });
      return;
    }
    if (action === 'refresh-course-review') {
      await withActionBusy(actionEl, () => loadCourseReview({ forceRefreshToken: true }));
      return;
    }
    if (action === 'load-more') {
      await withActionBusy(actionEl, () => loadUsers({ append: true, pageToken: state.nextPageToken }));
      return;
    }
    if (action === 'clear-search' || action === 'clear-results') {
      resetSearchAndFilters();
      await withActionBusy(actionEl, () => loadUsers({ includeOverview: true }));
      return;
    }
    if (action === 'copy-admin-context') {
      await copyAdminContext();
      return;
    }
    if (action === 'refresh-detail' && state.detail?.uid) {
      await withActionBusy(actionEl, () => loadDetail(state.detail.uid));
      return;
    }
    if (action === 're-auth') {
      await signOut(state.auth);
      showScreen('auth');
      showLoginError('Please sign in again to refresh your admin session.');
      return;
    }
    if (action === 'signout') {
      await signOut(state.auth);
      return;
    }
    if (action === 'theme') {
      const current = document.documentElement.dataset.themePreference || 'system';
      const next = window.HablaTheme?.cycle?.()
        || (current === 'system' ? 'light' : (current === 'light' ? 'dark' : 'system'));
      if (window.HablaTheme) window.HablaTheme.apply(next, { emit: true });
      else {
        localStorage.setItem('habla.themePreference', next);
        applyTheme(next);
      }
      return;
    }
    if (action === 'toggle-disabled' && state.detail) {
      const blocked = detailActionBlockedReason('setAuthDisabled');
      if (blocked) {
        toast(blocked, 'error');
        return;
      }
      const disabled = !state.detail.auth?.disabled;
      await withActionBusy(actionEl, () => runAction({ action: 'setAuthDisabled', uid: state.detail.uid, disabled }));
    }
  });

  root.addEventListener('keydown', (e) => {
    const tabButton = e.target.closest('[data-detail-tab]');
    if (!tabButton) return;
    let nextTab = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextTab = nextDetailTab(state.detailTab, 'next');
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextTab = nextDetailTab(state.detailTab, 'prev');
    if (e.key === 'Home') nextTab = DETAIL_TAB_IDS[0];
    if (e.key === 'End') nextTab = DETAIL_TAB_IDS[DETAIL_TAB_IDS.length - 1];
    if (!nextTab) return;
    e.preventDefault();
    state.detailTab = nextTab;
    applyDetailTabState();
    document.querySelector(`[data-detail-tab="${nextTab}"]`)?.focus();
  });

  root.addEventListener('input', (e) => {
    if (e.target.matches('[data-delete-confirm]')) syncDeleteButtonState();
  });

  qs('[data-slot="search"]').addEventListener('input', debounce((e) => {
    state.q = e.target.value.trim();
    state.nextPageToken = null;
    syncUrlState();
    loadUsers({ includeOverview: !state.q });
  }, 280));

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    state.filter = normalizeFilter(btn.dataset.filter);
    state.nextPageToken = null;
    applyControlsFromState();
    syncUrlState();
    loadUsers({ includeOverview: !state.q });
  });

  root.addEventListener('change', (e) => {
    if (e.target.matches('[data-control="sort"]')) {
      state.sort = normalizeSort(e.target.value);
      state.nextPageToken = null;
      syncUrlState();
      loadUsers({ includeOverview: !state.q });
    }
    if (e.target.matches('[data-control="direction"]')) {
      state.direction = normalizeDirection(e.target.value);
      state.nextPageToken = null;
      syncUrlState();
      loadUsers({ includeOverview: !state.q });
    }
  });

  root.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-form]');
    if (!form || !state.detail) return;
    e.preventDefault();
    const data = formData(form);
    try {
      let body = null;
      if (form.dataset.form === 'profile') {
        body = {
          action: 'updateProfile',
          uid: state.detail.uid,
          patch: {
            displayName: data.displayName || null,
            nativeLanguage: data.nativeLanguage || null,
            targetLanguage: data.targetLanguage || null,
            cefrLevel: data.cefrLevel || null,
            hoursPerWeek: data.hoursPerWeek || null,
            goals: String(data.goals || '').split(',').map((g) => g.trim()).filter(Boolean),
          },
        };
      } else if (form.dataset.form === 'progress') {
        body = {
          action: 'updateProgress',
          uid: state.detail.uid,
          patch: {
            xp: data.xp,
            streak: data.streak,
            dailyGoalXp: data.dailyGoalXp,
            lessonsCompleted: data.lessonsCompleted,
          },
        };
      } else if (form.dataset.form === 'delete') {
        const expected = form.elements.confirm?.dataset.deleteConfirm;
        const blocked = detailActionBlockedReason('deleteUser');
        if (blocked) {
          toast(blocked, 'error');
          syncDeleteButtonState();
          return;
        }
        if (data.confirm !== expected) {
          toast('Type the exact delete confirmation first.', 'error');
          syncDeleteButtonState();
          return;
        }
        body = {
          action: 'deleteUser',
          uid: state.detail.uid,
          confirm: data.confirm,
        };
      }
      if (body) await withActionBusy(form.querySelector('button[type="submit"]'), () => runAction(body));
    } catch (err) {
      toast(adminErrorMessage(err, 'Action failed'), 'error');
    }
  });

  window.addEventListener('popstate', () => {
    parseStateFromUrl();
    applyControlsFromState();
    loadUsers({ includeOverview: !state.q });
  });

  window.addEventListener('resize', debounce(placeDetailPanel, 120));
}

async function openDashboardForUser(user, { source = 'auth_state', forceRefreshToken = false } = {}) {
  if (!user) return;
  if (state.dashboardOpening && state.dashboardUid === user.uid) return;
  state.dashboardOpening = true;
  state.dashboardUid = user.uid;
  state.user = user;
  state.detail = null;
  if (!openDashboardForUser.bound) {
    bindDashboard();
    openDashboardForUser.bound = true;
  }
  try {
    clearLoginError();
    showScreen('dashboard');
    parseStateFromUrl();
    applyControlsFromState();
    syncUrlState();
    adminClientLog('screen_dashboard', { source, ...screenState() });
    await loadUsers({ forceRefreshToken, throwOnError: true, includeOverview: !state.q });
    if (state.q || !state.overview) loadOverview({ forceRefreshToken });
    loadCourseReview({ forceRefreshToken });
  } catch (err) {
    if (isAccessError(err)) {
      showScreen('auth');
      showLoginError(adminErrorMessage(err, 'Could not open admin dashboard'));
      adminClientLog('access_denied', { status: err.status, source });
    } else {
      showScreen('dashboard');
      toast(adminErrorMessage(err, 'Could not finish rendering admin dashboard'), 'error');
      console.error('[admin] dashboard_open_failed', err);
      adminClientLog('dashboard_open_failed', { error: err?.message || 'error', source, ...screenState() });
    }
  } finally {
    state.dashboardOpening = false;
  }
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

async function boot() {
  try {
    applyTheme();
    await initFirebase();
  } catch (err) {
    qs('[data-slot="login-error"]').hidden = false;
    qs('[data-slot="login-error"]').textContent = 'Firebase config is not available.';
    return;
  }

  qs('#admin-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    const email = qs('#admin-email').value.trim();
    const password = qs('#admin-password').value;
    clearLoginError();
    if (submit) {
      submit.disabled = true;
      submit.setAttribute('aria-busy', 'true');
    }
    try {
      const cred = await signInWithEmailAndPassword(state.auth, email, password);
      await openDashboardForUser(cred.user, { source: 'submit', forceRefreshToken: true });
    } catch {
      showLoginError('Invalid admin credentials.');
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.removeAttribute('aria-busy');
      }
    }
  });

  onAuthStateChanged(state.auth, async (user) => {
    state.user = user;
    state.detail = null;
    if (!user) {
      showScreen('auth');
      return;
    }
    await openDashboardForUser(user, { source: 'auth_state', forceRefreshToken: true });
  });
}

boot();

