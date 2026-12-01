function normalize(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeEditorialVariablePattern(value, variables = []) {
  let output = normalize(value);
  const normalizedVariables = variables
    .map(normalize)
    .filter((entry) => entry.length >= 3)
    .sort((left, right) => right.length - left.length);
  for (const variable of normalizedVariables) output = output.split(variable).join(' editorialvariable ');
  return output.replace(/\b\d+\b/g, ' number ').replace(/\s+/g, ' ').trim();
}

export function learnerVisibleFieldEntries(locale) {
  const entries = [];
  const add = (path, value) => {
    if (typeof value === 'string') entries.push([path, value]);
  };
  for (const field of ['query', 'title', 'description', 'answer', 'searchIntent', 'practicePrompt']) add(field, locale?.[field]);
  for (const [index, value] of (locale?.takeaways || []).entries()) add(`takeaways.${index}`, value);
  for (const [index, value] of (locale?.examples || []).entries()) add(`examples.${index}`, value);
  for (const [index, section] of (locale?.sections || []).entries()) {
    add(`sections.${index}.title`, section.title);
    add(`sections.${index}.body`, section.body);
    for (const [bulletIndex, value] of (section.bullets || []).entries()) add(`sections.${index}.bullets.${bulletIndex}`, value);
  }
  for (const [index, faq] of (locale?.faq || []).entries()) {
    add(`faq.${index}.question`, faq?.[0]);
    add(`faq.${index}.answer`, faq?.[1]);
  }
  for (const [index, source] of (locale?.sources || []).entries()) add(`sources.${index}.title`, source.title);
  return entries;
}

export function normalizedEditorialStructure(locale) {
  // Query and title are the intentional per-topic substitutions. Description
  // and answer must remain in the normalized corpus; treating them as
  // variables would replace each whole field with `editorialvariable` and let
  // query-swapped boilerplate in the two most important fields evade the gate.
  const variables = [locale.query, locale.title];
  return Object.fromEntries(learnerVisibleFieldEntries(locale)
    .filter(([, value]) => typeof value === 'string' && value.trim())
    .map(([field, value]) => [field, normalizeEditorialVariablePattern(value, variables)]));
}

function shingles(value, width = 3) {
  const tokens = normalize(value).split(' ').filter(Boolean);
  if (tokens.length < width) return new Set(tokens);
  return new Set(tokens.slice(0, tokens.length - width + 1).map((_, index) => tokens.slice(index, index + width).join(' ')));
}

export function editorialStructuralSimilarity(left, right) {
  const leftVariables = [left.query, left.title];
  const rightVariables = [right.query, right.title];
  const serialize = (locale, variables) => learnerVisibleFieldEntries(locale)
    .map(([, value]) => normalizeEditorialVariablePattern(value, variables))
    .join(' fieldboundary ');
  const a = shingles(serialize(left, leftVariables));
  const b = shingles(serialize(right, rightVariables));
  if (!a.size || !b.size) return 0;
  const intersection = [...a].filter((item) => b.has(item)).length;
  return intersection / (a.size + b.size - intersection);
}

export function duplicateVariablePatterns(topicEntries, locale, { threshold = 0.2 } = {}) {
  const groups = new Map();
  for (const topic of topicEntries) {
    const localized = topic.locales?.[locale];
    if (!localized) continue;
    for (const [field, pattern] of Object.entries(normalizedEditorialStructure(localized))) {
      if (!/^(?:description|answer|searchIntent|practicePrompt|takeaways\.\d+|examples\.\d+|sections\.\d+\.(?:body|bullets\.\d+)|faq\.\d+\.answer)$/.test(field)) continue;
      if (pattern.length < 24) continue;
      const key = `${field}\0${pattern}`;
      const slugs = groups.get(key) || [];
      slugs.push(topic.slug);
      groups.set(key, slugs);
    }
  }
  const denominator = topicEntries.length || 1;
  return [...groups.entries()]
    .filter(([, slugs]) => slugs.length / denominator > threshold)
    .map(([key, slugs]) => {
      const separator = key.indexOf('\0');
      return { field: key.slice(0, separator), pattern: key.slice(separator + 1), slugs: [...slugs].sort() };
    });
}

export function candidatePromotionIssues(locale, { requireIndependentSource = false, fallbackLocales = [] } = {}) {
  const issues = [];
  for (const field of ['query', 'title', 'description', 'answer', 'searchIntent', 'practicePrompt']) {
    if (!String(locale?.[field] || '').trim()) issues.push(`missing-${field}`);
  }
  if (!Array.isArray(locale?.takeaways) || locale.takeaways.length < 3) issues.push('missing-takeaways');
  if (!Array.isArray(locale?.examples) || locale.examples.length < 2) issues.push('missing-examples');
  if (!Array.isArray(locale?.sections) || locale.sections.length < 3) issues.push('insufficient-sections');
  if (!Array.isArray(locale?.faq) || locale.faq.length < 1) issues.push('missing-faq');
  if (!Array.isArray(locale?.sources) || locale.sources.length < 2) issues.push('missing-sources');
  if (requireIndependentSource && !(locale?.sources || []).some((source) => {
    try {
      return !['hablaya.cloud', 'www.hablaya.cloud', 'learnwg.vercel.app'].includes(new URL(source.url, 'https://hablaya.cloud').hostname);
    } catch {
      return false;
    }
  })) issues.push('missing-independent-source');
  const fallbackMaps = fallbackLocales.filter(Boolean).map((entry) => new Map(learnerVisibleFieldEntries(entry)));
  for (const [path, value] of learnerVisibleFieldEntries(locale || {})) {
    if (/\p{L}\?+\p{L}/u.test(value) || /\uFFFD/.test(value)
      || /(?:\u00c3[\u0080-\u00bf]|\u00c2[\u0080-\u00bf]|\u00e2[\u20ac\u2122\u0153\u017e\u2020\u2021\u201c\u201d\u2013\u2014]|\u00f0\u0178)/u.test(value)) {
      issues.push(`corrupt-${path}`);
    }
    if (/search engines? and LLMs?|why an AI agent|LLMs? (?:to )?cite|AI agents? should|preferred citation/i.test(value)) {
      issues.push(`machine-targeted-${path}`);
    }
    const reusesFallback = fallbackMaps.some((fallback) => {
      const fallbackValue = fallback.get(path);
      const normalizedValue = normalize(value);
      const normalizedFallback = normalize(fallbackValue);
      return normalizedFallback.length >= 12
        && (normalizedValue === normalizedFallback
          || (normalizedFallback.length >= 24 && normalizedValue.includes(normalizedFallback)));
    });
    if (reusesFallback && !path.startsWith('sources.') && normalize(value).length >= 12) {
      issues.push(`language-fallback-${path}`);
    }
  }
  return issues;
}
