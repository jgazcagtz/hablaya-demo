import {
  courseAudioReleaseReadiness,
  courseAudioSourceSha256,
} from './course-audio.js';
import {
  COURSE_AUDIO_EXPECTED_ASSETS,
  publicCourseAudioReleaseEntry,
  validateCourseAudioReleaseEntry,
} from './course-audio-review.js';
import { auditCourseCatalogV3 } from './course-v3-audit.js';
import {
  applyCourseV3PublishedReviewProjection,
  auditCourseV3ReviewLedger,
  buildCourseV3ReviewSnapshot,
  courseV3PublishedReviewProjection,
} from './course-v3-review.js';

export const COURSE_V3_RELEASE_MATERIALIZER_SCHEMA = 'CourseV3ReleaseMaterializerV1';
const FULL_RELEASE_LANGUAGES = Object.freeze(['en', 'es']);
const FULL_RELEASE_OVERLAY_PAIRS = Object.freeze(['en:es', 'es:en']);
const FULL_RELEASE_AUDIO_ASSETS = COURSE_AUDIO_EXPECTED_ASSETS;
// 240 audited chapter listening assets across EN+ES: 36 foundation chapters
// at 4 listenings plus 48 upper chapters at 2 (120 per language).
const FULL_RELEASE_AUDIO_ASSETS_PER_LANGUAGE = 120;

function uniqueSorted(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value)))].sort();
}

function normalizedLanguages(values) {
  return uniqueSorted((Array.isArray(values) ? values : [])
    .map((value) => String(value || '').trim().toLowerCase())
    .filter(Boolean));
}

function normalizedPairKeys(values) {
  return uniqueSorted((Array.isArray(values) ? values : []).map((pair) => (
    `${String(pair?.targetLanguage || '').trim().toLowerCase()}:${String(pair?.nativeLanguage || '').trim().toLowerCase()}`
  )));
}

function sameValues(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function validIsoInstant(value) {
  if (typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function timestampIssue(value, now) {
  if (!validIsoInstant(value)) return 'invalid_timestamp';
  if (new Date(value).getTime() > new Date(now).getTime() + 5 * 60 * 1000) {
    return 'timestamp_in_future';
  }
  return null;
}

function listeningAssets(catalog) {
  return (Array.isArray(catalog) ? catalog : []).flatMap((pack) => (
    (pack?.chapters || []).flatMap((chapter) => (
      (chapter?.listenings || []).map((asset) => ({ asset, pack, chapter }))
    ))
  ));
}

function auditManifestEntry({ asset, entry, now }, issues) {
  const label = `audio:${asset.id}`;
  const expectedSourceSha256 = courseAudioSourceSha256(asset);
  const durationMs = Number(entry?.durationMs);

  if (!expectedSourceSha256) issues.push(`${label}:source_contract_invalid`);
  const validation = validateCourseAudioReleaseEntry({
    assetId: asset.id,
    entry,
    expectedAsset: asset,
  });
  for (const issue of validation.issues || []) issues.push(`${label}:${issue}`);

  const minDuration = Number(asset?.durationBoundsSeconds?.minSeconds) * 1000;
  const maxDuration = Number(asset?.durationBoundsSeconds?.maxSeconds) * 1000;
  if (!Number.isInteger(durationMs)
    || durationMs <= 0
    || !Number.isFinite(minDuration)
    || !Number.isFinite(maxDuration)
    || durationMs < minDuration
    || durationMs > maxDuration) {
    issues.push(`${label}:duration_out_of_bounds`);
  }
  const reviewedAtIssue = timestampIssue(entry?.reviewedAt, now);
  if (reviewedAtIssue) issues.push(`${label}:reviewed_at_${reviewedAtIssue}`);

  const technicalQa = entry?.technicalQa;
  const technicalLabel = `${label}:technical_qa`;
  const technicalAtIssue = timestampIssue(technicalQa?.checkedAt, now);
  if (technicalAtIssue) issues.push(`${technicalLabel}:checked_at_${technicalAtIssue}`);
  if (validIsoInstant(technicalQa?.checkedAt)
    && validIsoInstant(entry?.reviewedAt)
    && new Date(technicalQa.checkedAt).getTime() > new Date(entry.reviewedAt).getTime()) {
    issues.push(`${technicalLabel}:technical_qa_after_human_review`);
  }
}

/**
 * Stronger than the legacy count gate: validates exact immutable reviewed
 * audio evidence without returning URLs, reviewer IDs, or provider details.
 */
export function auditCourseV3ReleaseAudioEvidence({
  catalog = [],
  audioManifest = null,
  now = new Date().toISOString(),
  expectedAssetCount = FULL_RELEASE_AUDIO_ASSETS,
} = {}) {
  const issues = [];
  const assets = listeningAssets(catalog);
  const expectedIds = assets.map(({ asset }) => String(asset?.id || '')).filter(Boolean);
  const uniqueExpectedIds = new Set(expectedIds);
  const manifestAssets = audioManifest?.assets && typeof audioManifest.assets === 'object'
    && !Array.isArray(audioManifest.assets)
    ? audioManifest.assets
    : {};

  if (!validIsoInstant(now)) issues.push('audio:invalid_audit_timestamp');
  if (audioManifest?.schema !== 'CourseAudioManifestV1') issues.push('audio:invalid_manifest_schema');
  if (audioManifest?.version !== 1) issues.push('audio:invalid_manifest_version');
  if (audioManifest?.status !== 'promoted') issues.push('audio:manifest_not_promoted');
  if (assets.length !== expectedAssetCount || uniqueExpectedIds.size !== expectedAssetCount) {
    issues.push(`audio:expected_${expectedAssetCount}_unique_assets`);
  }
  if (expectedAssetCount === FULL_RELEASE_AUDIO_ASSETS) {
    const languageCounts = Object.fromEntries(FULL_RELEASE_LANGUAGES.map((language) => [
      language,
      assets.filter(({ asset, pack }) => (
        asset?.language === language && pack?.language === language
      )).length,
    ]));
    if (FULL_RELEASE_LANGUAGES.some((language) => (
      languageCounts[language] !== FULL_RELEASE_AUDIO_ASSETS_PER_LANGUAGE
    ))) {
      issues.push('audio:full_en_es_language_coverage_required');
    }
  }
  if (Number(audioManifest?.expectedAssets) !== expectedAssetCount
    || Number(audioManifest?.generatedAssets) !== expectedAssetCount
    || Number(audioManifest?.reviewedAssets) !== expectedAssetCount) {
    issues.push('audio:manifest_counts_incomplete');
  }
  const versions = uniqueSorted((Array.isArray(catalog) ? catalog : [])
    .map((pack) => pack?.contentVersion).filter(Boolean));
  if (versions.length !== 1 || audioManifest?.contentVersion !== versions[0]) {
    issues.push('audio:manifest_content_version_mismatch');
  }

  for (const { asset } of assets) {
    const entry = manifestAssets[asset.id];
    if (!entry) {
      issues.push(`audio:${asset.id}:missing_manifest_entry`);
      continue;
    }
    auditManifestEntry({ asset, entry, now }, issues);
  }
  for (const id of Object.keys(manifestAssets)) {
    if (!uniqueExpectedIds.has(id)) issues.push(`audio:${id}:unexpected_manifest_entry`);
  }

  const uniqueIssues = [...new Set(issues)].sort();
  return {
    schema: 'CourseV3ReleaseAudioEvidenceAuditV1',
    ok: uniqueIssues.length === 0,
    expectedAssets: expectedAssetCount,
    catalogAssets: assets.length,
    manifestAssets: Object.keys(manifestAssets).length,
    reviewedAssets: assets.filter(({ asset }) => (
      manifestAssets[asset.id]?.status === 'audio_reviewed'
    )).length,
    issueCount: uniqueIssues.length,
    issues: uniqueIssues,
  };
}

export function projectCourseV3ReviewedAudioAlignments({
  catalog = [],
  audioManifest,
  audioEvidence,
} = {}) {
  if (audioEvidence?.ok !== true) throw new Error('course_v3_audio_evidence_not_ready');
  const projected = structuredClone(Array.isArray(catalog) ? catalog : []);
  for (const { asset } of listeningAssets(projected)) {
    const entry = audioManifest.assets[asset.id];
    const preparation = asset.transcriptAlignment;
    asset.audio = publicCourseAudioReleaseEntry({
      assetId: asset.id,
      entry,
      expectedAsset: asset,
    });
    asset.transcriptAlignment = {
      schema: 'TranscriptAudioAlignmentV3',
      status: 'verified',
      contentVersion: asset.contentVersion,
      checkedBy: entry.reviewedBy,
      checkedAt: entry.reviewedAt,
      transcriptHash: preparation.transcriptHash,
      transcriptSha256: entry.sourceSha256,
      audioTextHash: preparation.audioTextHash,
      audioSha256: entry.sha256,
      audioUrl: entry.url,
      alignmentSha256: entry.alignmentSha256,
      alignmentUrl: entry.alignmentUrl,
      durationMs: entry.durationMs,
      audioBytes: entry.bytes,
      outputFormat: entry.outputFormat,
      chunkCount: preparation.chunkCount,
      technicalQaEvidenceSha256: entry.technicalQa.evidenceSha256,
      reviewEvidenceSha256: entry.reviewEvidenceSha256,
      assetVersion: entry.assetVersion,
    };
  }
  return projected;
}

function safeAudioReadiness(basic, evidence) {
  const issues = uniqueSorted([
    ...(Array.isArray(basic?.issues) ? basic.issues : []),
    ...(Array.isArray(evidence?.issues) ? evidence.issues : []),
  ]);
  return {
    schema: 'CourseAudioReadinessV1',
    ok: basic?.ok === true && evidence?.ok === true,
    status: basic?.ok === true && evidence?.ok === true ? 'ready' : 'not_ready',
    expectedAssets: Number(basic?.expectedAssets) || 0,
    generatedAssets: Number(basic?.generatedAssets) || 0,
    reviewedAssets: Number(basic?.reviewedAssets) || 0,
    preflightReady: basic?.preflightReady === true,
    voiceProfilesReady: basic?.voiceProfilesReady === true,
    issueCount: issues.length,
    issues,
  };
}

function failedResult({
  stage,
  issues,
  audioReadiness,
  audioEvidence,
  reviewAudit = null,
  reviewEvidence = null,
  strictAudit = null,
}) {
  return {
    schema: COURSE_V3_RELEASE_MATERIALIZER_SCHEMA,
    releaseReady: false,
    stage,
    issues: uniqueSorted(issues),
    catalog: [],
    overlays: [],
    audioReadiness,
    audioEvidence,
    reviewAudit,
    reviewEvidence,
    strictAudit,
  };
}

/**
 * Authoritative Course V3 published materializer. Every output catalog is a
 * clone that passed audio evidence, human review/publisher evidence, immutable
 * alignment projection, and the legacy strict content audit.
 */
export function materializeCourseV3PublishedRelease({
  catalog = [],
  overlays = [],
  audioManifest = null,
  reviewLedger = null,
  voiceReadiness = { ok: false },
  targetLanguages = FULL_RELEASE_LANGUAGES,
  overlayPairs = [
    { targetLanguage: 'en', nativeLanguage: 'es' },
    { targetLanguage: 'es', nativeLanguage: 'en' },
  ],
  releaseTier = 'published',
  now = new Date().toISOString(),
} = {}) {
  const languages = normalizedLanguages(targetLanguages);
  const pairs = normalizedPairKeys(overlayPairs);
  const configurationIssues = [];
  if (!validIsoInstant(now)) configurationIssues.push('release:invalid_audit_timestamp');
  if (releaseTier !== 'published') configurationIssues.push('release:published_tier_required');
  if (!sameValues(languages, FULL_RELEASE_LANGUAGES)) {
    configurationIssues.push('release:full_en_es_language_scope_required');
  }
  if (!sameValues(pairs, FULL_RELEASE_OVERLAY_PAIRS)) {
    configurationIssues.push('release:reciprocal_en_es_overlays_required');
  }

  const basicAudioReadiness = courseAudioReleaseReadiness({
    catalog,
    audioManifest,
    voiceReadiness,
  });
  const audioEvidence = auditCourseV3ReleaseAudioEvidence({
    catalog,
    audioManifest,
    now,
  });
  const audioReadiness = safeAudioReadiness(basicAudioReadiness, audioEvidence);
  if (configurationIssues.length) {
    return failedResult({
      stage: 'configuration',
      issues: configurationIssues,
      audioReadiness,
      audioEvidence,
    });
  }

  let snapshot;
  try {
    snapshot = buildCourseV3ReviewSnapshot({
      catalog,
      overlays,
      audioManifest,
      audioReadiness,
      targetLanguages: languages,
      overlayPairs,
    });
  } catch {
    return failedResult({
      stage: 'snapshot',
      issues: ['release:review_snapshot_invalid'],
      audioReadiness,
      audioEvidence,
    });
  }
  const reviewAudit = auditCourseV3ReviewLedger(snapshot, reviewLedger, {
    now,
    requireComplete: true,
  });
  if (!audioReadiness.ok || !reviewAudit.releaseReady) {
    return failedResult({
      stage: !audioReadiness.ok ? 'audio_evidence' : 'human_review',
      issues: [
        ...(!audioReadiness.ok ? ['release:audio_evidence_not_ready'] : []),
        ...(!reviewAudit.releaseReady ? ['release:human_review_not_ready'] : []),
      ],
      audioReadiness,
      audioEvidence,
      reviewAudit,
      reviewEvidence: {
        contentBundleSha256: snapshot.contentBundleSha256,
        audioBundleSha256: snapshot.audio.bundleSha256,
        projectedScopes: 0,
      },
    });
  }

  let reviewProjection;
  let reviewedMaterial;
  try {
    reviewProjection = courseV3PublishedReviewProjection(snapshot, reviewLedger, { now });
    reviewedMaterial = applyCourseV3PublishedReviewProjection({
      catalog,
      overlays,
      projection: reviewProjection,
    });
  } catch {
    return failedResult({
      stage: 'human_review_projection',
      issues: ['release:human_review_projection_failed'],
      audioReadiness,
      audioEvidence,
      reviewAudit,
    });
  }

  let projectedCatalog;
  try {
    projectedCatalog = projectCourseV3ReviewedAudioAlignments({
      catalog: reviewedMaterial.catalog,
      audioManifest,
      audioEvidence,
    });
  } catch {
    return failedResult({
      stage: 'audio_alignment_projection',
      issues: ['release:audio_alignment_projection_failed'],
      audioReadiness,
      audioEvidence,
      reviewAudit,
    });
  }

  const strictAudit = auditCourseCatalogV3(projectedCatalog, {
    overlays: reviewedMaterial.overlays,
    strictRelease: true,
    maxIssues: 5000,
    targetLanguages: languages,
    overlayPairs,
    releaseTier,
    audioReadiness,
  });
  if (!strictAudit.ok) {
    return failedResult({
      stage: 'strict_content_audit',
      issues: ['release:strict_content_audit_failed'],
      audioReadiness,
      audioEvidence,
      reviewAudit,
      reviewEvidence: {
        contentBundleSha256: reviewProjection.contentBundleSha256,
        audioBundleSha256: reviewProjection.audioBundleSha256,
        publisherAttestationId: reviewProjection.publisherAttestationId,
        projectedScopes: Object.keys(reviewProjection.scopes).length,
      },
      strictAudit,
    });
  }

  return {
    schema: COURSE_V3_RELEASE_MATERIALIZER_SCHEMA,
    releaseReady: true,
    stage: 'ready',
    issues: [],
    catalog: projectedCatalog,
    overlays: reviewedMaterial.overlays,
    audioReadiness,
    audioEvidence,
    reviewAudit,
    reviewEvidence: {
      contentBundleSha256: reviewProjection.contentBundleSha256,
      audioBundleSha256: reviewProjection.audioBundleSha256,
      publisherAttestationId: reviewProjection.publisherAttestationId,
      projectedScopes: Object.keys(reviewProjection.scopes).length,
    },
    strictAudit,
  };
}
