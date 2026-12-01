import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const firebase = JSON.parse(readFileSync(new URL('../firebase.json', import.meta.url), 'utf8'));
const indexes = JSON.parse(readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8'));

function signature(index) {
  return [
    index.collectionGroup,
    ...index.fields.map((field) => `${field.fieldPath}:${field.order}`),
  ].join('|');
}

describe('Firestore composite index deployment contract', () => {
  it('wires the index manifest into Firebase deployment config', () => {
    expect(firebase.firestore).toMatchObject({
      rules: 'firestore.rules',
      indexes: 'firestore.indexes.json',
    });
  });

  it('declares the vocabulary, league, retention, ranking, and supporter query indexes used in production', () => {
    const signatures = indexes.indexes.map(signature);
    expect(signatures).toEqual(expect.arrayContaining([
      'vocab|archived:ASCENDING|nextDueAt:ASCENDING',
      'vocab|archived:ASCENDING|firstSeenAt:DESCENDING',
      'members|cohortId:ASCENDING|weeklyXp:DESCENDING',
      'cohorts|tier:ASCENDING|memberCount:ASCENDING',
      'retentionEmailQueue|state:ASCENDING|nextSendAt:ASCENDING',
      'learningReminderSchedules|state:ASCENDING|nextSendAt:ASCENDING',
      'newsletterProjectionQueue|state:ASCENDING|nextAttemptAt:ASCENDING',
      'supportEvents|recordType:ASCENDING|emailHash:ASCENDING|eligible:ASCENDING|refunded:ASCENDING',
      'supportClaims|matchedUid:ASCENDING|active:ASCENDING',
      'supportEvents|providerPaymentIntentId:ASCENDING|kind:ASCENDING',
      'supportEvents|providerSupportId:ASCENDING|kind:ASCENDING',
      'rows|publicRankingsEnabled:ASCENDING|score:DESCENDING',
    ]));
  });

  it('expires server-only account verification ledgers after their one-hour validity window', () => {
    expect(indexes.fieldOverrides).toContainEqual({
      collectionGroup: 'accountEmailVerificationTokens',
      fieldPath: 'expiresAt',
      ttl: true,
      indexes: [],
    });
    expect(indexes.fieldOverrides).toContainEqual({
      collectionGroup: 'learningReminderUnsubscribeTokens',
      fieldPath: 'expiresAt',
      ttl: true,
      indexes: [],
    });
    expect(indexes.fieldOverrides).toContainEqual({
      collectionGroup: 'activityAttempts',
      fieldPath: 'expiresAt',
      ttl: true,
      indexes: [],
    });
  });
});
