import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import ffprobeInstaller from '@ffprobe-installer/ffprobe';

import { getCourseCatalogV3 } from '../lib/course-v3.js';
import { COURSE_VOICE_PROFILE_ENV } from '../lib/course-audio.js';
import { sha256, stableJson } from '../lib/course-audio-production.js';
import { COURSE_AUDIO_EXPECTED_ASSETS } from '../lib/course-audio-review.js';
import {
  auditCourseAudioGeneratedArtifacts,
  createCourseAudioMediaInspector,
} from '../lib/course-audio-technical-qa.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

function argument(name) {
  const prefix = `--${name}=`;
  return argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

function parseJson(value, code) {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(code);
  }
}

async function main() {
  const generationResultPath = resolve(
    repositoryRoot,
    argument('generation-result') || 'content/course-v3/drafts/audio-production/generation-result.json',
  );
  const outputPath = resolve(
    repositoryRoot,
    argument('output') || '.course-audio-work/audio-review/technical-qa.private.json',
  );
  const expectedAssets = Number(argument('expected-assets') || COURSE_AUDIO_EXPECTED_ASSETS);
  if (!Number.isInteger(expectedAssets)
    || expectedAssets <= 0
    || expectedAssets > COURSE_AUDIO_EXPECTED_ASSETS) {
    throw new Error('invalid_course_audio_expected_assets');
  }
  const generationResult = parseJson(
    await readFile(generationResultPath, 'utf8'),
    'invalid_course_audio_generation_result_json',
  );
  const generationPlanPath = resolve(
    argument('generation-plan')
      || generationResult.generationPlanPath
      || resolve(dirname(generationResultPath), 'generation-plan.json'),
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
  const catalog = getCourseCatalogV3().filter((pack) => ['en', 'es'].includes(pack.language));
  const selectedIds = new Set(
    (generationResult.artifacts || []).map((artifact) => String(artifact?.assetId || '')),
  );
  if (generationPlan.assets?.length !== selectedIds.size
    || generationPlan.assets.some((asset) => !selectedIds.has(asset.assetId))) {
    throw new Error('course_audio_generation_plan_asset_mismatch');
  }
  const checkedAt = new Date().toISOString();
  const forbiddenSecrets = [
    process.env.ELEVENLABS_API_KEY,
    ...Object.values(COURSE_VOICE_PROFILE_ENV).flatMap((names) => (
      [process.env[names.a], process.env[names.b]]
    )),
  ];
  const { report } = await auditCourseAudioGeneratedArtifacts({
    catalog,
    generationPlan,
    generationResult,
    outputRoot: generationResult.outputRoot,
    inspector: createCourseAudioMediaInspector({
      ffmpegCommand: ffmpegInstaller.path,
      ffprobeCommand: ffprobeInstaller.path,
    }),
    immutableBaseUrl: argument('immutable-base') || '/course-v3/audio',
    checkedAt,
    expectedAssetCount: expectedAssets,
    forbiddenSecrets,
  });
  const batch = {
    schema: 'CourseAudioTechnicalQaBatchV1',
    checkedAt,
    ok: report.ok,
    expectedAssets: report.expectedAssets,
    auditedAssets: report.auditedAssets,
    passedAssets: report.passedAssets,
    issueCount: report.issueCount,
    issues: report.issues,
    assets: report.assets.map((asset) => asset.technicalQa),
  };
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(batch, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`${JSON.stringify({
    schema: batch.schema,
    ok: batch.ok,
    outputPath,
    expectedAssets: batch.expectedAssets,
    auditedAssets: batch.auditedAssets,
    passedAssets: batch.passedAssets,
    issueCount: batch.issueCount,
    providerCalls: 0,
    humanApprovalsCreated: 0,
  }, null, 2)}\n`);
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  const code = String(error?.code || error?.message || 'course_audio_technical_qa_failed')
    .replace(/[^a-z0-9_:-]/giu, '_')
    .slice(0, 180);
  process.stderr.write(`${JSON.stringify({
    schema: 'CourseAudioTechnicalQaErrorV1',
    ok: false,
    code,
    providerCalls: 0,
    humanApprovalsCreated: 0,
  }, null, 2)}\n`);
  process.exitCode = 1;
});
