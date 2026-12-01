import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { seoEmulatorIsolationPolicy } from '../scripts/lib/seo-emulator-isolation.mjs';

const production = JSON.parse(readFileSync('vercel.json', 'utf8')).headers
  .find(rule => rule.source === '/(.*)').headers.find(header => header.key === 'Content-Security-Policy').value;
const policy = seoEmulatorIsolationPolicy(production);
const directives = Object.fromEntries(policy.split('; ').map(value => {
  const [name, ...sources] = value.split(' ');
  return [name, sources];
}));

describe('demo proxy analytics isolation', () => {
  it('blocks both current GA loaders and collection hosts using browser-enforced CSP', () => {
    expect(production).toContain('https://www.googletagmanager.com');
    expect(production).toContain('https://*.google-analytics.com');
    expect(policy).not.toMatch(/googletagmanager|google-analytics|analytics\.google/);
    expect(directives['script-src']).not.toContain('https:');
    expect(directives['connect-src']).not.toContain('https:');
  });
  it('preserves same-origin demo analytics, emulator auth and provider transports', () => {
    expect(directives['connect-src']).toEqual(expect.arrayContaining([
      "'self'", 'http://127.0.0.1:*', 'http://localhost:*', 'ws://127.0.0.1:*',
      'https://*.googleapis.com', 'https://api.elevenlabs.io', 'wss://api.elevenlabs.io',
    ]));
    expect(directives['frame-src']).toContain('http://127.0.0.1:*');
    expect(policy).not.toContain('upgrade-insecure-requests');
  });
  it('fails closed if required or explicit-host policies are removed', () => {
    expect(() => seoEmulatorIsolationPolicy('')).toThrow();
    expect(() => seoEmulatorIsolationPolicy("default-src 'self'")).toThrow();
    expect(() => seoEmulatorIsolationPolicy("script-src https:; connect-src 'self'")).toThrow();
    expect(() => seoEmulatorIsolationPolicy("script-src 'self'; connect-src *")).toThrow();
  });
});
