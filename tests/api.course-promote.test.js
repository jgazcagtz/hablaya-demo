import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  promoteCompletedLevel: vi.fn(),
  consumeIPSafe: vi.fn(async () => {}),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  corsHeaders: () => ({}),
  jsonResponse: (res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  },
  handleError: (error, _req, res) => {
    res.statusCode = error?.status || 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  },
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async () => ({
    targetLanguage: 'pt',
    level: 'A1',
  })),
}));

vi.mock('../lib/level-promotion.js', () => ({
  promoteCompletedLevel: mocks.promoteCompletedLevel,
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
}));

const handler = (await import('../api/course-promote.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.promoteCompletedLevel.mockResolvedValue({
    status: 'promoted',
    promoted: true,
    terminal: false,
    replay: false,
    fromLevel: 'A1',
    toLevel: 'A2',
  });
});

describe('POST /api/course-promote', () => {
  it('promotes only the authenticated requested language track', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: { language: 'pt', fromLevel: 'A1' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({
      promotion: expect.objectContaining({
        status: 'promoted',
        fromLevel: 'A1',
        toLevel: 'A2',
      }),
    });
    expect(mocks.promoteCompletedLevel).toHaveBeenCalledWith({
      uid: 'user-1',
      language: 'pt',
      fromLevel: 'A1',
    });
  });

  it('rejects an invalid source level before reading promotion state', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: { language: 'pt', fromLevel: 'A9' },
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'invalid_level_promotion' });
    expect(mocks.promoteCompletedLevel).not.toHaveBeenCalled();
  });
});

