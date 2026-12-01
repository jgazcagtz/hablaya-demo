import { beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approvedGrowthEntries, growthContentHash, growthReleaseIssues, validateObservedEvidence } from '../scripts/lib/seo-growth-release.mjs';

const read = (path) => readFileSync(path, 'utf8');
const candidates = JSON.parse(read('content/seo-growth/candidates.json'));
const pending = JSON.parse(read('content/seo-growth/release.json'));
const url = '/blog/en/ai-speaking-partner/';
const now = new Date('2026-12-10T00:00:00Z');
function reviewedFixture() {
  return {
    ...structuredClone(pending), state: 'approved', selectedUrls: [url], approvedAtUtc: '2026-12-09T00:00:00Z',
    foundation: { gitSha: 'a'.repeat(40), deploymentId: 'dpl_test', productionAlias: 'https://hablaya.cloud', verifiedAtUtc: '2026-11-01T00:00:00Z', evidenceHash: 'b'.repeat(64) },
    baseline: { startUtc: '2026-11-08T00:00:00Z', endUtc: '2026-12-06T00:00:00Z', verifiedAtUtc: '2026-12-08T00:00:00Z', evidenceHash: 'c'.repeat(64), qualificationVersion: 'qualified_practice_v1', classificationVersion: 'test-v1' },
    reviews: [{ url, kind: 'human', reviewerName: 'Test reviewer fixture', nativeLocale: 'en', reviewedAtUtc: '2026-12-08T00:00:00Z', decision: 'approved', contentHash: growthContentHash(candidates.entries.find((entry) => entry.url === url)) }],
  };
}

describe('growth publication gate', () => {
  it('keeps all six staged revisions unpublished after foundation verification', () => {
    expect(candidates.entries).toHaveLength(6);
    expect(approvedGrowthEntries({ release: pending, candidates, now })).toEqual([]);
    expect(pending.reviews).toEqual([]);
    expect(pending.state).toBe('pending');
    expect(pending.selectedUrls).toEqual([]);
    const issues = growthReleaseIssues({ release: pending, candidates, now });
    expect(issues).not.toContain('missing-foundation-evidence');
    expect(issues).toEqual(expect.arrayContaining([
      'release-not-approved', 'missing-complete-baseline',
      'missing-release-approval-date', 'invalid-selected-urls',
    ]));
  });
  it('releases only explicitly selected, hash-reviewed URLs without requiring every locale', () => {
    expect(approvedGrowthEntries({ release: reviewedFixture(), candidates, now }).map((entry) => entry.url)).toEqual([url]);
  });
  it.each(['candidatesHash', 'foundation', 'baseline', 'reviews', 'approvedAtUtc'])('rejects an approved release missing %s', (field) => {
    const release = reviewedFixture(); release[field] = null;
    expect(() => approvedGrowthEntries({ release, candidates, now })).toThrow('[seo-growth]');
  });
  it('invalidates a prior review when candidate content changes', () => {
    const changed = structuredClone(candidates); changed.entries.find((entry) => entry.url === url).patch.practicePrompt += ' Changed.';
    const release = reviewedFixture(); release.candidatesHash = growthContentHash(changed);
    expect(growthReleaseIssues({ release, candidates: changed, now })).toContain(`missing-human-review:${url}`);
  });
  it('rejects an early, incomplete, future-dated or wrong-locale approval', () => {
    const early = reviewedFixture(); early.foundation.verifiedAtUtc = '2026-12-01T00:00:00Z';
    expect(growthReleaseIssues({ release: early, candidates, now })).toContain('before-day-36');
    const short = reviewedFixture(); short.baseline.endUtc = '2026-12-05T00:00:00Z';
    expect(growthReleaseIssues({ release: short, candidates, now })).toContain('missing-complete-baseline');
    const foreign = reviewedFixture(); foreign.reviews[0].nativeLocale = 'fr';
    expect(growthReleaseIssues({ release: foreign, candidates, now })).toContain(`missing-human-review:${url}`);
    const future = reviewedFixture(); future.reviews[0].reviewedAtUtc = '2027-01-01T00:00:00Z';
    expect(growthReleaseIssues({ release: future, candidates, now })).toContain(`missing-human-review:${url}`);
  });
  it('waits 36 elapsed days from Day0 even after seven stabilization and 28 baseline days', () => {
    const release = reviewedFixture();
    expect(growthReleaseIssues({ release, candidates, now: new Date('2026-12-06T00:00:00Z') })).toContain('before-day-36');
    expect(growthReleaseIssues({ release, candidates, now: new Date('2026-12-07T00:00:00Z') })).not.toContain('before-day-36');
  });
  it('does not accept a team label or an AI run as a human review', () => {
    const release = reviewedFixture(); release.reviews[0].reviewerName = 'HablaYa product team';
    expect(() => approvedGrowthEntries({ release, candidates, now })).toThrow('missing-human-review');
    release.reviews[0].reviewerName = 'Test reviewer fixture'; release.reviews[0].kind = 'agent';
    expect(() => approvedGrowthEntries({ release, candidates, now })).toThrow('missing-human-review');
  });
  it('rejects a URL whose language or page kind differs from the reviewed candidate', () => {
    const changed = structuredClone(candidates);
    const entry = changed.entries.find((item) => item.url === url);
    entry.url = '/blog/fr/ai-speaking-partner/';
    const release = reviewedFixture();
    release.candidatesHash = growthContentHash(changed);
    release.selectedUrls = [entry.url];
    release.reviews[0].url = entry.url;
    release.reviews[0].contentHash = growthContentHash(entry);
    expect(growthReleaseIssues({ release, candidates: changed, now })).toContain(`out-of-scope:${entry.url}`);
  });
});

describe('observed evidence gate', () => {
  it('contains no invented observations and rejects incomplete records', () => {
    const ledger = JSON.parse(read('content/seo-growth/observed-evidence.json'));
    expect(validateObservedEvidence(ledger, now)).toEqual([]);
    expect(() => validateObservedEvidence({ schemaVersion: 1, runs: [{ id: 'fake', status: 'pending' }] }, now)).toThrow();
  });
  it('binds human review to an actual record and rejects altered, duplicated or fixture captures', () => {
    // Test data only: this object is never written to the publication ledger.
    const run = {
      id: 'unit-test-record', status: 'recorded', relationship: 'internal', targetLanguage: 'en', mode: 'voice',
      outcome: 'fail', recordedAtUtc: '2026-12-01T12:00:00Z', gitSha: 'a'.repeat(40), captureHash: 'b'.repeat(64),
      operator: 'Unit test operator', affiliation: 'Unit test only', device: 'Unit test device', browser: 'Unit test browser',
      level: 'beginner', prompt: 'Test prompt', response: 'Test response', correction: 'None offered', retry: 'Test retry',
      continuation: 'Test continuation', limitations: 'Not an actual observation', publicationConsent: true,
      capturePath: '/images/evidence/unit-test-record.webp',
    };
    const reviewed = { ...run, review: { kind: 'human', reviewerName: 'Unit test reviewer', reviewedAtUtc: '2026-12-02T12:00:00Z', contentHash: growthContentHash(run) } };
    const ledger = { schemaVersion: 1, runs: [reviewed] };
    expect(validateObservedEvidence(ledger, now)).toHaveLength(1);
    expect(() => validateObservedEvidence({ ...ledger, runs: [reviewed, reviewed] }, now)).toThrow('invalid run id');
    expect(() => validateObservedEvidence({ ...ledger, runs: [{ ...reviewed, response: 'Changed' }] }, now)).toThrow('unpublished review');
    expect(() => validateObservedEvidence({ ...ledger, runs: [{ ...reviewed, review: { ...reviewed.review, reviewedAtUtc: '2026-11-01T12:00:00Z' } }] }, now)).toThrow('unpublished review');
    const fixture = { ...run, capturePath: '/images/evidence/fixture.webp' };
    expect(() => validateObservedEvidence({ ...ledger, runs: [{ ...fixture, review: { ...reviewed.review, contentHash: growthContentHash(fixture) } }] }, now)).toThrow('invalid capture');
  });
});

describe('generated acquisition foundation', () => {
  let output;
  beforeAll(() => {
    output = mkdtempSync(join(tmpdir(), 'hablaya-growth-test-'));
    const before = ['index.html', 'content/blog/content-fingerprints.json'].map((path) => read(path));
    execFileSync(process.execPath, ['scripts/generate-seo-content.mjs'], { env: { ...process.env, HABLAYA_SEO_OUTPUT_DIR: output }, stdio: 'pipe' });
    expect(['index.html', 'content/blog/content-fingerprints.json'].map((path) => read(path))).toEqual(before);
  }, 120_000);
  it('preserves current bodies while routing reading locale separately from the exercise', () => {
    const tutor = read(join(output, 'blog/en/best-free-ai-language-tutor/index.html'));
    expect(tutor).toContain('Ayer voy al mercado');
    expect(tutor).toContain('Try this guide with Spanish now');
    expect(tutor).toContain('target=es&lang=en#signup');
    expect(tutor).not.toContain('en-grocery-a2-v1');
    expect(tutor).not.toContain('Minutes 0–2: record the device');
    const hotel = read(join(output, 'blog/en/ai-speaking-partner/index.html'));
    expect(hotel).toContain('target=en&lang=en&practice=en-hotel-b1-v1#signup');
    const voice = read(join(output, 'blog/en/ai-pronunciation-feedback/index.html'));
    expect(voice).toContain('target=en&lang=en&practice=en-pronunciation-v1#signup');
    expect(voice).toContain('Typed text cannot assess pronunciation.');
  });
  it('preserves all 16 canonical Learn targets and separates shared chrome from reviewed copy', () => {
    for (const lang of ['es','en','pt','fr','it','de','ja','zh','ko','ar','hi','nl','pl','tr','id','ru']) {
      const html = read(join(output, `learn/${lang}/index.html`));
      expect(html).toContain(`href="https://hablaya.cloud/learn/${lang}/"`);
      expect(html).toContain(`target=${lang}&lang=${lang}`);
      expect(html.indexOf('/app/acquisition-context.js')).toBeLessThan(html.indexOf('/app/head-seo.js'));
      expect(html).toContain('.blog-shell a.blog-mobile-start');
      expect(html).toContain('.blog-shell .blog-nav a.blog-nav-start');
    }
  });
  it('does not turn fixture illustrations into tests or duplicate the builder identity', () => {
    const testing = read(join(output, 'product-testing.html'));
    expect(testing).toContain('No observed runs have been approved for publication.');
    expect(testing).toContain('Voice interface illustration from a fixture; not a recorded test result');
    expect(testing).not.toContain('used for speaking-flow evidence');
    const article = read(join(output, 'blog/en/ai-speaking-partner/index.html'));
    expect(article).toContain('"parentOrganization"');
    expect(article).not.toContain('"sameAs"');
  });
});
