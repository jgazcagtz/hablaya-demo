// Daily cost-health rollup + alerting for the two pay-per-use providers.
//
// Complements the INLINE 60%/85% crossing alerts in lib/account-budget.js
// (which fire the moment a threshold is crossed) with a once-a-day persisted
// snapshot the voice-health cron (06:00 UTC) evaluates and stores in
// `costHealthDays/<day>`: per-route char/USD rollups, budget utilization,
// ElevenLabs balance freshness, and configuration gaps (unknown budget,
// missing DeepSeek prices). PII-free — counters only.

import { db } from './firebase-admin.js';
import { logWarn } from './logger.js';
import {
  COST_ALERT_THRESHOLDS,
  accountBudgetDayKey,
  deepSeekPriceConfig,
  fetchElevenLabsSubscription,
  readAccountBudgetDay,
  resolveElevenLabsDailyCharBudget,
} from './account-budget.js';

export const COST_HEALTH_THRESHOLDS = Object.freeze({
  warn: COST_ALERT_THRESHOLDS.warn,           // 0.60 of the day budget
  critical: COST_ALERT_THRESHOLDS.critical,   // 0.85 of the day budget
  lowBalanceShare: 0.15,                      // <15% of the monthly plan left
  lowBalanceDailyBudgets: 2,                  // …or fewer than 2 daily budgets left
});

function ratioAlerts(prefix, used, budget) {
  const alerts = [];
  if (budget == null || budget <= 0 || !used) return alerts;
  const share = used / budget;
  if (share >= COST_HEALTH_THRESHOLDS.critical) {
    alerts.push({ kind: `${prefix}_critical`, used, budget, share: Number(share.toFixed(4)) });
  } else if (share >= COST_HEALTH_THRESHOLDS.warn) {
    alerts.push({ kind: `${prefix}_warn`, used, budget, share: Number(share.toFixed(4)) });
  }
  return alerts;
}

/**
 * Pure evaluation over one day's cost snapshot. Alert kinds:
 *   el_char_budget_warn|critical    — TTS chars vs the daily account budget
 *   deepseek_budget_warn|critical   — recorded USD vs the daily USD budget
 *   el_balance_low                  — ElevenLabs subscription nearly spent
 *   el_budget_unknown               — no budget resolvable (fail-open mode)
 *   deepseek_config_missing         — prices/budget envs not set (telemetry-only)
 */
export function evaluateCostHealthDay({ elevenlabs = {}, deepseek = {}, subscription = null } = {}) {
  const alerts = [];
  alerts.push(...ratioAlerts('el_char_budget', elevenlabs.used, elevenlabs.budget));
  alerts.push(...ratioAlerts('deepseek_budget', deepseek.usdUsed, deepseek.budgetUsd));

  if (elevenlabs.budget == null) {
    alerts.push({ kind: 'el_budget_unknown', used: elevenlabs.used || 0 });
  }
  if (deepseek.enforceable === false && (deepseek.missing || []).length) {
    alerts.push({ kind: 'deepseek_config_missing', missing: deepseek.missing });
  }

  if (subscription && Number.isFinite(subscription.available) && Number.isFinite(subscription.limit) && subscription.limit > 0) {
    const share = subscription.available / subscription.limit;
    const dailyBudgetsLeft = elevenlabs.budget > 0 ? subscription.available / elevenlabs.budget : null;
    if (share < COST_HEALTH_THRESHOLDS.lowBalanceShare
      || (dailyBudgetsLeft != null && dailyBudgetsLeft < COST_HEALTH_THRESHOLDS.lowBalanceDailyBudgets)) {
      alerts.push({
        kind: 'el_balance_low',
        available: subscription.available,
        limit: subscription.limit,
        share: Number(share.toFixed(4)),
        dailyBudgetsLeft: dailyBudgetsLeft == null ? null : Number(dailyBudgetsLeft.toFixed(2)),
      });
    }
  }
  return alerts;
}

function summarizeRoutes(byRoute = {}) {
  const out = {};
  for (const [route, entry] of Object.entries(byRoute || {})) {
    if (!entry || typeof entry !== 'object') continue;
    out[route] = {
      chars: Number(entry.chars) || 0,
      requests: Number(entry.requests) || 0,
      cacheHits: Number(entry.cacheHits) || 0,
      cacheStores: Number(entry.cacheStores) || 0,
      promptTokens: Number(entry.promptTokens) || 0,
      completionTokens: Number(entry.completionTokens) || 0,
      usd: Number(entry.usd) || 0,
    };
  }
  return out;
}

/**
 * Build one day's cost-health payload. Never throws — a broken read degrades
 * to a zero-usage row with the failure visible in `sources`.
 */
export async function buildCostHealthDay({ day, now = new Date(), fetchImpl = globalThis.fetch } = {}) {
  const dayKey = String(day || '').startsWith('v1_') ? String(day) : `v1_${day}`;
  const payload = {
    day: dayKey.slice(3),
    generatedAt: now.toISOString(),
    source: 'cron',
  };

  const dayDoc = await readAccountBudgetDay(dayKey, now);
  const el = dayDoc?.el || {};
  const deepseekDoc = dayDoc?.deepseek || {};

  let budgetResolution = { budget: null, source: 'unknown', characterLimit: null };
  try {
    budgetResolution = await resolveElevenLabsDailyCharBudget({ now, fetchImpl, force: true });
  } catch (e) {
    logWarn('cost-health', 'budget_resolution_failed', { err: e?.message || String(e) });
  }

  let subscription = null;
  try {
    const sub = await fetchElevenLabsSubscription({ fetchImpl });
    if (sub.characterLimit != null) {
      subscription = {
        available: Math.max(0, (sub.characterLimit || 0) - (sub.characterCount || 0)),
        limit: sub.characterLimit,
        plan: sub.plan,
      };
    }
  } catch {
    // Non-billable lookup failed (missing key in dev, upstream hiccup in
    // prod) — the balance alert is skipped, not fabricated.
  }

  const prices = deepSeekPriceConfig();
  payload.elevenlabs = {
    used: Number(el.chars?.used) || 0,
    budget: budgetResolution.budget,
    budgetSource: budgetResolution.source,
    characterLimit: budgetResolution.characterLimit,
    byRoute: summarizeRoutes(el.byRoute),
  };
  payload.deepseek = {
    usdUsed: Number(deepseekDoc.usd?.used) || 0,
    budgetUsd: prices.budgetUsd,
    enforceable: prices.enforceable,
    missing: prices.missing,
    byRoute: summarizeRoutes(deepseekDoc.byRoute),
  };
  payload.subscription = subscription;
  payload.alerts = evaluateCostHealthDay({ elevenlabs: payload.elevenlabs, deepseek: payload.deepseek, subscription });
  return payload;
}

/** Persist one day's row into costHealthDays (upsert, counters only). */
export async function persistCostHealthDay(payload) {
  await db().collection('costHealthDays').doc(payload.day).set(payload);
  return payload;
}

export function costHealthDayKey(now = new Date()) {
  return accountBudgetDayKey(now);
}
