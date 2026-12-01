import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

// Compose real profile projection, supporter sanitization and entitlement
// decisions. Stubbing both policy helpers independently hides this boundary.
const mocks = vi.hoisted(() => ({ profile: {}, exists: true, failRead: false, provider: vi.fn(), synthesis: vi.fn(), token: vi.fn() }));
vi.mock('../lib/firebase-admin.js', () => ({
  adminAuth: () => ({}),
  db: () => ({ doc: () => ({
    get: async () => { if (mocks.failRead) throw Error('fixture_read_failure'); return { exists: mocks.exists, data: () => mocks.profile }; },
    set: () => { throw Error('Unexpected profile write'); },
  }) }),
}));
vi.mock('../lib/auth-node.js', () => ({
  requireUser: async () => ({ uid: 'learner', email: 'learner@example.test' }), corsHeaders: () => ({}),
  jsonResponse: (res, status, body, headers = {}) => { res.statusCode = status; Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value)); res.end(JSON.stringify(body)); },
  handleError: (error, req, res) => { res.statusCode = error.status || 500; res.end(JSON.stringify({ error: error.message })); },
}));
vi.mock('../lib/ratelimit.js', () => ({ consume: vi.fn(), RateLimitError: class extends Error {}, TTS_CHARS_DAILY_LIMIT: 200000 }));
vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: vi.fn() }));
vi.mock('../lib/providers.js', () => ({ chatText: mocks.provider }));
vi.mock('../lib/elevenlabs.js', () => ({
  streamTTS: mocks.synthesis, streamTTSWithTimestamps: mocks.synthesis,
  MissingVoiceIdError: class extends Error {}, createTtsWebsocketToken: mocks.token,
  elevenLabsTtsWebsocketEnabled: () => true, elevenLabsLangCode: (language) => language,
  voiceReadiness: () => ({ tts: { websocket: { enabled: true } }, media: { ttsWebsocket: true } }),
  resolveVoiceMeta: () => ({ voiceId: 'fixture-voice', kind: 'persona' }), resolvePronunciationDictionary: () => null,
}));
import help from '../api/message-help.js';
import tts from '../api/tts.js';
import token from '../api/voice/tts-token.js';
import status from '../api/voice/status.js';
import { getProfile } from '../lib/userProfile.js';
import { consume, RateLimitError } from '../lib/ratelimit.js';

beforeEach(() => {
  vi.clearAllMocks(); mocks.exists = true; mocks.failRead = false;
  vi.stubEnv('HABLAYA_EXPERIENCE_V3_ENABLED', 'false');
  mocks.profile = { targetLanguage: 'en', activeTargetLanguage: 'en', nativeLanguage: 'es', freeTargetLanguage: 'en',
    supporter: { active: true, source: 'stripe', lifetime: true, amountCents: 100, currency: 'USD', providerEventId: 'private-payment-id', supportEmailHash: 'private-email-hash' } };
  mocks.provider.mockResolvedValue({ text: '{"explanation":"Una frase útil.","example":"こんにちは。"}', raw: { choices: [{ finish_reason: 'stop' }] } });
  mocks.synthesis.mockImplementation(async () => ({ body: new Response(new Uint8Array([1, 2])).body, kind: 'persona' }));
  mocks.token.mockResolvedValue({ token: 'fixture-token', expiresInSec: 900, model: 'eleven_flash_v2_5' });
});
afterEach(() => vi.unstubAllEnvs());

const routes = [
  ['help', help, { action: 'explain', text: 'こんにちは。', language: 'ja', nativeLanguage: 'es', level: 'A1' }],
  ['tts', tts, { text: 'こんにちは。', language: 'ja', personaId: 'sophia' }],
  ['tts-token', token, { language: 'ja', personaId: 'sophia' }],
];
const noProviderCalls = () => { expect(mocks.provider).not.toHaveBeenCalled(); expect(mocks.synthesis).not.toHaveBeenCalled(); expect(mocks.token).not.toHaveBeenCalled(); };

describe.each(routes)('%s authoritative language access', (name, handler, body) => {
  it('allows a supporter to use an owned language different from the active track', async () => {
    expect((await invoke(handler, { method: 'POST', body })).statusCode).toBe(200);
  });
  it('uses the stored free language after supporter access is revoked', async () => {
    mocks.profile.supporter.active = false; mocks.profile.activeTargetLanguage = 'ja'; mocks.profile.targetLanguage = 'ja';
    const result = await invoke(handler, { method: 'POST', body });
    expect(result.statusCode).toBe(403); expect(result.json.error).toBe('language_unlock_required'); noProviderCalls();
  });
  it.each(['missing', 'unreadable', 'no-language'])('fails closed before a provider call for a %s profile', async (condition) => {
    if (condition === 'missing') mocks.exists = false;
    if (condition === 'unreadable') mocks.failRead = true;
    if (condition === 'no-language') mocks.profile = {};
    const result = await invoke(handler, { method: 'POST', body });
    expect(result.statusCode).toBe(condition === 'unreadable' ? 503 : 409); noProviderCalls();
  });
});

it('projects sanitized access evidence and retains onboarding fallback only for non-strict callers', async () => {
  const profile = await getProfile('learner', { requireLanguageAccess: true });
  expect(profile.freeTargetLanguage).toBe('en'); expect(profile.supporter.active).toBe(true);
  expect(JSON.stringify(profile)).not.toContain('private-payment-id'); expect(JSON.stringify(profile)).not.toContain('private-email-hash');
  mocks.exists = false; expect(await getProfile('learner')).toEqual({});
  mocks.failRead = true; expect(await getProfile('learner')).toEqual({});
});

it('blocks direct TTS sockets for the assigned experience even when the legacy WS flag is enabled', async () => {
  vi.stubEnv('HABLAYA_EXPERIENCE_V3_ENABLED', 'true');
  vi.stubEnv('HABLAYA_EXPERIENCE_V3_ROLLOUT_PERCENT', '100');
  const readiness = await invoke(status, { method: 'GET' });
  expect(readiness.json).toMatchObject({ tts: { transport: 'http_stream', websocket: { enabled: false } }, media: { ttsWebsocket: false }, rollout: { lowLatencyV2: true, bilingualV2: true } });
  const direct = await invoke(token, { method: 'POST', body: { language: 'ja' } });
  expect(direct.statusCode).toBe(503); expect(direct.json.error).toBe('tts_websocket_disabled'); expect(mocks.token).not.toHaveBeenCalled();
  const streamed = await invoke(tts, { method: 'POST', body: { language: 'ja', text: 'こんにちは。', latencyMode: 'low', speechSpeed: 0.85 } });
  expect(streamed.statusCode).toBe(200);
  // Derived per-user cap (cost guards, 2026-11-17): with no account budget
  // resolvable in tests the guard falls back to the conservative 20k cap
  // (was the flat 200000 — one user could burn 2× a Creator month per day).
  expect(consume).toHaveBeenCalledWith({ uid: 'learner', bucket: 'tts_chars_daily', limit: 20000, units: 6 });
  expect(mocks.synthesis).toHaveBeenCalledWith(expect.objectContaining({ latencyMode: 'low', speechSpeed: 0.85 }));
  mocks.synthesis.mockClear(); consume.mockRejectedValueOnce(new RateLimitError());
  expect((await invoke(tts, { method: 'POST', body: { language: 'ja', text: 'こんにちは。' } })).statusCode).toBe(429);
  expect(mocks.synthesis).not.toHaveBeenCalled();
});

it('preserves explicitly enabled legacy socket behavior outside the assigned cohort', async () => {
  vi.stubEnv('HABLAYA_EXPERIENCE_V3_ENABLED', 'true');
  vi.stubEnv('HABLAYA_EXPERIENCE_V3_ROLLOUT_PERCENT', '0');
  const readiness = await invoke(status, { method: 'GET' });
  expect(readiness.json.tts.websocket.enabled).toBe(true); expect(readiness.json.media.ttsWebsocket).toBe(true);
  expect((await invoke(token, { method: 'POST', body: { language: 'ja' } })).statusCode).toBe(200);
});
