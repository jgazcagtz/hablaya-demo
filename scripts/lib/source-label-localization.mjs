const SOURCE_BRAND_BY_HOST = new Map([
  ['hablaya.cloud', 'HablaYa'],
  ['www.hablaya.cloud', 'HablaYa'],
  ['chatgpt.com', 'ChatGPT'],
  ['about.duolingo.com', 'Duolingo'],
  ['developer.mozilla.org', 'MDN'],
  ['tandem.net', 'Tandem'],
  ['www.hellotalk.com', 'HelloTalk'],
]);

function normalizedLabel(value) {
  return String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en');
}

function sourceHost(url) {
  try {
    return new URL(url).hostname.toLocaleLowerCase('en');
  } catch {
    return '';
  }
}

/**
 * Finds learner-visible source-label localization errors without constraining
 * locales to use an identical source list. Sources shared with English must
 * have a localized descriptor, while product and provider brand names remain
 * unchanged inside that descriptor.
 */
export function sourceLabelLocalizationIssues(topic, languages = Object.keys(topic?.locales || {})) {
  const englishSources = Array.isArray(topic?.locales?.en?.sources) ? topic.locales.en.sources : [];
  const englishByUrl = new Map(englishSources.map((source) => [source.url, source]));
  const issues = [];

  for (const lang of languages) {
    const sources = topic?.locales?.[lang]?.sources;
    if (!Array.isArray(sources)) continue;

    for (const [index, source] of sources.entries()) {
      const label = `${topic?.slug || 'topic'}:${lang}:sources[${index}]`;
      if (!source?.url || !source?.title) continue;

      const englishSource = englishByUrl.get(source.url);
      if (lang !== 'en' && englishSource
        && normalizedLabel(source.title) === normalizedLabel(englishSource.title)) {
        issues.push(`${label} reuses the full English source descriptor "${englishSource.title}"`);
      }

      const brand = SOURCE_BRAND_BY_HOST.get(sourceHost(source.url));
      if (brand && !String(source.title).includes(brand)) {
        issues.push(`${label} must preserve the proper name ${brand}`);
      }
    }
  }

  return issues;
}

export function assertLocalizedSourceLabels(topic, languages) {
  const issues = sourceLabelLocalizationIssues(topic, languages);
  if (issues.length) throw new Error(`[seo] ${issues.join('; ')}`);
}
