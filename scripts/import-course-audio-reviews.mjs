import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeCourseAudioImportTransaction } from '../lib/course-audio-manifest-handoff.js';
import {
  buildCourseAudioReleaseManifest,
  importCourseAudioHumanReviews,
  publicCourseAudioManifest,
} from '../lib/course-audio-review.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const applySourceManifest = argv.includes('--apply-source-manifest');

function argument(name) {
  const prefix = `--${name}=`;
  return argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

function requiredArgument(name) {
  const value = String(argument(name) || '').trim();
  if (!value) throw new Error(`missing_${name.replaceAll('-', '_')}`);
  return value;
}

function parseJson(value, code) {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(code);
  }
}

async function main() {
  const packetPath = resolve(repositoryRoot, requiredArgument('packet'));
  const reviewsPath = resolve(repositoryRoot, requiredArgument('reviews'));
  const ledgerPath = resolve(repositoryRoot, requiredArgument('ledger-output'));
  const manifestPath = resolve(repositoryRoot, requiredArgument('manifest-output'));
  const publicManifestPath = resolve(repositoryRoot, requiredArgument('public-output'));
  const keyId = String(process.env.HABLAYA_AUDIO_REVIEW_KEY_ID || '').trim();
  const secret = String(process.env.HABLAYA_AUDIO_REVIEW_HMAC_KEY || '');
  if (!keyId || secret.length < 32) throw new Error('course_audio_review_signing_key_required');

  const packet = parseJson(await readFile(packetPath, 'utf8'), 'invalid_course_audio_review_packet_json');
  const reviewDocument = parseJson(
    await readFile(reviewsPath, 'utf8'),
    'invalid_course_audio_human_reviews_json',
  );
  const reviews = Array.isArray(reviewDocument) ? reviewDocument : reviewDocument?.reviews;
  if (!Array.isArray(reviews)) throw new Error('invalid_course_audio_human_reviews');

  const ledger = importCourseAudioHumanReviews({
    packet,
    reviews,
    signingKeys: { [keyId]: secret },
  });
  const manifest = buildCourseAudioReleaseManifest({
    packet,
    ledger,
    signingKeys: { [keyId]: secret },
  });
  const publicManifest = publicCourseAudioManifest(manifest);
  await writeCourseAudioImportTransaction({
    outputs: [
      { path: ledgerPath, serialized: `${JSON.stringify(ledger, null, 2)}\n` },
      { path: manifestPath, serialized: `${JSON.stringify(manifest, null, 2)}\n` },
      { path: publicManifestPath, serialized: `${JSON.stringify(publicManifest, null, 2)}\n` },
    ],
    sourcePromotion: applySourceManifest ? {
      packet,
      ledger,
      signingKeys: { [keyId]: secret },
    } : null,
    repositoryRoot,
  });
  process.stdout.write(`${JSON.stringify({
    schema: 'CourseAudioReviewImportV1',
    ok: true,
    packetId: packet.packetId,
    ledgerId: ledger.ledgerId,
    status: manifest.status,
    promotedAssets: manifest.reviewedAssets,
    ...(applySourceManifest ? { sourceManifestApplied: true } : {}),
    providerCalls: 0,
  }, null, 2)}\n`);
}

main().catch((error) => {
  const code = String(error?.code || error?.message || 'course_audio_review_import_failed')
    .replace(/[^a-z0-9_:-]/giu, '_')
    .slice(0, 180);
  process.stderr.write(`${JSON.stringify({
    schema: 'CourseAudioReviewImportErrorV1',
    ok: false,
    code,
    providerCalls: 0,
  }, null, 2)}\n`);
  process.exitCode = 1;
});
