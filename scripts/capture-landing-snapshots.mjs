import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createServer } from 'node:net';

const ROOT = resolve('.');
const HOST = '127.0.0.1';
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

const SNAPSHOTS = [
  ['voice', 'images/landing-snapshot-voice.webp'],
  ['chat', 'images/landing-snapshot-chat.webp'],
  ['games', 'images/landing-snapshot-games.webp'],
  ['practice', 'images/landing-snapshot-practice.webp'],
];

function browserPath() {
  return CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, HOST, () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

async function waitForHttp(url, timeoutMs = 15_000) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) return;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await delay(150);
  }
  throw lastError || new Error(`Timed out waiting for ${url}`);
}

class CdpPage {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (!msg.id) return;
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      if (msg.error) waiter.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else waiter.resolve(msg.result || {});
    });
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolveOpen, reject) => {
      ws.addEventListener('open', resolveOpen, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const page = new CdpPage(ws);
    await page.call('Page.enable');
    await page.call('Runtime.enable');
    return page;
  }

  close() {
    try { this.ws.close(); } catch {}
  }

  call(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolveCall, reject) => {
      this.pending.set(id, { resolve: resolveCall, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || 'Runtime.evaluate failed');
    }
    return result.result?.value;
  }
}

async function main() {
  const chromePath = browserPath();
  if (!chromePath) {
    throw new Error('Chrome or Edge was not found. Set CHROME_PATH to capture landing snapshots.');
  }

  const appPort = await freePort();
  const cdpPort = await freePort();
  const userDataDir = join(tmpdir(), `hablaya-snapshots-${process.pid}-${Date.now()}`);
  let devServer;
  let chrome;
  let page;

  try {
    devServer = spawn(process.execPath, ['scripts/dev-server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(appPort), HOST },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForHttp(`http://${HOST}:${appPort}/tests/landing-snapshot-fixture.html`);

    chrome = spawn(chromePath, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1280,820',
      'about:blank',
    ], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForHttp(`http://${HOST}:${cdpPort}/json/version`);

    const targetRes = await fetch(`http://${HOST}:${cdpPort}/json/new?about:blank`, { method: 'PUT' });
    const target = await targetRes.json();
    page = await CdpPage.connect(target.webSocketDebuggerUrl);
    await page.call('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.call('Page.navigate', { url: `http://${HOST}:${appPort}/tests/landing-snapshot-fixture.html` });
    await delay(900);
    await page.evaluate('document.fonts && document.fonts.ready');

    for (const [name, outputPath] of SNAPSHOTS) {
      const selector = `.landing-snapshot-frame[data-snapshot="${name}"]`;
      const rect = await page.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('Missing snapshot frame: ${name}');
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return {
          x: r.left + window.scrollX,
          y: r.top + window.scrollY,
          width: r.width,
          height: r.height
        };
      })()`);
      await delay(120);
      const screenshot = await page.call('Page.captureScreenshot', {
        format: 'webp',
        quality: 86,
        captureBeyondViewport: true,
        clip: {
          x: Math.max(0, Math.round(rect.x)),
          y: Math.max(0, Math.round(rect.y)),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          scale: 1,
        },
      });
      const absoluteOutput = resolve(ROOT, outputPath);
      mkdirSync(dirname(absoluteOutput), { recursive: true });
      writeFileSync(absoluteOutput, Buffer.from(screenshot.data, 'base64'));
      console.log(`${outputPath} ${Math.round(rect.width)}x${Math.round(rect.height)}`);
    }
  } finally {
    page?.close();
    if (chrome && !chrome.killed) chrome.kill();
    if (devServer && !devServer.killed) devServer.kill();
    await delay(200);
    if (userDataDir) {
      try { rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
