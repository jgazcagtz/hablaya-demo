// Public, short-cacheable arcade rankings.
//
// Rows are sanitized before response and never expose account identifiers,
// email, display names, transcripts, prompts, or raw practice content.

import { corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import {
  isRankingMode,
  normalizeGameLanguage,
  normalizeRankingMode,
  rankingBucketId,
  sanitizeRankingRow,
  sortRankingRows,
  weekKeyForDate,
} from '../lib/game-arcade.js';

function setCacheHeaders(res) {
  res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120');
}

function rowsWithExplicitConsent(snapshot, limit = 20) {
  const consented = (snapshot?.docs || [])
    // Defense in depth for test doubles and future query changes: legacy rows
    // without a server-authored consent projection always remain private.
    .filter((doc) => doc.data()?.publicRankingsEnabled === true)
    .map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
  return sortRankingRows(consented)
    .slice(0, limit)
    .map((row, index) => sanitizeRankingRow(row, index + 1));
}

const ALLOWED_QUERY_KEYS = new Set(['language', 'period', 'mode']);

function parseRankingQuery(reqUrl = '') {
  const url = new URL(reqUrl, 'http://x');
  for (const key of url.searchParams.keys()) {
    if (!ALLOWED_QUERY_KEYS.has(key) || url.searchParams.getAll(key).length !== 1) {
      return { error: 'invalid_query_parameters' };
    }
  }

  const rawLanguage = url.searchParams.has('language')
    ? String(url.searchParams.get('language') || '').slice(0, 5)
    : 'en';
  if (!ALLOWED_LANGS.includes(rawLanguage)) return { error: 'invalid_language' };

  const period = url.searchParams.has('period')
    ? String(url.searchParams.get('period') || '')
    : 'weekly';
  if (period !== 'weekly') return { error: 'invalid_period' };

  const rawMode = url.searchParams.has('mode')
    ? String(url.searchParams.get('mode') || '')
    : 'all';
  if (!isRankingMode(rawMode)) return { error: 'invalid_mode' };

  return {
    language: normalizeGameLanguage(rawLanguage),
    mode: normalizeRankingMode(rawMode),
    period,
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const query = parseRankingQuery(req.url);
    if (query.error) {
      return jsonResponse(res, 400, { error: query.error }, corsHeaders(req));
    }
    // Reject malformed/cache-busting requests before either rate-limit or
    // ranking Firestore work. Valid public traffic is capped per source IP.
    await consumeIPSafe(req, { bucket: 'game_rankings', limit: 30, windowSec: 60 });
    const { language, mode, period } = query;
    const week = weekKeyForDate();
    const bucket = rankingBucketId({ week, language, mode });
    const snap = await db()
      .collection(`gameRankings/${bucket}/rows`)
      .where('publicRankingsEnabled', '==', true)
      .orderBy('score', 'desc')
      .limit(20)
      .get();

    // Consent is projected transactionally onto the ranking row at write time.
    // This query is one bounded read operation: no profile fanout/N+1 reads.
    const items = await rowsWithExplicitConsent(snap, 20);
    setCacheHeaders(res);
    return jsonResponse(res, 200, { language, mode, period, week, items }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}

export const __gameRankingsTest = { parseRankingQuery, rowsWithExplicitConsent };
