// Lightweight local frontend server.
//
// Vercel CLI refuses to run when package.json's `dev` script invokes
// `vercel dev` recursively. This server gives `npm run dev` a dependable
// zero-dependency path for frontend QA, while `npm run dev:vercel` remains
// available when full serverless-function emulation is needed.

import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { courseV3AccessPolicy } from '../lib/course-v3-access.js';
import { publicExperienceConfig } from '../lib/experience-release.js';
import { editorialRedirectResponse } from './lib/editorial-routing.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const STATIC_ROOT = process.env.HABLAYA_STATIC_ROOT
  ? resolve(ROOT, process.env.HABLAYA_STATIC_ROOT)
  : ROOT;
const ALLOW_SOURCE_FALLBACK = process.env.HABLAYA_TEST_FIXTURES === '1';
const PORT = Number(process.env.PORT || process.env.npm_config_port || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const EDITORIAL_REDIRECTS = (() => {
  try {
    const parsed = JSON.parse(readFileSync(join(ROOT, 'blog-redirects.generated.json'), 'utf8'));
    return Array.isArray(parsed.redirects) ? parsed.redirects : [];
  } catch {
    return [];
  }
})();

const PUBLIC_CONFIG_KEYS = [
  'PUBLIC_FIREBASE_API_KEY',
  'PUBLIC_FIREBASE_AUTH_DOMAIN',
  'PUBLIC_FIREBASE_PROJECT_ID',
  'PUBLIC_FIREBASE_STORAGE_BUCKET',
  'PUBLIC_FIREBASE_MSG_SENDER_ID',
  'PUBLIC_FIREBASE_APP_ID',
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const STATIC_REWRITES = new Map([
  ['/sitemap', '/sitemap.xml'],
  ['/sitemap/', '/sitemap.xml'],
  ['/sitemap_index.xml', '/sitemap.xml'],
  ['/about', '/about.html'],
  ['/about/', '/about.html'],
  ['/editorial-methodology', '/editorial-methodology.html'],
  ['/editorial-methodology/', '/editorial-methodology.html'],
  ['/product-testing', '/product-testing.html'],
  ['/product-testing/', '/product-testing.html'],
  ['/privacy', '/privacy.html'],
  ['/privacy-policy', '/privacy.html'],
  ['/terms', '/terms.html'],
  ['/terms-of-service', '/terms.html'],
]);

function normalizeFirebaseAuthDomain(value = '') {
  const domains = String(value)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return domains.find((domain) => domain.endsWith('.firebaseapp.com'))
    || domains[0]
    || '';
}

function loadEnvFile(name) {
  const path = join(ROOT, name);
  if (!existsSync(path)) return;
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile('.env.local');
loadEnvFile('.env');

function json(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function envFlag(name, fallback = false) {
  const raw = String(process.env[name] || '').trim();
  if (!raw) return !!fallback;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  return !!fallback;
}

function handleApi(req, res, url) {
  if (url.pathname === '/api/health') {
    json(res, 200, { ok: true, ts: Date.now(), local: true });
    return true;
  }

  if (url.pathname === '/api/config') {
    const missing = PUBLIC_CONFIG_KEYS.filter((key) => !process.env[key]);
    if (missing.length) {
      json(res, 500, { error: 'config_misconfigured', missing });
      return true;
    }
    json(res, 200, {
      firebase: {
        apiKey: process.env.PUBLIC_FIREBASE_API_KEY,
        authDomain: normalizeFirebaseAuthDomain(process.env.PUBLIC_FIREBASE_AUTH_DOMAIN),
        projectId: process.env.PUBLIC_FIREBASE_PROJECT_ID,
        storageBucket: process.env.PUBLIC_FIREBASE_STORAGE_BUCKET,
        messagingSenderId: process.env.PUBLIC_FIREBASE_MSG_SENDER_ID,
        appId: process.env.PUBLIC_FIREBASE_APP_ID,
      },
      media: {
        music: envFlag('ELEVENLABS_MUSIC_ENABLED', false),
        soundEffects: envFlag('ELEVENLABS_SOUND_EFFECTS_ENABLED', false),
        videoTranscription: envFlag(
          'ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED',
          envFlag('ELEVENLABS_IMAGE_VIDEO_ENABLED', false),
        ),
        visualGeneration: 'unavailable',
      },
      courseV3: courseV3AccessPolicy(),
      experience: publicExperienceConfig(),
      phoneCta: '+14198943252',
    });
    return true;
  }

  if (url.pathname.startsWith('/api/')) {
    json(res, 501, {
      error: 'local_api_not_implemented',
      message: 'Use npm run dev:vercel for full serverless API emulation.',
    });
    return true;
  }

  return false;
}

function filePathFor(url) {
  const pathname = STATIC_REWRITES.get(url.pathname) || decodeURIComponent(url.pathname);
  const requested = pathname === '/' ? '/index.html' : pathname;
  const normalized = normalize(requested).replace(/^(\.\.[/\\])+/, '');
  const normalizedUrlPath = normalized.split(sep).join('/');
  let full = resolve(join(STATIC_ROOT, normalized));
  const allowedRoots = [STATIC_ROOT];
  // Keep fixture-only routes available while the browser suite serves the
  // production dist shell. Fixtures are never public production entries.
  const sourceFallback = /^\/(?:tests|style\.min\.css|course-v3\.css|tailwind\.min\.css|fonts\.css|icons\.css|design-tokens\.css|admin\.css|script\.min\.js|app|lib|i18n|images|fonts|icons)(?:\/|$)/.test(normalizedUrlPath);
  if (!existsSync(full) && ALLOW_SOURCE_FALLBACK && STATIC_ROOT !== ROOT && sourceFallback) {
    full = resolve(join(ROOT, normalized));
    allowedRoots.push(ROOT);
  }
  const withinAllowedRoot = () => allowedRoots.some((root) => full === root || full.startsWith(root + sep));
  if (!withinAllowedRoot()) return null;
  if (existsSync(full) && statSync(full).isDirectory()) {
    full = resolve(join(full, 'index.html'));
  } else if (!existsSync(full) && !extname(full)) {
    const cleanRouteIndex = resolve(join(STATIC_ROOT, normalized, 'index.html'));
    if (allowedRoots.some((root) => cleanRouteIndex === root || cleanRouteIndex.startsWith(root + sep))) {
      full = cleanRouteIndex;
    }
  }
  if (!withinAllowedRoot()) return null;
  return full;
}

const server = createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const editorialRedirect = editorialRedirectResponse(url.pathname, EDITORIAL_REDIRECTS);
  if (editorialRedirect) {
    res.writeHead(editorialRedirect.statusCode, {
      Location: editorialRedirect.location,
      'Cache-Control': 'public, max-age=0, must-revalidate',
    });
    res.end();
    return;
  }
  if (handleApi(req, res, url)) return;

  const full = filePathFor(url);
  if (!full || !existsSync(full)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const type = MIME[extname(full).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
  });
  createReadStream(full).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`[dev] http://${HOST}:${PORT} (${STATIC_ROOT === ROOT ? 'source' : 'dist'})`);
});
