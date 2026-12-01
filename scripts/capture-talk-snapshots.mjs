import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
  ['voice-collapsed', '/tests/voice2-layout-fixture.html', 320, 568],
  ['voice-collapsed', '/tests/voice2-layout-fixture.html', 390, 844],
  ['voice-collapsed', '/tests/voice2-layout-fixture.html', 932, 430],
  ['voice-setup-expanded', '/tests/voice2-layout-fixture.html?setup=expanded', 390, 844],
  ['voice-live-listening', '/tests/voice2-layout-fixture.html?state=listening&live=1', 390, 844],
  ['voice-carousel-expanded', '/tests/voice2-layout-fixture.html?carousel=expanded', 390, 844],
  ['chat', '/tests/chat-lang-picker-fixture.html', 320, 568],
  ['chat', '/tests/chat-lang-picker-fixture.html', 390, 844],
  ['chat', '/tests/chat-lang-picker-fixture.html', 768, 1024],
  ['chat', '/tests/chat-lang-picker-fixture.html', 932, 430],
  ['chat', '/tests/chat-lang-picker-fixture.html', 1280, 720],
  ['chat', '/tests/chat-lang-picker-fixture.html', 1440, 900],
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
      if (res.ok) return res;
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
    throw new Error('Chrome or Edge was not found. Set CHROME_PATH to capture Talk snapshots.');
  }

  const appPort = await freePort();
  const cdpPort = await freePort();
  const outputDir = resolve(process.env.TALK_SNAPSHOT_DIR || join(tmpdir(), `hablaya-talk-snapshots-${Date.now()}`));
  const userDataDir = join(tmpdir(), `hablaya-talk-chrome-${process.pid}-${Date.now()}`);
  let devServer;
  let chrome;
  let page;

  try {
    mkdirSync(outputDir, { recursive: true });
    devServer = spawn(process.execPath, ['scripts/dev-server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(appPort), HOST },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForHttp(`http://${HOST}:${appPort}/tests/chat-lang-picker-fixture.html`);

    chrome = spawn(chromePath, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1440,900',
      'about:blank',
    ], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForHttp(`http://${HOST}:${cdpPort}/json/version`);

    const targetRes = await fetch(`http://${HOST}:${cdpPort}/json/new?about:blank`, { method: 'PUT' });
    const target = await targetRes.json();
    page = await CdpPage.connect(target.webSocketDebuggerUrl);

    for (const [name, route, width, height] of SNAPSHOTS) {
      await page.call('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width <= 480 || height <= 500,
        screenOrientation: width > height
          ? { type: 'landscapePrimary', angle: 90 }
          : { type: 'portraitPrimary', angle: 0 },
      });
      await page.call('Page.navigate', { url: `http://${HOST}:${appPort}${route}` });
      await delay(600);
      await page.evaluate('document.fonts && document.fonts.ready');
      await page.evaluate(`(async () => {
        const images = Array.from(document.images || []);
        await Promise.all(images.map((img) => new Promise((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 1800);
        })));
        await Promise.all(images.map((img) => {
          if (typeof img.decode !== 'function') return Promise.resolve();
          return Promise.race([
            img.decode().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 1200)),
          ]);
        }));
      })()`);
      await delay(120);
      const screenshot = await page.call('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      const outputPath = join(outputDir, `${name}-${width}x${height}.png`);
      writeFileSync(outputPath, Buffer.from(screenshot.data, 'base64'));
      console.log(outputPath);
    }
  } finally {
    page?.close();
    if (chrome && !chrome.killed) chrome.kill();
    if (devServer && !devServer.killed) devServer.kill();
    await delay(200);
    try { rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
