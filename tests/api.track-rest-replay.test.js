import { createServer } from 'node:http';
import { once } from 'node:events';
import { Firestore, FieldValue } from '@google-cloud/firestore';
import { OAuth2Client } from 'google-auth-library';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const state = vi.hoisted(() => ({ firestore: null, docs: new Map(), requests: [], forcedStatus: null }));
vi.mock('../lib/firebase-admin.js', () => ({ db: () => state.firestore, adminAuth: vi.fn() }));
vi.mock('../lib/auth-node.js', () => ({
  requireUser: async () => ({ uid: 'synthetic-owner' }), corsHeaders: () => ({}),
  jsonResponse: (res, code, body, headers = {}) => {
    res.statusCode = code; for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.end(JSON.stringify(body));
  },
  handleError: (error, _req, res) => { res.statusCode = error.status || 500; res.end(JSON.stringify({ error: error.message })); },
}));
vi.mock('../lib/ratelimit.js', () => ({ consume: vi.fn(), RateLimitError: class extends Error {} }));
const handler = (await import('../api/track.js')).default;
const { recordAcquisitionAvailability } = await import('../lib/acquisition-availability.js');
const { isFirestoreAlreadyExistsError } = await import('../lib/firestore-errors.js');
const NOW = Date.parse('2026-09-06T00:00:00.000Z');
const NOW_ISO = new Date(NOW).toISOString();
let server;

beforeAll(async () => {
  // Real installed Firestore REST + OAuth transport against a loopback-only
  // wire fixture. No emulator service, real credential, or external write.
  server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    state.requests.push(body);
    res.setHeader('Content-Type', 'application/json');
    if (!req.url.includes('/documents:commit')) { res.writeHead(404); res.end('{}'); return; }
    const exists = body.writes.some(write => write.currentDocument?.exists === false && state.docs.has(write.update?.name));
    const status = state.forcedStatus || (exists ? 'ALREADY_EXISTS' : '');
    if (status) {
      const code = status === 'PERMISSION_DENIED' ? 403 : 409;
      res.writeHead(code);
      res.end(JSON.stringify({ error: { code, status,
        message: 'Private projects/demo-rest/users/private-identifier: ALREADY_EXISTS is not sufficient without the canonical status.' } }));
      return;
    }
    for (const write of body.writes) state.docs.set(write.update.name, structuredClone(write));
    res.end(JSON.stringify({ commitTime: NOW_ISO, writeResults: body.writes.map(write => ({ updateTime: NOW_ISO,
      transformResults: (write.updateTransforms || []).map(() => ({ timestampValue: NOW_ISO })) })) }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const host = `127.0.0.1:${server.address().port}`;
  vi.stubEnv('FIRESTORE_EMULATOR_HOST', host);
  const authClient = new OAuth2Client();
  authClient.setCredentials({ access_token: 'owner', expiry_date: Date.now() + 3600000 });
  state.firestore = new Firestore({ projectId: 'demo-rest-replay', preferRest: true, host, ssl: false, authClient });
});
beforeEach(() => { state.docs.clear(); state.requests.length = 0; state.forcedStatus = null; });
afterAll(async () => {
  await state.firestore?.terminate();
  server.closeAllConnections(); server.close(); await once(server, 'close');
  vi.unstubAllEnvs();
});
const signup = meta => invoke(handler, { method: 'POST', url: '/api/track',
  body: { events: [{ type: 'sign_up', meta }] } });

describe('actual Firestore REST immutable receipt retry', () => {
  it('acknowledges repeated signup creates with200 and preserves the first stored payload', async () => {
    const first = await signup({ landing_path: '/learn/en/', source: 'google', medium: 'organic' });
    expect(first.statusCode).toBe(200); expect(first.json).toEqual({ ok: true, written: 1 });
    const original = structuredClone([...state.docs]);
    const retry = await signup({ landing_path: '/blog/', source: 'chatgpt', medium: 'ai-assistant' });
    expect(retry.statusCode).toBe(200); expect(retry.json).toEqual({ ok: true, written: 0 });
    expect([...state.docs]).toEqual(original); expect(state.docs.size).toBe(1);
    expect(state.requests).toHaveLength(2);
    expect(state.requests.every(request => request.writes[0].currentDocument.exists === false)).toBe(true);
  });

  it('handles concurrent availability create races through the same actual REST transport', async () => {
    const ref = state.firestore.doc('users/synthetic-owner/events/acquisition_context_availability_v1');
    await ref.create({ type: 'acquisition_context_availability_v1', version: 1, availability: 'available', ts: FieldValue.serverTimestamp() });
    const original = structuredClone([...state.docs]);
    const dependencies = { now: NOW, auth: { getUser: async () => ({ metadata: { creationTime: new Date(NOW - 1000).toISOString() } }) },
      firestore: { doc: () => ({ get: async () => ({ exists: false }), create: value => ref.create(value) }) } };
    const result = await Promise.all([1, 2].map(() => recordAcquisitionAvailability('synthetic-owner',
      { version: 1, availability: 'unavailable' }, dependencies)));
    expect(result).toEqual([true, true]); expect([...state.docs]).toEqual(original);
  });

  it('reproduces the installed auth transport HTTP409 shape before google-gax normalization', async () => {
    const ref = state.firestore.doc('users/synthetic-owner/events/acquisition_sign_up_v1');
    await ref.create({ type: 'sign_up', ts: FieldValue.serverTimestamp() });
    let caught; try { await ref.create({ type: 'sign_up' }); } catch (error) { caught = error; }
    expect(caught).toMatchObject({ code: 409, status: 409 });
    expect(JSON.parse(caught.message).error.status).toBe('ALREADY_EXISTS');
    expect(isFirestoreAlreadyExistsError(caught)).toBe(true);
  });

  it.each(['ABORTED', 'PERMISSION_DENIED'])('keeps %s retryable and never exposes a private REST response', async status => {
    state.forcedStatus = status;
    const out = await signup({ source: 'google' });
    expect(out.statusCode).toBe(503); expect(out.json).toEqual({ error: 'analytics_unavailable' });
    expect(out.body).not.toMatch(/private-identifier|projects\/|ALREADY_EXISTS/);
    expect(state.docs.size).toBe(0);
  });

  it.each([
    { code: 409 }, { code: '409', message: 'ALREADY_EXISTS' },
    { code: 409, message: JSON.stringify({ error: { status: 'ABORTED' } }) },
    { code: 403, message: JSON.stringify({ error: { status: 'ALREADY_EXISTS' } }) },
    { status: 409, response: { data: { error: { status: 'ABORTED' } } }, message: JSON.stringify({ error: { status: 'ALREADY_EXISTS' } }) },
  ])('does not treat an ambiguous or contradictory error as persisted %j', error => {
    expect(isFirestoreAlreadyExistsError(error)).toBe(false);
  });

  it.each([6, '6', 'already-exists', 'ALREADY_EXISTS'])('retains known gRPC duplicate status %s', code => {
    expect(isFirestoreAlreadyExistsError({ code })).toBe(true);
  });
});
