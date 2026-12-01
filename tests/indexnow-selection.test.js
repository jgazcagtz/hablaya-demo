import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runIndexNow(...args) {
  return spawnSync(process.execPath, ['scripts/submit-indexnow.mjs', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
}

describe('IndexNow changed-URL safety', () => {
  it('refuses an unscoped bulk submission', () => {
    const result = runIndexNow('--dry-run');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Refusing a bulk IndexNow submission');
  });

  it('accepts an explicit same-origin changed URL', () => {
    const result = runIndexNow('--dry-run', '--url=https://hablaya.cloud/blog/');
    expect(result.status).toBe(0);
    const summary = JSON.parse(result.stdout);
    expect(summary).toMatchObject({
      dryRun: true,
      selection: 'explicit',
      urlCount: 1,
    });
    expect(summary.sampleUrls).toEqual(['https://hablaya.cloud/blog/']);
  });

  it('rejects URLs outside the canonical host', () => {
    const result = runIndexNow('--dry-run', '--url=https://example.com/blog/');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('canonical https://hablaya.cloud origin');
  });

  it.each([
    'https://user:secret@hablaya.cloud/blog/',
    'https://hablaya.cloud:444/blog/',
    'https://hablaya.cloud/blog/?user_id=private',
  ])('rejects a noncanonical or credentialed same-host URL: %s', (url) => {
    const result = runIndexNow('--dry-run', `--url=${url}`);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('canonical https://hablaya.cloud origin');
  });
});
