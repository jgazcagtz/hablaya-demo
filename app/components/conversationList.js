// Searchable conversation history sidebar.

import { api } from '../api.js';
import { t, getLang } from '/i18n/index.js';
import { skeletonHTML } from './skeleton.js';

/**
 * @param {{ activeId?: string, getLanguage?: () => string, onError?: (err: unknown) => void, onPick?: (cid: string | null) => void, onDismiss?: () => boolean|void }} opts
 * @returns {{ el: HTMLElement, refresh: (query?: string) => Promise<void>, setActive: (cid: string) => void }}
 */
export function createConversationList(opts = {}) {
  const el = document.createElement('aside');
  el.className = 'conv-list glass ui-tilt';
  el.setAttribute('role', 'complementary');
  el.setAttribute('aria-label', t('chat.history.title') || 'Conversation history');
  el.innerHTML = `
    <header class="conv-list-head">
      <h3 data-i18n="chat.history.title">History</h3>
      <button type="button" class="icon-btn conv-list-toggle ui-ripple ui-haptic-press" data-act="toggle-list" aria-label="${t('common.dismiss') || 'Close'}">
        <i class="fa-solid fa-chevron-left"></i>
      </button>
    </header>
    <div class="conv-list-search">
      <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
      <input type="search" class="conv-search-input" placeholder="${t('chat.searchPlaceholder') || 'Search…'}" aria-label="${t('chat.search') || 'Search'}">
    </div>
    <div class="conv-list-scroll" data-slot="items">
      ${skeletonHTML({ kind: 'block', count: 4, height: '52px' })}
    </div>
    <button type="button" class="btn btn-primary conv-list-new ui-ripple ui-haptic-press" data-act="new-chat">
      <i class="fa-solid fa-plus"></i> ${t('chat.newChat') || 'New chat'}
    </button>
  `;

  let activeId = opts.activeId || null;
  let destroyed = false;
  let lastQuery = '';
  let requestRevision = 0;
  let requestController = null;

  function cancelRequest() {
    requestRevision += 1;
    requestController?.abort();
    requestController = null;
  }

  function bucketLabel(ts) {
    if (!ts) return t('chat.history.older') || 'Older';
    const now = Date.now();
    const diff = now - ts;
    const day = 86400000;
    if (diff < day) return t('chat.history.today') || 'Today';
    if (diff < 2 * day) return t('chat.history.yesterday') || 'Yesterday';
    if (diff < 7 * day) return t('chat.history.thisWeek') || 'This week';
    if (diff < 30 * day) return t('chat.history.thisMonth') || 'This month';
    return t('chat.history.older') || 'Older';
  }

  function renderItems(items) {
    if (destroyed) return;
    const slot = el.querySelector('[data-slot="items"]');
    if (!items.length) {
      slot.innerHTML = `
        <div class="conv-list-empty">
          <i class="fa-solid fa-comments" aria-hidden="true"></i>
          <p class="muted small">${t('chat.noHistory') || 'No conversations yet.'}</p>
        </div>`;
      return;
    }
    // Group by relative bucket while preserving server-side order (newest first).
    const buckets = new Map();
    for (const c of items) {
      const key = bucketLabel(c.updatedAt);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(c);
    }
    const html = [];
    for (const [label, group] of buckets) {
      html.push(`<div class="conv-list-group-label">${escapeHtml(label)}</div>`);
      for (const c of group) {
        const when = c.updatedAt ? relativeTime(c.updatedAt) : '';
        const isActive = c.id === activeId;
        const lang = (c.language || '').toUpperCase();
        const langDot = lang ? `<span class="conv-item-lang">${lang}</span>` : '';
        html.push(`
          <button type="button" class="conv-item ui-ripple ${isActive ? 'active' : ''}" data-cid="${escAttr(c.id)}">
            <span class="conv-item-title">${escapeHtml(c.title || (t('chat.newChat') || 'New chat'))}</span>
            <span class="conv-item-meta">${langDot}<span class="conv-item-when">${when}</span></span>
          </button>`);
      }
    }
    slot.innerHTML = html.join('');
  }

  async function refresh(query = lastQuery) {
    if (destroyed) return;
    cancelRequest();
    const revision = requestRevision;
    const controller = new AbortController();
    requestController = controller;
    lastQuery = String(query || '');
    try {
      const url = conversationListUrl(lastQuery, opts.getLanguage?.());
      const data = await api(url, { method: 'GET', signal: controller.signal });
      if (destroyed || revision !== requestRevision || controller.signal.aborted) return;
      renderItems(data?.items || []);
    } catch (err) {
      if (destroyed || revision !== requestRevision || controller.signal.aborted) return;
      opts.onError?.(err);
      el.querySelector('[data-slot="items"]').innerHTML =
        `<p class="muted">${t('common.error') || 'Could not load.'}</p>
         <button type="button" class="btn btn-ghost btn-sm conv-list-retry" data-act="retry-list">${t('common.retry') || 'Retry'}</button>`;
    } finally {
      if (revision === requestRevision) requestController = null;
    }
  }

  function setActive(cid) {
    activeId = cid;
    el.querySelectorAll('.conv-item').forEach((b) => b.classList.toggle('active', b.dataset.cid === cid));
  }

  el.addEventListener('click', (e) => {
    const item = e.target.closest('.conv-item');
    if (item) {
      const cid = item.dataset.cid;
      setActive(cid);
      opts.onPick?.(cid);
      return;
    }
    if (e.target.closest('[data-act="toggle-list"]')) {
      if (typeof opts.onDismiss === 'function' && opts.onDismiss() !== false) return;
      el.classList.toggle('collapsed');
      return;
    }
    if (e.target.closest('[data-act="new-chat"]')) {
      setActive(null);
      opts.onPick?.(null);
      return;
    }
    if (e.target.closest('[data-act="retry-list"]')) {
      refresh(lastQuery);
      return;
    }
  });

  let searchTimer = null;
  el.querySelector('.conv-search-input').addEventListener('input', (e) => {
    if (destroyed) return;
    if (searchTimer) clearTimeout(searchTimer);
    cancelRequest(); // Invalidate the old query during the debounce interval, too.
    lastQuery = e.target.value;
    searchTimer = setTimeout(() => refresh(lastQuery), 250);
  });

  return {
    el,
    refresh,
    setActive,
    destroy() {
      destroyed = true;
      cancelRequest();
      if (searchTimer) {
        clearTimeout(searchTimer);
        searchTimer = null;
      }
    },
  };
}

function conversationListUrl(query, language) {
  const params = new URLSearchParams();
  const q = String(query || '').trim();
  if (q) params.set('query', q);
  const lang = String(language || '').trim().slice(0, 5);
  if (/^[a-z]{2}(?:-[a-z]{2})?$/i.test(lang)) params.set('language', lang);
  const qs = params.toString();
  return '/api/conversations' + (qs ? `?${qs}` : '');
}

function relativeTime(ms) {
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h`;
  const date = new Date(ms);
  try {
    return new Intl.DateTimeFormat(getLang?.() || undefined).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}
function escAttr(s) {
  return String(s ?? '').replace(/"/g, '&quot;');
}
