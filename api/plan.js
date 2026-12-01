// Node runtime — generate a personalized learning plan.
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { getProfile } from '../lib/userProfile.js';
import {
  ensureLanguageTrack,
  readTrack,
  trackSubdocPath,
  writeTrack,
} from '../lib/languageTracks.js';
import { expandGoalHints, getGoalsFor, GOALS_VERSION, MAX_GOALS } from '../lib/languageGoals.js';
import { readBody } from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { readPlanForTrack } from '../lib/learner-state.js';
import { publicPlan } from '../lib/public-plan.js';
import { applyA0ScaffoldingToPlan } from '../lib/a0-scaffold.js';
import { getCoursePackV3 } from '../lib/course-v3.js';
import { projectCoursePlanV3 } from '../lib/course-v3-plan.js';
import {
  courseV3Access,
  isCourseV3Plan,
} from '../lib/course-v3-access.js';
import {
  courseV3RuntimePairAvailable,
  courseV3RuntimeReleaseEligible,
} from '../lib/course-v3-runtime.js';

import { pickAllowed } from '../lib/languages.js';
import { HABLAYA_LEVELS, DEFAULT_LEVEL } from '../lib/levels.js';
import {
  CURRICULUM_VERSION,
  attachCurriculumToPlan,
  buildCurriculumFallbackPlan,
  placementRoadmapExplanation,
  validateCurriculumPlan,
  weeklySyllabusForPlan,
} from '../lib/curriculum.js';

const ALLOWED_LEVELS = HABLAYA_LEVELS;

function availableCourseSelection(access, targetLanguage, nativeLanguage, level) {
  const pack = getCoursePackV3(targetLanguage, level);
  if (!pack || !courseV3RuntimePairAvailable(
    access,
    targetLanguage,
    nativeLanguage,
  )) return null;
  return {
    pack,
    releaseEligible: courseV3RuntimeReleaseEligible(
      access,
      targetLanguage,
      nativeLanguage,
    ),
    releaseTier: access?.mode === 'release' ? access.releaseTier || 'published' : null,
  };
}

// Validate that a dialectChoice belongs to the target language's defined
// option set. Returns the choice if valid, else null (server falls back to
// the language's default register on its own).
function validateDialectChoice(targetLanguage, choice) {
  if (typeof choice !== 'string' || !choice) return null;
  const groups = getGoalsFor(targetLanguage);
  if (!groups.dialectChoice) return null;
  return groups.dialectChoice.options.includes(choice) ? choice : null;
}

function preservedPlanMetadata(plan = {}) {
  const metadata = {};
  for (const key of [
    'generatedAt',
    'dialectChoice',
    'goalHints',
    'goalsVersion',
    'preferencesSnapshot',
    'placementBridge',
    'placementSnapshot',
    'weeklySyllabus',
    'curriculumGovernance',
  ]) {
    if (plan?.[key] !== undefined) metadata[key] = plan[key];
  }
  return metadata;
}

function projectStoredPlanV3(plan, resolved, {
  includePrivate = false,
  releaseEligible = false,
  releaseTier = null,
} = {}) {
  if (!plan) return null;
  const targetLanguage = pickAllowed(
    String(plan.targetLanguage || resolved.targetLanguage || 'en').slice(0, 5),
    resolved.targetLanguage || 'en',
  );
  const nativeLanguage = pickAllowed(
    String(plan.nativeLanguage || resolved.nativeLanguage || 'es').slice(0, 5),
    resolved.nativeLanguage || 'es',
  );
  const level = ALLOWED_LEVELS.includes(plan.level) ? plan.level : resolved.level;
  const pack = getCoursePackV3(targetLanguage, level);
  if (!pack) return null;
  const goals = Array.isArray(plan.goals) ? plan.goals : [];
  const hoursPerWeek = Math.max(1, Math.min(20, Number(plan.hoursPerWeek) || 5));
  const projected = projectCoursePlanV3({
    existingPlan: {
      ...plan,
      targetLanguage,
      nativeLanguage,
      level,
    },
    targetLanguage,
    nativeLanguage,
    level,
    goals,
    hoursPerWeek,
    includePrivate,
    metadata: {
      ...preservedPlanMetadata(plan),
      review: { ...pack.review },
      releaseEligible: releaseEligible === true,
      releaseTier,
    },
  });
  if (!projected.weeklySyllabus) {
    projected.weeklySyllabus = weeklySyllabusForPlan(projected, { hoursPerWeek, level });
  }
  projected.curriculumGovernance = validateCurriculumPlan(projected);
  return projected;
}

function buildLegacyPlan({
  targetLanguage,
  nativeLanguage,
  level,
  goals,
  hoursPerWeek,
  metadata,
}) {
  const fallback = buildCurriculumFallbackPlan({
    nativeLanguage,
    targetLanguage,
    level,
    goals,
    hoursPerWeek,
  });
  const attached = attachCurriculumToPlan({
    ...fallback,
    targetLanguage,
    nativeLanguage,
    level,
    goals,
    hoursPerWeek,
    generatedAt: metadata.generatedAt,
    provider: 'curriculum_fallback',
    model: `canonical-curriculum-v${CURRICULUM_VERSION}`,
    schemaVersion: 3,
    curriculumVersion: CURRICULUM_VERSION,
    dialectChoice: metadata.dialectChoice,
    goalHints: metadata.goalHints,
    goalsVersion: metadata.goalsVersion,
    preferencesSnapshot: metadata.preferencesSnapshot,
  }, { level, hoursPerWeek });
  const plan = {
    ...attached,
    placementBridge: metadata.placementBridge,
    placementSnapshot: metadata.placementSnapshot,
  };
  plan.weeklySyllabus = weeklySyllabusForPlan(plan, { hoursPerWeek, level });
  return plan;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method === 'GET') {
    try {
      const user = await requireUser(req);
      const url = new URL(req.url, 'http://x');
      const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage') || undefined;
      const resolved = await ensureLanguageTrack(user.uid, { targetLanguage: requestedLanguage }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: false, activate: false });
      const { plan: storedPlan } = await readPlanForTrack({
        uid: user.uid,
        language: resolved.targetLanguage,
        level: resolved.level,
        profile: resolved.profile,
        allowUnscopedLegacy: !requestedLanguage && !resolved.trackExists,
      });
      const courseAccess = courseV3Access(process.env);
      const courseSelection = availableCourseSelection(
        courseAccess,
        resolved.targetLanguage,
        resolved.nativeLanguage,
        resolved.level,
      );
      const plan = courseSelection
        ? projectStoredPlanV3(storedPlan, resolved, {
          includePrivate: false,
          releaseEligible: courseSelection.releaseEligible,
          releaseTier: courseSelection.releaseTier,
        })
        : isCourseV3Plan(storedPlan)
          ? null
          : applyA0ScaffoldingToPlan(storedPlan);
      return jsonResponse(res, 200, { plan: publicPlan(plan) }, corsHeaders(req));
    } catch (err) { return handleError(err, req, res); }
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'plan', limit: 20, windowSec: 60 });
    const body = await readBody(req);
    const profile = await getProfile(user.uid);
    const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
    const replaceGoals = body.replaceGoals === true;
    let targetLanguage = pickAllowed(String(
      (has('targetLanguage') ? body.targetLanguage : null)
      || (has('language') ? body.language : null)
      || profile.activeTargetLanguage
      || profile.targetLanguage
      || 'en',
    ).slice(0, 5), 'en');
    let nativeLanguage = pickAllowed(String(
      (has('nativeLanguage') ? body.nativeLanguage : null)
      || profile.nativeLanguage
      || 'es',
    ).slice(0, 5), 'es');
    let level = ALLOWED_LEVELS.includes(body.level)
      ? body.level
      : (ALLOWED_LEVELS.includes(profile.cefrLevel) ? profile.cefrLevel : DEFAULT_LEVEL);
    const incoming = { level, targetLanguage, nativeLanguage };
    if (has('goals') && (replaceGoals || (Array.isArray(body.goals) && body.goals.length > 0))) {
      incoming.goals = body.goals;
    }
    if (has('hoursPerWeek')) incoming.hoursPerWeek = Number(body.hoursPerWeek);

    // Profile takes precedence — placement test or prior plan-gen wrote
    // these fields. Body still wins on the very first plan generation.
    const resolved = await ensureLanguageTrack(user.uid, incoming, {
      level: DEFAULT_LEVEL,
      targetLanguage: 'en',
      nativeLanguage: 'es',
      hoursPerWeek: Number.isFinite(profile.hoursPerWeek) ? profile.hoursPerWeek : 5,
    }, { profile, create: true, activate: true, useIncomingLevelForNewTrack: true });
    nativeLanguage = resolved.nativeLanguage;
    targetLanguage = resolved.targetLanguage;
    level = resolved.level;

    // Validate dialectChoice against the resolved targetLanguage (the
    // language we're actually building the plan for, which may differ from
    // the body if the user's profile already had a target language saved).
    const trackSnap = await readTrack(user.uid, targetLanguage).catch(() => ({ exists: false, data: {} }));
    const trackData = trackSnap.data || resolved.track || {};
    const existingPlanRead = await readPlanForTrack({
      uid: user.uid,
      language: targetLanguage,
      level,
      profile,
      allowUnscopedLegacy: false,
    }).catch(() => ({ plan: null }));
    const savedPreferences = existingPlanRead?.plan?.preferencesSnapshot
      && typeof existingPlanRead.plan.preferencesSnapshot === 'object'
      ? existingPlanRead.plan.preferencesSnapshot
      : {};
    let goals = has('goals') && (replaceGoals || (Array.isArray(body.goals) && body.goals.length > 0))
      ? body.goals
      : (Array.isArray(trackData.goals)
        ? trackData.goals
        : Array.isArray(savedPreferences.goals)
          ? savedPreferences.goals
          : profile.goals);
    goals = (Array.isArray(goals) ? goals : [])
      .slice(0, MAX_GOALS)
      .map((goal) => String(goal).slice(0, 60));
    let hoursPerWeek = has('hoursPerWeek')
      ? Number(body.hoursPerWeek)
      : (Number.isFinite(trackData.hoursPerWeek)
        ? trackData.hoursPerWeek
        : Number.isFinite(savedPreferences.hoursPerWeek)
          ? savedPreferences.hoursPerWeek
          : profile.hoursPerWeek);
    hoursPerWeek = Math.max(1, Math.min(20, Number(hoursPerWeek) || 5));
    const dialectInput = has('dialectChoice')
      ? body.dialectChoice
      : (trackData.dialectChoice || savedPreferences.dialectChoice || profile.dialectChoice || null);
    const dialectChoice = validateDialectChoice(targetLanguage, dialectInput);

    // Expand the user's flat goal id list into prompt-ready hints. Unknown
    // ids (legacy 'exam', 'conversational', or anything else) pass through
    // as-is so the AI prompt still receives meaningful intent.
    const goalHints = expandGoalHints(targetLanguage, goals);

    // Persist onboarding choices to the profile so future AI calls resolve
    // them server-side. If placement set cefrSource:'placement' already, do
    // NOT overwrite the level — placement is the higher-confidence signal.
    const profilePatch = {
      targetLanguage, nativeLanguage,
      goals, hoursPerWeek,
      // Adaptive-goals system: persist the version + the validated dialect
      // choice + the expanded hints (cached so chat/voice tutor calls don't
      // need to re-expand on every request). Hints are <= 24 short strings.
      goalsVersion: GOALS_VERSION,
      dialectChoice: dialectChoice || null,
      goalHints,
      isProvisional: false,
    };
    if (!trackData.cefrLevel || trackData.cefrSource !== 'placement') {
      profilePatch.cefrLevel = level;
      if (!trackData.cefrSource) profilePatch.cefrSource = 'self';
      if (!trackData.cefrAssessedAt) profilePatch.cefrAssessedAt = FieldValue.serverTimestamp();
    }
    await writeTrack(user.uid, targetLanguage, profilePatch, { activate: true });

    const placementEvidence = trackData.placementEvidence && typeof trackData.placementEvidence === 'object'
      ? trackData.placementEvidence
      : {};
    const metadata = {
      generatedAt: FieldValue.serverTimestamp(),
      dialectChoice: dialectChoice || null,
      goalHints,
      goalsVersion: GOALS_VERSION,
      preferencesSnapshot: {
        goals,
        hoursPerWeek,
        dialectChoice: dialectChoice || null,
      },
      placementBridge: placementRoadmapExplanation({
        level,
        skillScores: placementEvidence.skillScores || profile?.placementSkillScores || null,
        receptiveBand: placementEvidence.receptiveBand || profile?.placementReceptiveBand || '',
        productiveBand: placementEvidence.productiveBand || profile?.placementProductiveBand || '',
        speakingBand: placementEvidence.speakingBand || profile?.placementSpeakingBand || '',
      }),
      placementSnapshot: {
        source: trackData.cefrSource || profile?.cefrSource || null,
        assessedAt: trackData.cefrAssessedAt || profile?.cefrAssessedAt || null,
        receptiveBand: placementEvidence.receptiveBand || profile?.placementReceptiveBand || null,
        productiveBand: placementEvidence.productiveBand || profile?.placementProductiveBand || null,
        speakingBand: placementEvidence.speakingBand || profile?.placementSpeakingBand || null,
        skillScores: placementEvidence.skillScores || profile?.placementSkillScores || null,
      },
    };
    const courseAccess = courseV3Access(process.env);
    const courseSelection = availableCourseSelection(
      courseAccess,
      targetLanguage,
      nativeLanguage,
      level,
    );
    let plan;
    let responseSource;
    if (courseSelection) {
      const { pack } = courseSelection;
      metadata.review = { ...pack.review };
      metadata.releaseEligible = courseSelection.releaseEligible;
      metadata.releaseTier = courseSelection.releaseTier;
      plan = projectCoursePlanV3({
        existingPlan: existingPlanRead?.plan || null,
        targetLanguage,
        nativeLanguage,
        level,
        hoursPerWeek,
        goals,
        includePrivate: true,
        metadata,
      });
      plan.weeklySyllabus = weeklySyllabusForPlan(plan, { hoursPerWeek, level });
      responseSource = 'course_catalog';
    } else {
      plan = buildLegacyPlan({
        targetLanguage,
        nativeLanguage,
        level,
        hoursPerWeek,
        goals,
        metadata,
      });
      responseSource = 'curriculum_fallback';
    }
    const governance = validateCurriculumPlan(plan);
    if (!governance.ok) {
      const error = new Error('plan_contract_failed');
      error.status = 500;
      throw error;
    }
    plan.curriculumGovernance = governance;
    await db().doc(trackSubdocPath(user.uid, targetLanguage, 'plan', 'current')).set(plan, { merge: false });
    await db().doc(`users/${user.uid}/plan/current`).set(plan, { merge: false });
    await writeTrack(user.uid, targetLanguage, {
      planStaleAt: FieldValue.delete(),
    }, { activate: true });

    const learnerPlan = courseSelection
      ? projectCoursePlanV3({
        existingPlan: plan,
        targetLanguage,
        nativeLanguage,
        level,
        hoursPerWeek,
        goals,
        includePrivate: false,
        metadata: {
          ...metadata,
          weeklySyllabus: plan.weeklySyllabus,
          curriculumGovernance: governance,
        },
      })
      : plan;
    return jsonResponse(res, 200, {
      plan: publicPlan(learnerPlan),
      source: responseSource,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
