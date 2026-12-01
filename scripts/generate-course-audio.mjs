import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import ffprobeInstaller from '@ffprobe-installer/ffprobe';

import { getCourseCatalogV3 } from '../lib/course-v3.js';
import {
  COURSE_AUDIO_EXECUTION_ACKNOWLEDGEMENT,
  COURSE_AUDIO_STRATEGY_DIALOGUE_V3,
  buildCourseAudioGenerationPlan,
  createFfmpegCourseAudioAssembler,
  dryRunCourseAudioGeneration,
  executeCourseAudioGeneration,
  resolveCourseAudioVoiceProfiles,
} from '../lib/course-audio-production.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

function argument(name) {
  const prefix = `--${name}=`;
  return argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

function commaList(value, transform = (item) => item) {
  return String(value || '')
    .split(',')
    .map((item) => transform(item.trim()))
    .filter(Boolean);
}

function positiveInteger(value, fallback) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error('invalid_positive_integer');
  return number;
}

function safeReport(report) {
  // This report is intentionally allow-listed. Provider voice IDs, request
  // bodies, API keys, and raw provider errors must never reach stdout.
  return `${JSON.stringify(report, null, 2)}\n`;
}

async function main() {
  const execute = argv.includes('--execute');
  const acknowledgement = argument('ack') || '';
  const languages = commaList(argument('languages') || 'en,es', (item) => item.toLowerCase());
  const levels = commaList(argument('levels'), (item) => item.toUpperCase());
  const maxAssets = positiveInteger(argument('max-assets'), null);
  const concurrency = positiveInteger(argument('concurrency'), 2);
  const strategy = argument('strategy') || COURSE_AUDIO_STRATEGY_DIALOGUE_V3;
  const outputRoot = resolve(
    repositoryRoot,
    argument('output') || 'content/course-v3/drafts/audio-production',
  );
  const checkpointPath = argument('checkpoint')
    ? resolve(repositoryRoot, argument('checkpoint'))
    : null;
  const listeningsOnly = argv.includes('--listenings-only');

  const catalog = getCourseCatalogV3().filter((pack) => languages.includes(pack.language));
  const plan = buildCourseAudioGenerationPlan({
    catalog,
    languages,
    levels: levels.length ? levels : null,
    maxAssets,
    listeningsOnly,
    strategy,
  });

  if (!execute) {
    process.stdout.write(safeReport({
      ...dryRunCourseAudioGeneration(plan),
      outputRoot,
      note: 'Dry-run made no provider calls and wrote no files.',
      executeGuard: `--execute --strategy=${strategy} --ack=${COURSE_AUDIO_EXECUTION_ACKNOWLEDGEMENT}`,
      mediaPreflight: [
        'ffmpeg -version',
        'ffprobe -version',
      ],
    }));
    return;
  }

  const voiceProfiles = resolveCourseAudioVoiceProfiles({ env: process.env, languages });
  const result = await executeCourseAudioGeneration({
    plan,
    execute,
    acknowledgement,
    apiKey: process.env.ELEVENLABS_API_KEY,
    voiceProfiles,
    outputRoot,
    checkpointPath,
    concurrency,
    assembler: createFfmpegCourseAudioAssembler({
      ffmpegCommand: ffmpegInstaller.path,
      ffprobeCommand: ffprobeInstaller.path,
    }),
  });
  process.stdout.write(safeReport({
    schema: result.schema,
    mode: result.mode,
    modelId: result.modelId,
    strategy: result.strategy,
    assetsSelected: result.assetsSelected,
    assetsGenerated: result.assetsGenerated,
    chunksGenerated: result.chunksGenerated,
    chunksResumed: result.chunksResumed,
    requiredCharacters: result.requiredCharacters,
    availableCharactersBeforeRun: result.availableCharactersBeforeRun,
    requiredCredits: result.requiredCredits,
    reservedCredits: result.reservedCredits,
    availableCreditsBeforeRun: result.availableCreditsBeforeRun,
    actualCreditsCharged: result.actualCreditsCharged,
    characterCostHeadersComplete: result.characterCostHeadersComplete,
    outputRoot: result.outputRoot,
    checkpointPath: result.checkpointPath,
    generationPlanPath: result.generationPlanPath,
    generationResultPath: result.generationResultPath,
    artifacts: result.artifacts,
    reviewStatus: result.reviewStatus,
    humanGatesRemaining: [
      'native_english_listening_review',
      'native_spanish_listening_review',
      'linguist_approval',
      'publisher_approval',
    ],
  }));
}

main().catch((error) => {
  const code = typeof error?.code === 'string'
    && /^[a-z0-9_-]{1,120}$/iu.test(error.code)
    ? error.code
    : 'course_audio_generation_failed';
  process.stderr.write(safeReport({
    schema: 'CourseAudioGenerationErrorV1',
    ok: false,
    code,
    status: Number.isInteger(error?.status) ? error.status : null,
    note: 'No provider identifiers, secrets, request bodies, or provider error text are logged.',
  }));
  process.exitCode = 1;
});
