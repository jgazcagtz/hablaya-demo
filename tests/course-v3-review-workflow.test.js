import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { buildCourseCatalogV3, buildLocaleOverlaysV3 } from '../lib/course-v3.js';
import {
  COURSE_V3_LINGUIST_ATTESTATION_SCHEMA,
  COURSE_V3_PUBLISHER_ATTESTATION_SCHEMA,
  COURSE_V3_REVIEW_LEDGER_SCHEMA,
  applyCourseV3PublishedReviewProjection,
  auditCourseV3ReviewLedger,
  buildCourseV3ReviewSnapshot,
  courseV3ReviewPackets,
  courseV3PublishedReviewProjection,
  emptyLinguistAttestation,
  emptyPublisherAttestation,
  mergeCourseV3ReviewSubmission,
} from '../lib/course-v3-review.js';
import { COURSE_V3_REVIEW_LEDGER } from '../lib/course-v3-review-ledger.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';

const NOW = '2026-08-01T00:00:00.000Z';
const REVIEWED_AT = '2026-07-30T10:00:00.000Z';
const PUBLISHED_AT = '2026-07-30T12:00:00.000Z';

function bilingualMaterial() {
  const targetLanguages = ['en', 'es'];
  const overlayPairs = [
    { targetLanguage: 'en', nativeLanguage: 'es' },
    { targetLanguage: 'es', nativeLanguage: 'en' },
  ];
  const catalog = buildCourseCatalogV3().filter((pack) => targetLanguages.includes(pack.language));
  const overlays = buildLocaleOverlaysV3().filter((overlay) => overlayPairs.some((pair) => (
    pair.targetLanguage === overlay.targetLanguage
    && pair.nativeLanguage === overlay.nativeLanguage
  )));
  return { targetLanguages, overlayPairs, catalog, overlays };
}

function snapshot({ audioReady = false } = {}) {
  const material = bilingualMaterial();
  return buildCourseV3ReviewSnapshot({
    ...material,
    audioManifest: COURSE_V3_AUDIO_MANIFEST,
    audioReadiness: audioReady ? {
      ok: true,
      expectedAssets: 168,
      generatedAssets: 168,
      reviewedAssets: 168,
      voiceProfilesReady: true,
    } : {
      ok: false,
      expectedAssets: 168,
      generatedAssets: 0,
      reviewedAssets: 0,
      voiceProfilesReady: false,
    },
  });
}

function reviewer(id, roles, languages) {
  return { id, roles, languages, active: true };
}

function linguistAttestation(scope, index, reviewerId) {
  return {
    schema: COURSE_V3_LINGUIST_ATTESTATION_SCHEMA,
    id: `att_scope_${String(index + 1).padStart(4, '0')}`,
    scopeId: scope.id,
    reviewerId,
    reviewedAt: REVIEWED_AT,
    decision: 'approved',
    contentSha256: scope.contentSha256,
    unresolvedIssues: [],
    checklist: Object.fromEntries(scope.requiredChecks.map((check) => [check, true])),
  };
}

function completeFixture() {
  const current = snapshot({ audioReady: true });
  const reviewers = [
    reviewer('rvw_linguist_en_01', ['linguist'], ['en']),
    reviewer('rvw_linguist_es_01', ['linguist'], ['es']),
    reviewer('rvw_publisher_enes_01', ['publisher'], ['en', 'es']),
  ];
  const linguistAttestations = current.scopes.map((scope, index) => linguistAttestation(
    scope,
    index,
    scope.language === 'es' ? 'rvw_linguist_es_01' : 'rvw_linguist_en_01',
  ));
  const publisherAttestation = {
    ...emptyPublisherAttestation(current),
    id: 'att_publisher_final_01',
    reviewerId: 'rvw_publisher_enes_01',
    publishedAt: PUBLISHED_AT,
    decision: 'approved',
    linguistAttestationIds: linguistAttestations.map((entry) => entry.id),
    checklist: Object.fromEntries(
      Object.keys(emptyPublisherAttestation(current).checklist).map((check) => [check, true]),
    ),
  };
  return {
    current,
    ledger: {
      schema: COURSE_V3_REVIEW_LEDGER_SCHEMA,
      version: 1,
      contentVersion: current.contentVersion,
      reviewers,
      linguistAttestations,
      publisherAttestations: [publisherAttestation],
    },
  };
}

describe('Course V3 genuine human review workflow', () => {
  it('exports the exact staged EN/ES scope without pre-approved decisions', () => {
    const current = snapshot();
    const packets = courseV3ReviewPackets(current);

    expect(current).toMatchObject({
      contentVersion: '3.3.0',
      audio: { releaseReady: false },
    });
    expect(current.scopes).toHaveLength(184);
    expect(current.scopes.filter((scope) => scope.type === 'pack')).toHaveLength(14);
    expect(current.scopes.filter((scope) => scope.type === 'chapter')).toHaveLength(84);
    expect(current.scopes.filter((scope) => scope.type === 'overlay')).toHaveLength(2);
    expect(current.scopes.filter((scope) => scope.type === 'overlay_chapter')).toHaveLength(84);
    expect(packets.map((packet) => [packet.cohort, packet.scopes.length])).toEqual([
      ['a0-a2', 78],
      ['b1-b2', 52],
      ['c1-c2', 52],
      ['final', 2],
    ]);
    for (const packet of packets) {
      for (const scope of packet.scopes) {
        expect(scope.attestationTemplate.decision).toBeNull();
        expect(Object.values(scope.attestationTemplate.checklist).every((value) => value === false))
          .toBe(true);
      }
    }
    expect(packets.at(-1).publisherTemplate.decision).toBeNull();
  });

  it('binds reviews to stable SHA-256 content and audio snapshots', () => {
    const material = bilingualMaterial();
    const first = buildCourseV3ReviewSnapshot({
      ...material,
      audioManifest: COURSE_V3_AUDIO_MANIFEST,
    });
    const reviewOnlyChange = structuredClone(material.catalog);
    reviewOnlyChange[0].chapters[0].review.status = 'published';
    const second = buildCourseV3ReviewSnapshot({
      ...material,
      catalog: reviewOnlyChange,
      audioManifest: COURSE_V3_AUDIO_MANIFEST,
    });
    const contentChange = structuredClone(material.catalog);
    contentChange[0].chapters[0].title += ' changed';
    const third = buildCourseV3ReviewSnapshot({
      ...material,
      catalog: contentChange,
      audioManifest: COURSE_V3_AUDIO_MANIFEST,
    });
    const audioChange = buildCourseV3ReviewSnapshot({
      ...material,
      audioManifest: { ...COURSE_V3_AUDIO_MANIFEST, status: 'changed' },
    });

    expect(first.contentBundleSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.audio.bundleSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(second.contentBundleSha256).toBe(first.contentBundleSha256);
    expect(third.contentBundleSha256).not.toBe(first.contentBundleSha256);
    expect(audioChange.audio.bundleSha256).not.toBe(first.audio.bundleSha256);
  });

  it('keeps an empty ledger fail-closed without manufacturing attestations', () => {
    const audit = auditCourseV3ReviewLedger(snapshot(), COURSE_V3_REVIEW_LEDGER, { now: NOW });

    expect(audit.valid).toBe(true);
    expect(audit.releaseReady).toBe(false);
    expect(audit).toMatchObject({
      expectedScopes: 184,
      approvedScopes: 0,
      missingScopes: 184,
      publisherApproved: false,
      audioReleaseReady: false,
    });
    expect(audit.issues).toContain('audio:release_not_ready');
    expect(audit.issues).toContain('publisher:approval_missing');
    expect(() => courseV3PublishedReviewProjection(snapshot(), COURSE_V3_REVIEW_LEDGER, {
      now: NOW,
    })).toThrow('course_v3_human_review_not_ready');
  });

  it('accepts a valid partial cohort for storage but never treats it as release-ready', () => {
    const current = snapshot();
    const scope = current.scopes.find((item) => item.type === 'chapter' && item.language === 'en');
    const submission = {
      schema: 'CourseV3ReviewSubmissionV1',
      contentVersion: current.contentVersion,
      reviewers: [reviewer('rvw_linguist_en_01', ['linguist'], ['en'])],
      linguistAttestations: [linguistAttestation(scope, 0, 'rvw_linguist_en_01')],
      publisherAttestations: [],
    };
    const merged = mergeCourseV3ReviewSubmission(COURSE_V3_REVIEW_LEDGER, submission);
    const audit = auditCourseV3ReviewLedger(current, merged, {
      now: NOW,
      requireComplete: false,
    });

    expect(audit.valid).toBe(true);
    expect(audit.releaseReady).toBe(false);
    expect(audit.approvedScopes).toBe(1);
    expect(audit.publisherApproved).toBe(false);
  });

  it('rejects stale hashes, unresolved approvals, implicit checks, and invalid reviewer scope', () => {
    const current = snapshot();
    const scope = current.scopes.find((item) => item.type === 'chapter' && item.language === 'en');
    const invalid = {
      ...linguistAttestation(scope, 0, 'rvw_linguist_es_01'),
      contentSha256: '0'.repeat(64),
      unresolvedIssues: ['issue_open_01'],
      checklist: {},
      reviewerName: 'must-not-be-stored',
    };
    const ledger = {
      schema: COURSE_V3_REVIEW_LEDGER_SCHEMA,
      version: 1,
      contentVersion: current.contentVersion,
      reviewers: [{
        ...reviewer('rvw_linguist_es_01', ['linguist'], ['es']),
        contact: 'must-not-be-stored',
      }],
      linguistAttestations: [invalid],
      publisherAttestations: [],
    };
    const audit = auditCourseV3ReviewLedger(current, ledger, {
      now: NOW,
      requireComplete: false,
    });

    expect(audit.valid).toBe(false);
    expect(audit.releaseReady).toBe(false);
    expect(audit.issues).toEqual(expect.arrayContaining([
      expect.stringContaining(':reviewer_language_scope_mismatch'),
      expect.stringContaining(':stale_content_sha256'),
      expect.stringContaining(':approved_with_unresolved_issues'),
      expect.stringContaining(':check_not_confirmed_linguistic_accuracy'),
      expect.stringContaining(':unexpected_field_reviewerName'),
      expect.stringContaining(':unexpected_field_contact'),
    ]));
  });

  it('requires complete evidence and an independent publisher bound to both bundles', () => {
    const { current, ledger } = completeFixture();
    const complete = auditCourseV3ReviewLedger(current, ledger, { now: NOW });
    expect(complete).toMatchObject({
      valid: true,
      releaseReady: true,
      expectedScopes: 184,
      approvedScopes: 184,
      missingScopes: 0,
      publisherApproved: true,
      audioReleaseReady: true,
    });
    const projection = courseV3PublishedReviewProjection(current, ledger, { now: NOW });
    expect(Object.keys(projection.scopes)).toHaveLength(184);
    expect(projection.scopes[current.scopes.find((scope) => scope.type === 'chapter').id])
      .toMatchObject({
        status: 'published',
        releaseChannel: 'published',
        culturalClaimsReviewedBy: expect.stringMatching(/^rvw_/),
        publishedBy: 'rvw_publisher_enes_01',
        reviewedContentSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
    const material = bilingualMaterial();
    const projected = applyCourseV3PublishedReviewProjection({
      catalog: material.catalog,
      overlays: material.overlays,
      projection,
    });
    expect(material.catalog[0].review.status).toBe('automated_pass');
    expect(projected.catalog.every((pack) => pack.review.status === 'published')).toBe(true);
    expect(projected.catalog.flatMap((pack) => pack.chapters)
      .every((chapter) => chapter.review.status === 'published'
        && chapter.review.culturalClaimsReviewedBy)).toBe(true);
    expect(projected.overlays.every((overlay) => overlay.review.status === 'published')).toBe(true);
    expect(projected.overlays.flatMap((overlay) => overlay.chapters)
      .every((chapter) => chapter.review.status === 'published')).toBe(true);

    const sharedIdentity = structuredClone(ledger);
    sharedIdentity.reviewers[0].roles = ['linguist', 'publisher'];
    sharedIdentity.reviewers[0].languages = ['en', 'es'];
    sharedIdentity.publisherAttestations[0].reviewerId = sharedIdentity.reviewers[0].id;
    const sharedAudit = auditCourseV3ReviewLedger(current, sharedIdentity, { now: NOW });
    expect(sharedAudit.releaseReady).toBe(false);
    expect(sharedAudit.issues).toContain(
      `publisher:${sharedIdentity.publisherAttestations[0].id}:publisher_must_be_independent`,
    );

    const staleAudio = structuredClone(ledger);
    staleAudio.publisherAttestations[0].audioBundleSha256 = 'f'.repeat(64);
    const audioAudit = auditCourseV3ReviewLedger(current, staleAudio, { now: NOW });
    expect(audioAudit.releaseReady).toBe(false);
    expect(audioAudit.issues).toContain(
      `publisher:${staleAudio.publisherAttestations[0].id}:audio_bundle_sha256_mismatch`,
    );
  });

  it('keeps the importer dry-run by default and leaves the ledger untouched', () => {
    const current = snapshot();
    const scope = current.scopes.find((item) => item.type === 'chapter' && item.language === 'en');
    const submission = {
      schema: 'CourseV3ReviewSubmissionV1',
      contentVersion: current.contentVersion,
      reviewers: [reviewer('rvw_linguist_en_01', ['linguist'], ['en'])],
      linguistAttestations: [linguistAttestation(scope, 0, 'rvw_linguist_en_01')],
      publisherAttestations: [],
    };
    const directory = mkdtempSync(join(tmpdir(), 'hablaya-course-review-'));
    const input = join(directory, 'submission.json');
    writeFileSync(input, JSON.stringify(submission), 'utf8');
    const ledgerPath = resolve('lib/course-v3-review-ledger.js');
    const before = readFileSync(ledgerPath, 'utf8');

    try {
      const result = spawnSync(process.execPath, [
        'scripts/import-course-v3-reviews.mjs',
        `--input=${input}`,
      ], {
        cwd: resolve('.'),
        encoding: 'utf8',
        // The importer materializes the full 504-lesson catalog; under a
        // parallel vitest run a 30s budget starved the child process.
        timeout: 60_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        mode: 'dry-run',
        valid: true,
        releaseReady: false,
        approvedScopes: 1,
        applied: false,
      });
      expect(readFileSync(ledgerPath, 'utf8')).toBe(before);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('writes private, gitignored reviewer packets only when an output directory is explicit', () => {
    const directory = mkdtempSync(join(tmpdir(), 'hablaya-course-review-export-'));
    try {
      const result = spawnSync(process.execPath, [
        'scripts/export-course-v3-review-packets.mjs',
        `--output-dir=${directory}`,
      ], {
        cwd: resolve('.'),
        encoding: 'utf8',
        timeout: 60_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        scopeCount: 184,
        audioReleaseReady: false,
      });
      expect(readFileSync(join(directory, '.gitignore'), 'utf8')).toBe('*\n!.gitignore\n');
      const packet = JSON.parse(readFileSync(
        join(directory, 'review-a0-a2.private.json'),
        'utf8',
      ));
      expect(packet).toMatchObject({
        classification: 'private_editorial_review',
        doNotPublish: true,
      });
      expect(packet.scopes).toHaveLength(78);
      expect(packet.scopes.every((scope) => scope.reviewMaterial)).toBe(true);
      expect(packet.scopes.every((scope) => scope.attestationTemplate.decision === null)).toBe(true);
      expect(JSON.stringify(packet.scopes.find((scope) => scope.type === 'chapter').reviewMaterial))
        .toContain('"assessment"');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
