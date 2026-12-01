import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeReq, makeRes } from './helpers/http.js';
import {
  aggregateVoiceHealthDays,
  evaluateVoiceHealthDay,
  VOICE_HEALTH_THRESHOLDS,
} from '../lib/voice-health.js';

const mocks = vi.hoisted(() => ({
  isCronAuthorized: vi.fn(() => true),
  events: [],
  written: new Map(),
  warns: [],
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

vi.mock('../lib/logger.js', () => ({
  logWarn: vi.fn((scope, code, fields) => {
    mocks.warns.push({ scope, code, fields });
  }),
  logError: vi.fn(),
  logInfo: vi.fn(),
}));

vi.mock('../lib/cronAuth.js', () => ({
  isCronAuthorized: mocks.isCronAuthorized,
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    collectionGroup: () => ({
      where: vi.fn(() => ({
        limit: vi.fn(() => ({
          get: async () => ({ docs: mocks.events.map((data) => ({ data: () => data })) }),
        })),
      })),
    }),
    collection: (path) => ({
      doc: (day) => ({
        set: async (payload) => {
          mocks.written.set(`${path}/${day}`, payload);
        },
      }),
    }),
  })),
}));

const handler = (await import('../api/voice-health.js')).default;

const NOW = Date.parse('2026-11-16T12:00:00.000Z');
const TODAY = '2026-11-16';
const YESTERDAY = '2026-11-15';

function ts(day, hour = 10) {
  return { seconds: Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00.000Z`) / 1000 };
}

function summarize(day, hour, sttMode) {
  return { ts: ts(day, hour), type: 'voice2_latency_summary', meta: { stt_mode: sttMode } };
}

describe('voice health aggregation', () => {
  it('buckets per UTC day and derives both rates', () => {
    const rows = aggregateVoiceHealthDays([
      summarize(TODAY, 1, 'realtime'),
      summarize(TODAY, 2, 'fallback'),
      { ts: ts(TODAY, 3), type: 'error_tts', meta: { stage: 'playback' } },
      { ts: ts(YESTERDAY, 1), type: 'voice2_turn_complete', meta: {} },
    ], { days: 2, now: NOW });
    expect(rows.map((row) => row.day)).toEqual([YESTERDAY, TODAY]);
    expect(rows[1]).toMatchObject({ turns: 2, ttsErrors: 1, sttRealtime: 1, sttFallback: 1 });
    expect(rows[1].ttsErrorRate).toBe(0.5);
    expect(rows[1].sttRealtimeShare).toBe(0.5);
    expect(rows[0]).toMatchObject({ turns: 1, ttsErrors: 0, ttsErrorRate: 0 });
  });

  it('alerts only above the thresholds and only with enough turns', () => {
    const busy = { day: TODAY, turns: 100, ttsErrors: 8, sttRealtime: 80, sttFallback: 20 };
    expect(evaluateVoiceHealthDay(busy)).toEqual([]); // exactly 8% stays quiet
    expect(evaluateVoiceHealthDay({ ...busy, ttsErrors: 9 })).toHaveLength(1);
    expect(evaluateVoiceHealthDay({ ...busy, ttsErrors: 60 })[0]).toMatchObject({ kind: 'tts_error_rate', threshold: 0.08 });
    expect(evaluateVoiceHealthDay({ ...busy, sttRealtime: 69, sttFallback: 31 })[0]).toMatchObject({ kind: 'stt_realtime_share', threshold: 0.7 });
    // Same breakage, tiny sample: no alerts.
    expect(evaluateVoiceHealthDay({ ...busy, turns: 49, ttsErrors: 40 })).toEqual([]);
    expect(VOICE_HEALTH_THRESHOLDS.minTurns).toBe(50);
  });

  // Live case 2026-11-16: ElevenLabs quota exhaustion produced a day of
  // elevenlabs_stt_failed errors with ZERO completed turns — the ratio
  // alerts stayed silent. Volume alerts must fire with no turn floor.
  it('alerts on speech-pipeline collapse even with zero completed turns', () => {
    const collapsed = { day: TODAY, turns: 0, ttsErrors: 0, sttRealtime: 0, sttFallback: 0, sttErrors: 4, voiceErrors: 9 };
    const alerts = evaluateVoiceHealthDay(collapsed);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ kind: 'stt_error_volume', value: 13, threshold: 10, turns: 0 });
    // A handful of isolated errors must stay quiet.
    expect(evaluateVoiceHealthDay({ ...collapsed, sttErrors: 2, voiceErrors: 5 })).toEqual([]);
  });

  it('ignores out-of-window and unknown event types without counting them', () => {
    const rows = aggregateVoiceHealthDays([
      { ts: ts('2026-11-01', 1), type: 'voice2_turn_complete', meta: {} },
      { ts: ts(TODAY, 1), type: 'sign_up', meta: {} },
    ], { days: 2, now: NOW });
    expect(rows).toEqual([]);
  });
});

describe('voice health cron endpoint', () => {
  beforeEach(() => {
    mocks.events = [];
    mocks.written.clear();
    mocks.warns = [];
    mocks.isCronAuthorized.mockReturnValue(true);
    // The fixture events are dated relative to fixed UTC days (2026-11-15/16
    // with hour-1 timestamps). The aggregator windows them against real
    // Date.now(), which silently aged the yesterday rows out ~48h later and
    // made this suite wall-clock flaky. Pin the clock inside the window.
    vi.useFakeTimers({ now: Date.parse('2026-11-16T12:00:00.000Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects callers without the cron secret', async () => {
    mocks.isCronAuthorized.mockReturnValue(false);
    const res = makeRes();
    await handler(makeReq({ url: '/api/voice-health', method: 'GET' }), res);
    expect(res.statusCode).toBe(401);
    expect(mocks.written.size).toBe(0);
  });

  it('persists healthy and alerting days and warns only for alerting days', async () => {
    mocks.events = [
      ...Array.from({ length: 60 }, (_v, i) => summarize(YESTERDAY, 1, 'realtime')),
      // Today: 52 turns, 6 error_tts → ~11.5% > 8% with enough turns.
      ...Array.from({ length: 50 }, (_v, i) => summarize(TODAY, 1, 'realtime')),
      summarize(TODAY, 2, 'fallback'),
      summarize(TODAY, 3, 'fallback'),
      ...Array.from({ length: 6 }, () => ({ ts: ts(TODAY, 4), type: 'error_tts', meta: { stage: 'playback' } })),
    ];
    const res = makeRes();
    await handler(makeReq({ url: '/api/voice-health', method: 'GET' }), res);
    expect(res.statusCode).toBe(200);
    // Voice rows + one costHealthDays row per day (cost rollup, 2026-11-17
    // cost-guards mission: same window, additive collection).
    expect(mocks.written.size).toBe(4);
    expect(mocks.written.get(`voiceHealthDays/${YESTERDAY}`).alert).toBe(false);
    const todayRow = mocks.written.get(`voiceHealthDays/${TODAY}`);
    expect(todayRow.alert).toBe(true);
    expect(todayRow.alerts[0]).toMatchObject({ kind: 'tts_error_rate' });
    expect(mocks.written.get(`costHealthDays/${TODAY}`)).toMatchObject({ day: TODAY, source: 'cron' });
    expect(mocks.written.get(`costHealthDays/${YESTERDAY}`)).toMatchObject({ day: YESTERDAY });
    expect(todayRow).not.toHaveProperty('uid');
    expect(mocks.warns.filter((warn) => warn.code === 'flagship_health_alert')).toHaveLength(1);
    expect(mocks.warns[0].fields).toMatchObject({ day: TODAY, turns: 52, ttsErrors: 6 });
    // Cost rows alert too in this environment (no budget/subscription
    // resolvable in tests → el_budget_unknown + deepseek_config_missing).
    expect(mocks.warns.some((warn) => warn.code === 'cost_health_alert')).toBe(true);
  });

  it('clamps an attacker-supplied days parameter to the default', async () => {
    mocks.events = [summarize(TODAY, 1, 'realtime')];
    const res = makeRes();
    await handler(makeReq({ url: '/api/voice-health?days=99', method: 'GET' }), res);
    expect(res.statusCode).toBe(200);
    expect(res._state.json.window.days).toBe(2);
  });
});
