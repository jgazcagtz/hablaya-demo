import { createHash } from 'node:crypto';
import { stableEditorialJson } from './content-fingerprint.mjs';

export const EXPECTED_EDITORIAL_COHORTS = Object.freeze([
  Object.freeze({ id: 1, locales: Object.freeze(['en', 'es', 'fr', 'ko']) }),
  Object.freeze({ id: 2, locales: Object.freeze(['pt', 'zh', 'tr', 'ja']) }),
  Object.freeze({ id: 3, locales: Object.freeze(['ar', 'de', 'it', 'nl']) }),
  Object.freeze({ id: 4, locales: Object.freeze(['hi', 'id', 'pl', 'ru']) }),
]);

export function editorialUrlId(locale, slug) {
  return `/blog/${locale}/${slug}/`;
}

export function editorialBaselineHash(topics) {
  return createHash('sha256').update(stableEditorialJson(topics)).digest('hex');
}

export function priorityPromotionFor(manifest, locale, slug) {
  const id = editorialUrlId(locale, slug);
  return (manifest?.priorityPromotions || []).find((entry) => entry.approved
    && entry.reviewStatus === 'reviewed'
    && entry.releaseState === 'candidate'
    && entry.url === id) || null;
}

function scoreId(id, salt) {
  return createHash('sha256').update(`${salt}\0${id}`).digest('hex');
}

export function selectDeterministicHoldout(ids, { percent, salt, strategy = 'locale-stratified-v1' }) {
  if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) {
    throw new Error('[seo] holdout percent must be between 0 and 100');
  }
  if (!String(salt || '').trim()) throw new Error('[seo] holdout salt is required');
  const unique = [...new Set(ids)].sort();
  const selectedCount = Math.max(1, Math.round(unique.length * (percent / 100)));
  const ranked = (population, scoreSalt = salt) => population
    .map((id) => ({ id, score: scoreId(id, scoreSalt) }))
    .sort((left, right) => left.score.localeCompare(right.score) || left.id.localeCompare(right.id))
    .map(({ id }) => id);
  if (strategy !== 'locale-stratified-v1') throw new Error(`[seo] unsupported holdout strategy ${strategy}`);
  const byLocale = Map.groupBy(unique, (id) => id.match(/^\/blog\/([^/]+)\//)?.[1] || '');
  if (byLocale.has('')) throw new Error('[seo] holdout ids must be normalized article paths');
  const selected = [];
  if (selectedCount >= byLocale.size) {
    for (const [locale, population] of [...byLocale.entries()].sort(([left], [right]) => left.localeCompare(right))) {
      selected.push(ranked(population, `${salt}:${locale}`)[0]);
    }
  }
  const selectedSet = new Set(selected);
  selected.push(...ranked(unique.filter((id) => !selectedSet.has(id)), `${salt}:remainder`)
    .slice(0, selectedCount - selected.length));
  return selected.sort();
}

export function validateEditorialRelease({ manifest, baseline, candidateTopics, topicSlugs }) {
  if (manifest?.schemaVersion !== 1) throw new Error('[seo] unsupported editorial release manifest');
  if (baseline?.schemaVersion !== 1 || baseline.baselineVersion !== manifest.baseline?.version) {
    throw new Error('[seo] editorial baseline version does not match the release manifest');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(manifest.baseline?.sanitizedModified || '')) {
    throw new Error('[seo] editorial baseline needs a truthful sanitizedModified date');
  }
  const baselineHash = editorialBaselineHash(baseline.topics);
  if (baselineHash !== manifest.baseline?.contentHash) {
    throw new Error(`[seo] editorial baseline hash mismatch: expected ${manifest.baseline?.contentHash}, received ${baselineHash}`);
  }
  if (JSON.stringify((manifest.cohorts || []).map(({ id, locales }) => ({ id, locales })))
    !== JSON.stringify(EXPECTED_EDITORIAL_COHORTS)) {
    throw new Error('[seo] editorial cohorts must cover the fixed 16-locale rollout order exactly');
  }

  const knownSlugs = new Set(topicSlugs);
  const candidateIds = [];
  const candidateIdsByCohort = new Map();
  for (const cohort of manifest.cohorts) {
    if (!['pending', 'reviewed'].includes(cohort.reviewStatus)) {
      throw new Error(`[seo] cohort ${cohort.id} has invalid reviewStatus`);
    }
    if (!['baseline', 'candidate'].includes(cohort.releaseState)) {
      throw new Error(`[seo] cohort ${cohort.id} has invalid releaseState`);
    }
    if (cohort.releaseState === 'candidate' && cohort.reviewStatus !== 'reviewed') {
      throw new Error(`[seo] cohort ${cohort.id} cannot release unreviewed candidate content`);
    }
    const reviewedSlugs = cohort.reviewedSlugs || [];
    if (new Set(reviewedSlugs).size !== reviewedSlugs.length || reviewedSlugs.some((slug) => !knownSlugs.has(slug))) {
      throw new Error(`[seo] cohort ${cohort.id} contains an invalid or duplicate reviewed slug`);
    }
    if (cohort.releaseState === 'baseline' && reviewedSlugs.length) {
      throw new Error(`[seo] cohort ${cohort.id} cannot claim reviewed slugs while held on baseline`);
    }
    if (cohort.releaseState === 'candidate') {
      const cohortCandidateIds = [];
      for (const locale of cohort.locales) {
        for (const slug of reviewedSlugs) {
          if (!candidateTopics?.[slug]?.locales?.[locale]) {
            throw new Error(`[seo] missing candidate ${slug}:${locale} declared by cohort ${cohort.id}`);
          }
          const id = editorialUrlId(locale, slug);
          candidateIds.push(id);
          cohortCandidateIds.push(id);
        }
      }
      candidateIdsByCohort.set(cohort.id, cohortCandidateIds.sort());
    }
  }

  const holdouts = manifest.holdouts || [];
  if (new Set(holdouts.map(({ cohortId }) => cohortId)).size !== holdouts.length) {
    throw new Error('[seo] each cohort may have only one immutable editorial holdout');
  }
  const actualHoldout = [];
  for (const [cohortId, cohortCandidateIds] of candidateIdsByCohort) {
    const holdout = holdouts.find((entry) => entry.cohortId === cohortId);
    if (!holdout?.locked || !String(holdout.id || '').trim()) {
      throw new Error(`[seo] candidate cohort ${cohortId} needs a locked, named editorial holdout`);
    }
    const expected = selectDeterministicHoldout(cohortCandidateIds, holdout);
    const actual = [...new Set(holdout.urls || [])].sort();
    const coveredLocales = new Set(actual.map((id) => id.match(/^\/blog\/([^/]+)\//)?.[1]));
    const cohortLocales = manifest.cohorts.find((entry) => entry.id === cohortId).locales;
    if (holdout.eligibleUrlCount !== cohortCandidateIds.length
      || holdout.selectedUrlCount !== expected.length
      || JSON.stringify(actual) !== JSON.stringify(expected)
      || (expected.length >= cohortLocales.length && cohortLocales.some((locale) => !coveredLocales.has(locale)))) {
      throw new Error(`[seo] cohort ${cohortId} holdout does not match its immutable, locale-stratified candidate population`);
    }
    actualHoldout.push(...actual);
  }
  if (holdouts.some((holdout) => !candidateIdsByCohort.has(holdout.cohortId))) {
    throw new Error('[seo] baseline cohorts cannot declare candidate holdouts');
  }

  const historicalHoldoutIds = [...new Set(actualHoldout)].sort();
  const historicalHoldoutSet = new Set(historicalHoldoutIds);
  const priorityPromotions = manifest.priorityPromotions || [];
  const priorityIds = [];
  const endedHoldoutIds = [];
  for (const promotion of priorityPromotions) {
    const id = promotion?.url;
    if (!promotion?.approved || promotion.reviewStatus !== 'reviewed'
      || promotion.releaseState !== 'candidate'
      || !/^\/blog\/[^/]+\/[^/]+\/$/.test(id || '')
      || !/^\d{4}-\d{2}-\d{2}$/.test(promotion.approvedOn || '')
      || !/^search-console-pages-\d{4}-\d{2}-\d{2}$/.test(promotion.evidenceSource || '')
      || !String(promotion.reason || '').trim()
      || priorityIds.includes(id)) {
      throw new Error('[seo] priority promotions require unique, approved, reviewed candidate URLs with a date, evidence source, and reason');
    }
    const [, , locale, slug] = id.split('/');
    if (!knownSlugs.has(slug) || !EXPECTED_EDITORIAL_COHORTS.some((cohort) => cohort.locales.includes(locale))) {
      throw new Error(`[seo] priority promotion targets an unknown editorial URL: ${id}`);
    }
    const candidate = candidateTopics?.[slug]?.locales?.[locale];
    if (!candidate || candidate.state !== 'published' || candidate.qualityStatus !== 'reviewed'
      || candidate.qualityIssues?.length || candidate.decisionEvidence?.source !== promotion.evidenceSource) {
      throw new Error(`[seo] priority promotion does not match a reviewed published candidate and evidence source: ${id}`);
    }
    const endsHoldoutControl = promotion.endsHoldoutControl === true;
    if (historicalHoldoutSet.has(id) !== endsHoldoutControl) {
      throw new Error(`[seo] priority promotion ${id} must truthfully declare whether it ends historical holdout control`);
    }
    priorityIds.push(id);
    if (endsHoldoutControl) endedHoldoutIds.push(id);
  }

  const releasedCandidateIds = [...new Set([...candidateIds, ...priorityIds])].sort();
  const activeHoldoutIds = historicalHoldoutIds.filter((id) => !endedHoldoutIds.includes(id));

  const redirects = manifest.redirects || [];
  const redirectSources = new Set();
  for (const redirect of redirects) {
    if (!redirect?.approved || !/^\/blog\/[^/]+\/[^/]+\/$/.test(redirect.source || '')
      || !/^\/blog\/[^/]+\/[^/]+\/$/.test(redirect.destination || '') || redirectSources.has(redirect.source)) {
      throw new Error('[seo] editorial redirects require unique, explicitly approved normalized article paths');
    }
    const [, , locale, slug] = redirect.source.split('/');
    const candidate = candidateTopics?.[slug]?.locales?.[locale];
    if (!candidate || candidate.state !== 'redirect' || candidate.decision !== 'merge'
      || candidate.redirectTo !== redirect.destination || candidate.qualityStatus !== 'reviewed'
      || candidate.qualityIssues?.length) {
      throw new Error(`[seo] redirect approval does not match a reviewed merge candidate: ${redirect.source}`);
    }
    if (releasedCandidateIds.includes(redirect.source)) {
      throw new Error(`[seo] redirect source cannot also be released as a published candidate: ${redirect.source}`);
    }
    redirectSources.add(redirect.source);
  }

  const baselineSlugs = Object.keys(baseline.topics || {}).sort();
  if (JSON.stringify(baselineSlugs) !== JSON.stringify([...topicSlugs].sort())) {
    throw new Error('[seo] editorial baseline must contain every frozen topic');
  }
  return {
    baselineHash,
    candidateIds: releasedCandidateIds,
    cohortCandidateIds: [...candidateIds].sort(),
    priorityIds: [...priorityIds].sort(),
    holdoutIds: historicalHoldoutIds,
    historicalHoldoutIds,
    activeHoldoutIds,
    endedHoldoutIds: [...endedHoldoutIds].sort(),
    redirectIds: [...redirectSources].sort(),
  };
}

export function releaseSourceFor(manifest, locale, slug) {
  const cohort = manifest.cohorts.find((entry) => entry.locales.includes(locale));
  if (!cohort) throw new Error(`[seo] locale ${locale} is missing from the editorial release manifest`);
  const id = editorialUrlId(locale, slug);
  if ((manifest.redirects || []).some((entry) => entry.approved && entry.source === id)) return 'redirect';
  if (priorityPromotionFor(manifest, locale, slug)) return 'candidate';
  const holdoutUrls = (manifest.holdouts || []).flatMap((entry) => entry.urls || []);
  const candidate = cohort.reviewStatus === 'reviewed'
    && cohort.releaseState === 'candidate'
    && cohort.reviewedSlugs.includes(slug)
    && !holdoutUrls.includes(id);
  return candidate ? 'candidate' : 'baseline';
}
