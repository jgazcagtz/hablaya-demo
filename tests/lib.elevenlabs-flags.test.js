import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const { elevenLabsIsolationRetryEnabled } = await import('../lib/elevenlabs.js');

let savedEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  delete process.env.ELEVENLABS_ISOLATION_RETRY_ENABLED;
  delete process.env.ELEVENLABS_AUDIO_ISOLATION_ENABLED;
});

afterEach(() => {
  process.env = savedEnv;
});

describe('elevenLabsIsolationRetryEnabled', () => {
  it('defaults to OFF — the multi-pass retry (isolation + 2nd STT) costs 3 billable legs', () => {
    expect(elevenLabsIsolationRetryEnabled()).toBe(false);
  });

  it('stays OFF when only the legacy general isolation flag is set', () => {
    process.env.ELEVENLABS_AUDIO_ISOLATION_ENABLED = 'true';
    expect(elevenLabsIsolationRetryEnabled()).toBe(false);
  });

  it('the new opt-in flag alone enables the retry (general isolation defaults ON)', () => {
    process.env.ELEVENLABS_ISOLATION_RETRY_ENABLED = 'true';
    expect(elevenLabsIsolationRetryEnabled()).toBe(true);
  });

  it('the retry cannot run when the general isolation feature is explicitly disabled', () => {
    process.env.ELEVENLABS_ISOLATION_RETRY_ENABLED = 'true';
    process.env.ELEVENLABS_AUDIO_ISOLATION_ENABLED = 'false';
    expect(elevenLabsIsolationRetryEnabled()).toBe(false);
  });
});
