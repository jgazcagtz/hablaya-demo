// Bounded provider-free metrics: never include DOM text, learner IDs or queries.
let started = false;
let track = null;
const pending = [];
const ROUTES = new Set(['today', 'learn', 'lesson', 'talk', 'practice', 'games', 'vocab', 'you', 'onboarding']);
const INTERACTIONS = new Set(['route_shell', 'route_ready', 'overlay_open', 'input_feedback']);
const clock = () => globalThis.performance?.now?.() ?? Date.now();

function context(meta = {}) {
  const hash = typeof location !== 'undefined' ? location.hash.slice(1) : '';
  const [route, query = ''] = hash.split('?');
  const requestedRoute = meta.route || route;
  const mode = meta.mode || new URLSearchParams(query).get('mode');
  return {
    route: ROUTES.has(requestedRoute) ? requestedRoute : 'other',
    mode: ['voice', 'text'].includes(mode) ? mode : 'none',
    build: typeof document !== 'undefined' ? String(document.documentElement?.dataset?.buildId || 'unknown').slice(0, 64) : 'unknown',
  };
}

function emit(metric) {
  if (track) { try { track('web_vital', metric); } catch {} }
  else if (pending.length < 32) pending.push(metric);
}

export function webVitalMeta(metric) {
  if (!['LCP', 'INP', 'CLS', 'TTFB', 'FCP'].includes(metric?.name) || !Number.isFinite(metric?.value)) return null;
  return {
    metric: metric.name,
    value: metric.name === 'CLS' ? Math.round(metric.value * 10_000) / 10_000 : Math.round(metric.value),
    unit: metric.name === 'CLS' ? 'score' : 'ms',
    rating: ['good', 'needs-improvement', 'poor'].includes(metric.rating) ? metric.rating : null,
    navigationType: metric.navigationType || null,
    ...context(),
  };
}

export function measureInteraction(metric, meta = {}) {
  const start = clock();
  const scope = context(meta);
  let done = false;
  return () => {
    if (done || !INTERACTIONS.has(metric)) return;
    done = true;
    const report = () => emit({ metric, value: Math.round(Math.max(0, clock() - start)), unit: 'ms', ...scope });
    // A second frame follows the frame containing the visible DOM change.
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(report));
    else report();
  };
}

export async function startWebVitals(trackEvent) {
  if (started || typeof trackEvent !== 'function') return;
  started = true;
  track = trackEvent;
  pending.splice(0).forEach(emit);
  try {
    const lib = await import('web-vitals');
    const send = (metric) => { const value = webVitalMeta(metric); if (value) emit(value); };
    lib.onLCP?.(send);
    lib.onINP?.(send);
    lib.onCLS?.(send);
    lib.onTTFB?.(send);
    lib.onFCP?.(send);
  } catch { /* Metrics never prevent startup. */ }
}
