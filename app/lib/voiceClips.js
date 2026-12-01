// Client helper for pre-rendered voice-mode cinematic clips.
//
// Clips are generated offline by scripts/generate-voice-clips.mjs (paid TTS
// at build time only) and published under /voice-clips/ with a manifest.json.
// Runtime cost is one small static fetch; playback goes through the same
// audio pipeline as live TTS (playAudioStream + the active-audio owner), so
// the analyser-driven lip-sync rig animates these clips exactly like live
// speech. When the manifest has no entry for a persona+language pair the
// feature simply stays off — no behavior change versus pre-clip sessions.
//
// The manifest promise is cached per page load: a missing manifest (feature
// dark) resolves null once and never retries within the session.

const MANIFEST_URL = '/voice-clips/manifest.json';

let manifestPromise = null;

export function loadVoiceClipManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch(MANIFEST_URL, { credentials: 'omit' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => (data && data.clips && typeof data.clips === 'object' ? data : null))
      .catch(() => null);
  }
  return manifestPromise;
}

/**
 * Look up a pre-rendered clip. `language` must already be a base language
 * code ('es', not 'es-MX'). Returns the manifest entry
 * ({ audio, align?, text, bytes }) or null when unavailable.
 */
export function pickVoiceClip(manifest, moment, personaId, language) {
  if (!manifest || !moment || !personaId || !language) return null;
  const clip = manifest.clips[`${moment}:${language}:${personaId}`];
  if (!clip || typeof clip.audio !== 'string' || !clip.audio.startsWith('/voice-clips/')) return null;
  return clip;
}
