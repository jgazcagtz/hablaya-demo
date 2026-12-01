import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COURSE_AUDIO_REVIEW_PACKET_SCHEMA,
  courseAudioReviewPacketId,
  signCourseAudioHumanReview,
  validateCourseAudioHumanReview,
} from '../lib/course-audio-review.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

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
  const outputPath = resolve(repositoryRoot, requiredArgument('output'));
  const keyId = String(process.env.HABLAYA_AUDIO_REVIEW_KEY_ID || '').trim();
  const secret = String(process.env.HABLAYA_AUDIO_REVIEW_HMAC_KEY || '');
  if (!keyId || secret.length < 32) throw new Error('course_audio_review_signing_key_required');

  const packet = parseJson(await readFile(packetPath, 'utf8'), 'invalid_course_audio_review_packet_json');
  if (packet?.schema !== COURSE_AUDIO_REVIEW_PACKET_SCHEMA
    || packet?.packetId !== courseAudioReviewPacketId(packet)) {
    throw new Error('invalid_course_audio_review_packet');
  }
  const reviewDocument = parseJson(
    await readFile(reviewsPath, 'utf8'),
    'invalid_course_audio_unsigned_reviews_json',
  );
  const unsignedReviews = Array.isArray(reviewDocument) ? reviewDocument : reviewDocument?.reviews;
  if (!Array.isArray(unsignedReviews) || unsignedReviews.length !== packet.assets.length) {
    throw new Error('course_audio_unsigned_review_inventory_incomplete');
  }
  const candidateById = new Map(packet.assets.map((candidate) => [candidate.assetId, candidate]));
  const seen = new Set();
  const signedReviews = unsignedReviews.map((review) => {
    if (review?.signature != null) throw new Error('course_audio_review_already_signed');
    const assetId = String(review?.assetId || '');
    const candidate = candidateById.get(assetId);
    if (!candidate || seen.has(assetId)) throw new Error('course_audio_unsigned_review_asset_invalid');
    seen.add(assetId);
    const signed = signCourseAudioHumanReview(review, { keyId, secret });
    const validation = validateCourseAudioHumanReview({
      review: signed,
      packet,
      candidate,
      signingKeys: { [keyId]: secret },
    });
    if (!validation.ok) throw new Error(`${validation.issues[0]}:${assetId}`);
    return signed;
  });
  if (seen.size !== packet.assets.length) throw new Error('course_audio_unsigned_review_inventory_incomplete');

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify({
    schema: 'CourseAudioSignedReviewsV1',
    packetId: packet.packetId,
    reviews: signedReviews,
  }, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`${JSON.stringify({
    schema: 'CourseAudioReviewSigningReportV1',
    ok: true,
    packetId: packet.packetId,
    signedReviews: signedReviews.length,
    statuses: {
      approved: signedReviews.filter((review) => review.status === 'approved').length,
      rejected: signedReviews.filter((review) => review.status === 'rejected').length,
    },
    fieldsAutoFilled: 0,
    providerCalls: 0,
  }, null, 2)}\n`);
}

main().catch((error) => {
  const code = String(error?.code || error?.message || 'course_audio_review_signing_failed')
    .replace(/[^a-z0-9_:-]/giu, '_')
    .slice(0, 180);
  process.stderr.write(`${JSON.stringify({
    schema: 'CourseAudioReviewSigningErrorV1',
    ok: false,
    code,
    fieldsAutoFilled: 0,
    providerCalls: 0,
  }, null, 2)}\n`);
  process.exitCode = 1;
});
