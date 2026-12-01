import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import {
  CURRICULUM_VERSION,
  buildCurriculumFallbackPlan,
  placementRoadmapExplanation,
  validateCurriculumPlan,
  weeklySyllabusForPlan,
} from './curriculum.js';
import { getCoursePackV3 } from './course-v3.js';
import { projectCoursePlanV3 } from './course-v3-plan.js';
import { courseV3Access } from './course-v3-access.js';
import { courseV3RuntimePairAvailable } from './course-v3-runtime.js';
import {
  trackDocPath,
  trackSubdocPath,
} from './languageTracks.js';
import { nextLevel, validLevelOrNull } from './levels.js';

export const LEVEL_PROMOTION_VERSION = 1;

function promotionError(code, status = 409) {
  const error = new Error(code);
  error.status = status;
  return error;
}

function checkpointPassed(checkpoint = {}, fromLevel = '') {
  return checkpoint?.level === fromLevel
    && checkpoint?.passed === true
    && Number(checkpoint?.evidenceVersion || 0) >= 1
    && Number(checkpoint?.itemCount || 0) >= 4;
}

function languageMatches(value = {}, language = '') {
  const explicit = String(value?.targetLanguage || value?.language || '').trim().toLowerCase();
  return !explicit || explicit === String(language || '').trim().toLowerCase();
}

export function promotedPlanFrom({
  currentPlan = {},
  track = {},
  checkpoint = {},
  language = 'en',
  toLevel,
} = {}) {
  const level = validLevelOrNull(toLevel);
  if (!level) throw promotionError('invalid_promotion_level', 400);
  const nativeLanguage = String(
    currentPlan.nativeLanguage
      || track.nativeLanguage
      || 'es',
  ).trim().toLowerCase();
  const goals = Array.isArray(currentPlan.goals)
    ? currentPlan.goals.slice(0, 8)
    : Array.isArray(track.goals)
      ? track.goals.slice(0, 8)
      : [];
  const hoursPerWeek = Math.max(1, Math.min(20, Number(
    currentPlan.hoursPerWeek ?? track.hoursPerWeek,
  ) || 5));
  let dialectChoice = currentPlan.dialectChoice
    ?? track.dialectChoice
    ?? null;
  const courseAccess = courseV3Access(process.env);
  const pack = getCoursePackV3(language, level);
  if (!pack || !courseV3RuntimePairAvailable(
    courseAccess,
    language,
    nativeLanguage,
  )) {
    const fallback = buildCurriculumFallbackPlan({
      nativeLanguage,
      targetLanguage: language,
      level,
      goals,
      hoursPerWeek,
    });
    const plan = {
      ...fallback,
      targetLanguage: language,
      nativeLanguage,
      level,
      goals,
      hoursPerWeek,
      schemaVersion: 3,
      curriculumVersion: CURRICULUM_VERSION,
      provider: 'curriculum_fallback',
      model: `canonical-curriculum-v${CURRICULUM_VERSION}`,
      generatedAt: FieldValue.serverTimestamp(),
      dialectChoice,
      goalHints: Array.isArray(currentPlan.goalHints)
        ? currentPlan.goalHints.slice(0, 24)
        : Array.isArray(track.goalHints)
          ? track.goalHints.slice(0, 24)
          : [],
      goalsVersion: Number(currentPlan.goalsVersion ?? track.goalsVersion) || null,
      preferencesSnapshot: {
        goals,
        hoursPerWeek,
        dialectChoice,
      },
      promotion: {
        version: LEVEL_PROMOTION_VERSION,
        fromLevel: checkpoint.level,
        toLevel: level,
        checkpointAttemptId: checkpoint.attemptId || null,
        checkpointScore: Number(checkpoint.score || 0),
      },
    };
    plan.weeklySyllabus = weeklySyllabusForPlan(plan, { hoursPerWeek, level });
    plan.placementBridge = {
      ...placementRoadmapExplanation({ level }),
      previousLevel: checkpoint.level,
      checkpointScore: Number(checkpoint.score || 0),
      source: 'band_checkpoint',
    };
    const governance = validateCurriculumPlan(plan);
    if (!governance.ok) throw promotionError('promotion_plan_contract_failed', 500);
    plan.curriculumGovernance = governance;
    return plan;
  }
  if (!pack) throw promotionError('promotion_course_pack_missing', 500);
  dialectChoice ??= pack.defaultDialect ?? null;
  const reviewStatus = String(pack.review?.status || 'draft');
  const plan = projectCoursePlanV3({
    // The source level differs from the destination, so this is not used to
    // remap progress. Passing it still preserves compatibility if a reset or
    // interrupted promotion already installed a destination-band plan.
    existingPlan: currentPlan,
    targetLanguage: language,
    nativeLanguage,
    level,
    hoursPerWeek,
    goals,
    includePrivate: false,
    metadata: {
      generatedAt: FieldValue.serverTimestamp(),
      dialectChoice,
      scriptChoice: currentPlan.scriptChoice ?? track.scriptChoice ?? null,
      defaultDialect: pack.defaultDialect || null,
      scripts: (pack.scripts || []).map((script) => ({ ...script })),
      catalogReview: { ...(pack.review || { status: 'draft' }) },
      catalogReviewStatus: reviewStatus,
      catalogPublished: reviewStatus === 'published',
      catalogContractValidated: true,
      externallyCertified: pack.externallyCertified === true,
      goalHints: Array.isArray(currentPlan.goalHints)
        ? currentPlan.goalHints.slice(0, 24)
        : Array.isArray(track.goalHints)
          ? track.goalHints.slice(0, 24)
          : [],
      goalsVersion: Number(currentPlan.goalsVersion ?? track.goalsVersion) || null,
      preferencesSnapshot: {
        goals,
        hoursPerWeek,
        dialectChoice,
      },
      promotion: {
        version: LEVEL_PROMOTION_VERSION,
        fromLevel: checkpoint.level,
        toLevel: level,
        checkpointAttemptId: checkpoint.attemptId || null,
        checkpointScore: Number(checkpoint.score || 0),
      },
    },
  });
  plan.weeklySyllabus = weeklySyllabusForPlan(plan, { hoursPerWeek, level });
  plan.placementBridge = {
    ...placementRoadmapExplanation({ level }),
    previousLevel: checkpoint.level,
    checkpointScore: Number(checkpoint.score || 0),
    source: 'band_checkpoint',
  };
  const governance = validateCurriculumPlan(plan);
  if (!governance.ok) throw promotionError('promotion_plan_contract_failed', 500);
  plan.curriculumGovernance = governance;
  return plan;
}

/**
 * Atomically promote one language track after a passed CEFR band checkpoint.
 *
 * The completed checkpoint is the idempotency authority. The old plan is
 * archived, a deterministic next-band plan is installed, and the compatibility
 * profile mirror is updated only when this language is still the active track.
 */
export async function promoteCompletedLevel({
  uid,
  language,
  fromLevel,
} = {}) {
  const sourceLevel = validLevelOrNull(fromLevel);
  const targetLanguage = String(language || '').trim().toLowerCase();
  if (!uid || !targetLanguage || !sourceLevel) {
    throw promotionError('invalid_level_promotion', 400);
  }

  const store = db();
  const trackRef = store.doc(trackDocPath(uid, targetLanguage));
  const planRef = store.doc(trackSubdocPath(uid, targetLanguage, 'plan', 'current'));
  const checkpointRef = store.doc(trackSubdocPath(
    uid,
    targetLanguage,
    'levelCheckpoints',
    sourceLevel,
  ));
  const promotionRef = store.doc(trackSubdocPath(
    uid,
    targetLanguage,
    'levelPromotions',
    sourceLevel,
  ));
  const historyRef = store.doc(trackSubdocPath(
    uid,
    targetLanguage,
    'planHistory',
    sourceLevel,
  ));
  const profileRef = store.doc(`users/${uid}`);
  const legacyPlanRef = store.doc(`users/${uid}/plan/current`);

  return store.runTransaction(async (tx) => {
    const [
      checkpointSnap,
      promotionSnap,
      trackSnap,
      planSnap,
      profileSnap,
    ] = await Promise.all([
      tx.get(checkpointRef),
      tx.get(promotionRef),
      tx.get(trackRef),
      tx.get(planRef),
      tx.get(profileRef),
    ]);
    const checkpoint = checkpointSnap.exists ? (checkpointSnap.data() || {}) : {};
    if (!checkpointPassed(checkpoint, sourceLevel)) {
      throw promotionError('level_checkpoint_not_passed');
    }

    const existingPromotion = promotionSnap.exists ? (promotionSnap.data() || {}) : null;
    const sameCheckpoint = Boolean(checkpoint.attemptId)
      && existingPromotion?.checkpointAttemptId === checkpoint.attemptId;
    const destinationLevel = nextLevel(sourceLevel);
    const track = trackSnap.exists ? (trackSnap.data() || {}) : {};
    const currentPlan = planSnap.exists ? (planSnap.data() || {}) : {};
    const alreadyAtDestination = Boolean(destinationLevel)
      && validLevelOrNull(track.cefrLevel) === destinationLevel
      && validLevelOrNull(currentPlan.level) === destinationLevel;
    if (existingPromotion?.status === 'terminal'
      || (existingPromotion?.status === 'completed' && (sameCheckpoint || alreadyAtDestination))) {
      return {
        status: existingPromotion.status === 'terminal' ? 'terminal' : 'promoted',
        promoted: existingPromotion.status === 'completed',
        terminal: existingPromotion.status === 'terminal',
        replay: true,
        fromLevel: sourceLevel,
        toLevel: existingPromotion.toLevel || null,
      };
    }

    if (!destinationLevel) {
      const terminalResult = {
        version: LEVEL_PROMOTION_VERSION,
        status: 'terminal',
        fromLevel: sourceLevel,
        toLevel: null,
        language: targetLanguage,
        checkpointAttemptId: checkpoint.attemptId || null,
        completedAt: FieldValue.serverTimestamp(),
      };
      tx.set(promotionRef, terminalResult, { merge: false });
      tx.set(checkpointRef, {
        terminal: true,
        promotionStatus: 'terminal',
        promotionVersion: LEVEL_PROMOTION_VERSION,
      }, { merge: true });
      return {
        status: 'terminal',
        promoted: false,
        terminal: true,
        replay: false,
        fromLevel: sourceLevel,
        toLevel: null,
      };
    }

    if (!trackSnap.exists || !planSnap.exists) {
      throw promotionError('promotion_course_state_missing');
    }
    if (!languageMatches(track, targetLanguage) || !languageMatches(currentPlan, targetLanguage)) {
      throw promotionError('promotion_language_mismatch');
    }
    const trackLevel = validLevelOrNull(track.cefrLevel);
    const planLevel = validLevelOrNull(currentPlan.level);
    if (trackLevel !== sourceLevel || planLevel !== sourceLevel) {
      throw promotionError('promotion_course_state_changed');
    }

    const promotedPlan = promotedPlanFrom({
      currentPlan,
      track,
      checkpoint,
      language: targetLanguage,
      toLevel: destinationLevel,
    });
    const profile = profileSnap.exists ? (profileSnap.data() || {}) : {};
    const profileActiveLanguage = String(
      profile.activeTargetLanguage || profile.targetLanguage || '',
    ).trim().toLowerCase();
    const mirrorActiveTrack = profileActiveLanguage === targetLanguage;
    const promotionRecord = {
      version: LEVEL_PROMOTION_VERSION,
      status: 'completed',
      language: targetLanguage,
      fromLevel: sourceLevel,
      toLevel: destinationLevel,
      checkpointAttemptId: checkpoint.attemptId || null,
      checkpointScore: Number(checkpoint.score || 0),
      completedAt: FieldValue.serverTimestamp(),
    };

    tx.set(historyRef, {
      ...currentPlan,
      archivedAt: FieldValue.serverTimestamp(),
      archivedForPromotionTo: destinationLevel,
    }, { merge: false });
    tx.set(planRef, promotedPlan, { merge: false });
    tx.set(trackRef, {
      cefrLevel: destinationLevel,
      cefrSource: 'course_checkpoint',
      cefrAssessedAt: FieldValue.serverTimestamp(),
      planStaleAt: null,
      lastPromotion: promotionRecord,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.set(checkpointRef, {
      promotedTo: destinationLevel,
      promotionStatus: 'completed',
      promotionVersion: LEVEL_PROMOTION_VERSION,
      promotedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.set(promotionRef, promotionRecord, { merge: false });
    if (mirrorActiveTrack) {
      tx.set(profileRef, {
        cefrLevel: destinationLevel,
        cefrSource: 'course_checkpoint',
        cefrAssessedAt: FieldValue.serverTimestamp(),
        planStaleAt: null,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      tx.set(legacyPlanRef, promotedPlan, { merge: false });
    }

    return {
      status: 'promoted',
      promoted: true,
      terminal: false,
      replay: false,
      fromLevel: sourceLevel,
      toLevel: destinationLevel,
    };
  });
}

export const __levelPromotionTest = {
  checkpointPassed,
  languageMatches,
};
