import { db } from './firebase-admin.js';
import { recordExternalRef } from './external-refs.js';

export async function backfillExternalRefs({ apply = false } = {}) {
  const counts = { game_ranking: 0, league_member: 0, league_cohort: 0, support_claim: 0, support_event: 0 };
  async function add(uid, entry) {
    if (!uid) return;
    counts[entry.kind] += 1;
    if (apply) await recordExternalRef(uid, entry);
  }

  const rankings = await db().collectionGroup('rows').get();
  for (const doc of rankings.docs || []) {
    if (!doc.ref.path.startsWith('gameRankings/')) continue;
    await add(doc.id, { path: doc.ref.path, kind: 'game_ranking' });
  }

  const members = await db().collectionGroup('members').get();
  for (const doc of members.docs || []) {
    if (!doc.ref.path.startsWith('leagues/')) continue;
    const data = doc.data() || {};
    const parts = doc.ref.path.split('/');
    const week = parts[1];
    await add(data.uid || doc.id, { path: doc.ref.path, kind: 'league_member', metadata: { week, cohortId: data.cohortId || null } });
    if (data.cohortId) {
      await add(data.uid || doc.id, {
        path: `leagues/${week}/cohorts/${data.cohortId}`,
        kind: 'league_cohort',
        metadata: { week, cohortId: data.cohortId },
      });
    }
  }

  for (const collection of ['supportClaims', 'supportEvents']) {
    const snap = await db().collection(collection).get();
    for (const doc of snap.docs || []) {
      await add(doc.data()?.matchedUid, {
        path: doc.ref.path,
        kind: collection === 'supportClaims' ? 'support_claim' : 'support_event',
      });
    }
  }
  return { mode: apply ? 'apply' : 'dry-run', counts };
}
