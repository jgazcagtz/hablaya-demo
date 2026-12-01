// Own the upstream body until EOF, cancellation, or a bounded stall. Provider
// headers are not proof that tokens will follow. Always cancel the source when
// the downstream disappears, including while a read is pending.
export function boundedProviderStream(source, { signal, abort, idleMs = 8000, totalMs = 45000, onCleanup } = {}) {
  const reader = source.getReader();
  let finished = false;
  let idleTimer;
  let totalTimer;
  let output;
  const cleanup = () => {
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
    signal?.removeEventListener('abort', onAbort);
    onCleanup?.();
  };
  const stop = (reason, error = true) => {
    if (finished) return;
    finished = true;
    cleanup();
    // Cancel first: abort may synchronously notify this same stream.
    Promise.resolve(reader.cancel(reason)).catch(() => {});
    abort?.(reason);
    if (error) output.error(reason instanceof Error ? reason : new DOMException('Aborted', 'AbortError'));
  };
  const onAbort = () => stop(signal.reason);
  const armIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => stop(new Error('provider_stream_idle_timeout')), idleMs);
    idleTimer?.unref?.();
  };
  return new ReadableStream({
    start(controller) {
      output = controller;
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener('abort', onAbort, { once: true });
      armIdle();
      totalTimer = setTimeout(() => stop(new Error('provider_stream_total_timeout')), totalMs);
      totalTimer?.unref?.();
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (finished) return;
        if (done) {
          finished = true;
          cleanup();
          reader.releaseLock();
          controller.close();
          return;
        }
        armIdle();
        controller.enqueue(value);
      } catch (error) {
        if (!finished) stop(error);
      }
    },
    cancel(reason) { stop(reason, false); },
  });
}

// Pass-through wrapper that watches an SSE body for the final usage frame.
// DeepSeek reports token usage on streamed calls only when the request sets
// stream_options.include_usage — the usage object then arrives on the last
// data: frame before [DONE]. Bytes flow through untouched; we only parse
// complete lines and remember the newest usage object. onUsage fires exactly
// once when the stream ends cleanly (or is cancelled after usage was seen);
// no usage frame means onUsage receives null (request counted, tokens
// unknown — surfaced by the daily cost report instead of guessed).
const SSE_TAIL_BUFFER_MAX = 64 * 1024;

export function createUsageCapturingStream(source, onUsage) {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let usage = null;
  let emitted = false;
  const emit = () => {
    if (emitted) return;
    emitted = true;
    try { onUsage(usage); } catch { /* telemetry must never break the stream */ }
  };
  const scanCompleteLines = () => {
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      const match = /^data:\s*(.*)$/.exec(line);
      if (match && match[1] && match[1] !== '[DONE]') {
        try {
          const frame = JSON.parse(match[1]);
          if (frame && typeof frame === 'object' && frame.usage) usage = frame.usage;
        } catch { /* partial/non-JSON frame — ignore */ }
      }
      newline = buffer.indexOf('\n');
    }
    // Keep only the tail: usage rides the final frames, never the head.
    if (buffer.length > SSE_TAIL_BUFFER_MAX) buffer = buffer.slice(-SSE_TAIL_BUFFER_MAX);
  };
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          reader.releaseLock();
          emit();
          controller.close();
          return;
        }
        if (value?.length) {
          buffer += decoder.decode(value, { stream: true });
          scanCompleteLines();
        }
        controller.enqueue(value);
      } catch (error) {
        emit();
        controller.error(error);
      }
    },
    cancel(reason) {
      emit();
      return reader.cancel(reason);
    },
  });
}
