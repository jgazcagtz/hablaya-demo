import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { courseAudioSourceSha256 } from './course-audio.js';

// Chapter dialogue listenings across en+es: 36 foundation chapters x 4 plus
// 48 upper chapters x 2. Exercise stimulus assets ride along in the generation
// plan but release evidence is keyed to the chapter dialogue inventory.
export const COURSE_AUDIO_EXPECTED_ASSETS = 240;
export const COURSE_AUDIO_REVIEW_PACKET_SCHEMA = 'CourseAudioReviewPacketV1';
export const COURSE_AUDIO_HUMAN_REVIEW_SCHEMA = 'CourseAudioHumanReviewV1';
export const COURSE_AUDIO_REVIEW_LEDGER_SCHEMA = 'CourseAudioReviewLedgerV1';
export const COURSE_AUDIO_TECHNICAL_QA_SCHEMA = 'CourseAudioTechnicalQaV1';
export const COURSE_AUDIO_PRIVATE_MANIFEST_SCHEMA = 'CourseAudioManifestV1';
export const COURSE_AUDIO_PUBLIC_MANIFEST_SCHEMA = 'CourseAudioPublicManifestV1';
export const COURSE_AUDIO_OUTPUT_FORMAT = 'mp3_44100_128';

export const COURSE_AUDIO_HUMAN_CHECKS = Object.freeze([
  'script_match',
  'naturalness',
  'pronunciation',
  'natural_pronunciation',
  'natural_prosody',
  'voice_distinctness',
  'clear_ab_differentiation',
  'complete_no_truncation',
  'no_spoken_labels',
  'no_artifacts',
]);

export const COURSE_AUDIO_TECHNICAL_CHECKS = Object.freeze([
  'source_sha256_verified',
  'audio_sha256_verified',
  'alignment_sha256_verified',
  'alignment_binding_verified',
  'duration_verified',
  'decode_verified',
  'voice_segments_verified',
  'not_silent',
  'no_severe_clipping',
  'silence_bounds_verified',
  'immutable_urls_verified',
  'provider_metadata_absent',
]);
const HASH_PATTERN = /^[a-f0-9]{64}$/u;
const OPAQUE_REVIEWER_PATTERN = /^rvw_[a-z0-9][a-z0-9_-]{7,123}$/u;
const SAFE_KEY_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{7,127}$/u;
const SAFE_PROFILE_PATTERN = /^course_(en|es)_[ab]$/u;
const ALLOWED_COMPETENCE = new Set(['native', 'cefr_c2', 'professional_linguist']);
const MAX_REVIEW_CLOCK_SKEW_MS = 5 * 60 * 1000;

export class CourseAudioReviewError extends Error {
  constructor(code) {
    super(String(code || 'course_audio_review_failed'));
    this.name = 'CourseAudioReviewError';
    this.code = String(code || 'course_audio_review_failed');
  }
}

function reviewError(code) {
  return new CourseAudioReviewError(code);
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, stableValue(value[key])]),
  );
}

export function stableCourseAudioReviewJson(value) {
  return JSON.stringify(stableValue(value));
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function bytes(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  throw reviewError('course_audio_review_bytes_required');
}

function isSha256(value) {
  return HASH_PATTERN.test(String(value || '').trim().toLowerCase());
}

function isoTimestamp(value) {
  const normalized = String(value || '').trim();
  const milliseconds = Date.parse(normalized);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === normalized
    ? normalized
    : '';
}

function safeRelativeFile(value) {
  const normalized = String(value || '').replaceAll('\\', '/').trim();
  return Boolean(
    normalized
    && !normalized.startsWith('/')
    && !/^[a-z]:/iu.test(normalized)
    && !normalized.split('/').includes('..')
  );
}

function forbiddenMetadataKey(key) {
  const compact = String(key || '').toLowerCase().replace(/[^a-z0-9]/gu, '');
  return compact.includes('elevenlabs') || new Set([
    'voiceid',
    'voiceids',
    'providervoiceid',
    'providervoiceids',
    'providerid',
    'providerids',
    'apikey',
    'authorization',
  ]).has(compact);
}

function providerMetadataIssues(value, path = 'root', issues = []) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => providerMetadataIssues(entry, `${path}[${index}]`, issues));
    return issues;
  }
  if (!value || typeof value !== 'object') return issues;
  for (const [key, entry] of Object.entries(value)) {
    if (forbiddenMetadataKey(key)) issues.push(`provider_metadata_key:${path}.${key}`);
    providerMetadataIssues(entry, `${path}.${key}`, issues);
  }
  return issues;
}

function assertSecretsAbsent(value, secrets = []) {
  const serialized = stableCourseAudioReviewJson(value);
  const leak = (Array.isArray(secrets) ? secrets : [])
    .map((secret) => String(secret || ''))
    .filter((secret) => secret.length >= 4)
    .find((secret) => serialized.includes(secret));
  if (leak) throw reviewError('course_audio_secret_detected');
  const issues = providerMetadataIssues(value);
  if (issues.length) throw reviewError(issues[0]);
}

function urlIsImmutable(value, hash) {
  const raw = String(value || '').trim();
  if (!raw || !isSha256(hash) || !raw.includes(String(hash).toLowerCase())) return false;
  if (raw.startsWith('//') || (!raw.startsWith('/') && !raw.startsWith('https://'))) return false;
  try {
    const parsed = new URL(raw, 'https://self.hablaya.app');
    return parsed.protocol === 'https:'
      && !parsed.username
      && !parsed.password
      && !parsed.search
      && !parsed.hash;
  } catch {
    return false;
  }
}

function immutableBase(value) {
  const base = String(value || '/course-v3/audio').replace(/\/+$/u, '').trim();
  if (!base || base.startsWith('//') || (!base.startsWith('/') && !base.startsWith('https://'))) {
    throw reviewError('invalid_course_audio_immutable_base_url');
  }
  const parsed = new URL(base, 'https://self.hablaya.app');
  if (parsed.protocol !== 'https:' || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw reviewError('invalid_course_audio_immutable_base_url');
  }
  return base;
}

function pathPart(value, code) {
  const normalized = String(value || '').trim();
  if (!/^[a-z0-9][a-z0-9._-]*$/iu.test(normalized)) throw reviewError(code);
  return encodeURIComponent(normalized);
}

export function courseAudioImmutableUrls({
  baseUrl = '/course-v3/audio',
  contentVersion,
  assetId,
  language,
  level,
  audioSha256,
  alignmentSha256,
} = {}) {
  if (!isSha256(audioSha256) || !isSha256(alignmentSha256)) {
    throw reviewError('invalid_course_audio_immutable_url_hash');
  }
  const prefix = [
    immutableBase(baseUrl),
    pathPart(contentVersion, 'invalid_course_audio_content_version'),
    pathPart(language, 'invalid_course_audio_language'),
    pathPart(level, 'invalid_course_audio_level'),
    pathPart(assetId, 'invalid_course_audio_asset_id'),
  ].join('/');
  return {
    audioUrl: `${prefix}/${audioSha256}.mp3`,
    alignmentUrl: `${prefix}/${audioSha256}.${alignmentSha256}.alignment.json`,
  };
}

function flattenCatalog(catalog) {
  return (Array.isArray(catalog) ? catalog : []).flatMap((pack) => (
    (pack?.chapters || []).flatMap((chapter) => (
      (chapter?.listenings || []).map((listening) => ({
        ...listening,
        language: listening?.language || pack?.language,
        level: listening?.level || pack?.level,
        contentVersion: listening?.contentVersion || pack?.contentVersion,
      }))
    ))
  ));
}

function checkAlignment(alignment, { artifact, planAsset, sourceSha256 }) {
  if (alignment?.schema !== 'CourseAudioAlignmentV1') {
    throw reviewError(`invalid_course_audio_alignment_schema:${artifact.assetId}`);
  }
  const required = {
    assetId: artifact.assetId,
    language: planAsset.language,
    sourceHash: planAsset.sourceHash,
    sourceSha256,
    planHash: planAsset.planHash,
    audioSha256: artifact.audioSha256,
  };
  for (const [key, expected] of Object.entries(required)) {
    if (String(alignment?.[key] || '') !== String(expected || '')) {
      throw reviewError(`course_audio_alignment_binding_mismatch:${artifact.assetId}:${key}`);
    }
  }
  if (!Number.isInteger(Number(alignment.durationMs))
    || Number(alignment.durationMs) !== Number(artifact.durationMs)) {
    throw reviewError(`course_audio_alignment_duration_mismatch:${artifact.assetId}`);
  }
  const characters = alignment?.alignment?.characters;
  const starts = alignment?.alignment?.characterStartTimesSeconds;
  const ends = alignment?.alignment?.characterEndTimesSeconds;
  if (!Array.isArray(characters) || !characters.length
    || !Array.isArray(starts) || !Array.isArray(ends)
    || starts.length !== characters.length || ends.length !== characters.length) {
    throw reviewError(`course_audio_alignment_incomplete:${artifact.assetId}`);
  }
  for (let index = 0; index < characters.length; index += 1) {
    const start = Number(starts[index]);
    const end = Number(ends[index]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start
      || (index > 0 && start < Number(starts[index - 1]))) {
      throw reviewError(`course_audio_alignment_invalid_timing:${artifact.assetId}`);
    }
  }

  const expectedTurns = (planAsset?.chunks || []).flatMap((chunk) => chunk?.inputs || []);
  const segments = Array.isArray(alignment?.voiceSegments) ? alignment.voiceSegments : [];
  if (segments.length !== expectedTurns.length) {
    throw reviewError(`course_audio_voice_segments_incomplete:${artifact.assetId}`);
  }
  for (let index = 0; index < expectedTurns.length; index += 1) {
    const expected = expectedTurns[index];
    const observed = segments[index];
    if (String(observed?.turnId || '') !== String(expected?.turnId || '')
      || String(observed?.voiceProfile || '') !== String(expected?.voiceProfile || '')
      || !SAFE_PROFILE_PATTERN.test(String(observed?.voiceProfile || ''))) {
      throw reviewError(`course_audio_voice_segment_binding_mismatch:${artifact.assetId}`);
    }
  }
  return segments.map((segment) => String(segment.voiceProfile));
}

function technicalQaCanonical(technicalQa) {
  const { evidenceSha256: _evidenceSha256, ...canonical } = technicalQa || {};
  return canonical;
}

export function courseAudioTechnicalQaEvidenceSha256(technicalQa) {
  return sha256(stableCourseAudioReviewJson(technicalQaCanonical(technicalQa)));
}

export function validateCourseAudioTechnicalQa({ technicalQa, expected = {} } = {}) {
  const issues = [];
  const qa = technicalQa && typeof technicalQa === 'object' ? technicalQa : {};
  if (qa.schema !== COURSE_AUDIO_TECHNICAL_QA_SCHEMA) issues.push('technical_qa_invalid_schema');
  if (qa.status !== 'passed') issues.push('technical_qa_not_passed');
  const bindings = [
    ['assetId', expected.assetId],
    ['sourceSha256', expected.sourceSha256],
    ['audioSha256', expected.audioSha256],
    ['alignmentSha256', expected.alignmentSha256],
    ['audioUrl', expected.audioUrl],
    ['alignmentUrl', expected.alignmentUrl],
  ];
  for (const [key, expectedValue] of bindings) {
    const actual = String(qa?.[key] || '');
    if (!actual || (expectedValue != null && actual !== String(expectedValue))) {
      issues.push(`technical_qa_binding_mismatch:${key}`);
    }
  }
  for (const key of ['sourceSha256', 'audioSha256', 'alignmentSha256']) {
    if (!isSha256(qa?.[key])) issues.push(`technical_qa_invalid_hash:${key}`);
  }
  if (!urlIsImmutable(qa.audioUrl, qa.audioSha256)) issues.push('technical_qa_audio_url_not_immutable');
  if (!urlIsImmutable(qa.alignmentUrl, qa.alignmentSha256)) {
    issues.push('technical_qa_alignment_url_not_immutable');
  }
  if (qa.outputFormat !== COURSE_AUDIO_OUTPUT_FORMAT) issues.push('technical_qa_output_format_mismatch');
  if (qa.codec !== 'mp3') issues.push('technical_qa_codec_mismatch');
  if (Number(qa.sampleRateHz) !== 44_100) issues.push('technical_qa_sample_rate_mismatch');
  if (![1, 2].includes(Number(qa.channels))) issues.push('technical_qa_channels_invalid');
  if (Number(qa.bitRateBps) !== 128_000) issues.push('technical_qa_bitrate_mismatch');
  if (!Number.isInteger(Number(qa.bytes)) || Number(qa.bytes) <= 0
    || (expected.bytes != null && Number(qa.bytes) !== Number(expected.bytes))) {
    issues.push('technical_qa_bytes_mismatch');
  }
  const declaredDurationMs = Number(qa.declaredDurationMs);
  const probedDurationMs = Number(qa.probedDurationMs);
  if (!Number.isInteger(declaredDurationMs) || declaredDurationMs <= 0
    || (expected.declaredDurationMs != null
      && declaredDurationMs !== Number(expected.declaredDurationMs))) {
    issues.push('technical_qa_declared_duration_mismatch');
  }
  const durationToleranceMs = Math.max(250, Math.ceil(declaredDurationMs * 0.01));
  if (!Number.isInteger(probedDurationMs) || probedDurationMs <= 0
    || Math.abs(probedDurationMs - declaredDurationMs) > durationToleranceMs) {
    issues.push('technical_qa_probed_duration_mismatch');
  }
  const peakDbfs = Number(qa.peakDbfs);
  const rmsDbfs = Number(qa.rmsDbfs);
  const clippedSampleRatio = Number(qa.clippedSampleRatio);
  const leadingSilenceMs = Number(qa.leadingSilenceMs);
  const trailingSilenceMs = Number(qa.trailingSilenceMs);
  const analyzedSamples = Number(qa.analyzedSamples);
  if (!Number.isFinite(peakDbfs) || peakDbfs > 0 || peakDbfs < -30) {
    issues.push('technical_qa_peak_dbfs_out_of_range');
  }
  if (!Number.isFinite(rmsDbfs) || rmsDbfs > -3 || rmsDbfs < -45
    || (Number.isFinite(peakDbfs) && rmsDbfs > peakDbfs)) {
    issues.push('technical_qa_rms_dbfs_out_of_range');
  }
  if (!Number.isFinite(clippedSampleRatio)
    || clippedSampleRatio < 0 || clippedSampleRatio > 0.001) {
    issues.push('technical_qa_clipping_ratio_out_of_range');
  }
  if (!Number.isInteger(leadingSilenceMs) || leadingSilenceMs < 0
    || leadingSilenceMs > Math.min(1_500, Math.floor(probedDurationMs * 0.15))) {
    issues.push('technical_qa_leading_silence_out_of_range');
  }
  if (!Number.isInteger(trailingSilenceMs) || trailingSilenceMs < 0
    || trailingSilenceMs > Math.min(2_000, Math.floor(probedDurationMs * 0.2))) {
    issues.push('technical_qa_trailing_silence_out_of_range');
  }
  const minimumAnalyzedSamples = Math.max(1, Math.floor(
    (Number(qa.sampleRateHz) * (probedDurationMs / 1000)) * 0.5,
  ));
  if (!Number.isInteger(analyzedSamples) || analyzedSamples < minimumAnalyzedSamples) {
    issues.push('technical_qa_analyzed_samples_insufficient');
  }
  if (!isoTimestamp(qa.checkedAt)) issues.push('technical_qa_invalid_timestamp');
  for (const check of COURSE_AUDIO_TECHNICAL_CHECKS) {
    if (qa?.checks?.[check] !== true) issues.push(`technical_qa_missing_check:${check}`);
  }
  const evidence = String(qa.evidenceSha256 || '');
  if (!isSha256(evidence) || evidence !== courseAudioTechnicalQaEvidenceSha256(qa)) {
    issues.push('technical_qa_evidence_hash_mismatch');
  }
  issues.push(...providerMetadataIssues(qa));
  return { ok: issues.length === 0, issues: [...new Set(issues)] };
}

function reviewUnsigned(review) {
  const { signature: _signature, ...unsigned } = review || {};
  return unsigned;
}

function signatureDigest(review, secret) {
  return createHmac('sha256', secret)
    .update(stableCourseAudioReviewJson(reviewUnsigned(review)), 'utf8')
    .digest('hex');
}

export function signCourseAudioHumanReview(review, { keyId, secret } = {}) {
  const normalizedKeyId = String(keyId || '').trim();
  const normalizedSecret = String(secret || '');
  if (!SAFE_KEY_ID_PATTERN.test(normalizedKeyId)) throw reviewError('invalid_audio_review_key_id');
  if (normalizedSecret.length < 32) throw reviewError('audio_review_signing_secret_too_short');
  const unsigned = reviewUnsigned(review);
  return {
    ...unsigned,
    signature: {
      algorithm: 'hmac-sha256',
      keyId: normalizedKeyId,
      value: signatureDigest(unsigned, normalizedSecret),
    },
  };
}

export function verifyCourseAudioHumanReviewSignature(review, { signingKeys = {} } = {}) {
  const signature = review?.signature;
  if (signature?.algorithm !== 'hmac-sha256'
    || !SAFE_KEY_ID_PATTERN.test(String(signature?.keyId || ''))
    || !isSha256(signature?.value)) return false;
  const secret = signingKeys instanceof Map
    ? signingKeys.get(signature.keyId)
    : signingKeys?.[signature.keyId];
  if (String(secret || '').length < 32) return false;
  const expected = Buffer.from(signatureDigest(review, String(secret)), 'hex');
  const observed = Buffer.from(String(signature.value), 'hex');
  return expected.length === observed.length && timingSafeEqual(expected, observed);
}

function humanReviewIssues(review, { candidate, packet, now, signingKeys, verifySignature = true }) {
  const issues = [];
  if (review?.schema !== COURSE_AUDIO_HUMAN_REVIEW_SCHEMA) issues.push('human_review_invalid_schema');
  if (String(review?.packetId || '') !== String(packet?.packetId || '')) {
    issues.push('human_review_packet_mismatch');
  }
  for (const [key, expected] of [
    ['assetId', candidate?.assetId],
    ['sourceSha256', candidate?.sourceSha256],
    ['audioSha256', candidate?.audioSha256],
    ['alignmentSha256', candidate?.alignmentSha256],
  ]) {
    if (String(review?.[key] || '') !== String(expected || '')) {
      issues.push(`human_review_stale_binding:${key}`);
    }
  }
  if (!OPAQUE_REVIEWER_PATTERN.test(String(review?.reviewerId || ''))) {
    issues.push('human_review_invalid_reviewer_id');
  }
  if (review?.reviewRole !== 'native_audio_reviewer') issues.push('human_review_invalid_role');
  if ((candidate?.language && review?.languageCompetence?.language !== candidate.language)
    || !ALLOWED_COMPETENCE.has(review?.languageCompetence?.proficiency)
    || review?.languageCompetence?.attested !== true) {
    issues.push('human_review_language_competence_invalid');
  }
  const reviewedAt = isoTimestamp(review?.reviewedAt);
  const exportedAt = Date.parse(String(packet?.exportedAt || ''));
  const reviewedMilliseconds = Date.parse(reviewedAt);
  const nowMilliseconds = now instanceof Date ? now.getTime() : Number(now);
  if (!reviewedAt
    || !Number.isFinite(exportedAt)
    || reviewedMilliseconds < exportedAt
    || !Number.isFinite(nowMilliseconds)
    || reviewedMilliseconds > nowMilliseconds + MAX_REVIEW_CLOCK_SKEW_MS) {
    issues.push('human_review_invalid_timestamp');
  }
  if (!['approved', 'rejected'].includes(review?.status)) issues.push('human_review_invalid_status');
  for (const check of COURSE_AUDIO_HUMAN_CHECKS) {
    if (typeof review?.checks?.[check] !== 'boolean') {
      issues.push(`human_review_missing_check:${check}`);
    }
  }
  const unresolvedIssues = Array.isArray(review?.unresolvedIssues)
    ? review.unresolvedIssues.map((issue) => String(issue || '').trim()).filter(Boolean)
    : null;
  if (!unresolvedIssues) issues.push('human_review_issues_required');
  if (review?.status === 'approved') {
    if (COURSE_AUDIO_HUMAN_CHECKS.some((check) => review?.checks?.[check] !== true)) {
      issues.push('human_review_approval_checks_failed');
    }
    if (unresolvedIssues?.length) issues.push('human_review_approval_has_unresolved_issues');
  }
  if (verifySignature && !verifyCourseAudioHumanReviewSignature(review, { signingKeys })) {
    issues.push('human_review_invalid_signature');
  } else if (!verifySignature) {
    const signature = review?.signature;
    if (signature?.algorithm !== 'hmac-sha256'
      || !SAFE_KEY_ID_PATTERN.test(String(signature?.keyId || ''))
      || !isSha256(signature?.value)) issues.push('human_review_invalid_signature_shape');
  }
  issues.push(...providerMetadataIssues(review));
  return [...new Set(issues)];
}

export function validateCourseAudioHumanReview({
  review,
  packet,
  candidate,
  now = new Date(),
  signingKeys = {},
  verifySignature = true,
} = {}) {
  const issues = humanReviewIssues(review, {
    candidate,
    packet,
    now,
    signingKeys,
    verifySignature,
  });
  return { ok: issues.length === 0, issues };
}

function packetIdentity(packet) {
  return {
    schema: COURSE_AUDIO_REVIEW_PACKET_SCHEMA,
    contentVersion: packet?.contentVersion,
    expectedAssetCount: packet?.expectedAssetCount,
    generatedAssetCount: packet?.generatedAssetCount,
    exportedAt: packet?.exportedAt,
    status: packet?.status,
    technicalSummary: packet?.technicalSummary,
    assets: (packet?.assets || []).map((asset) => ({
      assetId: asset.assetId,
      language: asset.language,
      level: asset.level,
      sourceHash: asset.sourceHash,
      sourceSha256: asset.sourceSha256,
      audioSha256: asset.audioSha256,
      alignmentSha256: asset.alignmentSha256,
      durationMs: asset.durationMs,
      bytes: asset.bytes,
      outputFormat: asset.outputFormat,
      audioUrl: asset.audioUrl,
      alignmentUrl: asset.alignmentUrl,
      technicalQaEvidenceSha256: asset.technicalQa?.evidenceSha256,
    })),
  };
}

export function courseAudioReviewPacketId(packet) {
  return sha256(stableCourseAudioReviewJson(packetIdentity(packet)));
}

export function buildCourseAudioReviewPacket({
  catalog = [],
  generationPlan,
  generationResult,
  materializedArtifacts = [],
  expectedAssetCount = COURSE_AUDIO_EXPECTED_ASSETS,
  immutableBaseUrl = '/course-v3/audio',
  exportedAt = new Date().toISOString(),
  forbiddenSecrets = [],
} = {}) {
  if (generationPlan?.schema !== 'CourseAudioGenerationPlanV1') {
    throw reviewError('invalid_course_audio_generation_plan');
  }
  if (generationResult?.schema !== 'CourseAudioGenerationResultV1'
    || generationResult?.mode !== 'executed'
    || generationResult?.reviewStatus !== 'human_review_required') {
    throw reviewError('invalid_course_audio_generation_result');
  }
  if (!isoTimestamp(exportedAt)) throw reviewError('invalid_course_audio_packet_timestamp');
  if (!Number.isInteger(expectedAssetCount) || expectedAssetCount <= 0) {
    throw reviewError('invalid_course_audio_expected_asset_count');
  }
  const listenings = flattenCatalog(catalog);
  const contentVersions = [...new Set(listenings.map((asset) => asset.contentVersion).filter(Boolean))];
  if (contentVersions.length !== 1) throw reviewError('course_audio_content_version_ambiguous');
  const listeningById = new Map(listenings.map((asset) => [asset.id, asset]));
  const planById = new Map((generationPlan.assets || []).map((asset) => [asset.assetId, asset]));
  const resultArtifacts = Array.isArray(generationResult.artifacts) ? generationResult.artifacts : [];
  const materializedById = new Map(materializedArtifacts.map((asset) => [asset.assetId, asset]));
  if (new Set(resultArtifacts.map((asset) => asset.assetId)).size !== resultArtifacts.length
    || new Set(materializedArtifacts.map((asset) => asset.assetId)).size !== materializedArtifacts.length) {
    throw reviewError('duplicate_course_audio_artifact');
  }
  const planIds = [...planById.keys()].sort();
  const resultIds = resultArtifacts.map((asset) => asset.assetId).sort();
  if (stableCourseAudioReviewJson(planIds) !== stableCourseAudioReviewJson(resultIds)
    || Number(generationResult.assetsGenerated) !== resultArtifacts.length) {
    throw reviewError('course_audio_generation_inventory_mismatch');
  }

  const observedProfiles = new Set();
  const assets = resultArtifacts.map((artifact) => {
    const assetId = String(artifact?.assetId || '');
    const planAsset = planById.get(assetId);
    const listening = listeningById.get(assetId);
    const materialized = materializedById.get(assetId);
    if (!planAsset || !listening || !materialized) {
      throw reviewError(`course_audio_review_source_missing:${assetId}`);
    }
    const sourceSha256 = courseAudioSourceSha256(listening);
    if (!isSha256(sourceSha256)
      || String(planAsset.sourceSha256 || '') !== sourceSha256
      || String(artifact.sourceSha256 || '') !== sourceSha256) {
      throw reviewError(`course_audio_source_sha256_mismatch:${assetId}`);
    }
    if (String(planAsset.sourceHash || '') !== String(listening?.transcriptAlignment?.transcriptHash || '')) {
      throw reviewError(`course_audio_legacy_source_hash_mismatch:${assetId}`);
    }
    const audioBytes = bytes(materialized.audioBytes);
    const alignmentBytes = bytes(materialized.alignmentBytes);
    if (sha256(audioBytes) !== String(artifact.audioSha256 || '')) {
      throw reviewError(`course_audio_audio_sha256_mismatch:${assetId}`);
    }
    if (sha256(alignmentBytes) !== String(artifact.alignmentSha256 || '')) {
      throw reviewError(`course_audio_alignment_sha256_mismatch:${assetId}`);
    }
    let alignment;
    try {
      alignment = JSON.parse(alignmentBytes.toString('utf8'));
    } catch {
      throw reviewError(`course_audio_alignment_json_invalid:${assetId}`);
    }
    assertSecretsAbsent(alignment, forbiddenSecrets);
    for (const profile of checkAlignment(alignment, { artifact, planAsset, sourceSha256 })) {
      observedProfiles.add(profile);
    }
    if (!safeRelativeFile(artifact.audioFile) || !safeRelativeFile(artifact.alignmentFile)) {
      throw reviewError(`course_audio_artifact_file_invalid:${assetId}`);
    }
    const urls = courseAudioImmutableUrls({
      baseUrl: immutableBaseUrl,
      contentVersion: contentVersions[0],
      assetId,
      language: planAsset.language,
      level: planAsset.level,
      audioSha256: artifact.audioSha256,
      alignmentSha256: artifact.alignmentSha256,
    });
    const technicalQa = materialized.technicalQa;
    const technical = validateCourseAudioTechnicalQa({
      technicalQa,
      expected: {
        assetId,
        sourceSha256,
        audioSha256: artifact.audioSha256,
        alignmentSha256: artifact.alignmentSha256,
        audioUrl: urls.audioUrl,
        alignmentUrl: urls.alignmentUrl,
        bytes: audioBytes.length,
        declaredDurationMs: artifact.durationMs,
      },
    });
    if (!technical.ok) throw reviewError(`${technical.issues[0]}:${assetId}`);
    const transcript = (planAsset.chunks || []).flatMap((chunk) => (
      (chunk?.inputs || []).map((turn) => ({
        turnId: turn.turnId,
        voiceProfile: turn.voiceProfile,
        text: turn.text,
      }))
    ));
    const candidate = {
      assetId,
      language: planAsset.language,
      level: planAsset.level,
      sourceHash: planAsset.sourceHash,
      sourceSha256,
      audioSha256: artifact.audioSha256,
      alignmentSha256: artifact.alignmentSha256,
      durationMs: Number(technicalQa.declaredDurationMs),
      bytes: audioBytes.length,
      outputFormat: COURSE_AUDIO_OUTPUT_FORMAT,
      audioUrl: urls.audioUrl,
      alignmentUrl: urls.alignmentUrl,
      localFile: artifact.audioFile,
      alignmentFile: artifact.alignmentFile,
      transcript,
      technicalQa,
    };
    assertSecretsAbsent(candidate, forbiddenSecrets);
    return candidate;
  }).sort((left, right) => left.assetId.localeCompare(right.assetId));

  const requiredProfiles = ['course_en_a', 'course_en_b', 'course_es_a', 'course_es_b'];
  const packet = {
    schema: COURSE_AUDIO_REVIEW_PACKET_SCHEMA,
    contentVersion: contentVersions[0],
    expectedAssetCount,
    generatedAssetCount: assets.length,
    exportedAt,
    status: assets.length === expectedAssetCount
      && requiredProfiles.every((profile) => observedProfiles.has(profile))
      ? 'pending_human_review'
      : 'incomplete',
    technicalSummary: {
      inventoryComplete: assets.length === expectedAssetCount,
      requiredVoiceProfileAliases: requiredProfiles,
      voiceProfileAliasCoverageComplete: requiredProfiles.every((profile) => observedProfiles.has(profile)),
      allObjectiveQaPassed: assets.every((asset) => (
        validateCourseAudioTechnicalQa({ technicalQa: asset.technicalQa, expected: asset }).ok
      )),
    },
    assets,
    decisionTemplate: {
      schema: COURSE_AUDIO_HUMAN_REVIEW_SCHEMA,
      status: null,
      checks: Object.fromEntries(COURSE_AUDIO_HUMAN_CHECKS.map((check) => [check, null])),
      unresolvedIssues: [],
      signature: null,
    },
  };
  packet.packetId = courseAudioReviewPacketId(packet);
  assertSecretsAbsent(packet, forbiddenSecrets);
  return packet;
}

export function importCourseAudioHumanReviews({
  packet,
  reviews = [],
  signingKeys = {},
  now = new Date(),
} = {}) {
  if (packet?.schema !== COURSE_AUDIO_REVIEW_PACKET_SCHEMA
    || !isSha256(packet?.packetId)
    || packet.packetId !== courseAudioReviewPacketId(packet)) {
    throw reviewError('invalid_course_audio_review_packet');
  }
  const candidates = Array.isArray(packet.assets) ? packet.assets : [];
  const reviewList = Array.isArray(reviews) ? reviews : [];
  const reviewsById = new Map();
  for (const review of reviewList) {
    const assetId = String(review?.assetId || '');
    if (!assetId || reviewsById.has(assetId)) throw reviewError('duplicate_course_audio_human_review');
    reviewsById.set(assetId, review);
  }
  for (const assetId of reviewsById.keys()) {
    if (!candidates.some((candidate) => candidate.assetId === assetId)) {
      throw reviewError(`unexpected_course_audio_human_review:${assetId}`);
    }
  }
  const accepted = [];
  const rejected = [];
  for (const candidate of candidates) {
    const review = reviewsById.get(candidate.assetId);
    if (!review) throw reviewError(`missing_course_audio_human_review:${candidate.assetId}`);
    const issues = humanReviewIssues(review, {
      candidate,
      packet,
      now,
      signingKeys,
      verifySignature: true,
    });
    if (issues.length) throw reviewError(`${issues[0]}:${candidate.assetId}`);
    (review.status === 'approved' ? accepted : rejected).push(review);
  }
  const importedAt = (now instanceof Date ? now : new Date(Number(now))).toISOString();
  const ledger = {
    schema: COURSE_AUDIO_REVIEW_LEDGER_SCHEMA,
    packetId: packet.packetId,
    contentVersion: packet.contentVersion,
    expectedAssetCount: packet.expectedAssetCount,
    importedAt,
    reviewedAssetCount: accepted.length + rejected.length,
    approvedAssetCount: accepted.length,
    rejectedAssetCount: rejected.length,
    status: packet.status === 'pending_human_review'
      && accepted.length === packet.expectedAssetCount
      && rejected.length === 0
      ? 'approved'
      : 'not_approved',
    reviews: Object.fromEntries([...accepted, ...rejected]
      .sort((left, right) => left.assetId.localeCompare(right.assetId))
      .map((review) => [review.assetId, review])),
  };
  ledger.ledgerId = sha256(stableCourseAudioReviewJson(ledger));
  return ledger;
}

function evidenceCanonical(input) {
  return {
    schema: 'CourseAudioReviewEvidenceV1',
    assetId: input?.assetId,
    sourceHash: input?.sourceHash,
    sourceSha256: input?.sourceSha256,
    language: input?.language,
    level: input?.level,
    audioSha256: input?.audioSha256,
    alignmentSha256: input?.alignmentSha256,
    durationMs: input?.durationMs,
    outputFormat: input?.outputFormat,
    bytes: input?.bytes,
    technicalQa: input?.technicalQa,
    humanReview: input?.humanReview,
  };
}

export function courseAudioReviewEvidenceSha256(input) {
  return sha256(stableCourseAudioReviewJson(evidenceCanonical(input)));
}

export function validateCourseAudioReleaseEntry({ assetId, entry, expectedAsset } = {}) {
  const issues = [];
  const value = entry && typeof entry === 'object' ? entry : {};
  const expectedSourceHash = String(expectedAsset?.transcriptAlignment?.transcriptHash || '');
  const expectedSourceSha256 = expectedAsset ? courseAudioSourceSha256(expectedAsset) : '';
  if (!assetId || String(value.assetId || '') !== String(assetId)) issues.push('release_asset_id_mismatch');
  if (!String(value.language || '').trim()
    || (expectedAsset?.language && value.language !== expectedAsset.language)) {
    issues.push('release_language_mismatch');
  }
  if (!String(value.level || '').trim()
    || (expectedAsset?.level && value.level !== expectedAsset.level)) {
    issues.push('release_level_mismatch');
  }
  if (value.status !== 'audio_reviewed') issues.push('release_status_not_reviewed');
  if (!value.sourceHash || (expectedSourceHash && value.sourceHash !== expectedSourceHash)) {
    issues.push('release_legacy_source_hash_mismatch');
  }
  if (!isSha256(value.sourceSha256)
    || (expectedSourceSha256 && value.sourceSha256 !== expectedSourceSha256)) {
    issues.push('release_source_sha256_mismatch');
  }
  if (!isSha256(value.sha256)) issues.push('release_audio_sha256_invalid');
  if (!isSha256(value.alignmentSha256)) issues.push('release_alignment_sha256_invalid');
  if (value.assetVersion !== `sha256-${value.sha256}`) issues.push('release_asset_version_not_content_addressed');
  if (!urlIsImmutable(value.url, value.sha256)) issues.push('release_audio_url_not_immutable');
  if (!urlIsImmutable(value.alignmentUrl, value.alignmentSha256)) {
    issues.push('release_alignment_url_not_immutable');
  }
  if (!safeRelativeFile(value.localFile)) issues.push('release_local_file_invalid');
  if (!safeRelativeFile(value.alignmentFile)) issues.push('release_alignment_file_invalid');
  if (value.outputFormat !== COURSE_AUDIO_OUTPUT_FORMAT) issues.push('release_output_format_mismatch');
  if (!Number.isInteger(Number(value.bytes)) || Number(value.bytes) <= 0) issues.push('release_bytes_invalid');
  if (!Number.isInteger(Number(value.durationMs)) || Number(value.durationMs) <= 0) {
    issues.push('release_duration_invalid');
  }
  if (!OPAQUE_REVIEWER_PATTERN.test(String(value.reviewedBy || ''))) issues.push('release_reviewer_invalid');
  if (!isoTimestamp(value.reviewedAt)) issues.push('release_review_timestamp_invalid');
  if (value.reviewRole !== 'native_audio_reviewer') issues.push('release_review_role_invalid');
  if (!isSha256(value.reviewEvidenceSha256)) issues.push('release_review_evidence_hash_invalid');

  const technical = validateCourseAudioTechnicalQa({
    technicalQa: value.technicalQa,
    expected: {
      assetId,
      sourceSha256: value.sourceSha256,
      audioSha256: value.sha256,
      alignmentSha256: value.alignmentSha256,
      audioUrl: value.url,
      alignmentUrl: value.alignmentUrl,
      bytes: value.bytes,
      declaredDurationMs: value.durationMs,
    },
  });
  issues.push(...technical.issues);
  if (Number(value.durationMs) !== Number(value.technicalQa?.declaredDurationMs)) {
    issues.push('release_declared_duration_binding_mismatch');
  }
  const candidate = {
    assetId,
    language: value.language,
    sourceSha256: value.sourceSha256,
    audioSha256: value.sha256,
    alignmentSha256: value.alignmentSha256,
  };
  const humanIssues = humanReviewIssues(value.humanReview, {
    candidate,
    packet: { packetId: value.humanReview?.packetId, exportedAt: value.humanReview?.reviewedAt },
    now: new Date(value.humanReview?.reviewedAt || 0),
    signingKeys: {},
    verifySignature: false,
  });
  issues.push(...humanIssues);
  if (value.humanReview?.status !== 'approved') issues.push('release_human_review_not_approved');
  if (value.reviewedBy !== value.humanReview?.reviewerId) issues.push('release_reviewer_binding_mismatch');
  if (value.reviewedAt !== value.humanReview?.reviewedAt) issues.push('release_review_timestamp_binding_mismatch');
  if (value.reviewRole !== value.humanReview?.reviewRole) issues.push('release_review_role_binding_mismatch');
  const expectedEvidence = courseAudioReviewEvidenceSha256({
    assetId,
    sourceHash: value.sourceHash,
    sourceSha256: value.sourceSha256,
    language: value.language,
    level: value.level,
    audioSha256: value.sha256,
    alignmentSha256: value.alignmentSha256,
    durationMs: value.durationMs,
    outputFormat: value.outputFormat,
    bytes: value.bytes,
    technicalQa: value.technicalQa,
    humanReview: value.humanReview,
  });
  if (value.reviewEvidenceSha256 !== expectedEvidence) issues.push('release_review_evidence_hash_mismatch');
  issues.push(...providerMetadataIssues(value));
  return { ok: issues.length === 0, issues: [...new Set(issues)] };
}

export function buildCourseAudioReleaseManifest({ packet, ledger, signingKeys = {} } = {}) {
  if (packet?.schema !== COURSE_AUDIO_REVIEW_PACKET_SCHEMA
    || packet?.packetId !== courseAudioReviewPacketId(packet)) {
    throw reviewError('invalid_course_audio_review_packet');
  }
  if (ledger?.schema !== COURSE_AUDIO_REVIEW_LEDGER_SCHEMA
    || ledger?.packetId !== packet.packetId
    || ledger?.contentVersion !== packet.contentVersion) {
    throw reviewError('invalid_course_audio_review_ledger');
  }
  const observedProfiles = new Set((packet.assets || []).flatMap((asset) => (
    (asset.transcript || []).map((turn) => String(turn?.voiceProfile || ''))
  )));
  if (packet.status !== 'pending_human_review'
    || packet.generatedAssetCount !== packet.expectedAssetCount
    || (packet.assets || []).length !== packet.expectedAssetCount
    || packet.expectedAssetCount !== COURSE_AUDIO_EXPECTED_ASSETS
    || packet.technicalSummary?.inventoryComplete !== true
    || packet.technicalSummary?.voiceProfileAliasCoverageComplete !== true
    || packet.technicalSummary?.allObjectiveQaPassed !== true
    || !['course_en_a', 'course_en_b', 'course_es_a', 'course_es_b']
      .every((profile) => observedProfiles.has(profile))
    || ledger.status !== 'approved'
    || ledger.approvedAssetCount !== packet.expectedAssetCount
    || ledger.rejectedAssetCount !== 0) {
    throw reviewError('course_audio_release_evidence_incomplete');
  }
  const assets = {};
  for (const candidate of packet.assets) {
    const humanReview = ledger.reviews?.[candidate.assetId];
    if (!humanReview || humanReview.status !== 'approved') {
      throw reviewError(`course_audio_release_review_missing:${candidate.assetId}`);
    }
    const reviewIssues = humanReviewIssues(humanReview, {
      candidate,
      packet,
      now: new Date(ledger.importedAt || 0),
      signingKeys,
      verifySignature: true,
    });
    if (reviewIssues.length) throw reviewError(`${reviewIssues[0]}:${candidate.assetId}`);
    const technical = validateCourseAudioTechnicalQa({
      technicalQa: candidate.technicalQa,
      expected: {
        assetId: candidate.assetId,
        sourceSha256: candidate.sourceSha256,
        audioSha256: candidate.audioSha256,
        alignmentSha256: candidate.alignmentSha256,
        audioUrl: candidate.audioUrl,
        alignmentUrl: candidate.alignmentUrl,
        bytes: candidate.bytes,
        declaredDurationMs: candidate.durationMs,
      },
    });
    if (!technical.ok) throw reviewError(`${technical.issues[0]}:${candidate.assetId}`);
    const entry = {
      assetId: candidate.assetId,
      status: 'audio_reviewed',
      language: candidate.language,
      level: candidate.level,
      sourceHash: candidate.sourceHash,
      sourceSha256: candidate.sourceSha256,
      assetVersion: `sha256-${candidate.audioSha256}`,
      localFile: candidate.localFile,
      alignmentFile: candidate.alignmentFile,
      url: candidate.audioUrl,
      alignmentUrl: candidate.alignmentUrl,
      sha256: candidate.audioSha256,
      alignmentSha256: candidate.alignmentSha256,
      durationMs: candidate.durationMs,
      bytes: candidate.bytes,
      outputFormat: candidate.outputFormat,
      reviewedBy: humanReview.reviewerId,
      reviewedAt: humanReview.reviewedAt,
      reviewRole: humanReview.reviewRole,
      technicalQa: candidate.technicalQa,
      humanReview,
    };
    entry.reviewEvidenceSha256 = courseAudioReviewEvidenceSha256({
      assetId: entry.assetId,
      sourceHash: entry.sourceHash,
      sourceSha256: entry.sourceSha256,
      language: entry.language,
      level: entry.level,
      audioSha256: entry.sha256,
      alignmentSha256: entry.alignmentSha256,
      durationMs: entry.durationMs,
      outputFormat: entry.outputFormat,
      bytes: entry.bytes,
      technicalQa: entry.technicalQa,
      humanReview: entry.humanReview,
    });
    const validated = validateCourseAudioReleaseEntry({ assetId: candidate.assetId, entry });
    if (!validated.ok) throw reviewError(`${validated.issues[0]}:${candidate.assetId}`);
    assets[candidate.assetId] = entry;
  }
  if (Object.keys(assets).length !== COURSE_AUDIO_EXPECTED_ASSETS) {
    throw reviewError('course_audio_release_evidence_incomplete');
  }
  return {
    schema: COURSE_AUDIO_PRIVATE_MANIFEST_SCHEMA,
    version: 1,
    status: 'promoted',
    contentVersion: packet.contentVersion,
    expectedAssets: packet.expectedAssetCount,
    generatedAssets: packet.assets.length,
    reviewedAssets: Object.keys(assets).length,
    assets,
  };
}

export function publicCourseAudioReleaseEntry({ assetId, entry, expectedAsset } = {}) {
  const validated = validateCourseAudioReleaseEntry({ assetId, entry, expectedAsset });
  if (!validated.ok) throw reviewError(`${validated.issues[0]}:${assetId}`);
  const output = {
    assetId,
    language: entry.language,
    level: entry.level,
    assetVersion: entry.assetVersion,
    url: entry.url,
    sha256: entry.sha256,
    durationMs: entry.durationMs,
    outputFormat: entry.outputFormat,
    bytes: entry.bytes,
    alignment: {
      url: entry.alignmentUrl,
      sha256: entry.alignmentSha256,
    },
  };
  assertSecretsAbsent(output);
  return output;
}

export function publicCourseAudioManifest(manifest) {
  if (manifest?.schema !== COURSE_AUDIO_PRIVATE_MANIFEST_SCHEMA
    || manifest?.status !== 'promoted'
    || Number(manifest?.expectedAssets) !== COURSE_AUDIO_EXPECTED_ASSETS
    || Number(manifest?.generatedAssets) !== COURSE_AUDIO_EXPECTED_ASSETS
    || Number(manifest?.reviewedAssets) !== COURSE_AUDIO_EXPECTED_ASSETS) {
    throw reviewError('course_audio_private_manifest_not_promoted');
  }
  if (Object.keys(manifest.assets || {}).length !== COURSE_AUDIO_EXPECTED_ASSETS) {
    throw reviewError('course_audio_private_manifest_inventory_incomplete');
  }
  const assets = Object.fromEntries(Object.entries(manifest.assets || {}).map(([assetId, entry]) => [
    assetId,
    publicCourseAudioReleaseEntry({ assetId, entry }),
  ]));
  const output = {
    schema: COURSE_AUDIO_PUBLIC_MANIFEST_SCHEMA,
    version: 1,
    contentVersion: manifest.contentVersion,
    assets,
  };
  assertSecretsAbsent(output);
  return output;
}

/**
 * Produce the checked-in Course V3 audio manifest module. Rebuilding from the
 * original packet and ledger makes signature verification part of source
 * serialization rather than trusting a caller-supplied promoted object.
 */
export function serializeCourseAudioSourceManifest({ packet, ledger, signingKeys = {} } = {}) {
  const manifest = buildCourseAudioReleaseManifest({ packet, ledger, signingKeys });
  // This independently validates the promoted 168/168 public projection and
  // prevents provider-bound fields from reaching public runtime data.
  publicCourseAudioManifest(manifest);
  const canonical = stableValue(manifest);
  assertSecretsAbsent(canonical);
  const serializedManifest = JSON.stringify(canonical, null, 2);
  if (/elevenlabs/iu.test(serializedManifest)) {
    throw reviewError('course_audio_provider_metadata_detected');
  }
  return [
    '// Generated only by the signed Course V3 audio review importer.',
    '// Do not edit review evidence or asset bindings by hand.',
    `export const COURSE_V3_AUDIO_MANIFEST = Object.freeze(${serializedManifest});`,
    '',
  ].join('\n');
}
