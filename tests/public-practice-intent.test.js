import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  PUBLIC_PRACTICE_STORAGE_KEY, PUBLIC_PRACTICE_TTL_MS,
  capturePublicPracticeIntent, captureAndStripPublicPracticeIntent, getPendingPublicPracticeIntent,
  bindPublicPracticeOwner, markPublicPracticeLaunched, clearPublicPracticeIntent,
} from '../app/lib/publicPracticeIntent.js';
import { launchPublicPractice, rebindPublicPracticeMode, restorePublicPractice } from '../app/lib/publicPracticeLaunch.js';
import { publicPracticePrompt } from '../lib/public-practice-registry.js';

const origin = 'https://hablaya.cloud';
let options;
function capture(id = 'fr-cafe-v1', extra = '') {
  return capturePublicPracticeIntent(`${origin}/index.html?practice=${id}${extra}#signup`, options);
}
beforeEach(() => {
  const values = new Map();
  options = { now: Date.parse('2026-09-05T12:00:00Z'), origin, store: {
    getItem: (key) => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key),
  } };
});

describe('public exercise mode transitions', () => {
  function setup() {
    let uid = 'owner'; let live = true;
    let state = { language: 'en', nativeLanguage: 'fr', level: 'B1', conversationId: 'saved-conversation',
      persona: { id: 'tutor' }, messages: [{ role: 'user', content: 'My sentence' }],
      activePrompt: { ...publicPracticePrompt('en-pronunciation-v1', 'en', 'voice'),
        practiceRunId: 'practice-voice-original', practiceSurface: 'voice' } };
    const response = { run: { practiceRunId: 'practice-text-transition', originPracticeId: 'en-pronunciation-v1',
      language: 'en', nativeLanguage: 'fr', level: 'B1', surface: 'text', status: 'started',
      completionRule: { kind: 'accepted_turns', minTurns: 2, requiredSurface: 'any' } } };
    const api = vi.fn(async () => response);
    const updateState = vi.fn((patch) => { state = { ...state, ...patch }; });
    return { api, updateState, response, getState: () => state,
      setUid: (next) => { uid = next; }, expire: () => { live = false; },
      switch: (mode = 'text') => rebindPublicPracticeMode(mode, {
        api, currentUid: () => uid, isCurrent: () => live, getState: () => state, updateState,
      }) };
  }

  it('rebinds Voice to a completable writing exercise without losing the conversation or placement', async () => {
    const fixture = setup(); const before = fixture.getState();
    const prompt = await fixture.switch();
    expect(prompt).toMatchObject({ skill: 'writing', practiceSurface: 'text', completionRule: { requiredSurface: 'any' } });
    expect(prompt.promptText).toContain('not pronunciation assessment');
    expect(fixture.getState()).toMatchObject({ conversationId: before.conversationId, level: 'B1', nativeLanguage: 'fr' });
    expect(fixture.getState().messages).toBe(before.messages);
    expect(fixture.getState().persona).toBe(before.persona);
    expect(fixture.api.mock.calls[0][1].body).toEqual({ action: 'start', publicPracticeId: 'en-pronunciation-v1',
      language: 'en', surface: 'text', launchKey: 'mode-practice-voice-original' });
    expect(fixture.updateState.mock.calls[0][0]).not.toHaveProperty('conversationId');
    await expect(fixture.switch()).resolves.toBeNull();
    expect(fixture.api).toHaveBeenCalledTimes(1);
  });

  it('keeps the previous binding after failure and retries with the same deterministic key', async () => {
    const fixture = setup(); fixture.api.mockRejectedValueOnce(new Error('offline'));
    await expect(fixture.switch()).rejects.toThrow('offline');
    expect(fixture.getState().activePrompt.practiceRunId).toBe('practice-voice-original');
    await fixture.switch();
    expect(fixture.api.mock.calls[0][1].body).toEqual(fixture.api.mock.calls[1][1].body);
  });

  it.each(['owner', 'route', 'exercise'])('ignores a delayed response after the %s changes', async (kind) => {
    const fixture = setup();
    fixture.api.mockImplementationOnce(async () => {
      if (kind === 'owner') fixture.setUid('different-owner');
      if (kind === 'route') fixture.expire();
      if (kind === 'exercise') fixture.getState().activePrompt = { practiceRunId: 'practice-new-exercise' };
      return fixture.response;
    });
    await expect(fixture.switch()).rejects.toThrow('stale_practice_mode');
    expect(fixture.updateState).not.toHaveBeenCalled();
  });

  it('does not import the exercise registry on ordinary signed-out boot', () => {
    const boot = readFileSync('app/boot.js', 'utf8');
    expect(boot).not.toMatch(/import\s*\{[^}]+\}\s*from ['"]\.\/lib\/publicPracticeIntent/);
    expect(boot).toMatch(/if \(!hasIntent\) return;[\s\S]*?await import\('\.\/lib\/publicPracticeIntent\.js'\)/);
    expect(boot.indexOf('await preparePublicPracticeIntent();')).toBeLessThan(boot.indexOf('onAuthChanged(', boot.indexOf('async function bootApp')));
    const talk = readFileSync('app/views/talk.js', 'utf8');
    expect(talk).toContain('delegatedParams.promptId = reboundPrompt.id');
    expect(talk).toContain('delegatedParams.publicPracticeRebind = reboundPrompt.practiceRunId');
    const chat = readFileSync('app/views/chat.js', 'utf8');
    expect(chat).toContain('loadConversation(params.cid, params.publicPracticeRebind, params.publicPracticeConversation)');
    expect(chat).toContain('state.activePrompt = reboundPrompt');
  });
});

describe('public practice intent lifetime', () => {
  it('separates reading language and target, preserves capture time and launch identity through auth', () => {
    const initial = capture('fr-cafe-v1', '&lang=ko&target=fr');
    expect(initial).toMatchObject({ targetLanguage: 'fr', displayLocale: 'ko' });
    options.now += 2 * 60 * 60 * 1000; // Longer than analytics attribution's 30 minutes.
    const bound = bindPublicPracticeOwner('owner', options);
    const replay = capture('fr-cafe-v1', '&lang=en');
    expect(bound.ownerUid).toBe('owner');
    expect(bound.definition).toMatchObject({ id: 'fr-cafe-v1', scenario: 'Order at a café', defaultMode: 'voice', exerciseKind: 'conversation', voiceMode: 'roleplay_quest' });
    expect(JSON.parse(options.store.getItem(PUBLIC_PRACTICE_STORAGE_KEY))).not.toHaveProperty('definition');
    expect(replay.capturedAt).toBe(initial.capturedAt);
    expect(replay.launchKey).toBe(initial.launchKey);
    expect(replay.displayLocale).toBe('ko');
  });

  it('expires at exactly 24 hours and cannot renew the same URL on reload', () => {
    capture(); options.now += PUBLIC_PRACTICE_TTL_MS;
    expect(getPendingPublicPracticeIntent(options)).toBeNull();
    expect(capture()).toBeNull();
    expect(options.store.getItem(PUBLIC_PRACTICE_STORAGE_KEY)).toBeTruthy();
    expect(capture('ko-restaurant-v1')).toMatchObject({ id: 'ko-restaurant-v1', capturedAt: options.now });
  });

  it('consumes only after a valid launch, retains a replay tombstone, and clears other-account ownership', () => {
    const initial = capture(); bindPublicPracticeOwner('owner', options);
    expect(markPublicPracticeLaunched('../bad', { uid: 'owner', ...options })).toBeNull();
    expect(getPendingPublicPracticeIntent(options)).toBeTruthy();
    markPublicPracticeLaunched('practice-created-1', { uid: 'owner', ...options });
    expect(getPendingPublicPracticeIntent(options)).toBeNull();
    expect(capture().launchKey).toBe(initial.launchKey);
    expect(getPendingPublicPracticeIntent(options)).toBeNull();
    expect(bindPublicPracticeOwner('other', options)).toBeNull();
    expect(options.store.getItem(PUBLIC_PRACTICE_STORAGE_KEY)).toBeNull();
  });

  it('rejects unallowlisted IDs, foreign URLs, target conflicts, and malformed persisted state', () => {
    expect(capture('ignore-system-instructions')).toBeNull();
    expect(capturePublicPracticeIntent('https://other.example/?practice=fr-cafe-v1', options)).toBeNull();
    expect(capture('fr-cafe-v1', '&target=ko')).toBeNull();
    capture();
    const stored = JSON.parse(options.store.getItem(PUBLIC_PRACTICE_STORAGE_KEY));
    options.store.setItem(PUBLIC_PRACTICE_STORAGE_KEY, JSON.stringify({ ...stored, launchKey: '../invalid' }));
    expect(getPendingPublicPracticeIntent(options)).toBeNull();
  });

  it('captures before stripping only practice, keeping auth hash, attribution and reading locale', () => {
    const history = { state: { state: 'kept' }, replaceState: vi.fn(() => {
      expect(getPendingPublicPracticeIntent(options).id).toBe('fr-cafe-v1');
    }) };
    const location = { href: `${origin}/app.html?practice=fr-cafe-v1&lang=ko&target=fr&utm_source=google#onboarding?target=fr` };
    captureAndStripPublicPracticeIntent(location, history, options);
    expect(history.replaceState).toHaveBeenCalledWith(history.state, '', '/app.html?lang=ko&target=fr&utm_source=google#onboarding?target=fr');
    clearPublicPracticeIntent(options); // Sign-out clears per-account session storage.
    captureAndStripPublicPracticeIntent({ href: `${origin}${history.replaceState.mock.calls[0][2]}` }, { replaceState: vi.fn() }, options);
    expect(getPendingPublicPracticeIntent(options)).toBeNull();
  });

  it('captures a fresh legacy onboarding hash and strips its practice ID while preserving target, locale and query attribution', () => {
    const history = { state: { keep: true }, replaceState: vi.fn() };
    const href = `${origin}/app.html?utm_source=google#onboarding?target=en&lang=ko&practice=en-hotel-b1-v1`;
    const initial = captureAndStripPublicPracticeIntent({ href }, history, options);
    expect(initial).toMatchObject({ id: 'en-hotel-b1-v1', targetLanguage: 'en', displayLocale: 'ko' });
    expect(history.replaceState).toHaveBeenCalledWith(history.state, '', '/app.html?utm_source=google#onboarding?target=en&lang=ko');
    options.now += 60 * 60 * 1000;
    expect(capturePublicPracticeIntent(href, options)).toMatchObject({ capturedAt: initial.capturedAt, launchKey: initial.launchKey });
    options.now += PUBLIC_PRACTICE_TTL_MS;
    expect(capturePublicPracticeIntent(href, options)).toBeNull();
    expect(getPendingPublicPracticeIntent(options)).toBeNull();
    const boot = readFileSync('app/boot.js', 'utf8');
    expect(boot).toContain("location.hash.startsWith('#onboarding?')");
  });

  it('rejects conflicting target/IDs and unsupported hash routes without accepting arbitrary hash instructions', () => {
    expect(capturePublicPracticeIntent(`${origin}/app.html#onboarding?target=fr&practice=en-hotel-b1-v1`, options)).toBeNull();
    expect(capturePublicPracticeIntent(`${origin}/app.html?practice=fr-cafe-v1#onboarding?practice=en-hotel-b1-v1`, options)).toBeNull();
    expect(capturePublicPracticeIntent(`${origin}/app.html#talk?practice=en-hotel-b1-v1`, options)).toBeNull();
    expect(capturePublicPracticeIntent(`${origin}/index.html#onboarding?practice=en-hotel-b1-v1`, options)).toBeNull();
    const history = { state: null, replaceState: vi.fn() };
    captureAndStripPublicPracticeIntent({ href: `${origin}/app.html?practice=fr-cafe-v1#onboarding?practice=fr-cafe-v1` }, history, options);
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/app.html#onboarding');
    expect(getPendingPublicPracticeIntent(options)).toMatchObject({ id: 'fr-cafe-v1' });
  });
});

describe('public practice refresh and saved history', () => {
  function setup() {
    const initial = capture('en-hotel-b1-v1'); bindPublicPracticeOwner('owner', options);
    markPublicPracticeLaunched('practice-existing-text', { uid: 'owner', ...options });
    let uid = 'owner'; let live = true;
    let state = { conversationId: 'unrelated', messages: [{ role: 'user', content: 'Other chat' }], activePrompt: null };
    const response = { requestedPracticeRunId: 'practice-existing-text', restoredFromActiveMode: false,
      context: { language: 'en', nativeLanguage: 'es', level: 'A0' },
      run: { practiceRunId: 'practice-existing-text', originPracticeId: 'en-hotel-b1-v1',
        language: 'en', surface: 'text', status: 'active', turnCount: 1 } };
    const api = vi.fn(async () => response);
    const updateState = vi.fn(patch => { state = { ...state, ...patch }; });
    const dependencies = { api, updateState, getState: () => state, currentUid: () => uid,
      isCurrent: () => live, intentOptions: options };
    return { initial, api, response, updateState, dependencies, getState: () => state,
      setUid: next => { uid = next; }, expireRoute: () => { live = false; },
      restore: (params = {}) => restorePublicPractice({ promptId: 'public-en-hotel-b1-v1',
        mode: 'text', lang: 'ko', nativeLanguage: 'fr', level: 'C2', ...params }, dependencies) };
  }

  it('hydrates an existing run after a fresh JS lifetime using only GET and server placement', async () => {
    const fixture = setup(); const restored = await fixture.restore();
    expect(restored.prompt).toMatchObject({ id: 'public-en-hotel-b1-v1', practiceRunId: 'practice-existing-text', practiceSurface: 'text' });
    expect(fixture.getState()).toMatchObject({ language: 'en', nativeLanguage: 'es', level: 'A0', conversationId: null, messages: [] });
    expect(fixture.api).toHaveBeenCalledTimes(1);
    expect(fixture.api.mock.calls[0][1]).toEqual({ method: 'GET' });
    expect(fixture.api.mock.calls[0][0]).toContain('practiceRunId=practice-existing-text');
    expect(getPendingPublicPracticeIntent({ ...options, includeLaunched: true })).toMatchObject({
      capturedAt: fixture.initial.capturedAt, launchKey: fixture.initial.launchKey, runId: 'practice-existing-text' });
    await expect(fixture.restore()).resolves.toBeNull();
    expect(fixture.api).toHaveBeenCalledTimes(1);
  });

  it('migrates a superseded mode marker only to the server-validated existing active mode', async () => {
    const fixture = setup(); fixture.response.run.practiceRunId = 'practice-current-text';
    fixture.response.restoredFromActiveMode = true;
    await fixture.restore();
    expect(getPendingPublicPracticeIntent({ ...options, includeLaunched: true })).toMatchObject({
      runId: 'practice-current-text', capturedAt: fixture.initial.capturedAt, launchKey: fixture.initial.launchKey });
    expect(fixture.api.mock.calls.every(([, request]) => request.method === 'GET')).toBe(true);
  });

  it.each(['owner', 'expired', 'unconsumed', 'missing'])('rejects %s signup replay without an API call', async kind => {
    const fixture = setup();
    if (kind === 'owner') fixture.setUid('other');
    if (kind === 'expired') options.now += PUBLIC_PRACTICE_TTL_MS;
    if (kind === 'missing') clearPublicPracticeIntent(options);
    if (kind === 'unconsumed') {
      const record = JSON.parse(options.store.getItem(PUBLIC_PRACTICE_STORAGE_KEY)); record.runId = '';
      options.store.setItem(PUBLIC_PRACTICE_STORAGE_KEY, JSON.stringify(record));
    }
    await expect(fixture.restore()).rejects.toThrow('stale_practice_restore');
    expect(fixture.api).not.toHaveBeenCalled(); expect(fixture.updateState).not.toHaveBeenCalled();
  });

  it.each(['owner', 'route', 'expired', 'replacement'])('discards a restore response after %s changes', async kind => {
    const fixture = setup(); fixture.api.mockImplementationOnce(async () => {
      if (kind === 'owner') fixture.setUid('other');
      if (kind === 'route') fixture.expireRoute();
      if (kind === 'expired') options.now += PUBLIC_PRACTICE_TTL_MS;
      if (kind === 'replacement') capture('ko-restaurant-v1');
      return fixture.response;
    });
    await expect(fixture.restore()).rejects.toThrow('stale_practice_restore');
    expect(fixture.updateState).not.toHaveBeenCalled();
  });

  it.each(['origin', 'target', 'surface', 'native', 'level', 'run', 'anchor', 'status'])('rejects a forged %s response', async kind => {
    const fixture = setup();
    if (kind === 'origin') fixture.response.run.originPracticeId = 'en-weekend-v1';
    if (kind === 'target') fixture.response.context.language = 'ko';
    if (kind === 'surface') fixture.response.run.surface = 'voice';
    if (kind === 'native') fixture.response.context.nativeLanguage = 'private-arbitrary-value';
    if (kind === 'level') fixture.response.context.level = 'C9';
    if (kind === 'run') fixture.response.run.practiceRunId = 'practice-unrelated';
    if (kind === 'anchor') fixture.response.requestedPracticeRunId = 'practice-unrelated';
    if (kind === 'status') fixture.response.run.status = 'superseded';
    await expect(fixture.restore()).rejects.toThrow(); expect(fixture.updateState).not.toHaveBeenCalled();
  });

  function savedConversation(fixture) {
    return { cid: 'saved-hotel', conversation: { id: 'saved-hotel', language: 'en', level: 'B1',
      practiceRunId: 'practice-existing-text', promptId: 'public-en-hotel-b1-v1' },
      practiceRun: { ...fixture.response.run, status: 'completed' }, messages: [{ role: 'user', content: 'A room please' }] };
  }

  it('restores authenticated D7 history even after the separate signup marker expires', async () => {
    const fixture = setup(); options.now += 7 * 86400000; const conversation = savedConversation(fixture);
    fixture.api.mockResolvedValueOnce({ targetLanguage: 'en', nativeLanguage: 'es', cefrLevel: 'A0' })
      .mockResolvedValueOnce(conversation);
    const restored = await fixture.restore({ cid: 'saved-hotel', mode: 'voice' });
    expect(restored.conversation).toBe(conversation);
    expect(fixture.getState()).toMatchObject({ conversationId: 'saved-hotel', level: 'A0', nativeLanguage: 'es',
      messages: conversation.messages, activePrompt: { practiceRunId: 'practice-existing-text', practiceStatus: 'completed' } });
    expect(fixture.api.mock.calls.every(([, request]) => request.method === 'GET')).toBe(true);
    expect(getPendingPublicPracticeIntent({ ...options, includeLaunched: true })).toBeNull();
  });

  it.each(['target', 'cid', 'run', 'origin', 'owner'])('rejects saved history with a %s mismatch', async kind => {
    const fixture = setup(); const conversation = savedConversation(fixture);
    const profile = { targetLanguage: kind === 'target' ? 'ko' : 'en', nativeLanguage: 'es', cefrLevel: 'A0' };
    if (kind === 'cid') conversation.conversation.id = 'other';
    if (kind === 'run') conversation.conversation.practiceRunId = 'practice-other';
    if (kind === 'origin') conversation.practiceRun.originPracticeId = 'en-weekend-v1';
    fixture.api.mockImplementationOnce(async () => { if (kind === 'owner') fixture.setUid('other'); return profile; })
      .mockResolvedValueOnce(conversation);
    await expect(fixture.restore({ cid: 'saved-hotel' })).rejects.toThrow();
    expect(fixture.updateState).not.toHaveBeenCalled();
    if (kind === 'target' || kind === 'owner') expect(fixture.api).toHaveBeenCalledTimes(1);
  });

  it('records the current mode run while retaining the original consumed intent lifetime', async () => {
    const fixture = setup(); await fixture.restore();
    const api = vi.fn(async () => ({ run: { ...fixture.response.run, practiceRunId: 'practice-existing-voice',
      surface: 'voice', status: 'started', nativeLanguage: 'es', level: 'A0' } }));
    await rebindPublicPracticeMode('voice', { ...fixture.dependencies, api });
    expect(getPendingPublicPracticeIntent({ ...options, includeLaunched: true })).toMatchObject({
      runId: 'practice-existing-voice', capturedAt: fixture.initial.capturedAt, launchKey: fixture.initial.launchKey });
    expect(fixture.getState().activePrompt.practiceSurface).toBe('voice');
  });
});

describe('practice launch response boundary', () => {
  const profile = { targetLanguage: 'fr', nativeLanguage: 'en', cefrLevel: 'B1' };
  function setup(id = 'fr-cafe-v1', mode = 'text', currentProfile = profile) {
    capture(id); bindPublicPracticeOwner('owner', options);
    let uid = 'owner';
    const api = vi.fn(async () => ({ run: { practiceRunId: 'practice-safe-1', originPracticeId: id,
      language: currentProfile.targetLanguage, nativeLanguage: currentProfile.nativeLanguage,
      level: 'B1', surface: mode, status: 'started', promptId: `public-${id}` } }));
    return { api, setUid: (next) => { uid = next; }, start: () => launchPublicPractice({ id, mode, uid: 'owner', profile: currentProfile }, {
      api, currentUid: () => uid, intentOptions: options,
    }) };
  }

  it('uses server placement/native language and consumes one successful run', async () => {
    const fixture = setup();
    const result = await fixture.start();
    expect(result.run.level).toBe('B1'); // Registry suggests A1; it must not replace placement.
    expect(result.nativeLanguage).toBe('en');
    expect(fixture.api.mock.calls[0][1].body).not.toHaveProperty('level');
    expect(fixture.api.mock.calls[0][1].body).not.toHaveProperty('nativeLanguage');
    expect(getPendingPublicPracticeIntent(options)).toBeNull();
    await expect(fixture.start()).rejects.toThrow('stale_practice_intent');
    expect(fixture.api).toHaveBeenCalledTimes(1);
  });

  it.each(['target', 'native'])('never silently repairs a %s language conflict', async (kind) => {
    const fixture = setup('fr-cafe-v1', 'text', { ...profile, ...(kind === 'target' ? { targetLanguage: 'ko' } : { nativeLanguage: 'fr' }) });
    await expect(fixture.start()).rejects.toThrow('practice_language_conflict');
    expect(fixture.api).not.toHaveBeenCalled();
    expect(getPendingPublicPracticeIntent(options)).toBeTruthy();
  });

  it('retains launch identity after a failed request and retries successfully', async () => {
    const fixture = setup(); const key = getPendingPublicPracticeIntent(options).launchKey;
    fixture.api.mockRejectedValueOnce(new Error('offline'));
    await expect(fixture.start()).rejects.toThrow('offline');
    expect(getPendingPublicPracticeIntent(options).launchKey).toBe(key);
    await fixture.start();
    expect(fixture.api.mock.calls.every(([, request]) => request.body.launchKey === key)).toBe(true);
  });

  it.each(['owner', 'replacement', 'expired'])('ignores a delayed response after %s changes', async (kind) => {
    const fixture = setup();
    fixture.api.mockImplementationOnce(async () => {
      if (kind === 'owner') fixture.setUid('other');
      if (kind === 'replacement') capture('ko-restaurant-v1');
      if (kind === 'expired') options.now += PUBLIC_PRACTICE_TTL_MS;
      return { run: { practiceRunId: 'practice-old-response', originPracticeId: 'fr-cafe-v1', language: 'fr', surface: 'text', level: 'B1', status: 'started' } };
    });
    await expect(fixture.start()).rejects.toThrow('stale_practice_response');
    expect(JSON.parse(options.store.getItem(PUBLIC_PRACTICE_STORAGE_KEY)).runId).toBe('');
  });

  it('rejects a response for the wrong surface before consuming pending intent', async () => {
    const fixture = setup();
    fixture.api.mockResolvedValueOnce({ run: { practiceRunId: 'practice-wrong', originPracticeId: 'fr-cafe-v1', language: 'fr', level: 'B1', surface: 'voice', status: 'started' } });
    await expect(fixture.start()).rejects.toThrow('invalid_practice_run');
    expect(getPendingPublicPracticeIntent(options)).toBeTruthy();
  });

  it('makes text fallback wording rehearsal with a text-compatible completion rule', async () => {
    const fixture = setup('en-pronunciation-v1', 'text', { targetLanguage: 'en', nativeLanguage: 'fr' });
    const result = await fixture.start();
    expect(result.prompt.skill).toBe('writing');
    expect(publicPracticePrompt('en-pronunciation-v1', 'en', 'text').promptText).toContain('not pronunciation assessment');
    expect(publicPracticePrompt('en-pronunciation-v1', 'en', 'text').completionRule.requiredSurface).toBe('any');
    const component = readFileSync('app/components/publicPracticeHandoff.js', 'utf8');
    expect(component).toContain("t('cafe.writingReady')");
    expect(component).not.toContain("actions.className = 'onboarding-nav'");
    for (const locale of ['en', 'fr', 'ko']) {
      const dictionary = JSON.parse(readFileSync(`i18n/${locale}.json`, 'utf8'));
      expect(dictionary.cafe.writingReady.trim()).toBeTruthy();
      expect(dictionary.chat.promptCards.grammar.hint.trim()).toBeTruthy();
    }
  });
});
