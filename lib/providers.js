// DeepSeek text / GLM→DeepSeek real-time voice router.
// Providers expose a shared `/v1/chat/completions`-style surface, so we use
// a single fetcher and just vary baseURL + key + model.

import { logWarn } from './logger.js';
import { boundedProviderStream, createUsageCapturingStream } from './provider-stream.js';
import { AccountBudgetError, assertDeepSeekBudgetAvailable, recordDeepSeekUsageSafe } from './account-budget.js';

// Models remain env-overridable within each provider's fixed endpoint.
// Non-voice tasks use DeepSeek exclusively; voice runs a GLM-primary chain
// with DeepSeek as the pre-first-visible-token failover.
const PROVIDERS = {
  glm: {
    // Coding-plan endpoint: the Z.ai key we run on is a coding-plan key
    // (points-quota, off-peak discount) and has no pay-as-you-go balance on
    // the standard paas/v4 endpoint. Switch upstreams via GLM_BASE_URL.
    baseUrl: process.env.GLM_BASE_URL || 'https://api.z.ai/api/coding/paas/v4',
    keyEnv: 'GLM_API_KEY',
    model: process.env.GLM_MODEL || 'glm-5.3-flash',
  },
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    keyEnv: 'DEEPSEEK_API_KEY',
    model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
  },
};

// Task routing. Text tasks are a hard product boundary — DeepSeek only, no
// cross-provider fallback. Voice is the deliberate exception: a two-rung
// chain where DeepSeek picks the turn up only if GLM fails BEFORE the first
// visible token (error, connect/headers timeout, or a stream that dies with
// zero learner-visible output — api/chat.js routes that case to the
// non-streaming retry on this same chain). Once any visible token has been
// emitted, voice never switches providers mid-reply.
// Null prototype so hostile task strings ('__proto__', 'constructor') cannot
// resolve through the object's prototype chain into a routing order.
const TASK_ROUTING = Object.assign(Object.create(null), {
  voice: ['glm', 'deepseek'],
});

const providerForTask = (task) => TASK_ROUTING[task] || ['deepseek'];

// Opaque engine aliases shown to clients. The internal provider name
// (glm / deepseek) and the upstream model name never reach the browser — only
// the alias does. This keeps the user-visible "HablaYa AI" framing consistent
// regardless of which upstream we route to. Server logs and Firestore still
// record the real provider/model for debugging. Both providers share the
// display aliases below; api/chat.js derives voice's fallback flag from the
// routing chain head, so engine→provider resolution only matters for text
// tasks (deepseek-owned).
const ENGINE_BY_PROVIDER = {
  glm: 'fast',
  deepseek: 'reasoning',
};
const PROVIDER_BY_ENGINE = {
  fast:      'glm',
  accurate:  'deepseek',
  reasoning: 'deepseek',
};

export function engineAlias(provider) {
  return ENGINE_BY_PROVIDER[provider] || null;
}

// Reverse-resolve a client-supplied engine alias to the internal provider
// name. Returns undefined for unknown / 'auto' so the caller falls back to
// the task default routing order.
export function providerFromEngine(engine) {
  if (!engine || engine === 'auto') return undefined;
  return PROVIDER_BY_ENGINE[engine];
}

export function planForTask(task = 'conversation', requested) {
  // Ignore legacy/client provider preferences, including stale fast engines.
  // Return a fresh plan so callers cannot mutate future routing decisions.
  return [...providerForTask(task)];
}

function resolveProvider(name) {
  const p = PROVIDERS[name];
  if (!p) throw new Error(`unknown_provider:${name}`);
  const key = process.env[p.keyEnv];
  if (!key) throw new Error(`missing_key:${p.keyEnv}`);
  return { ...p, key };
}

// Provider timeouts are split into two phases:
//   CONNECT_MS   — fail fast if stream headers drag past a few seconds. A
//                  dead streaming provider should never burn the route budget.
//   STREAM_MS    — pre-header deadline. The body retains an eight-second
//                  idle limit and a forty-five-second total generation limit.
//   NONSTREAM_MS — total wall-clock deadline for the JSON path (covers
//                  connect + headers + full body read). 15s is tight enough
//                  that we still have ~45s to fail over to a second provider
//                  inside a 60s function budget.
const CONNECT_MS = 3000;
const STREAM_TOTAL_MS = 8000;
const NONSTREAM_TOTAL_MS = 15000;
// Ceiling for the streamed *body* (post-headers generation). Route handlers can
// lower it through `streamBudgetMs` so the provider leg fits inside the route
// deadline; it can never be raised above this.
const STREAM_BODY_MAX_MS = 45000;
const STREAM_IDLE_MAX_MS = 8000;
// GLM-5.x-Flash models always think (thinking.type cannot be disabled) and
// max_tokens caps reasoning and visible output together, so spoken budgets
// need reasoning headroom.
const GLM_VOICE_MIN_COMPLETION_TOKENS = 512;
const GLM_VOICE_MAX_COMPLETION_TOKENS = 2048;

function isGlmModel(model) {
  return /^glm-/i.test(String(model || ''));
}

// Matches deepseek-flash (V4.1 naming) and the retired deepseek-v4-flash
// spelling — both name the flash tier whose thinking mode can be disabled.
function isDeepSeekFlashModel(model) {
  return /deepseek-(?:v[\d.]+-)?flash/i.test(String(model || ''));
}

function glmVoiceCompletionBudget(maxTokens) {
  const spokenBudget = Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : 140;
  return Math.max(
    GLM_VOICE_MIN_COMPLETION_TOKENS,
    Math.min(GLM_VOICE_MAX_COMPLETION_TOKENS, Math.ceil(spokenBudget * 4)),
  );
}

function applyProviderTaskOptions(body, { name, task, model, maxTokens, jsonSchema }) {
  if (name === 'glm' && isGlmModel(model)) {
    // Forced thinking; low is the fastest effort tier GLM-5.x-Flash offers.
    body.reasoning_effort = 'low';
    if (task === 'voice') {
      body.max_tokens = glmVoiceCompletionBudget(maxTokens);
    } else {
      // Reasoning tokens share the max_tokens cap with visible output.
      const base = Number(maxTokens) || 1024;
      body.max_tokens = Math.max(1024, Math.ceil(base * 2));
    }
  }
  // DeepSeek flash emits a thinking/reasoning segment ahead of the visible
  // answer, and reasoning tokens share the same max_tokens cap as visible
  // output. Our per-level spoken budgets (70–300 tokens) can be consumed
  // entirely by reasoning, which yields streams with zero learner-visible
  // text (empty_stream, finish_reason "length") — reproduced upstream
  // 2026-11-08 with max_tokens 70/100. Every HablaYa task needs only the
  // visible answer — chat replies, translations, structured JSON — so flash
  // thinking is disabled unconditionally.
  if (name === 'deepseek' && isDeepSeekFlashModel(model)) {
    body.thinking = { type: 'disabled' };
  }
  return body;
}

function providerSafeMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map((message) => ({
    role: message?.role,
    content: message?.content,
  }));
}

// Both providers expose structured output only through json_object mode (no
// strict json_schema upstream), so the schema travels in a final instruction
// and validation stays local.
function structuredMessagesForProvider(messages, schema) {
  const safeMessages = providerSafeMessages(messages);
  if (!schema) return safeMessages;
  return [
    ...safeMessages,
    {
      role: 'user',
      content: [
        'Return ONLY a valid json object for the previous request.',
        'The json object must conform to this JSON Schema. Do not include markdown or commentary.',
        JSON.stringify(schema),
      ].join('\n'),
    },
  ];
}

function responseFormatForProvider(schema) {
  if (!schema) return null;
  return { type: 'json_object' };
}

function typeMatches(value, type) {
  if (Array.isArray(type)) return type.some((t) => typeMatches(value, t));
  if (!type) return true;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return !!value && typeof value === 'object' && !Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'string') return typeof value === 'string';
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'null') return value === null;
  return true;
}

function typeLabel(type) {
  return Array.isArray(type) ? type.join('|') : String(type);
}

function validateSchemaValue(schema, value, path = '$', errors = []) {
  if (!schema || typeof schema !== 'object') return errors;
  if (schema.type && !typeMatches(value, schema.type)) {
    errors.push(`${path}:expected_${typeLabel(schema.type)}`);
    return errors;
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((v) => Object.is(v, value))) {
    errors.push(`${path}:enum`);
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${path}:minimum`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${path}:maximum`);
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push(`${path}:minItems`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push(`${path}:maxItems`);
    if (schema.items && typeof schema.items === 'object') {
      value.forEach((item, i) => validateSchemaValue(schema.items, item, `${path}[${i}]`, errors));
    }
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(`${path}.${key}:required`);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(props, key)) errors.push(`${path}.${key}:additionalProperties`);
      }
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        validateSchemaValue(propSchema, value[key], `${path}.${key}`, errors);
      }
    }
  }

  return errors;
}

function assertValidStructuredJSON(schema, value, provider) {
  if (!schema) return;
  const errors = validateSchemaValue(schema, value);
  if (errors.length) {
    throw new Error(`provider_${provider}_schema_validation_failed:${errors.slice(0, 3).join(',')}`);
  }
}

async function callProvider({ name, task, messages, stream, jsonSchema, temperature = 0.7, maxTokens = 1024, timeoutMs, signal, streamBudgetMs, uid = null }) {
  signal?.throwIfAborted();
  const p = resolveProvider(name);
  // Account-level cost gate for the pay-per-use provider. Runs BEFORE any
  // dispatch; when the day budget (or the user's USD share) is spent this
  // throws AccountBudgetError, which failover loops must NOT swallow —
  // retrying an exhausted provider only burns the route budget. The error
  // carries status 429 so routes degrade with a typed response.
  if (name === 'deepseek') {
    await assertDeepSeekBudgetAvailable({ uid });
  }
  const body = {
    model: p.model,
    messages: structuredMessagesForProvider(messages, jsonSchema),
    temperature,
    max_tokens: maxTokens,
    stream: !!stream,
  };
  applyProviderTaskOptions(body, { name, task, model: p.model, maxTokens, jsonSchema });
  if (jsonSchema) {
    body.response_format = responseFormatForProvider(jsonSchema);
    body.stream = false;
  }
  if (name === 'deepseek' && body.stream) {
    // DeepSeek (OpenAI-compatible surface) reports token usage on streamed
    // calls only when asked; the usage rides the final SSE frame and is
    // captured by createUsageCapturingStream below. GLM stays untouched —
    // its coding-plan key has no per-token billing surface.
    body.stream_options = { include_usage: true };
  }
  const ctrl = new AbortController();
  let aborted = false;
  const abortWith = (reason) => { if (aborted) return; aborted = true; try { ctrl.abort(reason); } catch {} };
  const onCallerAbort = () => abortWith(signal.reason);
  signal?.addEventListener('abort', onCallerAbort, { once: true });
  const detachCaller = () => signal?.removeEventListener('abort', onCallerAbort);
  // Body budget for the streamed response. Deriving it from the route deadline
  // keeps a slow generation from consuming the whole function budget after the
  // headers landed; it may only ever shrink the ceiling.
  const requestedBodyMs = Number(streamBudgetMs);
  const streamBodyMs = stream
    ? Math.max(1000, Math.min(Number.isFinite(requestedBodyMs) && requestedBodyMs > 0 ? requestedBodyMs : STREAM_BODY_MAX_MS, STREAM_BODY_MAX_MS))
    : 0;
  const totalMs = timeoutMs
    || (stream ? Math.min(STREAM_TOTAL_MS, streamBodyMs) : NONSTREAM_TOTAL_MS);
  // Pre-headers fast-fail only applies to streaming. Non-stream providers often
  // send headers with the completed JSON body, so the total timer is the honest
  // generation deadline there.
  const connectTimer = stream ? setTimeout(() => abortWith(new Error('connect_timeout')), CONNECT_MS) : null;
  const totalTimer = setTimeout(
    () => abortWith(new Error(stream ? 'stream_total_timeout' : 'nonstream_total_timeout')),
    totalMs,
  );
  let res;
  try {
    res = await fetch(`${p.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${p.key}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    if (connectTimer) clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    detachCaller();
    throw e;
  }
  // Headers received — the connect phase is done either way.
  if (connectTimer) clearTimeout(connectTimer);
  if (!res.ok) {
    try {
      const text = await res.text().catch(() => '');
      throw new Error(`provider_${name}_http_${res.status}:${text.slice(0, 200)}`);
    } finally {
      clearTimeout(totalTimer);
      detachCaller();
    }
  }
  if (stream) {
    clearTimeout(totalTimer);
    if (!res.body) { detachCaller(); throw new Error(`provider_${name}_missing_stream`); }
    let source = res.body;
    if (name === 'deepseek') {
      source = createUsageCapturingStream(res.body, (usage) => {
        recordDeepSeekUsageSafe({ route: task, provider: 'deepseek', usage });
      });
    } else {
      // Requests-only visibility for the fixed-cost provider (coding-plan
      // key): zero usage fields, zero USD.
      recordDeepSeekUsageSafe({ route: task, provider: name, usage: null });
    }
    return { provider: name, model: p.model, stream: boundedProviderStream(source, {
      signal: ctrl.signal,
      abort: abortWith,
      onCleanup: detachCaller,
      totalMs: streamBodyMs,
      idleMs: Math.min(STREAM_IDLE_MAX_MS, streamBodyMs),
    }) };
  }
  try {
    const data = await res.json();
    // Real per-call usage telemetry: DeepSeek returns prompt/completion
    // tokens on every non-streamed response; recording is fire-and-forget so
    // telemetry can never take a learner turn down with it.
    recordDeepSeekUsageSafe({
      route: task,
      provider: name,
      usage: name === 'deepseek' ? (data.usage || null) : null,
      uid,
    });
    return { provider: name, model: p.model, text: data.choices?.[0]?.message?.content ?? '', raw: data, usage: data.usage || null };
  } finally {
    clearTimeout(totalTimer);
    detachCaller();
  }
}

// Streaming chat with automatic failover. Tries each provider in order;
// if the provider fails BEFORE producing first token, we move on. If `skip`
// is supplied (Set of provider names to exclude), those are removed from the
// failover order — used by api/chat.js when the previous provider died
// mid-stream and we want to retry on the NEXT one with continuation context.
export async function chatStream({ task, messages, requested, temperature, maxTokens, onProviderSwitch, skip, signal, streamBudgetMs, uid }) {
  signal?.throwIfAborted();
  let order = planForTask(task, requested);
  if (skip && skip.size) order = order.filter((n) => !skip.has(n));
  if (order.length === 0) throw new Error('no_providers_remaining');
  let lastErr;
  for (const name of order) {
    try {
      const result = await callProvider({ name, task, messages, stream: true, temperature, maxTokens, signal, streamBudgetMs, uid });
      onProviderSwitch?.(name);
      return result;
    } catch (e) {
      signal?.throwIfAborted();
      // A spent budget is not a provider failure — failing over would only
      // retry the same exhausted account. Surface the typed 429 as-is.
      if (e instanceof AccountBudgetError) throw e;
      lastErr = e;
      logWarn('providers', 'failover', { from: name, err: e });
    }
  }
  throw lastErr || new Error('all_providers_failed');
}

// Tolerant JSON extractor: handles markdown code fences and preamble/postamble
// that some models emit even when the request uses structured output or JSON
// mode.
function extractJSON(text) {
  if (!text) throw new Error('empty');
  let s = String(text).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fence) s = fence[1].trim();
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) s = s.slice(first, last + 1);
  return JSON.parse(s);
}

// Non-streaming JSON output (plan generation).
export async function planJSON({ schema, messages, requested, temperature = 0.4, maxTokens = 4096, timeoutMs, uid }) {
  const order = planForTask('plan', requested);
  let lastErr;
  for (const name of order) {
    try {
      const result = await callProvider({ name, task: 'plan', messages, stream: false, jsonSchema: schema, temperature, maxTokens, timeoutMs, uid });
      let parsed;
      try { parsed = extractJSON(result.text); }
      catch (e) { throw new Error(`provider_${name}_invalid_json`); }
      assertValidStructuredJSON(schema, parsed, name);
      return { provider: name, model: result.model, plan: parsed };
    } catch (e) {
      if (e instanceof AccountBudgetError) throw e;
      lastErr = e;
      logWarn('providers', 'plan_failover', { from: name, err: e });
    }
  }
  throw lastErr || new Error('plan_all_providers_failed');
}

// Non-streaming text completion.
export async function chatText({ task = 'conversation', messages, requested, temperature, maxTokens = 1024, timeoutMs, signal, uid }) {
  signal?.throwIfAborted();
  const order = planForTask(task, requested);
  let lastErr;
  for (const name of order) {
    try {
      return await callProvider({ name, task, messages, stream: false, temperature, maxTokens, timeoutMs, signal, uid });
    } catch (e) {
      signal?.throwIfAborted();
      if (e instanceof AccountBudgetError) throw e;
      lastErr = e;
      logWarn('providers', 'failover', { from: name, err: e });
    }
  }
  throw lastErr || new Error('all_providers_failed');
}
