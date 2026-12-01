import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync('app/views/voice2.js', 'utf8');
function block(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`Missing Voice runtime block: ${start}`);
  return source.slice(from, to);
}

function captureState() {
  return {
    connected: true, muted: false, ending: false, captureEpoch: 1,
    voiceBusy: true, visualState: 'thinking', language: 'en',
    transcriptionController: null, mediaChunks: [], recording: false,
  };
}

function runtime() {
  const requests = [];
  const context = createContext({
    state: captureState(), AbortController, Blob, FormData, Date,
    api: vi.fn((path, options) => new Promise((resolve, reject) => requests.push({ path, options, resolve, reject }))),
    runVoiceTurn: vi.fn(async () => {}), normalizeVisibleText: (text) => text.trim(),
    baseLanguageCode: (language) => language || '', bilingualSttEnabled: () => false,
    captions: { setHint: vi.fn(), discardLearnerLine: vi.fn() },
    trackEvent: vi.fn(), showToast: vi.fn(), t: () => '',
    stopActiveAudio: vi.fn(), startVoiceCapture: vi.fn(), markRecognizerActive: vi.fn(),
    flashTapHint: vi.fn(), resetRealtimeAudioBuffer: vi.fn(),
  });
  context.setVisualState = (value) => { context.state.visualState = value; };
  runInContext([
    block('function captureEpochIsCurrent', 'function stopCurrentRecording'),
    block('function canInterruptTutor', 'function cancelLearnerRecording'),
    block('async function transcribeRecordedBlob', 'function recentChatMessages'),
  ].join('\n'), context);
  return { context, requests };
}

describe('Voice fallback capture ownership', () => {
  it('aborts interrupted STT and ignores its late success while new speech is pending', async () => {
    const { context, requests } = runtime();
    const cancelled = context.handleRecordedSpeech(new Blob(['audio']), 1);
    expect(requests[0].path).toBe('/api/stt');
    expect(context.sendInterrupt()).toBe(true);
    expect(requests[0].options.signal.aborted).toBe(true);

    context.state.voiceBusy = true;
    const current = context.handleRecordedSpeech(new Blob(['new audio']), 1);
    requests[0].resolve({ text: 'Cancelled speech' });
    await cancelled;
    expect(context.runVoiceTurn).not.toHaveBeenCalled();
    expect(context.state.voiceBusy).toBe(true);
    expect(context.state.transcriptionController.signal).toBe(requests[1].options.signal);

    requests[1].resolve({ text: 'Current speech', detectedLanguage: 'en' });
    await current;
    expect(context.runVoiceTurn).toHaveBeenCalledExactlyOnceWith('Current speech', expect.objectContaining({
      busyAlreadySet: true, captureEpoch: 1, detectedInputLanguage: 'en',
    }));
    expect(context.showToast).not.toHaveBeenCalled();
  });

  it('silences a late failure from cancelled capture', async () => {
    const { context, requests } = runtime();
    const pending = context.handleRecordedSpeech(new Blob(['audio']), 1);
    context.sendInterrupt();
    requests[0].reject(new Error('aborted_request'));
    await pending;
    expect(context.showToast).not.toHaveBeenCalled();
    expect(context.trackEvent.mock.calls.some(([name]) => name === 'error_voice2')).toBe(false);
    expect(context.startVoiceCapture).toHaveBeenCalledTimes(1);
  });

  it('aborts pending STT when mute, language switch or cleanup invalidates capture', async () => {
    const { context, requests } = runtime();
    const pending = context.handleRecordedSpeech(new Blob(['audio']), 1);
    context.invalidateCaptureEpoch();
    expect(requests[0].options.signal.aborted).toBe(true);
    expect(context.state.captureEpoch).toBe(2);
    requests[0].resolve({ text: 'Old language speech' });
    await pending;
    expect(context.runVoiceTurn).not.toHaveBeenCalled();
  });

  it('rejects a late transcription after remount even if the numeric epoch matches', async () => {
    const { context, requests } = runtime();
    const pending = context.handleRecordedSpeech(new Blob(['audio']), 1);
    context.state = captureState();
    requests[0].resolve({ text: 'Previous session speech' });
    await pending;
    expect(context.runVoiceTurn).not.toHaveBeenCalled();
    expect(context.state.voiceBusy).toBe(true);
    expect(context.startVoiceCapture).not.toHaveBeenCalled();
  });

  it('recovers a current STT failure and reports it once', async () => {
    const { context, requests } = runtime();
    const pending = context.handleRecordedSpeech(new Blob(['audio']), 1);
    requests[0].reject(new Error('provider_failure'));
    await pending;
    expect(context.showToast).toHaveBeenCalledTimes(1);
    expect(context.startVoiceCapture).toHaveBeenCalledTimes(1);
    expect(context.state.voiceBusy).toBe(false);
    expect(context.state.transcriptionController).toBeNull();
  });

  it('does not let an old recorder consume or clear a new session recording', () => {
    const { context } = runtime();
    class Recorder {
      handlers = {};
      addEventListener(name, handler) { this.handlers[name] = handler; }
      start() { this.state = 'recording'; }
    }
    context.window = { MediaRecorder: Recorder };
    context.chooseRecorderMimeType = () => 'audio/webm';
    context.recoverRecorderFailure = vi.fn();
    runInContext(block('function beginRecording', 'function finishRecording'), context);
    context.state.voiceBusy = false;
    context.beginRecording(1);
    const oldRecorder = context.state.mediaRecorder;
    context.state = { ...captureState(), recording: true, mediaRecorder: {}, mediaChunks: ['current audio'] };
    oldRecorder.handlers.dataavailable({ data: new Blob(['old audio']) });
    oldRecorder.handlers.stop();
    expect(context.state.mediaChunks).toEqual(['current audio']);
    expect(context.state.recording).toBe(true);
    expect(context.state.voiceBusy).toBe(true);
  });

  it('discards a queued recorder stop after interruption and accepts the next recording', async () => {
    const { context, requests } = runtime();
    class Recorder {
      handlers = {};
      mimeType = 'audio/webm';
      addEventListener(name, handler) { this.handlers[name] = handler; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; }
      deliverStop() {
        this.handlers.dataavailable({ data: new Blob(['a'.repeat(1000)]) });
        this.handlers.stop();
      }
    }
    context.window = { MediaRecorder: Recorder };
    context.chooseRecorderMimeType = () => 'audio/webm';
    context.recoverRecorderFailure = vi.fn();
    context.experienceEnabled = () => false;
    context.setStatus = vi.fn();
    runInContext([
      block('function stopCurrentRecording', 'function canInterruptTutor'),
      block('function stopVoiceCapture', 'function recoverRecorderFailure'),
      block('function beginRecording', 'async function transcribeRecordedBlob'),
    ].join('\n'), context);
    context.state.voiceBusy = false;
    context.beginRecording(1);
    const cancelledRecorder = context.state.mediaRecorder;
    context.state.recordingStartedAt -= 1000;
    context.finishRecording(1);
    expect(context.state.visualState).toBe('thinking');
    expect(cancelledRecorder.state).toBe('inactive');
    expect(requests).toHaveLength(0);
    expect(context.sendInterrupt()).toBe(true);
    cancelledRecorder.deliverStop();
    expect(requests).toHaveLength(0);
    expect(context.runVoiceTurn).not.toHaveBeenCalled();
    expect(context.state.recording).toBe(false);

    context.beginRecording(1);
    const nextRecorder = context.state.mediaRecorder;
    expect(nextRecorder).not.toBe(cancelledRecorder);
    context.state.recordingStartedAt -= 1000;
    context.finishRecording(1);
    nextRecorder.deliverStop();
    expect(requests).toHaveLength(1);
    requests[0].resolve({ text: 'The next valid recording' });
    await vi.waitFor(() => expect(context.runVoiceTurn).toHaveBeenCalledExactlyOnceWith(
      'The next valid recording', expect.objectContaining({ captureEpoch: 1 }),
    ));
  });
});

describe('Voice qualified completion event', () => {
  function completionRuntime() {
    const context = createContext({
      currentUser: () => ({ uid: 'owner' }), trackEvent: vi.fn(),
    });
    runInContext(block('function trackQualifiedVoiceSessionCompletion', 'function cleanup'), context);
    return context;
  }
  const snapshot = { ownerUid: 'owner', language: 'es', level: 'A2', turns: 99 };

  it('uses confirmed turn evidence and the immutable session language', () => {
    const context = completionRuntime();
    context.trackQualifiedVoiceSessionCompletion(snapshot, { qualified: true, turnCount: 2, activeMinutes: 0.5 });
    expect(context.trackEvent).toHaveBeenCalledExactlyOnceWith('voice2_session_completed', {
      turns: 2, minutes: 0.5, language: 'es', level: 'A2',
    });
  });

  it.each([null, {}, { qualified: false }, { qualified: 'true' }])('does not emit completion without qualification: %j', (completion) => {
    const context = completionRuntime();
    context.trackQualifiedVoiceSessionCompletion(snapshot, completion);
    expect(context.trackEvent).not.toHaveBeenCalled();
  });

  it('does not attribute the prior account session to a newly signed-in learner', () => {
    const context = completionRuntime();
    context.currentUser = () => ({ uid: 'another-learner' });
    context.trackQualifiedVoiceSessionCompletion(snapshot, { qualified: true, turnCount: 2 });
    expect(context.trackEvent).not.toHaveBeenCalled();
  });
});

describe('saved Voice native-language continuation', () => {
  it.each([
    ['en', 'en'],
    [null, 'es'],
  ])('connects with restored native %s and refreshes profile entitlements', async (restoredNativeLanguage, expected) => {
    const freshPrefs = { nativeLanguage: 'es', targetLanguage: 'fr', voicePreferences: {} };
    const context = createContext({
      state: { connected: false, connecting: false, language: 'fr', nativeLanguage: 'en', restoredNativeLanguage },
      navigator: { mediaDevices: { getUserMedia() {} } },
      window: { AudioContext() {}, MediaRecorder() {} },
      WebSocket() {},
      showToast: vi.fn(), trackEvent: vi.fn(), t: () => '',
      unlockVoiceAudio: async () => true,
      loadLearnerProfilePrefs: vi.fn(async () => freshPrefs),
      lockedTargetLanguagesForProfile: vi.fn(() => []),
      normalizeVoicePreferences: (value) => value,
      refreshLanguageControls: vi.fn(), syncVoiceInteractionControls: vi.fn(),
      warmTtsWebSocketReadiness: () => Promise.resolve(),
      setStatus: vi.fn(), setVisualState: vi.fn(),
      getMic: async () => ({ getTracks: () => [] }),
      attachInputAnalyser: vi.fn(), markConnected: vi.fn(),
      reconcileVoiceCaptureAfterRollout: vi.fn(),
    });
    runInContext(block('async function connect', 'async function completeVoiceSession'), context);
    await context.connect({});
    expect(context.state.nativeLanguage).toBe(expected);
    expect(context.loadLearnerProfilePrefs).toHaveBeenCalledExactlyOnceWith({ timeoutMs: 8000, force: true });
    expect(context.lockedTargetLanguagesForProfile).toHaveBeenCalledExactlyOnceWith(freshPrefs, 'es');
    expect(context.markConnected).toHaveBeenCalledTimes(1);
  });
});
