#!/usr/bin/env node
// Read-only Voice/Chat latency report over the Firestore analytics events the
// clients already emit (`users/{uid}/events` via /api/track).
//
// Aggregate the `voice2_latency_summary` telemetry (stt_ms, first_audio_ms,
// max_gap_ms, tts_first_byte_ms, server_preparation_ms, provider_first_token_ms,
// committed_to_audio_ms, microphone_rearm_delay_ms) plus the health counters
// (turn completes, TTS websocket fallbacks, STT fallbacks, errors) so the
// low-latency rollout can be tuned against real distributions instead of
// intuition. Never prints learner content — metrics and counts only.
//
// Usage:
//   node scripts/report-voice-latency.mjs [--days=7] [--max-docs=5000]
//   vercel env run -e production -- node scripts/report-voice-latency.mjs --days=7

import { db } from '../lib/firebase-admin.js';

function parseArgs(argv) {
  const out = { days: 7, maxDocs: 5000 };
  for (const arg of argv) {
    const m = /^--(days|max-docs)=(\d+)$/.exec(arg);
    if (!m) throw new Error(`Unknown option: ${arg}`);
    out[m[1] === 'max-docs' ? 'maxDocs' : 'days'] = Math.max(1, Number(m[2]));
  }
  return out;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarize(name, values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    avg: Math.round(sum / sorted.length),
    max: sorted[sorted.length - 1],
  };
}

const LATENCY_FIELDS = [
  'stt_ms',
  'request_first_token_ms',
  'server_preparation_ms',
  'provider_headers_ms',
  'provider_first_token_ms',
  'provider_complete_ms',
  'tts_first_byte_ms',
  'committed_to_audio_ms',
  'first_audio_ms',
  'max_gap_ms',
  'audio_end_ms',
  'microphone_rearmed_ms',
  'microphone_rearm_delay_ms',
  'model_ms',
];

const COUNT_EVENT_TYPES = [
  'voice2_turn_complete',
  'voice2_session_start',
  'voice2_session_completed',
  'voice2_tts_websocket_fallback',
  'voice2_realtime_stt_fallback',
  'voice2_realtime_stt_reconnect',
  'voice2_turn_timeout',
  'voice2_audio_watchdog_stop',
  'voice2_mic_help_shown',
  'voice2_continue_in_chat',
  'chat_turn_complete',
  'error_voice2',
  'error_tts',
  'error_stt',
  'error_chat',
];

function tsToMillis(value) {
  if (!value) return null;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function isFiniteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export async function buildVoiceLatencyReport({ days = 7, maxDocs = 5000, now = Date.now() } = {}) {
  const sinceMs = now - days * 24 * 60 * 60 * 1000;
  const events = await db().collectionGroup('events')
    .where('type', 'in', ['voice2_latency_summary', ...COUNT_EVENT_TYPES])
    .limit(Math.max(1000, Math.min(20000, maxDocs)))
    .get();

  const latency = Object.fromEntries(LATENCY_FIELDS.map((field) => [field, []]));
  const latencyByTransport = { legacy_http: 0, legacy_auto: 0, websocket: 0, http: 0, unknown: 0 };
  const latencyBySttMode = { realtime: 0, fallback: 0, unknown: 0 };
  const counts = Object.fromEntries(COUNT_EVENT_TYPES.map((type) => [type, 0]));
  const errorStages = {};
  let scanned = 0;
  let inWindow = 0;

  for (const doc of events.docs) {
    scanned += 1;
    const data = doc.data() || {};
    const ts = tsToMillis(data.ts);
    if (ts === null || ts < sinceMs || ts > now + 60_000) continue;
    inWindow += 1;
    const meta = data.meta && typeof data.meta === 'object' ? data.meta : {};
    if (data.type === 'voice2_latency_summary') {
      for (const field of LATENCY_FIELDS) {
        if (isFiniteNonNegative(meta[field])) latency[field].push(Math.round(meta[field]));
      }
      const transport = String(meta.transport || 'unknown');
      if (latencyByTransport[transport] === undefined) latencyByTransport[transport] = 0;
      latencyByTransport[transport] += 1;
      const sttMode = String(meta.stt_mode || meta.sttMode || 'unknown');
      if (latencyBySttMode[sttMode] === undefined) latencyBySttMode[sttMode] = 0;
      latencyBySttMode[sttMode] += 1;
    } else {
      counts[data.type] = (counts[data.type] || 0) + 1;
      if (String(data.type).startsWith('error_')) {
        const stage = String(meta.stage || meta.name || 'unknown').slice(0, 48);
        errorStages[stage] = (errorStages[stage] || 0) + 1;
      }
    }
  }

  return {
    generatedAt: new Date(now).toISOString(),
    window: { days, since: new Date(sinceMs).toISOString() },
    eventsScanned: scanned,
    eventsInWindow: inWindow,
    note: scanned >= Math.max(1000, Math.min(20000, maxDocs))
      ? 'Scan hit the document cap — widen --max-docs or shorten --days for full coverage.'
      : null,
    latency: Object.fromEntries(Object.entries(latency)
      .map(([field, values]) => [field, summarize(field, values)])
      .filter(([, summary]) => summary !== null)),
    latencyTransports: latencyByTransport,
    sttModes: latencyBySttMode,
    eventCounts: counts,
    errorStages: Object.fromEntries(Object.entries(errorStages).sort((a, b) => b[1] - a[1]).slice(0, 12)),
  };
}

const entryPath = process.argv[1] ? await import('node:url').then(({ pathToFileURL }) => pathToFileURL(process.argv[1]).href) : '';
const selfUrl = import.meta.url;
if (entryPath === selfUrl) {
  buildVoiceLatencyReport(parseArgs(process.argv.slice(2)))
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((error) => {
      console.error(`Voice latency report failed: ${error?.message || error}`);
      process.exitCode = 1;
    });
}
