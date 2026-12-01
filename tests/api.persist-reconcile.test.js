import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  pendingDocs: [],
  docPaths: [],
  batchSets: [],
  deleted: [],
  pendingUpdates: [],
  failureRows: [],
  transactionSets: [],
  transactionGet: vi.fn(async () => ({ exists: false, data: () => ({}) })),
  isCronAuthorized: vi.fn(() => true),
  withRetry: vi.fn(async (fn) => fn()),
  logWarn: vi.fn(),
  logInfo: vi.fn(),
  logError: vi.fn(),
  tryRecordQualifiedPractice: vi.fn(async () => ({ qualified: true })),
  reconcileQualifiedPractice: vi.fn(async () => ({ processed: 0, qualified: 0, pending: 0, rejected: 0 })),
  batchCommit: vi.fn(async () => {}),
}));

vi.mock('../lib/auth-node.js', () => ({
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

vi.mock('../lib/cronAuth.js', () => ({
  isCronAuthorized: mocks.isCronAuthorized,
}));
vi.mock('../lib/qualified-practice.js', async (importOriginal) => ({
  ...await importOriginal(),
  tryRecordQualifiedPractice: mocks.tryRecordQualifiedPractice,
  reconcileQualifiedPractice: mocks.reconcileQualifiedPractice,
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: vi.fn(() => 'server-time'),
    increment: vi.fn((amount) => ({ increment: amount })),
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: (path) => {
      mocks.docPaths.push(path);
      return {
        path,
        get: vi.fn(async () => ({ exists: false, data: () => ({}) })),
        set: vi.fn(async () => {}),
        collection: (name) => ({
          doc: vi.fn(() => ({
            path: `${path}/${name}/auto-id`,
            get: vi.fn(async () => ({ exists: false, data: () => ({}) })),
          })),
        }),
      };
    },
    collection: (path) => {
      if (path === 'pending_persists') {
        const query = {
          orderBy: vi.fn(() => query),
          limit: vi.fn(() => query),
          get: vi.fn(async () => ({
            size: mocks.pendingDocs.length,
            docs: mocks.pendingDocs,
          })),
        };
        return query;
      }
      return {
        doc: vi.fn((id) => ({
          set: vi.fn(async (data) => {
            if (path === 'persist_failures') mocks.failureRows.push({ id, data });
            return { id };
          }),
        })),
      };
    },
    batch: vi.fn(() => ({
      set: vi.fn((ref, data) => mocks.batchSets.push({ ref, data })),
      commit: mocks.batchCommit,
    })),
    runTransaction: vi.fn(async (fn) => fn({
      get: mocks.transactionGet,
      set: vi.fn((ref, data, options) => mocks.transactionSets.push({ ref, data, options })),
    })),
  })),
}));

vi.mock('../lib/retry.js', () => ({
  withRetry: mocks.withRetry,
}));

vi.mock('../lib/logger.js', () => ({
  logError: mocks.logError,
  logInfo: mocks.logInfo,
  logWarn: mocks.logWarn,
}));

const handler = (await import('../api/persist-reconcile.js')).default;

function pendingDoc(id, data) {
  return {
    id,
    data: () => data,
    ref: {
      delete: vi.fn(async () => mocks.deleted.push(id)),
      set: vi.fn(async (update, options) => mocks.pendingUpdates.push({ id, update, options })),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pendingDocs = [];
  mocks.docPaths = [];
  mocks.batchSets = [];
  mocks.deleted = [];
  mocks.pendingUpdates = [];
  mocks.failureRows = [];
  mocks.transactionSets = [];
  mocks.transactionGet.mockResolvedValue({ exists: false, data: () => ({}) });
  mocks.isCronAuthorized.mockReturnValue(true);
  mocks.withRetry.mockImplementation(async (fn) => fn());
});

describe('/api/persist-reconcile', () => {
  it('qualifies only new-policy durable exchanges after the replay batch commits', async () => {
    mocks.pendingDocs = [pendingDoc('new-policy', {
      uid: 'user-1', convId: 'conversation-1', language: 'fr', turnId: 'turn-1',
      qualificationPolicyVersion: 1,
      convPatch: { language: 'fr' },
      user: { content: 'Bonjour !', turnStatus: 'complete' },
      assistant: { content: 'Bonjour, comment allez-vous ?', completionStatus: 'complete' },
    })];
    const out = await invoke(handler, { method: 'POST', url: '/api/persist-reconcile', headers: {} });
    expect(out.statusCode).toBe(200);
    expect(mocks.tryRecordQualifiedPractice).toHaveBeenCalledWith({
      uid: 'user-1', language: 'fr', evidence: { kind: 'chat_exchange', conversationId: 'conversation-1', turnId: 'turn-1' },
    });
    expect(mocks.tryRecordQualifiedPractice.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.batchCommit.mock.invocationCallOrder[0]);
    expect(mocks.batchSets.filter(({ data }) => data.role).every(({ data }) => data.qualificationPolicyVersion === 1)).toBe(true);
    expect(mocks.batchSets.find(({ data }) => data.evidence)?.data).not.toHaveProperty('user');
    expect(mocks.reconcileQualifiedPractice).toHaveBeenCalledWith({ limit: 50 });
  });

  it('never qualifies a replay whose actual message batch failed', async () => {
    mocks.pendingDocs = [pendingDoc('failed-policy', {
      uid: 'user-1', convId: 'conversation-1', language: 'ko', turnId: 'turn-1',
      qualificationPolicyVersion: 1,
      user: { content: '안녕하세요', turnStatus: 'complete' },
      assistant: { content: '안녕하세요!', completionStatus: 'complete' },
    })];
    mocks.batchCommit.mockRejectedValueOnce(new Error('message batch unavailable'));
    const out = await invoke(handler, { method: 'POST', url: '/api/persist-reconcile', headers: {} });
    expect(out.json).toMatchObject({ failed_retryable: 1 });
    expect(mocks.tryRecordQualifiedPractice).not.toHaveBeenCalled();
    expect(mocks.deleted).toHaveLength(0);
  });

  it('replays Portuguese chat dead letters into the language-track conversation path', async () => {
    mocks.pendingDocs = [
      pendingDoc('dlq-pt-1', {
        uid: 'user-1',
        convId: 'conv-1',
        language: 'pt',
        nativeLanguage: 'es',
        convPatch: {
          title: 'Oi',
          language: 'pt',
          nativeLanguage: 'es',
          messageCount: { increment: 2 },
        },
        user: { content: 'Eu quero praticar.' },
        assistant: {
          content: '<think>private</think><speak>Claro, vamos praticar.</speak>\n^^^correction-before: Eu quer\n^^^correction-after: Eu quero\n^^^correction-note: Concordância\n^^^^suggestions: Vamos | Outro tema',
          provider: 'glm',
          model: 'glm-5.3-flash',
        },
        attempts: 0,
      }),
    ];

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/persist-reconcile',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer cron' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ ok: true, processed: 1, replayed: 1 });
    expect(mocks.tryRecordQualifiedPractice).not.toHaveBeenCalled();
    expect(mocks.docPaths).toContain('users/user-1/languageTracks/pt/conversations/conv-1');
    expect(mocks.docPaths).not.toContain('users/user-1/conversations/conv-1');
    expect(mocks.batchSets).toHaveLength(2);
    expect(mocks.batchSets[0].data).toMatchObject({
      role: 'user',
      content: 'Eu quero praticar.',
      replayed: true,
    });
    expect(mocks.batchSets[1].data).toMatchObject({
      role: 'assistant',
      content: 'Claro, vamos praticar.',
      provider: 'glm',
      replayed: true,
      presentationVersion: 1,
      completionStatus: 'complete',
      correction: {
        before: 'Eu quer', after: 'Eu quero', note: 'Concordância', language: 'es',
      },
      suggestions: ['Vamos', 'Outro tema'],
    });
    expect(mocks.deleted).toEqual(['dlq-pt-1']);
    expect(mocks.logWarn).not.toHaveBeenCalledWith(
      'persist-reconcile',
      'legacy_replay_target',
      expect.anything(),
    );
  });

  it('sanitizes a legacy assistant in place when replay remains retryable', async () => {
    mocks.pendingDocs = [pendingDoc('dlq-retry-1', {
      uid: 'user-1',
      convId: 'conv-retry-1',
      language: 'en',
      nativeLanguage: 'es',
      convPatch: { language: 'en', nativeLanguage: 'es' },
      user: { content: 'Please retry.' },
      assistant: {
        content: '<think>private chain</think><speak>Hello<break/>world.</speak> ^^^suggestions: Again | Stop',
        provider: 'glm',
      },
      attempts: 0,
    })];
    mocks.withRetry.mockRejectedValue(new Error('firestore unavailable'));

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/persist-reconcile',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer cron' },
    });

    expect(out.json).toMatchObject({ processed: 1, failed_retryable: 1 });
    const update = mocks.pendingUpdates[0]?.update;
    expect(update?.assistant).toMatchObject({
      content: 'Hello world.',
      suggestions: ['Again', 'Stop'],
    });
    expect(JSON.stringify(update?.assistant)).not.toMatch(/private chain|<think>|<speak>|\^{3,}suggestions/);
  });

  it('archives only a sanitized assistant after a permanent replay failure', async () => {
    mocks.pendingDocs = [pendingDoc('dlq-permanent-1', {
      uid: 'user-1',
      convId: 'conv-permanent-1',
      language: 'en',
      nativeLanguage: 'es',
      convPatch: { language: 'en', nativeLanguage: 'es' },
      user: { content: 'Please retry.' },
      assistant: {
        content: '<reasoning>secret</reasoning><speak>Visible<break/>reply.</speak> ^^^suggestions: Again',
        provider: 'glm',
      },
      attempts: 4,
    })];
    mocks.withRetry.mockRejectedValue(new Error('firestore unavailable'));

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/persist-reconcile',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer cron' },
    });

    expect(out.json).toMatchObject({ processed: 1, failed_permanent: 1 });
    expect(mocks.failureRows[0]?.data.assistant).toMatchObject({
      content: 'Visible reply.',
      suggestions: ['Again'],
    });
    expect(JSON.stringify(mocks.failureRows[0]?.data.assistant))
      .not.toMatch(/secret|<reasoning>|<speak>|\^{3,}suggestions/);
    expect(mocks.deleted).toContain('dlq-permanent-1');
  });

  it('claims an absent replay turn once with the original two-message increments', async () => {
    mocks.pendingDocs = [pendingDoc('dlq-absent-turn-1', {
      uid: 'user-1',
      convId: 'conv-absent-turn-1',
      language: 'en',
      nativeLanguage: 'es',
      turnId: 'turn-absent-1',
      turnStartedAtMs: 1000,
      convPatch: {
        title: 'Hello',
        language: 'en',
        createdAt: 'original-created',
        // Legacy Firestore rows contain resolved numeric transforms.
        messageCount: 2,
      },
      user: { content: 'Hello' },
      assistant: { content: 'Hello back.', provider: 'glm' },
      attempts: 0,
    })];

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/persist-reconcile',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer cron' },
    });

    expect(out.json).toMatchObject({ replayed: 1 });
    expect(mocks.transactionSets.map(({ data }) => data)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: 'Hello',
        createdAt: 'server-time',
        messageCount: { increment: 2 },
      }),
      expect.objectContaining({ turnId: 'turn-absent-1', status: 'complete' }),
    ]));
    expect(mocks.batchSets).toHaveLength(2);
  });

  it('does not reapply creation or increment fields when the replay turn is already complete', async () => {
    mocks.pendingDocs = [pendingDoc('dlq-claimed-turn-1', {
      uid: 'user-1',
      convId: 'conv-claimed-turn-1',
      language: 'en',
      nativeLanguage: 'es',
      turnId: 'turn-claimed-1',
      turnStartedAtMs: 1000,
      source: 'voice',
      convPatch: {
        title: 'Hello',
        language: 'en',
        createdAt: 'original-created',
        updatedAt: 'original-updated',
        messageCount: { increment: 2 },
        voiceTurnCount: { increment: 1 },
      },
      user: { content: 'Hello', source: 'voice' },
      assistant: {
        content: 'Hello back.',
        provider: 'glm',
        source: 'voice',
        voiceSessionId: 'voice-session-1',
      },
      attempts: 0,
    })];
    mocks.transactionGet
      .mockResolvedValueOnce({ exists: true, data: () => ({ title: 'Existing conversation' }) })
      .mockResolvedValueOnce({ exists: true, data: () => ({ status: 'complete' }) });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/persist-reconcile',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer cron' },
    });

    expect(out.json).toMatchObject({ replayed: 1 });
    const conversationUpdate = mocks.transactionSets[0]?.data;
    expect(conversationUpdate).toMatchObject({ title: 'Hello', updatedAt: 'server-time', replayedAt: 'server-time' });
    expect(conversationUpdate).not.toHaveProperty('createdAt');
    expect(conversationUpdate).not.toHaveProperty('messageCount');
    expect(conversationUpdate).not.toHaveProperty('voiceTurnCount');
    expect(mocks.transactionSets.some(({ data }) => data.turnId === 'turn-claimed-1')).toBe(false);
    expect(mocks.batchSets).toHaveLength(2);
  });

  it('reconstructs increments for an existing conversation whose replay turn is absent', async () => {
    mocks.pendingDocs = [pendingDoc('dlq-existing-conv-1', {
      uid: 'user-1',
      convId: 'conv-existing-1',
      language: 'en',
      nativeLanguage: 'es',
      turnId: 'turn-new-in-existing-conv-1',
      turnStartedAtMs: 1000,
      source: 'voice',
      convPatch: { title: 'Hello', language: 'en', source: 'voice' },
      messageCountDelta: 2,
      voiceTurnCountDelta: 1,
      user: { content: 'Hello', source: 'voice' },
      assistant: {
        content: 'Hello back.',
        provider: 'glm',
        source: 'voice',
        voiceSessionId: 'voice-session-2',
      },
      attempts: 0,
    })];
    mocks.transactionGet
      .mockResolvedValueOnce({ exists: true, data: () => ({ title: 'Existing conversation' }) })
      .mockResolvedValueOnce({ exists: false, data: () => ({}) });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/persist-reconcile',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer cron' },
    });

    expect(out.json).toMatchObject({ replayed: 1 });
    const conversationUpdate = mocks.transactionSets[0]?.data;
    expect(conversationUpdate).toMatchObject({
      messageCount: { increment: 2 },
      voiceTurnCount: { increment: 1 },
      updatedAt: 'server-time',
    });
    expect(conversationUpdate).not.toHaveProperty('createdAt');
    expect(mocks.transactionSets.map(({ data }) => data)).toEqual(expect.arrayContaining([
      expect.objectContaining({ turnId: 'turn-new-in-existing-conv-1', status: 'complete' }),
    ]));
  });
});
