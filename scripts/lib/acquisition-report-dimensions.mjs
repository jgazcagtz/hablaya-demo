import catalog from '../../content/blog/editorial-catalog.json' with { type: 'json' };
import { classifyAcquisitionSource } from '../../lib/acquisition-channel.js';

export const ACQUISITION_DIMENSION_POLICY = 'acquisition-dimensions-v1';
export const REPORT_NOT_SET = '(not set)';
const LANGUAGES = new Set(['en', 'es', 'fr', 'ko', 'de', 'pt', 'it', 'ja', 'zh', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru']);
const CONTENT_TYPES = new Set(['landing', 'blog_article', 'blog_hub', 'blog_index', 'learn_hub', 'app', 'public_page']);
const DEVICES = new Set(['mobile', 'tablet', 'desktop']);
const AI_PROVIDERS = new Set(['chatgpt', 'perplexity', 'gemini', 'copilot', 'claude', 'poe', 'doubao']);
const KNOWN_SOURCES = new Set([...AI_PROVIDERS, 'google', 'bing', 'duckduckgo', 'yahoo', 'baidu', 'yandex']);
const CAMPAIGN_MEDIA = new Set(['cpc', 'ppc', 'paid', 'paid_search', 'paid_social', 'cpm', 'display', 'email', 'social', 'affiliate', 'campaign']);
const PATHS = new Set(['/', '/index.html', '/app.html', '/blog', '/blog/', '/blog/index.html']);
for (const page of ['about', 'product-testing', 'editorial-methodology', 'privacy', 'terms']) {
  for (const suffix of ['', '/', '.html']) PATHS.add(`/${page}${suffix}`);
}
for (const alias of ['privacy-policy', 'terms-of-service']) PATHS.add(`/${alias}`);
const slugs = catalog.topicFiles.map(file => file.replace(/\.json$/, ''));
for (const language of LANGUAGES) {
  for (const section of ['learn', 'blog']) {
    for (const suffix of ['', '/', '/index.html']) PATHS.add(`/${section}/${language}${suffix}`);
  }
  for (const slug of slugs) {
    for (const suffix of ['', '/', '/index.html']) PATHS.add(`/blog/${language}/${slug}${suffix}`);
  }
}

function choice(value, allowed) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return allowed.has(normalized) ? normalized : REPORT_NOT_SET;
}

export function reportLocale(value) { return choice(value, LANGUAGES); }
export function reportContentType(value) { return choice(value, CONTENT_TYPES); }
export function reportDevice(value) { return choice(value, DEVICES); }
export function reportAiProvider(value) {
  return choice(classifyAcquisitionSource(value, 'ai_referral').source, AI_PROVIDERS);
}

export function reportLandingPath(value) {
  if (typeof value !== 'string') return REPORT_NOT_SET;
  if (value === '(other page)') return value; // Idempotent projection into qualified cohorts.
  const path = value.trim().split(/[?#]/, 1)[0];
  if (!path.startsWith('/') || path.length > 180 || /[\u0000-\u001f]/.test(path)) return REPORT_NOT_SET;
  // Unknown paths can contain customer IDs or names. Preserve the existence
  // of landing context and its channel without exporting the arbitrary path.
  return PATHS.has(path) ? path : '(other page)';
}

export function reportSourceMedium(rawSource, rawMedium) {
  const classified = classifyAcquisitionSource(rawSource, rawMedium);
  if (classified.channel === 'unknown') return { source: REPORT_NOT_SET, medium: REPORT_NOT_SET };
  if (classified.channel === 'direct') return { source: '(direct)', medium: '(none)' };
  const source = KNOWN_SOURCES.has(classified.source) ? classified.source : '(other)';
  const medium = classified.channel === 'organic_search' ? 'organic'
    : classified.channel === 'ai_referral' ? 'ai_referral'
      : classified.channel === 'referral' ? 'referral'
        : CAMPAIGN_MEDIA.has(classified.medium) ? classified.medium : 'campaign';
  return { source, medium };
}

const CHANNELS = ['organic_search', 'direct', 'ai_referral', 'referral', 'campaign', 'unknown'];
export const REPORT_CHANNELS = Object.freeze(CHANNELS);

// Coarse rollup channel for the "organic vs direct vs AI-referral vs rest"
// question — same classifier the app applies at session capture time, so
// signup snapshots and live dashboards agree by construction.
export function reportChannel(rawSource, rawMedium) {
  const channel = classifyAcquisitionSource(rawSource, rawMedium).channel;
  return CHANNELS.includes(channel) ? channel : 'unknown';
}
