// Smart conversation summarizer for long sessions.
//
// Why: api/chat.js sends the last 20 turns as context. Beyond that, the model
// loses track of what the learner has practiced, vocabulary they've already
// seen, and the running thread of the conversation. Hard truncation hurts
// pedagogy badly — a learner asks "use the verb we just covered" and the
// model has no idea which verb.
//
// How: when message history exceeds 20 turns, summarize all turns OLDER than
// the most recent 20 into a compact 150-word recap that explicitly preserves
// (a) topics covered, (b) corrections made, (c) new vocabulary introduced.
// We persist the summary on the conversation doc so subsequent turns reuse
// it for free; only the FIRST overflow turn pays the LLM cost.
//
// Cost: one extra ~300-token LLM call per ~20 turns. At gpt-4.1-mini pricing
// (~$0.10/M input, $0.40/M output) that's ~$0.0001 per overflow event.

import { chatText } from './providers.js';

const RECAP_SYSTEM = [
  'You are a concise tutor-summarizer. Distill the earlier portion of a language-tutoring conversation into a compact recap that the next turn of the same tutor will use as context.',
  'Output a single block of plain prose under 150 words. No bullet lists, no headers.',
  'Always include (in this order, woven into prose):',
  '1. The learner\'s working level and target language if mentioned.',
  '2. Topics already covered.',
  '3. Errors corrected and grammar points explained.',
  '4. New vocabulary introduced (lemmas only, no definitions).',
  '5. Any open thread the next turn should pick up.',
  'Do not invent facts. If a category has no content yet, omit it. Write in the learner\'s native language so it reads naturally as context.',
].join('\n');

// Build a single string transcript from a slice of messages, suitable for
// feeding to a summarizer. We label each turn with its role so the model
// understands who said what.
function transcriptOf(messages) {
  return messages
    .map((m) => `${m.role === 'assistant' ? 'TUTOR' : 'LEARNER'}: ${String(m.content || '').slice(0, 800)}`)
    .join('\n');
}

// Generate a recap of the OLDER turns (everything before the recent N).
// Returns { summary, summaryUpToTurn } where summaryUpToTurn is the index up
// to which the summary covers (callers persist this so we don't re-summarize
// the same range).
//
// `previousSummary` is the last persisted summary if any — when present we
// ask the model to extend it, which prevents drift across multiple overflows.
export async function summarizeEarlier({
  messages,
  recentN = 20,
  previousSummary,
  nativeLanguage = 'es',
  fromTurn = 0,
  targetUpToTurn = null,
  baseTurn = 0,
} = {}) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return null;
  }
  const safeBase = Math.max(0, Number(baseTurn) || 0);
  const defaultTarget = safeBase + Math.max(0, messages.length - recentN);
  const safeTarget = Math.max(safeBase, Number.isFinite(Number(targetUpToTurn))
    ? Number(targetUpToTurn)
    : defaultTarget);
  const safeFrom = Math.max(safeBase, Math.min(safeTarget, Number(fromTurn) || 0));
  const earlier = messages.slice(safeFrom - safeBase, safeTarget - safeBase);
  if (earlier.length === 0) return null;

  const userPrompt = previousSummary
    ? `Existing recap (extend, do not replace):\n${previousSummary}\n\nNew turns to fold into the recap:\n${transcriptOf(earlier)}\n\nWrite the updated recap in the learner's native language code "${nativeLanguage}".`
    : `Earlier turns to summarize:\n${transcriptOf(earlier)}\n\nWrite the recap in the learner's native language code "${nativeLanguage}".`;

  const result = await chatText({
    task: 'chat_background',
    messages: [
      { role: 'system', content: RECAP_SYSTEM },
      { role: 'user',   content: userPrompt },
    ],
    temperature: 0.2,
    maxTokens: 320,
  });
  const summary = String(result?.text || '').trim();
  if (!summary) return null;
  return {
    summary,
    summaryUpToTurn: safeTarget,
    provider: result.provider,
    model: result.model,
  };
}

// Inject a persisted summary into the LLM input as a primer turn.
// This is what api/chat.js calls just before sending messages to the model.
// We lead with a clearly-tagged primer turn that the tutor knows is context,
// not a learner statement.
export function injectSummaryPrimer({ messages, summary, recentN = 20 }) {
  const recent = messages.slice(-recentN);
  if (!summary) return recent;
  const primer = {
    role: 'user',
    content: `[Earlier context — do NOT respond to this turn directly]\n${summary}`,
  };
  return [primer, ...recent];
}
