import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatStream, chatText, planJSON, planForTask, providerFromEngine } from '../lib/providers.js';

beforeEach(() => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-deepseek');
  vi.stubEnv('GLM_API_KEY', 'test-glm');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const nonVoice = ['chat_foreground', 'chat_background', 'caption_translation', 'conversation', 'reasoning', 'plan', 'pronunciation', 'unknown', '__proto__', 'constructor', undefined];
it.each(nonVoice)('isolates %s to DeepSeek regardless of requested engine/provider', (task) => {
  for (const requested of [undefined, 'cerebras', 'glm', 'deepseek', providerFromEngine('fast'), 'voice']) {
    expect(planForTask(task, requested)).toEqual(['deepseek']);
  }
});
it('cannot mutate returned plans to add a forbidden provider', () => {
  const plan = planForTask('conversation');
  try { plan.push('cerebras'); } catch {}
  expect(planForTask('conversation')).toEqual(['deepseek']);
});
it.each(['cerebras', 'deepseek', 'glm', undefined])('keeps the voice chain glm→deepseek even with override %s', (requested) => {
  expect(planForTask('voice', requested)).toEqual(['glm', 'deepseek']);
});
it.each(nonVoice)('never fails nonvoice %s over to another upstream on failure', async (task) => {
  const fetchMock = vi.fn(async () => new Response('unavailable', { status: 503 }));
  vi.stubGlobal('fetch', fetchMock);
  await expect(chatText({ task, requested: 'cerebras', messages: [] })).rejects.toThrow(/provider_deepseek_http_503/);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe('https://api.deepseek.com/v1/chat/completions');
});
it('fails voice over from GLM to DeepSeek before headers, never to Cerebras', async () => {
  const fetchMock = vi.fn(async () => new Response('unavailable', { status: 503 }));
  vi.stubGlobal('fetch', fetchMock);
  for (const call of [chatText, chatStream]) {
    fetchMock.mockClear();
    await expect(call({ task: 'voice', requested: 'cerebras', messages: [] })).rejects.toThrow(/provider_deepseek_http_503/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.z.ai/api/coding/paas/v4/chat/completions');
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.deepseek.com/v1/chat/completions');
  }
});
it('routes voice straight to DeepSeek when the GLM key is missing', async () => {
  vi.stubEnv('GLM_API_KEY', '');
  const fetchMock = vi.fn(async () => new Response('data: [DONE]\n\n', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const result = await chatStream({ task: 'voice', messages: [] });
  expect(result.provider).toBe('deepseek');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe('https://api.deepseek.com/v1/chat/completions');
});
it('uses only DeepSeek for structured generation with a stale fast provider request', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] })));
  vi.stubGlobal('fetch', fetchMock);
  expect(await planJSON({ requested: 'cerebras', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] }, messages: [] })).toMatchObject({ provider: 'deepseek', plan: { ok: true } });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe('https://api.deepseek.com/v1/chat/completions');
});
it('does not dispatch forbidden providers when the allowed key is missing', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', '');
  const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
  await expect(chatStream({ task: 'chat_foreground', requested: 'glm', messages: [] })).rejects.toThrow('missing_key:DEEPSEEK_API_KEY');
  expect(fetchMock).not.toHaveBeenCalled();
});
