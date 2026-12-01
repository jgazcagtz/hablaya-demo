// Mini month calendar showing streak days. Reuses heatmap data shape.
// Days with activity are highlighted; today gets a ring.

/**
 * Build a streak calendar.
 * @param {{ daily?: Record<string, number|{count:number,frozen?:boolean}>, weeks?: number }} opts
 * @returns {{ el: HTMLElement, update: (daily: object) => void }}
 */
export function createStreakCalendar(opts = {}) {
  const weeks = opts.weeks || 5;
  const totalDays = weeks * 7;
  const el = document.createElement('div');
  el.className = 'streak-cal';
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'Activity calendar');

  function dayKey(d) { return d.toISOString().slice(0, 10); }

  function render(daily) {
    daily = daily || {};
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - (totalDays - 1));

    // Align start to a Sunday for clean grid.
    while (start.getDay() !== 0) {
      start.setDate(start.getDate() - 1);
    }

    const cells = [];
    const cur = new Date(start);
    const end = new Date(today);
    end.setDate(end.getDate() + (6 - end.getDay()));

    while (cur <= end) {
      const key = dayKey(cur);
      const v = daily[key];
      let count = 0, frozen = false;
      if (typeof v === 'number') count = v;
      else if (v && typeof v === 'object') { count = v.count || 0; frozen = !!v.frozen; }
      const isToday = cur.getTime() === today.getTime();
      const isFuture = cur.getTime() > today.getTime();
      const intensity = count >= 3 ? 'high' : count >= 1 ? 'mid' : 'none';
      cells.push(`
        <div class="streak-cal-day ${frozen ? 'frozen' : intensity} ${isToday ? 'today' : ''} ${isFuture ? 'future' : ''}"
             title="${key}: ${frozen ? 'Streak freeze' : count + ' actions'}"
             aria-label="${key}: ${count} actions">
        </div>
      `);
      cur.setDate(cur.getDate() + 1);
    }
    el.innerHTML = cells.join('');
  }

  render(opts.daily);

  return { el, update: render };
}
