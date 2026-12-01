import { getPublicPracticeIntent, publicPracticePrompt } from '../../lib/public-practice-registry.js';
import { HABLAYA_LEVELS } from '../../lib/levels.js';
import { getPendingPublicPracticeIntent, markPublicPracticeLaunched } from './publicPracticeIntent.js';

const LANGUAGES = new Set(['en', 'es', 'fr', 'ko', 'de', 'pt', 'it', 'ja', 'zh', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru']);
const validRunId = value => /^practice-[A-Za-z0-9._:-]{1,110}$/.test(value || '');
function validatedContext(context, intent) {
  if (context?.language !== intent.targetLanguage || !LANGUAGES.has(context.nativeLanguage)
    || context.nativeLanguage === context.language || !HABLAYA_LEVELS.includes(context.level)) throw new Error('practice_language_conflict');
  return { language: context.language, nativeLanguage: context.nativeLanguage, level: context.level };
}
function promptFromRun(run, intent, uid) {
  if (!validRunId(run?.practiceRunId) || run.originPracticeId !== intent.id || run.language !== intent.targetLanguage
    || !['voice', 'text'].includes(run.surface) || !['started', 'active', 'completed'].includes(run.status)) throw new Error('invalid_practice_restore');
  return { ...publicPracticePrompt(intent.id, run.language, run.surface), practiceRunId: run.practiceRunId, practiceOwnerUid: uid,
    practiceStatus: run.status, practiceSurface: run.surface, practiceTurnCount: run.turnCount || 0,
    completionRule: run.completionRule };
}

// A refresh restores only an already-consumed, unexpired account-owned intent.
// It never POSTs a start request or trusts URL level/native-language values.
export async function restorePublicPractice(params, { api, currentUid, getState, updateState,
  isCurrent = () => true, intentOptions = {} } = {}) {
  const intent = getPublicPracticeIntent(String(params?.promptId || '').replace(/^public-/, ''));
  if (!intent || params?.promptId !== `public-${intent.id}`) return null;
  const uid = currentUid();
  const current = () => !!uid && currentUid() === uid && isCurrent();
  if (!current()) throw new Error('stale_practice_restore');
  const previous = getState();
  if (previous?.activePrompt?.id === params.promptId && previous.activePrompt.practiceOwnerUid === uid
    && validRunId(previous.activePrompt.practiceRunId)
    && (!params.cid || params.cid === previous.conversationId)) return null;
  const mode = params.mode === 'voice' ? 'voice' : 'text';

  // Saved conversation returns are authenticated history reads, separate from
  // the 24-hour signup intent. The existing next-action policy limits the D7
  // recommendation to eight days; history itself is not a new signup replay.
  if (params.cid) {
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(params.cid)) throw new Error('invalid_practice_conversation');
    const profile = await api('/api/me', { method: 'GET' });
    if (!current()) throw new Error('stale_practice_restore');
    const context = validatedContext({ language: profile.activeTrack?.targetLanguage || profile.activeTargetLanguage || profile.targetLanguage,
      nativeLanguage: profile.activeTrack?.nativeLanguage || profile.nativeLanguage,
      level: profile.activeTrack?.cefrLevel || profile.cefrLevel || profile.level }, intent);
    const query = new URLSearchParams({ cid: params.cid, action: 'messages', language: context.language });
    const conversation = await api(`/api/conversations?${query}`, { method: 'GET' });
    if (!current()) throw new Error('stale_practice_restore');
    if (conversation?.cid !== params.cid || conversation?.conversation?.id !== params.cid
      || conversation.conversation.language !== context.language) throw new Error('invalid_practice_conversation');
    const prompt = promptFromRun(conversation.practiceRun, intent, uid);
    if (conversation.conversation.practiceRunId !== prompt.practiceRunId
      || conversation.conversation.promptId !== prompt.id) throw new Error('invalid_practice_conversation');
    const messages = (Array.isArray(conversation.messages) ? conversation.messages : [])
      .filter(message => ['user', 'assistant'].includes(message.role) && typeof message.content === 'string')
      .slice(-200).map(message => ({ ...message }));
    updateState({ ...context, conversationId: params.cid, messages, activePrompt: prompt });
    return { prompt, context, conversation };
  }

  const pending = getPendingPublicPracticeIntent({ ...intentOptions, includeLaunched: true });
  if (!pending || pending.id !== intent.id || pending.ownerUid !== uid || !validRunId(pending.runId)) throw new Error('stale_practice_restore');
  const query = new URLSearchParams({ practiceRunId: pending.runId, publicPracticeId: intent.id,
    language: pending.targetLanguage, surface: mode });
  const response = await api(`/api/practice-runs?${query}`, { method: 'GET' });
  const latest = getPendingPublicPracticeIntent({ ...intentOptions, includeLaunched: true });
  if (!current() || !latest || latest.id !== pending.id || latest.ownerUid !== uid
    || latest.runId !== pending.runId || latest.launchKey !== pending.launchKey) throw new Error('stale_practice_restore');
  const run = response?.run;
  if (response?.requestedPracticeRunId !== pending.runId || run?.surface !== mode
    || (run.practiceRunId !== pending.runId && response.restoredFromActiveMode !== true)) throw new Error('invalid_practice_restore');
  const context = validatedContext(response.context, intent);
  const prompt = promptFromRun(run, intent, uid);
  if (!markPublicPracticeLaunched(run.practiceRunId, { uid, ...intentOptions })) throw new Error('stale_practice_restore');
  // A URL without cid cannot claim unrelated process-local conversation state.
  // This matches the initial launch boundary while preserving the existing run.
  updateState({ ...context, conversationId: null, messages: [], activePrompt: prompt });
  return { prompt, context, conversation: null };
}

// UI-independent launch boundary, also used to test authentication and delayed
// responses without invoking a real learner account or provider.
export async function launchPublicPractice({ id, mode, uid, profile }, {
  api, currentUid, isCurrent = () => true, intentOptions = {},
} = {}) {
  const current = () => currentUid() === uid && isCurrent();
  const pending = getPendingPublicPracticeIntent(intentOptions);
  if (!current() || !pending || pending.id !== id || pending.ownerUid !== uid
    || !['text', 'voice'].includes(mode)) throw new Error('stale_practice_intent');
  const target = profile.activeTrack?.targetLanguage || profile.activeTargetLanguage || profile.targetLanguage;
  const nativeLanguage = profile.activeTrack?.nativeLanguage || profile.nativeLanguage;
  if (target !== pending.targetLanguage || !nativeLanguage || nativeLanguage === target) {
    throw new Error('practice_language_conflict');
  }
  const response = await api('/api/practice-runs', { method: 'POST', body: {
    action: 'start', publicPracticeId: pending.id, launchKey: pending.launchKey,
    language: target, surface: mode,
  } });
  const latest = getPendingPublicPracticeIntent(intentOptions);
  if (!current() || !latest || latest.id !== id || latest.launchKey !== pending.launchKey || latest.ownerUid !== uid) {
    throw new Error('stale_practice_response');
  }
  const run = response?.run;
  if (!/^practice-[a-zA-Z0-9._:-]{1,110}$/.test(run?.practiceRunId || '')
    || run.originPracticeId !== id || run.language !== target || run.surface !== mode
    || !HABLAYA_LEVELS.includes(run.level)
    || !['started', 'active', 'completed', 'abandoned', 'superseded'].includes(run.status)) throw new Error('invalid_practice_run');
  const runNative = run.nativeLanguage || nativeLanguage;
  if (runNative === target) throw new Error('practice_language_conflict');
  if (!markPublicPracticeLaunched(run.practiceRunId, { uid, ...intentOptions })) throw new Error('stale_practice_response');
  return {
    run, language: target, nativeLanguage: runNative,
    closed: ['completed', 'abandoned', 'superseded'].includes(run.status),
    prompt: { ...publicPracticePrompt(id, target, mode), practiceRunId: run.practiceRunId, practiceOwnerUid: uid,
      practiceStatus: run.status, practiceSurface: run.surface, completionRule: run.completionRule },
  };
}

// An explicit Talk mode switch keeps the conversation, but needs an exercise
// binding whose completion rule and feedback match the newly selected mode.
export async function rebindPublicPracticeMode(mode, {
  api, currentUid, getState, updateState, isCurrent = () => true, intentOptions = {},
} = {}) {
  const previous = getState();
  const prompt = previous?.activePrompt;
  const intent = getPublicPracticeIntent(prompt?.originPracticeId);
  if (!intent || !prompt.practiceRunId || !['text', 'voice'].includes(prompt.practiceSurface)
    || prompt.practiceSurface === mode) return null;
  const uid = currentUid();
  if (!uid || (prompt.practiceOwnerUid && prompt.practiceOwnerUid !== uid)
    || !['text', 'voice'].includes(mode) || !isCurrent()) throw new Error('stale_practice_mode');
  const response = await api('/api/practice-runs', { method: 'POST', body: {
    action: 'start', publicPracticeId: intent.id,
    launchKey: `mode-${prompt.practiceRunId}`,
    language: previous.language, surface: mode,
  } });
  if (currentUid() !== uid || !isCurrent() || getState()?.activePrompt?.practiceRunId !== prompt.practiceRunId) {
    throw new Error('stale_practice_mode');
  }
  const run = response?.run;
  if (!/^practice-[A-Za-z0-9._:-]{1,110}$/.test(run?.practiceRunId || '')
    || run.originPracticeId !== intent.id || run.language !== previous.language || run.surface !== mode
    || !HABLAYA_LEVELS.includes(run.level) || !['started', 'active'].includes(run.status)) {
    throw new Error('invalid_practice_mode_run');
  }
  const nativeLanguage = run.nativeLanguage || previous.nativeLanguage;
  if (!nativeLanguage || nativeLanguage === run.language) throw new Error('practice_language_conflict');
  const next = { ...publicPracticePrompt(intent.id, run.language, mode),
    practiceRunId: run.practiceRunId, practiceOwnerUid: uid, practiceStatus: run.status,
    practiceSurface: run.surface, completionRule: run.completionRule };
  const stored = getPendingPublicPracticeIntent({ ...intentOptions, includeLaunched: true });
  if (stored?.id === intent.id && stored.ownerUid === uid) {
    // Retain the original capturedAt/launchKey, but remember the latest mode's
    // existing run so a hard refresh does not recover the superseded binding.
    markPublicPracticeLaunched(run.practiceRunId, { uid, ...intentOptions });
  }
  // No reset: messages, conversationId, and persona remain intact.
  updateState({ activePrompt: next, level: run.level, nativeLanguage });
  return next;
}
