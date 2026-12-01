#!/usr/bin/env node
// Read-only remote report; its scoped token is used only as an HTTPS header.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAcquisitionArgs } from './report-acquisition.mjs';

const REPORT_URL = 'https://hablaya.cloud/api/admin/acquisition-report';
const OPTIONS = new Set(['--days', '--tz', '--as-of', '--qualified-since', '--cohort-start', '--cohort-end']);

export function acquisitionReportUrl(argv = []) {
  const seen = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const option = arg.split('=')[0];
    if (!OPTIONS.has(option) || seen.has(option)) throw new Error('Invalid acquisition report options.');
    seen.add(option);
    if (!arg.includes('=')) index += 1;
  }
  const parsed = parseAcquisitionArgs(argv);
  const params = new URLSearchParams({ days: String(parsed.days), tz: parsed.timeZone });
  for (const [key, value] of [
    ['as-of', parsed.asOf], ['qualified-since', parsed.qualifiedSince],
    ['cohort-start', parsed.cohortStart], ['cohort-end', parsed.cohortEnd],
  ]) {
    if (value) params.set(key, value);
  }
  const url = new URL(REPORT_URL);
  url.search = params.toString();
  return url;
}

export async function fetchAcquisitionReport({ argv = process.argv.slice(2), env = process.env, fetchImpl = fetch,
  write = (value) => console.log(value) } = {}) {
  const secret = env.ACQUISITION_REPORT_SECRET || env.CRON_SECRET;
  if (typeof secret !== 'string' || !secret.trim() || /[\r\n]/.test(secret)) {
    throw new Error('Acquisition report authorization is unavailable.');
  }
  const url = acquisitionReportUrl(argv);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(310_000),
    });
  } catch {
    throw new Error('Unable to fetch the protected acquisition report.');
  }
  if (!response.ok) throw new Error('Protected acquisition report request failed.');
  let report;
  try {
    report = await response.json();
  } catch {
    throw new Error('Protected acquisition report returned an invalid response.');
  }
  if (!report || typeof report !== 'object' || Array.isArray(report) || !Array.isArray(report.daily)
    || typeof report.window?.startDate !== 'string' || typeof report.window?.endDate !== 'string') {
    throw new Error('Protected acquisition report returned an invalid response.');
  }
  write(JSON.stringify(report, null, 2));
  return report;
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPath === fileURLToPath(import.meta.url)) {
  fetchAcquisitionReport().catch(() => {
    // Even transport exceptions may contain request headers; print no raw error.
    console.error('Unable to fetch the protected acquisition report. Check authorization and report options.');
    process.exitCode = 1;
  });
}
