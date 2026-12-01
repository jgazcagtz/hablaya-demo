// Local acoustic evidence and interruption guards. No samples leave this owner.
export function createVoiceActivityTracker({ threshold = 0.025 } = {}) {
  let firstSpeechAt = null;
  let lastSpeechAt = null;
  let silentSince = null;
  let pauseCount = 0;
  let longPauseCount = 0;
  return {
    sample(rms, at) {
      if (!Number.isFinite(at)) return;
      if (rms > threshold) {
        firstSpeechAt ??= at;
        if (silentSince !== null && at - silentSince >= 300) pauseCount += 1;
        if (silentSince !== null && at - silentSince >= 3000) longPauseCount += 1;
        silentSince = null;
        lastSpeechAt = at;
      } else if (lastSpeechAt !== null) silentSince ??= lastSpeechAt;
    },
    snapshot() {
      return {
        speechEndedAtMs: lastSpeechAt,
        evidence: {
          version: 1,
          utteranceDurationMs: firstSpeechAt === null ? 0 : Math.max(0, lastSpeechAt - firstSpeechAt),
          pauseCount, longPauseCount,
        },
      };
    },
    reset() { firstSpeechAt = lastSpeechAt = silentSince = null; pauseCount = longPauseCount = 0; },
  };
}

// Require sustained near-end activity above both ambient noise and residual
// tutor output. Fail closed when output monitoring or echo cancellation is
// unavailable; tap interruption and push-to-talk remain available.
export function createVoiceInterruptionGuard({ sustainMs = 320, cooldownMs = 900 } = {}) {
  let candidateAt = null;
  let lastInterruptedAt = -Infinity;
  let noiseFloor = 0.008;
  let echoRatio = 0.25;
  const history = [];
  return {
    sample({ inputRms = 0, outputRms = 0, at, speaking, enabled, echoCancellation, outputAvailable }) {
      if (!speaking) noiseFloor = noiseFloor * 0.98 + Math.min(inputRms, 0.025) * 0.02;
      if (speaking && outputRms > 0.01) echoRatio = Math.max(0.02, Math.min(echoRatio, inputRms / outputRms));
      history.push([inputRms, outputRms]);
      if (history.length > 18) history.shift();
      // Echo follows the tutor's amplitude envelope with a short device delay.
      // Compare correlation rather than incomparable microphone/speaker gain.
      const echoLike = history.length >= 8 && [0, 1, 2, 3].some((lag) => {
        const recent = history.slice(-8);
        const pairs = recent.slice(lag).map((row, i) => [row[0], recent[i][1]]);
        const meanX = pairs.reduce((sum, row) => sum + row[0], 0) / pairs.length;
        const meanY = pairs.reduce((sum, row) => sum + row[1], 0) / pairs.length;
        let cov = 0; let vx = 0; let vy = 0;
        for (const [x, y] of pairs) { cov += (x - meanX) * (y - meanY); vx += (x - meanX) ** 2; vy += (y - meanY) ** 2; }
        return vx > 0.00001 && vy > 0.00001 && cov / Math.sqrt(vx * vy) > 0.85;
      });
      const candidate = enabled && speaking && echoCancellation && outputAvailable
        && !echoLike && inputRms > Math.max(0.035, noiseFloor * 3, outputRms * echoRatio * 3)
        && at - lastInterruptedAt >= cooldownMs;
      if (!candidate) { candidateAt = null; return false; }
      candidateAt ??= at;
      if (at - candidateAt < sustainMs) return false;
      candidateAt = null;
      lastInterruptedAt = at;
      return true;
    },
    reset() { candidateAt = null; history.length = 0; echoRatio = 0.25; },
  };
}

export function analyserRms(analyser, buffer) {
  if (!analyser || !buffer) return 0;
  analyser.getFloatTimeDomainData(buffer);
  let energy = 0;
  for (const sample of buffer) energy += sample * sample;
  return Math.sqrt(energy / buffer.length);
}
