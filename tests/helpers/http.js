// Tiny req/res mocks for exercising Vercel Node-runtime handlers.
//
// All Node-runtime handlers follow this shape:
//   export default async function handler(req, res) { ... }
// where req/res are Node IncomingMessage / ServerResponse-like objects.
//
// The mock req exposes: method, headers, url, and on('data'/'end'/'error') for
// body streaming. The body is delivered LAZILY — only after a 'data' or 'end'
// listener is attached — because handler `await requireUser(req)` may run
// several promise hops before reaching `await readBody(req)`. Eager emission
// would fire to nobody.

import { EventEmitter } from 'node:events';

export function makeReq({ method = 'GET', headers = {}, body = null, url = '/' } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.headers = headers;
  req.url = url;

  let delivered = false;
  function deliverBody() {
    if (delivered) return;
    delivered = true;
    // Defer one tick so the handler's await machinery doesn't process the
    // emit synchronously inside the .on() call.
    setImmediate(() => {
      if (body !== null) {
        const payload = typeof body === 'string' ? body : JSON.stringify(body);
        req.emit('data', Buffer.from(payload));
      }
      req.emit('end');
    });
  }

  // Hook listener registration: as soon as anyone listens for body events,
  // schedule the delivery.
  const origOn = req.on.bind(req);
  req.on = (event, handler) => {
    const r = origOn(event, handler);
    if (event === 'data' || event === 'end') deliverBody();
    return r;
  };
  req.addListener = req.on;

  return req;
}

export function makeRes() {
  const headers = {};
  let statusCode = 200;
  let body = '';
  let ended = false;
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const closeHandlers = new Set();

  const res = {
    get statusCode() { return statusCode; },
    set statusCode(v) { statusCode = v; },
    setHeader(k, v) { headers[k] = v; },
    getHeader(k) { return headers[k]; },
    end(payload) {
      if (payload !== undefined) body += String(payload);
      ended = true;
      resolveDone({ statusCode, headers, body, json: safeJson(body) });
    },
    write(chunk) { body += String(chunk); },
    // Minimal 'close' support for handlers that watch client disconnects.
    on(event, handler) {
      if (event === 'close') closeHandlers.add(handler);
      return res;
    },
    removeListener(event, handler) {
      if (event === 'close') closeHandlers.delete(handler);
      return res;
    },
    emitClose() { for (const handler of [...closeHandlers]) handler(); },
    get writableEnded() { return ended; },
    get destroyed() { return false; },
    get _state() { return { statusCode, headers, body, ended, json: safeJson(body) }; },
    done,
  };
  return res;
}

function safeJson(s) {
  try { return JSON.parse(s); } catch { return null; }
}

export async function invoke(handler, reqInit = {}) {
  const req = makeReq(reqInit);
  const res = makeRes();
  // Some handlers return synchronously after res.end(); others await.
  // Whichever happens first, await both so we don't race.
  const handlerPromise = Promise.resolve().then(() => handler(req, res));
  const result = await Promise.race([
    res.done,
    handlerPromise.then(() => res.done),
  ]);
  // Make sure handler actually completed (no dangling promise rejections).
  await handlerPromise.catch(() => {});
  return result;
}
