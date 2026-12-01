import { getA0LessonScaffold, A0_CONTENT_REVISION } from '../../lib/a0-scaffold.js';

const reading = (en, es) => ({ en, es });
export const A0_READINGS = Object.freeze({
  'a0-greetings': reading(['Hello. Good morning. Goodbye.', 'Please. Thank you. Goodbye.'], ['Hola. Buenos días. Adiós.', 'Por favor. Gracias. Adiós.']),
  'a0-sounds-script': reading(["I'm Ana. Ana. A.", 'My name is Ana. Ana. Please repeat.'], ['Soy Ana. Ana. A.', 'Me llamo Ana. Ana. Repite, por favor.']),
  'a0-survival-phrases': reading(["Help, please. I don't understand. Please repeat.", 'Slowly, please. Yes. No.'], ['Ayuda, por favor. No entiendo. Repite, por favor.', 'Despacio, por favor. Sí. No.']),
  'a0-numbers-time': reading(['One. Two. Three.', 'Today. At three.'], ['Uno. Dos. Tres.', 'Hoy. A las tres.']),
  'a0-cafe-basics': reading(['Water. Coffee. Water, please.', 'Please. Water, please. Thank you.'], ['Agua. Café. Agua, por favor.', 'Por favor. Agua, por favor. Gracias.']),
  'a0-directions-help': reading(['Where is the toilet? Here.', 'Left. Right. Thank you.'], ['¿Dónde está el baño? Aquí.', 'Izquierda. Derecha. Gracias.']),
});

export const A0_LISTENINGS = Object.freeze({
  'a0-greetings': reading(['Speaker A: Hello. Speaker B: Hello. Speaker A: Goodbye. Speaker B: Goodbye.', 'Speaker A: Good morning. Speaker B: Good morning. Speaker A: Thank you. Speaker B: Goodbye.'], ['Persona A: Hola. Persona B: Hola. Persona A: Adiós. Persona B: Adiós.', 'Persona A: Buenos días. Persona B: Buenos días. Persona A: Gracias. Persona B: Adiós.']),
  'a0-sounds-script': reading(["Speaker A: I'm Ana. Speaker B: Ana. Speaker A: A. Speaker B: A.", 'Speaker A: My name is Ana. Speaker B: Please repeat. Speaker A: Ana. Speaker B: Ana.'], ['Persona A: Soy Ana. Persona B: Ana. Persona A: A. Persona B: A.', 'Persona A: Me llamo Ana. Persona B: Repite, por favor. Persona A: Ana. Persona B: Ana.']),
  'a0-survival-phrases': reading(["Speaker A: Help, please. Speaker B: Yes. Speaker A: I don't understand. Speaker B: Please repeat.", 'Speaker A: Slowly, please. Speaker B: Yes. Speaker A: No. Speaker B: Please repeat.'], ['Persona A: Ayuda, por favor. Persona B: Sí. Persona A: No entiendo. Persona B: Repite, por favor.', 'Persona A: Despacio, por favor. Persona B: Sí. Persona A: No. Persona B: Repite, por favor.']),
  'a0-numbers-time': reading(['Speaker A: One. Speaker B: Two. Speaker A: Three. Speaker B: Three.', 'Speaker A: Today. Speaker B: At three. Speaker A: Three. Speaker B: At three.'], ['Persona A: Uno. Persona B: Dos. Persona A: Tres. Persona B: Tres.', 'Persona A: Hoy. Persona B: A las tres. Persona A: Tres. Persona B: A las tres.']),
  'a0-cafe-basics': reading(['Speaker A: Water, please. Speaker B: Water. Speaker A: Thank you. Speaker B: Coffee.', 'Speaker A: Coffee. Speaker B: Water. Speaker A: Water, please. Speaker B: Water.'], ['Persona A: Agua, por favor. Persona B: Agua. Persona A: Gracias. Persona B: Café.', 'Persona A: Café. Persona B: Agua. Persona A: Agua, por favor. Persona B: Agua.']),
  'a0-directions-help': reading(['Speaker A: Where is the toilet? Speaker B: Here. Speaker A: Thank you. Speaker B: Here.', 'Speaker A: Left. Speaker B: Right. Speaker A: Where is the toilet? Speaker B: Right.'], ['Persona A: ¿Dónde está el baño? Persona B: Aquí. Persona A: Gracias. Persona B: Aquí.', 'Persona A: Izquierda. Persona B: Derecha. Persona A: ¿Dónde está el baño? Persona B: Derecha.']),
});

function taskAssessment(language, answer) {
  return {
    answer, acceptedAnswers: [answer], modelResponse: answer,
    rubric: language === 'es' ? 'Acepta el modelo o una palabra pertinente. Valora el significado; permite ayuda.' : 'Accept the model or one relevant word. Assess meaning and allow support.',
    misconceptionFeedback: language === 'es' ? 'Mira el modelo y prueba otra vez.' : 'Look at the model and try again.',
  };
}

export function a0Comprehension(language, assetId, topicId, kind, variant, sourceText) {
  const nativeLanguage = language === 'en' ? 'es' : 'en';
  const scaffold = getA0LessonScaffold({ topicId, targetLanguage: language, nativeLanguage, lessonKind: variant ? 'mastery' : 'core' });
  const normalized = (value) => String(value || '').normalize('NFKC').toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const normalizedSource = normalized(sourceText);
  const available = scaffold.phraseSet.filter((phrase) => (
    normalizedSource.includes(normalized(phrase.target))
  ));
  const phrase = available[variant % Math.max(1, available.length)] || scaffold.currentPhrase;
  const other = scaffold.phraseSet.find((item) => item.target !== phrase.target && item.meaning !== phrase.meaning);
  const spanish = language === 'es';
  const prompts = spanish
    ? ['Busca esta frase.', 'Elige la misma frase.', 'Encuentra esta palabra o frase.', 'Copia el modelo.', 'Usa el modelo una vez más.']
    : ['Find this phrase.', 'Choose the same phrase.', 'Find this word or phrase.', 'Copy the model.', 'Use the model once more.'];
  return Object.fromEntries(prompts.map((prompt, index) => [`${assetId}-q${index + 1}`, {
    prompt: `${prompt} ${phrase.target}`,
    nativeInstruction: scaffold.steps[index < 3 ? 1 : 2].instruction,
    sourceText: phrase.target,
    publicTargetText: phrase.target,
    nativeTranslation: phrase.meaning,
    responseType: index < 3 ? 'single_choice' : 'short_text',
    ...(index < 3 ? { options: index % 2 ? [other.target, phrase.target] : [phrase.target, other.target] } : {}),
    skill: index < 3 ? kind : 'writing', evidenceRole: index < 3 ? 'recognition' : 'supported_retrieval',
    assessment: taskAssessment(language, phrase.target),
  }]));
}

// Replace only the A0 teaching tasks. Reference vocabulary keeps its stable
// concepts; the active phrase set is explicit and never exceeds five items.
export function scaffoldA0Chapter(chapter, language, topicId) {
  const nativeLanguage = language === 'en' ? 'es' : 'en';
  const base = getA0LessonScaffold({ topicId, targetLanguage: language, nativeLanguage });
  if (!base) return chapter;
  const spanish = language === 'es';
  chapter.contentRevision = A0_CONTENT_REVISION;
  chapter.title = base.targetTitle;
  chapter.canDo = [base.targetObjective];
  chapter.grammarInstruction = spanish ? `Mira y copia: ${base.currentPhrase.target}` : `Look and copy: ${base.currentPhrase.target}`;
  chapter.pronunciationInstruction = spanish ? `Escucha y repite: ${base.currentPhrase.target}` : `Listen and repeat: ${base.currentPhrase.target}`;
  chapter.cultureInstruction = spanish ? `Practica sin prisa: ${base.currentPhrase.target}` : `Take your time: ${base.currentPhrase.target}`;
  for (const [kind, lesson] of Object.entries(chapter.lessons)) {
    const scaffold = getA0LessonScaffold({ topicId, targetLanguage: language, nativeLanguage, lessonKind: kind });
    lesson.scaffold = scaffold;
    lesson.contentRevision = A0_CONTENT_REVISION;
    lesson.estimatedMinutes = scaffold.estimatedMinutes;
    lesson.title = `${base.targetTitle}: ${scaffold.currentPhrase.target}`;
    lesson.description = base.targetObjective;
    lesson.instruction = scaffold.nativeInstruction;
    lesson.successCriteria = [base.targetObjective];
    const phrase = scaffold.currentPhrase;
    const CHOOSE_INSTRUCTIONS = spanish
      ? ['Elige la misma frase.', 'Encuentra esta frase.', 'Elige la frase que viste.', 'Toca la frase igual.', 'Escoge esta frase.', 'Selecciona la frase.']
      : ['Choose the same phrase.', 'Find this phrase.', 'Choose the phrase you saw.', 'Tap the matching phrase.', 'Pick this phrase.', 'Select the phrase.'];
    const COPY_INSTRUCTIONS = spanish
      ? ['Copia la frase.', 'Escribe la frase que ves.', 'Escribe la frase aquí.', 'Copia el modelo completo.', 'Escribe el modelo.', 'Copia esta frase corta.', 'Escribe el modelo completo.']
      : ['Copy the phrase.', 'Type the phrase you see.', 'Write the phrase here.', 'Copy the full model.', 'Write the model.', 'Copy this short phrase.', 'Write the whole model.'];
    const REPEAT_INSTRUCTIONS = spanish
      ? ['Repite.', 'Dilo después del modelo.', 'Graba la frase.', 'Di la frase.']
      : ['Repeat.', 'Say it after the model.', 'Record the phrase.', 'Say the phrase.'];
    const distractorPool = scaffold.phraseSet
      .filter((item) => item.target !== phrase.target && item.meaning !== phrase.meaning);
    let chooseCount = 0;
    let copyCount = 0;
    let repeatCount = 0;
    Object.values(lesson.exercises).forEach((exercise) => {
      const original = exercise.responseType;
      const repeat = original === 'audio_recording';
      const choose = ['single_choice', 'match', 'sequence'].includes(original);
      const step = scaffold.steps[repeat ? 3 : choose ? 1 : 2];
      let promptInstruction;
      if (repeat) {
        promptInstruction = REPEAT_INSTRUCTIONS[repeatCount % REPEAT_INSTRUCTIONS.length];
        repeatCount += 1;
      } else if (choose) {
        promptInstruction = CHOOSE_INSTRUCTIONS[chooseCount % CHOOSE_INSTRUCTIONS.length];
        chooseCount += 1;
      } else {
        promptInstruction = COPY_INSTRUCTIONS[copyCount % COPY_INSTRUCTIONS.length];
        copyCount += 1;
      }
      Object.assign(exercise, {
        type: repeat ? 'speak' : choose ? exercise.skill === 'listening' ? 'listen' : 'single_choice' : 'short_text',
        responseType: repeat ? 'audio_recording' : choose ? 'single_choice' : 'short_text',
        prompt: `${promptInstruction} ${phrase.target}`,
        nativeInstruction: step.instruction,
        sourceText: phrase.target, publicTargetText: phrase.target, nativeTranslation: phrase.meaning,
        hintSteps: [step.instruction, `${phrase.target} = ${phrase.meaning}`, `${spanish ? 'Modelo después del intento' : 'After attempting, compare with this model'}: ${phrase.target}`],
        assessment: taskAssessment(language, phrase.target),
      });
      delete exercise.pairs; delete exercise.sequence; delete exercise.blankText;
      delete exercise.bankWords; delete exercise.correctOrder;
      delete exercise.sortGroups; delete exercise.sortItems;
      if (choose) {
        const distractor = distractorPool.length
          ? distractorPool[(chooseCount - 1) % distractorPool.length].target
          : scaffold.steps[1].options.find((option) => option !== phrase.target) || phrase.target;
        exercise.options = chooseCount % 2 ? [distractor, phrase.target] : [phrase.target, distractor];
      } else delete exercise.options;
      if (exercise.skill === 'listening' || repeat) exercise.audioText = phrase.target;
      else delete exercise.audioText;
      // Phrase recordings must not retain references to a different stimulus.
      delete exercise.assetRef;
    });
    const written = Object.values(lesson.exercises).filter((exercise) => exercise.responseType === 'short_text' && exercise.skill !== 'listening');
    if (written.length >= 2) {
      const use = written[written.length - 2];
      const recall = written[written.length - 1];
      const substitution = scaffold.substitution;
      const meaning = topicId === 'a0-sounds-script' ? (spanish ? "I'm Leo." : 'Soy Leo.')
        : topicId === 'a0-cafe-basics' ? (spanish ? 'Coffee, please.' : 'Café, por favor.')
          : scaffold.phraseSet.find((item) => item.target === substitution.example)?.meaning || phrase.meaning;
      Object.assign(use, {
        scaffoldStage: 'use', prompt: `${scaffold.steps[4].instruction} ${substitution.frame}`,
        nativeInstruction: scaffold.steps[4].instruction, sourceText: substitution.slotOptions.join(' / '),
        publicTargetText: substitution.example, nativeTranslation: meaning,
        assessment: taskAssessment(language, substitution.example),
        hintSteps: [scaffold.steps[4].instruction, substitution.example, `${spanish ? 'Modelo después del intento' : 'After attempting, compare with this model'}: ${substitution.example}`],
      });
      Object.assign(recall, {
        scaffoldStage: 'recall', initiallyHideModel: true,
        prompt: `${scaffold.steps[5].instruction} ${phrase.meaning}`,
        nativeInstruction: scaffold.steps[5].instruction, sourceText: '',
      });
    }
    lesson.exerciseKinds = Object.values(lesson.exercises).map((exercise) => exercise.type);
  }
  const production = getA0LessonScaffold({ topicId, targetLanguage: language, nativeLanguage, lessonKind: 'production' });
  const mastery = getA0LessonScaffold({ topicId, targetLanguage: language, nativeLanguage, lessonKind: 'mastery' });
  Object.assign(chapter.productionTask, {
    speakingPrompt: `${spanish ? 'Repite' : 'Repeat'}: ${production.currentPhrase.target}`,
    writingPrompt: `${spanish ? 'Copia' : 'Copy'}: ${production.currentPhrase.target}`,
    interactionPrompt: `${spanish ? 'Responde con el modelo' : 'Reply with the model'}: ${production.currentPhrase.target}`,
    assessment: taskAssessment(language, production.currentPhrase.target),
  });
  chapter.masteryCheck.assessment = taskAssessment(language, mastery.currentPhrase.target);
  return chapter;
}

const FOUNDATION_MODELS = {
  'a1-self-family': {
    en: {
      production: ['This is my sister, Lina.', 'My sister Lina is here.', 'Lina is my sister.'],
      mastery: ['My brother lives in this town.', 'My brother lives here in town.', 'My brother lives in town.'],
    },
    es: {
      production: ['Esta es mi hermana, Lina.', 'Mi hermana Lina está aquí.', 'Lina es mi hermana.'],
      mastery: ['Mi hermano vive en esta ciudad.', 'Mi hermano vive aquí, en la ciudad.', 'Mi hermano vive en la ciudad.'],
    },
  },
  'a1-routines': {
    en: {
      production: ['I get up at seven.', 'I wake up at seven.', 'I get up at seven in the morning.'],
      mastery: ['I have lunch at one.', "I eat lunch at one o'clock.", 'At one, I have lunch.'],
    },
    es: {
      production: ['Me levanto a las siete.', 'Despierto a las siete.', 'Me levanto a las siete de la mañana.'],
      mastery: ['Como a la una.', 'Almuerzo a la una.', 'Como a la una de la tarde.'],
    },
  },
  'a1-shopping-food': {
    en: {
      production: ['Two apples, please.', 'I would like two apples, please.', 'Can I have two apples, please?'],
      mastery: ['I would like some bread, please.', 'I want some bread, please.', 'Can I have some bread, please?'],
    },
    es: {
      production: ['Dos manzanas, por favor.', 'Quiero dos manzanas, por favor.', '¿Me da dos manzanas, por favor?'],
      mastery: ['Quiero pan, por favor.', 'Me da pan, por favor.', 'Quisiera pan, por favor.'],
    },
  },
  'a1-travel-basics': {
    en: {
      production: ['One ticket to the centre, please.', 'A ticket to the centre, please.', 'I would like a ticket to the centre.'],
      mastery: ['Where is the bus stop?', 'Excuse me, where is the bus stop?', 'Can you tell me where the bus stop is?'],
    },
    es: {
      production: ['Un billete al centro, por favor.', 'Me da un billete al centro, por favor.', 'Quisiera un billete al centro.'],
      mastery: ['¿Dónde está la parada del autobús?', 'Perdone, ¿dónde está la parada del autobús?', '¿Puede decirme dónde está la parada?'],
    },
  },
  'a1-city-home': {
    en: {
      production: ['My home is near the park.', 'I live near the park.', 'My house is close to the park.'],
      mastery: ['There is a shop next to my house.', 'Next to my house there is a shop.', 'A shop is next to my house.'],
    },
    es: {
      production: ['Mi casa está cerca del parque.', 'Vivo cerca del parque.', 'Mi piso está cerca del parque.'],
      mastery: ['Hay una tienda al lado de mi casa.', 'Al lado de mi casa hay una tienda.', 'Junto a mi casa hay una tienda.'],
    },
  },
  'a1-simple-plans': {
    en: {
      production: ["Let's walk in the park tomorrow.", 'Shall we walk in the park tomorrow?', 'Do you want to walk in the park tomorrow?'],
      mastery: ['Can we meet at three?', 'Shall we meet at three?', 'Does three work for you?'],
    },
    es: {
      production: ['Vamos al parque mañana.', '¿Vamos al parque mañana?', '¿Quieres ir al parque mañana?'],
      mastery: ['¿Quedamos a las tres?', '¿Nos vemos a las tres?', '¿Te viene bien a las tres?'],
    },
  },
  'a2-errands-services': {
    en: {
      production: ['I want to send this package. Here is the address. How much is delivery?', 'I would like to send this package. This is the address. How much does delivery cost?', 'I need to send this package. Here is the address. What is the delivery price?'],
      mastery: ['My parcel has not arrived. I have the tracking number. Can you check it?', 'My package still has not arrived. Here is the tracking number. Could you check it?', 'The parcel has not arrived yet. I have the tracking number here. Please check it.'],
    },
    es: {
      production: ['Quiero enviar este paquete. Aquí está la dirección. ¿Cuánto cuesta el envío?', 'Quisiera enviar este paquete. Esta es la dirección. ¿Cuánto cuesta el envío?', 'Necesito enviar este paquete. Aquí tiene la dirección. ¿Cuánto sale el envío?'],
      mastery: ['Mi paquete no ha llegado. Tengo el número de seguimiento. ¿Puede comprobarlo?', 'Mi paquete todavía no ha llegado. Aquí tiene el número de seguimiento. ¿Puede comprobarlo?', 'El paquete aún no ha llegado. Tengo el número de seguimiento. ¿Me lo puede comprobar?'],
    },
  },
  'a2-work-school-basics': {
    en: {
      production: ['I start work at nine. I take the bus because it is cheap. What time do you start?', 'My work starts at nine. I go by bus because it is cheap. When do you start?', 'I begin work at nine. I take the bus since it is cheap. What time do you start work?'],
      mastery: ['Our class starts at ten. I am late because the bus is slow. Can I come in?', 'Class starts at ten. The bus was slow, so I am late. May I come in?', 'The class begins at ten. I am late because my bus was slow. Can I join now?'],
    },
    es: {
      production: ['Empiezo a trabajar a las nueve. Voy en autobús porque es barato. ¿A qué hora empiezas tú?', 'El trabajo empieza a las nueve. Voy en autobús porque es barato. ¿Tú a qué hora empiezas?', 'Comienzo a trabajar a las nueve. Tomo el autobús porque es barato. ¿A qué hora empiezas?'],
      mastery: ['La clase empieza a las diez. Llego tarde porque el autobús va lento. ¿Puedo entrar?', 'La clase comienza a las diez. El autobús iba lento, así que llego tarde. ¿Puedo pasar?', 'La clase empieza a las diez. Llego tarde porque mi autobús iba lento. ¿Puedo entrar ahora?'],
    },
  },
  'a2-health': {
    en: {
      production: ['My head hurts. I felt ill yesterday too. Can I see a doctor?', 'I have a headache. I already felt ill yesterday. Could I see a doctor?', 'My head hurts and I felt ill yesterday as well. Is a doctor available?'],
      mastery: ['I have a cough and I feel tired. It started on Monday. Is there an appointment today?', 'I have a cough and feel tired. It began on Monday. Can I get an appointment today?', 'I cough and I am tired. It started on Monday. Is there any appointment today?'],
    },
    es: {
      production: ['Me duele la cabeza. Ayer también me sentía mal. ¿Puedo ver a un médico?', 'Tengo dolor de cabeza. Ayer ya me sentía mal. ¿Podría ver a un médico?', 'Me duele la cabeza y ayer también me sentía mal. ¿Hay médico ahora?'],
      mastery: ['Tengo tos y estoy cansado. Empezó el lunes. ¿Hay una cita hoy?', 'Tengo tos y me siento cansado. Comenzó el lunes. ¿Hay cita hoy?', 'Tengo tos y cansancio. Empezó el lunes. ¿Puedo tener una cita hoy?'],
    },
  },
  'a2-travel-problems': {
    en: {
      production: ['My train is late. I need to get to the airport. Is there another train?', 'My train has a delay. I have to reach the airport. Is there another train I can take?', 'The train is delayed. I need to reach the airport. What other train can I take?'],
      mastery: ['I cannot find my bag. It is small and blue. Can you help me?', "I can't find my bag. It is a small blue one. Could you help me?", 'My bag is missing. It is small and blue. Please help me look.'],
    },
    es: {
      production: ['Mi tren lleva retraso. Necesito llegar al aeropuerto. ¿Hay otro tren?', 'Mi tren va con retraso. Tengo que llegar al aeropuerto. ¿Hay algún otro tren?', 'El tren va retrasado. Necesito llegar al aeropuerto. ¿Qué otro tren puedo tomar?'],
      mastery: ['No encuentro mi maleta. Es pequeña y azul. ¿Puede ayudarme?', 'No encuentro mi maleta. Es pequeña, de color azul. ¿Podría ayudarme?', 'He perdido mi maleta. Es pequeña y azul. ¿Me ayuda a buscarla?'],
    },
  },
  'a2-past-stories': {
    en: {
      production: ['Yesterday I went to the park. I met a friend and we had coffee. What did you do?', 'Yesterday I visited the park. I ran into a friend and we drank coffee. How was your day?', 'Yesterday I walked to the park. I met a friend there and we had a coffee. And you?'],
      mastery: ['Last weekend I visited my sister. We cooked dinner together. Did you stay at home?', 'Last weekend I saw my sister. We made dinner together. Did you stay home?', 'During the weekend I visited my sister and we cooked dinner. Did you stay at home?'],
    },
    es: {
      production: ['Ayer fui al parque. Vi a una amiga y tomamos café. ¿Qué hiciste tú?', 'Ayer fui al parque. Me encontré con una amiga y tomamos un café. ¿Y tú qué hiciste?', 'Ayer estuve en el parque. Me encontré con una amiga y tomamos café. ¿Qué hiciste?'],
      mastery: ['El fin de semana visité a mi hermana. Preparamos la cena juntos. ¿Tú te quedaste en casa?', 'El fin de semana vi a mi hermana. Cocinamos la cena juntos. ¿Te quedaste en casa?', 'Durante el fin de semana visité a mi hermana y preparamos la cena. ¿Te quedaste en casa?'],
    },
  },
  'a2-opinions': {
    en: {
      production: ['I prefer the bus because it is cheaper. The train is faster. Which do you prefer?', 'For me, the bus is better because it costs less. The train is quicker. What do you prefer?', 'I like the bus more because it is cheaper, but the train is faster. What about you?'],
      mastery: ['I like this cafe because it is quiet. The coffee is good too. Shall we sit here?', 'I like this cafe since it is quiet, and the coffee is good. Shall we sit here?', 'This cafe is quiet and the coffee is good. Do you want to sit here?'],
    },
    es: {
      production: ['Prefiero el autobús porque es más barato. El tren es más rápido. ¿Cuál prefieres tú?', 'Para mí, el autobús es mejor porque cuesta menos. El tren es más rápido. ¿Qué prefieres tú?', 'Me gusta más el autobús porque es más barato, pero el tren es más rápido. ¿Tú qué opinas?'],
      mastery: ['Me gusta esta cafetería porque es tranquila. El café también es bueno. ¿Nos sentamos aquí?', 'Me gusta esta cafetería ya que es tranquila y el café es bueno. ¿Nos sentamos aquí?', 'Esta cafetería es tranquila y el café es bueno. ¿Queremos sentarnos aquí?'],
    },
  },
};

export function scaffoldFoundationProduction(chapter, language, level, topicId) {
  if (!['A1', 'A2'].includes(level)) return chapter;
  const spanish = language === 'es';
  const authored = FOUNDATION_MODELS[topicId]?.[language];
  if (!authored) return chapter;
  const shorter = level === 'A1';
  const registered = (text, register) => !spanish || register !== 'usted' ? text : text
    .replace(/\bDi\b/g, 'Diga').replace(/\bdi\b/g, 'diga').replace(/\bEscribe\b/g, 'Escriba').replace(/\bEmpieza\b/g, 'Empiece')
    .replace(/\bPuedes\b/g, 'Puede').replace(/\bpuedes\b/g, 'puede').replace(/\bPractica\b/g, 'Practique').replace(/\bresponde\b/g, 'responda')
    .replace(/\bPide\b/g, 'Pida').replace(/\bUsa\b/g, 'Use').replace(/\bDime\b/g, 'Dígame')
    .replace(/\bPiensa\b/g, 'Piense').replace(/\bpiensa\b/g, 'piense').replace(/\bhablas\b/g, 'habla').replace(/\bquieres\b/g, 'quiere');
  const frame = (model) => {
    const words = model.replace(/[.!?¿¡]/g, '').split(/\s+/).filter(Boolean);
    return `${words.slice(0, 3).join(' ')}…`;
  };
  const speak = spanish
    ? `${shorter ? 'Di una o dos frases cortas' : 'Di dos o tres frases conectadas'} sobre ${chapter.title.toLowerCase()}. Usa tus propias palabras; una forma natural empieza así: ${frame(authored.production[0])}`
    : `${shorter ? 'Say one or two short sentences' : 'Say two or three connected sentences'} about ${chapter.title.toLowerCase()}. Use your own words; one natural way starts like this: ${frame(authored.production[0])}`;
  const write = spanish
    ? `${shorter ? 'Escribe una frase' : 'Escribe dos frases y una pregunta'} sobre ${chapter.title.toLowerCase()}. No copies el modelo; puedes empezar así: ${frame(authored.production[0])}`
    : `${shorter ? 'Write one sentence' : 'Write two sentences and one question'} about ${chapter.title.toLowerCase()}. Do not copy the model; you can start like this: ${frame(authored.production[0])}`;
  const interaction = spanish
    ? `Practica ${chapter.title.toLowerCase()}: responde a una pregunta concreta. Pide que la repitan si hace falta.`
    : `Practise ${chapter.title.toLowerCase()}: answer one concrete question. Ask for repetition if needed.`;
  Object.assign(chapter.productionTask, {
    speakingPrompt: registered(speak, chapter.productionTask.register),
    writingPrompt: registered(write, chapter.productionTask.register),
    interactionPrompt: registered(interaction, chapter.productionTask.register),
  });
  Object.assign(chapter.productionTask.assessment, {
    answer: authored.production[0],
    acceptedAnswers: [...authored.production],
    modelResponse: authored.production[0],
  });
  Object.assign(chapter.masteryCheck.assessment, {
    answer: authored.mastery[0],
    acceptedAnswers: [...authored.mastery],
    modelResponse: authored.mastery[0],
  });
  for (const kind of ['production', 'mastery']) {
    for (const exercise of Object.values(chapter.lessons[kind]?.exercises || {})) {
      if (!['audio_recording', 'short_text', 'long_text'].includes(exercise.responseType)) continue;
      if (!['speaking', 'interaction', 'writing'].includes(exercise.skill)) continue;
      const variants = kind === 'mastery' ? authored.mastery : authored.production;
      let starter = exercise.skill === 'writing' ? write : exercise.skill === 'interaction' ? interaction : speak;
      if (exercise.skill === 'speaking' && exercise.evidenceRole === 'personalization') {
        starter = spanish
          ? `Imagina que le cuentas esto a un amigo: una o dos frases con tus propios detalles sobre ${chapter.title.toLowerCase()}.`
          : `Imagine telling a friend about this: say one or two sentences with your own details about ${chapter.title.toLowerCase()}.`;
      }
      const situationLead = kind === 'mastery'
        ? (spanish ? 'Ahora, en una situación nueva: ' : 'Now, in a new situation: ')
        : '';
      exercise.prompt = registered(`${situationLead}${starter}`, chapter.lessons[kind].register);
      // Support shows only the opening frame; the full model arrives as
      // post-submission feedback, never in the prompt or the hint ladder.
      exercise.publicTargetText = '';
      exercise.sourceText = `${situationLead}${starter}`;
      exercise.assessment = {
        ...exercise.assessment,
        answer: variants[0],
        acceptedAnswers: [...variants],
        modelResponse: variants[0],
      };
      exercise.hintSteps = [
        registered(spanish
          ? 'Piensa en la situación, en la persona a la que hablas y en el dato concreto que quieres comunicar.'
          : 'Think about the situation, the person you are speaking to, and the concrete detail you want to communicate.', chapter.lessons[kind].register),
        registered(spanish
          ? `Una respuesta natural empieza así: ${frame(variants[0])} (${variants[0].split(/\s+/).length} palabras como referencia).`
          : `A natural answer starts like this: ${frame(variants[0])} (about ${variants[0].split(/\s+/).length} words).`, chapter.lessons[kind].register),
        registered(spanish
          ? 'Envía tu intento y compara tu respuesta con la retroalimentación del modelo.'
          : 'Submit your attempt, then compare your response with the model feedback.', chapter.lessons[kind].register),
      ];
    }
  }
  return chapter;
}
