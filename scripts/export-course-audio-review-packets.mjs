import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getCourseCatalogV3 } from '../lib/course-v3.js';
import { sha256, stableJson } from '../lib/course-audio-production.js';
import {
  COURSE_AUDIO_EXPECTED_ASSETS,
  buildCourseAudioReviewPacket,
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

function resolveInside(root, child) {
  if (isAbsolute(String(child || ''))) throw new Error('absolute_audio_artifact_path_rejected');
  const target = resolve(root, String(child || ''));
  const relation = relative(root, target);
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new Error('audio_artifact_path_escape_rejected');
  }
  return target;
}

function qaAssets(document) {
  if (Array.isArray(document)) return new Map(document.map((entry) => [entry.assetId, entry]));
  if (Array.isArray(document?.assets)) {
    return new Map(document.assets.map((entry) => [entry.assetId, entry]));
  }
  if (document?.assets && typeof document.assets === 'object') {
    return new Map(Object.entries(document.assets));
  }
  throw new Error('invalid_course_audio_technical_qa_batch');
}

async function main() {
  const resultPath = resolve(repositoryRoot, requiredArgument('generation-result'));
  const qaPath = resolve(repositoryRoot, requiredArgument('technical-qa'));
  const outputPath = resolve(repositoryRoot, requiredArgument('output'));
  const expectedAssetCount = Number(argument('expected-assets') || COURSE_AUDIO_EXPECTED_ASSETS);
  if (!Number.isInteger(expectedAssetCount) || expectedAssetCount <= 0) {
    throw new Error('invalid_expected_assets');
  }

  const generationResult = parseJson(
    await readFile(resultPath, 'utf8'),
    'invalid_course_audio_generation_result_json',
  );
  const generationPlanPath = resolve(
    argument('generation-plan')
      || generationResult.generationPlanPath
      || resolve(dirname(resultPath), 'generation-plan.json'),
  );
  const generationPlan = parseJson(
    await readFile(generationPlanPath, 'utf8'),
    'invalid_course_audio_generation_plan_json',
  );
  const { planHash, ...planDocument } = generationPlan || {};
  if (generationPlan?.schema !== 'CourseAudioGenerationPlanV1'
    || planHash !== generationResult?.planHash
    || sha256(stableJson(planDocument)) !== planHash) {
    throw new Error('course_audio_generation_plan_binding_mismatch');
  }
  const qaById = qaAssets(parseJson(
    await readFile(qaPath, 'utf8'),
    'invalid_course_audio_technical_qa_json',
  ));
  const catalog = getCourseCatalogV3().filter((pack) => ['en', 'es'].includes(pack.language));
  const selectedIds = new Set(
    (generationResult.artifacts || []).map((artifact) => String(artifact?.assetId || '')),
  );
  if (generationPlan.assets?.length !== selectedIds.size
    || generationPlan.assets.some((asset) => !selectedIds.has(asset.assetId))) {
    throw new Error('course_audio_generation_plan_asset_mismatch');
  }
  const outputRoot = resolve(String(generationResult.outputRoot || ''));
  const materializedArtifacts = await Promise.all((generationResult.artifacts || []).map(async (artifact) => {
    const technicalQa = qaById.get(artifact.assetId);
    if (!technicalQa) throw new Error(`missing_course_audio_technical_qa:${artifact.assetId}`);
    return {
      assetId: artifact.assetId,
      audioBytes: await readFile(resolveInside(outputRoot, artifact.audioFile)),
      alignmentBytes: await readFile(resolveInside(outputRoot, artifact.alignmentFile)),
      technicalQa,
    };
  }));
  if (qaById.size !== materializedArtifacts.length) {
    throw new Error('unexpected_course_audio_technical_qa_entry');
  }

  const packet = buildCourseAudioReviewPacket({
    catalog,
    generationPlan,
    generationResult,
    materializedArtifacts,
    expectedAssetCount,
    immutableBaseUrl: argument('immutable-base') || '/course-v3/audio',
  });
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(packet, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`${JSON.stringify({
    schema: 'CourseAudioReviewPacketExportV1',
    ok: true,
    packetId: packet.packetId,
    status: packet.status,
    expectedAssets: packet.expectedAssetCount,
    generatedAssets: packet.generatedAssetCount,
    humanApprovalsCreated: 0,
    providerCalls: 0,
  }, null, 2)}\n`);
}

main().catch((error) => {
  const code = String(error?.code || error?.message || 'course_audio_review_packet_export_failed')
    .replace(/[^a-z0-9_:-]/giu, '_')
    .slice(0, 180);
  process.stderr.write(`${JSON.stringify({
    schema: 'CourseAudioReviewPacketExportErrorV1',
    ok: false,
    code,
    providerCalls: 0,
  }, null, 2)}\n`);
  process.exitCode = 1;
});
