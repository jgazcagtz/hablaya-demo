import { createHash } from 'node:crypto';
import { stableEditorialJson } from './content-fingerprint.mjs';

const DAY = 86_400_000;
const SHA = /^[a-f0-9]{64}$/;
const timestamp = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : NaN;
export const growthContentHash = (value) => createHash('sha256').update(stableEditorialJson(value)).digest('hex');

// This is an explicit release, never a clock-triggered publication. Runtime
// evidence and human review records are supplied by the release operator.
export function growthReleaseIssues({ release, candidates, now = new Date() }) {
  const issues = [];
  if (release?.schemaVersion !== 1 || candidates?.schemaVersion !== 1) return ['unsupported-schema'];
  if (release.state !== 'approved') issues.push('release-not-approved');
  if (release.candidatesHash !== growthContentHash(candidates)) issues.push('candidate-hash-mismatch');
  const foundation = release.foundation || {};
  const deployed = timestamp(foundation.verifiedAtUtc);
  const current = +now;
  if (!/^[a-f0-9]{40}$/.test(foundation.gitSha || '') || !/^dpl_/.test(foundation.deploymentId || '')
    || foundation.productionAlias !== 'https://hablaya.cloud' || !SHA.test(foundation.evidenceHash || '')
    || !Number.isFinite(deployed) || deployed > current) issues.push('missing-foundation-evidence');
  const baseline = release.baseline || {};
  const start = timestamp(baseline.startUtc);
  const end = timestamp(baseline.endUtc);
  const verified = timestamp(baseline.verifiedAtUtc);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start !== 28 * DAY
    || start < deployed + 7 * DAY || end > current || !Number.isFinite(verified)
    || verified < end || verified > current || !SHA.test(baseline.evidenceHash || '')
    || baseline.qualificationVersion !== 'qualified_practice_v1'
    || !String(baseline.classificationVersion || '').trim()) issues.push('missing-complete-baseline');
  if (!Number.isFinite(deployed) || current < deployed + 36 * DAY) issues.push('before-day-36');
  const approved = timestamp(release.approvedAtUtc);
  if (!Number.isFinite(approved) || approved < end || approved > current) issues.push('missing-release-approval-date');
  const entries = candidates.entries || [];
  if (!entries.length || new Set(entries.map((entry) => entry.url)).size !== entries.length) issues.push('invalid-candidate-urls');
  const selected = release.selectedUrls || [];
  if (!selected.length || new Set(selected).size !== selected.length
    || selected.some((url) => !entries.some((entry) => entry.url === url))) issues.push('invalid-selected-urls');
  for (const entry of entries.filter((item) => selected.includes(item.url))) {
    const review = release.reviews?.find((item) => item.url === entry.url);
    const reviewed = timestamp(review?.reviewedAtUtc);
    const expectedRoute = entry.kind === 'article'
      ? new RegExp(`^/blog/${entry.locale}/[a-z0-9-]+/$`)
      : entry.kind === 'learn' ? new RegExp(`^/learn/${entry.locale}/$`) : null;
    if (!['en', 'fr', 'ko'].includes(entry.locale) || !expectedRoute?.test(entry.url)) {
      issues.push(`out-of-scope:${entry.url}`);
    }
    if (!review || review.kind !== 'human' || review.contentHash !== growthContentHash(entry)
      || !String(review.reviewerName || '').trim() || /^(?:pending|unknown|team|hablaya product team|ai|agent)$/i.test(review.reviewerName.trim())
      || review.nativeLocale !== entry.locale || review.decision !== 'approved'
      || !Number.isFinite(reviewed) || reviewed > current || reviewed > approved) issues.push(`missing-human-review:${entry.url}`);
  }
  return issues;
}

export function approvedGrowthEntries(input) {
  const issues = growthReleaseIssues(input);
  if (input.release?.state === 'approved' && issues.length) throw new Error(`[seo-growth] ${issues.join(', ')}`);
  return issues.length ? [] : input.candidates.entries.filter((entry) => input.release.selectedUrls.includes(entry.url));
}

export function validateObservedEvidence(ledger, now = new Date()) {
  if (ledger?.schemaVersion !== 1 || !Array.isArray(ledger.runs)) throw new Error('[seo-evidence] invalid ledger');
  const ids = new Set();
  for (const run of ledger.runs) {
    if (!/^[a-z0-9-]+$/.test(run.id || '') || ids.has(run.id)) throw new Error('[seo-evidence] invalid run id');
    ids.add(run.id);
    if (run.status !== 'recorded' || !['internal', 'independent'].includes(run.relationship)
      || !['en', 'fr', 'ko'].includes(run.targetLanguage) || !['voice', 'text'].includes(run.mode)
      || !['pass', 'fail'].includes(run.outcome) || !Number.isFinite(timestamp(run.recordedAtUtc))
      || timestamp(run.recordedAtUtc) > +now || !/^[a-f0-9]{40}$/.test(run.gitSha || '')
      || !SHA.test(run.captureHash || '')) throw new Error(`[seo-evidence] unverified run ${run.id}`);
    for (const key of ['operator', 'affiliation', 'device', 'browser', 'level', 'prompt', 'response', 'correction', 'retry', 'continuation', 'limitations']) {
      if (!String(run[key] || '').trim()) throw new Error(`[seo-evidence] missing ${key} for ${run.id}`);
    }
    if (run.review?.kind !== 'human' || !String(run.review.reviewerName || '').trim()
      || /^(?:pending|unknown|team|hablaya product team|ai|agent)$/i.test(run.review.reviewerName.trim())
      || !Number.isFinite(timestamp(run.review.reviewedAtUtc)) || timestamp(run.review.reviewedAtUtc) > +now
      || timestamp(run.review.reviewedAtUtc) < timestamp(run.recordedAtUtc)
      || run.review.contentHash !== growthContentHash(Object.fromEntries(Object.entries(run).filter(([key]) => key !== 'review')))
      || run.publicationConsent !== true) throw new Error(`[seo-evidence] unpublished review ${run.id}`);
    if (!/^\/images\/evidence\/[a-z0-9/_.-]+\.(?:png|webp|avif)$/.test(run.capturePath || '')
      || run.capturePath.includes('..') || /fixture/i.test(run.capturePath)) throw new Error(`[seo-evidence] invalid capture ${run.id}`);
  }
  return ledger.runs;
}
