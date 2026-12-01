import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import {
  COURSE_AUDIO_HUMAN_CHECKS,
  COURSE_AUDIO_HUMAN_REVIEW_SCHEMA,
  COURSE_AUDIO_REVIEW_PACKET_SCHEMA,
  courseAudioReviewPacketId,
} from './course-audio-review.js';
import {
  COURSE_V3_LINGUIST_ATTESTATION_SCHEMA,
  COURSE_V3_REVIEW_SUBMISSION_SCHEMA,
  courseV3ReviewSha256,
} from './course-v3-review.js';

export const COURSE_REVIEW_WORKBENCH_STATE_SCHEMA = 'CourseReviewWorkbenchStateV2';
export const COURSE_REVIEW_WORKBENCH_SESSION_SCHEMA = 'CourseReviewWorkbenchSessionV1';
export const COURSE_REVIEW_WORKBENCH_ISSUE_LOG_SCHEMA = 'CourseReviewWorkbenchIssueLogV1';
export const COURSE_REVIEW_WORKBENCH_EXPORT_SCHEMA = 'CourseReviewWorkbenchExportV1';
export const COURSE_REVIEW_WORKBENCH_DEFAULT_REVIEWER_ID = 'rvw_publisher_owner_01';
export const COURSE_REVIEW_WORKBENCH_LANGUAGES = Object.freeze(['en', 'es']);
export const COURSE_REVIEW_WORKBENCH_PROFICIENCIES = Object.freeze([
  'native',
  'cefr_c2',
  'professional_linguist',
]);

const REVIEWER_ID = /^rvw_[a-z0-9][a-z0-9_-]{7,59}$/u;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const AUDIO_STATUSES = new Set(['pending', 'approved', 'rejected']);
const CURRICULUM_DECISIONS = new Set([
  'pending',
  'approved',
  'changes_requested',
  'rejected',
]);
const PROFICIENCIES = new Set(COURSE_REVIEW_WORKBENCH_PROFICIENCIES);
const STATE_FIELDS = new Set([
  'schema',
  'reviewerId',
  'assignment',
  'competence',
  'audioReviews',
  'curriculumReviews',
  'updatedAt',
]);
const ASSIGNMENT_FIELDS = new Set([
  'audioPacketId',
  'audioInventorySha256',
  'curriculumContentVersion',
  'curriculumInventorySha256',
  'curriculumReviewMaterialSha256',
]);
const AUDIO_REVIEW_FIELDS = new Set([
  'status',
  'listened',
  'checks',
  'unresolvedIssues',
]);
const CURRICULUM_REVIEW_FIELDS = new Set([
  'decision',
  'checks',
  'unresolvedIssues',
]);
const MAX_ISSUES_PER_ITEM = 100;
const MAX_ISSUE_LENGTH = 1_000;
const CURRICULUM_PACKET_FILE = /^review-(a0-a2|b1-b2|c1-c2|final)\.private\.json$/u;
const COHORT_ORDER = new Map([
  ['a0-a2', 0],
  ['b1-b2', 1],
  ['c1-c2', 2],
  ['final', 3],
]);

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function unique(values) {
  return [...new Set(values)];
}

function unexpectedFields(value, allowed, path) {
  if (!isRecord(value)) return [];
  return Object.keys(value)
    .filter((key) => !allowed.has(key))
    .sort()
    .map((key) => `${path}:unexpected_field:${key}`);
}

function validIsoInstant(value) {
  if (typeof value !== 'string' || !ISO_INSTANT.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
}

export function stableCourseReviewWorkbenchJson(value) {
  return JSON.stringify(stableValue(value));
}

function shortHash(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex').slice(0, 20);
}

function fullHash(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function expectedAudioAssets(audioPacket) {
  if (audioPacket?.schema !== COURSE_AUDIO_REVIEW_PACKET_SCHEMA
    || !/^[a-f0-9]{64}$/u.test(String(audioPacket?.packetId || ''))
    || !Array.isArray(audioPacket?.assets)) {
    throw new TypeError('course_review_workbench_audio_packet_invalid');
  }
  if (audioPacket.packetId !== courseAudioReviewPacketId(audioPacket)) {
    throw new TypeError('course_review_workbench_audio_packet_binding_invalid');
  }
  const assets = new Map();
  for (const asset of audioPacket.assets) {
    const id = String(asset?.assetId || '');
    if (!id || assets.has(id)) throw new TypeError('course_review_workbench_audio_inventory_invalid');
    if (!COURSE_REVIEW_WORKBENCH_LANGUAGES.includes(asset?.language)) {
      throw new TypeError(`course_review_workbench_audio_language_invalid:${id}`);
    }
    assets.set(id, asset);
  }
  if (assets.size !== Number(audioPacket.expectedAssetCount)
    || assets.size !== Number(audioPacket.generatedAssetCount)) {
    throw new TypeError('course_review_workbench_audio_inventory_incomplete');
  }
  return assets;
}

function expectedCurriculumScopes(curriculumPackets) {
  if (!Array.isArray(curriculumPackets) || !curriculumPackets.length) {
    throw new TypeError('course_review_workbench_curriculum_packets_missing');
  }
  const scopes = new Map();
  let contentVersion = null;
  let contentBundleSha256 = null;
  for (const packet of curriculumPackets) {
    if (packet?.schema !== 'CourseV3ReviewPacketV1' || !Array.isArray(packet?.scopes)) {
      throw new TypeError('course_review_workbench_curriculum_packet_invalid');
    }
    if (contentVersion == null) contentVersion = packet.contentVersion;
    if (packet.contentVersion !== contentVersion) {
      throw new TypeError('course_review_workbench_content_version_mismatch');
    }
    if (!/^[a-f0-9]{64}$/u.test(String(packet.contentBundleSha256 || ''))) {
      throw new TypeError('course_review_workbench_content_bundle_invalid');
    }
    if (contentBundleSha256 == null) contentBundleSha256 = packet.contentBundleSha256;
    if (packet.contentBundleSha256 !== contentBundleSha256) {
      throw new TypeError('course_review_workbench_content_bundle_mismatch');
    }
    for (const scope of packet.scopes) {
      const id = String(scope?.id || '');
      if (!id || scopes.has(id) || !Array.isArray(scope?.requiredChecks)) {
        throw new TypeError('course_review_workbench_scope_inventory_invalid');
      }
      if (!COURSE_REVIEW_WORKBENCH_LANGUAGES.includes(scope?.language)) {
        throw new TypeError(`course_review_workbench_scope_language_invalid:${id}`);
      }
      if (scope.reviewMaterial == null) throw new TypeError(`course_review_workbench_scope_material_missing:${id}`);
      scopes.set(id, scope);
    }
  }
  const observedBundleSha256 = courseV3ReviewSha256({
    schema: 'CourseV3ReviewContentBundleV1',
    contentVersion,
    scopes: [...scopes.values()]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map(({ id, contentSha256 }) => ({ id, contentSha256 })),
  });
  if (observedBundleSha256 !== contentBundleSha256) {
    throw new TypeError('course_review_workbench_content_bundle_binding_invalid');
  }
  return { scopes, contentVersion, contentBundleSha256 };
}

export function courseReviewWorkbenchAssignment({ audioPacket, curriculumPackets } = {}) {
  const audioAssets = expectedAudioAssets(audioPacket);
  const { scopes, contentVersion, contentBundleSha256 } = expectedCurriculumScopes(curriculumPackets);
  const audioInventory = [...audioAssets.values()]
    .map((asset) => ({
      assetId: asset.assetId,
      sourceSha256: asset.sourceSha256,
      audioSha256: asset.audioSha256,
      alignmentSha256: asset.alignmentSha256,
    }))
    .sort((left, right) => left.assetId.localeCompare(right.assetId));
  return {
    audioPacketId: audioPacket.packetId,
    audioInventorySha256: fullHash(stableCourseReviewWorkbenchJson(audioInventory)),
    curriculumContentVersion: contentVersion,
    curriculumInventorySha256: contentBundleSha256,
    curriculumReviewMaterialSha256: fullHash(stableCourseReviewWorkbenchJson(
      [...scopes.values()]
        .map((scope) => ({ id: scope.id, reviewMaterial: scope.reviewMaterial }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    )),
  };
}

function issueListIssues(value, path) {
  if (!Array.isArray(value)) return [`${path}:unresolved_issues_not_array`];
  const issues = [];
  if (value.length > MAX_ISSUES_PER_ITEM) issues.push(`${path}:too_many_unresolved_issues`);
  for (let index = 0; index < value.length; index += 1) {
    const note = value[index];
    if (typeof note !== 'string' || !note.trim() || note.length > MAX_ISSUE_LENGTH) {
      issues.push(`${path}:invalid_unresolved_issue:${index}`);
    }
  }
  return issues;
}

function checklistIssues(value, expectedChecks, path, { requireComplete = false } = {}) {
  if (!isRecord(value)) return [`${path}:checks_not_object`];
  const expected = new Set(expectedChecks);
  const issues = Object.keys(value)
    .filter((check) => !expected.has(check))
    .sort()
    .map((check) => `${path}:unexpected_check:${check}`);
  for (const check of expectedChecks) {
    if (!(check in value)) {
      issues.push(`${path}:missing_check:${check}`);
      continue;
    }
    if (value[check] !== null && typeof value[check] !== 'boolean') {
      issues.push(`${path}:check_not_boolean_or_null:${check}`);
    } else if (requireComplete && typeof value[check] !== 'boolean') {
      issues.push(`${path}:check_not_evaluated:${check}`);
    }
  }
  return issues;
}

function collectStateIssues({
  state,
  audioPacket,
  curriculumPackets,
  reviewerId,
  requireComplete,
  now,
}) {
  const audioAssets = audioPacket ? expectedAudioAssets(audioPacket) : null;
  const curriculum = curriculumPackets ? expectedCurriculumScopes(curriculumPackets) : null;
  const scopes = curriculum?.scopes || null;
  const expectedAssignment = audioPacket && curriculumPackets
    ? courseReviewWorkbenchAssignment({ audioPacket, curriculumPackets })
    : null;
  const issues = [];
  if (!isRecord(state)) return ['state:not_object'];
  issues.push(...unexpectedFields(state, STATE_FIELDS, 'state'));
  if (state.schema !== COURSE_REVIEW_WORKBENCH_STATE_SCHEMA) issues.push('state:invalid_schema');
  if (!REVIEWER_ID.test(String(state.reviewerId || ''))) issues.push('state:invalid_reviewer_id');
  if (reviewerId && state.reviewerId !== reviewerId) issues.push('state:reviewer_id_mismatch');
  if (!isRecord(state.assignment)) {
    issues.push('state:assignment_missing');
  } else {
    issues.push(...unexpectedFields(state.assignment, ASSIGNMENT_FIELDS, 'state:assignment'));
    for (const field of ASSIGNMENT_FIELDS) {
      if (typeof state.assignment[field] !== 'string' || !state.assignment[field]) {
        issues.push(`state:assignment:${field}:invalid`);
      } else if (expectedAssignment && state.assignment[field] !== expectedAssignment[field]) {
        issues.push(`state:assignment:${field}:mismatch`);
      }
    }
  }
  if (!validIsoInstant(state.updatedAt)) {
    issues.push('state:invalid_updated_at');
  } else {
    const nowMs = now instanceof Date ? now.getTime() : new Date(now || Date.now()).getTime();
    if (new Date(state.updatedAt).getTime() > nowMs + (5 * 60 * 1_000)) {
      issues.push('state:updated_at_in_future');
    }
    if (requireComplete && audioPacket && validIsoInstant(audioPacket.exportedAt)
      && new Date(state.updatedAt).getTime() < new Date(audioPacket.exportedAt).getTime()) {
      issues.push('state:updated_at_predates_audio_packet');
    }
  }

  if (!isRecord(state.competence)) {
    issues.push('state:competence_not_object');
  } else {
    for (const language of Object.keys(state.competence)) {
      if (!COURSE_REVIEW_WORKBENCH_LANGUAGES.includes(language)) {
        issues.push(`state:competence_unexpected_language:${language}`);
      }
    }
    for (const language of COURSE_REVIEW_WORKBENCH_LANGUAGES) {
      const competence = state.competence[language];
      const path = `state:competence:${language}`;
      if (!isRecord(competence)) {
        issues.push(`${path}:missing`);
        continue;
      }
      issues.push(...unexpectedFields(competence, new Set(['proficiency', 'attested']), path));
      const proficiency = competence.proficiency;
      if (proficiency !== '' && proficiency != null && !PROFICIENCIES.has(proficiency)) {
        issues.push(`${path}:invalid_proficiency`);
      }
      if (typeof competence.attested !== 'boolean') issues.push(`${path}:attested_not_boolean`);
      if (requireComplete && !PROFICIENCIES.has(proficiency)) issues.push(`${path}:proficiency_required`);
      if (requireComplete && competence.attested !== true) issues.push(`${path}:attestation_required`);
    }
  }

  const audioReviews = state.audioReviews;
  if (audioAssets && !isRecord(audioReviews)) {
    issues.push('state:audio_reviews_not_object');
  } else if (audioAssets) {
    for (const id of Object.keys(audioReviews)) {
      if (!audioAssets.has(id)) issues.push(`audio:${id}:unknown_asset`);
    }
    for (const [id] of audioAssets) {
      const review = audioReviews[id];
      const path = `audio:${id}`;
      if (!isRecord(review)) {
        issues.push(`${path}:review_missing`);
        continue;
      }
      issues.push(...unexpectedFields(review, AUDIO_REVIEW_FIELDS, path));
      if (!AUDIO_STATUSES.has(review.status)) issues.push(`${path}:invalid_status`);
      if (typeof review.listened !== 'boolean') issues.push(`${path}:listened_not_boolean`);
      issues.push(...checklistIssues(review.checks, COURSE_AUDIO_HUMAN_CHECKS, path, { requireComplete }));
      issues.push(...issueListIssues(review.unresolvedIssues, path));
      if (requireComplete) {
        if (review.status === 'pending') issues.push(`${path}:decision_required`);
        if (review.listened !== true) issues.push(`${path}:listening_required`);
        if (review.status === 'approved') {
          if (COURSE_AUDIO_HUMAN_CHECKS.some((check) => review.checks?.[check] !== true)) {
            issues.push(`${path}:approved_checks_not_all_confirmed`);
          }
          if (review.unresolvedIssues?.length) issues.push(`${path}:approved_with_unresolved_issues`);
        }
        if (review.status === 'rejected' && !review.unresolvedIssues?.length) {
          issues.push(`${path}:rejection_issue_required`);
        }
        if (review.status === 'rejected'
          && !COURSE_AUDIO_HUMAN_CHECKS.some((check) => review.checks?.[check] === false)) {
          issues.push(`${path}:rejection_failed_check_required`);
        }
      }
    }
  }

  const curriculumReviews = state.curriculumReviews;
  if (scopes && !isRecord(curriculumReviews)) {
    issues.push('state:curriculum_reviews_not_object');
  } else if (scopes) {
    for (const id of Object.keys(curriculumReviews)) {
      if (!scopes.has(id)) issues.push(`curriculum:${id}:unknown_scope`);
    }
    for (const [id, scope] of scopes) {
      const review = curriculumReviews[id];
      const path = `curriculum:${id}`;
      if (!isRecord(review)) {
        issues.push(`${path}:review_missing`);
        continue;
      }
      issues.push(...unexpectedFields(review, CURRICULUM_REVIEW_FIELDS, path));
      if (!CURRICULUM_DECISIONS.has(review.decision)) issues.push(`${path}:invalid_decision`);
      issues.push(...checklistIssues(review.checks, scope.requiredChecks, path, { requireComplete }));
      issues.push(...issueListIssues(review.unresolvedIssues, path));
      if (requireComplete) {
        if (review.decision === 'pending') issues.push(`${path}:decision_required`);
        if (review.decision === 'approved') {
          if (scope.requiredChecks.some((check) => review.checks?.[check] !== true)) {
            issues.push(`${path}:approved_checks_not_all_confirmed`);
          }
          if (review.unresolvedIssues?.length) issues.push(`${path}:approved_with_unresolved_issues`);
        }
        if (review.decision !== 'pending' && review.decision !== 'approved'
          && !review.unresolvedIssues?.length) {
          issues.push(`${path}:decision_issue_required`);
        }
        if (review.decision !== 'pending' && review.decision !== 'approved'
          && !scope.requiredChecks.some((check) => review.checks?.[check] === false)) {
          issues.push(`${path}:decision_failed_check_required`);
        }
      }
    }
  }
  return unique(issues);
}

export function validateCourseReviewWorkbenchState({
  state,
  audioPacket,
  curriculumPackets,
  reviewerId = null,
  requireComplete = false,
  now = new Date(),
} = {}) {
  let issues;
  try {
    issues = collectStateIssues({
      state,
      audioPacket,
      curriculumPackets,
      reviewerId,
      requireComplete,
      now,
    });
  } catch (error) {
    issues = [String(error?.message || 'course_review_workbench_validation_failed')];
  }
  return {
    ok: issues.length === 0,
    complete: requireComplete && issues.length === 0,
    issues,
  };
}

export function initialCourseReviewWorkbenchState({
  audioPacket,
  curriculumPackets,
  reviewerId = COURSE_REVIEW_WORKBENCH_DEFAULT_REVIEWER_ID,
  updatedAt = new Date().toISOString(),
} = {}) {
  if (!REVIEWER_ID.test(String(reviewerId || ''))) {
    throw new TypeError('course_review_workbench_reviewer_id_invalid');
  }
  const audioAssets = expectedAudioAssets(audioPacket);
  const { scopes } = expectedCurriculumScopes(curriculumPackets);
  return {
    schema: COURSE_REVIEW_WORKBENCH_STATE_SCHEMA,
    reviewerId,
    assignment: courseReviewWorkbenchAssignment({ audioPacket, curriculumPackets }),
    competence: Object.fromEntries(COURSE_REVIEW_WORKBENCH_LANGUAGES.map((language) => [language, {
      proficiency: '',
      attested: false,
    }])),
    audioReviews: Object.fromEntries([...audioAssets.keys()].map((assetId) => [assetId, {
      status: 'pending',
      listened: false,
      checks: Object.fromEntries(COURSE_AUDIO_HUMAN_CHECKS.map((check) => [check, null])),
      unresolvedIssues: [],
    }])),
    curriculumReviews: Object.fromEntries([...scopes].map(([scopeId, scope]) => [scopeId, {
      decision: 'pending',
      checks: Object.fromEntries(scope.requiredChecks.map((check) => [check, null])),
      unresolvedIssues: [],
    }])),
    updatedAt,
  };
}

function cloneWorkbenchValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function curriculumReviewHasProgress(review) {
  if (!review || typeof review !== 'object') return false;
  return review?.decision !== 'pending'
    || Boolean(review?.unresolvedIssues?.length)
    || Object.values(review?.checks || {}).some((value) => value !== null);
}

export function rebaseCourseReviewWorkbenchState({
  state,
  audioPacket,
  previousCurriculumPackets,
  nextCurriculumPackets,
  updatedAt = new Date().toISOString(),
} = {}) {
  const previousValidation = validateCourseReviewWorkbenchState({
    state,
    audioPacket,
    curriculumPackets: previousCurriculumPackets,
    reviewerId: state?.reviewerId,
    requireComplete: false,
  });
  if (!previousValidation.ok) {
    const error = new TypeError('course_review_workbench_rebase_source_invalid');
    error.issues = previousValidation.issues;
    throw error;
  }

  const previous = expectedCurriculumScopes(previousCurriculumPackets);
  const next = expectedCurriculumScopes(nextCurriculumPackets);
  const nextState = initialCourseReviewWorkbenchState({
    audioPacket,
    curriculumPackets: nextCurriculumPackets,
    reviewerId: state.reviewerId,
    updatedAt,
  });
  nextState.competence = cloneWorkbenchValue(state.competence);
  nextState.audioReviews = cloneWorkbenchValue(state.audioReviews);

  const nextScopeIds = new Set(next.scopes.keys());
  const removedScopeIds = [...previous.scopes.keys()]
    .filter((scopeId) => !nextScopeIds.has(scopeId));
  const removedReviewedScopeIds = removedScopeIds
    .filter((scopeId) => curriculumReviewHasProgress(state.curriculumReviews[scopeId]));

  const preservedScopeIds = [];
  const resetScopeIds = [];
  const resetReviewedScopeIds = [];
  for (const [scopeId, nextScope] of next.scopes) {
    const previousScope = previous.scopes.get(scopeId);
    const sameContent = previousScope?.contentSha256 === nextScope.contentSha256;
    const sameChecks = stableCourseReviewWorkbenchJson(previousScope?.requiredChecks || [])
      === stableCourseReviewWorkbenchJson(nextScope.requiredChecks || []);
    if (sameContent && sameChecks) {
      nextState.curriculumReviews[scopeId] = cloneWorkbenchValue(
        state.curriculumReviews[scopeId],
      );
      preservedScopeIds.push(scopeId);
      continue;
    }
    resetScopeIds.push(scopeId);
    if (curriculumReviewHasProgress(state.curriculumReviews[scopeId])) {
      resetReviewedScopeIds.push(scopeId);
    }
  }

  const nextValidation = validateCourseReviewWorkbenchState({
    state: nextState,
    audioPacket,
    curriculumPackets: nextCurriculumPackets,
    reviewerId: state.reviewerId,
    requireComplete: false,
  });
  if (!nextValidation.ok) {
    const error = new TypeError('course_review_workbench_rebase_result_invalid');
    error.issues = nextValidation.issues;
    throw error;
  }

  return {
    state: nextState,
    report: {
      schema: 'CourseReviewWorkbenchRebaseReportV1',
      ok: true,
      reviewerId: state.reviewerId,
      audioReviewsPreserved: Object.keys(nextState.audioReviews).length,
      curriculumScopesBefore: previous.scopes.size,
      curriculumScopesAfter: next.scopes.size,
      curriculumScopesPreserved: preservedScopeIds.length,
      curriculumScopesReset: resetScopeIds.length,
      curriculumScopesRemoved: removedScopeIds.length,
      curriculumScopesInvalidated: resetScopeIds.length + removedScopeIds.length,
      reviewedCurriculumScopesReset: resetReviewedScopeIds.length,
      reviewedCurriculumScopesRemoved: removedReviewedScopeIds.length,
      reviewedCurriculumScopesInvalidated:
        resetReviewedScopeIds.length + removedReviewedScopeIds.length,
      previousCurriculumBundleSha256: state.assignment.curriculumInventorySha256,
      nextCurriculumBundleSha256: nextState.assignment.curriculumInventorySha256,
      preservedScopeIds,
      resetScopeIds,
      resetReviewedScopeIds,
      removedScopeIds,
      removedReviewedScopeIds,
    },
  };
}

function issueId(area, subjectId, index, description) {
  return `issue_${area}_${shortHash(`${subjectId}\0${index}\0${description}`)}`;
}

function issueReferences(state) {
  const records = [];
  for (const [assetId, review] of Object.entries(state.audioReviews || {})) {
    for (const [index, raw] of (review?.unresolvedIssues || []).entries()) {
      const description = String(raw).trim();
      records.push({
        id: issueId('audio', assetId, index, description),
        area: 'audio',
        subjectId: assetId,
        description,
      });
    }
  }
  for (const [scopeId, review] of Object.entries(state.curriculumReviews || {})) {
    for (const [index, raw] of (review?.unresolvedIssues || []).entries()) {
      const description = String(raw).trim();
      records.push({
        id: issueId('scope', scopeId, index, description),
        area: 'curriculum',
        subjectId: scopeId,
        description,
      });
    }
  }
  return records.sort((left, right) => left.id.localeCompare(right.id));
}

function issueIdsFor(records, area, subjectId) {
  return records
    .filter((issue) => issue.area === area && issue.subjectId === subjectId)
    .map((issue) => issue.id);
}

function assertCompleteState(options) {
  const validation = validateCourseReviewWorkbenchState({ ...options, requireComplete: true });
  if (!validation.ok) {
    const error = new TypeError('course_review_workbench_state_incomplete');
    error.code = 'course_review_workbench_state_incomplete';
    error.issues = validation.issues;
    throw error;
  }
  return validation;
}

export function buildUnsignedCourseAudioReviews({
  state,
  audioPacket,
  curriculumPackets,
  reviewerId = state?.reviewerId,
  reviewedAt = state?.updatedAt,
  now = new Date(),
} = {}) {
  assertCompleteState({ state, audioPacket, curriculumPackets, reviewerId, now });
  if (!validIsoInstant(reviewedAt)) throw new TypeError('course_review_workbench_reviewed_at_invalid');
  const issues = issueReferences(state);
  return audioPacket.assets.map((asset) => {
      const review = state.audioReviews[asset.assetId];
      return {
        schema: COURSE_AUDIO_HUMAN_REVIEW_SCHEMA,
        packetId: audioPacket.packetId,
        assetId: asset.assetId,
        sourceSha256: asset.sourceSha256,
        audioSha256: asset.audioSha256,
        alignmentSha256: asset.alignmentSha256,
        status: review.status,
        reviewerId,
        reviewRole: 'native_audio_reviewer',
        languageCompetence: {
          language: asset.language,
          proficiency: state.competence[asset.language].proficiency,
          attested: state.competence[asset.language].attested,
        },
        reviewedAt,
        checks: Object.fromEntries(COURSE_AUDIO_HUMAN_CHECKS.map((check) => [
          check,
          review.checks[check],
        ])),
        unresolvedIssues: issueIdsFor(issues, 'audio', asset.assetId),
      };
    });
}

export function buildCourseV3ReviewSubmission({
  state,
  audioPacket,
  curriculumPackets,
  reviewerId = state?.reviewerId,
  reviewedAt = state?.updatedAt,
  now = new Date(),
} = {}) {
  assertCompleteState({ state, audioPacket, curriculumPackets, reviewerId, now });
  if (!validIsoInstant(reviewedAt)) throw new TypeError('course_review_workbench_reviewed_at_invalid');
  const { scopes, contentVersion } = expectedCurriculumScopes(curriculumPackets);
  const issueRecords = issueReferences(state);
  return {
    schema: COURSE_V3_REVIEW_SUBMISSION_SCHEMA,
    contentVersion,
    reviewers: [{
      id: reviewerId,
      roles: ['linguist', 'publisher'],
      languages: [...COURSE_REVIEW_WORKBENCH_LANGUAGES],
      active: true,
    }],
    linguistAttestations: [...scopes].map(([scopeId, scope]) => {
      const review = state.curriculumReviews[scopeId];
      return {
        schema: COURSE_V3_LINGUIST_ATTESTATION_SCHEMA,
        id: `att_scope_${shortHash(`${reviewerId}\0${scopeId}\0${scope.contentSha256}`)}`,
        scopeId,
        reviewerId,
        reviewedAt,
        decision: review.decision,
        contentSha256: scope.contentSha256,
        unresolvedIssues: issueIdsFor(issueRecords, 'curriculum', scopeId),
        checklist: Object.fromEntries(scope.requiredChecks.map((check) => [
          check,
          review.checks[check],
        ])),
      };
    }),
    publisherAttestations: [],
  };
}

export function buildCourseReviewIssueLog({
  state,
  audioPacket,
  curriculumPackets,
  reviewerId = state?.reviewerId,
  now = new Date(),
  validation = null,
} = {}) {
  const observedValidation = validation || validateCourseReviewWorkbenchState({
    state,
    audioPacket,
    curriculumPackets,
    reviewerId,
    requireComplete: true,
    now,
  });
  const reviewIssues = issueReferences(state || {});
  const validationIssues = (observedValidation?.issues || []).map((description, index) => ({
    id: `issue_validation_${shortHash(`${index}\0${description}`)}`,
    area: 'validation',
    subjectId: 'state',
    description: String(description),
  }));
  return {
    schema: COURSE_REVIEW_WORKBENCH_ISSUE_LOG_SCHEMA,
    private: true,
    doNotPublish: true,
    reviewerId,
    updatedAt: state?.updatedAt || null,
    issues: [...reviewIssues, ...validationIssues].sort((left, right) => left.id.localeCompare(right.id)),
  };
}

export function buildCourseReviewExportBundle({
  state,
  audioPacket,
  curriculumPackets,
  reviewerId = state?.reviewerId,
  reviewedAt = state?.updatedAt,
  now = new Date(),
} = {}) {
  const shared = {
    state,
    audioPacket,
    curriculumPackets,
    reviewerId,
    reviewedAt,
    now,
  };
  assertCompleteState(shared);
  const audioReviews = buildUnsignedCourseAudioReviews(shared);
  const courseSubmission = buildCourseV3ReviewSubmission(shared);
  const issueLog = buildCourseReviewIssueLog(shared);
  return {
    schema: COURSE_REVIEW_WORKBENCH_EXPORT_SCHEMA,
    reviewerId,
    reviewedAt,
    audioReviews,
    courseSubmission,
    issueLog,
  };
}

function publicAudioAsset(asset) {
  return {
    assetId: asset.assetId,
    language: asset.language,
    level: asset.level,
    durationMs: asset.durationMs,
    transcript: Array.isArray(asset.transcript) ? asset.transcript : [],
    mediaUrl: `/api/audio/${encodeURIComponent(asset.assetId)}`,
  };
}

function publicCurriculumScope(scope) {
  return {
    id: scope.id,
    type: scope.type,
    language: scope.language,
    targetLanguage: scope.targetLanguage,
    nativeLanguage: scope.nativeLanguage,
    level: scope.level,
    cohort: scope.cohort,
    parentId: scope.parentId,
    requiredChecks: [...scope.requiredChecks],
    reviewMaterial: scope.reviewMaterial,
  };
}

export function sanitizeCourseReviewSession({
  audioPacket,
  curriculumPackets,
  state,
  csrfToken,
  reviewerId = state?.reviewerId,
} = {}) {
  const audioAssets = expectedAudioAssets(audioPacket);
  const { scopes, contentVersion } = expectedCurriculumScopes(curriculumPackets);
  const cohorts = curriculumPackets
    .map((packet) => ({
      id: packet.cohort,
      scopeIds: packet.scopes.map((scope) => scope.id),
    }))
    .sort((left, right) => (COHORT_ORDER.get(left.id) ?? 99) - (COHORT_ORDER.get(right.id) ?? 99));
  return {
    schema: COURSE_REVIEW_WORKBENCH_SESSION_SCHEMA,
    csrfToken,
    reviewerId,
    languages: [...COURSE_REVIEW_WORKBENCH_LANGUAGES],
    proficiencies: [...COURSE_REVIEW_WORKBENCH_PROFICIENCIES],
    audio: {
      packetId: audioPacket.packetId,
      contentVersion: audioPacket.contentVersion,
      expectedAssets: audioAssets.size,
      checks: [...COURSE_AUDIO_HUMAN_CHECKS],
      assets: [...audioAssets.values()].map(publicAudioAsset),
    },
    curriculum: {
      contentVersion,
      expectedScopes: scopes.size,
      cohorts,
      scopes: [...scopes.values()].map(publicCurriculumScope),
    },
    state,
  };
}

function safeChild(root, child, code) {
  if (isAbsolute(String(child || ''))) throw new TypeError(code);
  const target = resolve(root, String(child || ''));
  const relation = relative(root, target);
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) throw new TypeError(code);
  return target;
}

async function readJson(path, code) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new TypeError(code);
  }
}

async function fileSha256(path) {
  const hash = createHash('sha256');
  await new Promise((resolveStream, rejectStream) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.once('error', rejectStream);
    stream.once('end', resolveStream);
  });
  return hash.digest('hex');
}

export async function loadCourseReviewWorkbenchInputs({
  repositoryRoot = process.cwd(),
  audioPacketPath = '.course-audio-work/audio-review/course-audio-review-packet.private.json',
  curriculumDirectory = '.course-v3-review-packets',
  mediaRoot = 'content/course-v3/drafts/audio-production',
} = {}) {
  const root = resolve(repositoryRoot);
  const packetPath = safeChild(root, audioPacketPath, 'course_review_workbench_audio_packet_path_invalid');
  const curriculumRoot = safeChild(root, curriculumDirectory, 'course_review_workbench_curriculum_path_invalid');
  const resolvedMediaRoot = safeChild(root, mediaRoot, 'course_review_workbench_media_root_invalid');
  const audioPacket = await readJson(packetPath, 'course_review_workbench_audio_packet_unreadable');
  if (audioPacket?.packetId !== courseAudioReviewPacketId(audioPacket)) {
    throw new TypeError('course_review_workbench_audio_packet_binding_invalid');
  }
  const names = (await readdir(curriculumRoot))
    .filter((name) => CURRICULUM_PACKET_FILE.test(name))
    .sort((left, right) => {
      const leftCohort = left.match(CURRICULUM_PACKET_FILE)?.[1];
      const rightCohort = right.match(CURRICULUM_PACKET_FILE)?.[1];
      return (COHORT_ORDER.get(leftCohort) ?? 99) - (COHORT_ORDER.get(rightCohort) ?? 99);
    });
  if (names.length !== COHORT_ORDER.size) {
    throw new TypeError('course_review_workbench_curriculum_packets_incomplete');
  }
  const curriculumPackets = await Promise.all(names.map((name) => readJson(
    safeChild(curriculumRoot, name, 'course_review_workbench_curriculum_packet_path_invalid'),
    `course_review_workbench_curriculum_packet_unreadable:${name}`,
  )));
  const audioAssets = expectedAudioAssets(audioPacket);
  expectedCurriculumScopes(curriculumPackets);
  const realMediaRoot = await realpath(resolvedMediaRoot);
  const mediaByAssetId = new Map();
  for (const [assetId, asset] of audioAssets) {
    const lexicalMediaPath = safeChild(
      resolvedMediaRoot,
      asset.localFile,
      `course_review_workbench_audio_path_invalid:${assetId}`,
    );
    const mediaPath = await realpath(lexicalMediaPath).catch(() => {
      throw new TypeError(`course_review_workbench_audio_file_invalid:${assetId}`);
    });
    const mediaRelation = relative(realMediaRoot, mediaPath);
    if (!mediaRelation || mediaRelation === '..' || mediaRelation.startsWith(`..${sep}`)
      || isAbsolute(mediaRelation)) {
      throw new TypeError(`course_review_workbench_audio_path_invalid:${assetId}`);
    }
    const mediaStat = await stat(mediaPath);
    if (!mediaStat.isFile() || mediaStat.size !== Number(asset.bytes)) {
      throw new TypeError(`course_review_workbench_audio_file_invalid:${assetId}`);
    }
    if (await fileSha256(mediaPath) !== asset.audioSha256) {
      throw new TypeError(`course_review_workbench_audio_hash_mismatch:${assetId}`);
    }
    mediaByAssetId.set(assetId, { path: mediaPath, size: mediaStat.size });
  }
  return {
    repositoryRoot: root,
    audioPacket,
    curriculumPackets,
    mediaRoot: resolvedMediaRoot,
    mediaByAssetId,
  };
}

export async function verifyCourseReviewWorkbenchMedia({
  audioPacket,
  mediaByAssetId,
  mediaRoot,
} = {}) {
  const audioAssets = expectedAudioAssets(audioPacket);
  if (!(mediaByAssetId instanceof Map) || typeof mediaRoot !== 'string' || !mediaRoot) {
    throw new TypeError('course_review_workbench_media_verification_input_invalid');
  }
  const realMediaRoot = await realpath(mediaRoot);
  for (const [assetId, asset] of audioAssets) {
    const mapped = mediaByAssetId.get(assetId);
    if (!mapped?.path) throw new TypeError(`course_review_workbench_audio_file_invalid:${assetId}`);
    const mediaPath = await realpath(mapped.path).catch(() => {
      throw new TypeError(`course_review_workbench_audio_file_invalid:${assetId}`);
    });
    const mediaRelation = relative(realMediaRoot, mediaPath);
    if (!mediaRelation || mediaRelation === '..' || mediaRelation.startsWith(`..${sep}`)
      || isAbsolute(mediaRelation)) {
      throw new TypeError(`course_review_workbench_audio_path_invalid:${assetId}`);
    }
    const mediaStat = await stat(mediaPath);
    if (!mediaStat.isFile() || mediaStat.size !== Number(asset.bytes)) {
      throw new TypeError(`course_review_workbench_audio_file_invalid:${assetId}`);
    }
    if (await fileSha256(mediaPath) !== asset.audioSha256) {
      throw new TypeError(`course_review_workbench_audio_hash_mismatch:${assetId}`);
    }
  }
  return { ok: true, verifiedAssets: audioAssets.size };
}

export async function atomicWritePrivateJson(path, value) {
  const target = resolve(path);
  const parent = dirname(target);
  await mkdir(parent, { recursive: true });
  const temporary = resolve(parent, `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return target;
}
