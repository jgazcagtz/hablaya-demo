// Node runtime — read/write user progress.
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { logWarn } from '../lib/logger.js';
import { recordOpsEvent } from '../lib/ops-telemetry.js';
import { db } from '../lib/firebase-admin.js';
import { localDayKey } from '../lib/timezone.js';
import { readBody as _readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { ensureLanguageTrack, trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import {
  awardProgressEvent,
  isValidProgressEvent,
  levelFromXP,
  levelTitle,
  resolveTzOffset,
} from '../lib/progress-events.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { recordCorrectness } from '../lib/correctness.js';
import { topicById } from '../lib/curriculum.js';
import { summarizeCurriculumProgress } from '../lib/curriculumProgress.js';
import { buildCourseState, buildSkillProfile } from '../lib/course-state.js';
import { readPlanForTrack, readProgressSummaryForTrack } from '../lib/learner-state.js';
import {
  accountDailyXpPath,
  ensureAccountProgressSummary,
  overlayAccountProgress,
  seedAccountProgress,
} from '../lib/account-progress.js';
import { recordActivitySummary } from '../lib/activity-summary.js';
import { getCoursePackV3 } from '../lib/course-v3.js';
import {
  mapLegacyLessonProgress,
  progressAliasesForLesson,
  projectCoursePlanV3,
} from '../lib/course-v3-plan.js';
import {
  courseV3Access,
  isCourseV3Plan,
} from '../lib/course-v3-access.js';
import { courseV3RuntimePairAvailable } from '../lib/course-v3-runtime.js';

// readPathStats is the heaviest read on this route: it loads the plan, projects
// the V3 catalog, then runs four Firestore reads — two of them unbounded
// collection scans (lessonProgress, curriculumProgress). It shares the 1200ms
// best-effort default with the cheap reads, which is why one learner with a long
// history kept producing `path_stats_read_failed`. It gets its own measured,
// environment-tunable budget instead.
const PROGRESS_PATH_STATS_MS = Number(process.env.PROGRESS_PATH_STATS_MS) || 3_500;

const readBody = (req) => _readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });

function mapActivitySummaryToV3(activitySummary, plan) {
  if (!activitySummary || !plan || plan.schemaVersion < 4) return activitySummary;
  const aliases = new Map();
  for (const unit of plan.units || []) {
    for (const lesson of unit.lessons || []) {
      for (const alias of progressAliasesForLesson(lesson)) aliases.set(alias, lesson.id);
    }
  }
  const mapEntry = (entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const previousLessonId = String(entry.lessonId || '');
    const lessonId = aliases.get(previousLessonId) || previousLessonId;
    let courseRunId = String(entry.courseRunId || '');
    if (lessonId && previousLessonId && lessonId !== previousLessonId
      && courseRunId.endsWith(`:${previousLessonId}`)) {
      courseRunId = `${courseRunId.slice(0, -previousLessonId.length)}${lessonId}`;
    }
    return {
      ...entry,
      ...(lessonId ? { lessonId } : {}),
      ...(courseRunId ? { courseRunId } : {}),
    };
  };
  return {
    ...activitySummary,
    recent: Array.isArray(activitySummary.recent)
      ? activitySummary.recent.map(mapEntry)
      : activitySummary.recent,
    byActivity: activitySummary.byActivity && typeof activitySummary.byActivity === 'object'
      ? Object.fromEntries(
        Object.entries(activitySummary.byActivity).map(([id, entry]) => [id, mapEntry(entry)]),
      )
      : activitySummary.byActivity,
  };
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ __timeout: true, label }), ms);
  });
  return Promise.race([
    Promise.resolve(promise).then((value) => ({ value }), (error) => ({ error })),
    timeout,
  ]).finally(() => clearTimeout(timer));
}

async function bestEffort(label, promise, fallback, { uid, timeoutMs = 1200 } = {}) {
  const startedAt = Date.now();
  const out = await withTimeout(promise, timeoutMs, label);
  if (out?.value !== undefined) return out.value;
  logWarn('progress', `${label}_read_failed`, {
    uid,
    timedOut: !!out?.__timeout,
    // Measured, not guessed: without the elapsed time and the budget it missed,
    // a latency regression looks identical to a too-tight ceiling.
    elapsedMs: Date.now() - startedAt,
    budgetMs: timeoutMs,
    err: out?.error?.message || out?.error || null,
  });
  return fallback;
}

// Returns 7-day weekly XP sparkline by reading day buckets, anchored on the
// user's local-day so the rightmost bar is "today" in their timezone.
async function readWeeklySpark(uid, language, tzOffsetMinutes = 0) {
  const days = [];
  const out = [];
  const now = Date.now();
  for (let i = 6; i >= 0; i--) {
    days.push(localDayKey(tzOffsetMinutes, now - i * 86400000));
  }
  try {
    const xpDocs = await Promise.all(days.map(async (day) => {
      const [accountSnap, trackSnap] = await Promise.all([
        db().doc(accountDailyXpPath(uid, day)).get(),
        db().doc(trackSubdocPath(uid, language, 'dailyXp', day)).get(),
      ]);
      if (accountSnap.exists) return accountSnap.data().xp || 0;
      return trackSnap.exists ? (trackSnap.data().xp || 0) : 0;
    }));
    xpDocs.forEach((xp) => out.push(xp));
  } catch {
    days.forEach(() => out.push(0));
  }
  return out;
}

async function readAccountBadges(uid, language) {
  const [accountSnap, trackSnap] = await Promise.all([
    db().collection(`users/${uid}/badges`).get(),
    db().collection(trackCollectionPath(uid, language, 'badges')).get(),
  ]);
  const byId = new Map();
  for (const doc of trackSnap?.docs || []) byId.set(doc.id, doc);
  for (const doc of accountSnap?.docs || []) byId.set(doc.id, doc);
  return { docs: [...byId.values()] };
}

async function readPathStats(uid, language, {
  level = DEFAULT_LEVEL,
  profile = null,
  nativeLanguage = profile?.nativeLanguage || 'en',
  track = null,
  allowUnscopedLegacy = false,
  now = Date.now(),
} = {}) {
  const { plan: storedPlan } = await readPlanForTrack({
    uid,
    language,
    level,
    profile,
    allowUnscopedLegacy,
  });
  let plan = storedPlan;
  let catalog = null;
  const courseAccess = courseV3Access(process.env);
  const runtimeLevel = storedPlan?.level || level;
  const runtimeNativeLanguage = storedPlan?.nativeLanguage || nativeLanguage;
  const pack = storedPlan ? getCoursePackV3(language, runtimeLevel) : null;
  const courseAvailable = Boolean(pack) && courseV3RuntimePairAvailable(
    courseAccess,
    language,
    runtimeNativeLanguage,
  );
  if (!courseAvailable && isCourseV3Plan(storedPlan)) {
    plan = null;
  } else if (storedPlan && courseAvailable) {
    if (pack) {
      try {
        const reviewStatus = String(pack.review?.status || 'draft');
        plan = projectCoursePlanV3({
          existingPlan: storedPlan,
          targetLanguage: language,
          nativeLanguage: runtimeNativeLanguage,
          level: runtimeLevel,
          hoursPerWeek: storedPlan.hoursPerWeek || track?.hoursPerWeek || 5,
          goals: storedPlan.goals || track?.goals || [],
          includePrivate: false,
          metadata: {
            dialectChoice: storedPlan.dialectChoice ?? track?.dialectChoice ?? pack.defaultDialect ?? null,
            scriptChoice: storedPlan.scriptChoice ?? track?.scriptChoice ?? null,
            defaultDialect: pack.defaultDialect || null,
            scripts: (pack.scripts || []).map((script) => ({ ...script })),
            catalogReviewStatus: reviewStatus,
            catalogPublished: reviewStatus === 'published',
            catalogContractValidated: true,
          },
        });
        catalog = {
          schema: pack.schema,
          packId: pack.id,
          catalogVersion: pack.catalogVersion,
          contentVersion: pack.contentVersion,
          reviewStatus,
          published: reviewStatus === 'published',
        };
      } catch (error) {
        // A stored V2 plan remains readable if a catalog projection cannot be
        // materialized. This is a compatibility fallback, never a publication
        // or migration of the source document.
        logWarn('progress', 'course_v3_projection_failed', {
          uid,
          language,
          err: error?.message || error,
        });
        plan = storedPlan;
      }
    }
  }
  const lessons = [];
  (plan?.units || []).forEach((unit, ui) => {
    (unit.lessons || []).forEach((lesson, li) => {
      lessons.push({
        id: lesson.id || `u${ui}l${li}`,
        unitIndex: ui,
        lessonIndex: li,
        unitTitle: unit.title || `Unit ${ui + 1}`,
        title: lesson.title || `Lesson ${li + 1}`,
        type: lesson.type || 'conversation',
        topicId: lesson.topicId || lesson.curriculum?.topicId || null,
        curriculum: lesson.curriculum || null,
        learnerCopy: lesson.learnerCopy || { title: lesson.title || '', canDo: lesson.description || '' },
      });
    });
  });
  const [progressSnap, curriculumSnap, activitySummarySnap, levelCheckpointSnap] = await Promise.all([
    db().collection(trackCollectionPath(uid, language, 'lessonProgress')).get(),
    db().collection(trackCollectionPath(uid, language, 'curriculumProgress')).get().catch(() => ({ docs: [] })),
    db().doc(trackSubdocPath(uid, language, 'activitySummary', 'current')).get()
      .catch(() => ({ exists: false, data: () => ({}) })),
    db().doc(trackSubdocPath(uid, language, 'levelCheckpoints', plan?.level || level)).get()
      .catch(() => ({ exists: false, data: () => ({}) })),
  ]);
  const storedProgress = {};
  progressSnap.docs.forEach((doc) => { storedProgress[doc.id] = doc.data() || {}; });
  const mapped = plan?.schemaVersion >= 4
    ? mapLegacyLessonProgress(storedProgress, plan)
    : { progress: storedProgress, migrations: [] };
  const progress = mapped.progress;
  const completedCount = lessons.filter((lesson) => progress[lesson.id]?.status === 'completed').length;
  const curriculumRows = (curriculumSnap.docs || []).map((doc) => ({ id: doc.id, topicId: doc.id, ...(doc.data() || {}) }));
  const curriculum = summarizeCurriculumProgress(curriculumRows, plan, now);
  const storedActivitySummary = activitySummarySnap.exists ? (activitySummarySnap.data() || {}) : null;
  const activitySummary = mapActivitySummaryToV3(storedActivitySummary, plan);
  const storedLevelCheckpoint = levelCheckpointSnap.exists ? (levelCheckpointSnap.data() || {}) : null;
  const levelCheckpoint = storedLevelCheckpoint
    ? {
        ...storedLevelCheckpoint,
        completedAtMs: storedLevelCheckpoint.completedAt?.toMillis?.()
          ?? Number(storedLevelCheckpoint.completedAtMs || 0),
      }
    : null;
  const courseState = buildCourseState({
    plan,
    lessonProgress: progress,
    curriculumProgress: curriculumRows,
    activitySummary,
    levelCheckpoint,
    now,
  });
  return {
    completedCount,
    total: lessons.length,
    completionPct: lessons.length ? completedCount / lessons.length : 0,
    nextLesson: lessons.find((lesson) => progress[lesson.id]?.status !== 'completed') || null,
    curriculum,
    courseState,
    curriculumRows,
    activitySummary,
    catalog,
    progressMigrationCount: mapped.migrations.length,
  };
}

function normalizeEvidenceScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const scaled = n > 1 ? n / 100 : n;
  return Math.max(0, Math.min(1, scaled));
}

function pronunciationEvidence(payload = {}) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.recordCorrectness === false) return null;
  const skill = String(payload.skill || '').toLowerCase();
  const weakItems = Array.isArray(payload.weakItems)
    ? payload.weakItems
    : Array.isArray(payload.weakWords)
      ? payload.weakWords
      : [];
  const score = normalizeEvidenceScore(
    payload.pronunciationScore
      ?? payload.overallScore
      ?? (payload.scoreKind === 'pronunciation' ? payload.score : undefined),
  );
  const toneScore = normalizeEvidenceScore(payload.toneScore);
  const focusType = String(payload.focusType || payload.focus?.type || '').trim().toLowerCase();
  const hasEvidence = skill === 'pronunciation'
    || weakItems.length > 0
    || focusType
    || toneScore != null;
  if (!hasEvidence) return null;
  return {
    score,
    toneScore,
    focusType: focusType || (toneScore != null ? 'tone' : 'sound'),
    weakItems,
    context: String(payload.targetPhrase || payload.targetText || payload.phrase || payload.context || '').trim(),
  };
}

const MASTERY_SKILL_KEYS = new Set([
  'speaking', 'listening', 'reading', 'writing', 'grammar', 'vocab', 'pronunciation',
]);

function validMasteryScore(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

export function validMasteryCheckPayload(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const topicId = String(payload.topicId || '').trim();
  if (!topicId || !topicById(topicId)) return false;
  if (payload.evidenceVersion !== 2) return false;
  if (!Number.isInteger(payload.itemCount) || payload.itemCount < 3 || payload.itemCount > 8) return false;
  if (!validMasteryScore(payload.score)) return false;
  const skillScores = payload.skillScores;
  if (!skillScores || typeof skillScores !== 'object' || Array.isArray(skillScores)) return false;
  const entries = Object.entries(skillScores);
  return entries.length > 0 && entries.every(([skill, score]) =>
    MASTERY_SKILL_KEYS.has(String(skill).toLowerCase()) && validMasteryScore(score));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }

  try {
    const user = await requireUser(req);

    if (req.method === 'GET') {
      // GET requests carry tz via query string so the sparkline anchors on the
      // user's local-day. Fall back to the persisted offset if absent.
      const url = new URL(req.url, 'http://x');
      const queryTz = url.searchParams.get('tz');
      const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage') || undefined;
      const resolvedTrack = await ensureLanguageTrack(user.uid, { targetLanguage: requestedLanguage }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: false, activate: false });
      const language = resolvedTrack.targetLanguage;
      const tzOffsetMinutes = await resolveTzOffset(user.uid, queryTz != null ? queryTz : undefined);
      const summaryRead = await readProgressSummaryForTrack({
        uid: user.uid,
        language,
        profile: resolvedTrack.profile,
        allowUnscopedLegacy: !requestedLanguage && !resolvedTrack.trackExists,
      });
      const trackSummary = summaryRead.summary ? { ...summaryRead.summary } : {
        wordsLearned: 0, hoursThisWeek: 0, hoursTotal: 0, sessions: 0,
        gameCompletions: 0, skills: {},
      };
      const accountPromise = bestEffort(
        'account_progress',
        ensureAccountProgressSummary({
          uid: user.uid,
          language,
          trackSummary,
        }),
        seedAccountProgress({}, trackSummary, { language }),
        { uid: user.uid },
      );
      const recentPromise = bestEffort(
        'recent_conversations',
        db().collection(trackCollectionPath(user.uid, language, 'conversations')).orderBy('updatedAt', 'desc').limit(8).get(),
        null,
        { uid: user.uid },
      );
      const badgesPromise = bestEffort(
        'badges',
        readAccountBadges(user.uid, language),
        null,
        { uid: user.uid },
      );
      const sparkPromise = bestEffort(
        'weekly_spark',
        readWeeklySpark(user.uid, language, tzOffsetMinutes),
        [0, 0, 0, 0, 0, 0, 0],
        { uid: user.uid },
      );
      const pathPromise = bestEffort(
        'path_stats',
        readPathStats(user.uid, language, {
          level: resolvedTrack.level,
          profile: resolvedTrack.profile,
          nativeLanguage: resolvedTrack.nativeLanguage,
          track: resolvedTrack.track,
          allowUnscopedLegacy: !requestedLanguage && !resolvedTrack.trackExists,
        }),
        {
          completedCount: 0,
          total: 0,
          completionPct: 0,
          nextLesson: null,
          curriculumRows: [],
          courseState: buildCourseState(),
          catalog: null,
          progressMigrationCount: 0,
        },
        { uid: user.uid, timeoutMs: PROGRESS_PATH_STATS_MS },
      );
      const [accountSummary, recentConvs, badgesSnap, weeklySpark, pathStats] = await Promise.all([
        accountPromise,
        recentPromise,
        badgesPromise,
        sparkPromise,
        pathPromise,
      ]);
      const summary = overlayAccountProgress(trackSummary, accountSummary);
      // Compute level on-read.
      summary.level = levelFromXP(summary.xp);
      summary.accountLevel = summary.level;
      summary.levelTitle = levelTitle(summary.level);
      summary.weeklySpark = weeklySpark;
      summary.cefrLevel = resolvedTrack.level;
      summary.skills = summary.skills && typeof summary.skills === 'object' ? summary.skills : {};
      summary.track = {
        targetLanguage: language,
        nativeLanguage: resolvedTrack.nativeLanguage,
        level: resolvedTrack.level,
      };
      summary.path = {
        completedCount: pathStats.completedCount,
        total: pathStats.total,
        completionPct: pathStats.completionPct,
        nextLesson: pathStats.nextLesson,
        curriculum: pathStats.curriculum,
        catalog: pathStats.catalog,
        progressMigrationCount: pathStats.progressMigrationCount || 0,
      };
      summary.courseState = pathStats.courseState || buildCourseState();
      summary.skillProfile = buildSkillProfile({
        legacySkills: summary.skills,
        curriculumProgress: pathStats.curriculumRows || [],
        placementEvidence: resolvedTrack.track?.placementEvidence || resolvedTrack.profile?.placementEvidence || null,
        activitySummary: pathStats.activitySummary || null,
      });
      const recent = recentConvs?.docs?.map((d) => ({ id: d.id, ...d.data() })) || [];
      const earnedBadgeIds = badgesSnap ? badgesSnap.docs.map((d) => d.id) : [];
      summary.earnedBadgeIds = earnedBadgeIds;
      return jsonResponse(res, 200, { summary, recent }, corsHeaders(req));
    }

    if (req.method === 'POST') {
      const { event, payload = {}, tzOffsetMinutes, language: bodyLanguage, targetLanguage, eventId } = await readBody(req);
      if (event === 'activity_started' || event === 'activity_abandoned') {
        const activityId = String(payload.activityId || '').trim().slice(0, 80);
        const safeEventId = String(eventId || '').trim().slice(0, 120);
        if (!activityId || !safeEventId) {
          return jsonResponse(res, 400, { error: 'invalid_activity_signal' }, corsHeaders(req));
        }
        const resolvedTrack = await ensureLanguageTrack(user.uid, {
          targetLanguage: bodyLanguage || targetLanguage || payload.language,
        }, {
          level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
        }, { create: false, activate: false });
        const signal = await recordActivitySummary({
          uid: user.uid,
          language: resolvedTrack.targetLanguage,
          activityId,
          mode: payload.mode || '',
          skill: payload.skill || '',
          status: event === 'activity_started' ? 'started' : 'abandoned',
          responseModality: payload.responseModality || '',
          topicId: payload.topicId || '',
          lessonId: payload.lessonId || '',
          canDoId: payload.canDoId || '',
          courseRunId: payload.courseRunId || '',
          source: payload.source || 'client_signal',
          questStep: payload.questStep || '',
          eventId: safeEventId,
          nextDueAtMs: Number(payload.nextDueAtMs) || null,
        });
        return jsonResponse(res, 200, {
          ok: signal.ok === true,
          replay: signal.replay === true,
          event,
        }, corsHeaders(req));
      }
      if (!isValidProgressEvent(event)) {
        return jsonResponse(res, 400, { error: 'invalid_event' }, corsHeaders(req));
      }
      // XP-bearing progress is owned by the API route that can verify the
      // underlying evidence (chat, lessons, games, vocab, mastery, etc.).
      // Keep a 200 compatibility response for cache-persisted clients so an
      // old service worker cannot break the learner flow, but never mutate
      // progress from these legacy calls.
      if (event !== 'can_do_reflection') {
        logWarn('progress', 'legacy_client_event_ignored', {
          uid: user.uid,
          event,
          eventId: String(eventId || '').slice(0, 80),
        });
        recordOpsEvent('ignored_legacy_progress', { uid: user.uid, code: event, route: '/api/progress' }).catch(() => {});
        return jsonResponse(res, 200, {
          ignored: true,
          reason: 'server_owned_event',
          event,
        }, {
          ...corsHeaders(req),
          'X-Habla-Progress-Authority': 'server',
        });
      }
      if (event === 'can_do_reflection') {
        const topicId = String(payload.topicId || payload.curriculum?.topicId || '').trim();
        if (!topicById(topicId) || !['needs_help', 'almost', 'can_do'].includes(payload.reflection)) {
          return jsonResponse(res, 400, { error: 'invalid_can_do_reflection' }, corsHeaders(req));
        }
      }
      const resolvedTrack = await ensureLanguageTrack(user.uid, {
        targetLanguage: bodyLanguage || targetLanguage || payload.language,
      }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: true, activate: false });
      const language = resolvedTrack.targetLanguage;
      const tzOffset = await resolveTzOffset(user.uid, tzOffsetMinutes);
      const result = await awardProgressEvent({
        uid: user.uid,
        event,
        payload,
        language,
        tzOffsetMinutes: tzOffset,
        displayName: resolvedTrack.profile?.displayName || '',
        eventId,
      });
      const pron = pronunciationEvidence(payload);
      if (pron) {
        recordCorrectness(user.uid, {
          source: 'pronunciation',
          correct: pron.score == null ? false : pron.score >= 0.7,
          ...(pron.score != null ? { score: pron.score } : {}),
          language,
          skill: 'pronunciation',
          weakItems: pron.weakItems,
          focusType: pron.focusType,
          ...(pron.toneScore != null ? { toneScore: pron.toneScore } : {}),
          context: pron.context,
        }).catch((e) => logWarn('progress', 'pronunciation_correctness_failed', {
          uid: user.uid,
          language,
          err: e?.message || e,
        }));
      }
      return jsonResponse(res, 200, result, corsHeaders(req));
    }

    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
