import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: (n) => ({ __increment: n }),
    serverTimestamp: () => ({ __serverTimestamp: true }),
  },
}));

vi.mock('../lib/firebase-admin.js', () => {
  const docs = new Map();
  const applyValue = (current, next) => {
    if (next && typeof next === 'object' && typeof next.__increment === 'number') {
      return Number(current || 0) + next.__increment;
    }
    return next;
  };
  const mergeInto = (target, patch) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && !Array.isArray(value)
        && value.__increment === undefined && value.__serverTimestamp === undefined
        && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
        mergeInto(target[key], value);
      } else {
        target[key] = applyValue(target[key], value);
      }
    }
  };
  const makeRef = (path) => ({
    path,
    get: async () => ({
      exists: docs.has(path),
      data: () => docs.get(path),
    }),
    set: async (data, options = {}) => {
      if (!options.merge) {
        docs.set(path, JSON.parse(JSON.stringify(data, (k, v) => (v && typeof v === 'object' && v.__increment !== undefined) ? { ...v } : v)));
        return;
      }
      const existing = docs.get(path) || {};
      mergeInto(existing, data);
      docs.set(path, existing);
    },
  });
  return {
    db: vi.fn(() => ({
      doc: (path) => makeRef(path),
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
}));

const { db, __docs } = await import('../lib/firebase-admin.js');
const {
  AccountBudgetError,
  accountBudgetDayKey,
  consumeElevenLabsChars,
  cycleDaysFromPeriod,
  dailyCharsFromPlan,
  deepSeekPriceConfig,
  deepSeekUsageCostUsd,
  deepSeekUserDailyUsdCap,
  assertDeepSeekBudgetAvailable,
  fetchElevenLabsSubscription,
  projectNextResetAtMs,
  recordDeepSeekUsage,
  recordDeepSeekUsageSafe,
  refundElevenLabsChars,
  resetElevenLabsBudgetMemoForTests,
  resolveElevenLabsDailyCharBudget,
  ttsAccountChargeUnits,
  ttsUserDailyCharCap,
} = await import('../lib/account-budget.js');
const { logWarn } = await import('../lib/logger.js');

const DAY = new Date('2026-11-17T10:00:00.000Z');

function dayDoc() {
  return __docs.get(`accountBudgets/${accountBudgetDayKey(DAY)}`) || null;
}

let savedEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  __docs.clear();
  resetElevenLabsBudgetMemoForTests();
  vi.clearAllMocks();
});

afterEach(() => {
  process.env = savedEnv;
});

describe('accountBudgetDayKey', () => {
  it('is UTC-day scoped and versioned', () => {
    expect(accountBudgetDayKey(DAY)).toBe('v1_2026-11-17');
  });
});

describe('resolveElevenLabsDailyCharBudget', () => {
  it('uses the env override first', async () => {
    process.env.ELEVENLABS_DAILY_CHAR_BUDGET = '9000';
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl: vi.fn() });
    expect(resolved).toMatchObject({ budget: 9000, source: 'env' });
    expect(vi.mocked(logWarn)).not.toHaveBeenCalled();
  });

  it('derives from the live subscription (remaining ÷ weekly spread when the payload has no reset) and caches the config doc', async () => {
    delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
    process.env.ELEVENLABS_API_KEY = 'test-key';
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      tier: 'creator',
      character_limit: 100000,
      character_count: 40000,
    }), { status: 200 }));
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl });
    expect(resolved.budget).toBe(8571); // 60,000 remaining ÷ 7 days (reset ts optional & absent)
    expect(resolved.source).toBe('subscription');
    expect(resolved.characterLimit).toBe(100000);
    const config = __docs.get('accountBudgetConfig/elevenlabs_v1');
    expect(config).toMatchObject({ characterLimit: 100000, characterCount: 40000, dailyBudget: 8571, plan: 'creator' });
    expect(config.cycleDays).toBe(30); // default cycle for the projection
  });

  it('paces remaining plan chars against the provider reset and stores the reset', async () => {
    delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
    process.env.ELEVENLABS_API_KEY = 'test-key';
    const resetAtMs = DAY.getTime() + 2 * 86_400_000;
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      tier: 'creator',
      character_limit: 121000,
      character_count: 23980,
      next_character_count_reset_unix: Math.floor(resetAtMs / 1000),
    }), { status: 200 }));
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl });
    expect(resolved.budget).toBe(48510); // floor((121,000 − 23,980) ÷ 2 days)
    const config = __docs.get('accountBudgetConfig/elevenlabs_v1');
    expect(config.resetAtMs).toBe(resetAtMs);
    expect(config.resetAt).toBe(new Date(resetAtMs).toISOString());
  });

  it('stale config paces remaining chars against the stored reset too', async () => {
    delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
    __docs.set('accountBudgetConfig/elevenlabs_v1', {
      characterLimit: 121000,
      characterCount: 100000,
      resetAtMs: DAY.getTime() + 86_400_000,
      fetchedAtMs: DAY.getTime() - 48 * 3600 * 1000,
    });
    const fetchImpl = vi.fn(async () => { throw new Error('network down'); });
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl });
    expect(resolved.source).toBe('subscription-stale');
    expect(resolved.budget).toBe(21000);
    expect(logWarn).toHaveBeenCalledWith('account-budget', 'el_budget_from_stale_config', expect.any(Object));
  });

  it('projects the next reset from the last-known one when the payload omits the reset field', async () => {
    delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
    process.env.ELEVENLABS_API_KEY = 'test-key';
    const lastKnown = DAY.getTime() - 15 * 86_400_000; // reset observed 15 days ago, payload silent
    __docs.set('accountBudgetConfig/elevenlabs_v1', {
      characterLimit: 100000,
      characterCount: 40000,
      lastKnownResetAtMs: lastKnown,
      cycleDays: 30,
      fetchedAtMs: DAY.getTime() - 20 * 86_400_000, // long stale → live fetch runs
    });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      tier: 'creator',
      character_limit: 100000,
      character_count: 40000,
    }), { status: 200 }));
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl });
    // Projected reset = lastKnown + 30d = DAY + 15d → 60,000 remaining ÷ 15 days.
    expect(resolved.budget).toBe(4000);
    const config = __docs.get('accountBudgetConfig/elevenlabs_v1');
    expect(config.lastKnownResetAtMs).toBe(lastKnown); // carried forward, not lost
    expect(config.cycleDays).toBe(30);
  });

  it('re-fetches soon when a fresh doc cannot pace (no reset info) — poisoned docs self-heal', async () => {
    delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
    process.env.ELEVENLABS_API_KEY = 'test-key';
    // The 2026-11-30 shape: pre-pacing doc refreshed minutes before the fix
    // deployed — no reset fields at all, "fresh" for another 12h, budget
    // pinned to the old spread while two voice chats burned through it.
    __docs.set('accountBudgetConfig/elevenlabs_v1', {
      characterLimit: 121000,
      characterCount: 24990,
      dailyBudget: 4033,
      fetchedAtMs: DAY.getTime() - 31 * 60 * 1000, // fresh for the 12h TTL, stale past the 30min unpaced refresh
    });
    const resetAtMs = DAY.getTime() + 2 * 86_400_000;
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      tier: 'creator',
      character_limit: 121000,
      character_count: 24990,
      next_character_count_reset_unix: Math.floor(resetAtMs / 1000),
    }), { status: 200 }));
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1); // the poisoned doc did NOT block the live fetch
    expect(resolved.budget).toBe(48005); // 96,010 remaining ÷ 2 days to the real reset
    const config = __docs.get('accountBudgetConfig/elevenlabs_v1');
    expect(config.resetAtMs).toBe(resetAtMs);
    expect(config.lastKnownResetAtMs).toBe(resetAtMs);
  });

  it('a fresh doc that CAN pace does not hit the provider at all', async () => {
    delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
    __docs.set('accountBudgetConfig/elevenlabs_v1', {
      characterLimit: 121000,
      characterCount: 24990,
      resetAtMs: DAY.getTime() + 3 * 86_400_000,
      fetchedAtMs: DAY.getTime() - 5 * 60 * 1000,
    });
    const fetchImpl = vi.fn(async () => { throw new Error('must not be called'); });
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(resolved.source).toBe('subscription-stale');
    expect(resolved.budget).toBe(32003); // 96,010 ÷ 3 days
  });

  it('falls back to the cached config doc when the subscription API fails, and warns', async () => {
    delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
    __docs.set('accountBudgetConfig/elevenlabs_v1', {
      characterLimit: 300000,
      dailyBudget: 10000,
      fetchedAtMs: DAY.getTime() - 48 * 3600 * 1000,
    });
    const fetchImpl = vi.fn(async () => { throw new Error('network down'); });
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl });
    expect(resolved.source).toBe('subscription-stale');
    expect(resolved.budget).toBe(42857); // 300,000 ÷ 7 — no count, no reset known
    expect(logWarn).toHaveBeenCalledWith('account-budget', 'el_budget_from_stale_config', expect.any(Object));
  });

  it('fails open with a warn when no budget can be resolved at all', async () => {
    delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
    const fetchImpl = vi.fn(async () => new Response('no', { status: 500 }));
    const resolved = await resolveElevenLabsDailyCharBudget({ now: DAY, fetchImpl });
    expect(resolved.budget).toBeNull();
    expect(resolved.source).toBe('unknown');
    expect(logWarn).toHaveBeenCalledWith('account-budget', 'el_budget_unknown_fail_open', {});
  });
});

describe('fetchElevenLabsSubscription', () => {
  it('never sends the API key anywhere but the xi-api-key header', async () => {
    process.env.ELEVENLABS_API_KEY = 'secret-key';
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ character_limit: 1 }), { status: 200 }));
    await fetchElevenLabsSubscription({ fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe('https://api.elevenlabs.io/v1/user/subscription');
    expect(String(url)).not.toContain('secret-key');
    expect(init.headers['xi-api-key']).toBe('secret-key');
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('reads next_character_count_reset_unix (seconds) into resetAtMs', async () => {
    process.env.ELEVENLABS_API_KEY = 'secret-key';
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      character_limit: 121000,
      character_count: 400,
      next_character_count_reset_unix: 1800000000,
    }), { status: 200 }));
    const subscription = await fetchElevenLabsSubscription({ fetchImpl });
    expect(subscription.resetAtMs).toBe(1_800_000_000_000);
    expect(subscription.characterLimit).toBe(121000);
    expect(subscription.characterCount).toBe(400);
    expect(subscription.characterRefreshPeriod).toBeNull();
  });

  it('survives an absent reset timestamp (OPTIONAL field) and parses the refresh period', async () => {
    process.env.ELEVENLABS_API_KEY = 'secret-key';
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      tier: 'creator',
      character_limit: 121000,
      character_count: 400,
      character_refresh_period: 'monthly',
    }), { status: 200 }));
    const subscription = await fetchElevenLabsSubscription({ fetchImpl });
    expect(subscription.resetAtMs).toBeNull();
    expect(subscription.characterRefreshPeriod).toBe('monthly');
  });
});

describe('consumeElevenLabsChars', () => {
  it('accumulates usage and per-route rollups', async () => {
    await consumeElevenLabsChars({ route: 'vocab_audio', chars: 100, budget: 1000, now: DAY });
    await consumeElevenLabsChars({ route: 'vocab_audio', chars: 50, budget: 1000, now: DAY });
    await consumeElevenLabsChars({ route: 'tts', chars: 30, budget: 1000, now: DAY });
    const doc = dayDoc();
    expect(doc.el.chars.used).toBe(180);
    expect(doc.el.byRoute.vocab_audio).toEqual({ chars: 150, requests: 2 });
    expect(doc.el.byRoute.tts).toEqual({ chars: 30, requests: 1 });
  });

  it('rejects with a typed 429 error when the budget would be exceeded and does not write', async () => {
    await consumeElevenLabsChars({ route: 'tts', chars: 900, budget: 1000, now: DAY });
    await expect(consumeElevenLabsChars({ route: 'tts', chars: 200, budget: 1000, now: DAY }))
      .rejects.toBeInstanceOf(AccountBudgetError);
    const err = await consumeElevenLabsChars({ route: 'tts', chars: 200, budget: 1000, now: DAY }).catch((e) => e);
    expect(err.status).toBe(429);
    expect(err.errorCode).toBe('provider_budget_exceeded');
    expect(err.provider).toBe('elevenlabs');
    expect(err.used).toBe(900);
    expect(dayDoc().el.chars.used).toBe(900);
  });

  it('counts even without a known budget (fail-open) but never rejects', async () => {
    await consumeElevenLabsChars({ route: 'tts', chars: 500000, budget: null, now: DAY });
    expect(dayDoc().el.chars.used).toBe(500000);
  });

  it('emits an inline alert exactly once when crossing 60% and 85% of the budget', async () => {
    // 1000-char budget: 60% = 600, 85% = 850.
    await consumeElevenLabsChars({ route: 'tts', chars: 590, budget: 1000, now: DAY });
    expect(logWarn).not.toHaveBeenCalledWith('account-budget', 'cost_budget_alert', expect.anything());
    await consumeElevenLabsChars({ route: 'tts', chars: 20, budget: 1000, now: DAY }); // crosses 600
    expect(logWarn).toHaveBeenCalledWith('account-budget', 'cost_budget_alert',
      expect.objectContaining({ kind: 'el_char_budget_warn' }));
    vi.clearAllMocks();
    await consumeElevenLabsChars({ route: 'tts', chars: 240, budget: 1000, now: DAY }); // crosses 850
    expect(logWarn).toHaveBeenCalledWith('account-budget', 'cost_budget_alert',
      expect.objectContaining({ kind: 'el_char_budget_critical' }));
    vi.clearAllMocks();
    await consumeElevenLabsChars({ route: 'tts', chars: 10, budget: 1000, now: DAY }); // no new crossing
    expect(logWarn).not.toHaveBeenCalled();
    expect(dayDoc().el.alerted).toEqual({ warn: true, critical: true });
  });

  it('refund floors at zero and never goes negative', async () => {
    await consumeElevenLabsChars({ route: 'tts', chars: 100, budget: 1000, now: DAY });
    await refundElevenLabsChars({ route: 'tts', chars: 500, now: DAY });
    expect(dayDoc().el.chars.used).toBe(0);
  });

  it('refund on a day with no consumption is a no-op', async () => {
    await refundElevenLabsChars({ route: 'tts', chars: 500, now: DAY });
    expect(dayDoc()).toBeNull();
  });
});

describe('deepSeekUsageCostUsd', () => {
  const prices = { inputPerMTok: 0.27, outputPerMTok: 1.10, cacheReadPerMTok: 0.07 };

  it('prices cache-miss prompt + completion tokens per 1M', () => {
    const usd = deepSeekUsageCostUsd({ prompt_tokens: 1000, completion_tokens: 500 }, prices);
    // 1000*0.27/1e6 + 500*1.10/1e6 = 0.00027 + 0.00055
    expect(usd).toBeCloseTo(0.00082, 6);
  });

  it('uses the cheaper cache-read price for cache hits', () => {
    const usd = deepSeekUsageCostUsd({
      prompt_tokens: 1000,
      prompt_cache_hit_tokens: 800,
      prompt_cache_miss_tokens: 200,
      completion_tokens: 0,
    }, prices);
    expect(usd).toBeCloseTo((800 * 0.07 + 200 * 0.27) / 1e6, 6);
  });

  it('returns 0 for missing usage', () => {
    expect(deepSeekUsageCostUsd(null, prices)).toBe(0);
    expect(deepSeekUsageCostUsd({}, prices)).toBe(0);
  });
});

describe('deepSeekPriceConfig', () => {
  it('is not enforceable until budget AND prices are configured (names only, never invented)', () => {
    delete process.env.DEEPSEEK_DAILY_USD_BUDGET;
    delete process.env.DEEPSEEK_INPUT_USD_PER_MTOK;
    delete process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK;
    const cfg = deepSeekPriceConfig();
    expect(cfg.enforceable).toBe(false);
    expect(cfg.missing).toEqual([
      'DEEPSEEK_DAILY_USD_BUDGET',
      'DEEPSEEK_INPUT_USD_PER_MTOK',
      'DEEPSEEK_OUTPUT_USD_PER_MTOK',
    ]);
  });

  it('is enforceable with all three envs', () => {
    process.env.DEEPSEEK_DAILY_USD_BUDGET = '5';
    process.env.DEEPSEEK_INPUT_USD_PER_MTOK = '0.27';
    process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK = '1.10';
    expect(deepSeekPriceConfig().enforceable).toBe(true);
  });

  it('derives the per-user USD cap at ≤10% of the account budget', () => {
    expect(deepSeekUserDailyUsdCap(5)).toBe(0.5);
    expect(deepSeekUserDailyUsdCap(0.2)).toBe(0.05);
    expect(deepSeekUserDailyUsdCap(null)).toBeNull();
  });
});

describe('assertDeepSeekBudgetAvailable', () => {
  it('is a no-op when not enforceable (telemetry-only mode)', async () => {
    delete process.env.DEEPSEEK_DAILY_USD_BUDGET;
    await expect(assertDeepSeekBudgetAvailable({ uid: 'u1' })).resolves.toMatchObject({ enforceable: false });
  });

  it('rejects with a typed error once the account spend reached the budget', async () => {
    process.env.DEEPSEEK_DAILY_USD_BUDGET = '1';
    process.env.DEEPSEEK_INPUT_USD_PER_MTOK = '0.27';
    process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK = '1.10';
    await recordDeepSeekUsage({ route: 'conversation', provider: 'deepseek', usage: { prompt_tokens: 0, completion_tokens: 0 } });
    __docs.set(`accountBudgets/${accountBudgetDayKey()}`, {
      deepseek: { usd: { used: 1.0 } },
    });
    const err = await assertDeepSeekBudgetAvailable().catch((e) => e);
    expect(err).toBeInstanceOf(AccountBudgetError);
    expect(err.provider).toBe('deepseek');
    expect(err.status).toBe(429);
  });

  it('rejects a single user who already burned their daily USD share', async () => {
    process.env.DEEPSEEK_DAILY_USD_BUDGET = '1';
    process.env.DEEPSEEK_INPUT_USD_PER_MTOK = '0.27';
    process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK = '1.10';
    const todayKey = accountBudgetDayKey().slice(3);
    __docs.set(`users/abuser/limits/deepseek_usd_daily`, { period: todayKey, count: 0.1 }); // cap = 0.1
    const err = await assertDeepSeekBudgetAvailable({ uid: 'abuser' }).catch((e) => e);
    expect(err).toBeInstanceOf(AccountBudgetError);
    expect(err.scope).toBe('user');
  });
});

describe('recordDeepSeekUsage', () => {
  const prices = { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: 1 };

  it('records tokens and usd per route, and accumulates the per-user bucket', async () => {
    const original = process.env.DEEPSEEK_INPUT_USD_PER_MTOK;
    process.env.DEEPSEEK_INPUT_USD_PER_MTOK = '1';
    process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK = '2';
    await recordDeepSeekUsage({
      route: 'caption_translation',
      provider: 'deepseek',
      usage: { prompt_tokens: 1000, completion_tokens: 500 },
      uid: 'user-1',
      now: DAY,
    });
    const doc = dayDoc();
    expect(doc.deepseek.usd.used).toBeCloseTo(0.002, 6);
    expect(doc.deepseek.byRoute.caption_translation).toMatchObject({
      requests: 1,
      promptTokens: 1000,
      completionTokens: 500,
    });
    const userDoc = __docs.get('users/user-1/limits/deepseek_usd_daily');
    expect(userDoc.count).toBeCloseTo(0.002, 6);
    if (original === undefined) delete process.env.DEEPSEEK_INPUT_USD_PER_MTOK;
  });

  it('records glm calls with zero usd (requests-only visibility)', async () => {
    await recordDeepSeekUsage({ route: 'voice', provider: 'glm', usage: null, now: DAY });
    const doc = dayDoc();
    expect(doc.deepseek.byRoute.voice).toEqual({ requests: 1, promptTokens: 0, completionTokens: 0, usd: 0 });
    expect(doc.deepseek.usd.used).toBe(0);
  });

  it('never throws (recordDeepSeekUsageSafe swallows Firestore failures)', async () => {
    db.mockImplementationOnce(() => { throw new Error('firestore down'); });
    await expect(recordDeepSeekUsageSafe({ route: 'plan', provider: 'deepseek', usage: {}, now: DAY }))
      .resolves.toBeUndefined();
    expect(logWarn).toHaveBeenCalledWith('account-budget', 'deepseek_telemetry_failed', expect.any(Object));
  });

  it('crossing the USD budget emits the inline alert once', async () => {
    process.env.DEEPSEEK_DAILY_USD_BUDGET = '0.001';
    process.env.DEEPSEEK_INPUT_USD_PER_MTOK = '1';
    process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK = '1';
    await recordDeepSeekUsage({
      route: 'conversation',
      provider: 'deepseek',
      usage: { prompt_tokens: 700, completion_tokens: 0 },
      now: DAY,
    });
    expect(logWarn).toHaveBeenCalledWith('account-budget', 'cost_budget_alert',
      expect.objectContaining({ kind: 'deepseek_budget_warn', provider: 'deepseek' }));
    vi.clearAllMocks();
    await recordDeepSeekUsage({
      route: 'conversation',
      provider: 'deepseek',
      usage: { prompt_tokens: 700, completion_tokens: 0 },
      now: DAY,
    });
    // Second crossing (85%) fires critical; a third call adds no new alert.
    const kinds = vi.mocked(logWarn).mock.calls.filter((c) => c[1] === 'cost_budget_alert').map((c) => c[2]?.kind);
    expect(kinds).toContain('deepseek_budget_critical');
  });
});

describe('ttsUserDailyCharCap', () => {
  it('env override wins', () => {
    process.env.ELEVENLABS_TTS_USER_DAILY_CHAR_CAP = '12345';
    expect(ttsUserDailyCharCap(999999)).toBe(12345);
  });

  it('is 10% of the account budget, clamped to a usable floor and a hard ceiling', () => {
    expect(ttsUserDailyCharCap(50000)).toBe(5000);
    expect(ttsUserDailyCharCap(1000000)).toBe(50000);
    expect(ttsUserDailyCharCap(3333)).toBe(5000); // floor keeps the product usable
  });

  it('falls back to a conservative cap while the budget is unknown', () => {
    delete process.env.ELEVENLABS_TTS_USER_DAILY_CHAR_CAP;
    expect(ttsUserDailyCharCap(null)).toBe(20000);
  });
});

describe('dailyCharsFromPlan', () => {
  it('spreads the remaining allowance over a week when no reset is usable, with a floor', () => {
    expect(dailyCharsFromPlan(100000)).toBe(14285); // 100,000 ÷ 7
    expect(dailyCharsFromPlan(6000)).toBe(1000); // 6,000 ÷ 7 → floor keeps it usable
    expect(dailyCharsFromPlan(null)).toBeNull();
  });

  it('paces the REMAINING allowance across the days until the provider reset', () => {
    // The 2026-11-29 outage shape: Creator plan (121k/30d) mid-cycle with
    // ~97k unused chars still budgeted at 4,033/day → every day hit 429s.
    const resetAtMs = DAY.getTime() + 2 * 86_400_000;
    expect(dailyCharsFromPlan(121000, { characterCount: 23980, resetAtMs, now: DAY })).toBe(48510);
    // No reset timestamp → weekly spread of the remainder (never limit/30:
    // that pinned the budget BELOW a single voice session).
    expect(dailyCharsFromPlan(121000, { characterCount: 23980, now: DAY })).toBe(13860);
    // No usage count → full allowance over the reset window.
    expect(dailyCharsFromPlan(121000, { resetAtMs, now: DAY })).toBe(60500);
  });

  it('spends fast when the reset already passed and never budgets beyond the remainder', () => {
    const pastReset = DAY.getTime() - 3600_000;
    expect(dailyCharsFromPlan(121000, { characterCount: 23980, resetAtMs: pastReset, now: DAY })).toBe(97020);
    expect(dailyCharsFromPlan(10000, { characterCount: 40000, now: DAY })).toBe(1000); // over count → floor
  });
});

describe('cycleDaysFromPeriod', () => {
  it('maps provider refresh/billing periods to cycle days', () => {
    expect(cycleDaysFromPeriod('monthly')).toBe(30);
    expect(cycleDaysFromPeriod('3-month')).toBe(90);
    expect(cycleDaysFromPeriod('6_month')).toBe(180);
    expect(cycleDaysFromPeriod('annual')).toBe(365);
    expect(cycleDaysFromPeriod('yearly')).toBe(365);
    expect(cycleDaysFromPeriod('')).toBeNull();
    expect(cycleDaysFromPeriod('weird')).toBeNull();
  });
});

describe('projectNextResetAtMs', () => {
  it('an observed reset always wins', () => {
    const observed = DAY.getTime() + 86_400_000;
    expect(projectNextResetAtMs({
      observedResetAtMs: observed,
      lastKnownResetAtMs: DAY.getTime() - 90 * 86_400_000,
      now: DAY,
    })).toBe(observed);
  });

  it('steps the last-known reset forward in whole cycles until it lies in the future', () => {
    const lastKnown = DAY.getTime() - 65 * 86_400_000; // two monthly cycles ago + 25 days
    const projected = projectNextResetAtMs({ lastKnownResetAtMs: lastKnown, cycleDays: 30, now: DAY });
    expect(projected).toBe(lastKnown + 3 * 30 * 86_400_000);
    expect(projected).toBeGreaterThan(DAY.getTime());
  });

  it('returns null with nothing to project from and survives corrupt inputs', () => {
    expect(projectNextResetAtMs({ now: DAY })).toBeNull();
    expect(projectNextResetAtMs({ lastKnownResetAtMs: null, now: DAY })).toBeNull();
    // Epoch-era corrupt stamp: the bounded roll-forward (120 cycles) gives up
    // instead of lying — the caller falls back to the weekly spread.
    expect(projectNextResetAtMs({ lastKnownResetAtMs: 1000, cycleDays: 30, now: DAY })).toBeNull();
    expect(projectNextResetAtMs({ lastKnownResetAtMs: DAY.getTime(), cycleDays: NaN, now: DAY })).toBe(DAY.getTime() + 30 * 86_400_000);
  });
});

describe('ttsAccountChargeUnits', () => {
  it('bills flash/turbo at 0.5 credits per character (ceil)', () => {
    expect(ttsAccountChargeUnits({ chars: 34, model: 'eleven_flash_v2_5' })).toBe(17);
    expect(ttsAccountChargeUnits({ chars: 41, model: 'eleven_turbo_v2_5' })).toBe(21);
    expect(ttsAccountChargeUnits({ chars: 0, model: 'eleven_flash_v2_5' })).toBe(0);
  });

  it('bills unknown models 1:1 (conservative)', () => {
    expect(ttsAccountChargeUnits({ chars: 34, model: 'eleven_multilingual_v2' })).toBe(34);
    expect(ttsAccountChargeUnits({ chars: 34, model: null })).toBe(34);
  });
});
