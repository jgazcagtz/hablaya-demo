import { classifyAcquisitionSource } from '../../lib/acquisition-channel.js';
import { ACQUISITION_DIMENSION_POLICY, reportDevice, reportLandingPath, reportLocale } from './acquisition-report-dimensions.mjs';

const HOUR = 3600000;
const RETURN_WINDOWS = [
  { day: 1, start: 24, end: 48 },
  { day: 7, start: 168, end: 192 },
  { day: 30, start: 720, end: 744 },
];
export function timestampMillis(value) {
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (typeof value?.toDate === 'function') return value.toDate().getTime();
  if (value && Number.isFinite(value.seconds ?? value._seconds)) return (value.seconds ?? value._seconds) * 1000;
  if (value == null || value === '') return NaN;
  return new Date(value).getTime();
}

export function wilsonInterval(successes, total) {
  if (!Number.isInteger(total) || total <= 0 || successes < 0 || successes > total) return null;
  const z = 1.959963984540054, p = successes / total, denominator = 1 + z * z / total;
  const center = (p + z * z / (2 * total)) / denominator;
  const radius = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / denominator;
  return { lower: Math.max(0, center - radius), upper: Math.min(1, center + radius), confidence: 0.95, method: 'wilson' };
}

export function newcombeDifference(aSuccesses, aTotal, bSuccesses, bTotal) {
  const a = wilsonInterval(aSuccesses, aTotal), b = wilsonInterval(bSuccesses, bTotal);
  if (!a || !b) return null;
  const pa = aSuccesses / aTotal, pb = bSuccesses / bTotal, difference = pa - pb;
  return { difference,
    lower: difference - Math.sqrt((pa - a.lower) ** 2 + (b.upper - pb) ** 2),
    upper: difference + Math.sqrt((a.upper - pa) ** 2 + (pb - b.lower) ** 2),
    confidence: 0.95, method: 'newcombe_wilson',
  };
}

function trustworthyReceipt(data, asOf) {
  const time = timestampMillis(data?.qualifiedAt);
  const recorded = timestampMillis(data?.recordedAt);
  return data?.policyVersion === 1 && ['qualified_practice_v1', 'first_qualified_practice_v1'].includes(data?.type)
    && Number.isFinite(time) && time <= asOf && Number.isFinite(recorded) && recorded <= asOf;
}

function metric() {
  const counts = { registrations: 0, mature24hRegistrations: 0, qualified24hUsers: 0 };
  for (const { day } of RETURN_WINDOWS) {
    counts[`matureD${day}ActivatedUsers`] = 0;
    counts[`d${day}RepeatUsers`] = 0;
  }
  return counts;
}
function finish(m) {
  const returns = {};
  for (const { day } of RETURN_WINDOWS) {
    const total = m[`matureD${day}ActivatedUsers`], repeats = m[`d${day}RepeatUsers`];
    returns[`d${day}RepeatRate`] = total ? repeats / total : null;
    returns[`d${day}RepeatInterval`] = wilsonInterval(repeats, total);
  }
  return { ...m, activationRate: m.mature24hRegistrations ? m.qualified24hUsers / m.mature24hRegistrations : null,
    activationInterval: wilsonInterval(m.qualified24hUsers, m.mature24hRegistrations),
    ...returns,
    observation: m.qualified24hUsers < 20 ? 'insufficient_sample_extend_observation' : 'descriptive_observational',
  };
}

export function buildQualifiedAcquisition(records, { asOf, qualifiedSince }) {
  const now = timestampMillis(asOf), since = timestampMillis(qualifiedSince);
  if (!Number.isFinite(now)) throw new TypeError('asOf must be a valid timestamp');
  if (Number.isFinite(since) && since > now) throw new RangeError('qualifiedSince cannot be after asOf');
  const channels = new Map(), segments = new Map(), primary = metric(), all = metric();
  const knownAiAssisted = metric(), unmarkedAiReferrals = metric();
  let beforeMeasurement = 0, immature24h = 0, unavailableContext = 0, contextAvailable = 0;
  let permittedContextAvailable = 0, permittedContextPersisted = 0, permittedContextUnavailable = 0;
  let availabilityUnobserved = 0, availabilityConflicts = 0;
  for (const row of records) {
    const created = timestampMillis(row.creationTime);
    if (!Number.isFinite(since) || !Number.isFinite(created) || created < since) { beforeMeasurement++; continue; }
    if (created > now) continue;
    const source = classifyAcquisitionSource(row.attribution?.source, row.attribution?.medium);
    const channel = row.attribution ? source.channel : 'unknown';
    if (row.attribution) contextAvailable++; else unavailableContext++;
    const availability = row.contextAvailability;
    const availabilityTime = timestampMillis(availability?.ts);
    const observedAvailability = availability?.type === 'acquisition_context_availability_v1'
      && availability.version === 1 && ['available', 'unavailable'].includes(availability.availability)
      && Number.isFinite(availabilityTime) && availabilityTime >= created && availabilityTime <= now;
    if (!observedAvailability) availabilityUnobserved++;
    else if (availability.availability === 'available') {
      permittedContextAvailable++;
      if (row.attribution) permittedContextPersisted++;
    } else {
      permittedContextUnavailable++;
      if (row.attribution) availabilityConflicts++;
    }
    const mature = now >= created + 24 * HOUR;
    if (!mature) immature24h++;
    const receipts = (row.receipts || []).filter(r => trustworthyReceipt(r, now));
    const candidates = [...receipts, ...(trustworthyReceipt(row.first, now) ? [row.first] : [])]
      .filter(r => timestampMillis(r.qualifiedAt) >= created).sort((a, b) => timestampMillis(a.qualifiedAt) - timestampMillis(b.qualifiedAt));
    const first = candidates.length ? timestampMillis(candidates[0].qualifiedAt) : Infinity;
    const activated = mature && first >= created && first < created + 24 * HOUR;
    const returns = RETURN_WINDOWS.map(({ day, start, end }) => {
      const mature = activated && now >= created + end * HOUR;
      const repeat = mature && receipts.some(r => {
        const time = timestampMillis(r.qualifiedAt);
        return time >= created + start * HOUR && time < created + end * HOUR;
      });
      return { day, mature, repeat };
    });
    if (!channels.has(channel)) channels.set(channel, metric());
    const segment = { channel, landingPath: row.attribution ? reportLandingPath(row.attribution.landingPath) : 'unattributed',
      contentLocale: reportLocale(row.attribution?.contentLocale), deviceCategory: reportDevice(row.attribution?.deviceCategory),
      aiAssistance: row.attribution?.aiAssistance === 'known_return' ? 'known_return' : 'unmarked',
      targetLanguage: reportLocale(candidates[0]?.targetLanguage) };
    const key = JSON.stringify(segment);
    if (!segments.has(key)) segments.set(key, { ...segment, ...metric() });
    const targets = [all, channels.get(channel), segments.get(key)];
    if (['organic_search', 'ai_referral'].includes(channel)) targets.push(primary);
    if (segment.aiAssistance === 'known_return') targets.push(knownAiAssisted);
    else if (channel === 'ai_referral') targets.push(unmarkedAiReferrals);
    for (const target of targets) {
      target.registrations++; if (mature) target.mature24hRegistrations++;
      if (activated) target.qualified24hUsers++;
      for (const { day, mature, repeat } of returns) {
        if (mature) target[`matureD${day}ActivatedUsers`]++;
        if (repeat) target[`d${day}RepeatUsers`]++;
      }
    }
  }
  return { schemaVersion: 1, policyVersion: 1, classificationVersion: 'acquisition-v2', dimensionPolicyVersion: ACQUISITION_DIMENSION_POLICY,
    status: Number.isFinite(since) ? 'measuring' : 'awaiting_verified_foundation_release',
    asOf: new Date(now).toISOString(), measurementStartAt: Number.isFinite(since) ? new Date(since).toISOString() : null,
    windows: { activationHours: '[0,24)', d1Hours: '[24,48)', d7Hours: '[168,192)', d30Hours: '[720,744)', clock: 'elapsed UTC from Firebase Auth creation' },
    allChannels: finish(all), organicAndAi: finish(primary),
    aiReferralProvenance: { knownAssistedReturns: finish(knownAiAssisted), unmarkedAiReferrals: finish(unmarkedAiReferrals),
      limitation: 'An absent assistance marker does not prove an independent referral. Opening or copying a prompt does not prove a citation.' },
    channels: [...channels].map(([channel, counts]) => ({ channel, ...finish(counts) })),
    segments: [...segments.values()].map(finish),
    coverage: { registrationsWithLandingContext: contextAvailable, registrationsWithoutLandingContext: unavailableContext,
      beforeMeasurement, immature24h,
      availabilityReceiptVersion: 1,
      permittedContextAvailableRegistrations: permittedContextAvailable,
      permittedContextPersistedRegistrations: permittedContextPersisted,
      permittedContextUnavailableRegistrations: permittedContextUnavailable,
      availabilityObservedRegistrations: permittedContextAvailable + permittedContextUnavailable,
      availabilityUnobservedRegistrations: availabilityUnobserved,
      availabilityObservationRate: all.registrations ? (permittedContextAvailable + permittedContextUnavailable) / all.registrations : null,
      availabilityObservationInterval: wilsonInterval(permittedContextAvailable + permittedContextUnavailable, all.registrations),
      availabilityConflicts,
      consentEligiblePersistenceRate: permittedContextAvailable ? permittedContextPersisted / permittedContextAvailable : null,
      consentEligiblePersistenceInterval: wilsonInterval(permittedContextPersisted, permittedContextAvailable),
      persistenceTarget: 0.95,
      persistenceTargetMet: permittedContextAvailable ? permittedContextPersisted / permittedContextAvailable >= 0.95 : null,
      limitation: 'The denominator uses independent new-signup bootstrap receipts reporting permitted context available. Missing receipts remain unobserved, including opt-outs and failed bootstrap delivery; they do not prove denied consent or direct traffic. Unavailable context is separate from missing attribution.' },
    limitations: ['Current Auth accounts exclude deleted accounts.', 'Historical client milestones are excluded.',
      'Live reads reflect current records; recordedAt excludes evidence recorded after asOf. Keep aggregate snapshots for immutable history.',
      'Observational cohorts do not establish causality.'],
  };
}

export async function readQualifiedAcquisition(firestore, entries, options) {
  if (!Number.isFinite(timestampMillis(options.qualifiedSince))) return buildQualifiedAcquisition(entries, options);
  const records = [];
  // Bounded concurrency; only aggregate data leaves this module.
  for (let offset = 0; offset < entries.length; offset += 8) {
    const batch = await Promise.all(entries.slice(offset, offset + 8).map(async entry => {
      const created = timestampMillis(entry.creationTime);
      if (!entry.userId || created < timestampMillis(options.qualifiedSince)) return entry;
      const firstRef = firestore.doc(`users/${entry.userId}/events/first_qualified_practice_v1`);
      const contextRef = firestore.doc(`users/${entry.userId}/events/acquisition_context_availability_v1`);
      const [first, context] = await firestore.getAll(firstRef, contextRef);
      const receipts = await firestore.collection(`users/${entry.userId}/qualifiedPractice`)
        .where('qualifiedAt', '>=', new Date(created)).where('qualifiedAt', '<', new Date(created + 744 * HOUR))
        .select('type', 'policyVersion', 'qualifiedAt', 'recordedAt', 'targetLanguage', 'mode').get();
      return { ...entry, first: first.exists ? first.data() : null,
        contextAvailability: context?.exists ? context.data() : null,
        receipts: receipts.docs.map(doc => doc.data()) };
    }));
    records.push(...batch);
  }
  return buildQualifiedAcquisition(records, options);
}
