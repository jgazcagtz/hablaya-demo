import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  courseAudioReleaseReadiness,
  courseAudioSourceSha256,
} from '../lib/course-audio.js';
import {
  buildCourseCatalogV3,
  buildLocaleOverlaysV3,
  publicCoursePackV3,
} from '../lib/course-v3.js';
import {
  auditCourseV3ReleaseAudioEvidence,
  materializeCourseV3PublishedRelease,
  projectCourseV3ReviewedAudioAlignments,
} from '../lib/course-v3-release-materializer.js';
import {
  COURSE_AUDIO_HUMAN_CHECKS,
  COURSE_AUDIO_HUMAN_REVIEW_SCHEMA,
  COURSE_AUDIO_TECHNICAL_CHECKS,
  COURSE_AUDIO_TECHNICAL_QA_SCHEMA,
  courseAudioReviewEvidenceSha256,
  courseAudioTechnicalQaEvidenceSha256,
  signCourseAudioHumanReview,
} from '../lib/course-audio-review.js';
import {
  COURSE_V3_LINGUIST_ATTESTATION_SCHEMA,
  COURSE_V3_PUBLISHER_ATTESTATION_SCHEMA,
  COURSE_V3_REVIEW_LEDGER_SCHEMA,
  buildCourseV3ReviewSnapshot,
} from '../lib/course-v3-review.js';

const NOW = '2026-08-01T00:00:00.000Z';
const TECHNICAL_AT = '2026-07-29T09:00:00.000Z';
const AUDIO_REVIEWED_AT = '2026-07-30T09:00:00.000Z';
const LINGUIST_REVIEWED_AT = '2026-07-30T10:00:00.000Z';
const PUBLISHED_AT = '2026-07-31T10:00:00.000Z';
const TARGET_LANGUAGES = ['en', 'es'];
const OVERLAY_PAIRS = [
  { targetLanguage: 'en', nativeLanguage: 'es' },
  { targetLanguage: 'es', nativeLanguage: 'en' },
];
const VOICE_READINESS = {
  ok: true,
  languages: {
    en: { configured: true, distinct: true },
    es: { configured: true, distinct: true },
  },
  issues: [],
};
const REVIEW_SIGNING_KEY = {
  keyId: 'course-audio-review-fixture-key',
  secret: 'fixture-only-review-secret-at-least-32-characters',
};

function digest(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function checks(keys) {
  return Object.fromEntries(keys.map((key) => [key, true]));
}

function reviewedEntry(asset, language = 'en') {
  const assetLanguage = String(asset.language || language);
  const assetLevel = String(asset.level || 'A0');
  const audioSha256 = digest(`audio:${asset.id}`);
  const alignmentSha256 = digest(`alignment:${asset.id}`);
  const sourceSha256 = courseAudioSourceSha256(asset);
  const durationMs = Number(asset.durationTargetSeconds) * 1000;
  const bytes = 128_000;
  const reviewerId = `rvw_audio_${language}_001`;
  const url = `/course-v3/audio/${asset.id}.${audioSha256}.mp3`;
  const alignmentUrl = `/course-v3/audio/${asset.id}.${audioSha256}.${alignmentSha256}.alignment.json`;
  const technicalQa = {
    schema: COURSE_AUDIO_TECHNICAL_QA_SCHEMA,
    status: 'passed',
    assetId: asset.id,
    sourceSha256,
    audioSha256,
    alignmentSha256,
    audioUrl: url,
    alignmentUrl,
    outputFormat: 'mp3_44100_128',
    codec: 'mp3',
    sampleRateHz: 44_100,
    channels: 1,
    bitRateBps: 128_000,
    bytes,
    declaredDurationMs: durationMs,
    probedDurationMs: durationMs,
    peakDbfs: -1,
    rmsDbfs: -18,
    clippedSampleRatio: 0,
    leadingSilenceMs: 100,
    trailingSilenceMs: 100,
    analyzedSamples: Math.floor(44_100 * (durationMs / 1000)),
    checkedAt: TECHNICAL_AT,
    checks: checks(COURSE_AUDIO_TECHNICAL_CHECKS),
  };
  technicalQa.evidenceSha256 = courseAudioTechnicalQaEvidenceSha256(technicalQa);
  const humanReview = {
    schema: COURSE_AUDIO_HUMAN_REVIEW_SCHEMA,
    packetId: digest(`packet:${asset.id}`),
    assetId: asset.id,
    sourceSha256,
    audioSha256,
    alignmentSha256,
    reviewerId,
    reviewRole: 'native_audio_reviewer',
    languageCompetence: {
      language: assetLanguage,
      proficiency: 'native',
      attested: true,
    },
    reviewedAt: AUDIO_REVIEWED_AT,
    status: 'approved',
    unresolvedIssues: [],
    checks: checks(COURSE_AUDIO_HUMAN_CHECKS),
  };
  const signedHumanReview = signCourseAudioHumanReview(humanReview, REVIEW_SIGNING_KEY);
  const entry = {
    assetId: asset.id,
    status: 'audio_reviewed',
    language: assetLanguage,
    level: assetLevel,
    sourceHash: asset.transcriptAlignment.transcriptHash,
    sourceSha256,
    assetVersion: `sha256-${audioSha256}`,
    localFile: `assets/${asset.id}.${audioSha256}.mp3`,
    alignmentFile: `assets/${asset.id}.${audioSha256}.${alignmentSha256}.alignment.json`,
    url,
    alignmentUrl,
    sha256: audioSha256,
    alignmentSha256,
    durationMs,
    bytes,
    outputFormat: 'mp3_44100_128',
    reviewedBy: reviewerId,
    reviewedAt: AUDIO_REVIEWED_AT,
    reviewRole: 'native_audio_reviewer',
    technicalQa,
    humanReview: signedHumanReview,
  };
  entry.reviewEvidenceSha256 = courseAudioReviewEvidenceSha256({
    assetId: entry.assetId,
    sourceHash: entry.sourceHash,
    sourceSha256: entry.sourceSha256,
    language: entry.language,
    level: entry.level,
    audioSha256: entry.sha256,
    alignmentSha256: entry.alignmentSha256,
    durationMs: entry.durationMs,
    outputFormat: entry.outputFormat,
    bytes: entry.bytes,
    technicalQa: entry.technicalQa,
    humanReview: entry.humanReview,
  });
  return entry;
}

function smallAudioFixture() {
  const asset = {
    id: 'en-a0-fixture-listening-01',
    language: 'en',
    level: 'A0',
    contentVersion: '3.2.0',
    transcript: 'Mara: Hello. Luis: Good morning.',
    transcriptAlignment: {
      schema: 'TranscriptPreparationV3',
      status: 'script_parsed',
      transcriptHash: 'fnv1a-fixture1',
      audioTextHash: 'fnv1a-fixture2',
      chunkCount: 1,
    },
    speakers: [
      { id: 'speaker-a', name: 'Mara' },
      { id: 'speaker-b', name: 'Luis' },
    ],
    turns: [
      { id: 'turn-1', speakerId: 'speaker-a', text: 'Hello.' },
      { id: 'turn-2', speakerId: 'speaker-b', text: 'Good morning.' },
    ],
    voicePolicy: {
      voiceProfileKeys: ['course_en_a', 'course_en_b'],
    },
    audioProduction: {
      speakerProfiles: {
        'speaker-a': 'course_en_a',
        'speaker-b': 'course_en_b',
      },
    },
    durationTargetSeconds: 30,
    durationBoundsSeconds: { minSeconds: 20, maxSeconds: 40 },
  };
  const catalog = [{
    contentVersion: '3.2.0',
    chapters: [{ listenings: [asset] }],
  }];
  const entry = reviewedEntry(asset);
  const audioManifest = {
    schema: 'CourseAudioManifestV1',
    version: 1,
    contentVersion: '3.2.0',
    status: 'promoted',
    expectedAssets: 1,
    generatedAssets: 1,
    reviewedAssets: 1,
    assets: { [asset.id]: entry },
  };
  return { asset, catalog, entry, audioManifest };
}

function fullMaterial() {
  const catalog = buildCourseCatalogV3().filter((pack) => TARGET_LANGUAGES.includes(pack.language));
  const overlays = buildLocaleOverlaysV3().filter((overlay) => OVERLAY_PAIRS.some((pair) => (
    pair.targetLanguage === overlay.targetLanguage
    && pair.nativeLanguage === overlay.nativeLanguage
  )));
  return { catalog, overlays };
}

function fullReviewedManifest(catalog, { maxListeningsPerChapter } = {}) {
  const entries = {};
  for (const pack of catalog) {
    for (const chapter of pack.chapters) {
      const listenings = Number.isFinite(maxListeningsPerChapter)
        ? chapter.listenings.slice(0, maxListeningsPerChapter)
        : chapter.listenings;
      for (const asset of listenings) {
        entries[asset.id] = reviewedEntry(asset, pack.language);
      }
    }
  }
  const reviewedCount = Object.keys(entries).length;
  return {
    schema: 'CourseAudioManifestV1',
    version: 1,
    contentVersion: catalog[0]?.contentVersion,
    status: 'promoted',
    expectedAssets: reviewedCount,
    generatedAssets: reviewedCount,
    reviewedAssets: reviewedCount,
    assets: entries,
  };
}

function fullReviewLedger({ catalog, overlays, audioManifest }) {
  const basicAudio = courseAudioReleaseReadiness({
    catalog,
    audioManifest,
    voiceReadiness: VOICE_READINESS,
  });
  const evidence = auditCourseV3ReleaseAudioEvidence({
    catalog,
    audioManifest,
    now: NOW,
  });
  const snapshot = buildCourseV3ReviewSnapshot({
    catalog,
    overlays,
    audioManifest,
    audioReadiness: { ...basicAudio, ok: basicAudio.ok && evidence.ok },
    targetLanguages: TARGET_LANGUAGES,
    overlayPairs: OVERLAY_PAIRS,
  });
  const reviewers = [
    { id: 'rvw_linguist_en_01', roles: ['linguist'], languages: ['en'], active: true },
    { id: 'rvw_linguist_es_01', roles: ['linguist'], languages: ['es'], active: true },
    { id: 'rvw_publisher_enes_01', roles: ['publisher'], languages: ['en', 'es'], active: true },
  ];
  const linguistAttestations = snapshot.scopes.map((scope, index) => ({
    schema: COURSE_V3_LINGUIST_ATTESTATION_SCHEMA,
    id: `att_release_scope_${String(index + 1).padStart(4, '0')}`,
    scopeId: scope.id,
    reviewerId: scope.language === 'es' ? 'rvw_linguist_es_01' : 'rvw_linguist_en_01',
    reviewedAt: LINGUIST_REVIEWED_AT,
    decision: 'approved',
    contentSha256: scope.contentSha256,
    unresolvedIssues: [],
    checklist: checks(scope.requiredChecks),
  }));
  const publisherAttestation = {
    schema: COURSE_V3_PUBLISHER_ATTESTATION_SCHEMA,
    id: 'att_release_publisher_final_01',
    reviewerId: 'rvw_publisher_enes_01',
    publishedAt: PUBLISHED_AT,
    decision: 'approved',
    contentBundleSha256: snapshot.contentBundleSha256,
    audioBundleSha256: snapshot.audio.bundleSha256,
    scopeIds: snapshot.scopes.map((scope) => scope.id),
    linguistAttestationIds: linguistAttestations.map((entry) => entry.id),
    unresolvedIssues: [],
    checklist: checks([
      'editorial_complete',
      'audio_complete',
      'rights_confirmed',
      'release_copy_reviewed',
    ]),
  };
  return {
    schema: COURSE_V3_REVIEW_LEDGER_SCHEMA,
    version: 1,
    contentVersion: snapshot.contentVersion,
    reviewers,
    linguistAttestations,
    publisherAttestations: [publisherAttestation],
  };
}

describe('Course V3 central release materializer', () => {
  it('accepts only exact immutable, source-bound technical and human audio evidence', () => {
    const { catalog, audioManifest } = smallAudioFixture();
    const result = auditCourseV3ReleaseAudioEvidence({
      catalog,
      audioManifest,
      now: NOW,
      expectedAssetCount: 1,
    });
    expect(result).toMatchObject({
      ok: true,
      expectedAssets: 1,
      catalogAssets: 1,
      manifestAssets: 1,
      reviewedAssets: 1,
      issues: [],
    });
    expect(courseAudioSourceSha256(catalog[0].chapters[0].listenings[0]))
      .not.toBe(digest(catalog[0].chapters[0].listenings[0].transcript));
  });

  it.each([
    ['stale source', (fixture) => { fixture.entry.sourceSha256 = 'a'.repeat(64); }, 'release_source_sha256_mismatch'],
    ['invalid audio hash', (fixture) => { fixture.entry.sha256 = 'bad'; }, 'release_audio_sha256_invalid'],
    ['invalid alignment hash', (fixture) => { fixture.entry.alignmentSha256 = 'bad'; }, 'release_alignment_sha256_invalid'],
    ['mutable URL', (fixture) => { fixture.entry.url = '/course-v3/audio/latest.mp3'; }, 'release_audio_url_not_immutable'],
    ['duration outside bounds', (fixture) => { fixture.entry.durationMs = 1000; }, 'duration_out_of_bounds'],
    ['invalid output format', (fixture) => { fixture.entry.outputFormat = 'mp3_22050_32'; }, 'release_output_format_mismatch'],
    ['invalid byte count', (fixture) => { fixture.entry.bytes = 0; }, 'release_bytes_invalid'],
    ['unbound probe duration', (fixture) => { fixture.entry.technicalQa.probedDurationMs = 1; }, 'technical_qa_probed_duration_mismatch'],
    ['non-opaque reviewer', (fixture) => { fixture.entry.reviewedBy = 'person@example.test'; }, 'release_reviewer_invalid'],
    ['future review', (fixture) => { fixture.entry.reviewedAt = '2027-01-01T00:00:00.000Z'; }, 'reviewed_at_timestamp_in_future'],
    ['failed technical QA', (fixture) => { fixture.entry.technicalQa.checks.decode_verified = false; }, 'technical_qa_missing_check:decode_verified'],
    ['failed human naturalness', (fixture) => { fixture.entry.humanReview.checks.natural_prosody = false; }, 'human_review_approval_checks_failed'],
    ['unresolved human issue', (fixture) => { fixture.entry.humanReview.unresolvedIssues = ['issue_audio_01']; }, 'human_review_approval_has_unresolved_issues'],
    ['forged review digest', (fixture) => { fixture.entry.reviewEvidenceSha256 = 'f'.repeat(64); }, 'release_review_evidence_hash_mismatch'],
  ])('rejects %s', (_name, mutate, issue) => {
    const fixture = smallAudioFixture();
    mutate(fixture);
    const result = auditCourseV3ReleaseAudioEvidence({
      catalog: fixture.catalog,
      audioManifest: fixture.audioManifest,
      now: NOW,
      expectedAssetCount: 1,
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((value) => value.endsWith(`:${issue}`))).toBe(true);
  });

  it('rejects missing and unexpected manifest coverage', () => {
    const missing = smallAudioFixture();
    delete missing.audioManifest.assets[missing.asset.id];
    const missingAudit = auditCourseV3ReleaseAudioEvidence({
      catalog: missing.catalog,
      audioManifest: missing.audioManifest,
      now: NOW,
      expectedAssetCount: 1,
    });
    expect(missingAudit.ok).toBe(false);
    expect(missingAudit.issues).toContain(`audio:${missing.asset.id}:missing_manifest_entry`);

    const unexpected = smallAudioFixture();
    unexpected.audioManifest.assets['unexpected-audio-id'] = structuredClone(unexpected.entry);
    const unexpectedAudit = auditCourseV3ReleaseAudioEvidence({
      catalog: unexpected.catalog,
      audioManifest: unexpected.audioManifest,
      now: NOW,
      expectedAssetCount: 1,
    });
    expect(unexpectedAudit.ok).toBe(false);
    expect(unexpectedAudit.issues).toContain('audio:unexpected-audio-id:unexpected_manifest_entry');
  });

  it('rejects a 240-entry inventory that does not cover both course languages', () => {
    const material = fullMaterial();
    const audioManifest = fullReviewedManifest(material.catalog);
    const mismatchedCatalog = structuredClone(material.catalog);
    for (const pack of mismatchedCatalog.filter((item) => item.language === 'es')) {
      pack.language = 'en';
    }
    const result = auditCourseV3ReleaseAudioEvidence({
      catalog: mismatchedCatalog,
      audioManifest,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    expect(result.issues).toContain('audio:full_en_es_language_coverage_required');
  });

  it('materializes only fully reviewed clones and passes the legacy strict audit', () => {
    const material = fullMaterial();
    // The audited release inventory is the full chapter listening set: four
    // per foundation chapter and two per upper chapter (240 across en+es).
    const audioManifest = fullReviewedManifest(material.catalog);
    const reviewLedger = fullReviewLedger({ ...material, audioManifest });
    const firstSource = material.catalog[0].chapters[0].listenings[0];
    const sourceReviewStatus = material.catalog[0].review.status;
    const sourceAlignmentStatus = firstSource.transcriptAlignment.status;
    const sourceManifest = JSON.stringify(audioManifest);
    const sourceLedger = JSON.stringify(reviewLedger);
    const sourceOverlays = JSON.stringify(material.overlays);

    const result = materializeCourseV3PublishedRelease({
      ...material,
      audioManifest,
      reviewLedger,
      voiceReadiness: VOICE_READINESS,
      targetLanguages: TARGET_LANGUAGES,
      overlayPairs: OVERLAY_PAIRS,
      releaseTier: 'published',
      now: NOW,
    });

    expect(result).toMatchObject({
      releaseReady: true,
      stage: 'ready',
      issues: [],
      audioReadiness: { ok: true, expectedAssets: 240, reviewedAssets: 240 },
      audioEvidence: { ok: true, expectedAssets: 240, manifestAssets: 240 },
      reviewAudit: { releaseReady: true, approvedScopes: 184 },
      reviewEvidence: { projectedScopes: 184 },
      strictAudit: { ok: true, issueCount: 0 },
    });
    expect(result.catalog).toHaveLength(14);
    expect(result.overlays).toHaveLength(2);
    expect(result.catalog[0].review.status).toBe('published');
    expect(result.catalog[0].chapters[0].review.culturalClaimsReviewedBy).toMatch(/^rvw_/);
    const releasedListening = result.catalog[0].chapters[0].listenings[0];
    expect(releasedListening.audio).toMatchObject({
      assetId: releasedListening.id,
      language: releasedListening.language,
      level: 'A0',
      outputFormat: 'mp3_44100_128',
      bytes: 128_000,
      alignment: {
        url: expect.stringMatching(/\.json$/),
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    });
    expect(releasedListening.audio).not.toHaveProperty('reviewedBy');
    expect(releasedListening.audio).not.toHaveProperty('technicalQa');
    expect(releasedListening.transcriptAlignment)
      .toMatchObject({
        schema: 'TranscriptAudioAlignmentV3',
        status: 'verified',
        audioSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        alignmentSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        reviewEvidenceSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
    const publicJson = JSON.stringify(publicCoursePackV3(result.catalog[0]));
    expect(publicJson).not.toMatch(
      /checkedBy|reviewedBy|reviewRole|humanReview|technicalQa|reviewEvidenceSha256/,
    );
    expect(material.catalog[0].review.status).toBe(sourceReviewStatus);
    expect(firstSource.transcriptAlignment.status).toBe(sourceAlignmentStatus);
    expect(JSON.stringify(audioManifest)).toBe(sourceManifest);
    expect(JSON.stringify(reviewLedger)).toBe(sourceLedger);
    expect(JSON.stringify(material.overlays)).toBe(sourceOverlays);
  });

  it('keeps the release fail-closed when evidence covers only part of the audited inventory', () => {
    const material = fullMaterial();
    // A stale catalog snapshot reviewing only the first two listenings per
    // chapter yields 168 assets, short of the audited 240-asset chapter
    // listening inventory (four per foundation chapter, two per upper).
    const staleCatalog = material.catalog.map((pack) => ({
      ...structuredClone(pack),
      chapters: pack.chapters.map((chapter) => ({
        ...chapter,
        listenings: chapter.listenings.slice(0, 2),
      })),
    }));
    const audioManifest = fullReviewedManifest(staleCatalog, {
      maxListeningsPerChapter: 2,
    });
    expect(Object.keys(audioManifest.assets)).toHaveLength(168);
    const reviewLedger = fullReviewLedger({
      catalog: staleCatalog,
      overlays: material.overlays,
      audioManifest,
    });

    const evidenceAudit = auditCourseV3ReleaseAudioEvidence({
      catalog: staleCatalog,
      audioManifest,
      now: NOW,
    });
    expect(evidenceAudit).toMatchObject({
      ok: false,
      expectedAssets: 240,
      catalogAssets: 168,
      manifestAssets: 168,
      reviewedAssets: 168,
    });
    expect(evidenceAudit.issues).toContain('audio:expected_240_unique_assets');

    const result = materializeCourseV3PublishedRelease({
      catalog: staleCatalog,
      overlays: material.overlays,
      audioManifest,
      reviewLedger,
      voiceReadiness: VOICE_READINESS,
      targetLanguages: TARGET_LANGUAGES,
      overlayPairs: OVERLAY_PAIRS,
      releaseTier: 'published',
      now: NOW,
    });
    expect(result.releaseReady).toBe(false);
    expect(result.stage).toBe('audio_evidence');
    expect(result.catalog).toEqual([]);
    expect(result.overlays).toEqual([]);
    expect(result.issues).toContain('release:audio_evidence_not_ready');
    expect(result.audioEvidence.issues).toContain('audio:expected_240_unique_assets');
    expect(JSON.stringify(result)).not.toContain('.mp3');
  });

  it('projects reviewed alignments for the audited release inventory without leaking review evidence', () => {
    const material = fullMaterial();
    const audioManifest = fullReviewedManifest(material.catalog);
    const audioEvidence = auditCourseV3ReleaseAudioEvidence({
      catalog: material.catalog,
      audioManifest,
      now: NOW,
    });
    expect(audioEvidence).toMatchObject({
      ok: true,
      expectedAssets: 240,
      catalogAssets: 240,
      manifestAssets: 240,
      reviewedAssets: 240,
    });

    const projected = projectCourseV3ReviewedAudioAlignments({
      catalog: material.catalog,
      audioManifest,
      audioEvidence,
    });
    expect(projected[0].review.status).toBe(material.catalog[0].review.status);
    const releasedListening = projected[0].chapters[0].listenings[0];
    expect(releasedListening.audio).toMatchObject({
      assetId: releasedListening.id,
      language: releasedListening.language,
      level: 'A0',
      outputFormat: 'mp3_44100_128',
      bytes: 128_000,
      alignment: {
        url: expect.stringMatching(/\.json$/),
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    });
    expect(releasedListening.audio).not.toHaveProperty('reviewedBy');
    expect(releasedListening.audio).not.toHaveProperty('technicalQa');
    expect(releasedListening.transcriptAlignment)
      .toMatchObject({
        schema: 'TranscriptAudioAlignmentV3',
        status: 'verified',
        audioSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        alignmentSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        reviewEvidenceSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
    const publicJson = JSON.stringify(publicCoursePackV3(projected[0]));
    expect(publicJson).not.toMatch(
      /checkedBy|reviewedBy|reviewRole|humanReview|technicalQa|reviewEvidenceSha256/,
    );
    expect(material.catalog[0].chapters[0].listenings[0].transcriptAlignment.status)
      .toBe('script_parsed');
  });

  it('returns an audit-only failure for partial or stale human evidence', () => {
    const material = fullMaterial();
    const audioManifest = fullReviewedManifest(material.catalog);
    const reviewLedger = fullReviewLedger({ ...material, audioManifest });
    reviewLedger.linguistAttestations.pop();
    const result = materializeCourseV3PublishedRelease({
      ...material,
      audioManifest,
      reviewLedger,
      voiceReadiness: VOICE_READINESS,
      targetLanguages: TARGET_LANGUAGES,
      overlayPairs: OVERLAY_PAIRS,
      now: NOW,
    });

    expect(result.releaseReady).toBe(false);
    expect(result.stage).toBe('human_review');
    expect(result.catalog).toEqual([]);
    expect(result.overlays).toEqual([]);
    expect(result.reviewAudit.releaseReady).toBe(false);
    expect(JSON.stringify(result)).not.toContain(audioManifest.assets[
      Object.keys(audioManifest.assets)[0]
    ].url);
  });

  it('fails closed for incomplete audio and non-published configuration', () => {
    const material = fullMaterial();
    const audioManifest = fullReviewedManifest(material.catalog);
    const reviewLedger = fullReviewLedger({ ...material, audioManifest });
    const firstId = Object.keys(audioManifest.assets)[0];
    delete audioManifest.assets[firstId];
    const audioFailure = materializeCourseV3PublishedRelease({
      ...material,
      audioManifest,
      reviewLedger,
      voiceReadiness: VOICE_READINESS,
      targetLanguages: TARGET_LANGUAGES,
      overlayPairs: OVERLAY_PAIRS,
      now: NOW,
    });
    expect(audioFailure.releaseReady).toBe(false);
    expect(audioFailure.stage).toBe('audio_evidence');
    expect(audioFailure.catalog).toEqual([]);
    expect(audioFailure.audioEvidence.issues).toContain(`audio:${firstId}:missing_manifest_entry`);

    const tierFailure = materializeCourseV3PublishedRelease({
      ...material,
      audioManifest,
      reviewLedger,
      voiceReadiness: VOICE_READINESS,
      targetLanguages: TARGET_LANGUAGES,
      overlayPairs: OVERLAY_PAIRS,
      releaseTier: 'ai_beta',
      now: NOW,
    });
    expect(tierFailure).toMatchObject({
      releaseReady: false,
      stage: 'configuration',
      catalog: [],
      overlays: [],
    });
    expect(tierFailure.issues).toContain('release:published_tier_required');

    const clockFailure = materializeCourseV3PublishedRelease({
      ...material,
      audioManifest: fullReviewedManifest(material.catalog),
      reviewLedger,
      voiceReadiness: VOICE_READINESS,
      targetLanguages: TARGET_LANGUAGES,
      overlayPairs: OVERLAY_PAIRS,
      now: 'not-an-iso-instant',
    });
    expect(clockFailure.stage).toBe('configuration');
    expect(clockFailure.issues).toContain('release:invalid_audit_timestamp');
  });
});
