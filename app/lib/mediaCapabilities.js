const DEFAULT_CAPABILITIES = Object.freeze({
  music: false,
  soundEffects: false,
  videoTranscription: false,
  visualGeneration: 'unavailable',
});

export function getMediaCapabilities(config = globalThis.window?.__habla?.config) {
  const media = config?.media || {};
  return {
    music: media.music === true,
    soundEffects: media.soundEffects === true,
    videoTranscription: media.videoTranscription === true,
    visualGeneration: ['unavailable', 'disabled', 'enabled'].includes(media.visualGeneration)
      ? media.visualGeneration
      : DEFAULT_CAPABILITIES.visualGeneration,
  };
}

export function mediaCapabilityEnabled(name, config) {
  const capabilities = getMediaCapabilities(config);
  return name === 'visualGeneration'
    ? capabilities.visualGeneration === 'enabled'
    : capabilities[name] === true;
}

export function mediaResponseMeta(response, startedAt = 0) {
  return {
    provider: response?.headers?.get?.('X-Media-Provider') || 'unknown',
    model: response?.headers?.get?.('X-Media-Model') || 'unknown',
    cache_state: response?.headers?.get?.('X-Media-Cache') || 'unknown',
    fallback_reason: response?.headers?.get?.('X-Media-Fallback') || 'none',
    latency_ms: startedAt ? Math.max(0, Math.round(performance.now() - startedAt)) : 0,
  };
}

export function mediaFailureCategory(error) {
  const status = Number(error?.status || error?.response?.status || 0);
  const code = String(error?.body?.error || error?.code || error?.message || 'unknown');
  if (status === 401 || status === 403) return 'authorization';
  if (status === 429) return 'rate_limit';
  if (status === 503 || /disabled|unavailable/i.test(code)) return 'capability';
  if (/timeout|abort/i.test(code)) return 'timeout';
  if (status >= 500) return 'provider';
  return 'client';
}
