import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  writes: [],
  createAttempts: [],
  createdDocs: new Map(),
  createErrors: new Map(),
  batchCommit: vi.fn(async () => {}),
  requireUser: vi.fn(),
  consume: vi.fn(async () => {}),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    batch: vi.fn(() => ({
      set: vi.fn((ref, data) => {
        mocks.writes.push({ ref, data });
      }),
      commit: mocks.batchCommit,
    })),
    collection: vi.fn((path) => ({
      doc: vi.fn((id) => {
        const ref = {
          path: `${path}/${id || `event-${mocks.writes.length + 1}`}`,
        };
        ref.create = vi.fn(async (data) => {
          mocks.createAttempts.push({ ref, data });
          const forcedError = mocks.createErrors.get(ref.path);
          if (forcedError) throw forcedError;
          if (mocks.createdDocs.has(ref.path)) {
            const err = new Error('document already exists');
            err.code = 6;
            throw err;
          }
          mocks.createdDocs.set(ref.path, data);
        });
        return ref;
      }),
    })),
  })),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((err, _req, res) => {
    res.statusCode = err?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
}));

import handler from '../api/track.js';

describe('/api/track', () => {
  beforeEach(() => {
    mocks.writes.length = 0;
    mocks.createAttempts.length = 0;
    mocks.createdDocs.clear();
    mocks.createErrors.clear();
    mocks.batchCommit.mockClear();
    mocks.requireUser.mockReset();
    mocks.consume.mockClear();
    mocks.requireUser.mockResolvedValue({ uid: 'user-123' });
  });

  it('accepts new analytics events and strips unsafe metadata', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: {
        events: [
          {
            type: 'onboarding_step_view',
            meta: {
              step: 2,
              source_path: '/blog/',
              entry_source: 'blog_index',
              email: 'learner@example.com',
              prompt: 'free text prompt',
              nested: { no: true },
            },
          },
          {
            type: 'first_practice_start',
            meta: {
              surface: 'today_next_action',
              result: 'voice',
              targetLanguage: 'en',
              goal_count: 4,
            },
          },
          {
            type: 'unknown_client_event',
            meta: { source_path: '/ignored/' },
          },
        ],
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({ ok: true, written: 2 });
    expect(mocks.batchCommit).toHaveBeenCalledTimes(1);
    expect(mocks.writes).toHaveLength(1);
    expect(mocks.writes[0].data).toEqual({
      type: 'onboarding_step_view',
      meta: {
        step: '2',
        source_path: '/blog/',
        entry_source: 'blog_index',
      },
      ts: 'server-time',
    });
    expect(mocks.createdDocs.get(
      'users/user-123/events/acquisition_first_practice_start_v1',
    )).toEqual({
      type: 'first_practice_start',
      meta: {
        surface: 'today_next_action',
        result: 'voice',
        targetLanguage: 'en',
        goal_count: '4',
      },
      ts: 'server-time',
    });
  });

  it('does not commit when every event is unknown', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: { events: [{ type: 'unknown_client_event', meta: { source_path: '/ignored/' } }] },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({ ok: true, written: 0 });
    expect(mocks.batchCommit).not.toHaveBeenCalled();
    expect(mocks.writes).toEqual([]);
    expect(mocks.createAttempts).toEqual([]);
  });

  it('uses one deterministic signup document and never overwrites first-touch attribution', async () => {
    const id = 'evt_33333333-3333-4333-8333-333333333333';
    const first = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: {
        events: [
          {
            id,
            type: 'sign_up',
            meta: {
              method: 'email',
              landing_path: '/learn/en/',
              content_type: 'learn_hub',
              content_locale: 'en',
              source: 'google',
              medium: 'organic',
              device_category: 'mobile',
              email: 'learner@example.com',
            },
          },
          { id, type: 'sign_up', meta: { method: 'email', landing_path: '/replace-me/' } },
        ],
      },
    });

    const signupPath = 'users/user-123/events/acquisition_sign_up_v1';
    const original = mocks.createdDocs.get(signupPath);
    expect(first.statusCode).toBe(200);
    expect(first.json).toEqual({ ok: true, written: 1 });
    expect(mocks.writes).toEqual([]);
    expect(original).toEqual({
      type: 'sign_up',
      meta: {
        method: 'email',
        landing_path: '/learn/en/',
        content_type: 'learn_hub',
        content_locale: 'en',
        source: 'google',
        medium: 'organic',
        device_category: 'mobile',
      },
      ts: 'server-time',
    });

    const replay = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: {
        events: [{
          id: 'evt_44444444-4444-4444-8444-444444444444',
          type: 'sign_up',
          meta: { method: 'google', landing_path: '/replace-me/', email: 'other@example.com' },
        }],
      },
    });

    expect(replay.statusCode).toBe(200);
    expect(replay.json).toEqual({ ok: true, written: 0 });
    expect(mocks.createdDocs.get(signupPath)).toBe(original);
    expect(JSON.stringify(original)).not.toContain('learner@example.com');
    expect(JSON.stringify(original)).not.toContain('other@example.com');
  });

  it('atomically preserves the first start and completion while continuing other batch writes', async () => {
    const first = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: {
        events: [
          { type: 'first_practice_start', meta: { surface: 'today_next_action', result: 'voice' } },
          { type: 'first_practice_start', meta: { surface: 'duplicate_in_batch', result: 'chat' } },
          { type: 'first_practice_complete', meta: { surface: 'voice_summary', result: 'completed' } },
          { type: 'onboarding_step_view', meta: { step: 4 } },
        ],
      },
    });

    const startPath = 'users/user-123/events/acquisition_first_practice_start_v1';
    const completePath = 'users/user-123/events/acquisition_first_practice_complete_v1';
    const originalStart = mocks.createdDocs.get(startPath);
    const originalComplete = mocks.createdDocs.get(completePath);

    expect(first.statusCode).toBe(200);
    expect(first.json).toEqual({ ok: true, written: 3 });
    expect(mocks.createAttempts).toHaveLength(2);
    expect(originalStart).toEqual({
      type: 'first_practice_start',
      meta: { surface: 'today_next_action', result: 'voice' },
      ts: 'server-time',
    });
    expect(originalComplete).toEqual({
      type: 'first_practice_complete',
      meta: { surface: 'voice_summary', result: 'completed' },
      ts: 'server-time',
    });

    const retry = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: {
        events: [
          { type: 'first_practice_start', meta: { surface: 'retry_should_not_replace', result: 'chat' } },
          { type: 'first_practice_complete', meta: { surface: 'retry_should_not_replace', result: 'failed' } },
          { type: 'onboarding_step_view', meta: { step: 5 } },
        ],
      },
    });

    expect(retry.statusCode).toBe(200);
    expect(retry.json).toEqual({ ok: true, written: 1 });
    expect(mocks.batchCommit).toHaveBeenCalledTimes(2);
    expect(mocks.createdDocs.get(startPath)).toBe(originalStart);
    expect(mocks.createdDocs.get(completePath)).toBe(originalComplete);
    expect(mocks.writes).toHaveLength(2);
  });

  it('cannot forge or overwrite the availability receipt through custom type or client event ID', async () => {
    const id = 'acquisition_context_availability_v1';
    const path = `users/user-123/events/${id}`;
    const receipt = { type: id, version: 1, availability: 'available', ts: 'original-server-time' };
    mocks.createdDocs.set(path, receipt);
    const out = await invoke(handler, { method: 'POST', headers: { origin: 'https://hablaya.cloud' }, body: { events: [
      { id, type: id, meta: { availability: 'unavailable' } },
      { id, type: 'onboarding_step_view', meta: { step: 1 } },
    ] } });
    expect(out.statusCode).toBe(200);
    expect(out.json.written).toBe(1);
    expect(mocks.createdDocs.get(path)).toBe(receipt);
    expect(mocks.writes.every(row => row.ref.path !== path)).toBe(true);
  });

  it('does not swallow non-ALREADY_EXISTS create failures and still commits unrelated events', async () => {
    const path = 'users/user-123/events/acquisition_first_practice_start_v1';
    const denied = new Error('permission denied');
    denied.code = 7;
    mocks.createErrors.set(path, denied);

    const out = await invoke(handler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud' },
      body: {
        events: [
          { type: 'first_practice_start', meta: { surface: 'today_next_action' } },
          { type: 'onboarding_step_view', meta: { step: 6 } },
        ],
      },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'analytics_unavailable' });
    expect(mocks.batchCommit).toHaveBeenCalledTimes(1);
    expect(mocks.writes).toHaveLength(1);
    expect(mocks.createdDocs.has(path)).toBe(false);
  });
});
