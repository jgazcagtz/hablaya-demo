// RMS-based VAD over the shared AudioContext. Web Speech recognition helpers
// live in app/lib/speechRecognition.js (composer-only) so they stay out of the
// Talk voice JS budget graph.

// Minimal RMS-based VAD wrapped around the shared AudioContext. Voice is the
// only caller and always passes the already-unlocked gesture-owned context —
// a context created here post-gesture would stay suspended on iOS.
export function attachVad(stream, {
  onSpeech,
  onSilence,
  threshold = 0.04,
  silenceMs = 900,
  audioContext = null,
} = {}) {
  if (!audioContext || audioContext.state !== 'running') {
    console.warn('[speech] Shared AudioContext is not running');
    return null;
  }
  const ctx = audioContext;
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  src.connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  let speaking = false;
  let lastSpeechAt = 0;
  let raf;

  function tick() {
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);
    const now = performance.now();
    if (rms > threshold) {
      lastSpeechAt = now;
      if (!speaking) { speaking = true; onSpeech?.(rms); }
    } else if (speaking && now - lastSpeechAt > silenceMs) {
      speaking = false;
      onSilence?.();
    }
    // 60 ms timer instead of rAF: rAF pauses when the page hides (phones
    // lock mid-session) and stutters under load, both of which blind the VAD.
    raf = setTimeout(tick, 60);
  }
  tick();
  return {
    level() { /* live RMS reading */ return analyser; },
    stop() {
      clearTimeout(raf);
      try { src.disconnect(); } catch {}
    },
  };
}
