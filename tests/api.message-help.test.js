import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), profile: vi.fn(), entitlement: vi.fn(), limit: vi.fn(), ip: vi.fn(), provider: vi.fn() }));
vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.auth, corsHeaders: () => ({}),
  jsonResponse: (res, status, body, headers = {}) => { res.statusCode = status; Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value)); res.end(JSON.stringify(body)); },
  handleError: (error, req, res) => { res.statusCode = error.status || 500; res.end(JSON.stringify({ error: error.message })); },
}));
vi.mock('../lib/ratelimit.js', () => ({ consume: mocks.limit }));
vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: mocks.ip }));
vi.mock('../lib/userProfile.js', () => ({ getProfile: mocks.profile }));
vi.mock('../lib/entitlements.js', () => ({ assertTargetLanguageAccess: mocks.entitlement }));
vi.mock('../lib/providers.js', () => ({ chatText: mocks.provider }));
// A new Firestore or progress dependency would fail instead of silently writing.
vi.mock('../lib/firebase-admin.js', () => ({ db: () => { throw Error('Unexpected database write/read'); } }));
import handler from '../api/message-help.js';

const body = { action: 'explain', text: 'I went home.', language: 'en', nativeLanguage: 'es', level: 'A2' };
beforeEach(() => {
  vi.clearAllMocks(); mocks.auth.mockResolvedValue({ uid: 'learner' }); mocks.profile.mockResolvedValue({ targetLanguage: 'en' });
  mocks.entitlement.mockResolvedValue({}); mocks.limit.mockResolvedValue({}); mocks.ip.mockResolvedValue({});
  mocks.provider.mockResolvedValue({ text: JSON.stringify({ explanation: 'El pasado de go.', example: 'I went to work.' }), raw: { choices: [{ finish_reason: 'stop' }] } });
});
describe('message help API', () => {
  it('checks auth, entitlement and limits and responds without conversation writes', async () => {
    const result = await invoke(handler, { method: 'POST', body });
    expect(result.statusCode).toBe(200); expect(result.json.action).toBe('explain');
    expect(mocks.entitlement).toHaveBeenCalledWith(expect.objectContaining({ uid: 'learner', requestedLanguage: 'en', allowLock: false }));
    expect(mocks.limit).toHaveBeenCalledWith({ uid: 'learner', bucket: 'message_help_daily', limit: 200 });
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ task: 'chat_foreground', timeoutMs: 15000 }));
    expect(result.headers['Cache-Control']).toBe('no-store');
  });
  it('rejects missing auth and foreign browser origins before provider calls', async () => {
    mocks.auth.mockRejectedValueOnce(Object.assign(Error('missing_token'), { status: 401 }));
    expect((await invoke(handler, { method: 'POST', body })).statusCode).toBe(401);
    expect((await invoke(handler, { method: 'POST', body, headers: { origin: 'https://attacker.invalid', host: 'hablaya.cloud' } })).statusCode).toBe(403);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it('validates before spending quota and rejects forbidden targets', async () => {
    expect((await invoke(handler, { method: 'POST', body: { ...body, text: 'x'.repeat(4001) } })).statusCode).toBe(400);
    expect(mocks.limit).not.toHaveBeenCalled();
    mocks.entitlement.mockRejectedValueOnce(Object.assign(Error('language_unlock_required'), { status: 403 }));
    expect((await invoke(handler, { method: 'POST', body })).statusCode).toBe(403);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it('handles limit, provider and incomplete-result failures explicitly', async () => {
    mocks.limit.mockRejectedValueOnce(Object.assign(Error('rate_limited'), { status: 429 }));
    expect((await invoke(handler, { method: 'POST', body })).statusCode).toBe(429);
    mocks.provider.mockRejectedValueOnce(Error('provider detail'));
    expect((await invoke(handler, { method: 'POST', body })).json.error).toBe('help_unavailable');
    mocks.provider.mockResolvedValueOnce({ text: '{"explanation":"partial"}', raw: { choices: [{ finish_reason: 'length' }] } });
    expect((await invoke(handler, { method: 'POST', body })).json.error).toBe('help_incomplete');
  });
  it('supports preflight and rejects unsupported methods', async () => {
    expect((await invoke(handler, { method: 'OPTIONS' })).statusCode).toBe(204);
    expect((await invoke(handler, { method: 'DELETE' })).statusCode).toBe(405);
  });
});
