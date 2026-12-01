import {
  auditCourseCatalogV3,
  courseCatalogSummaryV3,
} from './course-v3-audit.js';
import {
  courseV3AccessPolicy,
  courseV3AllowsPair,
  courseV3OverlayPairKey,
} from './course-v3-access.js';
import {
  buildLocaleOverlaysV3,
  getCourseCatalogV3,
} from './course-v3.js';
import {
  courseAudioReleaseReadiness,
  courseVoiceReadiness,
} from './course-audio.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';
import { COURSE_V3_REVIEW_LEDGER } from './course-v3-review-ledger.js';
import { materializeCourseV3PublishedRelease } from './course-v3-release-materializer.js';

const releaseMaterialCache = new Map();

function normalizedPolicy(access) {
  return access && typeof access === 'object'
    && typeof access.enabled === 'boolean'
    && Array.isArray(access.targetLanguages)
    && Array.isArray(access.overlayPairs)
    ? access
    : courseV3AccessPolicy(access);
}

function releaseSelectionKey(access, audioReadiness = null) {
  const languages = [...new Set(access.targetLanguages)]
    .map((language) => String(language || '').trim().toLowerCase())
    .sort();
  const pairs = [...new Set(access.overlayPairs.map((pair) => (
    courseV3OverlayPairKey(pair?.targetLanguage, pair?.nativeLanguage)
  )))]
    .sort();
  const releaseTier = String(access.releaseTier || 'published').trim().toLowerCase();
  return JSON.stringify({
    languages,
    pairs,
    releaseTier,
    audioManifestVersion: COURSE_V3_AUDIO_MANIFEST.version,
    audioManifestStatus: COURSE_V3_AUDIO_MANIFEST.status,
    audioGeneratedAssets: audioReadiness?.generatedAssets || 0,
    audioReviewedAssets: audioReadiness?.reviewedAssets || 0,
    voiceProfilesReady: audioReadiness?.voiceProfilesReady === true,
    linguistAttestations: COURSE_V3_REVIEW_LEDGER.linguistAttestations?.length || 0,
    publisherAttestations: COURSE_V3_REVIEW_LEDGER.publisherAttestations?.length || 0,
  });
}

function selectedSourceMaterial(policy) {
  const targetLanguages = [...new Set(policy.targetLanguages)];
  const pairIds = new Set(policy.overlayPairs.map((pair) => (
    courseV3OverlayPairKey(pair?.targetLanguage, pair?.nativeLanguage)
  )));
  return {
    targetLanguages,
    catalog: getCourseCatalogV3().filter(
      (pack) => targetLanguages.includes(pack.language),
    ),
    overlays: buildLocaleOverlaysV3().filter((overlay) => pairIds.has(
      courseV3OverlayPairKey(overlay.targetLanguage, overlay.nativeLanguage),
    )),
  };
}

function materializerIssues(material) {
  return [...new Set([
    ...(Array.isArray(material?.issues) ? material.issues : []),
    ...(Array.isArray(material?.audioReadiness?.issues)
      ? material.audioReadiness.issues
      : []),
    ...(Array.isArray(material?.audioEvidence?.issues) ? material.audioEvidence.issues : []),
    ...(Array.isArray(material?.reviewAudit?.issues) ? material.reviewAudit.issues : []),
    ...(Array.isArray(material?.strictAudit?.issues) ? material.strictAudit.issues : []),
  ].map((issue) => String(issue || '').trim()).filter(Boolean))].sort();
}

/**
 * Projects a materializer result onto the established strict-audit response
 * contract without falling back to auditing unreviewed source records.
 */
export function courseV3PublishedMaterialAudit(material, {
  catalog = [],
  overlays = [],
  access = {},
  maxIssues = 25,
} = {}) {
  if (material?.releaseReady === true && material?.strictAudit?.ok === true) {
    return material.strictAudit;
  }
  const allIssues = materializerIssues(material);
  if (!allIssues.length) allIssues.push('release:materializer_not_ready');
  const issueCounts = {};
  for (const issue of allIssues) {
    const category = issue.split(':').at(-1) || 'unknown_issue';
    issueCounts[category] = (issueCounts[category] || 0) + 1;
  }
  const storedIssueLimit = Math.max(0, Math.floor(Number(maxIssues) || 0));
  return {
    ok: false,
    mode: 'strict-release',
    releaseTier: 'published',
    releaseStage: String(material?.stage || 'not_ready'),
    summary: courseCatalogSummaryV3(catalog, overlays),
    expected: material?.strictAudit?.expected || {},
    targetLanguages: [...new Set(access?.targetLanguages || [])],
    overlayPairs: Array.isArray(access?.overlayPairs) ? access.overlayPairs : [],
    issueCount: allIssues.length,
    issueCounts: Object.fromEntries(
      Object.entries(issueCounts).sort((left, right) => (
        right[1] - left[1] || left[0].localeCompare(right[0])
      )),
    ),
    issues: allIssues.slice(0, storedIssueLimit),
    truncated: allIssues.length > storedIssueLimit,
  };
}

/**
 * Returns the only catalog/overlay objects that may be learner-visible in a
 * release-mode process. Published releases are reviewed projections; the
 * legacy AI-beta tier remains available solely to non-production review tools.
 */
export function courseV3RuntimeReleaseMaterial(access = courseV3AccessPolicy()) {
  const policy = normalizedPolicy(access);
  if (!policy.enabled || policy.mode !== 'release') {
    return {
      schema: 'CourseV3RuntimeReleaseMaterialV1',
      releaseReady: false,
      stage: !policy.enabled ? 'off' : 'release_mode_required',
      catalog: [],
      overlays: [],
      audit: {
        ok: false,
        mode: !policy.enabled ? 'off' : String(policy.mode || 'off'),
        issueCount: 1,
        issues: [!policy.enabled ? 'course_v3_unavailable' : 'course_v3_release_mode_required'],
      },
    };
  }

  const source = selectedSourceMaterial(policy);
  const voiceReadiness = courseVoiceReadiness({ languages: source.targetLanguages });
  const audioReadiness = courseAudioReleaseReadiness({
    catalog: source.catalog,
    audioManifest: COURSE_V3_AUDIO_MANIFEST,
    voiceReadiness,
  });
  const key = releaseSelectionKey(policy, audioReadiness);
  if (releaseMaterialCache.has(key)) return releaseMaterialCache.get(key);

  if (String(policy.releaseTier || 'published').trim().toLowerCase() === 'ai_beta') {
    const audit = auditCourseCatalogV3(source.catalog, {
      overlays: source.overlays,
      strictRelease: true,
      maxIssues: 25,
      targetLanguages: source.targetLanguages,
      overlayPairs: policy.overlayPairs,
      releaseTier: 'ai_beta',
      audioReadiness,
    });
    const internalMaterial = {
      schema: 'CourseV3RuntimeReleaseMaterialV1',
      releaseReady: audit.ok,
      stage: audit.ok ? 'internal_review' : 'internal_review_audit',
      catalog: audit.ok ? source.catalog : [],
      overlays: audit.ok ? source.overlays : [],
      audioReadiness,
      audit,
    };
    releaseMaterialCache.set(key, internalMaterial);
    return internalMaterial;
  }

  const material = materializeCourseV3PublishedRelease({
    catalog: source.catalog,
    overlays: source.overlays,
    audioManifest: COURSE_V3_AUDIO_MANIFEST,
    reviewLedger: COURSE_V3_REVIEW_LEDGER,
    voiceReadiness,
    targetLanguages: source.targetLanguages,
    overlayPairs: policy.overlayPairs,
    releaseTier: policy.releaseTier || 'published',
  });
  const publishedMaterial = {
    ...material,
    audit: courseV3PublishedMaterialAudit(material, {
      catalog: source.catalog,
      overlays: source.overlays,
      access: policy,
      maxIssues: 25,
    }),
  };
  releaseMaterialCache.set(key, publishedMaterial);
  return publishedMaterial;
}

/**
 * Re-runs the complete strict audit once per server process and release slice.
 * The production build already runs this audit before emitting assets; this
 * runtime check prevents a manually flipped review status or promoted preview
 * deployment from making incomplete course material learner-visible.
 */
export function courseV3RuntimeReleaseAudit(access = courseV3AccessPolicy()) {
  const policy = normalizedPolicy(access);
  if (!policy.enabled) {
    return {
      ok: false,
      mode: 'off',
      issueCount: 1,
      issues: ['course_v3_unavailable'],
    };
  }
  if (policy.mode === 'preview') {
    return {
      ok: true,
      mode: 'preview',
      issueCount: 0,
      issues: [],
    };
  }
  if (policy.mode !== 'release') {
    return {
      ok: false,
      mode: String(policy.mode || 'off'),
      issueCount: 1,
      issues: ['course_v3_release_mode_required'],
    };
  }

  return courseV3RuntimeReleaseMaterial(policy).audit;
}

export function courseV3RuntimePairAvailable(
  access,
  targetLanguage,
  nativeLanguage,
) {
  const policy = normalizedPolicy(access);
  if (!courseV3AllowsPair(policy, targetLanguage, nativeLanguage)) return false;
  if (policy.mode === 'preview') return true;
  return policy.mode === 'release' && courseV3RuntimeReleaseAudit(policy).ok;
}

/**
 * Credit is stricter than visibility. Preview catalogs remain browseable, but
 * only a release-mode pair that passed the attested strict audit may write
 * Course V3 progress or mastery evidence.
 */
export function courseV3RuntimeReleaseEligible(
  access,
  targetLanguage,
  nativeLanguage,
) {
  const policy = normalizedPolicy(access);
  return policy.mode === 'release'
    && courseV3RuntimePairAvailable(policy, targetLanguage, nativeLanguage);
}
