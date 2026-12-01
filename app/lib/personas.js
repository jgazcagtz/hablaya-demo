// Tutor persona registry. 5 named characters with distinct voices and visual identities.
//
// Fields:
//   id           — stable key (used in localStorage, /api/tts)
//   name         — display name
//   icon         — semantic SVG icon key used by picker chips and fallbacks
//   color        — legacy accent color, used by chat/story
//   bio          — { lang → 1-line description } (i18n)
//   style        — personality preset
//   languages    — ordered list of languages this persona teaches; first is "home" language
//
// Voice 2.0 cinematic stage (#voice2) AND chat-mode bubble chip both use:
//   portrait, portrait2x — generated portrait at 1024² and 2048² (under /characters/)
//   portraitChip         — same image at 256² for the 36 px message-bubble avatar
//   scene                — short scene tag shown on persona card and in caption hint
//   level                — CEFR range this persona is calibrated for
//   palette              — per-state CSS color tokens for rim glow + aura + ambient backdrop
//
// Face anchors for the procedural mouth/eye overlay live in app/lib/faceAnchors.js.
// They're keyed by persona id and re-measured whenever the artwork changes.
//
// The cinema palette is intentionally narrow — three values per persona:
//   palette.aura    — speaking-state aura color (warm, attention)
//   palette.rim     — listening-state rim glow color (cool, calm)
//   palette.ambient — backdrop conic-gradient base color (mood)

export const PERSONAS = [
  {
    id: 'sophia',
    name: 'Sophia',
    icon: 'persona-sophia',
    color: '#f72585',
    bio: { en: 'Warm, patient. Loves storytelling.', es: 'Cálida, paciente. Le encanta contar historias.', pt: 'Calorosa e paciente.', fr: 'Chaleureuse, patiente.', it: 'Calorosa e paziente.', de: 'Warmherzig und geduldig. Liebt Geschichten.', ja: '温かく、忍耐強い。物語を語るのが大好き。', zh: '温暖、耐心。热爱讲故事。', ko: '따뜻하고 인내심이 많아요. 이야기를 좋아해요.', ar: 'دافئة وصبورة. تحب رواية القصص.', hi: 'गर्मजोशी से भरी, धैर्यवान। कहानियाँ सुनाना पसंद है।', nl: 'Warm en geduldig. Houdt van verhalen vertellen.', pl: 'Ciepła i cierpliwa. Uwielbia opowiadać historie.', tr: 'Sıcakkanlı ve sabırlı. Hikâye anlatmayı sever.', id: 'Hangat dan sabar. Suka sekali bercerita.', ru: 'Тёплая и терпеливая. Обожает рассказывать истории.' },
    style: 'friendly',
    languages: ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'],
    portrait: '/characters/responsive/sophia-320.webp',
    portrait2x: '/characters/responsive/sophia-640.webp',
    portraitChip: '/characters/sophia-256.webp',
    scene: 'Madrid sunset café',
    level: 'A1–C1',
    palette: { aura: '#f7a072', rim: '#4cc9f0', ambient: '#c2410c' },
  },
  {
    id: 'marco',
    name: 'Marco',
    icon: 'persona-marco',
    color: '#4895ef',
    bio: { en: 'Sharp and business-minded. Cuts to the point.', es: 'Directo y orientado a negocios.', pt: 'Direto e prático.', fr: 'Direct et pragmatique.', it: 'Diretto, professionale.', de: 'Scharf und geschäftsorientiert. Kommt direkt zur Sache.', ja: '鋭くビジネス志向。要点を突く。', zh: '敏锐务实，直奔主题。', ko: '예리하고 비즈니스 마인드. 핵심을 찌릅니다.', ar: 'حاد الذهن وعملي. يصل إلى الجوهر مباشرة.', hi: 'तेज़ और व्यावसायिक सोच वाले। सीधे मुद्दे पर आते हैं।', nl: 'Scherp en zakelijk. Komt direct ter zake.', pl: 'Bystry i nastawiony na biznes. Mówi wprost do rzeczy.', tr: 'Keskin ve iş odaklı. Doğrudan konuya girer.', id: 'Tajam dan berorientasi bisnis. Langsung ke intinya.', ru: 'Острый ум и деловой подход. Сразу переходит к делу.' },
    style: 'business',
    languages: ['it', 'en', 'es', 'fr', 'pt', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'],
    portrait: '/characters/responsive/marco-320.webp',
    portrait2x: '/characters/responsive/marco-640.webp',
    portraitChip: '/characters/marco-256.webp',
    scene: 'Milan business district',
    level: 'A2–C2',
    palette: { aura: '#60a5fa', rim: '#38bdf8', ambient: '#1e293b' },
  },
  {
    id: 'yuki',
    name: 'Yuki',
    icon: 'persona-yuki',
    color: '#06b6d4',
    bio: { en: 'Calm, methodical. Great for grammar deep-dives.', es: 'Calmada, metódica.', pt: 'Calma e metódica.', fr: 'Calme et méthodique.', it: 'Calma e metodica.', de: 'Ruhig und methodisch. Ideal für Grammatik-Tiefgänge.', ja: '穏やかで体系的。文法の深掘りに最適。', zh: '冷静、系统。擅长语法深度学习。', ko: '차분하고 체계적이에요. 문법 깊이 학습에 최고.', ar: 'هادئة ومنهجية. مثالية للتعمق في القواعد.', hi: 'शांत और व्यवस्थित। व्याकरण की गहराई में जाने के लिए बढ़िया।', nl: 'Kalm en methodisch. Ideaal voor diepgaande grammatica.', pl: 'Spokojna i metodyczna. Świetna do zgłębiania gramatyki.', tr: 'Sakin ve yöntemli. Dil bilgisini derinlemesine öğrenmek için harika.', id: 'Tenang dan sistematis. Cocok untuk membedah tata bahasa.', ru: 'Спокойная и методичная. Идеальна для глубокого разбора грамматики.' },
    style: 'methodical',
    languages: ['ja', 'en', 'es', 'pt', 'fr', 'it', 'de', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'],
    portrait: '/characters/responsive/yuki-320.webp',
    portrait2x: '/characters/responsive/yuki-640.webp',
    portraitChip: '/characters/yuki-256.webp',
    scene: 'Tokyo neon evening',
    level: 'A1–B2',
    palette: { aura: '#22d3ee', rim: '#67e8f9', ambient: '#0f4c5c' },
  },
  {
    id: 'lucas',
    name: 'Lucas',
    icon: 'persona-lucas',
    color: '#ffd700',
    bio: { en: 'Energetic, encouraging. Makes mistakes feel fine.', es: 'Enérgico y alentador.', pt: 'Enérgico e encorajador.', fr: 'Énergique, encourageant.', it: 'Energico e incoraggiante.', de: 'Energisch und ermutigend. Fehler? Kein Problem.', ja: 'エネルギッシュで励ましてくれる。失敗も気にしない。', zh: '充满活力，给人鼓励。出错也没关系。', ko: '활기차고 격려해 줘요. 실수해도 괜찮아요.', ar: 'نشيط ومشجّع. لا بأس بالأخطاء.', hi: 'ऊर्जावान और हौसला बढ़ाने वाले। गलतियाँ हल्की लगती हैं।', nl: 'Energiek en bemoedigend. Fouten maken mag.', pl: 'Energetyczny i dodający otuchy. Błędy? Żaden problem.', tr: 'Enerjik ve teşvik edici. Hatalar sorun değil.', id: 'Energik dan suka menyemangati. Salah tidak apa-apa.', ru: 'Энергичный и воодушевляющий. Ошибки — не страшно.' },
    style: 'energetic',
    languages: ['pt', 'en', 'es', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'],
    portrait: '/characters/responsive/lucas-320.webp',
    portrait2x: '/characters/responsive/lucas-640.webp',
    portraitChip: '/characters/lucas-256.webp',
    scene: 'Rio golden-hour beach',
    level: 'A1–B2',
    palette: { aura: '#fb923c', rim: '#fde047', ambient: '#9a3412' },
  },
  {
    id: 'nina',
    name: 'Nina',
    icon: 'persona-nina',
    color: '#a855f7',
    bio: { en: 'Playful, witty. Banter is her thing.', es: 'Juguetona e ingeniosa.', pt: 'Brincalhona e espirituosa.', fr: 'Espiègle et drôle.', it: 'Giocosa e spiritosa.', de: 'Verspielt und schlagfertig. Sie liebt Wortgefechte.', ja: '遊び心があって機知に富む。軽妙な掛け合いが得意。', zh: '俏皮、机智。最爱斗嘴对话。', ko: '장난기 있고 재치 있어요. 가벼운 농담이 특기.', ar: 'مرحة وذكية. تحب الدردشة الخفيفة.', hi: 'चुलबुली और विनोदी। मज़ाकिया बातचीत इनकी खासियत है।', nl: 'Speels en geestig. Vlot plagen is haar ding.', pl: 'Zabawna i błyskotliwa. Żarty to jej żywioł.', tr: 'Şen şakacı ve esprili. Laf dalaşını sever.', id: 'Ceria dan jenaka. Banter adalah keahliannya.', ru: 'Озорная и остроумная. Её стихия — лёгкая пикировка.' },
    style: 'playful',
    languages: ['fr', 'en', 'es', 'pt', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'],
    portrait: '/characters/responsive/nina-320.webp',
    portrait2x: '/characters/responsive/nina-640.webp',
    portraitChip: '/characters/nina-256.webp',
    scene: 'Paris pastel evening',
    level: 'A2–C1',
    palette: { aura: '#f472b6', rim: '#c084fc', ambient: '#5b21b6' },
  },
];

export const DEFAULT_PERSONA = 'sophia';

export function getPersona(id) {
  return PERSONAS.find((p) => p.id === id) || PERSONAS[0];
}

export function getStoredPersona() {
  try {
    const id = localStorage.getItem('habla.persona') || DEFAULT_PERSONA;
    return getPersona(id);
  } catch { return PERSONAS[0]; }
}

export function setStoredPersona(id) {
  try { localStorage.setItem('habla.persona', id); } catch {}
}
