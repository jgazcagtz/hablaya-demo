// Phase 0 provider latency probe — see docs/PROVIDER-MIGRATION-GLM-DEEPSEEK-2026-10-16.md.
//
// Measures time-to-first-CONTENT-token and first-sentence latency for the
// voice-shaped request profile (short history, ~140-token spoken answers)
// against the candidate foreground providers, and verifies the three API
// behaviors the migration depends on:
//   1. GLM max_tokens semantics — does the cap include reasoning tokens?
//   2. GLM json_object response_format acceptance on glm-5.3-flash.
//   3. DeepSeek thinking:{type:'disabled'} acceptance on deepseek-flash.
//
// Run with real keys injected (never print them):
//   GLM_API_KEY=... DEEPSEEK_API_KEY=... node scripts/probe-provider-latency.mjs
// or against a Vercel environment:
//   vercel env run -e production -- node scripts/probe-provider-latency.mjs
//
// Outputs a JSON line per measurement plus a summary; exits 0 always (a probe
// reports, it does not gate CI).

const GLM_BASE = process.env.GLM_BASE_URL || 'https://api.z.ai/api/coding/paas/v4';
const DEEPSEEK_BASE = 'https://api.deepseek.com/v1';
const RUNS = Number(process.env.PROBE_RUNS || 5);

const CASES = [
  {
    name: 'deepseek-flash/thinking-off (voice primary)',
    baseUrl: DEEPSEEK_BASE,
    keyEnv: 'DEEPSEEK_API_KEY',
    body: {
      model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
      thinking: { type: 'disabled' },
      max_tokens: 140,
      temperature: 0.7,
      stream: true,
    },
  },
  {
    name: 'glm-5.3-flash/effort-low (voice failover + chat primary)',
    baseUrl: GLM_BASE,
    keyEnv: 'GLM_API_KEY',
    body: {
      model: process.env.GLM_MODEL || 'glm-5.3-flash',
      reasoning_effort: 'low',
      max_tokens: 1024,
      temperature: 0.7,
      stream: true,
    },
  },
];

const VOICE_MESSAGES = [
  {
    role: 'system',
    content: 'You are a friendly Spanish tutor. Reply in European Spanish, spoken style, one or two short sentences, no markdown, no stage directions.',
  },
  { role: 'user', content: 'Hola, ¿qué tal?' },
];

function percentyle(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))))];
}

async function measureStream({ baseUrl, key, body }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('probe_timeout')), 30000);
  const t0 = Date.now();
  let firstContentMs = null;
  let firstSentenceMs = null;
  let sentenceChars = 0;
  let contentChars = 0;
  let reasoningChars = 0;
  let finishReason = null;
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const headersMs = Date.now() - t0;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { error: `http_${res.status}:${text.slice(0, 160)}`, headersMs };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const json = JSON.parse(data);
          const delta = json.choices?.[0]?.delta || {};
          if (typeof delta.reasoning_content === 'string') reasoningChars += delta.reasoning_content.length;
          if (typeof delta.content === 'string' && delta.content) {
            if (firstContentMs === null) firstContentMs = Date.now() - t0;
            contentChars += delta.content.length;
            if (firstSentenceMs === null) {
              sentenceChars += delta.content.length;
              if (/[.!?。！？]/.test(delta.content) || sentenceChars >= 96) {
                firstSentenceMs = Date.now() - t0;
              }
            }
          }
          if (json.choices?.[0]?.finish_reason) finishReason = json.choices[0].finish_reason;
          if (json.usage) finishReason += ` usage:${JSON.stringify(json.usage)}`;
        } catch { /* partial frame */ }
      }
    }
    return { headersMs, firstContentMs, firstSentenceMs, contentChars, reasoningChars, totalMs: Date.now() - t0, finishReason };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyGlmMaxTokensSemantics(key) {
  // Tiny cap + forced thinking: if the cap covers reasoning, the answer is
  // truncated (finish_reason=length with little/no content).
  const body = {
    model: process.env.GLM_MODEL || 'glm-5.3-flash',
    reasoning_effort: 'low',
    max_tokens: 60,
    temperature: 0.7,
    stream: false,
    messages: [{ role: 'user', content: 'Explain in three sentences why the sky is blue.' }],
  };
  const res = await fetch(`${GLM_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) return { ok: res.ok, status: res.status };
  const data = await res.json();
  const choice = data.choices?.[0] || {};
  return {
    ok: true,
    finishReason: choice.finish_reason,
    contentChars: String(choice.message?.content || '').length,
    reasoningChars: String(choice.message?.reasoning_content || '').length,
    usage: data.usage || null,
    capIncludesReasoning: Boolean(
      choice.finish_reason === 'length'
      && String(choice.message?.reasoning_content || '').length > 0,
    ),
  };
}

async function verifyGlmJsonObject(key) {
  const body = {
    model: process.env.GLM_MODEL || 'glm-5.3-flash',
    reasoning_effort: 'low',
    max_tokens: 2048,
    temperature: 0.4,
    stream: false,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'user', content: 'Return ONLY {"items":["a","b"]} as JSON.' },
    ],
  };
  const res = await fetch(`${GLM_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = res.ok ? '' : await res.text().catch(() => '');
  return { accepted: res.ok, status: res.status, error: text.slice(0, 160) || undefined };
}

async function verifyDeepSeekThinkingOff(key) {
  const body = {
    model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
    thinking: { type: 'disabled' },
    max_tokens: 100,
    temperature: 0.7,
    stream: false,
    messages: VOICE_MESSAGES,
  };
  const res = await fetch(`${DEEPSEEK_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = res.ok ? '' : await res.text().catch(() => '');
  return { accepted: res.ok, status: res.status, error: text.slice(0, 160) || undefined };
}

const summary = {};
for (const testCase of CASES) {
  const key = process.env[testCase.keyEnv];
  if (!key) {
    summary[testCase.name] = { skipped: `missing_${testCase.keyEnv}` };
    console.log(JSON.stringify({ case: testCase.name, skipped: `missing_${testCase.keyEnv}` }));
    continue;
  }
  const runs = [];
  for (let i = 0; i < RUNS; i += 1) {
    const result = await measureStream({ baseUrl: testCase.baseUrl, key, body: { ...testCase.body, messages: VOICE_MESSAGES } });
    runs.push(result);
    console.log(JSON.stringify({ case: testCase.name, run: i + 1, ...result }));
  }
  const ok = runs.filter((r) => !r.error);
  summary[testCase.name] = {
    ok: ok.length,
    failed: runs.length - ok.length,
    firstContentP50Ms: percentyle(ok.map((r) => r.firstContentMs).filter(Number.isFinite), 50),
    firstContentP95Ms: percentyle(ok.map((r) => r.firstContentMs).filter(Number.isFinite), 95),
    firstSentenceP50Ms: percentyle(ok.map((r) => r.firstSentenceMs).filter(Number.isFinite), 50),
    headersP50Ms: percentyle(ok.map((r) => r.headersMs).filter(Number.isFinite), 50),
  };
}

const glmKey = process.env.GLM_API_KEY;
const deepseekKey = process.env.DEEPSEEK_API_KEY;
const checks = {};
if (glmKey) {
  checks.glmMaxTokensSemantics = await verifyGlmMaxTokensSemantics(glmKey);
  checks.glmJsonObject = await verifyGlmJsonObject(glmKey);
}
if (deepseekKey) checks.deepSeekThinkingOff = await verifyDeepSeekThinkingOff(deepseekKey);

console.log(JSON.stringify({ summary: { latency: summary, apiChecks: checks } }, null, 2));
