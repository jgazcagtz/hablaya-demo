// Mobile-voice recovery contracts (mission: Voice on iPhone 13 / iOS Safari).
//
// The new decision logic lives in app/lib/voiceTurnPipeline.js (importable and
// directly unit-tested below); the view wiring is pinned with source contracts,
// matching how tests/remediation-contracts.test.js pins view wiring.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { firstAudioBudgetMs, createRealtimeDeafnessGuard } from '../app/lib/voiceTurnPipeline.js';

const voiceSource = readFileSync('app/views/voice2.js', 'utf8');
const analyticsSource = readFileSync('app/lib/analytics.js', 'utf8');
const speechSource = readFileSync('app/lib/speech.js', 'utf8');
const sttSource = readFileSync('api/stt.js', 'utf8');
const audioOutputSource = readFileSync('app/lib/voiceAudioOutput.js', 'utf8');

describe('first-audio watchdog budget (buffered clients)', () => {
  it('keeps the desktop MSE budget and raises it when MediaSource is unavailable', () => {
    expect(firstAudioBudgetMs({ hasMediaSource: true })).toBe(5_000);
    expect(firstAudioBudgetMs({ hasMediaSource: false })).toBe(12_000);
  });
  it('wires the budget into every first-audio timer in the V2 pipeline', () => {
    expect(voiceSource).toContain('firstAudioTimeoutMs: ttsFirstAudioBudgetMs()');
    expect(voiceSource.match(/ttsFirstAudioBudgetMs\(\)/g)?.length).toBe(3);
  });
  it('waits 12 s for the /api/tts first byte in every client', () => {
    expect(voiceSource).toContain('const V2_TTS_FIRST_BYTE_BUDGET_MS = 12_000;');
    expect(voiceSource).toContain('V2_TTS_FIRST_BYTE_BUDGET_MS,');
  });
  it('detects MSE capability through the shared canUseMSE() gate', () => {
    expect(voiceSource).toContain('hasMediaSource: canUseMSE()');
    expect(voiceSource).toContain('!canUseMSE() ? { targetChars: 64, minChars: 24 } : {}');
    expect(voiceSource).not.toContain('!!window.MediaSource');
  });
});

describe('iOS silent-switch playback routing', () => {
  it('never routes the tutor element through Web Audio on iOS', () => {
    expect(voiceSource).toContain('if (isIOSVoiceDevice() && !FORCE_TUTOR_WEB_AUDIO) return false;');
    expect(voiceSource).toContain('function isIOSVoiceDevice() {');
    expect(voiceSource).toContain("/iP(hone|ad|od)/.test(ua) || iPadDesktopMode");
    expect(voiceSource).toContain("location.search.includes('voiceWebAudio=1')");
  });
  it('bindActiveAudio reports unrouted output so the owner ignores context clocks', () => {
    expect(voiceSource).toContain('state.audioOutput?.setContextRouting(!!state.remoteAnalyserBinding?.source)');
  });
  it('activation never gates on the AudioContext when the element is the output (iOS)', () => {
    expect(voiceSource).toContain('elementDirect: voiceElementDirectAudio()');
    expect(voiceSource).toContain('return isIOSVoiceDevice() && !FORCE_TUTOR_WEB_AUDIO;');
    expect(audioOutputSource.match(/elementDirect \|\| !context \|\| context\.state === 'running'/g)?.length).toBe(2);
    expect(audioOutputSource).toContain('if (contextGatesOutput && context && context.state !== \'running\') notifyBlocked(\'context_interrupted\');');
    expect(audioOutputSource).toContain('if (disposed || !contextGatesOutput || context?.state === \'running\') return;');
    expect(audioOutputSource).toContain('if (elementDirect) resumed = resumed.catch(() => false);');
  });
  it('elementDirect activation settles on element signals, hard rejections only, then optimism', () => {
    expect(audioOutputSource).toContain("const events = ['playing', 'timeupdate', 'ended'];");
    expect(audioOutputSource).toContain("name === 'NotAllowedError' || name === 'NotSupportedError' ? false : true");
    expect(audioOutputSource).toContain('setTimeout(() => resolve(elementDirect), timeoutMs)');
    expect(audioOutputSource).toContain('timeoutMs = 3000;');
    expect(audioOutputSource).toContain('timeoutMs = 1500;');
  });
  it('the prime clip is a ≥500 ms silence data: URI, not the old 0.5 ms one', () => {
    expect(audioOutputSource).toContain('const PRIME_AUDIO = ');
    const primeUri = audioOutputSource.match(/'data:audio\/wav;base64,[^']+'/)?.[0] || '';
    expect(primeUri.length).toBeGreaterThan(4000); // 600 ms @ 8 kHz 8-bit ≈ 6.5 KB
  });
});

describe('deaf realtime recognizer failover', () => {
  function makeGuard() {
    return createRealtimeDeafnessGuard({ now: () => 0 });
  }
  it('fails over after sustained mic energy with no partial transcript', () => {
    const guard = makeGuard();
    guard.activate(0);
    expect(guard.sample(0.2, 1000)).toBe(false); // speech starts, < sustain
    expect(guard.sample(0.2, 1600)).toBe(false); // ≥ sustain but < grace
    expect(guard.sample(0.2, 6500)).toBe(true);  // past grace, no partials
  });
  it('stays quiet while transcripts are flowing', () => {
    const guard = makeGuard();
    guard.activate(0);
    guard.notePartial(1000);
    expect(guard.sample(0.2, 2000)).toBe(false); // inside sustain + partial window
    expect(guard.sample(0.2, 4100)).toBe(false); // inside partial window
    expect(guard.sample(0.2, 6600)).toBe(true);  // sustained past the window
  });
  it('ignores brief speech gaps instead of accumulating across silences', () => {
    const guard = makeGuard();
    guard.activate(0);
    expect(guard.sample(0.2, 1000)).toBe(false);
    guard.sample(0.01, 3000); // >800ms dip re-arms
    expect(guard.sample(0.2, 3100)).toBe(false);
    expect(guard.sample(0.2, 6700)).toBe(true);
  });
  it('is inert until the recognizer activates', () => {
    const guard = makeGuard();
    expect(guard.sample(0.5, 99999)).toBe(false);
  });
  it('the view wires the guard into the input monitor and activation lifecycle', () => {
    expect(voiceSource).toContain('watchRealtimeDeafness(inputRms, at);');
    expect(voiceSource).toContain('handleRealtimeSttFailure({ code: \'deaf_realtime_recognizer\' });');
    expect(voiceSource).toContain('state.deafnessGuard.activate();');
  });
});

describe('realtime retry cooldown (not sticky for the session)', () => {
  it('both capture-entry gates consult the cooldown helper', () => {
    expect(voiceSource.match(/realtimeRetryAllowed\(\) && typeof WebSocket/g)?.length).toBe(1);
    expect(voiceSource).toContain("if (realtimeRetryAllowed() && !state.realtimeSttStarting && typeof WebSocket === 'function') {");
    expect(voiceSource).toContain('state.realtimeRetryAtMs = Date.now() + REALTIME_RETRY_COOLDOWN_MS;');
  });
});

describe('failed-capture dead ends stay recoverable', () => {
  it('markConnected restores the dock instead of the Connect-hidden zombie', () => {
    expect(voiceSource).toContain('root.querySelector(\'[data-act="connect"]\').hidden = false;');
    expect(voiceSource).toContain('root.querySelector(\'[data-act="end"]\').hidden = true;');
    expect(voiceSource).toContain("trackEvent('voice2_connect_failed', { stage: 'capture_start', language: state.language });");
  });
  it('fallback-capture failure is surfaced, never silent', () => {
    expect(voiceSource).toContain("captions?.setHint(t('voice2.captureFailedHint')");
    expect(voiceSource).toContain('state.sessionFailureCode ||= \'capture_vad_start\';');
  });
  it('one health event per session carries the failure code', () => {
    expect(voiceSource).toContain("trackEvent('voice2_session_health', {");
    expect(voiceSource).toContain('failure_code: state.sessionFailureCode || \'\',');
  });
});

describe('lifecycle parking and wake lock', () => {
  it('parks capture on hide/offline and re-arms on return', () => {
    expect(voiceSource).toContain('function onVoiceLifecycleEvent(event) {');
    expect(voiceSource).toContain("event.type === 'pagehide'");
    expect(voiceSource).toContain("event.type === 'offline'");
    expect(voiceSource).toContain('document.visibilityState === \'hidden\'');
    expect(voiceSource).toContain('if (!state.voiceBusy && !state.muted)');
    expect(voiceSource).toContain('state.lifecycleParks += 1;');
  });
  it('binds and cleans up the lifecycle listeners with the dock controls', () => {
    expect(voiceSource).toContain("document.addEventListener('visibilitychange', onVoiceLifecycleEvent, options);");
    expect(voiceSource).toContain("window.addEventListener('pagehide', onVoiceLifecycleEvent, options);");
    expect(voiceSource).toContain("window.addEventListener('offline', onVoiceLifecycleEvent, options);");
    expect(voiceSource).toContain("window.addEventListener('online', onVoiceLifecycleEvent, options);");
    expect(voiceSource).toContain('releaseVoiceWakeLock();');
  });
  it('requests a screen wake lock, feature-detected, once per session', () => {
    expect(voiceSource).toContain("navigator.wakeLock.request('screen')");
    expect(voiceSource).toContain("typeof navigator?.wakeLock?.request !== 'function'");
    expect(voiceSource.match(/requestVoiceWakeLock\(\);/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe('session opener parks capture (no self-hearing)', () => {
  it('stops capture when the greeting plays and re-arms in finish()', () => {
    expect(voiceSource).toContain("// The greeting would play into an open mic");
    expect(voiceSource).toContain('stopVoiceCapture({ discard: true });');
    expect(voiceSource).toContain('if (state === sessionState && state.connected && !state.ending && !state.voiceBusy && !state.muted)');
    expect(voiceSource.match(/markRecognizerActive\(\);/g)?.length).toBeGreaterThanOrEqual(4);
  });
});

describe('cached-profile connect fallback and adoptProfilePrefs', () => {
  it('adopts profile fields without the previous self-recursion', () => {
    expect(voiceSource).toContain('if (prefs?.nativeLanguage) state.nativeLanguage = prefs.nativeLanguage;');
    expect(voiceSource).not.toContain('function adoptProfilePrefs(prefs) {\n  adoptProfilePrefs(prefs);\n}');
  });
  it('falls back to cached prefs instead of hard-failing Connect', () => {
    expect(voiceSource).toContain('if (!freshPrefs) freshPrefs = getCachedLearnerProfilePrefs();');
    expect(voiceSource).toContain('let freshPrefs = await loadLearnerProfilePrefs({ timeoutMs: 8000, force: true });');
  });
});

describe('VAD and input monitor leave requestAnimationFrame', () => {
  it('samples on hide-safe timers in both the lib and the view', () => {
    expect(speechSource).toContain('raf = setTimeout(tick, 60);');
    expect(speechSource).not.toContain('raf = requestAnimationFrame(tick);');
    expect(speechSource).toContain('clearTimeout(raf);');
    expect(voiceSource).toContain('setInterval(tick, 100)');
    expect(voiceSource).not.toContain('requestAnimationFrame(tick)');
    expect(voiceSource).toContain('clearInterval(state.inputMonitorRaf);');
  });
  it('arms exactly one input-monitor interval and never re-arms inside tick (P1-6)', () => {
    expect(voiceSource.match(/state\.inputMonitorRaf = setInterval\(tick, 100\);/g)?.length).toBe(1);
    const armIndex = voiceSource.indexOf('state.inputMonitorRaf = setInterval(tick, 100);');
    const tickBody = voiceSource.slice(voiceSource.indexOf('const tick = () => {', armIndex - 6000), armIndex);
    expect(tickBody).toContain('watchRealtimeDeafness(inputRms, at);');
    expect(tickBody).not.toContain('setInterval(tick');
  });
});

describe('voice telemetry device fields', () => {
  it('decorates voice events with os/browser/engine', () => {
    expect(analyticsSource).toContain('function withVoiceDeviceMeta(type, meta) {');
    expect(analyticsSource).toContain("VOICE_DEVICE_EVENT_RE.test(type) ? { ...voiceDeviceMeta(), ...meta } : meta");
    expect(analyticsSource).toContain("enqueueEvent(type, withVoiceDeviceMeta(type, meta))");
  });
  it('allowlists the two new events', () => {
    const allowlist = readFileSync('lib/analytics-events.js', 'utf8');
    expect(allowlist).toContain("'voice2_session_health',");
    expect(allowlist).toContain("'voice2_lifecycle_park',");
  });
});

describe('/api/stt upload filename follows the real mime', () => {
  it('derives the extension from the upload mime', () => {
    expect(sttSource).toContain("const uploadExt = uploadMime.includes('mp4') ? 'mp4'");
    expect(sttSource).toContain('filename: `audio.${uploadExt}`,');
    expect(sttSource).not.toContain("filename: 'audio.webm',");
  });
});
