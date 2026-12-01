import { createHash } from 'node:crypto';
import { execFile as nodeExecFile } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

import {
  COURSE_AUDIO_OUTPUT_FORMAT,
  COURSE_AUDIO_TECHNICAL_CHECKS,
  COURSE_AUDIO_TECHNICAL_QA_SCHEMA,
  courseAudioImmutableUrls,
  courseAudioTechnicalQaEvidenceSha256,
  validateCourseAudioTechnicalQa,
} from './course-audio-review.js';
import { courseAudioSourceSha256 } from './course-audio.js';

const execFileAsync = promisify(nodeExecFile);
const SHA256 = /^[a-f0-9]{64}$/u;
const PROVIDER_METADATA = /(?:"voice_id"|"voiceId"|provider[_-]?voice|api\.elevenlabs\.io|elevenlabs[_-]course[_-]voice)/iu;
const FORBIDDEN_METADATA_KEYS = new Set([
  'voiceid',
  'voiceids',
  'providervoiceid',
  'providervoiceids',
  'providerid',
  'providerids',
  'apikey',
  'authorization',
]);

export const COURSE_AUDIO_QA_PCM_SAMPLE_RATE_HZ = 44_100;
export const COURSE_AUDIO_QA_SILENCE_THRESHOLD_DBFS = -50;
export const COURSE_AUDIO_QA_FRAME_MS = 20;

export class CourseAudioTechnicalQaError extends Error {
  constructor(code) {
    super(String(code || 'course_audio_technical_qa_failed'));
    this.name = 'CourseAudioTechnicalQaError';
    this.code = String(code || 'course_audio_technical_qa_failed');
  }
}

function qaError(code) {
  return new CourseAudioTechnicalQaError(code);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function rounded(value, digits = 6) {
  if (!Number.isFinite(value)) return value;
  return Number(value.toFixed(digits));
}

function dbfs(amplitude) {
  return amplitude > 0 ? 20 * Math.log10(amplitude) : -120;
}

function frameRms(samples, start, end) {
  let sumSquares = 0;
  for (let index = start; index < end; index += 1) {
    const normalized = samples[index] / 32768;
    sumSquares += normalized * normalized;
  }
  return Math.sqrt(sumSquares / Math.max(1, end - start));
}

/**
 * Objective PCM measurements only. These values can reject broken audio, but
 * they do not claim that pronunciation or prosody sounds natural.
 */
export function courseAudioPcmMeasurements(
  pcmBytes,
  {
    sampleRateHz = COURSE_AUDIO_QA_PCM_SAMPLE_RATE_HZ,
    frameMs = COURSE_AUDIO_QA_FRAME_MS,
    silenceThresholdDbfs = COURSE_AUDIO_QA_SILENCE_THRESHOLD_DBFS,
  } = {},
) {
  const bytes = Buffer.from(pcmBytes || []);
  if (!bytes.length || bytes.length % 2 !== 0) throw qaError('course_audio_pcm16_invalid');
  if (!Number.isInteger(sampleRateHz) || sampleRateHz <= 0) {
    throw qaError('course_audio_pcm_sample_rate_invalid');
  }
  const sampleCount = bytes.length / 2;
  const samples = new Int16Array(sampleCount);
  let peak = 0;
  let sumSquares = 0;
  let clippedSamples = 0;
  for (let index = 0; index < sampleCount; index += 1) {
    const sample = bytes.readInt16LE(index * 2);
    samples[index] = sample;
    const absolute = Math.abs(sample);
    peak = Math.max(peak, absolute);
    const normalized = sample / 32768;
    sumSquares += normalized * normalized;
    if (absolute >= 32760) clippedSamples += 1;
  }

  const samplesPerFrame = Math.max(1, Math.round(sampleRateHz * (frameMs / 1000)));
  const threshold = 10 ** (silenceThresholdDbfs / 20);
  const activeFrames = [];
  const frameCount = Math.ceil(sampleCount / samplesPerFrame);
  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * samplesPerFrame;
    const end = Math.min(sampleCount, start + samplesPerFrame);
    if (frameRms(samples, start, end) > threshold) activeFrames.push(frame);
  }
  const durationMs = Math.round((sampleCount / sampleRateHz) * 1000);
  const firstActive = activeFrames[0];
  const lastActive = activeFrames.at(-1);
  const leadingSilenceMs = firstActive == null
    ? durationMs
    : Math.min(durationMs, Math.round(firstActive * frameMs));
  const trailingSilenceMs = lastActive == null
    ? durationMs
    : Math.min(durationMs, Math.max(0, Math.round(durationMs - ((lastActive + 1) * frameMs))));

  return {
    analyzedSamples: sampleCount,
    analyzedDurationMs: durationMs,
    peakDbfs: rounded(dbfs(peak / 32768), 3),
    rmsDbfs: rounded(dbfs(Math.sqrt(sumSquares / sampleCount)), 3),
    clippedSampleRatio: rounded(clippedSamples / sampleCount, 8),
    leadingSilenceMs,
    trailingSilenceMs,
    activeFrameRatio: rounded(activeFrames.length / Math.max(1, frameCount), 6),
  };
}

function mediaNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function providerMetadataAbsent(value, forbiddenSecrets = []) {
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return false;
  }
  if (PROVIDER_METADATA.test(serialized)) return false;
  if ((Array.isArray(forbiddenSecrets) ? forbiddenSecrets : [])
    .map((secret) => String(secret || ''))
    .filter((secret) => secret.length >= 4)
    .some((secret) => serialized.includes(secret))) return false;
  const visit = (entry) => {
    if (Array.isArray(entry)) return entry.every(visit);
    if (!entry || typeof entry !== 'object') return true;
    return Object.entries(entry).every(([key, child]) => {
      const compact = key.toLowerCase().replace(/[^a-z0-9]/gu, '');
      return !compact.includes('elevenlabs')
        && !FORBIDDEN_METADATA_KEYS.has(compact)
        && visit(child);
    });
  };
  return visit(value);
}

/**
 * Shell-free ffprobe/ffmpeg boundary. Production callers provide the bundled
 * executable paths, while tests can inject an inspector.
 */
export function createCourseAudioMediaInspector({
  execFileImpl = execFileAsync,
  ffmpegCommand = 'ffmpeg',
  ffprobeCommand = 'ffprobe',
} = {}) {
  if (typeof execFileImpl !== 'function') throw qaError('course_audio_exec_file_required');
  const run = async (command, args, options = {}) => {
    try {
      return await execFileImpl(command, args, {
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        ...options,
      });
    } catch {
      throw qaError('course_audio_media_inspection_failed');
    }
  };
  return Object.freeze({
    async preflight() {
      await run(ffmpegCommand, ['-version'], { encoding: 'utf8' });
      await run(ffprobeCommand, ['-version'], { encoding: 'utf8' });
      return { ok: true };
    },
    async inspect(audioPath) {
      const probe = await run(ffprobeCommand, [
        '-v', 'error',
        '-select_streams', 'a:0',
        '-show_entries', 'stream=codec_name,sample_rate,channels,bit_rate:format=duration,bit_rate',
        '-of', 'json',
        audioPath,
      ], { encoding: 'utf8' });
      let parsed;
      try {
        parsed = JSON.parse(String(probe?.stdout || '{}'));
      } catch {
        throw qaError('course_audio_ffprobe_json_invalid');
      }
      const stream = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
      const durationSeconds = mediaNumber(parsed?.format?.duration);
      const bitRate = mediaNumber(stream?.bit_rate) ?? mediaNumber(parsed?.format?.bit_rate);
      if (!stream || !(durationSeconds > 0) || !(bitRate > 0)) {
        throw qaError('course_audio_ffprobe_result_invalid');
      }
      const decoded = await run(ffmpegCommand, [
        '-hide_banner',
        '-loglevel', 'error',
        '-nostdin',
        '-i', audioPath,
        '-map', '0:a:0',
        '-vn',
        '-acodec', 'pcm_s16le',
        '-f', 's16le',
        '-ac', '1',
        '-ar', String(COURSE_AUDIO_QA_PCM_SAMPLE_RATE_HZ),
        'pipe:1',
      ], { encoding: 'buffer' });
      const pcm = Buffer.isBuffer(decoded?.stdout)
        ? decoded.stdout
        : Buffer.from(decoded?.stdout || []);
      return {
        codec: String(stream.codec_name || '').trim().toLowerCase(),
        sampleRateHz: Math.round(Number(stream.sample_rate) || 0),
        channels: Math.round(Number(stream.channels) || 0),
        bitRateBps: Math.round(bitRate),
        probedDurationMs: Math.round(durationSeconds * 1000),
        ...courseAudioPcmMeasurements(pcm),
      };
    },
  });
}

function timedCharactersValid(value, durationSeconds) {
  const characters = value?.characters;
  const starts = value?.characterStartTimesSeconds;
  const ends = value?.characterEndTimesSeconds;
  if (!Array.isArray(characters) || !characters.length
    || !Array.isArray(starts) || !Array.isArray(ends)
    || starts.length !== characters.length || ends.length !== characters.length) return false;
  let previousStart = -1;
  let previousEnd = -1;
  for (let index = 0; index < characters.length; index += 1) {
    const start = Number(starts[index]);
    const end = Number(ends[index]);
    if (typeof characters[index] !== 'string' || !characters[index].length
      || !Number.isFinite(start) || !Number.isFinite(end)
      || start < 0 || end < start
      || start < previousStart || end < previousEnd
      || end > durationSeconds + 0.05) return false;
    previousStart = start;
    previousEnd = end;
  }
  return true;
}

function exactChunkSummary(alignment, planAsset) {
  const expected = Array.isArray(planAsset?.chunks) ? planAsset.chunks : [];
  const observed = Array.isArray(alignment?.chunks) ? alignment.chunks : [];
  if (!expected.length || observed.length !== expected.length) return false;
  let offsetSeconds = 0;
  for (let index = 0; index < expected.length; index += 1) {
    const chunk = observed[index];
    const offset = Number(chunk?.offsetSeconds);
    const duration = Number(chunk?.durationSeconds);
    if (chunk?.chunkId !== expected[index]?.id
      || !Number.isFinite(offset) || Math.abs(offset - offsetSeconds) > 0.000_001
      || !(duration > 0)
      || !SHA256.test(String(chunk?.audioSha256 || ''))
      || !SHA256.test(String(chunk?.alignmentSha256 || ''))) return false;
    offsetSeconds += duration;
  }
  return Number.isInteger(Number(alignment?.alignedDurationMs))
    && Math.abs(Number(alignment.alignedDurationMs) - Math.round(offsetSeconds * 1000)) <= 1;
}

function exactTurnSegments(alignment, planAsset) {
  let characterOffset = 0;
  const expected = (planAsset?.chunks || []).flatMap((chunk) => (
    (chunk?.inputs || []).map((input, dialogueInputIndex) => {
      const textCharacters = Array.from(String(input?.text || ''));
      const entry = {
        ...input,
        chunkId: chunk.id,
        dialogueInputIndex,
        characterStartIndex: characterOffset,
        characterEndIndex: characterOffset + textCharacters.length,
        textCharacters,
      };
      characterOffset += textCharacters.length;
      return entry;
    })
  ));
  const observed = Array.isArray(alignment?.voiceSegments) ? alignment.voiceSegments : [];
  const characters = alignment?.alignment?.characters;
  const durationSeconds = Number(alignment?.alignedDurationMs) / 1000;
  if (!expected.length || observed.length !== expected.length || !Array.isArray(characters)
    || characters.length !== characterOffset || !(durationSeconds > 0)) return false;
  let lastEnd = 0;
  for (let index = 0; index < expected.length; index += 1) {
    const segment = observed[index];
    const wanted = expected[index];
    const start = Number(segment?.startTimeSeconds);
    const end = Number(segment?.endTimeSeconds);
    const characterStartIndex = Number(segment?.characterStartIndex);
    const characterEndIndex = Number(segment?.characterEndIndex);
    if (segment?.chunkId !== wanted.chunkId
      || Number(segment?.dialogueInputIndex) !== wanted.dialogueInputIndex
      || segment?.turnId !== wanted.turnId
      || segment?.voiceProfile !== wanted.voiceProfile
      || !Number.isFinite(start)
      || !Number.isFinite(end)
      || start < 0
      || end <= start
      || start < lastEnd
      || end > durationSeconds + 0.05
      || !Number.isInteger(characterStartIndex)
      || !Number.isInteger(characterEndIndex)
      || characterStartIndex !== wanted.characterStartIndex
      || characterEndIndex !== wanted.characterEndIndex
      || characters.slice(characterStartIndex, characterEndIndex).join('')
        !== wanted.textCharacters.join('')) return false;
    lastEnd = end;
  }
  return true;
}

function alignmentBinding(alignment, { artifact, planAsset, sourceSha256 }) {
  return alignment?.schema === 'CourseAudioAlignmentV1'
    && alignment.assetId === artifact.assetId
    && alignment.language === planAsset.language
    && alignment.sourceHash === planAsset.sourceHash
    && alignment.sourceSha256 === sourceSha256
    && alignment.planHash === planAsset.planHash
    && alignment.audioSha256 === artifact.audioSha256
    && Number(alignment.durationMs) === Number(artifact.durationMs)
    && exactChunkSummary(alignment, planAsset)
    && timedCharactersValid(alignment?.alignment, Number(alignment?.alignedDurationMs) / 1000)
    && (alignment?.normalizedAlignment == null
      || timedCharactersValid(
        alignment.normalizedAlignment,
        Number(alignment?.alignedDurationMs) / 1000,
      ));
}

function measurementChecks(measurements, declaredDurationMs) {
  const durationToleranceMs = Math.max(250, Math.ceil(declaredDurationMs * 0.01));
  const peak = Number(measurements?.peakDbfs);
  const rms = Number(measurements?.rmsDbfs);
  const clipped = Number(measurements?.clippedSampleRatio);
  const probedDurationMs = Number(measurements?.probedDurationMs);
  const analyzedSamples = Number(measurements?.analyzedSamples);
  const analyzedDurationMs = Number(measurements?.analyzedDurationMs);
  const decodedDurationMs = Math.round(
    (analyzedSamples / COURSE_AUDIO_QA_PCM_SAMPLE_RATE_HZ) * 1000,
  );
  const decodeToleranceMs = Math.max(40, Math.ceil(probedDurationMs * 0.01));
  return {
    duration: Number.isInteger(probedDurationMs)
      && Math.abs(probedDurationMs - declaredDurationMs) <= durationToleranceMs,
    notSilent: Number.isFinite(peak) && peak >= -30 && peak <= 0
      && Number.isFinite(rms) && rms >= -45 && rms <= -3 && rms <= peak,
    noSevereClipping: Number.isFinite(clipped) && clipped >= 0 && clipped <= 0.001,
    silenceBounds: Number.isInteger(measurements?.leadingSilenceMs)
      && measurements.leadingSilenceMs >= 0
      && measurements.leadingSilenceMs <= Math.min(1_500, Math.floor(probedDurationMs * 0.15))
      && Number.isInteger(measurements?.trailingSilenceMs)
      && measurements.trailingSilenceMs >= 0
      && measurements.trailingSilenceMs <= Math.min(2_000, Math.floor(probedDurationMs * 0.2)),
    decode: String(measurements?.codec || '').toLowerCase() === 'mp3'
      && Number(measurements?.sampleRateHz) === COURSE_AUDIO_QA_PCM_SAMPLE_RATE_HZ
      && [1, 2].includes(Number(measurements?.channels))
      && Number(measurements?.bitRateBps) === 128_000
      && Number.isInteger(analyzedSamples) && analyzedSamples > 0
      && Number.isInteger(analyzedDurationMs) && analyzedDurationMs > 0
      && analyzedDurationMs === decodedDurationMs
      && Math.abs(analyzedDurationMs - probedDurationMs) <= decodeToleranceMs,
  };
}

export function buildCourseAudioTechnicalQa({
  asset,
  planAsset,
  artifact,
  audioBytes,
  alignmentBytes,
  alignment,
  measurements,
  immutableBaseUrl = '/course-v3/audio',
  checkedAt = new Date().toISOString(),
  forbiddenSecrets = [],
} = {}) {
  const sourceSha256 = courseAudioSourceSha256(asset);
  const audio = Buffer.from(audioBytes || []);
  const alignmentBuffer = Buffer.from(alignmentBytes || []);
  const audioSha256 = sha256(audio);
  const alignmentSha256 = sha256(alignmentBuffer);
  const urls = courseAudioImmutableUrls({
    baseUrl: immutableBaseUrl,
    contentVersion: asset?.contentVersion,
    assetId: artifact?.assetId,
    language: planAsset?.language,
    level: planAsset?.level,
    audioSha256: artifact?.audioSha256,
    alignmentSha256: artifact?.alignmentSha256,
  });
  const health = measurementChecks(measurements, Number(artifact?.durationMs));
  const providerFree = providerMetadataAbsent({ alignment, artifact }, forbiddenSecrets)
    && !PROVIDER_METADATA.test(alignmentBuffer.toString('utf8'));
  const checks = {
    source_sha256_verified: SHA256.test(sourceSha256)
      && sourceSha256 === planAsset?.sourceSha256
      && sourceSha256 === artifact?.sourceSha256,
    audio_sha256_verified: audio.length > 0 && audioSha256 === artifact?.audioSha256,
    alignment_sha256_verified: alignmentBuffer.length > 0
      && alignmentSha256 === artifact?.alignmentSha256,
    alignment_binding_verified: alignmentBinding(alignment, { artifact, planAsset, sourceSha256 }),
    duration_verified: health.duration,
    decode_verified: health.decode,
    voice_segments_verified: exactTurnSegments(alignment, planAsset),
    not_silent: health.notSilent,
    no_severe_clipping: health.noSevereClipping,
    silence_bounds_verified: health.silenceBounds,
    immutable_urls_verified: Boolean(urls.audioUrl && urls.alignmentUrl),
    provider_metadata_absent: providerFree,
  };
  const allChecksPassed = COURSE_AUDIO_TECHNICAL_CHECKS.every((check) => checks[check] === true);
  const technicalQa = {
    schema: COURSE_AUDIO_TECHNICAL_QA_SCHEMA,
    status: allChecksPassed ? 'passed' : 'failed',
    assetId: artifact?.assetId,
    sourceSha256,
    audioSha256: artifact?.audioSha256,
    alignmentSha256: artifact?.alignmentSha256,
    audioUrl: urls.audioUrl,
    alignmentUrl: urls.alignmentUrl,
    outputFormat: COURSE_AUDIO_OUTPUT_FORMAT,
    codec: String(measurements?.codec || ''),
    sampleRateHz: Number(measurements?.sampleRateHz),
    channels: Number(measurements?.channels),
    bitRateBps: Number(measurements?.bitRateBps),
    bytes: audio.length,
    declaredDurationMs: Number(artifact?.durationMs),
    probedDurationMs: Number(measurements?.probedDurationMs),
    peakDbfs: Number(measurements?.peakDbfs),
    rmsDbfs: Number(measurements?.rmsDbfs),
    clippedSampleRatio: Number(measurements?.clippedSampleRatio),
    leadingSilenceMs: Number(measurements?.leadingSilenceMs),
    trailingSilenceMs: Number(measurements?.trailingSilenceMs),
    analyzedSamples: Number(measurements?.analyzedSamples),
    analyzedDurationMs: Number(measurements?.analyzedDurationMs),
    checkedAt,
    checks,
  };
  technicalQa.evidenceSha256 = courseAudioTechnicalQaEvidenceSha256(technicalQa);
  const validation = validateCourseAudioTechnicalQa({
    technicalQa,
    expected: {
      assetId: artifact?.assetId,
      sourceSha256,
      audioSha256: artifact?.audioSha256,
      alignmentSha256: artifact?.alignmentSha256,
      audioUrl: urls.audioUrl,
      alignmentUrl: urls.alignmentUrl,
      bytes: audio.length,
      declaredDurationMs: Number(artifact?.durationMs),
    },
  });
  return {
    ok: validation.ok,
    issues: validation.issues,
    technicalQa,
  };
}

function safeArtifactPath(root, value) {
  const base = resolve(root);
  const path = resolve(base, String(value || ''));
  const relation = relative(base, path);
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw qaError('course_audio_artifact_path_invalid');
  }
  return path;
}

async function safeExistingArtifactPath(root, value) {
  const base = resolve(root);
  const path = safeArtifactPath(base, value);
  try {
    const [canonicalBase, canonicalPath] = await Promise.all([realpath(base), realpath(path)]);
    const relation = relative(canonicalBase, canonicalPath);
    if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
      throw qaError('course_audio_artifact_path_invalid');
    }
    return canonicalPath;
  } catch (error) {
    if (error instanceof CourseAudioTechnicalQaError) throw error;
    throw qaError('course_audio_artifact_path_invalid');
  }
}

function catalogAssets(catalog) {
  return (Array.isArray(catalog) ? catalog : []).flatMap((pack) => (
    (pack?.chapters || []).flatMap((chapter) => (
      (chapter?.listenings || []).map((asset) => ({
        ...asset,
        language: asset?.language || pack?.language,
        level: asset?.level || pack?.level,
        contentVersion: asset?.contentVersion || pack?.contentVersion,
      }))
    ))
  ));
}

/**
 * Run complete objective QA without provider calls or human attestations.
 */
export async function auditCourseAudioGeneratedArtifacts({
  catalog = [],
  generationPlan,
  generationResult,
  outputRoot,
  inspector = createCourseAudioMediaInspector(),
  immutableBaseUrl = '/course-v3/audio',
  checkedAt = new Date().toISOString(),
  expectedAssetCount = null,
  forbiddenSecrets = [],
} = {}) {
  if (generationPlan?.schema !== 'CourseAudioGenerationPlanV1') {
    throw qaError('course_audio_generation_plan_invalid');
  }
  if (generationResult?.schema !== 'CourseAudioGenerationResultV1'
    || generationResult?.mode !== 'executed'
    || generationResult?.reviewStatus !== 'human_review_required') {
    throw qaError('course_audio_generation_result_invalid');
  }
  if (!outputRoot) throw qaError('course_audio_output_root_required');
  const expectedCount = expectedAssetCount == null
    ? generationPlan.assets.length
    : Number(expectedAssetCount);
  const planAssets = Array.isArray(generationPlan.assets) ? generationPlan.assets : [];
  const artifacts = Array.isArray(generationResult.artifacts) ? generationResult.artifacts : [];
  if (!Number.isInteger(expectedCount) || expectedCount <= 0
    || planAssets.length !== expectedCount
    || artifacts.length !== expectedCount
    || Number(generationResult.assetsSelected) !== expectedCount
    || Number(generationResult.assetsGenerated) !== expectedCount) {
    throw qaError('course_audio_generation_inventory_incomplete');
  }
  const planById = new Map(planAssets.map((asset) => [asset.assetId, asset]));
  const artifactById = new Map(artifacts.map((artifact) => [artifact.assetId, artifact]));
  const sourceById = new Map(catalogAssets(catalog).map((asset) => [asset.id, asset]));
  if (planById.size !== expectedCount || artifactById.size !== expectedCount) {
    throw qaError('course_audio_generation_inventory_duplicate');
  }
  if (!providerMetadataAbsent(generationResult, forbiddenSecrets)) {
    throw qaError('course_audio_generation_metadata_unsafe');
  }
  const prepared = [];
  for (const assetId of [...planById.keys()].sort()) {
    const planAsset = planById.get(assetId);
    const artifact = artifactById.get(assetId);
    const asset = sourceById.get(assetId);
    if (!artifact || !asset) throw qaError(`course_audio_generation_asset_missing:${assetId}`);
    const [audioPath, alignmentPath] = await Promise.all([
      safeExistingArtifactPath(outputRoot, artifact.audioFile),
      safeExistingArtifactPath(outputRoot, artifact.alignmentFile),
    ]);
    prepared.push({ assetId, planAsset, artifact, asset, audioPath, alignmentPath });
  }
  await inspector.preflight();
  const reportAssets = [];
  const materializedArtifacts = [];
  for (const { assetId, planAsset, artifact, asset, audioPath, alignmentPath } of prepared) {
    const [audioBytes, alignmentBytes, measurements] = await Promise.all([
      readFile(audioPath),
      readFile(alignmentPath),
      inspector.inspect(audioPath),
    ]);
    let alignment;
    try {
      alignment = JSON.parse(alignmentBytes.toString('utf8'));
    } catch {
      throw qaError(`course_audio_alignment_json_invalid:${assetId}`);
    }
    const qa = buildCourseAudioTechnicalQa({
      asset,
      planAsset,
      artifact,
      audioBytes,
      alignmentBytes,
      alignment,
      measurements,
      immutableBaseUrl,
      checkedAt,
      forbiddenSecrets,
    });
    reportAssets.push({ assetId, ok: qa.ok, issues: qa.issues, technicalQa: qa.technicalQa });
    materializedArtifacts.push({
      assetId,
      audioBytes,
      alignmentBytes,
      technicalQa: qa.technicalQa,
    });
  }
  const issues = reportAssets.flatMap((asset) => (
    asset.issues.map((issue) => `${asset.assetId}:${issue}`)
  ));
  return {
    report: {
      schema: 'CourseAudioTechnicalQaReportV1',
      ok: issues.length === 0,
      checkedAt,
      expectedAssets: expectedCount,
      auditedAssets: reportAssets.length,
      passedAssets: reportAssets.filter((asset) => asset.ok).length,
      issueCount: issues.length,
      issues,
      assets: reportAssets,
    },
    materializedArtifacts,
  };
}
