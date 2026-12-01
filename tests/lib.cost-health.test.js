import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: (n) => ({ __increment: n }),
    serverTimestamp: () => ({ __serverTimestamp: true }),
  },
}));

vi.mock('../lib/firebase-admin.js', () => {
  const docs = new Map();
  const makeRef = (path) => ({
    path,
    get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
    set: async (data, options = {}) => {
      docs.set(path, options.merge ? { ...(docs.get(path) || {}), ...data } : { ...data });
    },
  });
  return {
    db: vi.fn(() => ({
      doc: (path) => makeRef(path),
      collection: (path) => ({
        doc: (day) => ({ set: async (payload) => { docs.set(`${path}/${day}`, payload); } }),
      }),
      runTransaction: async (fn) => fn({
        get: async (ref) => makeRef(ref.path).get(),
        set: async (ref, data, options) => makeRef(ref.path).set(data, options),
      }),
    })),
    __docs: docs,
  };
});

vi.mock('../lib/logger.js', () => ({
  logWarn: vi.fn(),
  logError: vi.fn(),
  logInfo: vi.fn(),
}));

const { __docs } = await import('../lib/firebase-admin.js');
const { evaluateCostHealthDay, buildCostHealthDay, persistCostHealthDay } = await import('../lib/cost-health.js');

let savedEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  __docs.clear();
  vi.clearAllMocks();
  process.env.ELEVENLABS_DAILY_CHAR_BUDGET = '10000';
  delete process.env.DEEPSEEK_DAILY_USD_BUDGET;
  delete process.env.DEEPSEEK_INPUT_USD_PER_MTOK;
  delete process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK;
});

afterEach(() => {
  process.env = savedEnv;
});

describe('evaluateCostHealthDay thresholds', () => {
  const base = { elevenlabs: { used: 0, budget: 10000 }, deepseek: { usdUsed: 0, budgetUsd: 5, enforceable: true, missing: [] } };

  it('stays quiet below 60% of a budget', () => {
    const alerts = evaluateCostHealthDay({ ...base, elevenlabs: { used: 5999, budget: 10000 } });
    expect(alerts).toEqual([]);
  });

  it('warns at 60% and escalates to critical at 85% (chars and USD independently)', () => {
    expect(evaluateCostHealthDay({ ...base, elevenlabs: { used: 6000, budget: 10000 } }))
      .toEqual([expect.objectContaining({ kind: 'el_char_budget_warn' })]);
    expect(evaluateCostHealthDay({ ...base, elevenlabs: { used: 8500, budget: 10000 } }))
      .toEqual([expect.objectContaining({ kind: 'el_char_budget_critical' })]);
    expect(evaluateCostHealthDay({ ...base, deepseek: { usdUsed: 4.5, budgetUsd: 5, enforceable: true, missing: [] } }))
      .toEqual([expect.objectContaining({ kind: 'deepseek_budget_critical' })]);
  });

  it('alerts when the ElevenLabs balance cannot cover two daily budgets', () => {
    const alerts = evaluateCostHealthDay({
      elevenlabs: { used: 0, budget: 3333 },
      deepseek: base.deepseek,
      subscription: { available: 5000, limit: 100000 },
    });
    expect(alerts).toEqual([expect.objectContaining({ kind: 'el_balance_low', dailyBudgetsLeft: 1.5 })]);
  });

  it('alerts on low balance share even when the daily budget is unknown', () => {
    const alerts = evaluateCostHealthDay({
      elevenlabs: { used: 0, budget: null },
      deepseek: base.deepseek,
      subscription: { available: 1000, limit: 100000 },
    });
    const kinds = alerts.map((a) => a.kind);
    expect(kinds).toContain('el_balance_low');
    expect(kinds).toContain('el_budget_unknown');
  });

  it('names the missing DeepSeek config envs (telemetry-only mode)', () => {
    const alerts = evaluateCostHealthDay({
      elevenlabs: { used: 0, budget: 10000 },
      deepseek: { usdUsed: 0, budgetUsd: null, enforceable: false, missing: ['DEEPSEEK_DAILY_USD_BUDGET'] },
    });
    expect(alerts).toEqual([{ kind: 'deepseek_config_missing', missing: ['DEEPSEEK_DAILY_USD_BUDGET'] }]);
  });
});

describe('buildCostHealthDay', () => {
  it('assembles the day payload from the counter doc and live subscription', async () => {
    process.env.ELEVENLABS_API_KEY = 'test-key';
    __docs.set('accountBudgets/v1_2026-11-17', {
      el: {
        chars: { used: 7000 },
        byRoute: { vocab_audio: { chars: 7000, requests: 40, cacheHits: 25, cacheStores: 12 } },
      },
      deepseek: {
        usd: { used: 3.1 },
        byRoute: { conversation: { requests: 90, promptTokens: 40000, completionTokens: 12000, usd: 2.0 } },
      },
    });
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('/v1/user/subscription')) {
        return new Response(JSON.stringify({
          tier: 'pro',
          character_limit: 500000,
          character_count: 480000,
        }), { status: 200 });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const payload = await buildCostHealthDay({ day: '2026-11-17', fetchImpl });
    expect(payload.elevenlabs).toMatchObject({ used: 7000, budget: 10000, budgetSource: 'env' });
    expect(payload.elevenlabs.byRoute.vocab_audio).toMatchObject({ chars: 7000, requests: 40, cacheHits: 25, cacheStores: 12 });
    expect(payload.deepseek.usdUsed).toBe(3.1);
    expect(payload.subscription).toMatchObject({ available: 20000, limit: 500000, plan: 'pro' });
    // Budget crossed 60% AND the balance (20k of 500k = 4%) is low.
    const kinds = payload.alerts.map((a) => a.kind);
    expect(kinds).toContain('el_char_budget_warn');
    expect(kinds).toContain('el_balance_low');
    expect(kinds).toContain('deepseek_config_missing');
  });

  it('never throws on Firestore failures and never fabricates a balance', async () => {
    const { db } = await import('../lib/firebase-admin.js');
    db.mockImplementationOnce(() => { throw new Error('firestore down'); });
    const payload = await buildCostHealthDay({ day: '2026-11-17', fetchImpl: vi.fn() });
    expect(payload.elevenlabs.used).toBe(0);
    expect(payload.subscription).toBeNull();
    // Env budget is set in beforeEach → resolvable without Firestore.
    expect(payload.alerts.map((a) => a.kind)).toContain('deepseek_config_missing');
  });

  it('persists into costHealthDays/<day>', async () => {
    const payload = await buildCostHealthDay({ day: '2026-11-17', fetchImpl: vi.fn() });
    await persistCostHealthDay(payload);
    expect(__docs.get('costHealthDays/2026-11-17')).toMatchObject({ day: '2026-11-17', source: 'cron' });
  });
});
