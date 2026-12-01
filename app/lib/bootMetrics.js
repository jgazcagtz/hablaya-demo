// Boot-time measurement events, lazily imported so none of this rides the
// authenticated critical-JS graph. app_open (device-local days since the
// previous open) makes D1/D7/D30 computable from the server-side event
// stream; experiment_exposure records the bucket wherever a rollout resolves.

const trackEvent = (type, meta = {}) => import('./analytics.js')
  .then(({ trackEvent: emit }) => emit(type, meta))
  .catch(() => {});

export function trackAppOpen() {
  const now = Date.now();
  let days = null;
  try {
    const last = Number(localStorage.getItem('habla.appOpen.lastTs')) || 0;
    if (last > 0 && now > last) days = Math.floor((now - last) / 86_400_000);
    localStorage.setItem('habla.appOpen.lastTs', String(now));
  } catch {}
  trackEvent('app_open', days === null ? {} : { days: String(days) });
}

let experienceExposureTracked = false;

export function trackExperienceExposure(inCohort) {
  // Once per boot — auth callbacks can re-fire.
  if (experienceExposureTracked) return;
  experienceExposureTracked = true;
  trackEvent('experiment_exposure', {
    name: 'experience_v3',
    value: inCohort ? 'in' : 'out',
  });
}

export function trackCourseRampExposure(inCohort, rolloutPercent) {
  trackEvent('experiment_exposure', {
    name: 'course_v3_rollout',
    value: inCohort ? 'in' : 'out',
    rating: String(rolloutPercent),
  });
}
