// Dev-only data-freshness panel — pings the read-only API surface in
// parallel and renders ms timings + record counts in a fixed-position card.
// Useful when triaging "is my data really saving?" reports: open DevTools,
// set `window.__habla.debug = true`, then press Ctrl+Shift+D.
//
// Gated entirely on the runtime debug flag; never appears in production
// without an operator turning it on themselves.

import { api } from '../api.js';

const PANEL_ID = 'habla-data-freshness';

const PROBES = [
  { key: 'progress',     url: '/api/progress',                              count: (r) => r?.summary?.xp ?? null },
  { key: 'vocab',        url: '/api/vocab?status=all&limit=1',              count: (r) => r?.total ?? null },
  { key: 'conversations',url: '/api/conversations?limit=1',                 count: (r) => r?.items?.length ?? null },
  { key: 'plan',         url: '/api/plan',                                  count: (r) => r?.plan?.units?.length ?? null },
  { key: 'lessons',      url: '/api/lessons',                               count: (r) => r?.total ?? r?.items?.length ?? null },
];

async function probe(p) {
  const t0 = performance.now();
  try {
    const data = await api(p.url, { method: 'GET' });
    return {
      key: p.key,
      ok: true,
      ms: Math.round(performance.now() - t0),
      count: p.count(data),
    };
  } catch (err) {
    return {
      key: p.key,
      ok: false,
      ms: Math.round(performance.now() - t0),
      error: err?.status || err?.message || String(err),
    };
  }
}

function render(host, results) {
  const rows = results.map((r) => `
    <tr class="${r.ok ? 'ok' : 'err'}">
      <td>${r.key}</td>
      <td>${r.ok ? 'OK' : 'ERR'}</td>
      <td>${r.ms}ms</td>
      <td>${r.ok ? (r.count == null ? '—' : r.count) : `(${r.error})`}</td>
    </tr>`).join('');
  host.innerHTML = `
    <div class="hdf-head">
      <strong>data-freshness</strong>
      <div class="hdf-actions">
        <button type="button" data-act="refresh" title="Re-probe">↻</button>
        <button type="button" data-act="close" aria-label="Close">×</button>
      </div>
    </div>
    <table class="hdf-table">
      <thead><tr><th>endpoint</th><th>ok</th><th>ms</th><th>count</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="hdf-foot">${new Date().toLocaleTimeString()} · uid=${(window.__habla?.uid || '?').slice(0, 6)}…</div>
  `;
}

let _panel = null;

async function refresh() {
  if (!_panel) return;
  _panel.querySelector('.hdf-table tbody').innerHTML = '<tr><td colspan="4">probing…</td></tr>';
  const results = await Promise.all(PROBES.map(probe));
  render(_panel, results);
}

function ensureStyle() {
  if (document.getElementById('hdf-style')) return;
  const s = document.createElement('style');
  s.id = 'hdf-style';
  s.textContent = `
    #${PANEL_ID} { position:fixed; top:12px; right:12px; z-index:99999;
      background:#0a0e27; color:#e2e8f0; border:1px solid #334155; border-radius:8px;
      padding:10px 12px; font:12px/1.4 ui-monospace,Consolas,monospace; min-width:280px;
      box-shadow:0 8px 24px rgba(0,0,0,.4); }
    #${PANEL_ID} .hdf-head { display:flex; justify-content:space-between; margin-bottom:6px; }
    #${PANEL_ID} .hdf-actions button { background:none; border:0; color:#94a3b8; cursor:pointer; font-size:14px; padding:0 4px; }
    #${PANEL_ID} .hdf-table { width:100%; border-collapse:collapse; }
    #${PANEL_ID} .hdf-table th { text-align:left; color:#94a3b8; font-weight:500; padding:2px 6px 2px 0; }
    #${PANEL_ID} .hdf-table td { padding:2px 6px 2px 0; }
    #${PANEL_ID} .hdf-table tr.err { color:#fca5a5; }
    #${PANEL_ID} .hdf-foot { margin-top:6px; color:#64748b; font-size:10px; }
  `;
  document.head.appendChild(s);
}

export async function mountDataFreshness() {
  if (_panel) { _panel.remove(); _panel = null; return; } // toggle
  ensureStyle();
  _panel = document.createElement('div');
  _panel.id = PANEL_ID;
  _panel.innerHTML = '<div class="hdf-head"><strong>data-freshness</strong></div><div>probing…</div>';
  document.body.appendChild(_panel);
  _panel.addEventListener('click', (e) => {
    if (e.target.dataset.act === 'close') { _panel.remove(); _panel = null; return; }
    if (e.target.dataset.act === 'refresh') { refresh(); }
  });
  await refresh();
}

// Boot.js wires this listener — keypress: Ctrl/Cmd + Shift + D.
export function installFreshnessShortcut() {
  document.addEventListener('keydown', (e) => {
    if (!window.__habla?.debug) return;
    if (e.key !== 'D' && e.key !== 'd') return;
    if (!e.shiftKey) return;
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    mountDataFreshness().catch((err) => console.warn('[freshness] mount failed', err));
  });
}
