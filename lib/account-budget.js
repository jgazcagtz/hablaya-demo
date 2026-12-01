// Account-level cost guards for the two pay-per-use providers.
//
// Ground truth: on 2026-11-16 the ElevenLabs credit balance hit zero at
// 16:20 UTC and voice was dead for ~5 hours with real users failing. The only
// limits that existed were per-user and enormous (200k TTS chars/day/user ≈
// 2× a Creator plan's monthly quota in a single day), and nothing anywhere
// counted spend against the *account's* real balance.
//
// This module owns three things:
//   1. Resolving the daily account budgets at runtime — ElevenLabs chars come
//      from env (ELEVENLABS_DAILY_CHAR_BUDGET) or, when unset, from the real
//      plan via GET /v1/user/subscription (the same non-billable lookup
//      lib/course-audio-production.js uses), paced as remaining plan chars ÷
//      days until next_character_count_reset_unix. The plan is
//      never hardcoded: if the subscription call fails we fall back to the
//      last cached config doc and, failing that, fail OPEN with a structured
//      warn — a flaky management API must not mute the flagship; the daily
//      counter still records every char so enforcement resumes the moment the
//      budget becomes known.
//   2. Day-scoped Firestore counters (collection `accountBudgets`, doc
//      `v1_YYYY-MM-DD` UTC) with per-route rollups and inline 60%/85% crossing
//      alerts, mirroring lib/ratelimit.js's consume() transaction pattern.
//   3. DeepSeek token telemetry + USD budget: usage comes from the provider
//      response itself; prices/budget come from env only (never invented —
//      see .env.example for the owner's source-and-date requirement) and
//      enforcement stays off (telemetry-only) until they are configured.
//
// Firestore discipline: all keys are versioned (`v1_`), docs are created
// lazily per UTC day, nothing is ever deleted or backfilled.

import { db } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { logWarn } from './logger.js';
import { sendBudgetCriticalEmail } from './budget-alert-email.js';

export const ELEVENLABS_SUBSCRIPTION_ENDPOINT = 'https://api.elevenlabs.io/v1/user/subscription';
export const ELEVENLABS_SUBSCRIPTION_CACHE_MS = 12 * 60 * 60 * 1000;
export const ELEVENLABS_BUDGET_MEMO_TTL_MS = 10 * 60 * 1000;
// A config doc that cannot pace (no reset date AND no last-known reset to
// project from) is only trusted for this long before we ask the provider
// again. next_character_count_reset_unix is OPTIONAL in the subscription
// payload ("only present when a reset is scheduled" — elevenlabs.io docs),
// so a doc written during an absent-reset window would otherwise pin a
// degenerate spread for half a day: the 2026-11-30 report was exactly that —
// a pre-pacing doc refreshed 5 minutes before the fix deployed kept the
// limit/30 spread (≈3.2k chars) alive all day and two voice chats 429'd.
export const ELEVENLABS_BUDGET_DOC_REFRESH_MS = 30 * 60 * 1000;

export const COST_ALERT_THRESHOLDS = { warn: 0.6, critical: 0.85 };

// Per-user shaping floors/ceilings. The ACCOUNT budget is the hard wall; the
// per-user cap only spreads access, so it carries a usability floor — a
// derived 10% of a small plan (e.g. 333 chars on Creator) would strangle the
// flagship while the account budget already prevents the outage.
export const TTS_USER_CAP_MIN = 5000;
export const TTS_USER_CAP_MAX = 50000;
export const TTS_USER_CAP_FALLBACK = 20000;

export class AccountBudgetError extends Error {
  constructor(provider, { used, limit, route } = {}) {
    super(`provider_budget_exceeded:${provider}`);
    this.status = 429;
    this.errorCode = 'provider_budget_exceeded';
    this.provider = provider;
    this.scope = route === 'user' ? 'user' : 'account';
    this.used = used;
    this.limit = limit;
    this.route = route || null;
    // lib/auth-node.js handleError merges .detail into the JSON body, so
    // every route that defers to it gets the typed 429 shape for free.
    this.detail = { errorCode: 'provider_budget_exceeded', provider, scope: this.scope };
  }
}

export function accountBudgetDayKey(now = new Date()) {
  return `v1_${now.toISOString().slice(0, 10)}`;
}

function positiveNumber(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function envElevenLabsDailyCharBudget() {
  const n = positiveNumber(process.env.ELEVENLABS_DAILY_CHAR_BUDGET);
  return n == null ? null : Math.floor(n);
}

// ---------------------------------------------------------------------------
// ElevenLabs daily char budget resolution (env → subscription → cached doc).
// ---------------------------------------------------------------------------

export async function fetchElevenLabsSubscription({ fetchImpl = globalThis.fetch } = {}) {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) {
    throw Object.assign(new Error('missing_elevenlabs_key'), { code: 'missing_elevenlabs_key' });
  }
  let res;
  try {
    res = await fetchImpl(ELEVENLABS_SUBSCRIPTION_ENDPOINT, {
      method: 'GET',
      headers: { accept: 'application/json', 'xi-api-key': key },
    });
  } catch {
    throw Object.assign(new Error('elevenlabs_subscription_unreachable'), { code: 'unreachable' });
  }
  if (!res.ok) {
    throw Object.assign(new Error(`elevenlabs_subscription_http_${res.status}`), { code: 'rejected', status: res.status });
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw Object.assign(new Error('elevenlabs_subscription_invalid'), { code: 'invalid' });
  }
  const characterLimit = positiveNumber(data?.character_limit ?? data?.credit_limit);
  const characterCount = Number(data?.character_count ?? data?.credit_count);
  const resetUnix = Number(data?.next_character_count_reset_unix);
  const refreshPeriod = [data?.character_refresh_period, data?.billing_period]
    .find((v) => typeof v === 'string' && v.length > 0) || null;
  return {
    characterLimit: characterLimit == null ? null : Math.floor(characterLimit),
    characterCount: Number.isFinite(characterCount) && characterCount >= 0 ? Math.floor(characterCount) : null,
    // Unix SECONDS in the provider payload → ms internally. OPTIONAL — absent
    // unless a reset is scheduled; pacing must survive its absence.
    resetAtMs: Number.isFinite(resetUnix) && resetUnix > 0 ? resetUnix * 1000 : null,
    characterRefreshPeriod: refreshPeriod,
    plan: typeof data?.tier === 'string' ? data.tier : null,
  };
}

export function dailyCharsFromPlan(characterLimit, { characterCount = null, resetAtMs = null, now = new Date() } = {}) {
  const limit = positiveNumber(characterLimit);
  if (limit == null) return null;
  // Pace the REAL allowance: whatever is left of the plan divided by the days
  // until the provider resets its counter, so mid-cycle days can spend the
  // unused balance. When no reset is usable, spread the remainder across a
  // WEEK rather than the nominal 30-day cycle: `remaining` is still the hard
  // ceiling (the budget can never outspend the plan), the 60%/85% alerts fire
  // long before a drain could complete, and the spread self-corrects as
  // remaining shrinks. The 30-day default that preceded this starved the
  // flagship to ≈3-4k chars/day mid-cycle — the 2026-11-29/30 outages. A
  // floor keeps tiny plans from deriving a degenerate zero-day budget; a
  // reset already in the past (stale cache) clamps to 1 day — spend the
  // remainder, never budget beyond the plan.
  const remaining = Math.max(0, limit - Math.max(0, Math.floor(Number(characterCount)) || 0));
  let daysRemaining = 7;
  if (Number.isFinite(resetAtMs) && resetAtMs > 0) {
    daysRemaining = Math.ceil((resetAtMs - now.getTime()) / 86_400_000);
    if (!Number.isFinite(daysRemaining) || daysRemaining < 1) daysRemaining = 1;
  }
  return Math.max(1000, Math.floor(remaining / daysRemaining));
}

// Cycle length implied by the subscription's refresh/billing period, used to
// project the next reset when the payload omits the reset timestamp.
export function cycleDaysFromPeriod(period) {
  const p = String(period || '').toLowerCase().replace(/[\s_]+/g, '-');
  if (!p) return null;
  if (/^3-month/.test(p)) return 90;
  if (/^6-month/.test(p)) return 180;
  if (/annual|year/.test(p)) return 365;
  if (/month/.test(p)) return 30;
  return null;
}

/**
 * Best-effort reset timestamp for pacing when the provider payload omits the
 * OPTIONAL next_character_count_reset_unix. An observed reset wins; else the
 * last reset we ever recorded is stepped forward in whole cycles until it
 * lies in the future (Creator = monthly → 30d); else null — the caller then
 * falls back to dailyCharsFromPlan's weekly spread.
 */
export function projectNextResetAtMs({ observedResetAtMs = null, lastKnownResetAtMs = null, cycleDays = 30, now = new Date() } = {}) {
  if (Number.isFinite(observedResetAtMs) && observedResetAtMs > 0) return observedResetAtMs;
  if (!Number.isFinite(lastKnownResetAtMs) || lastKnownResetAtMs <= 0) return null;
  const days = Number.isFinite(cycleDays) && cycleDays > 0 ? Math.floor(cycleDays) : 30;
  const step = days * 86_400_000;
  let candidate = lastKnownResetAtMs;
  // Bounded: a corrupt lastKnown (epoch-era timestamp) must not loop forever.
  for (let i = 0; i < 120 && candidate <= now.getTime(); i += 1) candidate += step;
  return candidate > now.getTime() ? candidate : null;
}

// ElevenLabs bills TTS in CREDITS: the models this app synthesizes with
// (eleven_flash_v2_5 / eleven_turbo_v2_5 — lib/elevenlabs.js resolveTtsRequestMeta)
// cost 0.5 credits per character; multilingual-class models cost 1. The plan's
// character_limit / character_count are credits too, so charging the ACCOUNT
// budget full text length would starve it to half the plan's real capacity.
// Unknown/other models stay 1:1 (conservative).
export function ttsAccountChargeUnits({ chars, model } = {}) {
  const units = Math.max(0, Math.floor(Number(chars) || 0));
  if (!units) return 0;
  return /flash|turbo/i.test(String(model || '')) ? Math.ceil(units / 2) : units;
}

async function readElevenLabsConfigDoc() {
  try {
    const snap = await db().doc('accountBudgetConfig/elevenlabs_v1').get();
    return snap.exists ? (snap.data() || {}) : null;
  } catch {
    return null;
  }
}

async function writeElevenLabsConfigDoc(payload) {
  try {
    await db().doc('accountBudgetConfig/elevenlabs_v1').set(payload, { merge: true });
  } catch (e) {
    logWarn('account-budget', 'el_config_write_failed', { err: e?.message || String(e) });
  }
}

let _elBudgetMemo = null;

export function resetElevenLabsBudgetMemoForTests() {
  _elBudgetMemo = null;
}

function memoizeElBudget(budget, source, characterLimit) {
  _elBudgetMemo = { budget, source, characterLimit, at: Date.now() };
  return { budget, source, characterLimit };
}

export function cachedElevenLabsBudgetMemo() {
  return _elBudgetMemo && Date.now() - _elBudgetMemo.at <= ELEVENLABS_BUDGET_MEMO_TTL_MS
    ? { ..._elBudgetMemo }
    : null;
}

/**
 * Resolve the daily account TTS budget (provider CREDITS).
 * Precedence: env ELEVENLABS_DAILY_CHAR_BUDGET → live subscription (cached
 * 12h in accountBudgetConfig/elevenlabs_v1) → any cached config doc → null
 * (fail-open + warn). The reset timestamp drives pacing; when the payload
 * omits it (optional field), the last reset we ever recorded is projected
 * forward in whole cycles, and docs that know no reset at all go stale after
 * ELEVENLABS_BUDGET_DOC_REFRESH_MS so a poisoned doc cannot pin the weekly
 * floor for half a day. Returns { budget, source, characterLimit }.
 */
export async function resolveElevenLabsDailyCharBudget({ now = new Date(), fetchImpl = globalThis.fetch } = {}) {
  const fromEnv = envElevenLabsDailyCharBudget();
  if (fromEnv != null) return memoizeElBudget(fromEnv, 'env', null);

  const memo = cachedElevenLabsBudgetMemo();
  if (memo) return memo;

  const doc = await readElevenLabsConfigDoc();
  const docHasPacing = Number.isFinite(doc?.resetAtMs) && doc.resetAtMs > 0
    || Number.isFinite(doc?.lastKnownResetAtMs) && doc.lastKnownResetAtMs > 0;
  const docFresh = doc && typeof doc.fetchedAtMs === 'number'
    && now.getTime() - doc.fetchedAtMs <= (docHasPacing ? ELEVENLABS_SUBSCRIPTION_CACHE_MS : ELEVENLABS_BUDGET_DOC_REFRESH_MS);

  if (!docFresh) {
    try {
      const subscription = await fetchElevenLabsSubscription({ fetchImpl });
      if (subscription.characterLimit != null) {
        // Never drop a previously observed reset just because this payload
        // omits it: carry it forward so the projection keeps working.
        const lastKnownResetAtMs = subscription.resetAtMs != null
          ? subscription.resetAtMs
          : (Number.isFinite(doc?.lastKnownResetAtMs) && doc.lastKnownResetAtMs > 0 ? doc.lastKnownResetAtMs : null);
        const cycleDays = cycleDaysFromPeriod(subscription.characterRefreshPeriod)
          ?? (Number.isFinite(doc?.cycleDays) && doc.cycleDays > 0 ? doc.cycleDays : null)
          ?? 30;
        const projectedResetAtMs = projectNextResetAtMs({
          observedResetAtMs: subscription.resetAtMs,
          lastKnownResetAtMs,
          cycleDays,
          now,
        });
        const budget = dailyCharsFromPlan(subscription.characterLimit, {
          characterCount: subscription.characterCount,
          resetAtMs: projectedResetAtMs,
          now,
        });
        await writeElevenLabsConfigDoc({
          characterLimit: subscription.characterLimit,
          characterCount: subscription.characterCount,
          resetAtMs: subscription.resetAtMs,
          resetAt: subscription.resetAtMs ? new Date(subscription.resetAtMs).toISOString() : null,
          lastKnownResetAtMs,
          cycleDays,
          characterRefreshPeriod: subscription.characterRefreshPeriod,
          plan: subscription.plan,
          dailyBudget: budget,
          fetchedAtMs: now.getTime(),
          fetchedAt: FieldValue.serverTimestamp(),
        });
        return memoizeElBudget(budget, 'subscription', subscription.characterLimit);
      }
      logWarn('account-budget', 'el_subscription_unusable_limit', { plan: subscription.plan });
    } catch (e) {
      logWarn('account-budget', 'el_subscription_fetch_failed', { err: e?.message || String(e), code: e?.code || null });
    }
  }

  if (doc && typeof doc.characterLimit === 'number' && doc.characterLimit > 0) {
    const cycleDays = cycleDaysFromPeriod(doc.characterRefreshPeriod)
      ?? (Number.isFinite(doc.cycleDays) && doc.cycleDays > 0 ? doc.cycleDays : null)
      ?? 30;
    const projectedResetAtMs = projectNextResetAtMs({
      observedResetAtMs: Number.isFinite(doc.resetAtMs) && doc.resetAtMs > 0 ? doc.resetAtMs : null,
      lastKnownResetAtMs: Number.isFinite(doc.lastKnownResetAtMs) && doc.lastKnownResetAtMs > 0 ? doc.lastKnownResetAtMs : null,
      cycleDays,
      now,
    });
    const budget = dailyCharsFromPlan(doc.characterLimit, {
      characterCount: typeof doc.characterCount === 'number' ? doc.characterCount : null,
      resetAtMs: projectedResetAtMs,
      now,
    });
    logWarn('account-budget', 'el_budget_from_stale_config', { characterLimit: doc.characterLimit });
    return memoizeElBudget(budget, 'subscription-stale', doc.characterLimit);
  }

  logWarn('account-budget', 'el_budget_unknown_fail_open', {});
  return memoizeElBudget(null, 'unknown', null);
}

// ---------------------------------------------------------------------------
// Day counter (ElevenLabs chars + DeepSeek tokens/USD) with inline alerts.
// ---------------------------------------------------------------------------

function thresholdCrossings(prevUsed, nextUsed, budget) {
  const crossings = [];
  if (budget == null || budget <= 0) return crossings;
  for (const [key, share] of Object.entries(COST_ALERT_THRESHOLDS)) {
    const threshold = budget * share;
    if (prevUsed < threshold && nextUsed >= threshold) crossings.push({ key, share });
  }
  return crossings;
}

/**
 * Atomically charge TTS chars against the account day budget. Mirrors
 * ratelimit.consume(): rejects (throws AccountBudgetError) instead of writing
 * when the charge would exceed `budget`; a null budget fails open but still
 * counts. By-route rollup feeds the daily cost report; refunds only adjust
 * the exact `used` figure (rollups keep gross values by design).
 */
export async function consumeElevenLabsChars({ route, chars, budget = null, now = new Date() }) {
  const units = Math.max(0, Math.floor(Number(chars) || 0));
  const ref = db().doc(`accountBudgets/${accountBudgetDayKey(now)}`);
  if (!units) return { used: 0, budget };
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const el = (snap.exists ? snap.data() || {} : {}).el || {};
    const prevUsed = Number(el.chars?.used) || 0;
    if (budget != null && prevUsed + units > budget) {
      return { allowed: false, used: prevUsed, budget };
    }
    const nextUsed = prevUsed + units;
    const byRoute = el.byRoute && typeof el.byRoute === 'object' ? el.byRoute : {};
    const routeEntry = byRoute[route] && typeof byRoute[route] === 'object' ? byRoute[route] : {};
    const alerted = el.alerted && typeof el.alerted === 'object' ? el.alerted : {};
    const patch = {
      el: {
        chars: { used: nextUsed, updatedAt: FieldValue.serverTimestamp() },
        byRoute: { [route]: {
          chars: (Number(routeEntry.chars) || 0) + units,
          requests: (Number(routeEntry.requests) || 0) + 1,
        } },
      },
    };
    const crossings = thresholdCrossings(prevUsed, nextUsed, budget);
    for (const crossing of crossings) {
      if (!alerted[crossing.key]) {
        patch.el.alerted = { ...(patch.el.alerted || {}), [crossing.key]: true };
        (patch.el.alerts ||= []).push(`el_char_budget_${crossing.key}`);
      }
    }
    tx.set(ref, patch, { merge: true });
    return { allowed: true, used: nextUsed, budget, alerts: patch.el.alerts || [] };
  });
  if (!result.allowed) throw new AccountBudgetError('elevenlabs', { used: result.used, limit: budget, route });
  for (const kind of result.alerts || []) {
    logWarn('account-budget', 'cost_budget_alert', { kind, provider: 'elevenlabs', used: result.used, budget, route });
    // The 2026-11-29 outage crossed this threshold daily for a week with
    // nobody watching the logs — critical crossings also reach the owner's
    // inbox (fire-and-forget, deduped per day+kind, never blocks the route).
    if (kind.endsWith('_critical')) {
      sendBudgetCriticalEmail({
        kind,
        provider: 'elevenlabs',
        used: result.used,
        budget,
        dayKey: accountBudgetDayKey(now),
        route,
      });
    }
  }
  return { used: result.used, budget };
}

/**
 * Refund account chars when the provider failed BEFORE billing (fetch error /
 * non-ok upstream). Like ratelimit's units<0 path, floors at zero; a refund
 * never exceeds what was actually charged today.
 */
export async function refundElevenLabsChars({ route, chars, now = new Date() }) {
  const units = Math.max(0, Math.floor(Number(chars) || 0));
  if (!units) return;
  const ref = db().doc(`accountBudgets/${accountBudgetDayKey(now)}`);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const el = (snap.data() || {}).el || {};
    const used = Math.max(0, (Number(el.chars?.used) || 0) - units);
    tx.set(ref, { el: { chars: { used, updatedAt: FieldValue.serverTimestamp() } } }, { merge: true });
  }).catch((e) => logWarn('account-budget', 'el_refund_failed', { route, err: e?.message || String(e) }));
}

/** Telemetry-only increment (e.g. cache hits) — never blocks a request. */
export async function recordElevenLabsRouteCounter(route, field, units = 1, now = new Date()) {
  try {
    const ref = db().doc(`accountBudgets/${accountBudgetDayKey(now)}`);
    await ref.set({
      el: { byRoute: { [route]: { [field]: FieldValue.increment(Math.max(0, Math.floor(units) || 0)) } } },
    }, { merge: true });
  } catch (e) {
    logWarn('account-budget', 'el_counter_failed', { route, field, err: e?.message || String(e) });
  }
}

export async function readAccountBudgetDay(dayKey, now = new Date()) {
  const key = dayKey || accountBudgetDayKey(now);
  try {
    const snap = await db().doc(`accountBudgets/${key}`).get();
    return snap.exists ? (snap.data() || {}) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// DeepSeek pricing config + token telemetry + USD budget.
// ---------------------------------------------------------------------------

export function deepSeekPriceConfig() {
  const inputPerMTok = positiveNumber(process.env.DEEPSEEK_INPUT_USD_PER_MTOK);
  const outputPerMTok = positiveNumber(process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK);
  const cacheReadPerMTok = positiveNumber(process.env.DEEPSEEK_CACHE_READ_USD_PER_MTOK) ?? inputPerMTok;
  const budgetUsd = positiveNumber(process.env.DEEPSEEK_DAILY_USD_BUDGET);
  const missing = [];
  if (budgetUsd == null) missing.push('DEEPSEEK_DAILY_USD_BUDGET');
  if (inputPerMTok == null) missing.push('DEEPSEEK_INPUT_USD_PER_MTOK');
  if (outputPerMTok == null) missing.push('DEEPSEEK_OUTPUT_USD_PER_MTOK');
  return {
    inputPerMTok,
    outputPerMTok,
    cacheReadPerMTok,
    budgetUsd,
    enforceable: missing.length === 0,
    missing,
  };
}

/** Pure USD math over a provider usage object (price per 1M tokens). */
export function deepSeekUsageCostUsd(usage = {}, prices = deepSeekPriceConfig()) {
  usage = usage || {};
  const prompt = Number(usage.prompt_tokens) || 0;
  const completion = Number(usage.completion_tokens) || 0;
  if (!prompt && !completion) return 0;
  const hits = Number(usage.prompt_cache_hit_tokens) || 0;
  const missTokens = Number.isFinite(Number(usage.prompt_cache_miss_tokens))
    ? Number(usage.prompt_cache_miss_tokens)
    : Math.max(0, prompt - hits);
  const usd = (Math.max(0, missTokens) * (prices.inputPerMTok || 0)
    + hits * (prices.cacheReadPerMTok || 0)
    + completion * (prices.outputPerMTok || 0)) / 1e6;
  // Nine decimals = nano-dollar resolution: single calls land in the 1e-6..1e-4
  // USD range, where toFixed(6) alone would introduce percent-level drift.
  return Number(usd.toFixed(9));
}

export function deepSeekUserDailyUsdCap(budgetUsd) {
  if (budgetUsd == null) return null;
  return Math.min(5, Math.max(0.05, Number((budgetUsd * 0.1).toFixed(4))));
}

/**
 * Pre-call gate. Uses the recorded spend so far (tokens are only knowable
 * after completion), so the boundary overshoot is exactly one call — that is
 * the honest trade for exact accounting without token estimates.
 */
export async function assertDeepSeekBudgetAvailable({ uid } = {}) {
  const cfg = deepSeekPriceConfig();
  if (!cfg.enforceable) return { enforceable: false, missing: cfg.missing };
  const snap = await db().doc(`accountBudgets/${accountBudgetDayKey()}`).get().catch(() => null);
  const accountUsed = Number(snap?.data()?.deepseek?.usd?.used) || 0;
  if (cfg.budgetUsd != null && accountUsed >= cfg.budgetUsd) {
    throw new AccountBudgetError('deepseek', { used: accountUsed, limit: cfg.budgetUsd, route: 'account' });
  }
  if (uid) {
    const cap = deepSeekUserDailyUsdCap(cfg.budgetUsd);
    const userSnap = await db().doc(`users/${uid}/limits/deepseek_usd_daily`).get().catch(() => null);
    const data = userSnap?.data() || {};
    const userUsed = data.period === accountBudgetDayKey().slice(3) ? Number(data.count) || 0 : 0;
    if (cap != null && userUsed >= cap) {
      throw new AccountBudgetError('deepseek', { used: userUsed, limit: cap, route: 'user' });
    }
  }
  return { enforceable: true };
}

/**
 * Post-call telemetry + budget accumulation. route = provider task
 * (conversation / chat_background / caption_translation / plan / voice / …),
 * usage = the provider's usage object (prompt/completion tokens). Never
 * throws — telemetry must not take a learner turn down with it.
 */
export async function recordDeepSeekUsage({ route, provider, usage = null, uid = null, now = new Date() }) {
  usage = usage || {};
  const prices = deepSeekPriceConfig();
  const usd = provider === 'deepseek' ? deepSeekUsageCostUsd(usage, prices) : 0;
  const promptTokens = Number(usage?.prompt_tokens) || 0;
  const completionTokens = Number(usage?.completion_tokens) || 0;
  const ref = db().doc(`accountBudgets/${accountBudgetDayKey(now)}`);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const deepseek = (snap.exists ? snap.data() || {} : {}).deepseek || {};
    const prevUsed = Number(deepseek.usd?.used) || 0;
    const nextUsed = Number((prevUsed + usd).toFixed(9));
    const byRoute = deepseek.byRoute && typeof deepseek.byRoute === 'object' ? deepseek.byRoute : {};
    const routeEntry = byRoute[route] && typeof byRoute[route] === 'object' ? byRoute[route] : {};
    const alerted = deepseek.alerted && typeof deepseek.alerted === 'object' ? deepseek.alerted : {};
    const patch = {
      deepseek: {
        usd: { used: nextUsed, updatedAt: FieldValue.serverTimestamp() },
        byRoute: { [route]: {
          requests: (Number(routeEntry.requests) || 0) + 1,
          promptTokens: (Number(routeEntry.promptTokens) || 0) + promptTokens,
          completionTokens: (Number(routeEntry.completionTokens) || 0) + completionTokens,
          usd: Number(((Number(routeEntry.usd) || 0) + usd).toFixed(9)),
        } },
      },
    };
    const crossings = thresholdCrossings(prevUsed, nextUsed, prices.budgetUsd);
    for (const crossing of crossings) {
      if (!alerted[crossing.key]) {
        patch.deepseek.alerted = { ...(patch.deepseek.alerted || {}), [crossing.key]: true };
        (patch.deepseek.alerts ||= []).push(`deepseek_budget_${crossing.key}`);
      }
    }
    tx.set(ref, patch, { merge: true });
    return { used: nextUsed, budget: prices.budgetUsd, alerts: patch.deepseek.alerts || [] };
  });
  for (const kind of result.alerts || []) {
    logWarn('account-budget', 'cost_budget_alert', { kind, provider: 'deepseek', used: result.used, budget: prices.budgetUsd, route });
  }
  if (uid && usd > 0) {
    try {
      const userRef = db().doc(`users/${uid}/limits/deepseek_usd_daily`);
      await userRef.set({
        period: accountBudgetDayKey(now).slice(3),
        count: FieldValue.increment(usd),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    } catch (e) {
      logWarn('account-budget', 'deepseek_user_telemetry_failed', { err: e?.message || String(e) });
    }
  }
  return result;
}

export function recordDeepSeekUsageSafe(args) {
  return recordDeepSeekUsage(args).catch((e) => {
    logWarn('account-budget', 'deepseek_telemetry_failed', { err: e?.message || String(e) });
  });
}

// ---------------------------------------------------------------------------
// Per-user TTS cap derived from the account budget (≤10% by default).
// ---------------------------------------------------------------------------

export function ttsUserDailyCharCap(budget) {
  const fromEnv = positiveNumber(process.env.ELEVENLABS_TTS_USER_DAILY_CHAR_CAP);
  if (fromEnv != null) return Math.floor(fromEnv);
  if (budget == null) return TTS_USER_CAP_FALLBACK;
  return Math.max(TTS_USER_CAP_MIN, Math.min(TTS_USER_CAP_MAX, Math.floor(budget * 0.1)));
}

export async function resolveTtsCharsDailyLimit() {
  const { budget } = await resolveElevenLabsDailyCharBudget().catch(() => ({ budget: null }));
  return ttsUserDailyCharCap(budget);
}
