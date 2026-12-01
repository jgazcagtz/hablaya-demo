// Authored scenario missions. Answer keys stay in this server-shared module;
// API responses must pass through publicMissionStep() before reaching clients.

import { ALLOWED_LANGS, pickAllowed } from './languages.js';

export const MISSION_MANIFEST_VERSION = 2;
export const LEGACY_MISSION_MANIFEST_VERSION = 1;
export const MISSION_RUN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const SUPPORTED_STEP_TYPES = new Set([
  'inspect',
  'listen',
  'choose',
  'order',
  'type',
  'speak',
  'branch',
]);

const LANGUAGE_PACKS = Object.freeze({
  en: {
    city: ['Where is platform four?', 'I need four tickets.', 'The train is late.'],
    inbox: ['Could we move the meeting to three o’clock?', 'Three o’clock works for me.', 'Thank you for the update.'],
    lost: ['I lost a black backpack near the café.', 'My name is inside the backpack.', 'Could you help me find it?'],
  },
  es: {
    city: ['¿Dónde está el andén cuatro?', 'Necesito cuatro boletos.', 'El tren llega tarde.'],
    inbox: ['¿Podemos cambiar la reunión a las tres?', 'Las tres me vienen bien.', 'Gracias por avisarme.'],
    lost: ['Perdí una mochila negra cerca del café.', 'Mi nombre está dentro de la mochila.', '¿Podría ayudarme a encontrarla?'],
  },
  pt: {
    city: ['Onde fica a plataforma quatro?', 'Preciso de quatro bilhetes.', 'O trem está atrasado.'],
    inbox: ['Podemos mudar a reunião para as três?', 'Três horas funciona para mim.', 'Agradeço o aviso.'],
    lost: ['Perdi uma mochila preta perto do café.', 'Meu nome está dentro da mochila.', 'Você pode me ajudar a encontrá-la?'],
  },
  fr: {
    city: ['Où se trouve le quai quatre ?', 'J’ai besoin de quatre billets.', 'Le train est en retard.'],
    inbox: ['Pouvons-nous déplacer la réunion à trois heures ?', 'Trois heures me convient.', 'Merci de m’avoir prévenu.'],
    lost: ['J’ai perdu un sac à dos noir près du café.', 'Mon nom est dans le sac à dos.', 'Pourriez-vous m’aider à le retrouver ?'],
  },
  it: {
    city: ['Dov’è il binario quattro?', 'Mi servono quattro biglietti.', 'Il treno è in ritardo.'],
    inbox: ['Possiamo spostare la riunione alle tre?', 'Le tre vanno bene per me.', 'Grazie per l’aggiornamento.'],
    lost: ['Ho perso uno zaino nero vicino al bar.', 'Il mio nome è dentro lo zaino.', 'Può aiutarmi a trovarlo?'],
  },
  de: {
    city: ['Wo ist Gleis vier?', 'Ich brauche vier Fahrkarten.', 'Der Zug hat Verspätung.'],
    inbox: ['Können wir das Treffen auf drei Uhr verschieben?', 'Drei Uhr passt mir gut.', 'Danke für die Information.'],
    lost: ['Ich habe nahe dem Café einen schwarzen Rucksack verloren.', 'Mein Name steht im Rucksack.', 'Können Sie mir helfen, ihn zu finden?'],
  },
  ja: {
    city: ['4番線はどこですか？', '切符を4枚ください。', '電車が遅れています。'],
    inbox: ['会議を3時に変更できますか？', '3時で大丈夫です。', 'お知らせありがとうございます。'],
    lost: ['カフェの近くで黒いリュックをなくしました。', 'リュックの中に私の名前があります。', '探すのを手伝っていただけますか？'],
  },
  zh: {
    city: ['四号站台在哪里？', '我需要四张票。', '火车晚点了。'],
    inbox: ['可以把会议改到三点吗？', '三点对我来说可以。', '谢谢你通知我。'],
    lost: ['我在咖啡馆附近丢了一个黑色背包。', '背包里面有我的名字。', '您能帮我找一下吗？'],
  },
  ko: {
    city: ['4번 승강장은 어디예요?', '표 네 장이 필요해요.', '기차가 늦었어요.'],
    inbox: ['회의를 세 시로 옮길 수 있을까요?', '세 시가 괜찮습니다.', '알려 주셔서 감사합니다.'],
    lost: ['카페 근처에서 검은색 배낭을 잃어버렸어요.', '배낭 안에 제 이름이 있어요.', '찾는 것을 도와주시겠어요?'],
  },
  ar: {
    city: ['أين الرصيف الرابع؟', 'أحتاج إلى أربع تذاكر.', 'القطار متأخر.'],
    inbox: ['هل يمكننا نقل الاجتماع إلى الساعة الثالثة؟', 'الساعة الثالثة تناسبني.', 'شكرًا على إبلاغي.'],
    lost: ['فقدت حقيبة ظهر سوداء قرب المقهى.', 'اسمي موجود داخل الحقيبة.', 'هل يمكنك مساعدتي في العثور عليها؟'],
  },
  hi: {
    city: ['प्लेटफ़ॉर्म चार कहाँ है?', 'मुझे चार टिकट चाहिए।', 'ट्रेन देर से है।'],
    inbox: ['क्या हम बैठक को तीन बजे कर सकते हैं?', 'तीन बजे का समय मेरे लिए ठीक है।', 'मुझे बताने के लिए धन्यवाद।'],
    lost: ['मैंने कैफ़े के पास काला बैग खो दिया।', 'बैग के अंदर मेरा नाम लिखा है।', 'क्या आप उसे ढूँढने में मेरी मदद कर सकते हैं?'],
  },
  nl: {
    city: ['Waar is perron vier?', 'Ik heb vier kaartjes nodig.', 'De trein is te laat.'],
    inbox: ['Kunnen we de vergadering naar drie uur verplaatsen?', 'Drie uur komt mij goed uit.', 'Bedankt voor de update.'],
    lost: ['Ik ben bij het café een zwarte rugzak kwijtgeraakt.', 'Mijn naam staat in de rugzak.', 'Kunt u mij helpen hem te vinden?'],
  },
  pl: {
    city: ['Gdzie jest peron czwarty?', 'Potrzebuję czterech biletów.', 'Pociąg jest opóźniony.'],
    inbox: ['Czy możemy przenieść spotkanie na trzecią?', 'Trzecia mi odpowiada.', 'Dziękuję za informację.'],
    lost: ['Zgubiłem czarny plecak w pobliżu kawiarni.', 'W plecaku jest moje imię.', 'Czy możesz pomóc mi go znaleźć?'],
  },
  tr: {
    city: ['Dördüncü peron nerede?', 'Dört bilete ihtiyacım var.', 'Tren gecikti.'],
    inbox: ['Toplantıyı saat üçe alabilir miyiz?', 'Saat üç benim için uygun.', 'Haber verdiğiniz için teşekkürler.'],
    lost: ['Kafenin yakınında siyah bir sırt çantası kaybettim.', 'Çantanın içinde adım yazıyor.', 'Onu bulmama yardım eder misiniz?'],
  },
  id: {
    city: ['Di mana peron empat?', 'Saya perlu empat tiket.', 'Keretanya terlambat.'],
    inbox: ['Bisakah rapatnya dipindah ke jam tiga?', 'Jam tiga cocok untuk saya.', 'Terima kasih sudah memberi tahu.'],
    lost: ['Saya kehilangan ransel hitam di dekat kafe.', 'Nama saya ada di dalam ransel.', 'Bisakah Anda membantu saya menemukannya?'],
  },
  ru: {
    city: ['Где находится четвёртая платформа?', 'Мне нужны четыре билета.', 'Поезд опаздывает.'],
    inbox: ['Мы можем перенести встречу на три часа?', 'Три часа мне подходят.', 'Спасибо за информацию.'],
    lost: ['Я потерял чёрный рюкзак возле кафе.', 'Внутри рюкзака написано моё имя.', 'Вы можете помочь мне его найти?'],
  },
});

// V2 City Quest keeps every line inside one station interaction. V1 remains
// byte-for-byte stable through LANGUAGE_PACKS so open legacy attempts retain
// their original answer keys.
const CITY_PACK_V2 = Object.freeze({
  en: ['Where is platform four?', 'The train leaves from platform four.', 'Platform four is beside the main hall.'],
  es: ['¿Dónde está el andén cuatro?', 'El tren sale del andén cuatro.', 'El andén cuatro está junto al vestíbulo principal.'],
  pt: ['Onde fica a plataforma quatro?', 'O trem sai da plataforma quatro.', 'A plataforma quatro fica ao lado do saguão principal.'],
  fr: ['Où se trouve le quai quatre ?', 'Le train part du quai quatre.', 'Le quai quatre se trouve à côté du hall principal.'],
  it: ['Dov’è il binario quattro?', 'Il treno parte dal binario quattro.', 'Il binario quattro è accanto all’atrio principale.'],
  de: ['Wo ist Gleis vier?', 'Der Zug fährt von Gleis vier ab.', 'Gleis vier liegt neben der Haupthalle.'],
  ja: ['4番線はどこですか？', '電車は4番線から出発します。', '4番線は中央ホールの隣です。'],
  zh: ['四号站台在哪里？', '火车从四号站台出发。', '四号站台在中央大厅旁边。'],
  ko: ['4번 승강장은 어디예요?', '기차는 4번 승강장에서 출발해요.', '4번 승강장은 중앙 홀 옆에 있어요.'],
  ar: ['أين الرصيف الرابع؟', 'ينطلق القطار من الرصيف الرابع.', 'يقع الرصيف الرابع بجوار الصالة الرئيسية.'],
  hi: ['प्लेटफ़ॉर्म चार कहाँ है?', 'ट्रेन प्लेटफ़ॉर्म चार से चलती है।', 'प्लेटफ़ॉर्म चार मुख्य हॉल के पास है।'],
  nl: ['Waar is perron vier?', 'De trein vertrekt vanaf perron vier.', 'Perron vier ligt naast de centrale hal.'],
  pl: ['Gdzie jest peron czwarty?', 'Pociąg odjeżdża z peronu czwartego.', 'Peron czwarty znajduje się obok hali głównej.'],
  tr: ['Dördüncü peron nerede?', 'Tren dördüncü perondan kalkıyor.', 'Dördüncü peron ana salonun yanında.'],
  id: ['Di mana peron empat?', 'Kereta berangkat dari peron empat.', 'Peron empat berada di sebelah aula utama.'],
  ru: ['Где находится четвёртая платформа?', 'Поезд отправляется с четвёртой платформы.', 'Четвёртая платформа находится рядом с главным залом.'],
});

// Exact V1 authored rows remain available so an open run never changes its
// answer key after a catalog release. City rows did not change and fall back
// to LANGUAGE_PACKS; only the replaced inbox/lost rows live here.
const LEGACY_PACK_OVERRIDES = Object.freeze({
  en: { inbox: ['Could we move the meeting to three o’clock?', 'I will delete the meeting.', 'The office has three rooms.'], lost: ['I lost a black backpack near the café.', 'I bought a black coffee.', 'The café is closed.'] },
  es: { inbox: ['¿Podemos cambiar la reunión a las tres?', 'Voy a borrar la reunión.', 'La oficina tiene tres salas.'], lost: ['Perdí una mochila negra cerca del café.', 'Compré un café negro.', 'El café está cerrado.'] },
  pt: { inbox: ['Podemos mudar a reunião para as três?', 'Vou apagar a reunião.', 'O escritório tem três salas.'], lost: ['Perdi uma mochila preta perto do café.', 'Comprei um café preto.', 'O café está fechado.'] },
  fr: { inbox: ['Pouvons-nous déplacer la réunion à trois heures ?', 'Je vais supprimer la réunion.', 'Le bureau a trois salles.'], lost: ['J’ai perdu un sac à dos noir près du café.', 'J’ai acheté un café noir.', 'Le café est fermé.'] },
  it: { inbox: ['Possiamo spostare la riunione alle tre?', 'Cancellerò la riunione.', 'L’ufficio ha tre sale.'], lost: ['Ho perso uno zaino nero vicino al bar.', 'Ho comprato un caffè nero.', 'Il bar è chiuso.'] },
  de: { inbox: ['Können wir das Treffen auf drei Uhr verschieben?', 'Ich werde das Treffen löschen.', 'Das Büro hat drei Räume.'], lost: ['Ich habe nahe dem Café einen schwarzen Rucksack verloren.', 'Ich habe einen schwarzen Kaffee gekauft.', 'Das Café ist geschlossen.'] },
  ja: { inbox: ['会議を3時に変更できますか？', '会議を削除します。', 'オフィスには部屋が3つあります。'], lost: ['カフェの近くで黒いリュックをなくしました。', 'ブラックコーヒーを買いました。', 'カフェは閉まっています。'] },
  zh: { inbox: ['可以把会议改到三点吗？', '我要删除会议。', '办公室有三个房间。'], lost: ['我在咖啡馆附近丢了一个黑色背包。', '我买了一杯黑咖啡。', '咖啡馆关门了。'] },
  ko: { inbox: ['회의를 세 시로 옮길 수 있을까요?', '회의를 삭제하겠습니다.', '사무실에는 방이 세 개 있습니다.'], lost: ['카페 근처에서 검은색 배낭을 잃어버렸어요.', '블랙커피를 샀어요.', '카페가 문을 닫았어요.'] },
  ar: { inbox: ['هل يمكننا نقل الاجتماع إلى الساعة الثالثة؟', 'سأحذف الاجتماع.', 'في المكتب ثلاث غرف.'], lost: ['فقدت حقيبة ظهر سوداء قرب المقهى.', 'اشتريت قهوة سوداء.', 'المقهى مغلق.'] },
  hi: { inbox: ['क्या हम बैठक को तीन बजे कर सकते हैं?', 'मैं बैठक हटा दूँगा।', 'कार्यालय में तीन कमरे हैं।'], lost: ['मैंने कैफ़े के पास काला बैग खो दिया।', 'मैंने ब्लैक कॉफ़ी खरीदी।', 'कैफ़े बंद है।'] },
  nl: { inbox: ['Kunnen we de vergadering naar drie uur verplaatsen?', 'Ik verwijder de vergadering.', 'Het kantoor heeft drie kamers.'], lost: ['Ik ben bij het café een zwarte rugzak kwijtgeraakt.', 'Ik heb zwarte koffie gekocht.', 'Het café is gesloten.'] },
  pl: { inbox: ['Czy możemy przenieść spotkanie na trzecią?', 'Usunę spotkanie.', 'Biuro ma trzy sale.'], lost: ['Zgubiłem czarny plecak w pobliżu kawiarni.', 'Kupiłem czarną kawę.', 'Kawiarnia jest zamknięta.'] },
  tr: { inbox: ['Toplantıyı saat üçe alabilir miyiz?', 'Toplantıyı sileceğim.', 'Ofiste üç oda var.'], lost: ['Kafenin yakınında siyah bir sırt çantası kaybettim.', 'Sade kahve aldım.', 'Kafe kapalı.'] },
  id: { inbox: ['Bisakah rapatnya dipindah ke jam tiga?', 'Saya akan menghapus rapatnya.', 'Kantor itu memiliki tiga ruangan.'], lost: ['Saya kehilangan ransel hitam di dekat kafe.', 'Saya membeli kopi hitam.', 'Kafenya tutup.'] },
  ru: { inbox: ['Мы можем перенести встречу на три часа?', 'Я удалю встречу.', 'В офисе три комнаты.'], lost: ['Я потерял чёрный рюкзак возле кафе.', 'Я купил чёрный кофе.', 'Кафе закрыто.'] },
});

const TOKEN_OVERRIDES = Object.freeze({
  ja: {
    city: ['電車は', '4番線から', '出発します。'],
    inbox: ['3時で', '大丈夫です。'],
    lost: ['リュックの中に', '私の名前が', 'あります。'],
  },
  zh: {
    city: ['火车从', '四号站台', '出发。'],
    inbox: ['三点', '对我来说可以。'],
    lost: ['背包里面', '有我的名字。'],
  },
});

const LEGACY_TOKEN_OVERRIDES = Object.freeze({
  ja: {
    city: ['4番線は', 'どこですか？'],
    inbox: ['会議を', '3時に', '変更できますか？'],
    lost: ['カフェの近くで', '黒いリュックを', 'なくしました。'],
  },
  zh: {
    city: ['四号站台', '在哪里？'],
    inbox: ['可以把会议', '改到三点吗？'],
    lost: ['我在咖啡馆附近', '丢了一个黑色背包。'],
  },
});

const MISSION_CLUES = Object.freeze({
  en: { city: 'CENTRAL STATION · PLATFORM 4 · 18:20', inbox: 'PROJECT SYNC · CURRENT: 14:00 · REQUESTED: 15:00', lost: 'ITEM · BLACK BACKPACK · LAST SEEN NEAR THE CAFÉ' },
  es: { city: 'ESTACIÓN CENTRAL · ANDÉN 4 · 18:20', inbox: 'REUNIÓN DEL PROYECTO · ACTUAL: 14:00 · SOLICITADA: 15:00', lost: 'OBJETO · MOCHILA NEGRA · VISTA POR ÚLTIMA VEZ CERCA DEL CAFÉ' },
  pt: { city: 'ESTAÇÃO CENTRAL · PLATAFORMA 4 · 18:20', inbox: 'REUNIÃO DO PROJETO · ATUAL: 14:00 · SOLICITADA: 15:00', lost: 'OBJETO · MOCHILA PRETA · VISTA PELA ÚLTIMA VEZ PERTO DO CAFÉ' },
  fr: { city: 'GARE CENTRALE · QUAI 4 · 18:20', inbox: 'RÉUNION DE PROJET · ACTUELLE : 14:00 · DEMANDÉE : 15:00', lost: 'OBJET · SAC À DOS NOIR · VU POUR LA DERNIÈRE FOIS PRÈS DU CAFÉ' },
  it: { city: 'STAZIONE CENTRALE · BINARIO 4 · 18:20', inbox: 'RIUNIONE DI PROGETTO · ATTUALE: 14:00 · RICHIESTA: 15:00', lost: "OGGETTO · ZAINO NERO · VISTO L'ULTIMA VOLTA VICINO AL BAR" },
  de: { city: 'HAUPTBAHNHOF · GLEIS 4 · 18:20', inbox: 'PROJEKTBESPRECHUNG · AKTUELL: 14:00 · GEWÜNSCHT: 15:00', lost: 'GEGENSTAND · SCHWARZER RUCKSACK · ZULETZT IN DER NÄHE DES CAFÉS GESEHEN' },
  ja: { city: '中央駅・4番線・18:20', inbox: 'プロジェクト会議・現在 14:00・希望 15:00', lost: '品物・黒いリュック・最後に見た場所：カフェの近く' },
  zh: { city: '中央车站 · 4号站台 · 18:20', inbox: '项目会议 · 当前 14:00 · 请求 15:00', lost: '物品 · 黑色背包 · 最后出现：咖啡馆附近' },
  ko: { city: '중앙역 · 4번 승강장 · 18:20', inbox: '프로젝트 회의 · 현재 14:00 · 요청 15:00', lost: '물품 · 검은색 배낭 · 마지막 목격: 카페 근처' },
  ar: { city: 'المحطة المركزية · الرصيف 4 · 18:20', inbox: 'اجتماع المشروع · الحالي: 14:00 · المطلوب: 15:00', lost: 'الغرض · حقيبة ظهر سوداء · شوهدت آخر مرة بالقرب من المقهى' },
  hi: { city: 'केंद्रीय स्टेशन · प्लेटफ़ॉर्म 4 · 18:20', inbox: 'परियोजना बैठक · वर्तमान: 14:00 · अनुरोधित: 15:00', lost: 'वस्तु · काला बैकपैक · आखिरी बार कैफ़े के पास देखा गया' },
  nl: { city: 'CENTRAAL STATION · PERRON 4 · 18:20', inbox: 'PROJECTOVERLEG · HUIDIG: 14:00 · GEVRAAGD: 15:00', lost: 'VOORWERP · ZWARTE RUGZAK · VOOR HET LAATST GEZIEN BIJ HET CAFÉ' },
  pl: { city: 'DWORZEC CENTRALNY · PERON 4 · 18:20', inbox: 'SPOTKANIE PROJEKTOWE · OBECNIE: 14:00 · PROŚBA: 15:00', lost: 'PRZEDMIOT · CZARNY PLECAK · OSTATNIO WIDZIANY W POBLIŻU KAWIARNI' },
  tr: { city: 'MERKEZ İSTASYON · 4. PERON · 18:20', inbox: 'PROJE TOPLANTISI · MEVCUT: 14:00 · İSTENEN: 15:00', lost: 'EŞYA · SİYAH SIRT ÇANTASI · SON OLARAK KAFENİN YAKININDA GÖRÜLDÜ' },
  id: { city: 'STASIUN PUSAT · PERON 4 · 18:20', inbox: 'RAPAT PROYEK · SAAT SEKARANG: 14:00 · DIMINTA: 15:00', lost: 'BARANG · RANSEL HITAM · TERAKHIR TERLIHAT DI DEKAT KAFE' },
  ru: { city: 'ЦЕНТРАЛЬНЫЙ ВОКЗАЛ · ПЛАТФОРМА 4 · 18:20', inbox: 'ПРОЕКТНАЯ ВСТРЕЧА · СЕЙЧАС: 14:00 · ЗАПРОШЕНО: 15:00', lost: 'ПРЕДМЕТ · ЧЁРНЫЙ РЮКЗАК · ПОСЛЕДНИЙ РАЗ ВИДЕЛИ У КАФЕ' },
});

function tokensFor(language, packId, phrase, version = MISSION_MANIFEST_VERSION) {
  const overrides = Number(version) === LEGACY_MISSION_MANIFEST_VERSION
    ? LEGACY_TOKEN_OVERRIDES
    : TOKEN_OVERRIDES;
  return overrides[language]?.[packId]
    || String(phrase).split(/\s+/).filter(Boolean);
}

function phrasePack(language, packId, version = MISSION_MANIFEST_VERSION) {
  const safeLanguage = pickAllowed(language, 'en');
  const legacy = Number(version) === LEGACY_MISSION_MANIFEST_VERSION;
  const values = legacy
    ? (LEGACY_PACK_OVERRIDES[safeLanguage]?.[packId] || LANGUAGE_PACKS[safeLanguage][packId])
    : (packId === 'city' ? CITY_PACK_V2[safeLanguage] : LANGUAGE_PACKS[safeLanguage][packId]);
  const [choose, second, third] = values;
  const order = legacy ? choose : second;
  const listen = legacy ? choose : third;
  return {
    choose,
    order,
    listen,
    speak: choose,
    type: order,
    // Compatibility aliases for private callers that still expect V1 names.
    answer: choose,
    distractors: legacy ? [second, third] : [order, listen],
    tokens: tokensFor(safeLanguage, packId, order, version),
  };
}

const MISSION_DEFINITIONS = Object.freeze([
  {
    id: 'city-quest',
    packId: 'city',
    titleKey: 'missions.city.title',
    fallbackTitle: 'City Quest',
    descriptionKey: 'missions.city.description',
    fallbackDescription: 'Read the station clues and find the right platform before departure.',
    icon: 'fa-map-location-dot',
    difficulty: 'A1',
    estimatedMinutes: 6,
    skills: ['reading', 'vocab', 'speaking'],
  },
  {
    id: 'inbox-investigator',
    packId: 'inbox',
    titleKey: 'missions.inbox.title',
    fallbackTitle: 'Inbox Investigator',
    descriptionKey: 'missions.inbox.description',
    fallbackDescription: 'Inspect a scheduling thread and send the clear, polite reply.',
    icon: 'fa-envelope-open-text',
    difficulty: 'A2',
    estimatedMinutes: 7,
    skills: ['reading', 'grammar', 'writing'],
  },
  {
    id: 'lost-found-casefile',
    packId: 'lost',
    titleKey: 'missions.lost.title',
    fallbackTitle: 'Lost & Found Casefile',
    descriptionKey: 'missions.lost.description',
    fallbackDescription: 'Match the evidence and give staff a precise description of the missing item.',
    icon: 'fa-magnifying-glass-location',
    difficulty: 'A1',
    estimatedMinutes: 6,
    skills: ['vocab', 'listening', 'speaking'],
  },
]);

function buildSteps(definition, language, version = MISSION_MANIFEST_VERSION) {
  const pack = phrasePack(language, definition.packId, version);
  const choices = [pack.choose, ...pack.distractors];
  return [
    {
      id: 'inspect-clue',
      type: 'inspect',
      promptKey: 'missions.step.inspect',
      fallbackPrompt: 'Inspect the evidence before you act.',
      clue: MISSION_CLUES[language][definition.packId],
      nextStepId: 'choose-reply',
      skill: 'reading',
    },
    {
      id: 'choose-reply',
      type: 'choose',
      promptKey: 'missions.step.choose',
      fallbackPrompt: 'Choose the line that solves the mission.',
      choices,
      answer: pack.choose,
      explanationKey: 'missions.feedback.context',
      nextStepId: 'order-reply',
      skill: 'vocab',
    },
    {
      id: 'order-reply',
      type: 'order',
      promptKey: 'missions.step.order',
      fallbackPrompt: 'Build the next useful line for this situation.',
      orderItems: pack.tokens,
      answer: pack.tokens,
      canonicalTarget: pack.order,
      explanationKey: 'missions.feedback.order',
      nextStepId: 'choose-route',
      skill: 'grammar',
    },
    {
      id: 'choose-route',
      type: 'branch',
      promptKey: 'missions.step.branch',
      fallbackPrompt: 'Choose how to continue the case.',
      choices: [
        { id: 'listen', labelKey: 'missions.branch.listen', fallbackLabel: 'Listen, then recall', nextStepId: 'listen-clue' },
        { id: 'speak', labelKey: 'missions.branch.speak', fallbackLabel: 'Say it out loud', nextStepId: 'speak-reply' },
      ],
      skill: 'strategy',
    },
    {
      id: 'listen-clue',
      type: 'listen',
      promptKey: 'missions.step.listen',
      fallbackPrompt: 'Listen once without reading, then continue.',
      audioText: pack.listen,
      nextStepId: 'type-recall',
      skill: 'listening',
    },
    {
      id: 'speak-reply',
      type: 'speak',
      promptKey: 'missions.step.speak',
      fallbackPrompt: 'Record the phrase for a private pronunciation check. Raw audio is not stored.',
      targetText: pack.speak,
      nextStepId: 'type-recall',
      skill: 'speaking',
    },
    {
      id: 'type-recall',
      type: 'type',
      promptKey: 'missions.step.type',
      fallbackPrompt: 'Type the follow-up line from memory to close the case.',
      acceptedAnswers: [pack.type],
      answer: pack.type,
      explanationKey: 'missions.feedback.recall',
      nextStepId: null,
      skill: 'writing',
    },
  ];
}

export function missionManifest(missionId, language = 'en', version = MISSION_MANIFEST_VERSION) {
  const definition = MISSION_DEFINITIONS.find((item) => item.id === String(missionId || ''));
  if (!definition) return null;
  const safeLanguage = pickAllowed(language, 'en');
  const safeVersion = Number(version) === LEGACY_MISSION_MANIFEST_VERSION
    ? LEGACY_MISSION_MANIFEST_VERSION
    : MISSION_MANIFEST_VERSION;
  return {
    schema: 'MissionManifestV1',
    version: safeVersion,
    language: safeLanguage,
    ...definition,
    contentVariant: `${definition.packId}:${definition.difficulty}:v${safeVersion}`,
    steps: buildSteps(definition, safeLanguage, safeVersion),
    entryStepId: 'inspect-clue',
  };
}

export function listMissionManifests(language = 'en') {
  return MISSION_DEFINITIONS.map((definition) => missionManifest(definition.id, language));
}

export function missionStep(manifest, stepId) {
  return manifest?.steps?.find((step) => step.id === String(stepId || '')) || null;
}

export function validateMissionManifest(manifest) {
  if (!manifest || manifest.schema !== 'MissionManifestV1'
      || ![LEGACY_MISSION_MANIFEST_VERSION, MISSION_MANIFEST_VERSION].includes(manifest.version)) return false;
  if (!ALLOWED_LANGS.includes(manifest.language) || !manifest.id || !manifest.entryStepId) return false;
  const ids = new Set();
  for (const step of manifest.steps || []) {
    if (!step?.id || ids.has(step.id) || !SUPPORTED_STEP_TYPES.has(step.type)) return false;
    ids.add(step.id);
  }
  if (!ids.has(manifest.entryStepId)) return false;
  for (const step of manifest.steps) {
    if (step.nextStepId != null && !ids.has(step.nextStepId)) return false;
    if (step.type === 'branch') {
      if (!Array.isArray(step.choices) || step.choices.length < 2) return false;
      if (step.choices.some((choice) => !choice.id || !ids.has(choice.nextStepId))) return false;
    }
  }
  const targetPhrases = manifest.steps.flatMap((step) => {
    if (step.type === 'choose') return [step.answer];
    if (step.type === 'order') return [step.canonicalTarget];
    if (step.type === 'listen') return [step.audioText];
    if (step.type === 'speak') return [step.targetText];
    if (step.type === 'type') return [step.answer];
    return [];
  }).map((phrase) => String(phrase || '').normalize('NFKC').trim().toLocaleLowerCase()).filter(Boolean);
  const phraseCounts = new Map();
  for (const phrase of targetPhrases) phraseCounts.set(phrase, (phraseCounts.get(phrase) || 0) + 1);
  if (manifest.version >= MISSION_MANIFEST_VERSION
      && (new Set(targetPhrases).size < 3 || [...phraseCounts.values()].some((count) => count > 2))) return false;
  return true;
}

export function publicMissionMetadata(manifest) {
  if (!manifest) return null;
  return {
    schema: 'MissionManifestPublicV1',
    id: manifest.id,
    version: manifest.version,
    language: manifest.language,
    titleKey: manifest.titleKey,
    fallbackTitle: manifest.fallbackTitle,
    descriptionKey: manifest.descriptionKey,
    fallbackDescription: manifest.fallbackDescription,
    icon: manifest.icon,
    difficulty: manifest.difficulty,
    contentVariant: manifest.contentVariant,
    estimatedMinutes: manifest.estimatedMinutes,
    skills: [...manifest.skills],
    stepCount: 6,
  };
}

export function publicMissionStep(step) {
  if (!step) return null;
  const branchChoices = step.type === 'branch'
    ? step.choices.map(({ id, labelKey, fallbackLabel }) => ({ id, labelKey, fallbackLabel }))
    : undefined;
  return {
    schema: 'MissionStepPublicV1',
    id: step.id,
    type: step.type,
    promptKey: step.promptKey,
    fallbackPrompt: step.fallbackPrompt,
    skill: step.skill,
    ...(step.clue ? { clue: step.clue } : {}),
    ...(step.type === 'choose' ? { choices: [...step.choices] } : {}),
    ...(step.type === 'branch' ? { choices: branchChoices } : {}),
    ...(step.type === 'order' ? { orderItems: [...step.orderItems] } : {}),
    ...(step.type === 'listen' ? { audioAvailable: Boolean(step.audioText) } : {}),
    ...(step.type === 'speak' ? { targetText: step.targetText } : {}),
  };
}

export const __missionCatalogTest = {
  LANGUAGE_PACKS,
  MISSION_CLUES,
  phrasePack,
  buildSteps,
  supportedStepTypes: () => [...SUPPORTED_STEP_TYPES],
};
