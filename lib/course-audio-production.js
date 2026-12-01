import { createHash, randomUUID } from 'node:crypto';
import {
  access,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { execFile as nodeExecFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';

import {
  COURSE_AUDIO_PROVIDER_MAX_CHARS,
  COURSE_VOICE_PROFILE_ENV,
  courseAudioSourceSha256,
  courseVoiceReadiness,
  planCourseAudioChunks,
} from './course-audio.js';

const execFileAsync = promisify(nodeExecFile);

export const COURSE_AUDIO_GENERATION_SCHEMA = 'CourseAudioGenerationPlanV1';
export const COURSE_AUDIO_CHECKPOINT_SCHEMA = 'CourseAudioGenerationCheckpointV1';
export const COURSE_AUDIO_EXECUTION_ACKNOWLEDGEMENT =
  'I_ACKNOWLEDGE_ELEVENLABS_AUDIO_GENERATION_COSTS';
export const COURSE_AUDIO_MODEL_ID = 'eleven_v3';
export const COURSE_AUDIO_FLASH_MODEL_ID = 'eleven_flash_v2_5';
export const COURSE_AUDIO_MULTILINGUAL_MODEL_ID = 'eleven_multilingual_v2';
export const COURSE_AUDIO_STRATEGY_DIALOGUE_V3 = 'dialogue_v3';
export const COURSE_AUDIO_STRATEGY_BALANCED_TTS = 'balanced_tts_v1';
export const COURSE_AUDIO_OUTPUT_FORMAT = 'mp3_44100_128';
export const COURSE_AUDIO_MAX_CONCURRENCY = 4;
export const COURSE_AUDIO_PRICE_USD_PER_1K_CHARS = 0.1;
export const COURSE_AUDIO_BALANCE_RESERVE_FACTOR = 1.1;

const ELEVENLABS_API_ORIGIN = 'https://api.elevenlabs.io';
const SUBSCRIPTION_ENDPOINT = `${ELEVENLABS_API_ORIGIN}/v1/user/subscription`;
const VOICES_ENDPOINT = `${ELEVENLABS_API_ORIGIN}/v2/voices?page_size=100`;
const DIALOGUE_ENDPOINT = `${ELEVENLABS_API_ORIGIN}/v1/text-to-dialogue/with-timestamps`;
const TTS_ENDPOINT = `${ELEVENLABS_API_ORIGIN}/v1/text-to-speech`;

const COURSE_AUDIO_STRATEGIES = Object.freeze({
  [COURSE_AUDIO_STRATEGY_DIALOGUE_V3]: Object.freeze({
    modelId: COURSE_AUDIO_MODEL_ID,
    modelIds: Object.freeze([COURSE_AUDIO_MODEL_ID]),
    perTurn: false,
    balanceReserveFactor: 1,
  }),
  [COURSE_AUDIO_STRATEGY_BALANCED_TTS]: Object.freeze({
    modelId: COURSE_AUDIO_FLASH_MODEL_ID,
    modelIds: Object.freeze([
      COURSE_AUDIO_FLASH_MODEL_ID,
      COURSE_AUDIO_MULTILINGUAL_MODEL_ID,
    ]),
    perTurn: true,
    balanceReserveFactor: COURSE_AUDIO_BALANCE_RESERVE_FACTOR,
  }),
});

export class CourseAudioProductionError extends Error {
  constructor(code, { status = null, retryable = false } = {}) {
    super(String(code || 'course_audio_production_failed'));
    this.name = 'CourseAudioProductionError';
    this.code = String(code || 'course_audio_production_failed');
    this.status = Number.isInteger(status) ? status : null;
    this.retryable = retryable === true;
  }
}

function productionError(code, details) {
  return new CourseAudioProductionError(code, details);
}

function numeric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, stableValue(value[key])]),
  );
}

export function stableJson(value) {
  return JSON.stringify(stableValue(value));
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function safeIdentifier(value, label) {
  const normalized = String(value || '').trim();
  if (!/^[a-z0-9][a-z0-9._-]*$/iu.test(normalized)) {
    throw productionError(`invalid_${label}`);
  }
  return normalized;
}

function normalizedLanguages(languages) {
  const input = Array.isArray(languages) && languages.length ? languages : ['en', 'es'];
  return [...new Set(input.map((language) => String(language || '').trim().toLowerCase()))]
    .filter((language) => COURSE_VOICE_PROFILE_ENV[language]);
}

function normalizedLevels(levels) {
  if (!Array.isArray(levels) || !levels.length) return null;
  return new Set(levels.map((level) => String(level || '').trim().toUpperCase()).filter(Boolean));
}

function normalizedStrategy(strategy) {
  const value = String(strategy || COURSE_AUDIO_STRATEGY_DIALOGUE_V3).trim();
  if (!COURSE_AUDIO_STRATEGIES[value]) throw productionError('unsupported_course_audio_strategy');
  return value;
}

function modelCreditRate(modelId) {
  if (modelId === COURSE_AUDIO_FLASH_MODEL_ID) return 0.5;
  if (modelId === COURSE_AUDIO_MODEL_ID || modelId === COURSE_AUDIO_MULTILINGUAL_MODEL_ID) return 1;
  throw productionError('unsupported_course_audio_model');
}

function turnModelId(text) {
  // Flash does not reliably normalize numbers, dates, or currency on self-serve
  // plans. Keep those authored turns on Multilingual v2 while using Flash for
  // the rest of the corpus.
  return /\p{N}/u.test(String(text || ''))
    ? COURSE_AUDIO_MULTILINGUAL_MODEL_ID
    : COURSE_AUDIO_FLASH_MODEL_ID;
}

function profileAliasForTurn(listening, turn) {
  const speakerIndex = (listening?.speakers || []).findIndex(
    (speaker) => speaker.id === turn?.speakerId,
  );
  if (speakerIndex < 0) throw productionError('unknown_course_audio_speaker');
  const alias = String(
    listening?.audioProduction?.speakerProfiles?.[turn?.speakerId]
      || listening?.voicePolicy?.voiceProfileKeys?.[speakerIndex]
      || '',
  ).trim();
  const language = String(listening?.language || '').trim().toLowerCase();
  if (!new Set([`course_${language}_a`, `course_${language}_b`]).has(alias)) {
    throw productionError('unsupported_course_voice_profile_alias');
  }
  return alias;
}

function productionAsset(listening, strategy) {
  const assetId = safeIdentifier(listening?.id, 'asset_id');
  const language = String(listening?.language || '').trim().toLowerCase();
  if (!COURSE_VOICE_PROFILE_ENV[language]) throw productionError('unsupported_audio_language');
  const sourceHash = String(listening?.transcriptAlignment?.transcriptHash || '').trim();
  if (!sourceHash) throw productionError('missing_audio_source_hash');
  const sourceSha256 = courseAudioSourceSha256(listening);
  if (!sourceSha256) throw productionError('missing_audio_source_sha256');

  const chunkPlan = planCourseAudioChunks(
    listening?.audioProduction?.dialogue || listening,
    { maxChars: COURSE_AUDIO_PROVIDER_MAX_CHARS },
  );
  if (!chunkPlan.ok || !chunkPlan.chunks.length) {
    throw productionError('invalid_audio_chunk_plan');
  }

  const dialogueChunks = chunkPlan.chunks.map((chunk) => {
    const inputs = chunk.turns.map((turn) => ({
      turnId: safeIdentifier(turn?.id, 'turn_id'),
      voiceProfile: profileAliasForTurn(listening, turn),
      text: String(turn?.text || '').trim(),
    }));
    if (inputs.some((input) => !input.text)) throw productionError('empty_audio_turn');
    const inputCharacters = inputs.reduce((total, input) => total + input.text.length, 0);
    if (inputCharacters > COURSE_AUDIO_PROVIDER_MAX_CHARS) {
      throw productionError('audio_chunk_character_limit_exceeded');
    }
    const budgetCharacters = Math.max(inputCharacters, Number(chunk.chars) || 0);
    return {
      id: safeIdentifier(chunk.id, 'chunk_id'),
      inputCharacters,
      budgetCharacters,
      budgetCredits: budgetCharacters,
      inputs,
    };
  });

  const inputs = dialogueChunks.flatMap((chunk) => chunk.inputs);
  const chunks = strategy === COURSE_AUDIO_STRATEGY_BALANCED_TTS
    ? inputs.map((input, index) => {
      const modelId = turnModelId(input.text);
      const inputCharacters = input.text.length;
      return {
        id: `chunk-${String(index + 1).padStart(3, '0')}`,
        inputCharacters,
        budgetCharacters: inputCharacters,
        budgetCredits: Math.ceil(inputCharacters * modelCreditRate(modelId)),
        modelId,
        context: {
          previousText: inputs[index - 1]?.text || null,
          nextText: inputs[index + 1]?.text || null,
        },
        inputs: [input],
      };
    })
    : dialogueChunks;

  const strategyConfig = COURSE_AUDIO_STRATEGIES[strategy];

  const asset = {
    assetId,
    language,
    level: String(listening?.level || '').trim().toUpperCase(),
    sourceHash,
    sourceSha256,
    strategy,
    modelId: strategyConfig.modelId,
    modelIds: strategyConfig.modelIds,
    outputFormat: COURSE_AUDIO_OUTPUT_FORMAT,
    chunks,
  };
  return { ...asset, planHash: sha256(stableJson(asset)) };
}

/**
 * Build a deterministic, provider-neutral plan. It contains only the public
 * course voice aliases (course_en_a, course_en_b, course_es_a, course_es_b),
 * never configured provider voice identifiers.
 */
export function buildCourseAudioGenerationPlan({
  catalog = [],
  languages = ['en', 'es'],
  levels = null,
  maxAssets = null,
  listeningsOnly = false,
  strategy = COURSE_AUDIO_STRATEGY_DIALOGUE_V3,
} = {}) {
  const selectedStrategy = normalizedStrategy(strategy);
  const strategyConfig = COURSE_AUDIO_STRATEGIES[selectedStrategy];
  const languageSet = new Set(normalizedLanguages(languages));
  const levelSet = normalizedLevels(levels);
  const limit = maxAssets == null ? null : positiveInteger(maxAssets, Number.NaN);
  if (maxAssets != null && !Number.isInteger(limit)) throw productionError('invalid_max_assets');

  let assets = (Array.isArray(catalog) ? catalog : [])
    .filter((pack) => languageSet.has(String(pack?.language || '').trim().toLowerCase()))
    .filter((pack) => !levelSet || levelSet.has(String(pack?.level || '').trim().toUpperCase()))
    .flatMap((pack) => (pack?.chapters || []).flatMap((chapter) => [
      ...(chapter?.listenings || []),
      // Exercise-level stimuli (word listening, dictation, shadowing,
      // read-alongs): the same production contract as chapter dialogues.
      // The listening review/release chain (COURSE_AUDIO_EXPECTED_ASSETS) is
      // scoped to chapter listenings only, so --listenings-only skips stimuli
      // for the release-binding run.
      ...(listeningsOnly ? [] : (chapter?.stimulusAudio || [])),
    ]))
    .map((listening) => productionAsset(listening, selectedStrategy))
    .sort((left, right) => left.assetId.localeCompare(right.assetId));
  if (limit != null) assets = assets.slice(0, limit);
  const budgetCharacters = assets.reduce((total, asset) => (
    total + asset.chunks.reduce((sum, chunk) => sum + chunk.budgetCharacters, 0)
  ), 0);
  const inputCharacters = assets.reduce((total, asset) => (
    total + asset.chunks.reduce((sum, chunk) => sum + chunk.inputCharacters, 0)
  ), 0);
  const budgetCredits = assets.reduce((total, asset) => (
    total + asset.chunks.reduce((sum, chunk) => sum + chunk.budgetCredits, 0)
  ), 0);
  const estimatedUsd = assets.reduce((total, asset) => (
    total + asset.chunks.reduce((sum, chunk) => (
      sum + ((chunk.inputCharacters / 1000)
        * modelCreditRate(chunk.modelId || asset.modelId)
        * COURSE_AUDIO_PRICE_USD_PER_1K_CHARS)
    ), 0)
  ), 0);
  const plan = {
    schema: COURSE_AUDIO_GENERATION_SCHEMA,
    strategy: selectedStrategy,
    modelId: strategyConfig.modelId,
    modelIds: strategyConfig.modelIds,
    outputFormat: COURSE_AUDIO_OUTPUT_FORMAT,
    maxChunkCharacters: COURSE_AUDIO_PROVIDER_MAX_CHARS,
    assets,
    totals: {
      assets: assets.length,
      chunks: assets.reduce((total, asset) => total + asset.chunks.length, 0),
      inputCharacters,
      budgetCharacters,
      budgetCredits,
      balanceReserveFactor: strategyConfig.balanceReserveFactor,
      reservedCredits: Math.ceil(budgetCredits * strategyConfig.balanceReserveFactor),
      estimatedUsd: Number(estimatedUsd.toFixed(4)),
    },
  };
  return { ...plan, planHash: sha256(stableJson(plan)) };
}

function assertCourseAudioGenerationPlanIntegrity(plan) {
  if (plan?.schema !== COURSE_AUDIO_GENERATION_SCHEMA) {
    throw productionError('invalid_audio_generation_plan');
  }
  const { planHash, ...document } = plan;
  if (!/^[a-f0-9]{64}$/u.test(String(planHash || ''))
    || sha256(stableJson(document)) !== planHash) {
    throw productionError('invalid_audio_generation_plan_hash');
  }
  const strategy = normalizedStrategy(plan.strategy);
  const config = COURSE_AUDIO_STRATEGIES[strategy];
  if (plan.modelId !== config.modelId
    || stableJson(plan.modelIds) !== stableJson(config.modelIds)
    || plan.outputFormat !== COURSE_AUDIO_OUTPUT_FORMAT
    || !Array.isArray(plan.assets)) {
    throw productionError('invalid_audio_generation_plan_contract');
  }
  let chunks = 0;
  let inputCharacters = 0;
  let budgetCharacters = 0;
  let budgetCredits = 0;
  for (const asset of plan.assets) {
    if (asset?.strategy !== strategy
      || asset?.modelId !== config.modelId
      || asset?.outputFormat !== COURSE_AUDIO_OUTPUT_FORMAT
      || !Array.isArray(asset?.chunks)
      || !asset.chunks.length) {
      throw productionError('invalid_audio_generation_asset_contract');
    }
    const chunkIds = new Set();
    for (const chunk of asset.chunks) {
      if (chunkIds.has(chunk?.id) || !Array.isArray(chunk?.inputs) || !chunk.inputs.length) {
        throw productionError('invalid_audio_generation_chunk_contract');
      }
      chunkIds.add(chunk.id);
      const actualCharacters = chunk.inputs.reduce((total, input) => (
        total + String(input?.text || '').length
      ), 0);
      const plannedCharacters = Number(chunk.inputCharacters);
      const plannedBudgetCharacters = Number(chunk.budgetCharacters);
      const plannedCredits = Number(chunk.budgetCredits);
      if (!Number.isInteger(plannedCharacters)
        || plannedCharacters !== actualCharacters
        || !Number.isInteger(plannedBudgetCharacters)
        || plannedBudgetCharacters < plannedCharacters
        || !Number.isInteger(plannedCredits)
        || plannedCredits <= 0) {
        throw productionError('invalid_audio_generation_chunk_budget');
      }
      if (config.perTurn) {
        const input = chunk.inputs[0];
        const expectedModelId = turnModelId(input?.text);
        if (chunk.inputs.length !== 1
          || chunk.modelId !== expectedModelId
          || plannedBudgetCharacters !== plannedCharacters
          || plannedCredits !== Math.ceil(plannedCharacters * modelCreditRate(expectedModelId))) {
          throw productionError('invalid_audio_generation_tts_chunk_contract');
        }
      } else if (plannedCredits !== plannedBudgetCharacters) {
        throw productionError('invalid_audio_generation_dialogue_chunk_contract');
      }
      chunks += 1;
      inputCharacters += plannedCharacters;
      budgetCharacters += plannedBudgetCharacters;
      budgetCredits += plannedCredits;
    }
  }
  if (Number(plan?.totals?.assets) !== plan.assets.length
    || Number(plan?.totals?.chunks) !== chunks
    || Number(plan?.totals?.inputCharacters) !== inputCharacters
    || Number(plan?.totals?.budgetCharacters) !== budgetCharacters
    || Number(plan?.totals?.budgetCredits) !== budgetCredits
    || Number(plan?.totals?.reservedCredits)
      !== Math.ceil(budgetCredits * config.balanceReserveFactor)) {
    throw productionError('invalid_audio_generation_plan_totals');
  }
  return { strategy, config };
}

export function dryRunCourseAudioGeneration(plan) {
  assertCourseAudioGenerationPlanIntegrity(plan);
  return {
    schema: 'CourseAudioGenerationDryRunV1',
    mode: 'dry-run',
    strategy: plan.strategy,
    modelId: plan.modelId,
    outputFormat: plan.outputFormat,
    maxChunkCharacters: plan.maxChunkCharacters,
    ...plan.totals,
    executeAcknowledgement: COURSE_AUDIO_EXECUTION_ACKNOWLEDGEMENT,
    providerCalls: 0,
    filesWritten: 0,
  };
}

export function assertCourseAudioExecution({ execute = false, acknowledgement = '' } = {}) {
  if (execute !== true) throw productionError('course_audio_execute_flag_required');
  if (String(acknowledgement || '') !== COURSE_AUDIO_EXECUTION_ACKNOWLEDGEMENT) {
    throw productionError('course_audio_cost_acknowledgement_required');
  }
}

/**
 * Resolve provider voice IDs only at execution time. Callers must keep this
 * object in memory and must not serialize it or include it in logs.
 */
export function resolveCourseAudioVoiceProfiles({
  env = process.env,
  languages = ['en', 'es'],
} = {}) {
  const selected = normalizedLanguages(languages);
  const readiness = courseVoiceReadiness({ env, languages: selected });
  if (!readiness.ok) throw productionError('course_audio_voice_profiles_not_ready');
  const profiles = {};
  for (const language of selected) {
    const names = COURSE_VOICE_PROFILE_ENV[language];
    profiles[`course_${language}_a`] = String(env?.[names.a] || '').trim();
    profiles[`course_${language}_b`] = String(env?.[names.b] || '').trim();
  }
  return Object.freeze(profiles);
}

function secretsAreAbsent(serialized, secrets) {
  return (Array.isArray(secrets) ? secrets : [])
    .filter((secret) => String(secret || '').length >= 4)
    .every((secret) => !serialized.includes(String(secret)));
}

function privateVoiceFingerprint(voiceProfiles) {
  const values = Object.entries(voiceProfiles || {}).sort(([left], [right]) => left.localeCompare(right));
  return sha256(stableJson(values));
}

async function responseJson(response, code) {
  try {
    return await response.json();
  } catch {
    throw productionError(code, { status: response?.status });
  }
}

/**
 * Non-billable subscription lookup. It intentionally does not count a
 * possible overage extension as available balance: execution fails closed
 * unless the currently reported included balance covers the pending work.
 */
export async function preflightElevenLabsBalance({
  apiKey,
  requiredCharacters,
  requiredCredits,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!String(apiKey || '').trim()) throw productionError('elevenlabs_api_key_required');
  if (typeof fetchImpl !== 'function') throw productionError('fetch_implementation_required');
  const required = Math.max(0, Math.ceil(Number(requiredCredits ?? requiredCharacters) || 0));
  let response;
  try {
    response = await fetchImpl(SUBSCRIPTION_ENDPOINT, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'xi-api-key': apiKey,
      },
    });
  } catch {
    throw productionError('elevenlabs_balance_preflight_unreachable');
  }
  if (!response?.ok) {
    throw productionError('elevenlabs_balance_preflight_rejected', { status: response?.status });
  }
  const subscription = await responseJson(response, 'elevenlabs_balance_preflight_invalid');
  const used = numeric(subscription?.character_count ?? subscription?.credit_count);
  const limit = numeric(subscription?.character_limit ?? subscription?.credit_limit);
  if (used == null || limit == null || used < 0 || limit < 0) {
    throw productionError('elevenlabs_balance_preflight_unverifiable');
  }
  const availableCharacters = Math.max(0, Math.floor(limit - used));
  if (availableCharacters < required) {
    throw productionError('elevenlabs_balance_insufficient');
  }
  return {
    ok: true,
    requiredCharacters: required,
    availableCharacters,
    requiredCredits: required,
    availableCredits: availableCharacters,
  };
}

/**
 * Resolve Voice Library credit-rate metadata without exposing provider voice
 * identifiers. A missing or malformed voice entry is a hard stop because a
 * hidden custom rate can make an otherwise affordable batch exceed balance.
 */
export async function preflightElevenLabsVoiceRates({
  apiKey,
  voiceProfiles,
  plan,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!String(apiKey || '').trim()) throw productionError('elevenlabs_api_key_required');
  if (typeof fetchImpl !== 'function') throw productionError('fetch_implementation_required');
  const selected = Object.entries(voiceProfiles || {});
  if (!selected.length) throw productionError('course_audio_voice_profiles_not_ready');
  let response;
  try {
    response = await fetchImpl(VOICES_ENDPOINT, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'xi-api-key': apiKey,
      },
    });
  } catch {
    throw productionError('elevenlabs_voice_rate_preflight_unreachable');
  }
  if (!response?.ok) {
    throw productionError('elevenlabs_voice_rate_preflight_rejected', { status: response?.status });
  }
  const payload = await responseJson(response, 'elevenlabs_voice_rate_preflight_invalid');
  const voices = Array.isArray(payload?.voices) ? payload.voices : [];
  const byId = new Map(voices.map((voice) => [String(voice?.voice_id || ''), voice]));
  const requiredModels = new Map();
  for (const asset of plan?.assets || []) {
    for (const chunk of asset?.chunks || []) {
      for (const input of chunk?.inputs || []) {
        if (!requiredModels.has(input.voiceProfile)) requiredModels.set(input.voiceProfile, new Set());
        requiredModels.get(input.voiceProfile).add(chunk.modelId || asset.modelId);
      }
    }
  }
  for (const [alias, voiceId] of selected) {
    const voice = byId.get(String(voiceId || ''));
    if (!voice) throw productionError('elevenlabs_voice_rate_unverifiable');
    const sharedRate = voice?.sharing?.rate;
    if (sharedRate != null && numeric(sharedRate) !== 1) {
      throw productionError('elevenlabs_custom_voice_rate_requires_manual_budget');
    }
    const compatibleModels = new Set(
      Array.isArray(voice?.high_quality_base_model_ids)
        ? voice.high_quality_base_model_ids.map((modelId) => String(modelId))
        : [],
    );
    for (const modelId of requiredModels.get(alias) || []) {
      if (!compatibleModels.has(modelId)) {
        throw productionError('elevenlabs_voice_model_quality_not_verified');
      }
    }
  }
  return { ok: true };
}

function checkpointTemplate() {
  const now = new Date().toISOString();
  return {
    schema: COURSE_AUDIO_CHECKPOINT_SCHEMA,
    createdAt: now,
    updatedAt: now,
    assets: {},
  };
}

export async function readCourseAudioCheckpoint(path) {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8'));
    if (parsed?.schema !== COURSE_AUDIO_CHECKPOINT_SCHEMA || !parsed?.assets) {
      throw productionError('invalid_course_audio_checkpoint');
    }
    return parsed;
  } catch (error) {
    if (error?.code === 'ENOENT') return checkpointTemplate();
    if (error instanceof CourseAudioProductionError) throw error;
    throw productionError('invalid_course_audio_checkpoint');
  }
}

export async function atomicWriteFile(path, contents) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`,
  );
  await writeFile(temporary, contents);
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      await rename(temporary, path);
      return;
    } catch (error) {
      const transient = ['EACCES', 'EBUSY', 'EPERM'].includes(String(error?.code || ''));
      if (!transient || attempt === 6) {
        await rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
      await wait(25 * (2 ** (attempt - 1)));
    }
  }
}

async function removeFileWithRetry(path) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      await rm(path, { force: true });
      return;
    } catch (error) {
      const transient = ['EACCES', 'EBUSY', 'EPERM'].includes(String(error?.code || ''));
      if (!transient || attempt === 6) throw error;
      await wait(25 * (2 ** (attempt - 1)));
    }
  }
}

async function fileExists(path) {
  try {
    await access(path, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveInside(root, child) {
  const base = resolve(root);
  const target = resolve(base, child);
  const relation = relative(base, target);
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw productionError('course_audio_output_path_invalid');
  }
  return target;
}

function relativeInside(root, path) {
  const relation = relative(resolve(root), resolve(path));
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw productionError('course_audio_output_path_invalid');
  }
  return relation.replace(/\\/gu, '/');
}

function seedForChunk(asset, chunk) {
  return Number.parseInt(sha256(`${asset.planHash}\0${chunk.id}`).slice(0, 8), 16);
}

async function wait(milliseconds) {
  await new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

function nonNegativeNumber(value, code) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw productionError(code);
  return number;
}

function sanitizeTimedCharacters(value, code) {
  const characters = Array.isArray(value?.characters)
    ? value.characters.map((character) => String(character ?? ''))
    : [];
  const starts = Array.isArray(value?.character_start_times_seconds)
    ? value.character_start_times_seconds.map((time) => nonNegativeNumber(time, code))
    : [];
  const ends = Array.isArray(value?.character_end_times_seconds)
    ? value.character_end_times_seconds.map((time) => nonNegativeNumber(time, code))
    : [];
  if (!characters.length || characters.length !== starts.length || starts.length !== ends.length) {
    throw productionError(code);
  }
  if (starts.some((start, index) => ends[index] < start)) throw productionError(code);
  return {
    characters,
    characterStartTimesSeconds: starts,
    characterEndTimesSeconds: ends,
  };
}

function sanitizeProviderAlignment(payload, chunk) {
  const alignment = sanitizeTimedCharacters(
    payload?.alignment,
    'elevenlabs_dialogue_invalid_alignment',
  );
  const normalizedAlignment = payload?.normalized_alignment
    ? sanitizeTimedCharacters(
      payload.normalized_alignment,
      'elevenlabs_dialogue_invalid_normalized_alignment',
    )
    : null;
  const providerSegments = Array.isArray(payload?.voice_segments) ? payload.voice_segments : [];
  if (!providerSegments.length) throw productionError('elevenlabs_dialogue_voice_segments_missing');
  const voiceSegments = providerSegments.map((segment) => {
    const dialogueInputIndex = Number(segment?.dialogue_input_index);
    if (!Number.isInteger(dialogueInputIndex)
      || dialogueInputIndex < 0
      || dialogueInputIndex >= chunk.inputs.length) {
      throw productionError('elevenlabs_dialogue_input_index_invalid');
    }
    const input = chunk.inputs[dialogueInputIndex];
    const startTimeSeconds = nonNegativeNumber(
      segment?.start_time_seconds,
      'elevenlabs_dialogue_segment_timing_invalid',
    );
    const endTimeSeconds = nonNegativeNumber(
      segment?.end_time_seconds,
      'elevenlabs_dialogue_segment_timing_invalid',
    );
    if (endTimeSeconds < startTimeSeconds) {
      throw productionError('elevenlabs_dialogue_segment_timing_invalid');
    }
    const characterStartIndex = Math.max(0, Math.floor(Number(segment?.character_start_index) || 0));
    const characterEndIndex = Math.max(
      characterStartIndex,
      Math.floor(Number(segment?.character_end_index) || characterStartIndex),
    );
    return {
      dialogueInputIndex,
      turnId: input.turnId,
      voiceProfile: input.voiceProfile,
      startTimeSeconds,
      endTimeSeconds,
      characterStartIndex,
      characterEndIndex,
    };
  });
  const durationSeconds = Math.max(
    0,
    ...alignment.characterEndTimesSeconds,
    ...(normalizedAlignment?.characterEndTimesSeconds || []),
    ...voiceSegments.map((segment) => segment.endTimeSeconds),
  );
  if (!(durationSeconds > 0)) throw productionError('elevenlabs_dialogue_duration_invalid');
  return {
    schema: 'CourseAudioChunkAlignmentV1',
    durationSeconds,
    voiceSegments,
    alignment,
    normalizedAlignment,
  };
}

function sanitizeProviderTtsAlignment(payload, chunk) {
  if (!Array.isArray(chunk?.inputs) || chunk.inputs.length !== 1) {
    throw productionError('elevenlabs_tts_single_input_required');
  }
  const input = chunk.inputs[0];
  const alignment = sanitizeTimedCharacters(
    payload?.alignment,
    'elevenlabs_tts_invalid_alignment',
  );
  if (alignment.characters.join('') !== input.text) {
    throw productionError('elevenlabs_tts_alignment_text_mismatch');
  }
  const normalizedAlignment = payload?.normalized_alignment
    ? sanitizeTimedCharacters(
      payload.normalized_alignment,
      'elevenlabs_tts_invalid_normalized_alignment',
    )
    : null;
  const startTimeSeconds = alignment.characterStartTimesSeconds[0];
  const endTimeSeconds = alignment.characterEndTimesSeconds.at(-1);
  if (!(endTimeSeconds > startTimeSeconds)) {
    throw productionError('elevenlabs_tts_duration_invalid');
  }
  return {
    schema: 'CourseAudioChunkAlignmentV1',
    durationSeconds: endTimeSeconds,
    voiceSegments: [{
      dialogueInputIndex: 0,
      turnId: input.turnId,
      voiceProfile: input.voiceProfile,
      startTimeSeconds,
      endTimeSeconds,
      characterStartIndex: 0,
      characterEndIndex: alignment.characters.length,
    }],
    alignment,
    normalizedAlignment,
  };
}

function decodedProviderAudio(payload, code) {
  const encodedAudio = String(payload?.audio_base64 || '').trim();
  if (!encodedAudio
    || encodedAudio.length % 4 === 1
    || !/^[a-z0-9+/]+={0,2}$/iu.test(encodedAudio)) {
    throw productionError(code);
  }
  let audio;
  try {
    audio = Buffer.from(encodedAudio, 'base64');
  } catch {
    throw productionError(code);
  }
  if (!audio.length) throw productionError(code);
  return audio;
}

export async function generateElevenLabsDialogueChunk({
  asset,
  chunk,
  voiceProfiles,
  apiKey,
  fetchImpl = globalThis.fetch,
  sleepImpl = wait,
  randomImpl = Math.random,
  maxAttempts = 4,
  retryBaseMs = 500,
} = {}) {
  const attempts = Math.max(1, Math.min(6, positiveInteger(maxAttempts, 4)));
  const body = {
    inputs: chunk.inputs.map((input) => {
      const voiceId = String(voiceProfiles?.[input.voiceProfile] || '').trim();
      if (!voiceId) throw productionError('course_audio_voice_profile_missing_at_execution');
      return { text: input.text, voice_id: voiceId };
    }),
    model_id: COURSE_AUDIO_MODEL_ID,
    language_code: asset.language,
    seed: seedForChunk(asset, chunk),
    apply_text_normalization: 'auto',
  };
  const url = `${DIALOGUE_ENDPOINT}?output_format=${encodeURIComponent(COURSE_AUDIO_OUTPUT_FORMAT)}`;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'xi-api-key': apiKey,
        },
        body: JSON.stringify(body),
      });
    } catch {
      // A transport failure can occur after a provider accepted and billed a
      // request. Do not retry automatically because that could double charge.
      throw productionError('elevenlabs_dialogue_transport_unknown');
    }

    if (response?.ok) {
      const payload = await responseJson(response, 'elevenlabs_dialogue_invalid_timestamps');
      const audio = decodedProviderAudio(payload, 'elevenlabs_dialogue_invalid_audio');
      const alignment = sanitizeProviderAlignment(payload, chunk);
      return { audio, alignment };
    }

    const status = Number(response?.status) || 0;
    const retryable = status === 429 || status >= 500;
    if (!retryable || attempt === attempts) {
      throw productionError('elevenlabs_dialogue_request_failed', { status, retryable });
    }
    const jitter = Math.max(0, Math.min(1, Number(randomImpl()) || 0));
    const delay = Math.round(retryBaseMs * (2 ** (attempt - 1)) * (0.5 + jitter));
    await sleepImpl(delay);
  }
  throw productionError('elevenlabs_dialogue_request_failed');
}

export async function generateElevenLabsTtsChunk({
  asset,
  chunk,
  voiceProfiles,
  apiKey,
  fetchImpl = globalThis.fetch,
  sleepImpl = wait,
  randomImpl = Math.random,
  maxAttempts = 4,
  retryBaseMs = 500,
  onRequestState = null,
} = {}) {
  if (!Array.isArray(chunk?.inputs) || chunk.inputs.length !== 1) {
    throw productionError('elevenlabs_tts_single_input_required');
  }
  const input = chunk.inputs[0];
  const voiceId = String(voiceProfiles?.[input.voiceProfile] || '').trim();
  if (!voiceId) throw productionError('course_audio_voice_profile_missing_at_execution');
  const modelId = String(chunk.modelId || asset?.modelId || '').trim();
  modelCreditRate(modelId);
  const body = {
    text: input.text,
    model_id: modelId,
    language_code: asset.language,
    seed: seedForChunk(asset, chunk),
    apply_text_normalization: 'auto',
    ...(chunk?.context?.previousText ? { previous_text: chunk.context.previousText } : {}),
    ...(chunk?.context?.nextText ? { next_text: chunk.context.nextText } : {}),
  };
  const url = `${TTS_ENDPOINT}/${encodeURIComponent(voiceId)}/with-timestamps`
    + `?output_format=${encodeURIComponent(COURSE_AUDIO_OUTPUT_FORMAT)}`;
  const attempts = Math.max(1, Math.min(6, positiveInteger(maxAttempts, 4)));

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (typeof onRequestState === 'function') {
      await onRequestState({ status: 'request_in_flight', attempt });
    }
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'xi-api-key': apiKey,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw productionError('elevenlabs_tts_transport_unknown');
    }

    if (response?.ok) {
      const costHeader = response.headers?.get?.('character-cost');
      const creditCost = costHeader == null || costHeader === '' ? null : numeric(costHeader);
      if (typeof onRequestState === 'function') {
        await onRequestState({ status: 'billed_response_received', attempt, creditCost });
      }
      const payload = await responseJson(response, 'elevenlabs_tts_invalid_timestamps');
      const audio = decodedProviderAudio(payload, 'elevenlabs_tts_invalid_audio');
      const alignment = sanitizeProviderTtsAlignment(payload, chunk);
      if (creditCost != null && creditCost < 0) {
        throw productionError('elevenlabs_tts_character_cost_invalid');
      }
      return { audio, alignment, creditCost };
    }

    const status = Number(response?.status) || 0;
    const retryable = status === 429;
    if ((status > 0 && status < 500) && typeof onRequestState === 'function') {
      await onRequestState({ status: 'request_rejected_unbilled', attempt, httpStatus: status });
    }
    if (!retryable || attempt === attempts) {
      throw productionError('elevenlabs_tts_request_failed', { status, retryable });
    }
    const jitter = Math.max(0, Math.min(1, Number(randomImpl()) || 0));
    const delay = Math.round(retryBaseMs * (2 ** (attempt - 1)) * (0.5 + jitter));
    await sleepImpl(delay);
  }
  throw productionError('elevenlabs_tts_request_failed');
}

function quoteConcatPath(path) {
  return String(path).replace(/\\/gu, '/').replace(/'/gu, "'\\''");
}

/**
 * Dependency-injectable assembly boundary. The production implementation
 * shells out without a command interpreter and preflights both executables.
 */
export function createFfmpegCourseAudioAssembler({
  execFileImpl = execFileAsync,
  ffmpegCommand = 'ffmpeg',
  ffprobeCommand = 'ffprobe',
} = {}) {
  if (typeof execFileImpl !== 'function') throw productionError('exec_file_implementation_required');
  const run = async (command, args) => {
    try {
      return await execFileImpl(command, args, {
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
    } catch {
      throw productionError('course_audio_media_tool_failed');
    }
  };
  const probeDuration = async (audioPath) => {
    const probe = await run(ffprobeCommand, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'json',
      audioPath,
    ]);
    let durationSeconds;
    try {
      durationSeconds = Number(JSON.parse(String(probe?.stdout || '{}'))?.format?.duration);
    } catch {
      durationSeconds = Number.NaN;
    }
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw productionError('course_audio_duration_probe_failed');
    }
    return durationSeconds;
  };
  return Object.freeze({
    async preflight() {
      await run(ffmpegCommand, ['-version']);
      await run(ffprobeCommand, ['-version']);
      return { ok: true };
    },
    async inspectDuration({ audioPath }) {
      return { durationMs: Math.round((await probeDuration(resolve(audioPath))) * 1000) };
    },
    async assemble({ chunkPaths, workingDirectory, assetId, canonicalize = false }) {
      if (!Array.isArray(chunkPaths) || !chunkPaths.length) {
        throw productionError('course_audio_chunks_required');
      }
      const work = resolve(workingDirectory);
      await mkdir(work, { recursive: true });
      const token = `${safeIdentifier(assetId, 'asset_id')}.${process.pid}.${randomUUID()}`;
      const concatPath = join(work, `${token}.concat.txt`);
      const outputPath = join(work, `${token}.mp3`);
      const concat = `${chunkPaths.map((path) => `file '${quoteConcatPath(resolve(path))}'`).join('\n')}\n`;
      await writeFile(concatPath, concat, 'utf8');
      try {
        const codecArgs = canonicalize
          ? ['-ar', '44100', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '128k']
          : ['-c', 'copy'];
        await run(ffmpegCommand, [
          '-hide_banner',
          '-loglevel', 'error',
          '-y',
          '-f', 'concat',
          '-safe', '0',
          '-i', concatPath,
          ...codecArgs,
          outputPath,
        ]);
        const durationSeconds = await probeDuration(outputPath);
        const audio = await readFile(outputPath);
        if (!audio.length) throw productionError('course_audio_assembly_empty');
        return { audio, durationMs: Math.round(durationSeconds * 1000) };
      } finally {
        await Promise.all([
          rm(concatPath, { force: true }),
          rm(outputPath, { force: true }),
        ]).catch(() => {});
      }
    },
  });
}

async function mapWithConcurrency(items, concurrency, worker) {
  const queue = [...items];
  const count = Math.min(concurrency, Math.max(1, queue.length));
  let stopped = false;
  await Promise.all(Array.from({ length: count }, async () => {
    while (!stopped && queue.length) {
      const item = queue.shift();
      if (item) {
        try {
          await worker(item);
        } catch (error) {
          stopped = true;
          throw error;
        }
      }
    }
  }));
}

async function verifiedAudioFile(root, relativePath, expectedSha256 = '') {
  if (!relativePath) return null;
  let path;
  try {
    path = resolveInside(root, relativePath);
  } catch {
    return null;
  }
  if (!(await fileExists(path))) return null;
  const audio = await readFile(path);
  if (!audio.length) return null;
  const digest = sha256(audio);
  if (expectedSha256 && digest !== expectedSha256) return null;
  return { path, audio, sha256: digest };
}

async function verifiedAlignmentFile(
  root,
  relativePath,
  expectedSha256 = '',
  { assetId = '', chunkId = '' } = {},
) {
  if (!relativePath) return null;
  let path;
  try {
    path = resolveInside(root, relativePath);
  } catch {
    return null;
  }
  if (!(await fileExists(path))) return null;
  const bytes = await readFile(path);
  const digest = sha256(bytes);
  if (expectedSha256 && digest !== expectedSha256) return null;
  let alignment;
  try {
    alignment = JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  if (alignment?.schema !== 'CourseAudioChunkAlignmentV1'
    || alignment?.assetId !== assetId
    || alignment?.chunkId !== chunkId
    || !(Number(alignment?.durationSeconds) > 0)
    || JSON.stringify(alignment).includes('voice_id')) {
    return null;
  }
  return { path, alignment, sha256: digest };
}

async function readBillingReceipt(path, { assetId, chunkId } = {}) {
  if (!(await fileExists(path))) return null;
  let receipt;
  try {
    receipt = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw productionError('course_audio_billing_receipt_invalid');
  }
  if (receipt?.schema !== 'CourseAudioBilledResponseV1'
    || receipt?.assetId !== assetId
    || receipt?.chunkId !== chunkId) {
    throw productionError('course_audio_billing_receipt_invalid');
  }
  return receipt;
}

function outputPaths(outputRoot, asset, chunk, runtimeKey) {
  const assetId = safeIdentifier(asset.assetId, 'asset_id');
  const chunkId = safeIdentifier(chunk.id, 'chunk_id');
  const relativePath = `chunks/${assetId}/${chunkId}.${runtimeKey.slice(0, 24)}.mp3`;
  const alignmentRelativePath = `chunks/${assetId}/${chunkId}.${runtimeKey.slice(0, 24)}.alignment.json`;
  const receiptRelativePath = `chunks/${assetId}/${chunkId}.${runtimeKey.slice(0, 24)}.billed.json`;
  return {
    relativePath,
    path: resolveInside(outputRoot, relativePath),
    alignmentRelativePath,
    alignmentPath: resolveInside(outputRoot, alignmentRelativePath),
    receiptRelativePath,
    receiptPath: resolveInside(outputRoot, receiptRelativePath),
  };
}

function chunkCreditBudget(chunk) {
  const base = Math.max(0, Number(chunk?.budgetCredits ?? chunk?.budgetCharacters) || 0);
  return Math.ceil(base);
}

function pendingMetric(plan, checkpoint, voiceFingerprint, outputRoot, valueForChunk) {
  return Promise.all(plan.assets.flatMap((asset) => asset.chunks.map(async (chunk) => {
    const entry = checkpoint.assets?.[asset.assetId];
    const chunkEntry = entry?.planHash === asset.planHash
      && entry?.voiceFingerprint === voiceFingerprint
      ? entry?.chunks?.[chunk.id]
      : null;
    const runtimeKey = sha256(`${asset.planHash}\0${voiceFingerprint}`);
    const stable = outputPaths(outputRoot, asset, chunk, runtimeKey);
    const receiptExists = await fileExists(stable.receiptPath);
    const saved = await verifiedAudioFile(
      outputRoot,
      chunkEntry?.file || stable.relativePath,
      chunkEntry?.sha256 || '',
    );
    const savedAlignment = await verifiedAlignmentFile(
      outputRoot,
      chunkEntry?.alignmentFile || stable.alignmentRelativePath,
      chunkEntry?.alignmentSha256 || '',
      { assetId: asset.assetId, chunkId: chunk.id },
    );
    if (receiptExists && !(saved && savedAlignment)) {
      throw productionError('course_audio_billed_chunk_requires_manual_resolution');
    }
    return saved && savedAlignment ? 0 : valueForChunk(chunk);
  }))).then((values) => values.reduce((total, value) => total + value, 0));
}

function pendingBudget(plan, checkpoint, voiceFingerprint, outputRoot) {
  return pendingMetric(
    plan,
    checkpoint,
    voiceFingerprint,
    outputRoot,
    (chunk) => chunkCreditBudget(chunk),
  );
}

function pendingInputCharacters(plan, checkpoint, voiceFingerprint, outputRoot) {
  return pendingMetric(
    plan,
    checkpoint,
    voiceFingerprint,
    outputRoot,
    (chunk) => Math.max(0, Number(chunk?.inputCharacters) || 0),
  );
}

function appendTimedCharacters(target, source, offsetSeconds) {
  if (!source) return;
  target.characters.push(...source.characters.map((character) => String(character)));
  target.characterStartTimesSeconds.push(
    ...source.characterStartTimesSeconds.map((time) => Number(time) + offsetSeconds),
  );
  target.characterEndTimesSeconds.push(
    ...source.characterEndTimesSeconds.map((time) => Number(time) + offsetSeconds),
  );
}

function mergeCourseAudioAlignments({
  asset,
  chunks,
  audioSha256,
  durationMs,
}) {
  const alignment = {
    characters: [],
    characterStartTimesSeconds: [],
    characterEndTimesSeconds: [],
  };
  const normalizedAlignment = {
    characters: [],
    characterStartTimesSeconds: [],
    characterEndTimesSeconds: [],
  };
  const voiceSegments = [];
  const chunkSummary = [];
  let offsetSeconds = 0;
  let characterOffset = 0;
  let hasNormalizedAlignment = true;

  for (const { chunk, document, audioEntry } of chunks) {
    const chunkDurationSeconds = Number(document?.durationSeconds);
    if (!(chunkDurationSeconds > 0)) throw productionError('course_audio_chunk_duration_invalid');
    appendTimedCharacters(alignment, document.alignment, offsetSeconds);
    if (document.normalizedAlignment) {
      appendTimedCharacters(normalizedAlignment, document.normalizedAlignment, offsetSeconds);
    } else {
      hasNormalizedAlignment = false;
    }
    for (const segment of document.voiceSegments || []) {
      voiceSegments.push({
        chunkId: chunk.id,
        dialogueInputIndex: segment.dialogueInputIndex,
        turnId: segment.turnId,
        voiceProfile: segment.voiceProfile,
        startTimeSeconds: Number(segment.startTimeSeconds) + offsetSeconds,
        endTimeSeconds: Number(segment.endTimeSeconds) + offsetSeconds,
        characterStartIndex: Number(segment.characterStartIndex) + characterOffset,
        characterEndIndex: Number(segment.characterEndIndex) + characterOffset,
      });
    }
    chunkSummary.push({
      chunkId: chunk.id,
      offsetSeconds,
      durationSeconds: chunkDurationSeconds,
      audioSha256: audioEntry.sha256,
      alignmentSha256: audioEntry.alignmentSha256,
    });
    characterOffset += document.alignment.characters.length;
    offsetSeconds += chunkDurationSeconds;
  }

  return {
    schema: 'CourseAudioAlignmentV1',
    assetId: asset.assetId,
    language: asset.language,
    sourceHash: asset.sourceHash,
    sourceSha256: asset.sourceSha256,
    planHash: asset.planHash,
    audioSha256,
    durationMs,
    alignedDurationMs: Math.round(offsetSeconds * 1000),
    chunks: chunkSummary,
    voiceSegments,
    alignment,
    normalizedAlignment: hasNormalizedAlignment ? normalizedAlignment : null,
  };
}

/**
 * Execute a resumable generation run. All network and media boundaries are
 * injectable. No provider voice ID or API secret is returned, logged, or
 * written to the checkpoint/output metadata.
 */
export async function executeCourseAudioGeneration({
  plan,
  execute,
  acknowledgement,
  apiKey,
  voiceProfiles,
  outputRoot,
  checkpointPath = null,
  concurrency = 1,
  fetchImpl = globalThis.fetch,
  assembler = createFfmpegCourseAudioAssembler(),
  sleepImpl = wait,
  randomImpl = Math.random,
  maxAttempts = 4,
} = {}) {
  assertCourseAudioExecution({ execute, acknowledgement });
  const { strategy, config: strategyConfig } = assertCourseAudioGenerationPlanIntegrity(plan);
  if (!String(apiKey || '').trim()) throw productionError('elevenlabs_api_key_required');
  if (!outputRoot) throw productionError('course_audio_output_root_required');
  if (!assembler || typeof assembler.preflight !== 'function'
    || typeof assembler.assemble !== 'function') {
    throw productionError('course_audio_assembler_required');
  }
  if (strategyConfig.perTurn && typeof assembler.inspectDuration !== 'function') {
    throw productionError('course_audio_chunk_duration_inspector_required');
  }
  const workerConcurrency = positiveInteger(concurrency, Number.NaN);
  if (!Number.isInteger(workerConcurrency)
    || workerConcurrency < 1
    || workerConcurrency > COURSE_AUDIO_MAX_CONCURRENCY) {
    throw productionError('course_audio_concurrency_out_of_range');
  }

  const root = resolve(outputRoot);
  const checkpointFile = checkpointPath
    ? resolve(checkpointPath)
    : join(root, 'checkpoint.json');
  const generationPlanPath = join(root, 'generation-plan.json');
  await assembler.preflight();
  const checkpoint = await readCourseAudioCheckpoint(checkpointFile);
  const voiceFingerprint = privateVoiceFingerprint(voiceProfiles);
  const secretValues = [apiKey, ...Object.values(voiceProfiles || {})];
  const serializedPlan = `${JSON.stringify(plan, null, 2)}\n`;
  if (!secretsAreAbsent(serializedPlan, secretValues)
    || serializedPlan.includes('voice_id')) {
    throw productionError('course_audio_generation_plan_secret_detected');
  }
  await atomicWriteFile(generationPlanPath, serializedPlan);

  const [pendingBaseCredits, requiredCharacters] = await Promise.all([
    pendingBudget(plan, checkpoint, voiceFingerprint, root),
    pendingInputCharacters(plan, checkpoint, voiceFingerprint, root),
  ]);
  if (pendingBaseCredits > 0 && strategyConfig.perTurn) {
    await preflightElevenLabsVoiceRates({ apiKey, voiceProfiles, plan, fetchImpl });
  }
  const requiredCredits = pendingBaseCredits;
  const reservedCredits = Math.ceil(requiredCredits * strategyConfig.balanceReserveFactor);
  const balance = reservedCredits > 0
    ? await preflightElevenLabsBalance({ apiKey, requiredCredits: reservedCredits, fetchImpl })
    : {
      ok: true,
      requiredCharacters: 0,
      availableCharacters: null,
      requiredCredits: 0,
      availableCredits: null,
    };

  let persistQueue = Promise.resolve();
  const persist = () => {
    checkpoint.updatedAt = new Date().toISOString();
    const serialized = `${JSON.stringify(checkpoint, null, 2)}\n`;
    if (!secretsAreAbsent(serialized, secretValues)) {
      throw productionError('course_audio_checkpoint_secret_detected');
    }
    persistQueue = persistQueue.then(() => atomicWriteFile(checkpointFile, serialized));
    return persistQueue;
  };

  const generatedChunks = [];
  const resumedChunks = [];
  for (const asset of plan.assets) {
    const current = checkpoint.assets?.[asset.assetId];
    if (current?.planHash !== asset.planHash || current?.voiceFingerprint !== voiceFingerprint) {
      checkpoint.assets[asset.assetId] = {
        status: 'pending',
        planHash: asset.planHash,
        voiceFingerprint,
        sourceHash: asset.sourceHash,
        sourceSha256: asset.sourceSha256,
        language: asset.language,
        chunks: {},
      };
    }
  }

  const work = [];
  for (const asset of plan.assets) {
    const assetEntry = checkpoint.assets[asset.assetId];
    const runtimeKey = sha256(`${asset.planHash}\0${voiceFingerprint}`);
    for (const chunk of asset.chunks) {
      const stable = outputPaths(root, asset, chunk, runtimeKey);
      const existingEntry = assetEntry.chunks?.[chunk.id];
      const saved = await verifiedAudioFile(
        root,
        existingEntry?.file || stable.relativePath,
        existingEntry?.sha256 || '',
      );
      let savedAlignment = await verifiedAlignmentFile(
        root,
        existingEntry?.alignmentFile || stable.alignmentRelativePath,
        existingEntry?.alignmentSha256 || '',
        { assetId: asset.assetId, chunkId: chunk.id },
      );
      if (saved && savedAlignment && savedAlignment.alignment.audioSha256 === saved.sha256) {
        const receipt = strategyConfig.perTurn
          ? await readBillingReceipt(stable.receiptPath, {
            assetId: asset.assetId,
            chunkId: chunk.id,
          })
          : null;
        const receiptCost = receipt?.creditCost == null ? null : numeric(receipt.creditCost);
        if (receipt) {
          if (receiptCost == null || receiptCost > chunkCreditBudget(chunk)) {
            throw productionError('course_audio_billed_chunk_requires_manual_resolution');
          }
          const inspected = await assembler.inspectDuration({ audioPath: saved.path });
          const measuredDurationSeconds = Number(inspected?.durationMs) / 1000;
          if (!(measuredDurationSeconds > 0)) {
            throw productionError('course_audio_chunk_duration_invalid');
          }
          const repairedAlignment = {
            ...savedAlignment.alignment,
            durationSeconds: Math.max(
              Number(savedAlignment.alignment.durationSeconds),
              measuredDurationSeconds,
            ),
          };
          const repairedSerialized = `${JSON.stringify(repairedAlignment, null, 2)}\n`;
          if (!secretsAreAbsent(repairedSerialized, secretValues)
            || repairedSerialized.includes('voice_id')) {
            throw productionError('course_audio_alignment_secret_detected');
          }
          await atomicWriteFile(savedAlignment.path, repairedSerialized);
          savedAlignment = {
            path: savedAlignment.path,
            alignment: repairedAlignment,
            sha256: sha256(repairedSerialized),
          };
          await removeFileWithRetry(stable.receiptPath);
        }
        assetEntry.chunks[chunk.id] = {
          status: 'generated',
          file: relativeInside(root, saved.path),
          sha256: saved.sha256,
          bytes: saved.audio.length,
          alignmentFile: relativeInside(root, savedAlignment.path),
          alignmentSha256: savedAlignment.sha256,
          durationMs: Math.round(Number(savedAlignment.alignment.durationSeconds) * 1000),
          inputCharacters: chunk.inputCharacters,
          creditCost: receiptCost ?? (existingEntry?.creditCost == null
            ? null
            : numeric(existingEntry.creditCost)),
        };
        resumedChunks.push(`${asset.assetId}:${chunk.id}`);
      } else {
        work.push({ asset, chunk, assetEntry, stable });
      }
    }
  }
  if (resumedChunks.length) await persist();

  const generateWorkItem = async ({ asset, chunk, assetEntry, stable }) => {
    const generate = strategyConfig.perTurn
      ? generateElevenLabsTtsChunk
      : generateElevenLabsDialogueChunk;
    const onRequestState = strategyConfig.perTurn
      ? async ({ status, attempt, httpStatus = null, creditCost = null }) => {
        if (status === 'request_rejected_unbilled') {
          await removeFileWithRetry(stable.receiptPath);
          delete assetEntry.chunks[chunk.id];
          await persist();
          return;
        }
        const receipt = {
          schema: 'CourseAudioBilledResponseV1',
          status,
          assetId: asset.assetId,
          chunkId: chunk.id,
          planHash: asset.planHash,
          creditCost: creditCost ?? null,
          attempt,
          httpStatus,
          updatedAt: new Date().toISOString(),
        };
        const receiptSerialized = `${JSON.stringify(receipt, null, 2)}\n`;
        if (!secretsAreAbsent(receiptSerialized, secretValues)
          || receiptSerialized.includes('voice_id')) {
          throw productionError('course_audio_billing_receipt_secret_detected');
        }
        await atomicWriteFile(stable.receiptPath, receiptSerialized);
        assetEntry.status = 'in_progress';
        assetEntry.chunks[chunk.id] = {
          status,
          receiptFile: stable.receiptRelativePath,
          inputCharacters: chunk.inputCharacters,
          creditCost: creditCost ?? null,
        };
        await persist();
      }
      : null;
    const generated = await generate({
      asset,
      chunk,
      voiceProfiles,
      apiKey,
      fetchImpl,
      sleepImpl,
      randomImpl,
      maxAttempts,
      ...(onRequestState ? { onRequestState } : {}),
    });
    const audio = generated.audio;
    const audioSha256 = sha256(audio);
    const alignmentDocument = () => ({
      ...generated.alignment,
      assetId: asset.assetId,
      chunkId: chunk.id,
      sourceHash: asset.sourceHash,
      sourceSha256: asset.sourceSha256,
      planHash: asset.planHash,
      audioSha256,
    });
    const serializedAlignment = () => {
      const serialized = `${JSON.stringify(alignmentDocument(), null, 2)}\n`;
      if (!secretsAreAbsent(serialized, secretValues) || serialized.includes('voice_id')) {
        throw productionError('course_audio_alignment_secret_detected');
      }
      return serialized;
    };

    await atomicWriteFile(stable.path, audio);
    let alignmentSerialized = serializedAlignment();
    await atomicWriteFile(stable.alignmentPath, alignmentSerialized);
    assetEntry.status = 'in_progress';
    assetEntry.chunks[chunk.id] = {
      status: strategyConfig.perTurn ? 'generated_uninspected' : 'generated',
      file: stable.relativePath,
      sha256: audioSha256,
      bytes: audio.length,
      alignmentFile: stable.alignmentRelativePath,
      alignmentSha256: sha256(alignmentSerialized),
      durationMs: Math.round(generated.alignment.durationSeconds * 1000),
      inputCharacters: chunk.inputCharacters,
      creditCost: generated.creditCost ?? null,
    };
    generatedChunks.push(`${asset.assetId}:${chunk.id}`);
    await persist();

    if (strategyConfig.perTurn) {
      const expectedCreditCost = chunkCreditBudget(chunk);
      if (generated.creditCost == null || !Number.isFinite(Number(generated.creditCost))) {
        throw productionError('elevenlabs_character_cost_header_required');
      }
      if (generated.creditCost > expectedCreditCost) {
        throw productionError('elevenlabs_character_cost_exceeded_preflight');
      }
      const inspected = await assembler.inspectDuration({ audioPath: stable.path });
      const measuredDurationSeconds = Number(inspected?.durationMs) / 1000;
      if (!(measuredDurationSeconds > 0)) {
        throw productionError('course_audio_chunk_duration_invalid');
      }
      generated.alignment.durationSeconds = Math.max(
        generated.alignment.durationSeconds,
        measuredDurationSeconds,
      );
      alignmentSerialized = serializedAlignment();
      await atomicWriteFile(stable.alignmentPath, alignmentSerialized);
      assetEntry.chunks[chunk.id] = {
        ...assetEntry.chunks[chunk.id],
        status: 'generated',
        alignmentSha256: sha256(alignmentSerialized),
        durationMs: Math.round(generated.alignment.durationSeconds * 1000),
      };
      await removeFileWithRetry(stable.receiptPath);
      await persist();
    }
  };
  if (strategyConfig.perTurn && work.length) {
    const canaryByCombination = new Map();
    for (const item of work) {
      const input = item.chunk.inputs[0];
      const key = `${input.voiceProfile}:${item.chunk.modelId}`;
      const current = canaryByCombination.get(key);
      if (!current || item.chunk.inputCharacters > current.chunk.inputCharacters) {
        canaryByCombination.set(key, item);
      }
    }
    const canaryWork = [...canaryByCombination.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, item]) => item);
    const canarySet = new Set(canaryWork);
    const remainingWork = work.filter((item) => !canarySet.has(item));
    await mapWithConcurrency(canaryWork, 1, generateWorkItem);
    await mapWithConcurrency(remainingWork, workerConcurrency, generateWorkItem);
  } else {
    await mapWithConcurrency(work, workerConcurrency, generateWorkItem);
  }
  await persistQueue;

  let generatedAssets = 0;
  const artifacts = [];
  for (const asset of plan.assets) {
    const assetEntry = checkpoint.assets[asset.assetId];
    const chunkFiles = [];
    const chunkAlignments = [];
    for (const chunk of asset.chunks) {
      const saved = await verifiedAudioFile(
        root,
        assetEntry?.chunks?.[chunk.id]?.file,
        assetEntry?.chunks?.[chunk.id]?.sha256,
      );
      if (!saved) throw productionError('course_audio_chunk_missing_after_generation');
      const savedAlignment = await verifiedAlignmentFile(
        root,
        assetEntry?.chunks?.[chunk.id]?.alignmentFile,
        assetEntry?.chunks?.[chunk.id]?.alignmentSha256,
        { assetId: asset.assetId, chunkId: chunk.id },
      );
      if (!savedAlignment || savedAlignment.alignment.audioSha256 !== saved.sha256) {
        throw productionError('course_audio_alignment_missing_after_generation');
      }
      chunkFiles.push(saved.path);
      chunkAlignments.push({
        chunk,
        document: savedAlignment.alignment,
        audioEntry: assetEntry.chunks[chunk.id],
      });
    }
    const assembled = await assembler.assemble({
      chunkPaths: chunkFiles,
      workingDirectory: resolveInside(root, `assembly/${asset.assetId}`),
      assetId: asset.assetId,
      canonicalize: strategyConfig.perTurn,
    });
    const finalAudio = Buffer.from(assembled?.audio || []);
    const durationMs = Math.round(Number(assembled?.durationMs) || 0);
    if (!finalAudio.length || durationMs <= 0) {
      throw productionError('course_audio_assembly_invalid');
    }
    const digest = sha256(finalAudio);
    const relativePath = `assets/${asset.assetId}.${digest}.mp3`;
    const finalPath = resolveInside(root, relativePath);
    if (!(await fileExists(finalPath))) await atomicWriteFile(finalPath, finalAudio);
    const finalAlignment = mergeCourseAudioAlignments({
      asset,
      chunks: chunkAlignments,
      audioSha256: digest,
      durationMs,
    });
    const alignmentSerialized = `${JSON.stringify(finalAlignment, null, 2)}\n`;
    if (!secretsAreAbsent(alignmentSerialized, secretValues)
      || alignmentSerialized.includes('voice_id')) {
      throw productionError('course_audio_alignment_secret_detected');
    }
    const alignmentSha256 = sha256(alignmentSerialized);
    const alignmentRelativePath = `assets/${asset.assetId}.${digest}.alignment.json`;
    const alignmentPath = resolveInside(root, alignmentRelativePath);
    await atomicWriteFile(alignmentPath, alignmentSerialized);
    assetEntry.status = 'generated';
    assetEntry.generated = {
      file: relativePath,
      sha256: digest,
      bytes: finalAudio.length,
      durationMs,
      alignmentFile: alignmentRelativePath,
      alignmentSha256,
      generatedAt: new Date().toISOString(),
    };
    generatedAssets += 1;
    artifacts.push({
      assetId: asset.assetId,
      sourceHash: asset.sourceHash,
      sourceSha256: asset.sourceSha256,
      audioFile: relativePath,
      audioSha256: digest,
      alignmentFile: alignmentRelativePath,
      alignmentSha256,
      durationMs,
    });
    await persist();
  }
  await persistQueue;

  const persistedChunkCosts = plan.assets.flatMap((asset) => {
    const assetEntry = checkpoint.assets?.[asset.assetId];
    return asset.chunks.map((chunk) => assetEntry?.chunks?.[chunk.id]?.creditCost);
  });
  const numericChunkCosts = persistedChunkCosts
    .filter((value) => value != null)
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value >= 0);
  const actualCreditsCharged = numericChunkCosts.length
    ? numericChunkCosts.reduce((total, value) => total + value, 0)
    : null;

  const result = {
    schema: 'CourseAudioGenerationResultV1',
    mode: 'executed',
    strategy,
    modelId: plan.modelId,
    modelIds: plan.modelIds,
    planHash: plan.planHash,
    assetsSelected: plan.assets.length,
    assetsGenerated: generatedAssets,
    chunksGenerated: generatedChunks.length,
    chunksResumed: resumedChunks.length,
    requiredCharacters,
    availableCharactersBeforeRun: balance.availableCharacters,
    requiredCredits,
    reservedCredits,
    availableCreditsBeforeRun: balance.availableCredits,
    actualCreditsCharged,
    characterCostHeadersComplete: strategyConfig.perTurn
      ? numericChunkCosts.length === persistedChunkCosts.length
      : null,
    checkpointPath: checkpointFile,
    generationPlanPath,
    outputRoot: root,
    artifacts,
    reviewStatus: 'human_review_required',
  };
  const generationResultPath = join(root, 'generation-result.json');
  const serializedResult = `${JSON.stringify(result, null, 2)}\n`;
  if (!secretsAreAbsent(serializedResult, secretValues)
    || serializedResult.includes('voice_id')) {
    throw productionError('course_audio_generation_result_secret_detected');
  }
  await atomicWriteFile(generationResultPath, serializedResult);
  return { ...result, generationResultPath };
}
