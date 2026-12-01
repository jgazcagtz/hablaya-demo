import { api } from '../api.js';
import { mediaCapabilityEnabled } from './mediaCapabilities.js';

export const CLIP_COACH_MAX_BYTES = 25 * 1024 * 1024;

function fileToBase64(file) {
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function transcribeClip(file, {
  language = 'en',
  signal,
  practiceAttemptId = '',
  requestId = '',
} = {}) {
  if (!file || !/^(audio|video)\//i.test(file.type || '')) {
    const error = new Error('clip_type_unsupported');
    error.code = 'clip_type_unsupported';
    throw error;
  }
  if (file.size > CLIP_COACH_MAX_BYTES) {
    const error = new Error('clip_too_large');
    error.code = 'clip_too_large';
    throw error;
  }
  if (/^video\//i.test(file.type || '') && !mediaCapabilityEnabled('videoTranscription')) {
    const error = new Error('video_transcription_disabled');
    error.code = 'video_transcription_disabled';
    throw error;
  }
  const fileBase64 = await fileToBase64(file);
  const mime = file.type || ((file.name || '').toLowerCase().endsWith('.mp4') ? 'video/mp4' : 'audio/webm');
  return api('/api/media/transcribe', {
    method: 'POST',
    body: {
      fileBase64,
      mime,
      language,
      timestamps: true,
      ...(practiceAttemptId ? { practiceAttemptId, requestId } : {}),
    },
    timeoutMs: 45000,
    signal,
  });
}

export function suggestClipPhrases(result, limit = 3) {
  const provided = (Array.isArray(result?.phrases) ? result.phrases : [])
    .map((phrase) => String(phrase || '').replace(/\s+/g, ' ').trim().slice(0, 240))
    .filter(Boolean);
  return [...new Set(provided)].slice(0, Math.max(1, limit));
}

export function buildClipCoachPrompt({ phrases, languageName, level }) {
  const picked = (phrases || []).slice(0, 3);
  return [
    'Clip Coach:',
    `Selected phrases: ${picked.map((phrase, index) => `${index + 1}. ${phrase}`).join(' | ')}`,
    `Target language: ${languageName}. Level: ${level}.`,
    'Use only the selected phrases as source material. Correct learner-level issues and turn them into one short conversation and one quick recall game.',
  ].join('\n');
}
