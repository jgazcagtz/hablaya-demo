import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { courseAudioSourceSha256 } from '../lib/course-audio.js';
import {
  auditCourseAudioGeneratedArtifacts,
  buildCourseAudioTechnicalQa,
  courseAudioPcmMeasurements,
} from '../lib/course-audio-technical-qa.js';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function pcm16(samples) {
  const output = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => output.writeInt16LE(sample, index * 2));
  return output;
}

function sineSamples({ seconds = 1, sampleRate = 44_100, amplitude = 0.2 } = {}) {
  return Array.from({ length: Math.round(seconds * sampleRate) }, (_, index) => (
    Math.round(Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 32767 * amplitude)
  ));
}

function fixture() {
  const asset = {
    id: 'en-a0-qa-fixture',
    language: 'en',
    level: 'A0',
    contentVersion: '3.2.0',
    speakers: [
      { id: 'speaker-01', label: 'Mara' },
      { id: 'speaker-02', label: 'Luis' },
    ],
    turns: [
      { id: 'turn-001', speakerId: 'speaker-01', text: 'Hello.' },
      { id: 'turn-002', speakerId: 'speaker-02', text: 'Good morning.' },
    ],
    voicePolicy: { voiceProfileKeys: ['course_en_a', 'course_en_b'] },
    audioProduction: {
      speakerProfiles: {
        'speaker-01': 'course_en_a',
        'speaker-02': 'course_en_b',
      },
    },
    transcriptAlignment: { transcriptHash: 'fnv1a-fixture' },
  };
  const sourceSha256 = courseAudioSourceSha256(asset);
  const planAsset = {
    assetId: asset.id,
    language: 'en',
    level: 'A0',
    sourceHash: 'fnv1a-fixture',
    sourceSha256,
    planHash: 'b'.repeat(64),
    chunks: [{
      id: 'chunk-001',
      inputs: [
        { turnId: 'turn-001', voiceProfile: 'course_en_a', text: 'Hello.' },
        { turnId: 'turn-002', voiceProfile: 'course_en_b', text: 'Good morning.' },
      ],
    }],
  };
  const audioBytes = Buffer.from('ID3-objective-audio-fixture');
  const audioSha256 = sha256(audioBytes);
  const alignment = {
    schema: 'CourseAudioAlignmentV1',
    assetId: asset.id,
    language: 'en',
    sourceHash: planAsset.sourceHash,
    sourceSha256,
    planHash: planAsset.planHash,
    audioSha256,
    durationMs: 1000,
    alignedDurationMs: 1000,
    chunks: [{
      chunkId: 'chunk-001',
      offsetSeconds: 0,
      durationSeconds: 1,
      audioSha256: 'c'.repeat(64),
      alignmentSha256: 'd'.repeat(64),
    }],
    voiceSegments: [
      {
        chunkId: 'chunk-001',
        dialogueInputIndex: 0,
        turnId: 'turn-001',
        voiceProfile: 'course_en_a',
        startTimeSeconds: 0,
        endTimeSeconds: 0.3,
        characterStartIndex: 0,
        characterEndIndex: 6,
      },
      {
        chunkId: 'chunk-001',
        dialogueInputIndex: 1,
        turnId: 'turn-002',
        voiceProfile: 'course_en_b',
        startTimeSeconds: 0.3,
        endTimeSeconds: 0.95,
        characterStartIndex: 6,
        characterEndIndex: 19,
      },
    ],
    alignment: {
      characters: Array.from('Hello.Good morning.'),
      characterStartTimesSeconds: Array.from({ length: 19 }, (_, index) => index * 0.05),
      characterEndTimesSeconds: Array.from({ length: 19 }, (_, index) => (index + 1) * 0.05),
    },
  };
  const alignmentBytes = Buffer.from(`${JSON.stringify(alignment)}\n`);
  const artifact = {
    assetId: asset.id,
    sourceHash: planAsset.sourceHash,
    sourceSha256,
    audioFile: `assets/${asset.id}.${audioSha256}.mp3`,
    audioSha256,
    alignmentFile: `assets/${asset.id}.${audioSha256}.alignment.json`,
    alignmentSha256: sha256(alignmentBytes),
    durationMs: 1000,
  };
  const measurements = {
    codec: 'mp3',
    sampleRateHz: 44_100,
    channels: 1,
    bitRateBps: 128_000,
    probedDurationMs: 1000,
    peakDbfs: -6,
    rmsDbfs: -18,
    clippedSampleRatio: 0,
    leadingSilenceMs: 20,
    trailingSilenceMs: 20,
    analyzedSamples: 44_100,
    analyzedDurationMs: 1000,
  };
  return { asset, planAsset, artifact, audioBytes, alignment, alignmentBytes, measurements };
}

describe('Course V3 objective audio QA', () => {
  it('measures active PCM, silence boundaries, level, and clipping without claiming naturalness', () => {
    const samples = [
      ...Array(4_410).fill(0),
      ...sineSamples({ seconds: 0.8 }),
      ...Array(4_410).fill(0),
    ];
    const result = courseAudioPcmMeasurements(pcm16(samples));
    expect(result).toMatchObject({
      analyzedSamples: samples.length,
      analyzedDurationMs: 1000,
      leadingSilenceMs: 100,
      trailingSilenceMs: 100,
      clippedSampleRatio: 0,
    });
    expect(result.peakDbfs).toBeGreaterThan(-15);
    expect(result.rmsDbfs).toBeGreaterThan(-30);

    const silent = courseAudioPcmMeasurements(pcm16(Array(44_100).fill(0)));
    expect(silent).toMatchObject({
      peakDbfs: -120,
      rmsDbfs: -120,
      leadingSilenceMs: 1000,
      trailingSilenceMs: 1000,
    });
  });

  it('builds hash-bound passing evidence only from healthy exact artifacts', () => {
    const input = fixture();
    const result = buildCourseAudioTechnicalQa({
      ...input,
      checkedAt: '2026-07-31T15:00:00.000Z',
    });
    expect(result).toMatchObject({
      ok: true,
      issues: [],
      technicalQa: {
        schema: 'CourseAudioTechnicalQaV1',
        status: 'passed',
        codec: 'mp3',
        sampleRateHz: 44_100,
        bitRateBps: 128_000,
        checks: {
          voice_segments_verified: true,
          not_silent: true,
          no_severe_clipping: true,
          silence_bounds_verified: true,
        },
      },
    });
    expect(result.technicalQa.evidenceSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('fails closed on severe clipping or a stale voice segment', () => {
    const clipped = fixture();
    clipped.measurements.clippedSampleRatio = 0.01;
    const clippedResult = buildCourseAudioTechnicalQa({
      ...clipped,
      checkedAt: '2026-07-31T15:00:00.000Z',
    });
    expect(clippedResult.ok).toBe(false);
    expect(clippedResult.technicalQa.checks.no_severe_clipping).toBe(false);

    const stale = fixture();
    stale.alignment.voiceSegments[1].voiceProfile = 'course_en_a';
    stale.alignmentBytes = Buffer.from(`${JSON.stringify(stale.alignment)}\n`);
    stale.artifact.alignmentSha256 = sha256(stale.alignmentBytes);
    const staleResult = buildCourseAudioTechnicalQa({
      ...stale,
      checkedAt: '2026-07-31T15:00:00.000Z',
    });
    expect(staleResult.ok).toBe(false);
    expect(staleResult.technicalQa.checks.voice_segments_verified).toBe(false);

    const wrongIndex = fixture();
    wrongIndex.alignment.voiceSegments[1].dialogueInputIndex = 0;
    wrongIndex.alignmentBytes = Buffer.from(`${JSON.stringify(wrongIndex.alignment)}\n`);
    wrongIndex.artifact.alignmentSha256 = sha256(wrongIndex.alignmentBytes);
    const wrongIndexResult = buildCourseAudioTechnicalQa({
      ...wrongIndex,
      checkedAt: '2026-07-31T15:00:00.000Z',
    });
    expect(wrongIndexResult.ok).toBe(false);
    expect(wrongIndexResult.technicalQa.checks.voice_segments_verified).toBe(false);
  });

  it('rejects partial generation before inspecting media', async () => {
    const input = fixture();
    const inspector = {
      preflight: vi.fn(),
      inspect: vi.fn(),
    };
    await expect(auditCourseAudioGeneratedArtifacts({
      catalog: [{ ...input.asset, chapters: [] }],
      generationPlan: {
        schema: 'CourseAudioGenerationPlanV1',
        assets: [input.planAsset],
      },
      generationResult: {
        schema: 'CourseAudioGenerationResultV1',
        mode: 'executed',
        reviewStatus: 'human_review_required',
        assetsSelected: 1,
        assetsGenerated: 0,
        artifacts: [],
      },
      outputRoot: 'ignored',
      inspector,
    })).rejects.toMatchObject({ code: 'course_audio_generation_inventory_incomplete' });
    expect(inspector.preflight).not.toHaveBeenCalled();
  });

  it('supports an explicit partial inventory but defaults callers to fail closed', async () => {
    const input = fixture();
    const outputRoot = await mkdtemp(join(tmpdir(), 'course-audio-qa-'));
    try {
      await mkdir(join(outputRoot, 'assets'));
      await writeFile(join(outputRoot, input.artifact.audioFile), input.audioBytes);
      await writeFile(join(outputRoot, input.artifact.alignmentFile), input.alignmentBytes);
      const generationPlan = {
        schema: 'CourseAudioGenerationPlanV1',
        assets: [input.planAsset],
      };
      const generationResult = {
        schema: 'CourseAudioGenerationResultV1',
        mode: 'executed',
        reviewStatus: 'human_review_required',
        assetsSelected: 1,
        assetsGenerated: 1,
        artifacts: [input.artifact],
      };
      const catalog = [{
        language: 'en',
        level: 'A0',
        contentVersion: '3.2.0',
        chapters: [{ listenings: [input.asset] }],
      }];
      const inspector = {
        preflight: vi.fn(async () => ({ ok: true })),
        inspect: vi.fn(async () => input.measurements),
      };
      await expect(auditCourseAudioGeneratedArtifacts({
        catalog,
        generationPlan,
        generationResult,
        outputRoot,
        inspector,
        expectedAssetCount: 168,
      })).rejects.toMatchObject({ code: 'course_audio_generation_inventory_incomplete' });
      expect(inspector.preflight).not.toHaveBeenCalled();

      const partial = await auditCourseAudioGeneratedArtifacts({
        catalog,
        generationPlan,
        generationResult,
        outputRoot,
        inspector,
        expectedAssetCount: 1,
        checkedAt: '2026-07-31T15:00:00.000Z',
      });
      expect(partial.report).toMatchObject({
        ok: true,
        expectedAssets: 1,
        auditedAssets: 1,
        passedAssets: 1,
      });
    } finally {
      await rm(outputRoot, { recursive: true, force: true });
    }
  });

  it('rejects an artifact path escape before launching media binaries', async () => {
    const input = fixture();
    const inspector = { preflight: vi.fn(), inspect: vi.fn() };
    await expect(auditCourseAudioGeneratedArtifacts({
      catalog: [{ chapters: [{ listenings: [input.asset] }] }],
      generationPlan: { schema: 'CourseAudioGenerationPlanV1', assets: [input.planAsset] },
      generationResult: {
        schema: 'CourseAudioGenerationResultV1',
        mode: 'executed',
        reviewStatus: 'human_review_required',
        assetsSelected: 1,
        assetsGenerated: 1,
        artifacts: [{ ...input.artifact, audioFile: '../outside.mp3' }],
      },
      outputRoot: tmpdir(),
      inspector,
      expectedAssetCount: 1,
    })).rejects.toMatchObject({ code: 'course_audio_artifact_path_invalid' });
    expect(inspector.preflight).not.toHaveBeenCalled();
  });
});
