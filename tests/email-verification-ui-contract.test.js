import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(path, 'utf8');

describe('account email verification UI contract', () => {
  const landing = read('script.js');
  const config = read('api/config.js');
  const endpoint = read('api/auth/request-email-verification.js');
  const service = read('lib/account-email-verification.js');

  it('keeps the browser flow fail-closed behind public readiness and bypasses trusted identities', () => {
    expect(config).toContain('emailVerificationEnabled: emailVerificationConfiguration().ready');
    expect(landing).toContain("_emailVerificationEnabled = cfg?.auth?.emailVerificationEnabled === true");
    expect(landing).toContain('user.emailVerified !== true');
    expect(landing).not.toContain("providerId === 'google.com'");
    expect(landing).toContain('requiresAccountEmailVerification(auth?.currentUser)');
  });

  it('requests verification after password signup and offers check, resend, and non-marketing disclosure', () => {
    expect(landing).toContain('requestAccountEmailVerification(userCredential.user)');
    expect(landing).toContain("fetch('/api/auth/request-email-verification'");
    expect(landing).toContain('email-verification-check');
    expect(landing).toContain('email-verification-resend');
    expect(landing).toContain('Continue learning for now');
    expect(landing).toContain('does not subscribe you to newsletters or marketing');
  });

  it('never accepts a caller-supplied email and stores only a server-side email hash', () => {
    expect(endpoint).toContain('accepts no email input');
    expect(endpoint).not.toMatch(/readBody|req\.body|body\.email/);
    expect(service).toContain('auth.getUser(uid)');
    expect(service).toContain('import { adminAuth, db }');
    expect(service).toContain("const TOKEN_COLLECTION = 'accountEmailVerificationTokens'");
    expect(service).toContain('const recipientHash = emailRecipientHash(latestEmail)');
    expect(service).toMatch(/createEmailVerificationWrapperToken\(link, configuration, \{\s*uid,\s*recipientHash,\s*\}\)/);
    expect(service).toContain('randomBytes(OPAQUE_TOKEN_BYTES)');
    expect(service).not.toMatch(/tx\.set\(tokenRef,[\s\S]{0,500}\bemail\s*:/);
    expect(service).toContain('idempotencyKey: providerIdempotencyKey(uid, wrappedLink)');
  });
});
