// Flagship voice-health aggregation — daily error_tts / error_stt / STT-mode
// shares over the Firestore analytics events clients already emit
// (`users/{uid}/events` via /api/track). Shared by the cron endpoint
// (api/voice-health.js), the CLI report (scripts/report-voice-health.mjs)
// and tests. Counts only — no identifiers, no learner content.
//
// Alert thresholds (mission 2026-11-16, WS2): warn when error_tts/turn
// exceeds 8% or realtime STT falls under 70% of summarized turns, both only
// once a day carries at least 50 turns so tiny-sample days stay quiet.

export const VOICE_HEALTH_EVENT_TYPES = [
  'voice2_latency_summary',
  'voice2_turn_complete',
  'voice2_tts_websocket_fallback',
  'voice2_realtime_stt_fallback',
  'error_tts',
  'error_stt',
  'error_voice2',
];

export const VOICE_HEALTH_THRESHOLDS = {
  minTurns: 50,
  maxTtsErrorRate: 0.08,
  minSttRealtimeShare: 0.7,
  minSttErrorVolume: 10,
};

export function dayKeyFromTs(tsMillis) {
  return new Date(tsMillis).toISOString().slice(0, 10);
}

function emptyDay(day) {
  return {
    day,
    turns: 0,
    ttsErrors: 0,
    sttErrors: 0,
    voiceErrors: 0,
    sttRealtime: 0,
    sttFallback: 0,
    ttsWebSocketFallbacks: 0,
  };
}

// Evaluate one aggregated day against the thresholds. Returns the alert
// list — empty means healthy (or below the significance gate).
export function evaluateVoiceHealthDay(day, thresholds = VOICE_HEALTH_THRESHOLDS) {
  const alerts = [];
  // STT/voice failure volume alerts with NO turn gate: a full speech-pipeline
  // collapse (provider outage, exhausted quota) produces zero completed
  // turns, so ratio-based alerts stay silent exactly when the flagship is
  // hardest down. Live case: ElevenLabs quota exhausted 2026-11-16T16:20Z —
  // 5h of elevenlabs_stt_failed with zero latency summaries.
  const sttFailureVolume = (day.sttErrors || 0) + (day.voiceErrors || 0);
  if (sttFailureVolume >= thresholds.minSttErrorVolume) {
    alerts.push({
      kind: 'stt_error_volume',
      value: sttFailureVolume,
      threshold: thresholds.minSttErrorVolume,
      turns: day.turns || 0,
      errors: sttFailureVolume,
    });
  }
  if (day.turns >= thresholds.minTurns) {
    const ttsErrorRate = day.ttsErrors / day.turns;
    if (ttsErrorRate > thresholds.maxTtsErrorRate) {
      alerts.push({
        kind: 'tts_error_rate',
        value: Number(ttsErrorRate.toFixed(4)),
        threshold: thresholds.maxTtsErrorRate,
        turns: day.turns,
        errors: day.ttsErrors,
      });
    }
    const sttSummarized = day.sttRealtime + day.sttFallback;
    if (sttSummarized >= thresholds.minTurns) {
      const realtimeShare = day.sttRealtime / sttSummarized;
      if (realtimeShare < thresholds.minSttRealtimeShare) {
        alerts.push({
          kind: 'stt_realtime_share',
          value: Number(realtimeShare.toFixed(4)),
          threshold: thresholds.minSttRealtimeShare,
          turns: sttSummarized,
          realtime: day.sttRealtime,
        });
      }
    }
  }
  return alerts;
}

function withRates(day) {
  const sttSummarized = day.sttRealtime + day.sttFallback;
  return {
    ...day,
    ttsErrorRate: day.turns ? Number((day.ttsErrors / day.turns).toFixed(4)) : null,
    sttRealtimeShare: sttSummarized ? Number((day.sttRealtime / sttSummarized).toFixed(4)) : null,
  };
}

// Aggregate raw event docs `[{ ts, type, meta }]` into per-UTC-day rows with
// evaluated alerts, sorted oldest → newest. `now` bounds the window together
// with `days`; future-dated events are ignored like report-voice-latency.
export function aggregateVoiceHealthDays(docs, { days = 1, now = Date.now() } = {}) {
  const sinceMs = now - days * 24 * 60 * 60 * 1000;
  const byDay = new Map();
  for (const doc of docs) {
    const ts = tsToMillis(doc?.ts);
    if (ts === null || ts < sinceMs || ts > now + 60_000) continue;
    const type = String(doc.type || '');
    if (!VOICE_HEALTH_EVENT_TYPES.includes(type)) continue;
    const day = dayKeyFromTs(ts);
    const row = byDay.get(day) || emptyDay(day);
    const meta = doc.meta && typeof doc.meta === 'object' ? doc.meta : {};
    if (type === 'voice2_latency_summary') {
      row.turns += 1;
      const sttMode = String(meta.stt_mode || meta.sttMode || 'unknown');
      if (sttMode === 'realtime') row.sttRealtime += 1;
      else if (sttMode === 'fallback') row.sttFallback += 1;
    } else if (type === 'voice2_turn_complete') {
      row.turns += 1;
    } else if (type === 'error_tts') {
      row.ttsErrors += 1;
    } else if (type === 'error_stt') {
      row.sttErrors += 1;
    } else if (type === 'error_voice2') {
      row.voiceErrors += 1;
    } else if (type === 'voice2_tts_websocket_fallback') {
      row.ttsWebSocketFallbacks += 1;
    } else if (type === 'voice2_realtime_stt_fallback') {
      row.sttFallback += 1;
    }
    byDay.set(day, row);
  }
  return [...byDay.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((day) => {
      const withDayRates = withRates(day);
      return { ...withDayRates, alerts: evaluateVoiceHealthDay(day) };
    });
}

function tsToMillis(value) {
  if (!value) return null;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Firestore read for the shared event stream. Kept here so the API route and
// the CLI report consume the identical query.
export async function fetchVoiceHealthEvents(db, { maxDocs = 8000 } = {}) {
  const snap = await db().collectionGroup('events')
    .where('type', 'in', VOICE_HEALTH_EVENT_TYPES)
    .limit(Math.max(1000, Math.min(20000, maxDocs)))
    .get();
  return snap.docs.map((doc) => doc.data() || {});
}
