import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { createServer } from 'node:net';

export const chromePath = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean).find(existsSync);
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
async function port() { const server = createServer(); await new Promise((done) => server.listen(0, '127.0.0.1', done)); const value = server.address().port; await new Promise((done) => server.close(done)); return value; }
async function ready(url) {
  for (let i = 0; i < 100; i++) { try { const response = await fetch(url); if (response.ok) return response; } catch {} await delay(100); }
  throw Error(`Browser fixture unavailable: ${url}`);
}

export async function startChatBrowser() {
  const root = resolve(process.cwd()); const appPort = await port(); const cdpPort = await port();
  const profile = mkdtempSync(join(root, '.chat-browser-'));
  const server = spawn(process.execPath, ['scripts/dev-server.mjs'], { cwd: root, windowsHide: true, stdio: 'ignore', env: { ...process.env, PORT: String(appPort), HOST: '127.0.0.1', HABLAYA_STATIC_ROOT: '.' } });
  const chrome = spawn(chromePath, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', '--remote-allow-origins=*', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let socket;
  const close = async () => {
    try { socket?.close(); } catch {} chrome.kill(); server.kill();
    await Promise.all([chrome, server].map((child) => child.exitCode != null ? Promise.resolve() : Promise.race([new Promise((done) => child.once('exit', done)), delay(3000)])));
    // Only the specifically created, resolved profile under this workspace is removed.
    if (resolve(profile).startsWith(root + sep) && basename(profile).startsWith('.chat-browser-')) {
      for (let i = 0; i < 12; i++) { try { rmSync(profile, { recursive: true, force: true }); break; } catch { await delay(150); } }
    }
  };
  try {
    await ready(`http://127.0.0.1:${appPort}/tests/chat-runtime-fixture.html`);
    await ready(`http://127.0.0.1:${cdpPort}/json/version`);
    const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: 'PUT' })).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, reject) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    const pending = new Map(); const diagnostics = []; let id = 0;
    socket.addEventListener('message', (event) => { const message = JSON.parse(event.data); if (message.method === 'Runtime.exceptionThrown') diagnostics.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text); if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') diagnostics.push(message.params.entry.text); const waiter = pending.get(message.id); if (!waiter) return; pending.delete(message.id); message.error ? waiter.reject(Error(message.error.message)) : waiter.resolve(message.result); });
    const call = (method, params = {}) => new Promise((done, fail) => {
      const current = ++id; const timer = setTimeout(() => { pending.delete(current); fail(Error(`Timed out: ${method}`)); }, 15000);
      pending.set(current, { resolve: (value) => { clearTimeout(timer); done(value); }, reject: (error) => { clearTimeout(timer); fail(error); } }); socket.send(JSON.stringify({ id: current, method, params }));
    });
    await call('Page.enable'); await call('Runtime.enable'); await call('Log.enable');
    // Concurrent headless windows must still dispatch real focus events for
    // their active fixture controls; activeElement alone does not guarantee it.
    await call('Emulation.setFocusEmulationEnabled', { enabled: true });
    const evaluate = async (expression) => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result?.value; };
    const waitFor = async (expression) => { for (let i = 0; i < 120; i++) { if (await evaluate(expression)) return; await delay(50); } throw Error(`Condition timed out: ${expression}; ${diagnostics.join('; ')}`); };
    return { call, evaluate, waitFor, async goto(query = '', width = 390, height = 844, path = '/tests/chat-runtime-fixture.html') {
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      const url = `http://127.0.0.1:${appPort}${path}${query}`;
      // Page.navigate can return while the previous document is still ready.
      // Retire its marker before waiting for the next fixture, including reloads.
      await evaluate("delete document.documentElement.dataset.fixtureReady; delete document.documentElement.dataset.fixtureError;");
      await call('Page.navigate', { url });
      await waitFor(`location.href.split('#')[0] === ${JSON.stringify(new URL(url).href.split('#')[0])} && (document.documentElement.dataset.fixtureReady === 'true' || !!document.documentElement.dataset.fixtureError)`);
      const error = await evaluate('document.documentElement.dataset.fixtureError'); if (error) throw Error(error);
    }, async close() { try { await call('Browser.close'); } catch {} await close(); } };
  } catch (error) { await close(); throw error; }
}
