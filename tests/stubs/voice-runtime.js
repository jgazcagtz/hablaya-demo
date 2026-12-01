// Real Voice view/controls/captions; only auth, API and microphone hardware
// are controlled. No provider connection or actual microphone is used.
const fixture = () => window.__voiceFixture;
export const currentUser = () => ({ uid: 'fixture-user' });
export const onAuthChanged = () => () => {};
export const getIdToken = async () => 'fixture-token';
export const getIdTokenForceRefresh = getIdToken;
export const isAuthResolved = () => true;
export const waitForAuthReady = async () => {};
export const trackEvent = (name, detail) => fixture().events.push({ name, detail });
export const navigate = (route, params) => fixture().navigations.push({ route, params });
export async function api(path, options = {}) {
  const state = fixture(); state.calls.push({ path, method: options.method || 'GET', body: options.body });
  if (path === '/api/me') {
    if (options.method === 'PATCH') {
      state.profile.activeTrack.voicePreferences = { ...state.profile.activeTrack.voicePreferences, ...options.body.voicePreferences };
      return state.profile;
    }
    if (state.deferProfile) return new Promise((resolve) => { state.resolveProfile = () => resolve(state.profile); });
    return state.profile;
  }
  if (path === '/api/voice/status') return { tts: { websocket: { enabled: false } }, rollout: { lowLatencyV2: true, bilingualV2: true } };
  if (path === '/api/config') return { supportPrompts: { enabled: false } };
  if (path.startsWith('/api/prompts')) return { prompts: [] };
  if (path === '/api/translate') return { translation: 'Hola mundo.' };
  if (path === '/api/voice/turn-played') return { ok: true };
  if (path === '/api/voice/session-start' || path === '/api/voice/session-complete') return { ok: true };
  throw Error(`Unmocked Voice fixture request: ${path}`);
}
export async function apiBinary(path, body, { signal } = {}) {
  const state = fixture(); state.calls.push({ path, method: 'POST', body });
  if (state.alignmentTesting && path === '/api/tts') {
    if (state.alignmentTesting === 'fallback' && body.timestamps) throw Object.assign(Error('timestamp_unavailable'), { status: 422 });
    if (!body.timestamps) return new Response(new Uint8Array([1, 2]), { headers: { 'Content-Type': 'audio/mpeg' } });
    const packet = { audio_base64: 'AQI=', alignment: { characters: [...body.text], character_start_times_seconds: [0, 0.1, 0.2, 0.3, 2, 3.5, 4, 4.1, 4.2, 4.3, 4.4, 4.5], character_end_times_seconds: [0.1, 0.2, 0.3, 2, 3.5, 4, 4.1, 4.2, 4.3, 4.4, 4.5, 5] } };
    return new Response(new ReadableStream({
      start(controller) {
        state.deliverAudio = () => { controller.enqueue(new TextEncoder().encode(JSON.stringify(packet) + '\n' + (state.alignmentTesting === 'truncated' ? '{"audio_base64":"' : ''))); controller.close(); };
        if (state.alignmentTesting !== 'cancel') state.deliverAudio();
      },
      cancel() { state.audioStreamCancels += 1; },
    }), { headers: { 'Content-Type': 'application/x-ndjson' } });
  }
  return new Promise((resolve, reject) => {
    const abort = () => { state.audioAborts += 1; reject(new DOMException('Aborted', 'AbortError')); };
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  });
}
export async function apiStream(path, body, { signal } = {}) {
  fixture().calls.push({ path, method: 'POST', body });
  if (fixture().alignmentTesting) {
    const events = [
      { event: 'meta', conversationId: 'aligned-conversation', turnId: body.turnId, voicePolicy: { version: 1, effectiveLevel: 'A1', language: 'en', endpointSilenceMs: 1100, speechSpeed: 0.85, inputMode: 'push-to-talk' } },
      { delta: 'Hello world.' },
      { event: 'generation_complete', turnId: body.turnId, content: 'Hello world.' },
      { event: 'turn_persisted', status: 'persisted' },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  }
  return new Promise((resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
}

export function installMicrophoneFixture() {
  const state = fixture();
  state.audioElements ||= [];
  state.playbackStarts ??= 0;
  const track = { stop: () => { state.trackStops += 1; }, getSettings: () => ({ echoCancellation: true }) };
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
    state.micRequests += 1; return { getTracks: () => [track], getAudioTracks: () => [track] };
  } });
  class Node { connect() {} disconnect() {} }
  class Context {
    state = 'running'; destination = {}; sampleRate = 48000;
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
    createMediaStreamSource() { return new Node(); }
    createMediaElementSource() { return new Node(); }
    createAnalyser() { return Object.assign(new Node(), { fftSize: 1024, getFloatTimeDomainData: (array) => array.fill(0), getByteTimeDomainData: (array) => array.fill(128) }); }
  }
  class Recorder extends EventTarget {
    static isTypeSupported() { return true; }
    state = 'inactive'; mimeType = 'audio/webm';
    start() { this.state = 'recording'; state.recordingStarts += 1; }
    requestData() {}
    stop() { this.state = 'inactive'; state.recordingStops += 1; queueMicrotask(() => this.dispatchEvent(new Event('stop'))); }
  }
  window.AudioContext = Context;
  window.MediaRecorder = Recorder;
  window.MediaSource = undefined;
  window.Audio = class extends EventTarget {
    currentTime = 0; duration = 8; paused = true; muted = false; volume = 1;
    constructor(src) { super(); this.src = src; state.audioElements.push(this); }
    async play() {
      this.paused = false;
      if (String(this.src).startsWith('data:')) return;
      state.playbackStarts += 1;
      this.onplay?.(); this.onplaying?.(); this.dispatchEvent(new Event('playing'));
      // A playing event is insufficient evidence: provide controlled media-clock
      // progress so the real output owner can distinguish this from a stall.
      setTimeout(() => { if (!this.paused) this.currentTime = Math.max(this.currentTime, 0.1); }, 25);
    }
    pause() { this.paused = true; }
  };
}
