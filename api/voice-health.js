// Node runtime — flagship voice-health daily aggregate + alerting cron.
//
// Vercel Cron calls this daily (06:00 UTC) with the CRON_SECRET bearer. It
// aggregates the last two UTC days of voice analytics events (late-arriving
// events get a second chance), evaluates the WS2 thresholds (error_tts/turn
// over 8%, realtime STT share under 70%, at least 50 turns), and when a day
// trips:
//   * emits one structured warn log (`voice-health` / `flagship_health_alert`)
//     that Vercel indexes for search, and
//   * upserts a PII-free entry into the root `voiceHealthDays` collection,
//     which the admin dashboard overview surfaces next to the other ops
//     counters (invalid attempts, checkout failures, privacy jobs).
// Days that stay healthy are upserted too (alert: false) so the overview can
// show freshness without inferring absence. Counts only — no identifiers,
// no learner content.

import { corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { logWarn } from '../lib/logger.js';
import { isCronAuthorized } from '../lib/cronAuth.js';
import { db } from '../lib/firebase-admin.js';
import { aggregateVoiceHealthDays, fetchVoiceHealthEvents } from '../lib/voice-health.js';
import { buildCostHealthDay, persistCostHealthDay } from '../lib/cost-health.js';

const DEFAULT_DAYS = 2;

function parseDays(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 7) return null;
  return n;
}

async function persistDay(row, generatedAt) {
  const payload = {
    day: row.day,
    alert: row.alerts.length > 0,
    turns: row.turns,
    ttsErrors: row.ttsErrors,
    ttsErrorRate: row.ttsErrorRate,
    sttRealtime: row.sttRealtime,
    sttFallback: row.sttFallback,
    sttRealtimeShare: row.sttRealtimeShare,
    ttsWebSocketFallbacks: row.ttsWebSocketFallbacks,
    sttErrors: row.sttErrors,
    voiceErrors: row.voiceErrors,
    alerts: row.alerts,
    generatedAt,
    source: 'cron',
  };
  await db().collection('voiceHealthDays').doc(row.day).set(payload);
  return payload;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }
  if (!isCronAuthorized(req, 'voice-health', { path: String(req.url || '/api/voice-health').slice(0, 120) })) {
    return jsonResponse(res, 401, { error: 'unauthorized' }, corsHeaders(req));
  }
  try {
    const days = parseDays(new URL(req.url || '/api/voice-health', 'https://hablaya.cloud').searchParams.get('days')) ?? DEFAULT_DAYS;
    const docs = await fetchVoiceHealthEvents(db, {});
    const dayRows = aggregateVoiceHealthDays(docs, { days });
    const generatedAt = new Date().toISOString();
    const persisted = [];
    for (const row of dayRows) {
      const payload = await persistDay(row, generatedAt);
      persisted.push({ day: payload.day, alert: payload.alert });
      if (payload.alert) {
        logWarn('voice-health', 'flagship_health_alert', {
          day: payload.day,
          kinds: payload.alerts.map((alert) => alert.kind).join(','),
          ttsErrorRate: payload.ttsErrorRate,
          sttRealtimeShare: payload.sttRealtimeShare,
          turns: payload.turns,
          ttsErrors: payload.ttsErrors,
        });
      }
    }
    // Cost rollup for the same window: per-route chars/USD, budget
    // utilization at 60/85%, ElevenLabs balance freshness, config gaps.
    // Additive to the response — voice days keep their exact shape.
    const costDays = [];
    for (const row of dayRows) {
      const cost = await buildCostHealthDay({ day: row.day }).catch((e) => {
        logWarn('voice-health', 'cost_health_failed', { day: row.day, err: e?.message || String(e) });
        return null;
      });
      if (!cost) continue;
      await persistCostHealthDay(cost).catch((e) => {
        logWarn('voice-health', 'cost_health_persist_failed', { day: row.day, err: e?.message || String(e) });
      });
      costDays.push({ day: cost.day, alert: cost.alerts.length > 0, alerts: cost.alerts.map((a) => a.kind) });
      if (cost.alerts.length) {
        logWarn('voice-health', 'cost_health_alert', {
          day: cost.day,
          kinds: cost.alerts.map((alert) => alert.kind).join(','),
          elCharsUsed: cost.elevenlabs.used,
          elCharBudget: cost.elevenlabs.budget,
          elBudgetSource: cost.elevenlabs.budgetSource,
          deepseekUsdUsed: cost.deepseek.usdUsed,
          deepseekBudgetUsd: cost.deepseek.budgetUsd,
        });
      }
    }
    return jsonResponse(res, 200, {
      generatedAt,
      window: { days },
      eventsScanned: docs.length,
      days: persisted,
      costDays,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
