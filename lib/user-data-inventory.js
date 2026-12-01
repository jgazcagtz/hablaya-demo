// Canonical inventory of learner-owned data. Export, deletion, admin tooling,
// and contract tests consume this module so new collections cannot be covered
// by one privacy surface but missed by another.

export const USER_ROOT_COLLECTIONS = Object.freeze([
  'conversations',
  'plan',
  'progress',
  'lessonProgress',
  'vocab',
  'wordsLearned',
  'placementSessions',
  'placements',
  'badges',
  'devices',
  'voice2Sessions',
  'dailyXp',
  'events',
  'qualifiedPractice',
  'retention',
  'newsletter',
  'newsletterEvents',
  'private',
  'gameProfile',
  'externalRefs',
  'languageTracks',
]);

export const LANGUAGE_TRACK_COLLECTIONS = Object.freeze([
  'conversations',
  'plan',
  'progress',
  'lessonProgress',
  'curriculumProgress',
  'correctness',
  'vocab',
  'wordsLearned',
  'placementSessions',
  'placements',
  'badges',
  'dailyXp',
  'events',
  'games',
  'gameRuns',
  'masteryAttempts',
  'activityAttempts',
  'learningItemOutcomes',
]);

export const CONVERSATION_COLLECTIONS = Object.freeze(['messages', 'savedPhrases']);

export const EXTERNAL_DATA_KINDS = Object.freeze([
  'game_ranking',
  'league_member',
  'league_cohort',
  'pending_persist',
  'pending_qualified_practice',
  'support_claim',
  'support_event',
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
  'data_export_job',
]);

export function userRootPath(uid) {
  return `users/${uid}`;
}

export function inventoryContract() {
  return {
    version: 5,
    rootCollections: [...USER_ROOT_COLLECTIONS],
    trackCollections: [...LANGUAGE_TRACK_COLLECTIONS],
    conversationCollections: [...CONVERSATION_COLLECTIONS],
    externalKinds: [...EXTERNAL_DATA_KINDS],
  };
}
