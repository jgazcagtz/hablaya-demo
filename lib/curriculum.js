import { DEFAULT_LEVEL, HABLAYA_LEVELS, normalizeLevel } from './levels.js';
import { A0_CONTENT_REVISION, A0_TOPIC_ORDER, applyA0ScaffoldingToPlan } from './a0-scaffold.js';

export const CURRICULUM_VERSION = 2;

export const CURRICULUM_SKILLS = [
  'speaking',
  'listening',
  'reading',
  'writing',
  'grammar',
  'vocab',
  'pronunciation',
  'culture',
  'mediation',
];

export const ACTIVITY_BINDINGS = [
  'lesson',
  'talk',
  'voice',
  'practice',
  'games',
  'vocab',
  'mastery_check',
  'repair',
  'spaced_review',
];

const DEFAULT_MISSIONS = {
  lesson: 1,
  talk: 1,
  voice: 1,
  practice: 1,
  games: 1,
  vocab: 3,
  masteryCheck: 1,
};

export const DEFAULT_MASTERY_CRITERIA = {
  masteryCheckScore: 0.8,
  missionCompletionRatio: 1,
  recentCorrectness: 0.65,
  spacedReviewCount: 1,
  unlockScore: 75,
};

const TOPIC_BLUEPRINTS = {
  A0: [
    {
      slug: 'sounds-script',
      title: 'Sounds and Script',
      canDo: ['I can recognize the writing system and copy key sounds.', 'I can repeat tiny phrases with one clear sound goal.'],
      skillTargets: ['listening', 'pronunciation', 'reading'],
      grammarFocus: ['sound-letter mapping', 'word boundaries'],
      vocabDomains: ['alphabet', 'names', 'classroom commands'],
      pronunciationFocus: ['core vowels and consonants', 'stress or tone awareness'],
      cultureFocus: ['how people spell names and ask for repetition'],
      activityBindings: ['lesson', 'voice', 'practice', 'games', 'spaced_review'],
      missionRequirements: { ...DEFAULT_MISSIONS, talk: 0, vocab: 2 },
    },
    {
      slug: 'greetings',
      title: 'Greetings and Names',
      canDo: ['I can greet someone and say my name.', 'I can understand a simple greeting and answer with help.'],
      skillTargets: ['speaking', 'listening', 'pronunciation'],
      grammarFocus: ['formulaic chunks', 'I am / my name is'],
      vocabDomains: ['greetings', 'names', 'polite words'],
      pronunciationFocus: ['rhythm of greetings'],
      cultureFocus: ['formal and informal greetings'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'mastery_check'],
    },
    {
      slug: 'survival-phrases',
      title: 'Survival Phrases',
      canDo: ['I can ask for help, repetition, and slower speech.', 'I can use yes, no, please, and thank you in context.'],
      skillTargets: ['speaking', 'listening', 'vocab'],
      grammarFocus: ['fixed requests', 'question intonation'],
      vocabDomains: ['help', 'clarification', 'politeness'],
      pronunciationFocus: ['clear sentence endings'],
      cultureFocus: ['polite interruption and repair phrases'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'games', 'repair'],
    },
    {
      slug: 'numbers-time',
      title: 'Numbers and Time',
      canDo: ['I can recognize numbers, prices, and simple times.', 'I can answer a very short number or time question.'],
      skillTargets: ['listening', 'speaking', 'vocab'],
      grammarFocus: ['numbers as chunks', 'what time is it'],
      vocabDomains: ['numbers', 'days', 'time'],
      pronunciationFocus: ['number stress and similar sounds'],
      cultureFocus: ['common time formats and punctuality phrases'],
      activityBindings: ['lesson', 'voice', 'games', 'vocab', 'spaced_review'],
    },
    {
      slug: 'cafe-basics',
      title: 'Cafe Basics',
      canDo: ['I can order one item politely.', 'I can understand a simple cafe question.'],
      skillTargets: ['speaking', 'listening', 'vocab'],
      grammarFocus: ['I want / I would like', 'this / that'],
      vocabDomains: ['drinks', 'food', 'prices'],
      pronunciationFocus: ['polite request rhythm'],
      cultureFocus: ['ordering customs and service phrases'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'games', 'vocab'],
    },
    {
      slug: 'directions-help',
      title: 'Directions and Help',
      canDo: ['I can ask where something is.', 'I can understand a short direction with gestures or repetition.'],
      skillTargets: ['speaking', 'listening', 'vocab'],
      grammarFocus: ['where is', 'left/right/near'],
      vocabDomains: ['places', 'directions', 'emergency help'],
      pronunciationFocus: ['place-name clarity'],
      cultureFocus: ['asking strangers for help politely'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'mastery_check', 'spaced_review'],
    },
  ],
  A1: [
    {
      slug: 'self-family',
      title: 'Self and Family',
      canDo: ['I can introduce myself and family in simple sentences.', 'I can ask and answer basic personal questions.'],
      skillTargets: ['speaking', 'listening', 'grammar', 'pronunciation'],
      grammarFocus: ['subject pronouns', 'be/have basics', 'simple questions'],
      vocabDomains: ['family', 'countries', 'jobs'],
      pronunciationFocus: ['sentence stress in introductions'],
      cultureFocus: ['what personal questions are appropriate'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'vocab'],
    },
    {
      slug: 'routines',
      title: 'Daily Routines',
      canDo: ['I can describe a normal day.', 'I can say when I do common activities.'],
      skillTargets: ['speaking', 'reading', 'grammar', 'pronunciation'],
      grammarFocus: ['present simple', 'frequency words', 'time expressions'],
      vocabDomains: ['daily actions', 'workday', 'free time'],
      pronunciationFocus: ['linking common routine phrases'],
      cultureFocus: ['daily schedule norms'],
      activityBindings: ['lesson', 'talk', 'practice', 'games', 'spaced_review'],
    },
    {
      slug: 'shopping-food',
      title: 'Shopping and Food',
      canDo: ['I can buy basic items and ask the price.', 'I can name common food preferences.'],
      skillTargets: ['speaking', 'listening', 'vocab'],
      grammarFocus: ['countable nouns', 'some/any basics', 'polite requests'],
      vocabDomains: ['shops', 'food', 'money'],
      pronunciationFocus: ['prices and quantities'],
      cultureFocus: ['market and store etiquette'],
      activityBindings: ['lesson', 'voice', 'practice', 'games', 'vocab'],
    },
    {
      slug: 'travel-basics',
      title: 'Travel Basics',
      canDo: ['I can ask for tickets, rooms, and basic travel help.', 'I can understand short travel instructions.'],
      skillTargets: ['speaking', 'listening', 'reading'],
      grammarFocus: ['there is/are', 'imperatives', 'simple modals'],
      vocabDomains: ['transport', 'hotel', 'documents'],
      pronunciationFocus: ['place names and confirmation checks'],
      cultureFocus: ['transport and hotel norms'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'games'],
    },
    {
      slug: 'city-home',
      title: 'City and Home',
      canDo: ['I can describe where I live.', 'I can ask about places in a city.'],
      skillTargets: ['speaking', 'reading', 'vocab'],
      grammarFocus: ['prepositions of place', 'there is/are', 'adjectives'],
      vocabDomains: ['home', 'rooms', 'city places'],
      pronunciationFocus: ['short descriptive phrases'],
      cultureFocus: ['housing and neighborhood talk'],
      activityBindings: ['lesson', 'practice', 'games', 'vocab', 'spaced_review'],
    },
    {
      slug: 'simple-plans',
      title: 'Simple Plans',
      canDo: ['I can say what I am going to do.', 'I can invite someone and respond simply.'],
      skillTargets: ['speaking', 'listening', 'grammar'],
      grammarFocus: ['near future', 'would like', 'simple invitations'],
      vocabDomains: ['plans', 'weekend', 'activities'],
      pronunciationFocus: ['question intonation'],
      cultureFocus: ['accepting and declining politely'],
      activityBindings: ['lesson', 'talk', 'voice', 'mastery_check', 'spaced_review'],
    },
  ],
  A2: [
    {
      slug: 'errands-services',
      title: 'Errands and Services',
      canDo: ['I can handle common errands with prepared phrases.', 'I can explain a simple service need.'],
      skillTargets: ['speaking', 'listening', 'vocab', 'pronunciation'],
      grammarFocus: ['polite requests', 'need to', 'object phrases'],
      vocabDomains: ['bank', 'post office', 'repairs', 'appointments'],
      pronunciationFocus: ['clear requests and confirmations'],
      cultureFocus: ['service-counter expectations'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'games'],
    },
    {
      slug: 'work-school-basics',
      title: 'Work and School Basics',
      canDo: ['I can describe my work or study situation.', 'I can make simple arrangements.'],
      skillTargets: ['speaking', 'writing', 'grammar', 'pronunciation'],
      grammarFocus: ['present and future contrast', 'can/have to', 'basic email phrases'],
      vocabDomains: ['tasks', 'schedule', 'classes', 'meetings'],
      pronunciationFocus: ['professional key phrases'],
      cultureFocus: ['basic workplace and classroom politeness'],
      activityBindings: ['lesson', 'talk', 'practice', 'vocab', 'mastery_check'],
    },
    {
      slug: 'health',
      title: 'Health and Body',
      canDo: ['I can describe common symptoms.', 'I can understand basic health advice.'],
      skillTargets: ['speaking', 'listening', 'vocab'],
      grammarFocus: ['should', 'feel/have', 'past time markers'],
      vocabDomains: ['body', 'symptoms', 'medicine'],
      pronunciationFocus: ['body-part and symptom clarity'],
      cultureFocus: ['clinic and pharmacy expectations'],
      activityBindings: ['lesson', 'voice', 'practice', 'games', 'repair'],
    },
    {
      slug: 'travel-problems',
      title: 'Travel Problems',
      canDo: ['I can report a travel problem and ask what to do.', 'I can understand simple solutions.'],
      skillTargets: ['speaking', 'listening', 'mediation'],
      grammarFocus: ['past simple basics', 'because', 'can/could'],
      vocabDomains: ['delays', 'lost items', 'complaints'],
      pronunciationFocus: ['stress for urgent information'],
      cultureFocus: ['polite complaint style'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'games'],
    },
    {
      slug: 'past-stories',
      title: 'Past Stories',
      canDo: ['I can tell a short past story.', 'I can ask follow-up questions about past events.'],
      skillTargets: ['speaking', 'writing', 'grammar'],
      grammarFocus: ['past simple / perfective basics', 'sequence words'],
      vocabDomains: ['events', 'travel', 'weekend stories'],
      pronunciationFocus: ['past endings or aspect markers'],
      cultureFocus: ['storytelling norms'],
      activityBindings: ['lesson', 'talk', 'practice', 'vocab', 'spaced_review'],
    },
    {
      slug: 'opinions',
      title: 'Opinions and Preferences',
      canDo: ['I can give a simple opinion with a reason.', 'I can agree and disagree politely.'],
      skillTargets: ['speaking', 'listening', 'grammar'],
      grammarFocus: ['comparatives', 'because', 'opinion frames'],
      vocabDomains: ['media', 'food', 'places', 'preferences'],
      pronunciationFocus: ['intonation for agreement and disagreement'],
      cultureFocus: ['softening disagreement'],
      activityBindings: ['lesson', 'talk', 'voice', 'mastery_check', 'spaced_review'],
    },
  ],
  B1: [
    {
      slug: 'narratives',
      title: 'Narratives and Experience',
      canDo: ['I can tell connected stories about experiences.', 'I can ask for details and clarify timeline.'],
      skillTargets: ['speaking', 'writing', 'grammar', 'pronunciation'],
      grammarFocus: ['past tense contrasts', 'linkers', 'relative clauses'],
      vocabDomains: ['life events', 'travel', 'memories'],
      pronunciationFocus: ['chunking longer turns'],
      cultureFocus: ['turn-taking in stories'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'spaced_review'],
    },
    {
      slug: 'problem-solving',
      title: 'Problem Solving',
      canDo: ['I can explain a problem and propose solutions.', 'I can negotiate simple next steps.'],
      skillTargets: ['speaking', 'listening', 'mediation'],
      grammarFocus: ['conditionals basics', 'modals of advice', 'cause/effect'],
      vocabDomains: ['problems', 'solutions', 'planning'],
      pronunciationFocus: ['emphasis for priorities'],
      cultureFocus: ['collaborative problem solving'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'games', 'repair'],
    },
    {
      slug: 'media-news',
      title: 'Media and News',
      canDo: ['I can summarize a short article or video.', 'I can separate main idea from details.'],
      skillTargets: ['reading', 'listening', 'writing'],
      grammarFocus: ['reported information', 'passive basics', 'discourse markers'],
      vocabDomains: ['news', 'media', 'opinions'],
      pronunciationFocus: ['news-style keywords'],
      cultureFocus: ['media literacy and source tone'],
      activityBindings: ['lesson', 'practice', 'games', 'vocab', 'mastery_check'],
    },
    {
      slug: 'culture',
      title: 'Culture and Social Norms',
      canDo: ['I can compare customs simply.', 'I can ask about expectations in a new setting.'],
      skillTargets: ['speaking', 'culture', 'mediation'],
      grammarFocus: ['comparisons', 'used to / usually', 'soft questions'],
      vocabDomains: ['customs', 'holidays', 'social behavior'],
      pronunciationFocus: ['polite curiosity tone'],
      cultureFocus: ['register, politeness, and local norms'],
      activityBindings: ['lesson', 'talk', 'practice', 'vocab', 'spaced_review'],
    },
    {
      slug: 'work-meetings',
      title: 'Work Meetings',
      canDo: ['I can participate in a simple meeting.', 'I can clarify tasks and deadlines.'],
      skillTargets: ['speaking', 'listening', 'writing', 'pronunciation'],
      grammarFocus: ['future arrangements', 'action items', 'clarification phrases'],
      vocabDomains: ['meetings', 'tasks', 'deadlines'],
      pronunciationFocus: ['concise professional turns'],
      cultureFocus: ['meeting etiquette and directness'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'games'],
    },
    {
      slug: 'reasons-arguments',
      title: 'Reasons and Arguments',
      canDo: ['I can support an opinion with reasons.', 'I can respond to a different point of view.'],
      skillTargets: ['speaking', 'writing', 'grammar'],
      grammarFocus: ['although/however', 'conditionals', 'supporting examples'],
      vocabDomains: ['debate', 'values', 'recommendations'],
      pronunciationFocus: ['contrastive stress'],
      cultureFocus: ['polite disagreement and evidence'],
      activityBindings: ['lesson', 'talk', 'voice', 'mastery_check', 'spaced_review'],
    },
  ],
  B2: [
    {
      slug: 'debate',
      title: 'Debate and Stance',
      canDo: ['I can defend a viewpoint with evidence.', 'I can respond to counterarguments.'],
      skillTargets: ['speaking', 'listening', 'writing'],
      grammarFocus: ['concession', 'hedging', 'complex connectors'],
      vocabDomains: ['public issues', 'evidence', 'tradeoffs'],
      pronunciationFocus: ['emphasis and pacing in argument'],
      cultureFocus: ['debate norms and respectful challenge'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'mastery_check'],
    },
    {
      slug: 'negotiation',
      title: 'Negotiation',
      canDo: ['I can negotiate options and constraints.', 'I can reach a compromise politely.'],
      skillTargets: ['speaking', 'listening', 'mediation'],
      grammarFocus: ['conditionals', 'softeners', 'proposal language'],
      vocabDomains: ['constraints', 'offers', 'compromise'],
      pronunciationFocus: ['diplomatic intonation'],
      cultureFocus: ['directness and saving face'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'games', 'repair'],
    },
    {
      slug: 'professional-fluency',
      title: 'Professional Fluency',
      canDo: ['I can explain projects and responsibilities clearly.', 'I can handle professional follow-up.'],
      skillTargets: ['speaking', 'writing', 'grammar'],
      grammarFocus: ['passive voice', 'nominalization basics', 'formal email structure'],
      vocabDomains: ['projects', 'metrics', 'collaboration'],
      pronunciationFocus: ['clarity in longer professional phrases'],
      cultureFocus: ['professional register choices'],
      activityBindings: ['lesson', 'talk', 'practice', 'vocab', 'spaced_review'],
    },
    {
      slug: 'idioms-register',
      title: 'Idioms and Register',
      canDo: ['I can recognize common idioms and adjust formality.', 'I can choose a more natural phrase for the situation.'],
      skillTargets: ['listening', 'culture', 'vocab', 'pronunciation'],
      grammarFocus: ['phrasal or idiomatic chunks', 'register shifts'],
      vocabDomains: ['idioms', 'collocations', 'tone'],
      pronunciationFocus: ['reduced forms and connected speech'],
      cultureFocus: ['when idioms sound natural or risky'],
      activityBindings: ['lesson', 'voice', 'games', 'vocab', 'repair'],
    },
    {
      slug: 'presentations',
      title: 'Presentations',
      canDo: ['I can give a structured short presentation.', 'I can answer predictable audience questions.'],
      skillTargets: ['speaking', 'listening', 'writing', 'pronunciation'],
      grammarFocus: ['signposting', 'emphasis', 'summaries'],
      vocabDomains: ['presentation structure', 'data', 'questions'],
      pronunciationFocus: ['pausing and stress for clarity'],
      cultureFocus: ['audience expectations'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'mastery_check'],
    },
    {
      slug: 'complex-grammar',
      title: 'Complex Grammar in Action',
      canDo: ['I can use complex structures to express nuance.', 'I can repair grammar that changes meaning.'],
      skillTargets: ['grammar', 'writing', 'speaking'],
      grammarFocus: ['subordinate clauses', 'conditionals', 'aspect and modality'],
      vocabDomains: ['hypotheticals', 'analysis', 'precision'],
      pronunciationFocus: ['long sentence grouping'],
      cultureFocus: ['precision versus naturalness'],
      activityBindings: ['lesson', 'practice', 'games', 'repair', 'spaced_review'],
    },
  ],
  C1: [
    {
      slug: 'register-shifts',
      title: 'Register Shifts',
      canDo: ['I can shift between casual, neutral, and formal styles.', 'I can explain why a phrase fits a setting.'],
      skillTargets: ['speaking', 'writing', 'culture'],
      grammarFocus: ['register-sensitive forms', 'stance markers', 'softening'],
      vocabDomains: ['formal style', 'casual style', 'professional tone'],
      pronunciationFocus: ['tone and pacing by register'],
      cultureFocus: ['social distance and power dynamics'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'repair'],
    },
    {
      slug: 'persuasive-writing',
      title: 'Persuasive Writing',
      canDo: ['I can write a persuasive text with structure and nuance.', 'I can revise tone for a target reader.'],
      skillTargets: ['writing', 'grammar', 'reading'],
      grammarFocus: ['cohesion', 'rhetorical connectors', 'nominalization'],
      vocabDomains: ['persuasion', 'evidence', 'audience'],
      pronunciationFocus: ['reading persuasive prose aloud'],
      cultureFocus: ['persuasive conventions by context'],
      activityBindings: ['lesson', 'practice', 'vocab', 'mastery_check', 'spaced_review'],
    },
    {
      slug: 'academic-professional',
      title: 'Academic and Professional Tasks',
      canDo: ['I can synthesize sources and explain implications.', 'I can complete complex professional tasks with minimal support.'],
      skillTargets: ['reading', 'writing', 'mediation'],
      grammarFocus: ['synthesis frames', 'precision clauses', 'citation language'],
      vocabDomains: ['research', 'strategy', 'analysis'],
      pronunciationFocus: ['clear delivery of dense information'],
      cultureFocus: ['expectations for evidence and attribution'],
      activityBindings: ['lesson', 'talk', 'practice', 'vocab', 'spaced_review'],
    },
    {
      slug: 'humor',
      title: 'Humor and Playful Language',
      canDo: ['I can recognize why a joke or playful phrase works.', 'I can use light humor without sounding rude.'],
      skillTargets: ['listening', 'culture', 'speaking', 'pronunciation'],
      grammarFocus: ['double meanings', 'irony markers', 'ellipsis'],
      vocabDomains: ['humor', 'slang', 'wordplay'],
      pronunciationFocus: ['timing and intonation'],
      cultureFocus: ['humor boundaries and risk'],
      activityBindings: ['lesson', 'talk', 'voice', 'games', 'repair'],
    },
    {
      slug: 'implicit-meaning',
      title: 'Implicit Meaning',
      canDo: ['I can infer attitude, implication, and unsaid meaning.', 'I can respond tactfully to indirect language.'],
      skillTargets: ['listening', 'reading', 'culture'],
      grammarFocus: ['pragmatic markers', 'modal nuance', 'implication'],
      vocabDomains: ['subtext', 'attitude', 'diplomacy'],
      pronunciationFocus: ['intonation cues for implication'],
      cultureFocus: ['indirectness and politeness'],
      activityBindings: ['lesson', 'voice', 'practice', 'games', 'mastery_check'],
    },
    {
      slug: 'high-stakes-speaking',
      title: 'High-Stakes Speaking',
      canDo: ['I can handle challenging professional or social conversations.', 'I can recover smoothly from misunderstandings.'],
      skillTargets: ['speaking', 'listening', 'mediation', 'pronunciation'],
      grammarFocus: ['repair strategies', 'stance and certainty', 'summarizing'],
      vocabDomains: ['conflict', 'leadership', 'risk'],
      pronunciationFocus: ['calm pacing under pressure'],
      cultureFocus: ['conflict style and diplomacy'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'repair', 'spaced_review'],
    },
  ],
  C2: [
    {
      slug: 'native-like-nuance',
      title: 'Native-Like Nuance',
      canDo: ['I can choose wording that conveys precise attitude.', 'I can notice subtle differences between near-synonyms.'],
      skillTargets: ['speaking', 'listening', 'vocab', 'grammar', 'pronunciation'],
      grammarFocus: ['micro-register choices', 'collocation precision', 'stance'],
      vocabDomains: ['nuance', 'collocations', 'style'],
      pronunciationFocus: ['fine-grained intonation choices'],
      cultureFocus: ['naturalness and identity'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'spaced_review'],
    },
    {
      slug: 'rhetoric',
      title: 'Rhetoric and Style',
      canDo: ['I can analyze and produce sophisticated rhetorical effects.', 'I can adapt style to persuade or move an audience.'],
      skillTargets: ['writing', 'speaking', 'reading'],
      grammarFocus: ['parallelism', 'rhetorical framing', 'emphasis'],
      vocabDomains: ['rhetoric', 'tone', 'genre'],
      pronunciationFocus: ['oratorical rhythm'],
      cultureFocus: ['public style traditions'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'mastery_check'],
    },
    {
      slug: 'specialized-domains',
      title: 'Specialized Domains',
      canDo: ['I can operate in a specialized domain with precise terminology.', 'I can explain technical ideas to different audiences.'],
      skillTargets: ['reading', 'writing', 'mediation'],
      grammarFocus: ['technical definitions', 'classification', 'precision'],
      vocabDomains: ['specialized terminology', 'summaries', 'expert explanation'],
      pronunciationFocus: ['technical-term clarity'],
      cultureFocus: ['expert versus lay communication'],
      activityBindings: ['lesson', 'practice', 'vocab', 'games', 'spaced_review'],
    },
    {
      slug: 'dialect-variation',
      title: 'Dialect Variation',
      canDo: ['I can recognize major dialect or variety differences.', 'I can adjust comprehension strategy for unfamiliar varieties.'],
      skillTargets: ['listening', 'culture', 'vocab', 'pronunciation'],
      grammarFocus: ['variety-sensitive structures', 'regional collocations'],
      vocabDomains: ['dialects', 'regional vocabulary', 'accent cues'],
      pronunciationFocus: ['accent variation and reduced speech'],
      cultureFocus: ['respectful dialect awareness'],
      activityBindings: ['lesson', 'voice', 'games', 'vocab', 'repair'],
    },
    {
      slug: 'translation-editing',
      title: 'Translation and Editing',
      canDo: ['I can translate meaning, tone, and intent rather than words only.', 'I can edit advanced text for precision and voice.'],
      skillTargets: ['writing', 'reading', 'mediation', 'grammar'],
      grammarFocus: ['contrastive grammar', 'style editing', 'cohesion'],
      vocabDomains: ['translation choices', 'editing', 'tone'],
      pronunciationFocus: ['reading edited text naturally'],
      cultureFocus: ['localization and audience fit'],
      activityBindings: ['lesson', 'practice', 'vocab', 'mastery_check', 'spaced_review'],
    },
    {
      slug: 'expert-improvisation',
      title: 'Expert Improvisation',
      canDo: ['I can improvise fluently in unpredictable high-level contexts.', 'I can recover, reframe, and respond with native-like control.'],
      skillTargets: ['speaking', 'listening', 'culture', 'pronunciation'],
      grammarFocus: ['real-time reformulation', 'subtle hedging', 'discourse control'],
      vocabDomains: ['improvisation', 'complex interaction', 'repair'],
      pronunciationFocus: ['natural pacing and expressive range'],
      cultureFocus: ['identity, humor, and advanced interaction norms'],
      activityBindings: ['lesson', 'talk', 'voice', 'practice', 'repair', 'spaced_review'],
    },
  ],
};

function compactArray(value, max = 8) {
  return (Array.isArray(value) ? value : [value])
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, max);
}

function cleanSkillList(value) {
  const valid = new Set(CURRICULUM_SKILLS);
  const skills = compactArray(value, 6).map((skill) => skill.toLowerCase()).filter((skill) => valid.has(skill));
  return skills.length ? [...new Set(skills)] : ['speaking'];
}

function cleanBindings(value) {
  const valid = new Set(ACTIVITY_BINDINGS);
  const bindings = compactArray(value, 10).map((binding) => binding.toLowerCase()).filter((binding) => valid.has(binding));
  return bindings.length ? [...new Set(bindings)] : ['lesson', 'talk', 'practice'];
}

function missionBindingKey(key) {
  return key === 'masteryCheck' ? 'mastery_check' : key;
}

function missionRequirementsFor(topic = {}, activityBindings = []) {
  const raw = topic.missionRequirements && typeof topic.missionRequirements === 'object'
    ? topic.missionRequirements
    : {};
  const out = { ...DEFAULT_MISSIONS, ...raw };
  for (const key of Object.keys(out)) {
    out[key] = Math.max(0, Math.min(20, Math.round(Number(out[key]) || 0)));
    if (!activityBindings.includes(missionBindingKey(key))) out[key] = 0;
  }
  return out;
}

const topicRows = [];
for (const level of HABLAYA_LEVELS) {
  const blueprints = [...(TOPIC_BLUEPRINTS[level] || [])];
  if (level === 'A0') blueprints.sort((left, right) => A0_TOPIC_ORDER.indexOf(`a0-${left.slug}`) - A0_TOPIC_ORDER.indexOf(`a0-${right.slug}`));
  blueprints.forEach((topic, index) => {
    const prevLevel = HABLAYA_LEVELS[HABLAYA_LEVELS.indexOf(level) - 1];
    const prevLevelTopics = prevLevel ? TOPIC_BLUEPRINTS[prevLevel] || [] : [];
    const previousSlug = index > 0 ? blueprints[index - 1]?.slug : prevLevelTopics[prevLevelTopics.length - 1]?.slug;
    const previousLevel = index > 0 ? level : prevLevel;
    const activityBindings = [...new Set([
      ...cleanBindings(topic.activityBindings),
      'mastery_check',
      'spaced_review',
    ])];
    topicRows.push({
      topicId: `${level.toLowerCase()}-${topic.slug}`,
      level,
      order: index + 1,
      globalOrder: topicRows.length + 1,
      title: topic.title,
      canDo: compactArray(topic.canDo, 4),
      skillTargets: cleanSkillList(topic.skillTargets),
      grammarFocus: compactArray(topic.grammarFocus, 5),
      vocabDomains: compactArray(topic.vocabDomains, 6),
      pronunciationFocus: compactArray(topic.pronunciationFocus, 4),
      cultureFocus: compactArray(topic.cultureFocus, 4),
      activityBindings,
      missionRequirements: missionRequirementsFor(topic, activityBindings),
      masteryCriteria: { ...DEFAULT_MASTERY_CRITERIA, ...(topic.masteryCriteria || {}) },
      prerequisites: previousSlug && previousLevel ? [`${previousLevel.toLowerCase()}-${previousSlug}`] : [],
    });
  });
}

export const CURRICULUM_TOPICS = topicRows;

const TOPIC_BY_ID = new Map(CURRICULUM_TOPICS.map((topic) => [topic.topicId, topic]));

export function topicById(topicId) {
  return TOPIC_BY_ID.get(String(topicId || '').trim()) || null;
}

export function topicsForLevel(level = DEFAULT_LEVEL) {
  const normalized = normalizeLevel(level);
  return CURRICULUM_TOPICS.filter((topic) => topic.level === normalized);
}

export function topicForLesson(level = DEFAULT_LEVEL, unitIndex = 0, lessonIndex = 0) {
  const topics = topicsForLevel(level);
  if (!topics.length) return null;
  const unit = Math.max(0, Number(unitIndex) || 0);
  const lesson = Math.max(0, Number(lessonIndex) || 0);
  return topics[(unit + Math.floor(lesson / 5)) % topics.length] || topics[unit % topics.length] || topics[0];
}

function lessonSkillTargets(topic, lesson = {}) {
  const type = String(lesson.type || '').toLowerCase();
  const extra = type === 'conversation' || type === 'roleplay'
    ? ['speaking', 'listening']
    : type === 'pronunciation'
      ? ['pronunciation', 'listening']
      : type === 'vocab'
        ? ['vocab', 'reading']
        : type === 'culture'
          ? ['culture', 'speaking']
          : type === 'grammar'
            ? ['grammar', 'writing']
            : [];
  return cleanSkillList([...(topic?.skillTargets || []), ...extra]).slice(0, 5);
}

export function lessonCurriculumContext(topic, lesson = {}) {
  if (!topic) return null;
  return {
    curriculumVersion: CURRICULUM_VERSION,
    topicId: topic.topicId,
    topicTitle: topic.title,
    level: topic.level,
    order: topic.order,
    canDo: topic.canDo,
    skillTargets: lessonSkillTargets(topic, lesson),
    grammarFocus: topic.grammarFocus,
    vocabDomains: topic.vocabDomains,
    pronunciationFocus: topic.pronunciationFocus,
    cultureFocus: topic.cultureFocus,
    activityBindings: topic.activityBindings,
    missionRequirements: topic.missionRequirements,
    masteryCriteria: topic.masteryCriteria,
    prerequisites: topic.prerequisites,
  };
}

export function attachCurriculumToPlan(plan = {}, options = {}) {
  if (!plan || typeof plan !== 'object') return plan;
  const level = normalizeLevel(plan.level || options.level || DEFAULT_LEVEL);
  const units = (Array.isArray(plan.units) ? plan.units : []).map((unit, unitIndex) => {
    const explicitTopic = topicById(unit.topicId);
    const topic = explicitTopic?.level === level ? explicitTopic : topicForLesson(level, unitIndex, 0);
    const lessons = (Array.isArray(unit.lessons) ? unit.lessons : []).map((lesson, lessonIndex) => {
      const explicitLessonTopic = topicById(lesson.topicId || lesson.curriculum?.topicId);
      const lessonTopic = explicitLessonTopic?.level === level ? explicitLessonTopic : topic || topicForLesson(level, unitIndex, lessonIndex);
      const curriculum = lessonCurriculumContext(lessonTopic, lesson);
      const generatedCanDo = Array.isArray(lesson.canDo) ? lesson.canDo[0] : lesson.canDo;
      const learnerCopy = lesson.learnerCopy && typeof lesson.learnerCopy === 'object'
        ? lesson.learnerCopy
        : {
            title: lesson.title || '',
            canDo: generatedCanDo || lesson.description || '',
          };
      return {
        ...lesson,
        learnerCopy,
        generatedCanDo: generatedCanDo || '',
        curriculumVersion: CURRICULUM_VERSION,
        topicId: curriculum?.topicId || null,
        canDo: curriculum?.canDo || [],
        skillTargets: curriculum?.skillTargets || [],
        grammarFocus: curriculum?.grammarFocus || [],
        vocabDomains: curriculum?.vocabDomains || [],
        activityBindings: curriculum?.activityBindings || [],
        missionRequirements: curriculum?.missionRequirements || {},
        masteryCriteria: curriculum?.masteryCriteria || {},
        prerequisites: curriculum?.prerequisites || [],
        curriculum,
      };
    });
    const unitTopicIds = [...new Set(lessons.map((lesson) => lesson.topicId).filter(Boolean))];
    return {
      ...unit,
      curriculumVersion: CURRICULUM_VERSION,
      level,
      topicIds: unitTopicIds,
      topicId: topic?.topicId || unitTopicIds[0] || null,
      canDo: topic?.canDo || [],
      skillTargets: topic?.skillTargets || [],
      missionRequirements: topic?.missionRequirements || DEFAULT_MISSIONS,
      masteryCriteria: topic?.masteryCriteria || DEFAULT_MASTERY_CRITERIA,
      lessons,
    };
  });
  return {
    ...plan,
    level,
    curriculumVersion: CURRICULUM_VERSION,
    curriculum: {
      version: CURRICULUM_VERSION,
      level,
      topics: topicsForLevel(level),
    },
    units,
  };
}

export function curriculumOutlineForPrompt(level = DEFAULT_LEVEL) {
  const topics = topicsForLevel(level);
  return {
    curriculumVersion: CURRICULUM_VERSION,
    level: normalizeLevel(level),
    topics: topics.map((topic) => ({
      topicId: topic.topicId,
      title: topic.title,
      canDo: topic.canDo,
      skillTargets: topic.skillTargets,
      grammarFocus: topic.grammarFocus,
      vocabDomains: topic.vocabDomains,
      activityBindings: topic.activityBindings,
      missionRequirements: topic.missionRequirements,
      prerequisites: topic.prerequisites,
    })),
  };
}

export function normalizeCurriculumContext(input = {}, options = {}) {
  const source = input?.curriculum && typeof input.curriculum === 'object' ? input.curriculum : input;
  const hasPointer = Boolean(source?.topicId)
    || source?.unitIndex !== undefined
    || source?.lessonIndex !== undefined;
  if (!hasPointer) return null;
  const fallbackLevel = normalizeLevel(source?.level || options.fallbackLevel || DEFAULT_LEVEL);
  const topic = topicById(source?.topicId) || topicForLesson(fallbackLevel, source?.unitIndex || 0, source?.lessonIndex || 0);
  const lesson = {
    type: source?.type || source?.lessonType || '',
  };
  const base = lessonCurriculumContext(topic, lesson);
  if (!base) return null;
  return {
    ...base,
    lessonId: String(source?.lessonId || source?.id || '').slice(0, 120) || null,
    skillTargets: cleanSkillList(source?.skillTargets?.length ? source.skillTargets : base.skillTargets),
    vocabDomains: compactArray(source?.vocabDomains?.length ? source.vocabDomains : base.vocabDomains, 8),
    grammarFocus: compactArray(source?.grammarFocus?.length ? source.grammarFocus : base.grammarFocus, 8),
    canDo: compactArray(source?.canDo?.length ? source.canDo : base.canDo, 5),
  };
}

export function activityBindingForTopic(topicOrContext, surface = 'practice') {
  const topic = typeof topicOrContext === 'string'
    ? topicById(topicOrContext)
    : topicOrContext;
  const bindings = cleanBindings(topic?.activityBindings || []);
  const surfaceKey = String(surface || '').toLowerCase();
  if (surfaceKey.includes('voice')) return bindings.includes('voice') ? 'voice' : 'talk';
  if (surfaceKey.includes('game')) return bindings.includes('games') ? 'games' : 'practice';
  if (surfaceKey.includes('vocab')) return bindings.includes('vocab') ? 'vocab' : 'spaced_review';
  if (surfaceKey.includes('talk') || surfaceKey.includes('chat')) return bindings.includes('talk') ? 'talk' : 'lesson';
  return bindings.includes(surfaceKey) ? surfaceKey : bindings[0] || 'practice';
}

const FALLBACK_LANGUAGE_NAMES = {
  en: { es: 'ingles', en: 'English', pt: 'ingles', fr: 'anglais', it: 'inglese', de: 'Englisch' },
  es: { es: 'espanol', en: 'Spanish', pt: 'espanhol', fr: 'espagnol', it: 'spagnolo', de: 'Spanisch' },
  pt: { es: 'portugues', en: 'Portuguese', pt: 'portugues', fr: 'portugais', it: 'portoghese', de: 'Portugiesisch' },
  fr: { es: 'frances', en: 'French', pt: 'frances', fr: 'francais', it: 'francese', de: 'Franzosisch' },
  it: { es: 'italiano', en: 'Italian', pt: 'italiano', fr: 'italien', it: 'italiano', de: 'Italienisch' },
  de: { es: 'aleman', en: 'German', pt: 'alemao', fr: 'allemand', it: 'tedesco', de: 'Deutsch' },
  ja: { es: 'japones', en: 'Japanese', pt: 'japones', fr: 'japonais', it: 'giapponese', de: 'Japanisch' },
  zh: { es: 'chino mandarin', en: 'Mandarin Chinese', pt: 'chines mandarim', fr: 'chinois mandarin', it: 'cinese mandarino', de: 'Mandarin-Chinesisch' },
  ko: { es: 'coreano', en: 'Korean', pt: 'coreano', fr: 'coreen', it: 'coreano', de: 'Koreanisch' },
  ar: { es: 'arabe', en: 'Arabic', pt: 'arabe', fr: 'arabe', it: 'arabo', de: 'Arabisch' },
  hi: { es: 'hindi', en: 'Hindi', pt: 'hindi', fr: 'hindi', it: 'hindi', de: 'Hindi' },
  nl: { es: 'neerlandes', en: 'Dutch', pt: 'neerlandes', fr: 'neerlandais', it: 'olandese', de: 'Niederlandisch' },
  pl: { es: 'polaco', en: 'Polish', pt: 'polones', fr: 'polonais', it: 'polacco', de: 'Polnisch' },
  tr: { es: 'turco', en: 'Turkish', pt: 'turco', fr: 'turc', it: 'turco', de: 'Turkisch' },
  id: { es: 'indonesio', en: 'Indonesian', pt: 'indonesio', fr: 'indonesien', it: 'indonesiano', de: 'Indonesisch' },
  ru: { es: 'ruso', en: 'Russian', pt: 'russo', fr: 'russe', it: 'russo', de: 'Russisch' },
};

const FALLBACK_COPY = {
  es: {
    title: ({ level, target }) => `Ruta ${level} de ${target}`,
    summary: ({ level, target, firstTopic, hours }) => `Curso ${level} de ${target}: empieza con ${firstTopic} y avanza con lecciones, voz, vocabulario, juegos, revision espaciada y checks de dominio. Ritmo sugerido: ${hours} h/semana.`,
    unitTitle: ({ index, topic }) => `Unidad ${index}: ${topic.title}`,
    unitDescription: ({ topic }) => `Trabaja el objetivo "${topic.canDo[0]}" con foco en ${topic.skillTargets.join(', ')}.`,
    buildTitle: ({ topic }) => `Base guiada: ${topic.title}`,
    buildDescription: ({ topic }) => `Aprende los patrones de ${topic.grammarFocus.slice(0, 2).join(', ')} y el vocabulario de ${topic.vocabDomains.slice(0, 3).join(', ')} para lograr: ${topic.canDo[0]}`,
    missionTitle: ({ topic }) => `Mision de dominio: ${topic.title}`,
    missionDescription: ({ topic }) => `Demuestra el can-do con una tarea breve, practica de voz y una decision de reparacion si falta algun punto.`,
    listenPrompt: ({ topic }) => `Escucha una frase de ${topic.title} y detecta una palabra clave de ${topic.vocabDomains[0]}.`,
    speakPrompt: ({ topic }) => `Di una respuesta corta que demuestre: ${topic.canDo[0]}`,
    fillPrompt: ({ topic }) => `Completa una frase usando ${topic.grammarFocus[0]}.`,
    translatePrompt: ({ topic }) => `Traduce una frase corta conectada con ${topic.title}.`,
    roleplayPrompt: ({ topic }) => `Haz un mini roleplay de ${topic.title} usando ${topic.vocabDomains.slice(0, 2).join(' y ')}.`,
    seed: ({ topic }) => `Guia una leccion sobre ${topic.title}. Objetivo: ${topic.canDo[0]}. Usa ejemplos en la lengua meta y explicaciones cortas en la lengua nativa.`,
  },
  pt: {
    title: ({ level, target }) => `Roteiro ${level} de ${target}`,
    summary: ({ level, target, firstTopic, hours }) => `Curso ${level} de ${target}: comeca com ${firstTopic} e avanca com licoes, voz, vocabulario, jogos, revisao espacada e checks de dominio. Ritmo sugerido: ${hours} h/semana.`,
    unitTitle: ({ index, topic }) => `Unidade ${index}: ${topic.title}`,
    unitDescription: ({ topic }) => `Trabalhe o objetivo "${topic.canDo[0]}" com foco em ${topic.skillTargets.join(', ')}.`,
    buildTitle: ({ topic }) => `Base guiada: ${topic.title}`,
    buildDescription: ({ topic }) => `Aprenda os padroes de ${topic.grammarFocus.slice(0, 2).join(', ')} e o vocabulario de ${topic.vocabDomains.slice(0, 3).join(', ')} para conseguir: ${topic.canDo[0]}`,
    missionTitle: ({ topic }) => `Missao de dominio: ${topic.title}`,
    missionDescription: ({ topic }) => `Mostre o can-do com uma tarefa breve, pratica de voz e reparo se algum ponto ainda estiver fraco.`,
    listenPrompt: ({ topic }) => `Escute uma frase de ${topic.title} e identifique uma palavra-chave de ${topic.vocabDomains[0]}.`,
    speakPrompt: ({ topic }) => `Diga uma resposta curta que mostre: ${topic.canDo[0]}`,
    fillPrompt: ({ topic }) => `Complete uma frase usando ${topic.grammarFocus[0]}.`,
    translatePrompt: ({ topic }) => `Traduza uma frase curta ligada a ${topic.title}.`,
    roleplayPrompt: ({ topic }) => `Faca um mini roleplay de ${topic.title} usando ${topic.vocabDomains.slice(0, 2).join(' e ')}.`,
    seed: ({ topic }) => `Conduza uma licao sobre ${topic.title}. Objetivo: ${topic.canDo[0]}. Use exemplos na lingua-alvo e explicacoes curtas na lingua nativa.`,
  },
  en: {
    title: ({ level, target }) => `${level} ${target} Roadmap`,
    summary: ({ level, target, firstTopic, hours }) => `${level} ${target} course: start with ${firstTopic}, then move through lessons, voice, vocab, games, spaced review, and mastery checks. Suggested pace: ${hours} h/week.`,
    unitTitle: ({ index, topic }) => `Unit ${index}: ${topic.title}`,
    unitDescription: ({ topic }) => `Practice "${topic.canDo[0]}" with a focus on ${topic.skillTargets.join(', ')}.`,
    buildTitle: ({ topic }) => `Guided Core: ${topic.title}`,
    buildDescription: ({ topic }) => `Build ${topic.grammarFocus.slice(0, 2).join(', ')} and vocabulary for ${topic.vocabDomains.slice(0, 3).join(', ')} so you can: ${topic.canDo[0]}`,
    missionTitle: ({ topic }) => `Mastery Mission: ${topic.title}`,
    missionDescription: ({ topic }) => `Prove the can-do with a short task, voice practice, and a repair path if one point is still weak.`,
    listenPrompt: ({ topic }) => `Listen to a ${topic.title} line and catch one key word from ${topic.vocabDomains[0]}.`,
    speakPrompt: ({ topic }) => `Say a short answer that proves: ${topic.canDo[0]}`,
    fillPrompt: ({ topic }) => `Complete a sentence using ${topic.grammarFocus[0]}.`,
    translatePrompt: ({ topic }) => `Translate one short line connected to ${topic.title}.`,
    roleplayPrompt: ({ topic }) => `Do a mini roleplay for ${topic.title} using ${topic.vocabDomains.slice(0, 2).join(' and ')}.`,
    seed: ({ topic }) => `Guide a lesson on ${topic.title}. Goal: ${topic.canDo[0]}. Use target-language examples and short native-language explanations.`,
  },
};

function fallbackCopy(nativeLanguage) {
  return FALLBACK_COPY[String(nativeLanguage || '').toLowerCase()] || FALLBACK_COPY.en;
}

function fallbackLanguageName(targetLanguage, nativeLanguage) {
  const target = String(targetLanguage || '').toLowerCase();
  const viewer = String(nativeLanguage || '').toLowerCase();
  return FALLBACK_LANGUAGE_NAMES[target]?.[viewer] || FALLBACK_LANGUAGE_NAMES[target]?.en || target.toUpperCase();
}

function fallbackPrimaryLessonType(topic) {
  const skills = new Set(topic?.skillTargets || []);
  if (skills.has('pronunciation')) return 'pronunciation';
  if (skills.has('grammar')) return 'grammar';
  if (skills.has('vocab')) return 'vocab';
  if (skills.has('culture') || skills.has('mediation')) return 'culture';
  return 'conversation';
}

function fallbackMissionLessonType(topic) {
  const bindings = new Set(topic?.activityBindings || []);
  const skills = new Set(topic?.skillTargets || []);
  if (bindings.has('talk') || bindings.has('voice') || skills.has('speaking')) return 'roleplay';
  if (skills.has('pronunciation')) return 'pronunciation';
  if (skills.has('grammar') || skills.has('writing')) return 'grammar';
  return 'conversation';
}

function fallbackExercises(topic, copy, prefix, mission = false) {
  const core = [
    { id: `${prefix}-listen`, type: 'listen', prompt: copy.listenPrompt({ topic }), answer: null },
    { id: `${prefix}-speak`, type: 'speak', prompt: copy.speakPrompt({ topic }), answer: null },
    { id: `${prefix}-fill`, type: 'fill_blank', prompt: copy.fillPrompt({ topic }), answer: null },
  ];
  if (!mission) return core;
  return [
    { id: `${prefix}-roleplay`, type: 'roleplay', prompt: copy.roleplayPrompt({ topic }), answer: null },
    { id: `${prefix}-translate`, type: 'translate', prompt: copy.translatePrompt({ topic }), answer: null },
    { id: `${prefix}-speak`, type: 'speak', prompt: copy.speakPrompt({ topic }), answer: null },
  ];
}

function fallbackLesson(topic, copy, kind) {
  const mission = kind === 'mission' || kind === 'transfer';
  const type = mission ? fallbackMissionLessonType(topic) : fallbackPrimaryLessonType(topic);
  const curriculum = lessonCurriculumContext(topic, { type });
  const prefix = `${topic.topicId}-${kind}`;
  const baseTitle = mission ? copy.missionTitle({ topic }) : copy.buildTitle({ topic });
  const title = kind === 'guided' || kind === 'transfer' ? `${baseTitle} · 2` : baseTitle;
  return {
    id: prefix,
    title,
    type,
    estimatedMinutes: mission ? 25 : 20,
    description: mission ? copy.missionDescription({ topic }) : copy.buildDescription({ topic }),
    seedPrompt: copy.seed({ topic }),
    curriculumVersion: CURRICULUM_VERSION,
    topicId: topic.topicId,
    canDo: curriculum.canDo,
    skillTargets: curriculum.skillTargets,
    grammarFocus: curriculum.grammarFocus,
    vocabDomains: curriculum.vocabDomains,
    activityBindings: curriculum.activityBindings,
    missionRequirements: curriculum.missionRequirements,
    masteryCriteria: curriculum.masteryCriteria,
    prerequisites: curriculum.prerequisites,
    curriculum,
    exercises: fallbackExercises(topic, copy, prefix, mission),
  };
}

export function buildCurriculumFallbackPlan({
  nativeLanguage = 'es',
  targetLanguage = 'en',
  level = DEFAULT_LEVEL,
  goals = [],
  hoursPerWeek = 5,
} = {}) {
  const normalized = normalizeLevel(level);
  const topics = topicsForLevel(normalized);
  const copy = fallbackCopy(nativeLanguage);
  const target = fallbackLanguageName(targetLanguage, nativeLanguage);
  const hours = Math.max(1, Math.min(20, Number(hoursPerWeek) || 5));
  const safeGoals = compactArray(goals, 8);
  const units = topics.map((topic, index) => ({
    id: `${topic.topicId}-unit`,
    title: copy.unitTitle({ index: index + 1, topic }),
    description: copy.unitDescription({ topic }),
    estimatedHours: Math.max(0.5, Math.round((hours / Math.max(1, topics.length)) * 10) / 10),
    curriculumVersion: CURRICULUM_VERSION,
    topicId: topic.topicId,
    topicIds: [topic.topicId],
    canDo: topic.canDo,
    skillTargets: topic.skillTargets,
    missionRequirements: topic.missionRequirements,
    masteryCriteria: topic.masteryCriteria,
    lessons: [
      fallbackLesson(topic, copy, 'core'),
      fallbackLesson(topic, copy, 'guided'),
      fallbackLesson(topic, copy, 'mission'),
      fallbackLesson(topic, copy, 'transfer'),
    ],
  }));

  return applyA0ScaffoldingToPlan(attachCurriculumToPlan({
    title: copy.title({ level: normalized, target }),
    summary: copy.summary({ level: normalized, target, firstTopic: topics[0]?.title || normalized, hours }),
    targetLanguage,
    nativeLanguage,
    level: normalized,
    hoursPerWeek: hours,
    goals: safeGoals,
    curriculumVersion: CURRICULUM_VERSION,
    units,
  }, { level: normalized, hoursPerWeek: hours }));
}

export function weeklySyllabusForPlan(plan = {}, options = {}) {
  const hours = Math.max(1, Math.min(20, Number(plan.hoursPerWeek || options.hoursPerWeek) || 5));
  const minutes = Math.round(hours * 60);
  const lessonMinutes = Math.max(20, Math.round(minutes * 0.32));
  const voiceMinutes = Math.max(15, Math.round(minutes * 0.18));
  const practiceMinutes = Math.max(15, Math.round(minutes * 0.18));
  const vocabMinutes = Math.max(10, Math.round(minutes * 0.12));
  const gamesMinutes = Math.max(10, Math.round(minutes * 0.1));
  const repairMinutes = Math.max(10, minutes - lessonMinutes - voiceMinutes - practiceMinutes - vocabMinutes - gamesMinutes);
  const firstTopic = topicsForLevel(plan.level || options.level || DEFAULT_LEVEL)[0] || null;
  return {
    curriculumVersion: CURRICULUM_VERSION,
    hoursPerWeek: hours,
    minutesPerWeek: minutes,
    currentTopicId: firstTopic?.topicId || null,
    tasks: [
      { id: 'lesson', label: 'Course lesson', minutes: lessonMinutes, surface: 'plan' },
      { id: 'voice', label: 'Voice mission', minutes: voiceMinutes, surface: 'talk' },
      { id: 'practice', label: 'Practice studio', minutes: practiceMinutes, surface: 'practice' },
      { id: 'vocab', label: 'Spaced vocab', minutes: vocabMinutes, surface: 'vocab' },
      { id: 'games', label: 'Retrieval game', minutes: gamesMinutes, surface: 'games' },
      { id: 'repair', label: 'Repair or checkpoint', minutes: repairMinutes, surface: 'progress' },
    ],
  };
}

export function placementRoadmapExplanation({
  level = DEFAULT_LEVEL,
  skillScores = null,
  receptiveBand = '',
  productiveBand = '',
  speakingBand = '',
} = {}) {
  const normalized = normalizeLevel(level);
  const startTopic = topicsForLevel(normalized)[0] || null;
  const skills = skillScores && typeof skillScores === 'object'
    ? Object.entries(skillScores)
      .map(([skill, score]) => `${skill}:${Math.round((Number(score) || 0) * 100)}%`)
      .slice(0, 4)
    : [];
  const reasons = [];
  if (receptiveBand) reasons.push(`receptive skills aligned with ${receptiveBand}`);
  if (productiveBand) reasons.push(`productive skills aligned with ${productiveBand}`);
  if (speakingBand) reasons.push(`speaking evidence aligned with ${speakingBand}`);
  if (skills.length) reasons.push(`skill evidence ${skills.join(', ')}`);
  if (!reasons.length) reasons.push(`your selected or assessed level is ${normalized}`);
  return {
    curriculumVersion: CURRICULUM_VERSION,
    level: normalized,
    startTopicId: startTopic?.topicId || null,
    startTopicTitle: startTopic?.title || '',
    explanation: `You start at ${normalized}${startTopic ? ` with ${startTopic.title}` : ''} because ${reasons.join('; ')}.`,
    reasons,
  };
}

const COURSE_V3_EXERCISE_MAX_BY_LESSON_KIND = Object.freeze({
  discover: 10,
  vocabulary_form: 12,
  reading: 10,
  listening: 10,
  production: 9,
  mastery: 12,
});

function exerciseCountBounds(lesson = {}) {
  const lessonKind = String(lesson.lessonKind || '').trim().toLowerCase();
  const supportedA0 = lesson.contentRevision === A0_CONTENT_REVISION
    && lesson.scaffold?.revision === A0_CONTENT_REVISION;
  return {
    min: 2,
    // Legacy/provider plans do not carry lessonKind and keep their established
    // 2-4 exercise contract. Course V3 lessons use the reviewed deepened-action
    // ceilings (9-12 exercises) while older V3.1/V3.2 lessons remain valid.
    max: COURSE_V3_EXERCISE_MAX_BY_LESSON_KIND[lessonKind] || (supportedA0 ? 5 : 4),
  };
}

export function validateCurriculumPlan(plan = {}) {
  const issues = [];
  const enriched = attachCurriculumToPlan(plan, { level: plan.level || DEFAULT_LEVEL });
  if (enriched.curriculumVersion !== CURRICULUM_VERSION) issues.push('missing_curriculum_version');
  const units = Array.isArray(enriched.units) ? enriched.units : [];
  if (units.length !== 6) issues.push('invalid_unit_count');
  const seenLessons = [];
  const lessonIds = new Set();
  const coveredTopics = new Set();
  for (const topic of enriched.curriculum?.topics || []) {
    for (const [missionKey, required] of Object.entries(topic.missionRequirements || {})) {
      if (Number(required) <= 0) continue;
      const binding = missionBindingKey(missionKey);
      if (!(topic.activityBindings || []).includes(binding)) {
        issues.push(`${topic.topicId}_mission_${missionKey}_unbound`);
      }
    }
    if (Number(topic.masteryCriteria?.spacedReviewCount) > 0
      && !(topic.activityBindings || []).includes('spaced_review')) {
      issues.push(`${topic.topicId}_spaced_review_unbound`);
    }
  }
  units.forEach((unit, unitIndex) => {
    if (!unit.topicId && !unit.topicIds?.length) issues.push(`unit_${unitIndex}_missing_topic`);
    const lessons = Array.isArray(unit.lessons) ? unit.lessons : [];
    if (lessons.length < 4 || lessons.length > 6) issues.push(`unit_${unitIndex}_invalid_lesson_count`);
    lessons.forEach((lesson, lessonIndex) => {
      const label = `u${unitIndex}l${lessonIndex}`;
      seenLessons.push(label);
      if (!lesson.topicId || !topicById(lesson.topicId)) issues.push(`${label}_invalid_topic`);
      if (lesson.topicId) coveredTopics.add(lesson.topicId);
      if (!lesson.canDo?.length) issues.push(`${label}_missing_can_do`);
      if (!lesson.skillTargets?.length) issues.push(`${label}_missing_skills`);
      if (!lesson.vocabDomains?.length) issues.push(`${label}_missing_vocab_domains`);
      const lessonId = String(lesson.id || '').trim();
      if (!lessonId) issues.push(`${label}_missing_id`);
      else if (lessonIds.has(lessonId)) issues.push(`${label}_duplicate_id`);
      else lessonIds.add(lessonId);
      const exercises = Array.isArray(lesson.exercises) ? lesson.exercises : [];
      const exerciseBounds = exerciseCountBounds(lesson);
      if (exercises.length < exerciseBounds.min || exercises.length > exerciseBounds.max) {
        issues.push(`${label}_invalid_exercise_count`);
      }
      const text = `${lesson.title || ''} ${lesson.description || ''}`.toLowerCase();
      if (/\b(generic|miscellaneous|various topics|random practice)\b/.test(text)) issues.push(`${label}_generic_content`);
    });
  });
  if (seenLessons.length < 24) issues.push('too_few_lessons');
  const expectedTopicIds = new Set(topicsForLevel(enriched.level).map((topic) => topic.topicId));
  for (const topicId of expectedTopicIds) {
    if (!coveredTopics.has(topicId)) issues.push(`${topicId}_missing_from_plan`);
  }
  return {
    ok: issues.length === 0,
    issues: [...new Set(issues)].slice(0, 50),
    curriculumVersion: CURRICULUM_VERSION,
  };
}
