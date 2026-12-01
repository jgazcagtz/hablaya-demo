import { createHash } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { getCourseCatalogV3 } from '../lib/course-v3.js';
import { COURSE_AUDIO_PROVIDER_MAX_CHARS } from '../lib/course-audio.js';
import {
  COURSE_AUDIO_EXECUTION_ACKNOWLEDGEMENT,
  COURSE_AUDIO_FLASH_MODEL_ID,
  COURSE_AUDIO_MULTILINGUAL_MODEL_ID,
  COURSE_AUDIO_STRATEGY_BALANCED_TTS,
  buildCourseAudioGenerationPlan,
  createFfmpegCourseAudioAssembler,
  dryRunCourseAudioGeneration,
  executeCourseAudioGeneration,
  sha256,
  stableJson,
} from '../lib/course-audio-production.js';

const temporaryDirectories = [];

function bilingualCatalog() {
  return getCourseCatalogV3().filter((pack) => ['en', 'es'].includes(pack.language));
}

async function temporaryDirectory() {
  const path = await mkdtemp(join(tmpdir(), 'hablaya-course-audio-'));
  temporaryDirectories.push(path);
  return path;
}

function privateVoices() {
  return {
    course_en_a: 'en-private-voice-a',
    course_en_b: 'en-private-voice-b',
    course_es_a: 'es-private-voice-a',
    course_es_b: 'es-private-voice-b',
  };
}

function subscriptionResponse({ used = 0, limit = 1_000_000 } = {}) {
  return new Response(JSON.stringify({
    character_count: used,
    character_limit: limit,
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function voiceRateResponse({
  rate = 1,
  models = [COURSE_AUDIO_FLASH_MODEL_ID, COURSE_AUDIO_MULTILINGUAL_MODEL_ID],
} = {}) {
  return new Response(JSON.stringify({
    voices: Object.values(privateVoices()).map((voiceId) => ({
      voice_id: voiceId,
      sharing: voiceId.includes('private') ? { rate } : null,
      high_quality_base_model_ids: models,
    })),
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function ttsAudioResponse(body, text = 'mock-mp3', { includeCost = true } = {}) {
  const characters = Array.from(String(body?.text || ''));
  const starts = characters.map((_character, index) => index * 0.01);
  const ends = characters.map((_character, index) => (index + 1) * 0.01);
  const rate = body?.model_id === COURSE_AUDIO_FLASH_MODEL_ID ? 0.5 : 1;
  return new Response(JSON.stringify({
    audio_base64: Buffer.from(text).toString('base64'),
    alignment: {
      characters,
      character_start_times_seconds: starts,
      character_end_times_seconds: ends,
    },
    normalized_alignment: {
      characters,
      character_start_times_seconds: starts,
      character_end_times_seconds: ends,
    },
  }), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      ...(includeCost
        ? { 'character-cost': String(Math.ceil(characters.length * rate)) }
        : {}),
    },
  });
}

function audioResponse(body, text = 'mock-mp3') {
  const inputs = Array.isArray(body?.inputs) ? body.inputs : [];
  const characters = [];
  const starts = [];
  const ends = [];
  const voiceSegments = [];
  let characterIndex = 0;
  let time = 0;
  for (let index = 0; index < inputs.length; index += 1) {
    const input = inputs[index];
    const startIndex = characterIndex;
    const startTime = time;
    for (const character of String(input.text || '')) {
      characters.push(character);
      starts.push(time);
      time += 0.01;
      ends.push(time);
      characterIndex += 1;
    }
    voiceSegments.push({
      voice_id: input.voice_id,
      start_time_seconds: startTime,
      end_time_seconds: time,
      character_start_index: startIndex,
      character_end_index: characterIndex,
      dialogue_input_index: index,
    });
  }
  return new Response(JSON.stringify({
    audio_base64: Buffer.from(text).toString('base64'),
    voice_segments: voiceSegments,
    alignment: {
      characters,
      character_start_times_seconds: starts,
      character_end_times_seconds: ends,
    },
    normalized_alignment: {
      characters,
      character_start_times_seconds: starts,
      character_end_times_seconds: ends,
    },
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function injectedAssembler({ durationMs = 1234 } = {}) {
  return {
    preflight: vi.fn(async () => ({ ok: true })),
    inspectDuration: vi.fn(async () => ({ durationMs })),
    assemble: vi.fn(async ({ chunkPaths }) => ({
      audio: Buffer.concat(await Promise.all(chunkPaths.map((path) => readFile(path)))),
      durationMs,
    })),
  };
}

function executionOptions({ plan, outputRoot, fetchImpl, assembler, concurrency = 2 } = {}) {
  return {
    plan,
    execute: true,
    acknowledgement: COURSE_AUDIO_EXECUTION_ACKNOWLEDGEMENT,
    apiKey: 'private-api-key',
    voiceProfiles: privateVoices(),
    outputRoot,
    concurrency,
    fetchImpl,
    assembler,
    sleepImpl: vi.fn(async () => {}),
    randomImpl: () => 0,
  };
}

async function recursivelyListed(root) {
  const values = [];
  async function visit(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) await visit(child);
      else values.push(child);
    }
  }
  await visit(root);
  return values;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => (
    rm(path, { recursive: true, force: true })
  )));
});

describe('Course V3 paid audio production plumbing', () => {
  it('plans all 1908 listening and stimulus assets at turn boundaries without provider voice IDs', () => {
    const plan = buildCourseAudioGenerationPlan({ catalog: bilingualCatalog() });
    expect(plan).toMatchObject({
      schema: 'CourseAudioGenerationPlanV1',
      modelId: 'eleven_v3',
      maxChunkCharacters: 2000,
      totals: { assets: 1908, chunks: 1923 },
    });
    expect(plan.totals.chunks).toBeGreaterThanOrEqual(1908);
    expect(plan.totals.inputCharacters).toBeGreaterThan(100_000);
    for (const asset of plan.assets) {
      expect(asset.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
      for (const chunk of asset.chunks) {
        expect(chunk.inputCharacters).toBeLessThanOrEqual(2000);
        expect(chunk.budgetCharacters).toBeLessThanOrEqual(2000);
        expect(chunk.inputs.every((input) => (
          input.voiceProfile === `course_${asset.language}_a`
          || input.voiceProfile === `course_${asset.language}_b`
        ))).toBe(true);
      }
    }
    const serialized = JSON.stringify(plan);
    expect(serialized).not.toContain('private-voice');
    expect(serialized).not.toContain('voice_id');
  });

  it('plans a credit-safe balanced TTS batch with one resumable request per turn', () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      strategy: COURSE_AUDIO_STRATEGY_BALANCED_TTS,
    });
    expect(plan).toMatchObject({
      schema: 'CourseAudioGenerationPlanV1',
      strategy: COURSE_AUDIO_STRATEGY_BALANCED_TTS,
      modelId: COURSE_AUDIO_FLASH_MODEL_ID,
      modelIds: [COURSE_AUDIO_FLASH_MODEL_ID, COURSE_AUDIO_MULTILINGUAL_MODEL_ID],
      totals: {
        assets: 1908,
        chunks: 4308,
        inputCharacters: 355176,
        budgetCredits: 199547,
        reservedCredits: 219502,
      },
    });
    // One resumable request per turn; each request stays inside the provider
    // character budget (the previous 843-char figure was an observed corpus
    // maximum, not a contract).
    expect(plan.assets.flatMap((asset) => asset.chunks)
      .every((chunk) => (
        chunk.inputs.length === 1
        && chunk.inputCharacters <= COURSE_AUDIO_PROVIDER_MAX_CHARS
      ))).toBe(true);
    expect(new Set(plan.assets.flatMap((asset) => (
      asset.chunks.map((chunk) => chunk.modelId)
    )))).toEqual(new Set([
      COURSE_AUDIO_FLASH_MODEL_ID,
      COURSE_AUDIO_MULTILINGUAL_MODEL_ID,
    ]));
    expect(plan.assets.flatMap((asset) => asset.chunks)
      .filter((chunk) => /\p{N}/u.test(chunk.inputs[0].text))
      .every((chunk) => chunk.modelId === COURSE_AUDIO_MULTILINGUAL_MODEL_ID)).toBe(true);
    expect(JSON.stringify(plan)).not.toContain('voice_id');
  });

  it('is a no-I/O dry run by default', async () => {
    const outputRoot = join(await temporaryDirectory(), 'audio');
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 2,
    });
    const summary = dryRunCourseAudioGeneration(plan);
    expect(summary).toMatchObject({
      mode: 'dry-run',
      assets: 2,
      providerCalls: 0,
      filesWritten: 0,
    });
    await expect(readdir(outputRoot)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses to map an unknown dialogue speaker onto a fallback voice', () => {
    const catalog = structuredClone(bilingualCatalog());
    catalog[0].chapters[0].listenings[0].turns[0].speakerId = 'speaker-missing';
    expect(() => buildCourseAudioGenerationPlan({ catalog, maxAssets: 1 }))
      .toThrow(/missing_audio_source_sha256|unknown_course_audio_speaker/);
  });

  it('rejects execution without the exact cost acknowledgement before any preflight or call', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 1,
    });
    const outputRoot = await temporaryDirectory();
    const fetchImpl = vi.fn(async () => {
      throw new Error('must not run');
    });
    const assembler = injectedAssembler();
    await expect(executeCourseAudioGeneration({
      ...executionOptions({ plan, outputRoot, fetchImpl, assembler }),
      acknowledgement: 'not-approved',
    })).rejects.toMatchObject({ code: 'course_audio_cost_acknowledgement_required' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(assembler.preflight).not.toHaveBeenCalled();
  });

  it('requires ffmpeg and ffprobe preflight before checking balance or issuing paid requests', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 1,
    });
    const outputRoot = await temporaryDirectory();
    const fetchImpl = vi.fn(async () => subscriptionResponse());
    const assembler = {
      preflight: vi.fn(async () => {
        throw Object.assign(new Error('unavailable'), { code: 'media_missing' });
      }),
      assemble: vi.fn(),
    };
    await expect(executeCourseAudioGeneration(
      executionOptions({ plan, outputRoot, fetchImpl, assembler }),
    )).rejects.toMatchObject({ code: 'media_missing' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(assembler.assemble).not.toHaveBeenCalled();
  });

  it('fails closed on insufficient balance before the first dialogue request', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 1,
    });
    const outputRoot = await temporaryDirectory();
    let paidCalls = 0;
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).endsWith('/v1/user/subscription')) {
        return subscriptionResponse({ used: 100, limit: 100 });
      }
      paidCalls += 1;
      return audioResponse({ inputs: [] });
    });
    const assembler = injectedAssembler();
    await expect(executeCourseAudioGeneration(
      executionOptions({ plan, outputRoot, fetchImpl, assembler }),
    )).rejects.toMatchObject({ code: 'elevenlabs_balance_insufficient' });
    expect(paidCalls).toBe(0);
    expect(assembler.assemble).not.toHaveBeenCalled();
  });

  it('uses v3, stays within configured concurrency, hashes output, and resumes without paid calls', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 4,
    });
    const outputRoot = await temporaryDirectory();
    const bodies = [];
    let active = 0;
    let maximumActive = 0;
    let paidCalls = 0;
    const fetchImpl = vi.fn(async (url, init) => {
      if (String(url).endsWith('/v1/user/subscription')) return subscriptionResponse();
      paidCalls += 1;
      const body = JSON.parse(init.body);
      bodies.push(body);
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
      active -= 1;
      return audioResponse(body, `mock-audio-${paidCalls}`);
    });
    const assembler = injectedAssembler({ durationMs: 2345 });
    const first = await executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl,
      assembler,
      concurrency: 2,
    }));
    expect(first).toMatchObject({
      mode: 'executed',
      assetsSelected: 4,
      assetsGenerated: 4,
      chunksGenerated: 4,
      chunksResumed: 0,
      reviewStatus: 'human_review_required',
    });
    expect(maximumActive).toBeLessThanOrEqual(2);
    expect(bodies).toHaveLength(4);
    expect(fetchImpl.mock.calls
      .filter(([url]) => !String(url).endsWith('/v1/user/subscription'))
      .every(([url]) => String(url).includes('/v1/text-to-dialogue/with-timestamps'))).toBe(true);
    expect(fetchImpl.mock.calls
      .filter(([url]) => !String(url).endsWith('/v1/user/subscription'))
      .every(([, init]) => init.headers.accept === 'application/json')).toBe(true);
    expect(bodies.every((body) => (
      body.model_id === 'eleven_v3'
      && ['en', 'es'].includes(body.language_code)
      && body.inputs.every((input) => input.voice_id && input.text)
    ))).toBe(true);

    const checkpoint = JSON.parse(await readFile(join(outputRoot, 'checkpoint.json'), 'utf8'));
    const checkpointText = JSON.stringify(checkpoint);
    for (const secret of ['private-api-key', ...Object.values(privateVoices())]) {
      expect(checkpointText).not.toContain(secret);
      expect(JSON.stringify(first)).not.toContain(secret);
    }
    for (const asset of Object.values(checkpoint.assets)) {
      expect(asset.status).toBe('generated');
      expect(asset.generated.durationMs).toBe(2345);
      const audio = await readFile(join(outputRoot, asset.generated.file));
      expect(asset.generated.sha256).toBe(createHash('sha256').update(audio).digest('hex'));
      const alignmentBytes = await readFile(join(outputRoot, asset.generated.alignmentFile));
      expect(asset.generated.alignmentSha256).toBe(
        createHash('sha256').update(alignmentBytes).digest('hex'),
      );
      const alignment = JSON.parse(alignmentBytes.toString('utf8'));
      expect(alignment).toMatchObject({
        schema: 'CourseAudioAlignmentV1',
        assetId: expect.any(String),
        sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        audioSha256: asset.generated.sha256,
        durationMs: 2345,
      });
      expect(alignment.voiceSegments.every((segment) => (
        segment.voiceProfile && segment.turnId && !('voice_id' in segment)
      ))).toBe(true);
      expect(JSON.stringify(alignment)).not.toContain('voice_id');
    }
    expect(first.artifacts).toHaveLength(4);
    expect(first.artifacts.every((artifact) => (
      artifact.audioFile
      && /^[a-f0-9]{64}$/.test(artifact.sourceSha256)
      && artifact.audioSha256
      && artifact.alignmentFile
      && artifact.alignmentSha256
    ))).toBe(true);
    const persistedResult = JSON.parse(
      await readFile(join(outputRoot, 'generation-result.json'), 'utf8'),
    );
    const { generationResultPath, ...returnedResult } = first;
    expect(generationResultPath).toBe(join(outputRoot, 'generation-result.json'));
    expect(persistedResult).toEqual(returnedResult);
    expect(persistedResult).toMatchObject({
      schema: 'CourseAudioGenerationResultV1',
      assetsGenerated: 4,
      reviewStatus: 'human_review_required',
    });
    for (const secret of ['private-api-key', ...Object.values(privateVoices())]) {
      expect(JSON.stringify(persistedResult)).not.toContain(secret);
    }
    expect((await recursivelyListed(outputRoot)).every((path) => !path.endsWith('.tmp'))).toBe(true);

    const paidBeforeResume = paidCalls;
    const fetchOnResume = vi.fn(async () => {
      throw new Error('resume must not call the provider or subscription API');
    });
    const resumed = await executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl: fetchOnResume,
      assembler,
      concurrency: 4,
    }));
    expect(resumed).toMatchObject({
      chunksGenerated: 0,
      chunksResumed: 4,
      requiredCharacters: 0,
    });
    expect(fetchOnResume).not.toHaveBeenCalled();
    expect(paidCalls).toBe(paidBeforeResume);
  });

  it('executes balanced per-turn TTS, binds the exact plan, and verifies billed credits', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 1,
      strategy: COURSE_AUDIO_STRATEGY_BALANCED_TTS,
    });
    const outputRoot = await temporaryDirectory();
    const bodies = [];
    const paidUrls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      const value = String(url);
      if (value.includes('/v2/voices')) return voiceRateResponse();
      if (value.endsWith('/v1/user/subscription')) return subscriptionResponse();
      paidUrls.push(value);
      const body = JSON.parse(init.body);
      bodies.push(body);
      return ttsAudioResponse(body, `tts-${bodies.length}`);
    });
    const assembler = injectedAssembler({ durationMs: 1500 });
    const result = await executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl,
      assembler,
      concurrency: 2,
    }));

    expect(result).toMatchObject({
      strategy: COURSE_AUDIO_STRATEGY_BALANCED_TTS,
      modelId: COURSE_AUDIO_FLASH_MODEL_ID,
      planHash: plan.planHash,
      assetsSelected: 1,
      assetsGenerated: 1,
      chunksGenerated: plan.totals.chunks,
      requiredCredits: plan.totals.budgetCredits,
      reservedCredits: Math.ceil(plan.totals.budgetCredits * 1.1),
      characterCostHeadersComplete: true,
    });
    expect(result.actualCreditsCharged).toBeGreaterThan(0);
    expect(paidUrls).toHaveLength(plan.totals.chunks);
    expect(paidUrls.every((url) => (
      url.includes('/v1/text-to-speech/') && url.includes('/with-timestamps')
    ))).toBe(true);
    expect(bodies.every((body) => (
      !('inputs' in body)
      && body.text
      && ['en', 'es'].includes(body.language_code)
      && [COURSE_AUDIO_FLASH_MODEL_ID, COURSE_AUDIO_MULTILINGUAL_MODEL_ID]
        .includes(body.model_id)
    ))).toBe(true);
    expect(bodies.some((body) => body.previous_text || body.next_text)).toBe(true);
    expect(assembler.inspectDuration).toHaveBeenCalledTimes(plan.totals.chunks);
    expect(assembler.assemble).toHaveBeenCalledWith(expect.objectContaining({
      canonicalize: true,
    }));

    const persistedPlan = JSON.parse(await readFile(
      join(outputRoot, 'generation-plan.json'),
      'utf8',
    ));
    expect(persistedPlan).toEqual(plan);
    const persistedResult = JSON.parse(await readFile(
      join(outputRoot, 'generation-result.json'),
      'utf8',
    ));
    expect(persistedResult).toMatchObject({
      planHash: plan.planHash,
      generationPlanPath: join(outputRoot, 'generation-plan.json'),
    });
    for (const secret of ['private-api-key', ...Object.values(privateVoices())]) {
      expect(JSON.stringify(persistedPlan)).not.toContain(secret);
      expect(JSON.stringify(persistedResult)).not.toContain(secret);
    }
  });

  it('rejects a voice/model quality mismatch before balance or paid generation', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 1,
      strategy: COURSE_AUDIO_STRATEGY_BALANCED_TTS,
    });
    const outputRoot = await temporaryDirectory();
    let paidCalls = 0;
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('/v2/voices')) {
        return voiceRateResponse({ models: [COURSE_AUDIO_MULTILINGUAL_MODEL_ID] });
      }
      paidCalls += 1;
      return subscriptionResponse();
    });
    await expect(executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl,
      assembler: injectedAssembler(),
    }))).rejects.toMatchObject({ code: 'elevenlabs_voice_model_quality_not_verified' });
    expect(paidCalls).toBe(0);
  });

  it('durably blocks a repeat charge when a billable response omits its cost header', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 1,
      strategy: COURSE_AUDIO_STRATEGY_BALANCED_TTS,
    });
    const outputRoot = await temporaryDirectory();
    let paidCalls = 0;
    const fetchImpl = vi.fn(async (url, init) => {
      const value = String(url);
      if (value.includes('/v2/voices')) return voiceRateResponse();
      if (value.endsWith('/v1/user/subscription')) return subscriptionResponse();
      paidCalls += 1;
      return ttsAudioResponse(JSON.parse(init.body), 'billed-audio', { includeCost: false });
    });
    await expect(executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl,
      assembler: injectedAssembler(),
      concurrency: 4,
    }))).rejects.toMatchObject({ code: 'elevenlabs_character_cost_header_required' });
    expect(paidCalls).toBe(1);
    expect((await recursivelyListed(outputRoot)).some((path) => path.endsWith('.billed.json')))
      .toBe(true);

    let repeatPaidCalls = 0;
    const noRepeatFetch = vi.fn(async (url) => {
      const value = String(url);
      if (value.includes('/v2/voices')) return voiceRateResponse();
      if (value.endsWith('/v1/user/subscription')) return subscriptionResponse();
      repeatPaidCalls += 1;
      throw new Error('must not repeat a paid provider call');
    });
    await expect(executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl: noRepeatFetch,
      assembler: injectedAssembler(),
    }))).rejects.toMatchObject({ code: 'course_audio_billed_chunk_requires_manual_resolution' });
    expect(repeatPaidCalls).toBe(0);
    expect(paidCalls).toBe(1);
  });

  it('leaves an in-flight tombstone on an ambiguous transport failure', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 1,
      strategy: COURSE_AUDIO_STRATEGY_BALANCED_TTS,
    });
    const outputRoot = await temporaryDirectory();
    let paidCalls = 0;
    const fetchImpl = vi.fn(async (url) => {
      const value = String(url);
      if (value.includes('/v2/voices')) return voiceRateResponse();
      if (value.endsWith('/v1/user/subscription')) return subscriptionResponse();
      paidCalls += 1;
      throw new Error('connection_lost_after_send');
    });
    await expect(executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl,
      assembler: injectedAssembler(),
    }))).rejects.toMatchObject({ code: 'elevenlabs_tts_transport_unknown' });
    expect(paidCalls).toBe(1);
    expect((await recursivelyListed(outputRoot)).some((path) => path.endsWith('.billed.json')))
      .toBe(true);

    const noRepeatFetch = vi.fn(async () => {
      throw new Error('must not contact provider while billing is ambiguous');
    });
    await expect(executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl: noRepeatFetch,
      assembler: injectedAssembler(),
    }))).rejects.toMatchObject({ code: 'course_audio_billed_chunk_requires_manual_resolution' });
    expect(noRepeatFetch).not.toHaveBeenCalled();
  });

  it('offsets multiple chunk alignments into one provider-ID-free final sidecar', async () => {
    const fullPlan = buildCourseAudioGenerationPlan({ catalog: bilingualCatalog() });
    const asset = fullPlan.assets.find((candidate) => candidate.chunks.length > 1);
    expect(asset).toBeTruthy();
    const budgetCredits = asset.chunks.reduce((sum, chunk) => sum + chunk.budgetCredits, 0);
    const planDocument = {
      ...fullPlan,
      planHash: undefined,
      assets: [asset],
      totals: {
        ...fullPlan.totals,
        assets: 1,
        chunks: asset.chunks.length,
        inputCharacters: asset.chunks.reduce((sum, chunk) => sum + chunk.inputCharacters, 0),
        budgetCharacters: asset.chunks.reduce((sum, chunk) => sum + chunk.budgetCharacters, 0),
        budgetCredits,
        reservedCredits: budgetCredits,
      },
    };
    delete planDocument.planHash;
    const plan = { ...planDocument, planHash: sha256(stableJson(planDocument)) };
    const outputRoot = await temporaryDirectory();
    const fetchImpl = vi.fn(async (url, init) => {
      if (String(url).endsWith('/v1/user/subscription')) return subscriptionResponse();
      return audioResponse(JSON.parse(init.body), `chunk-${fetchImpl.mock.calls.length}`);
    });
    const result = await executeCourseAudioGeneration(executionOptions({
      plan,
      outputRoot,
      fetchImpl,
      assembler: injectedAssembler({ durationMs: 5000 }),
      concurrency: 2,
    }));
    const alignment = JSON.parse(await readFile(
      join(outputRoot, result.artifacts[0].alignmentFile),
      'utf8',
    ));
    expect(alignment.chunks).toHaveLength(asset.chunks.length);
    expect(alignment.chunks[0].offsetSeconds).toBe(0);
    for (let index = 1; index < alignment.chunks.length; index += 1) {
      const previous = alignment.chunks[index - 1];
      expect(alignment.chunks[index].offsetSeconds).toBeCloseTo(
        previous.offsetSeconds + previous.durationSeconds,
        8,
      );
    }
    expect(alignment.voiceSegments.every((segment) => (
      segment.voiceProfile && segment.turnId && !('voice_id' in segment)
    ))).toBe(true);
    expect(alignment.alignment.characterStartTimesSeconds).toHaveLength(
      alignment.alignment.characters.length,
    );
    expect(JSON.stringify(alignment)).not.toContain('private-voice');
  });

  it('retries only explicit 429/5xx responses with bounded jittered backoff', async () => {
    const plan = buildCourseAudioGenerationPlan({
      catalog: bilingualCatalog(),
      maxAssets: 1,
    });
    const outputRoot = await temporaryDirectory();
    let paidCalls = 0;
    const fetchImpl = vi.fn(async (url, init) => {
      if (String(url).endsWith('/v1/user/subscription')) return subscriptionResponse();
      paidCalls += 1;
      if (paidCalls === 1) return new Response('', { status: 429 });
      if (paidCalls === 2) return new Response('', { status: 503 });
      return audioResponse(JSON.parse(init.body), 'recovered-audio');
    });
    const sleepImpl = vi.fn(async () => {});
    const result = await executeCourseAudioGeneration({
      ...executionOptions({
        plan,
        outputRoot,
        fetchImpl,
        assembler: injectedAssembler(),
        concurrency: 1,
      }),
      sleepImpl,
      maxAttempts: 3,
      randomImpl: () => 0,
    });
    expect(result.chunksGenerated).toBe(1);
    expect(paidCalls).toBe(3);
    expect(sleepImpl).toHaveBeenCalledTimes(2);
    expect(sleepImpl.mock.calls.map(([delay]) => delay)).toEqual([250, 500]);
  });

  it('implements the documented ffmpeg concat and ffprobe duration contract without a shell', async () => {
    const root = await temporaryDirectory();
    const first = join(root, 'first.mp3');
    const second = join(root, 'second.mp3');
    await writeFile(first, Buffer.from('first'));
    await writeFile(second, Buffer.from('second'));
    const calls = [];
    const execFileImpl = vi.fn(async (command, args) => {
      calls.push({ command, args });
      if (command === 'ffmpeg' && args.includes('-f')) {
        await writeFile(args.at(-1), Buffer.from('assembled'));
      }
      if (command === 'ffprobe' && args.includes('-show_entries')) {
        return { stdout: JSON.stringify({ format: { duration: '2.75' } }) };
      }
      return { stdout: 'version' };
    });
    const assembler = createFfmpegCourseAudioAssembler({ execFileImpl });
    await assembler.preflight();
    const result = await assembler.assemble({
      chunkPaths: [first, second],
      workingDirectory: join(root, 'assembly'),
      assetId: 'fixture-asset',
    });
    expect(result.audio.toString()).toBe('assembled');
    expect(result.durationMs).toBe(2750);
    expect(calls[0]).toEqual({ command: 'ffmpeg', args: ['-version'] });
    expect(calls[1]).toEqual({ command: 'ffprobe', args: ['-version'] });
    const ffmpeg = calls.find((call) => call.command === 'ffmpeg' && call.args.includes('-f'));
    expect(ffmpeg.args).toEqual(expect.arrayContaining([
      '-f', 'concat', '-safe', '0', '-c', 'copy',
    ]));
    const ffprobe = calls.find((call) => call.command === 'ffprobe' && call.args.includes('-show_entries'));
    expect(ffprobe.args).toEqual(expect.arrayContaining([
      '-show_entries', 'format=duration', '-of', 'json',
    ]));
  });
});
