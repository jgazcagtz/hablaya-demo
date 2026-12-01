// WS8 referral MVP — landing-side invite capture contract (script.js tail).
// The capture IIFE is sliced out of the repo's own first-party landing
// script and executed against a storage mock, mirroring the acquisition-
// context test pattern.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync('script.js', 'utf8');
const slice = source.slice(source.indexOf('// Referral invite capture'));

function landing({ local = new Map(), denied = false, dnt = false, search = '' } = {}) {
  const storage = {
    getItem: (key) => local.get(key) ?? null,
    setItem: (key, value) => local.set(key, String(value)),
    removeItem: (key) => local.delete(key),
  };
  vm.runInNewContext(slice, {
    navigator: { globalPrivacyControl: denied, doNotTrack: dnt ? '1' : '0' },
    location: { search },
    localStorage: storage,
    URLSearchParams,
    Date,
    console: { warn() {} },
  });
  return local;
}

function storedCode(local) {
  try {
    return JSON.parse(local.get('habla.referral.v1') || 'null');
  } catch {
    return null;
  }
}

describe('referral invite capture (landing)', () => {
  it('persists a valid ?ref code with a 30-day expiry', () => {
    const before = Date.now();
    const local = landing({ search: '?ref=ab12cd34' });
    const value = storedCode(local);
    expect(value?.code).toBe('ab12cd34');
    expect(value.expires_at).toBeGreaterThanOrEqual(before + 29.9 * 86400_000);
    expect(value.expires_at).toBeLessThanOrEqual(Date.now() + 30.1 * 86400_000);
  });

  it('normalizes case and ignores malformed or absent codes', () => {
    expect(storedCode(landing({ search: '?ref=AB12CD34' }))?.code).toBe('ab12cd34');
    expect(storedCode(landing({ search: '?ref=abc' }))).toBeNull();
    expect(storedCode(landing({ search: '?ref=not%20a%20code!!' }))).toBeNull();
    expect(storedCode(landing({ search: '' }))).toBeNull();
  });

  it('skips GPC and DNT visitors entirely', () => {
    expect(storedCode(landing({ search: '?ref=ab12cd34', denied: true }))).toBeNull();
    expect(storedCode(landing({ search: '?ref=ab12cd34', dnt: true }))).toBeNull();
  });

  it('stores only the opaque code — no identifiers ride along', () => {
    const local = landing({ search: '?ref=ab12cd34&utm_source=chatgpt.com' });
    expect(JSON.stringify([...local.entries()])).not.toContain('chatgpt.com');
  });
});
