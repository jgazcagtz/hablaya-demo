import { describe, expect, it, vi } from 'vitest';

import {
  buildAcquisitionReport,
  createAcquisitionReport,
  firebaseAdminConfigPresence,
  listFirebaseAuthCreationTimes,
  parseAcquisitionArgs,
  renderAcquisitionReport,
  renderFirebaseAdminConfigPresence,
  runAcquisitionReport,
} from '../scripts/report-acquisition.mjs';

const NOW = new Date('2026-08-01T18:00:00.000Z');
const POST_CUTOVER_NOW = new Date('2026-08-04T18:00:00.000Z');

function user(uid, creationTime, extras = {}) {
  return {
    uid,
    email: uid + '@private.example',
    displayName: 'Private ' + uid,
    metadata: { creationTime },
    ...extras,
  };
}

describe('acquisition report arguments', () => {
  it('supports bounded days, JSON, and an explicit timezone', () => {
    expect(parseAcquisitionArgs(['--days=1', '--json', '--tz', 'UTC'])).toMatchObject({
      days: 1,
      json: true,
      timeZone: 'UTC',
    });
    expect(parseAcquisitionArgs(['--days', '90']).days).toBe(90);
  });

  it.each([
    ['--days=0'],
    ['--days=91'],
    ['--days=1.5'],
    ['--days'],
    ['--tz=not/a-real-timezone'],
    ['--unknown'],
  ])('rejects invalid arguments: %s', (...args) => {
    expect(() => parseAcquisitionArgs(args)).toThrow();
  });
});

describe('Firebase Auth acquisition collection', () => {
  it('paginates listUsers, uses the Firebase maximum page size, and deduplicates page overlap', async () => {
    const listUsers = vi.fn()
      .mockResolvedValueOnce({
        users: [
          user('first-secret-uid', '2026-07-30T12:00:00.000Z'),
          user('overlap-secret-uid', '2026-07-31T12:00:00.000Z'),
        ],
        pageToken: 'next-private-page',
      })
      .mockResolvedValueOnce({
        users: [
          user('overlap-secret-uid', '2026-07-31T12:00:00.000Z'),
          user('last-secret-uid', '2026-07-31T13:00:00.000Z'),
        ],
      });

    const creationTimes = await listFirebaseAuthCreationTimes({ listUsers });

    expect(listUsers).toHaveBeenNthCalledWith(1, 1000, undefined);
    expect(listUsers).toHaveBeenNthCalledWith(2, 1000, 'next-private-page');
    expect(creationTimes).toEqual([
      '2026-07-30T12:00:00.000Z',
      '2026-07-31T12:00:00.000Z',
      '2026-07-31T13:00:00.000Z',
    ]);
    expect(JSON.stringify(creationTimes)).not.toContain('secret-uid');
  });

  it('uses Mexico City local midnight for complete-day boundaries', async () => {
    const auth = {
      listUsers: vi.fn().mockResolvedValue({
        users: [
          user('before-midnight', '2026-07-31T05:59:59.999Z'),
          user('at-midnight', '2026-07-31T06:00:00.000Z'),
          user('today-partial', '2026-08-01T06:00:00.000Z'),
        ],
      }),
    };

    const report = await createAcquisitionReport(auth, {
      days: 1,
      timeZone: 'America/Mexico_City',
      now: NOW,
    });

    expect(report.window).toEqual({ startDate: '2026-07-31', endDate: '2026-07-31' });
    expect(report.daily).toHaveLength(1);
    expect(report.daily[0].registrations).toBe(1);
    expect(report.total).toBe(1);
    expect(report).not.toHaveProperty('eligibleRegistrations');
    expect(report.daily[0]).not.toHaveProperty('firstPracticeStarted');
  });
});

describe('Firestore first-practice guardrail', () => {
  it('uses batched direct reads and aggregates activation by Auth creation cohort', async () => {
    const eligibleUsers = Array.from({ length: 101 }, (_, index) => user(
      `guardrail-secret-${String(index).padStart(3, '0')}`,
      '2026-08-03T12:00:00.000Z',
    ));
    const auth = {
      listUsers: vi.fn().mockResolvedValue({
        users: [
          ...eligibleUsers,
          user('outside-window-private-uid', '2026-08-04T12:00:00.000Z'),
        ],
      }),
    };
    const startedPaths = new Set([
      'users/guardrail-secret-000/events/acquisition_first_practice_start_v1',
      'users/guardrail-secret-100/events/acquisition_first_practice_start_v1',
    ]);
    const firestore = {
      doc: vi.fn((path) => ({ path })),
      getAll: vi.fn(async (...refs) => refs.map((ref) => ({
        exists: startedPaths.has(ref.path),
        createTime: new Date('2026-08-03T15:00:00Z'),
      }))),
    };

    const report = await createAcquisitionReport(auth, {
      days: 1,
      timeZone: 'America/Mexico_City',
      now: POST_CUTOVER_NOW,
      firestore,
    });

    expect(firestore.doc).toHaveBeenCalledTimes(202);
    expect(firestore.getAll).toHaveBeenCalledTimes(4);
    expect(firestore.getAll.mock.calls[0]).toHaveLength(100);
    expect(firestore.getAll.mock.calls[1]).toHaveLength(1);
    expect(firestore.getAll.mock.calls[2]).toHaveLength(100);
    expect(firestore.getAll.mock.calls[3]).toHaveLength(1);
    expect(report).toMatchObject({
      schemaVersion: 2,
      source: 'firebase_auth_creation_time',
      total: 101,
      authRegistrations: 101,
      attributedRegistrations: 0,
      unattributedRegistrations: 101,
      signupAttributionCoverage: 0,
      measurementStartDate: '2026-08-03',
      firstPracticeCoverage: 'full',
      eligibleRegistrations: 101,
      firstPracticeStarted: 2,
      firstPracticeRate: 1.98,
    });
    expect(report.daily[0]).toMatchObject({
      date: '2026-08-03',
      registrations: 101,
      authRegistrations: 101,
      attributedRegistrations: 0,
      unattributedRegistrations: 101,
      eligibleRegistrations: 101,
      firstPracticeStarted: 2,
      firstPracticeRate: 1.98,
    });

    const rendered = JSON.stringify(report) + '\n' + renderAcquisitionReport(report);
    expect(rendered).toContain('First practice rate: 1.98%');
    expect(rendered).not.toContain('guardrail-secret');
    expect(rendered).not.toContain('outside-window-private-uid');
    expect(rendered).not.toContain('@private.example');
  });

  it('excludes pre-cutover cohorts and marks their daily guardrail unavailable', async () => {
    const auth = {
      listUsers: vi.fn().mockResolvedValue({
        users: [
          user('pre-cutover-private-uid', '2026-08-02T12:00:00.000Z'),
          user('post-cutover-started-private-uid', '2026-08-03T12:00:00.000Z'),
          user('post-cutover-not-started-private-uid', '2026-08-04T12:00:00.000Z'),
        ],
      }),
    };
    const startedPath = 'users/post-cutover-started-private-uid/events/acquisition_first_practice_start_v1';
    const firestore = {
      doc: vi.fn((path) => ({ path })),
      getAll: vi.fn(async (...refs) => refs.map((ref) => ({
        exists: ref.path === startedPath,
        createTime: new Date('2026-08-03T15:00:00Z'),
      }))),
    };

    const report = await createAcquisitionReport(auth, {
      days: 4,
      timeZone: 'America/Mexico_City',
      now: new Date('2026-08-05T18:00:00.000Z'),
      firestore,
    });

    expect(report).toMatchObject({
      schemaVersion: 2,
      source: 'firebase_auth_creation_time',
      total: 3,
      measurementStartDate: '2026-08-03',
      firstPracticeCoverage: 'partial',
      eligibleRegistrations: 2,
      firstPracticeStarted: 1,
      firstPracticeRate: 50,
    });
    expect(firestore.doc).toHaveBeenCalledTimes(5);
    expect(firestore.doc).not.toHaveBeenCalledWith(
      'users/pre-cutover-private-uid/events/acquisition_first_practice_start_v1',
    );
    expect(report.daily).toEqual(expect.arrayContaining([
      expect.objectContaining({
        date: '2026-08-02',
        registrations: 1,
        eligibleRegistrations: null,
        firstPracticeStarted: null,
        firstPracticeRate: null,
      }),
      expect.objectContaining({
        date: '2026-08-03',
        registrations: 1,
        eligibleRegistrations: 1,
        firstPracticeStarted: 1,
        firstPracticeRate: 100,
      }),
      expect.objectContaining({
        date: '2026-08-04',
        registrations: 1,
        eligibleRegistrations: 1,
        firstPracticeStarted: 0,
        firstPracticeRate: 0,
      }),
    ]));

    const rendered = renderAcquisitionReport(report);
    expect(rendered).toContain('First-practice measurement start: 2026-08-03');
    expect(rendered).toContain('First-practice coverage: partial');
    expect(rendered).toContain('n/a');
    expect(rendered).not.toContain('private-uid');
  });

  it('sanitizes Firestore read failures instead of leaking account identifiers', async () => {
    const privateUid = 'guardrail-error-private-uid';
    const privateEmail = 'guardrail-error@example.com';
    const auth = {
      listUsers: vi.fn().mockResolvedValue({
        users: [user(privateUid, '2026-08-03T12:00:00.000Z')],
      }),
    };
    const firestore = {
      doc: vi.fn((path) => ({ path })),
      getAll: vi.fn().mockRejectedValue(
        new Error(`read failed for ${privateUid} ${privateEmail}`),
      ),
    };

    let caught;
    try {
      await createAcquisitionReport(auth, {
        days: 1,
        timeZone: 'UTC',
        now: POST_CUTOVER_NOW,
        firestore,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({
      code: 'ACQUISITION_GUARDRAIL_READ_FAILED',
      message: 'Unable to read privacy-safe acquisition cohort totals.',
    });
    expect(caught.message).not.toContain(privateUid);
    expect(caught.message).not.toContain(privateEmail);
  });
});

describe('acquisition metrics and privacy', () => {
  it('segments attributed registrations and keeps incomplete records explicit', async () => {
    const auth = {
      listUsers: vi.fn().mockResolvedValue({
        users: [
          user('organic-mobile', '2026-08-03T12:00:00.000Z'),
          user('direct-desktop', '2026-08-03T13:00:00.000Z'),
          user('missing-attribution', '2026-08-03T14:00:00.000Z'),
        ],
      }),
    };
    const signupMeta = new Map([
      ['users/organic-mobile/events/acquisition_sign_up_v1', {
        landing_path: '/learn/en/?secret=ignored',
        content_type: 'learn_hub',
        content_locale: 'en',
        source: 'google',
        medium: 'organic',
        device_category: 'mobile',
        email: 'must-not-appear@example.com',
      }],
      ['users/direct-desktop/events/acquisition_sign_up_v1', {
        landing_path: '/',
        content_type: 'landing',
        content_locale: 'es',
        source: '(direct)',
        medium: '(none)',
        device_category: 'desktop',
      }],
    ]);
    const started = new Set([
      'users/organic-mobile/events/acquisition_first_practice_start_v1',
      'users/missing-attribution/events/acquisition_first_practice_start_v1',
    ]);
    const firestore = {
      doc: vi.fn((path) => ({ path })),
      getAll: vi.fn(async (...refs) => refs.map((ref) => {
        const meta = signupMeta.get(ref.path);
        return {
          exists: Boolean(meta) || started.has(ref.path),
          createTime: new Date('2026-08-03T15:00:00Z'),
          data: () => (meta ? { meta } : undefined),
        };
      })),
    };

    const report = await createAcquisitionReport(auth, {
      days: 1,
      timeZone: 'UTC',
      now: POST_CUTOVER_NOW,
      firestore,
    });

    expect(report).toMatchObject({
      authRegistrations: 3,
      attributedRegistrations: 2,
      unattributedRegistrations: 1,
      signupAttributionCoverage: 66.67,
      eligibleRegistrations: 3,
      firstPracticeStarted: 2,
      firstPracticeRate: 66.67,
    });
    expect(report.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({
        attribution: 'attributed',
        landingPath: '/learn/en/',
        contentType: 'learn_hub',
        contentLocale: 'en',
        source: 'google',
        medium: 'organic',
        channel: 'organic_search',
        deviceCategory: 'mobile',
        authRegistrations: 1,
        firstPracticeStarted: 1,
        firstPracticeRate: 100,
      }),
      expect.objectContaining({
        attribution: 'unattributed',
        landingPath: 'unattributed',
        authRegistrations: 1,
        firstPracticeStarted: 1,
      }),
    ]));
    // WS4: the channel rollup must always answer the window question —
    // every registration lands in exactly one channel, unattributed ones
    // included (as unknown), so the sum matches the auth total.
    expect(report.channelRollup).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: 'organic_search', registrations: 1, registrationShare: 33.33 }),
      expect.objectContaining({ channel: 'direct', registrations: 1 }),
      expect.objectContaining({ channel: 'unknown', registrations: 1 }),
    ]));
    expect(report.channelRollup.reduce((sum, channel) => sum + channel.registrations, 0)).toBe(3);
    expect(report.channelRollup.map((channel) => channel.channel).sort()).toEqual([
      'ai_referral', 'campaign', 'direct', 'organic_search', 'referral', 'unknown',
    ]);
    expect(JSON.stringify(report)).not.toContain('must-not-appear@example.com');
    expect(report.daily[0]).toMatchObject({
      attributedRegistrations: 2,
      unattributedRegistrations: 1,
      signupAttributionCoverage: 66.67,
    });
  });

  it('reports Firebase Admin variable presence without returning values', () => {
    const privateValue = 'private-key-value-must-not-leak';
    const diagnostic = firebaseAdminConfigPresence({
      FIREBASE_ADMIN_PROJECT_ID: 'hablaya-private-project',
      FIREBASE_ADMIN_CLIENT_EMAIL: 'admin@private.example',
      FIREBASE_ADMIN_PRIVATE_KEY: privateValue,
    });
    const rendered = JSON.stringify(diagnostic) + '\n' + renderFirebaseAdminConfigPresence(diagnostic);

    expect(diagnostic).toEqual({
      ready: true,
      present: [
        'FIREBASE_ADMIN_PROJECT_ID',
        'FIREBASE_ADMIN_CLIENT_EMAIL',
        'FIREBASE_ADMIN_PRIVATE_KEY',
      ],
      missing: [],
    });
    expect(rendered).not.toContain(privateValue);
    expect(rendered).not.toContain('admin@private.example');
    expect(rendered).not.toContain('hablaya-private-project');
  });

  it('calculates a true seven-calendar-day rolling average and gap to ten', () => {
    const creationTimes = [];
    const dailyCounts = [1, 2, 3, 4, 5, 6, 7];
    dailyCounts.forEach((count, index) => {
      const day = String(25 + index).padStart(2, '0');
      for (let account = 0; account < count; account += 1) {
        creationTimes.push('2026-07-' + day + 'T12:00:00.000Z');
      }
    });

    const report = buildAcquisitionReport(creationTimes, {
      days: 1,
      timeZone: 'UTC',
      now: NOW,
    });

    expect(report.daily[0]).toMatchObject({
      date: '2026-07-31',
      registrations: 7,
      rolling7Average: 4,
      gapToTarget: 6,
      metTarget: false,
    });
    expect(report.averagePerDay).toBe(7);
  });

  it('never exposes Firebase user identifiers or profile data in text or JSON output', async () => {
    const secrets = [
      'private-uid-123',
      'learner@example.com',
      'Sensitive Learner Name',
      'private-phone-555',
    ];
    const auth = {
      listUsers: vi.fn().mockResolvedValue({
        users: [{
          uid: secrets[0],
          email: secrets[1],
          displayName: secrets[2],
          phoneNumber: secrets[3],
          metadata: { creationTime: '2026-08-03T12:00:00.000Z' },
        }],
      }),
    };
    const firestore = {
      doc: vi.fn((path) => ({ path })),
      getAll: vi.fn(async (...refs) => refs.map(() => ({ exists: true, createTime: new Date('2026-08-03T15:00:00Z') }))),
    };
    const outputs = [];

    const report = await runAcquisitionReport({
      argv: ['--days=1', '--json'],
      auth,
      firestore,
      now: POST_CUTOVER_NOW,
      write: (value) => outputs.push(value),
    });
    const rendered = [
      JSON.stringify(report),
      renderAcquisitionReport(report),
      ...outputs,
    ].join('\n');

    for (const secret of secrets) expect(rendered).not.toContain(secret);
    expect(JSON.parse(outputs[0])).toMatchObject({
      total: 1,
      measurementStartDate: '2026-08-03',
      firstPracticeCoverage: 'full',
      eligibleRegistrations: 1,
      firstPracticeStarted: 1,
      firstPracticeRate: 100,
    });
  });
});
