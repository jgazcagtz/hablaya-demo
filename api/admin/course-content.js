import { corsHeaders, handleError, jsonResponse, requireUser } from '../../lib/auth-node.js';
import { adminAccessDeniedReason } from '../../lib/admin.js';
import {
  courseV3AccessPolicy,
  courseV3OverlayPairKey,
} from '../../lib/course-v3-access.js';
import { auditCourseCatalogV3 } from '../../lib/course-v3-audit.js';
import {
  buildCourseCatalogV3,
  buildLocaleOverlaysV3,
} from '../../lib/course-v3.js';

function requireAdminUser(user) {
  const reason = adminAccessDeniedReason(user?.email, user?.claims || {});
  if (!reason) return;
  const error = new Error('admin_forbidden');
  error.status = 403;
  error.detail = { reason };
  throw error;
}

function reviewCounts(items) {
  const counts = {
    draft: 0,
    automated_pass: 0,
    linguist_reviewed: 0,
    published: 0,
  };
  for (const item of items) {
    const status = item?.review?.status;
    if (Object.hasOwn(counts, status)) counts[status] += 1;
  }
  return counts;
}

function packRow(pack) {
  const chapters = Array.isArray(pack?.chapters) ? pack.chapters : [];
  const publishedChapters = chapters.filter((chapter) => chapter.review?.status === 'published').length;
  const linguistReviewedChapters = chapters.filter(
    (chapter) => ['linguist_reviewed', 'published'].includes(chapter.review?.status),
  ).length;
  return {
    id: pack.id,
    language: pack.language,
    level: pack.level,
    status: pack.review?.status || 'draft',
    leadEditor: pack.review?.linguistReviewedBy || null,
    publishedBy: pack.review?.publishedBy || null,
    chapters: chapters.length,
    chapterReviews: reviewCounts(chapters),
    linguistReviewedChapters,
    publishedChapters,
    ready: pack.review?.status === 'published' && publishedChapters === chapters.length,
  };
}

function releaseScope(catalog, overlays) {
  const access = courseV3AccessPolicy();
  if (access.enabled !== true || access.mode !== 'release') {
    return {
      policy: 'all_16_languages_and_7_levels',
      mode: 'full_catalog',
      releaseTier: 'published',
      targetLanguages: [...new Set(catalog.map((pack) => pack.language))],
      overlayPairs: overlays.map((overlay) => ({
        targetLanguage: overlay.targetLanguage,
        nativeLanguage: overlay.nativeLanguage,
      })),
      catalog,
      overlays,
      configurationError: access.configurationError || null,
    };
  }

  const targetLanguages = [...new Set(access.targetLanguages)];
  const pairIds = new Set(access.overlayPairs.map((pair) => (
    courseV3OverlayPairKey(pair.targetLanguage, pair.nativeLanguage)
  )));
  return {
    policy: 'configured_languages_all_7_levels_and_overlays',
    mode: 'staged_release',
    releaseTier: access.releaseTier || 'published',
    targetLanguages,
    overlayPairs: access.overlayPairs,
    catalog: catalog.filter((pack) => targetLanguages.includes(pack.language)),
    overlays: overlays.filter((overlay) => pairIds.has(
      courseV3OverlayPairKey(overlay.targetLanguage, overlay.nativeLanguage),
    )),
    configurationError: null,
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (req.method !== 'GET') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    requireAdminUser(user);
    const catalog = buildCourseCatalogV3();
    const overlays = buildLocaleOverlaysV3();
    const structural = auditCourseCatalogV3(catalog, {
      overlays,
      strictRelease: false,
      maxIssues: 250,
    });
    const scope = releaseScope(catalog, overlays);
    const release = auditCourseCatalogV3(scope.catalog, {
      overlays: scope.overlays,
      strictRelease: true,
      maxIssues: 250,
      targetLanguages: scope.targetLanguages,
      overlayPairs: scope.overlayPairs,
      releaseTier: scope.releaseTier,
    });
    const packs = catalog.map(packRow);
    const chapters = catalog.flatMap((pack) => pack.chapters || []);
    return jsonResponse(res, 200, {
      schemaVersion: 3,
      workflow: ['draft', 'automated_pass', 'linguist_reviewed', 'published'],
      releasePolicy: scope.policy,
      structural,
      release: {
        ready: release.ok,
        mode: scope.mode,
        releaseTier: scope.releaseTier,
        targetLanguages: scope.targetLanguages,
        overlayPairs: scope.overlayPairs,
        summary: release.summary,
        configurationError: scope.configurationError,
        issueCount: release.issueCount,
        issueCounts: release.issueCounts,
        issuesTruncated: release.truncated,
        sampleIssues: release.issues.slice(0, 25),
      },
      reviews: {
        packs: reviewCounts(catalog),
        chapters: reviewCounts(chapters),
        overlays: reviewCounts(overlays),
      },
      packs,
      generatedAt: new Date().toISOString(),
    }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}
