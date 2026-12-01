import { afterEach, describe, expect, it, vi } from 'vitest';
import { boundedProviderStream } from '../lib/provider-stream.js';

afterEach(() => vi.useRealTimers());

describe('bounded provider body ownership', () => {
  it('cancels a pending silent read and clears timers at the idle deadline', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const abort = vi.fn();
    const cleanup = vi.fn();
    const stream = boundedProviderStream(new ReadableStream({ cancel }), {
      idleMs: 100, totalMs: 500, abort, onCleanup: cleanup,
    });
    const read = stream.getReader().read();
    const rejected = expect(read).rejects.toThrow('provider_stream_idle_timeout');
    await vi.advanceTimersByTimeAsync(100);
    await rejected;
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('propagates client cancellation while waiting for the next provider chunk', async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const stream = boundedProviderStream(new ReadableStream({ cancel }), { signal: controller.signal });
    const read = stream.getReader().read();
    controller.abort(new DOMException('Stopped', 'AbortError'));
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('preserves byte order across fragmented multilingual UTF-8 and finishes without aborting', async () => {
    const encoded = new TextEncoder().encode('data: {"delta":"你好 مرحبًا"}\n\ndata: [DONE]\n\n');
    const abort = vi.fn();
    const cleanup = vi.fn();
    const stream = boundedProviderStream(new ReadableStream({ start(controller) {
      for (let i = 0; i < encoded.length; i += 3) controller.enqueue(encoded.slice(i, i + 3));
      controller.close();
    } }), { abort, onCleanup: cleanup });
    expect(await new Response(stream).text()).toBe(new TextDecoder().decode(encoded));
    expect(abort).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('enforces total duration even while an upstream emits keepalive chunks', async () => {
    vi.useFakeTimers();
    let source;
    const cancel = vi.fn();
    const stream = boundedProviderStream(new ReadableStream({ start(c) { source = c; }, cancel }), {
      idleMs: 100, totalMs: 250,
    });
    const reader = stream.getReader();
    for (let i = 0; i < 3; i += 1) {
      source.enqueue(new TextEncoder().encode(':ping\n\n'));
      await reader.read();
      await vi.advanceTimersByTimeAsync(80);
    }
    const rejected = expect(reader.read()).rejects.toThrow('provider_stream_total_timeout');
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('downstream cancellation stops the upstream once without reporting an error', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const abort = vi.fn();
    const stream = boundedProviderStream(new ReadableStream({ cancel }), { abort });
    await stream.cancel('stop');
    expect(cancel).toHaveBeenCalledExactlyOnceWith('stop');
    expect(abort).toHaveBeenCalledExactlyOnceWith('stop');
    expect(vi.getTimerCount()).toBe(0);
  });
});
