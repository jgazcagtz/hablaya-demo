import { createHash } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
  mkdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { courseAudioSourceSha256 } from '../lib/course-audio.js';
import {
  COURSE_AUDIO_HUMAN_CHECKS,
  COURSE_AUDIO_TECHNICAL_CHECKS,
  courseAudioReviewEvidenceSha256,
  courseAudioTechnicalQaEvidenceSha256,
} from '../lib/course-audio-review.js';
import {
  COURSE_AUDIO_HOSTING_CONFIG_FILE,
  COURSE_AUDIO_HOSTING_PLAN_FILE,
  buildCourseAudioDeploymentPlan,
  buildCourseAudioHostingConfig,
  stageCourseAudioHostingRelease,
  verifyCourseAudioHostingRelease,
} from '../lib/course-audio-hosting.js';

const PROJECT_ID = 'hablaya-79760';
const SITE_ID = 'hablaya-course-v3-audio';
const CONTENT_VERSION = '3.2.0';
const CHECKED_AT = '2026-07-31T18:00:00.000Z';

let fixtureRoot;
let sourceRoot;
let expectedAssets;
let promotedManifest;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function expectedAsset(index) {
  const language = index < 84 ? 'en' : 'es';
  const levels = ['A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  const level = levels[index % levels.length];
  const id = `${language}-${level.toLowerCase()}-hosting-${String(index + 1).padStart(3, '0')}`;
  const speakers = [
    { id: 'speaker-01', label: 'A' },
    { id: 'speaker-02', label: 'B' },
  ];
  const turns = [
    { id: 'turn-001', speakerId: 'speaker-01', text: `${language} first ${index}` },
    { id: 'turn-002', speakerId: 'speaker-02', text: `${language} second ${index}` },
  ];
  return {
    id,
    language,
    level,
    contentVersion: CONTENT_VERSION,
    transcriptAlignment: { transcriptHash: `fnv1a-${String(index).padStart(8, '0')}` },
    speakers,
    turns,
    audioProduction: {
      dialogue: { speakers, turns },
      speakerProfiles: {
        'speaker-01': `course_${language}_a`,
        'speaker-02': `course_${language}_b`,
      },
    },
  };
}

function alignmentDocument({ asset, sourceSha256, audioSha256 }) {
  return {
    schema: 'CourseAudioAlignmentV1',
    assetId: asset.id,
    language: asset.language,
    sourceHash: asset.transcriptAlignment.transcriptHash,
    sourceSha256,
    planHash: sha256(`plan:${asset.id}`),
    audioSha256,
    durationMs: 1000,
    alignedDurationMs: 1000,
    chunks: [{
      chunkId: 'chunk-001',
      offsetSeconds: 0,
      durationSeconds: 1,
      audioSha256: sha256(`chunk:${asset.id}`),
      alignmentSha256: sha256(`chunk-alignment:${asset.id}`),
    }],
    voiceSegments: [
      {
        chunkId: 'chunk-001',
        dialogueInputIndex: 0,
        turnId: 'turn-001',
        voiceProfile: `course_${asset.language}_a`,
        startTimeSeconds: 0,
        endTimeSeconds: 0.5,
        characterStartIndex: 0,
        characterEndIndex: 1,
      },
      {
        chunkId: 'chunk-001',
        dialogueInputIndex: 1,
        turnId: 'turn-002',
        voiceProfile: `course_${asset.language}_b`,
        startTimeSeconds: 0.5,
        endTimeSeconds: 1,
        characterStartIndex: 1,
        characterEndIndex: 2,
      },
    ],
    alignment: {
      characters: ['H', 'i'],
      characterStartTimesSeconds: [0, 0.5],
      characterEndTimesSeconds: [0.5, 1],
    },
    normalizedAlignment: null,
  };
}

function technicalQa(entry) {
  const qa = {
    schema: 'CourseAudioTechnicalQaV1',
    status: 'passed',
    assetId: entry.assetId,
    sourceSha256: entry.sourceSha256,
    audioSha256: entry.sha256,
    alignmentSha256: entry.alignmentSha256,
    audioUrl: entry.url,
    alignmentUrl: entry.alignmentUrl,
    outputFormat: 'mp3_44100_128',
    codec: 'mp3',
    sampleRateHz: 44100,
    channels: 1,
    bitRateBps: 128000,
    bytes: entry.bytes,
    declaredDurationMs: 1000,
    probedDurationMs: 1000,
    peakDbfs: -1,
    rmsDbfs: -12,
    clippedSampleRatio: 0,
    leadingSilenceMs: 50,
    trailingSilenceMs: 50,
    analyzedSamples: 44100,
    checkedAt: CHECKED_AT,
    checks: Object.fromEntries(COURSE_AUDIO_TECHNICAL_CHECKS.map((check) => [check, true])),
  };
  qa.evidenceSha256 = courseAudioTechnicalQaEvidenceSha256(qa);
  return qa;
}

function humanReview(entry, language) {
  return {
    schema: 'CourseAudioHumanReviewV1',
    packetId: sha256('hosting-review-packet'),
    assetId: entry.assetId,
    sourceSha256: entry.sourceSha256,
    audioSha256: entry.sha256,
    alignmentSha256: entry.alignmentSha256,
    reviewerId: `rvw_native_${language}_reviewer`,
    reviewRole: 'native_audio_reviewer',
    languageCompetence: { language, proficiency: 'native', attested: true },
    reviewedAt: CHECKED_AT,
    status: 'approved',
    checks: Object.fromEntries(COURSE_AUDIO_HUMAN_CHECKS.map((check) => [check, true])),
    unresolvedIssues: [],
    signature: {
      algorithm: 'hmac-sha256',
      keyId: 'audio-review-key-01',
      value: sha256(`signature:${entry.assetId}`),
    },
  };
}

function bindReviewEvidence(entry) {
  entry.reviewEvidenceSha256 = courseAudioReviewEvidenceSha256({
    assetId: entry.assetId,
    sourceHash: entry.sourceHash,
    sourceSha256: entry.sourceSha256,
    language: entry.language,
    level: entry.level,
    audioSha256: entry.sha256,
    alignmentSha256: entry.alignmentSha256,
    durationMs: entry.durationMs,
    outputFormat: entry.outputFormat,
    bytes: entry.bytes,
    technicalQa: entry.technicalQa,
    humanReview: entry.humanReview,
  });
}

async function buildFixture() {
  fixtureRoot = await mkdtemp(join(tmpdir(), 'hablaya-audio-hosting-'));
  sourceRoot = join(fixtureRoot, 'promoted-release');
  await mkdir(join(sourceRoot, 'assets'), { recursive: true });
  const assets = Array.from({ length: 168 }, (_, index) => expectedAsset(index));
  expectedAssets = Object.fromEntries(assets.map((asset) => [asset.id, asset]));
  const entries = {};
  for (const asset of assets) {
    const sourceSha256 = courseAudioSourceSha256(asset);
    const audio = Buffer.from(`ID3\u0004\u0000\u0000hosting-audio:${asset.id}`, 'utf8');
    const audioSha256 = sha256(audio);
    const alignment = alignmentDocument({ asset, sourceSha256, audioSha256 });
    const alignmentBytes = Buffer.from(`${JSON.stringify(alignment, null, 2)}\n`, 'utf8');
    const alignmentSha256 = sha256(alignmentBytes);
    const prefix = `/course-v3/audio/${CONTENT_VERSION}/${asset.language}/${asset.level}/${asset.id}`;
    const entry = {
      assetId: asset.id,
      status: 'audio_reviewed',
      language: asset.language,
      level: asset.level,
      sourceHash: asset.transcriptAlignment.transcriptHash,
      sourceSha256,
      assetVersion: `sha256-${audioSha256}`,
      localFile: `assets/${asset.id}.${audioSha256}.mp3`,
      alignmentFile: `assets/${asset.id}.${audioSha256}.alignment.json`,
      url: `${prefix}/${audioSha256}.mp3`,
      alignmentUrl: `${prefix}/${audioSha256}.${alignmentSha256}.alignment.json`,
      sha256: audioSha256,
      alignmentSha256,
      durationMs: 1000,
      bytes: audio.length,
      outputFormat: 'mp3_44100_128',
      reviewedBy: `rvw_native_${asset.language}_reviewer`,
      reviewedAt: CHECKED_AT,
      reviewRole: 'native_audio_reviewer',
    };
    entry.technicalQa = technicalQa(entry);
    entry.humanReview = humanReview(entry, asset.language);
    bindReviewEvidence(entry);
    entries[asset.id] = entry;
    await Promise.all([
      writeFile(join(sourceRoot, ...entry.localFile.split('/')), audio),
      writeFile(join(sourceRoot, ...entry.alignmentFile.split('/')), alignmentBytes),
    ]);
  }
  promotedManifest = {
    schema: 'CourseAudioManifestV1',
    version: 1,
    status: 'promoted',
    contentVersion: CONTENT_VERSION,
    expectedAssets: 168,
    generatedAssets: 168,
    reviewedAssets: 168,
    assets: entries,
  };
}

function options(manifest = structuredClone(promotedManifest), suffix = 'staging') {
  return {
    manifest,
    sourceRoot,
    stagingRoot: join(fixtureRoot, suffix),
    expectedAssets,
    contentVersion: CONTENT_VERSION,
    projectId: PROJECT_ID,
    siteId: SITE_ID,
  };
}

async function listedFiles(root) {
  const files = [];
  async function visit(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) await visit(child);
      else files.push(child);
    }
  }
  await visit(root);
  return files;
}

async function withReboundAlignment(manifest, assetId, mutate, run) {
  const entry = manifest.assets[assetId];
  const path = join(sourceRoot, ...entry.alignmentFile.split('/'));
  const original = await readFile(path);
  const document = JSON.parse(original.toString('utf8'));
  mutate(document);
  const next = Buffer.from(`${JSON.stringify(document, null, 2)}\n`, 'utf8');
  entry.alignmentSha256 = sha256(next);
  entry.alignmentUrl = `${entry.url.slice(0, entry.url.lastIndexOf('/') + 1)}${entry.sha256}.${entry.alignmentSha256}.alignment.json`;
  entry.technicalQa.alignmentSha256 = entry.alignmentSha256;
  entry.technicalQa.alignmentUrl = entry.alignmentUrl;
  entry.technicalQa.evidenceSha256 = courseAudioTechnicalQaEvidenceSha256(entry.technicalQa);
  entry.humanReview.alignmentSha256 = entry.alignmentSha256;
  bindReviewEvidence(entry);
  await writeFile(path, next);
  try {
    return await run();
  } finally {
    await writeFile(path, original);
  }
}

beforeAll(buildFixture, 30_000);

afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

describe('Course V3 immutable audio Hosting staging', () => {
  it('verifies and stages exactly 168 promoted assets without deploying', async () => {
    const result = await stageCourseAudioHostingRelease(options(promotedManifest, 'valid-stage'));
    expect(result).toMatchObject({
      ok: true,
      networkMutationPerformed: false,
      assetsStaged: 168,
      filesStaged: 336,
      siteId: SITE_ID,
    });
    const stagedFiles = await listedFiles(join(result.stagingRoot, 'public', 'course-v3', 'audio'));
    expect(stagedFiles).toHaveLength(336);
    const config = JSON.parse(await readFile(
      join(result.stagingRoot, COURSE_AUDIO_HOSTING_CONFIG_FILE),
      'utf8',
    ));
    const plan = JSON.parse(await readFile(
      join(result.stagingRoot, COURSE_AUDIO_HOSTING_PLAN_FILE),
      'utf8',
    ));
    expect(config.hosting.site).toBe(SITE_ID);
    expect(JSON.stringify(config)).toContain('public,max-age=31536000,immutable');
    expect(config.hosting.headers.filter((rule) => (
      rule.source.endsWith('.mp3') || rule.source.endsWith('.json')
    )).every((rule) => rule.headers.some((header) => (
      header.key === 'Access-Control-Allow-Origin' && header.value === '*'
    )))).toBe(true);
    expect(plan).toMatchObject({
      execution: 'disabled',
      networkMutationPerformed: false,
      dedicatedSite: true,
      projectId: PROJECT_ID,
      siteId: SITE_ID,
      requiredApplicationRewrite: {
        source: '/course-v3/audio/:path*',
        destination: `https://${SITE_ID}.web.app/course-v3/audio/:path*`,
      },
    });
    expect(plan.command.args).toEqual([
      'deploy', '--only', 'hosting', '--project', PROJECT_ID,
      '--config', COURSE_AUDIO_HOSTING_CONFIG_FILE,
    ]);
  }, 30_000);

  it('never targets the existing default Hosting site', () => {
    expect(() => buildCourseAudioDeploymentPlan({
      projectId: PROJECT_ID,
      siteId: PROJECT_ID,
      releaseSha256: sha256('release'),
    })).toThrow('default_firebase_hosting_site_forbidden');
    expect(() => buildCourseAudioHostingConfig({ siteId: 'hablaya-marketing' }))
      .toThrow('dedicated_course_audio_site_required');
  });

  it('rejects partial, stale, unexpected, and non-immutable inventories', async () => {
    const partial = structuredClone(promotedManifest);
    delete partial.assets[Object.keys(partial.assets)[0]];
    await expect(verifyCourseAudioHostingRelease(options(partial, 'partial')))
      .rejects.toMatchObject({ code: 'course_audio_release_asset_count_invalid' });

    const staleSource = structuredClone(promotedManifest);
    staleSource.assets[Object.keys(staleSource.assets)[0]].sourceSha256 = sha256('stale');
    await expect(verifyCourseAudioHostingRelease(options(staleSource, 'stale-source')))
      .rejects.toMatchObject({ code: 'course_audio_release_entry_invalid' });

    const wrongUrl = structuredClone(promotedManifest);
    wrongUrl.assets[Object.keys(wrongUrl.assets)[0]].url = 'https://example.test/audio.mp3';
    await expect(verifyCourseAudioHostingRelease(options(wrongUrl, 'wrong-url')))
      .rejects.toMatchObject({ code: 'course_audio_release_entry_invalid' });

    const unexpectedData = structuredClone(promotedManifest);
    unexpectedData.assets[Object.keys(unexpectedData.assets)[0]].privateVoiceReference = 'opaque-id';
    await expect(verifyCourseAudioHostingRelease(options(unexpectedData, 'unexpected-data')))
      .rejects.toMatchObject({ code: 'course_audio_release_entry_unexpected_field' });

    const stalePath = join(sourceRoot, 'assets', 'stale.mp3');
    await writeFile(stalePath, 'stale', 'utf8');
    try {
      await expect(verifyCourseAudioHostingRelease(options(promotedManifest, 'stale-file')))
        .rejects.toMatchObject({ code: 'course_audio_release_unexpected_or_stale_artifacts' });
    } finally {
      await rm(stalePath, { force: true });
    }
  });

  it('rejects provider data embedded in a hash-bound alignment sidecar', async () => {
    const manifest = structuredClone(promotedManifest);
    const assetId = Object.keys(manifest.assets)[0];
    await withReboundAlignment(manifest, assetId, (document) => {
      document.voice_id = 'private-voice-id';
    }, async () => {
      await expect(verifyCourseAudioHostingRelease(options(manifest, 'provider-sidecar')))
        .rejects.toMatchObject({ code: 'course_audio_alignment_provider_data_forbidden' });
    });
  });

  it('rejects negative and out-of-order voice-segment timing', async () => {
    const negative = structuredClone(promotedManifest);
    const assetId = Object.keys(negative.assets)[0];
    await withReboundAlignment(negative, assetId, (document) => {
      document.voiceSegments[0].startTimeSeconds = -0.25;
    }, async () => {
      await expect(verifyCourseAudioHostingRelease(options(negative, 'negative-timing')))
        .rejects.toMatchObject({ code: 'course_audio_alignment_voice_segment_invalid' });
    });

    const outOfOrder = structuredClone(promotedManifest);
    await withReboundAlignment(outOfOrder, assetId, (document) => {
      document.voiceSegments[1].startTimeSeconds = 0.25;
    }, async () => {
      await expect(verifyCourseAudioHostingRelease(options(outOfOrder, 'ordered-timing')))
        .rejects.toMatchObject({ code: 'course_audio_alignment_voice_segment_invalid' });
    });
  });

  it('refuses to overwrite an existing local staging release', async () => {
    const stagingRoot = join(fixtureRoot, 'already-staged');
    await mkdir(stagingRoot, { recursive: true });
    await expect(stageCourseAudioHostingRelease({
      ...options(promotedManifest, 'already-staged'),
      stagingRoot,
    })).rejects.toMatchObject({ code: 'course_audio_staging_destination_exists' });
  });

  it('keeps the staging CLI physically incapable of network deployment', async () => {
    const source = await readFile(
      join(process.cwd(), 'scripts', 'stage-course-audio-hosting.mjs'),
      'utf8',
    );
    expect(source).toContain("new Set(['--apply', '--deploy', '--execute', '--upload'])");
    expect(source).toContain('course_audio_hosting_network_execution_disabled');
    expect(source).not.toMatch(/node:child_process|\bfetch\s*\(|globalThis\.fetch/iu);
  });
});
