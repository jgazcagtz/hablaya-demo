// Isolated QA server for the actual app/API against a demo-only Firebase project.
// Start firebase emulators with firebase.seo-test.json first. Provider keys may
// be inherited for real model calls; billing and outbound email are disabled.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeApp } from 'firebase-admin/app';
import { initializeFirestore } from 'firebase-admin/firestore';
import { OAuth2Client } from 'google-auth-library';
import { seoEmulatorIsolationPolicy } from './lib/seo-emulator-isolation.mjs';

const project = 'demo-hablaya-seo';
const productionHeaders = JSON.parse(readFileSync(resolve('vercel.json'), 'utf8')).headers;
const productionCsp = productionHeaders.find(rule => rule.source === '/(.*)')?.headers
  ?.find(header => header.key.toLowerCase() === 'content-security-policy')?.value;
const isolatedCsp = seoEmulatorIsolationPolicy(productionCsp);
Object.assign(process.env, {
  FIREBASE_ADMIN_PROJECT_ID: project, FIREBASE_ADMIN_CLIENT_EMAIL: `qa@${project}.iam.gserviceaccount.com`,
  FIREBASE_ADMIN_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey,
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099', GCLOUD_PROJECT: project,
  PUBLIC_FIREBASE_PROJECT_ID: project, PUBLIC_FIREBASE_API_KEY: 'demo-api-key', PUBLIC_FIREBASE_AUTH_DOMAIN: '127.0.0.1',
  PUBLIC_FIREBASE_STORAGE_BUCKET: `${project}.appspot.com`, PUBLIC_FIREBASE_MSG_SENDER_ID: '123456', PUBLIC_FIREBASE_APP_ID: 'demo-app-id',
  EMAIL_VERIFICATION_ENABLED: 'false', LEARNING_REMINDERS_ENABLED: 'false', LEARNING_REMINDERS_PROMPT_ENABLED: 'false',
  RETENTION_EMAIL_CHALLENGE_ENABLED: 'false', ALLOWED_ORIGINS: 'http://127.0.0.1:4310', PUBLIC_SITE_URL: 'http://127.0.0.1:4310',
});
for (const key of ['RESEND_API_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'PUBLIC_STRIPE_PUBLISHABLE_KEY', 'RETENTION_TOKEN_SECRET']) delete process.env[key];
const health = await fetch('http://127.0.0.1:4409/emulators').then(r => r.json());
if (health.auth?.port !== 9099 || health.firestore?.port !== 8085) throw new Error('Required isolated emulators are not running');
// Keep the same REST transport as production. Firebase Admin requires an ADC
// credential class; the Firestore client itself receives only an emulator owner
// token. This never exchanges a real service-account credential with Google.
const isolatedApp = initializeApp({ projectId: project });
const emulatorOwner = new OAuth2Client();
emulatorOwner.setCredentials({ access_token: 'owner', expiry_date: Date.now() + 12 * 60 * 60 * 1000 });
initializeFirestore(isolatedApp, { preferRest: true }).settings({ authClient: emulatorOwner });
if (!existsSync(resolve('dist/index.html'))) throw new Error('Build dist before starting isolated QA');
const staticServer = spawn(process.execPath, ['scripts/dev-server.mjs'], {
  env: { ...process.env, PORT: '4311', HOST: '127.0.0.1', HABLAYA_STATIC_ROOT: 'dist' }, stdio: 'ignore', windowsHide: true,
});
const allowed = new Set(['config', 'me', 'post-signin', 'plan', 'track', 'practice-runs', 'chat', 'conversations', 'prompts', 'next-action', 'progress',
  'vocab', 'gamification', 'mastery', 'tts', 'stt', 'voice/agent-session', 'voice/stt-token', 'voice/tts-token', 'voice/session-complete', 'voice/status']);
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1:4310');
    res.setHeader('Content-Security-Policy', isolatedCsp);
    res.setHeader('X-Habla-QA-Analytics', 'blocked');
    if (!url.pathname.startsWith('/api/')) {
      const upstream = await fetch(`http://127.0.0.1:4311${url.pathname}${url.search}`);
      res.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([name]) => !['content-encoding', 'transfer-encoding', 'content-length', 'content-security-policy'].includes(name))));
      res.end(Buffer.from(await upstream.arrayBuffer())); return;
    }
    const route = url.pathname.slice(5);
    if (!allowed.has(route)) { res.writeHead(404); res.end(JSON.stringify({ error: 'not_available_in_isolated_qa' })); return; }
    const module = await import(`../api/${route}.js`);
    req.query = Object.fromEntries(url.searchParams);
    if (module.config?.runtime === 'edge') {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await new Promise((resolveBody, reject) => {
        const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => resolveBody(Buffer.concat(chunks))); req.on('error', reject);
      });
      const result = await module.default(new Request(url, { method: req.method, headers: req.headers, ...(body ? { body } : {}) }));
      res.writeHead(result.status, Object.fromEntries(result.headers)); res.end(Buffer.from(await result.arrayBuffer()));
    } else await module.default(req, res);
  } catch (error) { if (!res.headersSent) res.writeHead(500); res.end(JSON.stringify({ error: 'isolated_qa_request_failed' })); console.error('[seo-qa]', error.code || error.message); }
});
server.listen(4310, '127.0.0.1', () => console.log('Isolated HablaYa QA: http://127.0.0.1:4310 (demo-hablaya-seo; email/billing disabled)'));
function shutdown() { server.close(); staticServer.kill(); }
process.on('SIGINT', () => { shutdown(); process.exit(0); });
process.on('SIGTERM', () => { shutdown(); process.exit(0); });
