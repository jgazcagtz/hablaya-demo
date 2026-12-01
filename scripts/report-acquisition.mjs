#!/usr/bin/env node

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readQualifiedAcquisition, timestampMillis } from './lib/qualified-acquisition.mjs';
import { ACQUISITION_DIMENSION_POLICY, REPORT_CHANNELS, reportAiProvider, reportChannel, reportContentType, reportDevice,
  reportLandingPath, reportLocale, reportSourceMedium } from './lib/acquisition-report-dimensions.mjs';

export const DEFAULT_DAYS = 28;
export const DEFAULT_TIME_ZONE = 'America/Mexico_City';
export const TARGET_ACCOUNTS_PER_DAY = 10;
export const FIREBASE_AUTH_PAGE_SIZE = 1000;
export const FIRESTORE_GET_ALL_BATCH_SIZE = 100;
export const FIRST_PRACTICE_MEASUREMENT_START_DATE = '2026-08-03';

const FIREBASE_ADMIN_VARIABLES = [
  'FIREBASE_ADMIN_PROJECT_ID',
  'FIREBASE_ADMIN_CLIENT_EMAIL',
  'FIREBASE_ADMIN_PRIVATE_KEY',
];
const SIGN_UP_DOCUMENT = 'acquisition_sign_up_v1';
const FIRST_PRACTICE_START_DOCUMENT = 'acquisition_first_practice_start_v1';
const UNATTRIBUTED_VALUE = 'unattributed';
const NOT_SET_VALUE = '(not set)';

const HELP_TEXT = [
  'Usage: npm run report:acquisition -- [options]',
  '',
  'Read-only Firebase Auth acquisition report. The window contains complete local',
  "calendar days and ends yesterday, so today's partial count cannot skew the KPI.",
  '',
  'Options:',
  '  --days <1-90>   Number of complete days to report (default: 28)',
  '  --tz <IANA>     Reporting timezone (default: America/Mexico_City)',
  '  --json          Emit aggregate JSON instead of a table',
  '  --as-of <ISO>   Reproduce complete-day boundaries at this timestamp (timezone required)',
  '  --qualified-since <ISO> Verified foundation release time; no historical proxy backfill',
  '  --cohort-start <ISO> Fixed qualified registration window start (inclusive)',
  '  --cohort-end <ISO> Fixed qualified registration window end (exclusive; pair required)',
  '  --diagnose-config  Report required Firebase Admin variable presence only',
  '  --help          Show this help',
].join('\n');

function usageError(message) {
  const error = new Error(message);
  error.code = 'ACQUISITION_REPORT_USAGE';
  return error;
}

function validateTimestamp(value, name) {
  const parts = typeof value === 'string' && value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/);
  if (!parts || !Number.isFinite(new Date(value).getTime())) throw usageError(name + ' requires an ISO timestamp with timezone.');
  const [, year, month, day, hour, minute, second, offsetHour = '0', offsetMinute = '0'] = parts;
  const leap = Number(year) % 4 === 0 && (Number(year) % 100 !== 0 || Number(year) % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (+month < 1 || +month > 12 || +day < 1 || +day > days[+month - 1]
    || +hour > 23 || +minute > 59 || +second > 59 || +offsetHour > 23 || +offsetMinute > 59) {
    throw usageError(name + ' requires a real calendar date and valid clock time.');
  }
  return new Date(value).toISOString();
}

export function validateCohortWindow({ cohortStart, cohortEnd, asOf } = {}) {
  if (cohortStart == null && cohortEnd == null) return null;
  if (cohortStart == null || cohortEnd == null) throw usageError('--cohort-start and --cohort-end must be supplied together.');
  const startAt = validateTimestamp(cohortStart, '--cohort-start');
  const endAt = validateTimestamp(cohortEnd, '--cohort-end');
  const start = Date.parse(startAt), end = Date.parse(endAt);
  if (end <= start || end - start > 90 * 86400000) throw usageError('The fixed cohort window must span more than zero and at most 90 days.');
  if (asOf != null && end > timestampMillis(asOf)) throw usageError('--cohort-end cannot be after --as-of.');
  return { startAt, endAt, endExclusive: true };
}

const TIMESTAMP_OPTIONS = { '--as-of': 'asOf', '--qualified-since': 'qualifiedSince', '--cohort-start': 'cohortStart', '--cohort-end': 'cohortEnd' };

function validateDays(value) {
  if (!Number.isInteger(value) || value < 1 || value > 90) {
    throw usageError('--days must be an integer from 1 through 90.');
  }
  return value;
}

function validateTimeZone(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw usageError('--tz must be a valid IANA timezone.');
  }

  const timeZone = value.trim();
  try {
    new Intl.DateTimeFormat('en', { timeZone }).format(new Date(0));
  } catch {
    throw usageError('--tz must be a valid IANA timezone.');
  }
  return timeZone;
}

function optionValue(argv, index, name) {
  const value = argv[index + 1];
  if (typeof value !== 'string' || !value || value.startsWith('--')) {
    throw usageError(name + ' requires a value.');
  }
  return value;
}

export function parseAcquisitionArgs(argv = []) {
  const parsed = {
    days: DEFAULT_DAYS,
    timeZone: DEFAULT_TIME_ZONE,
    json: false,
    diagnoseConfig: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') {
      parsed.json = true;
    } else if (arg === '--diagnose-config') {
      parsed.diagnoseConfig = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--days') {
      parsed.days = Number(optionValue(argv, index, '--days'));
      index += 1;
    } else if (arg.startsWith('--days=')) {
      parsed.days = Number(arg.slice('--days='.length));
    } else if (arg === '--tz') {
      parsed.timeZone = optionValue(argv, index, '--tz');
      index += 1;
    } else if (arg.startsWith('--tz=')) {
      parsed.timeZone = arg.slice('--tz='.length);
    } else if (TIMESTAMP_OPTIONS[arg]) {
      parsed[TIMESTAMP_OPTIONS[arg]] = validateTimestamp(optionValue(argv, index, arg), arg);
      index += 1;
    } else if (TIMESTAMP_OPTIONS[arg.split('=')[0]] && arg.includes('=')) {
      const name = arg.slice(0, arg.indexOf('='));
      parsed[TIMESTAMP_OPTIONS[name]] = validateTimestamp(arg.slice(name.length + 1), name);
    } else {
      throw usageError('Unknown option. Use --help to see supported options.');
    }
  }

  parsed.days = validateDays(parsed.days);
  parsed.timeZone = validateTimeZone(parsed.timeZone);
  validateCohortWindow(parsed);
  return parsed;
}

function dateKeyInTimeZone(value, timeZone) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type) => parts.find((entry) => entry.type === type)?.value;
  return [part('year'), part('month'), part('day')].join('-');
}

function shiftDateKey(dateKey, offsetDays) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function dateKeys(startDate, count) {
  return Array.from({ length: count }, (_, index) => shiftDateKey(startDate, index));
}

function roundMetric(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function creationTimeFromUser(user) {
  const value = user?.metadata?.creationTime;
  if (typeof value === 'string' || typeof value === 'number' || value instanceof Date) {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) return date.toISOString();
  }
  return null;
}

async function listFirebaseAuthCreationRecords(auth, { pageSize = FIREBASE_AUTH_PAGE_SIZE } = {}) {
  if (!auth || typeof auth.listUsers !== 'function') {
    throw new TypeError('A Firebase Auth client with listUsers() is required.');
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > FIREBASE_AUTH_PAGE_SIZE) {
    throw new RangeError('pageSize must be an integer from 1 through ' + FIREBASE_AUTH_PAGE_SIZE + '.');
  }

  const records = [];
  const seenUserIds = new Set();
  const seenPageTokens = new Set();
  let pageToken;

  do {
    const page = await auth.listUsers(pageSize, pageToken);
    const users = Array.isArray(page?.users) ? page.users : [];

    for (const user of users) {
      const userId = typeof user?.uid === 'string' && user.uid ? user.uid : null;
      if (userId && seenUserIds.has(userId)) continue;
      if (userId) seenUserIds.add(userId);

      const creationTime = creationTimeFromUser(user);
      if (creationTime) records.push({ userId, creationTime });
    }

    const nextPageToken = typeof page?.pageToken === 'string' && page.pageToken
      ? page.pageToken
      : undefined;
    if (nextPageToken && seenPageTokens.has(nextPageToken)) {
      throw new Error('Firebase Auth pagination returned a repeated page token.');
    }
    if (nextPageToken) seenPageTokens.add(nextPageToken);
    pageToken = nextPageToken;
  } while (pageToken);

  return records;
}

/**
 * Reads Firebase Auth through listUsers only and immediately reduces each user
 * to a creation timestamp. UID is held in-memory solely to protect counts from
 * duplicate records across page boundaries and is never returned or printed.
 */
export async function listFirebaseAuthCreationTimes(auth, { pageSize = FIREBASE_AUTH_PAGE_SIZE } = {}) {
  const records = await listFirebaseAuthCreationRecords(auth, { pageSize });
  return records.map((record) => record.creationTime);
}

export function buildAcquisitionReport(creationTimes, {
  days = DEFAULT_DAYS,
  timeZone = DEFAULT_TIME_ZONE,
  now = new Date(),
  targetPerDay = TARGET_ACCOUNTS_PER_DAY,
} = {}) {
  validateDays(days);
  validateTimeZone(timeZone);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('now must be a valid Date.');
  }
  if (!Number.isFinite(targetPerDay) || targetPerDay <= 0) {
    throw new RangeError('targetPerDay must be greater than zero.');
  }

  const today = dateKeyInTimeZone(now, timeZone);
  const endDate = shiftDateKey(today, -1);
  const startDate = shiftDateKey(endDate, -(days - 1));
  const historyStartDate = shiftDateKey(startDate, -6);
  const historyDates = dateKeys(historyStartDate, days + 6);
  const counts = new Map(historyDates.map((date) => [date, 0]));

  for (const creationTime of creationTimes || []) {
    const date = dateKeyInTimeZone(creationTime, timeZone);
    if (date && counts.has(date)) counts.set(date, counts.get(date) + 1);
  }

  const historyCounts = historyDates.map((date) => counts.get(date));
  const daily = historyDates.slice(6).map((date, visibleIndex) => {
    const historyIndex = visibleIndex + 6;
    const rollingTotal = historyCounts
      .slice(historyIndex - 6, historyIndex + 1)
      .reduce((sum, count) => sum + count, 0);
    const rolling7Average = roundMetric(rollingTotal / 7);
    return {
      date,
      registrations: historyCounts[historyIndex],
      authRegistrations: historyCounts[historyIndex],
      rolling7Average,
      gapToTarget: roundMetric(Math.max(0, targetPerDay - rolling7Average)),
      metTarget: rolling7Average >= targetPerDay,
    };
  });

  const total = daily.reduce((sum, row) => sum + row.registrations, 0);
  const latest = daily.at(-1);

  return {
    schemaVersion: 2,
    source: 'firebase_auth_creation_time',
    timeZone,
    days,
    completeDays: true,
    window: { startDate, endDate },
    targetPerDay,
    total,
    authRegistrations: total,
    averagePerDay: roundMetric(total / days),
    latestRolling7Average: latest.rolling7Average,
    latestGapToTarget: latest.gapToTarget,
    daily,
  };
}

function firstPracticeRate(started, eligible) {
  return eligible > 0 ? roundMetric((started / eligible) * 100) : null;
}

function firstPracticeCoverage(window) {
  if (window.endDate < FIRST_PRACTICE_MEASUREMENT_START_DATE) return 'not_started';
  if (window.startDate < FIRST_PRACTICE_MEASUREMENT_START_DATE) return 'partial';
  return 'full';
}

function percentage(numerator, denominator) {
  return denominator > 0 ? roundMetric((numerator / denominator) * 100) : null;
}

function attributionFromSnapshot(snapshot) {
  if (!snapshot?.exists) return null;
  const meta = typeof snapshot.data === 'function' ? snapshot.data()?.meta : undefined;
  const landingPath = reportLandingPath(meta?.landing_path);
  if (landingPath === NOT_SET_VALUE) return null;
  return {
    attribution: 'attributed',
    landingPath,
    contentType: reportContentType(meta?.content_type),
    contentLocale: reportLocale(meta?.content_locale),
    ...reportSourceMedium(meta?.source, meta?.medium),
    channel: reportChannel(meta?.source, meta?.medium),
    ...(meta?.ai_assistance === 'known_return' ? { aiAssistance: 'known_return', aiProvider: reportAiProvider(meta?.ai_provider) } : {}),
    deviceCategory: reportDevice(meta?.device_category),
  };
}

function unattributedSegment() {
  return {
    attribution: UNATTRIBUTED_VALUE,
    landingPath: UNATTRIBUTED_VALUE,
    contentType: UNATTRIBUTED_VALUE,
    contentLocale: UNATTRIBUTED_VALUE,
    source: UNATTRIBUTED_VALUE,
    medium: UNATTRIBUTED_VALUE,
    channel: 'unknown',
    deviceCategory: UNATTRIBUTED_VALUE,
  };
}

async function readSnapshots(firestore, entries, batchSize) {
  for (let offset = 0; offset < entries.length; offset += batchSize) {
    const batch = entries.slice(offset, offset + batchSize);
    const snapshots = await firestore.getAll(...batch.map((entry) => entry.ref));
    for (let index = 0; index < batch.length; index += 1) {
      batch[index].snapshot = snapshots[index];
    }
  }
}

async function readAcquisitionCohorts(firestore, records, report, {
  batchSize = FIRESTORE_GET_ALL_BATCH_SIZE,
  asOf = new Date(),
} = {}) {
  if (!firestore || typeof firestore.doc !== 'function' || typeof firestore.getAll !== 'function') {
    throw new TypeError('A Firestore client with doc() and getAll() is required.');
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > FIRESTORE_GET_ALL_BATCH_SIZE) {
    throw new RangeError(
      'Firestore batchSize must be an integer from 1 through '
      + FIRESTORE_GET_ALL_BATCH_SIZE + '.',
    );
  }

  const windowRecords = [];
  const daily = new Map(report.daily.map((row) => {
    const measurable = row.date >= FIRST_PRACTICE_MEASUREMENT_START_DATE;
    return [row.date, {
      authRegistrations: row.authRegistrations,
      attributedRegistrations: 0,
      unattributedRegistrations: 0,
      eligibleRegistrations: measurable ? 0 : null,
      firstPracticeStarted: measurable ? 0 : null,
    }];
  }));

  try {
    for (const record of records) {
      const cohortDate = dateKeyInTimeZone(record.creationTime, report.timeZone);
      const cohort = cohortDate ? daily.get(cohortDate) : null;
      if (!cohort) continue;
      const entry = {
        cohortDate,
        userId: record.userId,
        creationTime: record.creationTime,
        signup: null,
        practice: null,
      };
      if (record.userId) {
        entry.signup = {
          ref: firestore.doc(`users/${record.userId}/events/${SIGN_UP_DOCUMENT}`),
        };
        if (cohort.eligibleRegistrations !== null) {
          entry.practice = {
            ref: firestore.doc(
              `users/${record.userId}/events/${FIRST_PRACTICE_START_DOCUMENT}`,
            ),
          };
        }
      }
      if (cohort.eligibleRegistrations !== null) cohort.eligibleRegistrations += 1;
      windowRecords.push(entry);
    }

    await readSnapshots(firestore, windowRecords.map((entry) => entry.signup).filter(Boolean), batchSize);
    await readSnapshots(firestore, windowRecords.map((entry) => entry.practice).filter(Boolean), batchSize);
  } catch {
    const error = new Error('Unable to read privacy-safe acquisition cohort totals.');
    error.code = 'ACQUISITION_GUARDRAIL_READ_FAILED';
    throw error;
  }

  const segments = new Map();
  const channels = new Map(REPORT_CHANNELS.map((channel) => [channel, {
    channel, registrations: 0, eligibleRegistrations: 0, firstPracticeStarted: 0,
  }]));
  const cutoff = timestampMillis(asOf);
  const availableAtCutoff = snapshot => {
    if (!snapshot?.exists) return false;
    const recorded = timestampMillis(snapshot.data?.()?.ts || snapshot.createTime);
    return Number.isFinite(recorded) && recorded <= cutoff;
  };
  let attributedRegistrations = 0;
  for (const entry of windowRecords) {
    const cohort = daily.get(entry.cohortDate);
    if (!availableAtCutoff(entry.signup?.snapshot) && entry.signup) entry.signup.snapshot = null;
    if (!availableAtCutoff(entry.practice?.snapshot) && entry.practice) entry.practice.snapshot = null;
    const attribution = attributionFromSnapshot(entry.signup?.snapshot) || unattributedSegment();
    const attributed = attribution.attribution === 'attributed';
    if (attributed) {
      attributedRegistrations += 1;
      cohort.attributedRegistrations += 1;
    } else {
      cohort.unattributedRegistrations += 1;
    }
    const started = Boolean(entry.practice?.snapshot?.exists);
    if (started) cohort.firstPracticeStarted += 1;

    const key = JSON.stringify(attribution);
    if (!segments.has(key)) {
      segments.set(key, {
        ...attribution,
        authRegistrations: 0,
        eligibleRegistrations: 0,
        firstPracticeStarted: 0,
      });
    }
    const segment = segments.get(key);
    segment.authRegistrations += 1;
    if (cohort.eligibleRegistrations !== null) segment.eligibleRegistrations += 1;
    if (started) segment.firstPracticeStarted += 1;

    // Channel rollup: attributed signups land in their classifier channel,
    // everything else (missing snapshot, not-set context) counts as unknown —
    // so the rollup always sums to the window's registration total.
    const channel = channels.get(attribution.channel) || channels.get('unknown');
    channel.registrations += 1;
    if (cohort.eligibleRegistrations !== null) channel.eligibleRegistrations += 1;
    if (started) channel.firstPracticeStarted += 1;
  }

  const eligibleRegistrations = [...daily.values()]
    .reduce((sum, row) => sum + (row.eligibleRegistrations || 0), 0);
  const firstPracticeStarted = [...daily.values()]
    .reduce((sum, row) => sum + (row.firstPracticeStarted || 0), 0);
  return {
    qualifiedRecords: windowRecords.map(entry => ({
      userId: entry.userId, creationTime: entry.creationTime,
      attribution: attributionFromSnapshot(entry.signup?.snapshot),
      attributionRecordedAt: entry.signup?.snapshot?.data?.()?.ts || entry.signup?.snapshot?.createTime,
    })),
    authRegistrations: report.authRegistrations,
    attributedRegistrations,
    unattributedRegistrations: report.authRegistrations - attributedRegistrations,
    signupAttributionCoverage: percentage(attributedRegistrations, report.authRegistrations),
    measurementStartDate: FIRST_PRACTICE_MEASUREMENT_START_DATE,
    firstPracticeCoverage: firstPracticeCoverage(report.window),
    eligibleRegistrations,
    firstPracticeStarted,
    firstPracticeRate: firstPracticeRate(firstPracticeStarted, eligibleRegistrations),
    segments: [...segments.values()]
      .map((segment) => ({
        ...segment,
        firstPracticeRate: firstPracticeRate(
          segment.firstPracticeStarted,
          segment.eligibleRegistrations,
        ),
      }))
      .sort((left, right) => (
        right.authRegistrations - left.authRegistrations
        || left.landingPath.localeCompare(right.landingPath)
      )),
    channelRollup: [...channels.values()]
      .map((channel) => ({
        ...channel,
        registrationShare: percentage(channel.registrations, report.authRegistrations),
        firstPracticeRate: firstPracticeRate(
          channel.firstPracticeStarted,
          channel.eligibleRegistrations,
        ),
      }))
      .sort((left, right) => right.registrations - left.registrations),
    daily,
  };
}

export async function createAcquisitionReport(auth, options = {}) {
  const {
    firestore,
    firestoreBatchSize = FIRESTORE_GET_ALL_BATCH_SIZE,
    qualifiedSince = null,
    cohortStart = null,
    cohortEnd = null,
    ...reportOptions
  } = options || {};
  const asOf = new Date(reportOptions.now || Date.now());
  const registrationWindow = validateCohortWindow({ cohortStart, cohortEnd, asOf });
  const records = await listFirebaseAuthCreationRecords(auth);
  const report = buildAcquisitionReport(
    records.map((record) => record.creationTime),
    reportOptions,
  );
  if (!firestore) return report;

  const guardrail = await readAcquisitionCohorts(firestore, records, report, {
    batchSize: firestoreBatchSize, asOf,
  });
  let qualifiedRecords = guardrail.qualifiedRecords;
  if (registrationWindow) {
    const start = Date.parse(registrationWindow.startAt), end = Date.parse(registrationWindow.endAt);
    const selected = records.filter(record => {
      const created = timestampMillis(record.creationTime);
      return created >= start && created < end;
    }).map(record => ({ ...record, signup: record.userId ? { ref: firestore.doc(`users/${record.userId}/events/${SIGN_UP_DOCUMENT}`) } : null }));
    try {
      await readSnapshots(firestore, selected.map(record => record.signup).filter(Boolean), firestoreBatchSize);
    } catch {
      throw new Error('Unable to read privacy-safe fixed acquisition cohort totals.');
    }
    qualifiedRecords = selected.map(record => {
      const snapshot = record.signup?.snapshot;
      const recordedAt = snapshot?.data?.()?.ts || snapshot?.createTime;
      const recorded = timestampMillis(recordedAt);
      const available = Number.isFinite(recorded) && recorded <= asOf.getTime();
      return { userId: record.userId, creationTime: record.creationTime,
        attribution: available ? attributionFromSnapshot(snapshot) : null,
        attributionRecordedAt: available ? recordedAt : null };
    });
  }
  const qualifiedAcquisition = await readQualifiedAcquisition(firestore, qualifiedRecords, { asOf, qualifiedSince });
  qualifiedAcquisition.registrationWindow = registrationWindow ? {
    ...registrationWindow,
    activationFullyMature: asOf.getTime() >= Date.parse(registrationWindow.endAt) + 24 * 3600000,
    d1FullyMature: asOf.getTime() >= Date.parse(registrationWindow.endAt) + 48 * 3600000,
    d7FullyMature: asOf.getTime() >= Date.parse(registrationWindow.endAt) + 192 * 3600000,
    d30FullyMature: asOf.getTime() >= Date.parse(registrationWindow.endAt) + 744 * 3600000,
  } : { completeLocalDays: report.window, timeZone: report.timeZone };
  return {
    ...report,
    dimensionPolicyVersion: ACQUISITION_DIMENSION_POLICY,
    asOf: asOf.toISOString(),
    qualifiedAcquisition,
    authRegistrations: guardrail.authRegistrations,
    attributedRegistrations: guardrail.attributedRegistrations,
    unattributedRegistrations: guardrail.unattributedRegistrations,
    signupAttributionCoverage: guardrail.signupAttributionCoverage,
    measurementStartDate: guardrail.measurementStartDate,
    firstPracticeCoverage: guardrail.firstPracticeCoverage,
    eligibleRegistrations: guardrail.eligibleRegistrations,
    firstPracticeStarted: guardrail.firstPracticeStarted,
    firstPracticeRate: guardrail.firstPracticeRate,
    segments: guardrail.segments,
    channelRollup: guardrail.channelRollup,
    daily: report.daily.map((row) => {
      const cohort = guardrail.daily.get(row.date);
      return {
        ...row,
        attributedRegistrations: cohort.attributedRegistrations,
        unattributedRegistrations: cohort.unattributedRegistrations,
        signupAttributionCoverage: percentage(
          cohort.attributedRegistrations,
          cohort.authRegistrations,
        ),
        eligibleRegistrations: cohort.eligibleRegistrations,
        firstPracticeStarted: cohort.firstPracticeStarted,
        firstPracticeRate: firstPracticeRate(
          cohort.firstPracticeStarted,
          cohort.eligibleRegistrations,
        ),
      };
    }),
  };
}

function pad(value, length, side = 'end') {
  const text = String(value);
  return side === 'start' ? text.padStart(length) : text.padEnd(length);
}

export function renderAcquisitionReport(report) {
  const hasGuardrail = typeof report.measurementStartDate === 'string'
    && typeof report.firstPracticeCoverage === 'string';
  const lines = [
    'Firebase Auth acquisition report (read-only)',
    'Timezone: ' + report.timeZone,
    'Window: ' + report.window.startDate + ' to ' + report.window.endDate
      + ' (' + report.days + ' complete local days)',
    '',
    pad('Date', 12)
      + pad('Accounts', 10, 'start')
      + (hasGuardrail
        ? pad('Eligible', 10, 'start')
          + pad('Started', 10, 'start')
          + pad('Start rate', 13, 'start')
        : '')
      + pad('Rolling 7d', 14, 'start')
      + pad('Gap to ' + report.targetPerDay, 12, 'start'),
    '-'.repeat(hasGuardrail ? 81 : 48),
  ];
  if (report.qualifiedAcquisition?.registrationWindow?.startAt) {
    const window = report.qualifiedAcquisition.registrationWindow;
    lines.push('Qualified registration window: [' + window.startAt + ', ' + window.endAt + ')',
      'Full-window maturity: activation=' + window.activationFullyMature + ', D1=' + window.d1FullyMature + ', D7=' + window.d7FullyMature + ', D30=' + window.d30FullyMature);
  }

  for (const row of report.daily) {
    lines.push(
      pad(row.date, 12)
        + pad(row.registrations, 10, 'start')
        + (hasGuardrail
          ? pad(row.eligibleRegistrations ?? 'n/a', 10, 'start')
            + pad(row.firstPracticeStarted ?? 'n/a', 10, 'start')
            + pad(
              Number.isFinite(row.firstPracticeRate)
                ? row.firstPracticeRate.toFixed(2) + '%'
                : 'n/a',
              13,
              'start',
            )
          : '')
        + pad(row.rolling7Average.toFixed(2), 14, 'start')
        + pad(row.gapToTarget.toFixed(2), 12, 'start'),
    );
  }

  lines.push(
    '',
    'Total accounts: ' + report.total,
    'Average per day: ' + report.averagePerDay.toFixed(2),
    'Latest 7-day average: ' + report.latestRolling7Average.toFixed(2),
    'Latest gap to ' + report.targetPerDay + ': ' + report.latestGapToTarget.toFixed(2),
  );
  if (hasGuardrail) {
    lines.push(
      'Auth registrations: ' + report.authRegistrations,
      'Attributed registrations: ' + report.attributedRegistrations,
      'Unattributed registrations: ' + report.unattributedRegistrations,
      'Signup attribution coverage: ' + (
        Number.isFinite(report.signupAttributionCoverage)
          ? report.signupAttributionCoverage.toFixed(2) + '%'
          : 'n/a'
      ),
      'First-practice measurement start: ' + report.measurementStartDate,
      'First-practice coverage: ' + report.firstPracticeCoverage,
      'Eligible registrations: ' + report.eligibleRegistrations,
      'First practice started: ' + report.firstPracticeStarted,
      'First practice rate: ' + (
        Number.isFinite(report.firstPracticeRate)
          ? report.firstPracticeRate.toFixed(2) + '%'
          : 'n/a'
      ),
    );
    if (Array.isArray(report.channelRollup) && report.channelRollup.length) {
      lines.push('', 'Registrations by channel (organic vs direct vs AI-referral vs rest):');
      for (const channel of report.channelRollup) {
        lines.push([
          'channel=' + channel.channel,
          'accounts=' + channel.registrations,
          'share=' + (Number.isFinite(channel.registrationShare) ? channel.registrationShare.toFixed(2) + '%' : 'n/a'),
          'started=' + channel.firstPracticeStarted,
          'rate=' + (
            Number.isFinite(channel.firstPracticeRate)
              ? channel.firstPracticeRate.toFixed(2) + '%'
              : 'n/a'
          ),
        ].join(' | '));
      }
    }
    if (Array.isArray(report.segments) && report.segments.length) {
      lines.push('', 'Privacy-safe registration segments:');
      for (const segment of report.segments) {
        lines.push([
          segment.attribution,
          segment.landingPath,
          segment.contentType,
          segment.contentLocale,
          segment.source + '/' + segment.medium,
          segment.deviceCategory,
          'accounts=' + segment.authRegistrations,
          'started=' + segment.firstPracticeStarted,
          'rate=' + (
            Number.isFinite(segment.firstPracticeRate)
              ? segment.firstPracticeRate.toFixed(2) + '%'
              : 'n/a'
          ),
        ].join(' | '));
      }
    }
  }
  if (report.qualifiedAcquisition) {
    const q = report.qualifiedAcquisition, m = q.organicAndAi;
    const rateLabel = (rate, interval) => !Number.isFinite(rate) ? 'n/a'
      : (100 * rate).toFixed(2) + '%' + (interval
        ? ' (95% Wilson ' + (100 * interval.lower).toFixed(2) + '% to ' + (100 * interval.upper).toFixed(2) + '%)' : '');
    lines.push('', 'Server-qualified acquisition: ' + q.status,
      'As of: ' + q.asOf,
      'Organic + AI qualified within 24h: ' + m.qualified24hUsers + '/' + m.mature24hRegistrations,
      'Activation rate: ' + rateLabel(m.activationRate, m.activationInterval),
      'Mature D1 repeat: ' + m.d1RepeatUsers + '/' + m.matureD1ActivatedUsers,
      'D1 repeat rate: ' + rateLabel(m.d1RepeatRate, m.d1RepeatInterval),
      'Mature D7 repeat: ' + m.d7RepeatUsers + '/' + m.matureD7ActivatedUsers,
      'D7 repeat rate: ' + rateLabel(m.d7RepeatRate, m.d7RepeatInterval),
      'Mature D30 repeat: ' + m.d30RepeatUsers + '/' + m.matureD30ActivatedUsers,
      'D30 repeat rate: ' + rateLabel(m.d30RepeatRate, m.d30RepeatInterval),
      'Permitted available-context delivery: ' + q.coverage.permittedContextPersistedRegistrations + '/' + q.coverage.permittedContextAvailableRegistrations,
      'Context delivery rate: ' + rateLabel(q.coverage.consentEligiblePersistenceRate, q.coverage.consentEligiblePersistenceInterval),
      'Permitted context unavailable: ' + q.coverage.permittedContextUnavailableRegistrations,
      'Availability unobserved: ' + q.coverage.availabilityUnobservedRegistrations,
      'Availability observation coverage: ' + q.coverage.availabilityObservedRegistrations + '/' + q.allChannels.registrations
        + ' · ' + rateLabel(q.coverage.availabilityObservationRate, q.coverage.availabilityObservationInterval),
      'Observation: ' + m.observation,
      'Legacy first-practice events above are client proxies, not verified qualification.');
  }
  return lines.join('\n');
}

export function loadLocalEnvironment() {
  for (const name of ['.env.local', '.env']) {
    const file = resolve(process.cwd(), name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

export function firebaseAdminConfigPresence(env = process.env) {
  const present = FIREBASE_ADMIN_VARIABLES.filter(
    (name) => typeof env?.[name] === 'string' && env[name].trim().length > 0,
  );
  const missing = FIREBASE_ADMIN_VARIABLES.filter((name) => !present.includes(name));
  return {
    ready: missing.length === 0,
    present,
    missing,
  };
}

export function renderFirebaseAdminConfigPresence(diagnostic) {
  return [
    'Firebase Admin configuration diagnostic (values are never displayed)',
    'Ready: ' + (diagnostic.ready ? 'yes' : 'no'),
    'Present: ' + (diagnostic.present.length ? diagnostic.present.join(', ') : 'none'),
    'Missing: ' + (diagnostic.missing.length ? diagnostic.missing.join(', ') : 'none'),
  ].join('\n');
}

async function defaultAdminClients() {
  loadLocalEnvironment();
  const { adminAuth, db } = await import('../lib/firebase-admin.js');
  return { auth: adminAuth(), firestore: db() };
}

export async function runAcquisitionReport({
  argv = process.argv.slice(2),
  auth,
  firestore,
  now = new Date(),
  write = (value) => console.log(value),
} = {}) {
  const options = parseAcquisitionArgs(argv);
  if (options.help) {
    write(HELP_TEXT);
    return null;
  }
  if (options.diagnoseConfig) {
    loadLocalEnvironment();
    const diagnostic = firebaseAdminConfigPresence();
    write(options.json
      ? JSON.stringify(diagnostic, null, 2)
      : renderFirebaseAdminConfigPresence(diagnostic));
    return diagnostic;
  }

  let authClient = auth;
  let firestoreClient = firestore;
  if (!authClient) {
    const defaults = await defaultAdminClients();
    authClient = defaults.auth;
    if (!firestoreClient) firestoreClient = defaults.firestore;
  }
  const report = await createAcquisitionReport(authClient, {
    days: options.days,
    timeZone: options.timeZone,
    now: options.asOf ? new Date(options.asOf) : now,
    qualifiedSince: options.qualifiedSince || null,
    cohortStart: options.cohortStart || null,
    cohortEnd: options.cohortEnd || null,
    firestore: firestoreClient,
  });
  write(options.json ? JSON.stringify(report, null, 2) : renderAcquisitionReport(report));
  return report;
}

function safeCliError(error) {
  if (error?.code === 'ACQUISITION_REPORT_USAGE') return error.message;
  if (error?.code === 'ACQUISITION_GUARDRAIL_READ_FAILED') return error.message;
  if (error?.message === 'Firebase Admin env vars missing') {
    return 'Firebase Admin configuration is unavailable. Set the required FIREBASE_ADMIN_* environment variables.';
  }
  return 'Unable to read Firebase acquisition totals.';
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPath && entryPath === fileURLToPath(import.meta.url)) {
  runAcquisitionReport().catch((error) => {
    console.error(safeCliError(error));
    process.exitCode = 1;
  });
}
