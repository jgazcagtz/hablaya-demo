// Shared HTTP helpers for Node-runtime API routes.
//
// Centralises JSON body parsing with a hard size cap so a single curl with a
// multi-MB payload can't OOM the serverless function or burn minutes on the
// free tier. Every endpoint should use `readBody()` / `readBodyRaw()` from
// here instead of rolling its own `buf += c` loop.

export class BodyTooLargeError extends Error {
  constructor(limit) {
    super('payload_too_large');
    this.status = 413;
    this.limit = limit;
  }
}

export class InvalidJsonError extends Error {
  constructor() {
    super('invalid_json');
    this.status = 400;
  }
}

// Per-endpoint limits. Endpoints that explicitly need larger payloads (e.g.
// /api/stt for binary audio) pass an override; everything else gets 256KB,
// which is generous for any JSON-based payload but tight enough that OOM
// attacks are infeasible.
export const DEFAULT_MAX_BODY_BYTES = 256 * 1024;          // 256 KB
export const SMALL_MAX_BODY_BYTES   = 32 * 1024;           // 32 KB — small write endpoints
export const AUDIO_MAX_BODY_BYTES   = 25 * 1024 * 1024;    // 25 MB — raw audio (STT multipart)
// JSON-wrapped base64 audio expands ×4/3, plus a few KB of surrounding fields.
export const AUDIO_BASE64_MAX_BODY_BYTES = AUDIO_MAX_BODY_BYTES * 4 / 3 + 4096;

// Reads the full request body into a Buffer with a size cap. If the cap is
// exceeded the stream is destroyed and a BodyTooLargeError is thrown.
export async function readBodyRaw(req, opts = {}) {
  const limit = Number.isFinite(opts.maxBytes) ? opts.maxBytes : DEFAULT_MAX_BODY_BYTES;
  return await new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let aborted = false;

    const onData = (c) => {
      if (aborted) return;
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
      total += buf.length;
      if (total > limit) {
        aborted = true;
        try { req.destroy(); } catch {}
        reject(new BodyTooLargeError(limit));
        return;
      }
      chunks.push(buf);
    };
    const onEnd = () => {
      if (aborted) return;
      resolve(Buffer.concat(chunks, total));
    };
    const onError = (err) => {
      if (aborted) return;
      aborted = true;
      reject(err);
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

// Reads + parses a JSON body. Empty body returns {}. Non-JSON throws
// InvalidJsonError (400). Oversize throws BodyTooLargeError (413).
export async function readBody(req, opts = {}) {
  const buf = await readBodyRaw(req, opts);
  if (buf.length === 0) return {};
  const text = buf.toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidJsonError();
  }
}
