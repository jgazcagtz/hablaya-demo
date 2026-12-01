import { createHash, randomUUID } from 'node:crypto';
import {
  access,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

import {
  courseAudioImmutableUrls,
  validateCourseAudioReleaseEntry,
} from './course-audio-review.js';

export const COURSE_AUDIO_HOSTING_EXPECTED_ASSETS = 168;
export const COURSE_AUDIO_HOSTING_PATH = '/course-v3/audio/';
export const COURSE_AUDIO_HOSTING_CONFIG_FILE = 'firebase.course-v3-audio.json';
export const COURSE_AUDIO_HOSTING_PLAN_FILE = 'deployment-plan.json';

const SHA256 = /^[a-f0-9]{64}$/;
const FIREBASE_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const SAFE_ASSET_ID = /^[a-z0-9][a-z0-9._-]{0,159}$/;
const FORBIDDEN_KEY = /^(?:api[_-]?key|elevenlabs|model[_-]?id|provider(?:[_-]?(?:id|metadata|voice(?:[_-]?id)?))?|request[_-]?id|voice[_-]?id)$/iu;
const FORBIDDEN_TEXT = /(?:api\.elevenlabs\.io|elevenlabs[_-]course[_-]voice|provider[_-]?voice[_-]?id|"voice_id"|private[_-]voice)/iu;
const MANIFEST_FIELDS = new Set([
  'schema',
  'version',
  'status',
  'contentVersion',
  'expectedAssets',
  'generatedAssets',
  'reviewedAssets',
  'assets',
]);
const RELEASE_ENTRY_FIELDS = new Set([
  'assetId',
  'status',
  'language',
  'level',
  'sourceHash',
  'sourceSha256',
  'assetVersion',
  'localFile',
  'alignmentFile',
  'url',
  'alignmentUrl',
  'sha256',
  'alignmentSha256',
  'durationMs',
  'bytes',
  'outputFormat',
  'reviewedBy',
  'reviewedAt',
  'reviewRole',
  'reviewEvidenceSha256',
  'technicalQa',
  'humanReview',
]);

export class CourseAudioHostingError extends Error {
  constructor(code, detail = {}) {
    super(String(code || 'course_audio_hosting_failed'));
    this.name = 'CourseAudioHostingError';
    this.code = String(code || 'course_audio_hosting_failed');
    this.detail = detail && typeof detail === 'object' ? detail : {};
  }
}

function hostingError(code, detail) {
  return new CourseAudioHostingError(code, detail);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort()
    .map((key) => [key, canonicalize(value[key])]));
}

export function stableCourseAudioHostingJson(value) {
  return JSON.stringify(canonicalize(value));
}

function assertFirebaseIds({ projectId, siteId }) {
  const project = String(projectId || '').trim();
  const site = String(siteId || '').trim();
  if (!FIREBASE_ID.test(project)) throw hostingError('invalid_firebase_project_id');
  if (!FIREBASE_ID.test(site)) throw hostingError('invalid_firebase_hosting_site_id');
  if (site === project) throw hostingError('default_firebase_hosting_site_forbidden');
  if (!/(?:^|-)course-v3-audio(?:-|$)/u.test(site)) {
    throw hostingError('dedicated_course_audio_site_required');
  }
  return { projectId: project, siteId: site };
}

export function courseAudioHostingOrigin(siteId) {
  const site = String(siteId || '').trim();
  if (!FIREBASE_ID.test(site)) throw hostingError('invalid_firebase_hosting_site_id');
  return `https://${site}.web.app`;
}

function assertProviderFree(value, code = 'provider_data_forbidden') {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (Array.isArray(item)) {
      pending.push(...item);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    for (const [key, child] of Object.entries(item)) {
      if (FORBIDDEN_KEY.test(key)) throw hostingError(code, { key });
      if (child && typeof child === 'object') pending.push(child);
    }
  }
  if (FORBIDDEN_TEXT.test(JSON.stringify(value))) throw hostingError(code);
}

function normalizedExpectedAssets(expectedAssets) {
  const values = expectedAssets instanceof Map
    ? [...expectedAssets.entries()]
    : Object.entries(expectedAssets || {});
  if (values.length !== COURSE_AUDIO_HOSTING_EXPECTED_ASSETS) {
    throw hostingError('course_audio_expected_asset_count_invalid', {
      expected: COURSE_AUDIO_HOSTING_EXPECTED_ASSETS,
      actual: values.length,
    });
  }
  const output = new Map();
  for (const [id, asset] of values) {
    const assetId = String(id || '').trim();
    if (!SAFE_ASSET_ID.test(assetId) || output.has(assetId)) {
      throw hostingError('course_audio_expected_asset_id_invalid', { assetId });
    }
    if (!asset || typeof asset !== 'object') {
      throw hostingError('course_audio_expected_asset_invalid', { assetId });
    }
    output.set(assetId, asset);
  }
  return output;
}

function releaseArtifactLocations(assetId, entry, expectedAsset) {
  const audioSha256 = String(entry?.sha256 || '');
  const alignmentSha256 = String(entry?.alignmentSha256 || '');
  if (!SHA256.test(audioSha256) || !SHA256.test(alignmentSha256)) {
    throw hostingError('course_audio_release_hash_invalid', { assetId });
  }
  const language = String(expectedAsset?.language || '').trim().toLowerCase();
  const level = String(expectedAsset?.level || '').trim().toUpperCase();
  const contentVersion = String(expectedAsset?.contentVersion || '').trim();
  if (!/^(?:en|es)$/u.test(language)
    || !/^(?:A0|A1|A2|B1|B2|C1|C2)$/u.test(level)
    || !/^[a-z0-9][a-z0-9._-]*$/iu.test(contentVersion)) {
    throw hostingError('course_audio_release_catalog_location_invalid', { assetId });
  }
  const audioFilename = `${audioSha256}.mp3`;
  const alignmentFilename = `${audioSha256}.${alignmentSha256}.alignment.json`;
  const publicDirectory = `${contentVersion}/${language}/${level}/${assetId}`;
  const urls = courseAudioImmutableUrls({
    baseUrl: COURSE_AUDIO_HOSTING_PATH,
    contentVersion,
    assetId,
    language,
    level,
    audioSha256,
    alignmentSha256,
  });
  return {
    localAudioFilename: `${assetId}.${audioSha256}.mp3`,
    localAlignmentFilename: `${assetId}.${audioSha256}.alignment.json`,
    audioFilename,
    alignmentFilename,
    publicAudioPath: `${publicDirectory}/${audioFilename}`,
    publicAlignmentPath: `${publicDirectory}/${alignmentFilename}`,
    audioUrl: urls.audioUrl,
    alignmentUrl: urls.alignmentUrl,
  };
}

function safeReleasePath(root, value, expected) {
  const relativePath = String(value || '');
  if (!relativePath
    || relativePath.includes('\\')
    || relativePath.startsWith('/')
    || isAbsolute(relativePath)
    || relativePath.split('/').some((segment) => !segment || segment === '.' || segment === '..')
    || relativePath !== `assets/${expected}`) {
    throw hostingError('course_audio_release_path_invalid', { path: relativePath });
  }
  const base = resolve(root);
  const path = resolve(base, ...relativePath.split('/'));
  const traversal = relative(base, path);
  if (!traversal || traversal.startsWith('..') || isAbsolute(traversal)) {
    throw hostingError('course_audio_release_path_invalid', { path: relativePath });
  }
  return path;
}

function isMp3(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4) return false;
  return bytes.subarray(0, 3).toString('ascii') === 'ID3'
    || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
}

function assertOnlyKeys(value, allowed, code, assetId) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw hostingError(code, { assetId });
  }
  const unexpected = Object.keys(value).find((key) => !allowed.has(key));
  if (unexpected) throw hostingError(code, { assetId, key: unexpected });
}

function validateTimedCharacters(value, assetId, { nullable = false } = {}) {
  if (nullable && value == null) return;
  assertOnlyKeys(value, new Set([
    'characters',
    'characterStartTimesSeconds',
    'characterEndTimesSeconds',
  ]), 'course_audio_alignment_timed_characters_invalid', assetId);
  const characters = value.characters;
  const starts = value.characterStartTimesSeconds;
  const ends = value.characterEndTimesSeconds;
  if (!Array.isArray(characters)
    || !characters.length
    || !Array.isArray(starts)
    || !Array.isArray(ends)
    || starts.length !== characters.length
    || ends.length !== characters.length) {
    throw hostingError('course_audio_alignment_timed_characters_invalid', { assetId });
  }
  let previousStart = -1;
  for (let index = 0; index < characters.length; index += 1) {
    const start = Number(starts[index]);
    const end = Number(ends[index]);
    if (typeof characters[index] !== 'string'
      || !Number.isFinite(start)
      || !Number.isFinite(end)
      || start < 0
      || end < start
      || start < previousStart) {
      throw hostingError('course_audio_alignment_timed_characters_invalid', { assetId });
    }
    previousStart = start;
  }
}

function validateAlignmentDocument({ document, assetId, entry, expectedAsset }) {
  assertProviderFree(document, 'course_audio_alignment_provider_data_forbidden');
  assertOnlyKeys(document, new Set([
    'schema',
    'assetId',
    'language',
    'sourceHash',
    'sourceSha256',
    'planHash',
    'audioSha256',
    'durationMs',
    'alignedDurationMs',
    'chunks',
    'voiceSegments',
    'alignment',
    'normalizedAlignment',
  ]), 'course_audio_alignment_unexpected_field', assetId);
  if (document?.schema !== 'CourseAudioAlignmentV1') {
    throw hostingError('course_audio_alignment_schema_invalid', { assetId });
  }
  const expectedLanguage = String(expectedAsset?.language || '').trim().toLowerCase();
  if (document.assetId !== assetId
    || document.language !== expectedLanguage
    || document.sourceHash !== entry.sourceHash
    || document.sourceSha256 !== entry.sourceSha256
    || document.audioSha256 !== entry.sha256
    || document.durationMs !== entry.durationMs
    || !SHA256.test(String(document.planHash || ''))) {
    throw hostingError('course_audio_alignment_binding_mismatch', { assetId });
  }
  if (!Array.isArray(document.voiceSegments) || !document.voiceSegments.length) {
    throw hostingError('course_audio_alignment_voice_segments_missing', { assetId });
  }
  const aliases = new Set([`course_${expectedLanguage}_a`, `course_${expectedLanguage}_b`]);
  let previousEnd = -1;
  if (document.voiceSegments.some((segment) => {
    assertOnlyKeys(segment, new Set([
      'chunkId',
      'dialogueInputIndex',
      'turnId',
      'voiceProfile',
      'startTimeSeconds',
      'endTimeSeconds',
      'characterStartIndex',
      'characterEndIndex',
    ]), 'course_audio_alignment_voice_segment_invalid', assetId);
    const start = Number(segment?.startTimeSeconds);
    const end = Number(segment?.endTimeSeconds);
    const invalid = !aliases.has(String(segment?.voiceProfile || ''))
      || !String(segment?.turnId || '').trim()
      || !Number.isFinite(start)
      || !Number.isFinite(end)
      || start < 0
      || end <= start
      || start + 1e-6 < previousEnd
      || !Number.isInteger(Number(segment?.dialogueInputIndex))
      || Number(segment.dialogueInputIndex) < 0
      || !Number.isInteger(Number(segment?.characterStartIndex))
      || !Number.isInteger(Number(segment?.characterEndIndex))
      || Number(segment.characterStartIndex) < 0
      || Number(segment.characterEndIndex) <= Number(segment.characterStartIndex);
    previousEnd = end;
    return invalid;
  })) {
    throw hostingError('course_audio_alignment_voice_segment_invalid', { assetId });
  }
  if (!Array.isArray(document.chunks) || !document.chunks.length) {
    throw hostingError('course_audio_alignment_chunks_invalid', { assetId });
  }
  let expectedOffset = 0;
  for (const chunk of document.chunks) {
    assertOnlyKeys(chunk, new Set([
      'chunkId',
      'offsetSeconds',
      'durationSeconds',
      'audioSha256',
      'alignmentSha256',
    ]), 'course_audio_alignment_chunks_invalid', assetId);
    const offset = Number(chunk.offsetSeconds);
    const duration = Number(chunk.durationSeconds);
    if (!String(chunk.chunkId || '').trim()
      || !Number.isFinite(offset)
      || offset < 0
      || Math.abs(offset - expectedOffset) > 0.001
      || !Number.isFinite(duration)
      || duration <= 0
      || !SHA256.test(String(chunk.audioSha256 || ''))
      || !SHA256.test(String(chunk.alignmentSha256 || ''))) {
      throw hostingError('course_audio_alignment_chunks_invalid', { assetId });
    }
    expectedOffset = offset + duration;
  }
  validateTimedCharacters(document.alignment, assetId);
  validateTimedCharacters(document.normalizedAlignment, assetId, { nullable: true });
  const alignedDurationMs = Number(document.alignedDurationMs);
  if (!Number.isInteger(alignedDurationMs)
    || alignedDurationMs <= 0
    || Math.abs(alignedDurationMs - entry.durationMs) > 1500) {
    throw hostingError('course_audio_alignment_duration_mismatch', { assetId });
  }
}

async function assertRegularArtifact(path, assetId) {
  let stats;
  try {
    stats = await lstat(path);
  } catch {
    throw hostingError('course_audio_release_artifact_missing', { assetId });
  }
  if (!stats.isFile() || stats.isSymbolicLink()) {
    throw hostingError('course_audio_release_artifact_not_regular_file', { assetId });
  }
}

function validateManifestEnvelope({ manifest, expectedAssets, contentVersion }) {
  assertProviderFree(manifest);
  assertOnlyKeys(
    manifest,
    MANIFEST_FIELDS,
    'course_audio_release_manifest_unexpected_field',
    'manifest',
  );
  if (manifest?.schema !== 'CourseAudioManifestV1' || manifest?.version !== 1) {
    throw hostingError('course_audio_release_manifest_schema_invalid');
  }
  if (manifest?.status !== 'promoted') {
    throw hostingError('course_audio_release_manifest_not_promoted');
  }
  if (String(manifest?.contentVersion || '') !== String(contentVersion || '')) {
    throw hostingError('course_audio_release_content_version_mismatch');
  }
  for (const field of ['expectedAssets', 'generatedAssets', 'reviewedAssets']) {
    if (manifest?.[field] !== COURSE_AUDIO_HOSTING_EXPECTED_ASSETS) {
      throw hostingError('course_audio_release_counter_invalid', { field });
    }
  }
  const entries = manifest?.assets && typeof manifest.assets === 'object'
    && !Array.isArray(manifest.assets) ? manifest.assets : null;
  if (!entries || Object.keys(entries).length !== COURSE_AUDIO_HOSTING_EXPECTED_ASSETS) {
    throw hostingError('course_audio_release_asset_count_invalid');
  }
  const actualIds = Object.keys(entries).sort();
  const expectedIds = [...expectedAssets.keys()].sort();
  if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
    throw hostingError('course_audio_release_asset_ids_mismatch');
  }
  return sha256(stableCourseAudioHostingJson(manifest));
}

/**
 * Verify the complete promoted private manifest and every local release
 * artifact without writing files or performing network requests.
 */
export async function verifyCourseAudioHostingRelease({
  manifest,
  sourceRoot,
  expectedAssets,
  contentVersion,
  projectId,
  siteId,
} = {}) {
  const firebase = assertFirebaseIds({ projectId, siteId });
  const expected = normalizedExpectedAssets(expectedAssets);
  const releaseSha256 = validateManifestEnvelope({
    manifest,
    expectedAssets: expected,
    contentVersion,
  });
  const root = resolve(String(sourceRoot || ''));
  if (!String(sourceRoot || '').trim()) throw hostingError('course_audio_source_root_required');
  const verified = [];

  for (const assetId of [...expected.keys()].sort()) {
    const expectedAsset = expected.get(assetId);
    const entry = manifest.assets[assetId];
    assertOnlyKeys(
      entry,
      RELEASE_ENTRY_FIELDS,
      'course_audio_release_entry_unexpected_field',
      assetId,
    );
    const review = validateCourseAudioReleaseEntry({ assetId, entry, expectedAsset });
    if (review?.ok !== true) {
      throw hostingError('course_audio_release_entry_invalid', {
        assetId,
        issues: Array.isArray(review?.issues) ? review.issues : [],
      });
    }
    const locations = releaseArtifactLocations(assetId, entry, expectedAsset);
    if (entry.localFile !== `assets/${locations.localAudioFilename}`
      || entry.alignmentFile !== `assets/${locations.localAlignmentFilename}`
      || entry.url !== locations.audioUrl
      || entry.alignmentUrl !== locations.alignmentUrl) {
      throw hostingError('course_audio_release_immutable_location_mismatch', { assetId });
    }
    const audioPath = safeReleasePath(root, entry.localFile, locations.localAudioFilename);
    const alignmentPath = safeReleasePath(
      root,
      entry.alignmentFile,
      locations.localAlignmentFilename,
    );
    let audio;
    let alignmentBytes;
    try {
      await Promise.all([
        assertRegularArtifact(audioPath, assetId),
        assertRegularArtifact(alignmentPath, assetId),
      ]);
      [audio, alignmentBytes] = await Promise.all([
        readFile(audioPath),
        readFile(alignmentPath),
      ]);
    } catch {
      throw hostingError('course_audio_release_artifact_missing', { assetId });
    }
    if (!isMp3(audio)
      || sha256(audio) !== entry.sha256
      || audio.length !== entry.bytes) {
      throw hostingError('course_audio_release_mp3_verification_failed', { assetId });
    }
    if (sha256(alignmentBytes) !== entry.alignmentSha256) {
      throw hostingError('course_audio_release_alignment_hash_mismatch', { assetId });
    }
    if (FORBIDDEN_TEXT.test(alignmentBytes.toString('utf8'))) {
      throw hostingError('course_audio_alignment_provider_data_forbidden', { assetId });
    }
    let alignment;
    try {
      alignment = JSON.parse(alignmentBytes.toString('utf8'));
    } catch {
      throw hostingError('course_audio_release_alignment_json_invalid', { assetId });
    }
    validateAlignmentDocument({ document: alignment, assetId, entry, expectedAsset });
    verified.push(Object.freeze({
      assetId,
      audioPath,
      alignmentPath,
      audio,
      alignmentBytes,
      localAudioFilename: locations.localAudioFilename,
      localAlignmentFilename: locations.localAlignmentFilename,
      audioFilename: locations.audioFilename,
      alignmentFilename: locations.alignmentFilename,
      publicAudioPath: locations.publicAudioPath,
      publicAlignmentPath: locations.publicAlignmentPath,
    }));
  }

  let actualArtifactNames;
  try {
    const entries = await readdir(join(root, 'assets'), { withFileTypes: true });
    if (entries.some((entry) => !entry.isFile())) {
      throw hostingError('course_audio_release_unexpected_or_stale_artifacts');
    }
    actualArtifactNames = entries.map((entry) => entry.name).sort();
  } catch (error) {
    if (error instanceof CourseAudioHostingError) throw error;
    throw hostingError('course_audio_release_assets_directory_invalid');
  }
  const expectedArtifactNames = verified.flatMap((artifact) => [
    artifact.localAudioFilename,
    artifact.localAlignmentFilename,
  ]).sort();
  if (JSON.stringify(actualArtifactNames) !== JSON.stringify(expectedArtifactNames)) {
    throw hostingError('course_audio_release_unexpected_or_stale_artifacts');
  }

  return Object.freeze({
    schema: 'CourseAudioHostingVerificationV1',
    ok: true,
    projectId: firebase.projectId,
    siteId: firebase.siteId,
    origin: courseAudioHostingOrigin(firebase.siteId),
    contentVersion: String(contentVersion),
    releaseSha256,
    assetsVerified: verified.length,
    artifacts: Object.freeze(verified),
  });
}

export function buildCourseAudioHostingConfig({ siteId } = {}) {
  const site = String(siteId || '').trim();
  if (!FIREBASE_ID.test(site) || !/(?:^|-)course-v3-audio(?:-|$)/u.test(site)) {
    throw hostingError('dedicated_course_audio_site_required');
  }
  return {
    hosting: {
      site,
      public: 'public',
      cleanUrls: false,
      trailingSlash: false,
      ignore: ['firebase.json', '**/.*', '**/node_modules/**'],
      headers: [
        {
          source: '/course-v3/audio/**/*.mp3',
          headers: [
            { key: 'Cache-Control', value: 'public,max-age=31536000,immutable' },
            { key: 'Content-Type', value: 'audio/mpeg' },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Access-Control-Allow-Origin', value: '*' },
            { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
          ],
        },
        {
          source: '/course-v3/audio/**/*.json',
          headers: [
            { key: 'Cache-Control', value: 'public,max-age=31536000,immutable' },
            { key: 'Content-Type', value: 'application/json; charset=utf-8' },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Access-Control-Allow-Origin', value: '*' },
            { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
          ],
        },
        {
          source: '/404.html',
          headers: [
            { key: 'Cache-Control', value: 'no-store' },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
          ],
        },
      ],
    },
  };
}

export function buildCourseAudioDeploymentPlan({
  projectId,
  siteId,
  releaseSha256,
} = {}) {
  const firebase = assertFirebaseIds({ projectId, siteId });
  if (!SHA256.test(String(releaseSha256 || ''))) {
    throw hostingError('course_audio_release_digest_invalid');
  }
  const args = [
    'deploy',
    '--only', 'hosting',
    '--project', firebase.projectId,
    '--config', COURSE_AUDIO_HOSTING_CONFIG_FILE,
  ];
  return {
    schema: 'CourseAudioHostingDeploymentPlanV1',
    execution: 'disabled',
    networkMutationPerformed: false,
    dedicatedSite: true,
    projectId: firebase.projectId,
    siteId: firebase.siteId,
    origin: courseAudioHostingOrigin(firebase.siteId),
    applicationPathPrefix: COURSE_AUDIO_HOSTING_PATH,
    requiredApplicationRewrite: {
      source: '/course-v3/audio/:path*',
      destination: `${courseAudioHostingOrigin(firebase.siteId)}/course-v3/audio/:path*`,
    },
    releaseSha256,
    workingDirectory: '.',
    command: { executable: 'firebase', args },
    displayCommand: `firebase ${args.join(' ')}`,
    note: 'Review this plan and run it manually only after the dedicated Firebase Hosting site exists. This staging command never deploys.',
  };
}

async function destinationExists(path) {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/**
 * Build a local, reviewable Firebase Hosting tree. The destination must not
 * already exist; staging never overwrites a prior release and never deploys.
 */
export async function stageCourseAudioHostingRelease(options = {}) {
  const destination = resolve(String(options.stagingRoot || ''));
  if (!String(options.stagingRoot || '').trim()) {
    throw hostingError('course_audio_staging_root_required');
  }
  if (await destinationExists(destination)) {
    throw hostingError('course_audio_staging_destination_exists');
  }
  const verification = await verifyCourseAudioHostingRelease(options);
  const config = buildCourseAudioHostingConfig({ siteId: verification.siteId });
  const plan = buildCourseAudioDeploymentPlan({
    projectId: verification.projectId,
    siteId: verification.siteId,
    releaseSha256: verification.releaseSha256,
  });
  const parent = dirname(destination);
  const temporary = join(parent, `.${basename(destination)}.${process.pid}.${randomUUID()}.tmp`);
  const audioDirectory = join(temporary, 'public', 'course-v3', 'audio');
  await mkdir(audioDirectory, { recursive: true });
  try {
    for (const artifact of verification.artifacts) {
      const audioTarget = join(audioDirectory, ...artifact.publicAudioPath.split('/'));
      const alignmentTarget = join(audioDirectory, ...artifact.publicAlignmentPath.split('/'));
      await Promise.all([
        mkdir(dirname(audioTarget), { recursive: true }),
        mkdir(dirname(alignmentTarget), { recursive: true }),
      ]);
      await Promise.all([
        writeFile(audioTarget, artifact.audio),
        writeFile(alignmentTarget, artifact.alignmentBytes),
      ]);
    }
    await Promise.all([
      writeJson(join(temporary, COURSE_AUDIO_HOSTING_CONFIG_FILE), config),
      writeJson(join(temporary, COURSE_AUDIO_HOSTING_PLAN_FILE), plan),
      writeFile(join(temporary, 'public', '404.html'), 'Not found\n', 'utf8'),
    ]);
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return {
    schema: 'CourseAudioHostingStagingResultV1',
    ok: true,
    networkMutationPerformed: false,
    assetsStaged: verification.assetsVerified,
    filesStaged: verification.assetsVerified * 2,
    stagingRoot: destination,
    publicPath: COURSE_AUDIO_HOSTING_PATH,
    configFile: join(destination, COURSE_AUDIO_HOSTING_CONFIG_FILE),
    deploymentPlanFile: join(destination, COURSE_AUDIO_HOSTING_PLAN_FILE),
    releaseSha256: verification.releaseSha256,
    siteId: verification.siteId,
    origin: verification.origin,
  };
}
