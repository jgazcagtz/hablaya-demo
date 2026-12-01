import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { readBody } from '../lib/http.js';
import { buildCourseState } from '../lib/course-state.js';
import {
  courseV3AccessPolicy,
  courseV3AllowsLanguage,
  courseV3AllowsPair,
  courseV3OverlayPairKey,
} from '../lib/course-v3-access.js';
import {
  courseV3RuntimePairAvailable,
  courseV3RuntimeReleaseAudit,
  courseV3RuntimeReleaseMaterial,
} from '../lib/course-v3-runtime.js';
import {
  buildLocaleOverlaysV3,
  getCourseCatalogV3,
  publicCoursePackV3,
} from '../lib/course-v3.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';
import {
  mapLegacyLessonProgress,
  projectCoursePlanV3,
} from '../lib/course-v3-plan.js';
import { ensureLanguageTrack, trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import { readPlanForTrack } from '../lib/learner-state.js';
import { ALLOWED_LANGS, pickAllowed } from '../lib/languages.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS, normalizeLevel } from '../lib/levels.js';
import { spacedReviewStatus } from '../lib/curriculumProgress.js';

const LIBRARY_RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function releaseStatus(catalog, overlays, access) {
  const targetLanguages = access?.targetLanguages || [];
  const releaseTier = access?.releaseTier || 'published';
  const reviewReady = (review) => {
    if (releaseTier !== 'ai_beta') return review?.status === 'published';
    return ['automated_pass', 'linguist_reviewed', 'published'].includes(review?.status)
      && review?.releaseChannel === 'ai_authored_beta';
  };
  const scoped = catalog.filter((pack) => targetLanguages.includes(pack.language));
  const requiredPairIds = new Set((access?.overlayPairs || []).map((pair) => (
    courseV3OverlayPairKey(pair?.targetLanguage, pair?.nativeLanguage)
  )));
  const scopedOverlays = overlays.filter((overlay) => requiredPairIds.has(
    courseV3OverlayPairKey(overlay?.targetLanguage, overlay?.nativeLanguage),
  ));
  const publishedPacks = scoped.filter((pack) => pack.review?.status === 'published').length;
  const publishedChapters = scoped.reduce((sum, pack) => (
    sum + pack.chapters.filter((chapter) => chapter.review?.status === 'published').length
  ), 0);
  const publishedOverlays = scopedOverlays.filter(
    (overlay) => overlay.review?.status === 'published',
  ).length;
  const publishedOverlayChapters = scopedOverlays.reduce((sum, overlay) => (
    sum + overlay.chapters.filter((chapter) => chapter.review?.status === 'published').length
  ), 0);
  const releaseReadyPacks = scoped.filter((pack) => reviewReady(pack.review)).length;
  const releaseReadyChapters = scoped.reduce((sum, pack) => (
    sum + pack.chapters.filter((chapter) => reviewReady(chapter.review)).length
  ), 0);
  const releaseReadyOverlays = scopedOverlays.filter(
    (overlay) => reviewReady(overlay.review),
  ).length;
  const releaseReadyOverlayChapters = scopedOverlays.reduce((sum, overlay) => (
    sum + overlay.chapters.filter((chapter) => reviewReady(chapter.review)).length
  ), 0);
  const requiredPacks = targetLanguages.length * HABLAYA_LEVELS.length;
  const requiredChapters = requiredPacks * 6;
  const requiredOverlays = requiredPairIds.size;
  const requiredOverlayChapters = requiredOverlays * 42;
  const strictAuditPassed = access?.mode === 'release'
    && courseV3RuntimeReleaseAudit(access).ok;
  const ready = strictAuditPassed
    && requiredPacks > 0
    && releaseReadyPacks === requiredPacks
    && releaseReadyChapters === requiredChapters
    && releaseReadyOverlays === requiredOverlays
    && releaseReadyOverlayChapters === requiredOverlayChapters;
  return {
    ready,
    releaseEligible: ready,
    strictAuditPassed,
    publishedPacks,
    requiredPacks,
    publishedChapters,
    requiredChapters,
    publishedOverlays,
    requiredOverlays,
    publishedOverlayChapters,
    requiredOverlayChapters,
    releaseReadyPacks,
    releaseReadyChapters,
    releaseReadyOverlays,
    releaseReadyOverlayChapters,
    targetLanguages,
    overlayPairs: access?.overlayPairs || [],
    releaseTier,
    policy: 'staged_languages_all_levels_and_overlays',
  };
}

function levelSummary(pack, activeLevel) {
  const publishedChapters = pack.chapters.filter((chapter) => chapter.review?.status === 'published').length;
  return {
    id: pack.id,
    level: pack.level,
    alignment: pack.alignment,
    active: pack.level === activeLevel,
    reviewStatus: pack.review?.status || 'draft',
    chapterCount: pack.chapters.length,
    publishedChapters,
    lessonCount: pack.chapters.reduce((sum, chapter) => sum + chapter.lessons.length, 0),
    readingCount: pack.chapters.reduce((sum, chapter) => sum + chapter.readings.length, 0),
    listeningCount: pack.chapters.reduce((sum, chapter) => sum + chapter.listenings.length, 0),
    chapters: pack.chapters.map((chapter) => ({
      id: chapter.id,
      topicId: chapter.topicId,
      order: chapter.order,
      title: chapter.title,
      canDo: chapter.canDo,
      reviewStatus: chapter.review?.status || 'draft',
      lessonCount: chapter.lessons.length,
    })),
  };
}

function coursePackFromCatalog(catalog, language, level) {
  return (Array.isArray(catalog) ? catalog : []).find((pack) => (
    pack?.language === language && pack?.level === level
  ));
}

function rowsFromSnapshot(snapshot, idField) {
  return (snapshot?.docs || []).map((doc) => ({
    id: doc.id,
    [idField]: doc.id,
    ...(doc.data() || {}),
  }));
}

function timestampMs(value) {
  if (!value) return 0;
  if (Number.isFinite(Number(value))) return Number(value);
  if (typeof value.toMillis === 'function') {
    try { return value.toMillis(); } catch { return 0; }
  }
  if (typeof value.toDate === 'function') {
    try { return value.toDate().getTime(); } catch { return 0; }
  }
  if (value instanceof Date) return value.getTime();
  return 0;
}

function topicDueAt(row = {}, now = Date.now()) {
  const explicit = timestampMs(
    row.dueAt
    || row.dueAtMs
    || row.review?.dueAt
    || row.nextDueAt
    || row.nextDueAtMs,
  );
  if (explicit > 0) return explicit;
  return timestampMs(spacedReviewStatus(row, now)?.dueAt);
}

function courseDueAtMap(courseState = {}, now = Date.now()) {
  const map = new Map();
  const rows = [
    ...(Array.isArray(courseState?.topics) ? courseState.topics : []),
    ...(Array.isArray(courseState?.reviewDue) ? courseState.reviewDue : []),
  ];
  for (const row of rows) {
    const topicId = String(
      typeof row === 'string' ? row : row?.topicId || row?.chapterId || '',
    ).trim();
    if (!topicId) continue;
    const dueAt = typeof row === 'string' ? 0 : topicDueAt(row, now);
    if (dueAt > 0) map.set(topicId, dueAt);
  }
  return map;
}

function libraryStateMap(rows = []) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const ids = [
      row?.contentId,
      row?.lessonId,
      row?.canonicalLessonId,
      row?.id,
    ].map((value) => String(value || '').trim()).filter(Boolean);
    for (const id of ids) map.set(id, row);
  }
  return map;
}

function annotatePackProgress(
  pack,
  plan,
  progress,
  {
    libraryRows = [],
    courseState = null,
    now = Date.now(),
  } = {},
) {
  const library = libraryStateMap(libraryRows);
  const reviewDueRows = Array.isArray(courseState?.reviewDue) ? courseState.reviewDue : [];
  const topicRows = Array.isArray(courseState?.topics) ? courseState.topics : [];
  const dueTopicIds = new Set([
    ...reviewDueRows,
    ...topicRows.filter((topic) => topic?.review?.due),
  ].map((row) => String(
    typeof row === 'string' ? row : row?.topicId || row?.chapterId || '',
  )).filter(Boolean));
  const dueAtByTopic = courseDueAtMap(courseState, now);
  return {
    ...pack,
    chapters: pack.chapters.map((chapter, chapterIndex) => ({
      ...chapter,
      lessons: chapter.lessons.map((lesson, lessonIndex) => {
        const projected = plan?.units?.[chapterIndex]?.lessons?.[lessonIndex] || lesson;
        const progressId = projected.id || lesson.id;
        const row = progress[progressId] || {};
        const libraryRow = library.get(lesson.contentId)
          || library.get(lesson.id)
          || library.get(projected.contentId)
          || library.get(projected.id)
          || {};
        const lastOpenedAtMs = timestampMs(
          libraryRow.lastOpenedAtMs
          || libraryRow.lastOpenedAt
          || libraryRow.openedAt,
        );
        const topicId = String(chapter.topicId || chapter.id || '');
        return {
          ...lesson,
          progressId,
          legacyLessonId: projected.legacyLessonId || null,
          status: row.status || null,
          completed: row.status === 'completed',
          score: Number.isFinite(Number(row.score)) ? Number(row.score) : null,
          saved: libraryRow.saved === true,
          recent: lastOpenedAtMs > 0 && now - lastOpenedAtMs <= LIBRARY_RECENT_WINDOW_MS,
          lastOpenedAt: lastOpenedAtMs || null,
          lastOpenedAtMs,
          due: dueTopicIds.has(topicId),
          dueAt: dueAtByTopic.get(topicId) || null,
          dueAtMs: dueAtByTopic.get(topicId) || null,
        };
      }),
    })),
  };
}

function libraryDocumentId(value) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9._:-]{1,160}$/.test(id) ? id : '';
}

function publicLibraryState(row = {}, now = Date.now()) {
  const lastOpenedAtMs = timestampMs(row.lastOpenedAtMs || row.lastOpenedAt || row.openedAt);
  const dueAtMs = topicDueAt(row, now);
  return {
    contentId: String(row.contentId || row.id || '').slice(0, 160),
    lessonId: String(row.lessonId || row.canonicalLessonId || '').slice(0, 160),
    level: normalizeLevel(row.level || DEFAULT_LEVEL, DEFAULT_LEVEL),
    saved: row.saved === true,
    recent: lastOpenedAtMs > 0 && now - lastOpenedAtMs <= LIBRARY_RECENT_WINDOW_MS,
    lastOpenedAt: lastOpenedAtMs || null,
    lastOpenedAtMs,
    dueAt: dueAtMs || null,
    dueAtMs: dueAtMs || null,
  };
}

function findContent(pack, contentId) {
  const requested = String(contentId || '').trim();
  if (!requested) return null;
  for (const chapter of pack.chapters) {
    const lesson = chapter.lessons.find((item) => item.id === requested || item.contentId === requested);
    if (!lesson) continue;
    const refs = new Set(lesson.assetRefs || []);
    return {
      chapter: {
        id: chapter.id,
        topicId: chapter.topicId,
        title: chapter.title,
        canDo: chapter.canDo,
        level: chapter.level,
        order: chapter.order,
      },
      lesson,
      assets: {
        vocabulary: chapter.vocabulary.filter((item) => refs.has(item.id)),
        readings: chapter.readings.filter((item) => refs.has(item.id)),
        listenings: chapter.listenings.filter((item) => refs.has(item.id)),
        productionTask: refs.has(chapter.productionTask?.id) ? chapter.productionTask : null,
        masteryCheck: refs.has(chapter.masteryCheck?.id) ? chapter.masteryCheck : null,
      },
    };
  }
  return null;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (!['GET', 'POST'].includes(req.method)) {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const courseV3 = courseV3AccessPolicy();
    if (!courseV3.enabled) {
      return jsonResponse(res, 404, { error: 'course_v3_unavailable' }, corsHeaders(req));
    }
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const body = req.method === 'POST' ? await readBody(req) : {};
    const requestedLanguage = url.searchParams.get('language')
      || url.searchParams.get('targetLanguage')
      || body.language
      || body.targetLanguage
      || undefined;
    const resolved = await ensureLanguageTrack(user.uid, { targetLanguage: requestedLanguage }, {
      level: DEFAULT_LEVEL,
      targetLanguage: 'en',
      nativeLanguage: 'es',
    }, { create: false, activate: false });
    const language = pickAllowed(requestedLanguage || resolved.targetLanguage, resolved.targetLanguage || 'en');
    const nativeLanguage = pickAllowed(
      url.searchParams.get('nativeLanguage') || body.nativeLanguage || resolved.nativeLanguage,
      resolved.nativeLanguage || 'es',
    );
    if (language === nativeLanguage) {
      return jsonResponse(res, 400, { error: 'native_and_target_must_differ' }, corsHeaders(req));
    }
    const activeLevel = normalizeLevel(resolved.level, DEFAULT_LEVEL);
    const selectedLevel = normalizeLevel(url.searchParams.get('level') || body.level || activeLevel, activeLevel);
    const include = String(url.searchParams.get('include') || 'full').toLowerCase();
    if (!courseV3AllowsLanguage(courseV3, language)) {
      return jsonResponse(res, 404, { error: 'course_v3_language_unavailable' }, corsHeaders(req));
    }
    if (!courseV3AllowsPair(courseV3, language, nativeLanguage)) {
      return jsonResponse(res, 404, { error: 'course_v3_pair_unavailable' }, corsHeaders(req));
    }
    const releaseMaterial = courseV3.mode === 'release'
      ? courseV3RuntimeReleaseMaterial(courseV3)
      : null;
    if (releaseMaterial && !releaseMaterial.releaseReady) {
      return jsonResponse(res, 404, { error: 'course_v3_content_unpublished' }, corsHeaders(req));
    }
    const catalog = releaseMaterial?.catalog || getCourseCatalogV3();
    const overlays = releaseMaterial?.overlays || buildLocaleOverlaysV3();
    const languagePacks = HABLAYA_LEVELS.map((itemLevel) => (
      coursePackFromCatalog(catalog, language, itemLevel)
    )).filter(Boolean);
    const overlay = overlays.find((item) => (
      item.targetLanguage === language && item.nativeLanguage === nativeLanguage
    ));
    if (!overlay || !courseV3RuntimePairAvailable(courseV3, language, nativeLanguage)) {
      return jsonResponse(res, 404, { error: 'course_v3_content_unpublished' }, corsHeaders(req));
    }
    const release = releaseStatus(catalog, overlays, courseV3);
    const levels = languagePacks.map((pack) => levelSummary(pack, activeLevel));

    if (req.method === 'POST') {
      const action = String(url.searchParams.get('action') || body.action || '').trim().toLowerCase();
      if (!['save', 'unsave', 'open'].includes(action)) {
        return jsonResponse(res, 400, { error: 'invalid_library_action' }, corsHeaders(req));
      }
      const sourcePack = coursePackFromCatalog(catalog, language, selectedLevel);
      if (!sourcePack) {
        return jsonResponse(res, 404, { error: 'course_pack_not_found' }, corsHeaders(req));
      }
      const requestedContentId = String(body.contentId || body.lessonId || '').trim();
      const content = findContent(publicCoursePackV3(sourcePack, {
        audioManifest: COURSE_V3_AUDIO_MANIFEST,
      }), requestedContentId);
      if (!content) {
        return jsonResponse(res, 404, { error: 'course_content_not_found' }, corsHeaders(req));
      }
      const canonicalContentId = String(
        content.lesson.contentId || content.lesson.id || requestedContentId,
      );
      const docId = libraryDocumentId(canonicalContentId);
      if (!docId) {
        return jsonResponse(res, 400, { error: 'invalid_course_content_id' }, corsHeaders(req));
      }
      if (
        body.contentVersion
        && sourcePack.contentVersion
        && String(body.contentVersion) !== String(sourcePack.contentVersion)
      ) {
        return jsonResponse(res, 409, {
          error: 'course_content_version_mismatch',
          contentId: canonicalContentId,
          contentVersion: sourcePack.contentVersion,
        }, corsHeaders(req));
      }
      const ref = db().doc(trackSubdocPath(
        user.uid,
        language,
        'courseLibraryState',
        docId,
      ));
      const now = Date.now();
      const patch = {
        contentId: canonicalContentId,
        lessonId: content.lesson.id,
        canonicalLessonId: content.lesson.id,
        chapterId: content.chapter.id,
        topicId: content.chapter.topicId,
        targetLanguage: language,
        nativeLanguage,
        level: selectedLevel,
        contentVersion: sourcePack.contentVersion,
        updatedAt: FieldValue.serverTimestamp(),
        updatedAtMs: now,
        ...(action === 'open' ? {
          lastOpenedAt: FieldValue.serverTimestamp(),
          lastOpenedAtMs: now,
        } : {}),
        ...(action === 'save' ? {
          saved: true,
          savedAt: FieldValue.serverTimestamp(),
          savedAtMs: now,
        } : {}),
        ...(action === 'unsave' ? {
          saved: false,
          unsavedAt: FieldValue.serverTimestamp(),
          unsavedAtMs: now,
        } : {}),
      };
      await ref.set(patch, { merge: true });
      const topicProgressRef = db().doc(trackSubdocPath(
        user.uid,
        language,
        'curriculumProgress',
        content.chapter.topicId,
      ));
      const [snap, topicProgressSnap] = await Promise.all([
        ref.get(),
        topicProgressRef.get().catch(() => ({ exists: false, data: () => ({}) })),
      ]);
      const topicProgress = topicProgressSnap.exists ? topicProgressSnap.data() || {} : {};
      const row = {
        ...(snap.exists ? { id: docId, ...(snap.data() || {}) } : { id: docId, ...patch }),
        dueAt: topicDueAt(topicProgress, now) || null,
      };
      const libraryState = publicLibraryState(row, now);
      return jsonResponse(res, 200, {
        ok: true,
        action,
        saved: libraryState.saved,
        lastOpenedAt: libraryState.lastOpenedAt,
        recent: libraryState.recent,
        dueAt: libraryState.dueAt,
        libraryState,
      }, corsHeaders(req));
    }

    if (include === 'summary') {
      return jsonResponse(res, 200, {
        catalogVersion: 3,
        language,
        nativeLanguage,
        activeLevel,
        selectedLevel,
        supportedLanguages: courseV3.targetLanguages,
        aiPracticeLanguages: ALLOWED_LANGS,
        release,
        releaseEligible: release.ready,
        releaseTier: release.releaseTier,
        levels,
      }, corsHeaders(req));
    }

    const sourcePack = coursePackFromCatalog(catalog, language, selectedLevel);
    if (!sourcePack) return jsonResponse(res, 404, { error: 'course_pack_not_found' }, corsHeaders(req));
    const [
      planRead,
      lessonSnap,
      curriculumSnap,
      activitySummarySnap,
      checkpointSnap,
      librarySnap,
    ] = await Promise.all([
      readPlanForTrack({
        uid: user.uid,
        language,
        level: selectedLevel,
        profile: resolved.profile,
        allowUnscopedLegacy: !requestedLanguage && !resolved.trackExists,
      }).catch(() => ({ plan: null })),
      db().collection(trackCollectionPath(user.uid, language, 'lessonProgress')).get()
        .catch(() => ({ docs: [] })),
      db().collection(trackCollectionPath(user.uid, language, 'curriculumProgress')).get()
        .catch(() => ({ docs: [] })),
      db().doc(trackSubdocPath(user.uid, language, 'activitySummary', 'current')).get()
        .catch(() => ({ exists: false, data: () => ({}) })),
      db().doc(trackSubdocPath(user.uid, language, 'levelCheckpoints', selectedLevel)).get()
        .catch(() => ({ exists: false, data: () => ({}) })),
      db().collection(trackCollectionPath(user.uid, language, 'courseLibraryState')).get()
        .catch(() => ({ docs: [] })),
    ]);
    const plan = projectCoursePlanV3({
      existingPlan: planRead?.plan,
      targetLanguage: language,
      nativeLanguage,
      level: selectedLevel,
      hoursPerWeek: planRead?.plan?.hoursPerWeek || resolved.track?.hoursPerWeek || 5,
      goals: planRead?.plan?.goals || resolved.track?.goals || [],
      includePrivate: false,
      metadata: {
        releaseEligible: release.ready,
        releaseTier: release.releaseTier,
      },
    });
    const rawProgress = Object.fromEntries(rowsFromSnapshot(lessonSnap, 'lessonId').map((row) => [row.id, row]));
    const { progress, migrations } = mapLegacyLessonProgress(rawProgress, plan);
    const curriculumProgress = rowsFromSnapshot(curriculumSnap, 'topicId');
    const activitySummary = activitySummarySnap.exists ? activitySummarySnap.data() || {} : null;
    const levelCheckpoint = checkpointSnap.exists ? checkpointSnap.data() || {} : null;
    const libraryRows = rowsFromSnapshot(librarySnap, 'contentId');
    const courseState = buildCourseState({
      plan,
      lessonProgress: progress,
      curriculumProgress,
      activitySummary,
      levelCheckpoint,
    });
    const pack = annotatePackProgress(publicCoursePackV3(sourcePack, {
      audioManifest: COURSE_V3_AUDIO_MANIFEST,
    }), plan, progress, {
      libraryRows,
      courseState,
    });
    const dueAtByTopic = courseDueAtMap(courseState);
    const contentId = url.searchParams.get('contentId') || url.searchParams.get('lessonId');
    const content = contentId ? findContent(pack, contentId) : null;
    if (contentId && !content) {
      return jsonResponse(res, 404, { error: 'course_content_not_found' }, corsHeaders(req));
    }
    return jsonResponse(res, 200, {
      catalogVersion: pack.catalogVersion,
      contentVersion: pack.contentVersion,
      language,
      nativeLanguage,
      activeLevel,
      selectedLevel,
      release,
      releaseEligible: release.ready,
      releaseTier: release.releaseTier,
      levels,
      pack,
      overlay,
      courseState,
      libraryState: {
        recentWindowDays: Math.round(LIBRARY_RECENT_WINDOW_MS / (24 * 60 * 60 * 1000)),
        items: libraryRows.map((row) => publicLibraryState({
          ...row,
          dueAt: dueAtByTopic.get(String(row.topicId || row.chapterId || '')) || null,
        })),
      },
      content,
      migration: {
        version: 3,
        preservedLegacyRows: migrations.length,
        destructive: false,
      },
    }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}

export const __courseCatalogLibraryTest = {
  LIBRARY_RECENT_WINDOW_MS,
  annotatePackProgress,
  courseDueAtMap,
  libraryDocumentId,
  publicLibraryState,
  topicDueAt,
  timestampMs,
};
