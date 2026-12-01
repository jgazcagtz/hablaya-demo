// Public teaching models, never assessment keys or curriculum authorization.
import { getA0LessonScaffold } from './a0-scaffold.js';

export function beginnerTeaching({ level, language, targetLanguage = language, nativeLanguage, topicId, lessonId = '', lessonKind, step = 'see' } = {}) {
  if (level !== 'A0') return null;
  const match = String(lessonId).match(/^(a0-[a-z-]+)-(core|guided|mission|transfer)$/);
  const scaffold = getA0LessonScaffold({ targetLanguage, nativeLanguage,
    topicId: match?.[1] || topicId || 'a0-greetings', lessonKind: match?.[2] || lessonKind || 'core' });
  if (!scaffold) return null;
  const currentStep = scaffold.steps.find((item) => item.kind === step) || scaffold.steps[0];
  return { revision: scaffold.revision, topicId: scaffold.topicId, lessonId, lessonKind: scaffold.lessonKind,
    targetLanguage, nativeLanguage, objective: scaffold.objective,
    currentPhrase: scaffold.phraseSet.find((phrase) => phrase.target === currentStep.targetText)
      || { id: currentStep.id, target: currentStep.targetText, meaning: currentStep.meaning }, phraseSet: scaffold.phraseSet,
    step: currentStep.kind, instruction: currentStep.instruction,
    helpCue: scaffold.helpCue, estimatedMinutes: scaffold.estimatedMinutes };
}

export function beginnerPromptBlock(teaching, { voice = false } = {}) {
  if (!teaching) return '';
  const nextMove = teaching.step === 'recall'
    ? 'This is a supported recall step: give the native meaning as a cue and wait. Do not show or say the target model until the learner asks for help or struggles. Then reveal it without penalty.'
    : voice ? 'Speak the short target model slowly. Put native meaning in the app support text; never pronounce markup. Wait for the learner.'
      : 'Show the short model and its native meaning. Offer the model as a valid reply. Keep directions in the support language.';
  return `\n\nAuthoritative A0 teaching support (practice only; never award lesson mastery):
Support language: ${teaching.nativeLanguage}. Target language: ${teaching.targetLanguage}.
One practical goal: ${teaching.objective}
Current step: ${teaching.step}. Instruction: ${teaching.instruction}
Current model: ${teaching.currentPhrase.target}. Native meaning: ${teaching.currentPhrase.meaning}.
Keep this phrase and step when changing mode. Model first, give its meaning, offer two taught choices, accept copying or repeating, then change only one word and revisit later.
Accept a relevant single word or copied model. Do not demand a full sentence or a personal story. Help requests and wrong answers mean show the same model again, not advance. Give at most one gentle recast; no grammar terminology, translation quiz, or unrelated question.
${nextMove}`;
}

export function isSupportedBeginnerReply(text, teaching) {
  const normalize = (value) => String(value || '').normalize('NFKC').toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
  const answer = normalize(text);
  if (!answer || !teaching) return false;
  const model = normalize(teaching.currentPhrase.target);
  // Only the current taught model and its meaningful words count. Asking for
  // help or sending arbitrary text must not complete a supported practice run.
  return answer === model || (!answer.includes(' ') && model.split(' ').includes(answer));
}
