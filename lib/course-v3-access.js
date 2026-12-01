import { ALLOWED_LANGS } from './languages.js';

const FALSE_VALUES = /^(0|false|no|off)$/i;
const RELEASE_LANGUAGE_ENV = 'HABLAYA_COURSE_RELEASE_LANGUAGES';
const RELEASE_OVERLAY_PAIR_ENV = 'HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS';
const RELEASE_TIER_ENV = 'HABLAYA_COURSE_RELEASE_TIER';
const PUBLIC_BETA_RELEASE_ENV = 'HABLAYA_COURSE_PUBLIC_BETA_RELEASE';
// Staged ramp share (0-100). 100/unset = full release; 5/50 let the owner
// widen exposure without touching the editorial release envs. The bucketing
// itself lives in experience-release.js and runs browser-side per uid.
const RELEASE_ROLLOUT_PERCENT_ENV = 'HABLAYA_COURSE_RELEASE_ROLLOUT_PERCENT';

export const COURSE_V3_RELEASE_TIERS = Object.freeze(['published', 'ai_beta']);
export const DEFAULT_COURSE_V3_RELEASE_TIER = 'published';

function environmentName(env) {
  const vercelEnvironment = String(env?.VERCEL_ENV || '').trim().toLowerCase();
  if (vercelEnvironment) return vercelEnvironment;
  return String(env?.NODE_ENV || '').trim().toLowerCase();
}

export function parseCourseV3TargetLanguages(value) {
  const raw = String(value || '').trim();
  if (!raw) {
    return {
      configured: false,
      targetLanguages: [],
      invalidLanguages: [],
    };
  }
  const requested = [...new Set(raw
    .split(',')
    .map((language) => language.trim().toLowerCase())
    .filter(Boolean))];
  return {
    configured: true,
    targetLanguages: requested.filter((language) => ALLOWED_LANGS.includes(language)),
    invalidLanguages: requested.filter((language) => !ALLOWED_LANGS.includes(language)),
  };
}

export function courseV3OverlayPairKey(targetLanguage, nativeLanguage) {
  return `${String(targetLanguage || '').trim().toLowerCase()}:${String(nativeLanguage || '').trim().toLowerCase()}`;
}

export function parseCourseV3OverlayPairs(value) {
  const raw = String(value || '').trim();
  if (!raw) {
    return {
      configured: false,
      overlayPairs: [],
      invalidPairs: [],
    };
  }
  const overlayPairs = [];
  const invalidPairs = [];
  const seen = new Set();
  for (const token of raw.split(',').map((pair) => pair.trim().toLowerCase()).filter(Boolean)) {
    const [targetLanguage, nativeLanguage, ...extra] = token.split(':').map((part) => part.trim());
    const key = courseV3OverlayPairKey(targetLanguage, nativeLanguage);
    if (extra.length
      || !targetLanguage
      || !nativeLanguage
      || targetLanguage === nativeLanguage
      || !ALLOWED_LANGS.includes(targetLanguage)
      || !ALLOWED_LANGS.includes(nativeLanguage)) {
      invalidPairs.push(token);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    overlayPairs.push({ targetLanguage, nativeLanguage });
  }
  return {
    configured: true,
    overlayPairs,
    invalidPairs,
  };
}

export function parseCourseV3ReleaseTier(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) {
    return {
      configured: false,
      releaseTier: DEFAULT_COURSE_V3_RELEASE_TIER,
      invalidTier: null,
    };
  }
  if (!COURSE_V3_RELEASE_TIERS.includes(raw)) {
    return {
      configured: true,
      releaseTier: null,
      invalidTier: raw,
    };
  }
  return {
    configured: true,
    releaseTier: raw,
    invalidTier: null,
  };
}

export function parseCourseV3RolloutPercent(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 100;
  const percent = Number(raw);
  // An explicit but unusable value ramps to zero — fail closed, not open.
  return Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
}

/**
 * Course V3 is deliberately separate from the application deployment.
 *
 * Production fails closed until the explicit editorial-release environment is
 * present with an explicit target-language allowlist. Non-production
 * environments expose draft content as a preview by default so the course can
 * still be reviewed before launch.
 */
export function courseV3AccessPolicy(env = process.env) {
  const production = environmentName(env) === 'production';
  const released = String(env?.HABLAYA_COURSE_RELEASE || '').trim() === '1';
  const internalReviewRelease = !production
    && String(env?.HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE || '').trim() === '1';

  if (production || internalReviewRelease) {
    if (!released) {
      return {
        enabled: false,
        mode: 'off',
        targetLanguages: [],
        overlayPairs: [],
      };
    }
    const tierSelection = parseCourseV3ReleaseTier(env?.[RELEASE_TIER_ENV]);
    if (tierSelection.invalidTier) {
      return {
        enabled: false,
        mode: 'off',
        targetLanguages: [],
        overlayPairs: [],
        configurationError: 'course_v3_release_tier_invalid',
      };
    }
    const publicBetaReleased = String(env?.[PUBLIC_BETA_RELEASE_ENV] || '').trim() === '1';
    if (production && tierSelection.releaseTier === 'ai_beta' && !publicBetaReleased) {
      return {
        enabled: false,
        mode: 'off',
        targetLanguages: [],
        overlayPairs: [],
        configurationError: 'course_v3_public_beta_release_required',
      };
    }
    const selection = parseCourseV3TargetLanguages(env?.[RELEASE_LANGUAGE_ENV]);
    if (!selection.configured || !selection.targetLanguages.length) {
      return {
        enabled: false,
        mode: 'off',
        targetLanguages: [],
        overlayPairs: [],
        configurationError: 'course_v3_release_languages_required',
      };
    }
    if (selection.invalidLanguages.length) {
      return {
        enabled: false,
        mode: 'off',
        targetLanguages: [],
        overlayPairs: [],
        configurationError: 'course_v3_release_languages_invalid',
      };
    }
    const pairSelection = parseCourseV3OverlayPairs(env?.[RELEASE_OVERLAY_PAIR_ENV]);
    if (!pairSelection.configured || !pairSelection.overlayPairs.length) {
      return {
        enabled: false,
        mode: 'off',
        targetLanguages: [],
        overlayPairs: [],
        configurationError: 'course_v3_release_overlay_pairs_required',
      };
    }
    if (pairSelection.invalidPairs.length
      || pairSelection.overlayPairs.some(
        (pair) => !selection.targetLanguages.includes(pair.targetLanguage),
      )) {
      return {
        enabled: false,
        mode: 'off',
        targetLanguages: [],
        overlayPairs: [],
        configurationError: 'course_v3_release_overlay_pairs_invalid',
      };
    }
    if (selection.targetLanguages.some(
      (language) => !pairSelection.overlayPairs.some((pair) => pair.targetLanguage === language),
    )) {
      return {
        enabled: false,
        mode: 'off',
        targetLanguages: [],
        overlayPairs: [],
        configurationError: 'course_v3_release_language_without_overlay_pair',
      };
    }
    return {
      enabled: true,
      mode: 'release',
      releaseTier: tierSelection.releaseTier,
      rolloutPercent: parseCourseV3RolloutPercent(env?.[RELEASE_ROLLOUT_PERCENT_ENV]),
      targetLanguages: selection.targetLanguages,
      overlayPairs: pairSelection.overlayPairs,
    };
  }

  const previewSetting = String(env?.HABLAYA_COURSE_PREVIEW || '').trim();
  if (previewSetting && FALSE_VALUES.test(previewSetting)) {
    return {
      enabled: false,
      mode: 'off',
      targetLanguages: [],
      overlayPairs: [],
    };
  }

  return {
    enabled: true,
    mode: 'preview',
    targetLanguages: [...ALLOWED_LANGS],
    overlayPairs: ALLOWED_LANGS.flatMap((targetLanguage) => (
      ALLOWED_LANGS
        .filter((nativeLanguage) => nativeLanguage !== targetLanguage)
        .map((nativeLanguage) => ({ targetLanguage, nativeLanguage }))
    )),
  };
}

export const courseV3Access = courseV3AccessPolicy;

export function courseV3AllowsLanguage(access, language) {
  const policy = access && typeof access === 'object'
    && typeof access.enabled === 'boolean'
    && Array.isArray(access.targetLanguages)
    ? access
    : courseV3AccessPolicy(access);
  const normalized = String(language || '').trim().toLowerCase();
  return policy.enabled === true
    && Boolean(normalized)
    && policy.targetLanguages.includes(normalized);
}

export function courseV3AllowsPair(access, targetLanguage, nativeLanguage) {
  const policy = access && typeof access === 'object'
    && typeof access.enabled === 'boolean'
    && Array.isArray(access.overlayPairs)
    ? access
    : courseV3AccessPolicy(access);
  const key = courseV3OverlayPairKey(targetLanguage, nativeLanguage);
  return policy.enabled === true
    && policy.overlayPairs.some((pair) => (
      courseV3OverlayPairKey(pair?.targetLanguage, pair?.nativeLanguage) === key
    ));
}

export function isCourseV3Plan(plan) {
  return Number(plan?.catalogVersion) === 3 || Number(plan?.schemaVersion) >= 4;
}
