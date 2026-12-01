import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  logError: vi.fn(),
  logWarn: vi.fn(),
  queryGet: vi.fn(),
  batchCommit: vi.fn(async () => {}),
  deletedRefs: [],
}));

vi.mock('../lib/logger.js', () => ({
  logError: mocks.logError,
  logWarn: mocks.logWarn,
}));

vi.mock('../lib/auth-node.js', () => ({
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((err, _req, res) => {
    res.statusCode = err?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    collectionGroup: vi.fn(() => ({
      where: vi.fn(() => ({
        orderBy: vi.fn(() => ({
          limit: vi.fn(() => ({ get: mocks.queryGet })),
        })),
      })),
    })),
    batch: vi.fn(() => ({
      delete: vi.fn((ref) => mocks.deletedRefs.push(ref)),
      commit: mocks.batchCommit,
    })),
  })),
}));

const cleanupModule = await import('../api/placement/cleanup.js');
const handler = cleanupModule.default;
const { runPlacementCleanup } = cleanupModule;

function fakeDatabase({ pages }) {
  let call = 0;
  return {
    collectionGroup: () => ({
      where: () => ({
        orderBy: () => ({
          limit: () => ({
            get: async () => {
              const docs = pages[call] || [];
              call += 1;
              return { empty: docs.length === 0, docs };
            },
          }),
        }),
      }),
    }),
    batch: () => ({
      delete: () => {},
      commit: async () => {},
    }),
  };
}

function docs(count, startId = 0) {
  return Array.from({ length: count }, (_, i) => ({ ref: `users/u/placementSessions/s${startId + i}` }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deletedRefs = [];
  mocks.queryGet.mockResolvedValue({ empty: true, docs: [] });
  process.env.CRON_SECRET = 'test-cron-secret';
});

describe('placement session cleanup cron', () => {
  it('deletes stale sessions in capped batches and reports the totals', async () => {
    const result = await runPlacementCleanup({
      database: fakeDatabase({ pages: [docs(400), docs(120, 400), []] }),
      maxDeletes: 5000,
    });

    expect(result).toMatchObject({ deleted: 520, batches: 2, cappedAt: null });
    expect(result.cutoff).toMatch(/T.*Z$/);
  });

  it('stops at the per-run cap without draining the queue', async () => {
    const result = await runPlacementCleanup({
      database: fakeDatabase({ pages: [docs(400), docs(400), docs(400)] }),
      maxDeletes: 800,
    });

    expect(result).toMatchObject({ deleted: 800, batches: 2, cappedAt: 800 });
  });

  it('rejects an unauthorized caller without touching Firestore', async () => {
    const out = await invoke(handler, { method: 'GET' });

    expect(out.statusCode).toBe(401);
    expect(out.json).toEqual({ error: 'unauthorized' });
    expect(mocks.queryGet).not.toHaveBeenCalled();
  });

  it('reports the deleted count to an authorized cron invocation', async () => {
    mocks.queryGet.mockResolvedValue({ empty: true, docs: [] });

    const out = await invoke(handler, {
      method: 'GET',
      headers: { authorization: 'Bearer test-cron-secret' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ deleted: 0, batches: 0, cappedAt: null });
  });

  it('logs the Firestore code when the collection-group query fails', async () => {
    // A missing collection-group index surfaces as FAILED_PRECONDITION (code 9),
    // which the HTTP layer collapses into a bare 400. The log must carry the
    // reason or the cron failure is invisible.
    const failure = Object.assign(new Error('9 FAILED_PRECONDITION: missing index'), {
      code: 9,
      status: 400,
      details: 'The query requires an index. You can create it here: https://console.firebase.google.com/...',
    });
    mocks.queryGet.mockRejectedValue(failure);

    const out = await invoke(handler, {
      method: 'GET',
      headers: { authorization: 'Bearer test-cron-secret' },
    });

    expect(out.statusCode).toBe(400);
    expect(mocks.logError).toHaveBeenCalledWith('placement-cleanup', 'run_failed', expect.objectContaining({
      code: 9,
      status: 400,
      details: expect.stringContaining('requires an index'),
    }));
  });
});
