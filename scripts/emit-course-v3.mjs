import { mkdir, rm, writeFile } from 'node:fs/promises';
import {
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';

import { COURSE_V3_CONTENT_VERSION } from '../content/course-v3/catalog-blueprints.js';
import { courseV3AccessPolicy } from '../lib/course-v3-access.js';
import { auditCourseCatalogV3 } from '../lib/course-v3-audit.js';
import {
  courseAudioReleaseReadiness,
  courseVoiceReadiness,
} from '../lib/course-audio.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';
import { COURSE_V3_REVIEW_LEDGER } from '../lib/course-v3-review-ledger.js';
import { materializeCourseV3PublishedRelease } from '../lib/course-v3-release-materializer.js';
import {
  buildLocaleOverlaysV3,
  getCourseCatalogV3,
  publicCoursePackV3,
} from '../lib/course-v3.js';

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value)}\n`);
}

function outputPath(outputRoot) {
  const output = resolve(outputRoot);
  const root = resolve(output, 'course-v3');
  const child = relative(output, root);
  if (!child || child.startsWith('..') || isAbsolute(child)) {
    throw new Error('course_v3_output_path_invalid');
  }
  return root;
}

function emptyManifest(access) {
  const manifest = {
    schema: 'CourseCatalogManifestV3',
    catalogVersion: 3,
    contentVersion: COURSE_V3_CONTENT_VERSION,
    cacheVersion: `${COURSE_V3_CONTENT_VERSION}-off`,
    generatedAt: new Date().toISOString(),
    enabled: false,
    mode: access.mode,
    releaseTier: null,
    targetLanguages: [],
    overlayPairs: [],
    releaseReady: false,
    counts: {
      packs: 0,
      overlays: 0,
      chapters: 0,
      lessons: 0,
    },
    packs: [],
    overlays: [],
    audio: {
      schema: 'CourseAudioReadinessV1',
      status: 'off',
      expectedAssets: 0,
      generatedAssets: 0,
      reviewedAssets: 0,
      voiceProfilesReady: false,
      releaseReady: false,
    },
  };
  if (access?.configurationError) {
    manifest.configurationError = access.configurationError;
  }
  return manifest;
}

export async function emitCourseV3Assets(
  outputRoot,
  { access = courseV3AccessPolicy() } = {},
) {
  const root = outputPath(outputRoot);
  await rm(root, { recursive: true, force: true });
  const mode = access?.mode;
  const enabled = access?.enabled === true && (mode === 'preview' || mode === 'release');
  if (access?.configurationError || !enabled) {
    const manifest = emptyManifest({
      mode: 'off',
      configurationError: access?.configurationError || null,
    });
    await writeJson(join(root, 'manifest.json'), manifest);
    return manifest;
  }

  const targetLanguages = Array.isArray(access?.targetLanguages)
    ? [...new Set(access.targetLanguages.map((language) => String(language || '').trim().toLowerCase()))]
    : [];
  if (!targetLanguages.length) throw new Error('course_v3_target_languages_required');
  const overlayPairs = Array.isArray(access?.overlayPairs)
    ? access.overlayPairs.map((pair) => ({
      targetLanguage: String(pair?.targetLanguage || '').trim().toLowerCase(),
      nativeLanguage: String(pair?.nativeLanguage || '').trim().toLowerCase(),
    }))
    : [];
  if (!overlayPairs.length) throw new Error('course_v3_overlay_pairs_required');
  const overlayPairIds = new Set(overlayPairs.map(
    ({ targetLanguage, nativeLanguage }) => `${targetLanguage}:${nativeLanguage}`,
  ));
  let packs = getCourseCatalogV3()
    .filter((pack) => targetLanguages.includes(pack.language));
  let overlays = buildLocaleOverlaysV3()
    .filter((overlay) => overlayPairIds.has(
      `${overlay.targetLanguage}:${overlay.nativeLanguage}`,
    ));
  const voiceReadiness = courseVoiceReadiness({ languages: targetLanguages });
  let audioReadiness = courseAudioReleaseReadiness({
    catalog: packs,
    audioManifest: COURSE_V3_AUDIO_MANIFEST,
    voiceReadiness,
  });
  let releaseAudit = null;
  if (mode === 'release') {
    const releaseTier = String(access?.releaseTier || 'published').trim().toLowerCase();
    if (releaseTier === 'published') {
      const material = materializeCourseV3PublishedRelease({
        catalog: packs,
        overlays,
        audioManifest: COURSE_V3_AUDIO_MANIFEST,
        reviewLedger: COURSE_V3_REVIEW_LEDGER,
        voiceReadiness,
        targetLanguages,
        overlayPairs,
        releaseTier,
      });
      if (!material.releaseReady || !material.strictAudit?.ok) {
        throw new Error('course_v3_release_not_ready');
      }
      packs = material.catalog;
      overlays = material.overlays;
      audioReadiness = material.audioReadiness;
      releaseAudit = material.strictAudit;
    } else {
      releaseAudit = auditCourseCatalogV3(packs, {
        overlays,
        strictRelease: true,
        targetLanguages,
        overlayPairs,
        releaseTier,
        audioReadiness,
      });
      if (!releaseAudit.ok) throw new Error('course_v3_release_not_ready');
    }
  }
  await Promise.all([
    ...packs.map((pack) => writeJson(
      join(root, 'packs', pack.language, `${pack.level}.json`),
      publicCoursePackV3(pack, { audioManifest: COURSE_V3_AUDIO_MANIFEST }),
    )),
    ...overlays.map((overlay) => writeJson(
      join(root, 'overlays', overlay.targetLanguage, `${overlay.nativeLanguage}.json`),
      overlay,
    )),
  ]);
  const manifest = {
    schema: 'CourseCatalogManifestV3',
    catalogVersion: 3,
    contentVersion: packs[0]?.contentVersion || '3.0.0',
    cacheVersion: `${packs[0]?.contentVersion || COURSE_V3_CONTENT_VERSION}-${mode}`,
    generatedAt: new Date().toISOString(),
    enabled: true,
    mode,
    releaseTier: mode === 'release'
      ? String(access?.releaseTier || 'published').trim().toLowerCase()
      : null,
    targetLanguages,
    overlayPairs,
    releaseReady: mode === 'release' && releaseAudit?.ok === true,
    counts: {
      packs: packs.length,
      overlays: overlays.length,
      chapters: packs.reduce((sum, pack) => sum + pack.chapters.length, 0),
      lessons: packs.reduce((sum, pack) => (
        sum + pack.chapters.reduce((chapterSum, chapter) => chapterSum + chapter.lessons.length, 0)
      ), 0),
    },
    packs: packs.map((pack) => ({
      id: pack.id,
      language: pack.language,
      level: pack.level,
      reviewStatus: pack.review?.status || 'draft',
      href: `/course-v3/packs/${pack.language}/${pack.level}.json`,
    })),
    overlays: overlays.map((overlay) => ({
      id: overlay.id,
      targetLanguage: overlay.targetLanguage,
      nativeLanguage: overlay.nativeLanguage,
      reviewStatus: overlay.review?.status || 'draft',
      href: `/course-v3/overlays/${overlay.targetLanguage}/${overlay.nativeLanguage}.json`,
    })),
    audio: {
      schema: audioReadiness.schema,
      status: COURSE_V3_AUDIO_MANIFEST.status,
      expectedAssets: audioReadiness.expectedAssets,
      generatedAssets: audioReadiness.generatedAssets,
      reviewedAssets: audioReadiness.reviewedAssets,
      voiceProfilesReady: audioReadiness.voiceProfilesReady,
      releaseReady: audioReadiness.ok,
    },
  };
  await writeJson(join(root, 'manifest.json'), manifest);
  return manifest;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  const outputRoot = process.argv[2];
  if (!outputRoot) throw new Error('Usage: node scripts/emit-course-v3.mjs <output-root>');
  const result = await emitCourseV3Assets(resolve(outputRoot));
  console.log(JSON.stringify(result.counts));
}
