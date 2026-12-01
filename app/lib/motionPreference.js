// Device-local and OS preferences share one predicate. Preference changes are
// already announced by Settings/boot; no DOM observer is needed per component.
export function prefersReducedMotion() {
  return typeof window !== 'undefined' && (
    (typeof document !== 'undefined' && document.documentElement?.dataset.motion === 'reduced')
    || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

export function observeMotionPreference(callback, { media = [] } = {}) {
  if (typeof window === 'undefined') { callback(false); return () => {}; }
  const queries = ['(prefers-reduced-motion: reduce)', ...media]
    .map((query) => window.matchMedia?.(query)).filter(Boolean);
  const update = () => callback(prefersReducedMotion());
  queries.forEach((query) => {
    if (query.addEventListener) query.addEventListener('change', update);
    else query.addListener?.(update);
  });
  window.addEventListener('habla:accessibility-change', update);
  update();
  return () => {
    queries.forEach((query) => {
      if (query.removeEventListener) query.removeEventListener('change', update);
      else query.removeListener?.(update);
    });
    window.removeEventListener('habla:accessibility-change', update);
  };
}
