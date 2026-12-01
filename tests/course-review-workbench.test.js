import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as requestHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  COURSE_AUDIO_HUMAN_CHECKS,
  courseAudioReviewPacketId,
} from '../lib/course-audio-review.js';
import {
  courseV3ReviewSha256,
  courseV3ReviewableContentHash,
} from '../lib/course-v3-review.js';
import {
  COURSE_REVIEW_WORKBENCH_STATE_SCHEMA,
  buildCourseReviewExportBundle,
  buildCourseReviewIssueLog,
  buildCourseV3ReviewSubmission,
  buildUnsignedCourseAudioReviews,
  initialCourseReviewWorkbenchState,
  loadCourseReviewWorkbenchInputs,
  rebaseCourseReviewWorkbenchState,
  sanitizeCourseReviewSession,
  validateCourseReviewWorkbenchState,
  verifyCourseReviewWorkbenchMedia,
} from '../lib/course-review-workbench.js';
import {
  COURSE_REVIEW_WORKBENCH_CSRF_HEADER,
  startCourseReviewWorkbenchServer,
} from '../scripts/course-review-workbench.mjs';
import {
  cleanAudioApprovalBlocker,
  cleanCurriculumApprovalBlocker,
  confirmCleanAudioApproval,
  confirmCleanCurriculumApproval,
  nextIncompleteReviewId,
  restoreReviewSnapshot,
} from '../scripts/course-review-workbench/review-actions.js';

const REVIEWED_AT = '2026-08-01T10:00:00.000Z';
const EXPORTED_AT = '2026-08-01T09:00:00.000Z';

function sha(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function audioAsset(language) {
  const assetId = `${language}-a0-workbench-listening-01`;
  return {
    assetId,
    language,
    level: 'A0',
    sourceHash: `fnv1a-${language}`,
    sourceSha256: sha(`${assetId}:source`),
    audioSha256: sha(`${assetId}:audio`),
    alignmentSha256: sha(`${assetId}:alignment`),
    durationMs: 1_500,
    bytes: 24_000,
    outputFormat: 'mp3_44100_128',
    audioUrl: `/course-v3/audio/3.2.0/${language}/a0/${assetId}.${sha(`${assetId}:audio`)}.mp3`,
    alignmentUrl: `/course-v3/audio/3.2.0/${language}/a0/${assetId}.${sha(`${assetId}:alignment`)}.alignment.json`,
  };
}

function audioPacket() {
  const assets = [audioAsset('en'), audioAsset('es')];
  const packet = {
    schema: 'CourseAudioReviewPacketV1',
    packetId: null,
    contentVersion: '3.2.0',
    expectedAssetCount: assets.length,
    generatedAssetCount: assets.length,
    exportedAt: EXPORTED_AT,
    status: 'pending_human_review',
    assets,
  };
  packet.packetId = courseAudioReviewPacketId(packet);
  return packet;
}

function curriculumPackets() {
  const scopes = ['en', 'es'].map((language) => {
    const reviewMaterial = {
      id: `workbench-${language}-chapter`,
      language,
      title: language === 'en' ? 'Introductions' : 'Presentaciones',
    };
    return {
      id: `course-v3-${language}-a0:workbench-basics`,
      type: 'chapter',
      language,
      level: 'A0',
      cohort: 'a0-a2',
      contentSha256: courseV3ReviewableContentHash(reviewMaterial),
      requiredChecks: [
        'linguistic_accuracy',
        'level_alignment',
        'cultural_accuracy',
      ],
      reviewMaterial,
    };
  });
  const contentBundleSha256 = courseV3ReviewSha256({
    schema: 'CourseV3ReviewContentBundleV1',
    contentVersion: '3.2.0',
    scopes: scopes.map(({ id, contentSha256 }) => ({ id, contentSha256 })),
  });
  return [{
    schema: 'CourseV3ReviewPacketV1',
    cohort: 'a0-a2',
    contentVersion: '3.2.0',
    contentBundleSha256,
    audioBundleSha256: sha('workbench-audio-bundle'),
    audioReleaseReady: false,
    scopes,
    publisherTemplate: null,
  }];
}

function pendingState(packet = audioPacket(), packets = curriculumPackets()) {
  return initialCourseReviewWorkbenchState({
    audioPacket: packet,
    curriculumPackets: packets,
    reviewerId: 'rvw_linguist_enes_01',
    updatedAt: REVIEWED_AT,
  });
}

function approvedState(packet = audioPacket(), packets = curriculumPackets()) {
  const state = pendingState(packet, packets);
  for (const language of ['en', 'es']) {
    state.competence[language] = { proficiency: 'native', attested: true };
  }
  for (const decision of Object.values(state.audioReviews)) {
    decision.status = 'approved';
    decision.listened = true;
    decision.checks = Object.fromEntries(COURSE_AUDIO_HUMAN_CHECKS.map((check) => [check, true]));
  }
  for (const decision of Object.values(state.curriculumReviews)) {
    decision.decision = 'approved';
    decision.checks = Object.fromEntries(Object.keys(decision.checks).map((check) => [check, true]));
  }
  return state;
}

function legacyPendingState({ progressed = false } = {}) {
  const state = pendingState();
  state.schema = 'CourseReviewWorkbenchStateV1';
  delete state.assignment;
  for (const review of Object.values(state.audioReviews)) {
    review.checks = Object.fromEntries(Object.keys(review.checks).map((check) => [check, false]));
  }
  for (const review of Object.values(state.curriculumReviews)) {
    review.checks = Object.fromEntries(Object.keys(review.checks).map((check) => [check, false]));
  }
  if (progressed) Object.values(state.audioReviews)[0].checks.naturalness = true;
  return state;
}

function validationPassed(result) {
  return result?.ok === true || result?.valid === true;
}

function issueText(result) {
  return JSON.stringify(result?.issues || result || []);
}

function localRequest(url, {
  method = 'GET',
  path = '/',
  headers = {},
  body = null,
} = {}) {
  const target = new URL(url);
  return new Promise((resolveRequest, rejectRequest) => {
    const request = requestHttp({
      hostname: target.hostname,
      port: target.port,
      method,
      path,
      headers: {
        Connection: 'close',
        ...headers,
      },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolveRequest({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks),
      }));
    });
    request.on('error', rejectRequest);
    if (body != null) request.write(body);
    request.end();
  });
}

describe('private Course V3 review workbench', () => {
  it('never manufactures preapproved decisions or reviewer competence', () => {
    const packet = audioPacket();
    const packets = curriculumPackets();
    const state = initialCourseReviewWorkbenchState({
      audioPacket: packet,
      curriculumPackets: packets,
      reviewerId: 'rvw_linguist_enes_01',
      updatedAt: REVIEWED_AT,
    });
    const session = sanitizeCourseReviewSession({
      audioPacket: packet,
      curriculumPackets: packets,
      state,
      csrfToken: 'csrf-test-token',
      reviewerId: state.reviewerId,
    });

    expect(state.competence).toEqual({
      en: { proficiency: '', attested: false },
      es: { proficiency: '', attested: false },
    });
    expect(Object.values(state.audioReviews).every((decision) => (
      decision.status === 'pending'
      && decision.listened === false
      && Object.values(decision.checks).every((value) => value === null)
    ))).toBe(true);
    expect(Object.values(state.curriculumReviews).every((decision) => (
      decision.decision === 'pending'
      && Object.values(decision.checks).every((value) => value === null)
    ))).toBe(true);
    expect(JSON.stringify(session)).not.toMatch(/"status":"approved"|"decision":"approved"/u);
  });

  it('quick-approves only the current audio after competence and complete playback', () => {
    const packet = audioPacket();
    const packets = curriculumPackets();
    const state = pendingState(packet, packets);
    const asset = packet.assets[0];
    const review = state.audioReviews[asset.assetId];
    const untouchedAssetId = packet.assets[1].assetId;
    state.competence[asset.language] = { proficiency: 'native', attested: true };

    const beforePlayback = structuredClone(state);
    expect(confirmCleanAudioApproval({
      review,
      requiredChecks: COURSE_AUDIO_HUMAN_CHECKS,
      competenceAttested: true,
    })).toEqual(expect.objectContaining({ ok: false }));
    expect(state).toEqual(beforePlayback);

    review.listened = true;
    const untouchedAudio = structuredClone(state.audioReviews[untouchedAssetId]);
    const untouchedCurriculum = structuredClone(state.curriculumReviews);
    const competence = structuredClone(state.competence);
    expect(confirmCleanAudioApproval({
      review,
      requiredChecks: COURSE_AUDIO_HUMAN_CHECKS,
      competenceAttested: true,
    })).toEqual({ ok: true, reason: '' });

    expect(review.listened).toBe(true);
    expect(review.status).toBe('approved');
    expect(Object.values(review.checks).every((value) => value === true)).toBe(true);
    expect(state.audioReviews[untouchedAssetId]).toEqual(untouchedAudio);
    expect(state.curriculumReviews).toEqual(untouchedCurriculum);
    expect(state.competence).toEqual(competence);
    expect(validationPassed(validateCourseReviewWorkbenchState({
      state,
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: false,
      now: new Date(REVIEWED_AT),
    }))).toBe(true);
  });

  it('never overwrites adverse audio evidence during quick approval', () => {
    const packet = audioPacket();
    const state = pendingState(packet, curriculumPackets());
    const review = state.audioReviews[packet.assets[0].assetId];
    review.listened = true;
    review.checks.naturalness = false;
    const failedCheckState = structuredClone(review);
    expect(cleanAudioApprovalBlocker({
      review,
      requiredChecks: COURSE_AUDIO_HUMAN_CHECKS,
      competenceAttested: true,
    })).toMatch(/marked Issue/iu);
    expect(confirmCleanAudioApproval({
      review,
      requiredChecks: COURSE_AUDIO_HUMAN_CHECKS,
      competenceAttested: true,
    }).ok).toBe(false);
    expect(review).toEqual(failedCheckState);

    review.checks.naturalness = null;
    review.unresolvedIssues = ['Voice B sounds clipped.'];
    const issueState = structuredClone(review);
    expect(confirmCleanAudioApproval({
      review,
      requiredChecks: COURSE_AUDIO_HUMAN_CHECKS,
      competenceAttested: true,
    }).ok).toBe(false);
    expect(review).toEqual(issueState);

    review.unresolvedIssues = [];
    review.status = 'rejected';
    const rejectedState = structuredClone(review);
    expect(confirmCleanAudioApproval({
      review,
      requiredChecks: COURSE_AUDIO_HUMAN_CHECKS,
      competenceAttested: true,
    }).ok).toBe(false);
    expect(review).toEqual(rejectedState);
  });

  it('quick-approves only one pending curriculum scope and preserves adverse evidence', () => {
    const packet = audioPacket();
    const packets = curriculumPackets();
    const state = pendingState(packet, packets);
    const scope = packets[0].scopes[0];
    const review = state.curriculumReviews[scope.id];
    const untouchedScopeId = packets[0].scopes[1].id;
    state.competence[scope.language] = { proficiency: 'native', attested: true };
    const untouchedScope = structuredClone(state.curriculumReviews[untouchedScopeId]);

    expect(confirmCleanCurriculumApproval({
      review,
      requiredChecks: scope.requiredChecks,
      competenceAttested: true,
    })).toEqual({ ok: true, reason: '' });
    expect(review.decision).toBe('approved');
    expect(Object.values(review.checks).every((value) => value === true)).toBe(true);
    expect(state.curriculumReviews[untouchedScopeId]).toEqual(untouchedScope);

    const blocked = pendingState(packet, packets).curriculumReviews[scope.id];
    blocked.checks.linguistic_accuracy = false;
    blocked.unresolvedIssues = ['Example needs correction.'];
    const blockedBefore = structuredClone(blocked);
    expect(cleanCurriculumApprovalBlocker({
      review: blocked,
      requiredChecks: scope.requiredChecks,
      competenceAttested: true,
    })).toMatch(/marked Issue/iu);
    expect(confirmCleanCurriculumApproval({
      review: blocked,
      requiredChecks: scope.requiredChecks,
      competenceAttested: true,
    }).ok).toBe(false);
    expect(blocked).toEqual(blockedBefore);
  });

  it('selects exactly the next incomplete filtered item and wraps without selecting the current item', () => {
    const items = [
      { id: 'first', complete: false },
      { id: 'second', complete: true },
      { id: 'third', complete: false },
    ];
    const isComplete = (item) => item.complete;
    expect(nextIncompleteReviewId({ items, currentId: 'first', isComplete })).toBe('third');
    expect(nextIncompleteReviewId({ items, currentId: 'third', isComplete })).toBe('first');
    expect(nextIncompleteReviewId({
      items: items.map((item) => ({ ...item, complete: item.id !== 'first' })),
      currentId: 'first',
      isComplete,
    })).toBe(null);
    expect(nextIncompleteReviewId({ items, currentId: 'missing', isComplete })).toBe(null);
  });

  it('keeps quick approval isolated until a saved candidate is committed in place', () => {
    const packet = audioPacket();
    const review = pendingState(packet, curriculumPackets()).audioReviews[packet.assets[0].assetId];
    review.listened = true;
    const pendingSnapshot = structuredClone(review);
    const candidateReview = structuredClone(review);

    expect(confirmCleanAudioApproval({
      review: candidateReview,
      requiredChecks: COURSE_AUDIO_HUMAN_CHECKS,
      competenceAttested: true,
    }).ok).toBe(true);
    expect(candidateReview.status).toBe('approved');
    expect(review).toEqual(pendingSnapshot);
    expect(review.status).toBe('pending');
    expect(restoreReviewSnapshot(review, candidateReview)).toBe(true);
    expect(review).toEqual(candidateReview);
    expect(review.status).toBe('approved');
  });

  it('binds saved decisions to the exact audio and curriculum inventories', () => {
    const packet = audioPacket();
    const packets = curriculumPackets();
    const state = approvedState();
    const changedAudio = structuredClone(packet);
    changedAudio.assets[0].audioSha256 = sha('replacement-audio');
    changedAudio.packetId = courseAudioReviewPacketId(changedAudio);
    const changedAudioValidation = validateCourseReviewWorkbenchState({
      state,
      audioPacket: changedAudio,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(changedAudioValidation)).toBe(false);
    expect(issueText(changedAudioValidation)).toMatch(/assignment.*mismatch/iu);

    const changedCurriculum = structuredClone(packets);
    changedCurriculum[0].scopes[0].reviewMaterial.title = 'Replacement curriculum';
    changedCurriculum[0].scopes[0].contentSha256 = courseV3ReviewableContentHash(
      changedCurriculum[0].scopes[0].reviewMaterial,
    );
    changedCurriculum[0].contentBundleSha256 = courseV3ReviewSha256({
      schema: 'CourseV3ReviewContentBundleV1',
      contentVersion: changedCurriculum[0].contentVersion,
      scopes: changedCurriculum[0].scopes.map(({ id, contentSha256 }) => ({ id, contentSha256 })),
    });
    const changedCurriculumValidation = validateCourseReviewWorkbenchState({
      state,
      audioPacket: packet,
      curriculumPackets: changedCurriculum,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(changedCurriculumValidation)).toBe(false);
    expect(issueText(changedCurriculumValidation)).toMatch(/assignment.*mismatch/iu);
  });

  it('preserves audio and unchanged curriculum decisions when review content is rebased', () => {
    const packet = audioPacket();
    const previousPackets = curriculumPackets();
    const state = approvedState(packet, previousPackets);
    const sourceState = structuredClone(state);
    const nextPackets = structuredClone(previousPackets);
    const changedScope = nextPackets[0].scopes.find((scope) => scope.language === 'en');
    const unchangedScope = nextPackets[0].scopes.find((scope) => scope.language === 'es');
    changedScope.reviewMaterial.title = 'Corrected English instruction';
    changedScope.contentSha256 = courseV3ReviewableContentHash(changedScope.reviewMaterial);
    nextPackets[0].contentBundleSha256 = courseV3ReviewSha256({
      schema: 'CourseV3ReviewContentBundleV1',
      contentVersion: nextPackets[0].contentVersion,
      scopes: nextPackets[0].scopes
        .map(({ id, contentSha256 }) => ({ id, contentSha256 }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    });

    const rebased = rebaseCourseReviewWorkbenchState({
      state,
      audioPacket: packet,
      previousCurriculumPackets: previousPackets,
      nextCurriculumPackets: nextPackets,
      updatedAt: REVIEWED_AT,
    });

    expect(rebased.state.audioReviews).toEqual(state.audioReviews);
    expect(rebased.state.competence).toEqual(state.competence);
    expect(rebased.state.curriculumReviews[unchangedScope.id]).toEqual(
      state.curriculumReviews[unchangedScope.id],
    );
    expect(rebased.state.curriculumReviews[changedScope.id]).toEqual({
      decision: 'pending',
      checks: Object.fromEntries(changedScope.requiredChecks.map((check) => [check, null])),
      unresolvedIssues: [],
    });
    expect(rebased.report).toEqual(expect.objectContaining({
      audioReviewsPreserved: 2,
      curriculumScopesPreserved: 1,
      curriculumScopesReset: 1,
      reviewedCurriculumScopesReset: 1,
      resetScopeIds: [changedScope.id],
    }));
    expect(state).toEqual(sourceState);
    expect(validateCourseReviewWorkbenchState({
      state: rebased.state,
      audioPacket: packet,
      curriculumPackets: nextPackets,
      requireComplete: false,
      now: new Date(REVIEWED_AT),
    }).ok).toBe(true);
  });

  it('reports removed curriculum scopes and any reviewed decisions they invalidate', () => {
    const packet = audioPacket();
    const previousPackets = curriculumPackets();
    const state = approvedState(packet, previousPackets);
    const nextPackets = structuredClone(previousPackets);
    const removedScope = nextPackets[0].scopes.find((scope) => scope.language === 'en');
    nextPackets[0].scopes = nextPackets[0].scopes
      .filter((scope) => scope.id !== removedScope.id);
    nextPackets[0].contentBundleSha256 = courseV3ReviewSha256({
      schema: 'CourseV3ReviewContentBundleV1',
      contentVersion: nextPackets[0].contentVersion,
      scopes: nextPackets[0].scopes
        .map(({ id, contentSha256 }) => ({ id, contentSha256 }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    });

    const rebased = rebaseCourseReviewWorkbenchState({
      state,
      audioPacket: packet,
      previousCurriculumPackets: previousPackets,
      nextCurriculumPackets: nextPackets,
      updatedAt: REVIEWED_AT,
    });

    expect(rebased.state.audioReviews).toEqual(state.audioReviews);
    expect(rebased.state.curriculumReviews).not.toHaveProperty(removedScope.id);
    expect(rebased.report).toEqual(expect.objectContaining({
      curriculumScopesBefore: 2,
      curriculumScopesAfter: 1,
      curriculumScopesRemoved: 1,
      curriculumScopesInvalidated: 1,
      reviewedCurriculumScopesRemoved: 1,
      reviewedCurriculumScopesInvalidated: 1,
      removedScopeIds: [removedScope.id],
      removedReviewedScopeIds: [removedScope.id],
    }));
    expect(validateCourseReviewWorkbenchState({
      state: rebased.state,
      audioPacket: packet,
      curriculumPackets: nextPackets,
      requireComplete: false,
      now: new Date(REVIEWED_AT),
    }).ok).toBe(true);
  });

  it('resets newly added curriculum scopes without reporting prior review loss', () => {
    const packet = audioPacket();
    const previousPackets = curriculumPackets();
    const state = approvedState(packet, previousPackets);
    const nextPackets = structuredClone(previousPackets);
    const addedScope = structuredClone(nextPackets[0].scopes[0]);
    addedScope.id = 'course-v3-en-a0:workbench-added';
    addedScope.reviewMaterial = {
      ...addedScope.reviewMaterial,
      id: 'workbench-en-added',
      title: 'New audited scope',
    };
    addedScope.contentSha256 = courseV3ReviewableContentHash(addedScope.reviewMaterial);
    nextPackets[0].scopes.push(addedScope);
    nextPackets[0].contentBundleSha256 = courseV3ReviewSha256({
      schema: 'CourseV3ReviewContentBundleV1',
      contentVersion: nextPackets[0].contentVersion,
      scopes: nextPackets[0].scopes
        .map(({ id, contentSha256 }) => ({ id, contentSha256 }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    });

    const rebased = rebaseCourseReviewWorkbenchState({
      state,
      audioPacket: packet,
      previousCurriculumPackets: previousPackets,
      nextCurriculumPackets: nextPackets,
      updatedAt: REVIEWED_AT,
    });

    expect(rebased.state.curriculumReviews[addedScope.id]).toEqual({
      decision: 'pending',
      checks: Object.fromEntries(addedScope.requiredChecks.map((check) => [check, null])),
      unresolvedIssues: [],
    });
    expect(rebased.report).toEqual(expect.objectContaining({
      curriculumScopesReset: 1,
      curriculumScopesInvalidated: 1,
      reviewedCurriculumScopesReset: 0,
      reviewedCurriculumScopesInvalidated: 0,
      resetScopeIds: [addedScope.id],
      resetReviewedScopeIds: [],
    }));
  });

  it('requires explicit proficiency, competence attestation, listening, and every check', () => {
    const packet = audioPacket();
    const packets = curriculumPackets();
    const incomplete = validateCourseReviewWorkbenchState({
      state: pendingState(),
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });

    expect(validationPassed(incomplete)).toBe(false);
    expect(issueText(incomplete)).toMatch(/proficiency/iu);
    expect(issueText(incomplete)).toMatch(/attest/iu);
    expect(issueText(incomplete)).toMatch(/listen|pending|incomplete/iu);

    const falseCheck = approvedState();
    falseCheck.audioReviews[packet.assets[0].assetId].checks.naturalness = false;
    const rejectedFalseCheck = validateCourseReviewWorkbenchState({
      state: falseCheck,
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(rejectedFalseCheck)).toBe(false);
    expect(issueText(rejectedFalseCheck)).toMatch(/naturalness|check/iu);

    const falseCurriculumCheck = approvedState();
    const scopeId = packets[0].scopes[0].id;
    falseCurriculumCheck.curriculumReviews[scopeId].checks.linguistic_accuracy = false;
    const rejectedCurriculumCheck = validateCourseReviewWorkbenchState({
      state: falseCurriculumCheck,
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(rejectedCurriculumCheck)).toBe(false);
    expect(issueText(rejectedCurriculumCheck)).toMatch(/linguistic_accuracy|check/iu);

    const unattested = approvedState();
    unattested.competence.es.attested = false;
    const rejectedUnattested = validateCourseReviewWorkbenchState({
      state: unattested,
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(rejectedUnattested)).toBe(false);
    expect(issueText(rejectedUnattested)).toMatch(/es.*attest|attest.*es/iu);

    const unexplainedAudioRejection = approvedState();
    unexplainedAudioRejection.audioReviews[packet.assets[0].assetId].status = 'rejected';
    unexplainedAudioRejection.audioReviews[packet.assets[0].assetId].unresolvedIssues = [];
    const rejectedWithoutAudioIssue = validateCourseReviewWorkbenchState({
      state: unexplainedAudioRejection,
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(rejectedWithoutAudioIssue)).toBe(false);
    expect(issueText(rejectedWithoutAudioIssue)).toMatch(/rejection.*issue|issue.*required/iu);

    const unexplainedCurriculumChange = approvedState();
    const unexplainedScopeId = packets[0].scopes[0].id;
    unexplainedCurriculumChange.curriculumReviews[unexplainedScopeId].decision = 'changes_requested';
    unexplainedCurriculumChange.curriculumReviews[unexplainedScopeId].unresolvedIssues = [];
    const rejectedWithoutCurriculumIssue = validateCourseReviewWorkbenchState({
      state: unexplainedCurriculumChange,
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(rejectedWithoutCurriculumIssue)).toBe(false);
    expect(issueText(rejectedWithoutCurriculumIssue)).toMatch(/decision.*issue|issue.*required/iu);

    const unevaluatedRejection = approvedState();
    const rejectedAssetId = packet.assets[0].assetId;
    unevaluatedRejection.audioReviews[rejectedAssetId].status = 'rejected';
    unevaluatedRejection.audioReviews[rejectedAssetId].checks.naturalness = null;
    unevaluatedRejection.audioReviews[rejectedAssetId].unresolvedIssues = ['Naturalness requires correction.'];
    const rejectedWithUnevaluatedCheck = validateCourseReviewWorkbenchState({
      state: unevaluatedRejection,
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(rejectedWithUnevaluatedCheck)).toBe(false);
    expect(issueText(rejectedWithUnevaluatedCheck)).toMatch(/not_evaluated/iu);

    const unevaluatedCurriculumChange = approvedState();
    const changedScopeId = packets[0].scopes[0].id;
    unevaluatedCurriculumChange.curriculumReviews[changedScopeId].decision = 'changes_requested';
    unevaluatedCurriculumChange.curriculumReviews[changedScopeId].checks.linguistic_accuracy = null;
    unevaluatedCurriculumChange.curriculumReviews[changedScopeId].unresolvedIssues = ['The example requires correction.'];
    const rejectedWithUnevaluatedCurriculumCheck = validateCourseReviewWorkbenchState({
      state: unevaluatedCurriculumChange,
      audioPacket: packet,
      curriculumPackets: packets,
      requireComplete: true,
      now: new Date(REVIEWED_AT),
    });
    expect(validationPassed(rejectedWithUnevaluatedCurriculumCheck)).toBe(false);
    expect(issueText(rejectedWithUnevaluatedCurriculumCheck)).toMatch(/not_evaluated/iu);
  });

  it('builds every unsigned audio decision with immutable packet and media hashes', () => {
    const packet = audioPacket();
    const state = approvedState();
    const reviews = buildUnsignedCourseAudioReviews({
      state,
      audioPacket: packet,
      curriculumPackets: curriculumPackets(),
      reviewedAt: REVIEWED_AT,
    });

    expect(reviews).toHaveLength(packet.assets.length);
    for (const asset of packet.assets) {
      const review = reviews.find((entry) => entry.assetId === asset.assetId);
      expect(review).toMatchObject({
        schema: 'CourseAudioHumanReviewV1',
        packetId: packet.packetId,
        assetId: asset.assetId,
        sourceSha256: asset.sourceSha256,
        audioSha256: asset.audioSha256,
        alignmentSha256: asset.alignmentSha256,
        status: 'approved',
        reviewerId: state.reviewerId,
        reviewRole: 'native_audio_reviewer',
        languageCompetence: {
          language: asset.language,
          proficiency: 'native',
          attested: true,
        },
        reviewedAt: REVIEWED_AT,
      });
      expect(review).not.toHaveProperty('signature');
      expect(Object.values(review.checks).every((value) => value === true)).toBe(true);
    }
  });

  it('binds curriculum attestations to scope hashes and creates deterministic evidence', () => {
    const packet = audioPacket();
    const packets = curriculumPackets();
    const state = approvedState();
    const first = buildCourseV3ReviewSubmission({
      state,
      audioPacket: packet,
      curriculumPackets: packets,
      reviewedAt: REVIEWED_AT,
    });
    const second = buildCourseV3ReviewSubmission({
      state: structuredClone(state),
      audioPacket: structuredClone(packet),
      curriculumPackets: structuredClone(packets),
      reviewedAt: REVIEWED_AT,
    });

    expect(first).toEqual(second);
    expect(first.linguistAttestations).toHaveLength(2);
    for (const scope of packets.flatMap((entry) => entry.scopes)) {
      expect(first.linguistAttestations.find((entry) => entry.scopeId === scope.id)).toMatchObject({
        schema: 'CourseV3LinguistAttestationV1',
        scopeId: scope.id,
        reviewerId: state.reviewerId,
        reviewedAt: REVIEWED_AT,
        decision: 'approved',
        contentSha256: scope.contentSha256,
      });
    }
    expect(new Set(first.linguistAttestations.map((entry) => entry.id)).size).toBe(2);

    const completedWithIssues = approvedState();
    const rejectedAsset = packet.assets[0].assetId;
    completedWithIssues.audioReviews[rejectedAsset] = {
      ...completedWithIssues.audioReviews[rejectedAsset],
      status: 'rejected',
      checks: {
        ...completedWithIssues.audioReviews[rejectedAsset].checks,
        naturalness: false,
      },
      unresolvedIssues: ['The final word is clipped.'],
    };
    const changedScope = packets[0].scopes[0].id;
    completedWithIssues.curriculumReviews[changedScope] = {
      ...completedWithIssues.curriculumReviews[changedScope],
      decision: 'changes_requested',
      checks: {
        ...completedWithIssues.curriculumReviews[changedScope].checks,
        linguistic_accuracy: false,
      },
      unresolvedIssues: ['Replace the ambiguous example.'],
    };
    const logOne = buildCourseReviewIssueLog({
      state: completedWithIssues,
      audioPacket: packet,
      curriculumPackets: packets,
      now: new Date(REVIEWED_AT),
    });
    const logTwo = buildCourseReviewIssueLog({
      state: structuredClone(completedWithIssues),
      audioPacket: structuredClone(packet),
      curriculumPackets: structuredClone(packets),
      now: new Date(REVIEWED_AT),
    });
    expect(logOne).toEqual(logTwo);
    expect(logOne.issues).toHaveLength(2);
    expect(logOne.issues.every((issue) => /^issue_(?:audio|scope)_[a-f0-9]{20}$/u.test(issue.id)))
      .toBe(true);
    expect(new Set(logOne.issues.map((issue) => issue.id)).size).toBe(2);
  });

  it('exports only explicit, complete unsigned evidence and rejects partial approval', () => {
    const packet = audioPacket();
    const packets = curriculumPackets();
    const complete = buildCourseReviewExportBundle({
      state: approvedState(),
      audioPacket: packet,
      curriculumPackets: packets,
      reviewedAt: REVIEWED_AT,
    });
    expect(JSON.stringify(complete)).not.toMatch(/hmac|secret|"signature"/iu);
    expect(JSON.stringify(complete)).toContain(packet.packetId);
    expect(JSON.stringify(complete)).toContain(packets[0].scopes[0].contentSha256);

    const partial = approvedState();
    partial.audioReviews[packet.assets[0].assetId].status = 'pending';
    expect(() => buildCourseReviewExportBundle({
      state: partial,
      audioPacket: packet,
      curriculumPackets: packets,
      reviewedAt: REVIEWED_AT,
    })).toThrow();
  });

  it('serves only loopback-bound, mapped private media with CSRF and hardened responses', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hablaya-review-workbench-'));
    const mediaPath = join(directory, 'review.mp3');
    const mediaBytes = Buffer.from('private-review-audio');
    await writeFile(mediaPath, mediaBytes);
    const packet = audioPacket();
    const packets = curriculumPackets();
    const csrfToken = 'test-only-workbench-csrf-token';
    const started = await startCourseReviewWorkbenchServer({
      port: 0,
      inputs: {
        audioPacket: packet,
        curriculumPackets: packets,
        mediaByAssetId: new Map(packet.assets.map((asset) => [asset.assetId, {
          path: mediaPath,
          size: mediaBytes.length,
        }])),
      },
      staticRoot: resolve('scripts/course-review-workbench'),
      privateRoot: join(directory, 'private'),
      reviewerId: 'rvw_linguist_enes_01',
      csrfToken,
    });

    try {
      expect(started.host).toBe('127.0.0.1');
      const session = await localRequest(started.url, { path: '/api/session' });
      expect(session.status).toBe(200);
      expect(session.headers['cache-control']).toMatch(/no-store/iu);
      expect(session.headers['content-security-policy']).toContain("default-src 'none'");
      expect(JSON.parse(session.body.toString('utf8'))).toMatchObject({
        csrfToken,
        reviewerId: 'rvw_linguist_enes_01',
      });

      const rootPage = await localRequest(started.url, { path: '/' });
      expect(rootPage.status).toBe(200);
      expect(rootPage.headers['cache-control']).toMatch(/no-store/iu);
      expect(rootPage.headers['content-security-policy']).toMatch(/script-src 'self'/u);
      const reviewActions = await localRequest(started.url, { path: '/review-actions.js' });
      expect(reviewActions.status).toBe(200);
      expect(reviewActions.headers['content-type']).toMatch(/text\/javascript/iu);
      expect(reviewActions.body.toString('utf8')).toMatch(/confirmCleanAudioApproval/u);

      const hostileHost = await localRequest(started.url, {
        path: '/api/session',
        headers: { Host: 'attacker.example' },
      });
      expect(hostileHost.status).toBe(403);

      const traversal = await localRequest(started.url, {
        path: '/..%2fpackage.json',
        headers: { Host: `127.0.0.1:${started.port}` },
      });
      expect(traversal.status).toBe(404);
      const audioTraversal = await localRequest(started.url, {
        path: '/api/audio/..%2freview.mp3',
        headers: { Host: `127.0.0.1:${started.port}` },
      });
      expect(audioTraversal.status).toBe(404);

      const assetId = packet.assets[0].assetId;
      const audio = await localRequest(started.url, {
        path: `/api/audio/${encodeURIComponent(assetId)}`,
      });
      expect(audio.status).toBe(200);
      expect(audio.body).toEqual(mediaBytes);
      expect(audio.headers['content-type']).toBe('audio/mpeg');
      expect(audio.headers['cache-control']).toMatch(/no-store/iu);
      const unknownAudio = await localRequest(started.url, { path: '/api/audio/not-in-media-map' });
      expect(unknownAudio.status).toBe(404);

      const draftBody = JSON.stringify({ csrfToken, state: pendingState() });
      const missingCsrf = await localRequest(started.url, {
        method: 'POST',
        path: '/api/draft',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(JSON.stringify({
            csrfToken: 'wrong-token',
            state: pendingState(),
          })),
        },
        body: JSON.stringify({ csrfToken: 'wrong-token', state: pendingState() }),
      });
      expect(missingCsrf.status).toBe(403);

      const saved = await localRequest(started.url, {
        method: 'POST',
        path: '/api/draft',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(draftBody),
          [COURSE_REVIEW_WORKBENCH_CSRF_HEADER]: csrfToken,
        },
        body: draftBody,
      });
      expect(saved.status).toBe(200);
      expect(saved.headers['cache-control']).toMatch(/no-store/iu);
    } finally {
      await new Promise((resolveClose, rejectClose) => started.server.close((error) => (
        error ? rejectClose(error) : resolveClose()
      )));
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('migrates only pristine V1 drafts and refuses to discard legacy checklist progress', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hablaya-review-v1-migration-'));
    const mediaPath = join(directory, 'review.mp3');
    await writeFile(mediaPath, Buffer.from('private-review-audio'));
    const packet = audioPacket();
    const packets = curriculumPackets();
    const inputs = {
      audioPacket: packet,
      curriculumPackets: packets,
      mediaByAssetId: new Map(packet.assets.map((asset) => [asset.assetId, {
        path: mediaPath,
        size: 20,
      }])),
    };
    const pristineRoot = join(directory, 'pristine');
    await mkdir(pristineRoot, { recursive: true });
    await writeFile(join(pristineRoot, 'draft.private.json'), JSON.stringify(legacyPendingState()));
    const started = await startCourseReviewWorkbenchServer({
      port: 0,
      inputs,
      staticRoot: resolve('scripts/course-review-workbench'),
      privateRoot: pristineRoot,
      reviewerId: 'rvw_linguist_enes_01',
      csrfToken: 'migration-csrf-token',
    });
    try {
      const response = await localRequest(started.url, { path: '/api/session' });
      expect(response.status).toBe(200);
      expect(JSON.parse(response.body.toString('utf8')).state.schema)
        .toBe(COURSE_REVIEW_WORKBENCH_STATE_SCHEMA);
    } finally {
      await new Promise((resolveClose, rejectClose) => started.server.close((error) => (
        error ? rejectClose(error) : resolveClose()
      )));
    }

    const progressedRoot = join(directory, 'progressed');
    await mkdir(progressedRoot, { recursive: true });
    await writeFile(join(progressedRoot, 'draft.private.json'), JSON.stringify(legacyPendingState({ progressed: true })));
    await expect(startCourseReviewWorkbenchServer({
      port: 0,
      inputs,
      staticRoot: resolve('scripts/course-review-workbench'),
      privateRoot: progressedRoot,
      reviewerId: 'rvw_linguist_enes_01',
      csrfToken: 'migration-csrf-token',
    })).rejects.toThrow('course_review_workbench_saved_draft_requires_manual_migration');
    await rm(directory, { recursive: true, force: true });
  });

  it('rejects private input paths that escape the repository root', async () => {
    await expect(loadCourseReviewWorkbenchInputs({
      repositoryRoot: resolve('.'),
      audioPacketPath: '../outside/private-audio-packet.json',
    })).rejects.toThrow('course_review_workbench_audio_packet_path_invalid');
  });

  it('rehashes every mapped MP3 before export evidence can be written', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hablaya-review-media-recheck-'));
    const mediaPath = join(directory, 'review.mp3');
    const original = Buffer.from('immutable-private-audio');
    await writeFile(mediaPath, original);
    const packet = audioPacket();
    for (const asset of packet.assets) {
      asset.bytes = original.length;
      asset.audioSha256 = createHash('sha256').update(original).digest('hex');
    }
    packet.packetId = courseAudioReviewPacketId(packet);
    const mediaByAssetId = new Map(packet.assets.map((asset) => [asset.assetId, {
      path: mediaPath,
      size: original.length,
    }]));
    try {
      await expect(verifyCourseReviewWorkbenchMedia({
        audioPacket: packet,
        mediaByAssetId,
        mediaRoot: directory,
      })).resolves.toMatchObject({ ok: true, verifiedAssets: packet.assets.length });
      const tampered = Buffer.from(original);
      tampered[0] ^= 0xff;
      await writeFile(mediaPath, tampered);
      await expect(verifyCourseReviewWorkbenchMedia({
        audioPacket: packet,
        mediaByAssetId,
        mediaRoot: directory,
      })).rejects.toThrow(/audio_hash_mismatch/iu);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses a completed export when an MP3 changes after server startup', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hablaya-review-export-recheck-'));
    const mediaPath = join(directory, 'review.mp3');
    const original = Buffer.from('immutable-private-audio');
    await writeFile(mediaPath, original);
    const packet = audioPacket();
    for (const asset of packet.assets) {
      asset.bytes = original.length;
      asset.audioSha256 = createHash('sha256').update(original).digest('hex');
    }
    packet.packetId = courseAudioReviewPacketId(packet);
    const packets = curriculumPackets();
    const state = approvedState(packet, packets);
    const privateRoot = join(directory, 'private');
    const csrfToken = 'export-recheck-csrf-token';
    const started = await startCourseReviewWorkbenchServer({
      port: 0,
      inputs: {
        audioPacket: packet,
        curriculumPackets: packets,
        mediaRoot: directory,
        mediaByAssetId: new Map(packet.assets.map((asset) => [asset.assetId, {
          path: mediaPath,
          size: original.length,
        }])),
      },
      staticRoot: resolve('scripts/course-review-workbench'),
      privateRoot,
      reviewerId: state.reviewerId,
      csrfToken,
    });
    try {
      const tampered = Buffer.from(original);
      tampered[tampered.length - 1] ^= 0xff;
      await writeFile(mediaPath, tampered);
      const body = JSON.stringify({ csrfToken, state });
      const response = await localRequest(started.url, {
        method: 'POST',
        path: '/api/export',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          [COURSE_REVIEW_WORKBENCH_CSRF_HEADER]: csrfToken,
        },
        body,
      });
      expect(response.status).toBe(500);
      expect(existsSync(join(privateRoot, 'exports'))).toBe(false);
    } finally {
      await new Promise((resolveClose, rejectClose) => started.server.close((error) => (
        error ? rejectClose(error) : resolveClose()
      )));
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('ships per-item audio, curriculum, competence, accessibility, and autosave controls without bulk approval', () => {
    const root = resolve('scripts/course-review-workbench');
    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    const css = readFileSync(resolve(root, 'styles.css'), 'utf8');
    const app = readFileSync(resolve(root, 'app.js'), 'utf8');
    const actions = readFileSync(resolve(root, 'review-actions.js'), 'utf8');
    const source = `${html}\n${css}\n${app}\n${actions}`;

    expect(source).toMatch(/<audio|new Audio|\.play\(/u);
    expect(source).toMatch(/listened/iu);
    expect(source).toMatch(/proficiency/iu);
    expect(source).toMatch(/attest/iu);
    expect(source).toMatch(/unresolvedIssues|unresolved issues/iu);
    expect(source).toMatch(/curriculum/iu);
    expect(source).toMatch(/autosave|saveState|\/api\/state/iu);
    expect(source).toMatch(/aria-live|aria-label|<label|role=/iu);
    expect(source).toMatch(/focus-visible/iu);
    expect(source).toMatch(/playedRatio|player\.played/iu);
    expect(source).toMatch(/role=["']tabpanel["']/iu);
    expect(html).toMatch(/id=["']sequential-mode["'][^>]*type=["']checkbox["']/iu);
    expect(source).toMatch(/Sequential review mode/iu);
    expect(source).toMatch(/confirmCleanAudioApproval|confirmCleanCurriculumApproval/u);
    expect(app).toMatch(/const candidateState = structuredClone\(state\)/u);
    expect(app).toMatch(/snapshotState: candidateState/u);
    expect(app).toMatch(/restoreReviewSnapshot\(review, candidateReview\)/u);
    expect(app).toMatch(/viewRevision === viewRevisionBeforeSave/u);
    expect(app).toMatch(/committedItemStillActive = activeTab === kind && activeId === item\.id/u);
    expect(app).toMatch(/elements\.competence\.inert = value/u);
    expect(app).toMatch(/sequentialSaveInFlight && !sequentialTransaction/u);
    expect(html).toMatch(/id=["']workbench-heading["'][^>]*tabindex=["']-1["']/iu);
    expect(html).toMatch(/id=["']workbench-card["'][^>]*aria-busy=["']false["']/iu);
    const sequentialToggleHandler = app.match(/elements\.sequentialMode\.addEventListener\('change',[\s\S]*?\n\s*\}\);/u)?.[0] || '';
    expect(sequentialToggleHandler).toMatch(/refreshSequentialAction\(\)/u);
    expect(sequentialToggleHandler).not.toMatch(/renderCurrentItem\(/u);
    expect(actions).not.toMatch(/\.listened\s*=\s*true/iu);
    expect(actions).not.toMatch(/unresolvedIssues\s*=/iu);
    expect(source).not.toMatch(/use this box only after listening elsewhere/iu);
    expect(source).not.toMatch(/data-(?:action|act)=["'](?:approve-all|bulk-approve)["']/iu);
    expect(source).not.toMatch(/\b(?:approveAll|bulkApprove)\s*\(/u);
    expect(html).not.toMatch(/<input\b[^>]*\schecked(?:\s|=|>)/iu);
    expect(html).not.toMatch(/<option\b[^>]*\sselected(?:\s|=|>)/iu);
  });

  it('keeps the private workbench outside production build output', () => {
    const vercelIgnore = readFileSync(resolve('.vercelignore'), 'utf8');
    const buildSource = readFileSync(resolve('scripts/build.mjs'), 'utf8');

    expect(vercelIgnore).toContain('scripts/course-review-workbench.mjs');
    expect(vercelIgnore).toContain('scripts/course-review-workbench/');
    expect(vercelIgnore).toContain('lib/course-review-workbench.js');
    expect(vercelIgnore).toContain('content/course-v3/drafts/');
    expect(vercelIgnore).toContain('.course-audio-work/');
    expect(vercelIgnore).toContain('.course-audio-release/');
    expect(vercelIgnore).toContain('.course-v3-review-packets/');
    expect(vercelIgnore).toContain('.course-review-workbench/');
    expect(buildSource).not.toMatch(/course-review-workbench/iu);
    expect(existsSync(resolve('dist/course-review-workbench'))).toBe(false);
    expect(existsSync(resolve('dist/scripts/course-review-workbench'))).toBe(false);
    expect(existsSync(resolve('dist/scripts/course-review-workbench.mjs'))).toBe(false);
  });
});
