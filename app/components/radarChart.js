// Tiny SVG radar chart. Surface accessible to screen readers via:
//   - role="img" + aria-labelledby pointing at <title>/<desc>
//   - per-axis <text> labels carry their own aria-label so a learner using
//     a screen-reader cursor hears "Speaking 60%" rather than just "60"
//   - a sibling .sr-only summary repeats the same values as plain text
//
// The visual chart is unchanged.

let _idCounter = 0;
function nextId(prefix) {
  _idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${_idCounter}`;
}

function escapeAttr(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function createRadarChart({
  axes = [''],
  values = [0],
  size = 240,
  label = '',
} = {}) {
  const c = size / 2;
  const r = c - 24;
  const N = axes.length;
  function point(i, val) {
    const a = (Math.PI * 2 * i) / N - Math.PI / 2;
    return [c + Math.cos(a) * r * val, c + Math.sin(a) * r * val];
  }
  const grid = [0.25, 0.5, 0.75, 1].map((g) => {
    const pts = Array.from({ length: N }, (_, i) => point(i, g).join(',')).join(' ');
    return `<polygon points="${pts}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1" aria-hidden="true"/>`;
  }).join('');
  const axesLines = axes.map((_, i) => {
    const [x, y] = point(i, 1);
    return `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="rgba(255,255,255,0.06)" aria-hidden="true"/>`;
  }).join('');
  const labels = axes.map((axisLabel, i) => {
    const [x, y] = point(i, 1.12);
    const pct = Math.round((values[i] || 0) * 100);
    const a11y = `${axisLabel} ${pct}%`;
    // Visible text node remains the axis label only so the chart looks the
    // same; aria-label on the <text> gives AT users the value too.
    return `<text x="${x}" y="${y}" text-anchor="middle" dy="0.35em" fill="currentColor" font-size="11" role="img" aria-label="${escapeAttr(a11y)}">${escapeAttr(axisLabel)}</text>`;
  }).join('');
  const dataPts = values.map((v, i) => point(i, Math.max(0, Math.min(1, v))).join(',')).join(' ');
  const data = `<polygon class="radar-data" points="${dataPts}" aria-hidden="true"/>`;

  const summary = label || axes.map((a, i) => `${a} ${Math.round((values[i] || 0) * 100)}%`).join(', ');

  const titleId = nextId('radar-title');
  const descId  = nextId('radar-desc');
  const svg = `<svg viewBox="0 0 ${size} ${size}" class="radar-chart" role="img" aria-labelledby="${titleId} ${descId}">
    <title id="${titleId}">${escapeAttr(label || axes.filter(Boolean).join(' · '))}</title>
    <desc id="${descId}">${escapeAttr(summary)}</desc>
    ${grid}${axesLines}${data}${labels}
  </svg>`;

  // Plain-text fallback for assistive tech without adding a wide hidden table
  // that can create phantom horizontal scroll on narrow screens.
  const srSummary = `<p class="sr-only">${escapeAttr(summary)}</p>`;

  const wrap = document.createElement('div');
  wrap.className = 'radar-chart-wrap';
  wrap.innerHTML = svg + srSummary;
  return wrap;
}
