// One coordinated release gate. Never infer activation from a URL or storage.
export const EXPERIENCE_VERSION = '3';
export function experienceReleaseEnabled(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env?.HABLAYA_EXPERIENCE_V3_ENABLED || '').trim());
}

export function publicExperienceConfig(env = process.env) {
  const raw = env?.HABLAYA_EXPERIENCE_V3_ROLLOUT_PERCENT;
  const percent = raw === undefined || raw === '' ? 100 : Number(raw);
  return {
    version: EXPERIENCE_VERSION,
    enabled: experienceReleaseEnabled(env),
    rolloutPercent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0,
  };
}

// Deterministic percent bucket for any release salt. Same FNV-1a shape as
// experienceAssigned so a cohort stays reproducible across browser and Node —
// a release decision, never an authorization or entitlement boundary.
export function stablePercentAssigned(salt, uid, percent) {
  if (!uid || !salt) return false;
  const value = Number(percent);
  if (!Number.isFinite(value) || value <= 0) return false;
  if (value >= 100) return true;
  let hash = 2166136261;
  for (const char of `${salt}:${uid}`) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 10000 < Math.round(value * 100);
}

// Stable cohort assignment shared by browser and Node. This is a release
// decision, never an authorization or entitlement boundary.
export function experienceAssigned(uid, config = {}) {
  if (!uid || config.enabled !== true || String(config.version || '') !== EXPERIENCE_VERSION) return false;
  const percent = config.rolloutPercent === undefined ? 100 : Number(config.rolloutPercent);
  return stablePercentAssigned('hablaya-experience-v3', uid, percent);
}

export function experienceReleaseForUser(uid, env = process.env) {
  return experienceAssigned(uid, publicExperienceConfig(env));
}
