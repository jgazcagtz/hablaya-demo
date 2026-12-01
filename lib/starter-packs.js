import { ALLOWED_LANGS, pickAllowed } from './languages.js';
import { DEFAULT_LEVEL, normalizeLevel } from './levels.js';

export const STARTER_PACKS = {
  es: [
    ['manzana', 'apple', 'food', 'Yo como una manzana.'],
    ['café', 'coffee', 'cafe', 'Quiero un café.'],
    ['tren', 'train', 'train', 'El tren es rápido.'],
    ['libro', 'book', 'book', 'Este libro es nuevo.'],
    ['música', 'music', 'music', 'Me gusta la música.'],
    ['casa', 'home', 'home', 'Estoy en casa.'],
    ['agua', 'water', 'water', 'Bebe agua, por favor.'],
    ['amigo', 'friend', 'friend', 'Mi amigo está aquí.'],
  ],
  en: [
    ['apple', 'manzana', 'food', 'I eat an apple.'],
    ['coffee', 'café', 'cafe', 'I want coffee.'],
    ['train', 'tren', 'train', 'The train is fast.'],
    ['book', 'libro', 'book', 'This book is new.'],
    ['music', 'música', 'music', 'I like music.'],
    ['home', 'casa', 'home', 'I am at home.'],
    ['water', 'agua', 'water', 'Please drink water.'],
    ['friend', 'amigo', 'friend', 'My friend is here.'],
  ],
  pt: [
    ['maçã', 'apple', 'food', 'Eu como uma maçã.'],
    ['café', 'coffee', 'cafe', 'Eu quero café.'],
    ['trem', 'train', 'train', 'O trem é rápido.'],
    ['livro', 'book', 'book', 'Este livro é novo.'],
    ['música', 'music', 'music', 'Eu gosto de música.'],
    ['casa', 'home', 'home', 'Estou em casa.'],
    ['água', 'water', 'water', 'Beba água, por favor.'],
    ['amigo', 'friend', 'friend', 'Meu amigo está aqui.'],
  ],
  fr: [
    ['pomme', 'apple', 'food', 'Je mange une pomme.'],
    ['café', 'coffee', 'cafe', 'Je veux un café.'],
    ['train', 'train', 'train', 'Le train est rapide.'],
    ['livre', 'book', 'book', 'Ce livre est nouveau.'],
    ['musique', 'music', 'music', "J'aime la musique."],
    ['maison', 'home', 'home', 'Je suis à la maison.'],
    ['eau', 'water', 'water', "Bois de l'eau."],
    ['ami', 'friend', 'friend', 'Mon ami est ici.'],
  ],
  it: [
    ['mela', 'apple', 'food', 'Io mangio una mela.'],
    ['caffè', 'coffee', 'cafe', 'Voglio un caffè.'],
    ['treno', 'train', 'train', 'Il treno è veloce.'],
    ['libro', 'book', 'book', 'Questo libro è nuovo.'],
    ['musica', 'music', 'music', 'Mi piace la musica.'],
    ['casa', 'home', 'home', 'Sono a casa.'],
    ['acqua', 'water', 'water', 'Bevi acqua per favore.'],
    ['amico', 'friend', 'friend', 'Il mio amico è qui.'],
  ],
  de: [
    ['Apfel', 'apple', 'food', 'Ich esse einen Apfel.'],
    ['Kaffee', 'coffee', 'cafe', 'Ich möchte Kaffee.'],
    ['Zug', 'train', 'train', 'Der Zug ist schnell.'],
    ['Buch', 'book', 'book', 'Dieses Buch ist neu.'],
    ['Musik', 'music', 'music', 'Ich mag Musik.'],
    ['Haus', 'home', 'home', 'Ich bin zu Hause.'],
    ['Wasser', 'water', 'water', 'Bitte trink Wasser.'],
    ['Freund', 'friend', 'friend', 'Mein Freund ist hier.'],
  ],
  ja: [
    ['りんご', 'apple', 'food', 'りんごを食べます。'],
    ['コーヒー', 'coffee', 'cafe', 'コーヒーがほしいです。'],
    ['電車', 'train', 'train', '電車は速いです。'],
    ['本', 'book', 'book', 'この本は新しいです。'],
    ['音楽', 'music', 'music', '音楽が好きです。'],
    ['家', 'home', 'home', '家にいます。'],
    ['水', 'water', 'water', '水を飲んでください。'],
    ['友だち', 'friend', 'friend', '友だちがここにいます。'],
  ],
  zh: [
    ['苹果', 'apple', 'food', '我吃苹果。'],
    ['咖啡', 'coffee', 'cafe', '我想喝咖啡。'],
    ['火车', 'train', 'train', '火车很快。'],
    ['书', 'book', 'book', '这本书很新。'],
    ['音乐', 'music', 'music', '我喜欢音乐。'],
    ['家', 'home', 'home', '我在家。'],
    ['水', 'water', 'water', '请喝水。'],
    ['朋友', 'friend', 'friend', '我的朋友在这里。'],
  ],
  ko: [
    ['사과', 'apple', 'food', '저는 사과를 먹어요.'],
    ['커피', 'coffee', 'cafe', '커피를 마시고 싶어요.'],
    ['기차', 'train', 'train', '기차는 빨라요.'],
    ['책', 'book', 'book', '이 책은 새 거예요.'],
    ['음악', 'music', 'music', '저는 음악을 좋아해요.'],
    ['집', 'home', 'home', '저는 집에 있어요.'],
    ['물', 'water', 'water', '물을 마셔 주세요.'],
    ['친구', 'friend', 'friend', '제 친구가 여기 있어요.'],
  ],
  ar: [
    ['تفاحة', 'apple', 'food', 'أنا آكل تفاحة.'],
    ['قهوة', 'coffee', 'cafe', 'أريد قهوة.'],
    ['قطار', 'train', 'train', 'القطار سريع.'],
    ['كتاب', 'book', 'book', 'هذا كتاب جديد.'],
    ['موسيقى', 'music', 'music', 'أحب الموسيقى.'],
    ['بيت', 'home', 'home', 'أنا في البيت.'],
    ['ماء', 'water', 'water', 'اشرب الماء من فضلك.'],
    ['صديق', 'friend', 'friend', 'صديقي هنا.'],
  ],
  hi: [
    ['सेब', 'apple', 'food', 'मैं सेब खाता हूँ।'],
    ['कॉफी', 'coffee', 'cafe', 'मुझे कॉफी चाहिए।'],
    ['ट्रेन', 'train', 'train', 'ट्रेन तेज़ है।'],
    ['किताब', 'book', 'book', 'यह किताब नई है।'],
    ['संगीत', 'music', 'music', 'मुझे संगीत पसंद है।'],
    ['घर', 'home', 'home', 'मैं घर पर हूँ।'],
    ['पानी', 'water', 'water', 'कृपया पानी पिएँ।'],
    ['दोस्त', 'friend', 'friend', 'मेरा दोस्त यहाँ है।'],
  ],
  nl: [
    ['appel', 'apple', 'food', 'Ik eet een appel.'],
    ['koffie', 'coffee', 'cafe', 'Ik wil koffie.'],
    ['trein', 'train', 'train', 'De trein is snel.'],
    ['boek', 'book', 'book', 'Dit boek is nieuw.'],
    ['muziek', 'music', 'music', 'Ik hou van muziek.'],
    ['huis', 'home', 'home', 'Ik ben thuis.'],
    ['water', 'water', 'water', 'Drink alsjeblieft water.'],
    ['vriend', 'friend', 'friend', 'Mijn vriend is hier.'],
  ],
  pl: [
    ['jabłko', 'apple', 'food', 'Jem jabłko.'],
    ['kawa', 'coffee', 'cafe', 'Chcę kawy.'],
    ['pociąg', 'train', 'train', 'Pociąg jest szybki.'],
    ['książka', 'book', 'book', 'Ta książka jest nowa.'],
    ['muzyka', 'music', 'music', 'Lubię muzykę.'],
    ['dom', 'home', 'home', 'Jestem w domu.'],
    ['woda', 'water', 'water', 'Proszę pić wodę.'],
    ['przyjaciel', 'friend', 'friend', 'Mój przyjaciel jest tutaj.'],
  ],
  tr: [
    ['elma', 'apple', 'food', 'Bir elma yerim.'],
    ['kahve', 'coffee', 'cafe', 'Kahve istiyorum.'],
    ['tren', 'train', 'train', 'Tren hızlı.'],
    ['kitap', 'book', 'book', 'Bu kitap yeni.'],
    ['müzik', 'music', 'music', 'Müziği severim.'],
    ['ev', 'home', 'home', 'Evdeyim.'],
    ['su', 'water', 'water', 'Lütfen su iç.'],
    ['arkadaş', 'friend', 'friend', 'Arkadaşım burada.'],
  ],
  id: [
    ['apel', 'apple', 'food', 'Saya makan apel.'],
    ['kopi', 'coffee', 'cafe', 'Saya mau kopi.'],
    ['kereta', 'train', 'train', 'Kereta itu cepat.'],
    ['buku', 'book', 'book', 'Buku ini baru.'],
    ['musik', 'music', 'music', 'Saya suka musik.'],
    ['rumah', 'home', 'home', 'Saya di rumah.'],
    ['air', 'water', 'water', 'Tolong minum air.'],
    ['teman', 'friend', 'friend', 'Teman saya di sini.'],
  ],
  ru: [
    ['яблоко', 'apple', 'food', 'Я ем яблоко.'],
    ['кофе', 'coffee', 'cafe', 'Я хочу кофе.'],
    ['поезд', 'train', 'train', 'Поезд едет быстро.'],
    ['книга', 'book', 'book', 'Эта книга новая.'],
    ['музыка', 'music', 'music', 'Я люблю музыку.'],
    ['дом', 'home', 'home', 'Я дома.'],
    ['вода', 'water', 'water', 'Пожалуйста, пей воду.'],
    ['друг', 'friend', 'friend', 'Мой друг здесь.'],
  ],
};

const STARTER_EXPLANATIONS = {
  ar: ['عبارة أولية للتذكّر النشط.', 'عبارة أولية لهذه المجموعة.'],
  de: ['Einstiegssatz zum aktiven Erinnern.', 'Einstiegssatz für diesen Stapel.'],
  en: ['Starter phrase for active recall.', 'Starter phrase for this deck.'],
  es: ['Frase inicial para practicar el recuerdo activo.', 'Frase inicial para este mazo.'],
  fr: ['Phrase de départ pour le rappel actif.', 'Phrase de départ pour ce paquet.'],
  hi: ['सक्रिय स्मरण के लिए प्रारंभिक वाक्यांश।', 'इस शब्द-समूह के लिए प्रारंभिक वाक्यांश।'],
  id: ['Frasa awal untuk mengingat secara aktif.', 'Frasa awal untuk set kartu ini.'],
  it: ['Frase iniziale per il richiamo attivo.', 'Frase iniziale per questo mazzo.'],
  ja: ['アクティブリコール用の入門フレーズです。', 'このデッキ用の入門フレーズです。'],
  ko: ['능동적 회상을 위한 입문 문장입니다.', '이 덱을 위한 입문 문장입니다.'],
  nl: ['Startzin voor actief ophalen.', 'Startzin voor deze woordenset.'],
  pl: ['Zwrot startowy do aktywnego przypominania.', 'Zwrot startowy dla tego zestawu.'],
  pt: ['Frase inicial para praticar a recordação ativa.', 'Frase inicial para este conjunto.'],
  ru: ['Начальная фраза для активного припоминания.', 'Начальная фраза для этого набора.'],
  tr: ['Etkin hatırlama için başlangıç ifadesi.', 'Bu deste için başlangıç ifadesi.'],
  zh: ['用于主动回忆的入门短语。', '适用于本词组的入门短语。'],
};

export function starterLanguage(language = 'en') {
  return pickAllowed(String(language || '').slice(0, 5), 'en');
}

export function starterRows(language = 'en') {
  const code = starterLanguage(language);
  return STARTER_PACKS[code] || STARTER_PACKS.en;
}

// All curated packs use the same concept order. Project the gloss into the
// learner's authoritative native language instead of assuming every learner
// wants English (or, for the English pack, Spanish). Keep starterRows() intact
// for legacy callers that depend on its historical tuple values.
export function starterRowsForPair(targetLanguage = 'en', nativeLanguage = 'es') {
  const targetCode = starterLanguage(targetLanguage);
  const nativeCode = starterLanguage(nativeLanguage);
  const targetRows = starterRows(targetCode);
  const nativeRows = starterRows(nativeCode);
  return targetRows.map(([word, legacyTranslation, icon, sentence], index) => [
    word,
    nativeRows[index]?.[0] || legacyTranslation,
    icon,
    sentence,
  ]);
}

export function starterPackLanguages() {
  return ALLOWED_LANGS.filter((code) => Array.isArray(STARTER_PACKS[code]) && STARTER_PACKS[code].length >= 8);
}

export function starterSeedWords(language = 'en', count = 8) {
  return starterRows(language)
    .map(([word]) => String(word || '').trim())
    .filter(Boolean)
    .slice(0, Math.max(0, Number(count) || 0));
}

export function starterMixedItems(language = 'en', count = 4, level = DEFAULT_LEVEL) {
  const code = starterLanguage(language);
  const safeLevel = normalizeLevel(level, DEFAULT_LEVEL);
  const rows = starterRows(code);
  const target = Math.max(1, Math.min(8, Number(count) || 4));
  return Array.from({ length: target }, (_, index) => {
    const [word, nativeTranslation, icon, sentence] = rows[index % rows.length];
    const options = [...new Set([
      word,
      nativeTranslation,
      rows[(index + 1) % rows.length]?.[0],
      rows[(index + 2) % rows.length]?.[0],
    ].filter(Boolean))].slice(0, 4);
    return {
      id: `mixed-fallback-${code}-${index}`,
      prompt: sentence,
      answer: word,
      options,
      sentence,
      nativeTranslation,
      explanation: STARTER_EXPLANATIONS[code]?.[0] || STARTER_EXPLANATIONS.en[0],
      audioText: sentence,
      difficulty: safeLevel,
    };
  });
}

export function starterLabItems(language = 'en', count = 4, level = DEFAULT_LEVEL) {
  const code = starterLanguage(language);
  const safeLevel = normalizeLevel(level, DEFAULT_LEVEL);
  return starterRows(code).slice(0, Math.max(1, Math.min(8, Number(count) || 4))).map(([word, nativeTranslation, icon, sentence], index) => ({
    id: `starter-lab-${code}-${index}`,
    answer: word,
    prompt: nativeTranslation,
    sentence,
    nativeTranslation,
    explanation: STARTER_EXPLANATIONS[code]?.[1] || STARTER_EXPLANATIONS.en[1],
    difficulty: safeLevel,
  }));
}
