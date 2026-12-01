// SSE consumer for /api/chat-style streams.
// Yields parsed events via async iterator. Stops on `[DONE]` or stream end.
//
// Watchdog: if no chunk arrives for `idleTimeoutMs` (default 30s) the reader
// is cancelled and an `Error('stream_idle_timeout')` is thrown. Without this,
// a stalled connection (network gray-failure, dropped TCP) leaves the chat
// UI spinning forever and the user has no way to recover except a refresh.

const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
const EVENT_BOUNDARY_RE = /\r\n\r\n|\n\n|\r\r/;

export class StreamIdleTimeoutError extends Error {
  constructor() {
    super('stream_idle_timeout');
    this.name = 'StreamIdleTimeoutError';
    this.code = 'stream_idle_timeout';
  }
}

function nextEventFrame(buffer) {
  const match = EVENT_BOUNDARY_RE.exec(buffer);
  if (!match) return null;
  return {
    frame: buffer.slice(0, match.index).trim(),
    rest: buffer.slice(match.index + match[0].length),
  };
}

function parseEventFrame(evt) {
  const items = [];
  if (!evt) return { items, done: false };
  for (const line of evt.split(/\r\n|\n|\r/)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data) continue;
    if (data === '[DONE]') return { items, done: true };
    try { items.push(JSON.parse(data)); } catch { /* ignore */ }
  }
  return { items, done: false };
}

export async function* sseEvents(response, { idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS } = {}) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let timer = null;
  let timedOut = false;
  const armWatchdog = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      reader.cancel('stream_idle_timeout').catch(() => {});
    }, idleTimeoutMs);
  };
  try {
    armWatchdog();
    while (true) {
      const { value, done } = await reader.read();
      if (timedOut) throw new StreamIdleTimeoutError();
      if (done) break;
      armWatchdog();
      buf += decoder.decode(value, { stream: true });
      let next;
      while ((next = nextEventFrame(buf))) {
        buf = next.rest;
        const parsed = parseEventFrame(next.frame);
        for (const item of parsed.items) yield item;
        if (parsed.done) return;
      }
    }
    buf += decoder.decode();
    const tail = buf.trim();
    if (tail) {
      const parsed = parseEventFrame(tail);
      for (const item of parsed.items) yield item;
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}
