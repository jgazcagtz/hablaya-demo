import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

import {
  createPlaybackReceiptQueue,
  createSynthesizeAheadQueue,
  createVoiceSentenceChunker,
} from '../app/lib/voiceTurnPipeline.js';
import { createTtsWebSocketSession } from '../app/lib/audio.js';
import { resolveVoiceModeForTurn } from '../app/lib/voiceNaturalness.js';
import { detachCourseBindingV3 } from '../app/lib/courseContextV3.js';
import {
  isAllowedAnalyticsEvent,
  sanitizeAnalyticsMeta,
} from '../lib/analytics-events.js';
import {
  voiceRolloutForUser,
  VOICE_BILINGUAL_ROLLOUT_ENV,
  VOICE_LOW_LATENCY_ROLLOUT_ENV,
} from '../lib/voice-rollout.js';

const voiceSource = () => readFileSync('app/views/voice2.js', 'utf8').replace(/\r\n/g, '\n');
const statusSource = () => readFileSync('api/voice/status.js', 'utf8');
const chatApiSource = () => readFileSync('api/chat.js', 'utf8');
const envSource = () => readFileSync('.env.example', 'utf8');

const originalLowLatency = process.env[VOICE_LOW_LATENCY_ROLLOUT_ENV];
const originalBilingual = process.env[VOICE_BILINGUAL_ROLLOUT_ENV];

function restoreEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function functionBlock(source, name, nextName) {
  const start = source.indexOf(`function ${name}`);
  const end = source.indexOf(`function ${nextName}`, start + 1);
  expect(start, `${name} must exist`).toBeGreaterThanOrEqual(0);
  expect(end, `${nextName} must follow ${name}`).toBeGreaterThan(start);
  return source.slice(start, end);
}

afterEach(() => {
  restoreEnv(VOICE_LOW_LATENCY_ROLLOUT_ENV, originalLowLatency);
  restoreEnv(VOICE_BILINGUAL_ROLLOUT_ENV, originalBilingual);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Voice V2 rollout and recognizer integration', () => {
  it('keeps both variants off by default and assigns them from the authenticated server identity', () => {
    delete process.env[VOICE_LOW_LATENCY_ROLLOUT_ENV];
    delete process.env[VOICE_BILINGUAL_ROLLOUT_ENV];
    delete process.env.HABLAYA_VOICE_STT_V3_ROLLOUT_PERCENT;

    expect(voiceRolloutForUser('authenticated-user')).toEqual({
      lowLatencyV2: false,
      bilingualV2: false,
      sttV3: false,
    });

    process.env[VOICE_LOW_LATENCY_ROLLOUT_ENV] = '100';
    process.env[VOICE_BILINGUAL_ROLLOUT_ENV] = '100';
    expect(voiceRolloutForUser('authenticated-user')).toEqual({
      lowLatencyV2: true,
      bilingualV2: true,
      sttV3: false,
    });

    const route = statusSource();
    expect(route).toContain('const user = await requireUser(req)');
    expect(route).toContain('rollout: voiceRolloutForUser(user.uid)');

    const client = voiceSource();
    expect(client).toContain('state.rolloutLowLatencyV2 = readiness?.rollout?.lowLatencyV2 === true');
    expect(client).toContain('state.rolloutBilingualV2 = readiness?.rollout?.bilingualV2 === true');
    expect(client).toContain('lowLatencyV2: state.rolloutLowLatencyV2 === true');
    expect(client).toContain('bilingualV2: state.rolloutBilingualV2 === true');

    expect(envSource()).toContain(`${VOICE_LOW_LATENCY_ROLLOUT_ENV}=0`);
    expect(envSource()).toContain(`${VOICE_BILINGUAL_ROLLOUT_ENV}=0`);
  });

  it('starts fallback VAD before asynchronous realtime setup and switches only while idle', () => {
    const source = voiceSource();
    const capture = functionBlock(source, 'startVoiceCapture', 'startFallbackVoiceCapture');
    // Cooldown-aware gate: realtimeSttUnavailable retries after the cooldown
    // instead of staying sticky for the whole session (mobile recovery).
    const v2BranchStart = capture.indexOf('if (realtimeRetryAllowed() && !state.realtimeSttStarting');
    const v2Branch = capture.slice(v2BranchStart);

    expect(v2BranchStart).toBeGreaterThanOrEqual(0);
    expect(v2Branch).toContain('!state.ttsWebSocketStatusLoaded || state.rolloutLowLatencyV2 || state.rolloutBilingualV2');
    expect(v2Branch.indexOf('startFallbackVoiceCapture()'))
      .toBeLessThan(v2Branch.indexOf('startRealtimeVoiceCapture().catch'));

    const activation = functionBlock(source, 'activateRealtimeRecognizer', 'handleRealtimeSttFailure');
    expect(activation.indexOf('if (state.recording || state.voiceBusy)'))
      .toBeLessThan(activation.indexOf('state.vad.stop()'));
    expect(activation).toContain('state.realtimeSttStandby = true');
    expect(activation).toContain('client.pause?.()');
    expect(activation).toContain('state.realtimeSttStandby = false');
    expect(activation).toContain('client.resume?.({ includePreRoll: state.interruptionPreRoll })');
  });

  it('keeps 0/0 on the legacy path and gives 0/1 the bilingual pipeline without latency transport', () => {
    const source = voiceSource();
    const dispatch = functionBlock(source, 'streamChatWithSentenceTTS', 'confirmPlayedVoiceTurn');
    expect(dispatch).toContain('if (!turnContext.lowLatencyV2 && !turnContext.bilingualV2)');
    const v2 = functionBlock(source, 'streamChatWithSentenceTTSV2', 'streamChatWithSentenceTTS');
    expect(v2).toContain('turnContext.lowLatencyV2');
    expect(v2).toContain('lookahead: turnContext.lowLatencyV2');

    const apiSource = chatApiSource();
    expect(apiSource).toContain("import { voiceRolloutForUser } from '../lib/voice-rollout.js'");
    expect(apiSource).toContain("const voiceRollout = source === 'voice' ? voiceRolloutForUser(user.uid) : null");
    expect(apiSource).toContain('appOwnedBilingualScaffolding: voiceRollout?.bilingualV2 === true');
  });

  it('enables secondary-language detection only for bilingual-eligible modes', () => {
    const source = voiceSource();
    const modes = source.match(/const BILINGUAL_STT_MODES = new Set\(\[([^\]]+)\]\)/)?.[1].match(/'([^']+)'/g)?.map((value) => value.slice(1, -1));
    expect(modes).toEqual(expect.arrayContaining(['free_talk', 'a0_survival', 'listen_answer', 'roleplay_quest', 'story_relay', 'clarify_confirm', 'explain_compare']));
    expect(modes).not.toEqual(expect.arrayContaining(['shadow_sprint']));
    expect(modes).not.toEqual(expect.arrayContaining(['repair_replay']));
    expect(source).toContain('if (!state?.rolloutBilingualV2) return false');
    expect(source).toContain('if (baseLanguageCode(turnContext.language) === baseLanguageCode(turnContext.nativeLanguage)) return false');
    expect(source).toContain('secondaryLanguages: bilingual ? [state.nativeLanguage] : []');
    expect(source).toContain('includeLanguageDetection: bilingual');
    expect(source).toContain('strictLanguage: !bilingual');

    for (const mode of ['a0_survival', 'listen_answer', 'roleplay_quest']) {
      expect(resolveVoiceModeForTurn({
        activePromptExplicit: true,
        activePrompt: { voiceMode: mode },
      })).toBe(mode);
    }
    for (const mode of ['shadow_sprint', 'repair_replay']) {
      expect(resolveVoiceModeForTurn({
        activePromptExplicit: true,
        activePrompt: { voiceMode: mode },
      })).toBe(mode);
      expect(source.match(new RegExp(`BILINGUAL_STT_MODES[^\\n]*${mode}`))).toBeNull();
    }
    expect(resolveVoiceModeForTurn({
      activePromptExplicit: false,
      activePrompt: { voiceMode: 'repair_replay' },
    })).toBe('free_talk');
  });
});

describe('Voice V2 generation, playback, and receipts', () => {
  it('flushes an unpunctuated tail at generation_complete before persistence finishes', () => {
    const chunker = createVoiceSentenceChunker({ language: 'zh' });
    expect(chunker.push('我们现在继续练习')).toEqual([]);
    expect(chunker.flush()).toEqual(['我们现在继续练习']);

    const source = voiceSource();
    const generation = source.indexOf("evt.event === 'generation_complete'", source.indexOf("async function streamChatWithSentenceTTSV2"));
    const persisted = source.indexOf("evt.event === 'turn_persisted'", generation);
    const branch = source.slice(generation, persisted);
    expect(generation).toBeGreaterThanOrEqual(0);
    expect(persisted).toBeGreaterThan(generation);
    expect(branch.indexOf('flushGenerationTail()')).toBeLessThan(branch.indexOf('settleGeneration()'));
    expect(source).toContain('await generationReady;\n  await playbackQueue.drain();');
    expect(source).toContain("persistencePump.catch((error) => nonCritical(error, 'voice2.persistenceStream'))");
  });

  it('enqueues receipts without waiting and coalesces them monotonically per turn', async () => {
    let resolveFirst;
    const send = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValue(true);
    const queue = createPlaybackReceiptQueue({ send, retryDelaysMs: [0] });

    const returned = queue.enqueue('conversation|session|turn', {
      heardContent: 'First sentence.',
      playbackState: 'interrupted',
    });
    expect(returned).toBeUndefined();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));

    queue.enqueue('conversation|session|turn', {
      heardContent: 'First sentence. Second sentence.',
      playbackState: 'complete',
    });
    queue.enqueue('conversation|session|turn', {
      heardContent: 'First sentence.',
      playbackState: 'interrupted',
    });
    resolveFirst(true);

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0]).toMatchObject({
      heardContent: 'First sentence. Second sentence.',
      playbackState: 'complete',
    });
    await queue.whenIdle();

    const source = voiceSource();
    const completion = source.slice(source.indexOf('const playbackState = reconcileUnheardVoiceText'), source.indexOf("state.transcripts.push({ role: 'assistant'", source.indexOf('const playbackState = reconcileUnheardVoiceText')));
    expect(completion).toContain("? 'complete' : 'interrupted'");
    expect(completion).toContain('if (turnContext.lowLatencyV2) queuePlayedVoiceReceipt(turnContext, assistantText, playbackState)');
    expect(completion).toContain('else await confirmPlayedVoiceTurn(turnContext, assistantText, playbackState)');
  });

  it('keeps one turn-level WebSocket while synthesizing independent sentence contexts', async () => {
    const sockets = [];
    const sent = [];
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 3;

      constructor(url) {
        this.url = url;
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = new Map();
        sockets.push(this);
        queueMicrotask(() => {
          this.readyState = FakeWebSocket.OPEN;
          this.dispatch('open', {});
        });
      }

      addEventListener(type, listener) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(listener);
      }

      dispatch(type, event) {
        for (const listener of this.listeners.get(type) || []) listener(event);
      }

      send(payload) {
        const message = JSON.parse(payload);
        sent.push(message);
        if (message.flush && message.context_id) {
          queueMicrotask(() => this.dispatch('message', {
            data: JSON.stringify({
              context_id: message.context_id,
              audio: 'AQID',
              is_final: true,
            }),
          }));
        }
      }

      close() { this.readyState = FakeWebSocket.CLOSED; }
    }
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const session = createTtsWebSocketSession({ token: 'single-use', voiceId: 'voice-1' });
    const [first, second] = await Promise.all([
      session.synthesize('Primera frase.', { segmentId: 'segment-1' }),
      session.synthesize('Segunda frase.', { segmentId: 'segment-2' }),
    ]);

    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toContain('/multi-stream-input?');
    expect(sent.filter((entry) => entry.flush).map((entry) => entry.context_id))
      .toEqual(['segment-1', 'segment-2']);
    expect((await first.body.getReader().read()).value).toEqual(new Uint8Array([1, 2, 3]));
    expect((await second.body.getReader().read()).value).toEqual(new Uint8Array([1, 2, 3]));
    session.close();
    expect(sent.at(-1)).toEqual({ close_socket: true });
  });

  it('prepares exactly one sentence ahead and preserves playback order', async () => {
    const events = [];
    const releases = new Map();
    const queue = createSynthesizeAheadQueue({
      prepare: async (item) => {
        events.push(`prepare:${item}`);
        return item;
      },
      play: async (item) => {
        events.push(`play:${item}`);
        await new Promise((resolve) => releases.set(item, resolve));
        events.push(`end:${item}`);
      },
    });

    queue.enqueue('one');
    queue.enqueue('two');
    queue.enqueue('three');
    await vi.waitFor(() => expect(events).toEqual(['prepare:one', 'play:one', 'prepare:two']));
    expect(events).not.toContain('prepare:three');

    releases.get('one')();
    await vi.waitFor(() => expect(events).toContain('play:two'));
    expect(events).toContain('prepare:three');
    releases.get('two')();
    await vi.waitFor(() => expect(events).toContain('play:three'));
    releases.get('three')();
    await queue.drain();

    expect(events.filter((entry) => entry.startsWith('play:')))
      .toEqual(['play:one', 'play:two', 'play:three']);

    const source = voiceSource();
    const v2 = functionBlock(source, 'streamChatWithSentenceTTSV2', 'streamChatWithSentenceTTS');
    expect(v2.match(/createTtsWebSocketSession\(/g)).toHaveLength(1);
    expect(v2).toContain('const playbackQueue = createSynthesizeAheadQueue({');
    expect(v2).toContain('const response = await session.synthesize(segment.text');
    expect(v2).toContain('websocketSession?.close?.()');
  });

  it('gates the first native scaffold to bilingual A0/native input and waits at most 250 ms', () => {
    const source = voiceSource();
    const graceMs = Number(source.match(/const NATIVE_AUDIO_READY_GRACE_MS = (\d+)/)?.[1]);
    expect(graceMs).toBeGreaterThan(0);
    expect(graceMs).toBeLessThanOrEqual(250);

    const v2 = functionBlock(source, 'streamChatWithSentenceTTSV2', 'streamChatWithSentenceTTS');
    expect(v2).toContain('const maySpeakNative = segmentNumber === 1');
    expect(v2).toContain('&& turnContext.bilingualV2');
    expect(v2).toContain("String(turnContext.level).toUpperCase() === 'A0'");
    expect(v2).toContain('baseLanguageCode(turnContext.detectedInputLanguage) === nativeCode');
    expect(v2.indexOf('segment.nativeAudioPromise = eligibility.then'))
      .toBeLessThan(v2.indexOf('playbackQueue.enqueue(segment)'));
    expect(v2).toContain('const nativePrepared = await Promise.race([');
    expect(v2).toContain('delayValue(NATIVE_AUDIO_READY_GRACE_MS, grace)');
    expect(v2).toContain('cancelNativePromise(segment)');
    expect(v2).toContain("return outcome === 'end' && firstAudible && !native");
  });
});

describe('Voice V2 privacy and authoritative handoffs', () => {
  it('invalidates capture before muted callbacks can submit a turn', () => {
    const source = voiceSource();
    const mute = functionBlock(source, 'setMuted', 'handleMoreControlsSelection');
    expect(mute.indexOf('state.muted = nextMuted'))
      .toBeLessThan(mute.indexOf('invalidateCaptureEpoch()'));
    expect(mute.indexOf('invalidateCaptureEpoch()'))
      .toBeLessThan(mute.indexOf('stopVoiceCapture({ discard: true })'));

    const recorded = functionBlock(source, 'handleRecordedSpeech', 'recentChatMessages');
    expect(recorded.match(/captureEpochIsCurrent\(epoch\)/g)?.length || 0).toBeGreaterThanOrEqual(2);
    expect(recorded.indexOf('if (!captureEpochIsCurrent(epoch)) return'))
      .toBeLessThan(recorded.indexOf('transcribeRecordedBlob(blob, controller.signal)'));
    expect(recorded.indexOf('if (!stillCurrent()) return'))
      .toBeLessThan(recorded.indexOf('runVoiceTurn(text'));
  });

  it('awaits authoritative rollback before rearming the old language and fails closed when ambiguous', () => {
    const source = voiceSource();
    const switching = functionBlock(source, 'switchLiveLanguage', 'applyPersonaSelection');
    const rollback = switching.indexOf('const rollback = await switchLearnerTargetLanguage(previous.language');
    const restore = switching.indexOf('restoreLanguageState(root, previous)');
    expect(rollback).toBeGreaterThanOrEqual(0);
    expect(restore).toBeGreaterThan(rollback);
    expect(switching).toContain('authoritativePrefs = await loadLearnerProfilePrefs({ timeoutMs: 8000, force: true })');
    expect(switching).toContain('failClosedLanguageSwitch(');

    const failedClosed = functionBlock(source, 'failClosedLanguageSwitch', 'switchLiveLanguage');
    expect(failedClosed).toContain('cleanup()');
    expect(failedClosed).toContain("setStatus(t('voice2.tapToReconnect')");
    expect(failedClosed).not.toContain('startVoiceCapture()');

    const disconnected = functionBlock(source, 'setLanguage', 'applyTargetLanguageAttrs');
    expect(disconnected).toContain('authoritativePrefs = await loadLearnerProfilePrefs({ timeoutMs: 8000, force: true })');
    expect(disconnected).toContain('const rollback = await switchLearnerTargetLanguage(previous.language');
    expect(disconnected).toContain('applyAuthoritativeDisconnectedLanguage(root, authoritativePrefs, previous)');
    expect(disconnected).toContain('state.languageSwitchNeedsReconcile = true');

    const connecting = functionBlock(source, 'connect', 'completeVoiceSession');
    expect(connecting).toContain('if (state.languageSwitchNeedsReconcile)');
    expect(connecting).toContain('const authoritativePrefs = await loadLearnerProfilePrefs({ timeoutMs: 8000, force: true })');
  });

  it('detaches a committed live language switch from the old lesson attempt and restores rollback state', () => {
    const detached = detachCourseBindingV3({
      targetLanguage: 'en',
      nativeLanguage: 'es',
      level: 'A1',
      chapterId: 'en-es:a1:routines',
      topicId: 'en-es:a1:routines:daily-life',
      lessonId: 'en-es:a1:routines:lesson:01',
      contentId: 'en-es:a1:routines:content:01',
      contentVersion: '3.3.0',
      questStep: 'transfer',
      courseRunId: 'en-es:a1:routines:run:01',
      source: 'lesson',
      dialect: 'standard',
      script: 'latin',
      returnTo: '#lesson?lessonId=en-es%3Aa1%3Aroutines%3Alesson%3A01',
      canDoId: 'en-es:a1:routines:can-do:01',
      outcomeId: 'en-es:a1:routines:outcome:01',
      missionId: 'en-es:a1:routines:mission:01',
    }, {
      targetLanguage: 'fr',
      nativeLanguage: 'es',
      level: 'A1',
      source: 'voice',
    });
    expect(detached).toEqual({
      targetLanguage: 'fr',
      nativeLanguage: 'es',
      level: 'A1',
      source: 'voice',
    });

    const source = voiceSource();
    const restarting = functionBlock(source, 'restartVoiceLessonAttempt', 'ensureVoiceLessonAttempt');
    const restartCall = restarting.indexOf('return ensureVoiceLessonAttempt()');
    expect(restartCall).toBeGreaterThanOrEqual(0);
    expect(restarting.indexOf('state.lessonAttemptPromise = null')).toBeGreaterThanOrEqual(0);
    expect(restarting.indexOf('state.lessonAttempt = null')).toBeGreaterThanOrEqual(0);
    expect(restarting.indexOf('state.lessonAttemptPromise = null')).toBeLessThan(restartCall);
    expect(restarting.indexOf('state.lessonAttempt = null')).toBeLessThan(restartCall);

    const ensuring = functionBlock(source, 'ensureVoiceLessonAttempt', 'gradeVoiceLessonExercise');
    expect(ensuring).toContain('state.lessonAttemptPromise === lessonAttemptPromise');
    expect(ensuring).toContain('body: voiceLessonRequestBody(attemptContext)');

    const snapshot = functionBlock(source, 'snapshotLanguageState', 'restoreLanguageState');
    expect(snapshot).toContain('lessonAttemptPromise: state.lessonAttemptPromise');
    expect(snapshot).toContain('lessonAttempt: state.lessonAttempt');
    const restore = functionBlock(source, 'restoreLanguageState', 'applyAuthoritativeDisconnectedLanguage');
    expect(restore).toContain('state.lessonAttemptPromise = snapshot.lessonAttemptPromise');
    expect(restore).toContain('state.lessonAttempt = snapshot.lessonAttempt');

    const switching = functionBlock(source, 'switchLiveLanguage', 'applyPersonaSelection');
    const committed = switching.indexOf('serverCommitted = true');
    const detachedContext = switching.indexOf('state.courseContext = detachCourseBindingV3(previous.courseContext');
    const restarted = switching.indexOf('beginVoiceSessionProgress({ restartLessonAttempt: true })');
    const capture = switching.indexOf("if (!startVoiceCapture()) throw new Error('language_switch_capture_failed')");
    expect(detachedContext).toBeGreaterThan(committed);
    expect(restarted).toBeGreaterThan(detachedContext);
    expect(restarted).toBeLessThan(capture);
    expect(switching).not.toContain('state.courseContext = mergeCourseContextV3(previous.courseContext');
    expect(switching).toContain('courseContext: previous.courseContext');
    expect(switching).toContain('lessonAttemptPromise: previous.lessonAttemptPromise');
    expect(switching.indexOf('completeVoiceSession(segmentSnapshot)')).toBeGreaterThan(capture);

    const failedClosed = functionBlock(source, 'failClosedLanguageSwitch', 'switchLiveLanguage');
    expect(failedClosed).toContain('authoritativeLanguage === previous.language');
    expect(failedClosed).toContain(': detachCourseBindingV3(previous.courseContext');
  });

  it('reuses the user-unlocked AudioContext for every microphone capture path', () => {
    const source = voiceSource();
    const realtime = functionBlock(source, 'startRealtimeVoiceCapture', 'reconcileVoiceCaptureAfterRollout');
    const fallback = functionBlock(source, 'startFallbackVoiceCapture', 'stopVoiceCapture');
    expect(realtime).toContain('audioContext: state.audioContext');
    expect(fallback).toContain('audioContext: state.audioContext');
    expect(fallback).toContain("throw new Error('voice_audio_context_not_running')");
  });

  it('uses the unlocked shared AudioContext for tutor analysis and fails open when it is not running', () => {
    const source = voiceSource();
    const release = functionBlock(source, 'releaseRemoteAnalyserBinding', 'attachAnalyserToAudioElement');
    const analyser = functionBlock(source, 'attachAnalyserToAudioElement', 'attachInputAnalyser');
    const audioCleanup = functionBlock(source, 'releaseAudioCleanup', 'bindActiveAudio');
    const cleanup = functionBlock(source, 'cleanup', 'refreshLanguageControls');

    expect(analyser).toContain('const ctx = state?.audioContext');
    expect(analyser).toContain("ctx.state !== 'running'");
    expect(analyser.indexOf("ctx.state !== 'running'"))
      .toBeLessThan(analyser.indexOf('ctx.createMediaElementSource(audioEl)'));
    expect(analyser).not.toContain('new (window.AudioContext');
    expect(analyser).not.toContain('ctx.resume');
    expect(analyser).toContain('src.connect(ctx.destination)');
    expect(release).not.toContain('.close(');
    expect(audioCleanup).toContain('releaseRemoteAnalyserBinding()');
    expect(cleanup.indexOf('releaseRemoteAnalyserBinding()'))
      .toBeLessThan(cleanup.indexOf('state.audioContext.close()'));
  });

  it('renders the local summary immediately and marks only authoritative lesson completion', () => {
    const source = voiceSource();
    const ending = functionBlock(source, 'endSession', 'cleanup');
    expect(ending.indexOf('showSummary();')).toBeGreaterThanOrEqual(0);
    expect(ending).not.toContain('await completionPromise');
    expect(ending).toContain('remoteCompletionPromise.then');
    expect(ending).toContain("voiceResult: 'completed'");
    expect(ending).toContain("voiceResult: evidence?.needsRepair ? 'repair' : 'partial'");
    expect(ending).toContain('upgradedPhrase: state.upgradedPhrase ||');
    expect(ending).not.toContain('upgradedPhrase: encodeURIComponent');
  });
});

describe('Voice V2 latency telemetry privacy', () => {
  it('allows one summary event while dropping transcript and identity-shaped metadata', () => {
    expect(isAllowedAnalyticsEvent('voice2_latency_summary')).toBe(true);

    const sanitized = sanitizeAnalyticsMeta({
      stt_ms: 150,
      model_ms: 900,
      first_audio_ms: 1800,
      max_gap_ms: 120,
      audio_end_ms: 4200,
      microphone_rearmed_ms: 4300,
      language: 'es',
      level: 'A0',
      transport: 'websocket',
      stt_mode: 'realtime',
      low_latency_v2: true,
      bilingual_v2: true,
      transcript: 'private learner words',
      text: 'private tutor words',
      conversationId: 'private-conversation',
      uid: 'private-user',
    });

    expect(sanitized).toMatchObject({
      stt_ms: '150',
      model_ms: '900',
      first_audio_ms: '1800',
      max_gap_ms: '120',
      audio_end_ms: '4200',
      microphone_rearmed_ms: '4300',
      language: 'es',
      level: 'A0',
      transport: 'websocket',
      stt_mode: 'realtime',
      low_latency_v2: 'true',
      bilingual_v2: 'true',
    });
    expect(sanitized).not.toHaveProperty('transcript');
    expect(sanitized).not.toHaveProperty('text');
    expect(sanitized).not.toHaveProperty('conversationId');
    expect(sanitized).not.toHaveProperty('uid');
    expect(JSON.stringify(sanitized)).not.toContain('private');

    const source = voiceSource();
    const telemetry = functionBlock(source, 'emitLatencySummary', 'markRecognizerActive');
    expect(telemetry.match(/trackEvent\('voice2_latency_summary'/g)).toHaveLength(1);
    expect(telemetry).toContain('...metrics');
    expect(telemetry).toContain('language: pending.turnContext.language');
    expect(telemetry).toContain('transport: pending.transport');
    expect(telemetry).not.toMatch(/transcript|content|heardContent|generatedText/);
  });
});
