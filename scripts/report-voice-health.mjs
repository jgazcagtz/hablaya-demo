#!/usr/bin/env node
// Read-only flagship voice-health report over the Firestore analytics events
// the clients already emit. Same aggregation the daily cron alerting uses —
// counts and rates only, never learner content.
//
// Usage:
//   node scripts/report-voice-health.mjs [--days=2] [--max-docs=8000]
//   vercel env run -e production -- node scripts/report-voice-health.mjs --days=7

import { db } from '../lib/firebase-admin.js';
import { aggregateVoiceHealthDays, fetchVoiceHealthEvents } from '../lib/voice-health.js';

function parseArgs(argv) {
  const out = { days: 2, maxDocs: 8000 };
  for (const arg of argv) {
    const m = /^--(days|max-docs)=(\d+)$/.exec(arg);
    if (!m) throw new Error(`Unknown option: ${arg}`);
    out[m[1] === 'max-docs' ? 'maxDocs' : 'days'] = Math.max(1, Number(m[2]));
  }
  return out;
}

export async function buildVoiceHealthReport({ days = 2, maxDocs = 8000, now = Date.now() } = {}) {
  const docs = await fetchVoiceHealthEvents(db, { maxDocs });
  const dayRows = aggregateVoiceHealthDays(docs, { days, now });
  const alertingDays = dayRows.filter((day) => day.alerts.length > 0);
  return {
    generatedAt: new Date(now).toISOString(),
    window: { days, since: new Date(now - days * 24 * 60 * 60 * 1000).toISOString() },
    eventsScanned: docs.length,
    days: dayRows,
    alertingDays: alertingDays.map((day) => day.day),
    note: docs.length >= Math.max(1000, Math.min(20000, maxDocs))
      ? 'Scan hit the document cap — widen --max-docs or shorten --days for full coverage.'
      : null,
  };
}

const entryPath = process.argv[1] ? await import('node:url').then(({ pathToFileURL }) => pathToFileURL(process.argv[1]).href) : '';
if (entryPath === import.meta.url) {
  buildVoiceHealthReport(parseArgs(process.argv.slice(2)))
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((error) => {
      console.error(`Voice health report failed: ${error?.message || error}`);
      process.exitCode = 1;
    });
}
