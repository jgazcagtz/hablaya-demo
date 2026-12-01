import { normalizeSpeechText, normalizeVisibleText } from '../../lib/text-normalize.js';
import { VOICE_ACTIVITY_MODES } from '../../lib/voice-practice.js';

export const GUIDED_VOICE_MODES = new Set(['a0_survival', 'shadow_sprint', 'listen_answer', 'roleplay_quest', 'repair_replay', ...VOICE_ACTIVITY_MODES]);
export const TTS_CHUNK_OVERLAP_MIN_CHARS = 18;
export const TTS_CHUNK_OVERLAP_WORDS = 4;
export const DUPLICATE_TTS_CHUNK_MIN_CHARS = 12;

export function activeVoicePromptForTurn(turnContext = {}) {
  return turnContext.activePromptExplicit && turnContext.activePrompt
    ? turnContext.activePrompt
    : null;
}

export function resolveVoiceModeForTurn(turnContext = {}) {
  const prompt = activeVoicePromptForTurn(turnContext);
  const mode = String(prompt?.voiceMode || '').trim();
  return GUIDED_VOICE_MODES.has(mode) ? mode : 'free_talk';
}

export function voiceTurnFingerprint(text, ctx = {}) {
  const clean = normalizeVisibleText(text || '', { trim: true }).replace(/\s+/g, ' ').toLowerCase();
  if (!clean || !ctx) return '';
  return [
    ctx.language || '',
    ctx.nativeLanguage || '',
    ctx.level || '',
    ctx.persona?.id || '',
    clean,
  ].join('|');
}

export function normalizeTtsChunkForDuplicate(text) {
  return normalizeSpeechText(text || '', { trim: true })
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordSimilarity(a, b) {
  const aw = normalizeTtsChunkForDuplicate(a).split(/\s+/).filter(Boolean);
  const bw = normalizeTtsChunkForDuplicate(b).split(/\s+/).filter(Boolean);
  if (aw.length < TTS_CHUNK_OVERLAP_WORDS || bw.length < TTS_CHUNK_OVERLAP_WORDS) return 0;
  const counts = new Map();
  aw.forEach((word) => counts.set(word, (counts.get(word) || 0) + 1));
  let overlap = 0;
  bw.forEach((word) => {
    const n = counts.get(word) || 0;
    if (n > 0) {
      overlap += 1;
      counts.set(word, n - 1);
    }
  });
  return (2 * overlap) / (aw.length + bw.length);
}

export function ttsChunkDuplicateReason(chunkText, spokenText = '', spokenChunkKeys = new Set()) {
  const chunkKey = normalizeTtsChunkForDuplicate(chunkText);
  if (!chunkKey || chunkKey.length < DUPLICATE_TTS_CHUNK_MIN_CHARS) return '';
  if (spokenChunkKeys?.has?.(chunkKey)) return 'exact';
  const spoken = normalizeTtsChunkForDuplicate(spokenText);
  if (!spoken || chunkKey.length < TTS_CHUNK_OVERLAP_MIN_CHARS) return '';
  if (spoken.includes(chunkKey)) return 'contained';
  const recentSegments = String(spokenText || '')
    .split(/[.!?\n]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(-3);
  for (const segment of recentSegments) {
    const segmentKey = normalizeTtsChunkForDuplicate(segment);
    if (segmentKey.length < TTS_CHUNK_OVERLAP_MIN_CHARS) continue;
    if (segmentKey.includes(chunkKey) || chunkKey.includes(segmentKey)) return 'overlap';
    if (wordSimilarity(segmentKey, chunkKey) >= 0.82) return 'similar';
  }
  return '';
}
