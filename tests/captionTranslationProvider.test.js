import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { chatText, planForTask } from '../lib/providers.js';

function completion(content, status = 200) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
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

describe('caption translation provider route', () => {
  it('routes captions only to DeepSeek regardless of a legacy GLM preference', () => {
    expect(planForTask('caption_translation')).toEqual(['deepseek']);
    expect(planForTask('caption_translation', 'glm')).toEqual(['deepseek']);
  });

  it('surfaces DeepSeek failure without touching the otherwise healthy GLM fallback', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('deepseek')) return new Response('unavailable', { status: 503 });
      return completion('Hola');
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(chatText({
      task: 'caption_translation',
      messages: [{ role: 'user', content: 'Translate Hello to Spanish.' }],
      maxTokens: 80,
      timeoutMs: 6000,
    })).rejects.toThrow(/provider_deepseek_http_503/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('deepseek');
  });
});
