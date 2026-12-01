import { experienceAssigned, stablePercentAssigned } from '/lib/experience-release.js';
let enabled = false;

export function configureExperience(config = {}, uid = null) {
  enabled = experienceAssigned(uid, config);
  if (typeof document !== 'undefined') {
    if (enabled) document.documentElement.dataset.experience = 'next';
    else delete document.documentElement.dataset.experience;
  }
  return enabled;
}

export function experienceEnabled() { return enabled; }

// Staged Course V3 ramp bucket (mirrors the server's stablePercentAssigned
// with the course salt). Kept here so boot imports one experience module.
export const courseV3RampAssigned = (uid, percent) => stablePercentAssigned('hablaya-course-v3', uid, percent);
