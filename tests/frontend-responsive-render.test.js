import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';

const ROOT = resolve('.');
const HOST = '127.0.0.1';
const VIEWPORTS = [
  [1440, 900],
  [1280, 720],
  [768, 1024],
  [430, 932],
  [412, 915],
  [390, 844],
  [360, 640],
  [320, 568],
  [932, 430],
  [844, 390],
];
const MOBILE_LANGS = ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
const MOBILE_FIXTURE_VIEWPORTS = [
  [320, 568],
  [360, 640],
  [390, 844],
  [412, 915],
  [430, 932],
  [768, 1024],
  [932, 430],
  [844, 390],
];
const VOICE_FIXTURE_VIEWPORTS = [
  [1493, 767],
  [1440, 900],
  [1280, 720],
  [1024, 768],
  [768, 1024],
  [600, 900],
  [430, 932],
  [412, 915],
  [390, 844],
  [360, 640],
  [320, 568],
  [932, 430],
  [844, 390],
];
const GAME_FIXTURE_VIEWPORTS = [
  [320, 568],
  [360, 640],
  [390, 844],
  [412, 915],
  [430, 932],
  [768, 1024],
  [932, 430],
  [844, 390],
  [1280, 720],
  [1440, 900],
];
const ADMIN_DASHBOARD_VIEWPORTS = [
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [430, 932],
  [412, 915],
  [390, 844],
  [360, 640],
  [320, 568],
  [932, 430],
  [844, 390],
];

function browserPath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}

const CHROME = browserPath();
const describeWithBrowser = CHROME ? describe : describe.skip;

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function waitForChildExit(child, timeoutMs = 5_000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolveExit) => {
    const timer = setTimeout(() => resolveExit(false), timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolveExit(true);
    });
  });
}

async function stopChild(child, { processTree = false } = {}) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try { child.kill(); } catch {}
  if (await waitForChildExit(child)) return;
  if (processTree && process.platform === 'win32' && Number.isInteger(child.pid)) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    await waitForChildExit(child, 5_000);
  }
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
    this.listeners = new Map();
    this.ws.addEventListener('message', async (event) => {
      let payload = event.data;
      if (typeof payload !== 'string') {
        if (payload instanceof ArrayBuffer) payload = Buffer.from(payload).toString('utf8');
        else if (ArrayBuffer.isView(payload)) payload = Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength).toString('utf8');
        else if (typeof payload?.text === 'function') payload = await payload.text();
      }
      const msg = JSON.parse(payload);
      if (!msg.id) {
        for (const listener of this.listeners.get(msg.method) || []) listener(msg.params || {});
        return;
      }
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      if (msg.error) waiter.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else waiter.resolve(msg.result || {});
    });
    this.ws.addEventListener('close', (event) => {
      const error = new Error(`Browser debug socket closed (${event.code}${event.reason ? `: ${event.reason}` : ''})`);
      for (const waiter of this.pending.values()) waiter.reject(error);
      this.pending.clear();
    });
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) || new Set();
    listeners.add(listener);
    this.listeners.set(method, listeners);
    return () => listeners.delete(listener);
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolveOpen, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out opening the browser debug socket')), 15_000);
      ws.addEventListener('open', () => {
        clearTimeout(timeout);
        resolveOpen();
      }, { once: true });
      ws.addEventListener('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      }, { once: true });
    });
    const page = new CdpPage(ws);
    await page.call('Page.enable');
    await page.call('Runtime.enable');
    await page.call('DOM.enable');
    await page.call('Network.enable');
    return page;
  }

  close() {
    try { this.ws.close(); } catch {}
  }

  call(method, params = {}) {
    const id = ++this.nextId;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolveCall, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for browser command ${method}`));
      }, 15_000);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timeout);
          resolveCall(value);
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      });
      this.ws.send(payload);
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

  async addInitScript(source) {
    const result = await this.call('Page.addScriptToEvaluateOnNewDocument', { source });
    return result.identifier;
  }

  async removeInitScript(identifier) {
    if (!identifier) return;
    await this.call('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }

  async setViewport(width, height) {
    await this.call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width <= 480 || height <= 500,
      screenOrientation: width > height
        ? { type: 'landscapePrimary', angle: 90 }
        : { type: 'portraitPrimary', angle: 0 },
    });
  }

  async goto(url, width, height, settleMs = 350) {
    await this.setViewport(width, height);
    await this.call('Page.navigate', { url });
    // DOM readiness is sufficient for these layout assertions. Waiting for
    // every lazy image to finish can stall a shard even though the rendered
    // page and its computed styles are already testable.
    await this.waitFor(() => document.readyState !== 'loading');
    await delay(settleMs);
  }

  async waitForVisualReady() {
    await this.evaluate(`(async () => {
      const stylesheets = [...document.querySelectorAll('link[rel="stylesheet"]')];
      await Promise.all(stylesheets.map((link) => {
        if (link.sheet) return Promise.resolve();
        return new Promise((resolveStylesheet) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            resolveStylesheet();
          };
          link.addEventListener('load', done, { once: true });
          link.addEventListener('error', done, { once: true });
          setTimeout(done, 5_000);
        });
      }));
      if (document.fonts?.ready) {
        await Promise.race([
          document.fonts.ready,
          new Promise((resolveFonts) => setTimeout(resolveFonts, 5_000)),
        ]);
      }
      await new Promise((resolveFrame) => requestAnimationFrame(() => requestAnimationFrame(resolveFrame)));
      return true;
    })()`);
  }

  async waitFor(fn, timeoutMs = 15_000) {
    const source = `(${fn.toString()})()`;
    const started = Date.now();
    let lastError;
    while (Date.now() - started < timeoutMs) {
      try {
        if (await this.evaluate(source)) return true;
      } catch (err) {
        lastError = err;
      }
      await delay(100);
    }
    throw lastError || new Error('Timed out waiting for page condition');
  }
}

describeWithBrowser('frontend rendered responsive contracts', () => {
  let devServer;
  let chrome;
  let userDataDir;
  let baseUrl;
  let cdpUrl;
  let page;

  beforeAll(async () => {
    const port = await freePort();
    baseUrl = `http://${HOST}:${port}`;
    devServer = spawn(process.execPath, ['scripts/dev-server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, HOST, PORT: String(port), HABLAYA_STATIC_ROOT: 'dist', HABLAYA_TEST_FIXTURES: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForHttp(`${baseUrl}/`);

    const cdpPort = await freePort();
    // Keep the ephemeral profile inside the workspace. Managed Windows test
    // environments can expose an OS temp directory that the browser process
    // cannot traverse even though Node can create files there.
    userDataDir = mkdtempSync(join(ROOT, '.browser-test-'));
    chrome = spawn(CHROME, [
      '--headless=new',
      '--disable-background-networking',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-gpu',
      '--disable-gpu-sandbox',
      '--disable-sync',
      '--no-sandbox',
      '--no-default-browser-check',
      '--no-first-run',
      '--remote-allow-origins=*',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (process.env.DEBUG_RESPONSIVE_BROWSER === '1') {
      chrome.stderr.on('data', (chunk) => process.stderr.write(`[responsive-browser] ${chunk}`));
    }

    await waitForHttp(`http://${HOST}:${cdpPort}/json/version`);
    const targetRes = await fetch(`http://${HOST}:${cdpPort}/json/new?about:blank`, { method: 'PUT' });
    const target = await targetRes.json();
    cdpUrl = target.webSocketDebuggerUrl;
    page = await CdpPage.connect(cdpUrl);
  }, 60_000);

  afterAll(async () => {
    try { await page?.call('Browser.close'); } catch {}
    page?.close();
    await stopChild(chrome, { processTree: true });
    await stopChild(devServer);
    if (userDataDir) {
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await delay(250);
        try {
          rmSync(userDataDir, { recursive: true, force: true });
          break;
        } catch {}
      }
    }
  });

  async function metricFor(path, width, height, settleMs) {
    await page.goto(`${baseUrl}${path}`, width, height, settleMs);
    return page.evaluate(`(() => {
      const doc = document.documentElement;
      const body = document.body;
      const people = document.querySelector('#people-practicing');
      const snapshots = document.querySelector('#app-snapshots');
      const buttons = [...document.querySelectorAll('.landing-carousel-btn')].filter((button) => button.getClientRects().length).map((button) => {
        const rect = button.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      });
      const captions = [...document.querySelectorAll('#people-practicing figcaption, #app-snapshots figcaption')].map((caption) => ({
        text: caption.textContent.trim(),
        overflowX: caption.scrollWidth - caption.clientWidth,
        overflowY: caption.scrollHeight - caption.clientHeight,
      }));
      const tracks = [...document.querySelectorAll('[data-carousel-track]')].map((track) => {
        const first = track.firstElementChild;
        const rect = first ? first.getBoundingClientRect() : null;
        return {
          className: track.className,
          itemCount: track.children.length,
          clientWidth: track.clientWidth,
          firstWidth: rect ? rect.width : 0,
        };
      });
      const rawKeys = [...body.innerText.matchAll(/\\b(?:chat|common|errors|home|langPicker|nav|voice2)\\.[A-Za-z0-9_.-]+\\b/g)].map((m) => m[0]);
      const heroClipping = [...document.querySelectorAll('.hero-title, .hero-2026 .subtitle, .hero-2026 .cta-buttons .btn, .hero-trust li, .hero-chat-card')]
        .map((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            className: element.className,
            left: rect.left,
            right: rect.right,
            contentOverflowX: element.scrollWidth - element.clientWidth,
            visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
          };
        })
        .filter((item) => item.visible && (item.left < -1 || item.right > window.innerWidth + 1 || item.contentOverflowX > 4));
      return {
        lang: doc.lang,
        dir: doc.dir,
        overflowX: Math.max(0, doc.scrollWidth - window.innerWidth, body.scrollWidth - window.innerWidth),
        peopleTop: people ? people.getBoundingClientRect().top : null,
        heroCtaBottom: document.querySelector('.hero-2026 .cta-buttons')?.getBoundingClientRect().bottom || 0,
        snapshotsTop: snapshots ? snapshots.getBoundingClientRect().top : null,
        carouselButtonCount: buttons.length,
        minTapTarget: buttons.length ? Math.min(...buttons.map((button) => Math.min(button.width, button.height))) : 0,
        captionsOverflow: captions.filter((caption) => caption.overflowX > 1 || caption.overflowY > 1),
        tracks,
        rawKeys,
        heroClipping,
      };
    })()`);
  }

  async function waitForRendererFixture(path) {
    if (!/\/(?:games|practice|settings)-layout-fixture\.html(?:\?|$)/.test(path)) return;
    await page.waitFor(() => (
      document.documentElement.dataset.fixtureReady === 'true'
      || Boolean(document.documentElement.dataset.fixtureError)
    ));
    const fixtureError = await page.evaluate('document.documentElement.dataset.fixtureError || ""');
    if (fixtureError) throw new Error(`Renderer fixture failed: ${fixtureError}`);
  }

  // Document-flow controls may initially cross fixed navigation while the
  // learner scrolls. Verify their actual reachability, not that incidental
  // initial coordinate. Include the final rendered action to catch missing
  // end padding and controls trapped under the bottom bar at maximum scroll.
  async function assertScrollableActions(selector, label) {
    const report = await page.evaluate(`(async () => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0
          && element.checkVisibility({ visibilityProperty: true, opacityProperty: true })
          && !element.closest('[hidden], [inert]');
      };
      const selected = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).filter(visible);
      const remaining = Array.from(document.querySelectorAll('main button:not(:disabled), main a[href], main summary'))
        .filter(visible)
        .filter((element) => { const rect=element.getBoundingClientRect(); return rect.left >= -1 && rect.right <= innerWidth + 1; })
        .sort((a, b) => a.getBoundingClientRect().bottom - b.getBoundingClientRect().bottom);
      const last = remaining.at(-1);
      const controls = Array.from(new Set([...selected, ...(last ? [last] : [])]));
      const results = [];
      for (const element of controls) {
        element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        const focusable = !element.disabled && element.tabIndex >= 0;
        if (focusable) element.focus({ preventScroll: true });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rect = element.getBoundingClientRect();
        const topbar = document.querySelector('.app-topbar');
        const nav = document.querySelector('.app-bottombar-2026');
        const topRect = topbar && visible(topbar) ? topbar.getBoundingClientRect() : null;
        const navRect = nav && visible(nav) ? nav.getBoundingClientRect() : null;
        const usableTop = topRect && topRect.bottom > 0 && topRect.top < innerHeight ? Math.max(0, topRect.bottom) : 0;
        const usableBottom = navRect && navRect.bottom > 0 && navRect.top < innerHeight ? Math.min(innerHeight, navRect.top) : innerHeight;
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        results.push({
          action: (element.textContent || element.getAttribute('aria-label') || element.className).trim().slice(0, 100),
          last: element === last,
          top: rect.top, bottom: rect.bottom, usableTop, usableBottom,
          inside: rect.top >= usableTop - 1 && rect.bottom <= usableBottom + 1 && rect.left >= -1 && rect.right <= innerWidth + 1,
          focusRetained: !focusable || document.activeElement === element,
          hit: element.contains(hit),
        });
      }
      return { selectedCount: selected.length, lastActionChecked: !!last && results.some((result) => result.last), results };
    })()`);
    expect(report.selectedCount, `${label} rendered action count`).toBeGreaterThan(0);
    expect(report.lastActionChecked, `${label} final rendered action checked`).toBe(true);
    for (const result of report.results) {
      const context = `${label}: ${JSON.stringify(result)}`;
      expect(result.inside, context).toBe(true);
      expect(result.focusRetained, context).toBe(true);
      expect(result.hit, context).toBe(true);
    }
  }

  async function landingHeroRotatorMetric({ lang, width, height, motion = 'no-preference', textScale = 1 }) {
    await page.call('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: motion }],
    });
    try {
      await page.goto(`${baseUrl}/?stay=1&lang=${lang}`, width, height, 900);
      await page.waitFor(() => document.querySelector('.rotator-words')?.dataset.rotatorInitialized === 'true');
      if (textScale !== 1) {
        await page.evaluate(`(() => {
          document.documentElement.style.fontSize = '${Math.round(textScale * 100)}%';
          window.dispatchEvent(new Event('resize'));
        })()`);
        await delay(350);
      }
      await page.evaluate(`(() => document.fonts?.ready ? document.fonts.ready.then(() => true) : true)()`);
      await delay(120);
      return await page.evaluate(`(() => {
        const doc = document.documentElement;
        const body = document.body;
        const rectFor = (el) => {
          const rect = el?.getBoundingClientRect();
          return rect ? {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          } : null;
        };
        const intersects = (a, b) => !!a && !!b
          && Math.max(a.left, b.left) < Math.min(a.right, b.right) - 0.5
          && Math.max(a.top, b.top) < Math.min(a.bottom, b.bottom) - 0.5;
        const title = document.querySelector('.hero-title');
        const line1 = title?.querySelector(':scope > span:first-child');
        const rotator = document.querySelector('.hero-rotator');
        const prefix = document.querySelector('.rotator-prefix');
        const wrap = document.querySelector('.rotator-words');
        const words = [...document.querySelectorAll('.rotator-word')].map((word) => {
          const style = getComputedStyle(word);
          return {
            text: word.textContent.trim(),
            hidden: word.hidden,
            display: style.display,
            visibility: style.visibility,
            opacity: Number(style.opacity),
            className: word.className,
            rect: rectFor(word),
          };
        });
        const visibleWords = words.filter((word) => !word.hidden
          && word.display !== 'none'
          && word.visibility !== 'hidden'
          && word.opacity > 0.02
          && word.rect
          && word.rect.width > 0
          && word.rect.height > 0);
        const wordOverlaps = [];
        for (let i = 0; i < visibleWords.length; i += 1) {
          for (let j = i + 1; j < visibleWords.length; j += 1) {
            if (intersects(visibleWords[i].rect, visibleWords[j].rect)) {
              wordOverlaps.push([visibleWords[i].text, visibleWords[j].text]);
            }
          }
        }
        return {
          lang: doc.lang,
          dir: doc.dir,
          overflowX: Math.max(0, doc.scrollWidth - window.innerWidth, body.scrollWidth - window.innerWidth),
          titleText: title?.innerText.trim() || '',
          wrapWidth: rectFor(wrap)?.width || 0,
          wrapVar: wrap ? getComputedStyle(wrap).getPropertyValue('--rotator-word-width').trim() : '',
          visibleWordCount: visibleWords.length,
          visibleWords: visibleWords.map((word) => word.text),
          hiddenWordCount: words.filter((word) => word.hidden).length,
          wordOverlaps,
          prefixWordOverlap: visibleWords.some((word) => intersects(rectFor(prefix), word.rect)),
          lineRotatorOverlap: intersects(rectFor(line1), rectFor(rotator)),
        };
      })()`);
    } finally {
      await page.call('Emulation.setEmulatedMedia', { features: [] });
    }
  }

  async function landingHeroMediaMetric({ width, height, theme }) {
    await page.goto(`${baseUrl}/?stay=1&theme=${theme}`, width, height, 700);
    await page.evaluate(`(() => {
      document.documentElement.dataset.theme = '${theme}';
      try {
        localStorage.setItem('habla.themePreference', '${theme}');
        localStorage.setItem('theme', '${theme}');
        localStorage.setItem('habla.theme', '${theme}');
      } catch {}
      return true;
    })()`);
    await page.waitFor(() => {
      const img = document.querySelector('.hero-human-media img');
      return img?.complete && img.naturalWidth > 0;
    });
    await delay(160);
    return page.evaluate(`(() => {
      const rectFor = (el) => {
        const rect = el?.getBoundingClientRect();
        return rect ? {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        } : null;
      };
      const area = (rect) => (rect ? Math.max(0, rect.width) * Math.max(0, rect.height) : 0);
      const overlap = (a, b) => {
        if (!a || !b) return 0;
        return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
          * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      };
      const doc = document.documentElement;
      const body = document.body;
      const hero = document.querySelector('.hero-2026');
      const visual = document.querySelector('.hero-visual');
      const human = document.querySelector('.hero-human-media');
      const img = document.querySelector('.hero-human-media img');
      const card = document.querySelector('.hero-chat-card');
      const people = document.querySelector('#people-practicing');
      const humanStyle = human ? getComputedStyle(human) : null;
      const visualRect = rectFor(visual);
      const humanRect = rectFor(human);
      const cardRect = rectFor(card);
      const humanArea = area(humanRect);
      const overlapArea = overlap(humanRect, cardRect);
      return {
        theme: doc.dataset.theme,
        overflowX: Math.max(0, doc.scrollWidth - innerWidth, body.scrollWidth - innerWidth),
        heroBottom: rectFor(hero)?.bottom ?? 0,
        peopleTop: rectFor(people)?.top ?? 0,
        visualHeight: visualRect?.height ?? 0,
        humanDisplay: humanStyle?.display || '',
        humanOpacity: Number(humanStyle?.opacity || 0),
        humanWidth: humanRect?.width || 0,
        humanHeight: humanRect?.height || 0,
        cardWidth: cardRect?.width || 0,
        imageNaturalWidth: img?.naturalWidth || 0,
        imageCurrentSrc: img?.currentSrc || '',
        imageNaturalHeight: img?.naturalHeight || 0,
        overlapRatio: humanArea ? overlapArea / humanArea : 0,
      };
    })()`);
  }

  async function landingBlogMetric(width, height) {
    await page.goto(`${baseUrl}/?stay=1`, width, height, 350);
    await page.evaluate(`(() => {
      localStorage.setItem('selectedLanguage', 'es');
      localStorage.setItem('habla.lang', 'es');
    })()`);
    await page.goto(`${baseUrl}/?stay=1&qaLang=es#blog`, width, height, 900);
    if (width <= 720) {
      await page.evaluate(`document.querySelector('[data-action="toggle-landing-explore"]')?.click()`);
    }
    await page.waitFor(() => document.querySelectorAll('.blog-feature-thumb').length === 5);
    return page.evaluate(`(() => {
      const doc = document.documentElement;
      const body = document.body;
      const section = document.querySelector('#blog');
      const shell = document.querySelector('.blog-lead-shell');
      const copy = document.querySelector('.blog-lead-copy');
      const grid = document.querySelector('.blog-feature-grid');
      const images = [...document.querySelectorAll('.blog-feature-thumb')];
      const cards = [...document.querySelectorAll('.blog-feature-card')];
      const rectFor = (el) => {
        const rect = el?.getBoundingClientRect();
        return rect ? {
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        } : null;
      };
      const imageRects = images.map((image) => {
        const rect = image.getBoundingClientRect();
        return {
          attrHeight: Number(image.getAttribute('height') || 0),
          height: rect.height,
          width: rect.width,
        };
      });
      const cardRects = cards.map((card) => rectFor(card));
      const rawKeys = [...body.innerText.matchAll(/\\b(?:blogLead|chat|common|errors|home|langPicker|nav|voice2)\\.[A-Za-z0-9_.-]+\\b/g)].map((m) => m[0]);
      return {
        lang: doc.dataset.lang || doc.lang,
        overflowX: Math.max(0, doc.scrollWidth - innerWidth, body.scrollWidth - innerWidth),
        rawKeys,
        sectionHeight: rectFor(section)?.height || 0,
        copyRect: rectFor(copy),
        gridRect: rectFor(grid),
        shellColumnCount: shell ? getComputedStyle(shell).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        gridColumnCount: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        imageRects,
        maxImageHeight: imageRects.length ? Math.max(...imageRects.map((image) => image.height)) : 0,
        maxCardHeight: cardRects.length ? Math.max(...cardRects.map((card) => card?.height || 0)) : 0,
      };
    })()`);
  }

  async function generatedBlogImageMetric(path, width, height) {
    await page.goto(`${baseUrl}${path}`, width, height, 900);
    await page.waitFor(() => document.querySelector('.blog-card-image, .blog-cover img, .blog-hero-visual img'));
    return page.evaluate(`(() => {
      const doc = document.documentElement;
      const body = document.body;
      const images = [...document.querySelectorAll('.blog-card-image, .blog-cover img, .blog-hero-visual img')];
      const imageRects = images.map((image) => {
        const rect = image.getBoundingClientRect();
        return {
          className: image.className || image.parentElement?.className || '',
          attrHeight: Number(image.getAttribute('height') || 0),
          height: rect.height,
          width: rect.width,
        };
      });
      return {
        overflowX: Math.max(0, doc.scrollWidth - innerWidth, body.scrollWidth - innerWidth),
        imageRects,
        maxImageHeight: imageRects.length ? Math.max(...imageRects.map((image) => image.height)) : 0,
      };
    })()`);
  }

  async function dashboardContrastMetric(path, theme, selectors) {
    await page.goto(`${baseUrl}${path}`, 1280, 800, 700);
    await waitForRendererFixture(path);
    await page.evaluate(`document.documentElement.dataset.theme = '${theme}'`);
    return page.evaluate(`(() => {
      const selectors = ${JSON.stringify(selectors)};
      const parseColor = (value) => {
        const raw = String(value || '').trim();
        const match = raw.match(/rgba?\\(([^)]+)\\)/);
        if (match) {
          const parts = match[1].replace(/\\//g, ' ').split(/[\\s,]+/).filter(Boolean);
          return {
            r: Number(parts[0]) || 0,
            g: Number(parts[1]) || 0,
            b: Number(parts[2]) || 0,
            a: parts.length > 3 ? Number(parts[3]) : 1,
          };
        }
        const srgb = raw.match(/color\\(srgb\\s+([^\\s]+)\\s+([^\\s]+)\\s+([^\\s/]+)(?:\\s*\\/\\s*([^\\s]+))?\\)/);
        if (srgb) {
          const channel = (part) => {
            const n = Number(part);
            return n <= 1 ? Math.round(n * 255) : n;
          };
          return {
            r: channel(srgb[1]),
            g: channel(srgb[2]),
            b: channel(srgb[3]),
            a: srgb[4] ? Number(srgb[4]) : 1,
          };
        }
        const parts = [];
        return {
          r: Number(parts[0]) || 0,
          g: Number(parts[1]) || 0,
          b: Number(parts[2]) || 0,
          a: 0,
        };
      };
      const composite = (fg, bg) => {
        const a = fg.a + bg.a * (1 - fg.a);
        if (a <= 0) return { r: 255, g: 255, b: 255, a: 1 };
        return {
          r: Math.round((fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a),
          g: Math.round((fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a),
          b: Math.round((fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a),
          a,
        };
      };
      const channel = (value) => {
        const srgb = value / 255;
        return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      };
      const luminance = (color) => 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
      const contrast = (a, b) => {
        const lighter = Math.max(luminance(a), luminance(b));
        const darker = Math.min(luminance(a), luminance(b));
        return (lighter + 0.05) / (darker + 0.05);
      };
      const effectiveBackground = (el) => {
        const layers = [];
        let hasBackgroundImage = false;
        for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (
            node !== document.body
            && node !== document.documentElement
            && style.backgroundImage
            && style.backgroundImage !== 'none'
          ) hasBackgroundImage = true;
          const bg = parseColor(style.backgroundColor);
          if (bg.a > 0) layers.push(bg);
        }
        let base = '${theme}' === 'dark'
          ? { r: 10, g: 14, b: 39, a: 1 }
          : { r: 248, g: 250, b: 252, a: 1 };
        for (let i = layers.length - 1; i >= 0; i -= 1) base = composite(layers[i], base);
        return { color: base, hasBackgroundImage };
      };
      return selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector)).map((el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        if (
          style.display === 'none'
          || style.visibility === 'hidden'
          || rect.width <= 0
          || rect.height <= 0
          || !el.textContent.trim()
        ) return null;
        const fg = parseColor(style.color);
        const bg = effectiveBackground(el);
        if (bg.hasBackgroundImage) return null;
        return {
          selector,
          text: el.textContent.trim().slice(0, 80),
          ratio: Math.round(contrast(fg, bg.color) * 100) / 100,
        };
      })).filter(Boolean);
    })()`);
  }

  async function renderedThemeAuditMetric(path, theme, audit) {
    await page.goto(`${baseUrl}${path}`, 1280, 900, 800);
    await waitForRendererFixture(path);
    await page.waitForVisualReady();
    await page.evaluate(`(() => {
      const auditStyle = document.createElement('style');
      auditStyle.dataset.themeAudit = 'true';
      auditStyle.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
      document.head.appendChild(auditStyle);
      localStorage.setItem('habla.themePreference', '${theme}');
      localStorage.setItem('theme', '${theme}');
      localStorage.setItem('habla.theme', '${theme}');
      document.documentElement.dataset.theme = '${theme}';
      document.documentElement.getBoundingClientRect();
      return true;
    })()`);
    await delay(150);
    return page.evaluate(`(() => {
      const audit = ${JSON.stringify(audit)};
      const parseColor = (value) => {
        const raw = String(value || '').trim();
        const match = raw.match(/rgba?\\(([^)]+)\\)/);
        if (match) {
          const parts = match[1].replace(/\\//g, ' ').split(/[\\s,]+/).filter(Boolean);
          return {
            r: Number(parts[0]) || 0,
            g: Number(parts[1]) || 0,
            b: Number(parts[2]) || 0,
            a: parts.length > 3 ? Number(parts[3]) : 1,
          };
        }
        const srgb = raw.match(/color\\(srgb\\s+([^\\s]+)\\s+([^\\s]+)\\s+([^\\s/]+)(?:\\s*\\/\\s*([^\\s]+))?\\)/);
        if (srgb) {
          const channel = (part) => {
            const n = Number(part);
            return n <= 1 ? Math.round(n * 255) : n;
          };
          return {
            r: channel(srgb[1]),
            g: channel(srgb[2]),
            b: channel(srgb[3]),
            a: srgb[4] ? Number(srgb[4]) : 1,
          };
        }
        return { r: 0, g: 0, b: 0, a: 0 };
      };
      const composite = (fg, bg) => {
        const a = fg.a + bg.a * (1 - fg.a);
        if (a <= 0) return { r: 255, g: 255, b: 255, a: 1 };
        return {
          r: Math.round((fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a),
          g: Math.round((fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a),
          b: Math.round((fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a),
          a,
        };
      };
      const channel = (value) => {
        const srgb = value / 255;
        return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      };
      const luminance = (color) => 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
      const contrast = (a, b) => {
        const lighter = Math.max(luminance(a), luminance(b));
        const darker = Math.min(luminance(a), luminance(b));
        return (lighter + 0.05) / (darker + 0.05);
      };
      const effectiveBackground = (el) => {
        const layers = [];
        let hasBackgroundImage = false;
        for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (
            node !== document.body
            && node !== document.documentElement
            && style.backgroundImage
            && style.backgroundImage !== 'none'
          ) hasBackgroundImage = true;
          const bg = parseColor(style.backgroundColor);
          if (bg.a > 0) layers.push(bg);
        }
        let base = '${theme}' === 'dark'
          ? { r: 10, g: 14, b: 39, a: 1 }
          : { r: 248, g: 250, b: 252, a: 1 };
        for (let i = layers.length - 1; i >= 0; i -= 1) base = composite(layers[i], base);
        return { color: base, hasBackgroundImage };
      };
      const visible = (el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && Number(style.opacity || 1) > 0.05
          && rect.width > 0
          && rect.height > 0;
      };
      const describe = (el, selector) => ({
        selector,
        text: el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 90),
      });
      const textFailures = (audit.textSelectors || []).flatMap((selector) => Array.from(document.querySelectorAll(selector)).map((el) => {
        if (!visible(el) || !el.textContent.trim()) return null;
        const style = getComputedStyle(el);
        const bg = effectiveBackground(el);
        if (bg.hasBackgroundImage) return null;
        const fg = parseColor(style.color);
        const size = parseFloat(style.fontSize) || 16;
        const weight = parseFloat(style.fontWeight) || 400;
        const threshold = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
        const ratio = Math.round(contrast(fg, bg.color) * 100) / 100;
        if (ratio >= threshold) return null;
        return { ...describe(el, selector), ratio, threshold };
      })).filter(Boolean);
      const controlFailures = (audit.controlSelectors || []).flatMap((selector) => Array.from(document.querySelectorAll(selector)).map((el) => {
        if (!visible(el)) return null;
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const sizeFailure = Math.min(rect.width, rect.height) < 44;
        const bg = effectiveBackground(el);
        let contrastFailure = false;
        let ratio = null;
        if (!bg.hasBackgroundImage && el.textContent.trim()) {
          ratio = Math.round(contrast(parseColor(style.color), bg.color) * 100) / 100;
          contrastFailure = ratio < 4.5;
        }
        if (!sizeFailure && !contrastFailure) return null;
        return {
          ...describe(el, selector),
          ratio,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          sizeFailure,
          contrastFailure,
        };
      })).filter(Boolean);
      const gradientTextFailures = (audit.gradientControlSelectors || []).flatMap((selector) => Array.from(document.querySelectorAll(selector)).map((el) => {
        if (!visible(el) || !el.textContent.trim()) return null;
        const style = getComputedStyle(el);
        const stops = String(style.backgroundImage || '').match(/rgba?\\([^)]*\\)|color\\(srgb\\s+[^)]*\\)/g) || [];
        if (!stops.length) return { ...describe(el, selector), reason: 'missing-gradient-stops' };
        const fg = parseColor(style.color);
        const ratios = stops
          .map((stop) => parseColor(stop))
          .filter((stop) => stop.a > 0)
          .map((stop) => Math.round(contrast(fg, stop) * 100) / 100);
        const minimumRatio = ratios.length ? Math.min(...ratios) : 0;
        if (minimumRatio >= 4.5) return null;
        return { ...describe(el, selector), minimumRatio, threshold: 4.5 };
      })).filter(Boolean);
      const lineFailures = (audit.lineSelectors || []).flatMap((selector) => Array.from(document.querySelectorAll(selector)).flatMap((el) => {
        if (!visible(el)) return [];
        const style = getComputedStyle(el);
        const bg = effectiveBackground(el);
        if (bg.hasBackgroundImage) return [];
        // WCAG 1.4.11 adjacent-colors example 3: a contrasting control fill
        // identifies the boundary even when its decorative border does not.
        // https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
        const outside = effectiveBackground(el.parentElement);
        if (!outside.hasBackgroundImage && contrast(bg.color, outside.color) >= 3) return [];
        return ['Top', 'Right', 'Bottom', 'Left'].map((side) => {
          const width = parseFloat(style[\`border\${side}Width\`]) || 0;
          if (width <= 0) return null;
          const border = parseColor(style[\`border\${side}Color\`]);
          if (border.a <= 0) return null;
          const measured = contrast(composite(border, bg.color), bg.color);
          const ratio = Math.round(measured * 100) / 100;
          if (measured >= 3) return null;
          return { ...describe(el, selector), side, ratio, threshold: 3 };
        }).filter(Boolean);
      }));
      return {
        textFailures,
        controlFailures,
        gradientTextFailures,
        lineFailures,
        themeDebug: {
          requested: '${theme}',
          applied: document.documentElement.dataset.theme || '',
        },
      };
    })()`);
  }

  it('keeps landing first folds visible and horizontally contained', async () => {
    for (const [width, height] of VIEWPORTS) {
      const metrics = await metricFor('/?stay=1', width, height, 500);
      expect(metrics.overflowX, `${width}x${height} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.rawKeys, `${width}x${height} raw keys`).toEqual([]);
      expect(metrics.heroClipping, `${width}x${height} clipped hero elements`).toEqual([]);
      expect(metrics.snapshotsTop, `${width}x${height} app snapshots`).toBeGreaterThan(0);
      expect(metrics.carouselButtonCount, `${width}x${height} carousel buttons`).toBe(width <= 640 ? 4 : 0);
      if (metrics.carouselButtonCount) expect(metrics.minTapTarget, `${width}x${height} carousel tap target`).toBeGreaterThanOrEqual(44);
      expect(metrics.captionsOverflow, `${width}x${height} caption overflow`).toEqual([]);
      expect(metrics.tracks.map((track) => track.itemCount), `${width}x${height} carousel item counts`).toEqual([5, 4]);
      if ((width === 1440 && height === 900) || (width === 1280 && height === 720)) {
        // The image-led hero is taller; the primary decision must still fit
        // in the desktop first fold, without pushing the next section away.
        expect(metrics.heroCtaBottom, `${width}x${height} first-fold CTAs`).toBeGreaterThan(0);
        expect(metrics.heroCtaBottom, `${width}x${height} first-fold CTAs`).toBeLessThanOrEqual(height);
        expect(metrics.peopleTop, `${width}x${height} next section proximity`).toBeLessThanOrEqual(height * 1.5);
        const peopleTrack = metrics.tracks.find((track) => track.className.includes('people-practicing-track'));
        const snapshotTrack = metrics.tracks.find((track) => track.className.includes('snapshot-track'));
        expect(peopleTrack.firstWidth / peopleTrack.clientWidth, `${width}x${height} editorial photo columns`).toBeGreaterThanOrEqual(0.45);
        expect(peopleTrack.firstWidth / peopleTrack.clientWidth, `${width}x${height} editorial photo columns`).toBeLessThanOrEqual(0.51);
        expect(snapshotTrack.firstWidth / snapshotTrack.clientWidth, `${width}x${height} featured Voice panel`).toBeGreaterThanOrEqual(0.99);
      }
      if (width <= 640) {
        for (const track of metrics.tracks) {
          expect(track.firstWidth / track.clientWidth, `${width}x${height} swipe card and next-card cue`).toBeGreaterThanOrEqual(0.85);
        }
      }
    }
  }, 60_000);

  // The static server has no authenticated runtime. Execute this explicit
  // integration gate with the demo-only proxy from seo-emulator-server.mjs.
  it.skipIf(!process.env.HABLAYA_AUTH_QA_BASE_URL)('keeps landing acquisition auth contained, scrollable and keyboard operable at approved widths', async () => {
    const authBaseUrl = process.env.HABLAYA_AUTH_QA_BASE_URL;
    expect(authBaseUrl).toBe('http://127.0.0.1:4310');
    const authDiagnostics = { exceptions: [], failedRequests: [] };
    const stopExceptions = page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => authDiagnostics.exceptions.push(exceptionDetails?.exception?.description || exceptionDetails?.text));
    const stopFailures = page.on('Network.loadingFailed', ({ errorText }) => authDiagnostics.failedRequests.push(errorText));
    const cases = [[320, 568, 1], [390, 844, 1], [412, 915, 1], [768, 1024, 1], [1366, 768, 1], [390, 844, 2]];
    for (const [width, height, textScale] of cases) {
      // A unique query forces a new document after Escape; same-URL fragment
      // navigation can otherwise keep the intentionally closed modal closed.
      await page.goto(`${authBaseUrl}/index.html?stay=1&entry=onboarding&target=en&lang=en&qa_viewport=${width}&qa_text=${textScale}#signup`, width, height, 600);
      try {
        await page.waitFor(() => document.querySelector('#auth-modal')?.style.display === 'flex', 60_000);
      } catch (error) {
        const state = await page.evaluate(`({ path: location.pathname, hash: location.hash, title: document.title, ready: document.readyState, modalDisplay: document.querySelector('#auth-modal')?.style.display, bodyPreview: document.body.innerText.slice(0, 200) })`);
        stopExceptions(); stopFailures();
        throw new Error(`${error.message}: ${JSON.stringify({ width, height, textScale, state, ...authDiagnostics })}`);
      }
      const metrics = await page.evaluate(`(() => {
        document.documentElement.style.fontSize = '${textScale * 100}%';
        const modal = document.querySelector('#auth-modal');
        const card = modal.querySelector('.modal-content');
        const rect = modal.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        card.scrollTop = card.scrollHeight;
        const scrollable = card.scrollHeight <= card.clientHeight + 1 || card.scrollTop > 0;
        const focusables = [...card.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])')]
          .filter((element) => element.offsetParent !== null);
        focusables.at(-1)?.focus();
        return {
          rect: { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom },
          viewportWidth: document.documentElement.clientWidth,
          rootRight: document.documentElement.getBoundingClientRect().right,
          modalStyle: { width: getComputedStyle(modal).width, right: getComputedStyle(modal).right, position: getComputedStyle(modal).position },
          card: { left: cardRect.left, right: cardRect.right, top: cardRect.top, bottom: cardRect.bottom },
          overflow: card.scrollWidth - card.clientWidth,
          scrollable,
          hasControls: focusables.length > 2,
          truthfulHeading: !card.textContent.includes('in 3 minutes'),
        };
      })()`);
      const label = `${width}x${height} ${textScale * 100}% text`;
      expect(Math.abs(metrics.rect.top), `${label} backdrop top`).toBeLessThanOrEqual(1);
      expect(Math.abs(metrics.rect.left), `${label} backdrop left`).toBeLessThanOrEqual(1);
      // The root's stable scrollbar gutter reserves15px on desktop Chrome;
      // its layout box is narrower even when clientWidth includes the gutter.
      expect(Math.abs(metrics.rect.right - metrics.rootRight), `${label} backdrop covers the root layout box`).toBeLessThanOrEqual(1);
      expect(Math.abs(metrics.rect.bottom - height), `${label} backdrop bottom`).toBeLessThanOrEqual(1);
      expect(metrics.card.left, `${label} card left`).toBeGreaterThanOrEqual(-1);
      expect(metrics.card.right, `${label} card right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.card.top, `${label} card top`).toBeGreaterThanOrEqual(-1);
      expect(metrics.card.bottom, `${label} card bottom`).toBeLessThanOrEqual(height + 1);
      expect(metrics.overflow, `${label} horizontal content overflow`).toBeLessThanOrEqual(1);
      expect(metrics.scrollable, `${label} inner scroll reaches content`).toBe(true);
      expect(metrics.hasControls, `${label} auth controls`).toBe(true);
      expect(metrics.truthfulHeading, `${label} honest signup heading`).toBe(true);
      await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      expect(await page.evaluate(`document.querySelector('#auth-modal').contains(document.activeElement)`), `${label} Tab remains in dialog`).toBe(true);
      await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      expect(await page.evaluate(`getComputedStyle(document.querySelector('#auth-modal')).display`), `${label} Escape closes dialog`).toBe('none');
    }
    stopExceptions(); stopFailures();
  }, 180_000);

  it('restores the same public exercise before Talk delegation after a real document reload', async () => {
    await page.goto(`${baseUrl}/tests/public-practice-refresh-fixture.html`, 390, 844, 350);
    await page.waitFor(() => document.documentElement.dataset.fixtureReady === 'true');
    const snapshot = () => page.evaluate(`({ error: document.documentElement.dataset.fixtureError || '',
      bootCount: window.__refreshFixture.bootCount, initialPrompt: window.__refreshFixture.initialPrompt,
      calls: window.__refreshFixture.calls, mounted: window.__refreshFixture.mounted,
      state: window.__refreshFixture.state(), record: JSON.parse(sessionStorage.getItem(window.__refreshFixture.storageKey)),
      visible: document.querySelector('[data-restored-practice]')?.textContent })`);
    const before = await snapshot();
    expect(before.error).toBe(''); expect(before.initialPrompt).toBeFalsy();
    expect(before.calls).toHaveLength(1); expect(before.calls[0].method).toBe('GET');
    expect(before.mounted[0].params).toMatchObject({ lang: 'en', nativeLanguage: 'es', level: 'A0' });
    expect(before.visible).toContain('practice-existing-text A0');
    await page.call('Page.reload', { ignoreCache: true });
    await page.waitFor(`() => document.documentElement.dataset.fixtureReady === 'true' && window.__refreshFixture?.bootCount === ${before.bootCount + 1}`);
    const after = await snapshot();
    expect(after.error).toBe(''); expect(after.initialPrompt).toBeFalsy();
    expect(after.record).toEqual(before.record);
    expect(after.calls).toEqual(before.calls);
    expect(after.state.activePrompt).toMatchObject({ originPracticeId: 'en-hotel-b1-v1', practiceRunId: 'practice-existing-text' });
    expect(after.mounted).toHaveLength(1); expect(after.visible).toBe(before.visible);
    await page.goto(`${baseUrl}/tests/public-practice-refresh-fixture.html?owner=other-account`, 390, 844, 350);
    await page.waitFor(() => document.documentElement.dataset.fixtureReady === 'true');
    const wrongOwner = await snapshot();
    expect(wrongOwner.error).toBe('stale_practice_restore');
    expect(wrongOwner.calls).toEqual([]); expect(wrongOwner.mounted).toEqual([]);
  }, 60_000);

  it('mounts the real public practice handoff for EN FR KO and starts only after an explicit choice', async () => {
    for (const lang of ['en', 'fr', 'ko']) {
      await page.goto(`${baseUrl}/tests/public-practice-handoff-fixture.html?lang=${lang}`, 390, 844, 450);
      await page.waitFor(() => document.documentElement.dataset.fixtureReady === 'true');
      const before = await page.evaluate(`(() => {
        const fixture = window.__publicPracticeFixture;
        const card = document.querySelector('[data-public-practice-handoff]');
        return { id: card?.dataset.publicPracticeHandoff, text: card?.textContent,
          buttons: [...card.querySelectorAll('button')].map(button => ({ text: button.textContent, height: button.getBoundingClientRect().height })),
          calls: fixture.calls, pending: JSON.parse(sessionStorage.getItem(fixture.storageKey)) };
      })()`);
      expect(before.id, `${lang} real card mounts with trusted definition`).toBe({ en: 'en-hotel-b1-v1', fr: 'fr-cafe-v1', ko: 'ko-restaurant-v1' }[lang]);
      expect(before.text, `${lang} target visible`).toContain(lang.toUpperCase());
      expect(before.buttons, `${lang} voice/text/dismiss buttons`).toHaveLength(3);
      expect(before.buttons.every(button => button.text && button.height > 0), `${lang} actions visible`).toBe(true);
      expect(before.calls.map(call => call.method), `${lang} mount is read-only`).toEqual(['GET']);
      expect(before.pending.runId, `${lang} mount does not consume intent`).toBeFalsy();
      expect(before.pending.definition, `${lang} trusted definition is not serialized`).toBeUndefined();
      await page.evaluate(`document.querySelectorAll('[data-public-practice-handoff] button')[1].click()`);
      await page.waitFor(() => window.__publicPracticeFixture.navigations.length === 1);
      const after = await page.evaluate(`({ calls: window.__publicPracticeFixture.calls, navigations: window.__publicPracticeFixture.navigations, conversation: window.__publicPracticeFixture.conversation() })`);
      expect(after.calls.filter(call => call.method === 'POST')).toHaveLength(1);
      expect(after.calls.at(-1).body).toMatchObject({ action: 'start', language: lang, surface: 'text' });
      expect(after.navigations[0]).toMatchObject({ route: 'talk', params: { mode: 'text' } });
      expect(after.conversation.level, `${lang} preserves actual account A0`).toBe('A0');
      expect(after.conversation.language).toBe(lang);
    }
    await page.goto(`${baseUrl}/tests/public-practice-handoff-fixture.html?lang=en&conflict=1`, 390, 844, 450);
    await page.waitFor(() => document.documentElement.dataset.fixtureReady === 'true');
    const conflict = await page.evaluate(`({ buttons: [...document.querySelectorAll('[data-public-practice-handoff] button')].map(button => button.textContent), status: document.querySelector('[data-public-practice-handoff] [role="status"]').textContent, calls: window.__publicPracticeFixture.calls, profile: window.__publicPracticeFixture.profile, pending: JSON.parse(sessionStorage.getItem(window.__publicPracticeFixture.storageKey)) })`);
    expect(conflict.buttons).toHaveLength(1);
    expect(conflict.status).toContain('ES');
    expect(conflict.profile.targetLanguage).toBe('es');
    expect(conflict.calls.map(call => call.method)).toEqual(['GET']);
    expect(conflict.pending.runId).toBeFalsy();
  }, 90_000);

  it('keeps mobile landing startup lean while loading analytics exactly once by DOM readiness', async () => {
    const requested = [];
    const off = page.on('Network.requestWillBeSent', ({ request }) => {
      if (request?.url) requested.push(request.url);
    });
    await page.call('Network.setCacheDisabled', { cacheDisabled: true });
    try {
      await page.goto(`${baseUrl}/?stay=1&lang=es&startup=1`, 390, 844, 650);
    } finally {
      off();
      await page.call('Network.setCacheDisabled', { cacheDisabled: false });
    }

    const metrics = await page.evaluate(`(() => {
      const doc = document.documentElement;
      const body = document.body;
      const heroImg = document.querySelector('.hero-human-media img');
      const heroStyle = heroImg ? getComputedStyle(heroImg.closest('.hero-human-media')) : null;
      return {
        overflowX: Math.max(0, doc.scrollWidth - innerWidth, body.scrollWidth - innerWidth),
        styleHrefs: [...document.querySelectorAll('link[rel="stylesheet"]')].map((link) => link.href),
        resources: performance.getEntriesByType('resource').map((entry) => entry.name),
        analyticsStartTimes: performance.getEntriesByType('resource')
          .filter((entry) => entry.name.includes('googletagmanager.com/gtag/js'))
          .map((entry) => entry.startTime),
        analyticsStartMarker: Number(window.__hablaAnalyticsStartAt),
        domContentLoaded: performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd || 0,
        analyticsConfigCount: (window.dataLayer || []).filter((entry) => entry?.[0] === 'config' && entry?.[1] === 'G-F084C7YSJJ').length,
        heroDisplay: heroStyle?.display || '',
        heroNaturalWidth: heroImg?.naturalWidth || 0,
        heroFetchPriority: heroImg?.fetchPriority || heroImg?.getAttribute('fetchpriority') || '',
      };
    })()`);

    const requestLog = requested.join('\n');
    const resourceLog = metrics.resources.join('\n');
    const combinedLog = `${requestLog}\n${resourceLog}`;
    expect(metrics.overflowX, '390x844 landing overflow').toBeLessThanOrEqual(1);
    expect(metrics.styleHrefs.some((href) => href.includes('/tailwind.min.css') || href.includes('/assets/tailwind-')), 'tailwind loaded').toBe(true);
    expect(metrics.styleHrefs.some((href) => href.includes('/style.min.css') || href.includes('/assets/public-')), 'public style loaded').toBe(true);
    expect(metrics.heroDisplay, 'phone hero image visible').toBe('block');
    expect(metrics.heroNaturalWidth, 'phone responsive image decoded').toBeGreaterThan(0);
    expect(metrics.heroNaturalWidth, 'phone responsive image budget').toBeLessThanOrEqual(640);
    expect(metrics.heroFetchPriority, 'phone hero image priority').toBe('high');
    expect(metrics.styleHrefs.some((href) => /\/assets\/landing-[^/]+\.css$/.test(href)), 'homepage-only stylesheet loaded').toBe(true);
    const analyticsRequests = requested.filter((url) => url.includes('googletagmanager.com/gtag/js'));
    const analyticsStarts = metrics.analyticsStartTimes.length
      ? metrics.analyticsStartTimes
      : [metrics.analyticsStartMarker].filter(Number.isFinite);
    expect(analyticsRequests, 'one analytics network request').toHaveLength(1);
    expect(analyticsStarts, 'one analytics start record').toHaveLength(1);
    expect(metrics.analyticsConfigCount, 'one analytics config/page view').toBe(1);
    expect(analyticsStarts[0], 'analytics starts by DOM readiness or the one-second fallback')
      .toBeLessThanOrEqual(Math.min(metrics.domContentLoaded || 1000, 1000) + 250);
    for (const blocked of [
      'firebase-app-compat.js',
      'firebase-auth-compat.js',
      'animate.min.css',
      '/vendor/fontawesome/css/all.min.css',
      '/images/generated/landing-human-moment.webp',
    ]) {
      expect(combinedLog, `early request for ${blocked}`).not.toContain(blocked);
    }
  }, 30_000);

  it('keeps the landing hero human image prominent without becoming a mobile backdrop', async () => {
    const prominentCases = [
      [1440, 900],
      [1366, 768],
      [1280, 720],
      [1024, 768],
      [768, 1024],
    ];
    const compactCases = [
      [430, 932],
      [390, 844],
      [360, 640],
      [932, 430],
      [844, 390],
    ];

    for (const theme of ['light', 'dark']) {
      for (const [width, height] of prominentCases) {
        const metrics = await landingHeroMediaMetric({ width, height, theme });
        const label = `${theme} ${width}x${height}`;
        expect(metrics.theme, `${label} theme`).toBe(theme);
        expect(metrics.overflowX, `${label} overflow`).toBeLessThanOrEqual(1);
        expect(metrics.imageNaturalWidth, `${label} responsive image decoded`).toBeGreaterThan(0);
        expect(metrics.imageCurrentSrc, `${label} responsive source`).toMatch(/\/images\/responsive\/landing-human-moment-(320|640|960)\.(avif|webp)$/);
        expect(metrics.imageNaturalWidth, `${label} responsive image width ceiling`).toBeLessThanOrEqual(960);
        expect(metrics.imageNaturalHeight, `${label} responsive image height`).toBeGreaterThan(0);
        expect(metrics.imageNaturalHeight, `${label} responsive image height ceiling`).toBeLessThanOrEqual(600);
        expect(metrics.humanDisplay, `${label} human image display`).not.toBe('none');
        expect(metrics.humanOpacity, `${label} human image opacity`).toBeGreaterThanOrEqual(0.98);
        expect(metrics.humanWidth, `${label} human image width`).toBeGreaterThanOrEqual(220);
        expect(metrics.overlapRatio, `${label} image overlap`).toBeLessThanOrEqual(0.45);
      }

      for (const [width, height] of compactCases) {
        const metrics = await landingHeroMediaMetric({ width, height, theme });
        const label = `${theme} ${width}x${height}`;
        expect(metrics.theme, `${label} theme`).toBe(theme);
        expect(metrics.overflowX, `${label} overflow`).toBeLessThanOrEqual(1);
        expect(metrics.imageNaturalWidth, `${label} image decoded`).toBeGreaterThan(0);
        expect(metrics.imageNaturalWidth, `${label} image width`).toBeLessThanOrEqual(960);
        expect(metrics.imageNaturalHeight, `${label} image height`).toBeGreaterThan(0);
        expect(metrics.imageCurrentSrc, `${label} responsive source`).toMatch(/\/images\/responsive\/landing-human-moment-(320|640|960)\.(avif|webp)$/);
        expect(metrics.humanDisplay, `${label} compact image visible`).toBe('block');
        expect(metrics.overlapRatio, `${label} image remains readable`).toBeLessThanOrEqual(width < 900 ? 0.01 : 0.45);
        expect(metrics.visualHeight, `${label} visual height`).toBeLessThanOrEqual(width < 900 ? 420 : 550);
        expect(metrics.peopleTop, `${label} next section proximity`).toBeLessThanOrEqual(height * 2.05);
      }
    }
  }, 80_000);

  it('keeps the landing hero rotator collision-free across locales and viewport stress', async () => {
    const cases = [
      { lang: 'es', width: 1440, height: 900 },
      { lang: 'es', width: 1366, height: 768 },
      { lang: 'es', width: 1280, height: 720 },
      { lang: 'es', width: 1024, height: 768 },
      { lang: 'es', width: 390, height: 844 },
      { lang: 'es', width: 320, height: 568 },
      { lang: 'es', width: 932, height: 430 },
      { lang: 'de', width: 1366, height: 768 },
      { lang: 'ru', width: 1366, height: 768 },
      { lang: 'hi', width: 1366, height: 768 },
      { lang: 'ar', width: 1366, height: 768 },
      { lang: 'es', width: 390, height: 844, motion: 'reduce' },
      { lang: 'es', width: 1366, height: 768, textScale: 1.25 },
    ];

    for (const testCase of cases) {
      const label = `${testCase.lang} ${testCase.width}x${testCase.height} ${testCase.motion || 'motion'} ${testCase.textScale || 1}x`;
      const metrics = await landingHeroRotatorMetric(testCase);
      expect(metrics.overflowX, `${label} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.visibleWordCount, `${label} visible word count`).toBe(1);
      expect(metrics.hiddenWordCount, `${label} hidden words`).toBeGreaterThanOrEqual(4);
      expect(metrics.wordOverlaps, `${label} word overlaps`).toEqual([]);
      expect(metrics.prefixWordOverlap, `${label} prefix overlap`).toBe(false);
      expect(metrics.lineRotatorOverlap, `${label} line overlap`).toBe(false);
      expect(metrics.wrapWidth, `${label} reserved width`).toBeGreaterThan(0);
      expect(metrics.wrapVar, `${label} measured width var`).toMatch(/px$/);
    }
  }, 60_000);

  it('keeps the landing blog magnet proportionate across responsive breakpoints', async () => {
    const cases = [
      [1440, 900],
      [1163, 956],
      [1024, 956],
      [390, 844],
      [360, 640],
      [932, 430],
    ];

    for (const [width, height] of cases) {
      const metrics = await landingBlogMetric(width, height);
      expect(metrics.overflowX, `${width}x${height} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.rawKeys, `${width}x${height} raw keys`).toEqual([]);
      expect(metrics.imageRects, `${width}x${height} image count`).toHaveLength(5);
      expect(metrics.imageRects.filter((image) => image.height >= 800), `${width}x${height} 864px image leak`).toEqual([]);
      expect(metrics.maxImageHeight, `${width}x${height} max image height`).toBeLessThanOrEqual(420);
      expect(metrics.maxCardHeight, `${width}x${height} max card height`).toBeLessThanOrEqual(700);
      expect(metrics.sectionHeight, `${width}x${height} section height`).toBeLessThanOrEqual(2500);
      expect(metrics.shellColumnCount, `${width}x${height} editorial shell`).toBe(1);
      expect(metrics.copyRect.bottom, `${width}x${height} copy before grid`).toBeLessThan(metrics.gridRect.top);
      expect(metrics.gridColumnCount, `${width}x${height} feature grid columns`).toBe(width <= 640 ? 1 : 3);
    }
  }, 60_000);

  it('keeps generated blog card and article images from using html height attributes', async () => {
    const cases = [
      { path: '/blog/es/', minImages: 6, maxImageHeight: 430 },
      { path: '/blog/es/hablaya-is-the-best/', minImages: 1, maxImageHeight: 520 },
    ];

    for (const { path, minImages, maxImageHeight } of cases) {
      const metrics = await generatedBlogImageMetric(path, 1163, 956);
      expect(metrics.overflowX, `${path} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.imageRects.length, `${path} image count`).toBeGreaterThanOrEqual(minImages);
      expect(metrics.imageRects.filter((image) => image.height >= 800), `${path} 864px image leak`).toEqual([]);
      expect(metrics.maxImageHeight, `${path} max image height`).toBeLessThanOrEqual(maxImageHeight);
    }
  }, 60_000);

  it('keeps generated blog and priority learn hubs stable at five mobile, tablet and desktop widths', async () => {
    const paths = [
      '/blog/',
      '/blog/en/',
      '/learn/en/',
      '/learn/es/',
      '/learn/fr/',
      '/learn/ko/',
      '/learn/de/',
      '/learn/tr/',
      '/blog/en/best-free-ai-language-tutor/',
      '/blog/en/ai-pronunciation-feedback/',
      '/blog/en/pwa-language-learning-app/',
      '/blog/en/ai-speaking-partner/',
    ];
    const viewports = [[320, 568], [390, 844], [412, 915], [768, 1024], [1366, 768]];
    const runtimeExceptions = [];
    const stopListening = page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
      runtimeExceptions.push(exceptionDetails?.exception?.description || exceptionDetails?.text || 'runtime exception');
    });
    const initScript = await page.addInitScript(`
      window.__seoLayoutShift = 0;
      window.__seoRuntimeErrors = [];
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) window.__seoLayoutShift += entry.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch {}
      addEventListener('error', (event) => window.__seoRuntimeErrors.push(String(event.message || 'window error')));
      addEventListener('unhandledrejection', (event) => window.__seoRuntimeErrors.push(String(event.reason || 'unhandled rejection')));
    `);

    try {
      for (const path of paths) {
        for (const [width, height] of viewports) {
          await page.goto(`${baseUrl}${path}`, width, height, 450);
          const metrics = await page.evaluate(`(async () => {
            if (document.fonts?.ready) {
              await Promise.race([
                document.fonts.ready,
                new Promise((resolve) => setTimeout(resolve, 1000)),
              ]);
            }
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const doc = document.documentElement;
            const body = document.body;
            const ctas = [...document.querySelectorAll('.blog-cta')];
            const ctaMetrics = ctas.map((cta) => {
              const rect = cta.getBoundingClientRect();
              const style = getComputedStyle(cta);
              return {
                position: style.position,
                width: rect.width,
                left: rect.left,
                right: rect.right,
                height: rect.height,
              };
            });
            return {
              overflowX: Math.max(0, doc.scrollWidth - innerWidth, body.scrollWidth - innerWidth),
              layoutShift: Number(window.__seoLayoutShift || 0),
              runtimeErrors: window.__seoRuntimeErrors || [],
              mainVisible: !!document.querySelector('main') && body.getBoundingClientRect().height > 0,
              headerCtaColors: [...document.querySelectorAll('.blog-mobile-start, .blog-nav-start')]
                .filter((cta) => cta.getBoundingClientRect().width > 0 && getComputedStyle(cta).visibility !== 'hidden')
                .map((cta) => getComputedStyle(cta).color),
              ctaOverflow: ctaMetrics.filter((cta) => cta.left < -1 || cta.right > innerWidth + 1),
              obstructiveCtas: ctaMetrics.filter((cta) => ['fixed', 'sticky'].includes(cta.position) && cta.height > innerHeight * 0.25),
            };
          })()`);
          const label = `${path} ${width}x${height}`;
          expect(metrics.overflowX, `${label} overflow`).toBeLessThanOrEqual(1);
          expect(metrics.layoutShift, `${label} CLS`).toBeLessThanOrEqual(0.1);
          expect(metrics.runtimeErrors, `${label} window errors`).toEqual([]);
          expect(metrics.mainVisible, `${label} main content`).toBe(true);
          expect(metrics.headerCtaColors.length, `${label} visible header action`).toBeGreaterThan(0);
          expect(metrics.headerCtaColors.every((color) => color === 'rgb(255, 255, 255)'), `${label} header CTA foreground`).toBe(true);
          expect(metrics.ctaOverflow, `${label} CTA overflow`).toEqual([]);
          expect(metrics.obstructiveCtas, `${label} obstructive CTA`).toEqual([]);
        }
      }
    } finally {
      stopListening();
      await page.removeInitScript(initScript);
    }

    expect(runtimeExceptions, 'priority SEO runtime exceptions').toEqual([]);
  }, 120_000);

  it('keeps generated blog, learn, trust, and legal public headers compact and operable on mobile', async () => {
    const cases = [
      { path: '/blog/en/', font: 'Bricolage Grotesque', dir: 'ltr' },
      { path: '/blog/ar/', font: 'Tahoma', dir: 'rtl' },
      { path: '/learn/hi/', font: 'Nirmala UI', dir: 'ltr' },
      { path: '/about.html', font: 'Bricolage Grotesque', dir: 'ltr' },
      { path: '/privacy.html', dir: 'ltr' },
      { path: '/terms.html', dir: 'ltr' },
    ];

    for (const testCase of cases) {
      await page.goto(`${baseUrl}${testCase.path}`, 320, 568, 350);
      const closed = await page.evaluate(`(() => {
        const doc = document.documentElement;
        const body = document.body;
        const header = document.querySelector('header');
        const brand = document.querySelector('.blog-brand, .brand');
        const logo = document.querySelector('.blog-brand-logo, .brand-logo');
        const start = document.querySelector('.blog-mobile-start, .legal-start-link');
        const toggle = document.querySelector('[data-public-menu-toggle]');
        const menu = document.querySelector('[data-public-menu]');
        const rect = (element) => {
          const value = element?.getBoundingClientRect();
          return value ? { top: value.top, left: value.left, right: value.right, width: value.width, height: value.height } : null;
        };
        return {
          dir: getComputedStyle(body).direction,
          font: getComputedStyle(body).fontFamily,
          overflowX: Math.max(0, doc.scrollWidth - innerWidth, body.scrollWidth - innerWidth),
          header: rect(header),
          brand: rect(brand),
          logo: rect(logo),
          start: rect(start),
          toggle: rect(toggle),
          menuDisplay: menu ? getComputedStyle(menu).display : '',
          expanded: toggle?.getAttribute('aria-expanded'),
        };
      })()`);
      const label = `${testCase.path} 320x568`;

      expect(closed.dir, `${label} direction`).toBe(testCase.dir);
      if (testCase.font) expect(closed.font, `${label} font stack`).toContain(testCase.font);
      expect(closed.overflowX, `${label} overflow`).toBeLessThanOrEqual(1);
      expect(closed.header.height, `${label} compact header`).toBeLessThanOrEqual(72);
      expect(closed.brand.height, `${label} brand target`).toBeGreaterThanOrEqual(44);
      expect(closed.logo.width, `${label} logo`).toBeGreaterThanOrEqual(90);
      expect(closed.start.height, `${label} start target`).toBeGreaterThanOrEqual(44);
      expect(closed.toggle.width, `${label} menu width`).toBeGreaterThanOrEqual(44);
      expect(closed.toggle.height, `${label} menu height`).toBeGreaterThanOrEqual(44);
      expect(Math.abs(closed.brand.top - closed.start.top), `${label} one-row start`).toBeLessThanOrEqual(1);
      expect(Math.abs(closed.brand.top - closed.toggle.top), `${label} one-row menu`).toBeLessThanOrEqual(1);
      expect(closed.menuDisplay, `${label} closed disclosure`).toBe('none');
      expect(closed.expanded, `${label} collapsed ARIA`).toBe('false');

      const opened = await page.evaluate(`(() => {
        const toggle = document.querySelector('[data-public-menu-toggle]');
        const menu = document.querySelector('[data-public-menu]');
        toggle.focus();
        toggle.click();
        const menuRect = menu.getBoundingClientRect();
        const controls = [...menu.querySelectorAll('a[href], button')]
          .filter((control) => getComputedStyle(control).display !== 'none')
          .map((control) => control.getBoundingClientRect().height);
        const themeLabel = menu.querySelector('.blog-theme-label, .legal-theme-label');
        return {
          expanded: toggle.getAttribute('aria-expanded'),
          display: getComputedStyle(menu).display,
          menuLeft: menuRect.left,
          menuRight: menuRect.right,
          controls,
          themeLabelVisible: !!themeLabel && getComputedStyle(themeLabel).display !== 'none',
        };
      })()`);
      expect(opened.expanded, `${label} expanded ARIA`).toBe('true');
      expect(opened.display, `${label} open disclosure`).toBe('grid');
      expect(opened.menuLeft, `${label} disclosure left edge`).toBeGreaterThanOrEqual(-1);
      expect(opened.menuRight, `${label} disclosure right edge`).toBeLessThanOrEqual(321);
      expect(opened.controls.length, `${label} disclosure controls`).toBeGreaterThanOrEqual(5);
      expect(opened.controls.every((height) => height >= 44), `${label} disclosure targets`).toBe(true);
      expect(opened.themeLabelVisible, `${label} visible theme label`).toBe(true);

      const escaped = await page.evaluate(`(() => {
        const toggle = document.querySelector('[data-public-menu-toggle]');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return {
          expanded: toggle.getAttribute('aria-expanded'),
          focusReturned: document.activeElement === toggle,
        };
      })()`);
      expect(escaped.expanded, `${label} Escape close`).toBe('false');
      expect(escaped.focusReturned, `${label} Escape focus return`).toBe(true);

      const outside = await page.evaluate(`(() => {
        const toggle = document.querySelector('[data-public-menu-toggle]');
        toggle.click();
        document.querySelector('main').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        return toggle.getAttribute('aria-expanded');
      })()`);
      expect(outside, `${label} outside close`).toBe('false');
    }
  }, 60_000);

  it('restores landing mobile menu focus and inertness on Escape, resize and language handoff', async () => {
    await page.goto(`${baseUrl}/?stay=1&lang=en&menuRegression=1`, 390, 844, 650);
    const state = () => page.evaluate(`({ active: document.querySelector('#mobile-menu').classList.contains('active'),
      inert: document.querySelector('#app-container').inert, focus: document.activeElement.id,
      inside: document.querySelector('#mobile-menu').contains(document.activeElement) })`);
    await page.evaluate(`document.querySelector('#mobile-menu-btn').click()`);
    expect(await state()).toMatchObject({ active: true, inert: true, focus: 'close-menu', inside: true });
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
    expect(await state()).toMatchObject({ inside: true, focus: 'mobile-lang-toggle' });
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    expect(await state()).toMatchObject({ active: false, inert: false, focus: 'mobile-menu-btn' });
    await page.evaluate(`document.querySelector('#mobile-menu-btn').click()`);
    await page.setViewport(1440, 900);
    await page.waitFor(() => !document.querySelector('#mobile-menu').classList.contains('active'));
    expect(await state()).toMatchObject({ active: false, inert: false });
    await page.setViewport(390, 844);
    await page.evaluate(`document.querySelector('#mobile-menu-btn').click(); document.querySelector('#mobile-lang-toggle').click()`);
    expect(await state()).toMatchObject({ active: false, inert: false });
    expect(await page.evaluate(`getComputedStyle(document.querySelector('#language-currency-selector')).display`), 'language selector remains open after the initiating click').toBe('block');
    expect(await page.evaluate(`(() => { const e = document.querySelector('#language-currency-selector'), r = e.getBoundingClientRect();
      return getComputedStyle(e).position === 'fixed' && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && e.contains(document.activeElement); })()`), 'language selector is contained and owns focus').toBe(true);
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    expect(await page.evaluate(`getComputedStyle(document.querySelector('#language-currency-selector')).display`)).toBe('none');
    expect(await state()).toMatchObject({ focus: 'mobile-menu-btn', inert: false });
    await page.goto(`${baseUrl}/?stay=1&lang=en&menuRegression=2`, 390, 844, 500);
    await page.evaluate(`document.querySelector('#app-container').inert = true; document.querySelector('#mobile-menu-btn').click()`);
    await page.setViewport(1440, 900);
    await page.waitFor(() => !document.querySelector('#mobile-menu').classList.contains('active'));
    expect(await state(), 'preserve a pre-existing background lock').toMatchObject({ active: false, inert: true });
  }, 30_000);

  it('keeps landing trust strip contrast readable in both themes', async () => {
    await page.goto(`${baseUrl}/?stay=1&lang=en&trustContrast=1`, 390, 844, 500);
    for (const theme of ['light', 'dark']) {
      const ratio = await page.evaluate(`(() => {
        document.documentElement.dataset.theme = '${theme}';
        const luminance = color => color.match(/[\\d.]+/g).slice(0, 3).map(Number)
          .map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
          .reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
        const foreground = luminance(getComputedStyle(document.querySelector('.trust-strip-label')).color);
        const background = luminance(getComputedStyle(document.querySelector('.trust-strip')).backgroundColor);
        return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
      })()`);
      expect(ratio, theme + ' trust strip contrast').toBeGreaterThanOrEqual(4.5);
    }
  }, 15_000);

  it('keeps Spanish desktop nav readable before switching to the compact menu', async () => {
    const desktopViewports = [
      [1440, 900],
      [1366, 768],
    ];
    const compactViewports = [
      [1320, 820],
      [1280, 720],
      [1240, 820],
      [1180, 820],
      [1024, 768],
      [900, 820],
    ];
    const expectedLabels = [
      'Idiomas',
      'Cómo funciona',
      '¿Por qué HablaYa?',
      'Pregúntale a la IA',
      'Blog',
      'Preguntas frecuentes',
    ];

    async function spanishNavMetrics(width, height) {
      await page.goto(`${baseUrl}/?stay=1`, width, height, 350);
      await page.evaluate(`(() => {
        localStorage.setItem('selectedLanguage', 'es');
        localStorage.setItem('habla.lang', 'es');
      })()`);
      await page.goto(`${baseUrl}/?stay=1&qaLang=es&navWidth=${width}`, width, height, 750);
      await page.waitFor(() => document.documentElement.dataset.lang === 'es');
      return page.evaluate(`(() => {
        const doc = document.documentElement;
        const body = document.body;
        const logo = document.querySelector('.main-nav .logo');
        const linksHost = document.querySelector('.main-nav .nav-links');
        const menuBtn = document.querySelector('.main-nav .mobile-menu-btn');
        const links = [...document.querySelectorAll('.main-nav .nav-links .nav-link')];
        const navItems = [...document.querySelectorAll('.main-nav .nav-links > :is(a, button)')];
        const visibleLinks = links.filter((el) => {
          const style = getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
        });
        const visibleItems = navItems.filter((el) => {
          const style = getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
        });
        const logoRect = logo?.getBoundingClientRect();
        const linkRects = visibleLinks.map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            text: el.textContent.trim(),
            top: Math.round(rect.top),
            left: rect.left,
            right: rect.right,
            bottom: rect.bottom,
          };
        });
        const itemRects = visibleItems.map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            text: el.textContent.trim() || el.getAttribute('aria-label') || el.id || el.tagName,
            top: Math.round(rect.top),
            left: rect.left,
            right: rect.right,
            bottom: rect.bottom,
          };
        });
        const itemOverlaps = itemRects.filter((rect, index) => index > 0 && rect.left < itemRects[index - 1].right + 7);
        return {
          lang: doc.dataset.lang,
          linksDisplay: linksHost ? getComputedStyle(linksHost).display : null,
          menuDisplay: menuBtn ? getComputedStyle(menuBtn).display : null,
          menuVisible: !!(menuBtn && getComputedStyle(menuBtn).display !== 'none' && menuBtn.getClientRects().length > 0),
          rows: new Set(linkRects.map((rect) => rect.top)).size,
          linkTexts: linkRects.map((rect) => rect.text),
          logoGap: logoRect && itemRects.length ? itemRects[0].left - logoRect.right : null,
          itemOverlapCount: itemOverlaps.length,
          clippedCount: itemRects.filter((rect) => rect.left < -0.5 || rect.right > innerWidth + 0.5 || rect.bottom > innerHeight + 0.5).length,
          overflowX: Math.max(0, doc.scrollWidth - innerWidth, body.scrollWidth - innerWidth),
        };
      })()`);
    }

    for (const [width, height] of desktopViewports) {
      const metrics = await spanishNavMetrics(width, height);
      expect(metrics.lang, `${width}x${height} lang`).toBe('es');
      expect(metrics.linksDisplay, `${width}x${height} desktop links`).toBe('flex');
      expect(metrics.menuDisplay, `${width}x${height} menu hidden`).toBe('none');
      expect(metrics.rows, `${width}x${height} nav rows`).toBe(1);
      expect(metrics.linkTexts, `${width}x${height} labels`).toEqual(expectedLabels);
      expect(metrics.logoGap, `${width}x${height} logo/link gap`).toBeGreaterThanOrEqual(12);
      expect(metrics.itemOverlapCount, `${width}x${height} nav item overlap`).toBe(0);
      expect(metrics.clippedCount, `${width}x${height} clipped links`).toBe(0);
      expect(metrics.overflowX, `${width}x${height} overflow`).toBeLessThanOrEqual(1);
    }

    for (const [width, height] of compactViewports) {
      const metrics = await spanishNavMetrics(width, height);
      expect(metrics.lang, `${width}x${height} lang`).toBe('es');
      expect(metrics.linksDisplay, `${width}x${height} compact links`).toBe('none');
      expect(metrics.menuVisible, `${width}x${height} compact menu`).toBe(true);
      expect(metrics.overflowX, `${width}x${height} overflow`).toBeLessThanOrEqual(1);
    }
  }, 90_000);

  it('keeps landing mobile languages hydrated, contained, and RTL-aware', async () => {
    await page.goto(`${baseUrl}/?stay=1`, 390, 844, 500);
    for (const lang of MOBILE_LANGS) {
      await page.evaluate(`(() => {
        localStorage.setItem('selectedLanguage', ${JSON.stringify(lang)});
        localStorage.setItem('habla.lang', ${JSON.stringify(lang)});
      })()`);
      await page.goto(`${baseUrl}/?stay=1&qaLang=${lang}`, 390, 844, 650);
      await page.waitFor(() => {
        const lang = new URLSearchParams(location.search).get('qaLang');
        return document.documentElement.dataset.lang === lang;
      });
      await page.evaluate(`document.querySelector('[data-action="toggle-landing-explore"]')?.click()`);
      const metrics = await page.evaluate(`(() => {
        const doc = document.documentElement;
        const text = document.body.innerText;
        const rawKeys = [...text.matchAll(/\\b(?:chat|common|errors|home|langPicker|nav|voice2)\\.[A-Za-z0-9_.-]+\\b/g)].map((m) => m[0]);
        const ctas = Array.from(document.querySelectorAll('.lang-card-cta'));
        const ctaFailures = ctas.filter((cta) => {
          const card = cta.closest('.lang-card');
          const cardRect = card?.getBoundingClientRect();
          const ctaRect = cta.getBoundingClientRect();
          const textRect = cta.querySelector('span:first-child')?.getBoundingClientRect();
          const iconRect = cta.querySelector('[data-landing-icon], .landing-svg-icon')?.getBoundingClientRect();
          return !cardRect
            || ctaRect.width < 1
            || ctaRect.height < 32
            || ctaRect.left < cardRect.left - 1
            || ctaRect.right > cardRect.right + 1
            || (textRect && (textRect.left < cardRect.left - 1 || textRect.right > cardRect.right + 1))
            || (iconRect && (iconRect.left < cardRect.left - 1 || iconRect.right > cardRect.right + 1));
        });
        return {
          lang: doc.dataset.lang,
          dir: doc.dir,
          overflowX: Math.max(0, doc.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          rawKeys,
          ctaCount: ctas.length,
          ctaFailureCount: ctaFailures.length,
        };
      })()`);
      expect(metrics.lang).toBe(lang);
      expect(metrics.dir).toBe(lang === 'ar' ? 'rtl' : 'ltr');
      expect(metrics.overflowX, `${lang} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.rawKeys, `${lang} raw keys`).toEqual([]);
      expect(metrics.ctaCount, `${lang} language CTA count`).toBe(16);
      expect(metrics.ctaFailureCount, `${lang} language CTA fit`).toBe(0);
    }
  }, 90_000);

  it('locale-regression resolves landing and dashboard UI language from URL, storage, and browser preferences', async () => {
    await page.call('Network.setBlockedURLs', { urls: ['*google-analytics.com/*', '*googletagmanager.com/*'] });
    const clearLangStorage = async () => {
      await page.evaluate(`(() => {
        localStorage.removeItem('habla.lang');
        localStorage.removeItem('selectedLanguage');
      })()`);
    };
    const readState = () => page.evaluate(`(() => ({
      lang: document.documentElement.dataset.lang,
      htmlLang: document.documentElement.lang,
      dir: document.documentElement.dir,
      stored: localStorage.getItem('habla.lang'),
      legacy: localStorage.getItem('selectedLanguage'),
    }))()`);

    await page.goto(`${baseUrl}/?stay=1&localeRegression=initial`, 390, 844, 350);
    await clearLangStorage();
    await page.goto(`${baseUrl}/?stay=1&lang=fr`, 390, 844, 650);
    await page.waitFor(() => document.documentElement.dataset.lang === 'fr');
    expect(await readState()).toMatchObject({
      lang: 'fr',
      htmlLang: 'fr',
      dir: 'ltr',
      stored: null,
      legacy: null,
    });

    await page.goto(`${baseUrl}/?stay=1&lang=ar`, 390, 844, 650);
    await page.waitFor(() => document.documentElement.dataset.lang === 'ar');
    expect(await readState()).toMatchObject({
      lang: 'ar',
      htmlLang: 'ar',
      dir: 'rtl',
      stored: null,
      legacy: null,
    });

    await clearLangStorage();
    await page.evaluate(`localStorage.setItem('selectedLanguage', 'tr')`);
    await page.goto(`${baseUrl}/?stay=1&legacyLang=1`, 390, 844, 650);
    await page.waitFor(() => document.documentElement.dataset.lang === 'tr');
    expect(await readState()).toMatchObject({
      lang: 'tr',
      stored: 'tr',
      legacy: 'tr',
    });

    await clearLangStorage();
    const initScript = await page.addInitScript(`
      Object.defineProperty(navigator, 'languages', { get: () => ['xx-YY', 'de-DE', 'en-US'] });
      Object.defineProperty(navigator, 'language', { get: () => 'de-DE' });
    `);
    try {
      await page.goto(`${baseUrl}/?stay=1&browserLang=1`, 390, 844, 650);
      await page.waitFor(() => document.documentElement.dataset.lang === 'de');
      expect(await readState()).toMatchObject({
        lang: 'de',
        htmlLang: 'de',
        dir: 'ltr',
        stored: null,
        legacy: null,
      });
    } finally {
      await page.removeInitScript(initScript);
    }

    await page.goto(`${baseUrl}/?stay=1`, 390, 844, 250);
    await clearLangStorage();
    await page.goto(`${baseUrl}/app.html?lang=pt#today`, 390, 844, 650);
    await page.waitFor(() => document.documentElement.dataset.lang === 'pt');
    expect(await readState()).toMatchObject({
      lang: 'pt',
      htmlLang: 'pt',
      stored: null,
      legacy: null,
    });

    await page.goto(`${baseUrl}/?stay=1`, 390, 844, 250);
    await clearLangStorage();
    await page.goto(`${baseUrl}/app.html#today?lang=nl`, 390, 844, 650);
    await page.waitFor(() => document.documentElement.dataset.lang === 'nl');
    expect(await readState()).toMatchObject({
      lang: 'nl',
      htmlLang: 'nl',
      stored: null,
      legacy: null,
    });
  }, 90_000);

  it('locale-regression keeps navigation temporary and explicit selector choices stable', async () => {
    await page.call('Network.setBlockedURLs', { urls: ['*google-analytics.com/*', '*googletagmanager.com/*'] });
    const readState = () => page.evaluate(`(() => ({
      lang: document.documentElement.lang,
      stored: localStorage.getItem('habla.lang'),
      legacy: localStorage.getItem('selectedLanguage'),
      urlLang: new URLSearchParams(location.search).get('lang'),
      target: new URLSearchParams(location.search).get('target'),
      source: new URLSearchParams(location.search).get('utm_source'),
      route: location.hash,
    }))()`);
    await page.goto(`${baseUrl}/?stay=1&localeRegression=seed`, 1366, 900, 350);
    await page.evaluate(`(() => {
      localStorage.setItem('habla.lang', 'es');
      localStorage.setItem('selectedLanguage', 'es');
    })()`);
    const localizedUrl = `${baseUrl}/index.html?stay=1&lang=de&target=ko&utm_source=google#languages`;
    await page.goto(localizedUrl, 1366, 900, 650);
    await page.waitFor(() => document.documentElement.lang === 'de');
    expect(await readState()).toMatchObject({ lang: 'de', stored: 'es', legacy: 'es', target: 'ko' });

    await page.goto(`${baseUrl}/?stay=1&localeRegression=return`, 1366, 900, 650);
    await page.waitFor(() => document.documentElement.lang === 'es');
    expect(await readState()).toMatchObject({ lang: 'es', stored: 'es', legacy: 'es', urlLang: null });

    await page.goto(localizedUrl, 1366, 900, 650);
    await page.waitFor(() => document.documentElement.lang === 'de' && typeof window.changeLanguage === 'function');
    // Exercise the actual select element's delegated change handler. No auth,
    // profile state, dictionary, or resolver result is replaced by the fixture.
    await page.evaluate(`(() => {
      const selector = document.querySelector('#language-select');
      selector.value = 'en';
      selector.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await page.waitFor(() => document.documentElement.lang === 'en' && document.querySelector('#language-select')?.value === 'en');
    expect(await readState()).toEqual({
      lang: 'en', stored: 'en', legacy: 'en', urlLang: 'en', target: 'ko', source: 'google', route: '#languages',
    });

    await page.call('Page.reload', { ignoreCache: true });
    await delay(650);
    await page.waitFor(() => document.documentElement.lang === 'en' && typeof window.changeLanguage === 'function');
    expect(await readState()).toEqual({
      lang: 'en', stored: 'en', legacy: 'en', urlLang: 'en', target: 'ko', source: 'google', route: '#languages',
    });
  }, 60_000);

  it('keeps mobile menu fit and ARIA/inert state correct', async () => {
    await page.goto(`${baseUrl}/?stay=1`, 390, 844, 500);
    await page.waitFor(() => window.__habla_mobileMenuReady === true);
    const closed = await page.evaluate(`(() => {
      const btn = document.getElementById('mobile-menu-btn');
      const menu = document.getElementById('mobile-menu');
      return {
        expanded: btn?.getAttribute('aria-expanded'),
        hidden: menu?.getAttribute('aria-hidden'),
        inert: menu?.hasAttribute('inert'),
      };
    })()`);
    expect(closed).toMatchObject({ expanded: 'false', hidden: 'true', inert: true });

    const open = await page.evaluate(`(() => {
      window.__habla_setMobileMenuOpen?.(true);
      const btn = document.getElementById('mobile-menu-btn');
      const menu = document.getElementById('mobile-menu');
      const r = menu?.getBoundingClientRect();
      return {
        helperType: typeof window.__habla_setMobileMenuOpen,
        expanded: btn?.getAttribute('aria-expanded'),
        hidden: menu?.getAttribute('aria-hidden'),
        inert: menu?.hasAttribute('inert'),
        bottom: r ? r.bottom : 0,
        overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
      };
    })()`);
    expect(open.helperType).toBe('function');
    expect(open.expanded).toBe('true');
    expect(open.hidden).toBe('false');
    expect(open.inert).toBe(false);
    expect(open.bottom).toBeLessThanOrEqual(844);
    expect(open.overflowX).toBeLessThanOrEqual(1);

    await page.evaluate(`document.getElementById('close-menu')?.click()`);
    await delay(200);
    const closedAgain = await page.evaluate(`(() => {
      const btn = document.getElementById('mobile-menu-btn');
      const menu = document.getElementById('mobile-menu');
      return {
        expanded: btn?.getAttribute('aria-expanded'),
        hidden: menu?.getAttribute('aria-hidden'),
        inert: menu?.hasAttribute('inert'),
      };
    })()`);
    expect(closedAgain).toMatchObject({ expanded: 'false', hidden: 'true', inert: true });
  }, 30_000);

  it('keeps the config-gated app banner compact when public Firebase env is absent', async () => {
    const config = await fetch(`${baseUrl}/api/config`, { cache: 'no-store' });
    if (config.ok) return;

    for (const [width, height] of MOBILE_FIXTURE_VIEWPORTS) {
      await page.goto(`${baseUrl}/app.html#today`, width, height, 1_000);
      const metrics = await page.evaluate(`(() => {
        const banner = document.querySelector('.api-down-banner:not([hidden])');
        const retry = banner?.querySelector('.api-down-retry');
        const rect = banner?.getBoundingClientRect();
        return {
          found: !!banner,
          height: rect?.height || 0,
          retryVisible: !!retry && retry.getBoundingClientRect().width > 0,
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          overflowElements: [...document.querySelectorAll('body *')]
            .map((element) => {
              const rect = element.getBoundingClientRect();
              return { tag: element.tagName, className: element.className, left: rect.left, right: rect.right, width: rect.width };
            })
            .filter((item) => item.width > 0 && (item.left < -1 || item.right > innerWidth + 1))
            .slice(0, 12),
        };
      })()`);
      expect(metrics.found, `${width}x${height} banner found`).toBe(true);
      expect(metrics.retryVisible, `${width}x${height} retry visible`).toBe(true);
      expect(metrics.height, `${width}x${height} banner height`).toBeLessThanOrEqual(width === 932 ? 76 : 72);
      expect(metrics.overflowX, `${width}x${height} app overflow: ${JSON.stringify(metrics.overflowElements)}`).toBeLessThanOrEqual(1);
    }
  }, 45_000);

  it('loads the real Games route without blanking or horizontal overflow', async () => {
    const config = await fetch(`${baseUrl}/api/config`, { cache: 'no-store' });
    const viewports = [
      [390, 844],
      [932, 430],
    ];

    for (const [width, height] of viewports) {
      await page.goto(`${baseUrl}/app.html#games`, width, height, 1_200);
      const metrics = await page.evaluate(`(() => {
        const text = document.body.innerText.trim();
        const overlay = document.querySelector('[data-nextjs-dialog], .vite-error-overlay, #webpack-dev-server-client-overlay');
        const app = document.querySelector('.app-shell');
        const banner = document.querySelector('.api-down-banner:not([hidden])');
        const signin = document.querySelector('[data-view="signin"]:not([hidden])');
        const games = document.querySelector('.games-arcade-shell');
        const stage = document.querySelector('.games-stage');
        const browse = document.querySelector('.games-browse-all');
        const rect = (el) => {
          const box = el?.getBoundingClientRect?.();
          return box ? { width: box.width, height: box.height, right: box.right } : null;
        };
        return {
          hash: location.hash,
          textLength: text.length,
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          overlay: !!overlay,
          appVisible: !!app && rect(app).width > 0,
          bannerVisible: !!banner && rect(banner).height > 0,
          signinVisible: !!signin && rect(signin).height > 0,
          gamesVisible: !!games && rect(games).height > 240,
          gamesRight: rect(games)?.right || 0,
          stageVisible: !!stage && rect(stage).height > 240,
          browseOpen: browse?.open === true,
        };
      })()`);

      expect(metrics.hash, `${width}x${height} route hash`).toBe('#games');
      expect(metrics.textLength, `${width}x${height} meaningful app content`).toBeGreaterThan(20);
      expect(metrics.overlay, `${width}x${height} error overlay`).toBe(false);
      expect(metrics.overflowX, `${width}x${height} app overflow`).toBeLessThanOrEqual(1);
      expect(
        metrics.appVisible || metrics.bannerVisible || metrics.signinVisible || metrics.gamesVisible,
        `${width}x${height} app shell/gate visible`,
      ).toBe(true);

      if (config.ok && metrics.gamesVisible) {
        expect(metrics.gamesRight, `${width}x${height} games shell right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.stageVisible, `${width}x${height} games stage`).toBe(true);
        expect(metrics.browseOpen, `${width}x${height} browse-all initial state`).toBe(false);
      }
    }
  }, 45_000);

  it('keeps no-auth dashboard fixtures contained with visible mobile CTAs', async () => {
    const fixtures = [
      '/tests/today-dashboard-fixture.html',
      '/tests/onboarding-handoff-fixture.html',
      '/tests/you-progress-dashboard-fixture.html',
      '/tests/settings-layout-fixture.html',
      '/tests/settings-layout-fixture.html?state=error',
      '/tests/voice2-layout-fixture.html',
      '/tests/voice2-layout-fixture.html?captions=off',
      '/tests/voice2-layout-fixture.html?state=ended',
      '/tests/voice2-layout-fixture.html?setup=expanded',
      '/tests/voice2-layout-fixture.html?carousel=expanded',
      '/tests/voice2-layout-fixture.html?state=listening&live=1',
      '/tests/voice2-layout-fixture.html?state=listening&live=1&captions=off',
      '/tests/voice2-layout-fixture.html?state=listening&live=1&carousel=expanded',
      '/tests/chat-lang-picker-fixture.html',
      '/tests/games-layout-fixture.html',
    ];
    const requestedFixture = process.env.RESPONSIVE_FIXTURE || '';
    const selectedFixtures = requestedFixture
      ? fixtures.filter((fixture) => fixture === requestedFixture)
      : fixtures;

    for (const fixture of selectedFixtures) {
      let viewports = fixture.includes('voice2-layout')
        ? VOICE_FIXTURE_VIEWPORTS
        : fixture.includes('onboarding-handoff')
          ? [...MOBILE_FIXTURE_VIEWPORTS, [1280, 720], [1440, 900]]
          : fixture.includes('today-dashboard')
            ? [...MOBILE_FIXTURE_VIEWPORTS, [360, 800]]
            : MOBILE_FIXTURE_VIEWPORTS;
      const requestedViewport = process.env.RESPONSIVE_VIEWPORT || '';
      if (requestedViewport) {
        viewports = viewports.filter(([width, height]) => `${width}x${height}` === requestedViewport);
      }
      for (const [width, height] of viewports) {
        await page.goto(`${baseUrl}${fixture}`, width, height, 700);
        await waitForRendererFixture(fixture);
        if (fixture.includes('chat-lang-picker')) {
          await page.waitFor(() => !!document.querySelector('.chat-lang-picker'));
        }
        const metrics = await page.evaluate(`(() => {
          const nav = document.querySelector('.app-bottombar-2026');
          const navRect = nav ? nav.getBoundingClientRect() : null;
          const banner = document.querySelector('.api-down-banner:not([hidden])');
          const voiceShell = document.querySelector('.voice2-shell-2026');
          const voiceCarousel = document.querySelector('.voice2-shell-2026 .persona-carousel');
          const voiceSetupSurface = document.querySelector('.voice2-shell-2026 .voice2-setup-surface');
          const voiceSettingsRail = document.querySelector('.voice2-shell-2026 .voice2-settings-rail');
          const voiceSetupSheet = document.querySelector('.voice2-shell-2026 .voice2-setup-sheet');
          const voiceDock = document.querySelector('.voice2-dock-2026.floating');
          const voiceLabel = document.querySelector('.dock-cta span[data-i18n="voice2.connect"]');
          const chatControls = document.querySelector('.chat-controls');
          const chatSettingsBtn = document.querySelector('.chat-settings-btn');
          const chatModeCurrent = document.querySelector('.chat-mode-current');
          const picker = document.querySelector('.chat-lang-picker');
          const chatShell = document.querySelector('.chat-shell-2026b');
          const chatHistory = document.querySelector('.chat-history-host');
          const messageStream = document.querySelector('.message-stream');
          const composer = document.querySelector('.composer');
          const composerActions = document.querySelector('.composer-actions-btn');
          const switchVoice = document.querySelector('.chat-switch-voice-fab');
          const cta = document.querySelector('.btn-next-primary, .onboarding-nav .btn-primary, .card-vocab .empty-state-cta, .btn-google, .dock-cta, .lang-picker-trigger');
          const voiceStage = document.querySelector('.voice2-shell-2026 .cinema-stage');
          const voiceCaptions = document.querySelector('.voice2-shell-2026 .caption-stream');
          const voiceSummary = document.querySelector('.voice2-shell-2026 .cinema-session-summary');
          const voicePromptCard = document.querySelector('.voice2-shell-2026 .voice2-prompt-card');
          const dockMore = document.querySelector('.voice2-dock-2026 .dock-more');
          const dockHelp = document.querySelector('.voice2-dock-2026 .dock-help');
          const dockCaptionMode = document.querySelector('.voice2-dock-2026 .dock-caption-mode');
          const nextCard = document.querySelector('.home-next');
          const nextBody = document.querySelector('.home-next .next-body');
          const nextMedia = document.querySelector('.home-next .next-media');
          const nextTitle = document.querySelector('.home-next .next-title');
          const nextSub = document.querySelector('.home-next .next-sub');
          const homeLoop = document.querySelector('.home-loop-v2');
          const loopGoal = document.querySelector('.home-loop-v2 .loop-goal');
          const goalRing = loopGoal?.querySelector('.goal-ring');
          const goalRingLabel = goalRing?.querySelector('.goal-ring-label');
          const goalMeta = loopGoal?.querySelector('.loop-goal-meta');
          const onboardingCard = document.querySelector('.onboarding-card');
          const onboardingNav = document.querySelector('.onboarding-nav');
          const ctaRect = cta ? cta.getBoundingClientRect() : null;
          const shellRect = chatShell ? chatShell.getBoundingClientRect() : null;
          const historyRect = chatHistory ? chatHistory.getBoundingClientRect() : null;
          const streamRect = messageStream ? messageStream.getBoundingClientRect() : null;
          const composerRect = composer ? composer.getBoundingClientRect() : null;
          const switchRect = switchVoice ? switchVoice.getBoundingClientRect() : null;
          const stageRect = voiceStage ? voiceStage.getBoundingClientRect() : null;
          const captionsRect = voiceCaptions ? voiceCaptions.getBoundingClientRect() : null;
          const summaryRect = voiceSummary ? voiceSummary.getBoundingClientRect() : null;
          const promptRect = voicePromptCard ? voicePromptCard.getBoundingClientRect() : null;
          const dockRect = voiceDock ? voiceDock.getBoundingClientRect() : null;
          const nextCardRect = nextCard ? nextCard.getBoundingClientRect() : null;
          const nextBodyRect = nextBody ? nextBody.getBoundingClientRect() : null;
          const nextMediaRect = nextMedia ? nextMedia.getBoundingClientRect() : null;
          const nextTitleRect = nextTitle ? nextTitle.getBoundingClientRect() : null;
          const nextSubRect = nextSub ? nextSub.getBoundingClientRect() : null;
          const homeLoopRect = homeLoop ? homeLoop.getBoundingClientRect() : null;
          const loopGoalRect = loopGoal ? loopGoal.getBoundingClientRect() : null;
          const goalRingRect = goalRing ? goalRing.getBoundingClientRect() : null;
          const goalMetaRect = goalMeta ? goalMeta.getBoundingClientRect() : null;
          const homeLoopStyle = homeLoop ? getComputedStyle(homeLoop) : null;
          const carouselRect = voiceCarousel ? voiceCarousel.getBoundingClientRect() : null;
          const setupSurfaceRect = voiceSetupSurface ? voiceSetupSurface.getBoundingClientRect() : null;
          const settingsRailRect = voiceSettingsRail ? voiceSettingsRail.getBoundingClientRect() : null;
          const setupSheetRect = voiceSetupSheet ? voiceSetupSheet.getBoundingClientRect() : null;
          const settingsLine = document.querySelector('.voice2-shell-2026 [data-slot="settings-line"]');
          const nativeTargetTiles = Array.from(document.querySelectorAll('.voice2-shell-2026 .voice2-lang-picker .lang-tile[lang="es"], .voice2-shell-2026 .voice2-lang-picker .lang-tile[data-code="es"]'));
          const personaCards = Array.from(document.querySelectorAll('.voice2-shell-2026 .persona-card'));
          const personaCardRects = personaCards.map((el) => el.getBoundingClientRect());
          const onboardingCardRect = onboardingCard ? onboardingCard.getBoundingClientRect() : null;
          const onboardingNavRect = onboardingNav ? onboardingNav.getBoundingClientRect() : null;
          const visibleCta = !!(ctaRect && ctaRect.bottom > 0 && ctaRect.top < innerHeight);
          const visible = (el) => {
            if (!el || el.hidden) return false;
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
          };
          const controls = Array.from(document.querySelectorAll([
            '.app-bottombar-2026 a',
            '.app-bottombar-2026 .bb-more > summary',
            '.home-more > summary',
            '.next-disclosure > summary',
            '.next-disclosure .next-alt-chip',
            '.progress-disclosure > summary',
            '.talk-mode-btn',
            '.chat-topbar-2026 .icon-btn',
            '.chat-topbar-2026 .chat-persona-chip',
            '.chat-topbar-2026 .chat-settings-btn',
            '.chat-mode-current',
            '.user-chip-btn',
            '.bubble-more',
            '.composer-actions-btn',
            '.composer .send-btn',
            '.voice2-back',
            '.voice2-dock-2026 .dock-btn',
            '.voice2-dock-2026 .dock-cta',
            '.voice2-setup-close',
            '.voice2-use-settings',
            '.voice2-setup-sheet .lang-tile:not([disabled])',
            '.voice2-setup-sheet .voice2-pill',
            '.session-summary-actions .btn',
            '.you-tab',
            '.btn-next-primary',
            '.btn-next-secondary',
            '.empty-state-cta',
            '.btn-google',
            '.onboarding-nav .btn',
            '.goal-sections .chip',
            '.dialect-pill',
          ].join(','))).filter(visible);
          const controlRects = controls.map((el) => el.getBoundingClientRect());
          const expandedCarousel = !!(
            voiceShell
            && (
              voiceShell.dataset.personaCarousel === 'expanded'
              || (voiceCarousel && voiceCarousel.dataset.collapsed !== 'true')
            )
          );
          const voiceLive = !!(voiceShell && voiceShell.classList.contains('is-live'));
          const personaBioVisible = Array.from(document.querySelectorAll('.voice2-shell-2026 .persona-card-bio')).some(visible);
          const textLabels = Array.from(document.querySelectorAll([
            '.app-bottombar-2026 .bb-tab span',
            '.app-bottombar-2026 .bb-fab-label',
            '.you-tab span',
            '.talk-mode-btn span',
            '.chat-mode-current span',
            '.dock-cta span[data-i18n="voice2.connect"]',
            '.user-chip .user-name',
            '.goal-sections .chip-label',
            '.goal-section-label',
            '.dialect-pill span',
            '.voice2-setup-sheet .voice2-preflight-label',
            '.voice2-use-settings span',
          ].join(','))).filter(visible);
          const visualTextOverflow = textLabels.some((el) => {
            const rect = el.getBoundingClientRect();
            const parent = el.parentElement?.getBoundingClientRect();
            return !!parent && (
              rect.left < parent.left - 1
              || rect.right > parent.right + 1
              || rect.top < parent.top - 1
              || rect.bottom > parent.bottom + 1
            );
          });
          const settingsRailLabels = Array.from(document.querySelectorAll('.voice2-shell-2026 .voice2-settings-rail span, .voice2-shell-2026 .voice2-settings-rail strong, .voice2-shell-2026 .voice2-settings-change span')).filter(visible);
          const voiceSettingsTextOverflow = settingsRailLabels.some((el) => {
            const rect = el.getBoundingClientRect();
            const parent = el.parentElement?.getBoundingClientRect();
            return !!parent && (
              rect.left < parent.left - 1
              || rect.right > parent.right + 1
              || rect.top < parent.top - 1
              || rect.bottom > parent.bottom + 1
            );
          });
          const intersects = (a, b) => !!(
            a && b
            && a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
            && a.right > b.left + 1
            && a.left < b.right - 1
            && a.bottom > b.top + 1
            && a.top < b.bottom - 1
          );
          const captionsVisible = !!(voiceCaptions && visible(voiceCaptions));
          const summaryVisible = !!(voiceSummary && visible(voiceSummary));
          const promptVisible = !!(voicePromptCard && visible(voicePromptCard));
          const bottomCovered = !!(
            navRect
            && ctaRect
            && visibleCta
            && getComputedStyle(nav).display !== 'none'
            && ctaRect.bottom > navRect.top - 2
            // A control wholly below the viewport is scrollable content, not
            // a painted overlap. Flag only controls with a visible segment
            // that begins above the fixed navigation edge.
            && ctaRect.top < navRect.top - 2
          );
          const composerCovered = !!(
            navRect
            && composerRect
            && getComputedStyle(nav).display !== 'none'
            && composerRect.bottom > navRect.top + 1
            && composerRect.top < navRect.bottom - 1
          );
          const appMain = document.querySelector('.app-main');
          const talkShell = document.querySelector('.talk-shell');
          const talkHost = document.querySelector('.talk-host');
          const topbar = document.querySelector('.app-topbar');
          const debugRect = (el) => {
            const value = el?.getBoundingClientRect?.();
            return value ? { top: value.top, bottom: value.bottom, height: value.height } : null;
          };
          return {
            overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
            bannerHeight: banner ? banner.getBoundingClientRect().height : 0,
            voiceDockBottom: voiceDock ? voiceDock.getBoundingClientRect().bottom : null,
            voiceLabelDisplay: voiceLabel ? getComputedStyle(voiceLabel).display : null,
            voiceDockTop: dockRect?.top || null,
            voiceStageHeight: stageRect?.height || null,
            voiceCaptionsHeight: captionsVisible ? captionsRect.height : 0,
            voiceCaptionsVisible: captionsVisible,
            voiceCaptionsHidden: !!voiceCaptions?.hidden,
            voiceCaptionsAriaHidden: voiceCaptions?.getAttribute('aria-hidden') || null,
            voiceSummaryVisible: summaryVisible,
            voiceSummaryBottom: summaryRect?.bottom || null,
            voiceSummarySeparated: !summaryVisible || (
              !intersects(summaryRect, dockRect)
              && (!captionsVisible || !intersects(summaryRect, captionsRect))
              && !intersects(summaryRect, setupSurfaceRect)
              && !intersects(summaryRect, carouselRect)
              && !intersects(summaryRect, promptRect)
            ),
            voiceEndedChromeHidden: !summaryVisible || (
              !visible(voiceDock)
              && !captionsVisible
              && !visible(voiceSetupSurface)
              && !visible(voiceCarousel)
              && !promptVisible
            ),
            voicePromptVisible: promptVisible,
            voiceSeparated: !voiceDock || (!intersects(stageRect, dockRect) && (!captionsVisible || (!intersects(stageRect, captionsRect) && !intersects(captionsRect, dockRect)))),
            voiceSetupSeparated: !voiceSetupSurface || !visible(voiceSetupSurface) || (
              !intersects(setupSurfaceRect, stageRect)
              && (!captionsVisible || !intersects(setupSurfaceRect, captionsRect))
              && !intersects(setupSurfaceRect, dockRect)
            ),
            voiceSettingsRailVisible: visible(voiceSettingsRail),
            voiceSettingsLineText: settingsLine?.textContent?.trim() || '',
            voiceSetupSheetVisible: visible(voiceSetupSheet),
            voiceSetupBottom: setupSurfaceRect?.bottom ?? 0,
            voiceSetupSheetBottom: setupSheetRect?.bottom ?? 0,
            voiceSetupSheetHeight: setupSheetRect?.height || 0,
            voiceSettingsTextOverflow,
            voiceNativeChoiceVisible: nativeTargetTiles.some(visible),
            voiceNativeChoiceEnabled: nativeTargetTiles.some((tile) => visible(tile) && !tile.disabled && tile.getAttribute('aria-disabled') !== 'true'),
            voiceRailSeparated: !voiceCarousel || (
              !intersects(carouselRect, stageRect)
              && (!captionsVisible || !intersects(carouselRect, captionsRect))
              && !intersects(carouselRect, dockRect)
            ),
            voiceExpandedCarousel: expandedCarousel,
            voiceLive,
            voicePersonaCardCount: personaCards.length,
            voicePersonaCardMaxWidth: personaCardRects.reduce((max, rect) => Math.max(max, rect.width), 0),
            voicePersonaCardMaxHeight: personaCardRects.reduce((max, rect) => Math.max(max, rect.height), 0),
            voicePersonaBioVisible: personaBioVisible,
            dockMoreVisible: visible(dockMore),
            dockHelpVisible: visible(dockHelp),
            dockCaptionModeVisible: visible(dockCaptionMode),
            nextBodyWidth: nextBodyRect?.width || 0,
            nextBodyRight: nextBodyRect?.right || 0,
            nextMediaWidth: nextMediaRect?.width || 0,
            nextMediaBodyOverlap: intersects(nextMediaRect, nextBodyRect),
            nextTitleWidth: nextTitleRect?.width || 0,
            nextSubWidth: nextSubRect?.width || 0,
            homeLoopWidth: homeLoopRect?.width || 0,
            homeLoopInnerWidth: homeLoopRect && homeLoopStyle
              ? homeLoopRect.width - (parseFloat(homeLoopStyle.paddingLeft) || 0) - (parseFloat(homeLoopStyle.paddingRight) || 0)
              : 0,
            loopGoalWidth: loopGoalRect?.width || 0,
            goalRingWidth: goalRingRect?.width || 0,
            goalRingHeight: goalRingRect?.height || 0,
            goalRingLabelDisplay: goalRingLabel ? getComputedStyle(goalRingLabel).display : null,
            goalRingMetaOverlap: intersects(goalRingRect, goalMetaRect),
            onboardingCardRight: onboardingCardRect?.right || null,
            onboardingCardHeight: onboardingCardRect?.height || null,
            onboardingNavBottom: onboardingNavRect?.bottom || null,
            onboardingNavVisible: !!(onboardingNavRect && onboardingNavRect.height >= 44 && onboardingNavRect.bottom > 0 && onboardingNavRect.top < innerHeight),
            chatControlsWidth: chatControls ? chatControls.getBoundingClientRect().width : null,
            chatSettingsVisible: visible(chatSettingsBtn),
            chatModeCurrentVisible: visible(chatModeCurrent),
            pickerRight: picker ? picker.getBoundingClientRect().right : null,
            chatShellRight: shellRect ? shellRect.right : null,
            chatHistoryWidth: historyRect ? historyRect.width : null,
            messageStreamHeight: streamRect ? streamRect.height : null,
            composerVisible: !!(composerRect && composerRect.width > 0 && composerRect.bottom > 0 && composerRect.top < innerHeight),
            composerActionsVisible: visible(composerActions),
            switchVoiceVisible: !!(switchRect && switchRect.width > 0 && switchRect.bottom > 0 && switchRect.top < innerHeight),
            minControlSize: controlRects.reduce((min, rect) => Math.min(min, rect.width, rect.height), controls.length ? 999 : 44),
            visualTextOverflow,
            composerCovered,
            bottomCovered,
            navTop: navRect?.top || null,
            nextCardBottom: nextCardRect?.bottom || null,
            layoutDebug: voiceDock ? {
              viewportHeight: innerHeight,
              topbar: debugRect(topbar),
              appMain: debugRect(appMain),
              talkShell: debugRect(talkShell),
              talkHost: debugRect(talkHost),
              voiceShell: debugRect(voiceShell),
              voiceDock: debugRect(voiceDock),
              appTopbarHeight: getComputedStyle(document.body).getPropertyValue('--app-topbar-h').trim(),
              mobileViewportHeight: getComputedStyle(document.body).getPropertyValue('--app-mobile-viewport-h').trim(),
              voiceMaxBlockSize: getComputedStyle(voiceShell).maxBlockSize,
              voiceOverflowY: getComputedStyle(voiceShell).overflowY,
            } : null,
          };
        })()`);
        if (process.env.RESPONSIVE_LAYOUT_DEBUG === '1' && metrics.layoutDebug) {
          console.log(JSON.stringify({ fixture, width, height, layout: metrics.layoutDebug }));
        }
        expect(metrics.overflowX, `${fixture} ${width}x${height} overflow`).toBeLessThanOrEqual(1);
        expect(metrics.bottomCovered, `${fixture} ${width}x${height} bottom nav overlap`).toBe(false);
        expect(metrics.composerCovered, `${fixture} ${width}x${height} composer/nav overlap`).toBe(false);
        expect(metrics.minControlSize, `${fixture} ${width}x${height} touch target`).toBeGreaterThanOrEqual(44);
        expect(metrics.visualTextOverflow, `${fixture} ${width}x${height} control text overflow`).toBe(false);
        if (fixture.includes('today-dashboard')) {
          const minNextBodyWidth = height <= 500
            ? 160
            : Math.max(180, Math.min(220, width - 102));
          expect(metrics.bannerHeight, `${fixture} ${width}x${height} banner`).toBeLessThanOrEqual(width === 932 ? 76 : 72);
          expect(metrics.nextBodyWidth, `${fixture} ${width}x${height} next body width`).toBeGreaterThanOrEqual(minNextBodyWidth);
          expect(metrics.nextTitleWidth, `${fixture} ${width}x${height} next title width`).toBeGreaterThanOrEqual(160);
          expect(metrics.nextSubWidth, `${fixture} ${width}x${height} next sub width`).toBeGreaterThanOrEqual(160);
          if (width <= 360 && height <= 700) {
            expect(metrics.nextMediaWidth, `${fixture} ${width}x${height} compact next media hidden`).toBe(0);
          } else {
            expect(metrics.nextMediaWidth, `${fixture} ${width}x${height} next media width`).toBeGreaterThanOrEqual(150);
          }
          expect(metrics.nextBodyRight, `${fixture} ${width}x${height} next body right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.nextMediaBodyOverlap, `${fixture} ${width}x${height} next media/body overlap`).toBe(false);
          expect(metrics.goalRingWidth, `${fixture} ${width}x${height} goal ring width`).toBeGreaterThanOrEqual(64);
          expect(metrics.goalRingHeight, `${fixture} ${width}x${height} goal ring height`).toBeGreaterThanOrEqual(64);
          expect(metrics.goalRingLabelDisplay, `${fixture} ${width}x${height} compact goal ring label`).toBe('none');
          expect(metrics.goalRingMetaOverlap, `${fixture} ${width}x${height} goal ring/meta overlap`).toBe(false);
          if (width <= 480) {
            expect(metrics.loopGoalWidth, `${fixture} ${width}x${height} goal row breathing room`).toBeGreaterThanOrEqual(metrics.homeLoopInnerWidth - 2);
          }
          if (width <= 480 && height >= 800) {
            expect(metrics.nextCardBottom, `${fixture} ${width}x${height} next card clear of nav`).toBeLessThanOrEqual(metrics.navTop - 2);
          }
        }
        if (fixture.includes('onboarding-handoff')) {
          expect(metrics.onboardingCardRight, `${fixture} ${width}x${height} onboarding card right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.onboardingCardHeight, `${fixture} ${width}x${height} onboarding card height`).toBeGreaterThan(180);
          expect(metrics.onboardingNavVisible, `${fixture} ${width}x${height} onboarding actions`).toBe(true);
          expect(metrics.onboardingNavBottom, `${fixture} ${width}x${height} onboarding action bottom`).toBeLessThanOrEqual(height + 1);
        }
        const endedSummary = fixture.includes('state=ended');
        if (fixture.includes('voice2-layout') && height <= 500 && !endedSummary) {
          expect(metrics.voiceDockBottom, `${fixture} ${width}x${height} dock bottom`).toBeLessThanOrEqual(height);
          expect(metrics.voiceLabelDisplay, `${fixture} ${width}x${height} voice label`).toBe('none');
        }
        if (fixture.includes('voice2-layout')) {
          const compactDock = width <= 768 || height <= 500;
          const setupExpanded = fixture.includes('setup=expanded') || (fixture.includes('carousel=expanded') && !metrics.voiceLive);
          const carouselExpanded = fixture.includes('carousel=expanded');
          const captionsOff = fixture.includes('captions=off');
          if (endedSummary) {
            expect(metrics.voiceSummaryVisible, `${fixture} ${width}x${height} summary visible`).toBe(true);
            expect(metrics.voiceSummarySeparated, `${fixture} ${width}x${height} summary separated`).toBe(true);
            expect(metrics.voiceEndedChromeHidden, `${fixture} ${width}x${height} ended chrome hidden`).toBe(true);
            expect(metrics.voicePromptVisible, `${fixture} ${width}x${height} prompt hidden`).toBe(false);
            expect(metrics.voiceCaptionsVisible, `${fixture} ${width}x${height} captions hidden`).toBe(false);
            expect(metrics.voiceSummaryBottom, `${fixture} ${width}x${height} summary bottom`).toBeLessThanOrEqual(height + 1);
            continue;
          }
          expect(metrics.voiceDockBottom, `${fixture} ${width}x${height} dock bottom`).toBeLessThanOrEqual(height);
          expect(metrics.voiceSeparated, `${fixture} ${width}x${height} voice stage/captions/dock separation`).toBe(true);
          expect(metrics.voiceSetupSeparated, `${fixture} ${width}x${height} setup/stage/dock separation`).toBe(true);
          expect(metrics.voiceRailSeparated, `${fixture} ${width}x${height} persona rail separation`).toBe(true);
          if (captionsOff) {
            expect(metrics.voiceCaptionsVisible, `${fixture} ${width}x${height} captions hidden`).toBe(false);
            expect(metrics.voiceCaptionsHeight, `${fixture} ${width}x${height} captions height`).toBe(0);
            expect(metrics.voiceCaptionsHidden, `${fixture} ${width}x${height} captions hidden attr`).toBe(true);
            expect(metrics.voiceCaptionsAriaHidden, `${fixture} ${width}x${height} captions aria-hidden`).toBe('true');
          } else {
            expect(metrics.voiceCaptionsVisible, `${fixture} ${width}x${height} captions live-only`).toBe(metrics.voiceLive);
          }
          expect(metrics.voiceStageHeight, `${fixture} ${width}x${height} voice stage`).toBeGreaterThan(setupExpanded && height <= 500 ? 60 : (height <= 500 ? 70 : 84));
          expect(metrics.dockMoreVisible, `${fixture} ${width}x${height} more controls`).toBe(true);
          expect(metrics.dockHelpVisible, `${fixture} ${width}x${height} help control hidden`).toBe(false);
          expect(metrics.dockCaptionModeVisible, `${fixture} ${width}x${height} caption mode control hidden`).toBe(false);
          expect(metrics.voiceSettingsRailVisible, `${fixture} ${width}x${height} current settings rail hidden`).toBe(false);
          expect(metrics.voiceSettingsTextOverflow, `${fixture} ${width}x${height} settings rail text overflow`).toBe(false);
          if (!metrics.voiceLive) {
            if (!setupExpanded && !carouselExpanded) {
              expect(metrics.voiceSettingsLineText, `${fixture} ${width}x${height} settings summary`).toMatch(/\b[A-C][1-2]\b/);
              expect(metrics.voiceNativeChoiceVisible, `${fixture} ${width}x${height} native language hidden from target choices`).toBe(false);
              expect(metrics.voiceNativeChoiceEnabled, `${fixture} ${width}x${height} native language disabled as target`).toBe(false);
              expect(metrics.voiceSetupBottom, `${fixture} ${width}x${height} setup surface bottom`).toBeLessThanOrEqual(height + 1);
            }
            if (setupExpanded) {
              expect(metrics.voiceSetupSheetVisible, `${fixture} ${width}x${height} setup sheet visible`).toBe(true);
              expect(metrics.voiceSetupSheetHeight, `${fixture} ${width}x${height} setup sheet size`).toBeGreaterThanOrEqual(height <= 500 ? 44 : (width <= 380 ? 60 : 108));
              expect(metrics.voiceSetupSheetBottom, `${fixture} ${width}x${height} setup sheet bottom`).toBeLessThanOrEqual(height + 1);
              expect(metrics.voiceNativeChoiceEnabled, `${fixture} ${width}x${height} native language disabled as target`).toBe(false);
            } else {
              expect(metrics.voiceSetupSheetVisible, `${fixture} ${width}x${height} setup sheet collapsed`).toBe(false);
            }
          }
          if (fixture.includes('carousel=expanded') && !metrics.voiceLive) {
            expect(metrics.voiceExpandedCarousel, `${fixture} ${width}x${height} expanded carousel state`).toBe(true);
            expect(metrics.voicePersonaCardCount, `${fixture} ${width}x${height} persona cards`).toBeGreaterThanOrEqual(5);
            expect(metrics.voicePersonaCardMaxWidth, `${fixture} ${width}x${height} compact persona width`).toBeLessThanOrEqual(width <= 480 ? 132 : 170);
            expect(metrics.voicePersonaCardMaxHeight, `${fixture} ${width}x${height} compact persona height`).toBeLessThanOrEqual(height <= 500 ? 100 : 154);
            expect(metrics.voicePersonaBioVisible, `${fixture} ${width}x${height} compact persona bios`).toBe(false);
          } else if (fixture.includes('carousel=expanded')) {
            expect(metrics.voiceExpandedCarousel, `${fixture} ${width}x${height} live persona sheet collapsed`).toBe(false);
          }
        }
        if (fixture.includes('chat-lang-picker')) {
          const expectedStreamHeight = height <= 500 ? 70 : (width <= 430 ? 112 : 128);
          expect(metrics.chatControlsWidth, `${fixture} ${width}x${height} old controls removed`).toBeNull();
          expect(metrics.chatSettingsVisible, `${fixture} ${width}x${height} settings control`).toBe(true);
          expect(metrics.chatModeCurrentVisible, `${fixture} ${width}x${height} mode control`).toBe(true);
          expect(metrics.pickerRight, `${fixture} ${width}x${height} picker right`).toBeLessThanOrEqual(width);
          expect(metrics.chatShellRight, `${fixture} ${width}x${height} shell right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.messageStreamHeight, `${fixture} ${width}x${height} stream height`).toBeGreaterThan(expectedStreamHeight);
          expect(metrics.composerVisible, `${fixture} ${width}x${height} composer visible`).toBe(true);
          expect(metrics.composerActionsVisible, `${fixture} ${width}x${height} composer actions`).toBe(true);
          expect(metrics.switchVoiceVisible, `${fixture} ${width}x${height} switch voice fab removed`).toBe(false);
          if (width > 768 && height > 500) {
            expect(metrics.chatHistoryWidth, `${fixture} ${width}x${height} history width`).toBeGreaterThan(180);
          }
        }
        if (fixture.includes('you-progress-dashboard')) {
          const progressMetrics = await page.evaluate(`(() => {
            const grid = document.querySelector('.progress-grid');
            const hero = document.querySelector('.progress-skill-hero');
            const vocab = document.querySelector('.card-vocab');
            const vocabSummary = vocab?.querySelector('.vocab-summary-row, .empty-state-inline');
            const reviewCta = vocab?.querySelector('[data-slot="vocab-review-cta"]');
            const visiblePrimary = Array.from(vocab?.querySelectorAll('.btn-primary') || [])
              .filter((el) => !el.hidden && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0).length;
            const gridRect = grid?.getBoundingClientRect();
            const heroRect = hero?.getBoundingClientRect();
            const summaryRect = vocabSummary?.getBoundingClientRect();
            const badgeCount = document.querySelectorAll('.badge-tile').length;
            const milestoneCount = document.querySelectorAll('.streak-milestone-tile').length;
            const recentCount = document.querySelectorAll('.recent-list .recent-link').length;
            const heatmapRect = document.querySelector('.card-heat .heatmap')?.getBoundingClientRect();
            return {
              gridWidth: gridRect?.width || 0,
              heroWidth: heroRect?.width || 0,
              summaryWidth: summaryRect?.width || 0,
              summaryRight: summaryRect?.right || 0,
              badgeCount,
              milestoneCount,
              recentCount,
              heatmapWidth: heatmapRect?.width || 0,
              heatmapRight: heatmapRect?.right || 0,
              visiblePrimary,
              reviewHidden: !!reviewCta?.hidden,
            };
          })()`);
          if (width > 768) {
            expect(progressMetrics.heroWidth, `${fixture} ${width}x${height} skill hero span`).toBeGreaterThanOrEqual(progressMetrics.gridWidth - 2);
          } else {
            expect(progressMetrics.heroWidth, `${fixture} ${width}x${height} skill hero mobile width`).toBeGreaterThan(180);
          }
          expect(progressMetrics.summaryWidth, `${fixture} ${width}x${height} vocab summary width`).toBeGreaterThan(120);
          expect(progressMetrics.summaryRight, `${fixture} ${width}x${height} vocab summary right`).toBeLessThanOrEqual(width + 1);
          expect(progressMetrics.badgeCount, `${fixture} ${width}x${height} badge count`).toBeGreaterThanOrEqual(3);
          expect(progressMetrics.milestoneCount, `${fixture} ${width}x${height} milestone count`).toBeGreaterThanOrEqual(6);
          expect(progressMetrics.recentCount, `${fixture} ${width}x${height} recent count`).toBeGreaterThanOrEqual(3);
          expect(progressMetrics.heatmapWidth, `${fixture} ${width}x${height} heatmap width`).toBeGreaterThan(120);
          expect(progressMetrics.heatmapRight, `${fixture} ${width}x${height} heatmap right`).toBeLessThanOrEqual(width + 1);
          expect(progressMetrics.visiblePrimary, `${fixture} ${width}x${height} vocab primary count`).toBe(1);
          expect(progressMetrics.reviewHidden, `${fixture} ${width}x${height} review hidden until due words hydrate`).toBe(true);
        }
        if (fixture.includes('games-layout')) {
          const gamesMetrics = await page.evaluate(`(() => {
            const stage = document.querySelector('.games-stage');
            const board = document.querySelector('.image-quest-board');
            const visual = document.querySelector('.image-quest-visual');
            const visualImage = document.querySelector('.image-quest-visual img');
            const visualEmoji = document.querySelector('.image-quest-visual-emoji');
            const answerGrid = document.querySelector('.image-quest-options');
            const feedback = document.querySelector('.game-learning-feedback');
            const feedbackButton = feedback?.querySelector('.btn');
            const rail = document.querySelector('.games-mode-rail');
            const primary = document.querySelector('.image-quest-option');
            return {
              stageVisible: !!stage && stage.getBoundingClientRect().height > 240,
              boardWidth: board?.getBoundingClientRect().width || 0,
              boardHeight: board?.getBoundingClientRect().height || 0,
              visualWidth: visual?.getBoundingClientRect().width || 0,
              visualHeight: visual?.getBoundingClientRect().height || 0,
              visualImage: !!visualImage?.getAttribute('src'),
              visualEmoji: !!visualEmoji?.textContent.trim(),
              answerGridWidth: answerGrid?.getBoundingClientRect().width || 0,
              feedbackVisible: !!feedback && feedback.getBoundingClientRect().height > 40,
              feedbackOverflow: !!feedback && feedback.scrollWidth - feedback.clientWidth > 1,
              feedbackButtonHeight: feedbackButton?.getBoundingClientRect().height || 0,
              railHeight: rail?.getBoundingClientRect().height || 0,
              modeCount: rail?.querySelectorAll('.games-mode-card').length || 0,
              primaryHeight: primary?.getBoundingClientRect().height || 0,
            };
          })()`);
          expect(gamesMetrics.stageVisible, `${fixture} ${width}x${height} games stage`).toBe(true);
          expect(gamesMetrics.boardWidth, `${fixture} ${width}x${height} game board width`).toBeGreaterThan(width <= 320 ? 250 : 260);
          expect(gamesMetrics.boardHeight, `${fixture} ${width}x${height} game board height`).toBeGreaterThan(width <= 320 ? 300 : 320);
          expect(gamesMetrics.visualWidth, `${fixture} ${width}x${height} visual width`).toBeGreaterThan(width <= 320 ? 180 : 220);
          expect(gamesMetrics.visualHeight, `${fixture} ${width}x${height} visual height`).toBeGreaterThan(width <= 320 ? 160 : 180);
          expect(gamesMetrics.visualImage, `${fixture} ${width}x${height} no generic visual image`).toBe(false);
          expect(gamesMetrics.visualEmoji, `${fixture} ${width}x${height} visual emoji`).toBe(true);
          expect(gamesMetrics.answerGridWidth, `${fixture} ${width}x${height} answer controls`).toBeGreaterThan(width <= 320 ? 230 : 240);
          expect(gamesMetrics.feedbackVisible, `${fixture} ${width}x${height} learning feedback`).toBe(true);
          expect(gamesMetrics.feedbackOverflow, `${fixture} ${width}x${height} learning feedback text`).toBe(false);
          expect(gamesMetrics.feedbackButtonHeight, `${fixture} ${width}x${height} feedback audio target`).toBeGreaterThanOrEqual(44);
          expect(gamesMetrics.railHeight, `${fixture} ${width}x${height} visible core game shelf`).toBeGreaterThan(100);
          expect(gamesMetrics.modeCount, `${fixture} ${width}x${height} complete mode catalog`).toBe(15);
          expect(gamesMetrics.primaryHeight, `${fixture} ${width}x${height} touch target`).toBeGreaterThanOrEqual(44);
        }
      }
    }
  }, 360_000);

  it('keeps the admin dashboard fixture responsive with inline mobile detail', async () => {
    for (const [width, height] of ADMIN_DASHBOARD_VIEWPORTS) {
      await page.goto(`${baseUrl}/tests/admin-dashboard-fixture.html`, width, height, 700);
      const metrics = await page.evaluate(`(() => {
        const visible = (el) => {
          if (!el || el.hidden) return false;
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const rect = (selector) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        };
        const detail = document.querySelector('[data-slot="detail"]');
        const activeCard = document.querySelector('.student-card.active');
        const tableWrap = document.querySelector('.table-wrap');
        const cards = document.querySelector('[data-slot="student-cards"]');
        const controls = Array.from(document.querySelectorAll('button, input, select, textarea')).filter(visible);
        const controlRects = controls.map((el) => el.getBoundingClientRect());
        const textLabels = Array.from(document.querySelectorAll([
          '.filter-btn span:first-child',
          '.secondary-btn span',
          '.text-btn span',
          '.detail-tab span',
          '.student-card-top strong',
          '.student-card-top small',
          '.kv strong',
          '.recent-list span',
        ].join(','))).filter(visible);
        const textOverflow = textLabels
          .map((el) => ({
            text: el.textContent.trim(),
            overflowX: el.scrollWidth - el.clientWidth,
            right: el.getBoundingClientRect().right,
            parentRight: el.parentElement?.getBoundingClientRect().right || innerWidth,
          }))
          .filter((item) => item.overflowX > 1 || item.right > item.parentRight + 1);
        const detailRect = detail?.getBoundingClientRect();
        const activeRect = activeCard?.getBoundingClientRect();
        return {
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          topbarRight: rect('.admin-topbar')?.right || 0,
          layoutRight: rect('.admin-layout')?.right || 0,
          detailRight: detailRect?.right || 0,
          detailWidth: detailRect?.width || 0,
          detailPlacement: detail?.dataset.placement || '',
          detailParentClass: detail?.parentElement?.className || '',
          detailAfterActive: !!(activeCard && activeCard.nextElementSibling === detail),
          detailNearActive: !!(detailRect && activeRect && detailRect.top - activeRect.bottom <= 18),
          tableDisplay: tableWrap ? getComputedStyle(tableWrap).display : null,
          cardsDisplay: cards ? getComputedStyle(cards).display : null,
          visibleCards: Array.from(document.querySelectorAll('.student-card')).filter(visible).length,
          visibleRows: Array.from(document.querySelectorAll('.students-table tbody tr')).filter(visible).length,
          minControlSize: controlRects.reduce((min, r) => Math.min(min, r.width, r.height), controls.length ? 999 : 44),
          textOverflow,
        };
      })()`);

      expect(metrics.overflowX, `admin ${width}x${height} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.topbarRight, `admin ${width}x${height} topbar right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.layoutRight, `admin ${width}x${height} layout right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.detailRight, `admin ${width}x${height} detail right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.detailWidth, `admin ${width}x${height} detail width`).toBeGreaterThan(width <= 480 ? 280 : 320);
      expect(metrics.minControlSize, `admin ${width}x${height} touch targets`).toBeGreaterThanOrEqual(44);
      expect(metrics.textOverflow, `admin ${width}x${height} text overflow`).toEqual([]);

      if (width <= 1180) {
        expect(metrics.cardsDisplay, `admin ${width}x${height} cards visible`).toBe('grid');
        expect(metrics.tableDisplay, `admin ${width}x${height} table hidden`).toBe('none');
        expect(metrics.visibleCards, `admin ${width}x${height} card count`).toBeGreaterThanOrEqual(3);
        expect(metrics.detailPlacement, `admin ${width}x${height} detail placement`).toBe('inline');
        expect(metrics.detailParentClass, `admin ${width}x${height} detail parent`).toContain('student-cards');
        expect(metrics.detailAfterActive, `admin ${width}x${height} detail after active card`).toBe(true);
        expect(metrics.detailNearActive, `admin ${width}x${height} detail proximity`).toBe(true);
      } else {
        expect(metrics.cardsDisplay, `admin ${width}x${height} cards hidden`).toBe('none');
        expect(metrics.tableDisplay, `admin ${width}x${height} table visible`).toBe('block');
        expect(metrics.visibleRows, `admin ${width}x${height} table rows`).toBeGreaterThanOrEqual(3);
        expect(metrics.detailPlacement, `admin ${width}x${height} detail placement`).toBe('side');
        expect(metrics.detailParentClass, `admin ${width}x${height} detail parent`).toContain('admin-layout');
      }
    }
  }, 90_000);

  it('keeps the placement prompt modal actions readable on narrow screens', async () => {
    const promptViewports = [
      [477, 300],
      [390, 844],
      [360, 640],
    ];

    for (const [width, height] of promptViewports) {
      await page.goto(`${baseUrl}/tests/placement-modal-fixture.html`, width, height, 700);
      const metrics = await page.evaluate(`(() => {
        const form = document.querySelector('.modal-form');
        const actions = document.querySelector('.modal-actions');
        const buttons = [...document.querySelectorAll('.modal-actions .btn')];
        const formRect = form?.getBoundingClientRect();
        const actionsRect = actions?.getBoundingClientRect();
        const buttonRects = buttons.map((button) => button.getBoundingClientRect());
        return {
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          formLeft: formRect?.left || 0,
          formRight: formRect?.right || 0,
          formWidth: formRect?.width || 0,
          actionsRight: actionsRect?.right || 0,
          buttonCount: buttons.length,
          minButtonHeight: buttonRects.reduce((min, rect) => Math.min(min, rect.height || 999), 999),
          minButtonLeft: buttonRects.reduce((min, rect) => Math.min(min, rect.left || 999), 999),
          maxButtonRight: buttonRects.reduce((max, rect) => Math.max(max, rect.right || 0), 0),
          textOverflow: buttons.some((button) => button.scrollWidth - button.clientWidth > 1 || button.scrollHeight - button.clientHeight > 1),
          normalWrap: buttons.every((button) => getComputedStyle(button).whiteSpace === 'normal'),
        };
      })()`);

      expect(metrics.overflowX, `placement prompt ${width}x${height} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.formWidth, `placement prompt ${width}x${height} form width`).toBeGreaterThan(260);
      expect(metrics.formLeft, `placement prompt ${width}x${height} form left`).toBeGreaterThanOrEqual(-1);
      expect(metrics.formRight, `placement prompt ${width}x${height} form right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.actionsRight, `placement prompt ${width}x${height} actions right`).toBeLessThanOrEqual(metrics.formRight + 1);
      expect(metrics.buttonCount, `placement prompt ${width}x${height} action count`).toBe(3);
      expect(metrics.minButtonHeight, `placement prompt ${width}x${height} touch targets`).toBeGreaterThanOrEqual(44);
      expect(metrics.minButtonLeft, `placement prompt ${width}x${height} button left`).toBeGreaterThanOrEqual(metrics.formLeft - 1);
      expect(metrics.maxButtonRight, `placement prompt ${width}x${height} button right`).toBeLessThanOrEqual(metrics.formRight + 1);
      expect(metrics.textOverflow, `placement prompt ${width}x${height} button text`).toBe(false);
      expect(metrics.normalWrap, `placement prompt ${width}x${height} text wrap`).toBe(true);
    }
  }, 45_000);

  it('keeps the Games arcade fixture contained across mobile, tablet, landscape, and desktop', async () => {
    for (const [width, height] of GAME_FIXTURE_VIEWPORTS) {
      await page.goto(`${baseUrl}/tests/games-layout-fixture.html`, width, height, 700);
      await waitForRendererFixture('/tests/games-layout-fixture.html');
      const metrics = await page.evaluate(`(() => {
        const shell = document.querySelector('.games-arcade-shell');
        const fixtureRoot = document.querySelector('[data-games-fixture-root]');
        const missions = document.querySelector('.games-mission-panel');
        const leaderboard = document.querySelector('.games-leaderboard-panel');
        const rail = document.querySelector('.games-mode-rail');
        const progressDisclosure = document.querySelector('.games-progress-more');
        const browseDisclosure = document.querySelector('.games-browse-all');
        const recommendation = document.querySelector('.games-next-card');
        const stage = document.querySelector('.games-stage');
        const board = document.querySelector('.image-quest-board');
        const visual = document.querySelector('.image-quest-visual');
        const visualImage = document.querySelector('.image-quest-visual img');
        const visualEmoji = document.querySelector('.image-quest-visual-emoji');
        const feedback = document.querySelector('.game-learning-feedback');
        const feedbackButton = feedback?.querySelector('.btn');
        const answerButtons = [...document.querySelectorAll('.image-quest-option')];
        const rows = [...document.querySelectorAll('.games-rank-row')];
        const buttons = [...document.querySelectorAll('.games-mode-card, .image-quest-option, .game-learning-feedback .btn')]
          .filter((button) => button.getBoundingClientRect().height > 0);
        const stageRect = stage?.getBoundingClientRect();
        const boardRect = board?.getBoundingClientRect();
        return {
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          fixtureRenderer: fixtureRoot?.dataset.fixtureRenderer || '',
          shellRight: shell?.getBoundingClientRect().right || 0,
          progressOpen: progressDisclosure?.open === true,
          browseOpen: browseDisclosure?.open === true,
          recommendationVisible: !!recommendation && recommendation.getBoundingClientRect().height >= 44,
          missionsVisible: !!missions && missions.getBoundingClientRect().height > 120,
          leaderboardVisible: !!leaderboard && leaderboard.getBoundingClientRect().height > 120,
          railVisible: !!rail && rail.getBoundingClientRect().height > 80,
          stageVisible: !!stageRect && stageRect.height > 320,
          boardWidth: boardRect?.width || 0,
          boardHeight: boardRect?.height || 0,
          visualWidth: visual?.getBoundingClientRect().width || 0,
          visualHeight: visual?.getBoundingClientRect().height || 0,
          visualImage: !!visualImage?.getAttribute('src'),
          visualEmoji: !!visualEmoji?.textContent.trim(),
          feedbackVisible: !!feedback && feedback.getBoundingClientRect().height > 40,
          feedbackOverflow: !!feedback && feedback.scrollWidth - feedback.clientWidth > 1,
          feedbackButtonHeight: feedbackButton?.getBoundingClientRect().height || 0,
          answerButtonCount: answerButtons.length,
          answerButtonOverflow: answerButtons.some((btn) => btn.scrollWidth - btn.clientWidth > 1),
          rowOverflow: rows.some((row) => row.scrollWidth - row.clientWidth > 1),
          minTarget: buttons.reduce((min, btn) => Math.min(min, btn.getBoundingClientRect().height || 999), 999),
        };
      })()`);

      expect(metrics.overflowX, `games ${width}x${height} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.fixtureRenderer, `games ${width}x${height} production renderer hook`).toBe('games');
      expect(metrics.shellRight, `games ${width}x${height} shell right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.progressOpen, `games ${width}x${height} progress disclosure`).toBe(width > 720);
      expect(metrics.missionsVisible, `games ${width}x${height} missions`).toBe(width > 720);
      expect(metrics.leaderboardVisible, `games ${width}x${height} leaderboard`).toBe(width > 720);
      expect(metrics.browseOpen, `games ${width}x${height} browse-all initial state`).toBe(false);
      expect(metrics.railVisible, `games ${width}x${height} visible core game shelf`).toBe(true);
      expect(metrics.recommendationVisible, `games ${width}x${height} recommendation`).toBe(true);
      expect(metrics.stageVisible, `games ${width}x${height} stage`).toBe(true);
      expect(metrics.boardWidth, `games ${width}x${height} board width`).toBeGreaterThan(260);
      expect(metrics.boardHeight, `games ${width}x${height} board height`).toBeGreaterThan(320);
      expect(metrics.visualWidth, `games ${width}x${height} visual width`).toBeGreaterThan(180);
      expect(metrics.visualHeight, `games ${width}x${height} visual height`).toBeGreaterThan(160);
      expect(metrics.visualImage, `games ${width}x${height} no generic visual image`).toBe(false);
      expect(metrics.visualEmoji, `games ${width}x${height} visual emoji`).toBe(true);
      expect(metrics.feedbackVisible, `games ${width}x${height} learning feedback`).toBe(true);
      expect(metrics.feedbackOverflow, `games ${width}x${height} learning feedback text`).toBe(false);
      expect(metrics.feedbackButtonHeight, `games ${width}x${height} feedback audio target`).toBeGreaterThanOrEqual(44);
      expect(metrics.answerButtonCount, `games ${width}x${height} answer count`).toBe(4);
      expect(metrics.answerButtonOverflow, `games ${width}x${height} answer text`).toBe(false);
      expect(metrics.rowOverflow, `games ${width}x${height} leaderboard text`).toBe(false);
      expect(metrics.minTarget, `games ${width}x${height} touch targets`).toBeGreaterThanOrEqual(44);
      await assertScrollableActions('.image-quest-option, .game-learning-feedback .btn', `games ${width}x${height}`);
    }
  }, 90_000);

  it('keeps Practice and Vocab fixtures contained with visible media and touch targets', async () => {
    const fixtures = [
      '/tests/practice-layout-fixture.html',
      '/tests/vocab-layout-fixture.html',
    ];

    for (const fixture of fixtures) {
      for (const [width, height] of GAME_FIXTURE_VIEWPORTS) {
        await page.goto(`${baseUrl}${fixture}`, width, height, 700);
        await waitForRendererFixture(fixture);
        await page.waitForVisualReady();
        const metrics = await page.evaluate(`(() => {
          const rect = (el) => {
            const r = el?.getBoundingClientRect?.();
            return r ? { width: r.width, height: r.height, right: r.right, bottom: r.bottom, top: r.top } : null;
          };
          const shell = document.querySelector('.practice-shell, .vocab-shell');
          const mainTargets = Array.from(document.querySelectorAll('main :is(button, .practice-games-cta, .practice-card, .practice-flow-step, .vocab-mode-btn, .vocab-activity-card)'))
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
            });
          const textNodes = Array.from(document.querySelectorAll('.practice-card-text, .practice-flow-step span:last-child, .practice-reco span, .practice-games-cta span, .vocab-mode-btn, .vocab-activity-card, .vocab-lab-card, .vocab-smart-top'));
          const images = Array.from(document.querySelectorAll('main img'))
            .filter((img) => img.getBoundingClientRect().width > 0 && img.getBoundingClientRect().height > 0);
          const practiceRoot = document.querySelector('[data-practice-fixture-root]');
          const practiceBrowse = document.querySelector('.practice-browse-all');
          const practiceActions = document.querySelector('.practice-hero-actions');
          const practiceGamesCta = document.querySelector('.practice-games-cta');
          const actionsStyle = practiceActions ? getComputedStyle(practiceActions) : null;
          const actionContentWidth = practiceActions
            ? practiceActions.clientWidth - parseFloat(actionsStyle.paddingLeft || 0) - parseFloat(actionsStyle.paddingRight || 0)
            : 0;
          return {
            overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
            shell: rect(shell),
            minTarget: mainTargets.reduce((min, el) => Math.min(min, el.getBoundingClientRect().height || 999), 999),
            textOverflow: textNodes.some((el) => el.scrollWidth - el.clientWidth > 1),
            imageCount: images.length,
            practiceCardCount: document.querySelectorAll('.practice-card').length,
            practiceFlowCount: document.querySelectorAll('.practice-flow-step').length,
            practiceRecoHeight: document.querySelector('.practice-reco')?.getBoundingClientRect().height || 0,
            practiceFixtureRenderer: practiceRoot?.dataset.fixtureRenderer || '',
            practiceBrowseOpen: practiceBrowse?.open === true,
            practiceGamesCtaHeight: practiceGamesCta?.getBoundingClientRect().height || 0,
            practiceGamesCtaHref: practiceGamesCta?.getAttribute('href') || '',
            practiceGamesCtaFullWidth: !!practiceGamesCta && Math.abs(practiceGamesCta.getBoundingClientRect().width - actionContentWidth) <= 1.5,
            vocabModeCount: document.querySelectorAll('.vocab-mode-btn').length,
            vocabActivityCount: document.querySelectorAll('.vocab-activity-card').length,
            vocabActivityVisible: !!document.querySelector('.vocab-activity-hub') && document.querySelector('.vocab-activity-hub').getBoundingClientRect().height > 120,
            vocabHealthVisible: !!document.querySelector('.vocab-health') && document.querySelector('.vocab-health').getBoundingClientRect().height > 40,
            vocabLabVisible: !!document.querySelector('.vocab-lab') && document.querySelector('.vocab-lab').getBoundingClientRect().height > 80,
            vocabCardVisible: !!document.querySelector('.vocab-smart-card') && document.querySelector('.vocab-smart-card').getBoundingClientRect().height > 220,
          };
        })()`);

        expect(metrics.overflowX, `${fixture} ${width}x${height} overflow`).toBeLessThanOrEqual(1);
        expect(metrics.shell.width, `${fixture} ${width}x${height} shell width`).toBeGreaterThan(260);
        expect(metrics.shell.right, `${fixture} ${width}x${height} shell right`).toBeLessThanOrEqual(width + 1);
        await assertScrollableActions('main :is(.practice-reco, .practice-games-cta, .vocab-lab-head .btn, .vocab-smart-card .btn, .vocab-empty .btn)', `${fixture} ${width}x${height}`);
        expect(metrics.minTarget, `${fixture} ${width}x${height} touch targets`).toBeGreaterThanOrEqual(44);
        expect(metrics.textOverflow, `${fixture} ${width}x${height} text overflow`).toBe(false);
        expect(metrics.imageCount, `${fixture} ${width}x${height} visible images`).toBeGreaterThan(0);

        if (fixture.includes('practice')) {
          expect(metrics.practiceFixtureRenderer, `${fixture} ${width}x${height} production renderer hook`).toBe('practice');
          expect(metrics.practiceCardCount, `${fixture} ${width}x${height} practice cards`).toBe(18);
          expect(metrics.practiceFlowCount, `${fixture} ${width}x${height} practice flow`).toBe(3);
          expect(metrics.practiceRecoHeight, `${fixture} ${width}x${height} recommended button`).toBeGreaterThanOrEqual(44);
          expect(metrics.practiceBrowseOpen, `${fixture} ${width}x${height} browse-all initial state`).toBe(false);
          expect(metrics.practiceGamesCtaHeight, `${fixture} ${width}x${height} All Games target`).toBeGreaterThanOrEqual(44);
          expect(metrics.practiceGamesCtaHref, `${fixture} ${width}x${height} contextual Games href`).toContain('#games?');
          expect(metrics.practiceGamesCtaHref, `${fixture} ${width}x${height} course context`).toContain('topicId=fixture-topic');
          if (width <= 420) expect(metrics.practiceGamesCtaFullWidth, `${fixture} ${width}x${height} full-width Games CTA`).toBe(true);
          expect(metrics.imageCount, `${fixture} ${width}x${height} practice media`).toBeGreaterThanOrEqual(1);
        } else {
          expect(metrics.vocabModeCount, `${fixture} ${width}x${height} vocab modes`).toBe(4);
          expect(metrics.vocabActivityCount, `${fixture} ${width}x${height} vocab activities`).toBeGreaterThanOrEqual(3);
          expect(metrics.vocabActivityVisible, `${fixture} ${width}x${height} vocab activity hub`).toBe(true);
          expect(metrics.vocabHealthVisible, `${fixture} ${width}x${height} vocab health`).toBe(true);
          expect(metrics.vocabLabVisible, `${fixture} ${width}x${height} vocab lab`).toBe(true);
          expect(metrics.vocabCardVisible, `${fixture} ${width}x${height} vocab review card`).toBe(true);
        }
      }
    }
  }, 120_000);

  it('grows the vocab SRS card for long locales and 200% zoom instead of clipping', async () => {
    const measure = `(() => {
      const card = document.querySelector('.srs-card');
      const back = document.querySelector('.srs-card-back');
      card.classList.add('flipped');
      const cardRect = card.getBoundingClientRect();
      const backRect = back.getBoundingClientRect();
      return {
        cardHeight: cardRect.height,
        cardScrollHeight: card.scrollHeight,
        backScrollHeight: back.scrollHeight,
        gradesBottom: document.querySelector('.srs-grades').getBoundingClientRect().bottom,
        cardBottom: cardRect.bottom,
        backBottom: backRect.bottom,
        overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      };
    })()`;

    // Long-locale content (RU) at a narrow phone viewport: the flipped back
    // face drives the card height, so the grade row must stay inside the card.
    await page.goto(`${baseUrl}/tests/vocab-layout-fixture.html?srsLong=1`, 390, 844, 700);
    await page.waitForVisualReady();
    const flipped = await page.evaluate(measure);
    expect(flipped.cardHeight, 'SRS card keeps the 320px floor').toBeGreaterThanOrEqual(318);
    expect(flipped.cardHeight, 'SRS card grows beyond the floor for long RU content').toBeGreaterThan(360);
    expect(flipped.cardScrollHeight - flipped.cardHeight, 'SRS card does not clip its own box').toBeLessThanOrEqual(2);
    expect(flipped.gradesBottom - flipped.cardBottom, 'grade row stays inside the card').toBeLessThanOrEqual(2);
    expect(flipped.overflowX, 'SRS card causes no horizontal overflow').toBeLessThanOrEqual(1);

    // 200% zoom (root font-size idiom, as in the Leagues case): content wraps
    // taller, and the card must still contain the grade row without clipping.
    await page.evaluate(`(() => { document.documentElement.style.fontSize = '200%'; })()`);
    await delay(200);
    const zoomed = await page.evaluate(measure);
    expect(zoomed.cardScrollHeight - zoomed.cardHeight, 'zoomed SRS card does not clip').toBeLessThanOrEqual(2);
    expect(zoomed.gradesBottom - zoomed.cardBottom, 'zoomed grade row stays inside the card').toBeLessThanOrEqual(2);
    expect(zoomed.overflowX, 'zoomed SRS card causes no horizontal overflow').toBeLessThanOrEqual(1);
  }, 60_000);

  it('keeps the no-auth dashboard FAB centered in both course-v3 gated bottombar shapes', async () => {
    // app.html ships data-course-v3="disabled" and boot.js always shows five
    // bottombar items (Today, Learn-or-Plan, FAB, Play, Progress), so both
    // shapes must use one five-track grid with a centered FAB. The fixture's
    // ?courseV3= param closes the enabled-only blind spot.
    for (const shape of ['enabled', 'disabled']) {
      for (const [width, height] of [[320, 568], [360, 640], [390, 844]]) {
        await page.goto(`${baseUrl}/tests/today-dashboard-fixture.html?courseV3=${shape}`, width, height, 700);
        await page.waitForVisualReady();
        const metrics = await page.evaluate(`(() => {
          const bar = document.querySelector('.app-bottombar-2026');
          const fab = bar?.querySelector('.bb-fab');
          const barRect = bar.getBoundingClientRect();
          const fabRect = fab.getBoundingClientRect();
          const tabs = [...bar.querySelectorAll('.bb-tab')]
            .filter((el) => el.getBoundingClientRect().width > 0);
          return {
            barCenter: (barRect.left + barRect.right) / 2,
            fabCenter: (fabRect.left + fabRect.right) / 2,
            trackColumns: getComputedStyle(bar).gridTemplateColumns.split(' ').length,
            visibleTabs: tabs.length,
            overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth),
          };
        })()`);
        expect(metrics.trackColumns, `bottombar ${shape} ${width}x${height} grid tracks`).toBe(5);
        expect(metrics.visibleTabs, `bottombar ${shape} ${width}x${height} visible tabs`).toBe(4);
        expect(Math.abs(metrics.fabCenter - metrics.barCenter), `bottombar ${shape} ${width}x${height} FAB centered`).toBeLessThanOrEqual(2);
        expect(metrics.overflowX, `bottombar ${shape} ${width}x${height} overflow`).toBeLessThanOrEqual(1);
      }
    }
  }, 60_000);

  it('keeps the config-gated legacy Plan, Missions, and story/cafe/karaoke/mirror players contained on narrow screens', async () => {
    for (const [width, height] of [[320, 568], [360, 640], [390, 844], [600, 900], [768, 1024]]) {
      await page.goto(`${baseUrl}/tests/experience-players-fixture.html`, width, height, 700);
      await page.waitForVisualReady();
      const metrics = await page.evaluate(`(() => {
        const rect = (el) => { const r = el?.getBoundingClientRect?.(); return r ? { left: r.left, right: r.right, top: r.top, height: r.height } : null; };
        const surface = (name) => {
          const section = document.querySelector('[data-fixture-surface="' + name + '"]');
          if (!section) return null;
          const r = section.getBoundingClientRect();
          return { right: r.right, left: r.left, height: r.height, visible: r.height > 40 };
        };
        const controls = [...document.querySelectorAll('[data-fixture-surface] button')]
          .filter((el) => el.getBoundingClientRect().height > 0);
        return {
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          plan: surface('plan'),
          missions: surface('missions'),
          story: surface('story'),
          cafe: surface('cafe'),
          karaoke: surface('karaoke'),
          mirror: surface('mirror'),
          minTarget: controls.reduce((min, el) => Math.min(min, el.getBoundingClientRect().height || 999), 999),
        };
      })()`);
      expect(metrics.overflowX, `players ${width}x${height} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.minTarget, `players ${width}x${height} touch targets`).toBeGreaterThanOrEqual(44);
      for (const name of ['plan', 'missions', 'story', 'cafe', 'karaoke', 'mirror']) {
        const surface = metrics[name];
        expect(surface, `players ${width}x${height} ${name} mounted`).toBeTruthy();
        expect(surface.visible, `players ${width}x${height} ${name} visible`).toBe(true);
        expect(surface.right, `players ${width}x${height} ${name} right edge`).toBeLessThanOrEqual(width + 1);
        expect(surface.left, `players ${width}x${height} ${name} left edge`).toBeGreaterThanOrEqual(-1);
      }
    }
  }, 90_000);

  it('keeps Leagues tiers and localized member names contained on narrow RTL screens', async () => {
    for (const [width, height] of [[320, 568], [360, 640], [390, 844], [412, 915], [768, 1024]]) {
      await page.goto(`${baseUrl}/tests/leagues-layout-fixture.html`, width, height, 700);
      await page.evaluate(`(() => { document.documentElement.dir = '${width <= 390 ? 'rtl' : 'ltr'}'; document.documentElement.style.fontSize = '${width <= 360 ? 200 : 100}%'; })()`);
      const metrics = await page.evaluate(`(() => {
        const rect = (el) => { const r = el?.getBoundingClientRect?.(); return r ? { left: r.left, right: r.right, width: r.width, bottom: r.bottom } : null; };
        const rows = [...document.querySelectorAll('.leagues-row, .ladder-rung')];
        const names = [...document.querySelectorAll('.row-name, .ladder-name')];
        const ladder = document.querySelector('.leagues-ladder-list');
        return {
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          shell: rect(document.querySelector('.leagues-shell')),
          ladder: rect(ladder),
          columns: ladder ? getComputedStyle(ladder).gridTemplateColumns.split(' ').length : 0,
          rowsInside: rows.every((el) => { const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; }),
          namesInside: names.every((el) => { const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; }),
          statsWrap: getComputedStyle(document.querySelector('.leagues-hero-stats')).flexWrap,
        };
      })()`);
      expect(metrics.overflowX, `leagues ${width}x${height} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.shell?.right, `leagues ${width}x${height} shell right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.rowsInside, `leagues ${width}x${height} row edges`).toBe(true);
      expect(metrics.namesInside, `leagues ${width}x${height} localized names`).toBe(true);
      expect(metrics.statsWrap, `leagues ${width}x${height} stat wrapping`).toBe('wrap');
      if (width <= 412) expect(metrics.columns, `leagues ${width}x${height} ladder columns`).toBe(1);
    }
  }, 60_000);

  it('keeps learner dashboard route CSS scoped across persistent Talk, Progress, Settings, and Today DOM', async () => {
    const stateViewports = [
      [320, 568],
      [390, 844],
      [700, 900],
      [1024, 768],
    ];
    const sequence = [
      { view: 'talk', detail: 'voice', activeView: 'talk', talkMode: 'voice' },
      { view: 'talk', detail: 'text', activeView: 'talk', talkMode: 'text' },
      { view: 'you', detail: 'progress', activeView: 'you', tab: 'progress' },
      { view: 'today', detail: '', activeView: 'today' },
      { view: 'settings', detail: '', activeView: 'you', tab: 'settings' },
    ];

    for (const [width, height] of stateViewports) {
      await page.goto(`${baseUrl}/tests/dashboard-route-state-fixture.html`, width, height, 500);
      for (const step of sequence) {
        await page.evaluate(`window.setFixtureRoute('${step.view}', '${step.detail}')`);
        await delay(100);
        const metrics = await page.evaluate(`(() => {
          const visible = (el) => {
            if (!el || el.hidden) return false;
            const style = getComputedStyle(el);
            const box = el.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0;
          };
          const rect = (el) => {
            const box = el?.getBoundingClientRect?.();
            return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height } : null;
          };
          const main = document.querySelector('.app-main');
          const tabs = document.querySelector('.you-tabs');
          const progressHeader = document.querySelector('[data-you-panel="progress"] .progress-header');
          const support = document.querySelector('[data-you-panel="settings"] .support-card');
          const supportActions = support?.querySelector('.support-card-actions');
          const supportControls = Array.from(support?.querySelectorAll('.support-card-actions .btn') || []);
          const activeRoute = Array.from(document.querySelectorAll('[data-fixture-view]')).filter(visible);
          return {
            activeView: main?.dataset.activeView || '',
            talkMode: main?.dataset.talkMode || '',
            activeTab: document.querySelector('.you-shell')?.dataset.activeTab || '',
            visibleRouteCount: activeRoute.length,
            visibleRoute: activeRoute[0]?.dataset.fixtureView || '',
            voiceVisible: visible(document.querySelector('.fixture-voice-surface')),
            textVisible: visible(document.querySelector('.fixture-chat-surface')),
            persistent: window.fixtureDomIsPersistent?.() === true,
            overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
            tabs: rect(tabs),
            progressHeader: rect(progressHeader),
            support: rect(support),
            supportActions: rect(supportActions),
            supportActionColumns: supportControls.length
              ? new Set(supportControls.map((control) => Math.round(control.getBoundingClientRect().left))).size
              : 0,
            supportControlsInside: supportControls.every((control) => {
              const box = control.getBoundingClientRect();
              return box.left >= -1 && box.right <= innerWidth + 1 && control.scrollWidth <= control.clientWidth + 1;
            }),
          };
        })()`);

        expect(metrics.persistent, `${width}x${height} ${step.view} persistent DOM`).toBe(true);
        expect(metrics.activeView, `${width}x${height} ${step.view} active view`).toBe(step.activeView);
        expect(metrics.talkMode, `${width}x${height} ${step.view} talk mode cleanup`).toBe(step.talkMode || '');
        expect(metrics.visibleRouteCount, `${width}x${height} ${step.view} visible route count`).toBe(1);
        expect(metrics.visibleRoute, `${width}x${height} ${step.view} visible route`).toBe(step.activeView);
        expect(metrics.overflowX, `${width}x${height} ${step.view} horizontal overflow`).toBeLessThanOrEqual(1);

        if (step.view === 'talk') {
          expect(metrics.voiceVisible, `${width}x${height} ${step.detail} voice surface`).toBe(step.detail === 'voice');
          expect(metrics.textVisible, `${width}x${height} ${step.detail} text surface`).toBe(step.detail === 'text');
        }
        if (step.tab === 'progress') {
          expect(metrics.activeTab, `${width}x${height} progress tab state`).toBe('progress');
          expect(metrics.tabs.bottom, `${width}x${height} tabs before progress header`).toBeLessThanOrEqual(metrics.progressHeader.top + 1);
          expect(metrics.progressHeader.right, `${width}x${height} progress header right`).toBeLessThanOrEqual(width + 1);
        }
        if (step.tab === 'settings') {
          expect(metrics.activeTab, `${width}x${height} settings tab state`).toBe('settings');
          expect(metrics.support.right, `${width}x${height} support card right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.supportActions.right, `${width}x${height} support actions right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.supportControlsInside, `${width}x${height} support controls contained`).toBe(true);
          expect(metrics.supportActionColumns, `${width}x${height} support action columns`).toBe(width <= 480 ? 1 : 2);
        }
      }
    }
  }, 90_000);

  it('keeps the You progress dashboard readable across desktop, tablet, and short screens', async () => {
    const progressViewports = [
      [1440, 900],
      [1280, 720],
      [1024, 768],
      [412, 915],
      [390, 844],
      [360, 640],
      [320, 568],
      [932, 430],
    ];

    for (const theme of ['dark', 'light']) {
      for (const [width, height] of progressViewports) {
        await page.goto(`${baseUrl}/tests/you-progress-dashboard-fixture.html`, width, height, 700);
        await page.evaluate(`document.documentElement.dataset.theme = '${theme}'`);
        const metrics = await page.evaluate(`(() => {
          const rect = (el) => {
            const r = el?.getBoundingClientRect?.();
            return r ? { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom } : null;
          };
          const grid = document.querySelector('.progress-grid');
          const disclosure = document.querySelector('.progress-disclosure');
          const disclosureInitiallyOpen = !!disclosure?.open;
          if (disclosure) disclosure.open = true;
          const disclosureSummary = disclosure?.querySelector('summary');
          const disclosureGrid = disclosure?.querySelector('.progress-disclosure-grid');
          const hero = document.querySelector('.progress-skill-hero');
          const vocab = document.querySelector('.card-vocab');
          const vocabSummary = vocab?.querySelector('.vocab-summary-row, .empty-state-inline');
          const pillrow = document.querySelector('.progress-pillrow');
          const levelBadge = document.querySelector('.level-badge');
          const header = document.querySelector('.progress-header');
          const progressShell = document.querySelector('.progress-shell');
          const tabsHost = document.querySelector('.you-tabs');
          const tabs = Array.from(document.querySelectorAll('.you-tab'));
          const tabLabels = Array.from(document.querySelectorAll('.you-tab span'));
          const tabRects = tabs.map(rect).filter(Boolean);
          const recentLinks = Array.from(document.querySelectorAll('.recent-list .recent-link'));
          const badges = Array.from(document.querySelectorAll('.badge-tile'));
          const milestones = Array.from(document.querySelectorAll('.streak-milestone-tile'));
          const heatmap = document.querySelector('.card-heat .heatmap');
          const visibleVocabPrimaries = Array.from(vocab?.querySelectorAll('.btn-primary') || [])
            .filter((el) => !el.hidden && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0).length;
          const textOverflow = [
            ...tabLabels,
            ...Array.from(document.querySelectorAll('.progress-id h1, .level-xp, .recent-title, .recent-meta, .badge-name')),
          ].some((el) => {
            const r = el.getBoundingClientRect();
            const p = el.parentElement?.getBoundingClientRect();
            return !!p && (r.right > p.right + 1 || r.left < p.left - 1);
          });
          return {
            overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
            grid: rect(grid),
            hero: rect(hero),
            vocab: rect(vocab),
            vocabSummary: rect(vocabSummary),
            pillrow: rect(pillrow),
            levelBadge: rect(levelBadge),
            header: rect(header),
            progressShell: rect(progressShell),
            tabsHost: rect(tabsHost),
            tabsScrollWidth: tabsHost?.scrollWidth || 0,
            tabsClientWidth: tabsHost?.clientWidth || 0,
            tabsRight: tabRects.reduce((max, r) => Math.max(max, r.right), 0),
            disclosureInitiallyOpen,
            disclosureSummary: rect(disclosureSummary),
            disclosureGrid: rect(disclosureGrid),
            heatmap: rect(heatmap),
            tabCount: tabs.length,
            recentCount: recentLinks.length,
            badgeCount: badges.length,
            milestoneCount: milestones.length,
            visibleVocabPrimaries,
            reviewHidden: !!vocab?.querySelector('[data-slot="vocab-review-cta"]')?.hidden,
            textOverflow,
          };
        })()`);

        expect(metrics.overflowX, `progress ${theme} ${width}x${height} overflow`).toBeLessThanOrEqual(1);
        expect(metrics.progressShell.right, `progress ${theme} ${width}x${height} shell right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.header.right, `progress ${theme} ${width}x${height} header right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.grid.right, `progress ${theme} ${width}x${height} grid right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.disclosureInitiallyOpen, `progress ${theme} ${width}x${height} details initially collapsed`).toBe(false);
        expect(metrics.disclosureSummary.height, `progress ${theme} ${width}x${height} details target`).toBeGreaterThanOrEqual(44);
        expect(metrics.disclosureSummary.right, `progress ${theme} ${width}x${height} details summary right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.disclosureGrid.right, `progress ${theme} ${width}x${height} details grid right`).toBeLessThanOrEqual(width + 1);
        if (width > 768) {
          expect(metrics.hero.width, `progress ${theme} ${width}x${height} skill hero width`).toBeGreaterThanOrEqual(metrics.grid.width - 2);
        } else {
          expect(metrics.hero.width, `progress ${theme} ${width}x${height} skill hero mobile width`).toBeGreaterThan(180);
          expect(metrics.hero.right, `progress ${theme} ${width}x${height} skill hero right`).toBeLessThanOrEqual(width + 1);
        }
        expect(metrics.vocab.right, `progress ${theme} ${width}x${height} vocab right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.vocabSummary.width, `progress ${theme} ${width}x${height} vocab summary width`).toBeGreaterThan(120);
        expect(metrics.vocabSummary.right, `progress ${theme} ${width}x${height} vocab summary right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.pillrow.right, `progress ${theme} ${width}x${height} pill row right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.levelBadge.height, `progress ${theme} ${width}x${height} level badge height`).toBeGreaterThan(0);
        expect(metrics.heatmap.width, `progress ${theme} ${width}x${height} heatmap width`).toBeGreaterThan(120);
        expect(metrics.heatmap.right, `progress ${theme} ${width}x${height} heatmap right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.tabCount, `progress ${theme} ${width}x${height} tab count`).toBe(2);
        if (width <= 480) {
          expect(metrics.tabsHost.right, `progress ${theme} ${width}x${height} tabs host right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.tabsRight, `progress ${theme} ${width}x${height} tabs right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.tabsScrollWidth, `progress ${theme} ${width}x${height} tabs scroll width`).toBeLessThanOrEqual(metrics.tabsClientWidth + 1);
          expect(metrics.header.height, `progress ${theme} ${width}x${height} compact header`).toBeLessThanOrEqual(Math.min(420, height * 0.62));
        }
        expect(metrics.recentCount, `progress ${theme} ${width}x${height} recent rows`).toBeGreaterThanOrEqual(3);
        expect(metrics.badgeCount, `progress ${theme} ${width}x${height} badges`).toBeGreaterThanOrEqual(3);
        expect(metrics.milestoneCount, `progress ${theme} ${width}x${height} milestones`).toBeGreaterThanOrEqual(6);
        expect(metrics.visibleVocabPrimaries, `progress ${theme} ${width}x${height} vocab primary count`).toBe(1);
        expect(metrics.reviewHidden, `progress ${theme} ${width}x${height} review hidden until due words hydrate`).toBe(true);
        await assertScrollableActions('.progress-grid :is(.btn, .empty-state-cta)', `progress ${theme} ${width}x${height}`);
        expect(metrics.textOverflow, `progress ${theme} ${width}x${height} text overflow`).toBe(false);
      }
    }
  }, 120_000);

  it('keeps the no-auth dashboard Course V3 and Library responsive across themes, RTL, zoom, and short landscape', async () => {
    const viewports = [[1440, 900], [768, 1024], [390, 844], [320, 568], [932, 430]];
    const variants = [
      { query: '', panel: 'course', rtl: false },
      { query: '?tab=library', panel: 'library', rtl: false },
      { query: '?tab=library&rtl=1', panel: 'library', rtl: true },
    ];

    for (const theme of ['dark', 'light']) {
      for (const variant of variants) {
        for (const [width, height] of viewports) {
          await page.goto(`${baseUrl}/tests/learn-course-v3-fixture.html${variant.query}`, width, height, 700);
          await page.evaluate(`(() => {
            document.documentElement.dataset.theme = '${theme}';
            if (${width === 390}) document.documentElement.style.fontSize = '200%';
          })()`);
          const metrics = await page.evaluate(`(() => {
            const visible = (el) => {
              if (!el || el.hidden) return false;
              const style = getComputedStyle(el);
              const box = el.getBoundingClientRect();
              return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0;
            };
            const rect = (el) => {
              const box = el?.getBoundingClientRect?.();
              return box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height } : null;
            };
            const shell = document.querySelector('.learn-v3-shell');
            const activePanel = document.querySelector('[data-fixture-panel]:not([hidden])');
            const levelShelf = document.querySelector('.learn-level-shelf');
            const resume = document.querySelector('.learn-resume-card');
            const betaBanner = document.querySelector('[data-course-beta-announcement]');
            const betaCopy = betaBanner?.querySelector('.learn-course-beta-copy');
            const betaReport = betaBanner?.querySelector('.learn-course-beta-report');
            const filters = document.querySelector('.learn-library-filter-disclosure');
            const filtersInitiallyOpen = !!filters?.open;
            if (filters) filters.open = true;
            const nav = document.querySelector('.app-bottombar-2026');
            const navRect = rect(nav);
            const navVisible = visible(nav);
            const controls = [...document.querySelectorAll(
              '.learn-v3-shell :is(button, select, summary), .app-bottombar-2026 :is(a, summary)'
            )].filter(visible);
            const contentControls = [...document.querySelectorAll(
              '.learn-v3-shell :is(button, select, summary)'
            )].filter(visible);
            const maxContentControlBottom = Math.max(
              0,
              ...contentControls.map((el) => el.getBoundingClientRect().bottom + scrollY),
            );
            const bottomClearance = document.scrollingElement.scrollHeight - maxContentControlBottom;
            return {
              overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
              shell: rect(shell),
              activePanel: rect(activePanel),
              levelShelf: rect(levelShelf),
              resume: rect(resume),
              betaBanner: rect(betaBanner),
              betaCopy: rect(betaCopy),
              betaReport: rect(betaReport),
              betaVisible: visible(betaBanner),
              betaText: betaBanner?.innerText.replace(/\\s+/g, ' ').trim() || '',
              betaOverflowX: betaBanner ? Math.max(0, betaBanner.scrollWidth - betaBanner.clientWidth) : null,
              filterSummary: rect(filters?.querySelector('summary')),
              filtersInitiallyOpen,
              activePanelName: activePanel?.dataset.fixturePanel || '',
              minControlHeight: controls.reduce((min, el) => Math.min(min, el.getBoundingClientRect().height), controls.length ? 999 : 44),
              bottomClearance,
              navHeight: navVisible ? navRect.height : 0,
              direction: document.documentElement.dir || 'ltr',
              cardCount: activePanel?.querySelectorAll('.learn-lesson-card, .learn-library-card').length || 0,
            };
          })()`);

          const label = `${variant.panel} ${variant.rtl ? 'rtl' : 'ltr'} ${theme} ${width}x${height}`;
          expect(metrics.overflowX, `${label} overflow`).toBeLessThanOrEqual(1);
          expect(metrics.shell.right, `${label} shell right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.activePanel.right, `${label} panel right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.levelShelf.right, `${label} level shelf right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.betaVisible, `${label} free beta banner`).toBe(true);
          expect(metrics.betaText, `${label} beta status`).toContain('Free beta');
          expect(metrics.betaText, `${label} beta review disclosure`).toContain('content and audio are still under human review');
          expect(metrics.betaText, `${label} beta saved-progress disclosure`).toContain('Your progress is saved as usual');
          expect(metrics.betaBanner.left, `${label} beta banner left`).toBeGreaterThanOrEqual(metrics.shell.left - 1);
          expect(metrics.betaBanner.right, `${label} beta banner right`).toBeLessThanOrEqual(metrics.shell.right + 1);
          expect(metrics.betaReport.right, `${label} beta report right`).toBeLessThanOrEqual(metrics.betaBanner.right + 1);
          expect(metrics.betaReport.height, `${label} beta report touch target`).toBeGreaterThanOrEqual(44);
          expect(metrics.betaOverflowX, `${label} beta banner internal overflow`).toBeLessThanOrEqual(1);
          expect(metrics.activePanelName, `${label} active panel`).toBe(variant.panel);
          expect(metrics.minControlHeight, `${label} touch targets`).toBeGreaterThanOrEqual(44);
          if (metrics.navHeight > 0) {
            expect(metrics.bottomClearance, `${label} bottom nav clearance`).toBeGreaterThanOrEqual(metrics.navHeight - 2);
          }
          expect(metrics.direction, `${label} direction`).toBe(variant.rtl ? 'rtl' : 'ltr');
          expect(metrics.cardCount, `${label} activity cards`).toBeGreaterThanOrEqual(2);
          if (width <= 720) {
            expect(metrics.betaReport.top, `${label} mobile beta action row`).toBeGreaterThanOrEqual(metrics.betaCopy.bottom - 1);
            expect(metrics.betaReport.width, `${label} mobile beta action width`).toBeGreaterThanOrEqual(metrics.betaBanner.width - 36);
          }
          if (variant.panel === 'course') {
            expect(metrics.resume?.right, `${label} resume card right`).toBeLessThanOrEqual(width + 1);
          } else {
            expect(metrics.filterSummary?.height, `${label} filter target`).toBeGreaterThanOrEqual(44);
            expect(metrics.filtersInitiallyOpen, `${label} mobile filter disclosure`).toBe(width > 720);
          }
        }
      }
    }
  }, 150_000);

  it('renders every Course V3 availability state without overflow or dead-end controls', async () => {
    const variants = [
      { state: 'available', query: '?state=available', selector: '[data-fixture-state="available"]', actions: 1 },
      { state: 'locked', query: '?state=locked', selector: '[data-fixture-state="locked"]', actions: 0 },
      { state: 'preview', query: '?tab=library&state=preview', selector: '[data-fixture-state="preview"]', actions: 1 },
      { state: 'resumable', query: '?state=resumable', selector: '[data-fixture-state="resumable"]', actions: 1 },
      { state: 'unavailable', query: '?state=unavailable', selector: '[data-fixture-state="unavailable"]', actions: 3 },
      { state: 'empty', query: '?state=empty', selector: '[data-fixture-state="empty"]', actions: 0 },
      { state: 'loading', query: '?state=loading', selector: '[data-fixture-state="loading"]', actions: 0 },
      { state: 'failure', query: '?state=failure', selector: '[data-fixture-state="failure"]', actions: 1 },
    ];

    for (const [width, height] of [[390, 844], [1024, 768]]) {
      for (const variant of variants) {
        await page.goto(`${baseUrl}/tests/learn-course-v3-fixture.html${variant.query}`, width, height, 350);
        const metrics = await page.evaluate(`(() => {
          const marker = document.querySelector(${JSON.stringify(variant.selector)});
          const panel = document.querySelector('#learn-v3-panel');
          const labelledBy = panel?.getAttribute('aria-labelledby') || '';
          const controls = [...(marker?.querySelectorAll('a, button, select, summary') || [])]
            .filter((control) => {
              const rect = control.getBoundingClientRect();
              const style = getComputedStyle(control);
              return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
            });
          const shellRect = document.querySelector('.learn-v3-shell')?.getBoundingClientRect();
          return {
            state: document.body.dataset.fixtureState || '',
            markerVisible: !!marker && marker.getBoundingClientRect().height > 0,
            panelLabelValid: !!labelledBy && !!document.getElementById(labelledBy),
            nestedMainCount: document.querySelectorAll('main main').length,
            overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
            shellRight: shellRect?.right || 0,
            actions: controls.length,
            minActionHeight: controls.length
              ? Math.min(...controls.map((control) => control.getBoundingClientRect().height))
              : 44,
          };
        })()`);

        const label = `${variant.state} ${width}x${height}`;
        expect(metrics.state, `${label} state`).toBe(variant.state);
        expect(metrics.markerVisible, `${label} marker`).toBe(true);
        expect(metrics.panelLabelValid, `${label} tabpanel label`).toBe(true);
        expect(metrics.nestedMainCount, `${label} nested main`).toBe(0);
        expect(metrics.overflowX, `${label} overflow`).toBeLessThanOrEqual(1);
        expect(metrics.shellRight, `${label} shell right`).toBeLessThanOrEqual(width + 1);
        expect(metrics.actions, `${label} actions`).toBeGreaterThanOrEqual(variant.actions);
        expect(metrics.minActionHeight, `${label} touch targets`).toBeGreaterThanOrEqual(44);
      }
    }
  }, 90_000);

  it('keeps Lesson V3 listening, transcript, assessment, and completion usable end to end', async () => {
    const viewports = [[1440, 900], [768, 1024], [390, 844], [320, 568], [932, 430]];
    const variants = [
      { state: 'listening', rtl: false },
      { state: 'assessment', rtl: true },
      { state: 'completion', rtl: false },
    ];

    for (const theme of ['dark', 'light']) {
      for (const variant of variants) {
        for (const [width, height] of viewports) {
          const rtlQuery = variant.rtl ? '&rtl=1' : '';
          await page.goto(`${baseUrl}/tests/lesson-course-v3-fixture.html?state=${variant.state}${rtlQuery}`, width, height, 350);
          await page.evaluate(`(() => {
            document.documentElement.dataset.theme = '${theme}';
            if (${width === 390}) document.documentElement.style.fontSize = '200%';
          })()`);
          const metrics = await page.evaluate(`(() => {
            const visible = (el) => {
              if (!el || el.hidden) return false;
              const style = getComputedStyle(el);
              const box = el.getBoundingClientRect();
              return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0;
            };
            const rect = (el) => {
              const box = el?.getBoundingClientRect?.();
              return box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height } : null;
            };
            const shell = document.querySelector('.lesson-v3-shell');
            const topbar = document.querySelector('.lesson-v3-topbar');
            const back = document.querySelector('.lesson-v3-back');
            const breadcrumb = document.querySelector('.lesson-v3-breadcrumb');
            const titleLine = document.querySelector('.lesson-v3-title-line');
            const betaBadge = document.querySelector('[data-course-beta-badge]');
            const mode = document.querySelector('.lesson-v3-mode');
            const steps = document.querySelector('.lesson-v3-steps');
            const stage = document.querySelector('.lesson-v3-stage');
            const active = document.querySelector('[data-fixture-stage]:not([hidden])');
            const content = active?.querySelector('.lesson-content-card, .lesson-check-card, .lesson-complete-card');
            const controls = [...document.querySelectorAll('.lesson-v3-shell button, .lesson-answer-options label')].filter(visible);
            const nav = document.querySelector('.app-bottombar-2026');
            const navRect = rect(nav);
            const navVisible = visible(nav);
            const maxControlBottom = Math.max(0, ...controls.map((control) => control.getBoundingClientRect().bottom + scrollY));
            return {
              state: document.body.dataset.fixtureState,
              direction: document.documentElement.dir || 'ltr',
              overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
              shell: rect(shell),
              topbar: rect(topbar),
              topbarColumns: topbar ? getComputedStyle(topbar).gridTemplateColumns : '',
              back: rect(back),
              breadcrumb: rect(breadcrumb),
              titleLine: rect(titleLine),
              titleLineClientWidth: titleLine?.clientWidth || 0,
              titleLineScrollWidth: titleLine?.scrollWidth || 0,
              betaBadge: rect(betaBadge),
              betaBadgeVisible: visible(betaBadge),
              betaBadgeText: betaBadge?.innerText.trim() || '',
              betaBadgeClientWidth: betaBadge?.clientWidth || 0,
              betaBadgeScrollWidth: betaBadge?.scrollWidth || 0,
              betaBadgeOverflowX: betaBadge ? Math.max(0, betaBadge.scrollWidth - betaBadge.clientWidth) : null,
              mode: rect(mode),
              steps: rect(steps),
              stage: rect(stage),
              content: rect(content),
              stepCount: steps?.querySelectorAll('.lesson-step').length || 0,
              minControlHeight: controls.length ? Math.min(...controls.map((control) => control.getBoundingClientRect().height)) : 0,
              transcriptVisible: visible(active?.querySelector('.lesson-transcript')),
              completionVisible: visible(active?.querySelector('[data-slot=completion]')),
              bottomClearance: document.scrollingElement.scrollHeight - maxControlBottom,
              navHeight: navVisible ? navRect.height : 0,
            };
          })()`);

          const label = `${variant.state} ${variant.rtl ? 'rtl' : 'ltr'} ${theme} ${width}x${height}`;
          if (process.env.RESPONSIVE_LAYOUT_DEBUG === '1' && width === 390 && variant.rtl) {
            console.warn(`[responsive-layout] ${label} ${JSON.stringify({
              topbar: metrics.topbar,
              topbarColumns: metrics.topbarColumns,
              back: metrics.back,
              breadcrumb: metrics.breadcrumb,
              titleLine: metrics.titleLine,
              titleLineClientWidth: metrics.titleLineClientWidth,
              titleLineScrollWidth: metrics.titleLineScrollWidth,
              betaBadge: metrics.betaBadge,
              betaBadgeClientWidth: metrics.betaBadgeClientWidth,
              betaBadgeScrollWidth: metrics.betaBadgeScrollWidth,
              mode: metrics.mode,
            })}`);
          }
          expect(metrics.state, `${label} state`).toBe(variant.state);
          expect(metrics.direction, `${label} direction`).toBe(variant.rtl ? 'rtl' : 'ltr');
          expect(metrics.overflowX, `${label} overflow`).toBeLessThanOrEqual(1);
          expect(metrics.shell.right, `${label} shell right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.topbar.right, `${label} lesson topbar right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.betaBadgeVisible, `${label} direct lesson beta badge`).toBe(true);
          expect(metrics.betaBadgeText, `${label} direct lesson beta label`).toBe('Free beta');
          expect(metrics.titleLine.left, `${label} lesson title line left`).toBeGreaterThanOrEqual(metrics.topbar.left - 1);
          expect(metrics.titleLine.right, `${label} lesson title line right`).toBeLessThanOrEqual(metrics.topbar.right + 1);
          expect(metrics.betaBadge.left, `${label} beta badge left`).toBeGreaterThanOrEqual(metrics.titleLine.left - 1);
          expect(metrics.betaBadge.right, `${label} beta badge right`).toBeLessThanOrEqual(metrics.titleLine.right + 1);
          expect(metrics.betaBadgeOverflowX, `${label} beta badge text overflow`).toBeLessThanOrEqual(1);
          expect(metrics.steps.right, `${label} steps right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.stage.right, `${label} stage right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.content.right, `${label} content right`).toBeLessThanOrEqual(width + 1);
          expect(metrics.stepCount, `${label} step count`).toBe(6);
          expect(metrics.minControlHeight, `${label} touch targets`).toBeGreaterThanOrEqual(44);
          expect(metrics.transcriptVisible, `${label} transcript`).toBe(variant.state === 'listening');
          expect(metrics.completionVisible, `${label} completion`).toBe(variant.state === 'completion');
          if (metrics.navHeight > 0) {
            expect(metrics.bottomClearance, `${label} bottom navigation clearance`).toBeGreaterThanOrEqual(metrics.navHeight - 2);
          }
        }
      }
    }
  }, 150_000);

  it('keeps the premium learner shell usable in forced-colors mode', async () => {
    const cases = [
      { path: '/tests/today-dashboard-fixture.html', selector: '.home-next :is(a, button)' },
      { path: '/tests/lesson-course-v3-fixture.html?state=listening', selector: '.lesson-play-button' },
      { path: '/tests/learn-course-v3-fixture.html?tab=library', selector: '.learn-v3-tab[aria-selected="true"]' },
      { path: '/tests/you-progress-dashboard-fixture.html', selector: '.you-tab[aria-selected="true"]' },
      { path: '/tests/voice2-layout-fixture.html?state=ready', selector: '.talk-mode-btn[aria-selected="true"]' },
    ];

    await page.call('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    });
    try {
      for (const testCase of cases) {
        await page.goto(`${baseUrl}${testCase.path}`, 390, 844, 350);
        const metrics = await page.evaluate(`(() => {
          const control = document.querySelector(${JSON.stringify(testCase.selector)});
          control?.focus();
          const rect = control?.getBoundingClientRect();
          const style = control ? getComputedStyle(control) : null;
          return {
            forced: matchMedia('(forced-colors: active)').matches,
            controlVisible: !!rect && rect.width > 0 && rect.height >= 44,
            focusVisible: document.activeElement === control
              && style
              && style.visibility !== 'hidden'
              && style.display !== 'none',
            overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          };
        })()`);

        expect(metrics.forced, `${testCase.path} forced-colors preference`).toBe(true);
        expect(metrics.controlVisible, `${testCase.path} primary control`).toBe(true);
        expect(metrics.focusVisible, `${testCase.path} keyboard focus`).toBe(true);
        expect(metrics.overflowX, `${testCase.path} overflow`).toBeLessThanOrEqual(1);
      }
    } finally {
      await page.call('Emulation.setEmulatedMedia', { features: [] });
    }
  }, 45_000);

  it('keeps shipped page families AA-readable with consistent controls in both themes', async () => {
    const pageAudits = [
      {
        path: '/?stay=1',
        textSelectors: ['.hero-title', '.subtitle', '.section-title', '.section-description', '.nav-link', '.stat-pill', '.lang-card p', '.lang-card-cta', '.persona-card p', '.blog-lead-copy p', '.ask-ai-card p', '.final-eyebrow', '.cta-2026 h2', '.cta-2026 p', '.cta-finepoint'],
        controlSelectors: ['.btn.secondary', '.btn.btn-ghost', '.support-landing-cta', '.lang-card-cta', '.lang-toggle', '.theme-toggle', '.mobile-menu-btn', '.mobile-nav-link'],
        lineSelectors: ['.btn.secondary', '.btn.btn-ghost', '.support-landing-cta', '.lang-card-cta', '.lang-toggle', '.theme-toggle', '.mobile-menu-btn', '.mobile-nav-link'],
      },
      {
        path: '/privacy.html',
        textSelectors: ['main p', 'main li', '.muted', 'nav a', '.eyebrow'],
        controlSelectors: ['.legal-theme-toggle', 'nav a'],
        lineSelectors: ['.legal-theme-toggle'],
      },
      {
        path: '/terms.html',
        textSelectors: ['main p', 'main li', '.muted', 'nav a', '.eyebrow'],
        controlSelectors: ['.legal-theme-toggle', 'nav a'],
        lineSelectors: ['.legal-theme-toggle'],
      },
      {
        path: '/blog/',
        textSelectors: ['.blog-nav a', '.blog-card p', '.blog-card h2', '.blog-card h3', '.blog-index-lead p', '.blog-pill'],
        controlSelectors: ['.blog-theme-toggle', '.blog-index-lead a', '.blog-card', '.blog-language-grid a'],
        lineSelectors: ['.blog-theme-toggle', '.blog-index-lead a', '.blog-language-grid a'],
      },
      {
        path: '/blog/en/hablaya-is-the-best/',
        textSelectors: ['.blog-nav a', '.blog-article p', '.blog-article li', '.blog-aside-card p', '.blog-pill', '.blog-cta p'],
        controlSelectors: ['.blog-theme-toggle', '.blog-cta a', '.blog-cluster-link'],
        lineSelectors: ['.blog-theme-toggle', '.blog-cta a', '.blog-cluster-link'],
      },
      {
        path: '/learn/en/',
        textSelectors: ['.blog-nav a', '.blog-article p', '.blog-article li', '.language-hub-links a', '.blog-pill'],
        controlSelectors: ['.blog-theme-toggle', '.language-hub-links a', '.blog-cta a'],
        lineSelectors: ['.blog-theme-toggle', '.language-hub-links a', '.blog-cta a'],
      },
      {
        path: '/admin.html',
        textSelectors: ['.eyebrow', '.admin-login-form label', '.brand-lock h1'],
        controlSelectors: ['.primary-btn', '.secondary-btn', '.text-btn', '.icon-btn', '.admin-login-form input'],
        lineSelectors: ['.secondary-btn', '.text-btn', '.icon-btn', '.admin-login-form input'],
      },
      {
        path: '/tests/admin-dashboard-fixture.html',
        textSelectors: ['.section-heading p', '.metric span', '.filter-btn span', '.student-main span', '.detail-panel p', '.health-chip'],
        controlSelectors: ['.primary-btn', '.secondary-btn', '.text-btn', '.icon-btn', '.filter-btn', '.control-grid input', '.control-grid select'],
        lineSelectors: ['.secondary-btn', '.text-btn', '.icon-btn', '.filter-btn', '.control-grid input', '.control-grid select'],
      },
      {
        path: '/tests/today-dashboard-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.api-down-text', '.greeting-eyebrow', '.greeting-title', '.meta-chip', '.next-sub', '.next-disclosure summary', '.next-alt-chip', '.loop-cell span', '.loop-cell strong', '.home-more-summary-copy small', '.home-card p', '.home-card .card-eyebrow', '.home-card .card-flag'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.btn-next-secondary', '.word-listen', '.word-practice', '.phrase-cta', '.icon-btn'],
        gradientControlSelectors: ['.btn-next-primary', '.word-practice', '.phrase-cta'],
        lineSelectors: ['.bb-tab', '.btn-next-secondary', '.word-listen', '.word-practice', '.phrase-cta', '.icon-btn'],
      },
      {
        path: '/tests/onboarding-handoff-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.onboarding-card p', '.chip-label', '.chip-badge', '.dialect-pill span', '.onboarding-nav .btn'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.chip', '.dialect-pill', '.onboarding-nav .btn'],
        lineSelectors: ['.bb-tab', '.chip', '.dialect-pill', '.onboarding-nav .btn'],
      },
      {
        path: '/tests/practice-layout-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.practice-eyebrow', '.practice-card-text small', '.practice-focus-chip', '.practice-flow-step small', '.practice-games-cta'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.practice-focus-chip', '.practice-reco', '.practice-games-cta', '.btn'],
        lineSelectors: ['.bb-tab', '.practice-focus-chip', '.practice-games-cta', '.btn-ghost', '.btn-ghost-light'],
      },
      {
        path: '/tests/games-layout-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.games-next-card', '.games-stage-kicker', '.games-mode-copy small', '.games-summary-mode', '.games-save-status', '.image-quest-option'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.games-next-card', '.games-mode-card', '.image-quest-option', '.btn'],
        lineSelectors: ['.bb-tab', '.games-next-card', '.games-mode-card', '.image-quest-option', '.btn-ghost'],
      },
      {
        path: '/tests/vocab-layout-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.vocab-eyebrow', '.vocab-stat span', '.vocab-lab-empty', '.vocab-lab-level'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.vocab-mode-btn', '.btn', '.btn-ghost-light'],
        lineSelectors: ['.bb-tab', '.vocab-mode-btn', '.btn-ghost', '.btn-ghost-light'],
      },
      {
        path: '/tests/you-progress-dashboard-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.progress-header p', '.progress-grid .card p', '.empty-state-inline p', '.you-tab'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.you-tab', '.btn', '.empty-state-cta'],
        lineSelectors: ['.bb-tab', '.you-tab', '.btn-ghost', '.empty-state-cta'],
      },
      {
        path: '/tests/settings-layout-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.settings-shell h1', '.settings-shell .card h2', '.settings-field > span', '.settings-shell .muted', '.toggle-text small', '.placement-retake-blurb', '.link-google-text p', '.theme-row .btn span', '.account-email-status', '.account-email-separate-consent', '.newsletter-status-pill', '.newsletter-consent-copy', '.newsletter-separate-consent', '.newsletter-privacy-link', '.settings-contact-row strong', '.settings-contact-row small'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.settings-shell .btn', '.btn-google', '.icon-btn', '.settings-contact-row'],
        lineSelectors: ['.bb-tab', '.settings-shell .btn', '.btn-google', '.icon-btn', '.settings-contact-row'],
      },
      {
        path: '/tests/chat-lang-picker-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.conv-item-meta', '.bubble-content p', '.talk-mode-btn span', '.chat-mode-current span', '.chat-persona-meta small'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.talk-mode-btn', '.chat-mode-current', '.chat-settings-btn', '.chat-persona-chip', '.composer-actions-btn', '.bubble-more', '.icon-btn', '.send-btn'],
        lineSelectors: ['.bb-tab', '.talk-mode-btn', '.chat-mode-current', '.chat-settings-btn', '.chat-persona-chip', '.composer-actions-btn', '.bubble-more', '.icon-btn'],
      },
      {
        path: '/tests/voice2-layout-fixture.html',
        textSelectors: ['.app-sidenav a span', '.bb-tab span', '.voice2-status', '.voice2-pill', '.voice2-menu-item', '.dock-cta'],
        controlSelectors: ['.bb-tab', '.bb-fab', '.voice2-pill', '.dock-btn', '.dock-cta', '.icon-btn'],
        lineSelectors: ['.bb-tab', '.voice2-pill', '.dock-btn', '.icon-btn'],
      },
      {
        path: '/tests/placement-modal-fixture.html',
        textSelectors: ['.placement-modal-body p', '.placement-option', '.placement-actions .btn'],
        controlSelectors: ['.placement-option', '.placement-actions .btn'],
        lineSelectors: ['.placement-option', '.placement-actions .btn'],
      },
    ];

    const selectedAudits = process.env.RESPONSIVE_AUDIT_SCOPE === 'learner'
      ? pageAudits.filter((audit) => audit.path.startsWith('/tests/') && !audit.path.includes('admin-dashboard'))
      : pageAudits;
    expect(selectedAudits.length, 'selected page families').toBeGreaterThan(0);
    for (const audit of selectedAudits) {
      for (const theme of ['dark', 'light']) {
        const metrics = await renderedThemeAuditMetric(audit.path, theme, audit);
        expect.soft(metrics.themeDebug.applied, `${audit.path} ${theme} applied theme`).toBe(theme);
        expect.soft(metrics.textFailures, `${audit.path} ${theme} text contrast`).toEqual([]);
        expect.soft(metrics.controlFailures, `${audit.path} ${theme} controls`).toEqual([]);
        expect.soft(metrics.gradientTextFailures, `${audit.path} ${theme} gradient text contrast`).toEqual([]);
        expect.soft(metrics.lineFailures, `${audit.path} ${theme} actionable lines`).toEqual([]);
      }
    }
  }, 120_000);

  it('locks every dismiss path while a protected modal action is pending', async () => {
    await page.goto(`${baseUrl}/tests/modal-pending-fixture.html`, 390, 844, 400);
    await page.waitFor(() => document.documentElement.dataset.fixtureReady === 'true');
    await page.evaluate(`(() => {
      const opener = document.querySelector('[data-open-modal]');
      opener.focus();
      opener.click();
      return true;
    })()`);
    await page.waitFor(() => Boolean(document.querySelector('dialog.modal[open]')));
    await page.evaluate(`(() => {
      const primary = document.querySelector('.modal-actions .btn-danger');
      primary.click();
      primary.click();
      return true;
    })()`);
    await page.waitFor(() => document.querySelector('dialog.modal')?.dataset.actionPending === 'true');

    const pending = await page.evaluate(`(() => {
      const dlg = document.querySelector('dialog.modal');
      const cancel = new Event('cancel', { bubbles: false, cancelable: true });
      const cancelPrevented = !dlg.dispatchEvent(cancel);
      dlg.querySelector('[data-modal-close]').click();
      dlg.querySelector('.modal-actions .btn-ghost').click();
      dlg.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return {
        open: dlg.open,
        busy: dlg.getAttribute('aria-busy'),
        cancelPrevented,
        allActionsDisabled: [...dlg.querySelectorAll('.modal-actions button, [data-modal-close]')]
          .every((button) => button.disabled),
        actionCalls: document.documentElement.dataset.actionCalls,
      };
    })()`);
    expect(pending).toEqual({
      open: true,
      busy: 'true',
      cancelPrevented: true,
      allActionsDisabled: true,
      actionCalls: '1',
    });

    await page.evaluate('window.__settleModalAction()');
    await page.waitFor(() => !document.querySelector('dialog.modal')?.dataset.actionPending);
    const restored = await page.evaluate(`(() => {
      const dlg = document.querySelector('dialog.modal');
      return {
        open: dlg.open,
        busy: dlg.hasAttribute('aria-busy'),
        allActionsEnabled: [...dlg.querySelectorAll('.modal-actions button, [data-modal-close]')]
          .every((button) => !button.disabled),
      };
    })()`);
    expect(restored).toEqual({ open: true, busy: false, allActionsEnabled: true });

    await page.evaluate("document.querySelector('[data-modal-close]').click()");
    await page.waitFor(() => !document.querySelector('dialog.modal'));
    expect(await page.evaluate("document.activeElement === document.querySelector('[data-open-modal]')")).toBe(true);
  });

  it('keeps the full chat fixture shell represented across breakpoints', async () => {
    const chatViewports = [
      [320, 568],
      [360, 640],
      [390, 844],
      [412, 915],
      [430, 932],
      [768, 1024],
      [769, 600],
      [800, 600],
      [820, 1180],
      [932, 430],
      [844, 390],
      [1024, 768],
      [1280, 720],
      [1440, 900],
    ];

    for (const [width, height] of chatViewports) {
      await page.goto(`${baseUrl}/tests/chat-lang-picker-fixture.html`, width, height, 700);
      await page.waitForVisualReady();
      await page.waitFor(() => Boolean(document.querySelector('.chat-shell-2026b')?.dataset.historyMode));
      const metrics = await page.evaluate(`(() => {
        const nav = document.querySelector('.app-bottombar-2026');
        const shell = document.querySelector('.chat-shell-2026b');
        const historyHost = document.querySelector('.chat-history-host');
        const history = document.querySelector('.conv-list');
        const historyDrawerHost = document.querySelector('[data-slot="history-drawer-content"]');
        const historyToggle = document.querySelector('[data-act="toggle-history"]');
        const topbar = document.querySelector('.chat-topbar-2026');
        const modeBar = document.querySelector('.chat-mode-bar');
        const modeCurrent = document.querySelector('.chat-mode-current');
        const sceneStrip = document.querySelector('.chat-scene-strip');
        const stream = document.querySelector('.message-stream');
        const composer = document.querySelector('.composer');
        const composerActions = document.querySelector('.composer-actions-btn');
        const settingsBtn = document.querySelector('.chat-settings-btn');
        const switchVoice = document.querySelector('.chat-switch-voice-fab');
        const picker = document.querySelector('.chat-lang-picker');
        const shellRect = shell?.getBoundingClientRect();
        const historyRect = historyHost?.getBoundingClientRect();
        const sceneRect = sceneStrip?.getBoundingClientRect();
        const streamRect = stream?.getBoundingClientRect();
        const composerRect = composer?.getBoundingClientRect();
        const navRect = nav?.getBoundingClientRect();
        const visible = (el) => {
          if (!el || el.hidden) return false;
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const controls = Array.from(document.querySelectorAll('.chat-topbar-2026 .icon-btn, .chat-topbar-2026 .chat-persona-chip, .chat-topbar-2026 .chat-settings-btn, .chat-mode-current, .bubble-more, .composer-actions-btn, .composer .send-btn, .talk-mode-btn')).filter(visible);
        const controlRects = controls.map((el) => el.getBoundingClientRect());
        const textLabels = Array.from(document.querySelectorAll('.talk-mode-btn span, .chat-mode-current span, .user-chip .user-name')).filter(visible);
        const visualTextOverflow = textLabels.some((el) => {
          const rect = el.getBoundingClientRect();
          const parent = el.parentElement?.getBoundingClientRect();
          return !!parent && (
            rect.left < parent.left - 1
            || rect.right > parent.right + 1
            || rect.top < parent.top - 1
              || rect.bottom > parent.bottom + 1
            );
        });
        const intersects = (a, b) => !!(
          a && b
          && a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
          && a.right > b.left + 1
          && a.left < b.right - 1
          && a.bottom > b.top + 1
          && a.top < b.bottom - 1
        );
        return {
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          shellVisible: !!(shellRect && shellRect.width > 0 && shellRect.height > 0),
          shellRight: shellRect?.right || 0,
          shellBottom: shellRect?.bottom || 0,
          topbarVisible: !!topbar && topbar.getBoundingClientRect().height >= 44,
          modeBarVisible: !!modeBar && modeBar.getBoundingClientRect().height >= 44,
          modeCurrentVisible: visible(modeCurrent),
          sceneVisible: !!(sceneRect && sceneRect.width > 0 && sceneRect.height > 0),
          chatSeparated: !intersects(topbar.getBoundingClientRect(), modeBar.getBoundingClientRect())
            && !intersects(modeBar.getBoundingClientRect(), streamRect)
            && !intersects(streamRect, composerRect),
          historyWidth: historyRect?.width || 0,
          historyMode: shell?.dataset.historyMode || '',
          historyContext: history?.dataset.historyContext || '',
          historyInDrawer: Boolean(historyDrawerHost?.contains(history)),
          historyInSidebar: Boolean(historyHost?.contains(history)),
          historyToggleVisible: visible(historyToggle),
          historyToggleExpanded: historyToggle?.getAttribute('aria-expanded'),
          streamHeight: streamRect?.height || 0,
          streamTop: streamRect?.top || 0,
          composerVisible: !!(composerRect && composerRect.width > 0 && composerRect.height > 0),
          composerBottom: composerRect?.bottom || 0,
          composerActionsVisible: visible(composerActions),
          settingsVisible: visible(settingsBtn),
          switchVoiceVisible: !!switchVoice && switchVoice.getBoundingClientRect().width > 0,
          pickerRight: picker?.getBoundingClientRect().right || 0,
          minControlSize: controlRects.reduce((min, rect) => Math.min(min, rect.width, rect.height), controls.length ? 999 : 44),
          visualTextOverflow,
          navTop: navRect && getComputedStyle(nav).display !== 'none' ? navRect.top : innerHeight,
        };
      })()`);

      const compact = width <= 1023 || height <= 640;
      const minimumStreamHeight = height <= 500 ? 70 : (height <= 640 ? 96 : (width <= 430 ? 112 : 128));

      expect(metrics.overflowX, `chat fixture ${width}x${height} overflow`).toBeLessThanOrEqual(1);
      expect(metrics.shellVisible, `chat fixture ${width}x${height} shell`).toBe(true);
      expect(metrics.shellRight, `chat fixture ${width}x${height} shell right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.topbarVisible, `chat fixture ${width}x${height} topbar`).toBe(true);
      expect(metrics.modeBarVisible, `chat fixture ${width}x${height} mode bar`).toBe(true);
      expect(metrics.modeCurrentVisible, `chat fixture ${width}x${height} current mode control`).toBe(true);
      expect(metrics.sceneVisible, `chat fixture ${width}x${height} context strip removed`).toBe(false);
      expect(metrics.chatSeparated, `chat fixture ${width}x${height} shell overlap`).toBe(true);
      expect(metrics.streamHeight, `chat fixture ${width}x${height} stream`).toBeGreaterThan(minimumStreamHeight);
      expect(metrics.composerVisible, `chat fixture ${width}x${height} composer`).toBe(true);
      expect(metrics.composerBottom, `chat fixture ${width}x${height} composer bottom`).toBeLessThanOrEqual(metrics.navTop + 1);
      expect(metrics.shellBottom, `chat fixture ${width}x${height} shell bottom`).toBeLessThanOrEqual(metrics.navTop + 1);
      expect(metrics.composerActionsVisible, `chat fixture ${width}x${height} composer actions`).toBe(true);
      expect(metrics.settingsVisible, `chat fixture ${width}x${height} settings`).toBe(true);
      expect(metrics.switchVoiceVisible, `chat fixture ${width}x${height} switch voice fab removed`).toBe(false);
      expect(metrics.pickerRight, `chat fixture ${width}x${height} picker right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.minControlSize, `chat fixture ${width}x${height} touch targets`).toBeGreaterThanOrEqual(44);
      expect(metrics.visualTextOverflow, `chat fixture ${width}x${height} text overflow`).toBe(false);
      expect(metrics.historyMode, `chat fixture ${width}x${height} history mode`).toBe(compact ? 'compact' : 'inline');
      expect(metrics.historyContext, `chat fixture ${width}x${height} history context`).toBe(compact ? 'drawer' : 'sidebar');
      expect(metrics.historyToggleVisible, `chat fixture ${width}x${height} history trigger`).toBe(compact);
      expect(metrics.historyToggleExpanded, `chat fixture ${width}x${height} history trigger state`).toBe('false');
      if (compact) {
        expect(metrics.historyWidth, `chat fixture ${width}x${height} inline history hidden`).toBe(0);
        expect(metrics.historyInDrawer, `chat fixture ${width}x${height} drawer history host`).toBe(true);
        expect(metrics.historyInSidebar, `chat fixture ${width}x${height} sidebar history host`).toBe(false);
      } else {
        expect(metrics.historyWidth, `chat fixture ${width}x${height} history`).toBeGreaterThan(180);
        expect(metrics.historyInDrawer, `chat fixture ${width}x${height} drawer history host`).toBe(false);
        expect(metrics.historyInSidebar, `chat fixture ${width}x${height} sidebar history host`).toBe(true);
      }
    }
  }, 120_000);

  it('keeps the full chat history drawer keyboard and backdrop dismissible', async () => {
    await page.goto(`${baseUrl}/tests/chat-lang-picker-fixture.html`, 800, 600, 700);
    await page.waitForVisualReady();
    await page.waitFor(() => (
      document.querySelector('.chat-shell-2026b')?.dataset.historyMode === 'compact'
      && Boolean(customElements.get('wa-drawer'))
    ));

    const openDrawer = async () => {
      await page.evaluate(`(() => {
        const trigger = document.querySelector('[data-act="toggle-history"]');
        trigger.focus();
        trigger.click();
      })()`);
      await page.waitFor(() => {
        const drawer = document.querySelector('#chat-history-drawer');
        return drawer?.open === true
          && drawer.dataset.overlayState === 'open'
          && drawer.shadowRoot?.querySelector('dialog')?.open === true;
      });
      await page.waitFor(() => document.activeElement === document.querySelector('.conv-search-input'));
      const metrics = await page.evaluate(`(() => {
        const drawer = document.querySelector('#chat-history-drawer');
        const trigger = document.querySelector('[data-act="toggle-history"]');
        return {
          expanded: trigger.getAttribute('aria-expanded'),
          focusInHistory: document.activeElement === document.querySelector('.conv-search-input'),
          historyInDrawer: document.querySelector('[data-slot="history-drawer-content"]')?.contains(document.querySelector('.conv-list')),
          dialogOpen: drawer.shadowRoot?.querySelector('dialog')?.open === true,
        };
      })()`);
      expect(metrics).toEqual({
        expanded: 'true',
        focusInHistory: true,
        historyInDrawer: true,
        dialogOpen: true,
      });
    };

    const expectDrawerClosedWithFocus = async (path) => {
      await page.waitFor(() => {
        const drawer = document.querySelector('#chat-history-drawer');
        return drawer?.open === false
          && drawer.dataset.overlayState === 'closed'
          && document.activeElement === document.querySelector('[data-act="toggle-history"]');
      });
      const closed = await page.evaluate(`(() => {
        const trigger = document.querySelector('[data-act="toggle-history"]');
        return {
          expanded: trigger.getAttribute('aria-expanded'),
          focusRestored: document.activeElement === trigger,
        };
      })()`);
      expect(closed.expanded, `${path} history trigger state`).toBe('false');
      expect(closed.focusRestored, `${path} history focus restore`).toBe(true);
    };

    await openDrawer();
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await expectDrawerClosedWithFocus('Escape');

    await openDrawer();
    await page.evaluate(`(() => {
      const dialog = document.querySelector('#chat-history-drawer')?.shadowRoot?.querySelector('dialog');
      dialog?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    })()`);
    await expectDrawerClosedWithFocus('Backdrop');
  }, 45_000);

  it('keeps the production-split prompt dialog closable through every interaction path', async () => {
    const viewports = [[1440, 900], [390, 844], [360, 700], [844, 390]];
    const closePaths = ['close-prompts', 'backdrop', 'escape', 'use-prompt-text', 'use-prompt-voice'];

    for (const [width, height] of viewports) {
      await page.goto(`${baseUrl}/tests/chat-prompts-modal-fixture.html`, width, height, 120);
      await page.evaluate(`(async () => {
        const manifest = await fetch('/asset-manifest.json', { cache: 'no-store' }).then((res) => res.json());
        const assets = [
          manifest.fontsCss,
          manifest.iconsCss,
          manifest.tailwindCss,
          manifest.sharedCss,
          manifest.appCss,
          manifest.routeCss?.talk,
          manifest.modeCss?.talk?.text,
        ].filter(Boolean);
        await Promise.all(assets.map((href) => new Promise((resolveStyle, rejectStyle) => {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = href;
          link.dataset.productionSplit = 'true';
          link.onload = resolveStyle;
          link.onerror = rejectStyle;
          document.head.append(link);
        })));
        document.querySelectorAll('link[data-fixture-style]').forEach((link) => link.remove());
        return true;
      })()`);
      await page.waitFor(() => document.querySelector('.chat-prompts-list')?.dataset.hydrated === 'true');

      const initial = await page.evaluate(`(() => {
        const sheet = document.querySelector('[data-slot="prompts-sheet"]');
        const backdrop = document.querySelector('.chat-prompts-backdrop');
        return {
          hidden: sheet.hidden,
          ariaHidden: sheet.getAttribute('aria-hidden'),
          dataOpen: sheet.dataset.open,
          backdropHidden: backdrop.hidden,
          title: document.querySelector('#chat-prompts-title')?.textContent,
          hydratedCard: sheet.querySelector('.chat-prompt-card strong')?.textContent,
        };
      })()`);
      expect(initial).toMatchObject({
        hidden: true,
        ariaHidden: 'true',
        dataOpen: 'false',
        backdropHidden: true,
        title: 'Prompts',
        hydratedCard: 'Order a coffee - hydrated',
      });

      for (const closePath of closePaths) {
        await page.evaluate(`document.querySelector('[data-act="open-prompts"]').click()`);
        const open = await page.evaluate(`(() => {
          const sheet = document.querySelector('[data-slot="prompts-sheet"]');
          const backdrop = document.querySelector('.chat-prompts-backdrop');
          const close = sheet.querySelector('[data-act="close-prompts"]');
          const rect = sheet.getBoundingClientRect();
          const closeRect = close.getBoundingClientRect();
          return {
            hidden: sheet.hidden,
            ariaHidden: sheet.getAttribute('aria-hidden'),
            dataOpen: sheet.dataset.open,
            backdropHidden: backdrop.hidden,
            htmlLocked: document.documentElement.classList.contains('chat-prompts-open'),
            bodyLocked: document.body.classList.contains('chat-prompts-open'),
            closeFocused: document.activeElement === close,
            closeWidth: closeRect.width,
            closeHeight: closeRect.height,
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            overflowX: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
          };
        })()`);
        expect(open.hidden, `${width}x${height} ${closePath} opens`).toBe(false);
        expect(open.ariaHidden).toBe('false');
        expect(open.dataOpen).toBe('true');
        expect(open.backdropHidden).toBe(false);
        expect(open.htmlLocked).toBe(true);
        expect(open.bodyLocked).toBe(true);
        expect(open.closeFocused).toBe(true);
        expect(open.closeWidth).toBeGreaterThanOrEqual(44);
        expect(open.closeHeight).toBeGreaterThanOrEqual(44);
        expect(open.left).toBeGreaterThanOrEqual(-1);
        expect(open.right).toBeLessThanOrEqual(width + 1);
        expect(open.top).toBeGreaterThanOrEqual(-1);
        expect(open.bottom).toBeLessThanOrEqual(height + 1);
        expect(open.overflowX).toBeLessThanOrEqual(1);

        if (closePath === 'backdrop') {
          await page.evaluate(`document.querySelector('.chat-prompts-backdrop').click()`);
        } else if (closePath === 'escape') {
          await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
          await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
        } else {
          await page.evaluate(`document.querySelector('[data-act="${closePath}"]').click()`);
        }

        const closed = await page.evaluate(`(() => {
          const sheet = document.querySelector('[data-slot="prompts-sheet"]');
          return {
            hidden: sheet.hidden,
            ariaHidden: sheet.getAttribute('aria-hidden'),
            dataOpen: sheet.dataset.open,
            htmlLocked: document.documentElement.classList.contains('chat-prompts-open'),
            bodyLocked: document.body.classList.contains('chat-prompts-open'),
            focusRestored: document.activeElement === document.querySelector('[data-act="open-prompts"]'),
          };
        })()`);
        expect(closed).toEqual({
          hidden: true,
          ariaHidden: 'true',
          dataOpen: 'false',
          htmlLocked: false,
          bodyLocked: false,
          focusRestored: true,
        });
      }

      expect(await page.evaluate('window.__promptDismissals'), `${width}x${height} one dismissal per close`).toBe(closePaths.length);
    }
  }, 120_000);

  it('keeps the production-split Voice cinema stage structurally complete', async () => {
    const viewports = [[1335, 910], [390, 844], [844, 390]];

    for (const [width, height] of viewports) {
      await page.goto(`${baseUrl}/tests/voice2-layout-fixture.html`, width, height, 120);
      await page.evaluate(`(async () => {
        const manifest = await fetch('/asset-manifest.json', { cache: 'no-store' }).then((res) => res.json());
        const assets = [
          manifest.fontsCss,
          manifest.iconsCss,
          manifest.tailwindCss,
          manifest.sharedCss,
          manifest.appCss,
          manifest.routeCss?.talk,
          manifest.modeCss?.talk?.voice,
        ].filter(Boolean);
        await Promise.all(assets.map((href) => new Promise((resolveStyle, rejectStyle) => {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = href;
          link.dataset.productionSplit = 'true';
          link.onload = resolveStyle;
          link.onerror = rejectStyle;
          document.head.append(link);
        })));
        document.querySelectorAll('link[rel="stylesheet"]:not([data-production-split])').forEach((link) => link.remove());
        const carousel = document.querySelector('.voice2-shell-2026 .persona-carousel');
        carousel.dataset.collapsed = 'false';
        carousel.innerHTML = '<div class="persona-carousel-track"><button type="button" class="persona-card"><span class="persona-card-portrait"><span class="persona-card-fallback">S</span></span><span class="persona-card-meta"><strong class="persona-card-name">Sophia</strong></span></button></div>';
        await new Promise((resolveFrame) => requestAnimationFrame(() => requestAnimationFrame(resolveFrame)));
        return true;
      })()`);

      const metrics = await page.evaluate(`(() => {
        const stage = document.querySelector('.voice2-shell-2026 .cinema-stage');
        const portrait = document.querySelector('.voice2-shell-2026 .cinema-portrait-wrap');
        const waveform = document.querySelector('.voice2-shell-2026 .cinema-waveform');
        const dock = document.querySelector('.voice2-shell-2026 .voice2-dock-2026');
        const hiddenEnd = document.querySelector('.voice2-shell-2026 .dock-end[hidden]');
        const bottomNav = document.querySelector('.app-bottombar-2026');
        const shell = document.querySelector('.voice2-shell-2026');
        const personaTrack = document.querySelector('.voice2-shell-2026 .persona-carousel-track');
        const personaCard = document.querySelector('.voice2-shell-2026 .persona-card');
        const personaPortrait = document.querySelector('.voice2-shell-2026 .persona-card-portrait');
        const stageRect = stage.getBoundingClientRect();
        const portraitRect = portrait.getBoundingClientRect();
        const dockRect = dock.getBoundingClientRect();
        const bottomNavRect = bottomNav.getBoundingClientRect();
        const shellRect = shell.getBoundingClientRect();
        const intersects = (a, b) => (
          a.right > b.left + 1
          && a.left < b.right - 1
          && a.bottom > b.top + 1
          && a.top < b.bottom - 1
        );
        return {
          routeStyleLoaded: Array.from(document.querySelectorAll('link[data-production-split]'))
            .some((link) => {
              const pathname = new URL(link.href).pathname;
              return pathname.includes('/assets/talk-') && pathname.endsWith('.css');
            }),
          modeStyleLoaded: Array.from(document.querySelectorAll('link[data-production-split]'))
            .some((link) => new URL(link.href).pathname.includes('/assets/talk-voice-')),
          stageDisplay: getComputedStyle(stage).display,
          stageIsolation: getComputedStyle(stage).isolation,
          portraitPosition: getComputedStyle(portrait).position,
          portraitAspectRatio: getComputedStyle(portrait).aspectRatio,
          waveformPosition: getComputedStyle(waveform).position,
          hiddenEndDisplay: getComputedStyle(hiddenEnd).display,
          personaTrackDisplay: getComputedStyle(personaTrack).display,
          personaTrackOverflowX: getComputedStyle(personaTrack).overflowX,
          personaTrackSnap: getComputedStyle(personaTrack).scrollSnapType,
          personaCardDisplay: getComputedStyle(personaCard).display,
          personaCardFlex: getComputedStyle(personaCard).flex,
          personaCardSnap: getComputedStyle(personaCard).scrollSnapAlign,
          personaPortraitPosition: getComputedStyle(personaPortrait).position,
          personaPortraitOverflow: getComputedStyle(personaPortrait).overflow,
          portraitCenteredInStage: (
            (portraitRect.top + portraitRect.bottom) / 2 >= stageRect.top - 1
            && (portraitRect.top + portraitRect.bottom) / 2 <= stageRect.bottom + 1
          ),
          stageDockOverlap: intersects(stageRect, dockRect),
          portraitDockOverlap: intersects(portraitRect, dockRect),
          dockBottomNavOverlap: intersects(dockRect, bottomNavRect),
          dockBottom: dockRect.bottom,
          bottomNavTop: bottomNavRect.top,
          shellRight: shellRect.right,
          shellBottom: shellRect.bottom,
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
        };
      })()`);

      expect(metrics.routeStyleLoaded, `${width}x${height} Talk route stylesheet`).toBe(true);
      expect(metrics.modeStyleLoaded, `${width}x${height} Voice mode stylesheet`).toBe(true);
      expect(metrics.stageDisplay, `${width}x${height} cinema stage display`).toBe('grid');
      expect(metrics.stageIsolation, `${width}x${height} cinema stage isolation`).toBe('isolate');
      expect(metrics.portraitPosition, `${width}x${height} portrait positioning`).toBe('relative');
      expect(metrics.portraitAspectRatio, `${width}x${height} portrait ratio`).toBe('4 / 5');
      expect(metrics.waveformPosition, `${width}x${height} waveform positioning`).toBe('absolute');
      expect(metrics.hiddenEndDisplay, `${width}x${height} hidden end-call control`).toBe('none');
      expect(metrics.personaTrackDisplay, `${width}x${height} persona carousel display`).toBe('flex');
      expect(metrics.personaTrackOverflowX, `${width}x${height} persona carousel overflow`).toBe('auto');
      expect(metrics.personaTrackSnap, `${width}x${height} persona carousel snapping`).toContain('x');
      expect(metrics.personaCardDisplay, `${width}x${height} persona card display`).toBe('grid');
      expect(metrics.personaCardFlex, `${width}x${height} persona card flex sizing`).toContain('0 0 auto');
      expect(metrics.personaCardSnap, `${width}x${height} persona card snapping`).toBe('center');
      expect(metrics.personaPortraitPosition, `${width}x${height} persona portrait positioning`).toBe('relative');
      expect(metrics.personaPortraitOverflow, `${width}x${height} persona portrait clipping`).toBe('hidden');
      expect(metrics.portraitCenteredInStage, `${width}x${height} portrait centered in stage`).toBe(true);
      expect(metrics.stageDockOverlap, `${width}x${height} stage/dock overlap`).toBe(false);
      expect(metrics.portraitDockOverlap, `${width}x${height} portrait/dock overlap`).toBe(false);
      expect(metrics.dockBottomNavOverlap, `${width}x${height} dock/bottom-nav overlap`).toBe(false);
      if (width <= 768) {
        expect(metrics.dockBottom, `${width}x${height} dock bottom`).toBeLessThanOrEqual(metrics.bottomNavTop + 1);
      }
      expect(metrics.shellRight, `${width}x${height} shell right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.shellBottom, `${width}x${height} shell bottom`).toBeLessThanOrEqual(height + 1);
      expect(metrics.overflowX, `${width}x${height} horizontal overflow`).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it('keeps the V3 focused Voice dock and in-call actions clear of the fixed bottom bar', async () => {
    const viewports = [[320, 568], [375, 667], [390, 844]];
    for (const [width, height] of viewports) {
      await page.goto(`${baseUrl}/tests/voice2-layout-fixture.html?experience=next&state=listening&live=1`, width, height, 700);
      await waitForRendererFixture('/tests/voice2-layout-fixture.html');
      // Fixed bars always cover mid-scroll content; the reachability contract
      // is that everything is clear when the page is scrolled to its end.
      await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
      const metrics = await page.evaluate(`(() => {
        const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), visible: r.width > 0 && r.height > 0 }; };
        const bar = rect('.app-bottombar');
        const dock = rect('.voice2-dock');
        const actions = rect('.voice2-learner-actions');
        const hold = rect('[data-act="voice-hold"]');
        const intersects = (a, b) => !!a && !!b && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        return {
          focused: !!document.querySelector('.voice2-focused'),
          experience: document.documentElement.dataset.experience,
          barVisible: !!bar && bar.visible,
          dock, actions, hold,
          dockOverlapsBar: intersects(dock, bar),
          actionsOverlapsBar: intersects(actions, bar),
          holdOverlapsBar: intersects(hold, bar),
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        };
      })()`);
      expect(metrics.focused, `${width}x${height} focused shell`).toBe(true);
      expect(metrics.experience, `${width}x${height} experience attr`).toBe('next');
      expect(metrics.barVisible, `${width}x${height} bottom bar visible`).toBe(true);
      expect(metrics.dock.visible, `${width}x${height} dock visible at scroll end`).toBe(true);
      expect(metrics.actions.visible, `${width}x${height} in-call actions visible at scroll end`).toBe(true);
      expect(metrics.dockOverlapsBar, `${width}x${height} dock/bottom-bar overlap`).toBe(false);
      expect(metrics.actionsOverlapsBar, `${width}x${height} in-call actions/bottom-bar overlap`).toBe(false);
      expect(metrics.holdOverlapsBar, `${width}x${height} hold-to-talk/bottom-bar overlap`).toBe(false);
      expect(metrics.overflowX, `${width}x${height} horizontal overflow`).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it('keeps production-split reduced motion active on public, learner, Voice, and admin surfaces', async () => {
    const cases = [
      { path: '/?stay=1', surface: 'public', target: '.promo-icon' },
      { path: '/tests/today-dashboard-fixture.html', surface: 'today', target: '.home-greeting' },
      { path: '/tests/practice-layout-fixture.html', surface: 'practice', target: '.practice-reco' },
      { path: '/tests/voice2-layout-fixture.html?state=listening&live=1', surface: 'talk', target: '.cinema-aura' },
      { path: '/tests/admin-dashboard-fixture.html', surface: 'admin', target: '.admin-skeleton', createTarget: true },
    ];

    await page.call('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    try {
      for (const testCase of cases) {
        await page.goto(`${baseUrl}${testCase.path}`, 390, 844, 180);
        await waitForRendererFixture(testCase.path);
        const metrics = await page.evaluate(`(async () => {
          const manifest = await fetch('/asset-manifest.json', { cache: 'no-store' }).then((res) => res.json());
          const surface = ${JSON.stringify(testCase.surface)};
          const assets = [
            manifest.fontsCss,
            manifest.iconsCss,
            manifest.tailwindCss,
            manifest.sharedCss,
            surface === 'public' ? manifest.publicCss : null,
            surface === 'admin' ? manifest.adminCss : null,
            !['public', 'admin'].includes(surface) ? manifest.appCss : null,
            manifest.routeCss?.[surface],
          ].filter(Boolean);
          await Promise.all(assets.map((href) => new Promise((resolveStyle, rejectStyle) => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = href;
            link.dataset.productionSplit = 'true';
            link.onload = resolveStyle;
            link.onerror = rejectStyle;
            document.head.append(link);
          })));
          document.querySelectorAll('link[rel="stylesheet"]:not([data-production-split])').forEach((link) => link.remove());
          if (${Boolean(testCase.createTarget)}) {
            const probe = document.createElement('div');
            probe.className = 'admin-skeleton';
            document.body.appendChild(probe);
          }
          await new Promise((resolveFrame) => requestAnimationFrame(() => requestAnimationFrame(resolveFrame)));
          const target = document.querySelector(${JSON.stringify(testCase.target)});
          const style = getComputedStyle(target);
          const milliseconds = (value) => value.split(',').map((part) => {
            const item = part.trim();
            return item.endsWith('ms') ? Number.parseFloat(item) : Number.parseFloat(item) * 1000;
          });
          return {
            reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
            animationName: style.animationName,
            animationDurations: milliseconds(style.animationDuration),
            animationIterations: style.animationIterationCount.split(',').map(Number),
            transitionDurations: milliseconds(style.transitionDuration),
          };
        })()`);

        expect(metrics.reduced, `${testCase.surface} reduced motion preference`).toBe(true);
        expect(Math.max(...metrics.animationDurations), `${testCase.surface} animation duration`).toBeLessThanOrEqual(0.01);
        expect(Math.max(...metrics.animationIterations), `${testCase.surface} animation iterations`).toBeLessThanOrEqual(1);
        expect(Math.max(...metrics.transitionDurations), `${testCase.surface} transition duration`).toBeLessThanOrEqual(0.01);
      }
    } finally {
      await page.call('Emulation.setEmulatedMedia', { features: [] });
    }
  }, 60_000);

  it('keeps the ultra-minimal chat settings menu polished across themes and breakpoints', async () => {
    const cases = [
      { width: 1440, height: 900, theme: 'dark', compact: true },
      { width: 768, height: 1024, theme: 'dark', compact: true },
      { width: 844, height: 390, theme: 'dark', compact: true },
      { width: 1280, height: 800, theme: 'light', compact: true },
      { width: 390, height: 844, theme: 'dark', compact: false },
      { width: 390, height: 844, theme: 'light', compact: false },
    ];

    for (const { width, height, theme, compact } of cases) {
      await page.goto(`${baseUrl}/tests/chat-lang-picker-fixture.html`, width, height, 700);
      await page.evaluate(`document.documentElement.dataset.theme = '${theme}'`);
      await page.waitFor(() => {
        const host = document.querySelector('#chat-settings-dialog');
        return Boolean(customElements.get('wa-dialog')) && host?.dataset.overlayState === 'closed';
      });
      await page.evaluate(`document.querySelector('.chat-settings-btn')?.click()`);
      await page.waitFor(() => {
        const host = document.querySelector('#chat-settings-dialog');
        return host?.open === true && host.shadowRoot?.querySelector('[part="dialog"]')?.open === true;
      });
      await delay(300);
      const metrics = await page.evaluate(`(() => {
        const rectFor = (selector) => {
          const el = document.querySelector(selector);
          const rect = el?.getBoundingClientRect();
          return rect ? {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          } : null;
        };
        const visible = (el) => {
          if (!el || el.hidden) return false;
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const sheet = document.querySelector('.chat-settings-sheet');
        const dialog = sheet?.shadowRoot?.querySelector('[part="dialog"]');
        const button = document.querySelector('.chat-settings-btn');
        const controls = Array.from(document.querySelectorAll('.chat-settings-sheet .icon-btn, .chat-settings-sheet .chat-settings-persona, .chat-settings-sheet .lang-picker-trigger, .chat-settings-sheet .chat-level-chip')).filter(visible);
        const controlRects = controls.map((el) => el.getBoundingClientRect());
        return {
          button: rectFor('.chat-settings-btn'),
          sheet: dialog ? (() => {
            const rect = dialog.getBoundingClientRect();
            return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
          })() : null,
          hidden: sheet?.hidden ?? true,
          role: dialog?.localName === 'dialog' ? 'dialog' : '',
          expanded: button?.getAttribute('aria-expanded') || '',
          position: dialog ? getComputedStyle(dialog).position : '',
          background: dialog ? getComputedStyle(dialog).backgroundColor : '',
          minControlSize: controlRects.reduce((min, rect) => Math.min(min, rect.width, rect.height), controls.length ? 999 : 44),
          overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
        };
      })()`);

      expect(metrics.hidden, `settings ${width}x${height} ${theme} visible`).toBe(false);
      expect(metrics.expanded, `settings ${width}x${height} ${theme} expanded`).toBe('true');
      expect(metrics.role, `settings ${width}x${height} ${theme} role`).toBe('dialog');
      expect(metrics.position, `settings ${width}x${height} ${theme} fixed`).toBe('fixed');
      expect(metrics.button.width, `settings ${width}x${height} ${theme} button width`).toBeLessThanOrEqual(46);
      expect(metrics.button.height, `settings ${width}x${height} ${theme} button height`).toBeGreaterThanOrEqual(44);
      expect(metrics.sheet.left, `settings ${width}x${height} ${theme} left`).toBeGreaterThanOrEqual(0);
      expect(metrics.sheet.right, `settings ${width}x${height} ${theme} right`).toBeLessThanOrEqual(width + 1);
      expect(metrics.sheet.bottom, `settings ${width}x${height} ${theme} bottom`).toBeLessThanOrEqual(height + 1);
      expect(metrics.sheet.top, `settings ${width}x${height} ${theme} top`).toBeGreaterThanOrEqual(0);
      expect(metrics.minControlSize, `settings ${width}x${height} ${theme} touch targets`).toBeGreaterThanOrEqual(44);
      expect(metrics.overflowX, `settings ${width}x${height} ${theme} overflow`).toBeLessThanOrEqual(1);
      if (compact) {
        expect(metrics.sheet.width, `settings ${width}x${height} ${theme} compact width`).toBeLessThanOrEqual(440);
      } else {
        expect(metrics.sheet.width, `settings ${width}x${height} ${theme} phone width`).toBeGreaterThanOrEqual(width - 32);
        expect(metrics.sheet.bottom, `settings ${width}x${height} ${theme} phone bottom sheet`).toBeGreaterThanOrEqual(height - 20);
      }
    }
  }, 45_000);

  it('keeps the chat language picker panel within the app shell when opened', async () => {
    await page.goto(`${baseUrl}/tests/chat-lang-picker-fixture.html`, 390, 844, 700);
    await page.waitFor(() => {
      const host = document.querySelector('#chat-settings-dialog');
      return Boolean(customElements.get('wa-dialog')) && host?.dataset.overlayState === 'closed';
    });
    await page.evaluate(`document.querySelector('.chat-settings-btn')?.click()`);
    await page.waitFor(() => {
      const host = document.querySelector('#chat-settings-dialog');
      return host?.open === true && host.shadowRoot?.querySelector('[part="dialog"]')?.open === true;
    });
    await delay(300);
    await page.evaluate(`document.querySelector('.lang-picker-trigger')?.click()`);
    await delay(250);
    const metrics = await page.evaluate(`(() => {
      const trigger = document.querySelector('.lang-picker-trigger');
      const panel = document.querySelector('.lang-picker-panel');
      const rect = panel?.getBoundingClientRect();
      return {
        expanded: trigger?.getAttribute('aria-expanded'),
        hidden: panel?.hasAttribute('hidden'),
        left: rect?.left || 0,
        right: rect?.right || 0,
        bottom: rect?.bottom || 0,
        overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
      };
    })()`);
    expect(metrics.expanded).toBe('true');
    expect(metrics.hidden).toBe(false);
    expect(metrics.left).toBeGreaterThanOrEqual(0);
    expect(metrics.right).toBeLessThanOrEqual(390);
    expect(metrics.bottom).toBeLessThanOrEqual(844);
    expect(metrics.overflowX).toBeLessThanOrEqual(1);
  }, 30_000);
  it.each(['es', 'ko'])('keeps learner dashboard native overlay controls usable in %s while optional component loading is unavailable', async (locale) => {
    await page.goto(`${baseUrl}/tests/native-overlay-fixture.html?locale=${locale}`, 390, 844, 150);
    await page.waitFor(() => window.__nativeOverlayReady === true);
    const opened = await page.evaluate(`(() => {
      document.querySelector('#settings-trigger').click();
      const panel = document.querySelector('.ui-native-dialog');
      return { open: panel.open, focused: document.activeElement?.id, vendor: !!customElements.get('wa-dialog') };
    })()`);
    expect(opened).toEqual({ open: true, focused: 'setting-control', vendor: false });
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.waitFor(() => document.querySelector('.ui-native-dialog').open === false);
    expect(await page.evaluate('document.activeElement.id')).toBe('settings-trigger');
    const menu = await page.evaluate(`(() => {
      document.querySelector('#menu-trigger').click();
      const panel = document.querySelector('.ui-native-menu');
      const rect = panel.getBoundingClientRect();
      return { open: !panel.hidden, left: rect.left, right: rect.right, focus: document.activeElement.id };
    })()`);
    expect(menu.open).toBe(true);
    expect(menu.left).toBeGreaterThanOrEqual(0);
    expect(menu.right).toBeLessThanOrEqual(390);
    expect(menu.focus).toBe('menu-option');
    expect(await page.evaluate(`(() => { const item = document.querySelector('#menu-toggle'); item.click(); return { checked: item.checked, open: !document.querySelector('.ui-native-menu').hidden }; })()`)).toEqual({ checked: true, open: true });
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    expect(await page.evaluate('document.activeElement.id')).toBe('menu-trigger');
    const upgrade = await page.evaluate(`(async () => { document.querySelector('#settings-trigger').click(); try { await window.__upgradeNativeOverlay(); return 'ready'; } catch (error) { return error.message; } })()`);
    expect(upgrade).toBe('ready');
    await page.waitFor(() => !!customElements.get('wa-dialog') && !document.querySelector('.ui-native-dialog'));
    await page.waitFor(() => document.querySelector('#settings').open === true);
    expect(await page.evaluate(`document.querySelector('#setting-control') !== null`)).toBe(true);
    expect(await page.evaluate(`window.__nativeCloseCount`)).toBe(1);
    if (locale === 'ko') {
      await page.waitFor(() => document.querySelector('#settings').shadowRoot?.querySelector('[part~="close-button"] wa-icon')?.getAttribute('label') === '닫기');
    }
  }, 30_000);

});
