import { readFile } from 'node:fs/promises';

const HOST = 'hablaya.cloud';
const ENDPOINT = 'https://api.indexnow.org/IndexNow';
const KEY = '7c9e2a4f1b6d8c0e3f5a7b9d2c4e6f80';
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const MAX_URLS_PER_REQUEST = 10000;

function parseArgs(argv) {
  const args = {
    dryRun: false,
    blogOnly: false,
    limit: null,
    all: false,
    since: null,
    urls: [],
    urlsFile: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      args.dryRun = true;
    } else if (arg === '--blog-only') {
      args.blogOnly = true;
    } else if (arg === '--all') {
      args.all = true;
    } else if (arg === '--since') {
      args.since = String(argv[i + 1] || '').trim();
      i += 1;
    } else if (arg.startsWith('--since=')) {
      args.since = arg.slice('--since='.length).trim();
    } else if (arg === '--url') {
      args.urls.push(String(argv[i + 1] || '').trim());
      i += 1;
    } else if (arg.startsWith('--url=')) {
      args.urls.push(arg.slice('--url='.length).trim());
    } else if (arg === '--urls-file') {
      args.urlsFile = String(argv[i + 1] || '').trim();
      i += 1;
    } else if (arg.startsWith('--urls-file=')) {
      args.urlsFile = arg.slice('--urls-file='.length).trim();
    } else if (arg === '--limit') {
      const value = Number(argv[i + 1]);
      if (Number.isFinite(value) && value > 0) args.limit = value;
      i += 1;
    } else if (arg.startsWith('--limit=')) {
      const value = Number(arg.slice('--limit='.length));
      if (Number.isFinite(value) && value > 0) args.limit = value;
    }
  }

  return args;
}

function normalizeSiteUrl(value) {
  if (!value) return null;
  try {
    const parsed = new URL(value, `https://${HOST}/`);
    if (
      parsed.origin !== `https://${HOST}`
      || parsed.username
      || parsed.password
      || parsed.search
    ) return null;
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseSitemapEntries(sitemapXml) {
  return [...sitemapXml.matchAll(/<url>([\s\S]*?)<\/url>/g)]
    .map((match) => {
      const block = match[1];
      const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim() || '';
      const lastmod = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() || null;
      const url = normalizeSiteUrl(loc);
      return url ? { url, lastmod } : null;
    })
    .filter(Boolean);
}

async function readRequestedUrls(filePath) {
  if (!filePath) return [];
  const raw = await readFile(filePath, 'utf8');
  const trimmed = raw.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.urls)) return parsed.urls;
    throw new Error('--urls-file JSON must be an array or an object with a urls array.');
  }

  return trimmed.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
}

async function selectUrls(sitemapXml, args) {
  if (args.since && !/^\d{4}-\d{2}-\d{2}$/.test(args.since)) {
    throw new Error('--since must use YYYY-MM-DD.');
  }

  const entries = parseSitemapEntries(sitemapXml);
  const requested = [...args.urls, ...(await readRequestedUrls(args.urlsFile))];
  const normalizedRequested = requested.map(normalizeSiteUrl);
  if (normalizedRequested.some((url) => !url)) {
    throw new Error('Every explicit IndexNow URL must use the canonical https://hablaya.cloud origin without credentials, a custom port, or a query string.');
  }

  if (!args.all && !args.since && normalizedRequested.length === 0) {
    throw new Error('Refusing a bulk IndexNow submission. Select changed URLs with --since, --url, or --urls-file; use --all only for an intentional full submission.');
  }

  const selected = [];
  if (args.all) selected.push(...entries.map((entry) => entry.url));
  if (args.since) {
    selected.push(...entries
      .filter((entry) => entry.lastmod && entry.lastmod.slice(0, 10) >= args.since)
      .map((entry) => entry.url));
  }
  selected.push(...normalizedRequested);

  const urls = [...new Set(selected)].filter((url) => {
    const parsed = new URL(url);
    return !args.blogOnly || parsed.pathname.startsWith('/blog/');
  });

  return typeof args.limit === 'number' ? urls.slice(0, args.limit) : urls;
}

function chunk(values, size) {
  const chunks = [];
  for (let i = 0; i < values.length; i += size) {
    chunks.push(values.slice(i, i + size));
  }
  return chunks;
}

async function submitChunk(urlList) {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: HOST,
      key: KEY,
      keyLocation: KEY_LOCATION,
      urlList,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`IndexNow failed with HTTP ${response.status}${body ? `: ${body}` : ''}`);
  }

  return response.status;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const sitemap = await readFile(new URL('../sitemap.xml', import.meta.url), 'utf8');
  const urls = await selectUrls(sitemap, args);

  const summary = {
    dryRun: args.dryRun,
    selection: args.all
      ? 'all'
      : [args.since ? `since:${args.since}` : null, args.urlsFile ? `file:${args.urlsFile}` : null, args.urls.length ? 'explicit' : null].filter(Boolean).join(','),
    endpoint: ENDPOINT,
    host: HOST,
    keyLocation: KEY_LOCATION,
    urlCount: urls.length,
    sampleUrls: urls.slice(0, 12),
  };

  if (args.dryRun) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  if (urls.length === 0) {
    throw new Error('No URLs matched the changed-URL selection. Nothing was submitted.');
  }

  const statuses = [];
  for (const urlList of chunk(urls, MAX_URLS_PER_REQUEST)) {
    statuses.push(await submitChunk(urlList));
  }

  console.log(JSON.stringify({
    ...summary,
    submitted: true,
    requestCount: statuses.length,
    statuses,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
