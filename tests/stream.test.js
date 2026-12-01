import { describe, expect, it } from 'vitest';

import { sseEvents } from '../app/lib/stream.js';
import { makeProviderToClientTransform } from '../lib/stream.js';
import { createAssistantTextStreamNormalizer } from '../lib/text-normalize.js';

const enc = new TextEncoder();

function textStream(text) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode(text));
      controller.close();
    },
  });
}

async function readStreamText(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

describe('SSE stream parsing', () => {
  it('bridges CRLF provider events into client deltas', async () => {
    let fullText = '';
    const provider = [
      'data: {"choices":[{"delta":{"content":"Hola"}}]}',
      'data: {"choices":[{"delta":{"content":" tutor"}}]}',
      'data: [DONE]',
      '',
    ].join('\r\n\r\n');

    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({ onText: (text) => { fullText = text; } })));

    expect(out).toContain('"delta":"Hola"');
    expect(out).toContain('"delta":" tutor"');
    expect(out).toContain('data: [DONE]');
    expect(fullText).toBe('Hola tutor');
  });

  it('does not drop a final provider event when the trailing blank line is missing', async () => {
    let fullText = '';
    const provider = 'data: {"choices":[{"delta":{"content":"Still here"}}]}';

    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({ onText: (text) => { fullText = text; } })));

    expect(out).toContain('"delta":"Still here"');
    expect(out).toContain('data: [DONE]');
    expect(fullText).toBe('Still here');
  });

  it('accepts message-shaped provider payloads when no token deltas arrived', async () => {
    let fullText = '';
    const provider = [
      'data: {"choices":[{"message":{"content":"Recovered tutor line."}}]}',
      'data: [DONE]',
      '',
    ].join('\n\n');

    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({ onText: (text) => { fullText = text; } })));

    expect(out).toContain('"delta":"Recovered tutor line."');
    expect(out).toContain('data: [DONE]');
    expect(fullText).toBe('Recovered tutor line.');
  });

  it('does not repeat a final full-text snapshot after token deltas', async () => {
    let fullText = '';
    const provider = [
      'data: {"choices":[{"delta":{"content":"Hola"}}]}',
      'data: {"choices":[{"delta":{"content":" tutor"}}]}',
      'data: {"choices":[{"text":"Hola tutor"}]}',
      'data: [DONE]',
      '',
    ].join('\n\n');

    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({ onText: (text) => { fullText = text; } })));

    expect(out.match(/"delta":/g)).toHaveLength(2);
    expect(out).toContain('"delta":"Hola"');
    expect(out).toContain('"delta":" tutor"');
    expect(fullText).toBe('Hola tutor');
  });

  it('can defer the client done marker for route-level recovery', async () => {
    let fullText = '';
    let stats = null;
    const provider = [
      'data: {"choices":[{"delta":{"content":"Hola"}}]}',
      'data: [DONE]',
      '',
    ].join('\n\n');

    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({
        emitDone: false,
        onText: (text) => { fullText = text; },
        onStats: (nextStats) => { stats = nextStats; },
      })));

    expect(out).toContain('"delta":"Hola"');
    expect(out).not.toContain('data: [DONE]');
    expect(fullText).toBe('Hola');
    expect(stats).toMatchObject({ dataLines: 2, deltaFrames: 1, doneFrames: 1, chars: 4 });
  });

  it('tracks reasoning-only provider frames without emitting them as speech', async () => {
    let fullText = '';
    let stats = null;
    const provider = [
      'data: {"choices":[{"delta":{"reasoning":"Thinking silently."}}]}',
      'data: {"choices":[{"delta":{"reasoning_content":"Still thinking."}}]}',
      'data: [DONE]',
      '',
    ].join('\n\n');

    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({
        emitDone: false,
        onText: (text) => { fullText = text; },
        onStats: (nextStats) => { stats = nextStats; },
      })));

    expect(out).not.toContain('Thinking silently');
    expect(out).not.toContain('"delta"');
    expect(fullText).toBe('');
    expect(stats).toMatchObject({
      deltaFrames: 0,
      reasoningFrames: 2,
      reasoningChars: 'Thinking silently.'.length + 'Still thinking.'.length,
      emptyFrames: 2,
      chars: 0,
    });
  });

  it('can normalize provider text before emitting client caption deltas', async () => {
    let fullText = '';
    const provider = [
      'data: {"choices":[{"delta":{"content":"Hola $%&"}}]}',
      'data: {"choices":[{"delta":{"content":" mundo"}}]}',
      'data: [DONE]',
      '',
    ].join('\n\n');

    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({
        normalizeText: (text) => text.replace(/(^|\s)[$%&]{2,}(?=$|\s)/g, '$1').replace(/\s{2,}/g, ' '),
        onText: (text) => { fullText = text; },
      })));

    expect(out).not.toContain('$%&');
    expect(out).toContain('"delta":"Hola "');
    expect(out).toContain('"delta":"mundo"');
    expect(fullText).toBe('Hola mundo');
  });

  it('never duplicates text when removable garbage is split across chunks', async () => {
    let fullText = '';
    const provider = [
      'data: {"choices":[{"delta":{"content":"Hola #"}}]}',
      'data: {"choices":[{"delta":{"content":"$%& mundo"}}]}',
      'data: [DONE]',
      '',
    ].join('\n\n');

    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({
        streamNormalizer: createAssistantTextStreamNormalizer({ surface: 'speech' }),
        onText: (text) => { fullText = text; },
      })));

    const deltas = [...out.matchAll(/data: (\{[^\r\n]*\})/g)]
      .map((match) => JSON.parse(match[1]).delta || '')
      .join('');
    expect(deltas).toBe('Hola mundo');
    expect(deltas).not.toContain('Hola #Hola');
    expect(fullText).toBe('Hola mundo');
  });

  it('keeps private suggestion controls out of visible chat deltas', async () => {
    let fullText = '';
    let rawText = '';
    const provider = [
      'data: {"choices":[{"delta":{"content":"Choose one.\\n^^"}}]}',
      'data: {"choices":[{"delta":{"content":"^suggestions: SÃ­ | No | Tal vez"}}]}',
      'data: [DONE]',
      '',
    ].join('\n\n');
    const out = await readStreamText(textStream(provider)
      .pipeThrough(makeProviderToClientTransform({
        streamNormalizer: createAssistantTextStreamNormalizer({ surface: 'chat' }),
        onText: (text) => { fullText = text; },
        onRawText: (text) => { rawText = text; },
      })));
    expect(out).toContain('Choose one.');
    expect(out).not.toContain('^^^');
    expect(out).not.toContain('suggestions:');
    expect(fullText).toBe('Choose one.');
    expect(rawText).toContain('^^^suggestions:');
  });

  it('reads CRLF client events in the browser stream consumer', async () => {
    const response = new Response(textStream([
      'data: {"delta":"Hola"}',
      'data: {"delta":" tutor"}',
      'data: [DONE]',
      '',
    ].join('\r\n\r\n')));

    const events = [];
    for await (const evt of sseEvents(response, { idleTimeoutMs: 1000 })) {
      events.push(evt);
    }

    expect(events).toEqual([{ delta: 'Hola' }, { delta: ' tutor' }]);
  });
});
