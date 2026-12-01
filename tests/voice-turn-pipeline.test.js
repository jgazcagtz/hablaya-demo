import { describe, expect, it, vi } from 'vitest';
import {
  createAudioWatchdogs,
  createPlaybackReceiptQueue,
  createSynthesizeAheadQueue,
  createVoiceLatencyTracker,
  createVoiceSentenceChunker,
  createVoiceSpeechSegment,
} from '../app/lib/voiceTurnPipeline.js';

describe('Voice turn pipeline', () => {
  it('segments Arabic, Devanagari, CJK and full-width punctuation across chunks', () => {
    const chunker = createVoiceSentenceChunker({ language: 'ar' });
    expect(chunker.push('مرحبا كيف ')).toEqual([]);
    expect(chunker.push('حالك؟ التالي')).toEqual(['مرحبا كيف حالك؟ ']);
    expect(chunker.push('。 फिर मिलेंगे।')).toEqual(['التالي。 ', 'फिर मिलेंगे।']);
    expect(chunker.flush()).toEqual([]);
  });

  it('flushes an unpunctuated generation tail immediately on completion', () => {
    const chunker = createVoiceSentenceChunker({ language: 'ja' });
    expect(chunker.push('次の文はまだ終わっていません')).toEqual([]);
    expect(chunker.flush()).toEqual(['次の文はまだ終わっていません']);
  });

  it('splits adjacent CJK sentences without Intl.Segmenter or whitespace', () => {
    const originalSegmenter = Intl.Segmenter;
    Object.defineProperty(Intl, 'Segmenter', { configurable: true, value: undefined });
    try {
      const chunker = createVoiceSentenceChunker({ language: 'zh' });
      expect(chunker.push('\u4f60\u597d\u3002\u4e16\u754c\uff01\u518d\u89c1')).toEqual([
        '\u4f60\u597d\u3002',
        '\u4e16\u754c\uff01',
      ]);
      expect(chunker.flush()).toEqual(['\u518d\u89c1']);
    } finally {
      Object.defineProperty(Intl, 'Segmenter', { configurable: true, value: originalSegmenter });
    }
  });

  it('creates the internal speech-segment contract', () => {
    expect(createVoiceSpeechSegment({ id: 's1', text: 'Hola', language: 'es' })).toEqual({
      id: 's1', text: 'Hola', language: 'es', kind: 'target',
    });
  });

  it('prepares one sentence ahead while preserving playback order', async () => {
    const events = [];
    const release = new Map();
    const queue = createSynthesizeAheadQueue({
      prepare: async (item) => {
        events.push(`prepare:${item}`);
        return item;
      },
      play: async (value) => {
        events.push(`play:${value}`);
        await new Promise((resolve) => release.set(value, resolve));
        events.push(`end:${value}`);
      },
    });

    queue.enqueue('one');
    queue.enqueue('two');
    queue.enqueue('three');
    await vi.waitFor(() => expect(events).toEqual(['prepare:one', 'play:one', 'prepare:two']));
    expect(events).not.toContain('prepare:three');
    release.get('one')();
    await vi.waitFor(() => expect(events).toContain('play:two'));
    expect(events).toContain('prepare:three');
    release.get('two')();
    await vi.waitFor(() => expect(events).toContain('play:three'));
    release.get('three')();
    await queue.drain();
    expect(events.filter((event) => event.startsWith('play:'))).toEqual(['play:one', 'play:two', 'play:three']);
  });

  it('can disable synthesis lookahead for the bilingual-only variant', async () => {
    const events = [];
    let releaseFirst;
    const queue = createSynthesizeAheadQueue({
      lookahead: false,
      prepare: async (item) => {
        events.push(`prepare:${item}`);
        return item;
      },
      play: async (value) => {
        events.push(`play:${value}`);
        if (value === 'one') await new Promise((resolve) => { releaseFirst = resolve; });
      },
    });

    queue.enqueue('one');
    queue.enqueue('two');
    await vi.waitFor(() => expect(events).toEqual(['prepare:one', 'play:one']));
    expect(events).not.toContain('prepare:two');
    releaseFirst();
    await queue.drain();
    expect(events).toEqual(['prepare:one', 'play:one', 'prepare:two', 'play:two']);
  });

  it('cancels prepared lookahead audio on interruption', async () => {
    const cancelled = [];
    let releaseFirst;
    const queue = createSynthesizeAheadQueue({
      prepare: async (item) => ({ item }),
      play: async (value) => {
        if (value.item === 'one') await new Promise((resolve) => { releaseFirst = resolve; });
      },
      cancelPrepared: async (value) => cancelled.push(value.item),
    });
    queue.enqueue('one');
    queue.enqueue('two');
    await vi.waitFor(() => expect(releaseFirst).toBeTypeOf('function'));
    await vi.waitFor(() => expect(cancelled).toEqual([]));
    queue.cancel();
    releaseFirst();
    await queue.drain();
    expect(cancelled).toContain('two');
  });

  it('coalesces receipts so text and terminal state never regress', async () => {
    const pending = [];
    const send = vi.fn((value) => new Promise((resolve) => pending.push({ value, resolve })));
    const receipts = createPlaybackReceiptQueue({ send, retryDelaysMs: [0] });
    receipts.enqueue('turn-1', { heardContent: 'Hello', playbackState: 'interrupted' });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    receipts.enqueue('turn-1', { heardContent: 'Hello world', playbackState: 'complete' });
    receipts.enqueue('turn-1', { heardContent: 'Hello', playbackState: 'interrupted' });
    pending.shift().resolve();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0]).toMatchObject({ heardContent: 'Hello world', playbackState: 'complete' });
    pending.shift().resolve();
    await receipts.whenIdle();
    receipts.enqueue('turn-1', { heardContent: 'Hello', playbackState: 'interrupted' });
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not start the playback watchdog until audio is audible', () => {
    vi.useFakeTimers();
    const first = vi.fn();
    const playback = vi.fn();
    const watchdogs = createAudioWatchdogs({
      firstAudioTimeoutMs: 100,
      playbackTimeoutMs: 200,
      onFirstAudioTimeout: first,
      onPlaybackTimeout: playback,
    });
    watchdogs.start();
    vi.advanceTimersByTime(90);
    expect(first).not.toHaveBeenCalled();
    watchdogs.markAudible();
    vi.advanceTimersByTime(110);
    expect(first).not.toHaveBeenCalled();
    expect(playback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(90);
    expect(playback).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('does not restart a fully exhausted receipt retry budget', async () => {
    const send = vi.fn().mockRejectedValue(new Error('offline'));
    const onError = vi.fn();
    const receipts = createPlaybackReceiptQueue({ send, retryDelaysMs: [0], onError });
    receipts.enqueue('turn-failed', { heardContent: 'Hello', playbackState: 'interrupted' });
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    await Promise.resolve();
    await Promise.resolve();
    expect(send).toHaveBeenCalledOnce();
    receipts.dispose();
  });

  it('summarizes latency without accepting transcript content', () => {
    let now = 1_000;
    const tracker = createVoiceLatencyTracker({ now: () => now, startedAt: now });
    tracker.markStt({ speechEndedAt: 900, committedAt: 1_050 });
    now = 1_200; tracker.markModelComplete();
    now = 1_300; tracker.markFirstAudible();
    now = 1_500; tracker.markAudioEnd();
    now = 1_620; tracker.markFirstAudible();
    now = 1_800; tracker.markAudioEnd();
    now = 1_900; tracker.markMicrophoneRearmed();
    expect(tracker.summary()).toEqual({
      stt_ms: 150,
      committed_to_audio_ms: 250,
      microphone_rearm_delay_ms: 100,
      model_ms: 200,
      first_audio_ms: 300,
      max_gap_ms: 120,
      audio_end_ms: 800,
      microphone_rearmed_ms: 900,
    });
    expect(JSON.stringify(tracker.summary())).not.toContain('transcript');
  });
});
