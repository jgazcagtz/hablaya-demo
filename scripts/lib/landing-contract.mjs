import { createHash } from 'node:crypto';

export const sha256 = value => createHash('sha256').update(value).digest('hex');
const normalize = value => value.replace(/\s+/g, ' ').trim();
const attributes = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)]
  .map(match => [match[1].toLowerCase(), match[3]]));
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map(match => attributes(match[0]));
const digestList = values => sha256(JSON.stringify(values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).sort()));

// Content and destinations are frozen independently of their presentation order.
// Asset sizing/loading hints can change; image identity and alternative text cannot.
export function landingContract(html) {
  const body = html.split(/<body\b[^>]*>/i)[1]?.split(/<\/body>/i)[0] || '';
  const textRuns = body.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .split(/<[^>]*>/g).map(normalize).filter(Boolean);
  const links = tags(html, 'a').map(tag => [tag.href || '', tag['data-i18n'] || '', tag['data-analytics-surface'] || '', tag.lang || '']);
  const images = tags(html, 'img').map(tag => [tag.src, tag.srcset || '', tag.alt || '', tag['data-i18n-alt'] || '']);
  const structured = [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
    .map(match => JSON.stringify(JSON.parse(match[1])));
  const localeKeys = [...html.matchAll(/\b(data-i18n(?:-[\w-]+)?)="([^"]+)"/g)].map(match => `${match[1]}=${match[2]}`);
  return {
    title: html.match(/<title>(.*?)<\/title>/s)?.[1],
    metadataSha256: digestList(tags(html, 'meta')),
    canonicalAndAlternatesSha256: digestList(tags(html, 'link').filter(tag => ['canonical', 'alternate'].includes(tag.rel))),
    structuredDataSha256: digestList(structured),
    copySha256: digestList(textRuns), textRuns: textRuns.length,
    linksSha256: digestList(links), links: links.length,
    imagesSha256: digestList(images), images: images.length,
    localeKeysSha256: digestList(localeKeys), localeKeys: localeKeys.length,
  };
}
