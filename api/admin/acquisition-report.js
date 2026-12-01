// Read-only aggregate report. Service-account credentials stay inside Vercel.
import { timingSafeEqual } from 'node:crypto';
import { isCronAuthorized } from '../../lib/cronAuth.js';
import { adminAuth, db } from '../../lib/firebase-admin.js';
import { jsonResponse } from '../../lib/auth-node.js';
import { createAcquisitionReport, parseAcquisitionArgs, validateCohortWindow } from '../../scripts/report-acquisition.mjs';

const QUERY_OPTIONS = new Set(['days', 'tz', 'as-of', 'qualified-since', 'cohort-start', 'cohort-end']);
const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

// This credential is intentionally local to this GET-only aggregate endpoint.
// It grants no access to cron jobs, individual user records, or write APIs.
function hasReportToken(req) {
  const expected = process.env.ACQUISITION_REPORT_SECRET;
  const header = req.headers?.authorization || req.headers?.Authorization;
  if (typeof expected !== 'string' || !expected.trim() || expected.length > 4096 || /[\r\n]/.test(expected)
    || typeof header !== 'string') return false;
  const provided = /^Bearer\s+([^\r\n]+)$/.exec(header)?.[1];
  if (!provided || provided.length > 4096) return false;
  const expectedBytes = Buffer.from(expected, 'utf8');
  const providedBytes = Buffer.from(provided, 'utf8');
  return expectedBytes.length === providedBytes.length && timingSafeEqual(expectedBytes, providedBytes);
}

// Non-secret request context attached to the authorization warning. Three
// unauthenticated hits on this endpoint were impossible to attribute because
// the log only recorded `hasBearer`, so the caller's UA and path ride along.
// Never include the Authorization header or any credential.
function callerHint(req) {
  const ua = String(req?.headers?.['user-agent'] || req?.headers?.['User-Agent'] || '').slice(0, 120);
  const referer = String(req?.headers?.referer || req?.headers?.Referer || '').slice(0, 120);
  return {
    ...(ua ? { ua } : {}),
    ...(referer ? { referer } : {}),
    path: String(req?.url || '/api/admin/acquisition-report').slice(0, 120),
  };
}

function reportOptions(req, serverNow) {
  const params = new URL(req.url || '/api/admin/acquisition-report', 'https://hablaya.cloud').searchParams;
  const argv = [];
  for (const [key, value] of params) {
    if (!QUERY_OPTIONS.has(key) || params.getAll(key).length !== 1 || !value || value.length > 128) {
      throw new Error('invalid_report_query');
    }
    argv.push(`--${key}`, value);
  }
  const parsed = parseAcquisitionArgs(argv);
  const now = parsed.asOf ? new Date(parsed.asOf) : serverNow;
  if (now.getTime() > serverNow.getTime()) throw new Error('future_report_time');
  validateCohortWindow({ cohortStart: parsed.cohortStart, cohortEnd: parsed.cohortEnd, asOf: now });
  if (parsed.qualifiedSince && new Date(parsed.qualifiedSince).getTime() > now.getTime()) throw new Error('future_foundation');
  const options = {
    days: parsed.days,
    timeZone: parsed.timeZone,
    now,
    qualifiedSince: parsed.qualifiedSince || null,
    cohortStart: parsed.cohortStart,
    cohortEnd: parsed.cohortEnd,
  };
  return options;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, { ...PRIVATE_HEADERS, Allow: 'GET' });
  }
  if (!hasReportToken(req) && !isCronAuthorized(req, 'acquisition-report', callerHint(req))) {
    return jsonResponse(res, 401, { error: 'unauthorized' }, PRIVATE_HEADERS);
  }
  let options;
  try {
    options = reportOptions(req, new Date());
  } catch {
    return jsonResponse(res, 400, { error: 'invalid_report_query' }, PRIVATE_HEADERS);
  }
  try {
    const report = await createAcquisitionReport(adminAuth(), { ...options, firestore: db() });
    return jsonResponse(res, 200, report, PRIVATE_HEADERS);
  } catch {
    // Provider errors can contain identifiers or credential material. Never
    // return or log those errors from this operator-facing endpoint.
    return jsonResponse(res, 503, { error: 'acquisition_report_unavailable' }, PRIVATE_HEADERS);
  }
}
