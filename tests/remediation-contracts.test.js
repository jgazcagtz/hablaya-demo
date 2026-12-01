import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { ACCESS_POLICY } from '../lib/access-policy.js';
import { inventoryContract } from '../lib/user-data-inventory.js';
import { __externalRefsBackfillTest } from '../api/admin/external-refs-backfill.js';
import { __dataExportWorkerTest } from '../api/data-export-worker.js';

const read = (file) => fs.readFileSync(file, 'utf8');

describe('end-to-end remediation contracts', () => {
  it('keeps the access policy centralized and subscription-free', () => {
    expect(ACCESS_POLICY).toMatchObject({
      freeTargetLanguageCount: 1,
      allFeaturesIncludedInFreeLanguage: false,
      allAiPracticeFeaturesIncludedInFreeLanguage: true,
      supporterUnlocksAllLanguages: false,
      supporterUnlocksAllAiPracticeLanguages: true,
      structuredCoursesIncludedInAllLanguages: false,
      supporterPaymentType: 'one_time',
      subscriptions: false,
      trials: false,
    });
    expect(read('api/config.js')).toContain('publicAccessPolicy');
    expect(read('lib/entitlements.js')).toContain('ACCESS_POLICY');
  });

  it('covers attempts, games, correctness, conversations, and external references in the privacy inventory', () => {
    const inventory = inventoryContract();
    expect(inventory.rootCollections).toEqual(expect.arrayContaining([
      'private', 'externalRefs', 'languageTracks', 'retention', 'newsletter', 'newsletterEvents',
    ]));
    expect(inventory.trackCollections).toEqual(expect.arrayContaining([
      'events', 'correctness', 'curriculumProgress', 'games', 'gameRuns', 'masteryAttempts', 'activityAttempts',
      'learningItemOutcomes',
    ]));
    expect(inventory.conversationCollections).toEqual(expect.arrayContaining(['messages', 'savedPhrases']));
    expect(inventory.externalKinds).toEqual(expect.arrayContaining([
      'support_contribution',
      'retention_queue',
      'retention_delivery',
      'retention_unsubscribe_token',
      'retention_provider_delivery',
      'learning_reminder_schedule',
      'learning_reminder_delivery',
      'learning_reminder_unsubscribe_token',
      'learning_reminder_provider_delivery',
      'newsletter_confirmation_token',
      'newsletter_confirmation_delivery',
      'newsletter_provider_delivery',
      'newsletter_recipient_owner',
      'newsletter_resend_contact',
      'newsletter_contact_reservation',
      'newsletter_projection_queue',
      'account_email_verification_token',
      'email_suppression_tombstone',
    ]));
  });

  it('discloses Smart Learning Reminder consent, signals, controls, and Resend processing in both policy languages', () => {
    const policy = read('privacy.html');
    for (const phrase of [
      'Recordatorios Inteligentes de Aprendizaje',
      'Smart Learning Reminders',
      'una vez cada 24 horas',
      'once every 24 hours',
      'pausarlos, reanudarlos o detenerlos',
      'pause, resume, or stop them',
      'No incluimos audio, transcripciones ni el contenido de conversaciones',
      'Audio, transcripts, and conversation content are not included',
      'Resend act&uacute;a como proveedor',
      'Resend acts as our email processing and delivery provider',
    ]) expect(policy).toContain(phrase);
  });

  it('keeps client progress compatibility writes inert and grades activities server-side', () => {
    const progress = read('api/progress.js');
    expect(progress).toContain("event !== 'can_do_reflection'");
    expect(progress).toContain("reason: 'server_owned_event'");
    expect(read('api/drills.js')).toContain("action === 'answer'");
    expect(read('api/story.js')).toContain('publicStory');
    expect(read('api/games.js')).toContain('recomputeRun');
  });

  it('deletes provider data before Firestore and Auth and exports asynchronously', () => {
    const deletion = read('api/delete-account.js');
    expect(deletion.indexOf('deletePrivateVoice')).toBeLessThan(deletion.indexOf('recursiveDelete'));
    expect(deletion.indexOf('recursiveDelete')).toBeLessThan(deletion.indexOf('deleteUser'));
    expect(deletion).toContain("external.kind === 'data_export_job'");
    expect(deletion).toContain("external.kind === 'newsletter_resend_contact'");
    expect(deletion).toContain("external.kind === 'newsletter_contact_reservation'");
    expect(deletion).toContain("external.kind === 'newsletter_recipient_owner'");
    expect(deletion).toContain("String(contact.data()?.uid || '') !== uid");
    expect(deletion).toContain("String(owner.data()?.uid || '') === uid");
    expect(deletion).toContain('deleteNewsletterResendContact');
    expect(deletion).toContain("external.kind === 'email_suppression_tombstone'");
    expect(deletion).toContain('file(objectPath).delete({ ignoreNotFound: true })');
    const exportApi = read('api/data-export.js');
    expect(exportApi).toContain("status: 'queued'");
    expect(exportApi).toContain("data.status === 'failed' || data.status === 'expired'");
    expect(read('api/data-export-worker.js')).toContain('createGzip');
    expect(read('api/data-export-worker.js')).toContain('getSignedUrl');
    expect(read('api/data-export-worker.js')).toContain("`${projectId}.appspot.com`");
  });

  it('redacts server-authored activity answer keys from learner data exports', () => {
    const exported = __dataExportWorkerTest.redactActivityAttemptForExport({
      type: 'scenario_mission',
      items: [{
        id: 'choose-reply',
        promptKey: 'missions.step.choose',
        answer: 'private answer',
        acceptedAnswers: ['private answer'],
        audioText: 'private listening target',
        targetText: 'private speaking target',
        orderItems: ['private', 'answer'],
      }],
      responseHistory: [{ responseDigest: 'learner-owned-digest', correct: true }],
    });
    expect(exported.items).toEqual([
      expect.objectContaining({ id: 'choose-reply', promptKey: 'missions.step.choose' }),
    ]);
    expect(exported.items[0]).not.toHaveProperty('orderItems');
    expect(exported.responseHistory).toEqual([{ responseDigest: 'learner-owned-digest', correct: true }]);
    expect(exported.serverAuthoredAnswerKeysRedacted).toBe(true);
    expect(JSON.stringify(exported)).not.toContain('private answer');
    expect(JSON.stringify(exported)).not.toContain('private listening target');
  });

  it('keeps retention roots tombstone-gated and indexes external references transactionally', () => {
    const retention = read('lib/retention-email.js');
    const externalRefs = read('lib/external-refs.js');
    const deletion = read('api/delete-account.js');
    expect(retention).toContain('privacyDeletionJobDoc(uid)');
    expect(retention).toContain('recordExternalRefInTransaction(tx, uid');
    expect(retention).not.toMatch(/\brecordExternalRef\s*\(/);
    expect(externalRefs).toContain('export function recordExternalRefInTransaction');
    expect(externalRefs).toContain('export function privacyDeletionJobId');
    expect(deletion).toContain('return privacyDeletionJobId(uid)');
    expect(deletion).toContain('return privacyDeletionJobDoc(uid)');
  });

  it('keeps the external-reference migration behind a dedicated bearer secret', () => {
    const previous = process.env.EXTERNAL_REFS_MIGRATION_SECRET;
    process.env.EXTERNAL_REFS_MIGRATION_SECRET = 'migration-test-secret';
    try {
      expect(__externalRefsBackfillTest.authorized({ headers: { authorization: 'Bearer migration-test-secret' } })).toBe(true);
      expect(__externalRefsBackfillTest.authorized({ headers: { authorization: 'Bearer wrong-secret' } })).toBe(false);
    } finally {
      if (previous == null) delete process.env.EXTERNAL_REFS_MIGRATION_SECRET;
      else process.env.EXTERNAL_REFS_MIGRATION_SECRET = previous;
    }
  });

  it('pins current embedded Checkout with idempotency and dedicated limits', () => {
    const stripe = read('api/stripe/checkout-session.js');
    expect(read('lib/stripe-client.js')).toContain("STRIPE_API_VERSION = '2026-08-26.dahlia'");
    expect(stripe).toContain("ui_mode: 'embedded_page'");
    expect(stripe).toContain("redirect_on_completion: 'always'");
    expect(stripe).toContain('idempotencyKey: `donation:${user.uid}:${requestId}`');
    expect(stripe).toContain("bucket: 'stripe_checkout'");
    expect(stripe).toContain("bucket: 'stripe_checkout_daily'");
  });
});
