import { nameOf } from './prompts.js';
import { ABSOLUTE_BEGINNER_LEVEL, DEFAULT_LEVEL, levelBand, normalizeLevel } from './levels.js';
import { topicById, topicsForLevel } from './curriculum.js';
import { beginnerTeaching } from './beginner-teaching.js';
import { VOICE_ACTIVITY_MODES, voiceActivityCopy } from './voice-practice.js';

const DAILY_OPENERS = {
  es: 'Cuéntame tres cosas sobre tu día.',
  en: 'Tell me three things about your day.',
  pt: 'Conte três coisas sobre o seu dia.',
  fr: 'Raconte-moi trois choses sur ta journée.',
  it: 'Raccontami tre cose della tua giornata.',
  de: 'Erzähl mir drei Dinge über deinen Tag.',
  ja: '今日のことを三つ話してください。',
  zh: '请说说你今天的三件事。',
  ko: '오늘 있었던 일 세 가지를 말해 주세요.',
  ar: 'تحدث عن ثلاثة أشياء حدثت في يومك.',
  hi: 'अपने दिन की तीन बातें बताइए।',
  nl: 'Vertel me drie dingen over je dag.',
  pl: 'Opowiedz mi trzy rzeczy o swoim dniu.',
  tr: 'Bana gününle ilgili üç şey anlat.',
  id: 'Ceritakan tiga hal tentang harimu.',
  ru: 'Расскажи мне три вещи о своём дне.',
};

const ROLEPLAY = {
  es: 'Roleplay: estoy en una cafetería. Ayúdame a pedir algo y hacer una pregunta.',
  en: 'Roleplay: I am at a cafe. Help me order something and ask one question.',
  pt: 'Roleplay: estou em uma cafeteria. Ajude-me a pedir algo e fazer uma pergunta.',
  fr: 'Jeu de rôle : je suis dans un café. Aide-moi à commander et à poser une question.',
  it: 'Roleplay: sono in un bar. Aiutami a ordinare qualcosa e fare una domanda.',
  de: 'Rollenspiel: Ich bin in einem Cafe. Hilf mir, etwas zu bestellen und eine Frage zu stellen.',
  ja: 'ロールプレイ：カフェにいます。注文して質問する練習をしてください。',
  zh: '角色扮演：我在咖啡馆。帮我点东西并问一个问题。',
  ko: '역할극: 저는 카페에 있어요. 주문하고 질문하는 연습을 도와주세요.',
  ar: 'تمثيل دور: أنا في مقهى. ساعدني على الطلب وطرح سؤال.',
  hi: 'भूमिका-अभिनय: मैं एक कैफ़े में हूँ। कुछ ऑर्डर करने और एक सवाल पूछने में मेरी मदद करें।',
  nl: 'Rollenspel: Ik ben in een café. Help me iets te bestellen en één vraag te stellen.',
  pl: 'Scenka: jestem w kawiarni. Pomóż mi coś zamówić i zadać jedno pytanie.',
  tr: 'Rol yapma: Bir kafedeyim. Bir şey sipariş etmeme ve bir soru sormama yardım et.',
  id: 'Bermain peran: Saya berada di kafe. Bantu saya memesan sesuatu dan mengajukan satu pertanyaan.',
  ru: 'Ролевая игра: я в кафе. Помоги мне сделать заказ и задать один вопрос.',
};

const PRONUNCIATION = {
  es: 'Escucha y repite: Quiero hablar con más confianza cada día.',
  en: 'Listen and repeat: I want to speak with more confidence every day.',
  pt: 'Ouça e repita: Quero falar com mais confiança todos os dias.',
  fr: 'Écoute et répète : Je veux parler avec plus de confiance chaque jour.',
  it: 'Ascolta e ripeti: Voglio parlare con più sicurezza ogni giorno.',
  de: 'Hör zu und sprich nach: Ich möchte jeden Tag sicherer sprechen.',
  ja: '聞いて繰り返してください：毎日もっと自信を持って話したいです。',
  zh: '听并重复：我想每天更有信心地说话。',
  ko: '듣고 따라 말하세요: 저는 매일 더 자신 있게 말하고 싶어요.',
  ar: 'استمع وكرر: أريد أن أتكلم بثقة أكبر كل يوم.',
  hi: 'सुनें और दोहराएँ: मैं हर दिन अधिक आत्मविश्वास से बोलना चाहता या चाहती हूँ।',
  nl: 'Luister en herhaal: Ik wil elke dag met meer vertrouwen spreken.',
  pl: 'Posłuchaj i powtórz: chcę mówić z większą pewnością każdego dnia.',
  tr: 'Dinle ve tekrar et: Her gün daha özgüvenli konuşmak istiyorum.',
  id: 'Dengarkan dan ulangi: Saya ingin berbicara lebih percaya diri setiap hari.',
  ru: 'Послушай и повтори: я хочу говорить увереннее с каждым днём.',
};

const CONFIDENCE = {
  es: 'Hazme cinco preguntas fáciles y corrige solo un error importante.',
  en: 'Ask me five easy questions and correct only one important mistake.',
  pt: 'Faça cinco perguntas fáceis e corrija só um erro importante.',
  fr: 'Pose-moi cinq questions faciles et corrige seulement une erreur importante.',
  it: 'Fammi cinque domande facili e correggi solo un errore importante.',
  de: 'Stell mir fünf einfache Fragen und korrigiere nur einen wichtigen Fehler.',
  ja: '簡単な質問を五つしてください。大事な間違いだけ直してください。',
  zh: '请问我五个简单问题，只纠正一个重要错误。',
  ko: '쉬운 질문 다섯 개를 해 주세요. 중요한 실수 하나만 고쳐 주세요.',
  ar: 'اسألني خمسة أسئلة سهلة وصحح خطأ واحدا مهما فقط.',
  hi: 'मुझसे पाँच आसान सवाल पूछें और केवल एक महत्वपूर्ण गलती सुधारें।',
  nl: 'Stel me vijf makkelijke vragen en verbeter maar één belangrijke fout.',
  pl: 'Zadaj mi pięć łatwych pytań i popraw tylko jeden ważny błąd.',
  tr: 'Bana beş kolay soru sor ve yalnızca bir önemli hatayı düzelt.',
  id: 'Ajukan lima pertanyaan mudah dan koreksi hanya satu kesalahan penting.',
  ru: 'Задай мне пять простых вопросов и исправь только одну важную ошибку.',
};

const SKILL_CATEGORY = {
  speaking: 'roleplay',
  listening: 'listening',
  reading: 'vocab',
  writing: 'grammar',
  grammar: 'grammar',
  vocab: 'vocab',
  pronunciation: 'pronunciation',
};

function esc(s) {
  return String(s ?? '').trim();
}

function toMillis(value) {
  if (!value) return 0;
  if (Number.isFinite(Number(value))) return Number(value);
  if (typeof value.toMillis === 'function') {
    try { return value.toMillis(); } catch { return 0; }
  }
  if (typeof value.toDate === 'function') {
    try { return value.toDate().getTime(); } catch { return 0; }
  }
  return 0;
}

export function completionRuleForPrompt({ category = '', voiceMode = '', level = '' } = {}) {
  if (VOICE_ACTIVITY_MODES.includes(voiceMode)) {
    return { kind: 'accepted_turns', minTurns: 3, requiredSurface: 'voice' };
  }
  if (level === ABSOLUTE_BEGINNER_LEVEL
      || ['a0_survival', 'pronunciation', 'listening'].includes(category)
      || ['a0_survival', 'shadow_sprint', 'listen_answer'].includes(voiceMode)) {
    return { kind: 'accepted_turns', minTurns: 3, requiredSurface: 'voice' };
  }
  if (['grammar', 'repair', 'next_lesson', 'due_review'].includes(category)
      || voiceMode === 'repair_replay') {
    return { kind: 'accepted_turns', minTurns: 2, requiredSurface: 'any' };
  }
  if (['daily', 'roleplay', 'confidence', 'goal'].includes(category)) {
    return { kind: 'accepted_turns', minTurns: 3, requiredSurface: 'any' };
  }
  return null;
}

function nativeLabel(nativeLanguage) {
  return nameOf(nativeLanguage || 'en', 'en') || 'your language';
}

function targetLabel(language) {
  return nameOf(language || 'en', 'en') || String(language || 'English').toUpperCase();
}

function weakSkill(summary = {}, correctness = {}) {
  if (Number(correctness?.pronunciation?.total || 0) >= 2
      && Number(correctness?.pronunciation?.averageScore ?? 1) < 0.7) {
    return 'pronunciation';
  }
  const skills = summary.skills && typeof summary.skills === 'object' ? summary.skills : {};
  const entries = ['speaking', 'listening', 'grammar', 'vocab', 'pronunciation', 'writing']
    .filter((key) => Object.prototype.hasOwnProperty.call(skills, key) && Number.isFinite(Number(skills[key])))
    .map((key) => [key, Number(skills[key])]);
  // Increment-only counters do not contain evidence for missing skills. Avoid
  // labeling every cold-start learner's unobserved "speaking" as a weakness.
  if (entries.length < 2) return null;
  entries.sort((a, b) => a[1] - b[1]);
  return entries[0]?.[0] || null;
}

function lessonPrompt(language, level, lesson) {
  if (!lesson) return null;
  const curriculum = lesson.curriculum || {};
  const canDo = Array.isArray(curriculum.canDo) && curriculum.canDo.length ? ` Goal: ${curriculum.canDo[0]}.` : '';
  const topic = curriculum.topicTitle || lesson.topicTitle || '';
  return `Start my next ${targetLabel(language)} lesson: ${lesson.title}.${topic ? ` Topic: ${topic}.` : ''}${canDo} Keep it at CEFR ${level}.`;
}

function vocabPrompt(language, vocab = []) {
  const words = vocab.map((item) => esc(item.lemma || item.word)).filter(Boolean).slice(0, 3);
  if (!words.length) return `Help me learn three useful ${targetLabel(language)} words for daily life.`;
  return `Quiz me with these ${targetLabel(language)} words: ${words.join(', ')}.`;
}

function grammarPrompt(language, level) {
  const band = levelBand(level);
  if (band === 'advanced') return `Give me a ${targetLabel(language)} register challenge. I will answer, then you refine tone and grammar.`;
  if (band === 'intermediate') return `Give me one ${targetLabel(language)} sentence to improve. I will rewrite it, then you explain the grammar.`;
  return `Teach me one common ${targetLabel(language)} sentence pattern and ask me to make my own example.`;
}

function listeningPrompt(language) {
  return `Say one short ${targetLabel(language)} line, then ask me what it means.`;
}

function goalPrompt(language, level, goals = []) {
  const goal = Array.isArray(goals) ? goals.find(Boolean) : '';
  if (!goal) return null;
  return `Practice ${goal} in ${targetLabel(language)} at CEFR ${level}. Give me a realistic scenario.`;
}

function card({
  id,
  category,
  skill,
  level,
  title,
  titleKey,
  titleVars,
  promptText,
  nativeHint,
  nativeHintKey,
  nativeHintVars,
  topic,
  topicKey,
  recommendedMode = 'text',
  voiceMode = 'free_talk',
  scaffoldLevel = '',
  starterTurns = [],
  completionGoal = '',
  curriculum = null,
  displayTextKey,
  displayVars,
  targetPhrase = '',
  reasonCode = 'activity.reason.scenario',
  reasonVars,
  completionRule,
}) {
  const resolvedCompletionRule = completionRule === undefined
    ? completionRuleForPrompt({ category, voiceMode, level })
    : completionRule;
  return {
    id,
    category,
    skill,
    level,
    title,
    titleKey,
    titleVars: titleVars || {},
    promptText,
    nativeHint,
    nativeHintKey,
    nativeHintVars: nativeHintVars || {},
    displayTextKey: displayTextKey || nativeHintKey || '',
    displayVars: displayVars || nativeHintVars || {},
    targetPhrase,
    topic,
    topicKey,
    recommendedMode,
    voiceMode,
    scaffoldLevel,
    starterTurns: Array.isArray(starterTurns) ? starterTurns.filter(Boolean).slice(0, 4) : [],
    completionGoal,
    completionRule: resolvedCompletionRule,
    reasonCode,
    reasonVars: reasonVars || {},
    curriculum,
    launch: {
      text: { mode: 'text', promptId: id, ...(curriculum?.topicId ? { topicId: curriculum.topicId } : {}) },
      voice: { mode: 'voice', promptId: id, topic, voiceMode, ...(curriculum?.topicId ? { topicId: curriculum.topicId } : {}) },
    },
  };
}

function voiceModeForSkill(skill, category, level) {
  if (level === ABSOLUTE_BEGINNER_LEVEL) return 'a0_survival';
  if (skill === 'pronunciation') return 'shadow_sprint';
  if (skill === 'listening') return 'listen_answer';
  if (category === 'roleplay' || skill === 'speaking') return 'roleplay_quest';
  if (category === 'grammar' || skill === 'grammar' || skill === 'writing') return 'repair_replay';
  return 'free_talk';
}

function buildA0VoiceCards({ language, nativeLanguage }) {
  const target = targetLabel(language);
  const native = nativeLabel(nativeLanguage);
  const targetDisplay = nameOf(language, nativeLanguage) || target;
  const nativeDisplay = nameOf(nativeLanguage, nativeLanguage) || native;
  return [
    card({
      id: `a0-survival-${language}`,
      category: 'a0_survival',
      skill: 'speaking',
      level: ABSOLUTE_BEGINNER_LEVEL,
      title: 'A0 survival phrases',
      titleKey: 'chat.promptCards.a0Survival.title',
      promptText: `I am brand new to ${target}. Teach one survival phrase at a time. Explain in ${native}, then help me repeat.`,
      nativeHint: `No pressure: repeat one phrase or answer yes/no.`,
      nativeHintKey: 'chat.promptCards.a0Survival.hint',
      nativeHintVars: { target: targetDisplay, native: nativeDisplay },
      topic: 'A0 survival phrases',
      recommendedMode: 'voice',
      voiceMode: 'a0_survival',
      scaffoldLevel: 'native_first',
      starterTurns: [
        `Say one useful ${target} greeting.`,
        'Ask me to repeat it.',
        `Explain the meaning in ${native}.`,
      ],
      completionGoal: 'Learner repeats three survival phrases and knows when to use them.',
    }),
    card({
      id: `a0-shadow-${language}`,
      category: 'pronunciation',
      skill: 'pronunciation',
      level: ABSOLUTE_BEGINNER_LEVEL,
      title: 'Shadow sprint',
      titleKey: 'chat.promptCards.shadowSprint.title',
      promptText: `Say one very short ${target} phrase. I will repeat it. Coach only one sound or rhythm point.`,
      nativeHint: `Listen first, then copy the sound.`,
      nativeHintKey: 'chat.promptCards.shadowSprint.hint',
      topic: 'A0 shadow sprint',
      recommendedMode: 'voice',
      voiceMode: 'shadow_sprint',
      scaffoldLevel: 'repeat_first',
      starterTurns: [
        'Model a two-to-four-word phrase.',
        'Wait for my repeat.',
        'Give one tiny pronunciation fix.',
      ],
      completionGoal: 'Learner repeats five tiny phrases with one focused sound cue each.',
    }),
    card({
      id: `a0-listen-${language}`,
      category: 'listening',
      skill: 'listening',
      level: ABSOLUTE_BEGINNER_LEVEL,
      title: 'Listen and answer',
      titleKey: 'chat.promptCards.listenAnswer.title',
      promptText: `Say one short ${target} line, then ask me to choose or say the meaning in ${native}.`,
      nativeHint: `You can answer with one word.`,
      nativeHintKey: 'chat.promptCards.listenAnswer.hint',
      topic: 'A0 listening check',
      recommendedMode: 'voice',
      voiceMode: 'listen_answer',
      scaffoldLevel: 'recognition',
      starterTurns: [
        'Say one short line.',
        `Offer two meaning choices in ${native}.`,
        'Confirm and repeat the phrase.',
      ],
      completionGoal: 'Learner recognizes five short lines by meaning.',
    }),
    card({
      id: `a0-repair-${language}`,
      category: 'repair',
      skill: 'speaking',
      level: ABSOLUTE_BEGINNER_LEVEL,
      title: 'Tiny repair replay',
      titleKey: 'chat.promptCards.repairReplay.title',
      promptText: `Turn my last mistake into one tiny ${target} repeat-after-me drill. Keep instructions in ${native}.`,
      nativeHint: `Practice one useful fix, not a full lesson.`,
      nativeHintKey: 'chat.promptCards.repairReplay.hint',
      topic: 'A0 repair replay',
      recommendedMode: 'voice',
      voiceMode: 'repair_replay',
      scaffoldLevel: 'one_fix',
      starterTurns: [
        'Choose one useful correction.',
        'Model the corrected phrase.',
        'Ask me to repeat it twice.',
      ],
      completionGoal: 'Learner repairs one high-value mistake and repeats the corrected phrase.',
    }),
  ];
}

export function buildPromptCards({
  language = 'en',
  nativeLanguage = 'es',
  level = DEFAULT_LEVEL,
  summary = {},
  nextLesson = null,
  vocab = [],
  goals = [],
  correctness = {},
  curriculumProgress = [],
  practiceRuns = [],
} = {}) {
  level = normalizeLevel(level);
  const target = targetLabel(language);
  const native = nativeLabel(nativeLanguage);
  const targetDisplay = nameOf(language, nativeLanguage) || target;
  const nativeDisplay = nameOf(nativeLanguage, nativeLanguage) || native;
  const weak = weakSkill(summary, correctness);
  const weakCategory = SKILL_CATEGORY[weak] || 'roleplay';
  const now = Date.now();
  const dueVocab = vocab.filter((item) => {
    const dueAt = toMillis(item.nextDueAt || item.dueAt || item.nextReviewAt || item.reviewDueAt);
    return dueAt > 0 && dueAt <= now;
  });
  const stuck = (Array.isArray(curriculumProgress) ? curriculumProgress : [])
    .filter((item) => item && item.topicId && item.unlocked !== true
      && (Number(item.masteryScore || 0) > 0 || item.repair || Number(item.recentCorrectness ?? 1) < 0.7))
    .sort((a, b) => {
      const aScore = Number(a.recentCorrectness ?? 1) * 100 + Number(a.masteryScore || 0);
      const bScore = Number(b.recentCorrectness ?? 1) * 100 + Number(b.masteryScore || 0);
      return aScore - bScore;
    })[0] || null;
  const promptSet = [
    card({
      id: `daily-${language}-${level}`,
      category: 'daily',
      skill: 'speaking',
      level,
      title: 'Daily warm-up',
      titleKey: 'chat.promptCards.daily.title',
      promptText: DAILY_OPENERS[language] || DAILY_OPENERS.en,
      nativeHint: `Answer simply in ${target}. Use ${native} only if you get stuck.`,
      nativeHintKey: 'chat.promptCards.daily.hint',
      nativeHintVars: { target: targetDisplay, native: nativeDisplay },
      topic: 'daily warm-up',
      topicKey: 'chat.promptCards.daily.topic',
      recommendedMode: 'voice',
      voiceMode: level === ABSOLUTE_BEGINNER_LEVEL ? 'a0_survival' : 'free_talk',
      scaffoldLevel: level === ABSOLUTE_BEGINNER_LEVEL ? 'native_first' : '',
      completionGoal: level === ABSOLUTE_BEGINNER_LEVEL
        ? 'Learner says or repeats three tiny daily-life phrases.'
        : 'Learner speaks for a few relaxed turns.',
      targetPhrase: DAILY_OPENERS[language] || DAILY_OPENERS.en,
    }),
    card({
      id: `roleplay-${language}-${level}`,
      category: 'roleplay',
      skill: 'speaking',
      level,
      title: 'Real-life roleplay',
      titleKey: 'chat.promptCards.roleplay.title',
      promptText: ROLEPLAY[language] || ROLEPLAY.en,
      nativeHint: `The tutor plays the other person. You answer in ${target}.`,
      nativeHintKey: 'chat.promptCards.roleplay.hint',
      nativeHintVars: { target: targetDisplay },
      topic: 'cafe roleplay',
      topicKey: 'chat.promptCards.roleplay.topic',
      recommendedMode: 'voice',
      voiceMode: 'roleplay_quest',
      completionGoal: 'Learner completes the scenario goal with natural support.',
      targetPhrase: ROLEPLAY[language] || ROLEPLAY.en,
    }),
    card({
      id: `pronunciation-${language}-${level}`,
      category: 'pronunciation',
      skill: 'pronunciation',
      level,
      title: 'Pronunciation shadow',
      titleKey: 'chat.promptCards.pronunciation.title',
      promptText: PRONUNCIATION[language] || PRONUNCIATION.en,
      nativeHint: `Repeat aloud and ask for one sound to improve.`,
      nativeHintKey: 'chat.promptCards.pronunciation.hint',
      topic: 'pronunciation shadowing',
      topicKey: 'chat.promptCards.pronunciation.topic',
      recommendedMode: 'voice',
      voiceMode: 'shadow_sprint',
      scaffoldLevel: 'repeat_first',
      completionGoal: 'Learner repeats a short phrase and gets one sound or rhythm cue.',
      targetPhrase: PRONUNCIATION[language] || PRONUNCIATION.en,
    }),
    card({
      id: `grammar-${language}-${level}`,
      category: 'grammar',
      skill: 'grammar',
      level,
      title: 'Grammar repair',
      titleKey: 'chat.promptCards.grammar.title',
      promptText: grammarPrompt(language, level),
      nativeHint: `You will get one focused correction, not a long lecture.`,
      nativeHintKey: 'chat.promptCards.grammar.hint',
      topic: 'grammar repair',
      topicKey: 'chat.promptCards.grammar.topic',
      voiceMode: 'repair_replay',
      completionGoal: 'Learner repairs one useful pattern and reuses it once.',
    }),
    card({
      id: `vocab-${language}-${level}`,
      category: 'vocab',
      skill: 'vocab',
      level,
      title: 'Saved-word recall',
      titleKey: 'chat.promptCards.vocab.title',
      promptText: vocabPrompt(language, vocab),
      nativeHint: `Try to use each word in a complete ${target} sentence.`,
      nativeHintKey: 'chat.promptCards.vocab.hint',
      nativeHintVars: { target: targetDisplay },
      topic: 'vocabulary recall',
      topicKey: 'chat.promptCards.vocab.topic',
    }),
    card({
      id: `listening-${language}-${level}`,
      category: 'listening',
      skill: 'listening',
      level,
      title: 'Listening check',
      titleKey: 'chat.promptCards.listening.title',
      promptText: listeningPrompt(language),
      nativeHint: `Listen first, then answer what you understood.`,
      nativeHintKey: 'chat.promptCards.listening.hint',
      topic: 'listening comprehension',
      topicKey: 'chat.promptCards.listening.topic',
      recommendedMode: 'voice',
      voiceMode: 'listen_answer',
      scaffoldLevel: level === ABSOLUTE_BEGINNER_LEVEL ? 'recognition' : '',
      completionGoal: 'Learner understands one short spoken line and answers meaning.',
    }),
    card({
      id: `confidence-${language}-${level}`,
      category: 'confidence',
      skill: 'speaking',
      level,
      title: 'Confidence builder',
      titleKey: 'chat.promptCards.confidence.title',
      promptText: CONFIDENCE[language] || CONFIDENCE.en,
      nativeHint: `Low pressure. The tutor keeps it easy and encouraging.`,
      nativeHintKey: 'chat.promptCards.confidence.hint',
      topic: 'confidence builder',
      topicKey: 'chat.promptCards.confidence.topic',
      recommendedMode: 'voice',
      voiceMode: level === ABSOLUTE_BEGINNER_LEVEL ? 'a0_survival' : 'free_talk',
      completionGoal: 'Learner completes five low-pressure turns.',
      targetPhrase: CONFIDENCE[language] || CONFIDENCE.en,
    }),
  ];

  if (dueVocab.length) {
    promptSet.unshift(card({
      id: `due-vocab-${language}-${level}`,
      category: 'due_review',
      skill: 'vocab',
      level,
      title: 'Due vocabulary review',
      titleKey: 'chat.promptCards.vocab.title',
      promptText: vocabPrompt(language, dueVocab),
      nativeHint: `Review the words that are due now and use each in ${target}.`,
      nativeHintKey: 'chat.promptCards.vocab.hint',
      nativeHintVars: { target: targetDisplay },
      topic: 'due vocabulary review',
      topicKey: 'chat.promptCards.vocab.topic',
      voiceMode: 'free_talk',
      completionGoal: 'Learner recalls and reuses the due words.',
      reasonCode: 'activity.reason.vocab',
      reasonVars: { count: dueVocab.length },
    }));
  }

  if (stuck) {
    const canonicalTopic = topicById(stuck.topicId);
    if (canonicalTopic) {
      const repairSkill = stuck.repair?.skill || stuck.weakSkill || canonicalTopic.skillTargets?.[0] || 'speaking';
      promptSet.unshift(card({
        id: `repair-${language}-${canonicalTopic.topicId}`,
        category: 'repair_evidence',
        skill: repairSkill,
        level,
        title: 'Practice repair',
        titleKey: 'home.next.repairCta',
        promptText: `Help me repair ${repairSkill} for ${canonicalTopic.title} in ${target}.`,
        nativeHint: 'This topic has recent evidence that needs another focused attempt.',
        nativeHintKey: 'chat.promptCards.focus.hint',
        topic: canonicalTopic.title,
        recommendedMode: ['speaking', 'pronunciation', 'listening'].includes(repairSkill) ? 'voice' : 'text',
        voiceMode: voiceModeForSkill(repairSkill, 'repair', level),
        completionGoal: canonicalTopic.canDo?.[0] || 'Learner completes a focused repair attempt.',
        curriculum: canonicalTopic,
        completionRule: level === ABSOLUTE_BEGINNER_LEVEL
          ? { kind: 'accepted_turns', minTurns: 3, requiredSurface: 'voice' }
          : { kind: 'accepted_turns', minTurns: 2, requiredSurface: 'any' },
        reasonCode: 'activity.reason.practice',
        reasonVars: { topic: canonicalTopic.title, skill: repairSkill },
      }));
    }
  }

  const nextLessonPrompt = lessonPrompt(language, level, nextLesson);
  if (nextLessonPrompt) {
    const curriculum = nextLesson.curriculum ? { ...nextLesson.curriculum,
      lessonId: nextLesson.id, lessonKind: nextLesson.lessonKind || nextLesson.kind || '' } : null;
    const lessonSkill = curriculum?.skillTargets?.[0] || nextLesson.type || 'grammar';
    promptSet.splice(2, 0, card({
      id: `lesson-${language}-${nextLesson.id || 'next'}`,
      category: 'next_lesson',
      skill: lessonSkill,
      level,
      title: 'Next lesson',
      titleKey: 'chat.promptCards.nextLesson.title',
      promptText: nextLessonPrompt,
      nativeHint: `Continue your structured ${target} path.`,
      nativeHintKey: 'chat.promptCards.nextLesson.hint',
      nativeHintVars: { target: targetDisplay },
      topic: curriculum?.topicTitle || `lesson:${nextLesson.title || 'next'}`,
      voiceMode: voiceModeForSkill(lessonSkill, 'next_lesson', level),
      completionGoal: curriculum?.canDo?.[0] || 'Learner completes the next course topic step.',
      curriculum,
      reasonCode: 'chat.promptCards.nextLesson.hint',
      reasonVars: { lesson: nextLesson.title || '' },
    }));
  }

  const goalText = goalPrompt(language, level, goals);
  if (goalText) {
    promptSet.push(card({
      id: `goal-${language}-${level}`,
      category: 'goal',
      skill: 'speaking',
      level,
      title: 'Goal practice',
      titleKey: 'chat.promptCards.goal.title',
      promptText: goalText,
      nativeHint: `This is based on the learning goal you chose.`,
      nativeHintKey: 'chat.promptCards.goal.hint',
      topic: 'learner goal practice',
      topicKey: 'chat.promptCards.goal.topic',
      recommendedMode: 'voice',
      voiceMode: 'roleplay_quest',
      completionGoal: 'Learner practices the selected goal in a realistic mini-scenario.',
      reasonCode: 'chat.promptCards.goal.hint',
      reasonVars: { goal: Array.isArray(goals) ? goals.find(Boolean) || '' : '' },
    }));
  }

  if (weak) {
    promptSet.unshift(card({
      id: `focus-${language}-${level}-${weak}`,
      category: weakCategory,
      skill: weak,
      level,
      title: `Focus: ${weak}`,
      titleKey: 'chat.promptCards.focus.title',
      titleVars: { skill: weak },
      promptText: `Help me practice my weakest skill: ${weak}. Keep it in ${target} at CEFR ${level}.`,
      nativeHint: `This comes from your progress balance.`,
      nativeHintKey: 'chat.promptCards.focus.hint',
      topic: `weak skill ${weak}`,
      recommendedMode: ['speaking', 'pronunciation', 'listening'].includes(weak) ? 'voice' : 'text',
      voiceMode: voiceModeForSkill(weak, weakCategory, level),
      completionGoal: `Learner gets one focused ${weak} practice win.`,
      reasonCode: 'chat.promptCards.focus.hint',
      reasonVars: { skill: weak },
    }));
  }

  const a0Cards = level === ABSOLUTE_BEGINNER_LEVEL
    ? buildA0VoiceCards({ language, nativeLanguage })
    : [];
  // A0 keeps phrase recognition/repetition. Open-ended activities start at A1;
  // abstract comparison starts at B1. Pick a real topic at the selected level.
  const requestedTopic = topicById(nextLesson?.curriculum?.topicId);
  const activityTopic = requestedTopic?.level === level ? requestedTopic
    : topicsForLevel(level).find((topic) => topic.skillTargets.includes('speaking'));
  const voiceCards = level === ABSOLUTE_BEGINNER_LEVEL ? [] : VOICE_ACTIVITY_MODES
    .filter((mode) => mode !== 'explain_compare' || ['B1', 'B2', 'C1', 'C2'].includes(level))
    .map((voiceMode) => {
      const copy = voiceActivityCopy(voiceMode, nativeLanguage);
      return card({
        id: `voice-${voiceMode}-${language}-${level}`,
        category: voiceMode === 'clarify_confirm' ? 'listening' : 'roleplay',
        skill: voiceMode === 'clarify_confirm' ? 'listening' : 'speaking',
        level,
        title: copy.title,
        titleKey: `voiceActivities.${voiceMode}.title`,
        nativeHint: copy.hint,
        nativeHintKey: `voiceActivities.${voiceMode}.hint`,
        promptText: copy.hint,
        topic: copy.title,
        topicKey: `voiceActivities.${voiceMode}.title`,
        recommendedMode: 'voice',
        voiceMode,
        scaffoldLevel: ['A1', 'A2'].includes(level) ? 'one_sentence_with_choices' : 'one_followup_at_a_time',
        completionGoal: 'Complete three relevant spoken exchanges; practice completion is not a proficiency assessment.',
        curriculum: activityTopic ? {
          topicId: activityTopic.topicId, topicTitle: activityTopic.title, level,
          canDo: activityTopic.canDo, skillTargets: activityTopic.skillTargets,
        } : null,
      });
    });
  const combined = [...a0Cards, ...voiceCards, ...promptSet];
  const priorityRank = { repair_evidence: 0, due_review: 1, next_lesson: 2, goal: 3 };
  const priority = combined
    .filter((item) => item.id.startsWith('focus-') || Object.prototype.hasOwnProperty.call(priorityRank, item.category))
    .sort((a, b) => {
      const aRank = a.id.startsWith('focus-') ? 4 : priorityRank[a.category];
      const bRank = b.id.startsWith('focus-') ? 4 : priorityRank[b.category];
      return aRank - bRank;
    });
  const rest = combined.filter((item) => !priority.includes(item));
  const recent = new Set([
    ...(Array.isArray(summary.recentPromptIds) ? summary.recentPromptIds : []),
    ...(Array.isArray(practiceRuns) ? practiceRuns
      .filter((run) => ['completed', 'abandoned', 'superseded'].includes(run?.status))
      .map((run) => run.promptId)
      .filter(Boolean) : []),
  ]);
  const freshRest = rest.filter((item) => !recent.has(item.id));
  const repeatedRest = rest.filter((item) => recent.has(item.id));
  return [...priority, ...freshRest, ...repeatedRest].map((item) => {
    const teaching = beginnerTeaching({ level, language, nativeLanguage,
      topicId: item.curriculum?.topicId, lessonId: item.curriculum?.lessonId || '', lessonKind: item.curriculum?.lessonKind });
    if (!teaching) return item;
    const requiresAudio = ['speaking', 'pronunciation', 'listening'].includes(item.skill);
    return { ...item, teaching, promptText: teaching.instruction,
      nativeHint: `${teaching.instruction} ${teaching.currentPhrase.target} = ${teaching.currentPhrase.meaning}`,
      displayTextKey: '', nativeHintKey: '', targetPhrase: teaching.currentPhrase.target,
      starterTurns: [teaching.currentPhrase.target], completionGoal: teaching.objective,
      voiceMode: requiresAudio ? item.voiceMode : 'a0_survival',
      completionRule: { kind: 'accepted_turns', minTurns: 2, requiredSurface: requiresAudio ? 'voice' : 'any' } };
  });
}
