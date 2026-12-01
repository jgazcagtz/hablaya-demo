// SVG goal ring — daily XP progress visualization.
// Pulses on completion, respects prefers-reduced-motion via CSS.

/**
 * Build a goal ring SVG.
 * @param {{ value: number, max: number, size?: number, compact?: boolean, label?: string }} opts
 * @returns {{ el: HTMLElement, update: (value: number, max?: number) => void }}
 */
export function createGoalRing(opts = {}) {
  const { size = 168 } = opts;
  const compact = opts.compact ?? size <= 80;
  let value = Math.max(0, opts.value || 0);
  let max = Math.max(1, opts.max || 50);
  const stroke = compact ? 8 : 12;
  const r = (size / 2) - (stroke / 2) - 4;
  const c = 2 * Math.PI * r;

  const el = document.createElement('div');
  el.className = `goal-ring${compact ? ' goal-ring-compact' : ''}`;
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', `${value} of ${max} XP today`);
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;

  el.innerHTML = `
    <svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <defs>
        <linearGradient id="ring-grad-${size}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#4895ef"/>
          <stop offset="100%" stop-color="#f72585"/>
        </linearGradient>
      </defs>
      <circle class="goal-ring-track" cx="${size/2}" cy="${size/2}" r="${r}" stroke-width="${stroke}" fill="none"/>
      <circle class="goal-ring-fill"
              cx="${size/2}" cy="${size/2}" r="${r}"
              stroke="url(#ring-grad-${size})"
              stroke-width="${stroke}"
              fill="none"
              stroke-linecap="round"
              stroke-dasharray="${c}"
              stroke-dashoffset="${c}"
              transform="rotate(-90 ${size/2} ${size/2})"/>
    </svg>
    <div class="goal-ring-label">
      <strong class="goal-ring-value">0</strong>
      <span class="goal-ring-divider">/ <span class="goal-ring-max">${max}</span></span>
      <span class="goal-ring-unit">XP</span>
    </div>
  `;

  function update(newValue, newMax) {
    value = Math.max(0, newValue || 0);
    if (newMax != null) max = Math.max(1, newMax);
    const pct = Math.min(1, value / max);
    const offset = c * (1 - pct);
    const fillEl = el.querySelector('.goal-ring-fill');
    if (fillEl) fillEl.style.strokeDashoffset = String(offset);
    el.querySelector('.goal-ring-value').textContent = String(value);
    el.querySelector('.goal-ring-max').textContent = String(max);
    el.setAttribute('aria-label', `${value} of ${max} XP today`);
    el.classList.toggle('goal-ring-complete', value >= max);
  }
  // Initial paint
  update(value, max);

  return { el, update };
}
