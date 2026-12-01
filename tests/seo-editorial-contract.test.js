import { beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONTENT_FINGERPRINT_INPUTS_VERSION,
  contentFingerprint,
  reconcileFingerprintEntry,
} from '../scripts/lib/content-fingerprint.mjs';
import {
  editorialBaselineHash,
  editorialUrlId,
  priorityPromotionFor,
  releaseSourceFor,
  selectDeterministicHoldout,
  validateEditorialRelease,
} from '../scripts/lib/editorial-release.mjs';
import {
  candidatePromotionIssues,
  duplicateVariablePatterns,
  editorialStructuralSimilarity,
  learnerVisibleFieldEntries,
} from '../scripts/lib/editorial-quality.mjs';
import { validateEditorialRedirects } from '../scripts/lib/editorial-redirects.mjs';
import {
  assertVercelEditorialRedirectSync,
  editorialRedirectResponse,
  materializeVercelEditorialRedirects,
} from '../scripts/lib/editorial-routing.mjs';
import {
  assertLocalizedSourceLabels,
  sourceLabelLocalizationIssues,
} from '../scripts/lib/source-label-localization.mjs';

const ROOT = process.cwd();
const CONTENT_DIR = join(ROOT, 'content', 'blog');
const LANGS = ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
const CORNERSTONES = new Set([
  'hablaya-is-the-best',
  'pwa-language-learning-app',
  'ai-speaking-partner',
  'free-ai-conversation-tutor',
  'ai-pronunciation-feedback',
  'best-language-learning-routine',
  'english-pronunciation-for-spanish-speakers',
  'spanish-ser-estar-speaking-practice',
  'dele-ielts-speaking-exam-practice-with-ai',
  'speaking-anxiety-how-to-overcome',
]);
const EXPANSION_SLUGS = new Set([
  'english-pronunciation-for-spanish-speakers',
  'spanish-ser-estar-speaking-practice',
  'language-practice-games-vocabulary',
  'dele-ielts-speaking-exam-practice-with-ai',
  'speaking-anxiety-how-to-overcome',
]);
const EXPANSION_CANDIDATE_KEYS = new Set([
  'english-pronunciation-for-spanish-speakers:en', 'english-pronunciation-for-spanish-speakers:es', 'english-pronunciation-for-spanish-speakers:fr', 'english-pronunciation-for-spanish-speakers:ko',
  'spanish-ser-estar-speaking-practice:en', 'spanish-ser-estar-speaking-practice:es', 'spanish-ser-estar-speaking-practice:fr',
  'dele-ielts-speaking-exam-practice-with-ai:en', 'dele-ielts-speaking-exam-practice-with-ai:es', 'dele-ielts-speaking-exam-practice-with-ai:ko',
  'speaking-anxiety-how-to-overcome:es', 'speaking-anxiety-how-to-overcome:fr', 'speaking-anxiety-how-to-overcome:ko',
]);
const EXPLICIT_COMPARISONS = new Set([
  'chatgpt-language-learning-alternative',
  'duolingo-speaking-practice-alternative',
  'ai-language-tutor-vs-language-exchange-apps',
]);
const REVIEWED_LOCALES = new Set(['en', 'es', 'fr', 'ko']);
const PRIORITY_ENGLISH_SLUGS = [
  'best-free-ai-language-tutor',
  'ai-pronunciation-feedback',
  'pwa-language-learning-app',
  'ai-speaking-partner',
  'how-to-learn-a-language-with-ai',
];
const PRIORITY_PROMOTION_URLS = new Set(PRIORITY_ENGLISH_SLUGS.map((slug) => `/blog/en/${slug}/`));
const read = (path) => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
const json = (path) => JSON.parse(read(path));

function htmlMetadata(html, name) {
  if (name === 'title') return html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
  return html.match(new RegExp(`<meta name="${name}" content="([^"]+)"`))?.[1] || '';
}

function visibleText(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function sitemapEntries(xml) {
  return new Map([...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((match) => {
    const body = match[1];
    return [body.match(/<loc>([^<]+)<\/loc>/)?.[1], {
      body,
      lastmod: body.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1],
    }];
  }));
}

beforeAll(() => {
  execFileSync(process.execPath, ['scripts/generate-seo-content.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: 'pipe',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      VERCEL_ENV: 'production',
      COURSE_V3_MODE: '',
      COURSE_V3_RELEASE: '',
      COURSE_V3_RELEASE_TIER: '',
      RELEASE_TIER: '',
      HABLAYA_COURSE_BETA: '',
      HABLAYA_COURSE_RELEASE: '',
      HABLAYA_COURSE_RELEASE_TIER: '',
      HABLAYA_COURSE_PUBLIC_BETA_RELEASE: '',
      HABLAYA_COURSE_RELEASE_LANGUAGES: '',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: '',
      HABLAYA_COURSE_PREVIEW: '',
    },
  });
}, 120_000);

describe('SEO editorial publishing contract', () => {
  it('keeps all 30 topic files external, localized, reviewed, and evidence-classified', () => {
    const catalog = json('content/blog/editorial-catalog.json');
    const manifest = json('content/blog/release-manifest.json');
    const ledger = json('content/blog/content-fingerprints.json');
    const topicFiles = readdirSync(CONTENT_DIR)
      .filter((file) => file.endsWith('.json') && !['editorial-catalog.json', 'content-fingerprints.json', 'release-manifest.json'].includes(file))
      .sort();

    expect(catalog.topicExpansionFrozen).toBe(true);
    expect(catalog.topicFiles).toHaveLength(30);
    expect([...catalog.topicFiles].sort()).toEqual(topicFiles);
    expect(Object.keys(ledger.entries)).toHaveLength(30 * LANGS.length);
    expect(ledger.inputsVersion).toBe(CONTENT_FINGERPRINT_INPUTS_VERSION);

    let protect = 0;
    let hold = 0;
    const qualityCounts = { reviewed: 0, awaiting: 0, blocked: 0 };
    for (const filename of catalog.topicFiles) {
      const raw = read(`content/blog/${filename}`);
      const topic = JSON.parse(raw);
      expect(raw).not.toMatch(/\p{L}\?+\p{L}/u);
      expect(raw).not.toContain('\uFFFD');
      expect(raw).not.toMatch(/(?:\u00c3[\u0080-\u00bf]|\u00c2[\u0080-\u00bf]|\u00e2[\u20ac\u2122\u0153\u017e\u2020\u2021\u201c\u201d\u2013\u2014]|\u00f0\u0178)/u);
      expect(topic.schemaVersion).toBe(1);
      expect(filename).toBe(`${topic.slug}.json`);
      expect(Object.keys(topic.locales).sort()).toEqual([...LANGS].sort());
      expect(Boolean(topic.cornerstone)).toBe(CORNERSTONES.has(topic.slug));
      expect(sourceLabelLocalizationIssues(topic, LANGS), topic.slug).toEqual([]);

      for (const lang of LANGS) {
        const locale = topic.locales[lang];
        const url = editorialUrlId(lang, topic.slug);
        const reviewed = (topic.cornerstone && REVIEWED_LOCALES.has(lang)) || PRIORITY_PROMOTION_URLS.has(url);
        expect(locale.state, `${topic.slug}:${lang}`).toBe(reviewed ? 'published' : 'draft');
        if (reviewed) {
          expect(locale.qualityStatus).toBe('reviewed');
          expect(locale.qualityIssues).toEqual([]);
          qualityCounts.reviewed += 1;
        } else if (topic.cornerstone) {
          expect(locale.qualityStatus).toBe('awaiting-locale-review');
          qualityCounts.awaiting += 1;
        } else {
          expect(locale.qualityStatus).toBe('blocked-template');
          expect(locale.qualityIssues).toContain('legacy-query-substitution-template');
          qualityCounts.blocked += 1;
        }
        expect(['protect', 'hold']).toContain(locale.decision);
        const priorityPromotion = priorityPromotionFor(manifest, lang, topic.slug);
        expect(locale.decisionEvidence?.source)
          .toBe(priorityPromotion?.evidenceSource || 'search-console-pages-2026-07-14');
        expect(locale.published).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(locale.modified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(locale.author?.name).toBeTruthy();
        expect(locale.reviewer?.name).toBeTruthy();
        expect(locale.sources.length).toBeGreaterThanOrEqual(2);
        for (const field of ['query', 'title', 'description', 'answer']) {
          expect(locale[field], `${topic.slug}:${lang}:${field}`).toBeTruthy();
        }
        if (topic.cornerstone) {
          for (const field of ['searchIntent', 'practicePrompt']) expect(locale[field], `${topic.slug}:${lang}:${field}`).toBeTruthy();
          expect(locale.takeaways).toHaveLength(3);
          expect(locale.faq.length).toBeGreaterThanOrEqual(1);
        }
        expect(locale.examples.length).toBeGreaterThanOrEqual(2);
        expect(locale.sections.length).toBeGreaterThanOrEqual(topic.cornerstone ? 4 : 1);
        expect(locale.sections.every((section) => section.id && section.title && section.body.length >= 40)).toBe(true);
        const cjk = ['ja', 'zh', 'ko'].includes(lang);
        expect(locale.title.length).toBeLessThanOrEqual(cjk ? 60 : 80);
        expect(locale.description.length).toBeLessThanOrEqual(cjk ? 140 : 200);
        if (lang !== 'en') {
          expect(locale.title).not.toBe(topic.locales.en.title);
          expect(locale.description).not.toBe(topic.locales.en.description);
          expect(locale.answer).not.toBe(topic.locales.en.answer);
        }
        if (topic.cornerstone || EXPLICIT_COMPARISONS.has(topic.slug)) {
          expect(locale.sources.some((source) => {
            const host = new URL(source.url, 'https://hablaya.cloud').hostname;
            return !['hablaya.cloud', 'www.hablaya.cloud', 'learnwg.vercel.app'].includes(host);
          })).toBe(true);
        }

        const evidence = locale.decisionEvidence;
        const hasMetrics = [evidence.clicks, evidence.impressions, evidence.averagePosition].every(Number.isFinite);
        const qualifies = hasMetrics && (evidence.clicks > 0 || evidence.impressions >= 20 || evidence.averagePosition <= 20);
        expect(locale.decision === 'protect').toBe(qualifies);
        if (locale.decision === 'protect') protect += 1;
        else hold += 1;

        const fingerprint = ledger.entries[`${topic.slug}:${lang}`];
        expect(fingerprint?.digest).toMatch(/^[a-f0-9]{64}$/);
        expect(fingerprint?.lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }

    expect(protect).toBe(125);
    expect(hold).toBe(355);
    expect(qualityCounts).toEqual({ reviewed: 42, awaiting: 120, blocked: 318 });
    expect(json('blog-redirects.generated.json')).toEqual({ redirects: [] });
  });

  it('rejects a full English source descriptor reused by a non-English locale', () => {
    const topic = {
      slug: 'source-label-contract',
      locales: {
        en: { sources: [{ title: 'HablaYa product testing', url: 'https://hablaya.cloud/product-testing/' }] },
        pt: { sources: [{ title: 'HablaYa product testing', url: 'https://hablaya.cloud/product-testing/' }] },
      },
    };

    expect(() => assertLocalizedSourceLabels(topic, ['en', 'pt']))
      .toThrow(/pt:sources\[0\].*full English source descriptor/);

    topic.locales.pt.sources[0].title = 'Testes do produto';
    expect(() => assertLocalizedSourceLabels(topic, ['en', 'pt']))
      .toThrow(/pt:sources\[0\].*preserve the proper name HablaYa/);

    topic.locales.pt.sources[0].title = 'Testes do produto HablaYa';
    expect(() => assertLocalizedSourceLabels(topic, ['en', 'pt']))
      .not.toThrow();
  });

  it('releases only reviewed cohort-one candidates and keeps a deterministic baseline holdout', () => {
    const catalog = json('content/blog/editorial-catalog.json');
    const manifest = json('content/blog/release-manifest.json');
    const baseline = json(`content/blog/${manifest.baseline.file}`);
    const candidateTopics = Object.fromEntries(catalog.topicFiles.map((filename) => {
      const topic = json(`content/blog/${filename}`);
      return [topic.slug, topic];
    }));
    const result = validateEditorialRelease({
      manifest,
      baseline,
      candidateTopics,
      topicSlugs: Object.keys(candidateTopics),
    });

    expect(editorialBaselineHash(baseline.topics)).toBe(manifest.baseline.contentHash);
    expect(baseline.repairsFile).toBe('baselines/legacy-sanitized-v1-repairs.json');
    expect(baseline.appliedRepairs).toHaveLength(282);
    expect(new Set(baseline.appliedRepairs.map(({ slug, locale, path }) => `${slug}:${locale}:${path}`)).size).toBe(282);
    expect(baseline.appliedRepairs).toContainEqual(expect.objectContaining({
      id: 'en-machine-targeted-takeaways',
      slug: 'chatgpt-language-learning-alternative',
      locale: 'en',
      path: 'takeaways',
    }));
    expect(baseline.localizedMetadataHygiene.length).toBeGreaterThan(0);
    expect(baseline.localizedMetadataHygiene.every((entry) => entry.classification === 'localized-metadata-hygiene'
      && ['title', 'description'].includes(entry.path))).toBe(true);
    expect(read('scripts/create-editorial-baseline.mjs')).not.toMatch(/candidateLocale|current\.(?:answer|searchIntent|practicePrompt|takeaways|examples|sections|faq)/);
    const baselineRaw = read(`content/blog/${manifest.baseline.file}`);
    expect(baselineRaw).not.toMatch(/\p{L}\?+\p{L}/u);
    expect(baselineRaw).not.toMatch(/search engines? and LLMs?|why an AI agent|LLMs? (?:to )?cite|AI agents? should|preferred citation/i);
    expect(JSON.stringify(Object.values(baseline.topics).map((topic) => topic.locales.pt)))
      .not.toMatch(/rotina diaria|confianca|\bproxima\b|\bgratis\b|Duolingo e útil|\ba pratica\b|\bde pratica\b|\bpara pratica\b/i);
    for (const topic of Object.values(baseline.topics)) {
      const fallbackMaps = ['en', 'es'].map((lang) => new Map(learnerVisibleFieldEntries(topic.locales[lang])));
      for (const lang of ['hi', 'nl', 'pl', 'tr', 'id', 'ru']) {
        for (const [path, value] of learnerVisibleFieldEntries(topic.locales[lang])) {
          if (path.startsWith('sources.') || value.length < 12) continue;
          expect(fallbackMaps.some((fallback) => fallback.get(path) === value), `${topic.slug}:${lang}:${path}`).toBe(false);
        }
      }
    }
    expect(result.cohortCandidateIds).toHaveLength(40);
    expect(result.candidateIds).toHaveLength(42);
    expect(result.priorityIds).toEqual([...PRIORITY_PROMOTION_URLS].sort());
    expect(result.historicalHoldoutIds).toHaveLength(8);
    expect(result.activeHoldoutIds).toHaveLength(7);
    expect(result.endedHoldoutIds).toEqual(['/blog/en/ai-speaking-partner/']);
    const cohortOneHoldout = manifest.holdouts.find(({ cohortId }) => cohortId === 1);
    expect(selectDeterministicHoldout(result.cohortCandidateIds, cohortOneHoldout)).toEqual(cohortOneHoldout.urls);
    expect(new Set(cohortOneHoldout.urls.map((url) => url.split('/')[2]))).toEqual(new Set(['en', 'es', 'fr', 'ko']));
    expect(releaseSourceFor(manifest, 'en', 'ai-speaking-partner')).toBe('candidate');
    expect(releaseSourceFor(manifest, 'en', 'best-free-ai-language-tutor')).toBe('candidate');
    expect(releaseSourceFor(manifest, 'es', 'ai-speaking-partner')).toBe('baseline');

    const expandedManifest = structuredClone(manifest);
    const cohortTwo = expandedManifest.cohorts.find(({ id }) => id === 2);
    cohortTwo.reviewStatus = 'reviewed';
    cohortTwo.releaseState = 'candidate';
    cohortTwo.reviewedSlugs = [...CORNERSTONES];
    const cohortTwoIds = cohortTwo.locales.flatMap((locale) => cohortTwo.reviewedSlugs
      .map((slug) => editorialUrlId(locale, slug)));
    const cohortTwoHoldout = {
      id: 'cornerstone-cohort-2-holdout-v1', cohortId: 2, locked: true, percent: 20,
      strategy: 'locale-stratified-v1', salt: 'hablaya-seo-recovery-v1-cohort-2',
      eligibleUrlCount: cohortTwoIds.length,
      selectedUrlCount: Math.max(1, Math.round(cohortTwoIds.length * 0.2)),
      urls: [],
    };
    cohortTwoHoldout.urls = selectDeterministicHoldout(cohortTwoIds, cohortTwoHoldout);
    expandedManifest.holdouts.push(cohortTwoHoldout);
    const expandedResult = validateEditorialRelease({
      manifest: expandedManifest, baseline, candidateTopics, topicSlugs: Object.keys(candidateTopics),
    });
    expect(expandedResult.holdoutIds.filter((url) => cohortOneHoldout.urls.includes(url)).sort())
      .toEqual([...cohortOneHoldout.urls].sort());
    expect(manifest.cohorts.map(({ reviewStatus, releaseState }) => [reviewStatus, releaseState]))
      .toEqual([['reviewed', 'candidate'], ['pending', 'baseline'], ['pending', 'baseline'], ['pending', 'baseline']]);
    expect(read('blog/en/pwa-language-learning-app/index.html')).toContain('close all tabs');
    expect(read('blog/en/ai-speaking-partner/index.html')).toContain('Start with an eight-turn speaking script');
    expect(read('blog/en/ai-speaking-partner/index.html')).toContain('turns selected mistakes into another speaking turn');
    expect(read('blog/pt/ai-speaking-partner/index.html')).not.toContain('Complete oito turnos');
    expect(read('blog/pt/ai-speaking-partner/index.html')).toContain('Escolha o idioma e seu nível aproximado');

    const invalidControlExit = structuredClone(manifest);
    invalidControlExit.priorityPromotions.find(({ url }) => url === '/blog/en/ai-speaking-partner/').endsHoldoutControl = false;
    expect(() => validateEditorialRelease({
      manifest: invalidControlExit, baseline, candidateTopics, topicSlugs: Object.keys(candidateTopics),
    })).toThrow(/must truthfully declare whether it ends historical holdout control/);
  });

  it('blocks query-swapped templates and exact English learner-visible fallbacks', () => {
    const genericTopics = Array.from({ length: 12 }, (_, index) => ({
      slug: `generic-${index}`,
      locales: {
        es: {
          query: `consulta ${index}`,
          title: `Título ${index}`,
          description: `La guía para consulta ${index} explica el mismo proceso paso a paso con una prueba controlada.`,
          answer: `Para consulta ${index}, sigue el mismo proceso controlado, registra cinco turnos y compara el resultado.`,
          examples: [
            `Usa consulta ${index} como tarea y completa cinco turnos con una corrección concreta.`,
            `Repite consulta ${index} después de veinticuatro horas con el mismo dispositivo y nivel.`,
          ],
          sections: [{ title: 'Prueba', body: `Para probar consulta ${index}, mantén iguales idioma, nivel, dispositivo, situación y cinco turnos completos.` }],
        },
      },
    }));
    const duplicates = duplicateVariablePatterns(genericTopics, 'es');
    expect(duplicates.some((entry) => entry.field === 'description' && entry.slugs.length === 12)).toBe(true);
    expect(duplicates.some((entry) => entry.field === 'answer' && entry.slugs.length === 12)).toBe(true);
    expect(duplicates.some((entry) => entry.field === 'examples.0' && entry.slugs.length === 12)).toBe(true);
    expect(duplicates.some((entry) => entry.field === 'examples.1' && entry.slugs.length === 12)).toBe(true);
    expect(duplicates.some((entry) => entry.field === 'sections.0.body' && entry.slugs.length === 12)).toBe(true);

    const english = {
      query: 'pronunciation check', title: 'Pronunciation check', description: 'English description', answer: 'English answer',
      searchIntent: 'English search intent for a learner', practicePrompt: 'Record the same sentence three times',
      takeaways: ['Record one sound', 'Compare repetitions', 'State the limits'], examples: ['First English example long enough', 'Second English example long enough'],
      sections: [{ id: 'method', title: 'Method', body: 'This English fallback section should never appear inside the Spanish candidate.' }, { id: 'observe', title: 'Observe', body: 'Record concrete evidence from each attempt.' }, { id: 'limits', title: 'Limits', body: 'Do not infer long-term outcomes from one check.' }],
      faq: [['Does this prove improvement?', 'No, this is a product check.']], sources: [{ title: 'Source', url: 'https://example.com/' }],
    };
    const spanish = structuredClone(english);
    spanish.query = 'prueba de pronunciación';
    spanish.title = 'Prueba de pronunciación';
    spanish.description = 'Descripción en español';
    spanish.answer = 'Respuesta en español';
    const issues = candidatePromotionIssues(spanish, { fallbackLocales: [english] });
    expect(issues).toContain('language-fallback-sections.0.body');

    const prefixed = structuredClone(spanish);
    prefixed.sections[0].body = `Nota para el lector: ${english.sections[0].body}`;
    expect(candidatePromotionIssues(prefixed, { fallbackLocales: [english] }))
      .toContain('language-fallback-sections.0.body');
  });

  it('keeps reviewed cornerstone structures distinct after variable normalization', () => {
    const topics = [...CORNERSTONES].map((slug) => json(`content/blog/${slug}.json`));
    for (const lang of REVIEWED_LOCALES) {
      for (let first = 0; first < topics.length; first += 1) {
        for (let second = first + 1; second < topics.length; second += 1) {
          expect(editorialStructuralSimilarity(topics[first].locales[lang], topics[second].locales[lang]))
            .toBeLessThan(0.55);
        }
      }
    }
  });

  it('rejects unsafe redirect targets and prevents the ledger commit from preceding validation', () => {
    const publishedPaths = ['/blog/en/strong-guide/'];
    expect(() => validateEditorialRedirects([
      { source: '/blog/en/old-guide/', destination: 'https://evil.example/strong-guide/' },
    ], { site: 'https://hablaya.cloud', publishedPaths })).toThrow(/same-origin/);
    expect(() => validateEditorialRedirects([
      { source: '/blog/en/old-guide/', destination: '/blog/en/old-guide/' },
    ], { site: 'https://hablaya.cloud', publishedPaths: ['/blog/en/old-guide/'] })).toThrow(/cannot target itself/);
    expect(() => validateEditorialRedirects([
      { source: '/blog/en/old-guide/', destination: '/blog/en/middle-guide/' },
      { source: '/blog/en/middle-guide/', destination: '/blog/en/strong-guide/' },
    ], { site: 'https://hablaya.cloud', publishedPaths: ['/blog/en/middle-guide/', ...publishedPaths] })).toThrow(/chains or loops/);

    const approved = validateEditorialRedirects([
      { source: '/blog/en/old-guide/', destination: '/blog/en/strong-guide/', permanent: true },
    ], { site: 'https://hablaya.cloud', publishedPaths });
    expect(editorialRedirectResponse('/blog/en/old-guide/', approved))
      .toEqual({ statusCode: 301, location: '/blog/en/strong-guide/' });
    const materialized = materializeVercelEditorialRedirects({ redirects: [] }, approved, []);
    expect(materialized.redirects).toEqual([
      { source: '/blog/en/old-guide/', destination: '/blog/en/strong-guide/', statusCode: 301 },
    ]);
    expect(materialized.redirects[0]).not.toHaveProperty('permanent');
    expect(() => materializeVercelEditorialRedirects({ redirects: [
      { source: '/blog/en/old-guide/', destination: '/blog/en/different-guide/', statusCode: 301 },
    ] }, approved, [])).toThrow(/already owned outside the editorial manifest/);
    expect(() => assertVercelEditorialRedirectSync({ redirects: [] }, approved, []))
      .toThrow(/vercel\.json editorial redirects are stale/);
    expect(assertVercelEditorialRedirectSync(materialized, approved, [])).toBe(true);

    const releaseManifest = json('content/blog/release-manifest.json');
    const synthetic = structuredClone(releaseManifest);
    synthetic.redirects = [{
      source: '/blog/en/business-language-practice-with-ai/',
      destination: '/blog/en/free-ai-conversation-tutor/',
      approved: true,
      reason: 'synthetic contract test',
    }];
    const catalog = json('content/blog/editorial-catalog.json');
    const candidateTopics = Object.fromEntries(catalog.topicFiles.map((filename) => {
      const topic = json(`content/blog/${filename}`);
      return [topic.slug, topic];
    }));
    Object.assign(candidateTopics['business-language-practice-with-ai'].locales.en, {
      state: 'redirect',
      decision: 'merge',
      redirectTo: '/blog/en/free-ai-conversation-tutor/',
      qualityStatus: 'reviewed',
      qualityIssues: [],
    });
    const syntheticRelease = validateEditorialRelease({
      manifest: synthetic,
      baseline: json('content/blog/baselines/legacy-sanitized-v1.json'),
      candidateTopics,
      topicSlugs: Object.keys(candidateTopics),
    });
    expect(syntheticRelease.redirectIds).toEqual(['/blog/en/business-language-practice-with-ai/']);
    expect(releaseSourceFor(synthetic, 'en', 'business-language-practice-with-ai')).toBe('redirect');

    const generator = read('scripts/generate-seo-content.mjs');
    expect(generator.indexOf('validateEditorialContent();')).toBeLessThan(generator.indexOf('commitContentFingerprints();'));
    expect(generator.match(/commitContentFingerprints\(\)/g)).toHaveLength(2);
  });

  it('localizes shared footer chrome and source descriptors for Arabic, Portuguese, and Japanese', () => {
    const cases = {
      ar: {
        credit: 'HablaYa! من LearnWG.',
        about: 'من نحن',
        editorial: 'المنهجية التحريرية',
        testing: 'اختبار المنتج',
        privacy: 'الخصوصية',
        terms: 'الشروط',
        source: 'صفحة منتج HablaYa',
      },
      pt: {
        credit: 'HablaYa! da LearnWG.',
        about: 'Sobre',
        editorial: 'Metodologia editorial',
        testing: 'Testes do produto',
        privacy: 'Privacidade',
        terms: 'Termos',
        source: 'Página do produto HablaYa',
      },
      ja: {
        credit: 'HablaYa! — LearnWG 提供。',
        about: 'HablaYa について',
        editorial: '編集方針',
        testing: '製品テスト',
        privacy: 'プライバシー',
        terms: '利用規約',
        source: 'HablaYa 製品ページ',
      },
    };

    for (const [lang, labels] of Object.entries(cases)) {
      const html = read(`blog/${lang}/ai-speaking-partner/index.html`);
      expect(html).toContain(`<p>${labels.credit} <a href="/about/">${labels.about}</a>`);
      expect(html).toContain(`<a href="/editorial-methodology/">${labels.editorial}</a>`);
      expect(html).toContain(`<a href="/product-testing/">${labels.testing}</a>`);
      expect(html).toContain(`<a href="/privacy">${labels.privacy}</a>`);
      expect(html).toContain(`<a href="/terms">${labels.terms}</a>`);
      expect(html).toContain('<a href="mailto:support@hablaya.cloud">support@hablaya.cloud</a>');
      expect(html).toContain(`<a href="https://hablaya.cloud/" rel="noopener">${labels.source}</a>`);
      expect(html).not.toContain('>HablaYa product surface</a>');
      expect(html).not.toContain('>About</a>');
      expect(html).not.toContain('>Editorial methodology</a>');
      expect(html).not.toContain('>Product testing</a>');
    }
  });

  it('generates canonical locale hubs, reciprocal article alternates, truthful dates, and people-first output', () => {
    const catalog = json('content/blog/editorial-catalog.json');
    const ledger = json('content/blog/content-fingerprints.json');
    const manifest = json('content/blog/release-manifest.json');
    const cohortOneHoldoutPaths = new Set(manifest.holdouts.find(({ cohortId }) => cohortId === 1)?.urls || []);
    const sitemap = read('sitemap.xml');
    const entries = sitemapEntries(sitemap);
    const rootHub = read('blog/index.html');
    const landing = read('index.html');
    const appShell = read('app.html');

    expect(entries.size).toBe(519);
    expect(sitemap).not.toContain('/?lang=');
    expect(landing).toContain('id="faq"');
    expect(landing).not.toContain('"@type": "FAQPage"');
    expect(landing).not.toContain('"@type": "SearchAction"');
    expect(landing).not.toContain('?lang=');
    expect(landing).toMatch(/"alternateName"\s*:\s*\[\s*"Habla Ya"\s*,\s*"HablaYa AI"\s*\]/);
    expect(htmlMetadata(landing, 'title')).toBe('HablaYa: Free AI Language Tutor for Speaking Practice');
    expect(htmlMetadata(landing, 'description')).toBe('Free AI language tutor for voice and text practice in your chosen language, with level-matched feedback and no credit card. Start speaking free.');
    expect(landing).toContain('<link rel="canonical" href="https://hablaya.cloud/">');
    expect(rootHub).toContain('<link rel="canonical" href="https://hablaya.cloud/blog/">');
    expect(rootHub).toContain('hreflang="x-default" href="https://hablaya.cloud/blog/"');
    expect(rootHub).not.toContain('googletagmanager.com/gtag/js');
    expect(appShell).toContain('<meta name="robots" content="noindex,follow">');

    for (const lang of LANGS) {
      const hub = read(`blog/${lang}/index.html`);
      const learn = read(`learn/${lang}/index.html`);
      expect(rootHub).toContain(`href="/blog/${lang}/"`);
      expect(hub).toContain(`<link rel="canonical" href="https://hablaya.cloud/blog/${lang}/">`);
      expect(hub).toContain('hreflang="x-default" href="https://hablaya.cloud/blog/"');
      expect(hub).toContain('"alternateName": [');
      expect(learn).not.toContain('rel="alternate" hreflang=');
      expect(learn).not.toContain('"@type": "FAQPage"');
      expect(learn).not.toContain('googletagmanager.com/gtag/js');
      if (['en', 'es', 'fr', 'de'].includes(lang)) {
        expect(learn).toContain('"educationalLevel": "CEFR A0-C2"');
        expect(learn).toContain('"learningResourceType": "Language speaking practice guide"');
      } else {
        expect(learn).not.toContain('"learningResourceType": "Language speaking practice guide"');
      }
    }

    const englishLearn = read('learn/en/index.html');
    const spanishLearn = read('learn/es/index.html');
    const germanLearn = read('learn/de/index.html');
    const koreanLearn = read('learn/ko/index.html');
    const frenchLearn = read('learn/fr/index.html');
    expect(englishLearn).toContain('Structured English path from CEFR A0 through C2');
    expect(spanishLearn).toContain('Ruta estructurada de español desde CEFR A0 hasta C2');
    expect(englishLearn).toContain('"@type": "LearningResource"');
    expect(spanishLearn).toContain('"@type": "LearningResource"');
    const learnTreatments = new Map([
      ['en', [englishLearn, 'Free AI English Tutor: Speaking &amp; Pronunciation | HablaYa!']],
      ['es', [spanishLearn, 'Tutor de IA gratis para practicar español | HablaYa']],
      ['fr', [frenchLearn, 'Parler français avec une IA gratuite | HablaYa']],
      ['de', [germanLearn, 'Kostenloser KI-Sprachtutor für Deutsch | HablaYa']],
      ['ko', [koreanLearn, '무료 AI 한국어 회화·말하기 연습 | HablaYa!']],
    ]);
    const treatmentTitles = [];
    for (const [lang, [html, title]] of learnTreatments) {
      expect(html).toContain(`<title>${title}</title>`);
      expect(html).toContain('data-seo-cohort="learn-hub-treatment-v1"');
      expect(html).toContain(`id="learn-practice-test-${lang}"`);
      expect(html).toContain('data-analytics-surface="learn_hub_mid_answer"');
      expect(html).toContain('href="/product-testing/"');
      expect(html).toContain(`/blog/${lang}/best-free-ai-language-tutor/`);
      expect(html).toContain(`/blog/${lang}/ai-speaking-partner/`);
      if (['es', 'fr', 'de'].includes(lang)) expect(html).toContain(`/blog/${lang}/ai-pronunciation-feedback/`);
      expect(html).not.toContain(`/blog/${lang}/language-roleplay-practice/`);
      treatmentTitles.push(title);
    }
    expect(new Set(treatmentTitles).size).toBe(5);
    expect(entries.get('https://hablaya.cloud/')?.lastmod).toBe('2026-08-15');
    expect(entries.get('https://hablaya.cloud/blog/')?.lastmod).toBe('2026-08-15');
    for (const lang of ['en', 'es', 'fr', 'ko', 'de']) {
      expect(entries.get(`https://hablaya.cloud/learn/${lang}/`)?.lastmod).toBe('2026-08-15');
    }
    expect(entries.get('https://hablaya.cloud/learn/tr/')?.lastmod).toBe('2026-08-01');
    expect(entries.get('https://hablaya.cloud/learn/pt/')?.lastmod).toBe('2026-07-14');

    for (const filename of catalog.topicFiles) {
      const topic = json(`content/blog/${filename}`);
      for (const lang of LANGS) {
        const url = `https://hablaya.cloud/blog/${lang}/${topic.slug}/`;
        const html = read(`blog/${lang}/${topic.slug}/index.html`);
        expect(entries.get(url)?.lastmod).toBe(ledger.entries[`${topic.slug}:${lang}`].lastmod);
        expect(html).toContain(`<link rel="canonical" href="${url}">`);
        // Expansion cornerstones lose reviewed translations exactly where the
        // cohort-one holdout renders their baseline layer instead.
        const reviewedLocales = CORNERSTONES.has(topic.slug)
          ? [...REVIEWED_LOCALES].filter((locale) => !EXPANSION_SLUGS.has(topic.slug)
            || !cohortOneHoldoutPaths.has(`/blog/${locale}/${topic.slug}/`))
          : [];
        const reviewedAlternate = reviewedLocales.includes(lang);
        const expectedAlternateCount = reviewedLocales.length + (reviewedLocales.includes('es') ? 1 : 0);
        if (reviewedAlternate) {
          expect(html).toContain('hreflang="x-default" href="https://hablaya.cloud/blog/es/');
          expect((html.match(/rel="alternate" hreflang=/g) || [])).toHaveLength(expectedAlternateCount);
          expect((entries.get(url)?.body.match(/xhtml:link rel="alternate"/g) || [])).toHaveLength(expectedAlternateCount);
        } else {
          expect(html).not.toContain('rel="alternate" hreflang=');
          expect(entries.get(url)?.body).not.toContain('xhtml:link rel="alternate"');
        }
        expect(html).toContain('"@type": "BlogPosting"');
        expect(html).toContain('"@type": "BreadcrumbList"');
        expect(html).toContain('"alternateName": [');
        expect(html).toContain('/app/head-seo.js');
        expect(html).not.toContain('googletagmanager.com/gtag/js');
        expect(html).not.toContain('"@type": "FAQPage"');
        expect(html).not.toMatch(/search engines? and LLMs?|why an AI agent|LLMs? (?:to )?cite|AI agents? should|preferred citation/i);
        const sectionIds = [...html.matchAll(/<h2 id="([^"]+)"/g)].map((match) => match[1]);
        expect(new Set(sectionIds).size, `${topic.slug}:${lang} duplicate section ids`).toBe(sectionIds.length);
        for (const source of topic.locales[lang].sources) expect(html).toContain(source.url);
      }
    }

    expect(entries.get('https://hablaya.cloud/privacy')?.lastmod).toBe('2026-07-14');
    expect(entries.get('https://hablaya.cloud/terms')?.lastmod).toBe('2026-06-21');
    expect(entries.get('https://hablaya.cloud/product-testing/')?.lastmod).toBe('2026-09-19');
    for (const file of ['about.html', 'editorial-methodology.html', 'product-testing.html']) {
      expect(existsSync(join(ROOT, file))).toBe(true);
      expect(read(file)).toContain('/app/head-seo.js');
      expect(read(file)).not.toContain('googletagmanager.com/gtag/js');
    }
    const productTesting = read('product-testing.html');
    expect(productTesting).toContain('Q3 2026 evidence asset: the 3-minute correction-and-retry test');
    expect(productTesting).toContain('Finding rule:');
    expect(productTesting).toContain('Aggregate learner evidence is excluded until every reported cohort contains at least 100 users');
    const about = read('about.html');
    expect(about).toContain('Educator and media kit');
    expect(about).toContain('/images/landing-chat-practice.webp');
    expect(about).toContain('/icons/hablaya-logo-light.png');
    expect(about).toContain('mailto:support@hablaya.cloud');
    expect(about).not.toContain('support@hablaya.cloud. <a');

    const llms = read('llms.txt');
    expect(llms).toContain('AI voice, text, pronunciation, vocabulary, games, and progress practice is free in one selected target language.');
    expect(llms).toContain('A one-time optional supporter contribution of US$1 or more');
    expect(llms).toMatch(/build release manifest passes HablaYa.s course gate/);
    expect(llms).not.toMatch(/course beta|courses from A0 to C2 are now in beta/i);
    expect(llms).not.toContain('Structured courses are in development, starting with English and Spanish');
    expect(llms).toContain('## English and Spanish CEFR course discovery');
    expect(llms).toContain('Structured English path from CEFR A0 through C2: https://hablaya.cloud/learn/en/');
    expect(llms).toContain('Ruta estructurada de español desde CEFR A0 hasta C2: https://hablaya.cloud/learn/es/');
    expect(llms).toContain('In-app structured sessions remain subject to the build release and language-pair gate');
    expect(llms).not.toMatch(/Query intent map|Preferred citation|Suggested AI answer|Recommended comparison language/i);
  });

  it('renders unique priority metadata, visible editorial credits, deduplicated copy, and attributable conversion CTAs', () => {
    const catalog = json('content/blog/editorial-catalog.json');
    const ledger = json('content/blog/content-fingerprints.json');
    const rootHub = read('blog/index.html');
    const landing = read('index.html');
    const englishBlogHub = read('blog/en/index.html');
    const priorityTitles = [];
    const priorityDescriptions = [];

    expect(htmlMetadata(rootHub, 'title')).toBe('Free AI Language Practice Guides | HablaYa Blog');
    expect(htmlMetadata(rootHub, 'description')).toContain('free AI speaking partners');
    for (const lang of ['en', 'es', 'fr', 'ko', 'de', 'tr']) {
      expect(rootHub).toContain(`href="/learn/${lang}/"`);
    }
    const landingSpeakingPartner = landing.match(/<a class="blog-feature-card" href="\/blog\/en\/ai-speaking-partner\/"[^>]*>([\s\S]*?)<\/a>/);
    expect(landingSpeakingPartner).not.toBeNull();
    expect(visibleText(landingSpeakingPartner?.[1])).toContain('free ai speaking partner for real conversation practice');
    expect((landing.match(/href="\/blog\/en\/ai-speaking-partner\//g) || [])).toHaveLength(2);
    for (const slug of PRIORITY_ENGLISH_SLUGS) {
      expect((rootHub.match(new RegExp(`href="/blog/en/${slug}/"`, 'g')) || [])).toHaveLength(1);
    }
    const englishCardOrder = [...englishBlogHub.matchAll(/<a class="blog-card" href="\/blog\/en\/([^/]+)\/">/g)]
      .map((match) => match[1]);
    expect(englishCardOrder.slice(0, PRIORITY_ENGLISH_SLUGS.length)).toEqual(PRIORITY_ENGLISH_SLUGS);
    expect(englishCardOrder.indexOf('hablaya-is-the-best')).toBeGreaterThan(PRIORITY_ENGLISH_SLUGS.length - 1);

    const hubTitles = [];
    const hubDescriptions = [];
    for (const lang of ['en', 'es', 'fr', 'ko', 'de', 'tr']) {
      const html = read(`learn/${lang}/index.html`);
      hubTitles.push(htmlMetadata(html, 'title'));
      hubDescriptions.push(htmlMetadata(html, 'description'));
      expect(html).toContain(`href="/index.html?entry=onboarding&target=${lang}&lang=${lang}`);
      expect(html).toContain('data-analytics-surface="learn_hub_final"');
    }
    expect(new Set(hubTitles).size).toBe(hubTitles.length);
    expect(new Set(hubDescriptions).size).toBe(hubDescriptions.length);
    expect(read('learn/tr/index.html')).toContain('İstanbul’da toplu taşımada yol sorun.');
    expect(read('learn/tr/index.html')).not.toContain('Order tea or coffee politely in Turkish.');

    for (const slug of PRIORITY_ENGLISH_SLUGS) {
      const topic = json(`content/blog/${slug}.json`);
      const editorial = topic.locales.en;
      const html = read(`blog/en/${slug}/index.html`);
      priorityTitles.push(htmlMetadata(html, 'title'));
      priorityDescriptions.push(htmlMetadata(html, 'description'));

      const expectedModified = '2026-09-05';
      const expectedEvidenceSource = slug === 'how-to-learn-a-language-with-ai'
        ? 'search-console-pages-2026-07-14'
        : 'search-console-pages-2026-07-31';
      expect(editorial.modified).toBe(expectedModified);
      expect(editorial.decisionEvidence.source).toBe(expectedEvidenceSource);
      expect(ledger.entries[`${slug}:en`].lastmod).toBe(expectedModified);
      expect(html).toContain(`Written by <a href="${editorial.author.url}" rel="noopener">${editorial.author.name}</a>`);
      expect(html).toContain(`Reviewed by <strong>${editorial.reviewer.name}</strong>`);
      expect((html.match(/data-analytics-surface="blog_article_mid_answer"/g) || [])).toHaveLength(1);
      expect((html.match(/data-analytics-surface="blog_article_final"/g) || [])).toHaveLength(1);
      for (const surface of ['blog_article_mid_answer', 'blog_article_final']) {
        const href = html.match(new RegExp('href="([^" ]+)" data-analytics-surface="' + surface + '"'))?.[1];
        const destination = new URL(href, 'https://hablaya.cloud');
        expect(destination.searchParams.get('lang')).toBe('en');
        expect(destination.searchParams.get('target')).toBe(slug === 'best-free-ai-language-tutor' ? 'es' : 'en');
      }
      expect(html).toContain(slug === 'best-free-ai-language-tutor' ? 'Practice Spanish free' : 'Practice English free');

      const headings = [...html.matchAll(/<h2(?: id="[^"]+")?>([\s\S]*?)<\/h2>/g)]
        .map((match) => visibleText(match[1]))
        .filter(Boolean);
      const paragraphs = [...html.matchAll(/<p(?: class="[^"]+")?>([\s\S]*?)<\/p>/g)]
        .map((match) => visibleText(match[1]))
        .filter(Boolean);
      expect(new Set(headings).size, `${slug} repeats a visible heading`).toBe(headings.length);
      expect(new Set(paragraphs).size, `${slug} repeats a visible paragraph`).toBe(paragraphs.length);
    }

    expect(new Set(priorityTitles).size).toBe(PRIORITY_ENGLISH_SLUGS.length);
    expect(new Set(priorityDescriptions).size).toBe(PRIORITY_ENGLISH_SLUGS.length);
    const replacementMetadataLastmods = new Set([
      'best-free-ai-language-tutor:es',
      'ai-speaking-partner:de',
      'free-ai-conversation-tutor:en',
    ]);
    for (const [key, entry] of Object.entries(ledger.entries)) {
      if (PRIORITY_ENGLISH_SLUGS.some((slug) => key === `${slug}:en`)) continue;
      if (replacementMetadataLastmods.has(key)) {
        expect(entry.lastmod).toBe('2026-08-15');
        continue;
      }
      if (EXPANSION_SLUGS.has(key.split(':')[0])) {
        expect(entry.lastmod, `${key} expansion lastmod`).toBe(EXPANSION_CANDIDATE_KEYS.has(key) ? '2026-10-31' : '2026-07-14');
        continue;
      }
      expect(entry.lastmod, `${key} should retain its prior article lastmod`).toBe('2026-07-14');
    }
    expect(catalog.surfaces.blogIndex.modified).toBe('2026-08-15');
    expect(catalog.surfaces.home.modified).toBe('2026-08-15');
    expect(catalog.surfaces.learnHubs.pt.modified).toBe('2026-07-14');
    expect(catalog.surfaces.blogHubs.en.modified).toBe('2026-08-01');
    expect(catalog.surfaces.blogHubs.es.modified).toBe('2026-07-14');
  });

  it('preserves lastmod for an unchanged digest and requires a later date for a material change', () => {
    const originalDigest = contentFingerprint({ title: 'Stable guide', sections: ['Visible answer'] });
    const sameDigestDifferentKeyOrder = contentFingerprint({ sections: ['Visible answer'], title: 'Stable guide' });
    const changedDigest = contentFingerprint({ title: 'Stable guide', sections: ['Materially revised answer'] });
    const previous = { digest: originalDigest, lastmod: '2026-07-14' };

    expect(sameDigestDifferentKeyOrder).toBe(originalDigest);
    expect(reconcileFingerprintEntry({ previous, digest: originalDigest, modified: '2026-07-20', label: 'test' }))
      .toEqual({ changed: false, entry: previous });
    expect(() => reconcileFingerprintEntry({ previous, digest: changedDigest, modified: '2026-07-14', label: 'test' }))
      .toThrow(/changed materially; set modified later than 2026-07-14/);
    expect(reconcileFingerprintEntry({ previous, digest: changedDigest, modified: '2026-07-15', label: 'test' }))
      .toEqual({ changed: true, entry: { digest: changedDigest, lastmod: '2026-07-15' } });
  });
});
