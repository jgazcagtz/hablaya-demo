// Leagues — weekly XP-based league economy.
//
// Tiers (low → high):
//   Bronze, Silver, Gold, Sapphire, Ruby, Emerald, Amethyst, Pearl, Obsidian, Diamond.
//
// On each ISO-week boundary (Sunday 23:59 UTC), the rollover endpoint reads
// every cohort, sorts members by `weeklyXp`, promotes the top 7, demotes the
// bottom 7, and re-buckets everyone into fresh cohorts of ~30 members.
//
// Storage layout:
//   /leagues/{week}/cohorts/{cohortId}            { tier, members: [uid,...], createdAt }
//   /leagues/{week}/members/{uid}                 { uid, displayName?, tier, cohortId, weeklyXp }
//   /users/{uid}.league = { tier, cohortId, week } (denormalized for fast reads)
//
// Awarding XP: the chat / voice / lesson code already increments
// users/{uid}.xp via Firestore transaction. After every increment the same
// path also bumps users/{uid}/leagueXp_{week} so we have a per-week tally
// available without touching all the streaming hot paths.

import { db } from './firebase-admin.js';
import { recordExternalRef } from './external-refs.js';
import { FieldValue } from 'firebase-admin/firestore';
import { clampTzOffset } from './timezone.js';

export const LEAGUES = [
  { id: 'bronze',   name: 'Bronze',   color: '#cd7f32', icon: 'league-bronze' },
  { id: 'silver',   name: 'Silver',   color: '#c0c0c0', icon: 'league-silver' },
  { id: 'gold',     name: 'Gold',     color: '#ffd700', icon: 'league-gold' },
  { id: 'sapphire', name: 'Sapphire', color: '#0ea5e9', icon: 'league-sapphire' },
  { id: 'ruby',     name: 'Ruby',     color: '#ef4444', icon: 'league-ruby' },
  { id: 'emerald',  name: 'Emerald',  color: '#10b981', icon: 'league-emerald' },
  { id: 'amethyst', name: 'Amethyst', color: '#a855f7', icon: 'league-amethyst' },
  { id: 'pearl',    name: 'Pearl',    color: '#f1f5f9', icon: 'league-pearl' },
  { id: 'obsidian', name: 'Obsidian', color: '#1e293b', icon: 'league-obsidian' },
  { id: 'diamond',  name: 'Diamond',  color: '#67e8f9', icon: 'league-diamond' },
];

export const COHORT_SIZE = 30;
export const PROMOTE_TOP = 7;
export const DEMOTE_BOTTOM = 7;

export function leagueByIndex(idx) {
  const clamped = Math.max(0, Math.min(LEAGUES.length - 1, idx));
  return LEAGUES[clamped];
}
export function leagueIndexOf(id) {
  const i = LEAGUES.findIndex((l) => l.id === id);
  return i < 0 ? 0 : i;
}

/**
 * Sunday-anchored week key for the supplied date and learner timezone.
 *
 * `tzOffsetMinutes` follows the JS `Date.getTimezoneOffset()` convention
 * (east-of-UTC is negative; UTC+9 = -540, UTC-8 = +480). When omitted we
 * fall back to UTC for backwards compatibility with legacy callers.
 *
 * The returned key is in the form `YYYY-Www` (no tz suffix). Two users in
 * different timezones may resolve to different week keys at the same UTC
 * instant — that's intentional: a Tokyo user crossing into Monday morning
 * local time (still Sunday in UTC) gets bumped into the new bucket and
 * their old bucket sees the final scoreboard from their local Sunday.
 */
export function weekKeyFor(date = new Date(), tzOffsetMinutes = 0) {
  const tz = clampTzOffset(tzOffsetMinutes, 0);
  // Shift wall-clock to the user's local instant before extracting the date.
  const localMs = date.getTime() - tz * 60 * 1000;
  const local = new Date(localMs);
  const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  // Roll back to the Sunday that started this week.
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  const y = d.getUTCFullYear();
  // Weeks since Jan 1 — close enough for sort order; we don't need ISO-8601.
  const startOfYear = new Date(Date.UTC(y, 0, 1));
  const days = Math.floor((d - startOfYear) / 86400000);
  const ww = String(Math.floor(days / 7) + 1).padStart(2, '0');
  return `${y}-W${ww}`;
}

/**
 * Add `xp` to a user's running weekly tally + ensure they have a cohort
 * assignment for this week. This is called from progress.js after any
 * XP-awarding event.
 *
 * Pass `tzOffsetMinutes` from the caller (resolved from the user's profile
 * or this turn's payload) so the bucket key matches the learner's local
 * Sunday boundary instead of UTC's. Defaults to UTC for legacy callers.
 */
export async function bumpWeeklyXp(uid, xp, profile = null, displayName = '', tzOffsetMinutes = 0) {
  if (!Number.isFinite(xp) || xp < 0) return null;
  const week = weekKeyFor(new Date(), tzOffsetMinutes);
  const result = await db().runTransaction((tx) => bumpWeeklyXpInTransaction(tx, uid, xp, profile, displayName, tzOffsetMinutes));
  await recordLeagueExternalRefs(uid, week, result);
  return result;
}

export async function bumpWeeklyXpInTransaction(tx, uid, xp, profile = null, displayName = '', tzOffsetMinutes = 0) {
  if (!Number.isFinite(xp) || xp < 0) return null;
  const week = weekKeyFor(new Date(), tzOffsetMinutes);
  const memberRef = db().doc(`leagues/${week}/members/${uid}`);
    const snap = await tx.get(memberRef);
    let m = snap.exists ? snap.data() : null;
    if (!m) {
      // First-time-this-week assignment: pick the user's prior tier (default
      // Bronze for new accounts) and a free cohort.
      const userSnap = await tx.get(db().doc(`users/${uid}`));
      const u = userSnap.exists ? userSnap.data() : {};
      const priorTier = u?.league?.tier || profile?.league?.tier || 'bronze';
      const cohortId = await pickCohort(tx, week, priorTier);
      m = {
        uid,
        displayName: displayName || u.displayName || '',
        tier: priorTier,
        cohortId,
        weeklyXp: 0,
        joinedAt: FieldValue.serverTimestamp(),
      };
      // Add user to cohort members list (capped — we do dedupe).
      const cohortRef = db().doc(`leagues/${week}/cohorts/${cohortId}`);
      tx.set(cohortRef, {
        tier: priorTier,
        memberCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      tx.set(db().doc(`users/${uid}`), { league: { tier: priorTier, cohortId, week } }, { merge: true });
    }
    m.weeklyXp = (m.weeklyXp || 0) + xp;
    m.lastBumpAt = FieldValue.serverTimestamp();
    tx.set(memberRef, m, { merge: true });
    return m;
}

export async function recordLeagueExternalRefs(uid, week, result) {
  await recordExternalRef(uid, {
    path: `leagues/${week}/members/${uid}`,
    kind: 'league_member',
    metadata: { week, cohortId: result?.cohortId || null },
  });
  if (result?.cohortId) {
    await recordExternalRef(uid, {
      path: `leagues/${week}/cohorts/${result.cohortId}`,
      kind: 'league_cohort',
      metadata: { week, cohortId: result.cohortId },
    });
  }
}

// Pick (or lazily create) a cohort with capacity for the given (week, tier).
// Cheap enough — the top-of-cohort doc is one read; a write per ~30 users.
async function pickCohort(tx, week, tier) {
  const cohortsCol = db().collection(`leagues/${week}/cohorts`);
  let q;
  try {
    q = await tx.get(cohortsCol.where('tier', '==', tier).orderBy('memberCount', 'asc').limit(1));
  } catch {
    // Composite indexes are deployed independently from Vercel functions and
    // can take time to become ready. A bounded single-field query keeps league
    // initialization usable during that rollout window.
    q = await tx.get(cohortsCol.where('tier', '==', tier).limit(50));
  }
  if (!q.empty) {
    const top = [...q.docs].sort(
      (left, right) => Number(left.data()?.memberCount || 0) - Number(right.data()?.memberCount || 0),
    )[0];
    if ((top.data().memberCount || 0) < COHORT_SIZE) return top.id;
  }
  // Create a new cohort.
  const newRef = cohortsCol.doc();
  tx.set(newRef, { tier, memberCount: 0, createdAt: FieldValue.serverTimestamp() });
  return newRef.id;
}

/**
 * Read the current week's cohort (members + countdown + own rank) for a user.
 *
 * Looks up the learner's `tzOffsetMinutes` from their profile so the cohort
 * lookup, lazy-init, and `nextRolloverAt` countdown all anchor on their
 * local Sunday rather than UTC.
 */
export async function getCurrentCohortFor(uid) {
  const userSnap = await db().doc(`users/${uid}`).get();
  const tz = clampTzOffset(userSnap.exists ? userSnap.data()?.tzOffsetMinutes : 0, 0);
  const week = weekKeyFor(new Date(), tz);
  const meRef = db().doc(`leagues/${week}/members/${uid}`);
  const meSnap = await meRef.get();
  if (!meSnap.exists) {
    // Lazy-init with 0 weekly XP — gives the user a cohort to look at.
    await bumpWeeklyXp(uid, 0, null, '', tz).catch(() => {});
    const fresh = await meRef.get();
    if (!fresh.exists) return { week, tier: 'bronze', cohortId: null, members: [], me: null, nextRolloverAt: nextRollover(new Date(), tz) };
    return await readCohort(week, fresh.data().cohortId, uid, tz);
  }
  return await readCohort(week, meSnap.data().cohortId, uid, tz);
}

async function readCohort(week, cohortId, uid, tzOffsetMinutes = 0) {
  if (!cohortId) {
    return { week, tier: 'bronze', cohortId: null, members: [], me: null, nextRolloverAt: nextRollover(new Date(), tzOffsetMinutes) };
  }
  const cohortRef = db().doc(`leagues/${week}/cohorts/${cohortId}`);
  const membersCol = db().collection(`leagues/${week}/members`);
  const [cohortSnap, membersQ] = await Promise.all([
    cohortRef.get(),
    membersCol
      .where('cohortId', '==', cohortId)
      .orderBy('weeklyXp', 'desc')
      .limit(40)
      .get()
      .catch(() => membersCol.where('cohortId', '==', cohortId).limit(100).get()),
  ]);
  const tier = cohortSnap.exists ? cohortSnap.data().tier : 'bronze';
  const members = membersQ.docs
    .map((doc) => doc.data() || {})
    .sort((left, right) => Number(right.weeklyXp || 0) - Number(left.weeklyXp || 0))
    .slice(0, 40)
    .map((member, index) => ({ rank: index + 1, ...member }));
  const me = members.find((m) => m.uid === uid) || null;
  return { week, tier, cohortId, members, me, nextRolloverAt: nextRollover(new Date(), tzOffsetMinutes) };
}

/**
 * Timestamp (UTC ms) of the upcoming Sunday 23:59 in the supplied timezone.
 *
 * Anchoring on local Sunday means the countdown the user sees ("3d 4h until
 * reset") matches their wall clock instead of UTC's — a Tokyo learner no
 * longer sees their leaderboard mysteriously reset at 9 AM Tuesday local.
 */
export function nextRollover(now = new Date(), tzOffsetMinutes = 0) {
  const tz = clampTzOffset(tzOffsetMinutes, 0);
  const offsetMs = tz * 60 * 1000;
  const localNowMs = now.getTime() - offsetMs;
  const localNow = new Date(localNowMs);
  // Build "this calendar day in local time, at local 23:59:00".
  const localBoundary = new Date(Date.UTC(
    localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(),
    23, 59, 0,
  ));
  // Move forward to the next local Sunday (0 = Sunday).
  const diff = (7 - localBoundary.getUTCDay()) % 7;
  localBoundary.setUTCDate(localBoundary.getUTCDate() + diff);
  // If the candidate is already past in local time, push by 7.
  if (localBoundary.getTime() <= localNowMs) {
    localBoundary.setUTCDate(localBoundary.getUTCDate() + 7);
  }
  // Translate the local-Sunday-23:59 instant back to a real UTC timestamp.
  return localBoundary.getTime() + offsetMs;
}

/**
 * Pure: compute the next tier for each member in a single cohort.
 *
 * Top PROMOTE_TOP rise one tier (clamped at the highest league), bottom
 * DEMOTE_BOTTOM drop one tier (clamped at the lowest), middle holds. Ties
 * resolved by stable sort on weeklyXp DESC. Exported so the rollover math
 * is unit-testable without a Firestore round-trip.
 *
 * Returns Array<{ uid, fromTier, toTier, rank }>.
 */
export function computeCohortRollover(members) {
  const sorted = [...(members || [])].sort((a, b) => (b.weeklyXp || 0) - (a.weeklyXp || 0));
  const total = sorted.length;
  return sorted.map((m, idx) => {
    const fromTier = m.tier || 'bronze';
    const cur = leagueIndexOf(fromTier);
    let nextIdx = cur;
    if (idx < PROMOTE_TOP) nextIdx = Math.min(LEAGUES.length - 1, cur + 1);
    else if (idx >= total - DEMOTE_BOTTOM) nextIdx = Math.max(0, cur - 1);
    return {
      uid: m.uid,
      fromTier,
      toTier: leagueByIndex(nextIdx).id,
      rank: idx + 1,
    };
  });
}

/**
 * Roll over every cohort of the given week:
 *   - top PROMOTE_TOP → next league up
 *   - bottom DEMOTE_BOTTOM → next league down
 *   - others stay
 *   - reset weeklyXp = 0, re-bucket into new cohorts of size COHORT_SIZE
 *
 * Idempotent guard: writes /leagues/{week}/_meta { rolledOver: true }; skips if set.
 *
 * Returns { processedCohorts, rolledMembers }.
 */
export function computeWeekOutcomes(members) {
  const byCohort = new Map();
  for (const m of members || []) {
    if (!byCohort.has(m.cohortId)) byCohort.set(m.cohortId, []);
    byCohort.get(m.cohortId).push(m);
  }
  const outcomes = new Map();
  for (const [, cohort] of byCohort) {
    for (const r of computeCohortRollover(cohort)) {
      outcomes.set(r.uid, r);
    }
  }
  return { outcomes, cohortCount: byCohort.size };
}

/**
 * Per-user final standings for a closed week: uid -> { rank, fromTier, toTier }.
 * Shared by the rollover write and the weekly digest so both describe the
 * exact same scoreboard.
 */
export async function leagueOutcomesForWeek(week) {
  const membersSnap = await db().collection(`leagues/${week}/members`).get();
  const all = membersSnap.docs.map((d) => d.data());
  return { outcomes: computeWeekOutcomes(all).outcomes, memberCount: all.length };
}

export async function rolloverWeek(week) {
  const metaRef = db().doc(`leagues/${week}/_meta/run`);
  const metaSnap = await metaRef.get();
  if (metaSnap.exists && metaSnap.data().rolledOver) {
    return { processedCohorts: 0, rolledMembers: 0, alreadyDone: true };
  }

  const membersSnap = await db().collection(`leagues/${week}/members`).get();
  const all = membersSnap.docs.map((d) => d.data());
  const { outcomes, cohortCount } = computeWeekOutcomes(all);

  // Apply: write users/{uid}.league = next-tier; reset weekly tallies.
  // We do this in batches of 400 to stay under Firestore limits.
  const BATCH = 400;
  const uids = [...outcomes.keys()];
  let written = 0;
  for (let i = 0; i < uids.length; i += BATCH) {
    const batch = db().batch();
    for (const uid of uids.slice(i, i + BATCH)) {
      const outcome = outcomes.get(uid);
      batch.set(db().doc(`users/${uid}`), {
        league: { tier: outcome.toTier, cohortId: null, week: null },
        leagueLastResult: {
          week,
          finalTier: outcome.toTier,
          fromTier: outcome.fromTier || null,
          rank: outcome.rank || null,
          ts: FieldValue.serverTimestamp(),
        },
      }, { merge: true });
    }
    await batch.commit();
    written += uids.slice(i, i + BATCH).length;
  }

  await metaRef.set({
    rolledOver: true,
    processedAt: FieldValue.serverTimestamp(),
    members: written,
    cohorts: cohortCount,
  }, { merge: true });

  return { processedCohorts: cohortCount, rolledMembers: written, alreadyDone: false };
}
