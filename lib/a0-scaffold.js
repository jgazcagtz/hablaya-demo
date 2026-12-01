// One beginner teaching contract shared by the course, Chat, and Voice.
// Counts and timings are product design limits, not CEFR certification claims.
export const A0_CONTENT_REVISION = 'a0-supported-2026-09-12';

export const A0_TOPIC_ORDER = Object.freeze([
  'a0-greetings', 'a0-sounds-script', 'a0-survival-phrases',
  'a0-numbers-time', 'a0-cafe-basics', 'a0-directions-help',
]);

const TOPICS = {
  'a0-greetings': {
    title: { en: 'Hello and goodbye', es: 'Hola y adiós' },
    objective: { en: 'I can say hello and goodbye with help.', es: 'Puedo saludar y despedirme con ayuda.' },
    phrases: [['Hello.', 'Hola.'], ['Goodbye.', 'Adiós.'], ['Good morning.', 'Buenos días.'], ['Please.', 'Por favor.'], ['Thank you.', 'Gracias.']],
  },
  'a0-sounds-script': {
    title: { en: 'My name', es: 'Mi nombre' },
    objective: { en: 'I can say my name and copy its letters.', es: 'Puedo decir mi nombre y copiar sus letras.' },
    phrases: [["I'm Ana.", 'Soy Ana.'], ['Ana.', 'Ana.'], ['A.', 'A.'], ['My name is Ana.', 'Me llamo Ana.'], ['Please repeat.', 'Repite, por favor.']],
  },
  'a0-survival-phrases': {
    title: { en: 'Help, please', es: 'Ayuda, por favor' },
    objective: { en: 'I can ask for help or repetition.', es: 'Puedo pedir ayuda o una repetición.' },
    phrases: [['Help, please.', 'Ayuda, por favor.'], ["I don't understand.", 'No entiendo.'], ['Please repeat.', 'Repite, por favor.'], ['Yes.', 'Sí.'], ['No.', 'No.'], ['Slowly, please.', 'Despacio, por favor.']],
  },
  'a0-numbers-time': {
    title: { en: 'One, two, three', es: 'Uno, dos, tres' },
    objective: { en: 'I can recognize one, two, and three.', es: 'Puedo reconocer uno, dos y tres.' },
    phrases: [['One.', 'Uno.'], ['Two.', 'Dos.'], ['Three.', 'Tres.'], ['Today.', 'Hoy.'], ['At three.', 'A las tres.']],
  },
  'a0-cafe-basics': {
    title: { en: 'Water, please', es: 'Agua, por favor' },
    objective: { en: 'I can ask for one drink with help.', es: 'Puedo pedir una bebida con ayuda.' },
    phrases: [['Water.', 'Agua.'], ['Coffee.', 'Café.'], ['Please.', 'Por favor.'], ['Water, please.', 'Agua, por favor.'], ['Thank you.', 'Gracias.']],
  },
  'a0-directions-help': {
    title: { en: 'Where is it?', es: '¿Dónde está?' },
    objective: { en: 'I can ask where the toilet is with help.', es: 'Puedo preguntar dónde está el baño con ayuda.' },
    phrases: [['Where is the toilet?', '¿Dónde está el baño?'], ['Here.', 'Aquí.'], ['Left.', 'Izquierda.'], ['Right.', 'Derecha.'], ['Thank you.', 'Gracias.']],
  },
};

const PHRASE_INDEX = { core: 0, discover: 0, guided: 1, vocabulary_form: 1, reading: 2, listening: 3, mission: 3, production: 3, transfer: 4, mastery: 4 };
const COPY = {
  en: {
    instruction: 'Look, listen, and try one short phrase. You can copy the model.',
    see: 'Look at this phrase. Listen if you can.',
    choose: 'Choose the phrase you just saw.',
    copy: 'Copy the phrase. One word is also a good start.',
    repeat: 'Say the phrase after the model. Take your time.',
    use: 'Use the phrase once. You can read the model.',
    recall: 'Try the phrase again. Show the model if you need help.',
    help: 'Show me the model again.',
    next: 'Try the same phrase once more when you are ready.',
  },
  es: {
    instruction: 'Mira, escucha e intenta una frase corta. Puedes copiar el modelo.',
    see: 'Mira esta frase. Escúchala si puedes.',
    choose: 'Elige la frase que acabas de ver.',
    copy: 'Copia la frase. Una palabra también es un buen comienzo.',
    repeat: 'Di la frase después del modelo. Tómate tu tiempo.',
    use: 'Usa la frase una vez. Puedes leer el modelo.',
    recall: 'Intenta la frase otra vez. Muestra el modelo si necesitas ayuda.',
    help: 'Muéstrame el modelo otra vez.',
    next: 'Repite la misma frase cuando quieras.',
  },
};

export function getA0LessonScaffold({ topicId = 'a0-greetings', targetLanguage = 'en', nativeLanguage = 'es', lessonKind = 'core' } = {}) {
  const topic = TOPICS[topicId];
  if (!topic || !['en', 'es'].includes(targetLanguage) || !['en', 'es'].includes(nativeLanguage) || targetLanguage === nativeLanguage) return null;
  const targetIndex = targetLanguage === 'en' ? 0 : 1;
  const allPhrases = topic.phrases.map((pair, index) => ({
    id: `${topicId}-phrase-${index + 1}`,
    target: pair[targetIndex],
    meaning: pair[1 - targetIndex],
  }));
  const index = lessonKind === 'mastery' && allPhrases.length > 5 ? 5 : PHRASE_INDEX[lessonKind] ?? 0;
  const currentPhrase = allPhrases[index];
  const phraseSet = allPhrases.length <= 5 ? allPhrases
    : index >= 4 ? [allPhrases[0], allPhrases[2], allPhrases[3], allPhrases[4], allPhrases[5]] : allPhrases.slice(0, 5);
  // Avoid two visually identical choices (e.g. English hello/hi both = hola).
  const other = phraseSet.find((phrase) => phrase.target !== currentPhrase.target && phrase.meaning !== currentPhrase.meaning);
  const copy = COPY[nativeLanguage];
  const options = index % 2 ? [other.target, currentPhrase.target] : [currentPhrase.target, other.target];
  const steps = ['see', 'choose', 'copy', 'repeat', 'use', 'recall'].map((kind, stepIndex) => ({
    id: `${topicId}-${lessonKind}-step-${stepIndex + 1}`,
    kind,
    instruction: copy[kind],
    targetText: currentPhrase.target,
    meaning: currentPhrase.meaning,
    ...(kind === 'choose' ? { options } : {}),
    modelAvailable: true,
  }));
  const substitution = topicId === 'a0-sounds-script'
    ? { frame: targetLanguage === 'en' ? "I'm ___." : 'Soy ___.', slotOptions: ['Ana', 'Leo'], example: targetLanguage === 'en' ? "I'm Leo." : 'Soy Leo.' }
    : topicId === 'a0-cafe-basics'
      ? { frame: targetLanguage === 'en' ? '___, please.' : '___, por favor.', slotOptions: targetLanguage === 'en' ? ['Water', 'Coffee'] : ['Agua', 'Café'], example: targetLanguage === 'en' ? 'Coffee, please.' : 'Café, por favor.' }
      : { frame: '___', slotOptions: [currentPhrase.target, other.target], example: other.target };
  substitution.meaning = topicId === 'a0-sounds-script' ? (nativeLanguage === 'es' ? 'Soy Leo.' : "I'm Leo.")
    : topicId === 'a0-cafe-basics' ? (nativeLanguage === 'es' ? 'Café, por favor.' : 'Coffee, please.') : other.meaning;
  substitution.recombinesTaughtChunks = substitution.frame !== '___';
  steps[4] = { ...steps[4], instruction: substitution.frame === '___'
    ? nativeLanguage === 'es' ? 'Usa la otra frase del modelo.' : 'Use the other phrase from the model.'
    : nativeLanguage === 'es' ? 'Cambia una palabra con ayuda del modelo.' : 'Change one word using the model.', targetText: substitution.example, meaning: substitution.meaning, substitution };
  steps[5] = { ...steps[5], retrievalTiming: 'after_another_task_or_next_session', initiallyHideModel: true };
  return {
    revision: A0_CONTENT_REVISION, topicId, targetLanguage, nativeLanguage,
    lessonKind, title: topic.title[nativeLanguage], targetTitle: topic.title[targetLanguage],
    estimatedMinutes: ['mission', 'production', 'transfer', 'mastery'].includes(lessonKind) ? 5 : 3,
    objective: topic.objective[nativeLanguage], targetObjective: topic.objective[targetLanguage],
    nativeInstruction: copy.instruction, phraseSet, currentPhrase,
    maxNewPhrases: 5, acceptedAnswerShapes: ['one_word', 'copied_model', 'repeated_model', 'one_slot_substitution'],
    supportStage: ['transfer', 'mastery'].includes(lessonKind) ? 'supported_retrieval' : 'model_first',
    steps, substitution, helpCue: copy.help, retrievalCue: copy.next,
    correctionPolicy: 'one_gentle_recast_then_supported_retry',
  };
}

export function a0RevisionReviewRequired(lesson, progress = {}) {
  if (!lesson?.contentRevision || progress.status !== 'completed') return false;
  const completedRevision = progress.completedContentRevision
    || progress.priorAchievement?.contentRevision
    || (!progress.reviewInProgress ? progress.contentRevision : '')
    || '';
  return completedRevision !== lesson.contentRevision;
}

export function applyA0ScaffoldingToPlan(plan) {
  if (!plan || plan.level !== 'A0' || Number(plan.catalogVersion) === 3) return plan;
  const { targetLanguage, nativeLanguage } = plan;
  if (!getA0LessonScaffold({ targetLanguage, nativeLanguage })) return plan;
  let upgraded = false;
  const units = (plan.units || []).map((unit) => {
    const lessons = (unit.lessons || []).map((lesson) => {
      // Custom and historic generated lesson IDs keep their authored content.
      const match = String(lesson.id || '').match(/^(a0-[a-z-]+)-(core|guided|mission|transfer)$/);
      if (!match || !TOPICS[match[1]]) return lesson;
      const [, topicId, lessonKind] = match;
      const scaffold = getA0LessonScaffold({ topicId, targetLanguage, nativeLanguage, lessonKind });
      const copy = COPY[nativeLanguage];
      const model = scaffold.currentPhrase.target;
      const meaning = scaffold.currentPhrase.meaning;
      const choices = scaffold.steps.find((step) => step.kind === 'choose').options;
      const mission = ['mission', 'transfer'].includes(lessonKind);
      const suffixes = mission ? ['roleplay', 'translate', 'speak'] : ['listen', 'speak', 'fill'];
      const instruction = `${copy.instruction} ${model} = ${meaning}`;
      const exercises = [
        { id: `${lesson.id}-${suffixes[0]}`, type: 'listen', responseType: 'single_choice', prompt: copy.choose, audioText: model, sourceText: model, nativeTranslation: meaning, options: choices, answer: model },
        { id: `${lesson.id}-${suffixes[1]}`, type: 'fill_blank', responseType: 'short_text', prompt: copy.copy, sourceText: model, nativeTranslation: meaning, publicTargetText: model, answer: model },
        { id: `${lesson.id}-${suffixes[2]}`, type: 'speak', responseType: 'audio_recording', prompt: copy.repeat, audioText: model, publicTargetText: model, nativeTranslation: meaning, answer: model },
        { id: `${lesson.id}-use`, type: 'fill_blank', responseType: 'short_text', scaffoldStage: 'use', prompt: `${scaffold.steps[4].instruction} ${scaffold.substitution.frame}`, nativeInstruction: scaffold.steps[4].instruction, sourceText: scaffold.substitution.slotOptions.join(' / '), publicTargetText: scaffold.substitution.example, nativeTranslation: topicId === 'a0-sounds-script' ? (nativeLanguage === 'es' ? 'Soy Leo.' : "I'm Leo.") : topicId === 'a0-cafe-basics' ? (nativeLanguage === 'es' ? 'Café, por favor.' : 'Coffee, please.') : scaffold.phraseSet.find((phrase) => phrase.target === scaffold.substitution.example)?.meaning || meaning, answer: scaffold.substitution.example },
        { id: `${lesson.id}-recall`, type: 'fill_blank', responseType: 'short_text', scaffoldStage: 'recall', initiallyHideModel: true, prompt: `${copy.recall} ${meaning}`, nativeInstruction: copy.recall, publicTargetText: model, nativeTranslation: meaning, answer: model },
      ];
      for (const exercise of exercises) exercise.nativeInstruction ||= exercise.prompt;
      upgraded = true;
      return {
        ...lesson, topicId, contentRevision: A0_CONTENT_REVISION, scaffold,
        title: `${scaffold.title}: ${model}`,
        description: scaffold.objective, seedPrompt: instruction, instruction,
        estimatedMinutes: scaffold.estimatedMinutes,
        learnerCopy: { title: `${scaffold.title}: ${model}`, canDo: scaffold.objective },
        exercises,
      };
    });
    const scaffold = lessons.find((lesson) => lesson.scaffold)?.scaffold;
    return scaffold ? { ...unit, title: scaffold.title, description: scaffold.objective, topicId: scaffold.topicId, lessons } : { ...unit, lessons };
  });
  if (!upgraded) return plan;
  // Reorder only a wholly canonical fallback. Never move mixed/custom units.
  if (units.every((unit) => unit.lessons.length && unit.lessons.every((lesson) => lesson.scaffold))) {
    units.sort((left, right) => A0_TOPIC_ORDER.indexOf(left.topicId) - A0_TOPIC_ORDER.indexOf(right.topicId));
  }
  return { ...plan, contentRevision: A0_CONTENT_REVISION, units };
}
