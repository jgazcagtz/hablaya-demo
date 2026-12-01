import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { editorialBaselineHash } from './lib/editorial-release.mjs';

const ROOT = process.cwd();
const version = process.argv[2];
if (!/^[a-z0-9-]+$/.test(version || '')) {
  throw new Error('Usage: node scripts/create-editorial-baseline.mjs <version>');
}

const decodeHtml = (value) => String(value || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'")
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/\s+/g, ' ')
  .trim();

const corruptText = (value) => /\p{L}\?+\p{L}/u.test(String(value || ''))
  || /\uFFFD/.test(String(value || ''))
  || /(?:\u00c3[\u0080-\u00bf]|\u00c2[\u0080-\u00bf]|\u00e2[\u20ac\u2122\u0153\u017e\u2020\u2021\u201c\u201d\u2013\u2014]|\u00f0\u0178)/u.test(String(value || ''));
const machineTargeted = (value) => /search engines? and LLMs?|why an AI agent|LLMs? (?:to )?cite|AI agents? should|preferred citation/i.test(String(value || ''));
const usable = (value) => typeof value === 'string' && value.trim() && !corruptText(value) && !machineTargeted(value);
const cleanOr = (value, ...fallbacks) => [value, ...fallbacks].find(usable) || '';
const FALLBACK_FIELDS = ['title', 'description', 'answer', 'searchIntent', 'practicePrompt', 'takeaways', 'examples', 'sections', 'faq'];

function getPath(value, path) {
  return String(path).split('.').reduce((current, part) => current?.[/^\d+$/.test(part) ? Number(part) : part], value);
}

function repairId({ slug, locale, path }) {
  return `${slug}:${locale}:${path}`;
}

function mapStrings(value, transform) {
  if (typeof value === 'string') return transform(value);
  if (Array.isArray(value)) return value.map((entry) => mapStrings(entry, transform));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mapStrings(entry, transform)]));
  }
  return value;
}

function applyTokenReplacements(value, replacements = {}) {
  return mapStrings(value, (text) => Object.entries(replacements)
    .reduce((output, [from, to]) => output.split(from).join(to), text));
}

function expandRepairGroups(contract, topicSlugs) {
  const allTopicSlugs = [...topicSlugs].sort();
  if (JSON.stringify([...(contract.topicSets?.all || [])].sort()) !== JSON.stringify(allTopicSlugs)) {
    throw new Error('[seo] explicit repair contract all-topic set does not match the frozen catalog');
  }
  const repairs = [];
  const groupIds = new Set();
  for (const group of contract.repairGroups || []) {
    if (!String(group.id || '').trim() || groupIds.has(group.id)) throw new Error('[seo] repair group ids must be unique');
    groupIds.add(group.id);
    const slugs = contract.topicSets?.[group.topicSet];
    if (!Array.isArray(slugs) || !slugs.length || !Array.isArray(group.locales) || !group.locales.length) {
      throw new Error(`[seo] invalid explicit repair group ${group.id}`);
    }
    for (const slug of slugs) {
      for (const locale of group.locales) repairs.push({ ...group, slug, locale });
    }
  }
  return repairs;
}

function substantiveFieldUsable(field, value) {
  if (['title', 'description', 'answer', 'searchIntent', 'practicePrompt'].includes(field)) return usable(value);
  if (field === 'takeaways') return Array.isArray(value) && value.length >= 3 && value.every(usable);
  if (field === 'examples') return Array.isArray(value) && value.length >= 2 && value.every(usable);
  if (field === 'sections') return Array.isArray(value) && value.length >= 3
    && value.every((entry) => usable(entry?.title) && usable(entry?.body)
      && (entry.bullets || []).every(usable));
  if (field === 'faq') return Array.isArray(value) && value.length >= 1
    && value.every((entry) => Array.isArray(entry) && entry.length >= 2 && entry.every(usable));
  return false;
}

function repairRequiredPaths(topic) {
  const english = topic.locales.en;
  const spanish = topic.locales.es;
  const matches = [];
  for (const [locale, localized] of Object.entries(topic.locales)) {
    for (const field of FALLBACK_FIELDS) {
      const serialized = JSON.stringify(localized[field]);
      const exactFallback = locale !== 'en' && (serialized === JSON.stringify(english[field])
        || (locale !== 'es' && serialized === JSON.stringify(spanish[field])));
      if (!substantiveFieldUsable(field, localized[field]) || exactFallback) {
        matches.push(`${topic.slug}:${locale}:${field}`);
      }
    }
  }
  return matches.sort();
}

function applyLocalizedMetadataHygiene(baselineTopic, candidate, provenance) {
  const english = baselineTopic.locales.en;
  const spanish = baselineTopic.locales.es;
  for (const [locale, localized] of Object.entries(baselineTopic.locales)) {
    const cjk = ['ja', 'zh', 'ko'].includes(locale);
    const limits = { title: cjk ? 60 : 80, description: cjk ? 140 : 200 };
    for (const field of ['title', 'description']) {
      const exactFallback = locale !== 'en' && (localized[field] === english[field]
        || (locale !== 'es' && localized[field] === spanish[field]));
      const reason = !usable(localized[field])
        ? 'corrupt-or-empty'
        : exactFallback
          ? 'exact-language-fallback'
          : localized[field].length > limits[field]
            ? 'hard-limit'
            : '';
      if (!reason) continue;
      const replacement = candidate.locales[locale]?.[field];
      const candidateFallback = locale !== 'en' && (replacement === candidate.locales.en?.[field]
        || (locale !== 'es' && replacement === candidate.locales.es?.[field]));
      if (!usable(replacement) || candidateFallback || replacement.length > limits[field]) {
        throw new Error(`[seo] no safe localized metadata hygiene value for ${candidate.slug}:${locale}:${field}`);
      }
      localized[field] = replacement;
      if (field === 'title') localized.query = replacement;
      provenance.push({
        slug: candidate.slug,
        locale,
        path: field,
        source: 'candidate-localized-metadata',
        classification: 'localized-metadata-hygiene',
        reason,
      });
    }
  }
}

function matchRequired(html, expression, label) {
  const match = html.match(expression);
  if (!match) throw new Error(`[seo] HEAD baseline is missing ${label}`);
  return decodeHtml(match[1]);
}

function section(html, id) {
  const match = html.match(new RegExp(`<h2 id="${id}">([\\s\\S]*?)<\\/h2>\\s*<p>([\\s\\S]*?)<\\/p>(?:\\s*<ul>([\\s\\S]*?)<\\/ul>)?`));
  if (!match) return null;
  return {
    id,
    title: decodeHtml(match[1]),
    body: decodeHtml(match[2]),
    bullets: [...String(match[3] || '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((item) => decodeHtml(item[1])),
  };
}

function firstFaq(html) {
  const faqRegion = html.match(/<h2>FAQ<\/h2>([\s\S]*?)<div class="blog-cta">/)?.[1] || '';
  const match = faqRegion.match(/<details>\s*<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/);
  return match ? [[decodeHtml(match[1]), decodeHtml(match[2])]] : [];
}

function legacyLocaleFromHead({ html, current, slug, locale }) {
  const answerSection = section(html, 'ai-search-answer');
  const searchSection = section(html, 'search-intent') || section(html, 'why-it-matters');
  const howSection = section(html, 'how-to-use-hablaya');
  const comparisonSection = section(html, 'honest-comparison');
  const startSection = section(html, 'start-free');
  const sections = [searchSection, howSection, comparisonSection || startSection].filter(Boolean);
  if (!answerSection || sections.length < 3) {
    throw new Error(`[seo] cannot reconstruct safe HEAD baseline sections for ${slug}:${locale}`);
  }
  const prompt = matchRequired(html, /<section class="blog-practice-prompt"[\s\S]*?<p>([\s\S]*?)<\/p>/, `${slug}:${locale} practice prompt`);
  const examples = (howSection?.bullets || []).slice(0, 2);
  const datePublished = matchRequired(html, /"datePublished"\s*:\s*"(\d{4}-\d{2}-\d{2})T/, `${slug}:${locale} datePublished`);
  const dateModified = html.match(/"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})T/)?.[1] || datePublished;
  const rawSections = sections.map((entry) => ({ ...entry, bullets: entry.bullets || [] }));
  const faq = firstFaq(html);
  const headTitle = cleanOr(matchRequired(html, /<h1>([\s\S]*?)<\/h1>/, `${slug}:${locale} h1`));
  const headDescription = cleanOr(matchRequired(html, /<meta name="description" content="([\s\S]*?)">/, `${slug}:${locale} description`));
  return {
    ...current,
    state: 'published',
    published: datePublished,
    modified: dateModified,
    query: headTitle,
    title: headTitle,
    description: headDescription,
    answer: answerSection.body,
    searchIntent: searchSection.body,
    practicePrompt: prompt,
    takeaways: answerSection.bullets,
    examples,
    sections: rawSections,
    faq,
  };
}

function applyExplicitFallbackRepairs(baselineTopic, repairs, appliedRepairs, detectedFallbacks, tokenMaps) {
  const detected = repairRequiredPaths(baselineTopic);
  detectedFallbacks.push(...detected);
  const declared = repairs.map(repairId).sort();
  const missingDetectedRepair = declared.filter((id) => !detected.includes(id));
  if (missingDetectedRepair.length) {
    throw new Error(`[seo] explicit repairs do not correspond to a legacy fallback: ${missingDetectedRepair.join(', ')}`);
  }
  for (const repair of repairs) {
    const locale = baselineTopic.locales[repair.locale];
    if (!locale || !FALLBACK_FIELDS.includes(repair.path)) {
      throw new Error(`[seo] invalid legacy fallback repair ${repairId(repair)}`);
    }
    const replacements = tokenMaps?.[repair.locale] || {};
    if (repair.operation === 'localized-token-replacements') {
      locale[repair.path] = applyTokenReplacements(locale[repair.path], replacements);
    } else {
      const values = repair.sourcePaths.map((path) => applyTokenReplacements(getPath(locale, path), replacements));
      const fallbackSourceValues = repair.sourcePaths.flatMap((path) => [
        repair.locale === 'en' ? null : getPath(baselineTopic.locales.en, path),
        ['en', 'es'].includes(repair.locale) ? null : getPath(baselineTopic.locales.es, path),
      ]).filter((value) => typeof value === 'string');
      if (!values.length || values.some((value) => !usable(value) || fallbackSourceValues.includes(value))) {
        throw new Error(`[seo] legacy fallback repair ${repairId(repair)} has no exact same-locale legacy source`);
      }
      if (repair.operation === 'faq-from-local-section') locale[repair.path] = [[values[0], values[1]]];
      else if (repair.operation === 'array-from-local-fields') locale[repair.path] = values;
      else throw new Error(`[seo] unsupported explicit repair operation ${repair.operation}`);
    }
    if (!substantiveFieldUsable(repair.path, locale[repair.path])) {
      throw new Error(`[seo] explicit repair ${repairId(repair)} did not produce a usable field`);
    }
    appliedRepairs.push({ ...repair });
  }
}

function applyPortugueseOrthographyRepairs(baselineTopic) {
  baselineTopic.locales.pt = mapStrings(baselineTopic.locales.pt, (value) => value
    .replace(/\brotina diaria\b/gi, 'rotina diária')
    .replace(/\bconfianca\b/gi, 'confiança')
    .replace(/\bproxima\b/gi, 'próxima')
    .replace(/\bgratis\b/gi, 'grátis')
    .replace(/\bDuolingo e útil\b/g, 'Duolingo é útil')
    .replace(/\btecnica de shadowing\b/gi, 'técnica de shadowing')
    .replace(/\ba pratica\b/gi, 'a prática')
    .replace(/\bde pratica\b/gi, 'de prática')
    .replace(/\bpara pratica\b/gi, 'para prática')
    .replace(/\bpratica diaria\b/gi, 'prática diária'));
}

const catalog = JSON.parse(await readFile(join(ROOT, 'content', 'blog', 'editorial-catalog.json'), 'utf8'));
const repairsFile = `baselines/${version}-repairs.json`;
const repairsContract = JSON.parse(await readFile(join(ROOT, 'content', 'blog', ...repairsFile.split('/')), 'utf8'));
if (repairsContract.schemaVersion !== 1 || repairsContract.baselineVersion !== version
  || !/^[0-9a-f]{40}$/.test(repairsContract.sourceCommit || '') || !Array.isArray(repairsContract.repairGroups)) {
  throw new Error(`[seo] invalid explicit repair contract ${repairsFile}`);
}
const sourceCommit = repairsContract.sourceCommit;
execFileSync('git', ['cat-file', '-e', `${sourceCommit}^{commit}`], { cwd: ROOT, stdio: 'ignore' });
const expandedRepairs = expandRepairGroups(repairsContract, catalog.topicFiles.map((file) => file.replace(/\.json$/, '')));
const repairsBySlug = Map.groupBy(expandedRepairs, (repair) => repair.slug);
const duplicateRepairIds = expandedRepairs.map(repairId)
  .filter((id, index, all) => all.indexOf(id) !== index);
if (duplicateRepairIds.length) throw new Error(`[seo] duplicate explicit repair ids: ${duplicateRepairIds.join(', ')}`);
const topics = {};
const sourceHtmlHashes = {};
const appliedRepairs = [];
const detectedFallbacks = [];
const localizedMetadataHygiene = [];
for (const filename of catalog.topicFiles) {
  const candidate = JSON.parse(await readFile(join(ROOT, 'content', 'blog', filename), 'utf8'));
  const baselineTopic = { ...candidate, state: 'published', locales: {} };
  for (const [locale, current] of Object.entries(candidate.locales)) {
    const relativePath = `blog/${locale}/${candidate.slug}/index.html`;
    const html = execFileSync('git', ['show', `${sourceCommit}:${relativePath}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    sourceHtmlHashes[relativePath] = createHash('sha256').update(html.replace(/\r\n/g, '\n')).digest('hex');
    baselineTopic.locales[locale] = legacyLocaleFromHead({ html, current, slug: candidate.slug, locale });
  }
  applyLocalizedMetadataHygiene(baselineTopic, candidate, localizedMetadataHygiene);
  applyExplicitFallbackRepairs(
    baselineTopic,
    repairsBySlug.get(candidate.slug) || [],
    appliedRepairs,
    detectedFallbacks,
    repairsContract.localizedTokenReplacements,
  );
  applyPortugueseOrthographyRepairs(baselineTopic);
  topics[candidate.slug] = baselineTopic;
}
if (JSON.stringify(appliedRepairs.map(repairId).sort()) !== JSON.stringify(expandedRepairs.map(repairId).sort())) {
  throw new Error('[seo] one or more explicit legacy fallback repairs were not consumed');
}
const undeclaredFallbacks = detectedFallbacks.filter((id) => !expandedRepairs.some((repair) => repairId(repair) === id));
if (undeclaredFallbacks.length) {
  throw new Error(`[seo] undeclared exact-language fallbacks remain in the pinned legacy corpus (${undeclaredFallbacks.length}): ${undeclaredFallbacks.join(', ')}`);
}

const snapshot = {
  schemaVersion: 1,
  baselineVersion: version,
  capturedDate: '2026-07-14',
  sourceCommit,
  repairsFile,
  appliedRepairs,
  localizedMetadataHygiene,
  purpose: 'Hash-locked legacy article copy reconstructed from the served HTML at sourceCommit, with machine-targeted sections excluded. New global chrome, analytics, schema and localization hygiene still apply.',
  hygieneTransforms: [
    'Remove direct analytics loaders and machine-targeted sections.',
    'Render current canonical, schema, localized shared chrome and descriptive source labels.',
    'Replace only the explicitly versioned exact-language fallbacks with learner-visible fields from the same legacy locale.',
    'Keep substantive legacy answer, intent, practice, comparison and FAQ copy until a reviewed candidate is released.'
  ],
  sourceHtmlHashes,
  topics,
};
const baselineDirectory = join(ROOT, 'content', 'blog', 'baselines');
await mkdir(baselineDirectory, { recursive: true });
const output = join(baselineDirectory, `${version}.json`);
await writeFile(output, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
console.log(`[seo] baseline ${version} ${editorialBaselineHash(topics)} from ${sourceCommit}`);
