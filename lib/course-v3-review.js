import { createHash } from 'node:crypto';

export const COURSE_V3_REVIEW_LEDGER_SCHEMA = 'CourseV3ReviewLedgerV1';
export const COURSE_V3_REVIEW_SUBMISSION_SCHEMA = 'CourseV3ReviewSubmissionV1';
export const COURSE_V3_LINGUIST_ATTESTATION_SCHEMA = 'CourseV3LinguistAttestationV1';
export const COURSE_V3_PUBLISHER_ATTESTATION_SCHEMA = 'CourseV3PublisherAttestationV1';

export const COURSE_V3_REVIEW_COHORTS = Object.freeze([
  Object.freeze({ id: 'a0-a2', levels: Object.freeze(['A0', 'A1', 'A2']) }),
  Object.freeze({ id: 'b1-b2', levels: Object.freeze(['B1', 'B2']) }),
  Object.freeze({ id: 'c1-c2', levels: Object.freeze(['C1', 'C2']) }),
  Object.freeze({ id: 'final', levels: Object.freeze([]) }),
]);

const REVIEWER_ID = /^rvw_[a-z0-9][a-z0-9_-]{7,59}$/;
const ATTESTATION_ID = /^att_[a-z0-9][a-z0-9_-]{7,75}$/;
const ISSUE_ID = /^issue_[a-z0-9][a-z0-9_-]{3,75}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const DECISIONS = new Set(['approved', 'changes_requested', 'rejected']);
const REVIEWER_ROLES = new Set(['linguist', 'publisher']);
const REVIEW_METADATA_KEYS = new Set([
  'review',
  'audioReview',
  'audioProduction',
  'transcriptAlignment',
]);
const REVIEWER_FIELDS = new Set(['id', 'roles', 'languages', 'active']);
const LINGUIST_ATTESTATION_FIELDS = new Set([
  'schema',
  'id',
  'scopeId',
  'reviewerId',
  'reviewedAt',
  'decision',
  'contentSha256',
  'unresolvedIssues',
  'checklist',
  'supersedes',
]);
const PUBLISHER_ATTESTATION_FIELDS = new Set([
  'schema',
  'id',
  'reviewerId',
  'publishedAt',
  'decision',
  'contentBundleSha256',
  'audioBundleSha256',
  'scopeIds',
  'linguistAttestationIds',
  'unresolvedIssues',
  'checklist',
  'supersedes',
]);

const CHECKS_BY_SCOPE = Object.freeze({
  pack: Object.freeze(['level_coherence', 'progression', 'child_scope_coverage']),
  chapter: Object.freeze([
    'linguistic_accuracy',
    'cefr_fit',
    'naturalness_register',
    'cultural_claims',
    'assessment_integrity',
  ]),
  overlay: Object.freeze([
    'localization_coherence',
    'native_language_clarity',
    'child_scope_coverage',
  ]),
  overlay_chapter: Object.freeze([
    'localization_accuracy',
    'native_language_clarity',
    'target_native_separation',
  ]),
});

export const COURSE_V3_PUBLISHER_CHECKS = Object.freeze([
  'editorial_complete',
  'audio_complete',
  'rights_confirmed',
  'release_copy_reviewed',
]);

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort()
    .map((key) => [key, canonicalize(value[key])]));
}

export function stableCourseV3ReviewJson(value) {
  return JSON.stringify(canonicalize(value));
}

export function courseV3ReviewSha256(value) {
  return createHash('sha256').update(
    typeof value === 'string' ? value : stableCourseV3ReviewJson(value),
  ).digest('hex');
}

function reviewableProjection(value) {
  if (Array.isArray(value)) return value.map(reviewableProjection);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !REVIEW_METADATA_KEYS.has(key))
    .map(([key, item]) => [key, reviewableProjection(item)]));
}

export function courseV3ReviewableContentHash(value) {
  return courseV3ReviewSha256({
    schema: 'CourseV3ReviewableContentV1',
    content: reviewableProjection(value),
  });
}

function normalizedCode(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizedLevel(value) {
  return String(value || '').trim().toUpperCase();
}

function cohortForLevel(level) {
  const normalized = normalizedLevel(level);
  return COURSE_V3_REVIEW_COHORTS.find((cohort) => cohort.levels.includes(normalized))?.id
    || 'final';
}

function uniqueSorted(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(String))].sort();
}

function sameSortedValues(left, right) {
  return JSON.stringify(uniqueSorted(left)) === JSON.stringify(uniqueSorted(right));
}

function contentVersionFor(packs, overlays) {
  const versions = uniqueSorted([
    ...packs.map((pack) => pack?.contentVersion || ''),
    ...overlays.map((overlay) => overlay?.contentVersion || ''),
  ].filter(Boolean));
  if (versions.length !== 1) {
    throw new TypeError('Course V3 review snapshot requires exactly one content version');
  }
  return versions[0];
}

function levelForOverlayChapter(chapterId, packs) {
  for (const pack of packs) {
    if ((pack?.chapters || []).some((chapter) => chapter?.id === chapterId
      || chapter?.topicId === chapterId)) return pack.level;
  }
  return normalizedLevel(String(chapterId || '').split('-')[0]);
}

function scopeRecord({
  id,
  type,
  language,
  level,
  targetLanguage = null,
  nativeLanguage = null,
  parentId = null,
  material,
}) {
  const reviewLanguage = type.startsWith('overlay') ? nativeLanguage : language;
  return Object.freeze({
    id,
    type,
    language: reviewLanguage,
    targetLanguage,
    nativeLanguage,
    level: level || null,
    cohort: cohortForLevel(level),
    parentId,
    contentSha256: courseV3ReviewableContentHash(material),
    requiredChecks: Object.freeze([...CHECKS_BY_SCOPE[type]]),
  });
}

function audioReviewedAt(audioManifest) {
  const dates = Object.values(audioManifest?.assets || {})
    .map((asset) => String(asset?.reviewedAt || ''))
    .filter((value) => validIsoInstant(value));
  return dates.sort().at(-1) || null;
}

/**
 * Build the immutable evidence target for the selected Course V3 release.
 * Review metadata and generated-audio metadata are excluded from content
 * hashes; the complete audio ledger receives its own SHA-256 binding.
 */
export function buildCourseV3ReviewSnapshot({
  catalog = [],
  overlays = [],
  audioManifest = {},
  audioReadiness = { ok: false },
  targetLanguages = ['en', 'es'],
  overlayPairs = [
    { targetLanguage: 'en', nativeLanguage: 'es' },
    { targetLanguage: 'es', nativeLanguage: 'en' },
  ],
} = {}) {
  const languages = uniqueSorted(targetLanguages.map(normalizedCode).filter(Boolean));
  const pairKeys = new Set(overlayPairs.map((pair) => (
    `${normalizedCode(pair?.targetLanguage)}:${normalizedCode(pair?.nativeLanguage)}`
  )));
  const packs = (Array.isArray(catalog) ? catalog : [])
    .filter((pack) => languages.includes(normalizedCode(pack?.language)));
  const localeOverlays = (Array.isArray(overlays) ? overlays : [])
    .filter((overlay) => pairKeys.has(
      `${normalizedCode(overlay?.targetLanguage)}:${normalizedCode(overlay?.nativeLanguage)}`,
    ));
  const contentVersion = contentVersionFor(packs, localeOverlays);
  const scopes = [];

  for (const pack of packs) {
    scopes.push(scopeRecord({
      id: pack.id,
      type: 'pack',
      language: normalizedCode(pack.language),
      level: normalizedLevel(pack.level),
      material: pack,
    }));
    for (const chapter of pack.chapters || []) {
      scopes.push(scopeRecord({
        id: `${pack.id}:${chapter.id || chapter.topicId}`,
        type: 'chapter',
        language: normalizedCode(pack.language),
        level: normalizedLevel(pack.level),
        parentId: pack.id,
        material: chapter,
      }));
    }
  }

  for (const overlay of localeOverlays) {
    const targetLanguage = normalizedCode(overlay.targetLanguage);
    const nativeLanguage = normalizedCode(overlay.nativeLanguage);
    scopes.push(scopeRecord({
      id: overlay.id,
      type: 'overlay',
      language: nativeLanguage,
      targetLanguage,
      nativeLanguage,
      material: overlay,
    }));
    for (const chapter of overlay.chapters || []) {
      const level = levelForOverlayChapter(chapter.chapterId, packs);
      scopes.push(scopeRecord({
        id: `${overlay.id}:${chapter.chapterId}`,
        type: 'overlay_chapter',
        language: nativeLanguage,
        targetLanguage,
        nativeLanguage,
        level,
        parentId: overlay.id,
        material: chapter,
      }));
    }
  }

  scopes.sort((left, right) => left.id.localeCompare(right.id));
  const contentBundleSha256 = courseV3ReviewSha256({
    schema: 'CourseV3ReviewContentBundleV1',
    contentVersion,
    scopes: scopes.map(({ id, contentSha256 }) => ({ id, contentSha256 })),
  });
  const audioBundleSha256 = courseV3ReviewSha256({
    schema: 'CourseV3ReviewAudioBundleV1',
    contentVersion,
    manifest: audioManifest,
  });

  return Object.freeze({
    schema: 'CourseV3ReviewSnapshotV1',
    contentVersion,
    targetLanguages: Object.freeze(languages),
    overlayPairs: Object.freeze([...pairKeys].sort()),
    scopes: Object.freeze(scopes),
    contentBundleSha256,
    audio: Object.freeze({
      bundleSha256: audioBundleSha256,
      releaseReady: audioReadiness?.ok === true,
      expectedAssets: Number(audioReadiness?.expectedAssets) || 0,
      generatedAssets: Number(audioReadiness?.generatedAssets) || 0,
      reviewedAssets: Number(audioReadiness?.reviewedAssets) || 0,
      voiceProfilesReady: audioReadiness?.voiceProfilesReady === true,
      latestReviewedAt: audioReviewedAt(audioManifest),
    }),
  });
}

function validIsoInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return false;
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function timestampIssues(value, label, now) {
  const issues = [];
  if (!validIsoInstant(value)) {
    issues.push(`${label}:invalid_timestamp`);
    return issues;
  }
  const futureToleranceMs = 5 * 60 * 1000;
  if (new Date(value).getTime() > new Date(now).getTime() + futureToleranceMs) {
    issues.push(`${label}:timestamp_in_future`);
  }
  return issues;
}

function checklistIssues(checklist, required, label) {
  if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) {
    return [`${label}:missing_checklist`];
  }
  return required
    .filter((key) => checklist[key] !== true)
    .map((key) => `${label}:check_not_confirmed_${key}`);
}

function explicitIssueListIssues(value, label) {
  if (!Array.isArray(value)) return [`${label}:unresolved_issues_must_be_explicit_array`];
  if (value.some((item) => typeof item !== 'string' || !ISSUE_ID.test(item))) {
    return [`${label}:invalid_unresolved_issue`];
  }
  return [];
}

function unexpectedFieldIssues(value, allowedFields, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.keys(value)
    .filter((key) => !allowedFields.has(key))
    .map((key) => `${label}:unexpected_field_${key}`);
}

function registryIndex(reviewers, issues) {
  const index = new Map();
  for (const reviewer of Array.isArray(reviewers) ? reviewers : []) {
    const id = String(reviewer?.id || '');
    const label = `reviewer:${id || 'missing'}`;
    unexpectedFieldIssues(reviewer, REVIEWER_FIELDS, label)
      .forEach((issue) => issues.push(issue));
    if (!REVIEWER_ID.test(id)) issues.push(`${label}:non_opaque_reviewer_id`);
    if (index.has(id)) issues.push(`${label}:duplicate_reviewer_id`);
    const roles = uniqueSorted(reviewer?.roles);
    const languages = uniqueSorted((reviewer?.languages || []).map(normalizedCode));
    if (!roles.length || roles.some((role) => !REVIEWER_ROLES.has(role))) {
      issues.push(`${label}:invalid_roles`);
    }
    if (!languages.length || languages.some((language) => !/^[a-z]{2,3}$/.test(language))) {
      issues.push(`${label}:invalid_language_scope`);
    }
    if (reviewer?.active !== true) issues.push(`${label}:reviewer_not_active`);
    index.set(id, { ...reviewer, id, roles, languages });
  }
  return index;
}

function activeAttestations(entries, kind, issues) {
  const list = Array.isArray(entries) ? entries : [];
  const byId = new Map();
  for (const entry of list) {
    const id = String(entry?.id || '');
    if (!ATTESTATION_ID.test(id)) issues.push(`${kind}:${id || 'missing'}:invalid_attestation_id`);
    if (byId.has(id)) issues.push(`${kind}:${id || 'missing'}:duplicate_attestation_id`);
    byId.set(id, entry);
  }
  const superseded = new Set();
  for (const entry of list) {
    if (!entry?.supersedes) continue;
    const previous = byId.get(entry.supersedes);
    if (!previous) {
      issues.push(`${kind}:${entry.id}:unknown_superseded_attestation`);
      continue;
    }
    if (previous.id === entry.id) issues.push(`${kind}:${entry.id}:self_supersession`);
    if (kind === 'linguist' && previous.scopeId !== entry.scopeId) {
      issues.push(`${kind}:${entry.id}:supersession_scope_mismatch`);
    }
    superseded.add(previous.id);
  }
  for (const entry of list) {
    const seen = new Set([entry.id]);
    let cursor = entry;
    while (cursor?.supersedes) {
      if (seen.has(cursor.supersedes)) {
        issues.push(`${kind}:${entry.id}:supersession_cycle`);
        break;
      }
      seen.add(cursor.supersedes);
      cursor = byId.get(cursor.supersedes);
    }
  }
  return list.filter((entry) => !superseded.has(entry.id));
}

function validateLinguistAttestation({ attestation, scope, reviewers, now }) {
  const label = `linguist:${attestation?.id || 'missing'}`;
  const issues = [];
  issues.push(...unexpectedFieldIssues(attestation, LINGUIST_ATTESTATION_FIELDS, label));
  if (attestation?.schema !== COURSE_V3_LINGUIST_ATTESTATION_SCHEMA) {
    issues.push(`${label}:invalid_schema`);
  }
  if (!scope) issues.push(`${label}:unknown_scope`);
  if (!DECISIONS.has(attestation?.decision)) issues.push(`${label}:explicit_decision_required`);
  explicitIssueListIssues(attestation?.unresolvedIssues, label).forEach((issue) => issues.push(issue));
  timestampIssues(attestation?.reviewedAt, label, now).forEach((issue) => issues.push(issue));
  const reviewer = reviewers.get(attestation?.reviewerId);
  if (!reviewer) issues.push(`${label}:unknown_reviewer`);
  else {
    if (!reviewer.roles.includes('linguist')) issues.push(`${label}:linguist_role_required`);
    if (scope && !reviewer.languages.includes(scope.language)) {
      issues.push(`${label}:reviewer_language_scope_mismatch`);
    }
  }
  if (!SHA256.test(String(attestation?.contentSha256 || ''))) {
    issues.push(`${label}:invalid_content_sha256`);
  } else if (scope && attestation.contentSha256 !== scope.contentSha256) {
    issues.push(`${label}:stale_content_sha256`);
  }
  if (attestation?.decision === 'approved') {
    if (attestation.unresolvedIssues?.length) issues.push(`${label}:approved_with_unresolved_issues`);
    if (scope) checklistIssues(attestation.checklist, scope.requiredChecks, label)
      .forEach((issue) => issues.push(issue));
  }
  return issues;
}

function validatePublisherAttestation({
  attestation,
  snapshot,
  reviewers,
  approvedLinguistAttestations,
  now,
}) {
  const label = `publisher:${attestation?.id || 'missing'}`;
  const issues = [];
  issues.push(...unexpectedFieldIssues(attestation, PUBLISHER_ATTESTATION_FIELDS, label));
  if (attestation?.schema !== COURSE_V3_PUBLISHER_ATTESTATION_SCHEMA) {
    issues.push(`${label}:invalid_schema`);
  }
  if (!DECISIONS.has(attestation?.decision)) issues.push(`${label}:explicit_decision_required`);
  explicitIssueListIssues(attestation?.unresolvedIssues, label).forEach((issue) => issues.push(issue));
  timestampIssues(attestation?.publishedAt, label, now).forEach((issue) => issues.push(issue));
  const publisher = reviewers.get(attestation?.reviewerId);
  if (!publisher) issues.push(`${label}:unknown_reviewer`);
  else {
    if (!publisher.roles.includes('publisher')) issues.push(`${label}:publisher_role_required`);
    for (const language of snapshot.targetLanguages) {
      if (!publisher.languages.includes(language)) {
        issues.push(`${label}:publisher_language_scope_missing_${language}`);
      }
    }
  }
  const linguistIds = new Set(approvedLinguistAttestations.map((entry) => entry.reviewerId));
  if (linguistIds.has(attestation?.reviewerId)) {
    issues.push(`${label}:publisher_must_be_independent`);
  }
  if (attestation?.contentBundleSha256 !== snapshot.contentBundleSha256) {
    issues.push(`${label}:content_bundle_sha256_mismatch`);
  }
  if (attestation?.audioBundleSha256 !== snapshot.audio.bundleSha256) {
    issues.push(`${label}:audio_bundle_sha256_mismatch`);
  }
  if (!snapshot.audio.releaseReady) issues.push(`${label}:audio_release_not_ready`);
  if (!sameSortedValues(attestation?.scopeIds, snapshot.scopes.map((scope) => scope.id))) {
    issues.push(`${label}:scope_coverage_mismatch`);
  }
  if (!sameSortedValues(
    attestation?.linguistAttestationIds,
    approvedLinguistAttestations.map((entry) => entry.id),
  )) {
    issues.push(`${label}:linguist_attestation_coverage_mismatch`);
  }
  const publishedAt = validIsoInstant(attestation?.publishedAt)
    ? new Date(attestation.publishedAt).getTime()
    : 0;
  const evidenceTimes = [
    ...approvedLinguistAttestations.map((entry) => entry.reviewedAt),
    snapshot.audio.latestReviewedAt,
  ].filter(validIsoInstant).map((value) => new Date(value).getTime());
  if (evidenceTimes.length && publishedAt < Math.max(...evidenceTimes)) {
    issues.push(`${label}:publisher_predates_review_evidence`);
  }
  if (attestation?.decision === 'approved') {
    if (attestation.unresolvedIssues?.length) issues.push(`${label}:approved_with_unresolved_issues`);
    checklistIssues(attestation.checklist, COURSE_V3_PUBLISHER_CHECKS, label)
      .forEach((issue) => issues.push(issue));
  }
  return issues;
}

function ledgerShapeIssues(ledger, snapshot) {
  const issues = [];
  if (ledger?.schema !== COURSE_V3_REVIEW_LEDGER_SCHEMA) issues.push('ledger:invalid_schema');
  if (ledger?.version !== 1) issues.push('ledger:invalid_version');
  if (ledger?.contentVersion !== snapshot.contentVersion) issues.push('ledger:content_version_mismatch');
  if (!Array.isArray(ledger?.reviewers)) issues.push('ledger:reviewers_must_be_array');
  if (!Array.isArray(ledger?.linguistAttestations)) {
    issues.push('ledger:linguist_attestations_must_be_array');
  }
  if (!Array.isArray(ledger?.publisherAttestations)) {
    issues.push('ledger:publisher_attestations_must_be_array');
  }
  return issues;
}

/**
 * Validate submitted evidence and calculate release readiness. With
 * requireComplete=false, a valid partial cohort can be imported without ever
 * being mistaken for a release approval.
 */
export function auditCourseV3ReviewLedger(snapshot, ledger, {
  now = new Date().toISOString(),
  requireComplete = true,
} = {}) {
  const issues = ledgerShapeIssues(ledger, snapshot);
  const reviewers = registryIndex(ledger?.reviewers, issues);
  const scopeById = new Map(snapshot.scopes.map((scope) => [scope.id, scope]));
  const activeLinguist = activeAttestations(
    ledger?.linguistAttestations,
    'linguist',
    issues,
  );
  const byScope = new Map();
  const approvedLinguistAttestations = [];
  for (const attestation of activeLinguist) {
    const scope = scopeById.get(attestation?.scopeId);
    const attestationIssues = validateLinguistAttestation({
      attestation,
      scope,
      reviewers,
      now,
    });
    issues.push(...attestationIssues);
    if (scope) {
      if (byScope.has(scope.id)) issues.push(`scope:${scope.id}:ambiguous_active_attestations`);
      else byScope.set(scope.id, attestation);
    }
    if (!attestationIssues.length && attestation?.decision === 'approved') {
      approvedLinguistAttestations.push(attestation);
    }
  }

  const approvedScopeIds = new Set(approvedLinguistAttestations.map((entry) => entry.scopeId));
  const missingScopeIds = snapshot.scopes
    .map((scope) => scope.id)
    .filter((id) => !approvedScopeIds.has(id));
  if (requireComplete) {
    missingScopeIds.forEach((id) => issues.push(`scope:${id}:approval_missing`));
    if (!snapshot.audio.releaseReady) issues.push('audio:release_not_ready');
  }

  const activePublisher = activeAttestations(
    ledger?.publisherAttestations,
    'publisher',
    issues,
  );
  if (activePublisher.length > 1) issues.push('publisher:ambiguous_active_attestations');
  let publisherApproved = false;
  for (const attestation of activePublisher) {
    const publisherIssues = validatePublisherAttestation({
      attestation,
      snapshot,
      reviewers,
      approvedLinguistAttestations,
      now,
    });
    issues.push(...publisherIssues);
    if (!publisherIssues.length && attestation?.decision === 'approved') publisherApproved = true;
  }
  if (requireComplete && !publisherApproved) issues.push('publisher:approval_missing');

  const uniqueIssues = [...new Set(issues)];
  const structurallyValid = uniqueIssues.every((issue) => (
    issue.endsWith(':approval_missing')
    || issue === 'audio:release_not_ready'
    || issue === 'publisher:approval_missing'
  ));
  const releaseReady = uniqueIssues.length === 0
    && approvedScopeIds.size === snapshot.scopes.length
    && snapshot.audio.releaseReady
    && publisherApproved;
  return {
    schema: 'CourseV3ReviewAuditV1',
    valid: structurallyValid,
    releaseReady,
    expectedScopes: snapshot.scopes.length,
    approvedScopes: approvedScopeIds.size,
    missingScopes: missingScopeIds.length,
    publisherApproved,
    audioReleaseReady: snapshot.audio.releaseReady,
    issueCount: uniqueIssues.length,
    issues: uniqueIssues,
  };
}

function mergeUniqueById(current, incoming, label) {
  const merged = new Map((Array.isArray(current) ? current : []).map((entry) => [entry.id, entry]));
  for (const entry of Array.isArray(incoming) ? incoming : []) {
    if (merged.has(entry?.id)) {
      if (stableCourseV3ReviewJson(merged.get(entry.id)) !== stableCourseV3ReviewJson(entry)) {
        throw new TypeError(`${label}:${entry?.id || 'missing'}:conflicting_id`);
      }
      continue;
    }
    merged.set(entry?.id, entry);
  }
  return [...merged.values()].sort((left, right) => String(left.id).localeCompare(String(right.id)));
}

export function mergeCourseV3ReviewSubmission(ledger, submission) {
  if (submission?.schema !== COURSE_V3_REVIEW_SUBMISSION_SCHEMA) {
    throw new TypeError('submission:invalid_schema');
  }
  if (submission?.contentVersion !== ledger?.contentVersion) {
    throw new TypeError('submission:content_version_mismatch');
  }
  for (const key of ['reviewers', 'linguistAttestations', 'publisherAttestations']) {
    if (!Array.isArray(submission?.[key])) throw new TypeError(`submission:${key}_must_be_array`);
  }
  return {
    schema: COURSE_V3_REVIEW_LEDGER_SCHEMA,
    version: 1,
    contentVersion: ledger.contentVersion,
    reviewers: mergeUniqueById(ledger.reviewers, submission.reviewers, 'reviewer'),
    linguistAttestations: mergeUniqueById(
      ledger.linguistAttestations,
      submission.linguistAttestations,
      'linguist',
    ),
    publisherAttestations: mergeUniqueById(
      ledger.publisherAttestations,
      submission.publisherAttestations,
      'publisher',
    ),
  };
}

export function emptyLinguistAttestation(scope) {
  return {
    schema: COURSE_V3_LINGUIST_ATTESTATION_SCHEMA,
    id: null,
    scopeId: scope.id,
    reviewerId: null,
    reviewedAt: null,
    decision: null,
    contentSha256: scope.contentSha256,
    unresolvedIssues: [],
    checklist: Object.fromEntries(scope.requiredChecks.map((check) => [check, false])),
  };
}

export function emptyPublisherAttestation(snapshot) {
  return {
    schema: COURSE_V3_PUBLISHER_ATTESTATION_SCHEMA,
    id: null,
    reviewerId: null,
    publishedAt: null,
    decision: null,
    contentBundleSha256: snapshot.contentBundleSha256,
    audioBundleSha256: snapshot.audio.bundleSha256,
    scopeIds: snapshot.scopes.map((scope) => scope.id),
    linguistAttestationIds: [],
    unresolvedIssues: [],
    checklist: Object.fromEntries(COURSE_V3_PUBLISHER_CHECKS.map((check) => [check, false])),
  };
}

export function courseV3ReviewPackets(snapshot) {
  return COURSE_V3_REVIEW_COHORTS.map((cohort) => {
    const scopes = snapshot.scopes.filter((scope) => scope.cohort === cohort.id);
    return {
      schema: 'CourseV3ReviewPacketV1',
      cohort: cohort.id,
      contentVersion: snapshot.contentVersion,
      contentBundleSha256: snapshot.contentBundleSha256,
      audioBundleSha256: snapshot.audio.bundleSha256,
      audioReleaseReady: snapshot.audio.releaseReady,
      scopes: scopes.map((scope) => ({
        ...scope,
        attestationTemplate: emptyLinguistAttestation(scope),
      })),
      publisherTemplate: cohort.id === 'final' ? emptyPublisherAttestation(snapshot) : null,
    };
  });
}

/**
 * Produce review records that another server-side catalog layer may merge into
 * source material. Projection is impossible until the complete independent
 * publisher and audio gates pass; this function never advances a partial
 * ledger or invents an approval.
 */
export function courseV3PublishedReviewProjection(snapshot, ledger, {
  now = new Date().toISOString(),
} = {}) {
  const audit = auditCourseV3ReviewLedger(snapshot, ledger, { now, requireComplete: true });
  if (!audit.releaseReady) throw new Error('course_v3_human_review_not_ready');

  const ignoredIssues = [];
  const linguist = activeAttestations(
    ledger.linguistAttestations,
    'linguist',
    ignoredIssues,
  ).filter((entry) => entry.decision === 'approved');
  const publisher = activeAttestations(
    ledger.publisherAttestations,
    'publisher',
    ignoredIssues,
  ).find((entry) => entry.decision === 'approved');
  if (ignoredIssues.length || !publisher) throw new Error('course_v3_human_review_not_ready');

  return Object.freeze({
    schema: 'CourseV3PublishedReviewProjectionV1',
    contentVersion: snapshot.contentVersion,
    contentBundleSha256: snapshot.contentBundleSha256,
    audioBundleSha256: snapshot.audio.bundleSha256,
    publisherAttestationId: publisher.id,
    scopes: Object.freeze(Object.fromEntries(linguist.map((entry) => {
      const scope = snapshot.scopes.find((item) => item.id === entry.scopeId);
      return [entry.scopeId, Object.freeze({
        schema: 'ContentReviewV3',
        status: 'published',
        releaseChannel: 'published',
        linguistReviewedBy: entry.reviewerId,
        ...(scope?.type === 'chapter'
          ? { culturalClaimsReviewedBy: entry.reviewerId }
          : {}),
        reviewedAt: entry.reviewedAt,
        reviewedContentSha256: entry.contentSha256,
        linguistAttestationId: entry.id,
        publishedBy: publisher.reviewerId,
        publishedAt: publisher.publishedAt,
        publisherAttestationId: publisher.id,
      })];
    }))),
  });
}

/**
 * Apply an already-validated published projection to cloned release material.
 * Preview/source objects are never mutated. Callers must still apply verified
 * audio-alignment evidence before the legacy published-content audit.
 */
export function applyCourseV3PublishedReviewProjection({
  catalog = [],
  overlays = [],
  projection,
} = {}) {
  if (projection?.schema !== 'CourseV3PublishedReviewProjectionV1') {
    throw new TypeError('course_v3_published_review_projection_required');
  }
  const records = projection.scopes || {};
  const applied = new Set();
  const requireRecord = (id) => {
    const record = records[id];
    if (!record) throw new Error(`course_v3_review_projection_missing_scope:${id}`);
    applied.add(id);
    return record;
  };
  const releaseCatalog = structuredClone(Array.isArray(catalog) ? catalog : []);
  const releaseOverlays = structuredClone(Array.isArray(overlays) ? overlays : []);

  for (const pack of releaseCatalog) {
    pack.review = { ...pack.review, ...requireRecord(pack.id) };
    for (const chapter of pack.chapters || []) {
      const id = `${pack.id}:${chapter.id || chapter.topicId}`;
      chapter.review = { ...chapter.review, ...requireRecord(id) };
    }
  }
  for (const overlay of releaseOverlays) {
    overlay.review = { ...overlay.review, ...requireRecord(overlay.id) };
    for (const chapter of overlay.chapters || []) {
      const id = `${overlay.id}:${chapter.chapterId}`;
      chapter.review = { ...chapter.review, ...requireRecord(id) };
    }
  }
  const unexpected = Object.keys(records).filter((id) => !applied.has(id));
  if (unexpected.length) {
    throw new Error(`course_v3_review_projection_unexpected_scope:${unexpected[0]}`);
  }
  return { catalog: releaseCatalog, overlays: releaseOverlays };
}

export function serializeCourseV3ReviewLedger(ledger) {
  const payload = JSON.stringify(canonicalize(ledger), null, 2);
  return `// Generated only by an explicit --apply review import after validation.\n`
    + `// Decisions are supplied by human reviewers; this file never auto-approves.\n`
    + `export const COURSE_V3_REVIEW_LEDGER = Object.freeze(${payload});\n`;
}
