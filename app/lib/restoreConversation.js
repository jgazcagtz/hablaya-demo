import { isAllowedLang } from '../../lib/languages.js';
import { HABLAYA_LEVELS } from '../../lib/levels.js';

// The authenticated history endpoint owns ordering, tutor normalization and
// heard-only Voice receipts. Hydrate its canonical messages before mounting.
export async function restoreConversation(params, {
  api, currentUid, getState, updateState, isCurrent = () => true,
} = {}) {
  const cid = String(params?.cid || '');
  if (!cid) return null;
  if (!/^[A-Za-z0-9._:+-]{1,160}$/.test(cid)) throw new Error('invalid_conversation');
  const uid = currentUid();
  const current = () => !!uid && currentUid() === uid && isCurrent();
  if (!current()) throw new Error('stale_conversation_restore');
  const previous = getState();
  if (previous?.conversationId === cid && previous?.messages?.length
    && isAllowedLang(previous.language) && isAllowedLang(previous.nativeLanguage)
    && HABLAYA_LEVELS.includes(previous.level)) {
    return { context: previous, conversation: null };
  }
  const query = new URLSearchParams({ cid, action: 'messages' });
  if (isAllowedLang(params.lang)) query.set('language', params.lang);
  const data = await api(`/api/conversations?${query}`, { method: 'GET' });
  if (!current()) throw new Error('stale_conversation_restore');
  const conversation = data?.conversation;
  if (data?.cid !== cid || conversation?.id !== cid
    || !isAllowedLang(conversation.language) || !isAllowedLang(conversation.nativeLanguage)
    || conversation.language === conversation.nativeLanguage || !HABLAYA_LEVELS.includes(conversation.level)) {
    throw new Error('invalid_conversation');
  }
  const messages = (Array.isArray(data.messages) ? data.messages : [])
    .filter(message => ['user', 'assistant'].includes(message.role) && typeof message.content === 'string'
      && (message.role !== 'assistant' || message.playbackConfirmed !== false))
    .slice(-200).map(message => ({ ...message }));
  if (!messages.length) throw new Error('conversation_unavailable');
  const run = data.practiceRun;
  const activePrompt = run?.practiceRunId && run.practiceRunId === conversation.practiceRunId
    && run.promptId === conversation.promptId && ['started', 'active'].includes(run.status)
    ? { id: run.promptId, practiceRunId: run.practiceRunId, practiceStatus: run.status,
      practiceSurface: run.surface || '', practiceTurnCount: run.turnCount || 0,
      originPracticeId: run.originPracticeId || '', category: run.category || '', skill: run.skill || '',
      completionRule: run.completionRule || null, ...(run.teaching ? { teaching: run.teaching } : {}) }
    : null;
  const context = { language: conversation.language, nativeLanguage: conversation.nativeLanguage,
    level: conversation.level, mode: conversation.mode || 'conversation',
    conversationId: cid, messages, activePrompt };
  updateState(context);
  return { context, conversation: data };
}
