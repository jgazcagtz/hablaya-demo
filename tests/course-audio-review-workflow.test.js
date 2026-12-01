import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { courseAudioSourceSha256 } from '../lib/course-audio.js';
import {
  COURSE_AUDIO_FAIL_CLOSED_SOURCE_MANIFEST,
  writeCourseAudioImportTransaction,
} from '../lib/course-audio-manifest-handoff.js';
import {
  COURSE_AUDIO_HUMAN_CHECKS,
  COURSE_AUDIO_TECHNICAL_CHECKS,
  buildCourseAudioReleaseManifest,
  buildCourseAudioReviewPacket,
  courseAudioImmutableUrls,
  courseAudioReviewEvidenceSha256,
  courseAudioTechnicalQaEvidenceSha256,
  importCourseAudioHumanReviews,
  publicCourseAudioManifest,
  serializeCourseAudioSourceManifest,
  signCourseAudioHumanReview,
  validateCourseAudioReleaseEntry,
} from '../lib/course-audio-review.js';

const CONTENT_VERSION = '3.2.0';
const EXPORTED_AT = '2026-07-01T10:00:00.000Z';
const REVIEWED_AT = '2026-07-02T10:00:00.000Z';
const IMPORTED_AT = new Date('2026-07-03T10:00:00.000Z');
const SIGNING_KEY_ID = 'audio-review-2026';
const SIGNING_SECRET = 'test-only-audio-review-secret-with-32-characters';
const SIGNING_KEYS = { [SIGNING_KEY_ID]: SIGNING_SECRET };

function sha(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function listeningAsset(index, language) {
  const suffix = String(index + 1).padStart(3, '0');
  const assetId = `${language}-a0-review-listening-${suffix}`;
  const speakers = [
    { id: 'speaker-01', label: 'A' },
    { id: 'speaker-02', label: 'B' },
  ];
  const turns = [
    { id: 'turn-001', speakerId: 'speaker-01', text: `${language} first line ${suffix}.` },
    { id: 'turn-002', speakerId: 'speaker-02', text: `${language} second line ${suffix}.` },
  ];
  return {
    id: assetId,
    language,
    level: 'A0',
    contentVersion: CONTENT_VERSION,
    speakers,
    turns,
    spokenText: turns.map((turn) => turn.text).join(' '),
    transcriptAlignment: { transcriptHash: `fnv1a-${suffix}` },
    voicePolicy: {
      voiceProfileKeys: [`course_${language}_a`, `course_${language}_b`],
    },
    audioProduction: {
      speakerProfiles: {
        'speaker-01': `course_${language}_a`,
        'speaker-02': `course_${language}_b`,
      },
    },
  };
}

function fixture(assetCount = 240) {
  const listenings = Array.from({ length: assetCount }, (_, index) => (
    listeningAsset(index, index < Math.ceil(assetCount / 2) ? 'en' : 'es')
  ));
  const planAssets = [];
  const resultArtifacts = [];
  const materializedArtifacts = [];

  for (const listening of listenings) {
    const sourceSha256 = courseAudioSourceSha256(listening);
    const inputs = listening.turns.map((turn, index) => ({
      turnId: turn.id,
      voiceProfile: `course_${listening.language}_${index ? 'b' : 'a'}`,
      text: turn.text,
    }));
    const planAsset = {
      assetId: listening.id,
      language: listening.language,
      level: listening.level,
      sourceHash: listening.transcriptAlignment.transcriptHash,
      sourceSha256,
      modelId: 'private-model-not-exported',
      outputFormat: 'mp3_44100_128',
      chunks: [{ id: 'chunk-001', inputs }],
    };
    planAsset.planHash = sha(JSON.stringify(planAsset));
    planAssets.push(planAsset);

    const audioBytes = Buffer.from(`synthetic-mp3-${listening.id}`);
    const audioSha256 = sha(audioBytes);
    const durationMs = 1_000;
    const characters = [...inputs.map((input) => input.text).join(' ')];
    const alignment = {
      schema: 'CourseAudioAlignmentV1',
      assetId: listening.id,
      language: listening.language,
      sourceHash: listening.transcriptAlignment.transcriptHash,
      sourceSha256,
      planHash: planAsset.planHash,
      audioSha256,
      durationMs,
      alignedDurationMs: durationMs,
      chunks: [],
      voiceSegments: inputs.map((input, index) => ({
        chunkId: 'chunk-001',
        dialogueInputIndex: index,
        turnId: input.turnId,
        voiceProfile: input.voiceProfile,
        startTimeSeconds: index * 0.5,
        endTimeSeconds: (index + 1) * 0.5,
        characterStartIndex: index,
        characterEndIndex: index + 1,
      })),
      alignment: {
        characters,
        characterStartTimesSeconds: characters.map((_, index) => index / characters.length),
        characterEndTimesSeconds: characters.map((_, index) => (index + 1) / characters.length),
      },
      normalizedAlignment: null,
    };
    const alignmentBytes = Buffer.from(`${JSON.stringify(alignment, null, 2)}\n`);
    const alignmentSha256 = sha(alignmentBytes);
    const urls = courseAudioImmutableUrls({
      contentVersion: CONTENT_VERSION,
      assetId: listening.id,
      language: listening.language,
      level: listening.level,
      audioSha256,
      alignmentSha256,
    });
    const technicalQa = {
      schema: 'CourseAudioTechnicalQaV1',
      status: 'passed',
      assetId: listening.id,
      sourceSha256,
      audioSha256,
      alignmentSha256,
      audioUrl: urls.audioUrl,
      alignmentUrl: urls.alignmentUrl,
      outputFormat: 'mp3_44100_128',
      codec: 'mp3',
      sampleRateHz: 44_100,
      channels: 1,
      bitRateBps: 128_000,
      bytes: audioBytes.length,
      declaredDurationMs: durationMs,
      probedDurationMs: durationMs,
      peakDbfs: -1,
      rmsDbfs: -18,
      clippedSampleRatio: 0,
      leadingSilenceMs: 20,
      trailingSilenceMs: 20,
      analyzedSamples: 44_100,
      checkedAt: '2026-06-30T10:00:00.000Z',
      checks: Object.fromEntries(COURSE_AUDIO_TECHNICAL_CHECKS.map((check) => [check, true])),
    };
    technicalQa.evidenceSha256 = courseAudioTechnicalQaEvidenceSha256(technicalQa);
    resultArtifacts.push({
      assetId: listening.id,
      sourceSha256,
      audioFile: `assets/${listening.id}.${audioSha256}.mp3`,
      audioSha256,
      alignmentFile: `assets/${listening.id}.${audioSha256}.alignment.json`,
      alignmentSha256,
      durationMs,
    });
    materializedArtifacts.push({
      assetId: listening.id,
      audioBytes,
      alignmentBytes,
      technicalQa,
    });
  }
  const catalog = [{
    language: 'mixed',
    level: 'A0',
    contentVersion: CONTENT_VERSION,
    chapters: [{ id: 'review', listenings }],
  }];
  return {
    catalog,
    generationPlan: {
      schema: 'CourseAudioGenerationPlanV1',
      outputFormat: 'mp3_44100_128',
      assets: planAssets,
    },
    generationResult: {
      schema: 'CourseAudioGenerationResultV1',
      mode: 'executed',
      assetsGenerated: assetCount,
      artifacts: resultArtifacts,
      reviewStatus: 'human_review_required',
    },
    materializedArtifacts,
  };
}

function buildPacket(assetCount = 240) {
  return buildCourseAudioReviewPacket({
    ...fixture(assetCount),
    expectedAssetCount: 240,
    exportedAt: EXPORTED_AT,
  });
}

function signedReview(packet, candidate, overrides = {}) {
  const review = {
    schema: 'CourseAudioHumanReviewV1',
    packetId: packet.packetId,
    assetId: candidate.assetId,
    sourceSha256: candidate.sourceSha256,
    audioSha256: candidate.audioSha256,
    alignmentSha256: candidate.alignmentSha256,
    status: 'approved',
    reviewerId: `rvw_${candidate.language}_reviewer_01`,
    reviewRole: 'native_audio_reviewer',
    languageCompetence: {
      language: candidate.language,
      proficiency: 'native',
      attested: true,
    },
    reviewedAt: REVIEWED_AT,
    checks: Object.fromEntries(COURSE_AUDIO_HUMAN_CHECKS.map((check) => [check, true])),
    unresolvedIssues: [],
    ...overrides,
  };
  return signCourseAudioHumanReview(review, {
    keyId: SIGNING_KEY_ID,
    secret: SIGNING_SECRET,
  });
}

function approvedLedger(packet) {
  return importCourseAudioHumanReviews({
    packet,
    reviews: packet.assets.map((candidate) => signedReview(packet, candidate)),
    signingKeys: SIGNING_KEYS,
    now: IMPORTED_AT,
  });
}

describe('Course V3 audio human review and promotion', () => {
  it('hashes ordered spoken turns and rejects unknown speakers', () => {
    const listening = listeningAsset(0, 'en');
    const baseline = courseAudioSourceSha256(listening);
    expect(baseline).toMatch(/^[a-f0-9]{64}$/u);

    const reordered = { ...listening, turns: [...listening.turns].reverse() };
    expect(courseAudioSourceSha256(reordered)).not.toBe(baseline);

    const unknownSpeaker = {
      ...listening,
      turns: [{ ...listening.turns[0], speakerId: 'missing-speaker' }, listening.turns[1]],
    };
    expect(courseAudioSourceSha256(unknownSpeaker)).toBe('');
  });

  it('promotes only a complete 240/240 packet with objective QA and signed approvals', () => {
    const packet = buildPacket();
    expect(packet.status).toBe('pending_human_review');
    expect(packet.assets).toHaveLength(240);
    expect(packet.decisionTemplate.status).toBeNull();
    expect(Object.values(packet.decisionTemplate.checks).every((value) => value === null)).toBe(true);

    const manifest = buildCourseAudioReleaseManifest({
      packet,
      ledger: approvedLedger(packet),
      signingKeys: SIGNING_KEYS,
    });
    expect(manifest).toMatchObject({
      schema: 'CourseAudioManifestV1',
      version: 1,
      status: 'promoted',
      expectedAssets: 240,
      generatedAssets: 240,
      reviewedAssets: 240,
    });
    const [assetId, entry] = Object.entries(manifest.assets)[0];
    expect(validateCourseAudioReleaseEntry({ assetId, entry })).toEqual({ ok: true, issues: [] });

    const publicManifest = publicCourseAudioManifest(manifest);
    expect(publicManifest.schema).toBe('CourseAudioPublicManifestV1');
    const serialized = JSON.stringify(publicManifest);
    expect(serialized).not.toMatch(/reviewedBy|reviewRole|humanReview|technicalQa|localFile|voiceProfile/iu);
    expect(serialized).not.toMatch(/voice[_-]?id|provider[_-]?id|elevenlabs/iu);
    expect(Object.keys(publicManifest.assets)).toHaveLength(240);
  });

  it('serializes a promoted source manifest deterministically as an importable provider-free module', async () => {
    const packet = buildPacket();
    const ledger = approvedLedger(packet);
    const manifest = buildCourseAudioReleaseManifest({
      packet,
      ledger,
      signingKeys: SIGNING_KEYS,
    });
    const serialized = serializeCourseAudioSourceManifest({ packet, ledger, signingKeys: SIGNING_KEYS });
    const reorderedLedger = {
      ...ledger,
      reviews: Object.fromEntries(Object.entries(ledger.reviews).reverse()),
    };
    expect(serializeCourseAudioSourceManifest({
      packet,
      ledger: reorderedLedger,
      signingKeys: SIGNING_KEYS,
    })).toBe(serialized);
    expect(serialized).not.toMatch(/elevenlabs|voiceId|providerVoiceId/iu);

    const directory = await mkdtemp(join(tmpdir(), 'hablaya-audio-source-manifest-'));
    try {
      const modulePath = join(directory, 'audio-manifest.mjs');
      await writeFile(modulePath, serialized, 'utf8');
      const imported = await import(`${pathToFileURL(modulePath).href}?test=${Date.now()}`);
      expect(imported.COURSE_V3_AUDIO_MANIFEST).toEqual(manifest);
      expect(imported.COURSE_V3_AUDIO_MANIFEST.status).toBe('promoted');
      expect(Object.keys(imported.COURSE_V3_AUDIO_MANIFEST.assets)).toHaveLength(240);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('atomically replaces only a fail-closed source manifest and exercises the Windows path', async () => {
    const packet = buildPacket();
    const ledger = approvedLedger(packet);
    const manifest = buildCourseAudioReleaseManifest({
      packet,
      ledger,
      signingKeys: SIGNING_KEYS,
    });
    const serialized = serializeCourseAudioSourceManifest({ packet, ledger, signingKeys: SIGNING_KEYS });
    const directory = await mkdtemp(join(tmpdir(), 'hablaya-audio-manifest-handoff-'));
    try {
      const sourcePath = join(directory, 'content', 'course-v3', 'audio-manifest.js');
      const ledgerPath = join(directory, 'ledger.json');
      await mkdir(join(directory, 'content', 'course-v3'), { recursive: true });
      await writeFile(sourcePath, COURSE_AUDIO_FAIL_CLOSED_SOURCE_MANIFEST, 'utf8');
      await writeCourseAudioImportTransaction({
        outputs: [{ path: ledgerPath, serialized: '{"status":"approved"}\n' }],
        sourcePromotion: { packet, ledger, signingKeys: SIGNING_KEYS },
        repositoryRoot: directory,
      });

      expect(await readFile(sourcePath, 'utf8')).toBe(serialized);
      expect(await readFile(ledgerPath, 'utf8')).toBe('{"status":"approved"}\n');
      expect((await import(`${pathToFileURL(sourcePath).href}?test=${Date.now()}`))
        .COURSE_V3_AUDIO_MANIFEST).toEqual(manifest);

      const secondOutput = join(directory, 'second-ledger.json');
      await expect(writeCourseAudioImportTransaction({
        outputs: [{ path: secondOutput, serialized: '{}\n' }],
        sourcePromotion: { packet, ledger, signingKeys: SIGNING_KEYS },
        repositoryRoot: directory,
      })).rejects.toThrow('course_audio_source_manifest_not_fail_closed_placeholder');
      expect(await exists(secondOutput)).toBe(false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('cannot serialize or apply forged signatures even with recomputed evidence hashes', async () => {
    const packet = buildPacket();
    const ledger = approvedLedger(packet);
    const manifest = buildCourseAudioReleaseManifest({ packet, ledger, signingKeys: SIGNING_KEYS });
    const assetId = packet.assets[0].assetId;
    const forgedManifest = structuredClone(manifest);
    const forgedEntry = forgedManifest.assets[assetId];
    forgedEntry.humanReview.signature.value = 'f'.repeat(64);
    forgedEntry.reviewEvidenceSha256 = courseAudioReviewEvidenceSha256({
      assetId: forgedEntry.assetId,
      sourceHash: forgedEntry.sourceHash,
      sourceSha256: forgedEntry.sourceSha256,
      language: forgedEntry.language,
      level: forgedEntry.level,
      audioSha256: forgedEntry.sha256,
      alignmentSha256: forgedEntry.alignmentSha256,
      durationMs: forgedEntry.durationMs,
      outputFormat: forgedEntry.outputFormat,
      bytes: forgedEntry.bytes,
      technicalQa: forgedEntry.technicalQa,
      humanReview: forgedEntry.humanReview,
    });
    expect(validateCourseAudioReleaseEntry({ assetId, entry: forgedEntry }).ok).toBe(true);
    expect(() => serializeCourseAudioSourceManifest(forgedManifest))
      .toThrow('invalid_course_audio_review_packet');

    const forgedLedger = structuredClone(ledger);
    forgedLedger.reviews[assetId].signature.value = 'f'.repeat(64);
    const directory = await mkdtemp(join(tmpdir(), 'hablaya-audio-forged-handoff-'));
    try {
      const sourceDirectory = join(directory, 'content', 'course-v3');
      const sourcePath = join(sourceDirectory, 'audio-manifest.js');
      const outputPath = join(directory, 'ledger.json');
      await mkdir(sourceDirectory, { recursive: true });
      await writeFile(sourcePath, COURSE_AUDIO_FAIL_CLOSED_SOURCE_MANIFEST, 'utf8');
      await expect(writeCourseAudioImportTransaction({
        outputs: [{ path: outputPath, serialized: '{}\n' }],
        sourcePromotion: { packet, ledger: forgedLedger, signingKeys: SIGNING_KEYS },
        repositoryRoot: directory,
      })).rejects.toThrow(/human_review_invalid_signature/iu);
      expect(await readFile(sourcePath, 'utf8')).toBe(COURSE_AUDIO_FAIL_CLOSED_SOURCE_MANIFEST);
      expect(await exists(outputPath)).toBe(false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects stale hash bindings and missing mandatory listening checks', () => {
    const packet = buildPacket();
    const reviews = packet.assets.map((candidate) => signedReview(packet, candidate));
    reviews[0] = signedReview(packet, packet.assets[0], { sourceSha256: '0'.repeat(64) });
    expect(() => importCourseAudioHumanReviews({
      packet,
      reviews,
      signingKeys: { [SIGNING_KEY_ID]: SIGNING_SECRET },
      now: IMPORTED_AT,
    })).toThrow(/human_review_stale_binding:sourceSha256/iu);

    const incompleteChecks = { ...reviews[1].checks };
    delete incompleteChecks.complete_no_truncation;
    reviews[0] = signedReview(packet, packet.assets[0]);
    reviews[1] = signedReview(packet, packet.assets[1], { checks: incompleteChecks });
    expect(() => importCourseAudioHumanReviews({
      packet,
      reviews,
      signingKeys: { [SIGNING_KEY_ID]: SIGNING_SECRET },
      now: IMPORTED_AT,
    })).toThrow(/human_review_missing_check:complete_no_truncation/iu);
  });

  it('rejects fake signatures, explicit rejection, and missing reviews', () => {
    const packet = buildPacket();
    const reviews = packet.assets.map((candidate) => signedReview(packet, candidate));
    reviews[0] = {
      ...reviews[0],
      signature: { ...reviews[0].signature, value: 'f'.repeat(64) },
    };
    expect(() => importCourseAudioHumanReviews({
      packet,
      reviews,
      signingKeys: { [SIGNING_KEY_ID]: SIGNING_SECRET },
      now: IMPORTED_AT,
    })).toThrow(/human_review_invalid_signature/iu);

    expect(() => importCourseAudioHumanReviews({
      packet,
      reviews: reviews.slice(1),
      signingKeys: { [SIGNING_KEY_ID]: SIGNING_SECRET },
      now: IMPORTED_AT,
    })).toThrow(/missing_course_audio_human_review/iu);

    const rejected = packet.assets.map((candidate, index) => signedReview(packet, candidate, index ? {} : {
      status: 'rejected',
      checks: {
        ...Object.fromEntries(COURSE_AUDIO_HUMAN_CHECKS.map((check) => [check, true])),
        naturalness: false,
      },
      unresolvedIssues: ['Speech sounds synthetic.'],
    }));
    const ledger = importCourseAudioHumanReviews({
      packet,
      reviews: rejected,
      signingKeys: { [SIGNING_KEY_ID]: SIGNING_SECRET },
      now: IMPORTED_AT,
    });
    expect(ledger.status).toBe('not_approved');
    expect(() => buildCourseAudioReleaseManifest({ packet, ledger, signingKeys: SIGNING_KEYS }))
      .toThrow(/course_audio_release_evidence_incomplete/iu);
  });

  it('fails closed for 239/240 inventory and provider metadata leakage', () => {
    const partialPacket = buildPacket(239);
    expect(partialPacket.status).toBe('incomplete');
    const ledger = approvedLedger(partialPacket);
    expect(ledger.status).toBe('not_approved');
    expect(() => buildCourseAudioReleaseManifest({
      packet: partialPacket,
      ledger,
      signingKeys: SIGNING_KEYS,
    }))
      .toThrow(/course_audio_release_evidence_incomplete/iu);

    const input = fixture(240);
    input.materializedArtifacts[0].technicalQa.providerVoiceId = 'fake-provider-voice';
    input.materializedArtifacts[0].technicalQa.evidenceSha256 =
      courseAudioTechnicalQaEvidenceSha256(input.materializedArtifacts[0].technicalQa);
    expect(() => buildCourseAudioReviewPacket({
      ...input,
      expectedAssetCount: 240,
      exportedAt: EXPORTED_AT,
    })).toThrow(/provider_metadata_key/iu);
  });

  it('invalidates canonical release evidence if technical measurements are changed', () => {
    const packet = buildPacket();
    const manifest = buildCourseAudioReleaseManifest({
      packet,
      ledger: approvedLedger(packet),
      signingKeys: SIGNING_KEYS,
    });
    const [assetId, original] = Object.entries(manifest.assets)[0];
    const entry = {
      ...original,
      technicalQa: { ...original.technicalQa, sampleRateHz: 48_000 },
    };
    const result = validateCourseAudioReleaseEntry({ assetId, entry });
    expect(result.ok).toBe(false);
    expect(result.issues).toContain('technical_qa_sample_rate_mismatch');
    expect(result.issues).toContain('technical_qa_evidence_hash_mismatch');
    expect(result.issues).toContain('release_review_evidence_hash_mismatch');
  });

  it('preserves the default JSON-only importer behavior without source apply', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hablaya-audio-review-dry-import-'));
    try {
      const packet = buildPacket();
      const reviews = packet.assets.map((candidate) => signedReview(packet, candidate));
      const packetPath = join(directory, 'packet.json');
      const reviewsPath = join(directory, 'reviews.json');
      const ledgerPath = join(directory, 'ledger.json');
      const manifestPath = join(directory, 'manifest.json');
      const publicPath = join(directory, 'public.json');
      const canonicalSourcePath = join(process.cwd(), 'content', 'course-v3', 'audio-manifest.js');
      const originalSource = await readFile(canonicalSourcePath, 'utf8');
      await writeFile(packetPath, JSON.stringify(packet));
      await writeFile(reviewsPath, JSON.stringify({ reviews }));

      const result = spawnSync(process.execPath, [
        'scripts/import-course-audio-reviews.mjs',
        `--packet=${packetPath}`,
        `--reviews=${reviewsPath}`,
        `--ledger-output=${ledgerPath}`,
        `--manifest-output=${manifestPath}`,
        `--public-output=${publicPath}`,
      ], {
        cwd: process.cwd(),
        encoding: 'utf8',
        env: {
          ...process.env,
          HABLAYA_AUDIO_REVIEW_KEY_ID: SIGNING_KEY_ID,
          HABLAYA_AUDIO_REVIEW_HMAC_KEY: SIGNING_SECRET,
        },
      });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).not.toHaveProperty('sourceManifestApplied');
      expect(await readFile(canonicalSourcePath, 'utf8')).toBe(originalSource);
      expect(await Promise.all([ledgerPath, manifestPath, publicPath].map(exists)))
        .toEqual([true, true, true]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('never modifies source or outputs when applied CLI reviews are rejected, missing, or invalid', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hablaya-audio-review-import-'));
    try {
      const packet = buildPacket();
      const approved = packet.assets.map((candidate) => signedReview(packet, candidate));
      const rejected = packet.assets.map((candidate, index) => signedReview(packet, candidate, index ? {} : {
        status: 'rejected',
        checks: {
          ...Object.fromEntries(COURSE_AUDIO_HUMAN_CHECKS.map((check) => [check, true])),
          no_artifacts: false,
        },
        unresolvedIssues: ['Audible artifact.'],
      }));
      const packetPath = join(directory, 'packet.json');
      await writeFile(packetPath, JSON.stringify(packet));
      const canonicalSourcePath = join(process.cwd(), 'content', 'course-v3', 'audio-manifest.js');
      const originalSource = await readFile(canonicalSourcePath, 'utf8');
      const invalidSignature = approved.map((review, index) => index ? review : ({
        ...review,
        signature: { ...review.signature, value: 'f'.repeat(64) },
      }));
      const cases = [
        { name: 'rejected', reviews: rejected, error: /course_audio_release_evidence_incomplete/iu },
        { name: 'missing', reviews: approved.slice(1), error: /missing_course_audio_human_review/iu },
        { name: 'bad-signature', reviews: invalidSignature, error: /human_review_invalid_signature/iu },
      ];

      for (const testCase of cases) {
        const reviewsPath = join(directory, `${testCase.name}-reviews.json`);
        const ledgerPath = join(directory, `${testCase.name}-ledger.json`);
        const manifestPath = join(directory, `${testCase.name}-manifest.json`);
        const publicPath = join(directory, `${testCase.name}-public.json`);
        await writeFile(reviewsPath, JSON.stringify({ reviews: testCase.reviews }));
        const result = spawnSync(process.execPath, [
          'scripts/import-course-audio-reviews.mjs',
          `--packet=${packetPath}`,
          `--reviews=${reviewsPath}`,
          `--ledger-output=${ledgerPath}`,
          `--manifest-output=${manifestPath}`,
          `--public-output=${publicPath}`,
          '--apply-source-manifest',
        ], {
          cwd: process.cwd(),
          encoding: 'utf8',
          env: {
            ...process.env,
            HABLAYA_AUDIO_REVIEW_KEY_ID: SIGNING_KEY_ID,
            HABLAYA_AUDIO_REVIEW_HMAC_KEY: SIGNING_SECRET,
          },
        });
        expect(result.status, testCase.name).toBe(1);
        expect(result.stderr, testCase.name).toMatch(testCase.error);
        expect(await readFile(canonicalSourcePath, 'utf8'), testCase.name).toBe(originalSource);
        expect(await Promise.all([ledgerPath, manifestPath, publicPath].map(exists)), testCase.name)
          .toEqual([false, false, false]);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
