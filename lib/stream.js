// SSE helpers shared between Edge routes.

export function sseHeaders(extra = {}) {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...extra,
  };
}

export function sseFrame(obj) {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

const ENC = new TextEncoder();
const EVENT_BOUNDARY_RE = /\r\n\r\n|\n\n|\r\r/;

function nextEventFrame(buffer) {
  const match = EVENT_BOUNDARY_RE.exec(buffer);
  if (!match) return null;
  return {
    frame: buffer.slice(0, match.index).trim(),
    rest: buffer.slice(match.index + match[0].length),
  };
}

// Parse chat-completion SSE chunks coming from a provider, emit delta tokens.
// Returns a TransformStream<Uint8Array, Uint8Array> that outputs SSE frames
// of shape `data: {"delta":"..."}` and a final `data: [DONE]`.
//
// Backpressure: when `controller.desiredSize` drops to <= 0 the consumer is
// behind. We yield a microtask before enqueueing more so the readable side
// has a chance to drain — without this, a slow client (gray-network mobile)
// can let the queue grow unboundedly while a fast provider streams tokens.
async function maybeYield(controller) {
  if (controller.desiredSize !== null && controller.desiredSize <= 0) {
    await new Promise((r) => queueMicrotask(r));
  }
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

function deltaFromSnapshot(candidate, alreadyEmittedText) {
  const text = String(candidate || '');
  const emitted = String(alreadyEmittedText || '');
  if (!text) return '';
  if (!emitted) return text;
  if (text === emitted) return '';
  if (text.startsWith(emitted)) return text.slice(emitted.length);
  return text;
}

function extractDelta(json, alreadyEmittedText) {
  const choice = json?.choices?.[0] || {};
  const standardDelta = choice.delta?.content;
  if (typeof standardDelta === 'string' && standardDelta) return { delta: standardDelta };

  // Some OpenAI-compatible providers can return a final message-ish payload on
  // a stream endpoint. Treat that as a fallback only before we have emitted
  // token deltas, so a final full message cannot duplicate an existing stream.
  let fallback = '';
  if (!alreadyEmittedText) {
    fallback = firstString(choice.message?.content, choice.text, json?.delta, json?.content, json?.text);
  } else {
    fallback = firstString(choice.text, json?.delta, json?.content, json?.text);
  }
  if (fallback) return { delta: deltaFromSnapshot(fallback, alreadyEmittedText) };

  const reasoning = firstString(
    choice.delta?.reasoning,
    choice.delta?.reasoning_content,
    choice.message?.reasoning,
    choice.message?.reasoning_content,
    choice.reasoning,
    choice.reasoning_content,
    json?.reasoning,
    json?.reasoning_content,
  );
  return reasoning
    ? { delta: '', reasoningOnly: true, reasoningChars: reasoning.length }
    : { delta: '' };
}

export function makeProviderToClientTransform({
  onText,
  emitDone: shouldEmitDone = true,
  onStats,
  onRawText,
  normalizeText,
  streamNormalizer,
} = {}) {
  let buffer = '';
  let rawFull = '';
  let full = '';
  let doneSent = false;
  const decoder = new TextDecoder();
  const stats = {
    events: 0,
    dataLines: 0,
    jsonFrames: 0,
    deltaFrames: 0,
    emptyFrames: 0,
    reasoningFrames: 0,
    reasoningChars: 0,
    parseErrors: 0,
    doneFrames: 0,
  };

  function emitClientDelta(controller, delta) {
    if (!delta) return;
    stats.deltaFrames += 1;
    onText?.(full);
    controller.enqueue(ENC.encode(sseFrame({ delta })));
  }

  function emitDone(controller) {
    if (doneSent) return;
    if (streamNormalizer && typeof streamNormalizer.flush === 'function') {
      const finalDelta = String(streamNormalizer.flush() || '');
      full = typeof streamNormalizer.text === 'function'
        ? String(streamNormalizer.text() || '')
        : full + finalDelta;
      emitClientDelta(controller, finalDelta);
    }
    doneSent = true;
    onText?.(full);
    onStats?.({ ...stats, chars: full.length });
    if (!shouldEmitDone) return;
    controller.enqueue(ENC.encode(sseFrame({ done: true })));
    controller.enqueue(ENC.encode('data: [DONE]\n\n'));
  }

  async function processEvent(evt, controller) {
    if (!evt) return;
    stats.events += 1;
    // Lines: `data: {...}`. SSE permits LF, CRLF, and CR separators.
    for (const line of evt.split(/\r\n|\n|\r/)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      stats.dataLines += 1;
      if (data === '[DONE]') {
        stats.doneFrames += 1;
        await maybeYield(controller);
        emitDone(controller);
        return;
      }
      try {
        const json = JSON.parse(data);
        stats.jsonFrames += 1;
        const extracted = extractDelta(json, rawFull);
        if (extracted.delta) {
          rawFull += extracted.delta;
          onRawText?.(rawFull);
          let clientDelta = '';
          if (streamNormalizer && typeof streamNormalizer.push === 'function') {
            clientDelta = String(streamNormalizer.push(extracted.delta) || '');
            full = typeof streamNormalizer.text === 'function'
              ? String(streamNormalizer.text() || '')
              : full + clientDelta;
          } else {
            const nextFull = typeof normalizeText === 'function'
              ? String(normalizeText(rawFull) || '')
              : rawFull;
            clientDelta = nextFull.startsWith(full)
              ? nextFull.slice(full.length)
              : nextFull;
            full = nextFull;
          }
          if (!clientDelta) {
            stats.emptyFrames += 1;
            continue;
          }
          await maybeYield(controller);
          emitClientDelta(controller, clientDelta);
        } else {
          if (extracted.reasoningOnly) {
            stats.reasoningFrames += 1;
            stats.reasoningChars += extracted.reasoningChars || 0;
          }
          stats.emptyFrames += 1;
        }
      } catch {
        stats.parseErrors += 1;
      }
    }
  }

  return new TransformStream({
    async transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      let next;
      while ((next = nextEventFrame(buffer))) {
        buffer = next.rest;
        await processEvent(next.frame, controller);
      }
    },
    async flush(controller) {
      buffer += decoder.decode();
      const tail = buffer.trim();
      if (tail) await processEvent(tail, controller);
      emitDone(controller);
    },
  });
}

export function sseEncodeEvent(obj) { return ENC.encode(sseFrame(obj)); }
