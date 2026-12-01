import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildCourseCatalogV3, buildLocaleOverlaysV3 } from '../lib/course-v3.js';
import {
  courseAudioReleaseReadiness,
  courseVoiceReadiness,
} from '../lib/course-audio.js';
import {
  buildCourseV3ReviewSnapshot,
  courseV3ReviewPackets,
  emptyPublisherAttestation,
} from '../lib/course-v3-review.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';

function option(name) {
  const inline = process.argv.find((argument) => argument.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

const targetLanguages = ['en', 'es'];
const overlayPairs = [
  { targetLanguage: 'en', nativeLanguage: 'es' },
  { targetLanguage: 'es', nativeLanguage: 'en' },
];
const catalog = buildCourseCatalogV3().filter((pack) => targetLanguages.includes(pack.language));
const overlays = buildLocaleOverlaysV3().filter((overlay) => overlayPairs.some((pair) => (
  pair.targetLanguage === overlay.targetLanguage
  && pair.nativeLanguage === overlay.nativeLanguage
)));
const voiceReadiness = courseVoiceReadiness({ languages: targetLanguages });
const audioReadiness = courseAudioReleaseReadiness({
  catalog,
  audioManifest: COURSE_V3_AUDIO_MANIFEST,
  voiceReadiness,
});
const snapshot = buildCourseV3ReviewSnapshot({
  catalog,
  overlays,
  audioManifest: COURSE_V3_AUDIO_MANIFEST,
  audioReadiness,
  targetLanguages,
  overlayPairs,
});
const packets = courseV3ReviewPackets(snapshot);
const reviewMaterialByScope = new Map();
for (const pack of catalog) {
  const { chapters, ...packMetadata } = pack;
  reviewMaterialByScope.set(pack.id, {
    ...packMetadata,
    chapterIds: (chapters || []).map((chapter) => chapter.id || chapter.topicId),
  });
  for (const chapter of chapters || []) {
    reviewMaterialByScope.set(`${pack.id}:${chapter.id || chapter.topicId}`, chapter);
  }
}
for (const overlay of overlays) {
  const { chapters, ...overlayMetadata } = overlay;
  reviewMaterialByScope.set(overlay.id, {
    ...overlayMetadata,
    chapterIds: (chapters || []).map((chapter) => chapter.chapterId),
  });
  for (const chapter of chapters || []) {
    reviewMaterialByScope.set(`${overlay.id}:${chapter.chapterId}`, chapter);
  }
}
const privatePackets = packets.map((packet) => ({
  ...packet,
  classification: 'private_editorial_review',
  doNotPublish: true,
  scopes: packet.scopes.map((scope) => ({
    ...scope,
    reviewMaterial: reviewMaterialByScope.get(scope.id),
  })),
}));
for (const packet of privatePackets) {
  for (const scope of packet.scopes) {
    if (!scope.reviewMaterial) throw new Error(`Missing private review material for ${scope.id}`);
  }
}
const exportedAt = new Date().toISOString();
const report = {
  schema: 'CourseV3ReviewPacketExportV1',
  exportedAt,
  contentVersion: snapshot.contentVersion,
  contentBundleSha256: snapshot.contentBundleSha256,
  audioBundleSha256: snapshot.audio.bundleSha256,
  audioReleaseReady: snapshot.audio.releaseReady,
  scopeCount: snapshot.scopes.length,
  cohorts: packets.map((packet) => ({ cohort: packet.cohort, scopes: packet.scopes.length })),
  packets,
  submissionTemplate: {
    schema: 'CourseV3ReviewSubmissionV1',
    contentVersion: snapshot.contentVersion,
    reviewers: [],
    linguistAttestations: [],
    publisherAttestations: [emptyPublisherAttestation(snapshot)],
  },
};

const outputDirectory = option('--output-dir');
if (!outputDirectory) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const output = resolve(outputDirectory);
  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(
      resolve(output, 'review-export.json'),
      `${JSON.stringify(report, null, 2)}\n`,
      'utf8',
    ),
    writeFile(
      resolve(output, '.gitignore'),
      '*\n!.gitignore\n',
      'utf8',
    ),
    ...privatePackets.map((packet) => writeFile(
      resolve(output, `review-${packet.cohort}.private.json`),
      `${JSON.stringify(packet, null, 2)}\n`,
      'utf8',
    )),
  ]);
  console.log(JSON.stringify({
    schema: report.schema,
    output,
    scopeCount: report.scopeCount,
    cohorts: report.cohorts,
    audioReleaseReady: report.audioReleaseReady,
    note: 'Private packets include assessment material, are gitignored, and contain no approval decisions. Reviewers must complete attestations explicitly.',
  }, null, 2));
}
