import { describe, it, expect, afterAll, beforeAll, afterEach, vi } from 'vitest';
import { makeReq, makeRes } from './helpers/http.js';

let handleError;
let isFirebaseCredentialError;
let corsHeaders;
let originalAllowedOrigins;

beforeAll(async () => {
  originalAllowedOrigins = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || 'https://hablaya.cloud';
  const mod = await import('../lib/auth-node.js');
  handleError = mod.handleError;
  isFirebaseCredentialError = mod.isFirebaseCredentialError;
  corsHeaders = mod.corsHeaders;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.ALLOWED_ORIGINS = 'https://hablaya.cloud';
});

afterAll(() => {
  if (originalAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
  else process.env.ALLOWED_ORIGINS = originalAllowedOrigins;
});

function firestoreCredentialError() {
  const err = new Error(
    '16 UNAUTHENTICATED: Request had invalid authentication credentials. '
    + 'Expected OAuth 2 access token, login cookie or other valid authentication credential.',
  );
  err.code = 16;
  err.details = 'Request had invalid authentication credentials. Expected OAuth 2 access token.';
  return err;
}

describe('auth-node error handling', () => {
  it('detects Firestore Admin credential rejection errors', () => {
    expect(isFirebaseCredentialError(firestoreCredentialError())).toBe(true);
    expect(isFirebaseCredentialError(new Error('ordinary failure'))).toBe(false);
  });

  it('maps Firestore Admin credential rejection to auth_misconfigured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = makeReq({
      method: 'GET',
      url: '/api/me',
      headers: { origin: 'https://hablaya.cloud' },
    });
    const res = makeRes();

    handleError(firestoreCredentialError(), req, res);
    const out = await res.done;

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({
      error: 'auth_misconfigured',
      reason: 'firebase_admin_credentials_rejected',
    });
  });

  it('omits Access-Control-Allow-Origin for disallowed origins', () => {
    process.env.ALLOWED_ORIGINS = 'https://hablaya.cloud';

    expect(corsHeaders({
      headers: { origin: 'https://hablaya.cloud' },
    })['Access-Control-Allow-Origin']).toBe('https://hablaya.cloud');

    const blocked = corsHeaders({
      headers: { origin: 'https://evil.example' },
    });

    expect(blocked).not.toHaveProperty('Access-Control-Allow-Origin');
    expect(blocked.Vary).toBe('Origin');
  });
});
