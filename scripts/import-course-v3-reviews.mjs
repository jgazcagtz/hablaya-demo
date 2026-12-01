import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildCourseCatalogV3, buildLocaleOverlaysV3 } from '../lib/course-v3.js';
import {
  courseAudioReleaseReadiness,
  courseVoiceReadiness,
} from '../lib/course-audio.js';
import {
  auditCourseV3ReviewLedger,
  buildCourseV3ReviewSnapshot,
  mergeCourseV3ReviewSubmission,
  serializeCourseV3ReviewLedger,
} from '../lib/course-v3-review.js';
import { COURSE_V3_REVIEW_LEDGER } from '../lib/course-v3-review-ledger.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';

const LEDGER_PATH = resolve('lib/course-v3-review-ledger.js');

function option(name) {
  const inline = process.argv.find((argument) => argument.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

const apply = process.argv.includes('--apply');
const auditLedger = process.argv.includes('--audit-ledger');
const inputPath = option('--input');
if (apply && auditLedger) throw new TypeError('Choose --apply or --audit-ledger, not both');
if (!auditLedger && !inputPath) {
  throw new TypeError('Usage: node scripts/import-course-v3-reviews.mjs --input=<submission.json> [--apply]');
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

let candidate = COURSE_V3_REVIEW_LEDGER;
if (inputPath) {
  const submission = JSON.parse(await readFile(resolve(inputPath), 'utf8'));
  candidate = mergeCourseV3ReviewSubmission(COURSE_V3_REVIEW_LEDGER, submission);
}

const audit = auditCourseV3ReviewLedger(snapshot, candidate, {
  requireComplete: auditLedger,
});
const result = {
  schema: 'CourseV3ReviewImportResultV1',
  mode: auditLedger ? 'audit-ledger' : apply ? 'apply' : 'dry-run',
  valid: audit.valid,
  releaseReady: audit.releaseReady,
  expectedScopes: audit.expectedScopes,
  approvedScopes: audit.approvedScopes,
  missingScopes: audit.missingScopes,
  publisherApproved: audit.publisherApproved,
  audioReleaseReady: audit.audioReleaseReady,
  issueCount: audit.issueCount,
  issues: audit.issues.slice(0, 50),
  issuesTruncated: audit.issues.length > 50,
};

if (!audit.valid) {
  console.error(JSON.stringify(result, null, 2));
  process.exitCode = 1;
} else if (auditLedger && !audit.releaseReady) {
  console.error(JSON.stringify(result, null, 2));
  process.exitCode = 1;
} else if (apply) {
  const temporaryLedgerPath = `${LEDGER_PATH}.next`;
  await writeFile(temporaryLedgerPath, serializeCourseV3ReviewLedger(candidate), 'utf8');
  await rename(temporaryLedgerPath, LEDGER_PATH);
  console.log(JSON.stringify({
    ...result,
    applied: true,
    note: audit.releaseReady
      ? 'Explicit human and publisher evidence is complete.'
      : 'Valid partial evidence imported; Course V3 remains fail-closed.',
  }, null, 2));
} else {
  console.log(JSON.stringify({
    ...result,
    applied: false,
    note: 'Dry run only. Re-run with --apply to persist this explicit submission.',
  }, null, 2));
}
