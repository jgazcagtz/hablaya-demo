import { describe, it, expect } from 'vitest';
import { buildQualifiedAcquisition, readQualifiedAcquisition, wilsonInterval, newcombeDifference } from '../scripts/lib/qualified-acquisition.mjs';
import { parseAcquisitionArgs, runAcquisitionReport, createAcquisitionReport } from '../scripts/report-acquisition.mjs';

const HOUR = 3600000;
const START = Date.parse('2026-09-06T00:00:00Z');
const options = { qualifiedSince: new Date(START), asOf: new Date(START + 200 * HOUR) };
const receipt = (hour, extra = {}) => ({ type: 'qualified_practice_v1', policyVersion: 1,
  qualifiedAt: new Date(START + hour * HOUR), recordedAt: new Date(START + hour * HOUR), targetLanguage: 'en', ...extra });
const row = (extras = {}) => ({ userId: 'private-uid', creationTime: new Date(START),
  attribution: { source: 'google', medium: 'organic', landingPath: '/learn/en/', contentLocale: 'en', deviceCategory: 'mobile' }, ...extras });

describe('qualified acquisition cohort truth', () => {
  it.each([[1, 24, 48], [30, 720, 744]])('measures D%s only after its complete elapsed-day window matures', (day, start, end) => {
    const records = [row({ first: receipt(2), receipts: [receipt(start), receipt(start), receipt(end)] })];
    const early = buildQualifiedAcquisition(records, { ...options, asOf: new Date(START + (end - 1) * HOUR) }).allChannels;
    expect(early[`matureD${day}ActivatedUsers`]).toBe(0);
    expect(early[`d${day}RepeatRate`]).toBeNull();
    const mature = buildQualifiedAcquisition(records, { ...options, asOf: new Date(START + end * HOUR) }).allChannels;
    expect(mature[`matureD${day}ActivatedUsers`]).toBe(1);
    expect(mature[`d${day}RepeatUsers`]).toBe(1);
    expect(mature[`d${day}RepeatInterval`]).toEqual(wilsonInterval(1, 1));
    const misses = [row({ first: receipt(2), receipts: [receipt(start - 0.01), receipt(end)] }), row({ first: receipt(25), receipts: [receipt(start)] })];
    const result = buildQualifiedAcquisition(misses, { ...options, asOf: new Date(START + end * HOUR) }).allChannels;
    expect(result[`matureD${day}ActivatedUsers`]).toBe(1);
    expect(result[`d${day}RepeatUsers`]).toBe(0);
  });

  it('reads the complete D30 window with content-free projected evidence and excludes late writes', async () => {
    const filters = [], projections = [];
    const query = { where: (...args) => { filters.push(args); return query; },
      select: (...args) => { projections.push(...args); return query; },
      get: async () => ({ docs: [receipt(2), receipt(720, { recordedAt: new Date(START + 745 * HOUR) })].map(value => ({ data: () => value })) }) };
    const firestore = { doc: path => ({ path }), getAll: async () => [{ exists: false }, { exists: false }], collection: () => query };
    const report = await readQualifiedAcquisition(firestore, [row()], { ...options, asOf: new Date(START + 744 * HOUR) });
    expect(filters).toContainEqual(['qualifiedAt', '<', new Date(START + 744 * HOUR)]);
    expect(projections).toEqual(['type', 'policyVersion', 'qualifiedAt', 'recordedAt', 'targetLanguage', 'mode']);
    expect(report.allChannels).toMatchObject({ matureD30ActivatedUsers: 1, d30RepeatUsers: 0 });
    expect(JSON.stringify(report)).not.toContain('private-uid');
  });

  it('measures independent permitted-context delivery without treating missing or opted-out receipts as denied consent', () => {
    const availability = (value, ts = new Date(START + HOUR)) => ({ type: 'acquisition_context_availability_v1', version: 1, availability: value, ts });
    const report = buildQualifiedAcquisition([
      row({ contextAvailability: availability('available') }),
      row({ contextAvailability: availability('available'), attribution: null }),
      row({ contextAvailability: availability('unavailable'), attribution: null }),
      row({ attribution: null }),
      row({ contextAvailability: availability('available', new Date(START + 201 * HOUR)) }),
      row({ contextAvailability: { ...availability('available'), version: 2 } }),
      row({ contextAvailability: availability('unavailable') }),
    ], options);
    expect(report.coverage).toMatchObject({ permittedContextAvailableRegistrations: 2,
      permittedContextPersistedRegistrations: 1, permittedContextUnavailableRegistrations: 2,
      availabilityUnobservedRegistrations: 3, availabilityConflicts: 1,
      availabilityObservedRegistrations: 4, availabilityObservationRate: 4 / 7,
      consentEligiblePersistenceRate: 0.5, persistenceTargetMet: false });
    expect(report.coverage.consentEligiblePersistenceInterval).toEqual(wilsonInterval(1, 2));
    expect(JSON.stringify(report)).not.toContain('private-uid');
    const noDenominator = buildQualifiedAcquisition([row({ contextAvailability: availability('unavailable') })], options);
    expect(noDenominator.coverage.consentEligiblePersistenceRate).toBeNull();
    expect(noDenominator.coverage.persistenceTargetMet).toBeNull();
  });
  it('counts one qualified user despite duplicate evidence and measures elapsed D7, not calendar dates', () => {
    const report = buildQualifiedAcquisition([row({ first: receipt(2), receipts: [receipt(2), receipt(2), receipt(168), receipt(192)] })], options);
    expect(report.organicAndAi).toMatchObject({ registrations: 1, mature24hRegistrations: 1, qualified24hUsers: 1, matureD7ActivatedUsers: 1, d7RepeatUsers: 1 });
    expect(JSON.stringify(report)).not.toContain('private-uid');
  });
  it('enforces exclusive24h/192h boundaries and excludes D7 from immature cohorts', () => {
    expect(buildQualifiedAcquisition([row({ first: receipt(24) })], options).organicAndAi.qualified24hUsers).toBe(0);
    expect(buildQualifiedAcquisition([row({ first: receipt(23.99), receipts: [receipt(192)] })], options).organicAndAi.d7RepeatUsers).toBe(0);
    expect(buildQualifiedAcquisition([row({ first: receipt(2), receipts: [receipt(170)] })], { ...options, asOf: new Date(START + 180 * HOUR) }).organicAndAi.matureD7ActivatedUsers).toBe(0);
    expect(buildQualifiedAcquisition([row({ first: receipt(2) })], { ...options, asOf: new Date(START + 12 * HOUR) }).organicAndAi).toMatchObject({ mature24hRegistrations: 0, qualified24hUsers: 0, activationRate: null });
  });
  it('rejects historical proxies, unknown policy and evidence not recorded by asOf', () => {
    const report = buildQualifiedAcquisition([
      row({ first: receipt(1, { type: 'acquisition_first_practice_complete_v1' }) }),
      row({ first: receipt(1, { policyVersion: 2 }) }),
      row({ first: receipt(1, { recordedAt: new Date(START + 201 * HOUR) }) }),
      row({ first: receipt(-1) }),
    ], options);
    expect(report.organicAndAi.qualified24hUsers).toBe(0);
  });
  it('does not backfill pre-release cohorts or invent a baseline before verifiedDay0', () => {
    expect(buildQualifiedAcquisition([row({ first: receipt(1) })], { ...options, qualifiedSince: null }).status).toBe('awaiting_verified_foundation_release');
    expect(buildQualifiedAcquisition([row({ creationTime: new Date(START - 1), first: receipt(1) })], options).coverage.beforeMeasurement).toBe(1);
  });
  it('never uses future or invalid milestone metadata to segment a historical cohort', () => {
    const report = buildQualifiedAcquisition([row({ first: receipt(1, { targetLanguage: 'ko', recordedAt: new Date(START + 201 * HOUR) }),
      receipts: [receipt(2, { targetLanguage: 'fr' })] })], options);
    expect(report.segments[0].targetLanguage).toBe('fr');
    expect(() => buildQualifiedAcquisition([], { ...options, qualifiedSince: new Date(START + 201 * HOUR) })).toThrow(/after asOf/);
  });
  it('uses late earlier evidence for activation without rewriting the immutable first-recorded milestone', () => {
    const record = row({ first: receipt(25), receipts: [receipt(25), receipt(23, { recordedAt: new Date(START + 30 * HOUR) })] });
    expect(buildQualifiedAcquisition([record], { ...options, asOf: new Date(START + 26 * HOUR) }).organicAndAi.qualified24hUsers).toBe(0);
    expect(buildQualifiedAcquisition([record], { ...options, asOf: new Date(START + 31 * HOUR) }).organicAndAi.qualified24hUsers).toBe(1);
    expect(record.first.qualifiedAt.getTime()).toBe(START + 25 * HOUR);
  });
  it('includes normalized AI and search; keeps direct, missing and paid separate', () => {
    const report = buildQualifiedAcquisition([
      row({ attribution: { source: 'chatgpt.com', medium: 'ai-assistant' }, first: receipt(1) }),
      row({ attribution: { source: 'google', medium: 'cpc' }, first: receipt(1) }),
      row({ attribution: { source: '(direct)', medium: '(none)' }, first: receipt(1) }),
      row({ attribution: null, first: receipt(1) }),
      row({ attribution: { source: 'openai', medium: 'referral' }, first: receipt(1) }),
    ], options);
    expect(report.organicAndAi.qualified24hUsers).toBe(1);
    expect(report.channels.find(c => c.channel === 'unknown').registrations).toBe(1);
    expect(report.coverage.consentEligiblePersistenceRate).toBeNull();
  });
  it('separates known Ask AI returns without relabeling their original acquisition source or claiming independent citations', () => {
    const report = buildQualifiedAcquisition([
      row({ attribution: { source: 'google', medium: 'organic', aiAssistance: 'known_return' }, first: receipt(1) }),
      row({ attribution: { source: 'chatgpt', medium: 'ai_referral' }, first: receipt(1) }),
    ], options);
    expect(report.channels.find(c => c.channel === 'organic_search').qualified24hUsers).toBe(1);
    expect(report.aiReferralProvenance.knownAssistedReturns.qualified24hUsers).toBe(1);
    expect(report.aiReferralProvenance.unmarkedAiReferrals.qualified24hUsers).toBe(1);
  });
});

describe('uncertainty and reproducibility', () => {
  it('validates paired, bounded, timezone-bearing fixed registration windows', () => {
    const start = '--cohort-start=2026-09-06T00:00:00Z';
    for (const args of [[start], [start, '--cohort-end=2026-09-06T00:00:00Z'],
      [start, '--cohort-end=2027-01-01T00:00:00Z'],
      [start, '--cohort-end=2026-09-07T00:00:00Z', '--as-of=2026-09-06T12:00:00Z']]) {
      expect(() => parseAcquisitionArgs(args)).toThrow();
    }
    expect(parseAcquisitionArgs([start, '--cohort-end', '2026-09-07T00:00:00Z'])).toMatchObject({
      cohortStart: '2026-09-06T00:00:00.000Z', cohortEnd: '2026-09-07T00:00:00.000Z',
    });
  });
  it('keeps the same Auth registration cohort when observation advances through D7 maturity', async () => {
    const user = (uid, hour) => ({ uid, metadata: { creationTime: new Date(START + hour * HOUR).toISOString() } });
    const auth = { listUsers: async () => ({ users: [user('private-before', -1), user('private-selected', 0), user('private-end', 24)] }) };
    const firestore = {
      doc: path => ({ path }),
      getAll: async (...refs) => refs.map(ref => ({ exists: /acquisition_(?:sign_up|context_availability)_v1$/.test(ref.path),
        data: () => ref.path.endsWith('acquisition_context_availability_v1')
          ? { type: 'acquisition_context_availability_v1', version: 1, availability: 'available', ts: new Date(START + HOUR) }
          : { ts: new Date(START), meta: { source: 'google', medium: 'organic', landing_path: '/learn/en/' } } })),
      collection: () => { const query = { where: () => query, select: () => query,
        get: async () => ({ docs: [receipt(1), receipt(25), receipt(170), receipt(720)].map(value => ({ data: () => value })) }) }; return query; },
    };
    const base = { days: 1, timeZone: 'UTC', qualifiedSince: new Date(START), firestore,
      cohortStart: new Date(START).toISOString(), cohortEnd: new Date(START + 24 * HOUR).toISOString() };
    const early = await createAcquisitionReport(auth, { ...base, now: new Date(START + 48 * HOUR) });
    const late = await createAcquisitionReport(auth, { ...base, now: new Date(START + 216 * HOUR) });
    const d30 = await createAcquisitionReport(auth, { ...base, now: new Date(START + 768 * HOUR) });
    for (const report of [early, late, d30]) {
      expect(report.qualifiedAcquisition.organicAndAi).toMatchObject({ registrations: 1, qualified24hUsers: 1 });
      expect(report.qualifiedAcquisition.coverage).toMatchObject({ permittedContextAvailableRegistrations: 1,
        permittedContextPersistedRegistrations: 1, consentEligiblePersistenceRate: 1 });
      expect(report.qualifiedAcquisition.registrationWindow).toMatchObject({ startAt: base.cohortStart, endAt: base.cohortEnd, endExclusive: true });
      expect(JSON.stringify(report)).not.toContain('private-');
    }
    expect(early.qualifiedAcquisition.organicAndAi.matureD7ActivatedUsers).toBe(0);
    expect(early.qualifiedAcquisition.registrationWindow.d7FullyMature).toBe(false);
    expect(late.qualifiedAcquisition.organicAndAi).toMatchObject({ matureD7ActivatedUsers: 1, d7RepeatUsers: 1 });
    expect(late.qualifiedAcquisition.registrationWindow.d7FullyMature).toBe(true);
    expect(early.qualifiedAcquisition.registrationWindow.d1FullyMature).toBe(false);
    expect(late.qualifiedAcquisition.registrationWindow).toMatchObject({ d1FullyMature: true, d30FullyMature: false });
    expect(d30.qualifiedAcquisition.registrationWindow.d30FullyMature).toBe(true);
    expect(d30.qualifiedAcquisition.allChannels).toMatchObject({ registrations: 1,
      matureD1ActivatedUsers: 1, d1RepeatUsers: 1, matureD30ActivatedUsers: 1, d30RepeatUsers: 1 });
    expect(early.window).not.toEqual(late.window);
  });
  it('uses proper binomial intervals even with zero/all events and no observations', () => {
    expect(wilsonInterval(0, 0)).toBeNull();
    expect(wilsonInterval(0, 10).upper).toBeCloseTo(0.27753, 4);
    expect(wilsonInterval(10, 10).lower).toBeCloseTo(0.72247, 4);
    const equal = newcombeDifference(5, 10, 5, 10);
    expect(equal.lower).toBeLessThan(0); expect(equal.upper).toBeGreaterThan(0);
  });
  it('requires timezone-bearing asOf and uses it for complete-day boundaries', async () => {
    expect(() => parseAcquisitionArgs(['--as-of=2026-09-05'])).toThrow();
    expect(() => parseAcquisitionArgs(['--qualified-since=not-a-time'])).toThrow();
    for (const value of ['2026-02-30T00:00:00Z', '2026-02-29T00:00:00Z', '2026-09-05T24:00:00Z']) {
      expect(() => parseAcquisitionArgs(['--as-of=' + value])).toThrow();
    }
    expect(parseAcquisitionArgs(['--as-of=2028-02-29T12:30:00-06:00']).asOf).toBe('2028-02-29T18:30:00.000Z');
    const report = await runAcquisitionReport({ argv: ['--days=1', '--tz=UTC', '--as-of=2026-09-05T12:00:00Z'],
      now: new Date('2027-01-01T00:00:00Z'), auth: { listUsers: async () => ({ users: [] }) }, write: () => {} });
    expect(report.window).toEqual({ startDate: '2026-09-04', endDate: '2026-09-04' });
  });
  it('excludes future and undated signup/proxy documents from every as-of aggregate', async () => {
    for (const ts of ['2026-09-06T00:00:00Z', null]) {
      const report = await createAcquisitionReport({ listUsers: async () => ({ users: [{ uid: 'private-test', metadata: { creationTime: '2026-09-04T00:00:00Z' } }] }) }, {
        days: 1, timeZone: 'UTC', now: new Date('2026-09-05T12:00:00Z'),
        firestore: { doc: path => ({ path }), getAll: async (...refs) => refs.map(() => ({ exists: true,
          data: () => ({ ...(ts ? { ts } : {}), meta: { source: 'google', medium: 'organic', landingPath: '/learn/en/' } }) })) },
      });
      expect(report.attributedRegistrations).toBe(0);
      expect(report.firstPracticeStarted).toBe(0);
      expect(report.daily[0].firstPracticeStarted).toBe(0);
      expect(JSON.stringify(report)).not.toContain('private-test');
    }
  });
});
