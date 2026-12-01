// 12-week activity heatmap (GitHub-style).
export function createHeatmap(daily = {}) {
  const weeks = 12;
  const today = new Date();
  const cols = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const col = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(today);
      date.setDate(today.getDate() - (w * 7 + (6 - d)));
      const key = date.toISOString().slice(0, 10);
      col.push({ key, value: daily[key] || 0 });
    }
    cols.push(col);
  }
  const max = Math.max(1, ...Object.values(daily));
  const cell = (c) => {
    const lvl = c.value === 0 ? 0 : Math.min(4, 1 + Math.floor((c.value / max) * 4));
    return `<rect class="heat-cell heat-${lvl}" data-date="${c.key}" data-value="${c.value}" width="12" height="12" rx="3" />`;
  };
  const W = weeks * 16;
  const H = 7 * 16;
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="heatmap" aria-hidden="true">
    ${cols.map((col, i) => `<g transform="translate(${i * 16},0)">${col.map((c, j) => `<g transform="translate(0,${j * 16})">${cell(c)}</g>`).join('')}</g>`).join('')}
  </svg>`;
  const wrap = document.createElement('div');
  wrap.className = 'heatmap-wrap';
  wrap.innerHTML = svg;
  return wrap;
}
