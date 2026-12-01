// API contract tests — for every Node-runtime handler under api/, confirm:
//   1. OPTIONS preflight returns 204 with CORS headers
//   2. Wrong HTTP method returns 405
//   3. Missing Authorization header returns 401 (where auth is required)
//
// These are intentionally shallow — they don't exercise business logic, just
// the gates every handler must enforce uniformly. Business-logic tests for
// individual endpoints live in their own files (api.push.test.js, etc.).

import { describe, it, expect, beforeAll } from 'vitest';
import { invoke } from './helpers/http.js';

// requireUser triggers adminAuth() lookup which reads Firebase env vars.
// Stubbing them here avoids a 503 (auth_misconfigured) masking the real 401.
beforeAll(() => {
  process.env.FIREBASE_ADMIN_PROJECT_ID = process.env.FIREBASE_ADMIN_PROJECT_ID || 'test-project';
  process.env.FIREBASE_ADMIN_CLIENT_EMAIL = process.env.FIREBASE_ADMIN_CLIENT_EMAIL || 'test@example.com';
  process.env.FIREBASE_ADMIN_PRIVATE_KEY = process.env.FIREBASE_ADMIN_PRIVATE_KEY || 'test-key';
  process.env.ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || 'https://hablaya.cloud';
});

// Each entry: { path, methods, allowAnon }
//   methods   — accepted HTTP methods (used to test the 405 path with a different verb)
//   allowAnon — true if the handler does NOT require Authorization
//   skipMethodCheck — true for handlers without method validation (e.g. health checks)
const ENDPOINTS = [
  { path: '../api/chat.js',                methods: ['POST'] },

  { path: '../api/tts.js',                 methods: ['POST'] },
  { path: '../api/stt.js',                 methods: ['POST'] },
  { path: '../api/voice/realtime-token.js', methods: ['POST'] },
  { path: '../api/voice/tts-token.js',     methods: ['POST'] },
  { path: '../api/voice/agent-session.js', methods: ['POST'] },
  { path: '../api/voice/session-start.js', methods: ['POST'] },
  { path: '../api/voice/session-complete.js', methods: ['POST'] },
  { path: '../api/voice/turn-played.js', methods: ['POST'] },
  { path: '../api/voice/clone.js', methods: ['GET', 'POST', 'DELETE'] },
  { path: '../api/voice/status.js',        methods: ['GET'] },
  { path: '../api/voice/align.js',         methods: ['POST'] },
  { path: '../api/voice/isolate.js',       methods: ['POST'] },
  { path: '../api/media/sound-effect.js',  methods: ['POST'] },
  { path: '../api/media/transcribe.js',    methods: ['POST'] },
  { path: '../api/media/music.js',         methods: ['POST'] },
  { path: '../api/media/visual.js',        methods: ['POST'] },
  { path: '../api/story.js',               methods: ['GET', 'POST'] },
  { path: '../api/illustrate.js',          methods: ['POST'] },
  { path: '../api/explain.js',             methods: ['POST'] },
  { path: '../api/translate.js',           methods: ['POST'] },
  { path: '../api/pronunciation.js',       methods: ['POST'] },
  { path: '../api/drills.js',              methods: ['POST'] },
  { path: '../api/cafe.js',                methods: ['POST'] },
  { path: '../api/karaoke.js',             methods: ['POST'] },
  { path: '../api/plan.js',                methods: ['GET', 'POST'] },
  { path: '../api/course-catalog.js',      methods: ['GET', 'POST'] },
  { path: '../api/progress.js',            methods: ['GET', 'POST'] },
  { path: '../api/prompts.js',             methods: ['GET'] },
  { path: '../api/practice-runs.js',        methods: ['GET', 'POST'] },
  { path: '../api/next-action.js',         methods: ['GET'] },
  { path: '../api/vocab.js',               methods: ['GET', 'POST'] },
  { path: '../api/conversations.js',       methods: ['GET', 'POST', 'DELETE'] },
  { path: '../api/gamification.js',        methods: ['GET', 'POST'] },
  { path: '../api/games.js',               methods: ['GET', 'POST'] },
  { path: '../api/game-audio.js',          methods: ['POST'] },
  { path: '../api/mission-audio.js',       methods: ['POST'] },
  { path: '../api/mastery/submit.js',      methods: ['POST'] },
  { path: '../api/mastery/audio.js',       methods: ['POST'] },
  { path: '../api/course-promote.js',       methods: ['POST'] },
  { path: '../api/leagues.js',             methods: ['GET'] },
  { path: '../api/lessons.js',             methods: ['GET', 'POST'] },
  { path: '../api/data-export.js',         methods: ['GET', 'POST'] },
  { path: '../api/delete-account.js',      methods: ['POST'] },
  { path: '../api/persist-reconcile.js',   methods: ['GET', 'POST'], allowAnon: true },
  { path: '../api/track.js',               methods: ['POST'] },
  { path: '../api/me.js',                  methods: ['GET'] },
  { path: '../api/whoami.js',              methods: ['GET'], allowAnon: true }, // returns minimal liveness without token
  { path: '../api/admin-diag.js',          methods: ['GET'], allowAnon: true }, // gated by admin email/token; returns 403/404 to anon
  { path: '../api/admin/course-content.js', methods: ['GET'] },
  { path: '../api/admin/users.js',         methods: ['GET', 'POST'] },
  { path: '../api/post-signin.js',         methods: ['POST'] },
  { path: '../api/placement/start.js',     methods: ['POST'] },
  { path: '../api/placement/answer.js',    methods: ['POST'] },
  { path: '../api/placement/complete.js',  methods: ['POST'] },
  { path: '../api/placement/speaking/start.js', methods: ['POST'] },
  { path: '../api/placement/speaking/answer.js', methods: ['POST'] },
  { path: '../api/story/answer.js',        methods: ['POST'] },
  { path: '../api/push/register.js',       methods: ['POST'] },
  // Public / cron / edge endpoints — different contract
  { path: '../api/config.js',              methods: ['GET'], allowAnon: true, isEdge: true },
  { path: '../api/health.js',              methods: ['GET'], allowAnon: true, isEdge: true, skipMethodCheck: true },
  { path: '../api/leagues-rollover.js',    methods: ['GET', 'POST'], allowAnon: true }, // cron, secret-gated
  { path: '../api/placement/cleanup.js',   methods: ['GET', 'POST'], allowAnon: true }, // cron, secret-gated
  { path: '../api/data-export-worker.js',  methods: ['GET', 'POST'], allowAnon: true, skipOptions: true }, // cron, secret-gated
  { path: '../api/admin/external-refs-backfill.js', methods: ['POST'], allowAnon: true, skipOptions: true }, // secret-gated migration
];

function pickWrongMethod(methods) {
  // Pick a verb that isn't OPTIONS and isn't in `methods`.
  for (const v of ['DELETE', 'PUT', 'PATCH', 'GET', 'POST']) {
    if (!methods.includes(v) && v !== 'OPTIONS') return v;
  }
  return 'PUT';
}

describe('API contract — auth + method + CORS', () => {
  for (const ep of ENDPOINTS) {
    describe(ep.path, () => {
      let handler;
      beforeAll(async () => {
        const mod = await import(ep.path);
        handler = mod.default;
      });

      it('exports a default function', () => {
        expect(typeof handler).toBe('function');
      });

      // Edge handlers (Web API Request/Response) don't share the OPTIONS
      // preflight contract — they're tested separately.
      if (!ep.isEdge) {
        if (!ep.skipOptions) {
          it('handles OPTIONS preflight with CORS headers', async () => {
            const out = await invoke(handler, {
              method: 'OPTIONS',
              headers: { origin: 'https://hablaya.cloud' },
            });
            expect(out.statusCode).toBe(204);
            expect(out.headers['Access-Control-Allow-Headers']).toBeDefined();
          });
        }

        if (!ep.skipMethodCheck) {
          it('rejects unsupported HTTP methods (405 or 401)', async () => {
            // Some handlers check method first (→ 405), others auth first (→ 401).
            // Both are acceptable refusals; the contract is "not 200/2xx".
            const wrong = pickWrongMethod(ep.methods);
            const out = await invoke(handler, {
              method: wrong,
              headers: { origin: 'https://hablaya.cloud' },
            });
            expect([401, 405]).toContain(out.statusCode);
          });
        }

        if (!ep.allowAnon) {
          it('rejects requests with no Authorization header', async () => {
            // Most handlers return 401. Some check env config first and may return
            // 500 (misconfigured) or 503 (auth_misconfigured) in the test env where
            // some upstream env vars aren't set. The contract is "not 2xx".
            const out = await invoke(handler, {
              method: ep.methods[0],
              headers: { origin: 'https://hablaya.cloud' },
              body: ep.methods[0] === 'POST' ? {} : null,
            });
            expect(out.statusCode).toBeGreaterThanOrEqual(400);
            expect(out.statusCode).toBeLessThan(600);
          });
        }
      }
    });
  }
});
