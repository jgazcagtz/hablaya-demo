import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  access,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  COURSE_REVIEW_WORKBENCH_DEFAULT_REVIEWER_ID,
  atomicWritePrivateJson,
  buildCourseReviewExportBundle,
  initialCourseReviewWorkbenchState,
  loadCourseReviewWorkbenchInputs,
  sanitizeCourseReviewSession,
  validateCourseReviewWorkbenchState,
  verifyCourseReviewWorkbenchMedia,
} from '../lib/course-review-workbench.js';

export const COURSE_REVIEW_WORKBENCH_HOST = '127.0.0.1';
export const COURSE_REVIEW_WORKBENCH_CSRF_HEADER = 'x-course-review-csrf';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_STATIC_ROOT = resolve(repositoryRoot, 'scripts/course-review-workbench');
const DEFAULT_PRIVATE_ROOT = resolve(repositoryRoot, '.course-review-workbench');
const MAX_JSON_BYTES = 4 * 1024 * 1024;
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const CSP = [
  "default-src 'none'",
  "base-uri 'none'",
  "connect-src 'self'",
  "font-src 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "media-src 'self'",
  "object-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
].join('; ');
const MIME_TYPES = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': JSON_CONTENT_TYPE,
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
});
const EXPORT_FILE_NAMES = Object.freeze({
  audioReviews: 'unsigned-audio-reviews.private.json',
  courseSubmission: 'course-v3-linguist-submission.private.json',
  issueLog: 'issues.private.json',
});

function securityHeaders(contentType = null) {
  return {
    'Cache-Control': 'no-store, max-age=0',
    'Content-Security-Policy': CSP,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), payment=(), usb=()',
    Pragma: 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    ...(contentType ? { 'Content-Type': contentType } : {}),
  };
}

function sendJson(response, status, value, extraHeaders = {}) {
  const body = `${JSON.stringify(value)}\n`;
  response.writeHead(status, {
    ...securityHeaders(JSON_CONTENT_TYPE),
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  response.end(body);
}

function sendError(response, status, code, issues = undefined) {
  sendJson(response, status, {
    schema: 'CourseReviewWorkbenchErrorV1',
    ok: false,
    code,
    ...(Array.isArray(issues) && issues.length ? { issues } : {}),
  });
}

function loopbackAddress(value) {
  return value === '127.0.0.1' || value === '::ffff:127.0.0.1';
}

function requestHostAllowed(request, port) {
  if (typeof request.headers.host !== 'string') return false;
  const allowed = new Set([
    `${COURSE_REVIEW_WORKBENCH_HOST}:${port}`,
    `localhost:${port}`,
  ]);
  return allowed.has(request.headers.host.toLowerCase());
}

function requestOriginAllowed(request) {
  const origin = request.headers.origin;
  if (origin == null) return true;
  return origin === `http://${request.headers.host}`;
}

function csrfMatches(observed, expected) {
  if (typeof observed !== 'string' || !observed || typeof expected !== 'string') return false;
  const left = Buffer.from(observed, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

async function readJsonBody(request) {
  const type = String(request.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') {
    const error = new TypeError('course_review_workbench_json_content_type_required');
    error.statusCode = 415;
    throw error;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_JSON_BYTES) {
      const error = new TypeError('course_review_workbench_request_too_large');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError();
    return value;
  } catch {
    const error = new TypeError('course_review_workbench_json_invalid');
    error.statusCode = 400;
    throw error;
  }
}

function exactPostBody(body) {
  const keys = Object.keys(body).sort();
  return keys.length === 2 && keys[0] === 'csrfToken' && keys[1] === 'state';
}

function safeChild(root, child, code) {
  if (isAbsolute(String(child || ''))) throw new TypeError(code);
  const target = resolve(root, String(child || ''));
  const relation = relative(root, target);
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) throw new TypeError(code);
  return target;
}

async function loadSavedState({ privateRoot, inputs, reviewerId }) {
  const draftPath = resolve(privateRoot, 'draft.private.json');
  try {
    await access(draftPath);
  } catch {
    return initialCourseReviewWorkbenchState({
      audioPacket: inputs.audioPacket,
      curriculumPackets: inputs.curriculumPackets,
      reviewerId,
    });
  }
  let state;
  try {
    state = JSON.parse(await readFile(draftPath, 'utf8'));
  } catch {
    throw new TypeError('course_review_workbench_saved_draft_unreadable');
  }
  if (state?.schema === 'CourseReviewWorkbenchStateV1') {
    const hasLegacyProgress = Object.values(state.competence || {}).some((entry) => (
      entry?.proficiency || entry?.attested === true
    )) || Object.values(state.audioReviews || {}).some((review) => (
      review?.status !== 'pending'
      || review?.listened === true
      || review?.unresolvedIssues?.length
      || Object.values(review?.checks || {}).some((value) => value === true)
    )) || Object.values(state.curriculumReviews || {}).some((review) => (
      review?.decision !== 'pending'
      || review?.unresolvedIssues?.length
      || Object.values(review?.checks || {}).some((value) => value === true)
    ));
    if (hasLegacyProgress) {
      const error = new TypeError('course_review_workbench_saved_draft_requires_manual_migration');
      error.issues = ['state:legacy_progress_cannot_be_inferred_as_evaluated'];
      throw error;
    }
    return initialCourseReviewWorkbenchState({
      audioPacket: inputs.audioPacket,
      curriculumPackets: inputs.curriculumPackets,
      reviewerId,
    });
  }
  const validation = validateCourseReviewWorkbenchState({
    state,
    audioPacket: inputs.audioPacket,
    curriculumPackets: inputs.curriculumPackets,
    reviewerId,
    requireComplete: false,
  });
  if (!validation.ok) {
    const error = new TypeError('course_review_workbench_saved_draft_invalid');
    error.issues = validation.issues;
    throw error;
  }
  return state;
}

function rangeForHeader(header, size) {
  if (header == null) return { start: 0, end: size - 1, partial: false };
  if (typeof header !== 'string' || header.includes(',')) return null;
  const match = header.match(/^bytes=(\d*)-(\d*)$/u);
  if (!match || (!match[1] && !match[2])) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
  }
  if (start < 0 || start >= size || end < start) return null;
  end = Math.min(end, size - 1);
  return { start, end, partial: true };
}

function serveAudio(request, response, media) {
  const range = rangeForHeader(request.headers.range, media.size);
  if (!range) {
    response.writeHead(416, {
      ...securityHeaders('audio/mpeg'),
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes */${media.size}`,
      'Content-Length': '0',
    });
    response.end();
    return;
  }
  const length = range.end - range.start + 1;
  response.writeHead(range.partial ? 206 : 200, {
    ...securityHeaders('audio/mpeg'),
    'Accept-Ranges': 'bytes',
    'Content-Length': String(length),
    ...(range.partial ? { 'Content-Range': `bytes ${range.start}-${range.end}/${media.size}` } : {}),
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  const stream = createReadStream(media.path, { start: range.start, end: range.end });
  stream.on('error', () => response.destroy());
  stream.pipe(response);
}

async function staticFileForRequest(staticRoot, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const segments = decoded.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '..' || segment.startsWith('.'))) return null;
  const relativePath = segments.length ? segments.join('/') : 'index.html';
  const candidate = safeChild(staticRoot, relativePath, 'course_review_workbench_static_path_invalid');
  let rootReal;
  let candidateReal;
  try {
    [rootReal, candidateReal] = await Promise.all([realpath(staticRoot), realpath(candidate)]);
  } catch {
    return null;
  }
  const relation = relative(rootReal, candidateReal);
  if (!relation || relation.startsWith(`..${sep}`) || relation === '..' || isAbsolute(relation)) return null;
  const fileStat = await stat(candidateReal);
  return fileStat.isFile() ? { path: candidateReal, size: fileStat.size } : null;
}

async function serveStatic(request, response, staticRoot, pathname) {
  const file = await staticFileForRequest(staticRoot, pathname);
  if (!file) {
    sendError(response, 404, 'not_found');
    return;
  }
  const contentType = MIME_TYPES[extname(file.path).toLowerCase()] || 'application/octet-stream';
  response.writeHead(200, {
    ...securityHeaders(contentType),
    'Content-Length': String(file.size),
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  const stream = createReadStream(file.path);
  stream.on('error', () => response.destroy());
  stream.pipe(response);
}

async function writeExportDirectory(privateRoot, bundle) {
  const exportsRoot = resolve(privateRoot, 'exports');
  await mkdir(exportsRoot, { recursive: true });
  const exportId = `export-${bundle.reviewedAt.replace(/[^0-9]/gu, '')}-${randomUUID()}`;
  const destination = safeChild(exportsRoot, exportId, 'course_review_workbench_export_path_invalid');
  const temporary = safeChild(exportsRoot, `.${exportId}.tmp`, 'course_review_workbench_export_path_invalid');
  await mkdir(temporary, { recursive: false, mode: 0o700 });
  try {
    await Promise.all([
      writeFile(
        resolve(temporary, EXPORT_FILE_NAMES.audioReviews),
        `${JSON.stringify(bundle.audioReviews, null, 2)}\n`,
        { encoding: 'utf8', flag: 'wx', mode: 0o600 },
      ),
      writeFile(
        resolve(temporary, EXPORT_FILE_NAMES.courseSubmission),
        `${JSON.stringify(bundle.courseSubmission, null, 2)}\n`,
        { encoding: 'utf8', flag: 'wx', mode: 0o600 },
      ),
      writeFile(
        resolve(temporary, EXPORT_FILE_NAMES.issueLog),
        `${JSON.stringify(bundle.issueLog, null, 2)}\n`,
        { encoding: 'utf8', flag: 'wx', mode: 0o600 },
      ),
    ]);
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return { exportId, files: Object.values(EXPORT_FILE_NAMES) };
}

export async function createCourseReviewWorkbenchServer({
  inputs = null,
  repository = repositoryRoot,
  staticRoot = DEFAULT_STATIC_ROOT,
  privateRoot = DEFAULT_PRIVATE_ROOT,
  reviewerId = COURSE_REVIEW_WORKBENCH_DEFAULT_REVIEWER_ID,
  csrfToken = randomBytes(32).toString('base64url'),
} = {}) {
  const loadedInputs = inputs || await loadCourseReviewWorkbenchInputs({ repositoryRoot: repository });
  const resolvedStaticRoot = resolve(staticRoot);
  const resolvedPrivateRoot = resolve(privateRoot);
  await mkdir(resolvedPrivateRoot, { recursive: true, mode: 0o700 });
  let currentState = await loadSavedState({
    privateRoot: resolvedPrivateRoot,
    inputs: loadedInputs,
    reviewerId,
  });
  let server;
  server = createServer(async (request, response) => {
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      if (!loopbackAddress(request.socket.remoteAddress)
        || !requestHostAllowed(request, port)
        || !requestOriginAllowed(request)) {
        sendError(response, 403, 'course_review_workbench_request_origin_rejected');
        return;
      }
      const url = new URL(request.url || '/', `http://${request.headers.host}`);
      if (request.method === 'GET' && url.pathname === '/api/session') {
        sendJson(response, 200, sanitizeCourseReviewSession({
          audioPacket: loadedInputs.audioPacket,
          curriculumPackets: loadedInputs.curriculumPackets,
          state: currentState,
          csrfToken,
          reviewerId,
        }));
        return;
      }
      if ((request.method === 'GET' || request.method === 'HEAD')
        && url.pathname.startsWith('/api/audio/')) {
        const encodedId = url.pathname.slice('/api/audio/'.length);
        let assetId;
        try {
          assetId = decodeURIComponent(encodedId);
        } catch {
          assetId = '';
        }
        if (!assetId || assetId.includes('/') || assetId.includes('\\')) {
          sendError(response, 404, 'course_review_workbench_audio_not_found');
          return;
        }
        const media = loadedInputs.mediaByAssetId.get(assetId);
        if (!media) {
          sendError(response, 404, 'course_review_workbench_audio_not_found');
          return;
        }
        serveAudio(request, response, media);
        return;
      }
      if (request.method === 'POST' && (url.pathname === '/api/draft' || url.pathname === '/api/export')) {
        const body = await readJsonBody(request);
        if (!exactPostBody(body)) {
          sendError(response, 400, 'course_review_workbench_request_shape_invalid');
          return;
        }
        const headerToken = request.headers[COURSE_REVIEW_WORKBENCH_CSRF_HEADER];
        if (!csrfMatches(body.csrfToken, csrfToken)
          || (headerToken != null && !csrfMatches(headerToken, csrfToken))) {
          sendError(response, 403, 'course_review_workbench_csrf_invalid');
          return;
        }
        const requireComplete = url.pathname === '/api/export';
        const validation = validateCourseReviewWorkbenchState({
          state: body.state,
          audioPacket: loadedInputs.audioPacket,
          curriculumPackets: loadedInputs.curriculumPackets,
          reviewerId,
          requireComplete,
        });
        if (!validation.ok) {
          sendError(response, 422, requireComplete
            ? 'course_review_workbench_state_incomplete'
            : 'course_review_workbench_state_invalid', validation.issues);
          return;
        }
        await atomicWritePrivateJson(resolve(resolvedPrivateRoot, 'draft.private.json'), body.state);
        currentState = body.state;
        if (!requireComplete) {
          sendJson(response, 200, {
            schema: 'CourseReviewWorkbenchDraftSaveV1',
            ok: true,
            updatedAt: currentState.updatedAt,
          });
          return;
        }
        const bundle = buildCourseReviewExportBundle({
          state: currentState,
          audioPacket: loadedInputs.audioPacket,
          curriculumPackets: loadedInputs.curriculumPackets,
          reviewerId,
        });
        await verifyCourseReviewWorkbenchMedia(loadedInputs);
        const exported = await writeExportDirectory(resolvedPrivateRoot, bundle);
        sendJson(response, 201, {
          schema: 'CourseReviewWorkbenchExportResultV1',
          ok: true,
          reviewedAt: bundle.reviewedAt,
          ...exported,
        });
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD', 'POST'].includes(request.method || '')) {
          sendError(response, 405, 'method_not_allowed', undefined);
        } else {
          sendError(response, 404, 'not_found');
        }
        return;
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendError(response, 405, 'method_not_allowed');
        return;
      }
      await serveStatic(request, response, resolvedStaticRoot, url.pathname);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      sendError(
        response,
        Number(error?.statusCode) || 500,
        Number(error?.statusCode) ? error.message : 'course_review_workbench_internal_error',
        error?.issues,
      );
    }
  });
  server.on('clientError', (_error, socket) => {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  return server;
}

export async function startCourseReviewWorkbenchServer({ port = 4317, ...options } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new TypeError('course_review_workbench_port_invalid');
  }
  const server = await createCourseReviewWorkbenchServer(options);
  await new Promise((resolveListen, rejectListen) => {
    const onError = (error) => {
      server.off('listening', onListening);
      rejectListen(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen({ host: COURSE_REVIEW_WORKBENCH_HOST, port });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    server,
    host: COURSE_REVIEW_WORKBENCH_HOST,
    port: actualPort,
    url: `http://${COURSE_REVIEW_WORKBENCH_HOST}:${actualPort}`,
  };
}

function argument(name) {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

async function main() {
  const reviewerId = argument('reviewer-id') || COURSE_REVIEW_WORKBENCH_DEFAULT_REVIEWER_ID;
  const rawPort = argument('port');
  const port = rawPort == null || rawPort === '' ? 4317 : Number(rawPort);
  const started = await startCourseReviewWorkbenchServer({ port, reviewerId });
  process.stdout.write(`${JSON.stringify({
    schema: 'CourseReviewWorkbenchServerV1',
    ok: true,
    url: started.url,
    reviewerId,
    loopbackOnly: true,
    signingSecretsLoaded: false,
  }, null, 2)}\n`);
}

const executedDirectly = process.argv[1]
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (executedDirectly) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({
      schema: 'CourseReviewWorkbenchServerErrorV1',
      ok: false,
      code: String(error?.message || 'course_review_workbench_start_failed'),
    })}\n`);
    process.exitCode = 1;
  });
}
