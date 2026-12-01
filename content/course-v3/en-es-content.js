import {
  COURSE_V3_CONTENT_VERSION,
  COURSE_V3_LESSON_KINDS,
  COURSE_V3_LEXICAL_MINIMUMS,
  COURSE_V3_LISTENING_BOUNDS,
} from './catalog-blueprints.js';
import { topicsForLevel } from '../../lib/curriculum.js';
import { HABLAYA_LEVELS } from '../../lib/levels.js';
import {
  buildCourseAudioPlan,
  planCourseAudioChunks,
  spokenTextFromTurns,
  structuredDialogueFromTranscript,
} from '../../lib/course-audio.js';
import { TOPIC_SCENARIOS } from './en-es-scenarios.js';
import {
  EN_ES_AUTHENTIC_DETAILS,
  EN_ES_TOPIC_LEXIS,
  EN_ES_TOPIC_LEXIS_EXTENSIONS,
} from './en-es-authentic-details.js';
import {
  EN_ES_AUTHENTIC_READINGS_FOUNDATION,
} from './en-es-authentic-readings-foundation.js';
import {
  EN_ES_AUTHENTIC_READINGS_ADVANCED,
} from './en-es-authentic-readings-advanced.js';
import {
  EN_ES_AUTHENTIC_LISTENINGS_FOUNDATION,
} from './en-es-authentic-listenings-foundation.js';
import {
  EN_ES_AUTHENTIC_LISTENINGS_ADVANCED,
} from './en-es-authentic-listenings-advanced.js';

import {
  EN_ES_LEXICAL_EXAMPLES_FOUNDATION,
} from './en-es-lexical-examples-foundation.js';
import {
  EN_ES_LEXICAL_EXAMPLES_INTERMEDIATE,
} from './en-es-lexical-examples-intermediate.js';
import {
  EN_ES_LEXICAL_EXAMPLES_ADVANCED,
} from './en-es-lexical-examples-advanced.js';
import { lexicalDefinitionFor } from './en-es-lexical-definitions.js';
import { a0Comprehension, scaffoldA0Chapter, scaffoldFoundationProduction } from './a0-content.js';
import { getA0LessonScaffold } from '../../lib/a0-scaffold.js';
import { ADVANCED_ENGLISH_MODELS } from './advanced-english-models.js';
import { ADVANCED_SPANISH_MODELS } from './advanced-spanish-models.js';

const EN_ES_STATIC_LEXICAL_EXAMPLES = Object.freeze({
  ...EN_ES_LEXICAL_EXAMPLES_FOUNDATION,
  ...EN_ES_LEXICAL_EXAMPLES_INTERMEDIATE,
  ...EN_ES_LEXICAL_EXAMPLES_ADVANCED,
});

const AUTHORING_SOURCE = 'hablaya-ai-bilingual-course-authoring-v2';

const AUTOMATED_BETA_REVIEW = Object.freeze({
  schema: 'ContentReviewV3',
  status: 'automated_pass',
  automatedChecks: Object.freeze([
    'schema',
    'stable_ids',
    'required_modalities',
    'minimum_lexical_anchors',
    'target_language_materialization',
    'private_assessment_separation',
    'structured_dialogue_parsing',
    'quality_no_padding',
    'interactive_activity_contract',
    'cefr_domain_coverage',
    'corrective_feedback',
  ]),
  linguistReviewedBy: null,
  publishedBy: null,
  releaseChannel: 'ai_authored_beta',
});

const TOPIC_SPECS = Object.freeze({
  'a0-sounds-script': {
    esTitle: 'Sonidos y escritura',
    terms: [['letter', 'letra'], ['sound', 'sonido'], ['vowel', 'vocal'], ['consonant', 'consonante'], ['name', 'nombre'], ['to spell', 'deletrear'], ['to repeat', 'repetir'], ['slowly', 'despacio']],
  },
  'a0-greetings': {
    esTitle: 'Saludos y nombres',
    terms: [['hello', 'hola'], ['good morning', 'buenos días'], ['good afternoon', 'buenas tardes'], ['goodbye', 'adiós'], ['my name is', 'me llamo'], ['nice to meet you', 'mucho gusto'], ['please', 'por favor'], ['thank you', 'gracias']],
  },
  'a0-survival-phrases': {
    esTitle: 'Frases de supervivencia',
    terms: [['help', 'ayuda'], ['I do not understand', 'no entiendo'], ['please repeat', 'repita, por favor'], ['more slowly', 'más despacio'], ['yes', 'sí'], ['no', 'no'], ['excuse me', 'disculpe'], ['thank you', 'gracias']],
  },
  'a0-numbers-time': {
    esTitle: 'Números y hora',
    terms: [['one', 'uno'], ['two', 'dos'], ['ten', 'diez'], ['one hundred', 'cien'], ['today', 'hoy'], ['tomorrow', 'mañana'], ['what time is it?', '¿qué hora es?'], ['at three', 'a las tres']],
  },
  'a0-cafe-basics': {
    esTitle: 'En la cafetería',
    terms: [['coffee', 'café'], ['water', 'agua'], ['menu', 'menú'], ['please', 'por favor'], ['I would like', 'quisiera'], ['how much is it?', '¿cuánto cuesta?'], ['the bill', 'la cuenta'], ['without sugar', 'sin azúcar']],
  },
  'a0-directions-help': {
    esTitle: 'Direcciones y ayuda',
    terms: [['where is it?', '¿dónde está?'], ['left', 'izquierda'], ['right', 'derecha'], ['straight ahead', 'todo recto'], ['near', 'cerca'], ['far', 'lejos'], ['help', 'ayuda'], ['hospital', 'hospital']],
  },
  'a1-self-family': {
    esTitle: 'Identidad y familia',
    terms: [['first name', 'nombre'], ['surname', 'apellido'], ['family', 'familia'], ['parents', 'padres'], ['sibling', 'hermano o hermana'], ['job', 'trabajo'], ['country', 'país'], ['to live', 'vivir']],
  },
  'a1-routines': {
    esTitle: 'Rutinas diarias',
    terms: [['to wake up', 'despertarse'], ['to get dressed', 'vestirse'], ['to have breakfast', 'desayunar'], ['to start work', 'empezar a trabajar'], ['to take a break', 'tomarse un descanso'], ['to finish', 'terminar'], ['usually', 'normalmente'], ['free time', 'tiempo libre']],
  },
  'a1-shopping-food': {
    esTitle: 'Compras y comida',
    terms: [['price', 'precio'], ['change', 'cambio'], ['cash', 'efectivo'], ['card', 'tarjeta'], ['kilogram', 'kilo'], ['fresh', 'fresco'], ['I prefer', 'prefiero'], ['receipt', 'recibo']],
  },
  'a1-travel-basics': {
    esTitle: 'Viajes básicos',
    terms: [['ticket', 'billete'], ['platform', 'andén'], ['reservation', 'reserva'], ['passport', 'pasaporte'], ['room', 'habitación'], ['departure', 'salida'], ['arrival', 'llegada'], ['suitcase', 'maleta']],
  },
  'a1-city-home': {
    esTitle: 'La ciudad y el hogar',
    terms: [['neighborhood', 'barrio'], ['apartment', 'apartamento'], ['kitchen', 'cocina'], ['bedroom', 'dormitorio'], ['station', 'estación'], ['pharmacy', 'farmacia'], ['across from', 'enfrente de'], ['between', 'entre']],
  },
  'a1-simple-plans': {
    esTitle: 'Planes sencillos',
    terms: [['weekend', 'fin de semana'], ['to meet', 'quedar'], ['to invite', 'invitar'], ['available', 'disponible'], ['perhaps', 'quizás'], ['sounds good', 'suena bien'], ['I cannot', 'no puedo'], ['next week', 'la próxima semana']],
  },
  'a2-errands-services': {
    esTitle: 'Trámites y servicios',
    terms: [['address', 'dirección'], ['sender', 'remitente'], ['package', 'paquete'], ['postal code', 'código postal'], ['form', 'formulario'], ['service counter', 'ventanilla'], ['signature', 'firma'], ['to collect', 'recoger']],
  },
  'a2-work-school-basics': {
    esTitle: 'Trabajo y estudios',
    terms: [['assignment', 'tarea'], ['deadline', 'fecha límite'], ['schedule', 'horario'], ['meeting', 'reunión'], ['colleague', 'colega'], ['course', 'curso'], ['to submit', 'entregar'], ['to reschedule', 'reprogramar']],
  },
  'a2-health': {
    esTitle: 'Salud y cuerpo',
    terms: [['headache', 'dolor de cabeza'], ['fever', 'fiebre'], ['cough', 'tos'], ['prescription', 'receta'], ['pharmacy', 'farmacia'], ['to rest', 'descansar'], ['appointment', 'cita'], ['allergy', 'alergia']],
  },
  'a2-travel-problems': {
    esTitle: 'Problemas de viaje',
    terms: [['delay', 'retraso'], ['cancelled', 'cancelado'], ['lost', 'perdido'], ['luggage', 'equipaje'], ['complaint', 'reclamación'], ['replacement', 'reemplazo'], ['refund', 'reembolso'], ['connection', 'conexión']],
  },
  'a2-past-stories': {
    esTitle: 'Historias del pasado',
    terms: [['suddenly', 'de repente'], ['afterwards', 'después'], ['while', 'mientras'], ['it happened', 'ocurrió'], ['I remembered', 'recordé'], ['I decided', 'decidí'], ['I arrived', 'llegué'], ['fortunately', 'por suerte']],
  },
  'a2-opinions': {
    esTitle: 'Opiniones y preferencias',
    terms: [['in my opinion', 'en mi opinión'], ['I prefer', 'prefiero'], ['better than', 'mejor que'], ['because', 'porque'], ['however', 'sin embargo'], ['I agree', 'estoy de acuerdo'], ['I disagree', 'no estoy de acuerdo'], ['it seems to me', 'me parece']],
  },
  'b1-narratives': {
    esTitle: 'Narración y experiencia',
    terms: [['turning point', 'punto de inflexión'], ['background', 'contexto'], ['sequence', 'secuencia'], ['outcome', 'resultado'], ['to realize', 'darse cuenta'], ['meanwhile', 'mientras tanto'], ['eventually', 'finalmente'], ['to look back', 'mirar atrás']],
  },
  'b1-problem-solving': {
    esTitle: 'Resolución de problemas',
    terms: [['root cause', 'causa raíz'], ['option', 'opción'], ['constraint', 'restricción'], ['priority', 'prioridad'], ['to propose', 'proponer'], ['to evaluate', 'evaluar'], ['trade-off', 'contrapartida'], ['next step', 'siguiente paso']],
  },
  'b1-media-news': {
    esTitle: 'Medios y noticias',
    terms: [['headline', 'titular'], ['source', 'fuente'], ['claim', 'afirmación'], ['evidence', 'evidencia'], ['bias', 'sesgo'], ['report', 'informe'], ['to verify', 'verificar'], ['context', 'contexto']],
  },
  'b1-culture': {
    esTitle: 'Cultura y normas sociales',
    terms: [['custom', 'costumbre'], ['expectation', 'expectativa'], ['etiquette', 'etiqueta'], ['taboo', 'tabú'], ['belonging', 'pertenencia'], ['to adapt', 'adaptarse'], ['respectful', 'respetuoso'], ['misunderstanding', 'malentendido']],
  },
  'b1-work-meetings': {
    esTitle: 'Reuniones de trabajo',
    terms: [['agenda', 'orden del día'], ['minutes', 'acta'], ['action item', 'tarea acordada'], ['deadline', 'fecha límite'], ['follow-up', 'seguimiento'], ['to clarify', 'aclarar'], ['to assign', 'asignar'], ['consensus', 'consenso']],
  },
  'b1-reasons-arguments': {
    esTitle: 'Razones y argumentos',
    terms: [['premise', 'premisa'], ['reason', 'razón'], ['example', 'ejemplo'], ['counterpoint', 'contrapunto'], ['conclusion', 'conclusión'], ['to support', 'apoyar'], ['to challenge', 'cuestionar'], ['therefore', 'por lo tanto']],
  },
  'b2-debate': {
    esTitle: 'Debate y postura',
    terms: [['stance', 'postura'], ['counterargument', 'contraargumento'], ['concession', 'concesión'], ['credible', 'creíble'], ['evidence', 'evidencia'], ['implication', 'implicación'], ['to refute', 'refutar'], ['to qualify a claim', 'matizar una afirmación']],
  },
  'b2-negotiation': {
    esTitle: 'Negociación',
    terms: [['offer', 'oferta'], ['condition', 'condición'], ['leverage', 'ventaja negociadora'], ['compromise', 'acuerdo intermedio'], ['non-negotiable', 'innegociable'], ['alternative', 'alternativa'], ['to concede', 'ceder'], ['to reach an agreement', 'llegar a un acuerdo']],
  },
  'b2-professional-fluency': {
    esTitle: 'Fluidez profesional',
    terms: [['stakeholder', 'parte interesada'], ['deliverable', 'entregable'], ['metric', 'métrica'], ['scope', 'alcance'], ['accountability', 'responsabilidad'], ['to align', 'alinear'], ['to implement', 'implementar'], ['outcome', 'resultado']],
  },
  'b2-idioms-register': {
    esTitle: 'Modismos y registro',
    terms: [['to read the room', 'captar el ambiente'], ['to break the ice', 'romper el hielo'], ['to be on the same page', 'estar en sintonía'], ['to take it with a grain of salt', 'tomarlo con cautela'], ['formal wording', 'formulación formal'], ['casual tone', 'tono informal'], ['collocation', 'colocación'], ['register', 'registro']],
  },
  'b2-presentations': {
    esTitle: 'Presentaciones',
    terms: [['opening', 'apertura'], ['signposting', 'señalización del discurso'], ['key takeaway', 'idea clave'], ['visual aid', 'apoyo visual'], ['audience', 'público'], ['transition', 'transición'], ['to emphasize', 'destacar'], ['to conclude', 'concluir']],
  },
  'b2-complex-grammar': {
    esTitle: 'Gramática compleja en acción',
    terms: [['hypothetical', 'hipótesis'], ['condition', 'condición'], ['consequence', 'consecuencia'], ['aspect', 'aspecto'], ['modality', 'modalidad'], ['subordinate clause', 'oración subordinada'], ['ambiguity', 'ambigüedad'], ['to reformulate', 'reformular']],
  },
  'c1-register-shifts': {
    esTitle: 'Cambios de registro',
    terms: [['social distance', 'distancia social'], ['power dynamic', 'dinámica de poder'], ['tact', 'tacto'], ['blunt', 'demasiado directo'], ['diplomatic', 'diplomático'], ['colloquial', 'coloquial'], ['formal', 'formal'], ['to soften', 'atenuar']],
  },
  'c1-persuasive-writing': {
    esTitle: 'Escritura persuasiva',
    terms: [['thesis', 'tesis'], ['evidence', 'evidencia'], ['appeal', 'recurso persuasivo'], ['audience', 'público'], ['cohesion', 'cohesión'], ['rebuttal', 'refutación'], ['call to action', 'llamada a la acción'], ['to revise', 'revisar']],
  },
  'c1-academic-professional': {
    esTitle: 'Tareas académicas y profesionales',
    terms: [['to synthesize', 'sintetizar'], ['implication', 'implicación'], ['methodology', 'metodología'], ['limitation', 'limitación'], ['finding', 'hallazgo'], ['framework', 'marco'], ['to cite', 'citar'], ['to evaluate', 'evaluar']],
  },
  'c1-humor': {
    esTitle: 'Humor y lenguaje lúdico',
    terms: [['irony', 'ironía'], ['understatement', 'atenuación'], ['punchline', 'remate'], ['wordplay', 'juego de palabras'], ['teasing', 'broma amistosa'], ['absurdity', 'absurdo'], ['timing', 'ritmo'], ['boundary', 'límite']],
  },
  'c1-implicit-meaning': {
    esTitle: 'Significado implícito',
    terms: [['subtext', 'subtexto'], ['hint', 'insinuación'], ['implication', 'implicación'], ['stance', 'postura'], ['hesitation', 'vacilación'], ['indirect', 'indirecto'], ['to infer', 'inferir'], ['to respond tactfully', 'responder con tacto']],
  },
  'c1-high-stakes-speaking': {
    esTitle: 'Conversaciones de alto riesgo',
    terms: [['to de-escalate', 'desescalar'], ['to acknowledge', 'reconocer'], ['concern', 'preocupación'], ['boundary', 'límite'], ['accountability', 'responsabilidad'], ['to reframe', 'replantear'], ['to resolve', 'resolver'], ['to follow through', 'cumplir lo acordado']],
  },
  'c2-native-like-nuance': {
    esTitle: 'Matices de nivel experto',
    terms: [['near-synonym', 'casi sinónimo'], ['connotation', 'connotación'], ['undertone', 'matiz implícito'], ['precision', 'precisión'], ['idiomatic', 'idiomático'], ['marked form', 'forma marcada'], ['naturalness', 'naturalidad'], ['voice', 'voz propia']],
  },
  'c2-rhetoric': {
    esTitle: 'Retórica y estilo',
    terms: [['parallelism', 'paralelismo'], ['framing', 'encuadre'], ['cadence', 'cadencia'], ['metaphor', 'metáfora'], ['antithesis', 'antítesis'], ['emphasis', 'énfasis'], ['credibility', 'credibilidad'], ['emotional appeal', 'apelación emocional']],
  },
  'c2-specialized-domains': {
    esTitle: 'Ámbitos especializados',
    terms: [['terminology', 'terminología'], ['operational definition', 'definición operativa'], ['taxonomy', 'taxonomía'], ['caveat', 'salvedad'], ['technical precision', 'precisión técnica'], ['lay audience', 'público general'], ['domain expert', 'especialista'], ['to translate complexity', 'traducir la complejidad']],
  },
  'c2-dialect-variation': {
    esTitle: 'Variación dialectal',
    terms: [['variety', 'variedad'], ['accent', 'acento'], ['regionalism', 'regionalismo'], ['code-switching', 'alternancia de códigos'], ['intelligibility', 'inteligibilidad'], ['sociolinguistic', 'sociolingüístico'], ['stigma', 'estigma'], ['accommodation', 'adaptación lingüística']],
  },
  'c2-translation-editing': {
    esTitle: 'Traducción y edición',
    terms: [['source text', 'texto fuente'], ['target text', 'texto meta'], ['equivalence', 'equivalencia'], ['localization', 'localización'], ['tone', 'tono'], ['ambiguity', 'ambigüedad'], ['to edit', 'editar'], ['to preserve intent', 'conservar la intención']],
  },
  'c2-expert-improvisation': {
    esTitle: 'Improvisación experta',
    terms: [['reformulation', 'reformulación'], ['floor management', 'gestión del turno'], ['spontaneity', 'espontaneidad'], ['to hedge', 'matizar'], ['to recover', 'recuperarse'], ['to synthesize', 'sintetizar'], ['to improvise', 'improvisar'], ['discourse control', 'control discursivo']],
  },
});

const SPANISH_LEVEL_GUIDANCE = Object.freeze({
  A0: {
    canDo: ['Puedo reconocer y usar expresiones muy breves sobre {topic}.', 'Puedo pedir ayuda y responder con palabras o frases cortas.'],
    grammar: ['frases fijas', 'concordancia básica', 'preguntas muy breves'],
    pronunciation: ['vocales claras', 'ritmo de grupos breves'],
    culture: ['saludos, cortesía y formas de pedir repetición'],
  },
  A1: {
    canDo: ['Puedo intercambiar información sencilla sobre {topic}.', 'Puedo formular y responder preguntas habituales con apoyo.'],
    grammar: ['presente', 'género y número', 'preguntas y negación'],
    pronunciation: ['acento de palabra', 'encadenamiento de frases frecuentes'],
    culture: ['elección entre tú y usted según la situación'],
  },
  A2: {
    canDo: ['Puedo desenvolverme en situaciones habituales relacionadas con {topic}.', 'Puedo explicar una necesidad y conectar ideas sencillas.'],
    grammar: ['contraste de tiempos básicos', 'pronombres de objeto', 'conectores de causa y secuencia'],
    pronunciation: ['grupos fónicos', 'énfasis para información importante'],
    culture: ['cortesía, turnos y expectativas de servicio'],
  },
  B1: {
    canDo: ['Puedo mantener una conversación conectada sobre {topic}.', 'Puedo explicar experiencias, razones y soluciones con claridad suficiente.'],
    grammar: ['contrastes del pasado', 'subordinación básica', 'modalidad y condición'],
    pronunciation: ['entonación discursiva', 'agrupación de intervenciones largas'],
    culture: ['desacuerdo respetuoso y gestión de turnos'],
  },
  B2: {
    canDo: ['Puedo argumentar y negociar con detalle sobre {topic}.', 'Puedo adaptar el grado de precisión y formalidad a la situación.'],
    grammar: ['subordinación compleja', 'concesión y modalidad', 'cohesión textual'],
    pronunciation: ['ritmo flexible', 'énfasis contrastivo y pausas retóricas'],
    culture: ['registro profesional y diferencias de estilo comunicativo'],
  },
  C1: {
    canDo: ['Puedo comunicar ideas complejas y matizadas sobre {topic}.', 'Puedo adaptar registro, estructura y tono con poca preparación.'],
    grammar: ['matices del subjuntivo', 'marcadores de postura', 'cohesión avanzada'],
    pronunciation: ['entonación pragmática', 'ritmo según registro e intención'],
    culture: ['distancia social, indirectividad y gestión diplomática'],
  },
  C2: {
    canDo: ['Puedo interpretar y producir matices expertos relacionados con {topic}.', 'Puedo reformular de manera espontánea sin perder intención, tono ni precisión.'],
    grammar: ['microelecciones de registro', 'control discursivo', 'reformulación estilística'],
    pronunciation: ['matices finos de entonación', 'cadencia y expresividad'],
    culture: ['variación, identidad y adecuación a públicos especializados'],
  },
});

const LESSON_COPY = Object.freeze({
  en: Object.freeze({
    discover: ['Discover the context', 'Notice how meaning, sound, and social context work together.'],
    vocabulary_form: ['Vocabulary and form', 'Build the chapter language through retrieval, form, and pronunciation.'],
    reading: ['Read with purpose', 'Read for the main idea, useful detail, and transferable language.'],
    listening: ['Listen in layers', 'Listen first for meaning, then confirm detail and pronunciation.'],
    production: ['Produce and interact', 'Use the chapter language in speaking, writing, and interaction.'],
    mastery: ['Master and transfer', 'Complete an integrated check and apply the skill in a new situation.'],
  }),
  es: Object.freeze({
    discover: ['Descubre el contexto', 'Observa cómo se combinan el significado, el sonido y el contexto social.'],
    vocabulary_form: ['Vocabulario y forma', 'Construye el lenguaje del capítulo con recuperación, forma y pronunciación.'],
    reading: ['Lee con un propósito', 'Lee para captar la idea principal, los detalles útiles y el lenguaje transferible.'],
    listening: ['Escucha por capas', 'Escucha primero el significado y después confirma detalles y pronunciación.'],
    production: ['Produce e interactúa', 'Usa el lenguaje del capítulo al hablar, escribir e interactuar.'],
    mastery: ['Domina y transfiere', 'Completa una comprobación integrada y aplica la habilidad en una situación nueva.'],
  }),
});

// Upper-band (B1-C2) lesson plans carry the same nine-to-twelve actions per
// lesson as the foundation band. Rows appended after the original six act as
// the chapter's diagnostic spine: constructive builders (multi_choice,
// word_bank, sorting, listen_then_*) keep their shape, and the productive
// prefix below decides which rows convert to open written work.
const LESSON_ACTIVITY_BLUEPRINTS = Object.freeze({
  discover: Object.freeze([
    { type: 'single_choice', responseType: 'single_choice', skill: 'context', evidenceRole: 'noticing' },
    { type: 'match', responseType: 'match', skill: 'vocab', evidenceRole: 'noticing' },
    { type: 'listen', responseType: 'single_choice', skill: 'pronunciation', evidenceRole: 'sound_discrimination' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'guided_practice' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'vocab', evidenceRole: 'collocation' },
    { type: 'listen_then_choose', responseType: 'single_choice', skill: 'listening', evidenceRole: 'sound_discrimination' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'grammar', evidenceRole: 'guided_practice' },
    { type: 'sorting', responseType: 'sorting', skill: 'context', evidenceRole: 'noticing' },
    { type: 'listen', responseType: 'single_choice', skill: 'listening', evidenceRole: 'recognition' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'guided_practice' },
  ]),
  vocabulary_form: Object.freeze([
    { type: 'match', responseType: 'match', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'listen', responseType: 'single_choice', skill: 'listening', evidenceRole: 'retrieval' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'retrieval' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'vocab', evidenceRole: 'collocation' },
    { type: 'translate', responseType: 'short_text', skill: 'mediation', evidenceRole: 'transfer' },
    { type: 'short_text', responseType: 'short_text', skill: 'writing', evidenceRole: 'personalization' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'listen_then_tap', responseType: 'single_choice', skill: 'listening', evidenceRole: 'retrieval' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'grammar', evidenceRole: 'retrieval' },
    { type: 'sorting', responseType: 'sorting', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'guided_practice' },
    { type: 'dictation', responseType: 'short_text', skill: 'listening', evidenceRole: 'dictation' },
  ]),
  reading: Object.freeze([
    { type: 'single_choice', responseType: 'single_choice', skill: 'reading', evidenceRole: 'prediction' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'reading', evidenceRole: 'gist' },
    { type: 'sequence', responseType: 'sequence', skill: 'reading', evidenceRole: 'detail' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'reading', evidenceRole: 'inference' },
    { type: 'short_text', responseType: 'short_text', skill: 'mediation', evidenceRole: 'transfer' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'reading', evidenceRole: 'detail' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'reading', evidenceRole: 'detail' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'vocab', evidenceRole: 'collocation' },
    { type: 'match', responseType: 'match', skill: 'reading', evidenceRole: 'detail' },
    { type: 'listen_then_choose', responseType: 'single_choice', skill: 'reading', evidenceRole: 'sequence' },
  ]),
  listening: Object.freeze([
    { type: 'listen', responseType: 'single_choice', skill: 'listening', evidenceRole: 'gist' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'listening', evidenceRole: 'detail' },
    { type: 'sequence', responseType: 'sequence', skill: 'listening', evidenceRole: 'sequence' },
    { type: 'dictation', responseType: 'short_text', skill: 'listening', evidenceRole: 'dictation' },
    { type: 'short_text', responseType: 'short_text', skill: 'mediation', evidenceRole: 'repair' },
    { type: 'listen_then_choose', responseType: 'single_choice', skill: 'listening', evidenceRole: 'recognition' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'listening', evidenceRole: 'gist' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'listening', evidenceRole: 'detail' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'listening', evidenceRole: 'inference' },
    { type: 'sorting', responseType: 'sorting', skill: 'context', evidenceRole: 'noticing' },
  ]),
  production: Object.freeze([
    { type: 'short_text', responseType: 'long_text', skill: 'writing', evidenceRole: 'guided_production' },
    { type: 'speak', responseType: 'audio_recording', skill: 'speaking', evidenceRole: 'production' },
    { type: 'roleplay', responseType: 'audio_recording', skill: 'interaction', evidenceRole: 'transfer' },
    { type: 'speak', responseType: 'audio_recording', skill: 'speaking', evidenceRole: 'personalization' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'writing', evidenceRole: 'guided_production' },
    { type: 'long_text', responseType: 'long_text', skill: 'writing', evidenceRole: 'guided_production' },
    { type: 'translate', responseType: 'short_text', skill: 'mediation', evidenceRole: 'transfer' },
    { type: 'sequence', responseType: 'sequence', skill: 'interaction', evidenceRole: 'guided_practice' },
    { type: 'shadow', responseType: 'audio_recording', skill: 'pronunciation', evidenceRole: 'production' },
  ]),
  mastery: Object.freeze([
    { type: 'listen', responseType: 'single_choice', skill: 'listening', evidenceRole: 'mastery' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'reading', evidenceRole: 'mastery' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'mastery' },
    { type: 'speak', responseType: 'audio_recording', skill: 'speaking', evidenceRole: 'mastery' },
    { type: 'short_text', responseType: 'long_text', skill: 'writing', evidenceRole: 'mastery' },
    { type: 'match', responseType: 'match', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'writing', evidenceRole: 'mastery' },
    { type: 'sorting', responseType: 'sorting', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'translate', responseType: 'short_text', skill: 'mediation', evidenceRole: 'transfer' },
    { type: 'listen_then_choose', responseType: 'single_choice', skill: 'vocab', evidenceRole: 'retrieval' },
    // Retrieval dictation keeps the spoken term and the graded answer aligned:
    // the learner hears the chapter expression and writes exactly that term.
    { type: 'dictation', responseType: 'short_text', skill: 'vocab', evidenceRole: 'retrieval' },
  ]),
});

// Ordered most communicative first, over the full 63-action upper-band
// blueprint. Each level selects an explicit prefix, which makes the mix
// genuinely progressive rather than applying one template to an entire CEFR
// cohort: B1/B2 keep 60-70% open work, C1/C2 stay at or above 75%. Rows
// beyond the slice remain in the lesson as closed diagnostic work.
const PRODUCTIVE_ACTIVITY_PRIORITY = Object.freeze([
  'vocabulary_form:4',
  'vocabulary_form:5',
  'reading:4',
  'listening:4',
  'production:0',
  'production:1',
  'production:2',
  'mastery:3',
  'mastery:4',
  'listening:3',
  'reading:3',
  'reading:1',
  'listening:1',
  'mastery:1',
  'discover:0',
  'vocabulary_form:3',
  'reading:2',
  'listening:2',
  'mastery:0',
  'discover:3',
  'vocabulary_form:2',
  'discover:1',
  'production:3',
  'production:5',
  'production:6',
  'production:8',
  'mastery:9',
  'mastery:11',
  'vocabulary_form:6',
  'vocabulary_form:10',
  'production:7',
  'reading:8',
  'reading:7',
  'reading:6',
  'reading:9',
  'listening:8',
  'listening:6',
  'listening:7',
  'listening:9',
  'listening:5',
  'discover:4',
  'discover:6',
  'discover:7',
  'discover:8',
  'vocabulary_form:7',
  'vocabulary_form:8',
  'vocabulary_form:9',
  'vocabulary_form:11',
  'mastery:5',
  'mastery:6',
  'mastery:7',
  'mastery:10',
  'vocabulary_form:0',
  'vocabulary_form:1',
  'reading:0',
  'listening:0',
  'mastery:2',
  'discover:2',
  'discover:5',
  'discover:9',
  'reading:5',
  'production:4',
  'mastery:8',
]);

const PRODUCTIVE_ACTIVITY_COUNTS = Object.freeze({
  A0: 9, // 67.9% controlled or guided
  A1: 11,
  A2: 14, // balanced controlled/open work
  B1: 41, // 65.1% productive or interactive of 63 actions
  B2: 42, // 66.7% productive or interactive of 63 actions
  C1: 48, // 76.2% open, interactive, or analytical
  C2: 51, // 81.0% open, interactive, or analytical
});

function openActivityMode(level, activity) {
  if (activity.type === 'roleplay') return 'interactive';
  if (['C1', 'C2'].includes(level)) return 'analytical';
  return 'productive';
}

function levelActivity(activity, kind, index, level, openKeys) {
  const key = `${kind}:${index}`;
  const selected = openKeys.has(key);
  const preA1 = level === 'A0';
  const foundation = ['A0', 'A1'].includes(level);
  const existingOpen = ['short_text', 'long_text', 'audio_recording']
    .includes(activity.responseType);
  // Interactive builders keep their own shape when selected: match, sequence,
  // multi_choice, word_bank, sorting, and the listen_then_* formats are
  // constructive tasks whose interaction IS the work, so selecting them marks
  // them productive instead of rewriting them into plain short answers.
  const interactiveBuilder = [
    'match',
    'sequence',
    'multi_choice',
    'word_bank',
    'sorting',
    'listen_then_choose',
    'listen_then_tap',
  ].includes(activity.type);
  const promoted = selected && !existingOpen && !interactiveBuilder;
  const responseType = promoted
    ? 'short_text'
    : preA1 && activity.responseType === 'long_text'
      ? 'short_text'
      : activity.responseType;
  const type = promoted && !['listen', 'dictation'].includes(activity.type)
    ? 'short_text'
    : activity.type;
  const activityMode = selected
    ? openActivityMode(level, activity)
    : foundation
      ? (activity.evidenceRole === 'guided_practice' ? 'guided' : 'controlled')
      : 'diagnostic';
  return Object.freeze({
    ...activity,
    type,
    responseType,
    activityMode,
    ...(preA1 && activity.responseType === 'long_text'
      ? { evidenceRole: 'supported_short_form' }
      : {}),
  });
}

// Deep foundation lesson plans (A0-A2): nine to twelve actions per lesson
// across five-plus distinct interaction kinds, with production kept open and
// word-building/sorting treated as productive work in their own right.
const FOUNDATION_LESSON_ACTIVITY_BLUEPRINTS = Object.freeze({
  discover: Object.freeze([
    { type: 'single_choice', responseType: 'single_choice', skill: 'context', evidenceRole: 'noticing' },
    { type: 'match', responseType: 'match', skill: 'vocab', evidenceRole: 'noticing' },
    { type: 'listen', responseType: 'single_choice', skill: 'pronunciation', evidenceRole: 'sound_discrimination' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'guided_practice' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'vocab', evidenceRole: 'noticing' },
    { type: 'listen_then_choose', responseType: 'single_choice', skill: 'listening', evidenceRole: 'sound_discrimination' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'grammar', evidenceRole: 'guided_practice' },
    { type: 'sorting', responseType: 'sorting', skill: 'context', evidenceRole: 'noticing' },
    { type: 'listen', responseType: 'single_choice', skill: 'listening', evidenceRole: 'recognition' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'guided_practice' },
  ]),
  vocabulary_form: Object.freeze([
    { type: 'match', responseType: 'match', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'listen', responseType: 'single_choice', skill: 'listening', evidenceRole: 'retrieval' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'retrieval' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'vocab', evidenceRole: 'collocation' },
    { type: 'translate', responseType: 'short_text', skill: 'mediation', evidenceRole: 'transfer' },
    { type: 'short_text', responseType: 'short_text', skill: 'writing', evidenceRole: 'personalization' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'listen_then_tap', responseType: 'single_choice', skill: 'listening', evidenceRole: 'retrieval' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'grammar', evidenceRole: 'retrieval' },
    { type: 'sorting', responseType: 'sorting', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'guided_practice' },
    { type: 'dictation', responseType: 'short_text', skill: 'listening', evidenceRole: 'dictation' },
  ]),
  reading: Object.freeze([
    { type: 'single_choice', responseType: 'single_choice', skill: 'reading', evidenceRole: 'prediction' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'reading', evidenceRole: 'gist' },
    { type: 'sequence', responseType: 'sequence', skill: 'reading', evidenceRole: 'detail' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'reading', evidenceRole: 'inference' },
    { type: 'short_text', responseType: 'short_text', skill: 'mediation', evidenceRole: 'transfer' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'reading', evidenceRole: 'detail' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'reading', evidenceRole: 'detail' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'vocab', evidenceRole: 'collocation' },
    { type: 'match', responseType: 'match', skill: 'reading', evidenceRole: 'detail' },
    { type: 'listen_then_choose', responseType: 'single_choice', skill: 'reading', evidenceRole: 'sequence' },
  ]),
  listening: Object.freeze([
    { type: 'listen', responseType: 'single_choice', skill: 'listening', evidenceRole: 'gist' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'listening', evidenceRole: 'detail' },
    { type: 'sequence', responseType: 'sequence', skill: 'listening', evidenceRole: 'sequence' },
    { type: 'dictation', responseType: 'short_text', skill: 'listening', evidenceRole: 'dictation' },
    { type: 'short_text', responseType: 'short_text', skill: 'mediation', evidenceRole: 'repair' },
    { type: 'listen_then_choose', responseType: 'single_choice', skill: 'listening', evidenceRole: 'detail' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'listening', evidenceRole: 'gist' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'listening', evidenceRole: 'detail' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'listening', evidenceRole: 'inference' },
    { type: 'sorting', responseType: 'sorting', skill: 'context', evidenceRole: 'noticing' },
  ]),
  production: Object.freeze([
    { type: 'short_text', responseType: 'short_text', skill: 'writing', evidenceRole: 'guided_production' },
    { type: 'speak', responseType: 'audio_recording', skill: 'speaking', evidenceRole: 'production' },
    { type: 'roleplay', responseType: 'audio_recording', skill: 'interaction', evidenceRole: 'transfer' },
    { type: 'speak', responseType: 'audio_recording', skill: 'speaking', evidenceRole: 'personalization' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'writing', evidenceRole: 'guided_production' },
    { type: 'long_text', responseType: 'long_text', skill: 'writing', evidenceRole: 'guided_production' },
    { type: 'translate', responseType: 'short_text', skill: 'mediation', evidenceRole: 'transfer' },
    { type: 'sequence', responseType: 'sequence', skill: 'interaction', evidenceRole: 'guided_practice' },
    { type: 'shadow', responseType: 'audio_recording', skill: 'pronunciation', evidenceRole: 'production' },
  ]),
  mastery: Object.freeze([
    { type: 'listen', responseType: 'single_choice', skill: 'listening', evidenceRole: 'mastery' },
    { type: 'single_choice', responseType: 'single_choice', skill: 'reading', evidenceRole: 'mastery' },
    { type: 'fill_blank', responseType: 'cloze', skill: 'grammar', evidenceRole: 'mastery' },
    { type: 'speak', responseType: 'audio_recording', skill: 'speaking', evidenceRole: 'mastery' },
    { type: 'long_text', responseType: 'long_text', skill: 'writing', evidenceRole: 'mastery' },
    { type: 'match', responseType: 'match', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'multi_choice', responseType: 'multi_choice', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'word_bank', responseType: 'word_bank', skill: 'writing', evidenceRole: 'mastery' },
    { type: 'sorting', responseType: 'sorting', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'translate', responseType: 'short_text', skill: 'mediation', evidenceRole: 'transfer' },
    { type: 'listen_then_choose', responseType: 'single_choice', skill: 'vocab', evidenceRole: 'retrieval' },
    { type: 'dictation', responseType: 'short_text', skill: 'listening', evidenceRole: 'dictation' },
  ]),
});

// Lengths of the open-work priority prefix per level. Word-bank and sorting
// rows add nine always-productive actions on top, giving 17/24/31 open actions
// of 63 per chapter.
const FOUNDATION_PRODUCTIVE_ACTIVITY_COUNTS = Object.freeze({
  A0: 8,
  A1: 15,
  A2: 22,
});

// Ordered most communicative first. Keys must reference closed activities that
// convert safely to open work (single_choice, cloze, translate) or activities
// that are already open; interactive builders keep their own shape.
const FOUNDATION_PRODUCTIVE_ACTIVITY_PRIORITY = Object.freeze([
  'production:0',
  'production:1',
  'production:2',
  'production:3',
  'production:5',
  'production:8',
  'mastery:3',
  'mastery:4',
  'vocabulary_form:5',
  'reading:4',
  'listening:4',
  'vocabulary_form:4',
  'mastery:9',
  'vocabulary_form:10',
  'reading:3',
  'listening:8',
  'mastery:2',
  'discover:3',
  'discover:9',
  'vocabulary_form:2',
  'reading:7',
  'reading:0',
  'reading:1',
  'listening:1',
  'mastery:1',
  'discover:0',
  'vocabulary_form:3',
  'production:6',
]);

const OPEN_INTERACTION_TYPES = new Set(['word_bank', 'sorting']);

function foundationLevelActivity(activity, kind, index, level, openKeys) {
  const key = `${kind}:${index}`;
  const selected = openKeys.has(key);
  const preA1 = level === 'A0';
  const existingOpen = ['short_text', 'long_text', 'audio_recording']
    .includes(activity.responseType);
  const promotable = ['single_choice', 'fill_blank', 'translate']
    .includes(activity.type);
  const promoted = selected && !existingOpen && promotable;
  const responseType = promoted
    ? 'short_text'
    : preA1 && activity.responseType === 'long_text'
      ? 'short_text'
      : activity.responseType;
  const type = promoted ? 'short_text' : activity.type;
  const openInteraction = OPEN_INTERACTION_TYPES.has(activity.type);
  const activityMode = openInteraction
    ? 'productive'
    : selected
      ? (activity.type === 'roleplay' ? 'interactive' : 'productive')
      : activity.evidenceRole === 'guided_practice' ? 'guided' : 'controlled';
  return Object.freeze({
    ...activity,
    type,
    responseType,
    activityMode,
    ...(preA1 && activity.responseType === 'long_text'
      ? { evidenceRole: 'supported_short_form' }
      : {}),
  });
}

function lessonActivityBlueprints(level) {
  const foundation = ['A0', 'A1', 'A2'].includes(level);
  const blueprints = foundation
    ? FOUNDATION_LESSON_ACTIVITY_BLUEPRINTS
    : LESSON_ACTIVITY_BLUEPRINTS;
  const counts = foundation
    ? FOUNDATION_PRODUCTIVE_ACTIVITY_COUNTS
    : PRODUCTIVE_ACTIVITY_COUNTS;
  const priority = foundation
    ? FOUNDATION_PRODUCTIVE_ACTIVITY_PRIORITY
    : PRODUCTIVE_ACTIVITY_PRIORITY;
  const count = counts[level] || counts.A0;
  const openKeys = new Set(priority.slice(0, count));
  const transform = foundation ? foundationLevelActivity : levelActivity;
  return Object.fromEntries(Object.entries(blueprints).map(([kind, rows]) => [
    kind,
    Object.freeze(rows.map((activity, index) => (
      transform(activity, kind, index, level, openKeys)
    ))),
  ]));
}

function cloneReview() {
  return {
    ...AUTOMATED_BETA_REVIEW,
    automatedChecks: [...AUTOMATED_BETA_REVIEW.automatedChecks],
  };
}

function provenance(scope) {
  return {
    owner: 'HablaYa',
    source: AUTHORING_SOURCE,
    license: 'proprietary',
    contentVersion: COURSE_V3_CONTENT_VERSION,
    scope,
    authoringDisclosure: 'AI-authored beta; human editorial review pending.',
  };
}

function simpleHash(value) {
  let hash = 2166136261;
  for (const character of String(value || '')) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function countWords(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function localizedTopic(language, level, topic) {
  const scenario = TOPIC_SCENARIOS[topic.topicId]?.[language];
  if (!scenario) throw new TypeError(`Missing bilingual scenario for ${topic.topicId}:${language}`);
  if (language === 'en') {
    return {
      title: topic.title,
      canDo: [
        `I can ${scenario[2]} at ${scenario[0]}.`,
        `I can respond when ${scenario[3]} and continue until ${scenario[4]}.`,
        ...topic.canDo.slice(0, 1),
      ],
      grammarFocus: [...topic.grammarFocus],
      vocabDomains: [...topic.vocabDomains],
      pronunciationFocus: [...topic.pronunciationFocus],
      cultureFocus: [...topic.cultureFocus],
      scenario,
    };
  }
  const spec = TOPIC_SPECS[topic.topicId];
  const guide = SPANISH_LEVEL_GUIDANCE[level];
  const topicName = spec.esTitle.toLowerCase();
  return {
    title: spec.esTitle,
    canDo: [
      `Puedo ${scenario[2]} en ${scenario[0]}.`,
      `Puedo responder si ${scenario[3]} y continuar hasta que ${scenario[4]}.`,
      ...guide.canDo.slice(0, 1).map((text) => text.replace('{topic}', topicName)),
    ],
    grammarFocus: [
      ...guide.grammar.slice(0, 2),
      `recursos lingüísticos para ${scenario[2]}`,
    ],
    vocabDomains: [topicName, scenario[0], scenario[2]],
    pronunciationFocus: [
      ...guide.pronunciation,
      `entonación al ${scenario[2]}`,
    ],
    cultureFocus: [
      `${guide.culture[0]}: ${scenario[0]}`,
      `formas de trato al hablar con ${scenario[1]}`,
      'variación regional sin presentar una sola variedad como la única correcta',
    ],
    scenario,
  };
}

function lexicalPairs(topicId, level, count) {
  const core = TOPIC_SPECS[topicId].terms;
  const topicLexis = EN_ES_TOPIC_LEXIS[topicId];
  if (!Array.isArray(topicLexis) || topicLexis.length !== 10) {
    throw new TypeError(`Missing authored topic lexis for ${topicId}`);
  }
  const englishScenario = TOPIC_SCENARIOS[topicId]?.en;
  const spanishScenario = TOPIC_SCENARIOS[topicId]?.es;
  const scenarioLexis = [
    [`at ${englishScenario[0]}`, `en ${spanishScenario[0]}`],
    [`to ${englishScenario[2]}`, spanishScenario[2]],
  ];
  const extensionLexis = EN_ES_TOPIC_LEXIS_EXTENSIONS[topicId];
  const requiredExtensions = count - 20;
  if (
    requiredExtensions > 0
    && (!Array.isArray(extensionLexis) || extensionLexis.length < requiredExtensions)
  ) {
    throw new TypeError(`Missing authored topic lexis extensions for ${topicId}`);
  }
  const seen = new Set();
  return [...core, ...topicLexis, ...(extensionLexis || []), ...scenarioLexis]
    .filter(([en, es]) => {
      const key = `${en}`.trim().toLocaleLowerCase();
      const glossKey = `${es}`.trim().toLocaleLowerCase();
      if (seen.has(key) || seen.has(`gloss:${glossKey}`)) return false;
      seen.add(key);
      seen.add(`gloss:${glossKey}`);
      return true;
    })
    .slice(0, count);
}

function staticLexicalUsage(topicId, language, index, expectedSurface) {
  const ordinal = String(index + 1).padStart(2, '0');
  const usage = EN_ES_STATIC_LEXICAL_EXAMPLES[topicId]?.[index]?.[language];
  if (!usage || typeof usage !== 'object') {
    throw new TypeError('Missing static lexical usage for ' + topicId + ':' + language + ':' + ordinal);
  }
  const surface = String(usage.surface || '').trim();
  if (surface !== expectedSurface) {
    throw new TypeError(
      'Static lexical surface mismatch for ' + topicId + ':' + language + ':' + ordinal
        + '; expected ' + expectedSurface + ', found ' + surface,
    );
  }
  const example = String(usage.example || '').trim();
  const collocations = Array.isArray(usage.collocations)
    ? usage.collocations.map((value) => String(value || '').trim()).filter(Boolean)
    : [];
  if (!example || collocations.length !== 2) {
    throw new TypeError('Incomplete static lexical usage for ' + topicId + ':' + language + ':' + ordinal);
  }
  const normalizedCollocations = collocations.map((value) => value.normalize('NFC').toLocaleLowerCase());
  if (new Set(normalizedCollocations).size !== collocations.length) {
    throw new TypeError('Duplicate static lexical collocation for ' + topicId + ':' + language + ':' + ordinal);
  }
  const normalizedSurface = surface.normalize('NFC').toLocaleLowerCase();
  const groundedTexts = [example, ...collocations].map(
    (value) => value.normalize('NFC').toLocaleLowerCase(),
  );
  if (groundedTexts.some((value) => !value.includes(normalizedSurface))) {
    throw new TypeError('Ungrounded static lexical usage for ' + topicId + ':' + language + ':' + ordinal);
  }
  return { example, collocations };
}

function validateStaticLexicalMap() {
  const activeTopics = HABLAYA_LEVELS.flatMap((level) => (
    topicsForLevel(level).map((topic) => ({ level, topic }))
  ));
  const expectedTopicIds = activeTopics.map(({ topic }) => topic.topicId).sort();
  const actualTopicIds = Object.keys(EN_ES_STATIC_LEXICAL_EXAMPLES).sort();
  if (JSON.stringify(actualTopicIds) !== JSON.stringify(expectedTopicIds)) {
    throw new TypeError('Static lexical topic coverage does not match the active EN/ES curriculum');
  }
  for (const { level, topic } of activeTopics) {
    const expectedCount = COURSE_V3_LEXICAL_MINIMUMS[level];
    const rows = EN_ES_STATIC_LEXICAL_EXAMPLES[topic.topicId];
    if (!Array.isArray(rows) || rows.length !== expectedCount) {
      throw new TypeError(
        'Static lexical row count mismatch for ' + topic.topicId
          + '; expected ' + expectedCount + ', found ' + (rows?.length ?? 0),
      );
    }
    const pairs = lexicalPairs(topic.topicId, level, expectedCount);
    if (pairs.length !== expectedCount) {
      throw new TypeError(
        'Canonical lexical pair count mismatch for ' + topic.topicId
          + '; expected ' + expectedCount + ', found ' + pairs.length,
      );
    }
    pairs.forEach(([en, es], index) => {
      staticLexicalUsage(topic.topicId, 'en', index, en);
      staticLexicalUsage(topic.topicId, 'es', index, es);
    });
  }
}

function normalizedLexicalForm(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lexicalVariants(language, surface) {
  const value = String(surface || '').trim();
  const variants = [];
  if (language === 'en') {
    if (/^to\s+/i.test(value)) variants.push(value.replace(/^to\s+/i, ''));
    const contractions = [
      [/\bI am\b/i, "I'm"],
      [/\bI would\b/i, "I'd"],
      [/\bI will\b/i, "I'll"],
      [/\bI have\b/i, "I've"],
      [/\bwe are\b/i, "we're"],
      [/\bwe will\b/i, "we'll"],
      [/\bdo not\b/i, "don't"],
      [/\bcannot\b/i, "can't"],
      [/\bWhat is\b/i, "What's"],
      [/\bThat is\b/i, "That's"],
      [/\bIt is\b/i, "It's"],
    ];
    for (const [pattern, replacement] of contractions) {
      if (pattern.test(value)) variants.push(value.replace(pattern, replacement));
    }
  } else {
    const registerAlternatives = [
      [/^¿Puede\b/u, '¿Puedes'],
      [/^¿Podría\b/u, '¿Podrías'],
      [/^¿Cómo está\?$/u, '¿Cómo estás?'],
      [/^¿Cómo se llama\?$/u, '¿Cómo te llamas?'],
      [/^disculpe$/iu, 'disculpa'],
    ];
    for (const [pattern, replacement] of registerAlternatives) {
      if (pattern.test(value)) variants.push(value.replace(pattern, replacement));
    }
  }
  return [...new Set(variants)]
    .filter((variant) => variant && variant !== value)
    .filter((variant) => variant.toLocaleLowerCase() !== value.toLocaleLowerCase());
}

function isDirectLexicalUtterance(language, surface) {
  const normalized = normalizedLexicalForm(surface);
  return language === 'es'
    ? /^(?:hola|adios|gracias|si\b|no\b|disculpe|perdon|por favor|buenos dias|buenas tardes|buenas noches|me llamo|mucho gusto|estoy\b|esta es\b|eso es\b|hasta luego|quisiera\b|prefiero\b|puede\b|podria\b|vamos\b|entiendo\b|en mi opinion\b)/u
      .test(normalized)
    : /^(?:hello|goodbye|please|thank you|yes\b|no\b|excuse me|sorry|good morning|good afternoon|good evening|my name is|nice to meet you|i\b|this is\b|that is\b|see you|sounds good|could you\b|would you\b|let us\b|we\b|you\b|in my opinion\b)/u
      .test(normalized);
}

function lexicalPartOfSpeech(language, surface, counterpart = '') {
  const value = String(surface || '').trim();
  const normalized = normalizedLexicalForm(value);
  const spanishCandidate = language === 'es' ? value : String(counterpart || '').trim();
  const spanishHead = normalizedLexicalForm(spanishCandidate).split(' ')[0];
  const spanishNonVerbs = new Set(['lugar', 'taller', 'titular', 'parte']);
  const spanishLooksInfinitive = !spanishNonVerbs.has(spanishHead)
    && /^\p{L}+(?:ar|er|ir)(?:me|te|se|lo|la|los|las|le|les|nos)?(?:\s|$)/iu
      .test(spanishCandidate);
  if (/^[¿¡]|[?!]$/u.test(value)) return 'formulaic_question';
  if (
    language === 'en'
    && (
      /^to\s+/i.test(value)
      || spanishLooksInfinitive
    )
  ) {
    return 'verb';
  }
  if (
    language === 'es'
    && !/^titular$/iu.test(value)
    && (
      spanishLooksInfinitive
      || /^to\s+/iu.test(String(counterpart || '').trim())
    )
  ) {
    return 'verb';
  }
  const fixedSingletons = language === 'es'
    ? new Set([
      'hola', 'adios', 'gracias', 'si', 'no', 'disculpe', 'quisiera', 'prefiero',
    ])
    : new Set([
      'hello', 'goodbye', 'please', 'yes', 'no',
    ]);
  if (fixedSingletons.has(normalized)) return 'lexical_chunk';
  const connectors = language === 'es'
    ? new Set([
      'porque', 'mientras', 'finalmente', 'como resultado', 'siempre que',
      'sin embargo', 'por lo tanto', 'aun asi',
    ])
    : new Set([
      'because', 'while', 'however', 'therefore', 'meanwhile', 'eventually',
      'as a result', 'provided that', 'on the other hand', 'even so',
    ]);
  if (connectors.has(normalized)) return 'connector';
  if (value.includes(' ')) {
    if (isDirectLexicalUtterance(language, surface)) return 'lexical_chunk';
    const adverbialPhrase = language === 'es'
      ? /^(?:a|al|ante|bajo|cerca de|con|contra|de|desde|despues de|durante|en|entre|frente a|fuera de|hasta|junto a|lejos de|por|sin|sobre|tras)\b/u
        .test(normalized)
      : /^(?:at|after|before|behind|beside|between|by|during|far from|from|in|near|next to|on|opposite|outside|through|under|with|without)\b/u
        .test(normalized);
    if (adverbialPhrase) return 'adverb';
  }
  const adverbs = language === 'es'
    ? new Set(['despacio', 'normalmente', 'quizas', 'despues', 'cerca', 'lejos'])
    : new Set([
      'slowly', 'usually', 'perhaps', 'suddenly', 'afterwards', 'fortunately',
      'today', 'tomorrow', 'near', 'far',
    ]);
  if (
    adverbs.has(normalized)
    || (language === 'es' && !value.includes(' ') && /mente$/iu.test(value))
  ) {
    return 'adverb';
  }
  const adjectives = language === 'es'
    ? new Set([
      'disponible', 'fresco', 'cancelado', 'perdido', 'respetuoso', 'creible',
      'innegociable', 'diplomatico', 'coloquial', 'formal', 'indirecto',
      'idiomatico', 'sociolinguistico', 'serena y segura de si misma',
      'directo en cuestiones de politica', 'cerrado temporalmente',
    ])
    : new Set([
      'available', 'fresh', 'cancelled', 'lost', 'respectful', 'credible',
      'non negotiable', 'blunt', 'diplomatic', 'colloquial', 'formal',
      'indirect', 'idiomatic', 'sociolinguistic', 'quietly self possessed',
      'direct on policy', 'temporarily closed',
    ]);
  if (adjectives.has(normalized)) return 'adjective';
  return value.includes(' ') ? 'noun_phrase' : 'noun';
}

function spanishDefiniteArticle(surface) {
  const normalized = normalizedLexicalForm(surface);
  if (/^(?:el|la|los|las|lo|un|una|unos|unas|este|esta|estos|estas|ese|esa|esos|esas|que|qué|como|cómo|quien|quién|donde|dónde|cuando|cuándo)\b/u
    .test(normalized)) {
    return '';
  }
  const head = normalized.split(' ')[0];
  const feminineExceptions = new Set([
    'fuente', 'noche', 'clase', 'calle', 'gente', 'voz', 'mano', 'gestion',
    'relacion', 'decision', 'informacion', 'reformulacion', 'traduccion',
    'vocal', 'consonante', 'frase', 'parte', 'tarde', 'senal', 'salud', 'luz',
    'vez', 'ley', 'red', 'crisis', 'tesis', 'sintesis', 'imagen', 'razon',
    'opinion', 'solicitud',
  ]);
  const masculineExceptions = new Set([
    'agua', 'dia', 'mapa', 'problema', 'tema', 'sistema', 'idioma',
  ]);
  const plural = /s$/u.test(head) && !/(?:sis|itis)$/u.test(head);
  const feminine = !masculineExceptions.has(head) && (
    feminineExceptions.has(head)
    || /(?:a|cion|sion|dad|tad|tud|umbre|ie|ez)$/u.test(head.replace(/s$/u, ''))
  );
  if (plural) return feminine ? 'las' : 'los';
  return feminine ? 'la' : 'el';
}

function spanishDeterminedPhrase(surface) {
  const article = spanishDefiniteArticle(surface);
  return article ? `${article} ${surface}` : String(surface || '').trim();
}

function spanishDePhrase(surface) {
  const determined = spanishDeterminedPhrase(surface);
  return /^el\s/iu.test(determined)
    ? `del ${determined.replace(/^el\s+/iu, '')}`
    : `de ${determined}`;
}

function englishDeterminedPhrase(surface) {
  const value = String(surface || '').trim();
  return /^(?:a|an|the|this|that|these|those|my|your|our|his|her|their|what|how|why|who|where|when|whether|enough|\d+|one|two|three)\b/iu
    .test(value)
    ? value
    : `the ${value}`;
}

function capitalizeLexicalForm(value) {
  const text = String(value || '').trim();
  return text ? `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}` : text;
}

function englishBareVerb(surface) {
  return String(surface || '').trim().replace(/^to\s+/iu, '');
}

function englishInfinitive(surface) {
  const bare = englishBareVerb(surface);
  return bare ? `to ${bare}` : '';
}

function escapedPattern(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function authoredDetailUsingSurface(details, surface) {
  const exact = details.find((detail) => String(detail || '').includes(surface));
  if (exact) return exact;
  const pattern = new RegExp(escapedPattern(surface), 'iu');
  const caseVariant = details.find((detail) => pattern.test(String(detail || '')));
  return caseVariant ? String(caseVariant).replace(pattern, surface) : '';
}

function contextualLexicalFrame(example, surface) {
  const text = String(example || '');
  const match = new RegExp(escapedPattern(surface), 'iu').exec(text);
  const start = match?.index ?? -1;
  if (start < 0) return '';
  const before = text.slice(0, start).match(/[\p{L}\p{N}'â€™-]+/gu) || [];
  const after = text.slice(start + String(surface).length)
    .match(/[\p{L}\p{N}'â€™-]+/gu) || [];
  return [
    ...before.slice(-2),
    surface,
    ...after.slice(0, 2),
  ].join(' ').trim();
}

function directPhraseResponse(language, surface) {
  const normalized = normalizedLexicalForm(surface);
  if (language === 'es') {
    if (/^(?:hola|buenos dias|buenas tardes|buenas noches)$/u.test(normalized)) {
      return 'Hola, encantada.';
    }
    if (/^(?:gracias|muchas gracias)$/u.test(normalized)) return 'De nada.';
    if (/^(?:adios|hasta luego)$/u.test(normalized)) return 'Hasta pronto.';
    if (/^(?:por favor|disculpe|perdon)$/u.test(normalized)) return 'Claro, dígame.';
    if (/^no\b/u.test(normalized)) return 'De acuerdo; busquemos otra opción.';
    return 'De acuerdo; continuemos.';
  }
  if (/^(?:hello|good morning|good afternoon|good evening)$/u.test(normalized)) {
    return 'Hello, nice to meet you.';
  }
  if (/^(?:thank you|thanks)$/u.test(normalized)) return "You're welcome.";
  if (/^(?:goodbye|see you later)$/u.test(normalized)) return 'See you soon.';
  if (/^(?:please|excuse me|sorry)$/u.test(normalized)) return 'Of course; how can I help?';
  if (/^no\b/u.test(normalized)) return "All right; let's consider another option.";
  return "All right; let's continue.";
}

function withoutTerminalPunctuation(value) {
  return String(value || '').trim().replace(/[.!?]+$/u, '');
}

function lexicalUsageResult(language, surface, example, preferredFrame = '') {
  const frame = preferredFrame || contextualLexicalFrame(example, surface);
  if (!frame || normalizedLexicalForm(frame) === normalizedLexicalForm(surface)) {
    throw new TypeError(`Unable to derive contextual lexical frame for ${language}:${surface}`);
  }
  return { example, frame };
}

const AUTHORED_LEXICAL_FRAMES = Object.freeze({
  en: Object.freeze({
    hello: 'say hello',
    'good morning': 'say good morning',
    'good afternoon': 'say good afternoon',
    'good evening': 'say good evening',
    goodbye: 'wave goodbye',
    please: 'say please',
    help: 'ask for help',
    name: 'spell a name',
    slowly: 'speak slowly',
    today: 'available today',
    tomorrow: 'see you tomorrow',
    coffee: 'order coffee',
    water: 'drink water',
    menu: 'read the menu',
    left: 'turn left',
    right: 'turn right',
    hospital: 'near the hospital',
    family: 'close family',
    price: 'confirm the price',
    cash: 'pay in cash',
    card: 'pay by card',
    ticket: 'show a ticket',
    platform: 'the correct platform',
    reservation: 'confirm a reservation',
    room: 'book a room',
    weekend: 'this weekend',
    appointment: 'confirm an appointment',
    package: 'send a package',
    form: 'complete a form',
    deadline: 'meet a deadline',
    meeting: 'run a meeting',
    headache: 'a severe headache',
    fever: 'a high fever',
    cough: 'a dry cough',
    evidence: 'supporting evidence',
    claim: 'verify a claim',
    source: 'a reliable source',
    'trade off': 'weigh a trade-off',
    'follow up': 'send a follow-up',
    agreement: 'reach an agreement',
    register: 'formal register',
    audience: 'target audience',
    conclusion: 'reach a conclusion',
    nuance: 'preserve nuance',
  }),
  es: Object.freeze({
    hola: 'decir hola',
    'buenos dias': 'decir buenos días',
    'buenas tardes': 'decir buenas tardes',
    'buenas noches': 'decir buenas noches',
    adios: 'decir adiós',
    gracias: 'dar las gracias',
    ayuda: 'pedir ayuda',
    nombre: 'deletrear un nombre',
    despacio: 'hablar despacio',
    hoy: 'disponible hoy',
    manana: 'hasta mañana',
    cafe: 'pedir café',
    agua: 'beber agua',
    menu: 'leer el menú',
    izquierda: 'girar a la izquierda',
    derecha: 'girar a la derecha',
    hospital: 'cerca del hospital',
    familia: 'familia cercana',
    precio: 'confirmar el precio',
    efectivo: 'pagar en efectivo',
    tarjeta: 'pagar con tarjeta',
    billete: 'mostrar el billete',
    anden: 'el andén correcto',
    reserva: 'confirmar una reserva',
    habitacion: 'reservar una habitación',
    cita: 'confirmar una cita',
    paquete: 'enviar un paquete',
    formulario: 'completar un formulario',
    plazo: 'cumplir el plazo',
    reunion: 'dirigir una reunión',
    fiebre: 'fiebre alta',
    tos: 'tos seca',
    evidencia: 'evidencia de apoyo',
    afirmacion: 'verificar una afirmación',
    fuente: 'una fuente fiable',
    contrapartida: 'sopesar una contrapartida',
    seguimiento: 'enviar un seguimiento',
    acuerdo: 'alcanzar un acuerdo',
    registro: 'registro formal',
    publico: 'público destinatario',
    conclusion: 'llegar a una conclusión',
    matiz: 'preservar el matiz',
  }),
});

function adjacencyResponse(language, surface) {
  const value = normalizedLexicalForm(surface);
  if (language === 'es') {
    if (value.includes('como estas')) return 'Bien, gracias.';
    if (value.includes('como te llamas') || value.includes('como se llama')) return 'Me llamo Ana.';
    if (value.includes('donde')) return 'Está junto a la entrada.';
    if (value.includes('cuando') || value.includes('que hora')) return 'A las tres.';
    if (/^(puede|podria|puedes|podrias)/u.test(value)) return 'Sí, claro.';
    return 'Déjame comprobarlo y te confirmo.';
  }
  if (value.includes('how are you')) return "I'm well, thanks.";
  if (value.includes('what is your name') || value.includes('your name')) return "I'm Ana.";
  if (value.includes('where')) return "It's beside the entrance.";
  if (value.includes('when') || value.includes('what time')) return 'At three.';
  if (/^(can|could|would)/u.test(value)) return 'Yes, of course.';
  return 'Let me check and confirm.';
}

function naturalLexicalFrame(language, surface, partOfSpeech, index, authoredFrame = '') {
  if (authoredFrame) return authoredFrame;
  if (partOfSpeech === 'formulaic_question') {
    return `${surface} — ${adjacencyResponse(language, surface)}`;
  }
  if (partOfSpeech === 'lexical_chunk') {
    return `${surface} — ${directPhraseResponse(language, surface)}`;
  }
  if (partOfSpeech === 'verb') {
    if (language === 'es') {
      return [
        `acordar ${surface}`,
        `intentar ${surface}`,
        `decidir ${surface}`,
        `estar listo para ${surface}`,
      ][index % 4];
    }
    const infinitive = englishInfinitive(surface);
    return [
      `agree ${infinitive}`,
      `try ${infinitive}`,
      `be ready ${infinitive}`,
      `decide ${infinitive}`,
    ][index % 4];
  }
  if (partOfSpeech === 'adjective') {
    const article = /^[aeiou]/iu.test(normalizedLexicalForm(surface)) ? 'an' : 'a';
    return language === 'es' ? `una respuesta ${surface}` : `${article} ${surface} response`;
  }
  if (partOfSpeech === 'adverb') {
    return language === 'es'
      ? [`hablar ${surface}`, `actuar ${surface}`, `avanzar ${surface}`][index % 3]
      : [`speak ${surface}`, `act ${surface}`, `proceed ${surface}`][index % 3];
  }
  if (partOfSpeech === 'connector') {
    return language === 'es'
      ? `${surface}, cambia el curso de la decisión`
      : `${surface}, the course of the decision changes`;
  }
  const determined = language === 'es'
    ? spanishDeterminedPhrase(surface)
    : englishDeterminedPhrase(surface);
  return language === 'es'
    ? [
      `confirmar ${determined}`,
      `revisar ${determined}`,
      `documentar ${determined}`,
      `aclarar ${determined}`,
    ][index % 4]
    : [
      `confirm ${determined}`,
      `review ${determined}`,
      `document ${determined}`,
      `clarify ${determined}`,
    ][index % 4];
}

function lexicalMaterial(
  language,
  surface,
  _neighboringSurface,
  partOfSpeech,
  localized,
  details,
  index,
  allSurfaces,
) {
  const [setting, participants, goal, complication, outcome] = localized.scenario;
  const normalizedSurface = normalizedLexicalForm(surface);
  const authoredExample = authoredDetailUsingSurface(details, surface);
  const authoredFrame = AUTHORED_LEXICAL_FRAMES[language][normalizedSurface];
  const authoredExampleUseCount = authoredExample
    ? allSurfaces.filter((candidate) => (
      authoredDetailUsingSurface(details, candidate) === authoredExample
    )).length
    : 0;
  if (authoredExample && authoredExampleUseCount === 1) {
    return lexicalUsageResult(
      language,
      surface,
      authoredExample,
      naturalLexicalFrame(language, surface, partOfSpeech, index, authoredFrame),
    );
  }

  if (partOfSpeech === 'verb') {
    const examples = language === 'es'
      ? [
        `Cuando ${complication}, ${participants} acuerdan ${surface} antes de tomar otra decisión en ${setting}.`,
        `${participants} intentan ${surface} y después comprueban si ${outcome}.`,
        `En ${setting}, una persona pide ${surface} y la otra confirma cuándo lo hará.`,
        `El acuerdo asigna a una persona la tarea de ${surface}; después, el grupo registra el resultado.`,
        `Para resolver el problema, ${participants} eligen ${surface} y comprueban si ${outcome}.`,
        `${participants} vuelven a ${surface} antes de comprobar el resultado final.`,
      ]
      : (() => {
        const infinitive = englishInfinitive(surface);
        return [
          `When ${complication}, ${participants} agree ${infinitive} before making another decision at ${setting}.`,
          `${participants} try ${infinitive} and then check whether ${outcome}.`,
          `At ${setting}, one person asks the other ${infinitive} and to confirm when it will happen.`,
          `The agreement assigns one person ${infinitive}; the group then records the result.`,
          `To resolve the problem, ${participants} choose ${infinitive} and check whether ${outcome}.`,
          `${participants} try ${infinitive} again before checking the final result.`,
        ];
      })();
    const example = examples[index % examples.length];
    return lexicalUsageResult(
      language,
      surface,
      example,
      naturalLexicalFrame(language, surface, partOfSpeech, index, authoredFrame),
    );
  }

  if (partOfSpeech === 'formulaic_question') {
    const response = adjacencyResponse(language, surface);
    const responseText = withoutTerminalPunctuation(response);
    const examples = language === 'es'
      ? [
        `En ${setting}, una persona pregunta «${surface}» y la otra responde «${responseText}».`,
        `Antes de intentar ${goal}, se oye esta pregunta: «${surface}». La respuesta es «${responseText}».`,
        `Cuando ${complication}, alguien pregunta «${surface}»; su interlocutora contesta «${responseText}».`,
      ]
      : [
        `At ${setting}, one person asks, “${surface}” and the other replies, “${responseText}.”`,
        `Before trying to ${goal}, someone asks, “${surface}” The answer is, “${responseText}.”`,
        `When ${complication}, one participant asks, “${surface}” and hears, “${responseText}.”`,
      ];
    return lexicalUsageResult(
      language,
      surface,
      examples[index % examples.length],
      naturalLexicalFrame(language, surface, partOfSpeech, index, authoredFrame),
    );
  }

  if (partOfSpeech === 'lexical_chunk') {
    const response = directPhraseResponse(language, surface);
    const responseText = withoutTerminalPunctuation(response);
    const examples = language === 'es'
      ? [
        `Al llegar a ${setting}, se oye «${surface}» y otra voz responde «${responseText}».`,
        `«${surface}» abre el intercambio antes de ${goal}; después se oye «${responseText}».`,
        `Cuando ${complication}, alguien usa «${surface}» y la otra persona responde «${responseText}».`,
        `${participants} abren el intercambio con «${surface}» y continúan después de oír «${responseText}».`,
      ]
      : [
        `On arriving at ${setting}, “${surface}” is followed by the reply, “${responseText}.”`,
        `“${surface}” opens the exchange before the speakers try to ${goal}; the reply is, “${responseText}.”`,
        `When ${complication}, someone uses “${surface}” and the other person answers, “${responseText}.”`,
        `${participants} open with “${surface}” and continue after hearing, “${responseText}.”`,
      ];
    return lexicalUsageResult(
      language,
      surface,
      examples[index % examples.length],
      naturalLexicalFrame(language, surface, partOfSpeech, index, authoredFrame),
    );
  }

  if (partOfSpeech === 'adjective') {
    const examples = language === 'es'
      ? [
        `Ante el problema de que ${complication}, ${participants} preparan una respuesta ${surface}.`,
        `En ${setting}, el mensaje debe sonar ${surface} y permitir que ${outcome}.`,
        `${participants} conservan un tono ${surface} mientras intentan ${goal}.`,
        `La versión enviada a esta audiencia resulta ${surface} sin ocultar el problema.`,
      ]
      : [
        `Because ${complication}, ${participants} prepare a ${surface} response.`,
        `At ${setting}, the message must sound ${surface} and allow this outcome: ${outcome}.`,
        `${participants} keep a ${surface} tone while trying to ${goal}.`,
        `The version sent to this audience sounds ${surface} without hiding the problem.`,
      ];
    return lexicalUsageResult(
      language,
      surface,
      examples[index % examples.length],
      naturalLexicalFrame(language, surface, partOfSpeech, index, authoredFrame),
    );
  }

  if (partOfSpeech === 'adverb') {
    const examples = language === 'es'
      ? [
        `Cuando ${complication}, ${participants} responden ${surface} para mantener clara la situación.`,
        `En ${setting}, la información llega ${surface} y cambia la siguiente acción.`,
        `${participants} presentan el dato ${surface} antes de decidir cómo ${goal}.`,
        `Después de aclarar el problema, el grupo continúa ${surface} hasta que ${outcome}.`,
      ]
      : [
        `When ${complication}, ${participants} respond ${surface} to keep the situation clear.`,
        `At ${setting}, the information arrives ${surface} and changes the next action.`,
        `${participants} present the detail ${surface} before deciding how to ${goal}.`,
        `After clarifying the problem, the group continues ${surface} until ${outcome}.`,
      ];
    return lexicalUsageResult(
      language,
      surface,
      examples[index % examples.length],
      naturalLexicalFrame(language, surface, partOfSpeech, index, authoredFrame),
    );
  }

  if (partOfSpeech === 'connector') {
    let example;
    let frame;
    if (language === 'es') {
      if (normalizedSurface === 'porque') {
        example = `${participants} cambian la respuesta porque ${complication}.`;
        frame = 'porque cambiaron los hechos';
      } else if (normalizedSurface === 'mientras') {
        example = `${participants} comprueban el dato mientras intentan ${goal}.`;
        frame = 'mientras continúa la revisión';
      } else if (normalizedSurface === 'siempre que') {
        example = `${participants} pueden ${goal} siempre que primero aborden esta dificultad: ${complication}.`;
        frame = 'siempre que se cumpla la condición';
      } else {
        example = `${participants} revisan lo ocurrido. ${capitalizeLexicalForm(surface)}, ${outcome}.`;
        frame = {
          'sin embargo': 'sin embargo, la decisión se mantiene',
          'como resultado': 'como resultado, cambia el plan',
          finalmente: 'finalmente alcanzan un acuerdo',
          'por lo tanto': 'por lo tanto, revisan el plan',
        }[normalizedSurface] || `${surface}, cambia la decisión`;
      }
    } else if (normalizedSurface === 'because') {
      example = `${participants} adjust the response because ${complication}.`;
      frame = 'because the facts changed';
    } else if (normalizedSurface === 'while') {
      example = `${participants} check the detail while they work to ${goal}.`;
      frame = 'while the review continues';
    } else if (normalizedSurface === 'provided that') {
      example = `${participants} can ${goal} provided that they first address this complication: ${complication}.`;
      frame = 'provided that the condition holds';
    } else {
      example = `${participants} review what happened. ${capitalizeLexicalForm(surface)}, ${outcome}.`;
      frame = {
        however: 'however, the decision stands',
        'as a result': 'as a result, the plan changes',
        meanwhile: 'meanwhile, the work continues',
        eventually: 'eventually reach an agreement',
        therefore: 'therefore, revise the plan',
      }[normalizedSurface] || `${surface}, the decision changes`;
    }
    return {
      example,
      frame: authoredFrame || frame,
    };
  }

  const determinedSurface = language === 'es'
    ? spanishDeterminedPhrase(surface)
    : englishDeterminedPhrase(surface);
  const examples = language === 'es'
    ? [
      `En ${setting}, ${participants} comprueban ${determinedSurface} antes de decidir cómo ${goal}.`,
      `${participants} incluyen ${determinedSurface} en el registro de la acción acordada.`,
      `Aclarar ${determinedSurface} evita que el problema se repita cuando ${complication}.`,
      `Antes de responder, la audiencia pide información precisa sobre ${determinedSurface}.`,
      `${capitalizeLexicalForm(determinedSurface)} orienta la respuesta que ${participants} preparan para alcanzar este resultado: ${outcome}.`,
      `Sin confirmar ${determinedSurface}, el grupo no puede sostener la decisión.`,
      `En ${setting}, una persona compara ${determinedSurface} con el dato disponible.`,
      `La decisión incorpora ${determinedSurface} y una comprobación con responsable y plazo.`,
    ]
    : [
      `At ${setting}, ${participants} check ${determinedSurface} before deciding how to ${goal}.`,
      `${participants} include ${determinedSurface} in the record of the agreed action.`,
      `Clarifying ${determinedSurface} prevents the problem from recurring when ${complication}.`,
      `Before responding, the audience asks for precise information about ${determinedSurface}.`,
      `${capitalizeLexicalForm(determinedSurface)} guides the response ${participants} prepare to reach this outcome: ${outcome}.`,
      `Without confirming ${determinedSurface}, the group cannot support the decision.`,
      `At ${setting}, one participant compares ${determinedSurface} with the available detail.`,
      `The decision includes ${determinedSurface} and a check with an owner and deadline.`,
    ];
  return lexicalUsageResult(
    language,
    surface,
    examples[index % examples.length],
    naturalLexicalFrame(language, surface, partOfSpeech, index, authoredFrame),
  );
}

const SPANISH_ASSESSMENT_TAXONOMY = Object.freeze({
  context: 'comprensión del contexto',
  vocab: 'vocabulario',
  pronunciation: 'pronunciación',
  grammar: 'gramática',
  listening: 'comprensión auditiva',
  reading: 'comprensión lectora',
  mediation: 'mediación',
  writing: 'expresión escrita',
  speaking: 'expresión oral',
  interaction: 'interacción',
  noticing: 'identificación',
  sound_discrimination: 'discriminación de sonidos',
  guided_practice: 'práctica guiada',
  retrieval: 'recuperación activa',
  collocation: 'combinaciones léxicas',
  transfer: 'transferencia',
  personalization: 'uso personal',
  prediction: 'predicción',
  gist: 'comprensión global',
  detail: 'comprensión detallada',
  inference: 'inferencia',
  sequence: 'secuenciación',
  dictation: 'dictado',
  repair: 'reparación',
  guided_production: 'producción guiada',
  production: 'producción',
  mastery: 'dominio',
  comprehension: 'comprensión',
});

function localizedAssessmentFocus(language, focus) {
  if (language !== 'es') return focus;
  let localized = String(focus || '');
  for (const [identifier, label] of Object.entries(SPANISH_ASSESSMENT_TAXONOMY)) {
    localized = localized.replace(
      new RegExp(`\\b${identifier}\\b`, 'gi'),
      label,
    );
  }
  return localized;
}

function assessment(language, answer, modelResponse, focus) {
  const acceptedAnswers = Array.isArray(answer) ? answer : [answer];
  const canonicalAnswer = acceptedAnswers[0] ?? '';
  const localizedFocus = localizedAssessmentFocus(language, focus);
  return language === 'es'
    ? {
      answer: canonicalAnswer,
      acceptedAnswers,
      rubric: `La respuesta debe ser comprensible, pertinente y adecuada al nivel; debe demostrar ${localizedFocus}.`,
      modelResponse,
      misconceptionFeedback: 'Revisa el orden de palabras, la concordancia, el registro y la relación entre la respuesta y el contexto.',
      feedbackTemplate: {
        summary: 'Compara tu respuesta con la intención de la tarea.',
        strengths: 'Conserva las partes que comunican el objetivo con claridad.',
        correction: 'Corrige solo el elemento que impide comprender o completar la tarea.',
        nextStep: 'Recupera la expresión una vez más en un contexto ligeramente distinto.',
      },
    }
    : {
      answer: canonicalAnswer,
      acceptedAnswers,
      rubric: `The response must be understandable, relevant, and level-appropriate; it must demonstrate ${focus}.`,
      modelResponse,
      misconceptionFeedback: 'Check word order, agreement, register, and whether the response directly fits the context.',
      feedbackTemplate: {
        summary: 'Compare your response with the task intention.',
        strengths: 'Keep the parts that communicate the goal clearly.',
        correction: 'Correct only the feature that blocks understanding or task completion.',
        nextStep: 'Retrieve the expression once more in a slightly different context.',
      },
    };
}

function beginningReading(language, context, variant) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const terms = context.vocabulary.map((item) => item.surface);
  if (language === 'es') {
    return variant === 0
      ? [
        `${participants} están en ${setting}.`,
        `Necesitan ${goal}.`,
        `Hay un problema: ${complication}.`,
        `Una persona usa «${terms[0]}» para pedir ayuda y la otra confirma «${terms[1]}».`,
        `Al final, ${outcome}.`,
        `Antes de irse, vuelven a usar «${terms[2]}» sin mirar una lista.`,
        `Después prueban «${terms[3]}» en una pregunta nueva.`,
        `La tarea termina cuando ambas personas entienden el siguiente paso.`,
      ]
      : [
        `Mensaje desde ${setting}: ${participants} tienen una tarea breve.`,
        `El objetivo es ${goal}.`,
        `Cuando ${complication}, usan «${terms[7]}» para reparar la conversación.`,
        `El resultado es claro: ${outcome}.`,
        `La primera persona pregunta con «${terms[5]}» y recibe una respuesta con «${terms[6]}».`,
        `También comprueban «${terms[1]}» antes de actuar.`,
        `${participants} no adivinan: preguntan, escuchan y confirman.`,
        `El mensaje final incluye «${terms[2]}» y una instrucción sencilla.`,
        `Después pueden repetir la misma tarea en otro lugar.`,
      ];
  }
  return variant === 0
    ? [
      `${participants} are at ${setting}.`,
      `They need to ${goal}.`,
      `There is a problem: ${complication}.`,
      `One person uses “${terms[0]}” to ask for help, and the other confirms “${terms[1]}”.`,
      `In the end, ${outcome}.`,
      `Before leaving, they retrieve “${terms[2]}” without looking at a list.`,
      `Then they try “${terms[3]}” in a new question.`,
      `The task ends when both people understand the next step.`,
    ]
    : [
      `Message from ${setting}: ${participants} have a short task.`,
      `The goal is to ${goal}.`,
      `When ${complication}, they use “${terms[7]}” to repair the conversation.`,
      `The result is clear: ${outcome}.`,
      `The first person asks with “${terms[5]}”, and the reply includes “${terms[6]}”.`,
      `They also check “${terms[1]}” before acting.`,
      `${participants} do not guess; they ask, listen, and confirm.`,
      `The final message includes “${terms[2]}” and one simple instruction.`,
      `They can now repeat the same task in a different place.`,
    ];
}

function independentReading(language, context, variant) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const terms = context.vocabulary.map((item) => item.surface);
  if (language === 'es') {
    return variant === 0
      ? [
        `${participants} llegan a ${setting} con un objetivo concreto: ${goal}.`,
        `Al principio, «${terms[0]}» permite establecer la situación sin dar información innecesaria.`,
        `La respuesta incorpora «${terms[1]}» y deja claro quién debe actuar.`,
        `Poco después surge una dificultad: ${complication}.`,
        `En lugar de abandonar la tarea, una persona explica el problema con «${terms[2]}».`,
        `La otra comprueba el detalle usando «${terms[3]}» y propone una alternativa.`,
        `Ambas comparan lo que ocurrió antes con lo que necesitan hacer ahora.`,
        `La secuencia se vuelve clara cuando añaden «${terms[4]}» y «${terms[5]}».`,
        `La conversación llega a un resultado verificable: ${outcome}.`,
        `Una pregunta de seguimiento evita que una suposición se convierta en otro problema.`,
        `El tono se mantiene cortés, aunque la situación exige una decisión rápida.`,
        `Después de revisar las opciones, eligen la que cumple el propósito con menos riesgo.`,
        `Más tarde, una de las personas resume el acuerdo para dejar constancia.`,
        `El resumen conserva la intención, el orden de los hechos y el siguiente paso.`,
      ]
      : [
        `Una nota de seguimiento describe lo sucedido en ${setting}.`,
        `${participants} querían ${goal}, pero ${complication}.`,
        `La nota distingue los hechos confirmados de las primeras impresiones.`,
        `«${terms[6]}» introduce el punto principal y «${terms[7]}» añade una razón.`,
        `Una segunda sección explica qué opción se descartó y por qué.`,
        `La persona que escribe evita culpar y describe el efecto observable.`,
        `También recupera «${terms[2]}» para formular una petición precisa.`,
        `La respuesta propone un plazo, una responsabilidad y una forma de comprobar el resultado.`,
        `El cierre anticipa este resultado: ${outcome}.`,
        `El destinatario pide una aclaración antes de aceptar.`,
        `Esa pregunta revela un detalle que no aparecía en el primer mensaje.`,
        `Tras corregirlo, ambas partes llegan al mismo entendimiento.`,
        `La misma estructura serviría para resolver una situación parecida sin memorizar el texto completo.`,
        `Lo transferible es la combinación de propósito, detalle y verificación.`,
      ];
  }
  return variant === 0
    ? [
      `${participants} arrive at ${setting} with a concrete objective: to ${goal}.`,
      `At first, “${terms[0]}” establishes the situation without unnecessary detail.`,
      `The reply includes “${terms[1]}” and makes it clear who should act.`,
      `A difficulty soon appears: ${complication}.`,
      `Instead of abandoning the task, one person explains the problem with “${terms[2]}”.`,
      `The other checks the detail using “${terms[3]}” and proposes an alternative.`,
      `Together they compare what happened before with what they need to do now.`,
      `The sequence becomes clear when they add “${terms[4]}” and “${terms[5]}”.`,
      `The exchange reaches a verifiable result: ${outcome}.`,
      `A follow-up question prevents an assumption from creating another problem.`,
      `The tone stays courteous even though the situation requires a quick decision.`,
      `After reviewing the options, they choose the one that meets the purpose with less risk.`,
      `Later, one participant summarizes the agreement to create a reliable record.`,
      `The summary preserves the intention, order of events, and next step.`,
    ]
    : [
      `A follow-up note describes what happened at ${setting}.`,
      `${participants} wanted to ${goal}, but ${complication}.`,
      `The note separates confirmed facts from the speakers' first impressions.`,
      `“${terms[6]}” introduces the main point, while “${terms[7]}” adds a reason.`,
      `A second section explains which option was rejected and why.`,
      `The writer avoids blame and describes an observable effect.`,
      `They retrieve “${terms[2]}” to make a precise request.`,
      `The response proposes a deadline, an owner, and a way to verify the result.`,
      `The closing anticipates this result: ${outcome}.`,
      `The recipient asks for clarification before agreeing.`,
      `That question reveals a detail missing from the first message.`,
      `After correcting it, both sides reach the same understanding.`,
      `The same structure could solve a similar situation without memorizing the complete text.`,
      `What transfers is the combination of purpose, detail, and verification.`,
    ];
}

function advancedReading(language, context, variant) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const terms = context.vocabulary.map((item) => item.surface);
  if (language === 'es') {
    return variant === 0
      ? [
        `${participants} llegan a ${setting} con una tarea precisa: ${goal}.`,
        `Primero definen «${terms[0]}» según el resultado que necesitan obtener, no como un término aislado.`,
        `Una propuesta basada en «${terms[1]}» parece viable hasta que ${complication}.`,
        `Ese cambio obliga a ${participants} a separar el dato confirmado de la primera interpretación.`,
        `Una pregunta sobre «${terms[2]}» revela qué supuesto estaba guiando la decisión en ${setting}.`,
        `La respuesta incorpora «${terms[3]}» para reconocer el límite sin abandonar el objetivo de ${goal}.`,
        `En vez de ocultar el desacuerdo, una persona lo reformula mediante «${terms[4]}».`,
        `La otra comprueba si «${terms[5]}» mantiene el mismo efecto ante un destinatario distinto.`,
        `El grupo contrasta una versión directa con otra que conserva más distancia social.`,
        `En ambas versiones, «${terms[6]}» debe señalar quién actúa, con qué evidencia y en qué momento.`,
        `Un contraejemplo relacionado con «${terms[7]}» demuestra que precisión y cortesía no siempre coinciden.`,
        `${participants} prueban entonces una tercera formulación para resolver ${complication}.`,
        `Esa formulación reconoce la objeción antes de presentar la recomendación para ${goal}.`,
        `Una pausa permite comprobar si el desacuerdo en ${setting} es terminológico o sustantivo.`,
        `Cuando aparece información nueva, «${terms[0]}» cambia de función dentro del argumento.`,
        `El equipo explica de forma transparente qué parte de la propuesta anterior ya no se sostiene.`,
        `Después usa «${terms[1]}» para distinguir entre una inferencia razonable y un hecho documentado.`,
        `Una persona ajena al grupo revisa si el mensaje sigue siendo comprensible sin el contexto previo.`,
        `Su pregunta obliga a desarrollar la relación entre «${terms[2]}» y la acción propuesta.`,
        `La respuesta final integra «${terms[3]}» sin aumentar innecesariamente la densidad.`,
        `El registro de la decisión conserva la alternativa descartada y el motivo de su rechazo.`,
        `También asigna una responsabilidad, un plazo y una forma de verificar el resultado.`,
        `Antes de cerrar, ${participants} median entre dos interpretaciones legítimas del mismo mensaje.`,
        `La conclusión anticipa cómo podría cambiar la respuesta si volviera a aparecer ${complication}.`,
        `El resultado es concreto: ${outcome}.`,
        `La misma estrategia permite transferir «${terms[4]}» a otra audiencia sin copiar la formulación original.`,
      ]
      : [
        `Una revisión posterior vuelve al episodio de ${setting} para evaluar cómo ${participants} intentaron ${goal}.`,
        `El informe no repite cada turno; compara la intención declarada con el efecto observable.`,
        `La dificultad —${complication}— funciona como prueba de la decisión tomada sobre «${terms[0]}».`,
        `Una anotación marginal pregunta si «${terms[1]}» informa, persuade o desplaza la responsabilidad.`,
        `El equipo conserva la evidencia central y elimina una afirmación que no puede sostener.`,
        `Después contrasta «${terms[2]}» con una alternativa dirigida a un público menos especializado.`,
        `El cambio de audiencia modifica la secuencia, pero no el propósito de ${goal}.`,
        `En la segunda versión, «${terms[3]}» aparece antes para prevenir una inferencia equivocada.`,
        `Otra editora señala que suavizar el tono no debe ocultar quién tomó la decisión.`,
        `Su comentario convierte «${terms[4]}» en un criterio de revisión, no en una preferencia estilística.`,
        `${participants} leen el texto en voz alta para comprobar ritmo, énfasis y posibles dobles sentidos.`,
        `La lectura revela que «${terms[5]}» puede sonar neutral en un contexto y marcado en otro.`,
        `El equipo documenta esa variación en lugar de presentar una única opción como universal.`,
        `Una tabla breve relaciona cada cambio con ${complication}, su riesgo y la respuesta elegida.`,
        `La objeción principal recibe una respuesta completa antes de la recomendación final.`,
        `Para un lector sin contexto previo, «${terms[6]}» explicita la relación causal que faltaba.`,
        `Para una persona experta, «${terms[7]}» conserva la salvedad necesaria sin repetir la evidencia.`,
        `La revisión distingue con cuidado entre posibilidad, probabilidad y hecho confirmado.`,
        `También indica qué dato nuevo justificaría modificar la recomendación sobre ${goal}.`,
        `Una última prueba cambia el canal: el mismo contenido debe funcionar como nota y como intervención oral.`,
        `Al pasar de un género a otro, ${participants} mantienen la agencia y ajustan la densidad.`,
        `El cierre propone una acción reversible, una persona responsable y una fecha de comprobación.`,
        `La decisión editorial deja visible qué cambió, por qué cambió y qué incertidumbre permanece.`,
        `El análisis confirma el resultado de la tarea: ${outcome}.`,
        `La transferencia consiste en reutilizar «${terms[0]}» con otra audiencia sin borrar la variación.`,
        `Una reformulación final demuestra que precisión, tacto y accesibilidad pueden coexistir en ${setting}.`,
      ];
  }
  return variant === 0
    ? [
      `${participants} arrive at ${setting} with a precise task: ${goal}.`,
      `They first define “${terms[0]}” by the result they need, rather than treating it as an isolated term.`,
      `A proposal built around “${terms[1]}” seems workable until ${complication}.`,
      `That change forces ${participants} to separate confirmed evidence from their first interpretation.`,
      `A question about “${terms[2]}” exposes the assumption guiding the decision at ${setting}.`,
      `The reply uses “${terms[3]}” to acknowledge the limit without abandoning the goal of ${goal}.`,
      `Instead of hiding disagreement, one speaker reframes it through “${terms[4]}”.`,
      `The other checks whether “${terms[5]}” creates the same effect for a different audience.`,
      `The group compares a direct version with one that preserves greater social distance.`,
      `In both versions, “${terms[6]}” must show who acts, on what evidence, and at what point.`,
      `A counterexample involving “${terms[7]}” shows that precision and courtesy do not always coincide.`,
      `${participants} then test a third formulation against the problem that ${complication}.`,
      `That formulation acknowledges the objection before presenting the recommendation for ${goal}.`,
      `A pause lets the group decide whether the disagreement at ${setting} is terminological or substantive.`,
      `When new information appears, “${terms[0]}” changes function inside the argument.`,
      `The team explains transparently which part of its earlier proposal no longer holds.`,
      `It then uses “${terms[1]}” to distinguish a reasonable inference from a documented fact.`,
      `An outsider checks whether the message remains intelligible without the group's background knowledge.`,
      `That question forces the writers to develop the link between “${terms[2]}” and the proposed action.`,
      `The final reply integrates “${terms[3]}” without adding unnecessary density.`,
      `The decision record preserves the rejected alternative and the reason for rejecting it.`,
      `It also assigns an owner, a deadline, and a way to verify the result.`,
      `Before closing, ${participants} mediate between two legitimate readings of the same message.`,
      `The conclusion anticipates how the response would change if ${complication} happened again.`,
      `The outcome is concrete: ${outcome}.`,
      `The same strategy transfers “${terms[4]}” to another audience without copying the original wording.`,
    ]
    : [
      `A later review returns to ${setting} to evaluate how ${participants} attempted to ${goal}.`,
      `The report does not replay every turn; it compares the stated intention with the observable effect.`,
      `The difficulty—that ${complication}—tests the decision made about “${terms[0]}”.`,
      `A margin note asks whether “${terms[1]}” informs, persuades, or shifts responsibility.`,
      `The team keeps the central evidence and removes one claim it cannot support.`,
      `It then contrasts “${terms[2]}” with an alternative for a less specialized audience.`,
      `Changing the audience alters the sequence but not the purpose of ${goal}.`,
      `In the second version, “${terms[3]}” appears earlier to prevent a mistaken inference.`,
      `Another editor notes that softening the tone must not hide who made the decision.`,
      `That comment turns “${terms[4]}” into a review criterion rather than a stylistic preference.`,
      `${participants} read the text aloud to test rhythm, emphasis, and possible double meanings.`,
      `The reading shows that “${terms[5]}” can sound neutral in one context and marked in another.`,
      `The team documents that variation instead of presenting one option as universal.`,
      `A short table connects each change to ${complication}, its risk, and the chosen response.`,
      `The central objection receives a complete answer before the final recommendation.`,
      `For a reader without prior context, “${terms[6]}” makes the missing causal link explicit.`,
      `For an expert reader, “${terms[7]}” preserves the necessary caveat without repeating the evidence.`,
      `The review carefully distinguishes possibility, probability, and confirmed fact.`,
      `It also states which new evidence would justify changing the recommendation about ${goal}.`,
      `A final test changes the channel: the same content must work as a note and as a spoken intervention.`,
      `Across those genres, ${participants} preserve agency while adjusting density.`,
      `The closing proposes a reversible action, a responsible person, and a review date.`,
      `The editorial record shows what changed, why it changed, and which uncertainty remains.`,
      `The analysis confirms the task outcome: ${outcome}.`,
      `Transfer means reusing “${terms[0]}” for another audience without flattening variation.`,
      `A final reformulation shows that precision, tact, and accessibility can coexist at ${setting}.`,
    ];
}

function scenarioSentences(language, context, variant = 0) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const details = EN_ES_AUTHENTIC_DETAILS[context.topicId]?.[language];
  if (!Array.isArray(details) || details.length !== 6) {
    throw new TypeError(`Missing authentic details for ${context.topicId}:${language}`);
  }
  const detailIndexes = variant === 0 ? [0, 2, 4] : [1, 3, 5];
  const selectedDetails = detailIndexes.map((index) => details[index]);
  const terms = context.vocabulary || [];

  if (context.level === 'A0') {
    return language === 'es'
      ? [
        variant === 0
          ? `${participants} están en ${setting}.`
          : `Este es un mensaje corto de ${setting}.`,
        `Necesitan ${goal}.`,
        selectedDetails[0],
        `Una persona dice «${terms[variant ? 1 : 0].surface}».`,
        selectedDetails[1],
        `Escuchan, repiten y comprueban el dato.`,
        selectedDetails[2],
        `Resultado: ${outcome}.`,
      ]
      : [
        variant === 0
          ? `${participants} are at ${setting}.`
          : `This is a short message from ${setting}.`,
        `They need to ${goal}.`,
        selectedDetails[0],
        `One person says “${terms[variant ? 1 : 0].surface}.”`,
        selectedDetails[1],
        `They listen, repeat, and check the detail.`,
        selectedDetails[2],
        `Result: ${outcome}.`,
      ];
  }

  const opening = language === 'es'
    ? [
      variant === 0
        ? `${participants} empiezan una tarea concreta en ${setting}: ${goal}.`
        : `Una nota de seguimiento vuelve a lo ocurrido en ${setting}.`,
      selectedDetails[0],
      variant === 0
        ? `Ese dato permite entender por qué ${complication}.`
        : `La nota de ${participants} separa el problema en ${setting} de la respuesta que finalmente funcionó.`,
      selectedDetails[1],
      variant === 0
        ? `${participants} comprueban lo que saben antes de elegir una respuesta.`
        : `Para poder ${goal}, una pregunta breve confirma quién debe actuar y qué debe comprobar.`,
      selectedDetails[2],
      `El resultado queda claro: ${outcome}.`,
    ]
    : [
      variant === 0
        ? `${participants} begin a concrete task at ${setting}: to ${goal}.`
        : `A follow-up note returns to what happened at ${setting}.`,
      selectedDetails[0],
      variant === 0
        ? `That detail explains why ${complication}.`
        : `The note from ${participants} separates the problem at ${setting} from the response that eventually worked.`,
      selectedDetails[1],
      variant === 0
        ? `${participants} check what they know before choosing a response.`
        : `To ${goal}, a short follow-up question confirms who should act and what must be checked.`,
      selectedDetails[2],
      `The result is clear: ${outcome}.`,
    ];

  const independentFrames = language === 'es'
    ? (variant === 0
      ? [
        (item) => `La expresión «${item.surface}» ayuda a ${participants} a decir qué necesitan.`,
        (item) => `Usan «${item.surface}» después de observar que ${complication}.`,
        (item) => `Una persona repite «${item.surface}» y formula una pregunta de seguimiento.`,
        (item) => `La respuesta conecta «${item.surface}» con la acción necesaria para ${goal}.`,
        (item) => `Un resumen incluye «${item.surface}» para mantener clara la secuencia.`,
        (item) => `Antes de terminar, comprueban a qué se refiere «${item.surface}».`,
        (item) => `Después reutilizan «${item.surface}» en una frase nueva, sin copiar el modelo.`,
        (item) => `El mensaje final relaciona «${item.surface}» con este resultado: ${outcome}.`,
      ]
      : [
        (item) => `En el seguimiento, «${item.surface}» aclara una parte del acuerdo.`,
        (item) => `La persona destinataria parafrasea «${item.surface}» antes de responder.`,
        (item) => `Cuando recuerdan que ${complication}, adaptan «${item.surface}» al nuevo turno.`,
        (item) => `La nota usa «${item.surface}» para distinguir un hecho de una suposición.`,
        (item) => `Una pregunta con «${item.surface}» evita que el mismo problema se repita.`,
        (item) => `La versión oral da énfasis a «${item.surface}» y la escrita conserva el detalle.`,
        (item) => `Al cambiar de audiencia, explican «${item.surface}» con palabras propias.`,
        (item) => `El cierre mantiene «${item.surface}» porque contribuye a que ${outcome}.`,
      ])
    : (variant === 0
      ? [
        (item) => `The expression “${item.surface}” helps ${participants} say what they need.`,
        (item) => `They use “${item.surface}” after noticing that ${complication}.`,
        (item) => `One person repeats “${item.surface}” and asks a follow-up question.`,
        (item) => `The reply connects “${item.surface}” with the action needed to ${goal}.`,
        (item) => `A summary includes “${item.surface}” to keep the sequence clear.`,
        (item) => `Before finishing, they check what “${item.surface}” refers to.`,
        (item) => `They then reuse “${item.surface}” in a new sentence instead of copying the model.`,
        (item) => `The final message links “${item.surface}” to this result: ${outcome}.`,
      ]
      : [
        (item) => `In the follow-up, “${item.surface}” clarifies one part of the agreement.`,
        (item) => `The recipient paraphrases “${item.surface}” before responding.`,
        (item) => `When they recall that ${complication}, they adapt “${item.surface}” for the new turn.`,
        (item) => `The note uses “${item.surface}” to distinguish a fact from an assumption.`,
        (item) => `A question with “${item.surface}” prevents the same problem from recurring.`,
        (item) => `The spoken version stresses “${item.surface}”; the written version preserves the detail.`,
        (item) => `For a new audience, they explain “${item.surface}” in their own words.`,
        (item) => `The closing keeps “${item.surface}” because it supports this result: ${outcome}.`,
      ]);

  const advancedFrames = language === 'es'
    ? (variant === 0
      ? [
        (item) => `En ${setting}, «${item.surface}» identifica una parte de la decisión que ${participants} deben hacer explícita.`,
        (item) => `El intercambio vincula «${item.surface}» con la tarea —${goal}— sin presentarlo como una afirmación aislada.`,
        (item) => `Cuando queda claro que ${complication}, «${item.surface}» ayuda a comprobar el detalle antes de actuar.`,
        (item) => `Una persona parafrasea «${item.surface}» para confirmar que ambas partes interpretan lo mismo.`,
        (item) => `La versión revisada sitúa «${item.surface}» junto a la evidencia que permite sostenerla.`,
        (item) => `Para otra audiencia, «${item.surface}» necesitaría una explicación breve, pero conservaría su función.`,
        (item) => `El grupo contrasta «${item.surface}» con una opción menos precisa y explica por qué importa la diferencia.`,
        (item) => `En la versión oral, el énfasis sobre «${item.surface}» señala la información que cambia la decisión.`,
        (item) => `En la versión escrita, «${item.surface}» conecta el problema observado con el siguiente paso.`,
        (item) => `Una persona oyente resume «${item.surface}» con otras palabras antes de aceptar la propuesta.`,
        (item) => `El registro final conserva «${item.surface}» porque apoya un resultado concreto: ${outcome}.`,
        (item) => `La última revisión pregunta si «${item.surface}» sigue siendo preciso, adecuado y claro.`,
      ]
      : [
        (item) => `La revisión define «${item.surface}» por el efecto que produce, no como una etiqueta aislada.`,
        (item) => `Al reconsiderar el intercambio, ${participants} usan «${item.surface}» como señal para revisar la primera respuesta.`,
        (item) => `Una editora comprueba si «${item.surface}» se ajusta a la relación entre las personas y al propósito.`,
        (item) => `El contraejemplo muestra qué se perdería si «${item.surface}» se sustituyera por una opción más general.`,
        (item) => `Ante el hecho de que ${complication}, «${item.surface}» permite matizar la postura sin ocultarla.`,
        (item) => `La reformulación coloca «${item.surface}» después del dato verificable y antes de la recomendación.`,
        (item) => `Una lectura en voz alta comprueba el ritmo, el énfasis y el posible doble sentido de «${item.surface}».`,
        (item) => `La nota para público general explica «${item.surface}»; la versión experta conserva su precisión.`,
        (item) => `Otra voz del grupo cuestiona «${item.surface}» y pide una justificación basada en el caso.`,
        (item) => `La respuesta integra «${item.surface}» sin borrar la incertidumbre que todavía permanece.`,
        (item) => `El cierre asigna una acción verificable y relaciona «${item.surface}» con este resultado: ${outcome}.`,
        (item) => `La transferencia exige reutilizar «${item.surface}» con otra audiencia, no repetir la frase original.`,
      ])
    : (variant === 0
      ? [
        (item) => `At ${setting}, “${item.surface}” identifies one part of the decision that ${participants} must make explicit.`,
        (item) => `The exchange links “${item.surface}” to the task—to ${goal}—instead of presenting it as an isolated claim.`,
        (item) => `Once it is clear that ${complication}, “${item.surface}” helps the group check the detail before acting.`,
        (item) => `One participant paraphrases “${item.surface}” to confirm that both sides share the same interpretation.`,
        (item) => `The revised version places “${item.surface}” beside the evidence that can support it.`,
        (item) => `For another audience, “${item.surface}” would need a brief explanation but would keep the same function.`,
        (item) => `The group contrasts “${item.surface}” with a less precise option and explains why the distinction matters.`,
        (item) => `In the spoken version, stress on “${item.surface}” signals the information that changes the decision.`,
        (item) => `In writing, “${item.surface}” connects the observed problem with the proposed next step.`,
        (item) => `A listener summarizes “${item.surface}” in new words before accepting the proposal.`,
        (item) => `The final record keeps “${item.surface}” because it supports a concrete result: ${outcome}.`,
        (item) => `The last review asks whether “${item.surface}” remains precise, appropriate, and clear.`,
      ]
      : [
        (item) => `The review defines “${item.surface}” through its effect rather than treating it as an isolated label.`,
        (item) => `When reconsidering the exchange, ${participants} use “${item.surface}” as a cue to revise the first response.`,
        (item) => `An editor checks whether “${item.surface}” fits both the relationship and the communicative purpose.`,
        (item) => `A counterexample shows what would be lost if “${item.surface}” were replaced by a broader option.`,
        (item) => `Given the fact that ${complication}, “${item.surface}” qualifies the stance without concealing it.`,
        (item) => `The reformulation places “${item.surface}” after the verified detail and before the recommendation.`,
        (item) => `Reading aloud tests the rhythm, emphasis, and possible double meaning of “${item.surface}.”`,
        (item) => `The public-facing note explains “${item.surface}”; the expert version preserves its precision.`,
        (item) => `Another voice challenges “${item.surface}” and requests a justification grounded in the case.`,
        (item) => `The reply integrates “${item.surface}” without erasing the uncertainty that still remains.`,
        (item) => `The closing assigns a verifiable action and links “${item.surface}” to this result: ${outcome}.`,
        (item) => `Transfer requires reusing “${item.surface}” for another audience, not repeating the original sentence.`,
      ]);

  const advanced = ['B2', 'C1', 'C2'].includes(context.level);
  const frames = advanced ? advancedFrames : independentFrames;
  const rotation = variant === 0 ? 0 : Math.max(1, Math.floor(terms.length / 3));
  const orderedTerms = [
    ...terms.slice(rotation),
    ...terms.slice(0, rotation),
  ];
  const expansion = orderedTerms.map((item, index) => frames[index % frames.length](item));
  if (['C1', 'C2'].includes(context.level)) {
    expansion.push(...orderedTerms.map(
      (item, index) => frames[(index + Math.floor(frames.length / 2)) % frames.length](item),
    ));
  }
  return [...opening, ...expansion];
}

function composeReading(language, context, targetWords, variant = 0, maxWords = targetWords) {
  const sentences = [];
  for (const sentence of scenarioSentences(language, context, variant)) {
    if (countWords(sentences.join(' ')) >= targetWords) break;
    const candidate = [...sentences, sentence].join(' ');
    if (countWords(candidate) <= maxWords) sentences.push(sentence);
  }
  return sentences
    .map((sentence, sentenceIndex) => (
      sentenceIndex > 0 && sentenceIndex % 4 === 0 ? `\n\n${sentence}` : sentence
    ))
    .join(' ');
}

function readingLexicalSentence(language, item, context, focus, index, variant) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const surface = String(item?.surface || '').trim();
  if (item?.partOfSpeech === 'verb') {
    if (language === 'es') {
      const frames = variant === 0
        ? [
          `${participants} deciden ${surface} después de comprobar el dato principal.`,
          `La persona responsable propone ${surface} antes de cerrar la tarea.`,
          `Para abordar que ${complication}, el grupo necesita ${surface} y documentar el resultado.`,
        ]
        : [
          `El seguimiento confirma quién debe ${surface} y cuándo se revisará la acción.`,
          `Una nueva restricción obliga a ${participants} a ${surface} sin perder el propósito.`,
          `La alternativa más viable consiste en ${surface} y después verificar que ${outcome}.`,
        ];
      return frames[index % frames.length];
    }
    const infinitive = englishInfinitive(surface);
    const frames = variant === 0
      ? [
        `${participants} decide ${infinitive} after checking the central detail.`,
        `The responsible person proposes ${infinitive} before closing the task.`,
        `To address the fact that ${complication}, the group needs ${infinitive} and document the result.`,
      ]
      : [
        `The follow-up confirms who must ${englishBareVerb(surface)} and when the action will be reviewed.`,
        `A new constraint requires ${participants} ${infinitive} without losing the purpose.`,
        `The most workable alternative is ${infinitive} and then verify that ${outcome}.`,
      ];
    return frames[index % frames.length];
  }
  if (item?.partOfSpeech === 'formulaic_question') {
    const response = adjacencyResponse(language, surface);
    return language === 'es'
      ? `En ${setting}, una persona pregunta «${surface}» y la respuesta concreta es «${response}».`
      : `At ${setting}, one participant asks, “${surface}” and receives the concrete reply, “${response}”`;
  }
  if (item?.partOfSpeech === 'lexical_chunk') {
    const response = directPhraseResponse(language, surface);
    return language === 'es'
      ? `Durante el intercambio se oye «${surface}»; la respuesta «${response}» mantiene abierta la interacción.`
      : `During the exchange, one speaker says, “${surface}”; the reply, “${response},” keeps the interaction moving.`;
  }
  if (item?.partOfSpeech === 'adjective') {
    return language === 'es'
      ? `Una respuesta ${surface} permite tratar ${focus} sin ocultar la dificultad.`
      : `A ${surface} response addresses ${focus} without concealing the difficulty.`;
  }
  if (item?.partOfSpeech === 'adverb') {
    return language === 'es'
      ? `La información se presenta ${surface} antes de que ${participants} elijan el siguiente paso.`
      : `The information is presented ${surface} before ${participants} choose the next step.`;
  }
  if (item?.partOfSpeech === 'connector') {
    return language === 'es'
      ? `${participants} reconsideran la situación; ${surface}, conservan el objetivo de ${goal}.`
      : `${participants} reconsider the situation; ${surface}, they retain the goal of how to ${goal}.`;
  }
  const determined = language === 'es'
    ? spanishDeterminedPhrase(surface)
    : englishDeterminedPhrase(surface);
  const frames = language === 'es'
    ? (variant === 0
      ? [
        `${participants} comprueban ${determined} antes de responder en ${setting}.`,
        `El acta relaciona ${determined} con una acción y una persona responsable.`,
        `La decisión sobre ${determined} cambia al reconocer que ${complication}.`,
        `Una aclaración sobre ${determined} permite sostener el resultado acordado.`,
      ]
      : [
        `El seguimiento contrasta ${determined} con la información recibida después.`,
        `${capitalizeLexicalForm(determined)} ayuda a explicar ${focus} a una audiencia nueva.`,
        `Sin confirmar ${determined}, la recomendación quedaría incompleta.`,
        `La versión final conserva ${determined} y establece cómo se comprobará.`,
      ])
    : (variant === 0
      ? [
        `${participants} check ${determined} before responding at ${setting}.`,
        `The record connects ${determined} with one action and one responsible person.`,
        `The decision about ${determined} changes once the group acknowledges that ${complication}.`,
        `Clarifying ${determined} makes the agreed outcome supportable.`,
      ]
      : [
        `The follow-up contrasts ${determined} with information received later.`,
        `${capitalizeLexicalForm(determined)} helps explain ${focus} to a new audience.`,
        `Without confirming ${determined}, the recommendation would remain incomplete.`,
        `The final version retains ${determined} and states how it will be checked.`,
      ]);
  return frames[index % frames.length];
}

function composeScenarioReadingV32(
  language,
  context,
  targetWords,
  variant = 0,
  maxWords = targetWords,
) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const details = EN_ES_AUTHENTIC_DETAILS[context.topicId]?.[language];
  if (!Array.isArray(details) || details.length !== 6) {
    throw new TypeError(`Missing authentic reading details for ${context.topicId}:${language}`);
  }
  const selectedDetails = (variant === 0 ? [0, 2, 4] : [1, 3, 5])
    .map((detailIndex) => details[detailIndex]);
  const category = scenarioGenreCategory(setting, context.topicId);
  const focus = listeningGenreFocus(language, category);
  const beginner = ['A0', 'A1'].includes(context.level);
  const independent = ['A2', 'B1'].includes(context.level);
  let opening;
  if (language === 'es' && beginner) {
    opening = variant === 0
      ? [
        `${participants} están en ${setting} para ${goal}.`,
        selectedDetails[0],
        selectedDetails[1],
        `La dificultad es concreta: ${complication}.`,
        selectedDetails[2],
        `Al final, ${outcome}.`,
      ]
      : [
        `Nota breve desde ${setting}: ${participants} necesitan ${goal}.`,
        selectedDetails[0],
        selectedDetails[1],
        `Una aclaración resuelve que ${complication}.`,
        selectedDetails[2],
        `La nota cierra así: ${outcome}.`,
      ];
  } else if (language === 'en' && beginner) {
    opening = variant === 0
      ? [
        `${participants} are at ${setting} to ${goal}.`,
        selectedDetails[0],
        selectedDetails[1],
        `The difficulty is concrete: ${complication}.`,
        selectedDetails[2],
        `In the end, ${outcome}.`,
      ]
      : [
        `Short note from ${setting}: ${participants} need to ${goal}.`,
        selectedDetails[0],
        selectedDetails[1],
        `One clarification addresses the fact that ${complication}.`,
        selectedDetails[2],
        `The note closes with this result: ${outcome}.`,
      ];
  } else if (language === 'es' && independent) {
    opening = variant === 0
      ? [
        `Este relato sigue a ${participants} mientras intentan ${goal} en ${setting}.`,
        selectedDetails[0],
        `Ese hecho afecta directamente a ${focus}.`,
        selectedDetails[1],
        `Cuando ${complication}, deben elegir una respuesta práctica.`,
        selectedDetails[2],
        `La secuencia termina cuando ${outcome}.`,
      ]
      : [
        `El registro de seguimiento reconstruye lo ocurrido en ${setting} sin omitir la dificultad.`,
        selectedDetails[0],
        `La nueva información obliga a reconsiderar ${focus}.`,
        selectedDetails[1],
        `El grupo asigna una medida concreta porque ${complication}.`,
        selectedDetails[2],
        `El cierre documenta que ${outcome}.`,
      ];
  } else if (language === 'en' && independent) {
    opening = variant === 0
      ? [
        `This account follows ${participants} as they try to ${goal} at ${setting}.`,
        selectedDetails[0],
        `That fact directly affects ${focus}.`,
        selectedDetails[1],
        `When ${complication}, they must choose a practical response.`,
        selectedDetails[2],
        `The sequence ends when ${outcome}.`,
      ]
      : [
        `The follow-up record reconstructs what happened at ${setting} without omitting the difficulty.`,
        selectedDetails[0],
        `The new information requires a fresh assessment of ${focus}.`,
        selectedDetails[1],
        `The group assigns one concrete action because ${complication}.`,
        selectedDetails[2],
        `The conclusion records that ${outcome}.`,
      ];
  } else if (language === 'es') {
    opening = variant === 0
      ? [
        `El análisis del caso examina cómo ${participants} pueden ${goal} en ${setting}.`,
        selectedDetails[0],
        `Ese dato delimita lo que puede afirmarse sobre ${focus}.`,
        selectedDetails[1],
        `La dificultad —${complication}— exige distinguir hechos, inferencias y consecuencias.`,
        selectedDetails[2],
        `La recomendación resultante conduce a este desenlace: ${outcome}.`,
      ]
      : [
        `El memorando revisa la decisión tomada en ${setting} y sus efectos para otra audiencia.`,
        selectedDetails[0],
        `La revisión contrasta ese dato con ${focus}.`,
        selectedDetails[1],
        `Reconocer que ${complication} modifica el alcance, pero no elimina la necesidad de actuar.`,
        selectedDetails[2],
        `La conclusión justificada es la siguiente: ${outcome}.`,
      ];
  } else {
    opening = variant === 0
      ? [
        `The case analysis examines how ${participants} can ${goal} at ${setting}.`,
        selectedDetails[0],
        `That detail limits what can responsibly be claimed about ${focus}.`,
        selectedDetails[1],
        `The difficulty—that ${complication}—requires a distinction among facts, inferences, and consequences.`,
        selectedDetails[2],
        `The resulting recommendation leads to this outcome: ${outcome}.`,
      ]
      : [
        `The memorandum reviews the decision made at ${setting} and its effect on another audience.`,
        selectedDetails[0],
        `The review tests that detail against ${focus}.`,
        selectedDetails[1],
        `Acknowledging that ${complication} changes the scope without removing the need to act.`,
        selectedDetails[2],
        `The justified conclusion is as follows: ${outcome}.`,
      ];
  }

  const rotation = variant === 0 ? 0 : Math.max(1, Math.floor(context.vocabulary.length / 3));
  const orderedTerms = [
    ...context.vocabulary.slice(rotation),
    ...context.vocabulary.slice(0, rotation),
  ];
  const lexicalEvidence = orderedTerms.map((item, itemIndex) => (
    readingLexicalSentence(language, item, context, focus, itemIndex, variant)
  ));
  const extensions = language === 'es'
    ? [
      `Una objeción razonable señala qué parte de ${focus} todavía necesita apoyo.`,
      `${participants} separan la consecuencia inmediata de los efectos que solo son posibles.`,
      `La respuesta identifica quién actuará, qué hará y cuándo se revisará el resultado.`,
      `El caso conserva la incertidumbre relevante en lugar de convertirla en una afirmación absoluta.`,
      `Otra audiencia recibiría menos antecedentes, pero la misma justificación central.`,
      `La mediación resume el desacuerdo sin borrar las prioridades legítimas de cada parte.`,
      `Una comprobación posterior permitiría modificar la decisión si aparecen datos nuevos.`,
      `El registro final vincula la acción elegida con el propósito de ${goal}.`,
    ]
    : [
      `A reasonable objection identifies which part of ${focus} still needs support.`,
      `${participants} separate the immediate consequence from effects that remain only possible.`,
      `The response identifies who will act, what they will do, and when the result will be reviewed.`,
      `The case preserves relevant uncertainty instead of turning it into an absolute claim.`,
      `Another audience would receive less background but the same central justification.`,
      `The mediation summary captures the disagreement without erasing either side's legitimate priorities.`,
      `A later check would allow the decision to change if new information appeared.`,
      `The final record connects the chosen action with the task purpose: to ${goal}.`,
    ];
  const sequence = [
    ...opening,
    ...lexicalEvidence,
    ...(variant === 0 ? extensions : [...extensions].reverse()),
  ];
  const selected = [];
  for (const sentence of sequence) {
    if (countWords(selected.join(' ')) >= targetWords) break;
    const candidate = [...selected, sentence].join(' ');
    if (countWords(candidate) <= maxWords) selected.push(sentence);
  }
  return selected
    .map((sentence, sentenceIndex) => (
      sentenceIndex > 0 && sentenceIndex % 4 === 0 ? `\n\n${sentence}` : sentence
    ))
    .join(' ');
}

function composeListening(language, context, targetWords, variant = 0) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const terms = context.vocabulary.map((item) => item.surface);
  const opening = language === 'es'
    ? (variant === 0
      ? [
        `Narrador: La conversación ocurre en ${setting}.`,
        `Persona A: Nuestro objetivo es ${goal}.`,
        `Persona A: Antes de seguir, hay un problema: ${complication}.`,
        `Persona B: Usaré «${terms[0]}» y «${terms[1]}» para comprobar el detalle.`,
        `Narrador: Tras la comprobación, ${outcome}.`,
        `Persona A: ¿Puedes explicar qué debe ocurrir después para ${goal}?`,
        `Persona B: Sí. En ${setting}, primero confirmamos la información; después actuamos.`,
        `Persona A: Reformularé la idea con «${terms[2]}».`,
        `Persona B: Ahora está claro y ${participants} pueden completar la tarea.`,
        `Narrador: La conversación termina con una confirmación clara del siguiente paso para ${goal}.`,
      ]
      : [
        `Presentador: Este es un mensaje de seguimiento desde ${setting}.`,
        `Persona B: Antes, ${participants} intentaron ${goal}.`,
        `Persona A: Me di cuenta de que ${complication}.`,
        `Presentador: La revisión explica cómo ${outcome}.`,
        `Persona B: ¿Qué detalle sobre ${goal} confirmaste antes de responder en ${setting}?`,
        `Persona A: Reformulé la petición con «${terms[4]}» y esperé la respuesta.`,
        `Persona B: ¿Cómo comprobaste que ${participants} habían entendido el propósito?`,
        `Persona A: Comparé la información con «${terms[5]}» y pedí una acción concreta.`,
        `Persona B: Resume cómo ${outcome} sin repetir exactamente las mismas palabras.`,
        `Persona A: Con «${terms[6]}» puedo conservar el propósito y cambiar el formato.`,
        `Presentador: La revisión termina con una acción concreta y verificable para ${goal}.`,
      ])
    : (variant === 0
      ? [
        `Narrator: The conversation takes place at ${setting}.`,
        `Speaker A: Our goal is to ${goal}.`,
        `Speaker A: Before we continue, there is a problem: ${complication}.`,
        `Speaker B: I will use “${terms[0]}” and “${terms[1]}” to check the detail.`,
        `Narrator: After that check, ${outcome}.`,
        `Speaker A: Can you explain what needs to happen next so we can ${goal}?`,
        `Speaker B: Yes. At ${setting}, we first confirm the information; then we act.`,
        `Speaker A: I will restate the idea with “${terms[2]}”.`,
        `Speaker B: It is clear now, so ${participants} can complete the task.`,
        `Narrator: The conversation ends with a clear confirmation of the next step for the goal: ${goal}.`,
      ]
      : [
        `Host: This is a follow-up message from ${setting}.`,
        `Speaker B: Earlier, ${participants} tried to ${goal}.`,
        `Speaker A: I noticed that ${complication}.`,
        `Host: The review explains how ${outcome}.`,
        `Speaker B: Which detail about how to ${goal} did you confirm before responding at ${setting}?`,
        `Speaker A: I reframed the request with “${terms[4]}” and waited for the answer.`,
        `Speaker B: How did you check that ${participants} had understood the purpose?`,
        `Speaker A: I compared the information with “${terms[5]}” and requested a concrete action.`,
        `Speaker B: Summarize how ${outcome} without repeating the same wording.`,
        `Speaker A: With “${terms[6]}”, I can preserve the purpose while changing the format.`,
        `Host: The review ends with a concrete, verifiable action for the goal: ${goal}.`,
      ]);
  const followUp = context.vocabulary.map((item, index) => {
    if (language === 'es') {
      if (variant === 0) {
        const turns = [
          `Persona A: Voy a usar «${item.surface}» para dejar claro qué necesitamos comprobar antes de ${goal}.`,
          `Persona B: En ${setting}, ¿«${item.surface}» cambia la decisión o solo explica mejor el detalle?`,
          `Persona A: «${item.surface}» cambia la respuesta porque ${complication}; por eso confirmo la información antes de actuar.`,
          `Persona B: De acuerdo; usa «${item.surface}» para resumir el siguiente paso y comprobar que ambas partes lo entienden.`,
        ];
        return turns[index % turns.length];
      }
      const turns = [
        `Persona B: Durante el seguimiento de ${setting} aparece «${item.surface}»; ¿qué parte del acuerdo aclara?`,
        `Persona A: «${item.surface}» aclara cómo ${participants} pueden ${goal} sin repetir el mensaje original.`,
        `Persona B: Conserva «${item.surface}», pero adapta su registro a la persona que recibirá la respuesta sobre cómo ${goal}.`,
        `Persona A: Cerraré con «${item.surface}» y comprobaré este resultado: ${outcome}.`,
      ];
      return turns[index % turns.length];
    }
    if (variant === 0) {
      const turns = [
        `Speaker A: I will use “${item.surface}” to make clear what we must check before we ${goal}.`,
        `Speaker B: At ${setting}, does “${item.surface}” change the decision or only explain the detail more clearly?`,
        `Speaker A: “${item.surface}” changes the response because ${complication}, so I will confirm the information before acting.`,
        `Speaker B: Good; use “${item.surface}” to state the next step and check that both sides understand it.`,
      ];
      return turns[index % turns.length];
    }
    const turns = [
      `Speaker B: During the follow-up from ${setting}, “${item.surface}” appears; which part of the agreement does it clarify?`,
      `Speaker A: “${item.surface}” clarifies how ${participants} can ${goal} without repeating the original message.`,
      `Speaker B: Keep “${item.surface}”, but adapt its register for the person receiving the response while the team works to ${goal}.`,
      `Speaker A: I will close with “${item.surface}” and check this result: ${outcome}.`,
    ];
    return turns[index % turns.length];
  });
  const selected = [];
  const listeningSequence = ['B1', 'B2', 'C1', 'C2'].includes(context.level)
    ? opening.flatMap((sentence, index) => [
      sentence,
      followUp[index % followUp.length],
    ])
    : [...opening, ...followUp];
  for (const sentence of listeningSequence) {
    if (countWords(selected.join(' ')) >= targetWords) break;
    selected.push(sentence);
  }
  return selected.join(' ');
}

function listeningLexicalClause(language, item, context) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const surface = String(item?.surface || '').trim();
  const normalizedSurface = normalizedLexicalForm(surface);
  if (item?.partOfSpeech === 'formulaic_question') {
    return {
      directQuestion: true,
      text: surface,
      response: adjacencyResponse(language, surface),
    };
  }
  if (item?.partOfSpeech === 'verb') {
    return {
      text: language === 'es'
        ? `${participants} proponen ${surface} después de aclarar la dificultad`
        : `${participants} propose ${englishInfinitive(surface)} after clarifying the difficulty`,
    };
  }
  if (item?.partOfSpeech === 'adjective') {
    return {
      text: language === 'es'
        ? `la respuesta para ${setting} debe resultar ${surface}`
        : `the response for ${setting} needs to sound ${surface}`,
    };
  }
  if (item?.partOfSpeech === 'adverb') {
    return {
      text: language === 'es'
        ? `${participants} presentan la información ${surface} antes de decidir`
        : `${participants} present the information ${surface} before deciding`,
    };
  }
  if (item?.partOfSpeech === 'connector') {
    if (language === 'es') {
      if (normalizedSurface === 'porque') {
        return { text: `cambiamos la respuesta porque ${complication}` };
      }
      if (normalizedSurface === 'mientras') {
        return { text: `mientras intentamos ${goal}, mantenemos clara la secuencia` };
      }
      return { text: `${surface}, alcanzamos este resultado: ${outcome}` };
    }
    if (normalizedSurface === 'because') {
      return { text: `we adjust the response because ${complication}` };
    }
    if (normalizedSurface === 'while') {
      return { text: `while we work to ${goal}, we keep the sequence clear` };
    }
    return { text: `${surface}, we move toward this result: ${outcome}` };
  }
  if (item?.partOfSpeech === 'lexical_chunk') {
    return {
      directPhrase: true,
      text: `${capitalizeLexicalForm(surface)} — ${directPhraseResponse(language, surface)}`,
    };
  }
  const determinedSurface = language === 'es'
    ? spanishDeterminedPhrase(surface)
    : englishDeterminedPhrase(surface);
  return {
    text: language === 'es'
      ? `${participants} incorporan ${determinedSurface} en la respuesta final`
      : `${participants} include ${determinedSurface} in the final response`,
  };
}

function composeAuthenticListening(language, context, targetWords, variant = 0) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const details = EN_ES_AUTHENTIC_DETAILS[context.topicId]?.[language];
  if (!Array.isArray(details) || details.length !== 6) {
    throw new TypeError(`Missing authentic listening details for ${context.topicId}:${language}`);
  }
  const indexes = variant === 0 ? [0, 2, 4] : [1, 3, 5];
  const selectedDetails = indexes.map((index) => details[index]);
  const terms = context.vocabulary || [];
  const beginner = ['A0', 'A1'].includes(context.level);
  const independent = ['A2', 'B1'].includes(context.level);

  let roles;
  let opening;
  if (language === 'es' && beginner) {
    roles = ['Persona A', 'Persona B'];
    opening = variant === 0
      ? [
        `Persona A: Hola. Necesito ${goal} aquí, en ${setting}.`,
        `Persona B: ${selectedDetails[0]}`,
        `Persona A: ${selectedDetails[1]}`,
        `Persona B: Como ${complication}, revisemos un dato cada vez.`,
        `Persona A: ${selectedDetails[2]}`,
        `Persona B: Perfecto; ${outcome}.`,
      ]
      : [
        `Persona A: Hola. Llamo desde ${setting} porque necesito ${goal}.`,
        `Persona B: He recibido tu mensaje sobre cómo ${goal} y puedo ayudarte desde ${setting}.`,
        `Persona A: ${selectedDetails[0]}`,
        `Persona B: ${selectedDetails[1]}`,
        `Persona A: ${selectedDetails[2]}`,
        `Persona B: Gracias; con esa aclaración, ${outcome}.`,
      ];
  } else if (language === 'en' && beginner) {
    roles = ['Speaker A', 'Speaker B'];
    opening = variant === 0
      ? [
        `Speaker A: Hello. I need to ${goal} here at ${setting}.`,
        `Speaker B: ${selectedDetails[0]}`,
        `Speaker A: ${selectedDetails[1]}`,
        `Speaker B: Since ${complication}, let us check one detail at a time.`,
        `Speaker A: ${selectedDetails[2]}`,
        `Speaker B: Good; ${outcome}.`,
      ]
      : [
        `Speaker A: Hello. I am calling from ${setting} because I need to ${goal}.`,
        `Speaker B: I received your message about how to ${goal}, and I can help from ${setting}.`,
        `Speaker A: ${selectedDetails[0]}`,
        `Speaker B: ${selectedDetails[1]}`,
        `Speaker A: ${selectedDetails[2]}`,
        `Speaker B: Thank you; with that clarification, ${outcome}.`,
      ];
  } else if (language === 'es' && independent) {
    roles = variant === 0
      ? ['Entrevistadora', 'Invitado']
      : ['Remitente', 'Colega'];
    opening = variant === 0
      ? [
        `Entrevistadora: Hablamos con ${participants} en ${setting} sobre lo ocurrido al intentar ${goal}.`,
        `Invitado: ${selectedDetails[0]}`,
        `Entrevistadora: ¿Por qué fue importante resolver que ${complication}?`,
        `Invitado: ${selectedDetails[1]}`,
        `Entrevistadora: ¿Qué hicieron después?`,
        `Invitado: ${selectedDetails[2]}`,
        `Entrevistadora: ¿Cuál fue el resultado?`,
        `Invitado: Al final, ${outcome}.`,
      ]
      : [
        `Remitente: Te dejo una actualización desde ${setting} sobre cómo intentamos ${goal}.`,
        `Remitente: ${selectedDetails[0]}`,
        `Colega: He escuchado el mensaje; antes de decidir, necesito entender por qué ${complication}.`,
        `Remitente: ${selectedDetails[1]}`,
        `Colega: ¿Qué medida concreta tomaron en ${setting} después de esa información?`,
        `Remitente: ${selectedDetails[2]}`,
        `Colega: Queda claro; registraré que ${outcome}.`,
      ];
  } else if (language === 'en' && independent) {
    roles = variant === 0
      ? ['Interviewer', 'Guest']
      : ['Caller', 'Colleague'];
    opening = variant === 0
      ? [
        `Interviewer: We are speaking with ${participants} at ${setting} about what happened while they tried to ${goal}.`,
        `Guest: ${selectedDetails[0]}`,
        `Interviewer: Why was it important to address the fact that ${complication}?`,
        `Guest: ${selectedDetails[1]}`,
        `Interviewer: What did you do next?`,
        `Guest: ${selectedDetails[2]}`,
        `Interviewer: What was the result?`,
        `Guest: In the end, ${outcome}.`,
      ]
      : [
        `Caller: Here is my update from ${setting} about how we tried to ${goal}.`,
        `Caller: ${selectedDetails[0]}`,
        `Colleague: I heard the message; before deciding, I need to understand why ${complication}.`,
        `Caller: ${selectedDetails[1]}`,
        `Colleague: Which concrete action did they take at ${setting} after that information?`,
        `Caller: ${selectedDetails[2]}`,
        `Colleague: That is clear; I will record that ${outcome}.`,
      ];
  } else if (language === 'es') {
    roles = variant === 0
      ? ['Moderadora', 'Analista']
      : ['Editora', 'Revisor'];
    opening = variant === 0
      ? [
        `Moderadora: Empecemos con la decisión que ${participants} deben tomar en ${setting}: ${goal}.`,
        `Analista: ${selectedDetails[0]}`,
        `Moderadora: Explica cómo afecta ese hecho a la dificultad central: ${complication}.`,
        `Analista: ${selectedDetails[1]}`,
        `Moderadora: ¿Qué interpretación de ${goal} resiste mejor una objeción razonable?`,
        `Analista: ${selectedDetails[2]}`,
        `Moderadora: Formula entonces una decisión proporcionada para ${participants} y adecuada para la audiencia de ${setting}.`,
        `Analista: Mi recomendación es esta: ${capitalizeLexicalForm(outcome)}.`,
      ]
      : [
        `Editora: Revisemos la respuesta de ${participants} después de lo ocurrido en ${setting}.`,
        `Revisor: ${selectedDetails[0]}`,
        `Editora: Esa lectura debe reconocer que ${complication} sin exagerar la conclusión.`,
        `Revisor: ${selectedDetails[1]}`,
        `Editora: Contrasta la alternativa para ${goal} y conserva la distinción que cambiaría la decisión en ${setting}.`,
        `Revisor: ${selectedDetails[2]}`,
        `Editora: Ajusta el registro para que la recomendación de ${participants} siga siendo clara y defendible.`,
        `Revisor: Con ese ajuste, ${outcome}.`,
      ];
  } else {
    roles = variant === 0
      ? ['Chair', 'Analyst']
      : ['Editor', 'Reviewer'];
    opening = variant === 0
      ? [
        `Chair: Let us begin with the decision ${participants} face at ${setting}: to ${goal}.`,
        `Analyst: ${selectedDetails[0]}`,
        `Chair: Explain how that fact affects the central difficulty: ${complication}.`,
        `Analyst: ${selectedDetails[1]}`,
        `Chair: Which interpretation of how to ${goal} best withstands a reasonable objection?`,
        `Analyst: ${selectedDetails[2]}`,
        `Chair: State a proportionate decision for ${participants} that fits the audience at ${setting}.`,
        `Analyst: My recommendation allows this outcome: ${outcome}.`,
      ]
      : [
        `Editor: Let us review the response from ${participants} after what happened at ${setting}.`,
        `Reviewer: ${selectedDetails[0]}`,
        `Editor: That reading must acknowledge that ${complication} without overstating the conclusion.`,
        `Reviewer: ${selectedDetails[1]}`,
        `Editor: Contrast the alternative for how to ${goal} and preserve the distinction that would change the decision at ${setting}.`,
        `Reviewer: ${selectedDetails[2]}`,
        `Editor: Adjust the register so the recommendation from ${participants} remains clear and defensible.`,
        `Reviewer: With that adjustment, ${outcome}.`,
      ];
  }

  const rotation = variant === 0 ? 0 : Math.max(1, Math.floor(terms.length / 3));
  const orderedTerms = [
    ...terms.slice(rotation),
    ...terms.slice(0, rotation),
  ];
  const lexicalTurns = orderedTerms.map((item, index) => {
    const speaker = roles[index % roles.length];
    const other = roles[(index + 1) % roles.length];
    const clause = listeningLexicalClause(language, item, context);
    if (clause.directQuestion) {
      return `${speaker}: ${clause.text} ${other}: ${clause.response}`;
    }
    const text = capitalizeLexicalForm(clause.text);
    if (language === 'es') {
      const endings = [
        `; así, ${participants} pueden ${goal} en ${setting}.`,
        `; ese punto responde a la dificultad de que ${complication}.`,
        `; con esa decisión, ${participants} avanzan hasta que ${outcome}.`,
        `; la siguiente medida en ${setting} se apoya en ese dato.`,
      ];
      return `${speaker}: ${text}${endings[(index + variant) % endings.length]}`;
    }
    const endings = [
      `; that gives ${participants} a concrete way to ${goal} at ${setting}.`,
      `; that point responds to the difficulty that ${complication}.`,
      `; with that decision, ${participants} move toward this outcome: ${outcome}.`,
      `; the next action at ${setting} follows from that detail.`,
    ];
    return `${speaker}: ${text}${endings[(index + variant) % endings.length]}`;
  });

  const selected = [...opening];
  for (const turn of lexicalTurns) {
    if (countWords(selected.join(' ')) >= targetWords) break;
    selected.push(turn);
  }
  return selected.join(' ');
}

function listeningGenreRoles(language, category, variant) {
  const roleSets = language === 'es'
    ? {
      service: [['Cliente', 'Personal de servicio'], ['Remitente', 'Agente']],
      social: [['Anfitriona', 'Invitado'], ['Amiga', 'Oyente']],
      professional: [['Facilitadora', 'Colega'], ['Responsable', 'Revisor']],
      public: [['Moderadora', 'Panelista'], ['Presidenta', 'Representante']],
      media: [['Presentadora', 'Colaborador'], ['Editora', 'Reportero']],
      learning: [['Tutora', 'Estudiante'], ['Mentora', 'Participante']],
    }
    : {
      service: [['Customer', 'Service adviser'], ['Caller', 'Desk agent']],
      social: [['Host', 'Guest'], ['Friend', 'Listener']],
      professional: [['Facilitator', 'Colleague'], ['Project lead', 'Reviewer']],
      public: [['Moderator', 'Panelist'], ['Chair', 'Respondent']],
      media: [['Host', 'Contributor'], ['Editor', 'Reporter']],
      learning: [['Tutor', 'Learner'], ['Coach', 'Participant']],
    };
  const variants = roleSets[category] || roleSets.social;
  return variants[variant] || variants[0];
}

function listeningGenreFocus(language, category) {
  return language === 'es'
    ? {
      service: 'la petición y el resultado del servicio',
      social: 'la relación y la siguiente respuesta',
      professional: 'la responsabilidad y el resultado acordado',
      public: 'las prioridades contrapuestas y su impacto',
      media: 'la fuente, el encuadre y la afirmación principal',
      learning: 'la estrategia, la corrección y la transferencia',
    }[category]
    : {
      service: 'the request and the service outcome',
      social: 'the relationship and the next reply',
      professional: 'the responsibility and the agreed deliverable',
      public: 'the competing priorities and their impact',
      media: 'the source, framing, and central claim',
      learning: 'the strategy, correction, and transfer',
    }[category];
}

function composeScenarioListeningV32(language, context, targetWords, variant = 0) {
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const details = EN_ES_AUTHENTIC_DETAILS[context.topicId]?.[language];
  if (!Array.isArray(details) || details.length !== 6) {
    throw new TypeError(`Missing authentic listening details for ${context.topicId}:${language}`);
  }
  const selectedDetails = (variant === 0 ? [0, 2, 4] : [1, 3, 5])
    .map((detailIndex) => details[detailIndex]);
  const category = scenarioGenreCategory(setting, context.topicId);
  const focus = listeningGenreFocus(language, category);
  const beginner = ['A0', 'A1'].includes(context.level);
  const independent = ['A2', 'B1'].includes(context.level);
  const roles = beginner
    ? (language === 'es' ? ['Persona A', 'Persona B'] : ['Speaker A', 'Speaker B'])
    : listeningGenreRoles(language, category, variant);

  let opening;
  if (language === 'es' && beginner) {
    opening = variant === 0
      ? [
        `Persona A: ${selectedDetails[0]}`,
        `Persona B: ¿Qué dato de ${focus} necesitamos confirmar para ${goal}?`,
        `Persona A: ${selectedDetails[1]}`,
        `Persona B: Eso importa porque ${complication}.`,
        `Persona A: ${selectedDetails[2]}`,
        `Persona B: Entonces, ${outcome}.`,
      ]
      : [
        `Persona A: ${selectedDetails[0]}`,
        `Persona B: Entiendo lo relacionado con ${focus}; ¿qué cambió después?`,
        `Persona A: ${selectedDetails[1]}`,
        `Persona B: ¿Cómo resolvieron que ${complication}?`,
        `Persona A: ${selectedDetails[2]}`,
        `Persona B: Gracias; ahora queda claro que ${outcome}.`,
      ];
  } else if (language === 'en' && beginner) {
    opening = variant === 0
      ? [
        `Speaker A: ${selectedDetails[0]}`,
        `Speaker B: Which detail about ${focus} do we need to confirm before we ${goal}?`,
        `Speaker A: ${selectedDetails[1]}`,
        `Speaker B: That matters because ${complication}.`,
        `Speaker A: ${selectedDetails[2]}`,
        `Speaker B: Then ${outcome}.`,
      ]
      : [
        `Speaker A: ${selectedDetails[0]}`,
        `Speaker B: I understand ${focus}; what changed next?`,
        `Speaker A: ${selectedDetails[1]}`,
        `Speaker B: How did they address the fact that ${complication}?`,
        `Speaker A: ${selectedDetails[2]}`,
        `Speaker B: Thank you; it is now clear that ${outcome}.`,
      ];
  } else if (language === 'es' && independent) {
    opening = variant === 0
      ? [
        `${roles[0]}: ${selectedDetails[0]}`,
        `${roles[1]}: ¿Cómo afectó ese hecho a ${focus} en ${setting}?`,
        `${roles[0]}: ${selectedDetails[1]}`,
        `${roles[1]}: ¿Qué hicieron cuando ${complication}?`,
        `${roles[0]}: ${selectedDetails[2]}`,
        `${roles[1]}: La secuencia explica por qué ${outcome}.`,
      ]
      : [
        `${roles[0]}: ${selectedDetails[0]}`,
        `${roles[1]}: Antes de responder, necesito relacionar ese dato con ${focus}.`,
        `${roles[0]}: ${selectedDetails[1]}`,
        `${roles[1]}: ¿Qué medida concreta siguió a la dificultad de que ${complication}?`,
        `${roles[0]}: ${selectedDetails[2]}`,
        `${roles[1]}: Registraré el cierre de esta manera: ${outcome}.`,
      ];
  } else if (language === 'en' && independent) {
    opening = variant === 0
      ? [
        `${roles[0]}: ${selectedDetails[0]}`,
        `${roles[1]}: How did that fact affect ${focus} at ${setting}?`,
        `${roles[0]}: ${selectedDetails[1]}`,
        `${roles[1]}: What did they do when ${complication}?`,
        `${roles[0]}: ${selectedDetails[2]}`,
        `${roles[1]}: The sequence explains why ${outcome}.`,
      ]
      : [
        `${roles[0]}: ${selectedDetails[0]}`,
        `${roles[1]}: Before responding, I need to connect that detail with ${focus}.`,
        `${roles[0]}: ${selectedDetails[1]}`,
        `${roles[1]}: Which concrete action followed the difficulty that ${complication}?`,
        `${roles[0]}: ${selectedDetails[2]}`,
        `${roles[1]}: I will record the conclusion this way: ${outcome}.`,
      ];
  } else if (language === 'es') {
    opening = variant === 0
      ? [
        `${roles[0]}: ${selectedDetails[0]}`,
        `${roles[1]}: ¿Qué supuesto sobre ${focus} debería someterse a mayor examen?`,
        `${roles[0]}: ${selectedDetails[1]}`,
        `${roles[1]}: ¿Cómo cambia la interpretación al reconocer que ${complication}?`,
        `${roles[0]}: ${selectedDetails[2]}`,
        `${roles[1]}: Mi conclusión es esta: ${capitalizeLexicalForm(outcome)}.`,
      ]
      : [
        `${roles[0]}: ${selectedDetails[0]}`,
        `${roles[1]}: Esa observación obliga a distinguir hechos, inferencias y registro en ${setting}.`,
        `${roles[0]}: ${selectedDetails[1]}`,
        `${roles[1]}: ¿Qué alternativa preserva mejor ${focus} sin ocultar que ${complication}?`,
        `${roles[0]}: ${selectedDetails[2]}`,
        `${roles[1]}: Con ese matiz, la decisión queda justificada: ${outcome}.`,
      ];
  } else {
    opening = variant === 0
      ? [
        `${roles[0]}: ${selectedDetails[0]}`,
        `${roles[1]}: Which assumption about ${focus} deserves closer scrutiny?`,
        `${roles[0]}: ${selectedDetails[1]}`,
        `${roles[1]}: How does the interpretation change once we acknowledge that ${complication}?`,
        `${roles[0]}: ${selectedDetails[2]}`,
        `${roles[1]}: My conclusion is this: ${capitalizeLexicalForm(outcome)}.`,
      ]
      : [
        `${roles[0]}: ${selectedDetails[0]}`,
        `${roles[1]}: That observation requires us to separate fact, inference, and register at ${setting}.`,
        `${roles[0]}: ${selectedDetails[1]}`,
        `${roles[1]}: Which alternative best preserves ${focus} without hiding that ${complication}?`,
        `${roles[0]}: ${selectedDetails[2]}`,
        `${roles[1]}: With that qualification, the decision is defensible: ${outcome}.`,
      ];
  }

  const terms = context.vocabulary || [];
  const rotation = variant === 0 ? 0 : Math.max(1, Math.floor(terms.length / 3));
  const orderedTerms = [...terms.slice(rotation), ...terms.slice(0, rotation)];
  const lexicalTurns = orderedTerms.map((item, itemIndex) => {
    const speaker = roles[itemIndex % roles.length];
    const other = roles[(itemIndex + 1) % roles.length];
    const clause = listeningLexicalClause(language, item, context);
    if (clause.directQuestion) {
      return `${speaker}: ${clause.text} ${other}: ${clause.response}`;
    }
    const text = capitalizeLexicalForm(clause.text);
    const endings = language === 'es'
      ? [
        `; en ${setting}, ese detalle aclara ${focus}.`,
        `; así se responde a esta dificultad: ${complication}.`,
        `; por eso ${participants} pueden ${goal}.`,
        `; el resultado acordado es el siguiente: ${outcome}.`,
      ]
      : [
        `; at ${setting}, that detail clarifies ${focus}.`,
        `; this directly addresses the difficulty that ${complication}.`,
        `; that is why ${participants} can ${goal}.`,
        `; the agreed outcome is as follows: ${outcome}.`,
      ];
    return `${speaker}: ${text}${endings[(itemIndex + variant) % endings.length]}`;
  });

  const selected = [...opening];
  for (const turn of lexicalTurns) {
    if (countWords(selected.join(' ')) >= targetWords) break;
    selected.push(turn);
  }
  return selected.join(' ');
}

function sourceEvidenceSentences(sourceText) {
  return String(sourceText || '')
    .split(/\n+|(?<=[.!?])\s+/u)
    .map((sentence) => sentence
      .replace(/^\p{L}[\p{L}\p{M}\s.'’/-]{0,48}:\s*/u, '')
      .trim())
    .filter((sentence) => countWords(sentence) >= 4);
}

function comprehension(
  language,
  assetId,
  context,
  vocabulary,
  kind,
  variant,
  sourceAsset,
) {
  if (context.level === 'A0') return a0Comprehension(language, assetId, context.topicId, kind, variant, String(sourceAsset?.sourceText || ''));
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const details = EN_ES_AUTHENTIC_DETAILS[context.topicId]?.[language] || [];
  const detailIndexes = variant ? [1, 3, 5] : [0, 2, 4];
  const selectedDetails = detailIndexes.map((index) => details[index]).filter(Boolean);
  const sourceText = String(sourceAsset?.sourceText || '');
  const sourceTitle = String(sourceAsset?.title || assetId);
  const normalizedSource = normalizedLexicalForm(sourceText);
  const factAnswer = selectedDetails.find((detail) => (
    normalizedSource.includes(normalizedLexicalForm(detail))
  )) || sourceEvidenceSentences(sourceText)[0] || selectedDetails[0];
  const factAnswerDisplay = withoutTerminalPunctuation(factAnswer);
  const factDistractors = [
    language === 'es'
      ? `En «${sourceTitle}», el problema ya estaba resuelto antes de que nadie actuara.`
      : `In “${sourceTitle},” the problem was already solved before anyone acted.`,
    language === 'es'
      ? `En «${sourceTitle}», las personas terminan sin tomar ninguna medida.`
      : `In “${sourceTitle},” the participants finish without taking any action.`,
  ];
  const medium = kind === 'reading'
    ? (language === 'es' ? 'lectura' : 'reading')
    : (language === 'es' ? 'audio' : 'audio');
  const lexicalItem = vocabulary[variant ? 4 : 0];
  const preA1 = context.level === 'A0';
  const correct = language === 'es'
    ? (preA1 ? [
      `${participants} necesitan ${goal}.`,
      `Hay un problema: ${complication}. Al final, ${outcome}.`,
      factAnswer,
      `Deben comprobar este problema: ${complication}.`,
      `Primero deben ${goal}; después, ${outcome}.`,
    ] : [
      `${participants} necesitan ${goal}.`,
      `${participants} afrontan que ${complication} para poder ${goal}; al final, ${outcome}.`,
      factAnswer,
      `El resultado indica que primero había que responder a esta dificultad: ${complication}.`,
      `Explicaría el dato clave, propondría cómo ${goal} y confirmaría este resultado: ${outcome}.`,
    ])
    : (preA1 ? [
      `${participants} need to ${goal}.`,
      `There is a problem: ${complication}. In the end, ${outcome}.`,
      factAnswer,
      `They need to check this problem: ${complication}.`,
      `First they need to ${goal}; then ${outcome}.`,
    ] : [
      `${participants} need to ${goal}.`,
      `${participants} address the fact that ${complication} so they can ${goal}; in the end, ${outcome}.`,
      factAnswer,
      `The outcome shows that they first had to address this difficulty: ${complication}.`,
      `I would explain the key fact, propose how to ${goal}, and confirm this outcome: ${outcome}.`,
    ]);
  let distractors = language === 'es'
    ? [
      [
        `${participants} necesitan comprobar este dato antes de actuar: «${factAnswerDisplay}».`,
        `${participants} necesitan explicar cómo se llegó a este resultado: ${outcome}.`,
      ],
      [
        `La cuestión principal es si ya se logró este resultado: ${outcome}.`,
        `La ${medium} se centra en «${factAnswerDisplay}», pero no llega a una decisión.`,
      ],
      factDistractors,
      [
        `«${lexicalItem.surface}» nombraría la dificultad principal: ${complication}.`,
        `«${lexicalItem.surface}» presentaría como ya logrado este resultado: ${outcome}.`,
      ],
    ]
    : [
      [
        `${participants} need to verify this detail before acting: “${factAnswerDisplay}.”`,
        `${participants} need to explain how this outcome was reached: ${outcome}.`,
      ],
      [
        `The main issue is whether this outcome has already been reached: ${outcome}.`,
        `The ${medium} focuses on “${factAnswerDisplay}” but reaches no decision.`,
      ],
      factDistractors,
      [
        `“${lexicalItem.surface}” would name the main difficulty: ${complication}.`,
        `“${lexicalItem.surface}” would present this outcome as already achieved: ${outcome}.`,
      ],
    ];
  if (preA1) {
    distractors = language === 'es'
      ? [
        [
          `Necesitan comprobar este dato: «${factAnswerDisplay}».`,
          `Necesitan explicar este resultado: ${outcome}.`,
        ],
        [
          `El dato principal es «${factAnswerDisplay}».`,
          'El problema se resuelve solo y nadie necesita responder.',
        ],
        factDistractors,
        distractors[3],
      ]
      : [
        [
          `They need to check this detail: “${factAnswerDisplay}.”`,
          `They need to explain this outcome: ${outcome}.`,
        ],
        [
          `The main detail is “${factAnswerDisplay}.”`,
          'The problem solves itself and nobody needs to respond.',
        ],
        factDistractors,
        distractors[3],
      ];
  }
  const register = language === 'es'
    ? spanishContentRegister(
      context.level,
      context.topicId,
      setting,
      `${kind}:${String(variant + 1).padStart(2, '0')}`,
    )
    : undefined;
  const prompts = language === 'es'
    ? (preA1 ? [
      `${kind === 'reading' ? 'Antes de leer' : 'Antes de escuchar'} «${sourceTitle}», ¿qué necesitan hacer?`,
      `¿Cuál es la idea principal de «${sourceTitle}»?`,
      `¿Qué dato aparece en «${sourceTitle}»?`,
      `Después de «${sourceTitle}», ¿qué deben comprobar?`,
      `Explica a otra persona el siguiente paso de «${sourceTitle}».`,
    ] : [
      `${kind === 'reading' ? 'Antes de leer' : 'Antes de escuchar'} «${sourceTitle}», ¿qué necesitan lograr las personas?`,
      `¿Qué resumen recoge la idea principal de «${sourceTitle}»?`,
      `¿Qué dato aparece explícitamente en «${sourceTitle}»?`,
      `Después de «${sourceTitle}», ¿qué se puede inferir del resultado?`,
      `¿Cómo explicaría a otra persona el siguiente paso de «${sourceTitle}»?`,
    ])
    : (preA1 ? [
      `${kind === 'reading' ? 'Before reading' : 'Before listening to'} “${sourceTitle},” what do they need to do?`,
      `What is the main idea of “${sourceTitle}”?`,
      `Which detail appears in “${sourceTitle}”?`,
      `After “${sourceTitle},” what do they need to check?`,
      `Tell another person the next step in “${sourceTitle}.”`,
    ] : [
      `${kind === 'reading' ? 'Before reading' : 'Before listening to'} “${sourceTitle},” what do the participants need to achieve?`,
      `Which summary captures the main idea of “${sourceTitle}”?`,
      `Which detail appears explicitly in “${sourceTitle}”?`,
      `After “${sourceTitle},” what can be inferred from the outcome?`,
      `How would you explain the next step in “${sourceTitle}” to another person?`,
    ]);
  return Object.fromEntries(prompts.map((prompt, index) => {
    const questionId = `${assetId}-q${index + 1}`;
    const authoredOptions = index < 3
      ? [correct[index], ...distractors[index]]
      : undefined;
    const options = authoredOptions
      ? (() => {
        const rotation = [...questionId]
          .reduce((sum, character) => sum + character.codePointAt(0), 0)
          % authoredOptions.length;
        return [
          ...authoredOptions.slice(rotation),
          ...authoredOptions.slice(0, rotation),
        ];
      })()
      : undefined;
    return [questionId, {
      prompt: language === 'es'
        ? spanishInstructionByRegister(prompt, register)
        : prompt,
      ...(register ? { register } : {}),
      responseType: index < 3 ? 'single_choice' : 'short_text',
      ...(options ? { options } : {}),
      skill: index === 4 ? 'mediation' : kind,
      evidenceRole: ['prediction', 'gist', 'detail', 'inference', 'transfer'][index],
      assessment: assessment(
        language,
        correct[index],
        correct[index],
        language === 'es'
          ? 'comprensión, evidencia y transferencia'
          : 'comprehension, evidence, and transfer',
      ),
    }];
  }));
}

function chapterVocabulary(language, level, topic, localized) {
  const pairs = lexicalPairs(topic.topicId, level, COURSE_V3_LEXICAL_MINIMUMS[level]);
  return pairs.map(([en, es], index) => {
    const surface = language === 'es' ? es : en;
    const nativeGloss = language === 'es' ? en : es;
    const partOfSpeech = lexicalPartOfSpeech(language, surface, nativeGloss);
    const lexicalUsage = staticLexicalUsage(topic.topicId, language, index, surface);
    const conceptId = `${topic.topicId}:${String(index + 1).padStart(2, '0')}`;
    const definition = lexicalDefinitionFor(conceptId, language);
    const variants = lexicalVariants(language, surface);
    const register = language === 'es'
      ? (
        /(?:podría|puede|disculpe|quisiera)/iu.test(surface)
          ? 'usted'
          : /(?:puedes|podrías|disculpa|cómo estás|cómo te llamas)/iu.test(surface)
            ? 'tú'
            : spanishContentRegister(
              level,
              topic.topicId,
              localized.scenario[0],
              `vocabulary:${String(index + 1).padStart(2, '0')}`,
            )
      )
      : (['B2', 'C1', 'C2'].includes(level) && index < 8 ? 'formal' : 'neutral');
    return {
      id: `${language}-${topic.topicId}-vocab-${String(index + 1).padStart(2, '0')}`,
      conceptId,
      firstSeenIn: `${language}-${topic.topicId}-vocabulary_form`,
      introducedInChapterId: topic.topicId,
      isRecycled: false,
      surface,
      definition,
      definitionLanguage: language,
      definitionType: 'authored_semantic_beta',
      definitionFrame: 'authored_semantic_v1',
      // `meaning` remains as the backwards-compatible target-definition alias.
      meaning: definition,
      nativeGloss,
      example: lexicalUsage.example,
      audioText: surface,
      exampleAudioText: lexicalUsage.example,
      partOfSpeech,
      register,
      notes: variants.length
        ? (language === 'es'
          ? 'variant-status:accepted-alternative. Variantes aceptadas de forma, contracción o registro.'
          : 'variant-status:accepted-alternative. Accepted form, contraction, or register variant.')
        : (language === 'es'
          ? 'variant-status:standard-only. Forma estándar; no se enseña una variante común aceptada en este capítulo.'
          : 'variant-status:standard-only. Standard form; no common accepted variant is taught in this chapter.'),
      variants,
      collocations: [...lexicalUsage.collocations],
      provenance: provenance(`${language}:${level}:${topic.topicId}:vocabulary:${index + 1}`),
      assessment: assessment(
        language,
        surface,
        lexicalUsage.example,
        language === 'es' ? 'significado y uso en contexto' : 'meaning and contextual use',
      ),
    };
  });
}

function topicSourceCorpus(language, topic, localized) {
  const readingRows = EN_ES_AUTHENTIC_READINGS_ADVANCED[topic.topicId]?.[language]
    || EN_ES_AUTHENTIC_READINGS_FOUNDATION[topic.topicId]?.[language]
    || [];
  const listeningRows = EN_ES_AUTHENTIC_LISTENINGS_ADVANCED[topic.topicId]?.[language]
    || EN_ES_AUTHENTIC_LISTENINGS_FOUNDATION[topic.topicId]?.[language]
    || [];
  return normalizedLexicalForm([
    localized.title,
    ...localized.scenario,
    ...readingRows.map((row) => (typeof row === 'string' ? row : row?.text)),
    ...listeningRows,
  ].filter(Boolean).join(' '));
}

function stableSelectionOffset(value, length) {
  if (!length) return 0;
  return [...String(value || '')]
    .reduce((sum, character) => sum + character.codePointAt(0), 0) % length;
}

function recyclingPlanForChapter(topic, localized, priorChapters, currentVocabulary) {
  const targetCount = Math.ceil(currentVocabulary.length * 0.25);
  if (!priorChapters.length) {
    return currentVocabulary.slice(0, targetCount).map((item, position) => ({
      sourceTopicId: topic.topicId,
      sourceConceptId: item.conceptId,
      sourceOrdinal: item.id.slice(-2),
      matchedTokens: [],
      exactCorpusMatch: true,
      normalizedSurface: normalizedLexicalForm(item.surface),
      withinChapter: true,
      score: targetCount - position,
    }));
  }
  const currentSurfaces = new Set(currentVocabulary.map((item) => normalizedLexicalForm(item.surface)));
  const sourceChapters = priorChapters.slice(-Math.min(3, priorChapters.length));
  const corpus = topicSourceCorpus('en', topic, localized);
  const rankedByChapter = sourceChapters.map((chapter) => {
    const offset = stableSelectionOffset(`${topic.topicId}:${chapter.topicId}`, chapter.vocabulary.length);
    const rotated = [
      ...chapter.vocabulary.slice(offset),
      ...chapter.vocabulary.slice(0, offset),
    ];
    return rotated.map((item, position) => {
      const normalizedSurface = normalizedLexicalForm(item.surface);
      const contentTokens = normalizedSurface.split(' ').filter((token) => token.length >= 4);
      const matchedTokens = contentTokens.filter((token) => corpus.includes(token));
      return {
        sourceTopicId: chapter.topicId,
        sourceConceptId: item.conceptId,
        sourceOrdinal: item.id.slice(-2),
        matchedTokens,
        exactCorpusMatch: Boolean(normalizedSurface && corpus.includes(normalizedSurface)),
        normalizedSurface,
        score: (corpus.includes(normalizedSurface) ? 100 : 0) + matchedTokens.length * 10 - position,
      };
    })
      .filter((item) => item.normalizedSurface && !currentSurfaces.has(item.normalizedSurface))
      .sort((left, right) => right.score - left.score);
  });
  // A recycled item must plausibly belong in the new chapter: it either
  // appears verbatim in the chapter corpus or shares a content word with it.
  // Round-robin padding without any textual bridge is worse than a smaller,
  // honest recycling ratio.
  const selected = [];
  let round = 0;
  const maxRounds = Math.max(0, ...rankedByChapter.map((items) => items.length));
  while (selected.length < targetCount && round < maxRounds) {
    for (const candidates of rankedByChapter) {
      const candidate = candidates[round];
      if (!candidate) continue;
      if (!candidate.exactCorpusMatch && !candidate.matchedTokens.length) continue;
      if (selected.some((item) => item.sourceConceptId === candidate.sourceConceptId)) continue;
      if (selected.some((item) => item.normalizedSurface === candidate.normalizedSurface)) continue;
      selected.push(candidate);
      if (selected.length >= targetCount) break;
    }
    round += 1;
  }
  return selected;
}

function applyRecyclingPlan(language, level, topic, localized, baseVocabulary, priorChapters, plan) {
  const vocabulary = baseVocabulary.map((item) => ({ ...item }));
  const sourceItems = new Map([
    ...priorChapters.flatMap((chapter) => (
      chapter.vocabulary.map((item) => [item.conceptId, item])
    )),
    ...baseVocabulary.map((item) => [item.conceptId, item]),
  ]);
  const items = [];
  const retrievalVocabulary = [];
  plan.forEach((selection) => {
    const source = sourceItems.get(selection.sourceConceptId);
    if (!source) throw new TypeError(`Missing recycling source ${selection.sourceConceptId} for ${topic.topicId}`);
    const sourceLessonId = `${language}-${selection.sourceTopicId}-vocabulary_form`;
    const recyclingRegister = language === 'es'
      ? spanishContentRegister(level, topic.topicId, localized.scenario[0], 'chapter')
      : undefined;
    const recyclingPrompt = language === 'es'
      ? spanishInstructionByRegister(
        `Recupera «${source.surface}» ${selection.withinChapter ? 'de la práctica anterior' : 'de un capítulo anterior'} y usa esa expresión para ${localized.scenario[2]} con ${localized.scenario[1]} en ${localized.scenario[0]}.`,
        recyclingRegister,
      )
      : `Retrieve “${source.surface}” ${selection.withinChapter ? 'from the earlier practice' : 'from an earlier chapter'} and use that expression to ${localized.scenario[2]} with ${localized.scenario[1]} at ${localized.scenario[0]}.`;
    const retrievalItem = {
      ...source,
      isRecycled: true,
      recycledFrom: source.id,
      recyclingPrompt,
      recyclingEvidence: {
        sourceChapterId: selection.sourceTopicId,
        strategy: selection.exactCorpusMatch
          ? 'authored_corpus_overlap'
          : 'sequenced_mission_transfer',
        matchedTokens: [...selection.matchedTokens],
        currentTopicId: topic.topicId,
      },
      provenance: provenance(`${language}:${level}:${topic.topicId}:recycled:${source.conceptId}`),
    };
    retrievalVocabulary.push(retrievalItem);
    items.push({
      conceptId: source.conceptId,
      recycledFrom: source.id,
      sourceChapterId: selection.sourceTopicId,
      sourceLessonId,
      strategy: selection.withinChapter
        ? 'within_chapter_delayed_retrieval'
        : selection.exactCorpusMatch
          ? 'authored_corpus_overlap'
          : 'communicative_goal_bridge',
      matchedTokens: [...selection.matchedTokens],
      bridgeGoal: localized.scenario[2],
      recyclingPrompt,
    });
  });
  return {
    vocabulary,
    retrievalVocabulary,
    lexicalRecycling: {
      targetRatio: 0.25,
      actualRatio: Number((items.length / vocabulary.length).toFixed(4)),
      recycledCount: items.length,
      totalCount: vocabulary.length,
      sourceChapterIds: [...new Set(items.map((item) => item.sourceChapterId))],
      items,
    },
  };
}

function masteryTransferScenario(language, context, term) {
  const level = String(context.level || 'A0').toUpperCase();
  const [, , goal] = context.scenario;
  const spokenTerm = language === 'en'
    ? String(term.surface || '').replace(/^to\s+/i, '')
    : term.surface;
  const profiles = language === 'es'
    ? {
      A0: {
        channel: 'tarjeta nueva con una imagen y una frase corta',
        audience: 'un estudiante nuevo',
        constraint: 'una palabra clave no se entiende',
        decision: `Repetir «${term.surface}» despacio y señalar la opción correspondiente.`,
        readingDecision: 'Marcar la opción correcta y mostrársela a la otra persona.',
      },
      A1: {
        channel: 'mensaje breve de seguimiento',
        audience: 'una persona nueva en la situación',
        constraint: 'falta confirmar un dato sencillo',
        decision: `Usar «${term.surface}» en una respuesta breve y pedir confirmación del dato.`,
        readingDecision: 'Responder con el dato que falta y pedir una confirmación breve.',
      },
      A2: {
        channel: 'nota de voz de seguimiento',
        audience: 'una persona que retoma la tarea',
        constraint: 'la petición omite un detalle práctico',
        decision: `Usar «${term.surface}» para añadir el detalle y confirmar la acción acordada.`,
        readingDecision: 'Añadir el detalle práctico, asignar la acción y confirmar cuándo se hará.',
      },
      B1: {
        channel: 'actualización de un colaborador nuevo',
        audience: 'un colaborador que recibe dos versiones distintas',
        constraint: 'dos versiones no coinciden en un dato importante',
        decision: `Usar «${term.surface}» para conciliar las versiones y nombrar una comprobación concreta.`,
        readingDecision: 'Comparar las dos versiones, comprobar el dato y comunicar la conclusión.',
      },
      B2: {
        channel: 'mensaje para una audiencia más formal',
        audience: 'una parte interesada que necesita una recomendación',
        constraint: 'la recomendación debe reconocer una contrapartida',
        decision: `Reformular con «${term.surface}», reconocer la contrapartida y proponer un siguiente paso.`,
        readingDecision: 'Explicitar la contrapartida, justificar la recomendación y fijar el siguiente paso.',
      },
      C1: {
        channel: 'informe oral para un equipo especializado',
        audience: 'un equipo que recibe fuentes con prioridades distintas',
        constraint: 'las fuentes apoyan prioridades parcialmente incompatibles',
        decision: `Integrar «${term.surface}», matizar la conclusión y explicar qué evidencia falta.`,
        readingDecision: 'Sintetizar las fuentes, delimitar la conclusión y solicitar la evidencia pendiente.',
      },
      C2: {
        channel: 'intervención para una audiencia mixta',
        audience: 'una audiencia que interpreta de forma distinta una objeción implícita',
        constraint: 'la reformulación debe conservar el matiz y hacer explícita la objeción',
        decision: `Reformular «${term.surface}» sin aplanar el matiz y convertir la objeción en un criterio verificable.`,
        readingDecision: 'Hacer explícita la objeción, preservar el matiz y vincularla con un criterio verificable.',
      },
    }
    : {
      A0: {
        channel: 'new picture-and-phrase card',
        audience: 'a new learner',
        constraint: 'one key word is not clear',
        decision: `Say “${spokenTerm}” slowly and point to the matching option.`,
        readingDecision: 'Mark the correct option and show it to the other person.',
      },
      A1: {
        channel: 'short follow-up message',
        audience: 'a person who is new to the situation',
        constraint: 'one simple detail still needs confirmation',
        decision: `Use “${spokenTerm}” in a short reply and ask the other person to confirm the detail.`,
        readingDecision: 'Reply with the missing detail and ask for a brief confirmation.',
      },
      A2: {
        channel: 'follow-up voice note',
        audience: 'a person returning to the task',
        constraint: 'the request leaves out one practical detail',
        decision: `Use “${spokenTerm}” to add the detail and confirm the agreed action.`,
        readingDecision: 'Add the practical detail, assign the action, and confirm when it will happen.',
      },
      B1: {
        channel: 'update from a new collaborator',
        audience: 'a collaborator who has received two different accounts',
        constraint: 'the two accounts disagree about one important detail',
        decision: `Use “${spokenTerm}” to reconcile the accounts and name one concrete check.`,
        readingDecision: 'Compare the two accounts, verify the detail, and communicate the conclusion.',
      },
      B2: {
        channel: 'message for a more formal audience',
        audience: 'a stakeholder who needs a recommendation',
        constraint: 'the recommendation must acknowledge a trade-off',
        decision: `Reframe with “${spokenTerm}”, acknowledge the trade-off, and propose a next step.`,
        readingDecision: 'State the trade-off, justify the recommendation, and set the next step.',
      },
      C1: {
        channel: 'spoken brief for a specialist team',
        audience: 'a team receiving sources with different priorities',
        constraint: 'the sources support partly incompatible priorities',
        decision: `Integrate “${spokenTerm}”, qualify the conclusion, and explain which evidence is still missing.`,
        readingDecision: 'Synthesize the sources, delimit the conclusion, and request the missing evidence.',
      },
      C2: {
        channel: 'intervention for a mixed audience',
        audience: 'an audience interpreting an implicit objection in different ways',
        constraint: 'the reformulation must preserve nuance while making the objection explicit',
        decision: `Reformulate “${spokenTerm}” without flattening the nuance and turn the objection into a verifiable criterion.`,
        readingDecision: 'Make the objection explicit, preserve its nuance, and connect it to a verifiable criterion.',
      },
    };
  return {
    ...(profiles[level] || profiles.A0),
    goal,
  };
}

const SPANISH_REGISTER_POLICY = Object.freeze({
  'a0-sounds-script': Object.freeze({ default: 'tú', contrasts: ['usted'], rationale: 'Tutoría cercana entre una alumna y su tutora.' }),
  'a0-greetings': Object.freeze({
    default: 'tú',
    contrasts: ['usted'],
    rationale: 'Encuentro social entre personas del barrio, con un primer saludo cortés opcional.',
    slotOverrides: Object.freeze({ 'listening:02': 'usted' }),
  }),
  'a0-survival-phrases': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Petición breve a personal de transporte desconocido.' }),
  'a0-numbers-time': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Interacción de servicio en una clínica.' }),
  'a0-cafe-basics': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Pedido a personal de una cafetería.' }),
  'a0-directions-help': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Petición cortés de ayuda a una persona desconocida.' }),
  'a1-self-family': Object.freeze({ default: 'tú', contrasts: ['usted'], rationale: 'Conversación informal entre colegas durante un almuerzo.' }),
  'a1-routines': Object.freeze({ default: 'tú', contrasts: ['usted'], rationale: 'Acuerdo cotidiano entre compañeras de piso.' }),
  'a1-shopping-food': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Compra en un puesto de mercado.' }),
  'a1-travel-basics': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Gestión de una reserva con personal de atención.' }),
  'a1-city-home': Object.freeze({ default: 'tú', contrasts: ['usted'], rationale: 'Orientación informal entre vecinos.' }),
  'a1-simple-plans': Object.freeze({ default: 'tú', contrasts: ['usted'], rationale: 'Planificación en un chat de amistades.' }),
  'a2-errands-services': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Trámite en una oficina de correos.' }),
  'a2-work-school-basics': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Negociación académica con un profesor.' }),
  'a2-health': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Consulta con personal sanitario.' }),
  'a2-travel-problems': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Reclamación ante personal de una aerolínea.' }),
  'a2-past-stories': Object.freeze({
    default: 'tú',
    contrasts: ['usted'],
    rationale: 'Relato compartido en familia y posterior entrevista pública.',
    slotOverrides: Object.freeze({ 'listening:02': 'usted' }),
  }),
  'a2-opinions': Object.freeze({ default: 'tú', contrasts: ['usted'], rationale: 'Intercambio de opiniones entre miembros de un cineclub.' }),
  'b1-narratives': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Entrevista grabada para un pódcast.' }),
  'b1-problem-solving': Object.freeze({ default: 'tú', contrasts: ['usted'], rationale: 'Colaboración entre integrantes de un voluntariado.' }),
  'b1-media-news': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Reunión profesional de verificación.' }),
  'b1-culture': Object.freeze({
    default: 'tú',
    contrasts: ['usted'],
    rationale: 'Conversación abierta con una familia anfitriona y reflexión entre pares.',
    slotOverrides: Object.freeze({ 'listening:01': 'usted' }),
  }),
  'b1-work-meetings': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Reunión profesional con participantes distribuidos.' }),
  'b1-reasons-arguments': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Intervención en un foro público.' }),
  'b2-debate': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Debate municipal ante una audiencia pública.' }),
  'b2-negotiation': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Negociación contractual entre organizaciones.' }),
  'b2-professional-fluency': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Revisión profesional con partes interesadas.' }),
  'b2-idioms-register': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Recepción profesional con un cliente nuevo.' }),
  'b2-presentations': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Presentación formal con preguntas de una audiencia.' }),
  'b2-complex-grammar': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Deliberación estructurada para una decisión profesional.' }),
  'c1-register-shifts': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Mediación entre audiencias con expectativas distintas.' }),
  'c1-persuasive-writing': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Edición de una propuesta dirigida a responsables institucionales.' }),
  'c1-academic-professional': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Síntesis académica y profesional ante especialistas.' }),
  'c1-humor': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Explicación intercultural ante una audiencia mixta.' }),
  'c1-implicit-meaning': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Interpretación diplomática de mensajes indirectos.' }),
  'c1-high-stakes-speaking': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Intervención pública de alto impacto.' }),
  'c2-native-like-nuance': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Análisis experto de matices para una audiencia especializada.' }),
  'c2-rhetoric': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Control retórico en una intervención pública formal.' }),
  'c2-specialized-domains': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Mediación precisa entre especialistas y público general.' }),
  'c2-dialect-variation': Object.freeze({
    default: 'usted',
    contrasts: ['tú', 'voseo'],
    rationale: 'Comparación explícita de tratamiento regional sin jerarquizar variedades.',
    slotOverrides: Object.freeze({
      'lesson:discover': 'voseo',
      'lesson:vocabulary_form': 'voseo',
      production: 'voseo',
    }),
  }),
  'c2-translation-editing': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Revisión editorial para una audiencia profesional.' }),
  'c2-expert-improvisation': Object.freeze({ default: 'usted', contrasts: ['tú'], rationale: 'Respuesta experta en una entrevista pública en directo.' }),
});

function spanishContentRegister(level, topicId, setting, slot = 'chapter') {
  const policy = SPANISH_REGISTER_POLICY[topicId];
  if (!policy) {
    throw new TypeError(`Missing Spanish register policy for ${level}:${topicId}:${setting}`);
  }
  return policy.slotOverrides?.[slot] || policy.default;
}

function spanishInstructionByRegister(value, register) {
  let text = String(value || '');
  if (register === 'tú') return text;
  // An expected outcome describes what a participant does. It is not an
  // imperative addressed to the learner ("el panel ... identifica").
  const outcomeStart = text.indexOf('Resultado esperado:');
  const declarativeOutcome = outcomeStart >= 0 ? text.slice(outcomeStart) : '';
  if (outcomeStart >= 0) text = text.slice(0, outcomeStart);
  const imperativeForms = [
    ['elige', 'elija', 'elegí'],
    ['toca', 'toque', 'tocá'],
    ['coloca', 'coloque', 'colocá'],
    ['envía', 'envíe', 'enviá'],
    ['escucha', 'escuche', 'escuchá'],
    ['distingue', 'distinga', 'distinguí'],
    ['completa', 'complete', 'completá'],
    ['recupera', 'recupere', 'recuperá'],
    ['expresa', 'exprese', 'expresá'],
    ['escribe', 'escriba', 'escribí'],
    ['ordena', 'ordene', 'ordená'],
    ['resume', 'resuma', 'resumí'],
    ['explica', 'explique', 'explicá'],
    ['grábate', 'grábese', 'grabate'],
    ['graba', 'grabe', 'grabá'],
    ['habla', 'hable', 'hablá'],
    ['di', 'diga', 'decí'],
    ['identifica', 'identifique', 'identificá'],
    ['anticipa', 'anticipe', 'anticipá'],
    ['reconstruye', 'reconstruya', 'reconstruí'],
    ['media', 'medie', 'mediá'],
    ['redacta', 'redacte', 'redactá'],
    ['sintetiza', 'sintetice', 'sintetizá'],
    ['delimita', 'delimite', 'delimitá'],
    ['ajusta', 'ajuste', 'ajustá'],
    ['negocia', 'negocie', 'negociá'],
    ['simula', 'simule', 'simulá'],
    ['defiende', 'defienda', 'defendé'],
    ['integra', 'integre', 'integrá'],
    ['justifica', 'justifique', 'justificá'],
    ['protege', 'proteja', 'protegé'],
    ['vuelve', 'vuelva', 'volvé'],
    ['representa', 'represente', 'representá'],
    ['responde', 'responda', 'respondé'],
    ['confirma', 'confirme', 'confirmá'],
    ['resuelve', 'resuelva', 'resolvé'],
    ['usa', 'use', 'usá'],
    ['lee', 'lea', 'leé'],
    ['piensa', 'piense', 'pensá'],
    ['busca', 'busque', 'buscá'],
    ['compara', 'compare', 'compará'],
    ['contrasta', 'contraste', 'contrastá'],
    ['adapta', 'adapte', 'adaptá'],
    ['revisa', 'revise', 'revisá'],
    ['observa', 'observe', 'observá'],
    ['practica', 'practique', 'practicá'],
    ['reformula', 'reformule', 'reformulá'],
    ['corrige', 'corrija', 'corregí'],
    ['evita', 'evite', 'evitá'],
    ['construye', 'construya', 'construí'],
    ['produce', 'produzca', 'producí'],
    ['interactúa', 'interactúe', 'interactuá'],
    ['domina', 'domine', 'dominá'],
    ['transfiere', 'transfiera', 'transferí'],
    ['aplica', 'aplique', 'aplicá'],
    ['incorpora', 'incorpore', 'incorporá'],
    ['incluye', 'incluya', 'incluí'],
    ['cierra', 'cierre', 'cerrá'],
    ['pide', 'pida', 'pedí'],
    ['asigna', 'asigne', 'asigná'],
    ['establece', 'establezca', 'establecé'],
    ['mejora', 'mejore', 'mejorá'],
    ['relaciónalo', 'relaciónelo', 'relacionalo'],
    ['relaciona', 'relacione', 'relacioná'],
  ];
  for (const [source, formal, voseo] of imperativeForms) {
    const replacement = register === 'voseo' ? voseo : formal;
    text = text.replace(
      new RegExp(
        `(^|[.!?;:¿¡]\\s*|,\\s+|\\b(?:y|e|luego|después)\\s+)(${escapedPattern(source)})\\b`,
        'giu',
      ),
      (_match, prefix, matchedVerb) => (
        `${prefix}${
          matchedVerb.charAt(0) === matchedVerb.charAt(0).toLocaleUpperCase()
            ? capitalizeLexicalForm(replacement)
            : replacement
        }`
      ),
    );
  }
  if (register === 'usted') {
    text = text
      .replace(/\btu\b/giu, 'su')
      .replace(/\btransferirías\b/giu, 'transferiría usted')
      .replace(/\bcomprobarás\b/giu, 'comprobará');
  }
  return text + declarativeOutcome;
}

function activityPrompt(language, kind, activity, context, term) {
  const [setting, participants, goal, complication] = context.scenario;
  const level = String(context.level || '').toUpperCase();
  const advanced = ['C1', 'C2'].includes(level);
  const independent = ['B1', 'B2'].includes(level);
  const foundation = ['A0', 'A1', 'A2'].includes(level);
  const masteryKind = kind === 'mastery';
  if (foundation && activity.type === 'multi_choice') {
    return masteryKind
      ? (language === 'es'
        ? `En la situación nueva, elige todos los grupos de palabras que usan «${term.surface}» de forma natural.`
        : `In the new situation, select every word group that uses “${term.surface}” naturally.`)
      : (language === 'es'
        ? `Elige todos los grupos de palabras que usan «${term.surface}» de forma natural.`
        : `Select every word group that uses “${term.surface}” naturally.`);
  }
  if (foundation && activity.type === 'word_bank') {
    return masteryKind
      ? (language === 'es'
        ? 'Forma la frase que enviarías en la situación nueva: toca las palabras en orden.'
        : 'Build the sentence you would send in the new situation: tap the words in order.')
      : (language === 'es'
        ? 'Toca las palabras en orden para formar la frase completa.'
        : 'Tap the words in order to build the complete sentence.');
  }
  if (foundation && activity.type === 'sorting') {
    return masteryKind
      ? (language === 'es'
        ? 'Para la situación nueva, coloca cada expresión del capítulo en su grupo.'
        : 'For the new situation, place each chapter expression in its group.')
      : (language === 'es'
        ? 'Coloca cada expresión en su grupo: acciones o cosas y personas.'
        : 'Place each expression in its group: actions, or things and people.');
  }
  if (foundation && masteryKind && activity.type === 'match') {
    return language === 'es'
      ? 'Relaciona cada expresión del capítulo con su significado para la situación nueva.'
      : 'Match each chapter expression with its meaning for the new situation.';
  }
  if (foundation && masteryKind && activity.type === 'translate') {
    return language === 'es'
      ? `Para la situación nueva, expresa la idea que necesitas para ${goal}.`
      : `For the new situation, express in English the idea you need to ${goal}.`;
  }
  if (foundation && masteryKind && activity.type === 'dictation') {
    return language === 'es'
      ? 'Escucha la pista nueva y escribe la expresión clave.'
      : 'Listen to the new cue and write its key expression.';
  }
  if (foundation && activity.type === 'listen_then_tap') {
    return language === 'es'
      ? 'Escucha y toca la expresión que oyes.'
      : 'Listen and tap the expression you hear.';
  }
  if (foundation && activity.type === 'listen_then_choose') {
    if (kind === 'mastery') {
      return language === 'es'
        ? 'En la situación nueva, escucha la pista y elige la expresión que oyes.'
        : 'In the new situation, listen to the cue and choose the expression you hear.';
    }
    return activity.evidenceRole === 'sequence'
      ? (language === 'es'
        ? 'Escucha la lectura en voz alta y elige la frase que aparece.'
        : 'Listen to the read-aloud and choose the sentence that appears in it.')
      : (language === 'es'
        ? 'Escucha el fragmento y elige la respuesta correcta.'
        : 'Listen to the excerpt and choose the correct answer.');
  }
  if (foundation && activity.type === 'shadow') {
    return language === 'es'
      ? 'Escucha el modelo y repite con el mismo ritmo. Después graba tu versión.'
      : 'Listen to the model and repeat it with the same rhythm. Record your version.';
  }
  if (kind === 'discover' && activity.type === 'match') {
    return language === 'es'
      ? (advanced
        ? `Relaciona cuatro expresiones de ${setting} con su función discursiva y su significado preciso.`
        : `Relaciona cuatro expresiones de ${setting} con su significado en la lengua de apoyo.`)
      : (advanced
        ? `Match four expressions from ${setting} with their discourse function and precise meaning.`
        : `Match four expressions from ${setting} with their learner-language meanings.`);
  }
  if (kind === 'vocabulary_form' && activity.type === 'match') {
    return language === 'es'
      ? (advanced
        ? `Relaciona cuatro expresiones de ${setting} con su función, registro y significado.`
        : `Relaciona cuatro expresiones de ${setting} con su significado en la lengua de apoyo.`)
      : (advanced
        ? `Match four expressions from ${setting} with their function, register, and meaning.`
        : `Match four expressions from ${setting} with their learner-language meanings.`);
  }
  if (kind === 'vocabulary_form' && activity.type === 'listen') {
    return language === 'es'
      ? 'Escucha y elige exactamente la expresión que se oye.'
      : 'Listen and choose exactly which expression you hear.';
  }
  // Upper-band (B1-C2) phrasing for the appended builder activities. The
  // foundation branches above already returned for A0-A2, so everything that
  // reaches this block is an independent or proficient cohort.
  if (!foundation && masteryKind) {
    const upperMasteryPrompts = language === 'es'
      ? {
        match: 'Relaciona cada expresión del capítulo con su significado preciso en la situación nueva.',
        multi_choice: `En la situación nueva, elige los dos usos naturales de «${term.surface}» entre las cuatro opciones.`,
        word_bank: 'Reconstruye la respuesta que resolvería la situación nueva: toca las palabras en orden.',
        sorting: 'Para la situación nueva, coloca cada expresión del capítulo en su grupo.',
        translate: `En la situación nueva, expresa en español la idea necesaria para ${goal}.`,
        listen_then_choose: 'Escucha la pista de la situación nueva y elige la expresión que la resuelve.',
        dictation: 'Escucha la pista nueva y escribe la expresión que resuelve la situación.',
      }
      : {
        match: 'Match each chapter expression with its precise meaning in the new situation.',
        multi_choice: `In the new situation, select the two natural uses of “${term.surface}” among the four options.`,
        word_bank: 'Rebuild the response that would resolve the new situation: tap the words in order.',
        sorting: 'For the new situation, place each chapter expression in its group.',
        translate: `In the new situation, express in English the idea needed to ${goal}.`,
        listen_then_choose: 'Listen to the cue from the new situation and choose the expression that resolves it.',
        dictation: 'Listen to the new cue and write the expression that resolves the situation.',
      };
    if (upperMasteryPrompts[activity.type]) return upperMasteryPrompts[activity.type];
  }
  if (!foundation && activity.type === 'multi_choice') {
    return language === 'es'
      ? `Elige los dos usos naturales de «${term.surface}» entre las cuatro opciones.`
      : `Select the two natural uses of “${term.surface}” among the four options.`;
  }
  if (!foundation && activity.type === 'word_bank') {
    return language === 'es'
      ? 'Reconstruye la frase clave de la situación: toca las palabras en su orden natural.'
      : 'Rebuild the key sentence of the situation: tap the words in their natural order.';
  }
  if (!foundation && activity.type === 'sorting') {
    return language === 'es'
      ? 'Coloca cada expresión del capítulo en su grupo.'
      : 'Place each chapter expression in its group.';
  }
  if (!foundation && activity.type === 'listen_then_tap') {
    return language === 'es'
      ? 'Escucha y toca la expresión exacta que se oye.'
      : 'Listen and tap the exact expression you hear.';
  }
  if (!foundation && activity.type === 'listen_then_choose') {
    if (kind === 'reading') {
      return language === 'es'
        ? 'Escucha la lectura en voz alta y elige la frase que aparece en ella.'
        : 'Listen to the read-aloud and choose the sentence that appears in it.';
    }
    return language === 'es'
      ? 'Escucha el fragmento y elige la expresión que se oye.'
      : 'Listen to the excerpt and choose the expression you hear.';
  }
  if (!foundation && activity.type === 'listen' && activity.evidenceRole === 'recognition') {
    return language === 'es'
      ? (activity.responseType === 'single_choice'
        ? `Escucha el fragmento de ${setting} y elige la expresión que se oye.`
        : `Escucha el fragmento de ${setting} y escribe la expresión que se oye.`)
      : (activity.responseType === 'single_choice'
        ? `Listen to the excerpt from ${setting} and choose the expression you hear.`
        : `Listen to the excerpt from ${setting} and write the expression you hear.`);
  }
  if (!foundation && activity.type === 'shadow') {
    return language === 'es'
      ? 'Escucha el modelo y graba tu versión imitando su ritmo y su entonación.'
      : 'Listen to the model and record your version imitating its rhythm and intonation.';
  }
  if (!foundation && kind === 'reading' && activity.responseType === 'match') {
    return language === 'es'
      ? 'Relaciona cada expresión de la lectura con su significado.'
      : 'Match each expression from the reading with its meaning.';
  }
  if (!foundation && kind === 'production' && activity.type === 'translate') {
    return language === 'es'
      ? `Expresa en español la idea clave que permite ${goal}; ajusta el registro al contexto.`
      : `Express in English the key idea that makes it possible to ${goal}; match the register of the context.`;
  }
  if (!foundation && kind === 'production' && activity.type === 'sequence') {
    return language === 'es'
      ? 'Ordena los tres pasos del intercambio: propuesta inicial, dificultad y cierre verificado.'
      : 'Order the three stages of the exchange: opening proposal, complication, and verifiable close.';
  }
  const es = {
    discover: {
      noticing: `Elige el propósito que mejor corresponde a ${participants} en ${setting}.`,
      recognition: `Escucha el fragmento de ${setting} y elige la expresión que oyes.`,
      sound_discrimination: `Escucha el fragmento de ${setting} y distingue la expresión por su ritmo y sus sonidos.`,
      guided_practice: `Completa la respuesta que permite ${goal}.`,
    },
    vocabulary_form: {
      retrieval: `Recupera «${term.surface}» dentro de la situación de ${setting}.`,
      cloze_retrieval: `Completa la frase con la expresión que falta dentro de la situación de ${setting}.`,
      collocation: `Elige el grupo de palabras que usa «${term.surface}» de forma natural.`,
      transfer: `Expresa en español la idea necesaria para ${goal}.`,
      personalization: `Escribe una respuesta propia con «${term.surface}» para esta situación.`,
      guided_practice: `Usa «${term.surface}» en una respuesta propia para la situación.`,
      dictation: 'Escucha de nuevo y escribe la expresión del capítulo que se oye.',
    },
    reading: {
      prediction: `Antes de leer, ¿qué situación es más probable y quiénes participan en ${setting}?`,
      gist: `¿Cuál es la idea principal de la lectura sobre ${goal}?`,
      detail: `Ordena los hechos que llevan desde el propósito hasta el resultado.`,
      inference: `Completa la inferencia sobre el problema: ${complication}.`,
      transfer: 'Resume para otra persona qué ocurrió y qué debe hacer después.',
      collocation: `Escribe un grupo de palabras natural que use «${term.surface}».`,
    },
    listening: {
      gist: `Escucha la conversación de ${setting} y elige su propósito.`,
      detail: `¿Qué detalle explica por qué ${complication}?`,
      sequence: 'Ordena las tres etapas que se oyen en la conversación.',
      dictation: `Escucha de nuevo y escribe la expresión clave que permite ${goal}.`,
      repair: 'Explica qué frase de reparación permite continuar la conversación.',
      inference: `Completa la inferencia sobre la dificultad usando «${term.surface}».`,
    },
    production: {
      guided_production: `Escribe un mensaje breve para ${goal} y usa «${term.surface}».`,
      production: `Graba una respuesta clara para ${participants} en ${setting}.`,
      transfer: `Representa la interacción, responde al problema y confirma el siguiente paso.`,
    },
    mastery: {
      mastery: `Resuelve una situación nueva relacionada con ${goal} sin copiar el modelo.`,
    },
  };
  const en = {
    discover: {
      noticing: `Choose the purpose that best fits ${participants} at ${setting}.`,
      recognition: `Listen to the excerpt from ${setting} and choose the expression you hear.`,
      sound_discrimination: `Listen to the excerpt from ${setting} and distinguish the expression by its rhythm and sounds.`,
      guided_practice: `Complete the response that allows the speakers to ${goal}.`,
    },
    vocabulary_form: {
      retrieval: `Retrieve “${term.surface}” inside the situation at ${setting}.`,
      cloze_retrieval: `Complete the sentence with the missing expression from the situation at ${setting}.`,
      collocation: `Choose the word group that uses “${term.surface}” naturally.`,
      transfer: `Express in English the idea needed to ${goal}.`,
      personalization: `Write your own response with “${term.surface}” for this situation.`,
      guided_practice: `Use “${term.surface}” in your own response for the situation.`,
      dictation: 'Listen and write the chapter expression you hear.',
    },
    reading: {
      prediction: `Before reading, which situation and participants are most likely at ${setting}?`,
      gist: `What is the main idea of the reading about how to ${goal}?`,
      detail: `Order the events that lead from the purpose to the outcome.`,
      inference: `Complete the inference about the problem: ${complication}.`,
      transfer: 'Summarize for another person what happened and what should happen next.',
      collocation: `Write a natural word group that uses “${term.surface}”.`,
    },
    listening: {
      gist: `Listen to the conversation at ${setting} and choose its purpose.`,
      detail: `Which detail explains why ${complication}?`,
      sequence: 'Order the three stages heard in the conversation.',
      dictation: `Listen again and write the key expression that helps the speakers to ${goal}.`,
      repair: 'Explain which repair expression allows the conversation to continue.',
      inference: `Complete the inference about the difficulty using “${term.surface}”.`,
    },
    production: {
      guided_production: `Write a short message to ${goal} and use “${term.surface}”.`,
      production: `Record a clear response for ${participants} at ${setting}.`,
      transfer: `Roleplay the interaction, respond to the problem, and confirm the next step.`,
    },
    mastery: {
      mastery: `Solve a new situation related to how to ${goal} without copying the model.`,
    },
  };
  if (independent) {
    Object.assign(es.reading, {
      prediction: `Antes de leer sobre ${context.title.toLowerCase()}, elige qué propósito guía a ${participants} en ${setting}.`,
      gist: `Elige la síntesis que relaciona el objetivo de ${goal} con el problema de que ${complication}.`,
      detail: 'Ordena cómo la lectura pasa del contexto a la dificultad y de la dificultad a la decisión.',
      inference: `Completa la inferencia: dado que ${complication}, ¿qué se sigue para la decisión?`,
      transfer: `Media el contenido para otra persona: resume la decisión y justifica el siguiente paso.`,
    });
    Object.assign(en.reading, {
      prediction: `Before reading about ${context.title.toLowerCase()}, choose the purpose guiding ${participants} at ${setting}.`,
      gist: `Choose the summary that links the goal of ${goal} with the problem that ${complication}.`,
      detail: 'Order how the reading moves from context to difficulty and from difficulty to decision.',
      inference: `Complete the inference: given that ${complication}, what follows for the decision?`,
      transfer: 'Mediate the content for another person: summarize the decision and justify the next step.',
    });
    Object.assign(es.listening, {
      gist: `Escucha el intercambio de ${setting} y elige la postura que permite ${goal}.`,
      detail: `Identifica el dato oral que obliga a responder a esta dificultad: ${complication}.`,
      sequence: 'Ordena la negociación desde la primera propuesta hasta la comprobación final.',
      dictation: `Escucha de nuevo y recupera la formulación que permite ${goal}.`,
      repair: 'Explica cómo la persona aclara el desacuerdo y vuelve a la tarea.',
    });
    Object.assign(en.listening, {
      gist: `Listen to the exchange at ${setting} and choose the position that makes it possible to ${goal}.`,
      detail: `Identify the spoken detail that requires a response to this difficulty: ${complication}.`,
      sequence: 'Order the negotiation from the first proposal to the final check.',
      dictation: `Listen again and retrieve the wording that makes it possible to ${goal}.`,
      repair: 'Explain how the speaker clarifies the disagreement and returns to the task.',
    });
    Object.assign(es.production, {
      guided_production: `Redacta una propuesta para ${participants} que permita ${goal}; integra «${term.surface}» y responde a «${complication}».`,
      production: `Graba una intervención sostenida para ${participants} en ${setting}; defiende una acción y anticipa una objeción.`,
      transfer: 'Simula la interacción, negocia una diferencia y confirma una decisión verificable.',
    });
    Object.assign(en.production, {
      guided_production: `Draft a proposal for ${participants} that makes it possible to ${goal}; integrate “${term.surface}” and address “${complication}.”`,
      production: `Record a sustained contribution for ${participants} at ${setting}; defend one action and anticipate an objection.`,
      transfer: 'Simulate the interaction, negotiate a difference, and confirm a verifiable decision.',
    });
  }
  if (advanced) {
    Object.assign(es.discover, {
      context_synthesis: `Explica brevemente qué necesitan lograr ${participants} en ${setting} y qué relación social condiciona la respuesta.`,
    });
    Object.assign(en.discover, {
      context_synthesis: `Briefly explain what ${participants} need to achieve at ${setting} and which social relationship shapes the response.`,
    });
    Object.assign(es.reading, {
      prediction: `Antes de leer el documento de ${setting}, anticipa qué relación entre audiencia, propósito y registro será decisiva.`,
      gist: `Escribe una síntesis que conserve la tesis, la salvedad y la consecuencia para ${participants}.`,
      detail: 'Reconstruye la progresión argumentativa: evidencia, inferencia, objeción y conclusión acotada.',
      inference: `Completa la inferencia implícita que surge cuando ${complication}.`,
      transfer: `Media la tesis para una audiencia distinta sin borrar la salvedad ni la postura.`,
    });
    Object.assign(en.reading, {
      prediction: `Before reading the document from ${setting}, anticipate which relationship among audience, purpose, and register will matter most.`,
      gist: `Write a synthesis that preserves the thesis, qualification, and consequence for ${participants}.`,
      detail: 'Reconstruct the argumentative progression: evidence, inference, objection, and bounded conclusion.',
      inference: `Complete the implicit inference that emerges when ${complication}.`,
      transfer: 'Mediate the thesis for a different audience without erasing its qualification or stance.',
    });
    Object.assign(es.listening, {
      gist: `Escucha la intervención de ${setting} y escribe una síntesis que conserve postura, matiz y propósito.`,
      detail: `Identifica el cambio de énfasis que responde a «${complication}».`,
      sequence: 'Ordena cómo las personas encuadran la evidencia, negocian la interpretación y delimitan la conclusión.',
      dictation: `Escucha de nuevo y recupera la formulación precisa que permite ${goal}.`,
      repair: 'Explica cómo la reformulación protege la relación sin debilitar la conclusión.',
    });
    Object.assign(en.listening, {
      gist: `Listen to the contribution from ${setting} and write a synthesis that preserves stance, nuance, and purpose.`,
      detail: `Identify the shift in emphasis that responds to “${complication}.”`,
      sequence: 'Order how the speakers frame the evidence, negotiate its interpretation, and limit the conclusion.',
      dictation: `Listen again and retrieve the precise wording that makes it possible to ${goal}.`,
      repair: 'Explain how the reformulation protects the relationship without weakening the conclusion.',
    });
    Object.assign(es.production, {
      guided_production: `Redacta una intervención para ${participants}: sintetiza la evidencia, incorpora «${term.surface}» con precisión y delimita la conclusión.`,
      production: `Graba una intervención experta para ${setting}; responde a «${complication}», ajusta el registro y anticipa una réplica.`,
      transfer: 'Simula una negociación exigente: media dos interpretaciones, reformula una objeción y cierra con una decisión verificable.',
    });
    Object.assign(en.production, {
      guided_production: `Draft a contribution for ${participants}: synthesize the evidence, integrate “${term.surface}” precisely, and limit the conclusion.`,
      production: `Record an expert contribution for ${setting}; address “${complication},” adjust the register, and anticipate a response.`,
      transfer: 'Simulate a demanding negotiation: mediate two interpretations, reframe an objection, and close with a verifiable decision.',
    });
  }
  if (kind === 'mastery') {
    const transfer = masteryTransferScenario(language, context, term);
    const preA1 = String(context.level || '').toUpperCase() === 'A0';
    const masteryPrompts = language === 'es'
      ? {
        listening: preA1
          ? 'Escucha y elige qué hará la persona.'
          : advanced
            ? `Escucha el siguiente recurso —${transfer.channel}— y explica la acción acordada y su matiz.`
            : `Escucha el siguiente recurso —${transfer.channel}— y elige la acción acordada.`,
        reading: preA1
          ? 'Lee la nota nueva y elige el siguiente paso.'
          : advanced
            ? `Lee una nota nueva para ${transfer.audience} y sintetiza la decisión verificable sin perder la salvedad.`
            : `Lee una nota nueva para ${transfer.audience} e identifica la decisión verificable.`,
        grammar: preA1
          ? 'Completa la frase corta con la expresión que falta.'
          : `Completa la expresión que se debe recuperar cuando ${transfer.constraint}.`,
        speaking: preA1
          ? `Graba una frase corta para ${transfer.audience} con «${term.surface}».`
          : `Graba una respuesta espontánea para ${transfer.audience}; resuelve la nueva restricción sin copiar el modelo.`,
        writing: preA1
          ? `Escribe una frase corta para ${transfer.audience} con «${term.surface}».`
          : `Escribe un seguimiento nuevo para ${transfer.audience} con una acción y una comprobación.`,
      }
      : {
        listening: preA1
          ? 'Listen and choose what the speaker will do.'
          : advanced
            ? `Listen to the following ${transfer.channel} and explain the agreed action and its qualification.`
            : `Listen to the following ${transfer.channel} and choose the agreed action.`,
        reading: preA1
          ? 'Read the new note and choose the next step.'
          : advanced
            ? `Read a new note for ${transfer.audience} and synthesize the verifiable decision without losing its qualification.`
            : `Read a new note for ${transfer.audience} and identify the verifiable decision.`,
        grammar: preA1
          ? 'Complete the short sentence with the missing expression.'
          : `Complete the expression that must be retrieved when ${transfer.constraint}.`,
        speaking: preA1
          ? `Record one short sentence for ${transfer.audience} with “${term.surface}.”`
          : `Record an unrehearsed response for ${transfer.audience}; resolve the new constraint without copying the model.`,
        writing: preA1
          ? `Write one short sentence for ${transfer.audience} with “${term.surface}.”`
          : `Write a new follow-up for ${transfer.audience} with one action and one check.`,
      };
    const masteryPrompt = masteryPrompts[activity.skill];
    if (language !== 'es') return masteryPrompt;
    const register = spanishContentRegister(
      context.level,
      context.topicId,
      context.scenario[0],
      `lesson:${kind}`,
    );
    return spanishInstructionByRegister(masteryPrompt, register);
  }
  const dictionary = language === 'es' ? es : en;
  const roleKey = foundation
    && activity.type === 'fill_blank'
    && activity.evidenceRole === 'retrieval'
    ? 'cloze_retrieval'
    : activity.evidenceRole;
  const selectedPrompt = dictionary[kind]?.[roleKey]
    || (language === 'es'
      ? `Usa «${term.surface}» para completar la tarea.`
      : `Use “${term.surface}” to complete the task.`);
  if (activity.type === 'fill_blank') {
    // Every band shows the blanked authored sentence: it disambiguates the
    // retrieval task and keeps same-role rows distinct per term.
    const blanked = String(term.example || '').replace(
      new RegExp(escapedPattern(term.surface), 'iu'),
      '___',
    );
    return language === 'es'
      ? `${selectedPrompt} Frase: «${blanked}»`
      : `${selectedPrompt} Sentence: “${blanked}”`;
  }
  if (foundation && activity.type === 'listen' && activity.evidenceRole === 'recognition') {
    return language === 'es'
      ? `Escucha la pista de ${setting} y elige la expresión que se oye.`
      : `Listen to the cue from ${setting} and choose the expression you hear.`;
  }
  if (language !== 'es') return selectedPrompt;
  const register = spanishContentRegister(
    context.level,
    context.topicId,
    context.scenario[0],
    `lesson:${kind}`,
  );
  return spanishInstructionByRegister(selectedPrompt, register);
}

function lessonActivityHintSteps(
  language,
  activity,
  context,
  term,
  result,
  modelResponse,
  register,
) {
  const [, participants, goal] = context.scenario;
  const model = typeof modelResponse === 'string'
    ? modelResponse
    : JSON.stringify(modelResponse);
  void model;
  const audioStimulus = [result.audioText, result.sourceText]
    .filter(Boolean)
    .join(' ');
  const groundedAudioTerm = context.vocabulary.find((item) => (
    new RegExp(escapedPattern(item.surface), 'iu').test(audioStimulus)
  ));
  const audioTask = ['listen', 'dictation'].includes(activity.type);

  let strategic;
  if (audioTask) {
    strategic = language === 'es'
      ? `Piensa en quién habla, qué necesita y qué acción permite ${goal}.`
      : `Identify who is speaking, what they need, and which action allows them to ${goal}.`;
  } else if (activity.responseType === 'match') {
    strategic = language === 'es'
      ? 'Compara primero la función de cada expresión, sin depender solo de palabras parecidas.'
      : 'First compare the function of each expression; do not rely only on similar-looking words.';
  } else if (activity.responseType === 'sequence') {
    strategic = language === 'es'
      ? 'Busca la necesidad inicial, después la dificultad y por último la acción acordada.'
      : 'Find the initial need, then the difficulty, and finally the agreed action.';
  } else if (activity.responseType === 'audio_recording' || activity.responseType === 'long_text') {
    strategic = language === 'es'
      ? `Piensa en ${participants}, el propósito y la respuesta que debe provocar tu mensaje.`
      : `Think about ${participants}, the purpose, and the response your message should prompt.`;
  } else {
    strategic = language === 'es'
      ? `Piensa primero en el propósito comunicativo: ${goal}.`
      : `Think first about the communicative purpose: to ${goal}.`;
  }

  let partial;
  if (audioTask && groundedAudioTerm) {
    partial = language === 'es'
      ? `Escucha de nuevo el tramo que contiene «${groundedAudioTerm.surface}» y relaciónalo con la acción de la persona.`
      : `Listen again to the segment containing “${groundedAudioTerm.surface}” and connect it with the speaker's action.`;
  } else if (audioTask) {
    partial = language === 'es'
      ? 'Escucha de nuevo el cambio entre el problema y la decisión; la respuesta aparece en ese tramo.'
      : 'Listen again to the shift from the problem to the decision; the answer is in that segment.';
  } else if (activity.responseType === 'cloze') {
    const cue = String(term.surface || '').slice(0, Math.max(1, Math.ceil(String(term.surface || '').length / 3)));
    partial = language === 'es'
      ? `La expresión que falta comunica «${term.meaning}» y comienza por «${cue}…».`
      : `The missing expression communicates “${term.meaning}” and begins with “${cue}…”.`;
  } else {
    partial = language === 'es'
      ? `Busca una respuesta que conecte «${term.meaning}» con el propósito de la situación.`
      : `Look for a response that connects “${term.meaning}” with the purpose of the situation.`;
  }

  if (language === 'es') {
    strategic = spanishInstructionByRegister(strategic, register);
    partial = spanishInstructionByRegister(partial, register);
    const afterAttempt = spanishInstructionByRegister(
      'Envía tu intento y compara tu respuesta con la retroalimentación del modelo.',
      register,
    );
    return [strategic, partial, afterAttempt];
  }
  return [
    strategic,
    partial,
    'Submit your attempt, then compare your response with the model feedback.',
  ];
}

function shortStableHash(value) {
  return (typeof value === 'string' ? simpleHash(value) : `fnv-${Math.abs(Number(value) || 0)}`)
    .replace(/[^0-9a-f]/g, '')
    .padStart(8, '0')
    .slice(0, 8);
}

// Short single-voice stimuli (word-level listening, dictation, shadowing,
// read-alongs) get their own deterministic asset identity so a paid
// generation run can pre-record exactly what the exercise plays.
function stimulusAssetRef(language, topicId, audioText) {
  return `${language}-${topicId}-stimulus-${shortStableHash(`${language}:${audioText}`)}`;
}

function deterministicShuffle(values, seed) {
  return [...values]
    .map((value, position) => ({ value, position, rank: stableSelectionOffset(`${seed}:${value}`, 9973) + position * 0.001 }))
    .sort((left, right) => left.rank - right.rank)
    .map((item) => item.value);
}

const WORD_BANK_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'at', 'for', 'with',
  'is', 'are', 'was', 'were', 'be', 'they', 'their', 'we', 'our', 'it', 'its',
  'el', 'la', 'los', 'las', 'un', 'una', 'y', 'o', 'de', 'del', 'en', 'al',
  'que', 'por', 'para', 'con', 'es', 'son', 'su', 'sus',
]);

function bankWordsFromSentence(sentence) {
  return String(sentence || '')
    .replace(/[.,;:!?\u00bf\u00a1\u201c\u201d\u00ab\u00bb()]/gu, '')
    .split(/\s+/u)
    .filter(Boolean);
}

function bankDistractorWords(sentence, vocabulary, count, seed) {
  const inSentence = new Set(bankWordsFromSentence(sentence)
    .map((word) => word.toLocaleLowerCase()));
  const pool = [];
  for (const item of vocabulary) {
    for (const word of bankWordsFromSentence(item.example || '')) {
      const key = word.toLocaleLowerCase();
      if (inSentence.has(key) || WORD_BANK_STOPWORDS.has(key)) continue;
      if (word.length < 4) continue;
      pool.push(word);
    }
  }
  const unique = [...new Set(pool)];
  return deterministicShuffle(unique, seed).slice(0, count);
}

function purposeAnswerVariants(language, participants, setting, goal) {
  return language === 'es'
    ? [
      `${participants} están en ${setting} para ${goal}.`,
      `${participants} quieren ${goal} en ${setting}.`,
      `Su objetivo en ${setting} es ${goal}.`,
    ]
    : [
      `${participants} are at ${setting} to ${goal}.`,
      `${participants} want to ${goal} at ${setting}.`,
      `Their goal at ${setting} is to ${goal}.`,
    ];
}

function problemAnswerVariants(language, complication) {
  return language === 'es'
    ? [
      `La dificultad es que ${complication}.`,
      `El problema es que ${complication}.`,
      `Lo difícil es que ${complication}.`,
    ]
    : [
      `The difficulty is that ${complication}.`,
      `The problem is that ${complication}.`,
      `What makes it hard is that ${complication}.`,
    ];
}

function buildLessonActivity(
  language,
  kind,
  activity,
  index,
  context,
  readingOverrides,
  listeningOverrides,
) {
  const vocabulary = context.vocabulary;
  const defaultTermIndex = (
    index * 3 + COURSE_V3_LESSON_KINDS.indexOf(kind)
  ) % vocabulary.length;
  const retrievalVocabulary = Array.isArray(context.retrievalVocabulary)
    ? context.retrievalVocabulary
    : [];
  const masterySamplesAll = kind === 'mastery'
    && vocabulary.length > retrievalVocabulary.length;
  const term = masterySamplesAll
    ? vocabulary[(index * 2 + COURSE_V3_LESSON_KINDS.indexOf(kind)) % vocabulary.length]
    : retrievalVocabulary.length
      && ['vocabulary_form', 'production', 'mastery'].includes(kind)
      ? retrievalVocabulary[index % retrievalVocabulary.length]
      : vocabulary[defaultTermIndex];
  const termIndex = Math.max(0, vocabulary.indexOf(term));
  const alternatives = [
    vocabulary[(termIndex + 5) % vocabulary.length],
    vocabulary[(termIndex + 9) % vocabulary.length],
  ];
  const [setting, participants, goal, complication, outcome] = context.scenario;
  const authoredDetails = EN_ES_AUTHENTIC_DETAILS[context.topicId]?.[language] || [];
  const optionDetail = authoredDetails[(index + COURSE_V3_LESSON_KINDS.indexOf(kind))
    % Math.max(1, authoredDetails.length)]
    || (language === 'es' ? `la situación ocurre en ${setting}` : `the situation occurs at ${setting}`);
  let rawPrompt = activityPrompt(language, kind, activity, context, term);
  // Closed activities promoted to open written work need an open-form prompt.
  const promotedRoles = new Set(['prediction', 'gist', 'detail', 'collocation', 'guided_practice']);
  if (
    ['A1', 'A2'].includes(String(context.level || '').toUpperCase())
    && activity.type === 'short_text'
    && activity.responseType === 'short_text'
    && promotedRoles.has(activity.evidenceRole)
  ) {
    rawPrompt = language === 'es'
      ? {
        prediction: `Antes de leer, describe en una frase qué intentan hacer ${participants} en ${setting}.`,
        gist: `En una frase, indica el propósito principal: ¿qué necesitan hacer para ${goal}?`,
        detail: `En una frase, nombra la dificultad de esta situación.`,
        collocation: `Escribe un grupo de palabras natural que use «${term.surface}».`,
        guided_practice: `Escribe la expresión que falta: «${String(term.example || '').replace(
    new RegExp(escapedPattern(term.surface), 'iu'),
    '___',
  )}»`,
      }[activity.evidenceRole]
      : {
        prediction: `Before reading, describe in one sentence what ${participants} are trying to do at ${setting}.`,
        gist: `In one sentence, state the main purpose: what do they need to do to ${goal}?`,
        detail: 'In one sentence, name the difficulty in this situation.',
        collocation: `Write a natural word group that uses “${term.surface}”.`,
        guided_practice: `Write the missing expression to complete this sentence: “${String(term.example || '').replace(
    new RegExp(escapedPattern(term.surface), 'iu'),
    '___',
  )}”`,
      }[activity.evidenceRole];
  }
  const register = language === 'es'
    ? spanishContentRegister(
      context.level,
      context.topicId,
      setting,
      `lesson:${kind}`,
    )
    : undefined;
  const prompt = language === 'es'
    ? spanishInstructionByRegister(rawPrompt, register)
    : rawPrompt;
  const result = {
    type: activity.type,
    responseType: activity.responseType,
    prompt,
    skill: activity.skill,
    evidenceRole: activity.evidenceRole,
    activityMode: activity.activityMode,
    phase: ['production', 'mastery'].includes(kind)
      ? (index === 0 ? 'practise' : index === 1 ? 'transfer' : 'retrieve')
      : index === 0
        ? 'notice'
        : index >= 3
          ? (index === 3 ? 'transfer' : 'retrieve')
          : 'practise',
    scenarioId: context.scenarioVariantId || `${context.topicId}:core`,
    scenarioDomain: context.scenarioDomain || 'everyday',
    ...(term.isRecycled
      ? {
        recycledFrom: term.recycledFrom,
        conceptId: term.conceptId,
        reviewPrompt: term.recyclingPrompt,
      }
      : {}),
    ...(register ? { register } : {}),
  };

  let answer = term.surface;
  let modelResponse = term.example;
  const [detailA, detailB] = [0, 1].map((offset) => {
    const authored = EN_ES_AUTHENTIC_DETAILS[context.topicId]?.[language] || [];
    return authored[(index * 2 + offset) % Math.max(1, authored.length)] || '';
  });

  if (activity.type === 'multi_choice') {
    // Selecting every natural use of the term: both authored collocations are
    // correct, two collocations from neighbouring terms are the distractors.
    const correctOptions = [term.collocations[0], term.collocations[1] || term.collocations[0]];
    const wrongOptions = [
      alternatives[0].collocations[0],
      alternatives[1].collocations[1] || alternatives[1].collocations[0],
    ];
    result.options = deterministicShuffle(
      [...correctOptions, ...wrongOptions],
      `${context.topicId}:${kind}:${index}`,
    );
    answer = JSON.stringify(correctOptions);
    modelResponse = term.example;
  } else if (activity.type === 'word_bank') {
    const sentence = kind === 'reading'
      ? (detailA || term.example)
      : kind === 'mastery'
        ? masteryTransferScenario(language, context, term).decision
        : kind === 'listening'
          ? (language === 'es'
            ? `El problema es que ${complication}.`
            : `The problem is that ${complication}.`)
          : term.example;
    const words = bankWordsFromSentence(sentence);
    const distractors = bankDistractorWords(
      sentence,
      vocabulary,
      2,
      `${context.topicId}:${kind}:${index}`,
    );
    result.bankWords = deterministicShuffle(
      [...words, ...distractors],
      `${context.topicId}:${kind}:${index}:bank`,
    );
    result.correctOrder = words;
    result.sourceText = sentence;
    result.audioText = sentence;
    result.assetRef = stimulusAssetRef(language, context.topicId, sentence);
    answer = JSON.stringify(words);
    modelResponse = sentence;
  } else if (activity.type === 'sorting') {
    const actions = vocabulary.filter((item) => item.partOfSpeech === 'verb')
      .slice(index % 3, (index % 3) + 3);
    const things = vocabulary
      .filter((item) => ['noun', 'noun_phrase', 'adjective', 'adverb'].includes(item.partOfSpeech))
      .slice(index % 4, (index % 4) + 3);
    const groups = language === 'es'
      ? [
        { id: 'actions', label: 'Acciones (verbos)' },
        { id: 'things', label: 'Cosas y personas' },
      ]
      : [
        { id: 'actions', label: 'Actions (verbs)' },
        { id: 'things', label: 'Things and people' },
      ];
    const items = deterministicShuffle(
      [
        ...actions.map((item) => ({ text: item.surface, groupId: 'actions' })),
        ...things.map((item) => ({ text: item.surface, groupId: 'things' })),
      ],
      `${context.topicId}:${kind}:${index}:sort`,
    );
    result.sortGroups = groups;
    result.sortItems = items;
    answer = JSON.stringify({
      actions: actions.map((item) => item.surface),
      things: things.map((item) => item.surface),
    });
    modelResponse = answer;
  } else if (['listen_then_choose', 'listen_then_tap'].includes(activity.type)) {
    if (kind === 'reading') {
      // Listen-along: the stimulus is the authored reading itself, kept inside
      // the practice-audio character budget at a sentence boundary.
      const fullReading = readingOverrides['01']?.text || term.example;
      const readAlong = fullReading.length > 1100
        ? fullReading.slice(0, 1100).replace(/[^.!?¡¿]+$/u, '') || fullReading.slice(0, 1100)
        : fullReading;
      const details = EN_ES_AUTHENTIC_DETAILS[context.topicId]?.[language] || [];
      const present = details.filter((detail) => (
        detail && normalizedLexicalForm(readAlong).includes(normalizedLexicalForm(detail))
      ));
      const absent = details.filter((detail) => (
        detail && !normalizedLexicalForm(readAlong).includes(normalizedLexicalForm(detail))
      ));
      answer = present[0] || readAlong.split(/(?<=[.!?])\s+/)[0] || term.surface;
      result.options = [
        answer,
        absent[0] || alternatives[0].example,
        absent[1] || alternatives[1].example,
      ];
      result.audioText = readAlong;
      result.assetRef = stimulusAssetRef(language, context.topicId, readAlong);
      modelResponse = answer;
    } else {
      answer = term.surface;
      result.options = [term.surface, alternatives[0].surface, alternatives[1].surface];
      result.audioText = term.audioText || term.surface;
      result.assetRef = stimulusAssetRef(language, context.topicId, result.audioText);
      modelResponse = answer;
    }
  }

  if (!result.options && activity.responseType === 'single_choice') {
    const purposeAnswer = language === 'es'
      ? `${participants} necesitan ${goal}.`
      : `${participants} need to ${goal}.`;
    const problemAnswer = language === 'es'
      ? `La dificultad es que ${complication}.`
      : `The difficulty is that ${complication}.`;
    if (activity.evidenceRole === 'prediction') {
      const variants = purposeAnswerVariants(language, participants, setting, goal);
      answer = variants[0];
      result.acceptedAnswers = variants;
      result.options = [
        answer,
        language === 'es'
          ? `${participants} están en ${setting} para comprobar este dato: «${optionDetail}».`
          : `${participants} are at ${setting} to check this detail: “${optionDetail}”`,
        language === 'es'
          ? `${participants} están en ${setting} para revisar este resultado antes de iniciar la tarea: ${outcome}.`
          : `${participants} are at ${setting} to review this outcome before starting the task: ${outcome}.`,
      ];
    } else if (activity.evidenceRole === 'gist') {
      const variants = purposeAnswerVariants(language, participants, setting, goal);
      answer = variants[0];
      result.acceptedAnswers = variants;
      result.options = [
        answer,
        language === 'es'
          ? `El propósito principal es comprobar este dato: «${optionDetail}».`
          : `The main purpose is to check this detail: “${optionDetail}”`,
        language === 'es'
          ? `El propósito principal es explicar cómo se alcanzó este resultado: ${outcome}.`
          : `The main purpose is to explain how this outcome was reached: ${outcome}.`,
      ];
    } else if (activity.evidenceRole === 'detail') {
      const variants = problemAnswerVariants(language, complication);
      answer = variants[0];
      result.acceptedAnswers = variants;
      result.options = [
        answer,
        language === 'es'
          ? `La dificultad principal sería interpretar este dato: «${optionDetail}».`
          : `The main difficulty would be interpreting this detail: “${optionDetail}”`,
        language === 'es'
          ? `La dificultad principal sería verificar si ya se alcanzó este resultado: ${outcome}.`
          : `The main difficulty would be verifying whether this outcome was reached: ${outcome}.`,
      ];
    } else if (activity.evidenceRole === 'collocation') {
      answer = term.collocations[0];
      result.options = [
        answer,
        alternatives[0].collocations[0],
        alternatives[1].collocations[0],
      ];
    } else if (activity.evidenceRole === 'mastery') {
      answer = language === 'es' ? `El resultado es que ${outcome}.` : `The outcome is that ${outcome}.`;
      result.options = [
        answer,
        language === 'es'
          ? `La decisión provisional es volver a comprobar este dato: «${optionDetail}».`
          : `The provisional decision is to check this detail again: “${optionDetail}”`,
        language === 'es'
          ? `La decisión provisional es aplazar este resultado: ${outcome}.`
          : `The provisional decision is to defer this outcome: ${outcome}.`,
      ];
    } else {
      result.options = [answer, alternatives[0].surface, alternatives[1].surface];
      result.assetRef = `${language}-${context.topicId}-listening-01`;
    }
    modelResponse = answer;
  } else if (activity.responseType === 'match') {
    const pairs = vocabulary.slice(index, index + 4).map((item) => ({
      left: item.surface,
      right: item.meaning,
    }));
    result.pairs = pairs;
    answer = JSON.stringify(pairs.map((pair) => [pair.left, pair.right]));
    modelResponse = answer;
  } else if (activity.responseType === 'sequence') {
    const correctSequence = language === 'es'
      ? [`Necesitan ${goal}.`, `Descubren que ${complication}.`, `Finalmente, ${outcome}.`]
      : [`They need to ${goal}.`, `They discover that ${complication}.`, `Finally, ${outcome}.`];
    result.sequence = [correctSequence[2], correctSequence[0], correctSequence[1]];
    answer = JSON.stringify(correctSequence);
    modelResponse = correctSequence.join(' ');
  } else if (activity.responseType === 'cloze') {
    result.blankText = term.example.replace(
      new RegExp(escapedPattern(term.surface), 'iu'),
      '___',
    );
    answer = term.surface;
  } else if (activity.responseType === 'short_text' || activity.responseType === 'long_text') {
    if (activity.type === 'translate') {
      result.sourceText = term.meaning;
      result.audioText = term.meaning;
      result.assetRef = stimulusAssetRef(language, context.topicId, term.meaning);
      answer = term.surface;
      modelResponse = term.example;
    } else if (activity.type === 'dictation') {
      result.audioText = term.surface;
      result.assetRef = stimulusAssetRef(language, context.topicId, term.surface);
      answer = term.surface;
      modelResponse = term.surface;
    } else {
      result.sourceText = kind === 'reading'
        ? readingOverrides['02'].text
        : kind === 'listening'
          ? (language === 'es'
            ? `Situación: ${setting}. Problema: ${complication}.`
            : `Situation: ${setting}. Problem: ${complication}.`)
          : (language === 'es'
            ? `Situación: ${setting}. Objetivo: ${goal}.`
            : `Situation: ${setting}. Goal: ${goal}.`);
      answer = modelResponse;
    }
  } else if (activity.responseType === 'audio_recording') {
    const preA1Recording = String(context.level || '').toUpperCase() === 'A0';
    result.sourceText = language === 'es'
      ? `Situación: ${setting}. Objetivo: ${goal}.`
      : `Situation: ${setting}. Goal: ${goal}.`;
    if (activity.type === 'shadow') {
      // Shadowing repeats the model aloud: the model is the task, not a leak.
      result.publicTargetText = term.example;
      result.audioText = term.example;
      result.assetRef = stimulusAssetRef(language, context.topicId, term.example);
    } else {
      result.publicTargetText = preA1Recording && activity.type === 'speak' ? term.example : '';
      result.assetRef = `${language}-${context.topicId}-production-task`;
    }
    answer = term.example;
    modelResponse = language === 'es'
      ? `${term.example} Después respondo al problema y confirmo que ${outcome}.`
      : `${term.example} I then respond to the problem and confirm that ${outcome}.`;
  }
  if (kind === 'mastery') {
    const transfer = masteryTransferScenario(language, context, term);
    if (activity.skill === 'listening') {
      const preA1 = String(context.level || '').toUpperCase() === 'A0';
      result.audioText = language === 'es'
        ? (preA1
          ? `Necesitamos ${goal}. El problema: ${transfer.constraint}. ${transfer.decision}`
          : `Mensaje nuevo. Para ${transfer.audience}, el objetivo sigue siendo ${goal}, pero ${transfer.constraint}. La persona acuerda esta acción: ${transfer.decision}`)
        : (preA1
          ? `We need to ${goal}. The problem: ${transfer.constraint}. ${transfer.decision}`
          : `New message. For ${transfer.audience}, the goal is still to ${goal}, but ${transfer.constraint}. The speaker agrees to this action: ${transfer.decision}`);
      result.assetRef = stimulusAssetRef(language, context.topicId, result.audioText);
      answer = transfer.decision;
      if (activity.responseType === 'single_choice') {
        result.options = language === 'es'
          ? [
            answer,
            `Pedir a ${transfer.audience} que confirme «${term.surface}» antes de actuar.`,
            `Registrar que ${transfer.constraint} y trasladar la decisión a una revisión posterior.`,
          ]
          : [
            answer,
            `Ask ${transfer.audience} to confirm “${term.surface}” before acting.`,
            `Record that ${transfer.constraint} and move the decision to a later review.`,
          ];
      }
      modelResponse = answer;
    } else if (activity.skill === 'reading') {
      result.sourceText = language === 'es'
        ? `Nota nueva para ${transfer.audience}: «Necesitamos ${goal}, pero ${transfer.constraint}. La propuesta es: ${transfer.readingDecision}»`
        : `New note for ${transfer.audience}: “We need to ${goal}, but ${transfer.constraint}. The proposal is: ${transfer.readingDecision}”`;
      answer = transfer.readingDecision;
      if (activity.responseType === 'single_choice') {
        result.options = language === 'es'
          ? [
            answer,
            `Solicitar a ${transfer.audience} un ejemplo adicional de «${term.surface}» antes de decidir.`,
            `Documentar que ${transfer.constraint} y programar otra revisión sin asignar todavía la acción.`,
          ]
          : [
            answer,
            `Ask ${transfer.audience} for another example of “${term.surface}” before deciding.`,
            `Document that ${transfer.constraint} and schedule another review without assigning the action yet.`,
          ];
      }
      modelResponse = answer;
    } else if (activity.skill === 'grammar') {
      result.blankText = language === 'es'
        ? `La respuesta para ${transfer.audience} debe recuperar esta expresión: «___». Después debe resolver que ${transfer.constraint}.`
        : `The reply for ${transfer.audience} must retrieve this expression: “___”. It must then address the fact that ${transfer.constraint}.`;
      answer = term.surface;
      modelResponse = result.blankText.replace('___', term.surface);
    } else if (activity.skill === 'speaking') {
      const preA1 = String(context.level || '').toUpperCase() === 'A0';
      result.sourceText = language === 'es'
        ? (preA1
          ? `Situación nueva: ${transfer.audience} necesita ${goal}. Di una frase corta con «${term.surface}».`
          : `Variación oral inédita: ${transfer.audience} necesita ${goal}, pero ${transfer.constraint}. Adapta «${term.surface}», responde a la restricción y explica cómo comprobarás el resultado.`)
        : (preA1
          ? `New situation: ${transfer.audience} needs to ${goal}. Say one short sentence with “${term.surface}.”`
          : `Unseen speaking variation: ${transfer.audience} needs to ${goal}, but ${transfer.constraint}. Adapt “${term.surface}”, address the constraint, and explain how you will check the result.`);
      result.assetRef = `${language}-${context.topicId}-mastery-check`;
      result.publicTargetText = '';
      modelResponse = transfer.decision;
      answer = modelResponse;
    } else if (activity.skill === 'writing') {
      const preA1 = String(context.level || '').toUpperCase() === 'A0';
      result.sourceText = language === 'es'
        ? (preA1
          ? `Tarjeta nueva: escribe una frase corta para ${transfer.audience} con «${term.surface}».`
          : `Seguimiento escrito inédito: escribe a ${transfer.audience}. Explica cómo lograr ${goal} cuando ${transfer.constraint}, asigna una acción y establece una forma de verificarla.`)
        : (preA1
          ? `New card: write one short sentence for ${transfer.audience} with “${term.surface}.”`
          : `Unseen written follow-up: write to ${transfer.audience}. Explain how to ${goal} when ${transfer.constraint}, assign one action, and state how it will be verified.`);
      modelResponse = language === 'es'
        ? (preA1
          ? term.example
          : `Explico la nueva restricción, propongo cómo ${goal}, asigno el siguiente paso y establezco una comprobación concreta.`)
        : (preA1
          ? term.example
          : `I explain the new constraint, propose how to ${goal}, assign the next step, and set one concrete check.`);
      answer = modelResponse;
    }
  }
  if (['listen', 'dictation'].includes(activity.type) && !result.assetRef) {
    const listeningOrdinal = kind === 'mastery' ? '02' : '01';
    const dialogueText = listeningOverrides[listeningOrdinal]?.audioText || '';
    if (!result.audioText && dialogueText) {
      result.assetRef = `${language}-${context.topicId}-listening-${listeningOrdinal}`;
    } else {
      result.assetRef = stimulusAssetRef(
        language,
        context.topicId,
        result.audioText || term.surface,
      );
    }
  }
  if (activity.type === 'dictation') {
    result.audioText = term.surface;
  } else if (
    activity.type === 'listen'
    && activity.responseType === 'single_choice'
    && (
      activity.evidenceRole === 'sound_discrimination'
      || activity.evidenceRole === 'recognition'
      || (kind === 'vocabulary_form' && activity.evidenceRole === 'retrieval')
    )
  ) {
    result.audioText = term.audioText || term.surface;
    result.assetRef = stimulusAssetRef(language, context.topicId, result.audioText);
  } else if (activity.type === 'listen' && !result.audioText) {
    const listeningOrdinal = kind === 'mastery' ? '02' : '01';
    result.audioText = listeningOverrides[listeningOrdinal]?.audioText || term.surface;
  }
  if (
    language === 'es'
    && typeof result.sourceText === 'string'
    && (
      activity.responseType === 'audio_recording'
      || (kind === 'mastery' && activity.skill === 'writing')
    )
  ) {
    result.sourceText = spanishInstructionByRegister(result.sourceText, register);
  }
  if (Array.isArray(result.options) && result.options.length > 1) {
    const topicOffset = stableSelectionOffset(context.topicId, result.options.length);
    const rotation = (
      topicOffset + COURSE_V3_LESSON_KINDS.indexOf(kind) * 2 + index
    ) % result.options.length;
    result.options = [
      ...result.options.slice(rotation),
      ...result.options.slice(0, rotation),
    ];
  }
  result.hintSteps = lessonActivityHintSteps(
    language,
    activity,
    context,
    term,
    result,
    modelResponse,
    register,
  );

  return {
    ...result,
    assessment: assessment(
      language,
      answer,
      modelResponse,
      language === 'es'
        ? `${activity.skill}, ${activity.evidenceRole} y adecuación al nivel`
        : `${activity.skill}, ${activity.evidenceRole}, and level-appropriate communication`,
    ),
  };
}

function scenarioGenreCategory(setting, topicId) {
  const value = normalizedLexicalForm(`${setting} ${topicId}`);
  if (/(podcast|newsroom|editorial|research|article|profile|media|redaccion|investigacion|perfil|traduccion|localization)/u.test(value)) {
    return 'media';
  }
  if (/(debate|forum|town hall|committee|policy|public|foro|municipal|politica)/u.test(value)) {
    return 'public';
  }
  if (/(meeting|project|contract|review|supplier|stakeholder|team|work|reunion|proyecto|contrato|proveedor|equipo|profesional)/u.test(value)) {
    return 'professional';
  }
  if (/(desk|counter|clinic|airport|station|hotel|post office|cafe|market|metro|pharmacy|ventanilla|clinica|aeropuerto|estacion|hotel|correos|cafeteria|mercado|farmacia)/u.test(value)) {
    return 'service';
  }
  if (/(class|course|lesson|clase|curso)/u.test(value)) return 'learning';
  return 'social';
}

function authoredScenarioDomain(setting, topicId) {
  return {
    service: 'everyday',
    social: 'social',
    public: 'community',
    learning: 'everyday',
    professional: 'professional',
    media: 'media',
  }[scenarioGenreCategory(setting, topicId)] || 'everyday';
}

function chapterScenarioVariants(language, level, topic, localized) {
  const core = {
    id: `${topic.topicId}:core`,
    domain: authoredScenarioDomain(localized.scenario[0], topic.topicId),
    scenario: [...localized.scenario],
  };
  if (!['B1', 'B2', 'C1', 'C2'].includes(level)) return [core];
  const [, , goal, complication, outcome] = localized.scenario;
  const topicLabel = localized.title.toLowerCase();
  const everyday = language === 'es'
    ? [
      `una conversación cotidiana sobre ${topicLabel}`,
      'dos personas adultas que deben tomar una decisión práctica',
      goal,
      complication,
      outcome,
    ]
    : [
      `an everyday conversation about ${topicLabel}`,
      'two adults making a practical decision',
      goal,
      complication,
      outcome,
    ];
  const community = language === 'es'
    ? [
      `un intercambio comunitario sobre ${topicLabel}`,
      'una residente y una persona organizadora local',
      goal,
      complication,
      outcome,
    ]
    : [
      `a community exchange about ${topicLabel}`,
      'a resident and a local organizer',
      goal,
      complication,
      outcome,
    ];
  return [
    core,
    { id: `${topic.topicId}:everyday-transfer`, domain: 'everyday', scenario: everyday },
    { id: `${topic.topicId}:community-transfer`, domain: 'community', scenario: community },
  ];
}

function chapterContentGenres(language, level, topicId, setting) {
  const tier = ['A0', 'A1'].includes(level)
    ? 'beginner'
    : ['A2', 'B1'].includes(level)
      ? 'independent'
      : 'advanced';
  const category = scenarioGenreCategory(setting, topicId);
  // Real document and recording genres a learner actually meets, qualified by
  // the chapter's social world so titles stay concrete rather than generic.
  const GENRES = {
    beginner: {
      en: {
        reading: ['personal email', 'handwritten note', 'public sign', 'chat message'],
        listening: ['service counter exchange', 'voice message', 'public announcement', 'short phone call'],
      },
      es: {
        reading: ['correo personal', 'nota manuscrita', 'letrero público', 'mensaje de chat'],
        listening: ['interacción en el mostrador', 'mensaje de voz', 'anuncio público', 'llamada breve'],
      },
    },
    independent: {
      en: {
        reading: ['event announcement', 'customer review', 'community newsletter note', 'text message thread'],
        listening: ['voicemail', 'podcast excerpt', 'local radio spot', 'conversation between neighbours'],
      },
      es: {
        reading: ['anuncio de evento', 'reseña de cliente', 'nota de boletín comunitario', 'hilo de mensajes'],
        listening: ['buzón de voz', 'fragmento de pódcast', 'cuña de radio local', 'conversación entre vecinos'],
      },
    },
    advanced: {
      en: {
        reading: ['briefing transcript', 'interview excerpt', 'project synthesis memo', 'critical review'],
        listening: ['recorded briefing', 'panel discussion excerpt', 'interview excerpt', 'critical debrief'],
      },
      es: {
        reading: ['transcripción de informe', 'fragmento de entrevista', 'memorando de síntesis', 'reseña crítica'],
        listening: ['informe grabado', 'fragmento de mesa redonda', 'fragmento de entrevista', 'debrief crítico'],
      },
    },
  };
  const table = GENRES[tier][language];
  // Upper tiers author two assets per chapter; rotating the genre table by
  // topic keeps each pack's catalogue genre-rich instead of repetitive.
  if (tier === 'advanced') {
    const fnvOffset = (value, length) => {
      let hash = 2166136261;
      for (const character of String(value || '')) {
        hash ^= character.codePointAt(0);
        hash = Math.imul(hash, 16777619);
      }
      return length ? (hash >>> 0) % length : 0;
    };
    const offset = fnvOffset(`${language}:${topicId}:genres`, 4);
    const rotate = (values) => [...values.slice(offset), ...values.slice(0, offset)];
    table.reading = rotate(table.reading);
    table.listening = rotate(table.listening);
  }
  const professionalFlavour = category === 'professional'
    ? (language === 'es'
      ? { reading: ['correo de equipo', 'acta breve de reunión'], listening: ['interacción de reunión', 'nota de voz de trabajo'] }
      : { reading: ['team email', 'short meeting note'], listening: ['team meeting exchange', 'work voice note'] })
    : null;
  const reading = professionalFlavour
    ? [...professionalFlavour.reading, ...table.reading.slice(2)]
    : table.reading;
  const listening = professionalFlavour
    ? [...professionalFlavour.listening, ...table.listening.slice(2)]
    : table.listening;
  return { reading, listening };
}

function buildChapterOverride(language, level, topic, authoring = {}) {
  const localized = authoring.localized || localizedTopic(language, level, topic);
  const vocabulary = authoring.vocabulary || chapterVocabulary(language, level, topic, localized);
  const retrievalVocabulary = authoring.retrievalVocabulary || [];
  const scenarioVariants = chapterScenarioVariants(language, level, topic, localized);
  const lexicalRecycling = authoring.lexicalRecycling || {
    targetRatio: 0.25,
    actualRatio: 0.25,
    recycledCount: 0,
    totalCount: vocabulary.length,
    items: [],
  };
  const context = {
    ...localized,
    level,
    topicId: topic.topicId,
    vocabulary,
    retrievalVocabulary,
    scenarioVariants,
  };
  const listeningBounds = COURSE_V3_LISTENING_BOUNDS[level];
  const readingOverrides = {};
  const listeningOverrides = {};
  const contentGenres = chapterContentGenres(
    language,
    level,
    topic.topicId,
    localized.scenario[0],
  );

  const foundationAssets = ['A0', 'A1', 'A2'].includes(level);
  const assetCount = foundationAssets ? 4 : 2;
  const LISTENING_DURATION_SPREAD = foundationAssets
    ? [0.15, 0.45, 0.7, 0.92]
    : [0.3, 0.62];
  for (let index = 0; index < assetCount; index += 1) {
    const ordinal = String(index + 1).padStart(2, '0');
    const readingRegister = language === 'es'
      ? spanishContentRegister(
        level,
        topic.topicId,
        localized.scenario[0],
        `reading:${ordinal}`,
      )
      : undefined;
    const readingId = `${language}-${topic.topicId}-reading-${ordinal}`;
    const advancedReading = EN_ES_AUTHENTIC_READINGS_ADVANCED[topic.topicId]
      ?.[language]?.[index];
    const foundationText = EN_ES_AUTHENTIC_READINGS_FOUNDATION[topic.topicId]
      ?.[language]?.[index];
    const authoredReading = advancedReading || (
      foundationText
        ? {
          title: `${localized.title}: ${contentGenres.reading[index]}`,
          genre: contentGenres.reading[index],
          purpose: localized.scenario[2],
          text: foundationText,
        }
        : undefined
    );
    if (!authoredReading?.text) {
      throw new TypeError(`Missing static reading for ${language}:${level}:${topic.topicId}:${ordinal}`);
    }
    const text = authoredReading.text;
    readingOverrides[ordinal] = {
      title: authoredReading.title,
      text,
      genre: authoredReading.genre,
      purpose: authoredReading.purpose,
      ...(readingRegister ? { register: readingRegister } : {}),
      provenance: provenance(`${readingId}:text`),
      comprehension: comprehension(
        language,
        readingId,
        context,
        vocabulary,
        'reading',
        index,
        { title: authoredReading.title, sourceText: text },
      ),
      review: cloneReview(),
    };

    const listeningId = `${language}-${topic.topicId}-listening-${ordinal}`;
    const listeningRegister = language === 'es'
      ? spanishContentRegister(
        level,
        topic.topicId,
        localized.scenario[0],
        `listening:${ordinal}`,
      )
      : undefined;
    const durationSeconds = Math.round(
      listeningBounds.minSeconds
        + (listeningBounds.maxSeconds - listeningBounds.minSeconds)
          * LISTENING_DURATION_SPREAD[index],
    );
    const transcript = (
      EN_ES_AUTHENTIC_LISTENINGS_ADVANCED[topic.topicId]?.[language]?.[index]
      || EN_ES_AUTHENTIC_LISTENINGS_FOUNDATION[topic.topicId]?.[language]?.[index]
    );
    if (!transcript) {
      throw new TypeError(`Missing static listening for ${language}:${level}:${topic.topicId}:${ordinal}`);
    }
    const transcriptHash = simpleHash(transcript);
    const dialogue = structuredDialogueFromTranscript(transcript, { language });
    const spokenText = spokenTextFromTurns(dialogue.turns);
    const audioTextHash = simpleHash(spokenText);
    const audioProduction = {
      ...buildCourseAudioPlan({
        id: listeningId,
        language,
        dialogue,
        transcriptHash,
      }),
      chunkPlan: planCourseAudioChunks(dialogue),
    };
    listeningOverrides[ordinal] = {
      title: `${localized.title}: ${contentGenres.listening[index]}`,
      transcript,
      audioText: spokenText,
      spokenText,
      dialogue,
      audioProduction,
      audioReview: {
        schema: 'CourseAudioReviewV1',
        status: 'not_generated',
        generatedAssetVersion: null,
        reviewedBy: null,
        reviewedAt: null,
      },
      durationSeconds,
      ...(listeningRegister ? { register: listeningRegister } : {}),
      provenance: provenance(`${listeningId}:script`),
      transcriptAlignment: {
        schema: 'TranscriptPreparationV3',
        status: 'script_parsed',
        contentVersion: COURSE_V3_CONTENT_VERSION,
        checkedBy: 'HablaYa automated dialogue parser; generated audio not yet verified',
        transcriptHash,
        audioTextHash,
        chunkCount: audioProduction.chunkPlan.chunks.length,
      },
      comprehension: comprehension(
        language,
        listeningId,
        context,
        vocabulary,
        'listening',
        index,
        {
          title: `${localized.title}: ${contentGenres.listening[index]}`,
          sourceText: transcript,
        },
      ),
      review: cloneReview(),
    };
  }

  const lessonOverrides = {};
  for (const kind of COURSE_V3_LESSON_KINDS) {
    const lessonCopy = LESSON_COPY[language][kind];
    const activities = lessonActivityBlueprints(level)[kind];
    const transferScenario = ['reading', 'production'].includes(kind)
      ? scenarioVariants[1]
      : ['listening', 'mastery'].includes(kind)
        ? scenarioVariants[2]
        : scenarioVariants[0];
    const lessonContext = {
      ...context,
      scenario: transferScenario?.scenario || localized.scenario,
      scenarioVariantId: transferScenario?.id || `${topic.topicId}:core`,
      scenarioDomain: transferScenario?.domain || scenarioVariants[0].domain,
    };
    const lessonRegister = language === 'es'
      ? spanishContentRegister(
        level,
        topic.topicId,
        localized.scenario[0],
        `lesson:${kind}`,
      )
      : undefined;
    lessonOverrides[kind] = {
      title: language === 'es'
        ? spanishInstructionByRegister(lessonCopy[0], lessonRegister)
        : lessonCopy[0],
      description: language === 'es'
        ? spanishInstructionByRegister(`${lessonCopy[1]} ${localized.canDo[0]}`, lessonRegister)
        : `${lessonCopy[1]} ${localized.canDo[0]}`,
      ...(lessonRegister ? { register: lessonRegister } : {}),
      provenance: provenance(`${language}:${level}:${topic.topicId}:lesson:${kind}`),
      review: cloneReview(),
      exerciseKinds: activities.map((activity) => activity.type),
      exercises: Object.fromEntries(activities.map((activity, index) => {
        const ordinal = String(index + 1).padStart(2, '0');
        return [ordinal, buildLessonActivity(
          language,
          kind,
          activity,
          index,
          lessonContext,
          readingOverrides,
          listeningOverrides,
        )];
      })),
    };
  }

  const chapterRegister = language === 'es'
    ? spanishContentRegister(level, topic.topicId, localized.scenario[0], 'chapter')
    : undefined;
  const productionRegister = language === 'es'
    ? spanishContentRegister(level, topic.topicId, localized.scenario[0], 'production')
    : undefined;
  const masteryRegister = language === 'es'
    ? spanishContentRegister(level, topic.topicId, localized.scenario[0], 'mastery')
    : undefined;
  const registerPolicy = language === 'es'
    ? SPANISH_REGISTER_POLICY[topic.topicId]
    : undefined;
  const [productionSetting, productionParticipants, productionGoal, productionComplication,
    productionOutcome] = scenarioVariants[1]?.scenario || localized.scenario;
  const [masterySetting, masteryParticipants, masteryGoal, masteryComplication,
    masteryOutcome] = scenarioVariants[2]?.scenario || localized.scenario;
  const preA1Production = level === 'A0';
  const spanishRequest = productionRegister === 'tú'
    ? '¿Puedes ayudarme a comprobarlo?'
    : productionRegister === 'voseo'
      ? '¿Podés ayudarme a comprobarlo?'
      : '¿Puede ayudarme a comprobarlo?';
  const productionModel = language === 'es'
    ? (preA1Production
      ? `Hola. Necesitamos ${productionGoal}. Hay un problema: ${productionComplication}. ${spanishRequest} Después, ${productionOutcome}.`
      : `Buenos días. En ${productionSetting} necesitamos ${productionGoal}. Como ${productionComplication}, propongo comprobar el dato con ${productionParticipants} y confirmar el siguiente paso. Así, ${productionOutcome}.`)
    : (preA1Production
      ? `Hello. We need to ${productionGoal}. There is a problem: ${productionComplication}. Can you help me check it? Then ${productionOutcome}.`
      : `Hello. At ${productionSetting}, we need to ${productionGoal}. Because ${productionComplication}, I suggest checking the detail with ${productionParticipants} and confirming the next step. This way, ${productionOutcome}.`);
  const masteryModel = language === 'es'
    ? (preA1Production
      ? `Por favor, confirme el dato. Necesitamos ${masteryGoal}. Si está correcto, ${masteryOutcome}.`
      : `Antes de decidir en ${masterySetting}, confirmaré con ${masteryParticipants} por qué ${masteryComplication}. Después propondré una acción concreta para ${masteryGoal} y comprobaremos si ${masteryOutcome}.`)
    : (preA1Production
      ? `Please confirm the detail. We need to ${masteryGoal}. If it is correct, ${masteryOutcome}.`
      : `Before deciding at ${masterySetting}, I will confirm with ${masteryParticipants} why ${masteryComplication}. Then I will propose one concrete action to ${masteryGoal} and we will check whether ${masteryOutcome}.`);
  const grammarInstruction = language === 'es'
    ? spanishInstructionByRegister(
      `Observa cómo ${localized.grammarFocus.join(' y ')} organizan ${localized.title.toLowerCase()} en ${localized.scenario[0]}. Practica con un modelo breve, compara dos alternativas y reformula sin cambiar el propósito: ${localized.scenario[2]}.`,
      chapterRegister,
    )
    : `Notice how ${localized.grammarFocus.join(' and ')} organize ${localized.title.toLowerCase()} at ${localized.scenario[0]}. Practise with a short model, compare two alternatives, and reformulate without changing the purpose: ${localized.scenario[2]}.`;
  const pronunciationInstruction = language === 'es'
    ? spanishInstructionByRegister(
      `Escucha ${localized.pronunciationFocus.join(' y ')} en una intervención de ${localized.scenario[0]}. Grábate al intentar ${localized.scenario[2]}, compara un grupo fónico completo y corrige un solo contraste cada vez.`,
      chapterRegister,
    )
    : `Listen for ${localized.pronunciationFocus.join(' and ')} in an utterance from ${localized.scenario[0]}. Record yourself while trying to ${localized.scenario[2]}, compare one complete thought group, and correct one contrast at a time.`;
  const cultureInstruction = language === 'es'
    ? spanishInstructionByRegister(
      `Compara ${localized.cultureFocus.join(' y ')} al hablar con ${localized.scenario[1]} en ${localized.scenario[0]}. Contrasta ${registerPolicy.default} con ${registerPolicy.contrasts.join(' y ')} cuando cambie la relación. Adapta la distancia, el turno y la petición al propósito de ${localized.scenario[2]} sin presentar una sola variedad como la única correcta.`,
      chapterRegister,
    )
    : `Compare ${localized.cultureFocus.join(' and ')} when speaking with ${localized.scenario[1]} at ${localized.scenario[0]}. Adapt distance, turn-taking, and the request to support this communicative goal: ${localized.scenario[2]}. Do not treat one variety as the only correct form.`;

  const stimulusAudio = [];
  const stimulusSeen = new Set();
  for (const lesson of Object.values(lessonOverrides)) {
    for (const exercise of Object.values(lesson.exercises || {})) {
      const ref = String(exercise.assetRef || '');
      const text = String(exercise.audioText || '');
      if (!ref.endsWith('-stimulus') && !/-stimulus-/.test(ref)) continue;
      if (!text || stimulusSeen.has(ref)) continue;
      stimulusSeen.add(ref);
      stimulusAudio.push({
        id: ref,
        language,
        level,
        chapterId: topic.topicId,
        kind: 'stimulus',
        audioText: text,
        audioReview: {
          schema: 'CourseAudioReviewV1',
          status: 'not_generated',
          generatedAssetVersion: null,
          reviewedBy: null,
          reviewedAt: null,
        },
        provenance: provenance(`${ref}:stimulus`),
      });
    }
  }

  return {
    ...localized,
    scenarioDomain: scenarioVariants[0].domain,
    scenarioVariants,
    lexicalRecycling,
    stimulusAudio,
    ...(chapterRegister ? { register: chapterRegister } : {}),
    ...(registerPolicy
      ? {
        registerPolicy: {
          default: registerPolicy.default,
          contrasts: [...registerPolicy.contrasts],
          rationale: registerPolicy.rationale,
        },
      }
      : {}),
    grammarInstruction,
    pronunciationInstruction,
    cultureInstruction,
    provenance: provenance(`${language}:${level}:${topic.topicId}:chapter`),
    review: cloneReview(),
    vocabulary: Object.fromEntries(vocabulary.map((item, index) => {
      const { nativeGloss: _nativeGloss, ...learnerItem } = item;
      return [
        String(index + 1).padStart(2, '0'),
        {
          ...learnerItem,
          review: cloneReview(),
        },
      ];
    })),
    readings: readingOverrides,
    listenings: listeningOverrides,
    productionTask: {
      ...(productionRegister ? { register: productionRegister } : {}),
      speakingPrompt: language === 'es'
        ? spanishInstructionByRegister(
          preA1Production
            ? `Habla con ${productionParticipants} en ${productionSetting}: di qué necesitas, explica el problema y confirma el siguiente paso.`
            : `En ${productionSetting}, habla con ${productionParticipants} para ${productionGoal}; responde a esta dificultad —${productionComplication}— y cierra con una acción verificable. Resultado esperado: ${capitalizeLexicalForm(productionOutcome)}.`,
          productionRegister,
        )
        : (preA1Production
          ? `Speak to ${productionParticipants} at ${productionSetting}: say what you need, explain the problem, and confirm the next step.`
          : `At ${productionSetting}, speak to ${productionParticipants} to ${productionGoal}; address this difficulty—${productionComplication}—and close with the step that will lead to this outcome: ${productionOutcome}.`),
      writingPrompt: language === 'es'
        ? spanishInstructionByRegister(
          preA1Production
            ? `Escribe un mensaje breve para ${productionParticipants}: di qué necesitas y pide una comprobación.`
            : `Escribe el mensaje que ${productionParticipants} necesitan en ${productionSetting} para ${productionGoal}; incluye una respuesta a «${productionComplication}» y una forma de comprobar el resultado.`,
          productionRegister,
        )
        : (preA1Production
          ? `Write a short message to ${productionParticipants}: say what you need and ask for one check.`
          : `Write the message ${productionParticipants} need at ${productionSetting} to ${productionGoal}; address “${productionComplication}” and include a way to verify the result.`),
      interactionPrompt: language === 'es'
        ? spanishInstructionByRegister(
          `Representa el intercambio con ${productionParticipants}: responde al problema, pide una aclaración y confirma quién hará qué. Resultado esperado: ${capitalizeLexicalForm(productionOutcome)}.`,
          productionRegister,
        )
        : `Roleplay the exchange with ${productionParticipants}: respond to the problem, ask for clarification, and confirm who will do what so that ${productionOutcome}.`,
      provenance: provenance(`${language}:${level}:${topic.topicId}:production`),
      assessment: assessment(
        language,
        productionModel,
        productionModel,
        language === 'es' ? 'cumplimiento, claridad, interacción y adecuación' : 'task completion, clarity, interaction, and appropriateness',
      ),
    },
    masteryCheck: {
      ...(masteryRegister ? { register: masteryRegister } : {}),
      provenance: provenance(`${language}:${level}:${topic.topicId}:mastery`),
      assessment: assessment(
        language,
        masteryModel,
        masteryModel,
        language === 'es' ? 'integración de lectura, escucha, habla y escritura' : 'integration of reading, listening, speaking, and writing',
      ),
    },
    lessons: lessonOverrides,
  };
}

function applyAdvancedProductionModels(chapter, language, level, topicId) {
  if (!['B1', 'B2', 'C1', 'C2'].includes(level)) return chapter;
  const authored = (language === 'en' ? ADVANCED_ENGLISH_MODELS : ADVANCED_SPANISH_MODELS)[topicId];
  if (!authored) return chapter;
  const spanish = language === 'es';
  const levelCriteria = spanish ? {
    B1: 'Priorice una secuencia comprensible o una razón clara con frases conectadas; no exija una precisión sin errores.',
    B2: 'Valore una postura clara, detalles pertinentes y una condición, concesión u objeción cuando la tarea lo requiera.',
    C1: 'Valore una respuesta bien organizada, un registro adecuado a la relación y límites claros entre pruebas e interpretación.',
    C2: 'Valore distinciones semánticas precisas, reformulación natural y control de los matices y efectos sobre el público, sin añadir afirmaciones no sustentadas.',
  } : {
    B1: 'Prioritize a comprehensible sequence or clear reason in connected sentences; do not require error-free accuracy.',
    B2: 'Look for a clear position, relevant supporting details and a condition, concession or objection where the task calls for one.',
    C1: 'Look for a well-organized response, register appropriate to the relationship and clear boundaries between evidence and interpretation.',
    C2: 'Look for precise semantic distinctions, natural reformulation and control of implications and audience effects without unsupported claims.',
  };
  const rubric = spanish
    ? `Valore una respuesta pertinente y comprensible al nivel ${level}: debe usar los datos de la situación, responder a la dificultad y mantener el registro adecuado. ${levelCriteria[level]} El modelo ilustra una respuesta posible; acepte formulaciones y decisiones distintas si se justifican con los datos. No exija repetirlo ni inventar pruebas.`
    : `Assess a relevant, understandable ${level} response that uses the supplied facts, addresses the difficulty and fits the audience. ${levelCriteria[level]} The model illustrates one possible response; accept different wording and decisions when supported by the facts. Do not require repetition of the model or invented evidence.`;
  const taskPrompt = (base, skill, register, variant = '') => {
    const lead = spanish
      ? skill === 'writing'
        ? (variant === 'extended' ? 'Prepare una respuesta escrita más desarrollada.' : 'Prepare una respuesta escrita.')
        : skill === 'interaction'
          ? 'Interprete el papel y responda a la otra persona.'
          : (variant === 'personal' ? 'Prepare una respuesta oral con ejemplos propios.' : 'Prepare una respuesta oral.')
      : skill === 'writing'
        ? (variant === 'extended' ? 'Prepare an extended written response.' : 'Prepare a written response.')
        : skill === 'interaction'
          ? 'Take the role of the speaker and respond to your partner.'
          : (variant === 'personal' ? 'Prepare an oral response with your own examples.' : 'Prepare an oral response.');
    const adaptedLead = !spanish || register === 'usted' ? lead
      : register === 'voseo' ? lead.replace('Prepare', 'Prepará').replace('Interprete', 'Interpretá').replace('responda', 'respondé')
        : lead.replace('Prepare', 'Prepara').replace('Interprete', 'Interpreta').replace('responda', 'responde');
    const modalityNeutralTask = spanish ? base : base.replace(/\bWrite\b/g, 'Prepare');
    return `${adaptedLead} ${modalityNeutralTask}`;
  };
  const modelAssessment = (assessment, model) => ({ ...assessment, answer: model, acceptedAnswers: [model], modelResponse: model, rubric });
  chapter.productionTask.speakingPrompt = taskPrompt(authored.productionPrompt, 'speaking', chapter.productionTask.register);
  chapter.productionTask.writingPrompt = taskPrompt(authored.productionPrompt, 'writing', chapter.productionTask.register);
  chapter.productionTask.interactionPrompt = taskPrompt(authored.productionPrompt, 'interaction', chapter.productionTask.register);
  chapter.productionTask.assessment = modelAssessment(chapter.productionTask.assessment, authored.production);
  chapter.masteryCheck.assessment = modelAssessment(chapter.masteryCheck.assessment, authored.mastery);
  for (const kind of ['production', 'mastery']) {
    const lesson = chapter.lessons[kind];
    const scenario = kind === 'mastery' ? authored.masteryPrompt : authored.productionPrompt;
    const model = kind === 'mastery' ? authored.mastery : authored.production;
    for (const exercise of Object.values(lesson?.exercises || {})) {
      if (!['speaking', 'interaction', 'writing'].includes(exercise.skill)) continue;
      if (!['audio_recording', 'short_text', 'long_text'].includes(exercise.responseType)) continue;
      // The API keeps activity prompts to 240 characters. The complete task
      // belongs in the separately rendered 500-character scenario field.
      const situationLabel = spanish
        ? kind === 'mastery' ? 'Caso nuevo' : 'Caso guiado'
        : kind === 'mastery' ? 'New situation' : 'Practice situation';
      // The second speaking row personalizes and the freestanding long-form
      // writing row extends; distinct leads keep every productive prompt
      // unique without touching the original guided rows.
      const leadVariant = exercise.skill === 'speaking' && exercise.evidenceRole === 'personalization'
        ? 'personal'
        : exercise.skill === 'writing' && exercise.type === 'long_text'
          && exercise.evidenceRole !== 'mastery' ? 'extended' : '';
      exercise.prompt = taskPrompt(
        `${situationLabel}: ${chapter.title}.`,
        exercise.skill,
        lesson.register,
        leadVariant,
      );
      exercise.sourceText = scenario;
      exercise.publicTargetText = '';
      exercise.assessment = modelAssessment(exercise.assessment, model);
      exercise.hintSteps = [
        spanish ? spanishInstructionByRegister('Identifica los datos confirmados y la dificultad principal.', lesson.register) : 'Identify the facts you can support and the difficulty you need to address.',
        spanish ? spanishInstructionByRegister('Relaciona la propuesta con esos datos. Distingue lo confirmado de lo que sigue incierto.', lesson.register) : 'Connect your response to those facts. Distinguish what is established from what remains uncertain.',
        `${spanish ? 'Modelo después del intento' : 'After attempting, compare with this model'}: ${model}`,
      ];
    }
  }
  return chapter;
}

function buildLanguageOverrides(language, recyclingPlans, { authorPlans = false } = {}) {
  const priorChapters = [];
  const levels = {};
  for (const level of HABLAYA_LEVELS) {
    const chapters = {};
    for (const topic of topicsForLevel(level)) {
      const localized = localizedTopic(language, level, topic);
      const baseVocabulary = chapterVocabulary(language, level, topic, localized);
      const plan = authorPlans
        ? recyclingPlanForChapter(topic, localized, priorChapters, baseVocabulary)
        : recyclingPlans.get(topic.topicId) || [];
      if (authorPlans) recyclingPlans.set(topic.topicId, plan);
      const authored = applyRecyclingPlan(
        language,
        level,
        topic,
        localized,
        baseVocabulary,
        priorChapters,
        plan,
      );
      const chapter = buildChapterOverride(language, level, topic, {
        localized,
        vocabulary: authored.vocabulary,
        retrievalVocabulary: authored.retrievalVocabulary,
        lexicalRecycling: authored.lexicalRecycling,
      });
      chapters[topic.topicId] = level === 'A0' ? scaffoldA0Chapter(chapter, language, topic.topicId) : scaffoldFoundationProduction(chapter, language, level, topic.topicId);
      applyAdvancedProductionModels(chapters[topic.topicId], language, level, topic.topicId);
      // Keep original chapter rows as future source concepts. This prevents a
      // recycled slot from recursively masquerading as a newly introduced item.
      priorChapters.push({
        language,
        level,
        topicId: topic.topicId,
        vocabulary: baseVocabulary,
      });
    }
    levels[level] = {
      provenance: provenance(`${language}:${level}:pack`),
      review: cloneReview(),
      chapters,
    };
  }
  return levels;
}

function buildContentOverrides() {
  validateStaticLexicalMap();
  const recyclingPlans = new Map();
  const english = buildLanguageOverrides('en', recyclingPlans, { authorPlans: true });
  const spanish = buildLanguageOverrides('es', recyclingPlans);
  return { en: english, es: spanish };
}

function buildLocaleOverrides(contentOverrides) {
  const pairs = [
    { target: 'en', native: 'es' },
    { target: 'es', native: 'en' },
  ];
  return Object.fromEntries(pairs.map(({ target, native }) => {
    const chapters = {};
    for (const level of HABLAYA_LEVELS) {
      for (const topic of topicsForLevel(level)) {
        const targetChapter = contentOverrides[target][level].chapters[topic.topicId];
        const nativeTopic = localizedTopic(native, level, topic);
        const nativeChapter = contentOverrides[native][level].chapters[topic.topicId];
        const targetVocabulary = Object.values(targetChapter.vocabulary || {});
        const nativeVocabularyByConceptId = new Map(
          Object.values(nativeChapter.vocabulary || {})
            .filter((item) => item?.conceptId && item?.surface)
            .map((item) => [item.conceptId, item.surface]),
        );
        // Resolve the learner-language gloss through the shared concept ID.
        // This keeps the overlay authoritative even if either vocabulary object
        // is reordered or gains additive retrieval entries later.
        const glossary = Object.fromEntries(targetVocabulary.map((item) => [
          item.surface,
          nativeVocabularyByConceptId.get(item.conceptId) || '',
        ]).filter(([, gloss]) => gloss));
        chapters[topic.topicId] = {
          title: nativeTopic.title,
          instruction: level === 'A0' ? getA0LessonScaffold({ topicId: topic.topicId, targetLanguage: target, nativeLanguage: native }).nativeInstruction : native === 'es'
            ? `Estudia el contenido meta en inglés. Usa este apoyo para comprender la consigna y el glosario, pero completa la práctica y la producción en inglés.`
            : `Study the target content in Spanish. Use this support to understand the task and glossary, but complete practice and production in Spanish.`,
          glossary,
          questions: {
            courseGoal: native === 'es'
              ? `¿Qué puedes hacer al terminar ${nativeTopic.title.toLowerCase()}?`
              : `What can you do after completing ${nativeTopic.title.toLowerCase()}?`,
            transfer: level === 'A0' ? (native === 'es' ? 'Prueba otra palabra con ayuda del modelo.' : 'Try another word using the model.') : native === 'es'
              ? '¿Cómo transferirías este lenguaje a una situación nueva?'
              : 'How would you transfer this language to a new situation?',
          },
          explanations: {
            grammar: level === 'A0' ? (native === 'es' ? 'Mira una frase corta y cópiala. Puedes ver el modelo otra vez.' : 'Look at a short phrase and copy it. You can see the model again.') : native === 'es'
              ? `La gramática se practica como una herramienta para cumplir el objetivo, no como una lista aislada de reglas.`
              : 'Grammar is practised as a tool for completing the goal, not as an isolated list of rules.',
            pronunciation: native === 'es'
              ? 'La voz de referencia es sintética; compara ritmo, énfasis y claridad sin confundirla con una grabación humana.'
              : 'The reference voice is synthetic; compare rhythm, emphasis, and clarity without presenting it as a human recording.',
            review: native === 'es'
              ? 'Este curso está en beta con autoría asistida por IA y revisión humana pendiente.'
              : 'This course is an AI-authored beta with human editorial review still pending.',
          },
          review: cloneReview(),
          targetCanDo: [...targetChapter.canDo],
        };
      }
    }
    return [`${target}:${native}`, {
      review: cloneReview(),
      releaseChannel: 'ai_authored_beta',
      chapters,
    }];
  }));
}

export const EN_ES_COURSE_V3_CONTENT_OVERRIDES = Object.freeze(buildContentOverrides());

export const EN_ES_COURSE_V3_LOCALE_OVERRIDES = Object.freeze(
  buildLocaleOverrides(EN_ES_COURSE_V3_CONTENT_OVERRIDES),
);

export const EN_ES_COURSE_V3_RELEASE = Object.freeze({
  releaseChannel: 'ai_authored_beta',
  targetLanguages: Object.freeze(['en', 'es']),
  overlayPairs: Object.freeze(['en:es', 'es:en']),
  levels: Object.freeze([...HABLAYA_LEVELS]),
  packCount: 14,
  chapterCount: 84,
  lessonCount: 504,
  humanReviewPending: true,
  externallyCertified: false,
});
