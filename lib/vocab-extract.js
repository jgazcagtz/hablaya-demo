// Server-side vocab extraction. Given a learner/tutor turn, ask the cheapest
// LLM provider to identify a few vocabulary words or short phrases worth saving.
// Used by api/chat.js after each user turn (best-effort, fire-and-forget).

import { chatText } from './providers.js';

const SYSTEM_PROMPT = `You are a vocabulary extractor for language learners. Given recent learner and tutor snippets from a target-language practice conversation, identify up to 5 vocabulary items worth remembering (single words or short fixed phrases).

Prioritize useful target-language words or phrases that appeared in either the learner text or the tutor reply. Include short A0/Basic survival phrases when they are meaningful. Skip very common function words (articles, basic prepositions, "is/are/the/a/of"), names, and native-language filler.

Output ONLY a JSON object with this exact shape, nothing else:
{"words":[{"lemma":"...","partOfSpeech":"noun|verb|adjective|adverb|phrase","exampleSentence":"...","nativeTranslation":"...","sourceRole":"learner|tutor|mixed","sourceTextSnippet":"..."}]}

If no good vocabulary candidates exist, return {"words":[]}.`;

function usefulText(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const signal = text.replace(/[^\p{L}\p{N}]+/gu, '');
  return signal.length >= 2 ? text : '';
}

/**
 * Extract vocab candidates from a chat or voice turn. Best-effort, never throws upstream.
 * @param {{ text?: string, assistantText?: string, language: string, nativeLanguage: string, level?: string, source?: string }} args
 * @returns {Promise<Array<{lemma, partOfSpeech, exampleSentence, nativeTranslation, sourceRole, sourceTextSnippet}>>}
 */
export async function extractVocab({ text, assistantText = '', language, nativeLanguage, level = '', source = 'chat' }) {
  const learner = usefulText(text);
  const tutor = usefulText(assistantText);
  if (!learner && !tutor) return [];
  const userPrompt = [
    `Target language: ${language}`,
    `Native language: ${nativeLanguage}`,
    `Learner level: ${level || 'unknown'}`,
    `Conversation source: ${source || 'chat'}`,
    learner ? `Learner text: ${learner}` : 'Learner text: ',
    tutor ? `Tutor reply: ${tutor}` : 'Tutor reply: ',
    '',
    'Return the JSON.',
  ].join('\n');

  try {
    const out = await chatText({
      task: 'chat_background',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user',   content: userPrompt },
      ],
      maxTokens: 320,
    });
    if (!out?.text) return [];
    // Extract JSON from possibly-noisy output.
    const match = out.text.match(/\{[\s\S]*\}/);
    if (!match) return [];
    const parsed = JSON.parse(match[0]);
    const words = Array.isArray(parsed?.words) ? parsed.words : [];
    return words.slice(0, 5).filter((w) => w?.lemma && typeof w.lemma === 'string');
  } catch (e) {
    return [];
  }
}
