// Per-language adaptive goal templates.
//
// A learner picking Japanese should see JLPT options + anime/manga + keigo
// register; a learner picking Spanish should see DELE + salsa + voseo. The
// generic 5-goal list (travel/work/exam/conversational/move) is a vestige
// of single-language design — this module is its replacement.
//
// Schema:
//   getGoalsFor(targetLang) → {
//     universal:     [{ id, icon }],
//     exams:         [{ id, icon, levels: ['B1',...], promptHints: [...] }],
//     cultural:      [{ id, icon, regions?: [...], promptHints: [...] }],
//     regional:      [{ id, icon, promptHints: [...] }],
//     dialectChoice: { key, options: [...], default } | null,
//   }
//   expandGoalHints(targetLang, goalIds[]) → flat string[] of prompt hints
//
// i18n: every goal id maps to an i18n key under `goals.<lang>.<id>` (or
// `goals.universal.<id>` for the cross-cutting set). Labels live in
// i18n/<lang>.json — this file owns ids + icons + prompt hints only.

export const UNIVERSAL_GOALS = [
  { id: 'travel', icon: 'plane',     promptHints: ['travel scenarios','airports/cafés/transit'] },
  { id: 'work',   icon: 'briefcase', promptHints: ['workplace conversations','meetings/emails'] },
  { id: 'social', icon: 'comments',  promptHints: ['casual social conversations','friends/family/small talk'] },
  { id: 'move',   icon: 'house',     promptHints: ['relocation vocabulary','housing/utilities/bureaucracy'] },
];

// Per-language templates. `levels` on an exam declares which CEFR bands the
// exam is most relevant for, used by the onboarding UI to surface a
// "Recommended" badge on the exam matching the learner's placement level.
export const LANGUAGE_GOALS = {
  es: {
    exams: [
      { id: 'dele',  icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1','C2'],
        promptHints: ['DELE writing tasks','formal Spain register','exam-style multiple choice'] },
      { id: 'siele', icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1'],
        promptHints: ['SIELE multi-skill drills','digital exam format'] },
    ],
    cultural: [
      { id: 'salsa_music', icon: 'music',    regions: ['latam'],
        promptHints: ['salsa/bachata lyrics','reggaeton vocabulary'] },
      { id: 'telenovela',  icon: 'film',     regions: ['latam'],
        promptHints: ['drama dialogue','informal address (tú/vos)','expressive emotion'] },
      { id: 'futbol',      icon: 'futbol',
        promptHints: ['match commentary vocabulary','sports idioms','La Liga / Liga MX'] },
      { id: 'cuisine',     icon: 'utensils',
        promptHints: ['food/menu vocabulary','recipe verbs','restaurant ordering'] },
    ],
    regional: [
      { id: 'mexico_business', icon: 'building',
        promptHints: ['MX business etiquette','usted register','formal greetings'] },
      { id: 'spain_travel',    icon: 'umbrella-beach',
        promptHints: ['Iberian dialect','tapas/transport vocabulary','vosotros conjugation'] },
      { id: 'argentina_voseo', icon: 'flag',
        promptHints: ['rioplatense voseo','che/boludo register','tango vocabulary'] },
    ],
    dialectChoice: {
      key: 'dialect',
      options: ['neutral', 'mx', 'es', 'rioplatense'],
      default: 'neutral',
    },
  },

  en: {
    exams: [
      { id: 'ielts',     icon: 'graduation-cap', levels: ['B1','B2','C1','C2'],
        promptHints: ['IELTS academic register','Task 1/2 writing','band 6.5+ vocabulary'] },
      { id: 'toefl',     icon: 'graduation-cap', levels: ['B1','B2','C1','C2'],
        promptHints: ['TOEFL iBT integrated tasks','academic English','citation patterns'] },
      { id: 'cambridge', icon: 'graduation-cap', levels: ['A2','B1','B2','C1','C2'],
        promptHints: ['Cambridge B1 Preliminary / B2 First / C1 Advanced','exam pragmatics'] },
    ],
    cultural: [
      { id: 'tech_industry', icon: 'laptop-code',
        promptHints: ['tech-industry vocabulary','standup/sprint/PR terminology','startup culture'] },
      { id: 'pop_culture',   icon: 'tv',
        promptHints: ['contemporary pop references','meme literacy','sitcom dialogue'] },
      { id: 'business_email',icon: 'envelope',
        promptHints: ['professional email register','indirect requests','closing phrases'] },
    ],
    regional: [
      { id: 'us_expat',  icon: 'flag-usa',
        promptHints: ['US idioms','informal contractions','American spelling'] },
      { id: 'uk_expat',  icon: 'flag',
        promptHints: ['British register','queueing/tea/weather small talk','UK spelling'] },
      { id: 'aus_expat', icon: 'kangaroo',
        promptHints: ['Australian slang','informal address','Aussie idioms'] },
    ],
    dialectChoice: {
      key: 'dialect',
      options: ['us', 'uk', 'au'],
      default: 'us',
    },
  },

  pt: {
    exams: [
      { id: 'celpe_bras', icon: 'graduation-cap', levels: ['B1','B2','C1','C2'],
        promptHints: ['CELPE-Bras integrated tasks','BR Portuguese','intermediário/avançado'] },
      { id: 'caple',      icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1','C2'],
        promptHints: ['CAPLE PT Portugal exam','European Portuguese register'] },
    ],
    cultural: [
      { id: 'samba_bossa', icon: 'music',
        promptHints: ['samba/bossa nova lyrics','MPB vocabulary'] },
      { id: 'fado',        icon: 'music',
        promptHints: ['fado lyrics','saudade vocabulary','PT cultural references'] },
      { id: 'futebol',     icon: 'futbol',
        promptHints: ['football commentary','Brasileirão / Primeira Liga'] },
    ],
    regional: [
      { id: 'brasil_travel',  icon: 'umbrella-beach',
        promptHints: ['BR Portuguese','você-default','beach/carnaval vocabulary'] },
      { id: 'portugal_travel',icon: 'flag',
        promptHints: ['EU Portuguese','tu-default','tasca/elétrico vocabulary'] },
      { id: 'angola_business',icon: 'building',
        promptHints: ['Angolan business register','African Portuguese variants'] },
    ],
    dialectChoice: {
      key: 'dialect',
      options: ['br', 'pt'],
      default: 'br',
    },
  },

  fr: {
    exams: [
      { id: 'delf', icon: 'graduation-cap', levels: ['A1','A2','B1','B2'],
        promptHints: ['DELF A1–B2','formal written French','exam comprehension'] },
      { id: 'dalf', icon: 'graduation-cap', levels: ['C1','C2'],
        promptHints: ['DALF C1–C2','academic register','synthesis essays'] },
      { id: 'tcf',  icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1','C2'],
        promptHints: ['TCF placement-style','multi-skill quick assessment'] },
    ],
    cultural: [
      { id: 'cuisine',    icon: 'utensils',
        promptHints: ['food/wine vocabulary','restaurant menu French','recipe verbs'] },
      { id: 'cinema',     icon: 'film',
        promptHints: ['cinéma vocabulary','Nouvelle Vague references','review phrasing'] },
      { id: 'literature', icon: 'book',
        promptHints: ['classic French literature references','passé simple recognition'] },
    ],
    regional: [
      { id: 'paris_business', icon: 'building',
        promptHints: ['Parisian business etiquette','vouvoiement','formal email opens'] },
      { id: 'quebec',         icon: 'maple-leaf',
        promptHints: ['québécois vocabulary','informal tutoiement','distinct idioms'] },
      { id: 'africa_french',  icon: 'globe-africa',
        promptHints: ['West/Central African French variants','code-switching patterns'] },
    ],
    dialectChoice: {
      key: 'dialect',
      options: ['france', 'quebec', 'africa'],
      default: 'france',
    },
  },

  it: {
    exams: [
      { id: 'cils',   icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1','C2'],
        promptHints: ['CILS Università per Stranieri di Siena','exam comprehension'] },
      { id: 'celi',   icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1','C2'],
        promptHints: ['CELI Perugia exam format','register practice'] },
      { id: 'plida',  icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1','C2'],
        promptHints: ['PLIDA exam Dante Alighieri','formal written Italian'] },
    ],
    cultural: [
      { id: 'cuisine_wine', icon: 'wine-glass',
        promptHints: ['cuisine + wine vocabulary','regional dishes','enoteca conversation'] },
      { id: 'opera',        icon: 'masks-theater',
        promptHints: ['opera libretto vocabulary','classical music register'] },
      { id: 'fashion',      icon: 'shirt',
        promptHints: ['fashion industry vocabulary','Milan runway terminology'] },
    ],
    regional: [
      { id: 'milan_business', icon: 'building',
        promptHints: ['Milanese business register','formal Lei address'] },
      { id: 'tuscany_travel', icon: 'mountain',
        promptHints: ['Tuscan travel vocabulary','village/agriturismo conversation'] },
      { id: 'sicily',         icon: 'umbrella-beach',
        promptHints: ['Sicilian cultural references','island travel vocabulary'] },
    ],
    dialectChoice: null,
  },

  de: {
    exams: [
      { id: 'goethe_a1', icon: 'graduation-cap', levels: ['A1'],         promptHints: ['Goethe-Zertifikat A1 Start Deutsch'] },
      { id: 'goethe_a2', icon: 'graduation-cap', levels: ['A2'],         promptHints: ['Goethe-Zertifikat A2'] },
      { id: 'goethe_b1', icon: 'graduation-cap', levels: ['B1'],         promptHints: ['Goethe-Zertifikat B1','informal+formal email'] },
      { id: 'goethe_b2', icon: 'graduation-cap', levels: ['B2'],         promptHints: ['Goethe-Zertifikat B2','academic essay register'] },
      { id: 'goethe_c1', icon: 'graduation-cap', levels: ['C1','C2'],    promptHints: ['Goethe-Zertifikat C1/C2','professional/scholarly German'] },
      { id: 'testdaf',   icon: 'graduation-cap', levels: ['B2','C1'],
        promptHints: ['TestDaF for university admission','academic Hochschule register'] },
    ],
    cultural: [
      { id: 'oktoberfest', icon: 'beer-mug-empty',
        promptHints: ['Bavarian dialect taste','beer-garden vocabulary','traditional festival'] },
      { id: 'philosophy',  icon: 'book',
        promptHints: ['philosophical vocabulary','Kant/Hegel reading patterns'] },
      { id: 'engineering', icon: 'gears',
        promptHints: ['engineering/Mittelstand vocabulary','industrial German'] },
    ],
    regional: [
      { id: 'germany_work',     icon: 'briefcase',
        promptHints: ['DE workplace formality','Sie-default','direct communication style'] },
      { id: 'austria_alpine',   icon: 'mountain',
        promptHints: ['Austrian variants','Servus greeting','alpine vocabulary'] },
      { id: 'switzerland_biz',  icon: 'building',
        promptHints: ['Swiss High German','multilingual business etiquette'] },
      { id: 'ausbildung',       icon: 'school',
        promptHints: ['Ausbildung vocational training register','workshop vocabulary'] },
    ],
    dialectChoice: {
      key: 'dialect',
      options: ['de', 'at', 'ch'],
      default: 'de',
    },
  },

  ja: {
    exams: [
      { id: 'jlpt_n5', icon: 'graduation-cap', levels: ['A1'],
        promptHints: ['JLPT N5','~150 kanji','basic particles は/が/を'] },
      { id: 'jlpt_n4', icon: 'graduation-cap', levels: ['A2'],
        promptHints: ['JLPT N4','~300 kanji','te-form chains','plain past'] },
      { id: 'jlpt_n3', icon: 'graduation-cap', levels: ['B1'],
        promptHints: ['JLPT N3','~650 kanji','keigo introduction','complex conjunctions'] },
      { id: 'jlpt_n2', icon: 'graduation-cap', levels: ['B2'],
        promptHints: ['JLPT N2','~1000 kanji','formal written register','editorial reading'] },
      { id: 'jlpt_n1', icon: 'graduation-cap', levels: ['C1','C2'],
        promptHints: ['JLPT N1','~2000 kanji','newspaper editorials','academic Japanese'] },
    ],
    cultural: [
      { id: 'anime_manga', icon: 'film',
        promptHints: ['casual Japanese','onomatopoeia','anime/manga register','colloquial endings'] },
      { id: 'jpop',        icon: 'music',
        promptHints: ['J-pop lyrics analysis','poetic vocabulary'] },
      { id: 'kanji_master',icon: 'pen-fancy',
        promptHints: ['stroke order','radicals','kanji compound study'] },
      { id: 'tea_ceremony',icon: 'mug-hot',
        promptHints: ['traditional culture vocabulary','tea ceremony register','Zen aesthetic vocabulary'] },
    ],
    regional: [
      { id: 'tokyo_business', icon: 'building',
        promptHints: ['keigo (sonkeigo/kenjougo)','meishi exchange','nemawashi','formal email'] },
      { id: 'jet_program',    icon: 'school',
        promptHints: ['classroom Japanese','community life','school administration vocabulary'] },
      { id: 'kansai_dialect', icon: 'flag',
        promptHints: ['Kansai-ben distinctive copula and accent','Osaka humor register'] },
    ],
    dialectChoice: {
      key: 'register',
      options: ['polite', 'casual', 'keigo'],
      default: 'polite',
    },
  },

  zh: {
    exams: [
      { id: 'hsk1', icon: 'graduation-cap', levels: ['A1'],          promptHints: ['HSK 1 — 150 words','simplified characters'] },
      { id: 'hsk2', icon: 'graduation-cap', levels: ['A2'],          promptHints: ['HSK 2 — 300 words'] },
      { id: 'hsk3', icon: 'graduation-cap', levels: ['B1'],          promptHints: ['HSK 3 — 600 words','complex sentence patterns'] },
      { id: 'hsk4', icon: 'graduation-cap', levels: ['B2'],          promptHints: ['HSK 4 — 1200 words','newspaper-light reading'] },
      { id: 'hsk5', icon: 'graduation-cap', levels: ['C1'],          promptHints: ['HSK 5 — 2500 words','academic + business register'] },
      { id: 'hsk6', icon: 'graduation-cap', levels: ['C1','C2'],     promptHints: ['HSK 6 — 5000+ words','editorial reading'] },
    ],
    cultural: [
      { id: 'calligraphy', icon: 'pen-fancy',
        promptHints: ['stroke order','radicals','classical character composition'] },
      { id: 'cdrama',      icon: 'tv',
        promptHints: ['contemporary C-drama dialogue','colloquial Mandarin','dating-show register'] },
      { id: 'cuisine',     icon: 'utensils',
        promptHints: ['regional cuisine vocabulary','Sichuan/Cantonese specialty terms'] },
    ],
    regional: [
      { id: 'beijing_business', icon: 'building',
        promptHints: ['mainland business etiquette','formal mainland register','guanxi vocabulary'] },
      { id: 'taiwan_culture',   icon: 'flag',
        promptHints: ['traditional characters','Taiwanese vocabulary differences','ROC register'] },
      { id: 'singapore_biz',    icon: 'building',
        promptHints: ['Singapore Mandarin','Singlish code-switching awareness'] },
    ],
    dialectChoice: {
      key: 'script',
      options: ['simplified', 'traditional'],
      default: 'simplified',
    },
  },

  ko: {
    exams: [
      { id: 'topik_i_1',  icon: 'graduation-cap', levels: ['A1'],          promptHints: ['TOPIK I level 1','한글 mastery','basic particles'] },
      { id: 'topik_i_2',  icon: 'graduation-cap', levels: ['A2'],          promptHints: ['TOPIK I level 2','informal/formal endings'] },
      { id: 'topik_ii_3', icon: 'graduation-cap', levels: ['B1'],          promptHints: ['TOPIK II level 3','intermediate grammar patterns'] },
      { id: 'topik_ii_4', icon: 'graduation-cap', levels: ['B2'],          promptHints: ['TOPIK II level 4','academic + workplace register'] },
      { id: 'topik_ii_5', icon: 'graduation-cap', levels: ['C1'],          promptHints: ['TOPIK II level 5','editorial reading'] },
      { id: 'topik_ii_6', icon: 'graduation-cap', levels: ['C1','C2'],     promptHints: ['TOPIK II level 6','near-native discourse'] },
    ],
    cultural: [
      { id: 'kpop',        icon: 'music',
        promptHints: ['K-pop lyrics analysis','fan culture vocabulary'] },
      { id: 'kdrama',      icon: 'tv',
        promptHints: ['K-drama dialogue patterns','informal banmal','romantic dialogue conventions'] },
      { id: 'webtoons',    icon: 'book-open',
        promptHints: ['webtoon dialogue','contemporary internet slang','onomatopoeia'] },
    ],
    regional: [
      { id: 'seoul_business', icon: 'building',
        promptHints: ['Seoul corporate etiquette','존댓말 (jondaetmal)','meishi-style business cards'] },
      { id: 'study_abroad',   icon: 'school',
        promptHints: ['university registration vocabulary','dorm/cafeteria dialogue'] },
    ],
    dialectChoice: {
      key: 'register',
      options: ['polite', 'casual', 'formal'],
      default: 'polite',
    },
  },

  ar: {
    exams: [
      { id: 'alpt',  icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1','C2'],
        promptHints: ['ALPT proficiency','MSA reading + listening','classical-leaning register'] },
      { id: 'cima',  icon: 'graduation-cap', levels: ['A1','A2','B1','B2'],
        promptHints: ['CIMA Arabic exam','Modern Standard Arabic comprehension'] },
    ],
    cultural: [
      { id: 'classical_lit', icon: 'book',
        promptHints: ['classical Arabic literature references','formal Quranic register awareness'] },
      { id: 'music_poetry',  icon: 'music',
        promptHints: ['Arabic poetry meters','Umm Kulthum-era song lyrics','classical poetic vocabulary'] },
      { id: 'cuisine',       icon: 'utensils',
        promptHints: ['regional cuisine vocabulary','market vocabulary','hospitality phrases'] },
    ],
    regional: [
      { id: 'gulf_business', icon: 'building',
        promptHints: ['Gulf business etiquette','formal MSA','Khaleeji vocabulary touches'] },
      { id: 'levantine',     icon: 'flag',
        promptHints: ['Levantine dialect (شامي)','Lebanese/Syrian/Jordanian variants','colloquial vocabulary'] },
      { id: 'egyptian',      icon: 'flag',
        promptHints: ['Egyptian dialect (مصري)','widely-understood pop-culture register'] },
      { id: 'maghrebi',      icon: 'flag',
        promptHints: ['Maghrebi dialect (دارجة)','French/Berber loan vocabulary'] },
    ],
    dialectChoice: {
      key: 'dialect',
      options: ['msa', 'gulf', 'levantine', 'egyptian', 'maghrebi'],
      default: 'msa',
    },
  },

  hi: {
    exams: [
      { id: 'hindi_pragya', icon: 'graduation-cap', levels: ['B1','B2','C1'],
        promptHints: ['Hindi Pragya-style comprehension','Devanagari reading','formal Hindi register'] },
      { id: 'school_hindi', icon: 'graduation-cap', levels: ['A1','A2','B1'],
        promptHints: ['school-style Hindi basics','Devanagari letters','daily sentence patterns'] },
    ],
    cultural: [
      { id: 'bollywood', icon: 'film',
        promptHints: ['Bollywood dialogue','song-lyric vocabulary','colloquial Hindi'] },
      { id: 'street_food', icon: 'utensils',
        promptHints: ['Indian street-food ordering','market bargaining','polite requests'] },
      { id: 'family_social', icon: 'comments',
        promptHints: ['family and social visits','respectful address','small talk'] },
    ],
    regional: [
      { id: 'delhi_travel', icon: 'umbrella-beach',
        promptHints: ['Delhi travel Hindi','metro and rickshaw vocabulary','North Indian phrases'] },
      { id: 'business_india', icon: 'building',
        promptHints: ['India business etiquette','Hindi-English code switching awareness'] },
    ],
    dialectChoice: {
      key: 'register',
      options: ['standard', 'casual', 'formal'],
      default: 'standard',
    },
  },

  nl: {
    exams: [
      { id: 'inburgering', icon: 'graduation-cap', levels: ['A1','A2','B1'],
        promptHints: ['Dutch inburgering scenarios','municipality vocabulary','daily-life Dutch'] },
      { id: 'staatsexamen', icon: 'graduation-cap', levels: ['B1','B2'],
        promptHints: ['Staatsexamen NT2','formal Dutch writing','workplace Dutch'] },
    ],
    cultural: [
      { id: 'cycling_life', icon: 'bicycle',
        promptHints: ['cycling and transit vocabulary','Dutch city life'] },
      { id: 'gezelligheid', icon: 'mug-hot',
        promptHints: ['gezelligheid','casual invitations','Dutch small talk'] },
      { id: 'dutch_design', icon: 'palette',
        promptHints: ['design and architecture vocabulary','museum conversations'] },
    ],
    regional: [
      { id: 'netherlands_work', icon: 'briefcase',
        promptHints: ['Netherlands workplace directness','polite but concise phrasing'] },
      { id: 'belgian_dutch', icon: 'flag',
        promptHints: ['Flemish vocabulary awareness','Belgian Dutch politeness'] },
    ],
    dialectChoice: {
      key: 'region',
      options: ['netherlands', 'flemish'],
      default: 'netherlands',
    },
  },

  pl: {
    exams: [
      { id: 'polish_certificate_b1', icon: 'graduation-cap', levels: ['B1'],
        promptHints: ['Polish B1 state certificate','case endings','functional writing'] },
      { id: 'polish_certificate_b2', icon: 'graduation-cap', levels: ['B2','C1','C2'],
        promptHints: ['Polish state certificate advanced tasks','formal register'] },
    ],
    cultural: [
      { id: 'pierogi_culture', icon: 'utensils',
        promptHints: ['Polish food vocabulary','restaurant ordering','family meals'] },
      { id: 'polish_history', icon: 'landmark',
        promptHints: ['history and museum vocabulary','respectful cultural discussion'] },
      { id: 'slavic_music', icon: 'music',
        promptHints: ['Polish song lyrics','contemporary slang awareness'] },
    ],
    regional: [
      { id: 'warsaw_work', icon: 'building',
        promptHints: ['Warsaw workplace Polish','formal Pan/Pani address'] },
      { id: 'krakow_travel', icon: 'umbrella-beach',
        promptHints: ['Krakow travel vocabulary','train and hotel phrases'] },
    ],
    dialectChoice: {
      key: 'register',
      options: ['standard', 'formal', 'casual'],
      default: 'standard',
    },
  },

  tr: {
    exams: [
      { id: 'tomer', icon: 'graduation-cap', levels: ['A1','A2','B1','B2','C1','C2'],
        promptHints: ['TÖMER Turkish proficiency','agglutinative suffixes','formal Turkish tasks'] },
    ],
    cultural: [
      { id: 'turkish_cafe', icon: 'mug-hot',
        promptHints: ['Turkish tea and coffee culture','polite hosting phrases'] },
      { id: 'turkish_series', icon: 'tv',
        promptHints: ['Turkish drama dialogue','emotional expression','family vocabulary'] },
      { id: 'bazaar', icon: 'store',
        promptHints: ['bazaar bargaining','prices','polite requests'] },
    ],
    regional: [
      { id: 'istanbul_travel', icon: 'umbrella-beach',
        promptHints: ['Istanbul travel Turkish','transit and ferry vocabulary'] },
      { id: 'turkey_business', icon: 'briefcase',
        promptHints: ['Turkish business etiquette','formal address','meeting phrases'] },
    ],
    dialectChoice: {
      key: 'register',
      options: ['standard', 'casual', 'formal'],
      default: 'standard',
    },
  },

  id: {
    exams: [
      { id: 'ukbi', icon: 'graduation-cap', levels: ['B1','B2','C1','C2'],
        promptHints: ['UKBI Indonesian proficiency','formal Indonesian','reading and writing tasks'] },
      { id: 'daily_bahasa', icon: 'graduation-cap', levels: ['A1','A2','B1'],
        promptHints: ['daily Indonesian basics','clear affixes','everyday conversation'] },
    ],
    cultural: [
      { id: 'warung_food', icon: 'utensils',
        promptHints: ['warung ordering','Indonesian food vocabulary','polite requests'] },
      { id: 'island_travel', icon: 'umbrella-beach',
        promptHints: ['island travel vocabulary','directions','transport phrases'] },
      { id: 'music_film', icon: 'music',
        promptHints: ['Indonesian pop culture','lyrics and film dialogue'] },
    ],
    regional: [
      { id: 'jakarta_work', icon: 'building',
        promptHints: ['Jakarta workplace Indonesian','professional but friendly tone'] },
      { id: 'bali_travel', icon: 'umbrella-beach',
        promptHints: ['Bali travel Indonesian','tourism and hospitality phrases'] },
    ],
    dialectChoice: {
      key: 'register',
      options: ['standard', 'casual', 'formal'],
      default: 'standard',
    },
  },

  ru: {
    exams: [
      { id: 'torfl_a1', icon: 'graduation-cap', levels: ['A1'],
        promptHints: ['TORFL A1','Cyrillic basics','simple Russian cases'] },
      { id: 'torfl_a2', icon: 'graduation-cap', levels: ['A2'],
        promptHints: ['TORFL A2','daily situations','motion verbs introduction'] },
      { id: 'torfl_b1', icon: 'graduation-cap', levels: ['B1'],
        promptHints: ['TORFL B1','case control','functional writing'] },
      { id: 'torfl_b2_plus', icon: 'graduation-cap', levels: ['B2','C1','C2'],
        promptHints: ['TORFL B2-C2','formal Russian','argument and narration'] },
    ],
    cultural: [
      { id: 'literature', icon: 'book',
        promptHints: ['Russian literature references','formal and literary vocabulary'] },
      { id: 'metro_city', icon: 'train-subway',
        promptHints: ['metro and city navigation','directions','ticket phrases'] },
      { id: 'film_music', icon: 'film',
        promptHints: ['Russian film and music dialogue','contemporary vocabulary'] },
    ],
    regional: [
      { id: 'moscow_work', icon: 'building',
        promptHints: ['Moscow workplace Russian','formal вы address','email phrases'] },
      { id: 'travel_russia', icon: 'umbrella-beach',
        promptHints: ['travel Russian','train stations','hotel check-in'] },
    ],
    dialectChoice: {
      key: 'register',
      options: ['standard', 'formal', 'casual'],
      default: 'standard',
    },
  },
};

/**
 * Returns the goal groups for a target language. Falls back to a minimal
 * universal-only template for unknown codes so the UI never renders empty.
 */
export function getGoalsFor(targetLang) {
  const lang = LANGUAGE_GOALS[targetLang] || {};
  return {
    universal:     UNIVERSAL_GOALS,
    exams:         lang.exams         || [],
    cultural:      lang.cultural      || [],
    regional:      lang.regional      || [],
    dialectChoice: lang.dialectChoice || null,
  };
}

/**
 * Translate a user's selected goal id list into prompt-ready hints. Goals can
 * be drawn from any group (universal/exams/cultural/regional). Unknown ids
 * (e.g. legacy values like 'exam', 'conversational') pass through as plain
 * strings so the AI prompt still receives meaningful intent.
 */
export function expandGoalHints(targetLang, goalIds = []) {
  if (!Array.isArray(goalIds) || goalIds.length === 0) return [];
  const groups = getGoalsFor(targetLang);
  const flat = [
    ...groups.universal,
    ...groups.exams,
    ...groups.cultural,
    ...groups.regional,
  ];
  const byId = new Map(flat.map((g) => [g.id, g]));
  const hints = [];
  for (const id of goalIds) {
    const def = byId.get(id);
    if (def && Array.isArray(def.promptHints)) {
      hints.push(...def.promptHints);
    } else if (typeof id === 'string' && id) {
      // Legacy goal id (e.g. 'exam', 'conversational'). Pass through so the
      // AI prompt still mentions the learner's intent.
      hints.push(id);
    }
  }
  return hints;
}

/**
 * Render-side helper: given a goal id, return its i18n key. Onboarding's
 * step 4 calls this to look up the localized label. Universal goals share a
 * `goals.universal.<id>` namespace; language-specific goals live under
 * `goals.<lang>.<id>`.
 */
export function goalI18nKey(targetLang, goalId) {
  if (UNIVERSAL_GOALS.some((g) => g.id === goalId)) {
    return `goals.universal.${goalId}`;
  }
  return `goals.${targetLang}.${goalId}`;
}

/**
 * Returns true if the goal id is one of the language-specific (exam/
 * cultural/regional) ids — useful for the "Refresh goals for X" opt-in
 * chip on the profile page (we only show it when the user has no
 * language-specific goals yet).
 */
export function isLanguageSpecificGoal(targetLang, goalId) {
  if (UNIVERSAL_GOALS.some((g) => g.id === goalId)) return false;
  const groups = getGoalsFor(targetLang);
  return [...groups.exams, ...groups.cultural, ...groups.regional]
    .some((g) => g.id === goalId);
}

/**
 * The maximum number of goals a learner can pick. Mirrors the storage
 * cap on `users/{uid}.goals` (see api/post-signin.js backfill at .slice(0, 6)).
 */
export const MAX_GOALS = 6;

/**
 * Schema version for the new goals system. Stored on `users/{uid}.goalsVersion`
 * so old clients (goalsVersion < 2) can be silently backfilled without
 * disturbing their existing selections.
 */
export const GOALS_VERSION = 2;
