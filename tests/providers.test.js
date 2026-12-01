import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { chatStream, chatText, engineAlias, planForTask, planJSON, providerFromEngine } from '../lib/providers.js';

const STRUCTURED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    items: {
      type: 'array',
      minItems: 2,
      maxItems: 3,
      items: {
        type: 'string',
        description: 'Generated item',
      },
    },
  },
  required: ['items'],
};

function completion(content, status = 200) {
  return new Response(JSON.stringify({
    choices: [{ message: { content } }],
  }), { status });
}

function errorResponse(body, status = 400) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

function requestBody(fetchMock, index = 0) {
  return JSON.parse(fetchMock.mock.calls[index][1].body);
}

let savedEnv;

beforeEach(() => {
  savedEnv = {
    GLM_API_KEY: process.env.GLM_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  };
  process.env.GLM_API_KEY = 'glm-test-key';
  process.env.DEEPSEEK_API_KEY = 'deepseek-test-key';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('provider routing', () => {
  it('aborts a pending pre-header request without starting another provider', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    const result = chatStream({ task: 'plan', messages: [{ role: 'user', content: 'Hello' }], signal: controller.signal });
    controller.abort(new DOMException('Stopped', 'AbortError'));
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('does not dispatch already-cancelled non-streaming work', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(chatText({ task: 'voice', messages: [], signal: AbortSignal.abort() }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('routes all nonvoice tasks exclusively to DeepSeek', () => {
    for (const task of ['chat_foreground', 'chat_background', 'conversation', 'reasoning', 'plan', 'pronunciation']) {
      expect(planForTask(task)).toEqual(['deepseek']);
      expect(planForTask(task, 'cerebras')).toEqual(['deepseek']);
      expect(planForTask(task, 'glm')).toEqual(['deepseek']);
    }
  });

  it('routes Voice to the GLM→DeepSeek chain despite provider preferences', () => {
    for (const requested of [undefined, 'cerebras', 'deepseek', 'glm']) {
      expect(planForTask('voice', requested)).toEqual(['glm', 'deepseek']);
    }
  });

  it('streams foreground Chat through DeepSeek with its existing text token budget', async () => {
    const fetchMock = vi.fn(async () => new Response('data: [DONE]\n\n', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await chatStream({ task: 'chat_foreground', requested: 'glm', messages: [{ role: 'user', content: 'Explain briefly.' }], maxTokens: 180 });
    expect(result.provider).toBe('deepseek');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('deepseek');
    expect(requestBody(fetchMock)).toMatchObject({ model: 'deepseek-flash', max_tokens: 180 });
    expect(requestBody(fetchMock).reasoning_effort).toBeUndefined();
    expect(requestBody(fetchMock).max_completion_tokens).toBeUndefined();
  });

  it('strips application metadata from messages before calling DeepSeek', async () => {
    const fetchMock = vi.fn(async () => new Response('data: [DONE]\n\n', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await chatStream({
      task: 'chat_foreground',
      messages: [
        { role: 'system', content: 'Keep replies concise.', internalPromptId: 'prompt-1' },
        { role: 'user', content: 'Hola', turnId: 'turn-1', sortAtMs: 1234 },
      ],
      maxTokens: 180,
    });

    expect(requestBody(fetchMock).messages).toEqual([
      { role: 'system', content: 'Keep replies concise.' },
      { role: 'user', content: 'Hola' },
    ]);
  });

  it('keeps non-streaming Chat enrichment on DeepSeek even when GLM is requested', async () => {
    const fetchMock = vi.fn(async () => completion('Background recap.'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await chatText({
      task: 'chat_background',
      requested: 'glm',
      messages: [{ role: 'user', content: 'Summarize the learner context.' }],
      maxTokens: 320,
    });

    expect(result).toMatchObject({ provider: 'deepseek', text: 'Background recap.' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('deepseek');
    const body = requestBody(fetchMock);
    expect(body.model).toBe('deepseek-flash');
    expect(body.max_tokens).toBe(320);
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.thinking).toEqual({ type: 'disabled' });
  });

  it('disables DeepSeek thinking for text captions within their existing budget', async () => {
    const fetchMock = vi.fn(async () => completion('Buenos dias.'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await chatText({
      task: 'caption_translation',
      messages: [{ role: 'user', content: 'Translate to Spanish: Good morning.' }],
      temperature: 0.1,
      maxTokens: 320,
      timeoutMs: 2200,
    });

    expect(result).toMatchObject({ provider: 'deepseek', text: 'Buenos dias.' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestBody(fetchMock)).toMatchObject({
      model: 'deepseek-flash',
      thinking: { type: 'disabled' },
      stream: false,
      temperature: 0.1,
      max_tokens: 320,
    });
    expect(requestBody(fetchMock).response_format).toBeUndefined();
  });

  it('fails captions closed instead of falling back to GLM', async () => {
    const fetchMock = vi.fn(async () => errorResponse('unavailable', 503));
    vi.stubGlobal('fetch', fetchMock);
    await expect(chatText({ task: 'caption_translation', requested: 'glm', messages: [], maxTokens: 320 })).rejects.toThrow(/provider_deepseek_http_503/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestBody(fetchMock).thinking).toEqual({ type: 'disabled' });
  });

  it.each(['conversation', 'reasoning'])('disables DeepSeek flash thinking for %s (reasoning tokens share the max_tokens cap and can empty the reply)', async (task) => {
    const fetchMock = vi.fn(async () => completion('A teaching response.'));
    vi.stubGlobal('fetch', fetchMock);

    await chatText({ task, messages: [{ role: 'user', content: 'Explain this usage.' }] });

    expect(requestBody(fetchMock).thinking).toEqual({ type: 'disabled' });
  });

  it('maps client engine aliases to approved providers', () => {
    expect(providerFromEngine('fast')).toBe('glm');
    expect(providerFromEngine('accurate')).toBe('deepseek');
    expect(providerFromEngine('reasoning')).toBe('deepseek');
    // Display aliases only; api/chat.js derives the voice fallback flag from
    // the routing chain head, so engine resolution only matters for text.
    expect(engineAlias('glm')).toBe('fast');
    expect(engineAlias('deepseek')).toBe('reasoning');
    expect(engineAlias('cerebras')).toBeNull();
  });

  it('ignores explicit requests for unsupported providers', () => {
    expect(planForTask('conversation', 'not-approved')).toEqual(['deepseek']);
    expect(planForTask('conversation', 'cerebras')).toEqual(['deepseek']);
  });

  it('fails Voice over from GLM to DeepSeek when GLM errors before headers', async () => {
    const fetchMock = vi.fn(async (url) => String(url).includes('z.ai')
      ? errorResponse('unavailable', 503)
      : new Response('data: [DONE]\n\n', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const switches = [];
    const result = await chatStream({
      task: 'voice',
      messages: [{ role: 'user', content: 'Hola' }],
      maxTokens: 140,
      onProviderSwitch: (n) => switches.push(n),
    });

    expect(result.provider).toBe('deepseek');
    expect(switches).toEqual(['deepseek']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('z.ai');
    expect(String(fetchMock.mock.calls[1][0])).toContain('deepseek');
    // The failed primary still sent its GLM voice contract.
    expect(requestBody(fetchMock, 0)).toMatchObject({
      model: 'glm-5.3-flash',
      reasoning_effort: 'low',
      max_tokens: 560,
    });
    // The fallback keeps DeepSeek voice semantics: thinking disabled and the
    // spoken budget through max_tokens (no reasoning headroom needed).
    expect(requestBody(fetchMock, 1)).toMatchObject({
      model: 'deepseek-flash',
      thinking: { type: 'disabled' },
      max_tokens: 140,
    });
    expect(requestBody(fetchMock, 1).max_completion_tokens).toBeUndefined();
    expect(requestBody(fetchMock, 1).reasoning_effort).toBeUndefined();
  });

  it('throws when every Voice provider fails before headers', async () => {
    const fetchMock = vi.fn(async () => errorResponse('upstream unavailable', 503));
    vi.stubGlobal('fetch', fetchMock);

    await expect(chatStream({
      task: 'voice',
      messages: [{ role: 'user', content: 'Hola' }],
      maxTokens: 140,
    })).rejects.toThrow(/provider_deepseek_http_503/);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('z.ai');
    expect(String(fetchMock.mock.calls[1][0])).toContain('deepseek');
  });

  it('sends low-effort reasoning with spoken headroom to GLM for Voice', async () => {
    const fetchMock = vi.fn(async () => new Response('data: [DONE]\n\n', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await chatStream({
      task: 'voice',
      messages: [{ role: 'user', content: 'Hola' }],
      maxTokens: 140,
    });

    expect(result.provider).toBe('glm');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('z.ai');
    const body = requestBody(fetchMock);
    expect(body.model).toBe('glm-5.3-flash');
    // GLM-5.x-Flash thinking is forced on; low is the fastest effort tier and
    // reasoning frames are suppressed learner-side by lib/stream.js.
    expect(body.reasoning_effort).toBe('low');
    // Thinking cannot be disabled, so reasoning shares the completion cap:
    // spoken budget ×4 clamped to 512–2048 (140 × 4 = 560).
    expect(body.max_tokens).toBe(560);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.reasoning_format).toBeUndefined();
    expect(body.thinking).toBeUndefined();
  });

  it('keeps Voice text recovery on the GLM→DeepSeek chain', async () => {
    const fetchMock = vi.fn(async () => completion('Claro, seguimos.'));
    vi.stubGlobal('fetch', fetchMock);

    const out = await chatText({ task: 'voice', messages: [], maxTokens: 140 });
    expect(out).toMatchObject({ provider: 'glm', text: 'Claro, seguimos.' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestBody(fetchMock)).toMatchObject({
      model: 'glm-5.3-flash',
      reasoning_effort: 'low',
      max_tokens: 560,
      stream: false,
    });

    fetchMock.mockClear();
    fetchMock.mockImplementation(async (url) => String(url).includes('z.ai')
      ? errorResponse('unavailable', 503)
      : completion('Claro, seguimos.'));
    const failedOver = await chatText({ task: 'voice', requested: 'deepseek', messages: [], maxTokens: 140 });
    expect(failedOver).toMatchObject({ provider: 'deepseek', text: 'Claro, seguimos.' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBody(fetchMock, 1)).toMatchObject({
      model: 'deepseek-flash',
      thinking: { type: 'disabled' },
      max_tokens: 140,
    });
  });

  it('sends the schema in-prompt with json_object mode for structured requests', async () => {
    const fetchMock = vi.fn(async () => completion('{"items":["a","b"]}'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await planJSON({
      schema: STRUCTURED_SCHEMA,
      messages: [{ role: 'user', content: 'Return json.' }],
    });

    expect(result).toEqual(expect.objectContaining({
      provider: 'deepseek',
      plan: { items: ['a', 'b'] },
    }));
    const body = requestBody(fetchMock);
    expect(body.model).toBe('deepseek-flash');
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.max_tokens).toBe(4096);
    expect(body.stream).toBe(false);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages.at(-1).content).toContain('JSON Schema');
    expect(body.messages.at(-1).content).toContain('"minItems":2');
    expect(body.messages.at(-1).content).toContain('"description":"Generated item"');
  });

  it('uses the full nonstream timeout and does not fail over on expiration', async () => {
    vi.useFakeTimers();
    try {
      let reason;
      const fetchMock = vi.fn((_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => { reason = init.signal.reason.message; reject(init.signal.reason); });
      }));
      vi.stubGlobal('fetch', fetchMock);
      const pending = planJSON({ schema: STRUCTURED_SCHEMA, messages: [], timeoutMs: 5000 });
      const rejected = expect(pending).rejects.toThrow('nonstream_total_timeout');
      await vi.advanceTimersByTimeAsync(3100);
      expect(reason).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1900);
      await rejected;
      expect(reason).toBe('nonstream_total_timeout');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('uses DeepSeek json_object mode without invoking GLM', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('z.ai')) {
        return errorResponse({ message: 'response_format not supported' }, 400);
      }
      return completion('{"items":["a","b"]}');
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await planJSON({
      schema: STRUCTURED_SCHEMA,
      messages: [{ role: 'user', content: 'Return json.' }],
    });

    expect(result).toEqual(expect.objectContaining({
      provider: 'deepseek',
      plan: { items: ['a', 'b'] },
    }));
    const deepseekBody = requestBody(fetchMock, 0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(deepseekBody.response_format).toEqual({ type: 'json_object' });
    expect(deepseekBody.thinking).toEqual({ type: 'disabled' });
    expect(deepseekBody.messages.at(-1).content).toContain('JSON Schema');
    expect(deepseekBody.messages.at(-1).content).toContain('"minItems":2');
  });

  it('rejects invalid structured output locally without another provider attempt', async () => {
    const fetchMock = vi.fn(async () => completion('{"items":["only-one"]}'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(planJSON({ schema: STRUCTURED_SCHEMA, messages: [] })).rejects.toThrow(/schema_validation_failed/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws a safe schema-validation error when every structured provider returns invalid JSON shape', async () => {
    const fetchMock = vi.fn(async () => completion('{"items":["only-one"]}'));
    vi.stubGlobal('fetch', fetchMock);

    let err;
    try {
      await planJSON({
        schema: STRUCTURED_SCHEMA,
        messages: [{ role: 'user', content: 'Return json.' }],
      });
    } catch (e) {
      err = e;
    }

    expect(err?.message).toMatch(/schema_validation_failed/);
    expect(err?.message).not.toContain('only-one');
  });

  it('bounds a stalled streamed body with the caller-supplied budget', async () => {
    // Headers land, then the body never emits: without a derived budget the
    // stream would hold the route open until its own 45s ceiling.
    const fetchMock = vi.fn(() => Promise.resolve(new Response(
      new ReadableStream({ start() { /* never enqueue */ } }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    )));
    vi.stubGlobal('fetch', fetchMock);

    const startedAt = Date.now();
    const { stream } = await chatStream({
      task: 'voice',
      messages: [{ role: 'user', content: 'hola' }],
      streamBudgetMs: 1200,
    });
    // Voice's primary is GLM; the stalled body belongs to that upstream.
    expect(String(fetchMock.mock.calls[0][0])).toContain('z.ai');

    await expect(stream.getReader().read()).rejects.toThrow(/provider_stream_(idle|total)_timeout/);
    expect(Date.now() - startedAt).toBeLessThan(4000);
  });
});
