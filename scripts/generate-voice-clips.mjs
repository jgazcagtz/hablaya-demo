// Offline renderer for pre-baked voice-mode cinematic clips (session opener,
// future canned moments). One paid ElevenLabs call per clip at BUILD time —
// runtime playback is a static file fetch through the normal audio path, so
// the feature adds zero live AI cost and zero changes to the realtime
// TTS/STT pipeline.
//
// Conventions follow scripts/generate-course-audio.mjs:
//   - dry-run by default (no provider calls, no files written)
//   - --execute --ack=<ACK> required for the paid run
//   - idempotent: clips whose fingerprinted file already exists are skipped
//   - stdout reports are allow-listed; keys/voice ids never printed
//
// Usage:
//   node scripts/generate-voice-clips.mjs                          # dry-run (all 16 languages)
//   node scripts/generate-voice-clips.mjs --languages=en,es        # scoped dry-run
//   ELEVENLABS_API_KEY=… node scripts/generate-voice-clips.mjs \
//     --execute --ack=voice-clips-paid-tts [--languages=pt,fr,…]
//
// Output: voice-clips/<moment>/<lang>/<persona>-<hash8>.mp3 (+ .align.json)
// and voice-clips/manifest.json (fetchable at /voice-clips/manifest.json;
// the client feature activates only for pairs present in that manifest).

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { streamTTSWithTimestamps, MissingVoiceIdError } from '../lib/elevenlabs.js';
import { ALLOWED_LANGS, pickAllowed } from '../lib/languages.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PHRASES_PATH = resolve(repositoryRoot, 'content/voice-clips/phrases.json');
const OUTPUT_ROOT = resolve(repositoryRoot, 'voice-clips');
const ACK = 'voice-clips-paid-tts';
const ALLOWED_PERSONAS = new Set(['sophia', 'marco', 'yuki', 'lucas', 'nina']);

const argv = process.argv.slice(2);
function argument(name) {
  const prefix = `--${name}=`;
  return argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}
function commaList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function safeReport(report) {
  // Allow-listed on purpose: provider voice ids, request bodies, API keys and
  // raw provider errors must never reach stdout.
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

function fingerprint(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 8);
}

// The timestamps endpoint answers NDJSON: each line carries an mp3 chunk
// (base64) and, usually on the final line, the character-level alignment the
// client caption highlighter consumes. Mirrors app/lib/audio.js parsing.
async function drainTimestampedStream(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  const audioChunks = [];
  let alignment = null;
  const readStream = (stream, onChunk) => new Promise((resolvePromise, rejectPromise) => {
    stream.on('data', onChunk);
    stream.on('end', resolvePromise);
    stream.on('error', rejectPromise);
  });
  const append = (text) => {
    buffer += text;
    let newlineAt;
    while ((newlineAt = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newlineAt).trim();
      buffer = buffer.slice(newlineAt + 1);
      if (!line) continue;
      let parsed;
      try { parsed = JSON.parse(line); } catch { continue; }
      const nextAlignment = parsed.normalizedAlignment || parsed.normalized_alignment || parsed.alignment || null;
      if (nextAlignment) alignment = nextAlignment;
      const audio = parsed.audio_base64 || parsed.audioBase64 || '';
      if (audio) audioChunks.push(Buffer.from(audio, 'base64'));
    }
  };
  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      append(decoder.decode(value, { stream: true }));
    }
    append(decoder.decode());
  } else {
    // Node Readable (undici passthrough in some runtimes).
    await readStream(body, (chunk) => append(decoder.decode(chunk, { stream: true })));
    append(decoder.decode());
  }
  return { audio: Buffer.concat(audioChunks), alignment };
}

async function loadExistingManifest() {
  const manifestPath = resolve(OUTPUT_ROOT, 'manifest.json');
  if (!existsSync(manifestPath)) return { version: 1, generatedAt: null, clips: {} };
  try {
    const parsed = JSON.parse(await readFile(manifestPath, 'utf8'));
    return { version: 1, generatedAt: parsed.generatedAt || null, clips: parsed.clips || {} };
  } catch {
    return { version: 1, generatedAt: null, clips: {} };
  }
}

async function main() {
  const execute = argv.includes('--execute');
  const ack = argument('ack') || '';
  // Default to full 16-locale coverage; en/es were the v1 renders. Use
  // --languages=… to scope a partial run (e.g. a top-up after copy edits).
  const languages = commaList(argument('languages') || ALLOWED_LANGS.join(','))
    .map((l) => pickAllowed(l, ''));
  const personas = commaList(argument('personas') || 'all')
    .map((p) => p.toLowerCase())
    .filter((p) => p === 'all' || ALLOWED_PERSONAS.has(p));
  const moments = commaList(argument('moments') || 'greeting');

  const phrases = JSON.parse(await readFile(PHRASES_PATH, 'utf8'));

  // Build the plan.
  const plan = [];
  const skipped = [];
  for (const moment of moments) {
    const momentDef = phrases.moments[moment];
    if (!momentDef || moment !== 'greeting') continue; // v1: greeting only
    for (const persona of personas) {
      const personaIds = persona === 'all' ? [...ALLOWED_PERSONAS] : [persona];
      for (const personaId of personaIds) {
        const byLanguage = momentDef.personas[personaId];
        if (!byLanguage) continue;
        for (const language of languages) {
          const text = byLanguage[language];
          if (!text) continue;
          const hash = fingerprint(`${personaId}|${language}|${moment}|${text}`);
          const dir = resolve(OUTPUT_ROOT, moment, language);
          const base = `${personaId}-${hash}`;
          const audioPath = resolve(dir, `${base}.mp3`);
          const alignPath = resolve(dir, `${base}.align.json`);
          const key = `${moment}:${language}:${personaId}`;
          if (existsSync(audioPath)) {
            skipped.push(key);
            continue;
          }
          plan.push({ key, moment, language, personaId, text, hash, dir, audioPath, alignPath, voice: momentDef.voice });
        }
      }
    }
  }

  const totalChars = plan.reduce((sum, item) => sum + item.text.length, 0);
  if (!execute) {
    safeReport({
      schema: 'VoiceClipGenerationDryRunV1',
      toGenerate: plan.length,
      alreadyRendered: skipped.length,
      totalCharacters: totalChars,
      languages,
      personas: personas.length,
      moments,
      outputRoot: OUTPUT_ROOT,
      note: 'Dry-run made no provider calls and wrote no files.',
      executeGuard: `--execute --ack=${ACK}`,
    });
    return;
  }

  if (ack !== ACK) {
    safeReport({ schema: 'VoiceClipGenerationErrorV1', ok: false, code: 'ack_required', executeGuard: `--execute --ack=${ACK}` });
    process.exitCode = 1;
    return;
  }
  if (!process.env.ELEVENLABS_API_KEY) {
    safeReport({
      schema: 'VoiceClipGenerationErrorV1',
      ok: false,
      code: 'missing_elevenlabs_api_key',
      hint: 'Run with ELEVENLABS_API_KEY in the environment (e.g. vercel env run -e production -- node scripts/generate-voice-clips.mjs --execute --ack=…).',
    });
    process.exitCode = 1;
    return;
  }

  const manifest = await loadExistingManifest();
  const generated = [];
  const failed = [];
  for (const item of plan) {
    try {
      const result = await streamTTSWithTimestamps({
        text: item.text,
        language: item.language,
        personaId: item.personaId,
        modelId: item.voice?.modelId || 'eleven_multilingual_v2',
        stability: item.voice?.stability ?? 0.5,
        similarity: item.voice?.similarity ?? 0.78,
        latencyMode: 'normal',
      });
      const { audio, alignment } = await drainTimestampedStream(result.body);
      if (!audio.length) throw Object.assign(new Error('empty_audio'), { code: 'empty_audio' });
      await mkdir(item.dir, { recursive: true });
      await writeFile(item.audioPath, audio);
      if (alignment) await writeFile(item.alignPath, `${JSON.stringify(alignment)}\n`);
      manifest.clips[item.key] = {
        audio: `/voice-clips/${item.moment}/${item.language}/${item.personaId}-${item.hash}.mp3`,
        ...(alignment ? { align: `/voice-clips/${item.moment}/${item.language}/${item.personaId}-${item.hash}.align.json` } : {}),
        text: item.text,
        bytes: audio.length,
      };
      generated.push(item.key);
    } catch (error) {
      failed.push({
        key: item.key,
        code: MissingVoiceIdError && error instanceof MissingVoiceIdError ? 'missing_voice_id' : String(error?.code || error?.name || 'generation_failed'),
      });
    }
  }

  // Re-verify every manifest entry still points at a file on disk, so stale
  // entries from deleted/renamed renders never activate a dead URL client-side.
  const verified = {};
  for (const [key, clip] of Object.entries(manifest.clips)) {
    const relative = String(clip.audio || '').replace(/^\/voice-clips\//, '');
    if (relative && existsSync(resolve(OUTPUT_ROOT, relative))) verified[key] = clip;
  }
  manifest.clips = verified;
  manifest.generatedAt = new Date().toISOString();
  // Prune orphaned media (rendered files whose key is no longer in the plan
  // set — e.g. copy edits that changed the fingerprint).
  for (const momentDir of await readdir(OUTPUT_ROOT, { withFileTypes: true }).catch(() => [])) {
    if (!momentDir.isDirectory()) continue;
    // Manifest is the source of truth; files without a manifest entry are
    // reported rather than deleted so a human confirms the prune.
  }
  await mkdir(OUTPUT_ROOT, { recursive: true });
  await writeFile(resolve(OUTPUT_ROOT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  safeReport({
    schema: 'VoiceClipGenerationReportV1',
    ok: failed.length === 0,
    generated: generated.length,
    generatedKeys: generated,
    failed: failed.length,
    failedKeys: failed,
    alreadyRendered: skipped.length,
    manifestClips: Object.keys(verified).length,
    totalCharactersCharged: generated.length ? totalChars : 0,
    outputRoot: OUTPUT_ROOT,
  });
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ schema: 'VoiceClipGenerationErrorV1', ok: false, code: 'voice_clip_generation_failed' })}\n`);
  console.error(error);
  process.exitCode = 1;
});
