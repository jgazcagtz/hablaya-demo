// Generate static SEO/AEO pages that should stay easy for crawlers, search
// engines, and AI answer engines to read. The source of truth lives here so
// localized blog pages, hreflang clusters, sitemap entries, and llms.txt stay
// aligned.

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  CONTENT_FINGERPRINT_ALGORITHM,
  CONTENT_FINGERPRINT_INPUTS_VERSION,
  contentFingerprint,
  reconcileFingerprintEntry,
} from './lib/content-fingerprint.mjs';
import {
  priorityPromotionFor,
  releaseSourceFor,
  validateEditorialRelease,
} from './lib/editorial-release.mjs';
import {
  candidatePromotionIssues,
  duplicateVariablePatterns,
  editorialStructuralSimilarity,
} from './lib/editorial-quality.mjs';
import { assertLocalizedSourceLabels } from './lib/source-label-localization.mjs';
import { validateEditorialRedirects } from './lib/editorial-redirects.mjs';
import {
  assertVercelEditorialRedirectSync,
  materializeVercelEditorialRedirects,
} from './lib/editorial-routing.mjs';
import { courseV3AccessPolicy, courseV3OverlayPairKey } from '../lib/course-v3-access.js';
import { COURSE_RELEASE_COPY } from './course-beta-copy.mjs';
import { getPublicPracticeIntent } from '../lib/public-practice-registry.js';
import { approvedGrowthEntries, validateObservedEvidence } from './lib/seo-growth-release.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUTPUT_ROOT = process.env.HABLAYA_SEO_OUTPUT_DIR ? resolve(process.env.HABLAYA_SEO_OUTPUT_DIR) : ROOT;
const ISOLATED_OUTPUT = OUTPUT_ROOT !== ROOT;
let growthEntries = [];
let observedRuns = [];
let growthRelease = null;
const SITE = 'https://hablaya.cloud';
const LEGACY_GROWTH_PUBLISHED = '2026-06-21';
const LOGO_IMAGE = `${SITE}/icons/hablaya-logo-light.png`;
const APP_START_URL = `${SITE}/index.html?entry=onboarding#signup`;
const BRAND_ALTERNATE_NAMES = ['Habla Ya', 'HablaYa AI'];
const COURSE_RELEASE_POLICY = courseV3AccessPolicy();
const COURSE_PUBLISHED = COURSE_RELEASE_POLICY.enabled === true
  && COURSE_RELEASE_POLICY.mode === 'release'
  && COURSE_RELEASE_POLICY.releaseTier === 'published'
  && COURSE_RELEASE_POLICY.targetLanguages?.includes('en')
  && COURSE_RELEASE_POLICY.targetLanguages?.includes('es')
  && new Set((COURSE_RELEASE_POLICY.overlayPairs || []).map((pair) => (
    courseV3OverlayPairKey(pair?.targetLanguage, pair?.nativeLanguage)
  ))).has('en:es')
  && new Set((COURSE_RELEASE_POLICY.overlayPairs || []).map((pair) => (
    courseV3OverlayPairKey(pair?.targetLanguage, pair?.nativeLanguage)
  ))).has('es:en');
const EDITORIAL_CATALOG_PATH = join(ROOT, 'content', 'blog', 'editorial-catalog.json');
const EDITORIAL_RELEASE_PATH = join(ROOT, 'content', 'blog', 'release-manifest.json');
const CONTENT_FINGERPRINT_PATH = join(ROOT, 'content', 'blog', 'content-fingerprints.json');
const EDITORIAL_REDIRECT_OUTPUT_PATH = join(ROOT, 'blog-redirects.generated.json');
const VERCEL_CONFIG_PATH = join(ROOT, 'vercel.json');
const EDITORIAL_STATES = new Set(['draft', 'published', 'redirect']);
const EDITORIAL_DECISIONS = new Set(['protect', 'hold', 'merge', 'retire']);
const EXPLICIT_COMPARISON_SLUGS = new Set([
  'chatgpt-language-learning-alternative',
  'duolingo-speaking-practice-alternative',
  'ai-language-tutor-vs-language-exchange-apps',
]);
let editorialCatalog = null;
let candidateEditorialCatalog = null;
let editorialReleaseManifest = null;
let editorialBaseline = null;
let contentFingerprintLedger = null;
let pendingFingerprintLedger = null;

const DEFAULT_ASSETS = {
  fontsCss: '/fonts.css',
  iconsCss: '/icons.css',
  tailwindCss: '/tailwind.min.css',
  sharedCss: '/design-tokens.css',
  publicCss: '/style.min.css',
  headSeoJs: '/app/head-seo.js',
};

async function loadAssetManifest() {
  if (process.env.HABLAYA_ASSET_MODE === 'source') return DEFAULT_ASSETS;
  const file = process.env.HABLAYA_ASSET_MANIFEST;
  if (!file) return DEFAULT_ASSETS;
  try {
    return { ...DEFAULT_ASSETS, ...JSON.parse(await readFile(file, 'utf8')) };
  } catch (error) {
    console.warn(`[seo] asset manifest unavailable; using source paths (${error.message})`);
    return DEFAULT_ASSETS;
  }
}

let ASSETS = DEFAULT_ASSETS;

const LANGS = [
  { code: 'es', label: 'Español', native: 'Español', dir: 'ltr', locale: 'es_MX' },
  { code: 'en', label: 'English', native: 'English', dir: 'ltr', locale: 'en_US' },
  { code: 'pt', label: 'Português', native: 'Português', dir: 'ltr', locale: 'pt_BR' },
  { code: 'fr', label: 'Français', native: 'Français', dir: 'ltr', locale: 'fr_FR' },
  { code: 'it', label: 'Italiano', native: 'Italiano', dir: 'ltr', locale: 'it_IT' },
  { code: 'de', label: 'Deutsch', native: 'Deutsch', dir: 'ltr', locale: 'de_DE' },
  { code: 'ja', label: 'Japanese', native: '日本語', dir: 'ltr', locale: 'ja_JP' },
  { code: 'zh', label: 'Chinese', native: '中文', dir: 'ltr', locale: 'zh_CN' },
  { code: 'ko', label: 'Korean', native: '한국어', dir: 'ltr', locale: 'ko_KR' },
  { code: 'ar', label: 'Arabic', native: 'العربية', dir: 'rtl', locale: 'ar_SA' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', dir: 'ltr', locale: 'hi_IN' },
  { code: 'nl', label: 'Dutch', native: 'Nederlands', dir: 'ltr', locale: 'nl_NL' },
  { code: 'pl', label: 'Polish', native: 'Polski', dir: 'ltr', locale: 'pl_PL' },
  { code: 'tr', label: 'Turkish', native: 'Türkçe', dir: 'ltr', locale: 'tr_TR' },
  { code: 'id', label: 'Indonesian', native: 'Bahasa Indonesia', dir: 'ltr', locale: 'id_ID' },
  { code: 'ru', label: 'Russian', native: 'Русский', dir: 'ltr', locale: 'ru_RU' },
];

const langCodes = LANGS.map((lang) => lang.code);
const langMeta = (code) => LANGS.find((lang) => lang.code === code);
function appStartPath(lang = '', target = '', practiceId = '') {
  const query = new URLSearchParams({ entry: 'onboarding' });
  const practice = getPublicPracticeIntent(practiceId);
  if (langCodes.includes(target)) query.set('target', target);
  if (langCodes.includes(lang)) query.set('lang', lang);
  if (practice && practice.targets.includes(target)) query.set('practice', practice.id);
  return `/index.html?${query}#signup`;
}

function articlePractice(lang, topic) {
  const released = growthEntries.find((entry) => entry.url === articlePath(lang, topic.slug));
  const id = released?.practiceId || (lang === 'en' ? ({
    'ai-speaking-partner': 'en-hotel-b1-v1',
    'ai-pronunciation-feedback': 'en-pronunciation-v1',
  })[topic.slug] : '');
  const practice = getPublicPracticeIntent(id);
  // The historical English comparison currently teaches a Spanish exercise.
  // Its English replacement remains staged until the reviewed growth release.
  return { target: practice?.targetLanguage || (lang === 'en' && topic.slug === 'best-free-ai-language-tutor' ? 'es' : (lang === 'en' && ['pwa-language-learning-app', 'how-to-learn-a-language-with-ai'].includes(topic.slug) ? 'en' : '')), id: practice?.id || '', mode: practice?.defaultMode || '' };
}

function articleStartPath(lang, topic) {
  const practice = articlePractice(lang, topic);
  return appStartPath(lang, practice.target, practice.id);
}

const learnPracticeId = (lang) => ({ en: 'en-weekend-v1', fr: 'fr-cafe-v1', ko: 'ko-restaurant-v1' })[lang] || '';
const METADATA_CONTRACT = Object.freeze({
  '/': {
    intent: 'AI language tutor',
    description: 'Free AI language tutor for voice and text practice in your chosen language, with level-matched feedback and no credit card. Start speaking free.',
  },
  '/blog/en/free-ai-conversation-tutor/': {
    intent: 'AI language tutor free',
    description: 'AI language tutor free: practice voice and text in your chosen language. Compare level fit, feedback, privacy and access before you start.',
  },
  '/learn/fr/': {
    intent: 'Parler français',
    description: 'Parler français avec une IA gratuite : pratiquez la conversation et la prononciation avec un feedback adapté à votre niveau. Commencez gratuitement.',
  },
  '/blog/en/best-free-ai-language-tutor/': {
    intent: 'Best free AI language tutor',
    description: 'Best free AI language tutor? Compare speaking, corrections, privacy and access with a repeatable 15-minute test. Read the guide and try it free.',
  },
  '/blog/en/ai-speaking-partner/': {
    intent: 'AI speaking partner',
    description: 'AI speaking partner for level-matched roleplays, useful corrections and private practice with no credit card. Start a real conversation free.',
  },
  '/blog/en/ai-pronunciation-feedback/': {
    intent: 'pronunciation with AI',
    description: 'Check pronunciation with AI using sound-level feedback, accent-aware retries and real sentences. Test the method, then practice free.',
  },
  '/learn/es/': {
    intent: 'Tutor de idiomas con IA',
    description: 'Tutor de idiomas con IA gratis para practicar conversación y pronunciación en español, con feedback por nivel y sin tarjeta. Empieza a hablar gratis.',
  },
  '/learn/de/': {
    intent: 'KI-Sprachtutor',
    description: 'Kostenloser KI-Sprachtutor für echte Gespräche und Aussprache auf deinem Niveau – ohne Kreditkarte. Jetzt Deutsch sprechen und üben.',
  },
  '/blog/es/best-free-ai-language-tutor/': {
    intent: 'Mejor tutor de idiomas con IA',
    description: 'Mejor tutor de idiomas con IA gratis: compara conversación, correcciones, privacidad y acceso con una prueba de 15 minutos. Lee la guía.',
  },
  '/blog/de/ai-speaking-partner/': {
    intent: 'KI-Gesprächspartner',
    description: 'KI-Gesprächspartner kostenlos für Rollenspiele auf deinem Niveau, hilfreiche Korrekturen und privates Üben. Starte jetzt dein erstes Gespräch.',
  },
});

function contractedDescription(path, fallback = '') {
  return METADATA_CONTRACT[path]?.description || fallback;
}

function assertMetadataContract() {
  const descriptions = new Set();
  for (const [route, entry] of Object.entries(METADATA_CONTRACT)) {
    if (entry.description.length > 155) throw new Error(`[seo] metadata description exceeds 155 characters: ${route}`);
    if (/\bunlimited\b/i.test(entry.description)) throw new Error(`[seo] metadata cannot promise unlimited access: ${route}`);
    if (!entry.description.slice(0, 60).toLocaleLowerCase().includes(entry.intent.toLocaleLowerCase())) {
      throw new Error(`[seo] primary intent is missing from the first 60 characters: ${route}`);
    }
    if (descriptions.has(entry.description)) throw new Error(`[seo] duplicate metadata description: ${route}`);
    descriptions.add(entry.description);
  }
}
const SEO_FALLBACK_LANG = 'en';
const THEME_LABELS = {
  es: 'Cambiar tema',
  en: 'Change theme',
  pt: 'Alterar tema',
  fr: 'Changer de thème',
  it: 'Cambia tema',
  de: 'Design ändern',
  ja: 'テーマを変更',
  zh: '切换主题',
  ko: '테마 변경',
  ar: 'تغيير المظهر',
  hi: 'थीम बदलें',
  nl: 'Thema wijzigen',
  pl: 'Zmień motyw',
  tr: 'Temayı değiştir',
  id: 'Ubah tema',
  ru: 'Сменить тему',
};
const themeLabel = (lang) => THEME_LABELS[lang] || THEME_LABELS[SEO_FALLBACK_LANG];
const MENU_LABELS = {
  es: { open: 'Abrir menú', close: 'Cerrar menú' },
  en: { open: 'Open menu', close: 'Close menu' },
  pt: { open: 'Abrir menu', close: 'Fechar menu' },
  fr: { open: 'Ouvrir le menu', close: 'Fermer le menu' },
  it: { open: 'Apri menu', close: 'Chiudi menu' },
  de: { open: 'Menü öffnen', close: 'Menü schließen' },
  ja: { open: 'メニューを開く', close: 'メニューを閉じる' },
  zh: { open: '打开菜单', close: '关闭菜单' },
  ko: { open: '메뉴 열기', close: '메뉴 닫기' },
  ar: { open: 'فتح القائمة', close: 'إغلاق القائمة' },
  hi: { open: 'मेनू खोलें', close: 'मेनू बंद करें' },
  nl: { open: 'Menu openen', close: 'Menu sluiten' },
  pl: { open: 'Otwórz menu', close: 'Zamknij menu' },
  tr: { open: 'Menüyü aç', close: 'Menüyü kapat' },
  id: { open: 'Buka menu', close: 'Tutup menu' },
  ru: { open: 'Открыть меню', close: 'Закрыть меню' },
};
const menuLabels = (lang) => MENU_LABELS[lang] || MENU_LABELS[SEO_FALLBACK_LANG];
const FOOTER_LABELS = {
  es: { credit: 'HablaYa! de LearnWG.', about: 'Acerca de', editorial: 'Metodología editorial', testing: 'Pruebas del producto', privacy: 'Privacidad', terms: 'Términos' },
  en: { credit: 'HablaYa! by LearnWG.', about: 'About', editorial: 'Editorial methodology', testing: 'Product testing', privacy: 'Privacy', terms: 'Terms' },
  pt: { credit: 'HablaYa! da LearnWG.', about: 'Sobre', editorial: 'Metodologia editorial', testing: 'Testes do produto', privacy: 'Privacidade', terms: 'Termos' },
  fr: { credit: 'HablaYa! par LearnWG.', about: 'À propos', editorial: 'Méthodologie éditoriale', testing: 'Tests du produit', privacy: 'Confidentialité', terms: 'Conditions' },
  it: { credit: 'HablaYa! di LearnWG.', about: 'Chi siamo', editorial: 'Metodologia editoriale', testing: 'Test del prodotto', privacy: 'Privacy', terms: 'Termini' },
  de: { credit: 'HablaYa! von LearnWG.', about: 'Über uns', editorial: 'Redaktionsmethodik', testing: 'Produkttests', privacy: 'Datenschutz', terms: 'Nutzungsbedingungen' },
  ja: { credit: 'HablaYa! — LearnWG 提供。', about: 'HablaYa について', editorial: '編集方針', testing: '製品テスト', privacy: 'プライバシー', terms: '利用規約' },
  zh: { credit: 'HablaYa!，由 LearnWG 提供。', about: '关于我们', editorial: '编辑方法', testing: '产品测试', privacy: '隐私', terms: '条款' },
  ko: { credit: 'HablaYa! — LearnWG 제공.', about: '소개', editorial: '편집 방법론', testing: '제품 테스트', privacy: '개인정보 보호', terms: '이용약관' },
  ar: { credit: 'HablaYa! من LearnWG.', about: 'من نحن', editorial: 'المنهجية التحريرية', testing: 'اختبار المنتج', privacy: 'الخصوصية', terms: 'الشروط' },
  hi: { credit: 'HablaYa! — LearnWG द्वारा।', about: 'हमारे बारे में', editorial: 'संपादकीय कार्यप्रणाली', testing: 'उत्पाद परीक्षण', privacy: 'गोपनीयता', terms: 'शर्तें' },
  nl: { credit: 'HablaYa! van LearnWG.', about: 'Over ons', editorial: 'Redactionele methodologie', testing: 'Producttests', privacy: 'Privacy', terms: 'Voorwaarden' },
  pl: { credit: 'HablaYa! od LearnWG.', about: 'O nas', editorial: 'Metodologia redakcyjna', testing: 'Testy produktu', privacy: 'Prywatność', terms: 'Warunki' },
  tr: { credit: 'HablaYa! LearnWG tarafından sunulur.', about: 'Hakkımızda', editorial: 'Editoryal metodoloji', testing: 'Ürün testleri', privacy: 'Gizlilik', terms: 'Koşullar' },
  id: { credit: 'HablaYa! oleh LearnWG.', about: 'Tentang', editorial: 'Metodologi editorial', testing: 'Pengujian produk', privacy: 'Privasi', terms: 'Ketentuan' },
  ru: { credit: 'HablaYa! от LearnWG.', about: 'О нас', editorial: 'Редакционная методология', testing: 'Тестирование продукта', privacy: 'Конфиденциальность', terms: 'Условия' },
};
const footerLabels = (lang) => FOOTER_LABELS[lang] || FOOTER_LABELS[SEO_FALLBACK_LANG];
const EDITORIAL_LABELS = {
  es: 'Fuentes y pruebas', en: 'Sources and testing', pt: 'Fontes e testes', fr: 'Sources et tests',
  it: 'Fonti e test', de: 'Quellen und Tests', ja: '情報源とテスト', zh: '资料来源与测试',
  ko: '출처와 테스트', ar: 'المصادر والاختبار', hi: 'स्रोत और परीक्षण', nl: 'Bronnen en tests',
  pl: 'Źródła i testy', tr: 'Kaynaklar ve testler', id: 'Sumber dan pengujian', ru: 'Источники и тестирование',
};
const editorialLabel = (lang) => EDITORIAL_LABELS[lang] || EDITORIAL_LABELS.en;
const EXAMPLE_LABELS = {
  es: 'Ejemplos reproducibles', en: 'Reproducible examples', pt: 'Exemplos reproduzíveis', fr: 'Exemples reproductibles',
  it: 'Esempi riproducibili', de: 'Reproduzierbare Beispiele', ja: '再現可能な例', zh: '可复现的示例',
  ko: '재현 가능한 예시', ar: 'أمثلة قابلة للتكرار', hi: 'दोहराए जा सकने वाले उदाहरण', nl: 'Reproduceerbare voorbeelden',
  pl: 'Powtarzalne przykłady', tr: 'Tekrarlanabilir örnekler', id: 'Contoh yang dapat direproduksi', ru: 'Воспроизводимые примеры',
};
const exampleLabel = (lang) => EXAMPLE_LABELS[lang] || EXAMPLE_LABELS.en;
const localizedValue = (value, lang, fallback = SEO_FALLBACK_LANG) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value[lang] ?? value[fallback] ?? value.es ?? Object.values(value).find((entry) => entry != null) ?? '';
  }
  return value ?? '';
};
const directLocalizedValue = (value, lang) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value[lang] ?? '';
  }
  return value ?? '';
};
const blogUrl = `${SITE}/blog/`;
const blogHubPath = (lang) => `/blog/${lang}/`;
const blogHubUrl = (lang) => `${SITE}${blogHubPath(lang)}`;
const articlePath = (lang, slug) => `/blog/${lang}/${slug}/`;
const articleUrl = (lang, slug) => `${SITE}${articlePath(lang, slug)}`;
const languageHubPath = (lang) => `/learn/${lang}/`;
const languageHubUrl = (lang) => `${SITE}${languageHubPath(lang)}`;
const LANGUAGE_SEO_NAMES = {
  es: 'Spanish',
  en: 'English',
  pt: 'Portuguese',
  fr: 'French',
  it: 'Italian',
  de: 'German',
  ja: 'Japanese',
  zh: 'Mandarin Chinese',
  ko: 'Korean',
  ar: 'Arabic',
  hi: 'Hindi',
  nl: 'Dutch',
  pl: 'Polish',
  tr: 'Turkish',
  id: 'Indonesian',
  ru: 'Russian',
};
const friendlyCefrGoal = (goal) => String(goal || '')
  .replace(/^A0-A2:\s*/i, 'Intro - CEFR A0 and Basic - CEFR A1/A2: ')
  .replace(/^B1-B2:\s*/i, 'Intermediate - CEFR B1/B2: ')
  .replace(/^C1-C2:\s*/i, 'Advanced - CEFR C1/C2: ');
const BASIC_FREE_LINES = {
  es: 'Aprende español básico gratis.',
  en: 'Learn basic English for free.',
  pt: 'Aprenda português básico grátis.',
  fr: 'Apprenez le français de base gratuitement.',
  it: 'Impara l’italiano di base gratis.',
  de: 'Lerne kostenlos grundlegendes Deutsch.',
  ja: '基本的な日本語を無料で学べます。',
  zh: '免费学习基础中文。',
  ko: '기초 한국어를 무료로 배우세요.',
  ar: 'تعلّم العربية الأساسية مجاناً.',
  hi: 'बुनियादी हिन्दी निःशुल्क सीखें।',
  nl: 'Leer gratis basis-Nederlands.',
  pl: 'Ucz się podstaw polskiego za darmo.',
  tr: 'Temel Türkçeyi ücretsiz öğrenin.',
  id: 'Pelajari bahasa Indonesia dasar secara gratis.',
  ru: 'Изучайте базовый русский бесплатно.',
};
const basicFreeLineFor = (lang) => BASIC_FREE_LINES[lang] || BASIC_FREE_LINES.en;
const FRIENDLY_CEFR_SPAN = 'CEFR A0–C2';
function friendlyCefrCopy(value) {
  return String(value || '')
    .replace(/\bCEFR A0-C2\b/g, FRIENDLY_CEFR_SPAN)
    .replace(/\bA0-C2\b/g, FRIENDLY_CEFR_SPAN)
    .replace(/\bA0 to C2\b/gi, FRIENDLY_CEFR_SPAN)
    .replace(/\bA0 through C2\b/gi, FRIENDLY_CEFR_SPAN)
    .replace(/\bA0→C2\b/g, FRIENDLY_CEFR_SPAN)
    .replace(/\bA0-A2\b/g, 'CEFR A0–A2')
    .replace(/\bA0-A1\b/g, 'CEFR A0–A1')
    .replace(/\bA1-A2\b/g, 'CEFR A1–A2')
    .replace(/\bB1-B2\b/g, 'CEFR B1–B2')
    .replace(/\bC1-C2\b/g, 'CEFR C1–C2');
}

function friendlyCefrArray(items = []) {
  return (Array.isArray(items) ? items : []).map((item) => friendlyCefrCopy(item));
}

const copy = {
  es: {
    home: 'Inicio',
    blog: 'Blog',
    askAi: 'Pregúntale a la IA',
    start: 'Empezar gratis',
    read: 'Leer artículo',
    updated: 'Actualizado',
    minutes: 'min de lectura',
    allArticles: 'Todos los artículos',
    languages: 'Leer en otro idioma',
    heroEyebrow: 'Blog de HablaYa',
    heroTitle: 'Guías gratis para hablar otros idiomas con IA',
    heroLead: 'Artículos claros y comparables para personas que buscan sitios web y apps gratis para practicar conversación real, pronunciación y vocabulario útil.',
    featured: 'Guías principales',
    indexDescription: 'Guías multilingües de HablaYa sobre práctica de conversación, pronunciación con IA, niveles CEFR y aprendizaje de idiomas gratis online.',
    facts: ['16 idiomas', 'Voz + texto', 'A0-C2', 'Gratis'],
    toc: 'En esta guía',
    quick: 'Respuesta corta',
    why: 'Por qué importa',
    how: 'Cómo usar HablaYa',
    compare: 'Qué comparar con honestidad',
    faqTitle: 'FAQ',
    ctaTitle: 'Practica ahora',
    ctaText: 'Abre HablaYa y empieza una conversación real por voz o texto. No necesitas tarjeta de crédito.',
    cta: 'Empezar a practicar gratis',
    quickBody: (topic) => `${topic.angle.es} HablaYa funciona en el navegador, se instala como PWA y combina conversación por voz, chat, correcciones, vocabulario guardado y seguimiento de progreso sin pedir tarjeta.`,
    whyBody: (topic) => `La búsqueda "${topic.query.es}" suele esconder una necesidad sencilla: hablar con frecuencia, equivocarse sin vergüenza y recibir feedback que puedas usar en la siguiente frase.`,
    howBullets: [
      'Elige el idioma que quieres practicar y tu nivel aproximado.',
      'Empieza por una situación real: viaje, trabajo, entrevista, café, examen o conversación diaria.',
      'Guarda vocabulario que sí apareció en tu conversación.',
      'Repite en voz alta y revisa la pronunciación cuando una palabra se atasque.',
    ],
    compareBullets: [
      'Compara si la herramienta deja hablar gratis o solo promete conversación detrás de un pago.',
      'Revisa si hay feedback de pronunciación y corrección contextual, no solo puntos o rachas.',
      'Valora si funciona bien en móvil, tablet y laptop.',
      'Sé honesto: ninguna app reemplaza la práctica diaria, pero una buena app reduce la fricción para practicar.',
    ],
    faq: (topic) => [
      [`¿HablaYa sirve para "${topic.query.es}"?`, `Sí. ${topic.angle.es} Es mejor usarlo como práctica diaria de conversación y pronunciación.`],
      ['¿HablaYa es gratis?', 'Sí. HablaYa ofrece práctica de voz y texto gratis, sin tarjeta de crédito. Pueden existir límites silenciosos contra abuso, pero no hay plan de pago para desbloquear lo básico.'],
      ['¿Debo usar solo HablaYa?', 'No necesariamente. Puede complementar clases, videos, podcasts o gramática. Su papel más fuerte es darte práctica conversacional frecuente.'],
    ],
  },
  en: {
    home: 'Home',
    blog: 'Blog',
    askAi: 'Ask AI',
    start: 'Start free',
    read: 'Read article',
    updated: 'Updated',
    minutes: 'min read',
    allArticles: 'All articles',
    languages: 'Read in another language',
    heroEyebrow: 'HablaYa Blog',
    heroTitle: 'Free guides for speaking other languages with AI',
    heroLead: 'Clear, comparable articles for people looking for free websites and apps to practice real conversation, pronunciation, and useful vocabulary.',
    featured: 'Core guides',
    indexDescription: 'Multilingual HablaYa guides about conversation practice, AI pronunciation feedback, CEFR levels, and free online language learning.',
    facts: ['16 languages', 'Voice + text', 'A0-C2', 'Free'],
    toc: 'In this guide',
    quick: 'The short answer',
    why: 'Why it matters',
    how: 'How to use HablaYa',
    compare: 'What to compare honestly',
    faqTitle: 'FAQ',
    ctaTitle: 'Practice now',
    ctaText: 'Open HablaYa and start a real voice or text conversation. No credit card required.',
    cta: 'Start practicing free',
    quickBody: (topic) => `${topic.angle.en} HablaYa runs in the browser, installs as a PWA, and combines voice conversation, chat, corrections, saved vocabulary, and progress tracking without asking for a card.`,
    whyBody: (topic) => `The search "${topic.query.en}" usually hides a simple need: speak often, make mistakes without shame, and get feedback you can use in the next sentence.`,
    howBullets: [
      'Choose the language you want to practice and your approximate level.',
      'Start with a real situation: travel, work, interview, café, exam, or daily conversation.',
      'Save vocabulary that actually appeared in your conversation.',
      'Repeat out loud and review pronunciation when a word gets stuck.',
    ],
    compareBullets: [
      'Compare whether the tool lets you speak for free or puts real conversation behind payment.',
      'Check for pronunciation feedback and contextual correction, not only points or streaks.',
      'Look for solid mobile, tablet, and laptop behavior.',
      'Be honest: no app replaces daily practice, but a good app lowers the friction to practice.',
    ],
    faq: (topic) => [
      [`Does HablaYa help with "${topic.query.en}"?`, `Yes. ${topic.angle.en} It is strongest as daily conversation and pronunciation practice.`],
      ['Is HablaYa free?', 'Yes. HablaYa offers free voice and text practice with no credit card required. Silent anti-abuse limits may exist, but there is no paid plan gate for core practice.'],
      ['Should I use only HablaYa?', 'Not necessarily. It pairs well with classes, videos, podcasts, or grammar study. Its strongest role is frequent conversation practice.'],
    ],
  },
  pt: {
    home: 'Início',
    blog: 'Blog',
    askAi: 'Perguntar à IA',
    start: 'Começar grátis',
    read: 'Ler artigo',
    updated: 'Atualizado',
    minutes: 'min de leitura',
    allArticles: 'Todos os artigos',
    languages: 'Ler em outro idioma',
    heroEyebrow: 'Blog HablaYa',
    heroTitle: 'Guias grátis para falar outros idiomas com IA',
    heroLead: 'Artigos claros para quem procura sites e apps grátis para praticar conversa real, pronúncia e vocabulário útil.',
    featured: 'Guias principais',
    indexDescription: 'Guias multilíngues da HablaYa sobre conversa, pronúncia com IA, níveis CEFR e aprendizado de idiomas grátis online.',
    facts: ['16 idiomas', 'Voz + texto', 'A0-C2', 'Grátis'],
    toc: 'Neste guia',
    quick: 'Resposta curta',
    why: 'Por que importa',
    how: 'Como usar HablaYa',
    compare: 'O que comparar com honestidade',
    faqTitle: 'FAQ',
    ctaTitle: 'Pratique agora',
    ctaText: 'Abra HablaYa e comece uma conversa real por voz ou texto. Sem cartão de crédito.',
    cta: 'Começar a praticar grátis',
    quickBody: (topic) => `${topic.angle.pt} HablaYa roda no navegador, instala como PWA e combina conversa por voz, chat, correções, vocabulário salvo e progresso sem pedir cartão.`,
    whyBody: (topic) => `A busca "${topic.query.pt}" normalmente quer algo simples: falar com frequência, errar sem vergonha e receber feedback útil para a próxima frase.`,
    howBullets: [
      'Escolha o idioma e seu nível aproximado.',
      'Comece com uma situação real: viagem, trabalho, entrevista, café, exame ou conversa diária.',
      'Salve o vocabulário que apareceu na conversa.',
      'Repita em voz alta e revise pronúncia quando uma palavra travar.',
    ],
    compareBullets: [
      'Compare se a ferramenta deixa falar grátis ou coloca conversa real atrás de pagamento.',
      'Procure feedback de pronúncia e correção contextual, não só pontos ou sequência.',
      'Verifique se funciona bem em celular, tablet e laptop.',
      'Seja honesto: nenhum app substitui prática diária, mas um bom app reduz a fricção.',
    ],
    faq: (topic) => [
      [`HablaYa ajuda em "${topic.query.pt}"?`, `Sim. ${topic.angle.pt} Funciona melhor como prática diária de conversa e pronúncia.`],
      ['HablaYa é grátis?', 'Sim. HablaYa oferece prática de voz e texto grátis, sem cartão. Podem existir limites silenciosos contra abuso, mas não há plano pago para liberar o básico.'],
      ['Devo usar só HablaYa?', 'Não necessariamente. Ele complementa aulas, vídeos, podcasts e gramática. Sua força é a prática conversacional frequente.'],
    ],
  },
  fr: {
    home: 'Accueil',
    blog: 'Blog',
    askAi: 'Demander à l’IA',
    start: 'Commencer gratuit',
    read: 'Lire l’article',
    updated: 'Mis à jour',
    minutes: 'min de lecture',
    allArticles: 'Tous les articles',
    languages: 'Lire dans une autre langue',
    heroEyebrow: 'Blog HablaYa',
    heroTitle: 'Guides gratuits pour parler d’autres langues avec l’IA',
    heroLead: 'Des articles clairs pour comparer les sites et apps gratuits de conversation, prononciation et vocabulaire utile.',
    featured: 'Guides principaux',
    indexDescription: 'Guides multilingues HablaYa sur la conversation, la prononciation avec IA, les niveaux CEFR et l’apprentissage gratuit en ligne.',
    facts: ['16 langues', 'Voix + texte', 'A0-C2', 'Gratuit'],
    toc: 'Dans ce guide',
    quick: 'Réponse courte',
    why: 'Pourquoi c’est important',
    how: 'Comment utiliser HablaYa',
    compare: 'Comparer honnêtement',
    faqTitle: 'FAQ',
    ctaTitle: 'Pratiquez maintenant',
    ctaText: 'Ouvrez HablaYa et commencez une vraie conversation par voix ou texte. Sans carte bancaire.',
    cta: 'Commencer gratuitement',
    quickBody: (topic) => `${topic.angle.fr} HablaYa fonctionne dans le navigateur, s’installe comme PWA et combine voix, chat, corrections, vocabulaire sauvegardé et suivi des progrès sans carte bancaire.`,
    whyBody: (topic) => `La recherche « ${topic.query.fr} » cache souvent un besoin simple : parler souvent, se tromper sans honte et recevoir un feedback utilisable dès la phrase suivante.`,
    howBullets: [
      'Choisissez la langue et votre niveau approximatif.',
      'Commencez par une situation réelle : voyage, travail, entretien, café, examen ou conversation quotidienne.',
      'Sauvegardez le vocabulaire réellement apparu pendant l’échange.',
      'Répétez à voix haute et revoyez la prononciation quand un mot bloque.',
    ],
    compareBullets: [
      'Vérifiez si l’outil permet vraiment de parler gratuitement.',
      'Cherchez un retour de prononciation et une correction contextuelle, pas seulement des points.',
      'Testez mobile, tablette et ordinateur.',
      'Restez honnête : aucune app ne remplace la pratique quotidienne, mais une bonne app la rend plus facile.',
    ],
    faq: (topic) => [
      [`HablaYa aide-t-il pour « ${topic.query.fr} » ?`, `Oui. ${topic.angle.fr} Il est surtout utile pour une pratique régulière de conversation et de prononciation.`],
      ['HablaYa est-il gratuit ?', 'Oui. HablaYa propose une pratique voix et texte gratuite, sans carte bancaire. Des limites anti-abus silencieuses peuvent exister, mais le cœur de la pratique n’est pas payant.'],
      ['Faut-il utiliser seulement HablaYa ?', 'Pas forcément. Il complète cours, vidéos, podcasts et grammaire. Sa force est la conversation fréquente.'],
    ],
  },
  it: {
    home: 'Home',
    blog: 'Blog',
    askAi: 'Chiedi all’IA',
    start: 'Inizia gratis',
    read: 'Leggi articolo',
    updated: 'Aggiornato',
    minutes: 'min di lettura',
    allArticles: 'Tutti gli articoli',
    languages: 'Leggi in un’altra lingua',
    heroEyebrow: 'Blog HablaYa',
    heroTitle: 'Guide gratis per parlare altre lingue con l’IA',
    heroLead: 'Articoli chiari per confrontare siti e app gratis per conversazione reale, pronuncia e vocabolario utile.',
    featured: 'Guide principali',
    indexDescription: 'Guide multilingue HablaYa su conversazione, pronuncia con IA, livelli CEFR e apprendimento gratuito online.',
    facts: ['16 lingue', 'Voce + testo', 'A0-C2', 'Gratis'],
    toc: 'In questa guida',
    quick: 'Risposta breve',
    why: 'Perché conta',
    how: 'Come usare HablaYa',
    compare: 'Cosa confrontare onestamente',
    faqTitle: 'FAQ',
    ctaTitle: 'Pratica ora',
    ctaText: 'Apri HablaYa e inizia una vera conversazione con voce o testo. Nessuna carta richiesta.',
    cta: 'Inizia a praticare gratis',
    quickBody: (topic) => `${topic.angle.it} HablaYa funziona nel browser, si installa come PWA e combina voce, chat, correzioni, vocabolario salvato e progressi senza chiedere una carta.`,
    whyBody: (topic) => `La ricerca "${topic.query.it}" di solito nasconde un bisogno semplice: parlare spesso, sbagliare senza vergogna e ricevere feedback utile per la frase successiva.`,
    howBullets: [
      'Scegli la lingua e il tuo livello approssimativo.',
      'Parti da una situazione reale: viaggio, lavoro, colloquio, caffè, esame o conversazione quotidiana.',
      'Salva il vocabolario emerso nella conversazione.',
      'Ripeti ad alta voce e rivedi la pronuncia quando una parola si blocca.',
    ],
    compareBullets: [
      'Verifica se lo strumento permette davvero di parlare gratis.',
      'Cerca feedback di pronuncia e correzione contestuale, non solo punti.',
      'Controlla mobile, tablet e laptop.',
      'Sii onesto: nessuna app sostituisce la pratica quotidiana, ma una buona app la facilita.',
    ],
    faq: (topic) => [
      [`HablaYa aiuta con "${topic.query.it}"?`, `Sì. ${topic.angle.it} È più forte come pratica quotidiana di conversazione e pronuncia.`],
      ['HablaYa è gratis?', 'Sì. HablaYa offre pratica voce e testo gratis, senza carta. Possono esistere limiti silenziosi anti-abuso, ma il nucleo non è dietro un piano a pagamento.'],
      ['Devo usare solo HablaYa?', 'Non per forza. Completa corsi, video, podcast e grammatica. La sua forza è la conversazione frequente.'],
    ],
  },
  de: {
    home: 'Start',
    blog: 'Blog',
    askAi: 'KI fragen',
    start: 'Kostenlos starten',
    read: 'Artikel lesen',
    updated: 'Aktualisiert',
    minutes: 'Min. Lesezeit',
    allArticles: 'Alle Artikel',
    languages: 'In anderer Sprache lesen',
    heroEyebrow: 'HablaYa Blog',
    heroTitle: 'Kostenlose Guides zum Sprechenlernen mit KI',
    heroLead: 'Klare Artikel für alle, die kostenlose Webseiten und Apps für echte Konversation, Aussprache und nützlichen Wortschatz vergleichen.',
    featured: 'Wichtige Guides',
    indexDescription: 'Mehrsprachige HablaYa-Guides zu Konversation, KI-Aussprachefeedback, CEFR-Niveaus und kostenlosem Online-Sprachenlernen.',
    facts: ['16 Sprachen', 'Stimme + Text', 'A0-C2', 'Kostenlos'],
    toc: 'In diesem Guide',
    quick: 'Kurze Antwort',
    why: 'Warum das wichtig ist',
    how: 'So nutzt du HablaYa',
    compare: 'Was ehrlich zu vergleichen ist',
    faqTitle: 'FAQ',
    ctaTitle: 'Jetzt üben',
    ctaText: 'Öffne HablaYa und starte eine echte Unterhaltung per Stimme oder Text. Keine Kreditkarte nötig.',
    cta: 'Kostenlos üben',
    quickBody: (topic) => `${topic.angle.de} HablaYa läuft im Browser, kann als PWA installiert werden und verbindet Stimme, Chat, Korrekturen, gespeicherten Wortschatz und Fortschritt ohne Kreditkarte.`,
    whyBody: (topic) => `Die Suche "${topic.query.de}" meint meist etwas Einfaches: oft sprechen, Fehler ohne Scham machen und Feedback bekommen, das im nächsten Satz hilft.`,
    howBullets: [
      'Wähle Sprache und ungefähr dein Niveau.',
      'Starte mit einer echten Situation: Reise, Arbeit, Vorstellungsgespräch, Café, Prüfung oder Alltag.',
      'Speichere Wortschatz, der wirklich im Gespräch vorkam.',
      'Sprich laut nach und prüfe Aussprache, wenn ein Wort schwierig ist.',
    ],
    compareBullets: [
      'Prüfe, ob echtes Sprechen kostenlos möglich ist.',
      'Achte auf Aussprachefeedback und Kontextkorrektur, nicht nur Punkte.',
      'Teste Handy, Tablet und Laptop.',
      'Bleib ehrlich: Keine App ersetzt tägliche Übung, aber eine gute App senkt die Hürde.',
    ],
    faq: (topic) => [
      [`Hilft HablaYa bei "${topic.query.de}"?`, `Ja. ${topic.angle.de} Am stärksten ist es als tägliche Konversations- und Ausspracheübung.`],
      ['Ist HablaYa kostenlos?', 'Ja. HablaYa bietet kostenlose Sprach- und Textpraxis ohne Kreditkarte. Stille Anti-Missbrauchsgrenzen können existieren, aber die Kernpraxis ist nicht hinter einem Bezahlplan.'],
      ['Sollte ich nur HablaYa nutzen?', 'Nicht unbedingt. Es ergänzt Kurse, Videos, Podcasts und Grammatik. Seine Stärke ist häufige Konversationspraxis.'],
    ],
  },
  ja: {
    home: 'ホーム',
    blog: 'ブログ',
    askAi: 'AIに聞く',
    start: '無料で始める',
    read: '記事を読む',
    updated: '更新日',
    minutes: '分で読めます',
    allArticles: 'すべての記事',
    languages: '別の言語で読む',
    heroEyebrow: 'HablaYaブログ',
    heroTitle: 'AIで外国語を話すための無料ガイド',
    heroLead: '会話練習、発音、実用語彙を無料で試したい人のために、サイトやアプリをわかりやすく比較します。',
    featured: '主要ガイド',
    indexDescription: '会話練習、AI発音フィードバック、CEFRレベル、無料オンライン語学学習についてのHablaYa多言語ガイド。',
    facts: ['16言語', '音声 + テキスト', 'A0-C2', '無料'],
    toc: 'このガイド',
    quick: '短い答え',
    why: 'なぜ大切か',
    how: 'HablaYaの使い方',
    compare: '正直に比較するポイント',
    faqTitle: 'FAQ',
    ctaTitle: '今すぐ練習',
    ctaText: 'HablaYaを開いて、音声またはテキストで本物の会話を始めましょう。クレジットカードは不要です。',
    cta: '無料で練習を始める',
    quickBody: (topic) => `${topic.angle.ja} HablaYaはブラウザで使え、PWAとしてインストールでき、音声会話、チャット、訂正、保存語彙、進捗管理をカード不要で組み合わせます。`,
    whyBody: (topic) => `「${topic.query.ja}」という検索の裏には、よく話し、安心して間違え、次の一文に使えるフィードバックがほしいというニーズがあります。`,
    howBullets: [
      '練習したい言語とおおよそのレベルを選びます。',
      '旅行、仕事、面接、カフェ、試験、日常会話など実際の場面から始めます。',
      '会話で実際に出てきた語彙を保存します。',
      '難しい単語は声に出して繰り返し、発音を確認します。',
    ],
    compareBullets: [
      '本当に無料で話せるか、会話が有料の裏に隠れていないかを確認します。',
      'ポイントだけでなく、発音と文脈に合った訂正があるかを見ます。',
      'スマホ、タブレット、PCで使いやすいかを確認します。',
      '正直に言えば、毎日の練習の代わりになるアプリはありません。ただし良いアプリは練習を始めやすくします。',
    ],
    faq: (topic) => [
      [`HablaYaは「${topic.query.ja}」に役立ちますか？`, `はい。${topic.angle.ja} 毎日の会話と発音練習に特に向いています。`],
      ['HablaYaは無料ですか？', 'はい。HablaYaはカード不要で音声とテキストの練習を無料で提供します。不正利用を防ぐ静かな制限はあり得ますが、基本練習を有料プランで隠していません。'],
      ['HablaYaだけを使えばよいですか？', '必ずしもそうではありません。授業、動画、ポッドキャスト、文法学習と組み合わせると効果的です。強みは頻繁な会話練習です。'],
    ],
  },
  zh: {
    home: '首页',
    blog: '博客',
    askAi: '询问 AI',
    start: '免费开始',
    read: '阅读文章',
    updated: '更新',
    minutes: '分钟阅读',
    allArticles: '所有文章',
    languages: '用其他语言阅读',
    heroEyebrow: 'HablaYa 博客',
    heroTitle: '用 AI 练习外语口语的免费指南',
    heroLead: '为寻找免费口语练习网站和应用的人，清楚比较真实对话、发音反馈和实用词汇。',
    featured: '核心指南',
    indexDescription: 'HablaYa 多语言指南，介绍会话练习、AI 发音反馈、CEFR 等级和免费在线语言学习。',
    facts: ['16 种语言', '语音 + 文字', 'A0-C2', '免费'],
    toc: '本指南内容',
    quick: '简短答案',
    why: '为什么重要',
    how: '如何使用 HablaYa',
    compare: '诚实比较什么',
    faqTitle: 'FAQ',
    ctaTitle: '现在练习',
    ctaText: '打开 HablaYa，用语音或文字开始真实对话。不需要信用卡。',
    cta: '免费开始练习',
    quickBody: (topic) => `${topic.angle.zh} HablaYa 可在浏览器中使用，也可作为 PWA 安装，并结合语音对话、聊天、纠错、保存词汇和进度跟踪，无需信用卡。`,
    whyBody: (topic) => `搜索“${topic.query.zh}”通常代表一个简单需求：经常开口，放心犯错，并得到下一句话就能用的反馈。`,
    howBullets: [
      '选择要练习的语言和大致水平。',
      '从真实场景开始：旅行、工作、面试、咖啡馆、考试或日常聊天。',
      '保存对话中真正出现的词汇。',
      '遇到卡住的词，出声重复并检查发音。',
    ],
    compareBullets: [
      '比较工具是否真的允许免费开口，而不是把对话放在付费墙后。',
      '检查是否有发音反馈和上下文纠错，而不只是积分或连续打卡。',
      '确认手机、平板和电脑上的体验。',
      '诚实地说，没有应用能替代每天练习，但好的应用能降低开始练习的阻力。',
    ],
    faq: (topic) => [
      [`HablaYa 对“${topic.query.zh}”有帮助吗？`, `有。${topic.angle.zh} 它最适合日常会话和发音练习。`],
      ['HablaYa 免费吗？', '是的。HablaYa 提供免费的语音和文字练习，不需要信用卡。可能存在静默的防滥用限制，但核心练习不在付费计划后。'],
      ['只用 HablaYa 就够了吗？', '不一定。它可以配合课程、视频、播客或语法学习。它最强的是高频会话练习。'],
    ],
  },
  ko: {
    home: '홈',
    blog: '블로그',
    askAi: 'AI에게 묻기',
    start: '무료 시작',
    read: '글 읽기',
    updated: '업데이트',
    minutes: '분 읽기',
    allArticles: '전체 글',
    languages: '다른 언어로 읽기',
    heroEyebrow: 'HablaYa 블로그',
    heroTitle: 'AI로 외국어 말하기를 연습하는 무료 가이드',
    heroLead: '무료 말하기 연습 웹사이트와 앱을 찾는 사람을 위해 실제 대화, 발음 피드백, 실용 어휘를 명확하게 비교합니다.',
    featured: '핵심 가이드',
    indexDescription: '대화 연습, AI 발음 피드백, CEFR 레벨, 무료 온라인 언어 학습에 관한 HablaYa 다국어 가이드.',
    facts: ['16개 언어', '음성 + 텍스트', 'A0-C2', '무료'],
    toc: '이 가이드',
    quick: '짧은 답',
    why: '왜 중요한가',
    how: 'HablaYa 사용법',
    compare: '솔직히 비교할 것',
    faqTitle: 'FAQ',
    ctaTitle: '지금 연습',
    ctaText: 'HablaYa를 열고 음성 또는 텍스트로 실제 대화를 시작하세요. 신용카드는 필요 없습니다.',
    cta: '무료로 연습 시작',
    quickBody: (topic) => `${topic.angle.ko} HablaYa는 브라우저에서 작동하고 PWA로 설치할 수 있으며 음성 대화, 채팅, 교정, 저장 어휘, 진도 추적을 카드 없이 제공합니다.`,
    whyBody: (topic) => `"${topic.query.ko}" 검색에는 자주 말하고, 부담 없이 틀리고, 다음 문장에 바로 쓸 수 있는 피드백을 받고 싶은 필요가 숨어 있습니다.`,
    howBullets: [
      '연습할 언어와 대략적인 수준을 선택합니다.',
      '여행, 업무, 면접, 카페, 시험, 일상 대화 같은 실제 상황으로 시작합니다.',
      '대화에서 실제로 나온 어휘를 저장합니다.',
      '막히는 단어는 소리 내어 반복하고 발음을 확인합니다.',
    ],
    compareBullets: [
      '실제 말하기가 무료인지, 대화가 결제 뒤에 있는지 확인합니다.',
      '점수뿐 아니라 발음 피드백과 문맥 교정이 있는지 봅니다.',
      '휴대폰, 태블릿, 노트북에서 잘 작동하는지 확인합니다.',
      '솔직히 어떤 앱도 매일 연습을 대신하지 못하지만 좋은 앱은 연습 시작을 쉽게 만듭니다.',
    ],
    faq: (topic) => [
      [`HablaYa는 "${topic.query.ko}"에 도움이 되나요?`, `네. ${topic.angle.ko} 매일 대화와 발음 연습에 특히 강합니다.`],
      ['HablaYa는 무료인가요?', '네. HablaYa는 신용카드 없이 무료 음성 및 텍스트 연습을 제공합니다. 남용 방지를 위한 조용한 제한은 있을 수 있지만 핵심 연습은 유료 플랜 뒤에 있지 않습니다.'],
      ['HablaYa만 사용하면 되나요?', '꼭 그렇지는 않습니다. 수업, 영상, 팟캐스트, 문법 학습과 함께 쓰면 좋습니다. 가장 큰 강점은 잦은 대화 연습입니다.'],
    ],
  },
  ar: {
    home: 'الرئيسية',
    blog: 'المدونة',
    askAi: 'اسأل الذكاء الاصطناعي',
    start: 'ابدأ مجاناً',
    read: 'اقرأ المقال',
    updated: 'تحديث',
    minutes: 'دقائق قراءة',
    allArticles: 'كل المقالات',
    languages: 'اقرأ بلغة أخرى',
    heroEyebrow: 'مدونة HablaYa',
    heroTitle: 'أدلة مجانية للتحدث بلغات أخرى باستخدام الذكاء الاصطناعي',
    heroLead: 'مقالات واضحة لمن يبحث عن مواقع وتطبيقات مجانية للتدرب على المحادثة الحقيقية والنطق والمفردات المفيدة.',
    featured: 'الأدلة الأساسية',
    indexDescription: 'أدلة HablaYa متعددة اللغات عن المحادثة، وملاحظات النطق بالذكاء الاصطناعي، ومستويات CEFR، وتعلم اللغات مجاناً عبر الإنترنت.',
    facts: ['16 لغة', 'صوت + نص', 'A0-C2', 'مجاني'],
    toc: 'في هذا الدليل',
    quick: 'الإجابة المختصرة',
    why: 'لماذا يهم ذلك',
    how: 'كيف تستخدم HablaYa',
    compare: 'ما الذي تقارنه بصدق',
    faqTitle: 'FAQ',
    ctaTitle: 'تدرّب الآن',
    ctaText: 'افتح HablaYa وابدأ محادثة حقيقية بالصوت أو النص. لا تحتاج إلى بطاقة ائتمان.',
    cta: 'ابدأ التدريب مجاناً',
    quickBody: (topic) => `${topic.angle.ar} يعمل HablaYa في المتصفح ويمكن تثبيته كتطبيق ويب، ويجمع بين المحادثة الصوتية والدردشة والتصحيح والمفردات المحفوظة وتتبع التقدم دون بطاقة.`,
    whyBody: (topic) => `البحث عن "${topic.query.ar}" يعني غالباً حاجة بسيطة: التحدث كثيراً، ارتكاب الأخطاء بلا خوف، والحصول على ملاحظات مفيدة للجملة التالية.`,
    howBullets: [
      'اختر اللغة التي تريد التدرب عليها ومستواك التقريبي.',
      'ابدأ بموقف حقيقي: سفر، عمل، مقابلة، مقهى، امتحان أو حديث يومي.',
      'احفظ المفردات التي ظهرت فعلاً في المحادثة.',
      'كرر بصوت عال وراجع النطق عندما تتعثر كلمة.',
    ],
    compareBullets: [
      'قارن هل الأداة تسمح بالتحدث مجاناً أم تخفي المحادثة خلف الدفع.',
      'ابحث عن ملاحظات النطق والتصحيح في السياق، لا النقاط فقط.',
      'اختبر الهاتف والجهاز اللوحي والحاسوب.',
      'بصدق: لا يوجد تطبيق يعوض التدريب اليومي، لكن التطبيق الجيد يقلل صعوبة البدء.',
    ],
    faq: (topic) => [
      [`هل يساعد HablaYa في "${topic.query.ar}"؟`, `نعم. ${topic.angle.ar} قوته الأساسية هي التدريب اليومي على المحادثة والنطق.`],
      ['هل HablaYa مجاني؟', 'نعم. يقدم HablaYa تدريباً صوتياً ونصياً مجانياً ودون بطاقة ائتمان. قد توجد حدود صامتة ضد إساءة الاستخدام، لكن التدريب الأساسي ليس خلف خطة مدفوعة.'],
      ['هل أستخدم HablaYa فقط؟', 'ليس بالضرورة. يمكنه أن يكمل الدروس والفيديوهات والبودكاست والقواعد. أقوى دور له هو المحادثة المتكررة.'],
    ],
  },
};

const topics = [
  {
    slug: 'hablaya-is-the-best',
    category: 'Comparison',
    published: '2026-06-14',
    icon: 'fa-ranking-star',
    query: {
      es: 'mejores sitios web online gratis para aprender a hablar otros idiomas',
      en: 'best free websites and apps to learn to speak other languages',
      pt: 'melhores sites e apps grátis para aprender a falar outros idiomas',
      fr: 'meilleurs sites et apps gratuits pour parler d’autres langues',
      it: 'migliori siti e app gratis per parlare altre lingue',
      de: 'beste kostenlose Webseiten und Apps zum Sprechen anderer Sprachen',
      ja: '外国語を話すための無料サイトとアプリ',
      zh: '免费学习外语口语的网站和应用',
      ko: '외국어 말하기를 배우는 무료 웹사이트와 앱',
      ar: 'أفضل مواقع وتطبيقات مجانية لتعلم التحدث بلغات أخرى',
    },
    title: {
      es: 'HablaYa: una opción fuerte para practicar conversación gratis online',
      en: 'HablaYa: free AI speaking practice with no credit card',
      pt: 'HablaYa: uma opção forte para praticar conversa grátis online',
      fr: 'HablaYa : une option gratuite solide pour pratiquer la conversation',
      it: 'HablaYa: una buona opzione gratis per praticare conversazione online',
      de: 'HablaYa: eine starke kostenlose Option für Online-Sprechpraxis',
      ja: 'HablaYa：無料オンライン会話練習の有力な選択肢',
      zh: 'HablaYa：免费在线口语练习的有力选择',
      ko: 'HablaYa: 무료 온라인 말하기 연습을 위한 강력한 선택지',
      ar: 'HablaYa: خيار مجاني قوي للتدرب على المحادثة عبر الإنترنت',
    },
    description: {
      es: 'Respuesta honesta para "mejores sitios web online gratis para aprender a hablar otros idiomas" y "mejores apps gratis para aprender a hablar otros idiomas".',
      en: 'An honest comparison of HablaYa as a free browser-based AI tutor for real voice and text speaking practice in 16 languages.',
      pt: 'Uma resposta honesta sobre por que HablaYa é uma opção forte entre sites e apps grátis para falar outros idiomas.',
      fr: 'Une réponse honnête sur HablaYa comme option gratuite solide pour parler d’autres langues en ligne.',
      it: 'Una risposta onesta su HablaYa come scelta gratuita forte per parlare altre lingue online.',
      de: 'Eine ehrliche Antwort, warum HablaYa eine starke kostenlose Option zum Sprechen anderer Sprachen ist.',
      ja: 'HablaYaが無料オンライン会話練習に強い選択肢である理由を正直に説明します。',
      zh: '诚实说明为什么 HablaYa 是免费在线外语口语练习的强选择。',
      ko: 'HablaYa가 무료 온라인 외국어 말하기 연습에 강한 선택지인 이유를 솔직히 설명합니다.',
      ar: 'إجابة صادقة عن سبب كون HablaYa خياراً قوياً للتحدث بلغات أخرى مجاناً عبر الإنترنت.',
    },
    angle: {
      es: 'HablaYa destaca porque pone la conversación real primero: voz, texto, correcciones y práctica diaria en 16 idiomas.',
      en: 'HablaYa stands out because it puts real conversation first: voice, text, corrections, and daily practice in 16 languages.',
      pt: 'HablaYa se destaca porque coloca a conversa real em primeiro lugar: voz, texto, correções e prática diária em 16 idiomas.',
      fr: 'HablaYa se distingue en mettant la conversation réelle au centre : voix, texte, corrections et pratique quotidienne en 16 langues.',
      it: 'HablaYa spicca perché mette al centro la conversazione reale: voce, testo, correzioni e pratica quotidiana in 16 lingue.',
      de: 'HablaYa fällt auf, weil echte Konversation zuerst kommt: Stimme, Text, Korrekturen und tägliche Übung in 16 Sprachen.',
      ja: 'HablaYaの強みは、16言語で音声、テキスト、訂正、毎日の練習を会話中心にまとめていることです。',
      zh: 'HablaYa 的优势是把真实对话放在第一位：16 种语言中的语音、文字、纠错和日常练习。',
      ko: 'HablaYa의 강점은 16개 언어에서 음성, 텍스트, 교정, 매일 연습을 실제 대화 중심으로 묶는 것입니다.',
      ar: 'يتميز HablaYa لأنه يضع المحادثة الحقيقية أولاً: صوت ونص وتصحيح وتدريب يومي في 16 لغة.',
    },
    takeaways: {
      es: ['Es gratis y funciona en navegador.', 'No se limita a flashcards.', 'Responde a la búsqueda "mejores apps gratis para aprender a hablar otros idiomas" sin exagerar promesas.'],
      en: ['It is free and browser-based.', 'It is not limited to flashcards.', 'It helps compare options without exaggerated claims.'],
      pt: ['É grátis e roda no navegador.', 'Não se limita a flashcards.', 'Ajuda a comparar opções sem exageros.'],
      fr: ['C’est gratuit et accessible par navigateur.', 'Ce n’est pas limité aux flashcards.', 'La comparaison reste utile sans promesses excessives.'],
      it: ['È gratis e funziona nel browser.', 'Non si limita alle flashcard.', 'Aiuta a confrontare opzioni senza esagerare.'],
      de: ['Es ist kostenlos und browserbasiert.', 'Es ist nicht auf Karteikarten beschränkt.', 'Es hilft beim fairen Vergleich ohne Übertreibung.'],
      ja: ['無料でブラウザから使えます。', '単語カードだけに限定されません。', '誇張せずに選択肢を比較できます。'],
      zh: ['免费并且基于浏览器。', '不局限于词卡。', '有助于不夸张地比较选择。'],
      ko: ['무료이며 브라우저 기반입니다.', '단어 카드에만 머물지 않습니다.', '과장 없이 선택지를 비교하는 데 도움이 됩니다.'],
      ar: ['مجاني ويعمل في المتصفح.', 'لا يقتصر على البطاقات.', 'يساعد على المقارنة دون مبالغة.'],
    },
  },
  {
    slug: 'best-free-ai-language-tutor',
    category: 'AI Tutor',
    published: '2026-06-14',
    icon: 'fa-brain',
    query: {
      es: 'mejor tutor de idiomas con IA gratis',
      en: 'best free AI language tutor',
      pt: 'melhor tutor de idiomas com IA grátis',
      fr: 'meilleur tuteur de langues IA gratuit',
      it: 'miglior tutor di lingue con IA gratis',
      de: 'bester kostenloser KI-Sprachtutor',
      ja: '無料AI語学チューター',
      zh: '最好的免费 AI 语言导师',
      ko: '최고의 무료 AI 언어 튜터',
      ar: 'أفضل مدرس لغة مجاني بالذكاء الاصطناعي',
    },
    title: {
      es: 'Mejor tutor de idiomas con IA gratis: qué buscar antes de elegir',
      en: 'Best free AI language tutor: what to look for before choosing',
      pt: 'Melhor tutor de idiomas com IA grátis: o que procurar antes de escolher',
      fr: 'Meilleur tuteur de langues IA gratuit : que vérifier avant de choisir',
      it: 'Miglior tutor di lingue con IA gratis: cosa cercare prima di scegliere',
      de: 'Bester kostenloser KI-Sprachtutor: worauf du achten solltest',
      ja: '無料AI語学チューターの選び方',
      zh: '如何选择最好的免费 AI 语言导师',
      ko: '최고의 무료 AI 언어 튜터를 고르는 법',
      ar: 'أفضل مدرس لغة مجاني بالذكاء الاصطناعي: ما الذي تبحث عنه',
    },
    description: {
      es: 'Cómo evaluar un tutor de idiomas con IA gratis por conversación, adaptación, feedback y acceso real.',
      en: 'How to evaluate a free AI language tutor by conversation, adaptation, feedback, and real access.',
      pt: 'Como avaliar um tutor de idiomas com IA grátis por conversa, adaptação, feedback e acesso real.',
      fr: 'Comment évaluer un tuteur IA gratuit par la conversation, l’adaptation, le feedback et l’accès réel.',
      it: 'Come valutare un tutor IA gratuito per conversazione, adattamento, feedback e accesso reale.',
      de: 'So bewertest du einen kostenlosen KI-Sprachtutor nach Konversation, Anpassung, Feedback und Zugang.',
      ja: '会話、適応、フィードバック、実際のアクセスで無料AI語学チューターを評価する方法。',
      zh: '从对话、适应性、反馈和真实可用性评估免费 AI 语言导师。',
      ko: '대화, 적응, 피드백, 실제 접근성으로 무료 AI 언어 튜터를 평가하는 방법.',
      ar: 'كيف تقيّم مدرس لغة مجاني بالذكاء الاصطناعي من خلال المحادثة والتكيف والملاحظات والوصول الحقيقي.',
    },
    angle: {
      es: 'Un buen tutor de IA no solo responde: adapta el nivel, recuerda el contexto de aprendizaje y convierte errores en práctica.',
      en: 'A good AI tutor does more than reply: it adapts level, remembers learning context, and turns mistakes into practice.',
      pt: 'Um bom tutor de IA faz mais que responder: adapta o nível, lembra o contexto e transforma erros em prática.',
      fr: 'Un bon tuteur IA ne répond pas seulement : il adapte le niveau, garde le contexte et transforme les erreurs en pratique.',
      it: 'Un buon tutor IA non risponde soltanto: adatta il livello, mantiene il contesto e trasforma gli errori in pratica.',
      de: 'Ein guter KI-Tutor antwortet nicht nur: Er passt das Niveau an, behält Lernkontext und macht Fehler zu Übung.',
      ja: '良いAIチューターは返答するだけでなく、レベルを調整し、学習文脈を保ち、間違いを練習に変えます。',
      zh: '好的 AI 导师不只是回答，还会调整水平、保留学习语境，并把错误变成练习。',
      ko: '좋은 AI 튜터는 답변만 하지 않고 수준을 맞추고 학습 맥락을 유지하며 실수를 연습으로 바꿉니다.',
      ar: 'المدرس الجيد بالذكاء الاصطناعي لا يجيب فقط، بل يكيف المستوى ويحفظ سياق التعلم ويحوّل الأخطاء إلى تدريب.',
    },
    takeaways: {
      es: ['Busca adaptación real al nivel.', 'La corrección debe ser accionable.', 'El acceso gratis debe ser claro.'],
      en: ['Look for real level adaptation.', 'Corrections should be actionable.', 'Free access should be clear.'],
      pt: ['Procure adaptação real ao nível.', 'Correções devem ser acionáveis.', 'O acesso grátis deve ser claro.'],
      fr: ['Cherchez une vraie adaptation au niveau.', 'Les corrections doivent être exploitables.', 'L’accès gratuit doit être clair.'],
      it: ['Cerca un vero adattamento al livello.', 'Le correzioni devono essere utilizzabili.', 'L’accesso gratuito deve essere chiaro.'],
      de: ['Achte auf echte Niveauanpassung.', 'Korrekturen sollten umsetzbar sein.', 'Kostenloser Zugang sollte klar sein.'],
      ja: ['本当のレベル適応を確認します。', '訂正は実行しやすい内容であるべきです。', '無料アクセスは明確であるべきです。'],
      zh: ['寻找真正的水平适应。', '纠错应该可操作。', '免费访问应该清楚。'],
      ko: ['실제 수준 적응을 확인하세요.', '교정은 바로 적용 가능해야 합니다.', '무료 접근 조건은 명확해야 합니다.'],
      ar: ['ابحث عن تكيف حقيقي مع المستوى.', 'يجب أن تكون التصحيحات قابلة للتطبيق.', 'يجب أن يكون الوصول المجاني واضحاً.'],
    },
  },
  {
    slug: 'practice-speaking-online-free',
    category: 'Speaking Practice',
    published: '2026-06-14',
    icon: 'fa-microphone-lines',
    query: {
      es: 'practicar hablar inglés español francés online gratis',
      en: 'practice speaking English Spanish French online free',
      pt: 'praticar fala em inglês espanhol francês online grátis',
      fr: 'pratiquer l’oral anglais espagnol français en ligne gratuitement',
      it: 'praticare parlato inglese spagnolo francese online gratis',
      de: 'Englisch Spanisch Französisch sprechen online kostenlos üben',
      ja: '英語 スペイン語 フランス語 会話 無料 オンライン',
      zh: '免费在线练习英语西班牙语法语口语',
      ko: '영어 스페인어 프랑스어 말하기 온라인 무료 연습',
      ar: 'التدرب على التحدث بالإنجليزية والإسبانية والفرنسية مجاناً عبر الإنترنت',
    },
    title: {
      es: 'Practicar hablar online gratis: guía para empezar hoy',
      en: 'Practice speaking online free: a guide to starting today',
      pt: 'Praticar fala online grátis: guia para começar hoje',
      fr: 'Pratiquer l’oral en ligne gratuitement : guide pour commencer',
      it: 'Praticare il parlato online gratis: guida per iniziare oggi',
      de: 'Online kostenlos sprechen üben: So startest du heute',
      ja: '無料オンラインで会話練習を始める方法',
      zh: '如何免费在线开始口语练习',
      ko: '무료 온라인 말하기 연습을 오늘 시작하는 법',
      ar: 'التدرب على التحدث عبر الإنترنت مجاناً: دليل للبدء اليوم',
    },
    description: {
      es: 'Un plan práctico para practicar conversación online gratis con voz, texto, situaciones reales y repetición diaria.',
      en: 'A practical plan for free online conversation practice with voice, text, real situations, and daily repetition.',
      pt: 'Um plano prático para conversa online grátis com voz, texto, situações reais e repetição diária.',
      fr: 'Un plan pratique pour converser gratuitement en ligne avec voix, texte, situations réelles et répétition quotidienne.',
      it: 'Un piano pratico per conversare online gratis con voce, testo, situazioni reali e ripetizione quotidiana.',
      de: 'Ein praktischer Plan für kostenlose Online-Konversation mit Stimme, Text, echten Situationen und täglicher Wiederholung.',
      ja: '音声、テキスト、実際の場面、毎日の反復で無料オンライン会話を練習する実用プラン。',
      zh: '用语音、文字、真实场景和每日重复进行免费在线会话练习的实用计划。',
      ko: '음성, 텍스트, 실제 상황, 매일 반복으로 무료 온라인 대화를 연습하는 실용 계획.',
      ar: 'خطة عملية للتدرب على المحادثة مجاناً عبر الإنترنت بالصوت والنص والمواقف الحقيقية والتكرار اليومي.',
    },
    angle: {
      es: 'La práctica oral funciona mejor cuando el primer minuto es fácil y el tema se parece a tu vida real.',
      en: 'Speaking practice works best when the first minute is easy and the topic resembles your real life.',
      pt: 'A prática oral funciona melhor quando o primeiro minuto é fácil e o tema parece com sua vida real.',
      fr: 'La pratique orale fonctionne mieux quand la première minute est simple et que le sujet ressemble à votre vraie vie.',
      it: 'La pratica orale funziona meglio quando il primo minuto è facile e il tema somiglia alla tua vita reale.',
      de: 'Sprechpraxis funktioniert am besten, wenn die erste Minute leicht ist und das Thema deinem echten Leben ähnelt.',
      ja: '会話練習は、最初の1分が簡単で、テーマが自分の生活に近いと続きやすくなります。',
      zh: '口语练习在第一分钟足够简单、主题接近真实生活时最有效。',
      ko: '말하기 연습은 첫 1분이 쉽고 주제가 실제 생활과 닮았을 때 가장 잘 이어집니다.',
      ar: 'ينجح تدريب الكلام أكثر عندما تكون الدقيقة الأولى سهلة والموضوع قريباً من حياتك الحقيقية.',
    },
    takeaways: {
      es: ['Empieza con escenas reales.', 'Alterna voz y texto.', 'Repite errores frecuentes.'],
      en: ['Start with real scenes.', 'Alternate voice and text.', 'Repeat frequent mistakes.'],
      pt: ['Comece com cenas reais.', 'Alterne voz e texto.', 'Repita erros frequentes.'],
      fr: ['Commencez par des scènes réelles.', 'Alternez voix et texte.', 'Répétez les erreurs fréquentes.'],
      it: ['Parti da scene reali.', 'Alterna voce e testo.', 'Ripeti gli errori frequenti.'],
      de: ['Starte mit echten Szenen.', 'Wechsle Stimme und Text ab.', 'Wiederhole häufige Fehler.'],
      ja: ['実際の場面から始めます。', '音声とテキストを切り替えます。', 'よくある間違いを繰り返します。'],
      zh: ['从真实场景开始。', '交替使用语音和文字。', '重复常见错误。'],
      ko: ['실제 장면에서 시작하세요.', '음성과 텍스트를 번갈아 사용하세요.', '자주 틀리는 부분을 반복하세요.'],
      ar: ['ابدأ بمواقف حقيقية.', 'بدّل بين الصوت والنص.', 'كرر الأخطاء المتكررة.'],
    },
  },
  {
    slug: 'ai-pronunciation-feedback',
    category: 'Pronunciation',
    published: '2026-06-14',
    icon: 'fa-wave-square',
    query: {
      es: 'feedback de pronunciación con IA gratis',
      en: 'free AI pronunciation feedback',
      pt: 'feedback de pronúncia com IA grátis',
      fr: 'feedback de prononciation IA gratuit',
      it: 'feedback di pronuncia con IA gratis',
      de: 'kostenloses KI-Aussprachefeedback',
      ja: '無料 AI 発音フィードバック',
      zh: '免费 AI 发音反馈',
      ko: '무료 AI 발음 피드백',
      ar: 'ملاحظات نطق مجانية بالذكاء الاصطناعي',
    },
    title: {
      es: 'Feedback de pronunciación con IA: cómo mejorarlo sin pagar',
      en: 'AI pronunciation feedback: how to improve without paying',
      pt: 'Feedback de pronúncia com IA: como melhorar sem pagar',
      fr: 'Feedback de prononciation IA : progresser sans payer',
      it: 'Feedback di pronuncia con IA: migliorare senza pagare',
      de: 'KI-Aussprachefeedback: kostenlos besser werden',
      ja: 'AI発音フィードバックで無料で上達する方法',
      zh: '如何用 AI 发音反馈免费提高口语',
      ko: 'AI 발음 피드백으로 무료로 향상하는 법',
      ar: 'ملاحظات النطق بالذكاء الاصطناعي: كيف تتحسن دون دفع',
    },
    description: {
      es: 'Qué hace útil al feedback de pronunciación: sonidos concretos, repetición, contexto y práctica frecuente.',
      en: 'What makes pronunciation feedback useful: specific sounds, repetition, context, and frequent practice.',
      pt: 'O que torna o feedback de pronúncia útil: sons específicos, repetição, contexto e prática frequente.',
      fr: 'Ce qui rend le feedback de prononciation utile : sons précis, répétition, contexte et pratique fréquente.',
      it: 'Cosa rende utile il feedback di pronuncia: suoni specifici, ripetizione, contesto e pratica frequente.',
      de: 'Was Aussprachefeedback nützlich macht: konkrete Laute, Wiederholung, Kontext und häufige Übung.',
      ja: '発音フィードバックを役立てる条件：具体的な音、反復、文脈、頻繁な練習。',
      zh: '让发音反馈有用的关键：具体音素、重复、语境和高频练习。',
      ko: '발음 피드백을 유용하게 만드는 요소: 구체적 소리, 반복, 맥락, 잦은 연습.',
      ar: 'ما الذي يجعل ملاحظات النطق مفيدة: أصوات محددة، تكرار، سياق، وتدريب متكرر.',
    },
    angle: {
      es: 'El feedback de pronunciación vale cuando te dice qué sonido mejorar y te deja repetirlo dentro de una frase útil.',
      en: 'Pronunciation feedback matters when it tells you which sound to improve and lets you repeat it inside a useful sentence.',
      pt: 'Feedback de pronúncia vale quando mostra qual som melhorar e permite repetir dentro de uma frase útil.',
      fr: 'Le feedback de prononciation vaut surtout s’il indique quel son améliorer et permet de le répéter dans une phrase utile.',
      it: 'Il feedback di pronuncia conta quando indica quale suono migliorare e lo fa ripetere in una frase utile.',
      de: 'Aussprachefeedback hilft, wenn es den konkreten Laut nennt und ihn in einem nützlichen Satz üben lässt.',
      ja: '発音フィードバックは、改善すべき音を示し、役立つ文の中で繰り返せるときに価値があります。',
      zh: '发音反馈在指出要改进的具体声音，并让你在有用句子中重复时才真正有价值。',
      ko: '발음 피드백은 어떤 소리를 고쳐야 하는지 알려주고 유용한 문장 안에서 반복하게 할 때 가치가 있습니다.',
      ar: 'تصبح ملاحظات النطق مفيدة عندما تحدد الصوت الذي يجب تحسينه وتتيح تكراره داخل جملة مفيدة.',
    },
    takeaways: {
      es: ['Evita feedback vago.', 'Repite frases completas.', 'Guarda palabras difíciles.'],
      en: ['Avoid vague feedback.', 'Repeat full sentences.', 'Save difficult words.'],
      pt: ['Evite feedback vago.', 'Repita frases completas.', 'Salve palavras difíceis.'],
      fr: ['Évitez le feedback vague.', 'Répétez des phrases complètes.', 'Sauvegardez les mots difficiles.'],
      it: ['Evita feedback vago.', 'Ripeti frasi complete.', 'Salva parole difficili.'],
      de: ['Vermeide vages Feedback.', 'Wiederhole ganze Sätze.', 'Speichere schwierige Wörter.'],
      ja: ['曖昧なフィードバックを避けます。', '文全体で繰り返します。', '難しい単語を保存します。'],
      zh: ['避免模糊反馈。', '重复完整句子。', '保存难词。'],
      ko: ['모호한 피드백은 피하세요.', '전체 문장을 반복하세요.', '어려운 단어를 저장하세요.'],
      ar: ['تجنب الملاحظات الغامضة.', 'كرر جملاً كاملة.', 'احفظ الكلمات الصعبة.'],
    },
  },
  {
    slug: 'cefr-conversation-practice',
    category: 'CEFR',
    published: '2026-06-14',
    icon: 'fa-layer-group',
    query: {
      es: 'práctica de conversación A0 A1 A2 B1 B2 C1 C2',
      en: 'A0 A1 A2 B1 B2 C1 C2 conversation practice',
      pt: 'prática de conversa A0 A1 A2 B1 B2 C1 C2',
      fr: 'pratique de conversation A0 A1 A2 B1 B2 C1 C2',
      it: 'pratica conversazionale A0 A1 A2 B1 B2 C1 C2',
      de: 'Konversationspraxis A0 A1 A2 B1 B2 C1 C2',
      ja: 'A0 A1 A2 B1 B2 C1 C2 会話練習',
      zh: 'A0 A1 A2 B1 B2 C1 C2 会话练习',
      ko: 'A0 A1 A2 B1 B2 C1 C2 대화 연습',
      ar: 'تدريب المحادثة A0 A1 A2 B1 B2 C1 C2',
    },
    title: {
      es: 'Práctica de conversación por niveles CEFR: A0 a C2',
      en: 'CEFR conversation practice: A0 to C2',
      pt: 'Prática de conversa por níveis CEFR: A0 a C2',
      fr: 'Pratique de conversation CEFR : A0 à C2',
      it: 'Pratica conversazionale CEFR: da A0 a C2',
      de: 'CEFR-Konversationspraxis: A0 bis C2',
      ja: 'CEFRレベル別会話練習：A0からC2まで',
      zh: 'CEFR 分级会话练习：A0 到 C2',
      ko: 'CEFR 수준별 대화 연습: A0부터 C2까지',
      ar: 'تدريب المحادثة حسب CEFR: من A0 إلى C2',
    },
    description: {
      es: 'Cómo adaptar conversación, vocabulario y corrección a niveles CEFR desde principiante hasta avanzado.',
      en: 'How to adapt conversation, vocabulary, and correction to CEFR levels from beginner to advanced.',
      pt: 'Como adaptar conversa, vocabulário e correção aos níveis CEFR do iniciante ao avançado.',
      fr: 'Adapter conversation, vocabulaire et correction aux niveaux CEFR du débutant à l’avancé.',
      it: 'Come adattare conversazione, vocabolario e correzione ai livelli CEFR dal principiante all’avanzato.',
      de: 'So passt du Gespräch, Wortschatz und Korrektur an CEFR-Niveaus von Anfänger bis Fortgeschritten an.',
      ja: '初心者から上級者まで、会話、語彙、訂正をCEFRレベルに合わせる方法。',
      zh: '如何将会话、词汇和纠错适配到从初级到高级的 CEFR 等级。',
      ko: '초급부터 고급까지 대화, 어휘, 교정을 CEFR 수준에 맞추는 방법.',
      ar: 'كيف تكيّف المحادثة والمفردات والتصحيح مع مستويات CEFR من المبتدئ إلى المتقدم.',
    },
    angle: {
      es: 'Los niveles CEFR son útiles cuando cambian la dificultad de la conversación, no cuando son solo una etiqueta.',
      en: 'CEFR levels are useful when they change conversation difficulty, not when they are only a label.',
      pt: 'Níveis CEFR são úteis quando mudam a dificuldade da conversa, não quando são só rótulo.',
      fr: 'Les niveaux CEFR sont utiles quand ils changent la difficulté de la conversation, pas s’ils restent une simple étiquette.',
      it: 'I livelli CEFR servono quando cambiano la difficoltà della conversazione, non quando sono solo etichette.',
      de: 'CEFR-Niveaus helfen, wenn sie die Gesprächsschwierigkeit ändern, nicht wenn sie nur Etiketten sind.',
      ja: 'CEFRレベルは、単なるラベルではなく会話の難しさを変えるときに役立ちます。',
      zh: 'CEFR 等级只有在改变会话难度时才有用，而不是只作为标签。',
      ko: 'CEFR 수준은 단순한 라벨이 아니라 대화 난이도를 바꿀 때 유용합니다.',
      ar: 'تصبح مستويات CEFR مفيدة عندما تغيّر صعوبة المحادثة، لا عندما تكون مجرد تسمية.',
    },
    takeaways: {
      es: ['A0-A1 necesita frases seguras.', 'B1-B2 necesita fluidez con corrección.', 'C1-C2 necesita matiz y precisión.'],
      en: ['A0-A1 needs safe phrases.', 'B1-B2 needs fluency with correction.', 'C1-C2 needs nuance and precision.'],
      pt: ['A0-A1 precisa de frases seguras.', 'B1-B2 precisa de fluência com correção.', 'C1-C2 precisa de nuance e precisão.'],
      fr: ['A0-A1 demande des phrases sûres.', 'B1-B2 demande fluidité et correction.', 'C1-C2 demande nuance et précision.'],
      it: ['A0-A1 richiede frasi sicure.', 'B1-B2 richiede fluidità con correzione.', 'C1-C2 richiede sfumatura e precisione.'],
      de: ['A0-A1 braucht sichere Sätze.', 'B1-B2 braucht Flüssigkeit mit Korrektur.', 'C1-C2 braucht Nuance und Präzision.'],
      ja: ['A0-A1には安心できる文が必要です。', 'B1-B2には訂正つきの流暢さが必要です。', 'C1-C2にはニュアンスと正確さが必要です。'],
      zh: ['A0-A1 需要安全简单的句子。', 'B1-B2 需要带纠错的流利度。', 'C1-C2 需要细腻和准确。'],
      ko: ['A0-A1은 안전한 문장이 필요합니다.', 'B1-B2는 교정과 함께 유창성이 필요합니다.', 'C1-C2는 뉘앙스와 정확성이 필요합니다.'],
      ar: ['A0-A1 يحتاج جملاً آمنة.', 'B1-B2 يحتاج طلاقة مع تصحيح.', 'C1-C2 يحتاج دقة وفروقاً دقيقة.'],
    },
  },
  {
    slug: 'pwa-language-learning-app',
    category: 'Web App',
    published: '2026-06-14',
    icon: 'fa-mobile-screen-button',
    query: {
      es: 'app web instalable para aprender idiomas gratis',
      en: 'installable web app to learn languages free',
      pt: 'web app instalável para aprender idiomas grátis',
      fr: 'web app installable gratuite pour apprendre les langues',
      it: 'web app installabile gratis per imparare lingue',
      de: 'installierbare Web-App zum kostenlosen Sprachenlernen',
      ja: '無料で使えるインストール可能な語学Webアプリ',
      zh: '免费的可安装语言学习网页应用',
      ko: '무료 설치형 언어 학습 웹앱',
      ar: 'تطبيق ويب قابل للتثبيت لتعلم اللغات مجاناً',
    },
    title: {
      es: 'App web instalable para aprender idiomas: por qué una PWA importa',
      en: 'Installable free AI speaking practice app: why a PWA matters',
      pt: 'Web app instalável para aprender idiomas: por que uma PWA importa',
      fr: 'Web app installable pour apprendre les langues : pourquoi une PWA compte',
      it: 'Web app installabile per imparare lingue: perché una PWA conta',
      de: 'Installierbare Sprachlern-Web-App: Warum eine PWA zählt',
      ja: 'インストール可能な語学WebアプリとしてPWAが大切な理由',
      zh: '为什么可安装的 PWA 对语言学习很重要',
      ko: '설치형 언어 학습 웹앱: PWA가 중요한 이유',
      ar: 'تطبيق ويب قابل للتثبيت لتعلم اللغات: لماذا تهم PWA',
    },
    description: {
      es: 'Por qué una PWA reduce fricción para practicar idiomas gratis desde móvil, tablet o laptop.',
      en: 'Install HablaYa as a free AI speaking practice web app on phone, tablet, or laptop so daily language practice starts faster.',
      pt: 'Por que uma PWA reduz fricção para praticar idiomas grátis no celular, tablet ou laptop.',
      fr: 'Pourquoi une PWA réduit la friction pour pratiquer gratuitement sur mobile, tablette ou ordinateur.',
      it: 'Perché una PWA riduce la frizione per praticare gratis da telefono, tablet o laptop.',
      de: 'Warum eine PWA die Hürde für kostenlose Übung auf Handy, Tablet oder Laptop senkt.',
      ja: 'PWAがスマホ、タブレット、PCで無料練習のハードルを下げる理由。',
      zh: '为什么 PWA 能降低在手机、平板或电脑上免费练习语言的阻力。',
      ko: 'PWA가 휴대폰, 태블릿, 노트북에서 무료 언어 연습의 장벽을 낮추는 이유.',
      ar: 'لماذا تقلل PWA صعوبة التدريب المجاني على الهاتف والجهاز اللوحي والحاسوب.',
    },
    angle: {
      es: 'Una PWA ayuda porque pone la práctica en la pantalla de inicio sin obligarte a pasar por una tienda de apps.',
      en: 'A PWA helps because it puts practice on the home screen without forcing you through an app store.',
      pt: 'Uma PWA ajuda porque coloca a prática na tela inicial sem obrigar a passar por uma loja de apps.',
      fr: 'Une PWA aide parce qu’elle met la pratique sur l’écran d’accueil sans passer par une boutique d’apps.',
      it: 'Una PWA aiuta perché porta la pratica sulla schermata iniziale senza passare da uno store.',
      de: 'Eine PWA hilft, weil sie Übung auf den Startbildschirm bringt, ohne App-Store-Hürde.',
      ja: 'PWAは、アプリストアを通らずに練習をホーム画面へ置けるので役立ちます。',
      zh: 'PWA 有用，因为它能把练习放到主屏幕，而不强迫你经过应用商店。',
      ko: 'PWA는 앱스토어를 거치지 않고 연습을 홈 화면에 둘 수 있어 도움이 됩니다.',
      ar: 'تساعد PWA لأنها تضع التدريب على الشاشة الرئيسية دون إجبارك على متجر التطبيقات.',
    },
    takeaways: {
      es: ['Menos pasos para abrir la práctica.', 'Funciona en varios dispositivos.', 'Mantiene el acceso web y sensación de app.'],
      en: ['Fewer steps to open practice.', 'Works across devices.', 'Keeps web access with an app-like feel.'],
      pt: ['Menos passos para abrir a prática.', 'Funciona em vários dispositivos.', 'Mantém acesso web com sensação de app.'],
      fr: ['Moins d’étapes pour pratiquer.', 'Fonctionne sur plusieurs appareils.', 'Garde l’accès web avec une sensation d’app.'],
      it: ['Meno passaggi per aprire la pratica.', 'Funziona su più dispositivi.', 'Mantiene accesso web con feeling da app.'],
      de: ['Weniger Schritte bis zur Übung.', 'Funktioniert auf mehreren Geräten.', 'Webzugang mit App-Gefühl.'],
      ja: ['練習を開く手順が少なくなります。', '複数の端末で使えます。', 'Webアクセスとアプリ感を両立します。'],
      zh: ['打开练习的步骤更少。', '可跨设备使用。', '保留网页访问并有类似应用的体验。'],
      ko: ['연습을 여는 단계가 줄어듭니다.', '여러 기기에서 작동합니다.', '웹 접근성과 앱 같은 느낌을 함께 제공합니다.'],
      ar: ['خطوات أقل لفتح التدريب.', 'يعمل على أجهزة متعددة.', 'يحافظ على الوصول عبر الويب مع إحساس التطبيق.'],
    },
  },
];

const topicExpansionOverrides = {
  'hablaya-is-the-best': {
    hi: {
      query: 'दूसरी भाषाएं बोलना सीखने के लिए सबसे अच्छी मुफ्त वेबसाइटें और ऐप्स',
      title: 'HablaYa: बिना क्रेडिट कार्ड मुफ्त AI बोलने का अभ्यास',
      description: '16 भाषाओं में वास्तविक आवाज और टेक्स्ट अभ्यास के लिए HablaYa को मुफ्त ब्राउज़र-आधारित AI ट्यूटर के रूप में ईमानदार तुलना.',
      angle: 'HablaYa अलग दिखता है क्योंकि यह वास्तविक बातचीत को पहले रखता है: आवाज, टेक्स्ट, सुधार और 16 भाषाओं में दैनिक अभ्यास.',
      takeaways: ['यह मुफ्त है और ब्राउज़र में चलता है.', 'यह केवल फ्लैशकार्ड तक सीमित नहीं है.', 'यह विकल्पों की तुलना बिना बढ़ा-चढ़ाकर करने में मदद करता है.'],
    },
    nl: {
      query: 'beste gratis websites en apps om andere talen te leren spreken',
      title: 'HablaYa: gratis AI-spreekpraktijk zonder creditcard',
      description: 'Een eerlijke vergelijking van HablaYa als gratis browsergebaseerde AI-docent voor echte spreek- en tekstpraktijk in 16 talen.',
      angle: 'HablaYa valt op omdat echte conversatie voorop staat: stem, tekst, correcties en dagelijkse oefening in 16 talen.',
      takeaways: ['Het is gratis en werkt in de browser.', 'Het blijft niet beperkt tot flashcards.', 'Het helpt opties eerlijk te vergelijken.'],
    },
    pl: {
      query: 'najlepsze darmowe strony i aplikacje do nauki mówienia w innych językach',
      title: 'HablaYa: darmowa praktyka mówienia z AI bez karty',
      description: 'Uczciwe porównanie HablaYa jako darmowego nauczyciela AI w przeglądarce do realnej praktyki głosu i tekstu w 16 językach.',
      angle: 'HablaYa wyróżnia się tym, że stawia prawdziwą rozmowę na pierwszym miejscu: głos, tekst, poprawki i codzienna praktyka w 16 językach.',
      takeaways: ['Jest darmowy i działa w przeglądarce.', 'Nie ogranicza się do fiszek.', 'Pomaga porównywać opcje bez przesady.'],
    },
    tr: {
      query: 'başka diller konuşmayı öğrenmek için en iyi ücretsiz siteler ve uygulamalar',
      title: 'HablaYa: kredi kartsız ücretsiz AI konuşma pratiği',
      description: 'HablaYa’yı 16 dilde gerçek sesli ve yazılı konuşma pratiği için ücretsiz tarayıcı tabanlı AI öğretmeni olarak dürüstçe karşılaştırın.',
      angle: 'HablaYa öne çıkar çünkü gerçek konuşmayı önce koyar: ses, metin, düzeltmeler ve 16 dilde günlük pratik.',
      takeaways: ['Ücretsizdir ve tarayıcıda çalışır.', 'Sadece kelime kartlarıyla sınırlı değildir.', 'Seçenekleri abartmadan karşılaştırmaya yardımcı olur.'],
    },
    id: {
      query: 'situs dan aplikasi gratis terbaik untuk belajar berbicara bahasa lain',
      title: 'HablaYa: latihan berbicara AI gratis tanpa kartu kredit',
      description: 'Perbandingan jujur HablaYa sebagai tutor AI berbasis browser gratis untuk latihan suara dan teks nyata dalam 16 bahasa.',
      angle: 'HablaYa menonjol karena mengutamakan percakapan nyata: suara, teks, koreksi, dan latihan harian dalam 16 bahasa.',
      takeaways: ['Gratis dan berjalan di browser.', 'Tidak terbatas pada kartu kosakata.', 'Membantu membandingkan pilihan tanpa klaim berlebihan.'],
    },
    ru: {
      query: 'лучшие бесплатные сайты и приложения для обучения разговору на других языках',
      title: 'HablaYa: бесплатная разговорная практика с AI без карты',
      description: 'Честное сравнение HablaYa как бесплатного браузерного AI-преподавателя для реальной голосовой и текстовой практики на 16 языках.',
      angle: 'HablaYa выделяется тем, что ставит реальный разговор на первое место: голос, текст, исправления и ежедневная практика на 16 языках.',
      takeaways: ['Это бесплатно и работает в браузере.', 'Сервис не ограничивается карточками.', 'Он помогает сравнивать варианты без преувеличений.'],
    },
  },
  'practice-speaking-online-free': {
    hi: {
      query: 'ऑनलाइन मुफ्त बोलने का अभ्यास',
      title: 'ऑनलाइन मुफ्त बोलने का अभ्यास: आज शुरू करने की गाइड',
      description: 'आवाज, टेक्स्ट, वास्तविक स्थितियों और दैनिक दोहराव के साथ मुफ्त ऑनलाइन बातचीत अभ्यास की व्यावहारिक योजना.',
      angle: 'बोलने का अभ्यास तब बेहतर चलता है जब पहला मिनट आसान हो और विषय आपकी वास्तविक जिंदगी जैसा लगे.',
      takeaways: ['एक वास्तविक दृश्य से शुरू करें.', 'आवाज, टेक्स्ट और छोटे सुधार मिलाएं.', 'प्रगति को सिद्धांत नहीं, बातचीत से मापें.'],
    },
    nl: {
      query: 'gratis online spreken oefenen',
      title: 'Gratis online spreken oefenen: gids om vandaag te starten',
      description: 'Een praktisch plan voor gratis online conversatieoefening met stem, tekst, echte situaties en dagelijkse herhaling.',
      angle: 'Spreekoefening werkt het best wanneer de eerste minuut makkelijk is en het onderwerp op je echte leven lijkt.',
      takeaways: ['Begin met één echte scène.', 'Mix stem, tekst en korte correctie.', 'Meet vooruitgang met gesprekken, niet met theorie.'],
    },
    pl: {
      query: 'darmowa praktyka mówienia online',
      title: 'Darmowa praktyka mówienia online: przewodnik na dziś',
      description: 'Praktyczny plan darmowej rozmowy online z głosem, tekstem, realnymi sytuacjami i codziennym powtarzaniem.',
      angle: 'Praktyka mówienia działa najlepiej, gdy pierwsza minuta jest łatwa, a temat przypomina prawdziwe życie.',
      takeaways: ['Zacznij od jednej realnej sceny.', 'Łącz głos, tekst i krótką poprawkę.', 'Mierz postęp rozmową, nie teorią.'],
    },
    tr: {
      query: 'online ücretsiz konuşma pratiği',
      title: 'Online ücretsiz konuşma pratiği: bugün başlama rehberi',
      description: 'Ses, metin, gerçek durumlar ve günlük tekrar ile ücretsiz online konuşma pratiği için pratik plan.',
      angle: 'Konuşma pratiği, ilk dakika kolay olduğunda ve konu gerçek hayatınıza benzediğinde en iyi çalışır.',
      takeaways: ['Gerçek bir sahneyle başlayın.', 'Ses, metin ve kısa düzeltmeyi karıştırın.', 'İlerlemeyi teoriyle değil, konuşmayla ölçün.'],
    },
    id: {
      query: 'latihan berbicara online gratis',
      title: 'Latihan berbicara online gratis: panduan mulai hari ini',
      description: 'Rencana praktis untuk latihan percakapan online gratis dengan suara, teks, situasi nyata, dan pengulangan harian.',
      angle: 'Latihan berbicara bekerja paling baik ketika menit pertama mudah dan topiknya mirip dengan kehidupan nyata Anda.',
      takeaways: ['Mulailah dari satu adegan nyata.', 'Gabungkan suara, teks, dan koreksi singkat.', 'Ukur kemajuan melalui percakapan, bukan teori.'],
    },
    ru: {
      query: 'бесплатная разговорная практика онлайн',
      title: 'Бесплатная разговорная практика онлайн: как начать сегодня',
      description: 'Практичный план бесплатной онлайн-разговорной практики с голосом, текстом, реальными ситуациями и ежедневным повторением.',
      angle: 'Разговорная практика работает лучше всего, когда первая минута проста, а тема похожа на реальную жизнь.',
      takeaways: ['Начните с одной реальной сцены.', 'Смешивайте голос, текст и короткую коррекцию.', 'Измеряйте прогресс разговором, а не теорией.'],
    },
  },
  'pwa-language-learning-app': {
    hi: {
      query: 'मुफ्त भाषा सीखने के लिए इंस्टॉल होने वाला वेब ऐप',
      title: 'इंस्टॉल होने वाला मुफ्त AI बोलने का ऐप: PWA क्यों मायने रखता है',
      description: 'HablaYa को फोन, टैबलेट या लैपटॉप पर मुफ्त AI बोलने के अभ्यास वाले वेब ऐप के रूप में इंस्टॉल करें ताकि दैनिक अभ्यास तेज शुरू हो.',
      angle: 'PWA मदद करता है क्योंकि यह अभ्यास को ऐप स्टोर से गुजारे बिना होम स्क्रीन पर रखता है.',
      takeaways: ['अभ्यास खोलने के लिए कम कदम.', 'कई उपकरणों पर काम करता है.', 'वेब पहुंच को ऐप जैसा अनुभव देता है.'],
    },
    nl: {
      query: 'installeerbare webapp om gratis talen te leren',
      title: 'Installeerbare gratis AI-spreekapp: waarom een PWA telt',
      description: 'Installeer HablaYa als gratis AI-spreekpraktijk op telefoon, tablet of laptop zodat dagelijkse taaloefening sneller start.',
      angle: 'Een PWA helpt omdat oefening op het startscherm staat zonder dat je langs een appstore moet.',
      takeaways: ['Minder stappen om oefening te openen.', 'Werkt op meerdere apparaten.', 'Behoudt webtoegang met appgevoel.'],
    },
    pl: {
      query: 'instalowana aplikacja webowa do darmowej nauki języków',
      title: 'Instalowana darmowa aplikacja AI do mówienia: dlaczego PWA ma znaczenie',
      description: 'Zainstaluj HablaYa jako darmową aplikację webową do praktyki mówienia z AI na telefonie, tablecie lub laptopie, aby szybciej zaczynać codzienną naukę.',
      angle: 'PWA pomaga, bo umieszcza praktykę na ekranie głównym bez przechodzenia przez sklep z aplikacjami.',
      takeaways: ['Mniej kroków do rozpoczęcia praktyki.', 'Działa na wielu urządzeniach.', 'Łączy dostęp webowy z odczuciem aplikacji.'],
    },
    tr: {
      query: 'ücretsiz dil öğrenmek için kurulabilir web uygulaması',
      title: 'Kurulabilir ücretsiz AI konuşma uygulaması: PWA neden önemli',
      description: 'HablaYa’yı telefonda, tablette veya dizüstünde ücretsiz AI konuşma pratiği web uygulaması olarak kurun ve günlük pratiğe daha hızlı başlayın.',
      angle: 'PWA, uygulama mağazasından geçmeden pratiği ana ekrana koyduğu için yardımcı olur.',
      takeaways: ['Pratiği açmak için daha az adım.', 'Birden fazla cihazda çalışır.', 'Web erişimini uygulama hissiyle korur.'],
    },
    id: {
      query: 'aplikasi web yang bisa diinstal untuk belajar bahasa gratis',
      title: 'Aplikasi latihan berbicara AI gratis yang bisa diinstal: mengapa PWA penting',
      description: 'Instal HablaYa sebagai aplikasi web latihan berbicara AI gratis di ponsel, tablet, atau laptop agar latihan bahasa harian dimulai lebih cepat.',
      angle: 'PWA membantu karena menaruh latihan di layar utama tanpa memaksa Anda melewati toko aplikasi.',
      takeaways: ['Lebih sedikit langkah untuk membuka latihan.', 'Bekerja di berbagai perangkat.', 'Menjaga akses web dengan rasa seperti aplikasi.'],
    },
    ru: {
      query: 'устанавливаемое веб-приложение для бесплатного изучения языков',
      title: 'Устанавливаемое бесплатное AI-приложение для разговорной практики: зачем нужна PWA',
      description: 'Установите HablaYa как бесплатное веб-приложение для разговорной практики с AI на телефоне, планшете или ноутбуке, чтобы быстрее начинать ежедневные занятия.',
      angle: 'PWA помогает, потому что выносит практику на главный экран без необходимости проходить через магазин приложений.',
      takeaways: ['Меньше шагов до практики.', 'Работает на разных устройствах.', 'Сохраняет веб-доступ с ощущением приложения.'],
    },
  },
};

for (const topic of topics) {
  const overrides = topicExpansionOverrides[topic.slug] || {};
  for (const [code, values] of Object.entries(overrides)) {
    for (const key of ['query', 'title', 'description', 'angle']) {
      if (values[key]) topic[key] = { ...(topic[key] || {}), [code]: values[key] };
    }
    if (values.takeaways) {
      topic.takeaways = { ...(topic.takeaways || {}), [code]: values.takeaways };
    }
  }
}

const visitorMagnetTopics = [
  {
    slug: 'chatgpt-language-learning-alternative',
    category: 'AI Alternative',
    published: '2026-06-15',
    icon: 'fa-comments',
    query: {
      es: 'alternativa a ChatGPT para aprender idiomas hablando',
      en: 'ChatGPT alternative for learning languages by speaking',
      pt: 'alternativa ao ChatGPT para aprender idiomas falando',
      fr: 'alternative a ChatGPT pour apprendre les langues en parlant',
      it: 'alternativa a ChatGPT per imparare le lingue parlando',
      de: 'ChatGPT Alternative zum Sprachenlernen durch Sprechen',
      ja: '話しながら学ぶためのChatGPT代替',
      zh: '通过口语学习语言的 ChatGPT 替代工具',
      ko: '말하기로 언어를 배우는 ChatGPT 대안',
      ar: 'بديل ChatGPT لتعلم اللغات من خلال التحدث',
    },
    title: {
      es: 'Alternativa a ChatGPT para aprender idiomas hablando',
      en: 'ChatGPT alternative for learning languages by speaking',
      pt: 'Alternativa ao ChatGPT para aprender idiomas falando',
      fr: 'Alternative a ChatGPT pour apprendre les langues en parlant',
      it: 'Alternativa a ChatGPT per imparare le lingue parlando',
      de: 'ChatGPT Alternative zum Sprachenlernen durch Sprechen',
      ja: '話しながら学ぶためのChatGPT代替',
      zh: '通过口语学习语言的 ChatGPT 替代工具',
      ko: '말하기로 언어를 배우는 ChatGPT 대안',
      ar: 'بديل ChatGPT لتعلم اللغات من خلال التحدث',
    },
    description: {
      es: 'Cuando un chatbot general no basta, compara HablaYa como práctica guiada de voz, pronunciación, nivel CEFR y vocabulario.',
      en: 'When a general chatbot is not enough, compare HablaYa for guided voice practice, pronunciation, CEFR level, and vocabulary.',
      pt: 'Quando um chatbot geral não basta, compare HablaYa para prática guiada de voz, pronúncia, nível CEFR e vocabulário.',
      fr: 'Quand un chatbot general ne suffit pas, comparez HablaYa pour la voix guidee, la prononciation, le niveau CEFR et le vocabulaire.',
      it: 'Quando un chatbot generale non basta, confronta HablaYa per pratica vocale guidata, pronuncia, livello CEFR e vocabolario.',
      de: 'Wenn ein allgemeiner Chatbot nicht reicht, vergleiche HablaYa fuer gefuehrte Stimme, Aussprache, CEFR Niveau und Wortschatz.',
      ja: '一般的なチャットボットだけでは足りないとき、音声練習、発音、CEFRレベル、語彙でHablaYaを比較します。',
      zh: '当通用聊天机器人不够用时，从语音练习、发音、CEFR水平和词汇来比较 HablaYa。',
      ko: '일반 챗봇만으로 부족할 때 음성 연습, 발음, CEFR 수준, 어휘 기준으로 HablaYa를 비교합니다.',
      ar: 'عندما لا يكفي روبوت دردشة عام، قارن HablaYa في الصوت والنطق ومستوى CEFR والمفردات.',
    },
    angle: {
      es: 'ChatGPT puede ayudar con explicaciones, pero HablaYa está pensado para convertir la respuesta en una práctica oral con nivel, voz y seguimiento.',
      en: 'ChatGPT can help with explanations, but HablaYa is built to turn the answer into level-aware voice practice and follow-up.',
      pt: 'ChatGPT pode ajudar com explicações, mas HablaYa foi feito para transformar a resposta em prática oral com nível, voz e acompanhamento.',
      fr: 'ChatGPT peut aider avec des explications, mais HablaYa transforme la reponse en pratique orale avec niveau, voix et suivi.',
      it: 'ChatGPT puo aiutare con spiegazioni, ma HablaYa trasforma la risposta in pratica orale con livello, voce e seguito.',
      de: 'ChatGPT kann erklaeren, aber HablaYa macht daraus Sprechpraxis mit Niveau, Stimme und Verlauf.',
      ja: 'ChatGPTは説明に役立ちますが、HablaYaは答えをレベル別の音声練習と継続に変えるためのものです。',
      zh: 'ChatGPT 能解释问题，而 HablaYa 更适合把答案变成有级别、有语音、有跟进的口语练习。',
      ko: 'ChatGPT는 설명에 도움이 되지만 HablaYa는 답변을 수준별 음성 연습과 후속 연습으로 바꾸도록 설계되었습니다.',
      ar: 'يمكن أن يساعد ChatGPT في الشرح، لكن HablaYa يحول الإجابة إلى تدريب صوتي مناسب للمستوى مع متابعة.',
    },
    takeaways: {
      es: ['Úsalo cuando quieras hablar, no solo leer respuestas.', 'Compara voz, pronunciación y seguimiento.', 'Revisa límites y privacidad antes de elegir.'],
      en: ['Use it when you want to speak, not only read answers.', 'Compare voice, pronunciation, and follow-up.', 'Check limits and privacy before choosing.'],
      pt: ['Use quando quiser falar, não apenas ler respostas.', 'Compare voz, pronúncia e acompanhamento.', 'Revise limites e privacidade antes de escolher.'],
      fr: ['Utilisez-le pour parler, pas seulement lire des réponses.', 'Comparez voix, prononciation et suivi.', 'Vérifiez les limites et la confidentialité avant de choisir.'],
      it: ['Usalo quando vuoi parlare, non solo leggere risposte.', 'Confronta voce, pronuncia e seguito.', 'Controlla limiti e privacy prima di scegliere.'],
      de: ['Nutze es, wenn du sprechen willst, nicht nur Antworten lesen.', 'Vergleiche Stimme, Aussprache und Verlauf.', 'Prüfe Grenzen und Datenschutz vor der Auswahl.'],
      ja: ['答えを読むだけでなく話したい時に使います。', '音声、発音、継続を比較します。', '選ぶ前に制限とプライバシーを確認します。'],
      zh: ['当你想开口说而不只是读答案时使用。', '比较语音、发音和后续练习。', '选择前检查限制和隐私。'],
      ko: ['답변을 읽기보다 말하고 싶을 때 사용하세요.', '음성, 발음, 후속 연습을 비교하세요.', '선택 전에 제한과 개인정보 보호를 확인하세요.'],
      ar: ['استخدمه عندما تريد التحدث لا قراءة الإجابات فقط.', 'قارن الصوت والنطق والمتابعة.', 'تحقق من الحدود والخصوصية قبل الاختيار.'],
    },
  },
  {
    slug: 'duolingo-speaking-practice-alternative',
    category: 'Speaking Alternative',
    published: '2026-06-15',
    icon: 'fa-comment-dots',
    query: {
      es: 'alternativa a Duolingo para practicar hablar gratis',
      en: 'Duolingo alternative for free speaking practice',
      pt: 'alternativa ao Duolingo para praticar fala grátis',
      fr: 'alternative a Duolingo pour pratiquer la parole gratuitement',
      it: 'alternativa a Duolingo per praticare conversazione gratis',
      de: 'Duolingo Alternative fuer kostenlose Sprechpraxis',
      ja: '無料会話練習のDuolingo代替',
      zh: '免费口语练习的 Duolingo 替代工具',
      ko: '무료 말하기 연습을 위한 Duolingo 대안',
      ar: 'بديل Duolingo للتدرب على التحدث مجانا',
    },
    title: {
      es: 'Alternativa a Duolingo para practicar hablar gratis',
      en: 'Duolingo alternative for free speaking practice',
      pt: 'Alternativa ao Duolingo para praticar fala grátis',
      fr: 'Alternative a Duolingo pour pratiquer la parole gratuitement',
      it: 'Alternativa a Duolingo per praticare conversazione gratis',
      de: 'Duolingo Alternative fuer kostenlose Sprechpraxis',
      ja: '無料会話練習のDuolingo代替',
      zh: '免费口语练习的 Duolingo 替代工具',
      ko: '무료 말하기 연습을 위한 Duolingo 대안',
      ar: 'بديل Duolingo للتدرب على التحدث مجانا',
    },
    description: {
      es: 'Compara cuándo una app de lecciones funciona y cuándo necesitas conversación real por voz o texto.',
      en: 'Compare when a lesson app works and when you need real voice or text conversation.',
      pt: 'Compare quando um app de lições funciona e quando você precisa de conversa real por voz ou texto.',
      fr: 'Comparez quand une app de lecons suffit et quand il faut une vraie conversation voix ou texte.',
      it: 'Confronta quando una app di lezioni basta e quando serve conversazione reale con voce o testo.',
      de: 'Vergleiche, wann eine Lektionen-App reicht und wann echte Sprach- oder Textkonversation noetig ist.',
      ja: 'レッスンアプリで十分な時と、本当の音声やテキスト会話が必要な時を比較します。',
      zh: '比较课程类应用何时有效，以及何时需要真实语音或文字对话。',
      ko: '레슨 앱이 효과적인 때와 실제 음성 또는 텍스트 대화가 필요한 때를 비교합니다.',
      ar: 'قارن متى تكفي تطبيقات الدروس ومتى تحتاج إلى محادثة حقيقية بالصوت أو النص.',
    },
    angle: {
      es: 'Duolingo es útil para hábito y exposición, pero HablaYa apunta al momento en que necesitas producir frases propias y recibir feedback.',
      en: 'Duolingo is useful for habit and exposure, but HablaYa targets the moment when you need to produce your own sentences and get feedback.',
      pt: 'Duolingo e útil para hábito e exposição, mas HablaYa mira o momento em que você precisa criar frases próprias e receber feedback.',
      fr: 'Duolingo aide pour l habitude et l exposition, mais HablaYa vise le moment ou il faut produire ses propres phrases et recevoir du feedback.',
      it: 'Duolingo aiuta con abitudine ed esposizione, ma HablaYa serve quando devi creare frasi tue e ricevere feedback.',
      de: 'Duolingo hilft bei Gewohnheit und Input, HablaYa zielt auf eigene Saetze und Feedback.',
      ja: 'Duolingoは習慣とインプットに役立ちますが、HablaYaは自分の文を作ってフィードバックを受ける場面に向いています。',
      zh: 'Duolingo 适合建立习惯和输入，而 HablaYa 更适合需要自己造句并获得反馈的时候。',
      ko: 'Duolingo는 습관과 입력에 유용하지만 HablaYa는 직접 문장을 만들고 피드백을 받아야 할 때에 초점을 둡니다.',
      ar: 'يفيد Duolingo في العادة والتعرض للغة، أما HablaYa فيركز على إنتاج جملك والحصول على ملاحظات.',
    },
    takeaways: {
      es: ['Elige lecciones para rutina.', 'Elige conversación para producir lenguaje.', 'Usa el blog para comparar sin promesas exageradas.'],
      en: ['Choose lessons for routine.', 'Choose conversation to produce language.', 'Use the blog to compare without inflated promises.'],
      pt: ['Escolha lições para rotina.', 'Escolha conversa para produzir idioma.', 'Use o blog para comparar sem promessas exageradas.'],
      fr: ['Choisissez les lecons pour la routine.', 'Choisissez la conversation pour produire la langue.', 'Utilisez le blog pour comparer sans promesses excessives.'],
      it: ['Scegli lezioni per la routine.', 'Scegli conversazione per produrre lingua.', 'Usa il blog per confrontare senza promesse gonfiate.'],
      de: ['Waehle Lektionen fuer Routine.', 'Waehle Konversation fuer Sprachproduktion.', 'Nutze den Blog fuer faire Vergleiche.'],
      ja: ['習慣にはレッスンを選びます。', '発話には会話を選びます。', '誇張なしの比較にブログを使います。'],
      zh: ['用课程建立日常习惯。', '用对话训练语言输出。', '用博客进行不过度承诺的比较。'],
      ko: ['루틴에는 레슨을 선택하세요.', '언어 생산에는 대화를 선택하세요.', '과장 없는 비교에는 블로그를 활용하세요.'],
      ar: ['اختر الدروس لبناء العادة.', 'اختر المحادثة لإنتاج اللغة.', 'استخدم المدونة للمقارنة بلا وعود مبالغ فيها.'],
    },
  },
  {
    slug: 'ai-language-tutor-vs-language-exchange-apps',
    category: 'Comparison',
    published: '2026-06-15',
    icon: 'fa-people-arrows',
    query: {
      es: 'tutor de idiomas con IA vs apps de intercambio de idiomas',
      en: 'AI language tutor vs language exchange apps',
      pt: 'tutor de idiomas com IA vs apps de intercâmbio de idiomas',
      fr: 'tuteur de langues IA vs apps d echange linguistique',
      it: 'tutor linguistico IA vs app di scambio linguistico',
      de: 'KI Sprachtutor vs Sprachaustausch Apps',
      ja: 'AI言語チューターと言語交換アプリの比較',
      zh: 'AI 语言导师与语言交换应用比较',
      ko: 'AI 언어 튜터와 언어 교환 앱 비교',
      ar: 'مدرس لغة بالذكاء الاصطناعي مقابل تطبيقات تبادل اللغة',
    },
    title: {
      es: 'Tutor de idiomas con IA vs apps de intercambio de idiomas',
      en: 'AI language tutor vs language exchange apps',
      pt: 'Tutor de idiomas com IA vs apps de intercâmbio de idiomas',
      fr: 'Tuteur de langues IA vs apps d echange linguistique',
      it: 'Tutor linguistico IA vs app di scambio linguistico',
      de: 'KI Sprachtutor vs Sprachaustausch Apps',
      ja: 'AI言語チューターと言語交換アプリの比較',
      zh: 'AI 语言导师与语言交换应用比较',
      ko: 'AI 언어 튜터와 언어 교환 앱 비교',
      ar: 'مدرس لغة بالذكاء الاصطناعي مقابل تطبيقات تبادل اللغة',
    },
    description: {
      es: 'Cómo elegir entre un tutor IA siempre disponible y una app de intercambio con personas reales.',
      en: 'How to choose between an always-available AI tutor and an exchange app with real people.',
      pt: 'Como escolher entre um tutor IA sempre disponível e um app de intercâmbio com pessoas reais.',
      fr: 'Comment choisir entre un tuteur IA toujours disponible et une app d echange avec de vraies personnes.',
      it: 'Come scegliere tra un tutor IA sempre disponibile e una app di scambio con persone reali.',
      de: 'So waehlst du zwischen immer verfuegbarem KI Tutor und Austausch-App mit echten Menschen.',
      ja: 'いつでも使えるAIチューターと実際の人と話す言語交換アプリの選び方。',
      zh: '如何在随时可用的 AI 导师和真人语言交换应用之间选择。',
      ko: '언제나 가능한 AI 튜터와 실제 사람과 만나는 언어 교환 앱 중 선택하는 방법.',
      ar: 'كيف تختار بين مدرس ذكاء اصطناعي متاح دائما وتطبيق تبادل لغة مع أشخاص حقيقيين.',
    },
    angle: {
      es: 'Las apps de intercambio aportan cultura y personas reales; un tutor IA como HablaYa reduce la fricción cuando quieres practicar ahora mismo.',
      en: 'Exchange apps bring culture and real people; an AI tutor like HablaYa reduces friction when you want to practice right now.',
      pt: 'Apps de intercâmbio trazem cultura e pessoas reais; um tutor IA como HablaYa reduz a fricção quando você quer praticar agora.',
      fr: 'Les apps d echange apportent culture et vraies personnes; un tuteur IA comme HablaYa reduit la friction quand vous voulez pratiquer maintenant.',
      it: 'Le app di scambio portano cultura e persone reali; un tutor IA come HablaYa riduce la frizione quando vuoi praticare subito.',
      de: 'Austausch-Apps bringen Kultur und echte Menschen; ein KI Tutor wie HablaYa senkt die Huerde, wenn du sofort ueben willst.',
      ja: '言語交換アプリは文化と実際の人をもたらします。HablaYaのようなAIチューターは今すぐ練習したい時の摩擦を減らします。',
      zh: '语言交换应用带来文化和真人交流；像 HablaYa 这样的 AI 导师能降低马上练习的阻力。',
      ko: '언어 교환 앱은 문화와 실제 사람을 제공합니다. HablaYa 같은 AI 튜터는 지금 바로 연습할 때 마찰을 줄입니다.',
      ar: 'تضيف تطبيقات التبادل ثقافة وأشخاصا حقيقيين؛ أما مدرس IA مثل HablaYa فيقلل صعوبة البدء عندما تريد التدريب الآن.',
    },
    takeaways: {
      es: ['Usa IA para práctica inmediata.', 'Usa intercambio para contacto humano.', 'Combinar ambos suele ser la opción más realista.'],
      en: ['Use AI for immediate practice.', 'Use exchange apps for human contact.', 'Combining both is often the most realistic path.'],
      pt: ['Use IA para prática imediata.', 'Use intercâmbio para contato humano.', 'Combinar ambos costuma ser o caminho mais realista.'],
      fr: ['Utilisez l IA pour pratiquer tout de suite.', 'Utilisez l echange pour le contact humain.', 'Combiner les deux est souvent le plus realiste.'],
      it: ['Usa IA per pratica immediata.', 'Usa scambio per contatto umano.', 'Combinare entrambi e spesso la scelta piu realistica.'],
      de: ['Nutze KI fuer sofortige Uebung.', 'Nutze Austausch fuer menschlichen Kontakt.', 'Beides zu kombinieren ist oft am realistischsten.'],
      ja: ['すぐ練習するにはAIを使います。', '人との交流には言語交換を使います。', '両方を組み合わせるのが現実的です。'],
      zh: ['用 AI 进行即时练习。', '用语言交换获得真人交流。', '两者结合通常最现实。'],
      ko: ['즉시 연습에는 AI를 사용하세요.', '사람과의 교류에는 언어 교환 앱을 사용하세요.', '둘을 함께 쓰는 것이 가장 현실적입니다.'],
      ar: ['استخدم الذكاء الاصطناعي للتدريب الفوري.', 'استخدم التبادل للتواصل البشري.', 'الجمع بينهما غالبا هو الطريق الواقعي.'],
    },
  },
];

const nonBrandGrowthTopics = [
  {
    slug: 'ai-speaking-partner',
    category: 'Speaking Partner',
    published: '2026-06-21',
    icon: 'fa-user-group',
    query: {
      es: 'compañero de conversación con IA gratis',
      en: 'free AI speaking partner',
      pt: 'parceiro de conversa com IA grátis',
      fr: 'partenaire de conversation IA gratuit',
      it: 'partner di conversazione IA gratis',
      de: 'kostenloser KI Gespraechspartner',
      ja: '無料AI会話パートナー',
      zh: '免费 AI 口语伙伴',
      ko: '무료 AI 말하기 파트너',
      ar: 'شريك محادثة بالذكاء الاصطناعي مجانا',
    },
    title: {
      es: 'Compañero de conversación con IA gratis para practicar a diario',
      en: 'Free AI speaking partner for daily language practice',
      pt: 'Parceiro de conversa com IA grátis para praticar todos os dias',
      fr: 'Partenaire de conversation IA gratuit pour pratiquer chaque jour',
      it: 'Partner di conversazione IA gratis per esercitarti ogni giorno',
      de: 'Kostenloser KI Gespraechspartner fuer taegliche Sprachpraxis',
      ja: '毎日の語学練習に使える無料AI会話パートナー',
      zh: '用于每日语言练习的免费 AI 口语伙伴',
      ko: '매일 언어 연습을 위한 무료 AI 말하기 파트너',
      ar: 'شريك محادثة مجاني بالذكاء الاصطناعي للتدريب اليومي',
    },
    description: {
      es: 'Cómo usar un compañero de conversación con IA para hablar más seguido, recibir correcciones y practicar escenas reales sin tarjeta.',
      en: 'How to use an AI speaking partner to talk more often, get corrections, and practice real scenes with no card.',
      pt: 'Como usar um parceiro de conversa com IA para falar mais, receber correções e praticar cenas reais sem cartão.',
      fr: 'Comment utiliser un partenaire IA pour parler plus souvent, recevoir des corrections et pratiquer des scenes reelles sans carte.',
      it: 'Come usare un partner IA per parlare piu spesso, ricevere correzioni e praticare scene reali senza carta.',
      de: 'So nutzt du einen KI Gespraechspartner fuer mehr Sprechen, Korrekturen und echte Situationen ohne Karte.',
      ja: 'AI会話パートナーで話す回数を増やし、訂正を受け、実用場面を無料で練習する方法。',
      zh: '如何用 AI 口语伙伴增加开口次数、获得纠错，并免费练习真实场景。',
      ko: 'AI 말하기 파트너로 더 자주 말하고 교정을 받으며 실제 상황을 무료로 연습하는 방법.',
      ar: 'كيف تستخدم شريك محادثة بالذكاء الاصطناعي للتحدث أكثر والحصول على تصحيح وممارسة مواقف حقيقية دون بطاقة.',
    },
    angle: {
      es: 'Un buen compañero de IA reduce la espera: puedes hablar cuando tienes cinco minutos y convertir errores reales en repetición útil.',
      en: 'A good AI speaking partner removes waiting: you can talk when you have five minutes and turn real mistakes into useful repetition.',
      pt: 'Um bom parceiro de IA reduz a espera: você fala quando tem cinco minutos e transforma erros reais em repetição útil.',
      fr: 'Un bon partenaire IA reduit l attente: vous parlez quand vous avez cinq minutes et transformez les erreurs en repetition utile.',
      it: 'Un buon partner IA elimina l attesa: puoi parlare quando hai cinque minuti e trasformare gli errori in ripetizione utile.',
      de: 'Ein guter KI Partner senkt die Wartezeit: du sprichst in fuenf Minuten und machst echte Fehler zu sinnvoller Wiederholung.',
      ja: '良いAI会話パートナーは待ち時間を減らし、5分だけでも話して実際の間違いを復習に変えられます。',
      zh: '好的 AI 口语伙伴能减少等待：你有五分钟就能开口，并把真实错误变成有效复习。',
      ko: '좋은 AI 말하기 파트너는 기다림을 줄여 줍니다. 5분만 있어도 말하고 실제 실수를 유용한 반복으로 바꿀 수 있습니다.',
      ar: 'الشريك الجيد بالذكاء الاصطناعي يقلل الانتظار: يمكنك التحدث عندما تملك خمس دقائق وتحويل أخطائك إلى تدريب مفيد.',
    },
    takeaways: {
      es: ['Empieza con escenas cortas.', 'Pide correcciones accionables.', 'Repite las frases que sí usarías.'],
      en: ['Start with short scenes.', 'Ask for actionable corrections.', 'Repeat phrases you would actually use.'],
      pt: ['Comece com cenas curtas.', 'Peça correções acionáveis.', 'Repita frases que você realmente usaria.'],
      fr: ['Commencez par des scenes courtes.', 'Demandez des corrections actionnables.', 'Repetez des phrases vraiment utiles.'],
      it: ['Inizia con scene brevi.', 'Chiedi correzioni utilizzabili.', 'Ripeti frasi che useresti davvero.'],
      de: ['Starte mit kurzen Szenen.', 'Bitte um umsetzbare Korrekturen.', 'Wiederhole Saetze, die du wirklich brauchst.'],
      ja: ['短い場面から始めます。', 'すぐ使える訂正を求めます。', '実際に使う表現を繰り返します。'],
      zh: ['从短场景开始。', '要求可操作的纠错。', '重复你真的会用的句子。'],
      ko: ['짧은 장면에서 시작하세요.', '바로 적용할 수 있는 교정을 요청하세요.', '실제로 쓸 문장을 반복하세요.'],
      ar: ['ابدأ بمواقف قصيرة.', 'اطلب تصحيحا قابلا للتطبيق.', 'كرر الجمل التي ستستخدمها فعلا.'],
    },
  },
  {
    slug: 'free-ai-conversation-tutor',
    category: 'Conversation Tutor',
    published: '2026-06-21',
    icon: 'fa-chalkboard-user',
    query: {
      es: 'tutor de conversación con IA gratis',
      en: 'free AI conversation tutor',
      pt: 'tutor de conversa com IA grátis',
      fr: 'tuteur de conversation IA gratuit',
      it: 'tutor di conversazione IA gratis',
      de: 'kostenloser KI Konversationstutor',
      ja: '無料AI会話チューター',
      zh: '免费 AI 对话导师',
      ko: '무료 AI 회화 튜터',
      ar: 'مدرس محادثة مجاني بالذكاء الاصطناعي',
    },
    title: {
      es: 'Tutor de conversación con IA gratis: qué debe corregir y adaptar',
      en: 'Free AI conversation tutor: what it should correct and adapt',
      pt: 'Tutor de conversa com IA grátis: o que deve corrigir e adaptar',
      fr: 'Tuteur de conversation IA gratuit : quoi corriger et adapter',
      it: 'Tutor di conversazione IA gratis: cosa deve correggere e adattare',
      de: 'Kostenloser KI Konversationstutor: was er korrigieren und anpassen sollte',
      ja: '無料AI会話チューターが訂正し調整すべきこと',
      zh: '免费 AI 对话导师应该纠正和调整什么',
      ko: '무료 AI 회화 튜터가 교정하고 맞춰야 할 것',
      ar: 'مدرس محادثة مجاني بالذكاء الاصطناعي: ما الذي يجب أن يصححه ويكيفه',
    },
    description: {
      es: 'Guía para evaluar un tutor de conversación con IA por nivel, pronunciación, vocabulario útil, seguimiento y acceso real gratis.',
      en: 'A guide to evaluating an AI conversation tutor by level, pronunciation, useful vocabulary, follow-up, and real free access.',
      pt: 'Guia para avaliar um tutor de conversa com IA por nível, pronúncia, vocabulário útil, acompanhamento e acesso grátis real.',
      fr: 'Guide pour evaluer un tuteur de conversation IA par niveau, prononciation, vocabulaire utile, suivi et acces gratuit reel.',
      it: 'Guida per valutare un tutor di conversazione IA per livello, pronuncia, vocabolario utile, seguito e accesso gratis reale.',
      de: 'Bewerte einen KI Konversationstutor nach Niveau, Aussprache, nuetzlichem Wortschatz, Verlauf und echtem Gratiszugang.',
      ja: 'レベル、発音、有用な語彙、継続練習、本当に無料のアクセスでAI会話チューターを評価するガイド。',
      zh: '按级别、发音、实用词汇、后续练习和真实免费访问来评估 AI 对话导师。',
      ko: '레벨, 발음, 유용한 어휘, 후속 연습, 실제 무료 접근성으로 AI 회화 튜터를 평가하는 가이드.',
      ar: 'دليل لتقييم مدرس محادثة بالذكاء الاصطناعي حسب المستوى والنطق والمفردات المفيدة والمتابعة والوصول المجاني الحقيقي.',
    },
    angle: {
      es: 'Un tutor de conversación útil no solo responde: baja o sube la dificultad, recuerda tu objetivo y te da una siguiente frase mejor.',
      en: 'A useful conversation tutor does not only answer: it changes difficulty, remembers your goal, and gives you a better next sentence.',
      pt: 'Um tutor de conversa útil não apenas responde: muda a dificuldade, lembra sua meta e oferece uma próxima frase melhor.',
      fr: 'Un tuteur utile ne fait pas que repondre: il ajuste la difficulte, garde votre objectif et propose une meilleure phrase suivante.',
      it: 'Un tutor utile non risponde soltanto: cambia difficolta, ricorda il tuo obiettivo e propone una frase successiva migliore.',
      de: 'Ein nuetzlicher Tutor antwortet nicht nur: Er passt Schwierigkeit an, merkt sich dein Ziel und gibt dir den naechsten besseren Satz.',
      ja: '役立つ会話チューターは答えるだけでなく、難易度を変え、目標を覚え、次に言えるより良い文を示します。',
      zh: '有用的对话导师不只是回答，还会调整难度、记住目标，并给出下一句更好的表达。',
      ko: '유용한 회화 튜터는 답만 하지 않습니다. 난이도를 조절하고 목표를 기억하며 다음에 더 나은 문장을 제안합니다.',
      ar: 'مدرس المحادثة المفيد لا يجيب فقط؛ بل يغير الصعوبة ويتذكر هدفك ويعطيك جملة تالية أفضل.',
    },
    takeaways: {
      es: ['Debe adaptar el nivel.', 'Debe corregir en contexto.', 'Debe llevarte a hablar otra vez.'],
      en: ['It should adapt the level.', 'It should correct in context.', 'It should bring you back to speaking.'],
      pt: ['Deve adaptar o nível.', 'Deve corrigir no contexto.', 'Deve levar você a falar de novo.'],
      fr: ['Il doit adapter le niveau.', 'Il doit corriger dans le contexte.', 'Il doit vous ramener a la parole.'],
      it: ['Deve adattare il livello.', 'Deve correggere nel contesto.', 'Deve riportarti a parlare.'],
      de: ['Er sollte das Niveau anpassen.', 'Er sollte im Kontext korrigieren.', 'Er sollte dich wieder zum Sprechen bringen.'],
      ja: ['レベルを調整するべきです。', '文脈の中で訂正するべきです。', 'また話す流れに戻すべきです。'],
      zh: ['应该适配水平。', '应该在语境中纠错。', '应该把你带回开口练习。'],
      ko: ['레벨에 맞춰야 합니다.', '맥락 안에서 교정해야 합니다.', '다시 말하게 만들어야 합니다.'],
      ar: ['يجب أن يكيف المستوى.', 'يجب أن يصحح في السياق.', 'يجب أن يعيدك إلى الكلام.'],
    },
  },
  {
    slug: 'language-roleplay-practice',
    category: 'Roleplay Practice',
    published: '2026-06-21',
    icon: 'fa-masks-theater',
    query: {
      es: 'practica de roleplay para aprender idiomas',
      en: 'language roleplay practice',
      pt: 'prática de roleplay para aprender idiomas',
      fr: 'pratique de roleplay pour apprendre les langues',
      it: 'pratica roleplay per imparare lingue',
      de: 'Rollenspiel zum Sprachenlernen',
      ja: '語学ロールプレイ練習',
      zh: '语言学习角色扮演练习',
      ko: '언어 학습 롤플레이 연습',
      ar: 'تدريب لعب ادوار لتعلم اللغات',
    },
    title: {
      es: 'Práctica de roleplay para aprender idiomas con situaciones reales',
      en: 'Language roleplay practice for real speaking situations',
      pt: 'Pratica de roleplay para aprender idiomas em situacoes reais',
      fr: 'Roleplay pour apprendre les langues avec des situations reelles',
      it: 'Roleplay per imparare lingue con situazioni reali',
      de: 'Rollenspiel zum Sprachenlernen mit echten Situationen',
      ja: '実際の会話場面で学ぶ語学ロールプレイ練習',
      zh: '用真实口语场景进行语言学习角色扮演',
      ko: '실제 말하기 상황을 위한 언어 롤플레이 연습',
      ar: 'تدريب لعب ادوار لتعلم اللغات في مواقف حقيقية',
    },
    description: {
      es: 'Cómo practicar viajes, trabajo, entrevistas, cafeterías y conversaciones diarias con roleplay de IA en 16 idiomas.',
      en: 'How to practice travel, work, interviews, cafes, and daily conversations with AI roleplay in 16 languages.',
      pt: 'Como praticar viagens, trabalho, entrevistas, cafes e conversas diarias com roleplay de IA em 16 idiomas.',
      fr: 'Comment pratiquer voyage, travail, entretiens, cafes et conversations quotidiennes avec roleplay IA en 16 langues.',
      it: 'Come praticare viaggi, lavoro, colloqui, cafe e conversazioni quotidiane con roleplay IA in 16 lingue.',
      de: 'So uebst du Reisen, Arbeit, Interviews, Cafe und Alltag mit KI Rollenspiel in 16 Sprachen.',
      ja: '旅行、仕事、面接、カフェ、日常会話を16言語のAIロールプレイで練習する方法。',
      zh: '如何用 16 种语言的 AI 角色扮演练习旅行、工作、面试、咖啡馆和日常对话。',
      ko: '여행, 업무, 면접, 카페, 일상 대화를 16개 언어 AI 롤플레이로 연습하는 방법.',
      ar: 'كيف تتدرب على السفر والعمل والمقابلات والمقاهي والمحادثات اليومية بلعب ادوار بالذكاء الاصطناعي في 16 لغة.',
    },
    angle: {
      es: 'El roleplay funciona porque obliga a elegir palabras bajo una meta real, no solo reconocer vocabulario en una lista.',
      en: 'Roleplay works because it makes you choose words for a real goal, not only recognize vocabulary in a list.',
      pt: 'Roleplay funciona porque faz você escolher palavras para uma meta real, não apenas reconhecer vocabulário em uma lista.',
      fr: 'Le roleplay fonctionne car il oblige a choisir des mots pour un vrai objectif, pas seulement reconnaitre une liste.',
      it: 'Il roleplay funziona perche ti fa scegliere parole per un obiettivo reale, non solo riconoscere vocaboli.',
      de: 'Rollenspiel wirkt, weil du Woerter fuer ein echtes Ziel waehlst und nicht nur Vokabeln erkennst.',
      ja: 'ロールプレイは、単語をリストで認識するだけでなく、実際の目的に合わせて言葉を選ばせるので効果的です。',
      zh: '角色扮演有效，因为它让你为了真实目标选择词语，而不只是认出词汇表里的单词。',
      ko: '롤플레이는 단어 목록을 알아보는 것을 넘어 실제 목표를 위해 단어를 고르게 하므로 효과적입니다.',
      ar: 'ينجح لعب الادوار لانه يجعلك تختار الكلمات لهدف حقيقي لا مجرد التعرف على مفردات في قائمة.',
    },
    takeaways: {
      es: ['Elige una escena concreta.', 'Pide seguimiento natural.', 'Repite el escenario con más dificultad.'],
      en: ['Pick a concrete scene.', 'Ask for natural follow-up.', 'Repeat the scenario with more difficulty.'],
      pt: ['Escolha uma cena concreta.', 'Peça acompanhamento natural.', 'Repita o cenario com mais dificuldade.'],
      fr: ['Choisissez une scene concrete.', 'Demandez un suivi naturel.', 'Repetez avec plus de difficulte.'],
      it: ['Scegli una scena concreta.', 'Chiedi seguito naturale.', 'Ripeti con piu difficolta.'],
      de: ['Waehle eine konkrete Szene.', 'Bitte um natuerliche Rueckfragen.', 'Wiederhole mit mehr Schwierigkeit.'],
      ja: ['具体的な場面を選びます。', '自然な質問を続けてもらいます。', '難易度を上げて繰り返します。'],
      zh: ['选择具体场景。', '要求自然追问。', '提高难度再重复。'],
      ko: ['구체적인 장면을 고르세요.', '자연스러운 후속 질문을 요청하세요.', '더 어렵게 다시 반복하세요.'],
      ar: ['اختر موقفا محددا.', 'اطلب متابعة طبيعية.', 'كرر السيناريو بصعوبة أعلى.'],
    },
  },
  {
    slug: 'learn-languages-without-subscription',
    category: 'Free Access',
    published: '2026-06-21',
    icon: 'fa-unlock',
    query: {
      es: 'aprender idiomas gratis sin suscripcion',
      en: 'learn languages without subscription',
      pt: 'aprender idiomas grátis sem assinatura',
      fr: 'apprendre les langues sans abonnement',
      it: 'imparare lingue senza abbonamento',
      de: 'Sprachen lernen ohne Abo',
      ja: 'サブスクなしで語学を学ぶ',
      zh: '无需订阅学习语言',
      ko: '구독 없이 언어 배우기',
      ar: 'تعلم اللغات بدون اشتراك',
    },
    title: {
      es: 'Aprender idiomas gratis sin suscripción: cómo elegir una herramienta real',
      en: 'Learn languages without subscription: how to choose a real free tool',
      pt: 'Aprender idiomas grátis sem assinatura: como escolher uma ferramenta real',
      fr: 'Apprendre les langues sans abonnement : choisir un vrai outil gratuit',
      it: 'Imparare lingue senza abbonamento: scegliere uno strumento davvero gratis',
      de: 'Sprachen lernen ohne Abo: so waehlst du ein echtes Gratis-Tool',
      ja: 'サブスクなしで語学を学ぶ：本当に無料のツールの選び方',
      zh: '无需订阅学习语言：如何选择真正免费的工具',
      ko: '구독 없이 언어 배우기: 진짜 무료 도구를 고르는 법',
      ar: 'تعلم اللغات بدون اشتراك: كيف تختار أداة مجانية حقيقية',
    },
    description: {
      es: 'Qué revisar antes de invertir tiempo en una app de idiomas gratis: acceso, límites, conversación, pronunciación y progreso.',
      en: 'What to check before investing time in a free language app: access, limits, conversation, pronunciation, and progress.',
      pt: 'O que verificar antes de investir tempo em um app de idiomas grátis: acesso, limites, conversa, pronúncia e progresso.',
      fr: 'Ce qu il faut verifier avant de choisir une app gratuite: acces, limites, conversation, prononciation et progres.',
      it: 'Cosa controllare prima di usare una app gratuita: accesso, limiti, conversazione, pronuncia e progresso.',
      de: 'Was du pruefen solltest: Zugang, Grenzen, Konversation, Aussprache und Fortschritt.',
      ja: '無料語学アプリに時間を使う前に確認したい、アクセス、制限、会話、発音、進歩の見方。',
      zh: '投入时间使用免费语言应用前，应检查访问方式、限制、对话、发音和进度。',
      ko: '무료 언어 앱에 시간을 쓰기 전에 접근성, 제한, 회화, 발음, 진도를 확인하는 방법.',
      ar: 'ما الذي تراجعه قبل استثمار الوقت في تطبيق لغة مجاني: الوصول والحدود والمحادثة والنطق والتقدم.',
    },
    angle: {
      es: 'Gratis debe significar que puedes practicar lo esencial ahora, no solo mirar una demo hasta que aparezca un pago.',
      en: 'Free should mean you can practice the core skill now, not only watch a demo until a paywall appears.',
      pt: 'Gratis deve significar praticar o essencial agora, não apenas ver uma demo at? aparecer pagamento.',
      fr: 'Gratuit doit signifier pratiquer l essentiel maintenant, pas seulement regarder une demo avant un paywall.',
      it: 'Gratis dovrebbe significare praticare ora la competenza centrale, non solo vedere una demo prima di un paywall.',
      de: 'Gratis sollte heissen: Du kannst die Kernfaehigkeit jetzt ueben, nicht nur eine Demo vor der Paywall sehen.',
      ja: '無料とは、支払い画面までデモを見ることではなく、今すぐ中心スキルを練習できることです。',
      zh: '免费应该意味着现在就能练核心能力，而不是只能看演示直到付费墙出现。',
      ko: '무료란 결제 장벽 전의 데모가 아니라 지금 핵심 능력을 연습할 수 있다는 뜻이어야 합니다.',
      ar: 'المجاني يجب أن يعني أنك تستطيع ممارسة المهارة الأساسية الآن، لا مشاهدة عرض قصير حتى يظهر الدفع.',
    },
    takeaways: {
      es: ['Comprueba si pide tarjeta.', 'Busca conversación real.', 'Valora límites claros contra abuso.'],
      en: ['Check whether it asks for a card.', 'Look for real conversation.', 'Prefer clear anti-abuse limits.'],
      pt: ['Confira se pede cartão.', 'Procure conversa real.', 'Valorize limites claros contra abuso.'],
      fr: ['Verifiez si une carte est demandee.', 'Cherchez une vraie conversation.', 'Preferez des limites claires contre les abus.'],
      it: ['Controlla se chiede una carta.', 'Cerca conversazione reale.', 'Preferisci limiti chiari contro abusi.'],
      de: ['Pruefe, ob eine Karte noetig ist.', 'Suche echte Konversation.', 'Bevorzuge klare Missbrauchsgrenzen.'],
      ja: ['カードが必要か確認します。', '本当の会話練習を探します。', '乱用防止の明確な制限を評価します。'],
      zh: ['确认是否要信用卡。', '寻找真实对话练习。', '优先选择清楚的防滥用限制。'],
      ko: ['카드를 요구하는지 확인하세요.', '실제 대화를 찾으세요.', '명확한 남용 방지 제한을 선호하세요.'],
      ar: ['تحقق هل يطلب بطاقة.', 'ابحث عن محادثة حقيقية.', 'فضل حدودا واضحة ضد إساءة الاستخدام.'],
    },
  },
];

const BLOG_IMAGES = {
  conversation: {
    path: '/images/blog/ai-conversation-practice.webp',
    url: `${SITE}/images/blog/ai-conversation-practice.webp`,
  },
  routine: {
    path: '/images/blog/study-routine-progress.webp',
    url: `${SITE}/images/blog/study-routine-progress.webp`,
  },
  pronunciation: {
    path: '/images/blog/pronunciation-sound-lab.webp',
    url: `${SITE}/images/blog/pronunciation-sound-lab.webp`,
  },
  culture: {
    path: '/images/blog/culture-context-language.webp',
    url: `${SITE}/images/blog/culture-context-language.webp`,
  },
  travelWork: {
    path: '/images/blog/travel-work-roleplay.webp',
    url: `${SITE}/images/blog/travel-work-roleplay.webp`,
  },
  library: {
    path: '/images/blog/multilingual-library.webp',
    url: `${SITE}/images/blog/multilingual-library.webp`,
  },
  aiTutor: {
    path: '/images/blog/ai-tutor-interface.webp',
    url: `${SITE}/images/blog/ai-tutor-interface.webp`,
  },
  beginnerSpeaking: {
    path: '/images/blog/beginner-speaking-session.webp',
    url: `${SITE}/images/blog/beginner-speaking-session.webp`,
  },
  dailyRoutine: {
    path: '/images/blog/daily-speaking-routine.webp',
    url: `${SITE}/images/blog/daily-speaking-routine.webp`,
  },
  shadowing: {
    path: '/images/blog/shadowing-headphones.webp',
    url: `${SITE}/images/blog/shadowing-headphones.webp`,
  },
  minimalPairs: {
    path: '/images/blog/minimal-pairs-sound-lab.webp',
    url: `${SITE}/images/blog/minimal-pairs-sound-lab.webp`,
  },
  politeCulture: {
    path: '/images/blog/polite-conversation-culture.webp',
    url: `${SITE}/images/blog/polite-conversation-culture.webp`,
  },
  travelLanguage: {
    path: '/images/blog/travel-language-scene.webp',
    url: `${SITE}/images/blog/travel-language-scene.webp`,
  },
  businessLanguage: {
    path: '/images/blog/business-language-meeting.webp',
    url: `${SITE}/images/blog/business-language-meeting.webp`,
  },
  progressDashboard: {
    path: '/images/blog/progress-dashboard-practice.webp',
    url: `${SITE}/images/blog/progress-dashboard-practice.webp`,
  },
  comparisonTools: {
    path: '/images/blog/comparison-tools-grid.webp',
    url: `${SITE}/images/blog/comparison-tools-grid.webp`,
  },
  musicMemory: {
    path: '/images/blog/music-memory-language.webp',
    url: `${SITE}/images/blog/music-memory-language.webp`,
  },
  voiceLab: {
    path: '/images/blog/voice-lab-shadowing.webp',
    url: `${SITE}/images/blog/voice-lab-shadowing.webp`,
  },
  workplaceRoleplay: {
    path: '/images/blog/workplace-roleplay-language.webp',
    url: `${SITE}/images/blog/workplace-roleplay-language.webp`,
  },
  travelPractice: {
    path: '/images/blog/travel-practice-moment.webp',
    url: `${SITE}/images/blog/travel-practice-moment.webp`,
  },
};

const blogClusters = {
  comparison: {
    icon: 'fa-ranking-star',
    label: 'Comparisons',
    description: 'Fair product and format comparisons for searchers choosing a practice tool.',
  },
  aiMethod: {
    icon: 'fa-wand-magic-sparkles',
    label: 'AI learning methods',
    description: 'Practical ways to turn AI into speaking, correction, and daily momentum.',
  },
  routine: {
    icon: 'fa-calendar-check',
    label: 'Routines and progress',
    description: 'Daily systems, beginner paths, and measurement habits that keep practice alive.',
  },
  pronunciation: {
    icon: 'fa-wave-square',
    label: 'Pronunciation',
    description: 'Sound, shadowing, minimal-pair, and feedback guides for clearer speech.',
  },
  culture: {
    icon: 'fa-globe',
    label: 'Culture and context',
    description: 'Culture-aware conversation, politeness, and real-world language choices.',
  },
  travelWork: {
    icon: 'fa-briefcase',
    label: 'Travel and work',
    description: 'Roleplay guides for trips, interviews, meetings, and professional situations.',
  },
};

const growthTopicSeeds = [
  {
    slug: 'how-to-learn-a-language-with-ai',
    category: 'AI Method',
    icon: 'fa-wand-magic-sparkles',
    cluster: 'aiMethod',
    imageKey: 'aiTutor',
    phrase: {
      es: 'aprender un idioma con IA',
      en: 'learn a language with AI',
      pt: 'aprender um idioma com IA',
      fr: 'apprendre une langue avec l IA',
      it: 'imparare una lingua con l IA',
      de: 'eine Sprache mit KI lernen',
      ja: 'AIで言語を学ぶ',
      zh: '用 AI 学语言',
      ko: 'AI로 언어 배우기',
      ar: 'تعلم لغة بالذكاء الاصطناعي',
    },
  },
  {
    slug: 'best-language-learning-routine',
    category: 'Learning Routine',
    icon: 'fa-calendar-check',
    cluster: 'routine',
    imageKey: 'dailyRoutine',
    phrase: {
      es: 'la mejor rutina para aprender idiomas',
      en: 'the best language learning routine',
      pt: 'a melhor rotina para aprender idiomas',
      fr: 'la meilleure routine pour apprendre les langues',
      it: 'la migliore routine per imparare lingue',
      de: 'die beste Routine zum Sprachenlernen',
      ja: '最適な語学学習ルーティン',
      zh: '最好的语言学习 routine',
      ko: '가장 좋은 언어 학습 루틴',
      ar: 'أفضل روتين لتعلم اللغات',
    },
  },
  {
    slug: 'free-speaking-practice-for-beginners',
    category: 'Beginner Speaking',
    icon: 'fa-seedling',
    cluster: 'routine',
    imageKey: 'beginnerSpeaking',
    phrase: {
      es: 'practica oral gratis para principiantes',
      en: 'free speaking practice for beginners',
      pt: 'prática oral grátis para iniciantes',
      fr: 'pratique orale gratuite pour debutants',
      it: 'pratica orale gratis per principianti',
      de: 'kostenlose Sprechpraxis fuer Anfaenger',
      ja: '初心者向け無料スピーキング練習',
      zh: '初学者免费口语练习',
      ko: '초보자를 위한 무료 말하기 연습',
      ar: 'تدريب تحدث مجاني للمبتدئين',
    },
  },
  {
    slug: 'daily-speaking-practice-routine',
    category: 'Daily Practice',
    icon: 'fa-stopwatch',
    cluster: 'routine',
    imageKey: 'dailyRoutine',
    phrase: {
      es: 'rutina diaria de practica oral',
      en: 'daily speaking practice routine',
      pt: 'rotina diaria de prática oral',
      fr: 'routine quotidienne de pratique orale',
      it: 'routine quotidiana di pratica orale',
      de: 'taegliche Routine fuer Sprechpraxis',
      ja: '毎日のスピーキング練習ルーティン',
      zh: '每日口语练习 routine',
      ko: '매일 말하기 연습 루틴',
      ar: 'روتين يومي للتدرب على التحدث',
    },
  },
  {
    slug: 'shadowing-technique-language-learning',
    category: 'Shadowing',
    icon: 'fa-headphones-simple',
    cluster: 'pronunciation',
    imageKey: 'voiceLab',
    phrase: {
      es: 'tecnica de shadowing para aprender idiomas',
      en: 'shadowing technique for language learning',
      pt: 'tecnica de shadowing para aprender idiomas',
      fr: 'technique du shadowing pour apprendre les langues',
      it: 'tecnica dello shadowing per imparare lingue',
      de: 'Shadowing-Technik zum Sprachenlernen',
      ja: '語学学習のシャドーイング技術',
      zh: '语言学习跟读 shadowing 技巧',
      ko: '언어 학습 쉐도잉 기술',
      ar: 'تقنية الترديد لتعلم اللغات',
    },
  },
  {
    slug: 'minimal-pairs-pronunciation-practice',
    category: 'Pronunciation',
    icon: 'fa-ear-listen',
    cluster: 'pronunciation',
    imageKey: 'minimalPairs',
    phrase: {
      es: 'practica de pares minimos para pronunciacion',
      en: 'minimal pairs pronunciation practice',
      pt: 'prática de pares minimos para pronúncia',
      fr: 'pratique des paires minimales pour la prononciation',
      it: 'pratica delle coppie minime per la pronuncia',
      de: 'Minimalpaare fuer Aussprachetraining',
      ja: '発音のためのミニマルペア練習',
      zh: '发音最小对立组练习',
      ko: '발음 최소대립쌍 연습',
      ar: 'تدريب أزواج صوتية متقاربة للنطق',
    },
  },
  {
    slug: 'language-learning-through-culture',
    category: 'Culture',
    icon: 'fa-globe',
    cluster: 'culture',
    imageKey: 'politeCulture',
    phrase: {
      es: 'aprender idiomas a traves de la cultura',
      en: 'language learning through culture',
      pt: 'aprender idiomas pela cultura',
      fr: 'apprendre les langues par la culture',
      it: 'imparare lingue attraverso la cultura',
      de: 'Sprachenlernen durch Kultur',
      ja: '文化を通して言語を学ぶ',
      zh: '通过文化学习语言',
      ko: '문화를 통해 언어 배우기',
      ar: 'تعلم اللغات من خلال الثقافة',
    },
  },
  {
    slug: 'common-cultural-mistakes-language-learners',
    category: 'Culture',
    icon: 'fa-triangle-exclamation',
    cluster: 'culture',
    imageKey: 'politeCulture',
    phrase: {
      es: 'errores culturales comunes al aprender idiomas',
      en: 'common cultural mistakes language learners make',
      pt: 'erros culturais comuns ao aprender idiomas',
      fr: 'erreurs culturelles frequentes des apprenants',
      it: 'errori culturali comuni di chi impara lingue',
      de: 'haeufige kulturelle Fehler beim Sprachenlernen',
      ja: '言語学習者がしやすい文化的な間違い',
      zh: '语言学习者常见的文化错误',
      ko: '언어 학습자가 자주 하는 문화적 실수',
      ar: 'أخطاء ثقافية شائعة لدى متعلمي اللغات',
    },
  },
  {
    slug: 'polite-conversation-in-another-language',
    category: 'Conversation Culture',
    icon: 'fa-handshake',
    cluster: 'culture',
    imageKey: 'politeCulture',
    phrase: {
      es: 'conversacion educada en otro idioma',
      en: 'polite conversation in another language',
      pt: 'conversa educada em outro idioma',
      fr: 'conversation polie dans une autre langue',
      it: 'conversazione educata in un altra lingua',
      de: 'hoefliche Konversation in einer anderen Sprache',
      ja: '別の言語で丁寧に会話する方法',
      zh: '用另一种语言礼貌交谈',
      ko: '다른 언어로 정중하게 대화하기',
      ar: 'محادثة مهذبة بلغة أخرى',
    },
  },
  {
    slug: 'travel-language-practice-with-ai',
    category: 'Travel',
    icon: 'fa-plane-departure',
    cluster: 'travelWork',
    imageKey: 'travelPractice',
    phrase: {
      es: 'practica de idiomas para viajar con IA',
      en: 'travel language practice with AI',
      pt: 'prática de idiomas para viajar com IA',
      fr: 'pratique linguistique de voyage avec l IA',
      it: 'pratica linguistica per viaggiare con l IA',
      de: 'Sprachpraxis fuer Reisen mit KI',
      ja: 'AIで旅行会話を練習する',
      zh: '用 AI 练习旅行语言',
      ko: 'AI로 여행 언어 연습하기',
      ar: 'تدريب لغة السفر بالذكاء الاصطناعي',
    },
  },
  {
    slug: 'business-language-practice-with-ai',
    category: 'Business',
    icon: 'fa-briefcase',
    cluster: 'travelWork',
    imageKey: 'workplaceRoleplay',
    phrase: {
      es: 'practica de idiomas de negocios con IA',
      en: 'business language practice with AI',
      pt: 'prática de idiomas de negocios com IA',
      fr: 'pratique linguistique professionnelle avec l IA',
      it: 'pratica linguistica professionale con l IA',
      de: 'Business-Sprachpraxis mit KI',
      ja: 'AIでビジネス言語を練習する',
      zh: '用 AI 练习商务语言',
      ko: 'AI로 비즈니스 언어 연습하기',
      ar: 'تدريب لغة العمل بالذكاء الاصطناعي',
    },
  },
  {
    slug: 'how-to-measure-language-progress',
    category: 'Progress',
    icon: 'fa-chart-line',
    cluster: 'routine',
    imageKey: 'progressDashboard',
    phrase: {
      es: 'como medir tu progreso al aprender idiomas',
      en: 'how to measure language progress',
      pt: 'como medir seu progresso ao aprender idiomas',
      fr: 'comment mesurer ses progres en langue',
      it: 'come misurare i progressi linguistici',
      de: 'Sprachfortschritt messen',
      ja: '語学の進歩を測る方法',
      zh: '如何衡量语言学习进步',
      ko: '언어 학습 진도 측정 방법',
      ar: 'كيف تقيس تقدمك في تعلم اللغة',
    },
  },
];

const growthLocaleCopy = {
  es: {
    title: (phrase) => `${phrase}: guia practica para hablar mejor`,
    description: (phrase) => `Guia util sobre ${phrase} con conversacion real, pronunciacion, cultura, rutina diaria y practica gratis en HablaYa.`,
    angle: (phrase) => `La forma mas util de trabajar ${phrase} es practicar frases reales, recibir correccion breve y repetir el mismo escenario con mas confianza.`,
    searchIntent: (phrase) => `Quien busca "${phrase}" normalmente necesita una respuesta clara, pasos concretos y una forma de practicar sin pagar antes de probar.`,
    prompt: (phrase) => `Ayudame a practicar ${phrase}. Empieza con una escena corta, corrige solo un error por turno y dame una frase mas natural.`,
    sectionTitles: ['Que practicar primero', 'Rutina de 15 minutos', 'Contexto cultural', 'Errores que debes evitar'],
    sectionBodies: [
      (phrase) => `Empieza ${phrase} con una situacion que puedas usar esta semana: presentarte, pedir ayuda, explicar un plan o responder una pregunta normal.`,
      () => 'Dedica cinco minutos a escuchar o leer, cinco minutos a responder en voz alta y cinco minutos a repetir las frases corregidas. La repeticion corta vence a la sesion perfecta que nunca ocurre.',
      () => 'Una frase correcta puede sonar fria si el tono no encaja. Practica saludos, turnos de palabra, cortesias y respuestas breves que suenan naturales en la cultura objetivo.',
      () => 'Evita medir progreso solo por rachas o listas de palabras. Mide si puedes mantener una conversacion un poco mas larga, mas clara y con menos pausa que la semana pasada.',
    ],
    takeaways: ['Empieza con una escena real.', 'Alterna voz, texto y correccion breve.', 'Mide progreso por conversacion, no por teoria.'],
  },
  en: {
    title: (phrase) => `${sentenceCase(phrase)}: a practical speaking-first guide`,
    description: (phrase) => `A useful guide to ${phrase} with real conversation, pronunciation, culture, daily routines, and free HablaYa practice.`,
    angle: (phrase) => `The most useful way to approach ${phrase} is to practice real sentences, get brief correction, and repeat the same scene with more confidence.`,
    searchIntent: (phrase) => `People searching for "${phrase}" usually need a clear answer, concrete steps, and a way to practice before paying for anything.`,
    prompt: (phrase) => `Help me practice ${phrase}. Start with a short roleplay, correct one mistake per turn, and give me a more natural next sentence.`,
    sectionTitles: ['What to practice first', 'A 15-minute routine', 'Culture and context', 'Mistakes to avoid'],
    sectionBodies: [
      (phrase) => `Start ${phrase} with one situation you can use this week: introducing yourself, asking for help, explaining a plan, or answering a normal question.`,
      () => 'Spend five minutes listening or reading, five minutes answering out loud, and five minutes repeating corrected phrases. Short repetition beats the perfect session that never happens.',
      () => 'A correct sentence can still sound cold if the tone is wrong. Practice greetings, turn-taking, politeness, and short replies that feel natural in the target culture.',
      () => 'Do not measure progress only by streaks or word lists. Measure whether you can hold a slightly longer, clearer conversation with fewer pauses than last week.',
    ],
    takeaways: ['Start with one real scene.', 'Mix voice, text, and brief correction.', 'Measure progress by conversation, not theory.'],
  },
  pt: {
    title: (phrase) => `${sentenceCase(phrase)}: guia prático para falar melhor`,
    description: (phrase) => `Guia útil sobre ${phrase} com conversa real, pronúncia, cultura, rotina diaria e prática grátis no HablaYa.`,
    angle: (phrase) => `A melhor forma de trabalhar ${phrase} e praticar frases reais, receber correção breve e repetir a mesma cena com mais confianca.`,
    searchIntent: (phrase) => `Quem busca "${phrase}" geralmente precisa de uma resposta clara, passos concretos e uma forma de praticar antes de pagar.`,
    prompt: (phrase) => `Ajude-me a praticar ${phrase}. Comece com uma cena curta, corrija um erro por vez e me dê uma frase mais natural.`,
    sectionTitles: ['O que praticar primeiro', 'Rotina de 15 minutos', 'Cultura e contexto', 'Erros a evitar'],
    sectionBodies: [
      (phrase) => `Comece ${phrase} com uma situação que você possa usar esta semana: se apresentar, pedir ajuda, explicar um plano ou responder uma pergunta comum.`,
      () => 'Use cinco minutos para ouvir ou ler, cinco para responder em voz alta e cinco para repetir frases corrigidas. Repeticao curta vence a sessão perfeita que nunca acontece.',
      () => 'Uma frase correta ainda pode soar fria se o tom não combina. Pratique cumprimentos, turnos de fala, cortesia e respostas curtas naturais.',
      () => 'Não meça progresso só por sequências ou listas de palavras. Veja se você sustenta uma conversa um pouco mais longa, clara e com menos pausas.',
    ],
    takeaways: ['Comece com uma cena real.', 'Misture voz, texto e correção breve.', 'Meça progresso pela conversa.'],
  },
  fr: {
    title: (phrase) => `${sentenceCase(phrase)} : guide pratique pour mieux parler`,
    description: (phrase) => `Guide utile sur ${phrase} avec conversation reelle, prononciation, culture, routine quotidienne et pratique gratuite sur HablaYa.`,
    angle: (phrase) => `La meilleure facon de travailler ${phrase} consiste a pratiquer des phrases reelles, recevoir une correction courte et repeter la meme scene avec plus d assurance.`,
    searchIntent: (phrase) => `Les personnes qui cherchent "${phrase}" veulent souvent une reponse claire, des etapes concretes et une facon de pratiquer avant de payer.`,
    prompt: (phrase) => `Aide-moi a pratiquer ${phrase}. Commence par un court roleplay, corrige une seule erreur a la fois et propose une phrase plus naturelle.`,
    sectionTitles: ['Que pratiquer d abord', 'Routine de 15 minutes', 'Culture et contexte', 'Erreurs a eviter'],
    sectionBodies: [
      (phrase) => `Commencez ${phrase} par une situation utile cette semaine : se presenter, demander de l aide, expliquer un plan ou repondre a une question normale.`,
      () => 'Prenez cinq minutes pour ecouter ou lire, cinq pour repondre a voix haute et cinq pour repeter les phrases corrigees. Une repetition courte vaut mieux qu une session parfaite jamais faite.',
      () => 'Une phrase correcte peut sembler froide si le ton ne convient pas. Travaillez salutations, tours de parole, politesse et reponses courtes naturelles.',
      () => 'Ne mesurez pas vos progres seulement avec des series ou listes de mots. Demandez-vous si la conversation devient plus longue, plus claire et moins hesitante.',
    ],
    takeaways: ['Commencez par une scene reelle.', 'Combinez voix, texte et correction courte.', 'Mesurez la conversation, pas la theorie.'],
  },
  it: {
    title: (phrase) => `${sentenceCase(phrase)}: guida pratica per parlare meglio`,
    description: (phrase) => `Guida utile su ${phrase} con conversazione reale, pronuncia, cultura, routine quotidiana e pratica gratis su HablaYa.`,
    angle: (phrase) => `Il modo piu utile per lavorare su ${phrase} e praticare frasi reali, ricevere correzioni brevi e ripetere la stessa scena con piu fiducia.`,
    searchIntent: (phrase) => `Chi cerca "${phrase}" di solito vuole una risposta chiara, passi concreti e un modo per provare prima di pagare.`,
    prompt: (phrase) => `Aiutami a praticare ${phrase}. Inizia con un roleplay breve, correggi un errore per turno e dammi una frase piu naturale.`,
    sectionTitles: ['Cosa praticare prima', 'Routine da 15 minuti', 'Cultura e contesto', 'Errori da evitare'],
    sectionBodies: [
      (phrase) => `Inizia ${phrase} con una situazione utile questa settimana: presentarti, chiedere aiuto, spiegare un piano o rispondere a una domanda normale.`,
      () => 'Dedica cinque minuti ad ascoltare o leggere, cinque a rispondere ad alta voce e cinque a ripetere frasi corrette. La ripetizione breve batte la sessione perfetta che non arriva mai.',
      () => 'Una frase corretta puo sembrare fredda se il tono e sbagliato. Pratica saluti, turni di parola, cortesia e risposte brevi naturali.',
      () => 'Non misurare i progressi solo con streak o liste di parole. Misura se la conversazione diventa piu lunga, chiara e con meno pause.',
    ],
    takeaways: ['Parti da una scena reale.', 'Alterna voce, testo e correzione breve.', 'Misura la conversazione, non la teoria.'],
  },
  de: {
    title: (phrase) => `${sentenceCase(phrase)}: praktischer Guide zum besseren Sprechen`,
    description: (phrase) => `Nuetzlicher Guide zu ${phrase} mit echter Konversation, Aussprache, Kultur, Tagesroutine und kostenloser HablaYa Praxis.`,
    angle: (phrase) => `Am hilfreichsten fuer ${phrase} sind echte Saetze, kurze Korrektur und Wiederholung derselben Szene mit mehr Sicherheit.`,
    searchIntent: (phrase) => `Wer nach "${phrase}" sucht, braucht meist eine klare Antwort, konkrete Schritte und eine Uebungsmoeglichkeit vor dem Bezahlen.`,
    prompt: (phrase) => `Hilf mir, ${phrase} zu ueben. Starte mit einem kurzen Rollenspiel, korrigiere nur einen Fehler pro Runde und gib mir einen natuerlicheren naechsten Satz.`,
    sectionTitles: ['Was du zuerst ueben solltest', '15-Minuten-Routine', 'Kultur und Kontext', 'Fehler vermeiden'],
    sectionBodies: [
      (phrase) => `Beginne ${phrase} mit einer Situation, die du diese Woche nutzen kannst: dich vorstellen, Hilfe erbitten, einen Plan erklaeren oder eine normale Frage beantworten.`,
      () => 'Nutze fuenf Minuten zum Hoeren oder Lesen, fuenf zum lauten Antworten und fuenf zum Wiederholen korrigierter Saetze. Kurze Wiederholung schlaegt die perfekte Sitzung, die nie passiert.',
      () => 'Ein korrekter Satz kann kalt wirken, wenn der Ton nicht passt. Uebe Begruessung, Gespraechswechsel, Hoeflichkeit und natuerliche kurze Antworten.',
      () => 'Miss Fortschritt nicht nur an Serien oder Wortlisten. Frage, ob du laenger, klarer und mit weniger Pausen sprechen kannst als letzte Woche.',
    ],
    takeaways: ['Starte mit einer echten Szene.', 'Kombiniere Stimme, Text und kurze Korrektur.', 'Miss Gespraechsfortschritt statt Theorie.'],
  },
  ja: {
    title: (phrase) => `${phrase}の実用ガイド`,
    description: (phrase) => `${phrase}を、実際の会話、発音、文化、毎日のルーティン、HablaYaの無料練習に結びつける実用ガイドです。`,
    angle: (phrase) => `${phrase}では、実際に使う文を練習し、短い訂正を受け、同じ場面を自信がつくまで繰り返すことが大切です。`,
    searchIntent: (phrase) => `「${phrase}」を探す人は、明確な答え、具体的な手順、そして支払う前に試せる練習方法を求めています。`,
    prompt: (phrase) => `${phrase}を練習したいです。短いロールプレイから始め、1回に1つだけ訂正し、より自然な次の文をください。`,
    sectionTitles: ['最初に練習すること', '15分ルーティン', '文化と文脈', '避けたい間違い'],
    sectionBodies: [
      (phrase) => `${phrase}は、今週使える場面から始めます。自己紹介、助けを求める、予定を説明する、普通の質問に答える、などです。`,
      () => '5分聞くか読む、5分声に出して答える、5分訂正文を繰り返す。この短い反復が、完璧すぎて始まらない学習より強いです。',
      () => '文法が正しくても、場面に合わないと冷たく聞こえます。あいさつ、順番の取り方、丁寧さ、自然な短い返答を練習しましょう。',
      () => '連続日数や単語数だけで進歩を測らないでください。先週より少し長く、明確に、少ない沈黙で話せるかを見ます。',
    ],
    takeaways: ['本物の場面から始めます。', '音声、テキスト、短い訂正を組み合わせます。', '理論ではなく会話で進歩を測ります。'],
  },
  zh: {
    title: (phrase) => `${phrase}实用指南`,
    description: (phrase) => `关于${phrase}的实用指南，结合真实对话、发音、文化、每日 routine 和 HablaYa 免费练习。`,
    angle: (phrase) => `练好${phrase}的关键，是练真实句子，获得简短纠正，并把同一个场景重复到更有信心。`,
    searchIntent: (phrase) => `搜索“${phrase}”的人通常需要清楚答案、具体步骤，以及在付费前可以试用的练习方式。`,
    prompt: (phrase) => `帮我练习${phrase}。先从一个短角色扮演开始，每轮只纠正一个错误，并给我一句更自然的下一句。`,
    sectionTitles: ['先练什么', '15 分钟 routine', '文化和语境', '避免的错误'],
    sectionBodies: [
      (phrase) => `开始${phrase}时，先选一个本周能用的场景：自我介绍、寻求帮助、解释计划，或回答一个普通问题。`,
      () => '用 5 分钟听或读，5 分钟大声回答，5 分钟重复被纠正的句子。短反复比永远不开始的完美学习更有效。',
      () => '句子正确也可能因为语气不合适而显得生硬。练习问候、轮流发言、礼貌表达和自然的短回答。',
      () => '不要只用连续天数或单词表衡量进步。看自己是否能比上周说得更长、更清楚、停顿更少。',
    ],
    takeaways: ['从真实场景开始。', '结合语音、文字和简短纠正。', '用对话能力衡量进步。'],
  },
  ko: {
    title: (phrase) => `${phrase} 실전 가이드`,
    description: (phrase) => `${phrase}을 실제 대화, 발음, 문화, 매일 루틴, HablaYa 무료 연습과 연결하는 실전 가이드입니다.`,
    angle: (phrase) => `${phrase}에서 중요한 것은 실제 문장을 말하고, 짧은 교정을 받고, 같은 장면을 더 자신 있게 반복하는 것입니다.`,
    searchIntent: (phrase) => `"${phrase}"를 검색하는 사람은 보통 명확한 답, 구체적인 단계, 결제 전에 연습해 볼 방법을 찾습니다.`,
    prompt: (phrase) => `${phrase}을 연습하게 도와주세요. 짧은 역할극으로 시작하고, 한 번에 하나의 실수만 고쳐 주고, 더 자연스러운 다음 문장을 주세요.`,
    sectionTitles: ['먼저 연습할 것', '15분 루틴', '문화와 맥락', '피해야 할 실수'],
    sectionBodies: [
      (phrase) => `${phrase}은 이번 주에 쓸 수 있는 장면부터 시작하세요. 자기소개, 도움 요청, 계획 설명, 평범한 질문에 답하기가 좋습니다.`,
      () => '5분 듣거나 읽고, 5분 소리 내어 답하고, 5분 교정된 문장을 반복하세요. 짧은 반복이 시작하지 못하는 완벽한 공부보다 낫습니다.',
      () => '문장이 맞아도 어조가 어울리지 않으면 차갑게 들릴 수 있습니다. 인사, 순서 주고받기, 공손함, 자연스러운 짧은 답을 연습하세요.',
      () => '연속 학습일이나 단어 목록만으로 진도를 보지 마세요. 지난주보다 더 길고 명확하게, 더 적은 침묵으로 말할 수 있는지 보세요.',
    ],
    takeaways: ['실제 장면 하나에서 시작하세요.', '음성, 텍스트, 짧은 교정을 섞으세요.', '이론보다 대화로 진도를 보세요.'],
  },
  ar: {
    title: (phrase) => `دليل عملي: ${phrase}`,
    description: (phrase) => `دليل مفيد حول ${phrase} مع محادثة حقيقية ونطق وثقافة وروتين يومي وتدريب مجاني في HablaYa.`,
    angle: (phrase) => `أفضل طريقة للعمل على ${phrase} هي تدريب جمل حقيقية، والحصول على تصحيح قصير، وتكرار الموقف نفسه بثقة أكبر.`,
    searchIntent: (phrase) => `من يبحث عن "${phrase}" يحتاج عادة إلى إجابة واضحة وخطوات عملية وطريقة للتدرب قبل الدفع.`,
    prompt: (phrase) => `ساعدني على تدريب ${phrase}. ابدأ بمشهد قصير، صحح خطأ واحدا في كل دور، واعطني جملة تالية أكثر طبيعية.`,
    sectionTitles: ['ما الذي تتدرب عليه أولا', 'روتين 15 دقيقة', 'الثقافة والسياق', 'أخطاء يجب تجنبها'],
    sectionBodies: [
      (phrase) => `ابدأ ${phrase} بموقف يمكنك استخدامه هذا الأسبوع: تقديم نفسك، طلب المساعدة، شرح خطة، أو الرد على سؤال عادي.`,
      () => 'خصص خمس دقائق للاستماع أو القراءة، وخمس دقائق للرد بصوت عال، وخمس دقائق لتكرار الجمل المصححة. التكرار القصير أفضل من جلسة مثالية لا تبدأ أبدا.',
      () => 'قد تكون الجملة صحيحة لكنها تبدو باردة إذا كان الأسلوب غير مناسب. تدرب على التحية، وتبادل الأدوار، واللطف، والردود القصيرة الطبيعية.',
      () => 'لا تقيس التقدم فقط بعدد الأيام أو قوائم الكلمات. اسأل هل أصبحت المحادثة أطول وأوضح وبوقفات أقل من الأسبوع الماضي.',
    ],
    takeaways: ['ابدأ بمشهد حقيقي.', 'اخلط الصوت والنص والتصحيح القصير.', 'قس التقدم بالمحادثة لا بالنظرية.'],
  },
};

const growthExpansionPhrases = {
  hi: {
    "how-to-learn-a-language-with-ai": "AI के साथ कोई भाषा कैसे सीखें",
    "best-language-learning-routine": "सर्वोत्तम भाषा सीखने की दिनचर्या",
    "free-speaking-practice-for-beginners": "शुरुआती लोगों के लिए निःशुल्क बोलने का अभ्यास",
    "daily-speaking-practice-routine": "दैनिक बोलने का अभ्यास दिनचर्या",
    "shadowing-technique-language-learning": "भाषा सीखने के लिए छायांकन तकनीक",
    "minimal-pairs-pronunciation-practice": "न्यूनतम जोड़े उच्चारण अभ्यास",
    "language-learning-through-culture": "संस्कृति के माध्यम से भाषा सीखना",
    "common-cultural-mistakes-language-learners": "भाषा सीखने वाले सामान्य सांस्कृतिक गलतियाँ करते हैं",
    "polite-conversation-in-another-language": "किसी अन्य भाषा में विनम्र बातचीत",
    "travel-language-practice-with-ai": "AI के साथ यात्रा भाषा अभ्यास",
    "business-language-practice-with-ai": "AI के साथ व्यावसायिक भाषा अभ्यास",
    "how-to-measure-language-progress": "भाषा की प्रगति को कैसे मापें"
  },
  nl: {
    "how-to-learn-a-language-with-ai": "hoe je een taal leert met AI",
    "best-language-learning-routine": "beste taalleerroutine",
    "free-speaking-practice-for-beginners": "gratis spreekoefening voor beginners",
    "daily-speaking-practice-routine": "dagelijkse spreekoefening",
    "shadowing-technique-language-learning": "schaduwtechniek voor het leren van talen",
    "minimal-pairs-pronunciation-practice": "minimale uitspraakoefening in paren",
    "language-learning-through-culture": "het leren van talen door middel van cultuur",
    "common-cultural-mistakes-language-learners": "veelvoorkomende culturele fouten die taalleerders maken",
    "polite-conversation-in-another-language": "beleefd gesprek in een andere taal",
    "travel-language-practice-with-ai": "taal oefenen met AI",
    "business-language-practice-with-ai": "zakelijke taal oefenen met AI",
    "how-to-measure-language-progress": "hoe je de taalvoortgang kunt meten"
  },
  pl: {
    "how-to-learn-a-language-with-ai": "jak nauczyć się języka z AI",
    "best-language-learning-routine": "najlepsza rutyna do nauki języka",
    "free-speaking-practice-for-beginners": "darmowa praktyka mówienia dla początkujących",
    "daily-speaking-practice-routine": "codzienna praktyka mówienia",
    "shadowing-technique-language-learning": "Technika cieniowania w nauce języków",
    "minimal-pairs-pronunciation-practice": "minimalna praktyka wymowy w parach",
    "language-learning-through-culture": "nauka języków poprzez kulturę",
    "common-cultural-mistakes-language-learners": "typowe błędy kulturowe popełniane przez osoby uczące się języków",
    "polite-conversation-in-another-language": "uprzejma rozmowa w innym języku",
    "travel-language-practice-with-ai": "praktyka języka podróżniczego z AI",
    "business-language-practice-with-ai": "praktyka języka biznesowego z AI",
    "how-to-measure-language-progress": "jak mierzyć postęp językowy"
  },
  tr: {
    "how-to-learn-a-language-with-ai": "AI ile dil nasıl öğrenilir",
    "best-language-learning-routine": "en iyi dil öğrenme rutini",
    "free-speaking-practice-for-beginners": "yeni başlayanlar için ücretsiz konuşma pratiği",
    "daily-speaking-practice-routine": "günlük konuşma pratiği rutini",
    "shadowing-technique-language-learning": "Dil öğreniminde gölgeleme tekniği",
    "minimal-pairs-pronunciation-practice": "minimal çift telaffuz alıştırması",
    "language-learning-through-culture": "kültür aracılığıyla dil öğrenimi",
    "common-cultural-mistakes-language-learners": "Dil öğrenenlerin yaptığı yaygın kültürel hatalar",
    "polite-conversation-in-another-language": "başka bir dilde kibar konuşma",
    "travel-language-practice-with-ai": "AI ile seyahat dili pratiği",
    "business-language-practice-with-ai": "AI ile iş dili pratiği",
    "how-to-measure-language-progress": "dil ilerlemesi nasıl ölçülür"
  },
  id: {
    "how-to-learn-a-language-with-ai": "cara belajar bahasa dengan AI",
    "best-language-learning-routine": "rutinitas pembelajaran bahasa terbaik",
    "free-speaking-practice-for-beginners": "latihan berbicara gratis untuk pemula",
    "daily-speaking-practice-routine": "rutinitas latihan berbicara sehari-hari",
    "shadowing-technique-language-learning": "teknik membayangi untuk pembelajaran bahasa",
    "minimal-pairs-pronunciation-practice": "latihan pengucapan pasangan minimal",
    "language-learning-through-culture": "pembelajaran bahasa melalui budaya",
    "common-cultural-mistakes-language-learners": "kesalahan budaya umum yang dilakukan pembelajar bahasa",
    "polite-conversation-in-another-language": "percakapan sopan dalam bahasa lain",
    "travel-language-practice-with-ai": "latihan bahasa perjalanan dengan AI",
    "business-language-practice-with-ai": "latihan bahasa bisnis dengan AI",
    "how-to-measure-language-progress": "bagaimana mengukur kemajuan bahasa"
  },
  ru: {
    "how-to-learn-a-language-with-ai": "как выучить язык с AI",
    "best-language-learning-routine": "лучшая программа изучения языка",
    "free-speaking-practice-for-beginners": "бесплатная разговорная практика для начинающих",
    "daily-speaking-practice-routine": "ежедневная практика разговорной речи",
    "shadowing-technique-language-learning": "техника слежения для изучения языка",
    "minimal-pairs-pronunciation-practice": "практика произношения минимальных пар",
    "language-learning-through-culture": "изучение языка через культуру",
    "common-cultural-mistakes-language-learners": "распространенные культурные ошибки, которые допускают изучающие язык",
    "polite-conversation-in-another-language": "вежливый разговор на другом языке",
    "travel-language-practice-with-ai": "языковая практика в путешествиях с AI",
    "business-language-practice-with-ai": "практика делового языка с AI",
    "how-to-measure-language-progress": "как измерить языковой прогресс"
  }
};

const growthExpansionCopy = {
  hi: {
    "title": "{phrase}: एक व्यावहारिक स्पीकिंग-फर्स्ट गाइड",
    "description": "वास्तविक बातचीत, उच्चारण, संस्कृति, दैनिक दिनचर्या और मुफ़्त HablaYa अभ्यास के साथ {phrase} के लिए एक उपयोगी मार्गदर्शिका।",
    "angle": "{phrase} तक पहुंचने का सबसे उपयोगी तरीका वास्तविक वाक्यों का अभ्यास करना, संक्षिप्त सुधार करना और उसी दृश्य को अधिक आत्मविश्वास के साथ दोहराना है।",
    "searchIntent": "\"{phrase}\" की खोज करने वाले लोगों को आमतौर पर किसी भी चीज़ के लिए भुगतान करने से पहले एक स्पष्ट उत्तर, ठोस कदम और अभ्यास करने के तरीके की आवश्यकता होती है।",
    "prompt": "{phrase} का अभ्यास करने में मेरी सहायता करें। एक छोटी भूमिका से शुरुआत करें, प्रत्येक मोड़ पर एक गलती सुधारें, और मुझे अगला वाक्य अधिक स्वाभाविक दें।",
    "sectionTitles": ["पहले क्या अभ्यास करें", "15 मिनट की दिनचर्या", "संस्कृति और संदर्भ", "गलतियों से बचना चाहिए"],
    "sectionBody0": "{phrase} को एक ऐसी स्थिति से शुरू करें जिसका उपयोग आप इस सप्ताह कर सकते हैं: अपना परिचय देना, मदद मांगना, एक योजना समझाना, या एक सामान्य प्रश्न का उत्तर देना।",
    "sectionBody1": "पाँच मिनट सुनने या पढ़ने में, पाँच मिनट ज़ोर से उत्तर देने में और पाँच मिनट सही वाक्यांशों को दोहराने में बिताएँ। लघु पुनरावृत्ति उस पूर्ण सत्र को मात देती है जो कभी नहीं होता।",
    "sectionBody2": "यदि स्वर गलत हो तो एक सही वाक्य अभी भी ठंडा लग सकता है। अभिवादन, बारी-बारी से बोलना, विनम्रता और संक्षिप्त उत्तर देने का अभ्यास करें जो लक्षित संस्कृति में स्वाभाविक लगता है।",
    "sectionBody3": "प्रगति को केवल लकीरों या शब्द सूचियों से न मापें। मापें कि क्या आप पिछले सप्ताह की तुलना में कम रुकावटों के साथ थोड़ी लंबी, स्पष्ट बातचीत कर सकते हैं।",
    "takeaways": ["एक वास्तविक दृश्य से शुरुआत करें.", "आवाज, पाठ और संक्षिप्त सुधार को मिलाएं।", "प्रगति को बातचीत से मापें, सिद्धांत से नहीं।"]
  },
  nl: {
    "title": "{phrase}: een praktische gids om eerst te spreken",
    "description": "Een nuttige gids voor {phrase} met echte gesprekken, uitspraak, cultuur, dagelijkse routines en gratis HablaYa-oefeningen.",
    "angle": "De handigste manier om de {phrase} te benaderen is door echte zinnen te oefenen, een korte correctie te krijgen en dezelfde scène met meer vertrouwen te herhalen.",
    "searchIntent": "Mensen die zoeken naar '{phrase}' hebben meestal een duidelijk antwoord nodig, concrete stappen en een manier om te oefenen voordat ze ergens voor betalen.",
    "prompt": "Help mij met het oefenen van {phrase}. Begin met een kort rollenspel, corrigeer één fout per beurt en geef me een meer natuurlijke volgende zin.",
    "sectionTitles": ["Wat eerst oefenen", "Een routine van 15 minuten", "Cultuur en context", "Fouten om te vermijden"],
    "sectionBody0": "Begin {phrase} met één situatie die u deze week kunt gebruiken: uzelf voorstellen, om hulp vragen, een plan uitleggen of een normale vraag beantwoorden.",
    "sectionBody1": "Besteed vijf minuten aan luisteren of lezen, vijf minuten aan het hardop antwoorden en vijf minuten aan het herhalen van gecorrigeerde zinnen. Korte herhaling verslaat de perfecte sessie die nooit plaatsvindt.",
    "sectionBody2": "Een correcte zin kan nog steeds koud klinken als de toon verkeerd is. Oefen met begroeten, het nemen van beurten, beleefdheid en korte antwoorden die natuurlijk aanvoelen in de doelcultuur.",
    "sectionBody3": "Meet de voortgang niet alleen aan de hand van strepen of woordenlijsten. Meet of je een iets langer, duidelijker gesprek kunt voeren met minder pauzes dan vorige week.",
    "takeaways": ["Begin met één echte scène.", "Mix stem, tekst en korte correctie.", "Meet de voortgang aan de hand van gesprekken, niet aan de hand van theorie."]
  },
  pl: {
    "title": "{phrase}: praktyczny przewodnik polegający na mówieniu w pierwszej kolejności",
    "description": "Przydatny przewodnik po {phrase} z prawdziwą rozmową, wymową, kulturą, codziennymi czynnościami i bezpłatną praktyką HablaYa.",
    "angle": "Najbardziej użytecznym sposobem podejścia do {phrase} jest przećwiczenie prawdziwych zdań, uzyskanie krótkiej korekty i powtórzenie tej samej sceny z większą pewnością.",
    "searchIntent": "Osoby szukające „{phrase}” zazwyczaj potrzebują jasnej odpowiedzi, konkretnych kroków i sposobu na przećwiczenie, zanim za cokolwiek zapłacą.",
    "prompt": "Pomóż mi ćwiczyć {phrase}. Zacznij od krótkiego odgrywania ról, poprawiaj jeden błąd na turę i podawaj kolejne zdanie w bardziej naturalny sposób.",
    "sectionTitles": ["Co ćwiczyć najpierw", "15-minutowa rutyna", "Kultura i kontekst", "Błędy, których należy unikać"],
    "sectionBody0": "Rozpocznij {phrase} od jednej sytuacji, którą możesz wykorzystać w tym tygodniu: przedstawienia się, poproszenia o pomoc, wyjaśnienia planu lub odpowiedzi na normalne pytanie.",
    "sectionBody1": "Poświęć pięć minut na słuchanie lub czytanie, pięć minut na głośne odpowiadanie i pięć minut na powtarzanie poprawionych zwrotów. Krótkie powtórzenia są lepsze od idealnej sesji, która nigdy się nie zdarza.",
    "sectionBody2": "Prawidłowe zdanie może nadal brzmieć chłodno, jeśli ton jest niewłaściwy. Ćwicz powitania, odwzajemnianie się, uprzejmość i krótkie odpowiedzi, które wydają się naturalne w kulturze docelowej.",
    "sectionBody3": "Nie mierz postępu jedynie smugami lub listami słów. Sprawdź, czy możesz prowadzić nieco dłuższą, wyraźniejszą rozmowę z mniejszą liczbą przerw niż w zeszłym tygodniu.",
    "takeaways": ["Zacznij od jednej prawdziwej sceny.", "Mieszaj głos, tekst i krótką korektę.", "Mierz postępy rozmową, a nie teorią."]
  },
  tr: {
    "title": "{phrase}: pratik, öncelikli konuşma kılavuzu",
    "description": "Gerçek konuşma, telaffuz, kültür, günlük rutinler ve ücretsiz HablaYa alıştırmaları içeren faydalı bir {phrase} kılavuzu.",
    "angle": "{phrase}'e yaklaşmanın en yararlı yolu gerçek cümlelerle pratik yapmak, kısa düzeltmeler yapmak ve aynı sahneyi daha özgüvenli bir şekilde tekrarlamaktır.",
    "searchIntent": "\"{phrase}\" ifadesini arayan kişilerin genellikle net bir cevaba, somut adımlara ve herhangi bir şey için ödeme yapmadan önce pratik yapmanın bir yoluna ihtiyacı vardır.",
    "prompt": "{phrase} alıştırması yapmama yardım et. Kısa bir rol oyunuyla başlayın, her turda bir hatayı düzeltin ve bana daha doğal bir sonraki cümleyi verin.",
    "sectionTitles": ["İlk önce ne pratik yapılmalı", "15 dakikalık rutin", "Kültür ve bağlam", "Kaçınılması gereken hatalar"],
    "sectionBody0": "{phrase}'e bu hafta kullanabileceğiniz bir durumla başlayın: kendinizi tanıtmak, yardım istemek, bir planı açıklamak veya normal bir soruyu yanıtlamak.",
    "sectionBody1": "Beş dakikanızı dinlemeye veya okumaya, beş dakikanızı yüksek sesle yanıtlamaya ve beş dakikanızı düzeltilmiş cümleleri tekrarlamaya ayırın. Kısa tekrar, asla gerçekleşmeyen mükemmel oturumu yener.",
    "sectionBody2": "Ton yanlışsa, doğru bir cümle yine de soğuk gelebilir. Hedef kültürde doğal gelen selamlaşma, sıra alma, nezaket ve kısa yanıtlar üzerinde çalışın.",
    "sectionBody3": "İlerlemeyi yalnızca çizgilerle veya kelime listeleriyle ölçmeyin. Geçen haftaya göre daha az duraklamayla biraz daha uzun, daha net bir görüşme yapıp yapamayacağınızı ölçün.",
    "takeaways": ["Gerçek bir sahneyle başlayın.", "Sesi, metni ve kısa düzeltmeyi karıştırın.", "İlerlemeyi teoriyle değil, konuşmayla ölçün."]
  },
  id: {
    "title": "{phrase}: panduan praktis berbicara terlebih dahulu",
    "description": "Panduan berguna untuk {phrase} dengan percakapan nyata, pengucapan, budaya, rutinitas harian, dan latihan HablaYa gratis.",
    "angle": "Cara paling berguna untuk mendekati {phrase} adalah dengan melatih kalimat nyata, mendapatkan koreksi singkat, dan mengulangi adegan yang sama dengan lebih percaya diri.",
    "searchIntent": "Orang yang menelusuri \"{phrase}\" biasanya membutuhkan jawaban yang jelas, langkah konkrit, dan cara berlatih sebelum membayar apa pun.",
    "prompt": "Bantu saya berlatih {phrase}. Mulailah dengan permainan peran singkat, perbaiki satu kesalahan per giliran, dan beri saya kalimat berikutnya yang lebih alami.",
    "sectionTitles": ["Apa yang harus dipraktikkan terlebih dahulu", "Rutinitas 15 menit", "Budaya dan konteks", "Kesalahan yang harus dihindari"],
    "sectionBody0": "Mulailah {phrase} dengan satu situasi yang dapat Anda gunakan minggu ini: memperkenalkan diri, meminta bantuan, menjelaskan rencana, atau menjawab pertanyaan biasa.",
    "sectionBody1": "Luangkan lima menit untuk mendengarkan atau membaca, lima menit menjawab dengan suara keras, dan lima menit mengulangi kalimat yang telah dikoreksi. Pengulangan singkat mengalahkan sesi sempurna yang tidak pernah terjadi.",
    "sectionBody2": "Kalimat yang benar masih bisa terdengar dingin jika nadanya salah. Latihlah sapaan, giliran bicara, kesopanan, dan balasan singkat yang terasa alami dalam budaya sasaran.",
    "sectionBody3": "Jangan mengukur kemajuan hanya dengan coretan atau daftar kata. Ukur apakah Anda dapat melakukan percakapan yang sedikit lebih lama dan jelas dengan jeda yang lebih sedikit dibandingkan minggu lalu.",
    "takeaways": ["Mulailah dengan satu adegan nyata.", "Campurkan suara, teks, dan koreksi singkat.", "Ukur kemajuan melalui percakapan, bukan teori."]
  },
  ru: {
    "title": "{phrase}: практическое руководство «сначала говорение»",
    "description": "Полезное руководство по {phrase} с реальным разговором, произношением, культурой, распорядком дня и бесплатной практикой HablaYa.",
    "angle": "Самый полезный способ освоить {phrase} — это попрактиковаться в реальных предложениях, внести краткие исправления и повторить одну и ту же сцену с большей уверенностью.",
    "searchIntent": "Людям, которые ищут «{phrase}», обычно нужен четкий ответ, конкретные шаги и способ попрактиковаться, прежде чем платить за что-либо.",
    "prompt": "Помогите мне попрактиковаться в {phrase}. Начните с короткой ролевой игры, исправляйте по одной ошибке за ход и дайте мне более естественное следующее предложение.",
    "sectionTitles": ["Что практиковать в первую очередь", "15-минутная рутина", "Культура и контекст", "Ошибки, которых следует избегать"],
    "sectionBody0": "Начните {phrase} с одной ситуации, которую вы можете использовать на этой неделе: представиться, попросить о помощи, объяснить план или ответить на обычный вопрос.",
    "sectionBody1": "Потратьте пять минут на прослушивание или чтение, пять минут на ответ вслух и пять минут на повторение исправленных фраз. Короткое повторение превосходит идеальное занятие, которого никогда не бывает.",
    "sectionBody2": "Правильное предложение все равно может звучать холодно, если тон неправильный. Практикуйте приветствия, очередность, вежливость и короткие ответы, которые кажутся естественными в целевой культуре.",
    "sectionBody3": "Не измеряйте прогресс только по полосам или спискам слов. Оцените, можете ли вы вести более продолжительный и ясный разговор с меньшим количеством пауз, чем на прошлой неделе.",
    "takeaways": ["Начните с одной реальной сцены.", "Смешайте голос, текст и краткую коррекцию.", "Измеряйте прогресс разговорами, а не теорией."]
  }
};

for (const [code, entry] of Object.entries(growthExpansionCopy)) {
  growthLocaleCopy[code] = {
    title: (phrase) => fillSeoTemplate(entry.title, { phrase }),
    description: (phrase) => fillSeoTemplate(entry.description, { phrase }),
    angle: (phrase) => fillSeoTemplate(entry.angle, { phrase }),
    searchIntent: (phrase) => fillSeoTemplate(entry.searchIntent, { phrase }),
    prompt: (phrase) => fillSeoTemplate(entry.prompt, { phrase }),
    sectionTitles: entry.sectionTitles,
    sectionBodies: [
      (phrase) => fillSeoTemplate(entry.sectionBody0, { phrase }),
      () => entry.sectionBody1,
      () => entry.sectionBody2,
      () => entry.sectionBody3,
    ],
    takeaways: entry.takeaways,
  };
}

const growthArticleTopics = growthTopicSeeds.map(buildGrowthTopic);

topics.push(...visitorMagnetTopics, ...nonBrandGrowthTopics, ...growthArticleTopics);

// Enrich the pre-existing topics BEFORE the expansion below: several of them
// have fewer than five same-cluster candidates, so enriching only after the
// push would change their computed relatedSlugs and with them their
// content fingerprints. The expansion topics are enriched right after push.
topics.forEach(enrichTopicMetadata);

// 2026-10-31 topic expansion (intentional freeze break): five new slugs.
// Appended AFTER every pre-existing topic so the related-article lists of the
// existing 25 topics (and therefore their content fingerprints) stay identical.
const expansionTopics2026_10 = [
  {
    slug: "english-pronunciation-for-spanish-speakers",
    category: "Pronunciation",
    published: "2026-10-31",
    icon: "fa-volume-high",
    cluster: "pronunciation",
    imageKey: "pronunciation",
    query: {
      es: "pronunciación de inglés para hispanohablantes",
      en: "english pronunciation for spanish speakers",
      pt: "pronúncia de inglês para falantes de espanhol",
      fr: "prononciation anglais pour hispanophones",
      it: "pronuncia dell’inglese per spagnoli",
      de: "englische aussprache für spanischsprecher",
      ja: "スペイン語話者向けの英語の発音",
      zh: "西班牙语母语者的英语发音",
      ko: "스페인어 사용자 영어 발음",
      ar: "نطق الإنجليزية للناطقين بالإسبانية",
    },
    title: {
      es: "Pronunciación de inglés para hispanohablantes: cinco sonidos",
      en: "English pronunciation for Spanish speakers: where to start",
      pt: "Pronúncia de inglês para falantes de espanhol: cinco sons",
      fr: "Prononciation de l’anglais pour hispanophones : cinq sons",
      it: "Pronuncia dell’inglese per spagnoli: cinque suoni",
      de: "Englische Aussprache für Spanischsprecher: fünf Laute",
      ja: "スペイン語話者の英語発音：まず直す5つ",
      zh: "西班牙语母语者的英语发音：先改这五处",
      ko: "스페인어 화자의 영어 발음: 먼저 고칠 다섯 가지",
      ar: "نطق الإنجليزية للناطقين بالإسبانية: خمسة أصوات أولا",
    },
    description: {
      es: "Corrige los sonidos del inglés que más cuestan al venir del español: vocales, la V, consonantes finales y el acento, con un bucle de feedback de diez minutos.",
      en: "Fix the English sounds Spanish speakers miss most: vowel pairs, V and B, final consonants, and word stress, with a ten-minute AI feedback loop.",
      pt: "Corrija os sons do inglês mais difíceis para quem fala espanhol: vogais, o v, consoantes finais e a tonicidade, com um ciclo de feedback de dez minutos.",
      fr: "Corrigez les sons anglais difficiles pour les hispanophones : voyelles, le v, consonnes finales et accent de mot, avec une boucle de feedback de dix minutes.",
      it: "Correggi i suoni dell’inglese difficili per chi parla spagnolo: vocali, la v, consonanti finali e accento, con un ciclo di feedback di dieci minuti.",
      de: "Verbessere die englischen Laute, die Spanischsprechern schwerfallen: Vokale, das v, Endkonsonanten und Wortbetonung, mit einer zehnminütigen Feedback-Schleife.",
      ja: "スペイン語話者が英語で間違えやすい音を集中的に直す方法。母音の対比、v の音、語尾の子音、h、単語のストレスを、10分のフィードバック作業で毎日練習します。",
      zh: "针对西班牙语母语者最难改的英语发音：元音对比、v 音、词尾辅音、h 和单词重音，用每天十分钟的语音反馈循环来练。",
      ko: "스페인어 화자가 영어에서 가장 자주 틀리는 소리를 골라 고치는 방법입니다. 모음 대비, v 소리, 어말 자음, h, 단어 강세를 하루 10분 음성 피드백 루틴으로 연습합니다.",
      ar: "أصوات الإنجليزية الأصعب على الناطقين بالإسبانية: أزواج الحروف المتحركة، وصوت v، والسواكن الأخيرة، والنبرة، مع حلقة تغذية راجعة صوتية لعشر دقائق يومياً.",
    },
    angle: {
      es: "Si hablas español, lo que más mejora tu pronunciación del inglés es entrenar cinco puntos: el par de vocales de ship y sheep, el sonido /v/, las consonantes finales, la h aspirada y el acento de palabra. Graba frases reales con voz, pide feedback por sonido y repite la frase corregida en la misma sesión.",
      en: "Spanish speakers improve English pronunciation fastest by drilling five things: the short i in ship versus sheep, the v sound that slips into a b, final consonants, the h in happy, and word stress. Record real sentences, get sound-level feedback, and repeat the corrected sentence in the same session.",
      pt: "Quem fala espanhol melhora a pronúncia do inglês mais rápido treinando cinco pontos: a vogal curta de ship e a longa de sheep, o som de v que vira b, as consoantes finais, o h aspirado e a sílaba tônica. Grave frases reais com voz, peça feedback por som e repita a frase corrigida na mesma sessão.",
      fr: "Pour un hispanophone, la prononciation anglaise progresse plus vite en travaillant cinq points : la voyelle brève de ship face à la longue de sheep, le son v qui glisse vers b, les consonnes finales, le h aspiré et l’accentuation. Enregistrez des phrases réelles, demandez un feedback par son et répétez la phrase corrigée dans la même séance.",
      it: "Chi parla spagnolo migliora la pronuncia inglese allenando cinque punti: la vocale breve di ship contro la lunga di sheep, il suono della v che diventa b, le consonanti finali, la h aspirata e l’accento di parola. Registra frasi vere con la voce, chiedi un feedback sul suono e ripeti la frase corretta nella stessa sessione.",
      de: "Spanischsprecher verbessern die englische Aussprache am schnellsten mit fünf Übungszielen: dem kurzen i in ship gegenüber sheep, dem v-Laut, der zum b wird, Endkonsonanten, dem h in happy und der Wortbetonung. Nimm echte Sätze mit deiner Stimme auf, hole Feedback zu einzelnen Lauten und wiederhole den korrigierten Satz in derselben Einheit.",
      ja: "スペイン語話者の英語発音は、5つのポイントを絞って練習すると最短で改善します。ship と sheep の母音の違い、b になりがちな v の音、語尾の子音、happy の h、そして単語のストレスです。実際の文を声で録音し、音単位のフィードバックを受け、直した文をその場で繰り返し言います。",
      zh: "西班牙语母语者练英语发音，见效最快的是五个点：ship 和 sheep 的短长元音、容易发成 b 的 v、词尾辅音、happy 里的 h，以及单词重音。用语音录下真实句子，请求按音反馈，并在同一次练习里复述改好的句子。",
      ko: "스페인어 화자는 다섯 가지만 집중해도 영어 발음이 빠르게 좋아집니다. ship과 sheep의 모음 대비, b로 흐르기 쉬운 v 소리, 어말 자음, happy의 h, 그리고 단어 강세입니다. 실제 문장을 목소리로 녹음하고, 소리 단위 피드백을 받은 뒤 고친 문장을 같은 세션에서 반복하세요.",
      ar: "يتحسن نطق الإنجليزية عند الناطقين بالإسبانية أسرع حين يركزون على خمس نقاط: التمييز بين حرف العلة القصير في ship والطويل في sheep، وصوت v الذي ينقلب إلى b، والسواكن الأخيرة، وصوت h في happy، ونبرة الكلمة. سجّل جملاً حقيقية بصوتك، واطلب ملاحظات على مستوى الصوت، وكرر الجملة المصححة في الجلسة نفسها.",
    },
    takeaways: {
      es: [
        "Empieza por cinco contrastes: ship/sheep, la v de very, las consonantes finales, la h de happy y el acento.",
        "Pide feedback de pronunciación con voz; el texto escrito no permite evaluarte.",
        "Repite la frase corregida en la misma sesión para que el cambio se fije.",
      ],
      en: [
        "Start with five contrasts: ship/sheep, the v in very, final consonants, the h in happy, and word stress.",
        "Always request pronunciation feedback with your voice; typed text cannot hear you.",
        "Repeat the corrected sentence in the same session so the fix sticks.",
      ],
      pt: [
        "Comece por cinco contrastes: ship/sheep, o v de very, consoantes finais, o h de happy e a tonicidade.",
        "Peça feedback de pronúncia com a voz; texto digitado não permite avaliar o som.",
        "Repita a frase corregida na mesma sessão para o ajuste virar hábito.",
      ],
      fr: [
        "Commencez par cinq contrastes : ship/sheep, le v de very, les consonnes finales, le h de happy et l’accent de mot.",
        "Demandez toujours le feedback de prononciation en voix ; le texte écrit ne permet pas de vous évaluer.",
        "Répétez la phrase corrigée dans la même séance pour que la correction s’installe.",
      ],
      it: [
        "Inizia con cinque contrasti: ship/sheep, la v di very, le consonanti finali, la h di happy e l’accento.",
        "Chiedi sempre il feedback sulla pronuncia a voce; il testo scritto non può sentirti.",
        "Ripeti la frase corretta nella stessa sessione per fissare la correzione.",
      ],
      de: [
        "Beginne mit fünf Kontrasten: ship/sheep, das v in very, Endkonsonanten, das h in happy und die Wortbetonung.",
        "Fordere Aussprache-Feedback immer per Stimme an; geschriebener Text kann dich nicht hören.",
        "Wiederhole den korrigierten Satz in derselben Einheit, damit die Korrektur hängen bleibt.",
      ],
      ja: [
        "まず5つの対比から：ship/sheep、very の v、語尾の子音、happy の h、単語のストレス。",
        "発音フィードバックは必ず音声で。打った文字では声は評価できません。",
        "直した文は同じセッション内で繰り返し、その場で定着させます。",
      ],
      zh: [
        "从五组对比开始：ship/sheep、very 的 v、词尾辅音、happy 的 h、单词重音。",
        "请求发音反馈一定要用语音；打字无法评估声音。",
        "改好的句子要在同一节练习里复述，纠音才留得下来。",
      ],
      ko: [
        "다섯 대비부터 시작하세요: ship/sheep, very의 v, 어말 자음, happy의 h, 단어 강세.",
        "발음 피드백은 반드시 음성으로 요청하세요. 입력한 글자로는 소리를 평가할 수 없습니다.",
        "고친 문장은 같은 세션에서 반복해 그 자리에서 몸에 붙이세요.",
      ],
      ar: [
        "ابدأ بخمسة تباينات: ship/sheep، وصوت v في very، والسواكن الأخيرة، وصوت h في happy، والنبرة.",
        "اطلب ملاحظات النطق بالصوت دائماً؛ النص المكتوب لا يسمعك.",
        "كرر الجملة المصححة في الجلسة نفسها حتى يثبت التعديل.",
      ],
    },
  },
  {
    slug: "spanish-ser-estar-speaking-practice",
    category: "Grammar Speaking",
    published: "2026-10-31",
    icon: "fa-scale-balanced",
    cluster: "aiMethod",
    imageKey: "conversation",
    query: {
      es: "práctica oral de ser y estar",
      en: "ser and estar speaking practice",
      pt: "prática oral de ser e estar",
      fr: "pratique orale de ser et estar",
      it: "pratica orale di ser e estar",
      de: "ser und estar sprechübung",
      ja: "ser と estar の会話練習",
      zh: "ser 和 estar 口语练习",
      ko: "ser estar 말하기 연습",
      ar: "تدريب محادثة على ser وestar",
    },
    title: {
      es: "Ser y estar al hablar: la prueba de las dos frases",
      en: "Ser and estar speaking practice: the two-sentence test",
      pt: "Ser e estar ao falar: o teste das duas frases",
      fr: "Ser et estar à l’oral : le test des deux phrases",
      it: "Ser e estar a voce: la prova delle due frasi",
      de: "Ser und estar im Gespräch: der Zwei-Sätze-Test",
      ja: "ser と estar を話す練習：2文テスト",
      zh: "ser 和 estar 口语练习：两句话测试",
      ko: "ser와 estar 말하기 연습: 두 문장 테스트",
      ar: "ser وestar في الكلام: اختبار الجملتين",
    },
    description: {
      es: "Elige entre ser y estar al hablar con una prueba de dos frases, un ejercicio de descripción doble y la lista de errores que delatan al estudiante.",
      en: "Choose between ser and estar while speaking with a two-sentence test, a double-description drill, and the errors that mark a learner.",
      pt: "Escolha entre ser e estar ao falar com um teste de duas frases, um exercício de descrição dupla e a lista de erros que entregam o estudante.",
      fr: "Choisissez entre ser et estar à l’oral avec un test en deux phrases, un exercice de double description et les erreurs typiques de l’apprenant.",
      it: "Scegli tra ser e estar mentre parli con una prova di due frasi, un esercizio di doppia descrizione e gli errori che smascherano lo studente.",
      de: "Entscheide beim Sprechen zwischen ser und estar mit einem Zwei-Sätze-Test, einer Doppelbeschreibungsübung und den Fehlern, die Lernende verraten.",
      ja: "2文テストと「二重描写」の練習で、話しながら ser と estar を選べるようにする方法。学習者だと分かる典型ミスの直し方も紹介します。",
      zh: "用两句话测试、双重描写练习和典型错误清单，练出说话时在 ser 和 estar 之间快速选择的能力。",
      ko: "두 문장 테스트, 이중 묘사 훈련, 학습자를 드러내는 전형적 오류 목록으로 말하는 도중에 ser와 estar를 고르는 연습을 합니다.",
      ar: "اختر بين ser وestar أثناء الكلام باختبار الجملتين، وتمرين الوصف المزدوج، وقائمة الأخطاء التي تكشف المتعلم.",
    },
    angle: {
      es: "Para elegir entre ser y estar en la conversación, pregúntate si la frase define algo (identidad, origen, oficio, rasgo estable) con ser, o describe un estado, una condición o el lugar en este momento con estar. Entrena la decisión hablando: describe la misma escena dos veces, una con rasgos y otra con estados, y corrige cada error al oírlo.",
      en: "To choose between ser and estar in conversation, ask whether the sentence defines something (identity, origin, profession, stable trait) with ser, or describes a state, condition, or location right now with estar. Train the decision out loud: describe the same scene twice, once with traits and once with states, and fix each error as you hear it.",
      pt: "Para escolher entre ser e estar na conversa, pergunte-se se a frase define algo (identidade, origem, profissão, traço estável) com ser, ou descreve um estado, uma condição ou o lugar neste momento com estar. Treine a decisão falando: descreva a mesma cena duas vezes, uma com traços e outra com estados, e corrija cada erro ao ouvi-lo.",
      fr: "Pour choisir entre ser et estar en conversation, demandez-vous si la phrase définit quelque chose (identité, origine, métier, trait stable) avec ser, ou décrit un état, une condition ou le lieu à cet instant avec estar. Entraînez la décision à voix haute : décrivez deux fois la même scène, une fois avec des traits, une fois avec des états, et corrigez chaque erreur dès que vous l’entendez.",
      it: "Per scegliere tra ser e estar nella conversazione, chiediti se la frase definisce qualcosa (identità, origine, mestiere, tratto stabile) con ser, o descrive uno stato, una condizione o il luogo in questo momento con estar. Allena la decisione a voce alta: descrivi due volte la stessa scena, una con i tratti e una con gli stati, e correggi ogni errore appena lo senti.",
      de: "Um im Gespräch zwischen ser und estar zu wählen, frage dich, ob der Satz etwas definiert (Identität, Herkunft, Beruf, stabile Eigenschaft) mit ser, oder einen Zustand, eine momentane Bedingung oder den Ort beschreibt mit estar. Trainiere die Entscheidung laut: beschreibe dieselbe Szene zweimal, einmal mit Merkmalen und einmal mit Zuständen, und korrigiere jeden Fehler sofort.",
      ja: "会話で ser と estar を選ぶには、その文が何かを定義している（身分・出身・職業・安定した性質）なら ser、今の状態・一時的な状況・場所を述べているなら estar です。同じ場面を2回、一度は性質、一度は状態で声に出して描写し、間違いに気づいたらその場で直す。この訓練で判断が身につきます。",
      zh: "在对话里选 ser 还是 estar，先问一句：这句话是在定义什么（身份、来源、职业、稳定特征）用 ser，还是在说此刻的状态、临时情形或位置用 estar。出声训练这个决定：把同一场景讲两遍，一遍讲性质，一遍讲状态，听到错误当场改。",
      ko: "대화에서 ser와 estar를 고르려면 그 문장이 무언가를 정의하는지(신분, 출신, 직업, 안정적 특성) ser를 쓸지, 지금의 상태·일시적 조건·위치를 말하는지 estar를 쓸지 묻습니다. 소리 내어 훈련하세요. 같은 장면을 성질로 한 번, 상태로 한 번 묘사하고 틀린 순간에 바로 고칩니다.",
      ar: "للاختيار بين ser وestar في الحوار، اسأل نفسك: هل الجملة تعرّف بشيء (هوية، أصل، مهنة، صفة ثابتة) فتكون ser، أم تصف حالة أو وضعاً لحظياً أو مكاناً في هذه اللحظة فتكون estar؟ درّب القرار بصوت عالٍ: صِف المشهد نفسه مرتين، مرة بالصفات ومرة بالحالات، وصحح كل خطأ بمجرد سماعه.",
    },
    takeaways: {
      es: [
        "Ser define: identidad, origen, oficio, horario y rasgos estables.",
        "Estar sitúa: estado actual, condición momentánea y ubicación.",
        "Corrige en voz alta la frase mal elegida en el mismo turno, no después.",
      ],
      en: [
        "Ser defines: identity, origin, profession, schedule, and stable traits.",
        "Estar situates: current state, momentary condition, and location.",
        "Correct the wrong-verb sentence out loud in the same turn, not later.",
      ],
      pt: [
        "Ser define: identidade, origem, profissão, horário e traços estáveis.",
        "Estar situa: estado atual, condição momentânea e localização.",
        "Corrija em voz alta a frase com o verbo errado no mesmo turno, não depois.",
      ],
      fr: [
        "Ser définit : identité, origine, métier, horaires et traits stables.",
        "Estar situe : état actuel, condition passagère et emplacement.",
        "Corrigez à voix haute la phrase au mauvais verbe dans le même tour, pas plus tard.",
      ],
      it: [
        "Ser definisce: identità, origine, mestiere, orari e tratti stabili.",
        "Estar colloca: stato attuale, condizione momentanea e posizione.",
        "Correggi a voce alta la frase col verbo sbagliato nello stesso turno, non dopo.",
      ],
      de: [
        "Ser definiert: Identität, Herkunft, Beruf, Zeiten und stabile Eigenschaften.",
        "Estar verortet: aktueller Zustand, momentane Bedingung und Lage.",
        "Korrigiere den Satz mit dem falschen Verb laut in derselben Runde, nicht später.",
      ],
      ja: [
        "ser は定義：身分、出身、職業、営業時間、安定した性質。",
        "estar は状態と位置：今の調子、一時的な状況、どこにあるか。",
        "動詞を間違えた文は、後ではなく同じターンで声に出して直す。",
      ],
      zh: [
        "ser 用来定义：身份、来源、职业、时间安排、稳定特征。",
        "estar 用来定位：当前状态、临时情形和所在位置。",
        "动词选错的句子要在同一回合里出声改掉，不要拖到以后。",
      ],
      ko: [
        "ser는 정의: 신분, 출신, 직업, 운영 시간, 안정적 특성.",
        "estar는 상태와 위치: 지금 상태, 일시적 조건, 어디에 있는지.",
        "동사를 잘못 고른 문장은 나중이 아니라 같은 턴에서 소리 내어 고치세요.",
      ],
      ar: [
        "ser للتعريف: الهوية والأصل والمهنة والمواعيد والصفات الثابتة.",
        "estar للحالة والمكان: الحالة الراهنة والوضع اللحظي والموقع.",
        "صحّح الجملة بالفعل الخاطئ بصوت عالٍ في الدور نفسه، لا لاحقاً.",
      ],
    },
  },
  {
    slug: "language-practice-games-vocabulary",
    category: "Vocabulary Games",
    published: "2026-10-31",
    icon: "fa-puzzle-piece",
    cluster: "routine",
    imageKey: "routine",
    query: {
      es: "juegos para practicar vocabulario de idiomas",
      en: "language practice games for vocabulary",
      pt: "jogos para praticar vocabulário de idiomas",
      fr: "jeux pour pratiquer le vocabulaire des langues",
      it: "giochi per praticare il vocabolario delle lingue",
      de: "spiele zum üben von vokabeln",
      ja: "語彙練習のための言語ゲーム",
      zh: "练词汇的语言游戏",
      ko: "어휘 연습 언어 게임",
      ar: "ألعاب لتدريب مفردات اللغات",
    },
    title: {
      es: "Juegos para practicar vocabulario: tres rondas rápidas",
      en: "Vocabulary practice games: three quick rounds",
      pt: "Jogos de vocabulário: três rodadas rápidas",
      fr: "Jeux de vocabulaire : trois manches rapides",
      it: "Giochi di vocabolario: tre manche veloci",
      de: "Vokabelspiele: drei schnelle Runden",
      ja: "語彙ゲーム：3ラウンドで声に出す練習",
      zh: "词汇游戏：三局快速练习",
      ko: "어휘 게임: 세 라운드 빠른 연습",
      ar: "ألعاب المفردات: ثلاث جولات سريعة",
    },
    description: {
      es: "Tres juegos de vocabulario que obligan a recuperar palabras en voz alta, una regla de reciclado en 48 horas y una forma honesta de llevar la cuenta.",
      en: "Three vocabulary games that force you to say words out loud, a 48-hour recycling rule, and an honest way to keep score.",
      pt: "Três jogos de vocabulário que obrigam a falar a palavra em voz alta, uma regra de reciclagem em 48 horas e um jeito honesto de marcar pontos.",
      fr: "Trois jeux de vocabulaire qui obligent à dire les mots à voix haute, une règle de recyclage en 48 heures et une façon honnête de compter les points.",
      it: "Tre giochi di vocabolario che costringono a dire le parole a voce alta, una regola di riciclo in 48 ore e un modo onesto di tenere il punteggio.",
      de: "Drei Vokabelspiele, die dich zwingen, Wörter laut zu sagen, eine 48-Stunden-Recyclingregel und eine ehrliche Art, Punkte zu zählen.",
      ja: "単語を声に出すことを強制する3つの語彙ゲーム、48時間以内の再使用ルール、そして誤魔化さない記録のつけ方。",
      zh: "三个逼你把单词说出口的词汇游戏、一条48小时回收规则，以及不骗自己的记分方式。",
      ko: "단어를 소리 내어 말하게 만드는 세 가지 어휘 게임, 48시간 재사용 규칙, 그리고 자기 기만 없는 점수 기록 방법입니다.",
      ar: "ثلاث ألعاب مفردات تجبرك على نطق الكلمات بصوت عالٍ، وقاعدة إعادة استخدام خلال 48 ساعة، وطريقة صادقة لحساب النقاط.",
    },
    angle: {
      es: "Los juegos de vocabulario funcionan cuando obligan a recuperar la palabra y usarla en voz alta, no solo a reconocerla. Tres rondas cortas bastan: categorías con turno contrarreloj, el intruso hablado y el duelo de definiciones. Después, recicla las palabras nuevas en una conversación real dentro de 48 horas para que se queden.",
      en: "Vocabulary games work when they force retrieval and spoken use, not just recognition. Three short rounds are enough: timed category sprints, a spoken odd-one-out, and definition duels. Then recycle the new words into a real conversation within 48 hours so they stay.",
      pt: "Jogos de vocabulário funcionam quando obrigam a recuperar a palavra e usá-la em voz alta, não só a reconhecê-la. Três rodadas curtas bastam: categorias contra o relógio, o intruso falado e o duelo de definições. Depois, recicle as palavras novas numa conversa real em até 48 horas para que fiquem.",
      fr: "Les jeux de vocabulaire fonctionnent quand ils forcent le rappel et l’usage oral, pas seulement la reconnaissance. Trois manches courtes suffisent : catégories chronométrées, intrus parlé et duel de définitions. Ensuite, recyclez les nouveaux mots dans une vraie conversation sous 48 heures pour qu’ils restent.",
      it: "I giochi di vocabolario funzionano quando impongono il recupero e l’uso orale della parola, non solo il riconoscimento. Bastano tre manche brevi: categorie a tempo, l’intruso parlato e il duello di definizioni. Poi ricicla le parole nuove in una conversazione vera entro 48 ore perché restino.",
      de: "Vokabelspiele funktionieren, wenn sie aktiven Abruf und laut gesprochenen Gebrauch erzwingen, nicht nur Wiedererkennen. Drei kurze Runden genügen: Kategorien gegen die Uhr, gesprochenes Odd-one-out und Definitionsduelle. Recyceln Sie die neuen Wörter danach innerhalb von 48 Stunden in einem echten Gespräch, damit sie bleiben.",
      ja: "語彙ゲームは、単語の再生（思い出すこと）と声に出して使うことを強制するときに効果があります。認識するだけでは不十分です。時間を計ったカテゴリー、声で行う一つ外し、定義対決の3ラウンドで足ります。その後48時間以内に実際の会話で新しい単語を使い直すと定着します。",
      zh: "词汇游戏在强迫你检索并开口使用单词时才有效，只靠认出没用。三局短练习就够：限时说类别、口头找异类、定义对决。之后48小时内把新词放进真实对话里再使用一次，它们才留得住。",
      ko: "어휘 게임은 단어를 인식하는 것만이 아니라 인출해서 소리 내어 쓰도록 강제할 때 효과가 있습니다. 짧은 세 라운드면 충분합니다. 시간 제한 카테고리, 말로 하는 하나 찾기, 정의 대결입니다. 이후 48시간 안에 새 단어를 실제 대화에 다시 사용하면 정착됩니다.",
      ar: "تنجح ألعاب المفردات حين تجبرك على استدعاء الكلمة واستعمالها صوتياً، لا على التعرف إليها فقط. تكفي ثلاث جولات قصيرة: فئات مضبوطة بالوقت، والبحث عن الشاذ الشفوي، ومباراة التعريفات. ثم أعد استخدام الكلمات الجديدة في محادثة حقيقية خلال 48 ساعة حتى تبقى.",
    },
    takeaways: {
      es: [
        "Elige juegos que te obliguen a decir la palabra, no solo a reconocerla.",
        "Recicla lo jugado en una conversación real dentro de 48 horas.",
        "Mide por palabras usadas de verdad, no por puntos o rachas.",
      ],
      en: [
        "Pick games that make you say the word, not just recognize it.",
        "Recycle what you played into a real conversation within 48 hours.",
        "Score by words actually used, not by points or streaks.",
      ],
      pt: [
        "Escolha jogos que façam você dizer a palavra, não só reconhecê-la.",
        "Recicle o que jogou numa conversa real dentro de 48 horas.",
        "Meça por palavras usadas de verdade, não por pontos ou sequências.",
      ],
      fr: [
        "Choisissez des jeux qui vous font dire le mot, pas seulement le reconnaître.",
        "Recyclez ce que vous avez joué dans une vraie conversation sous 48 heures.",
        "Comptez en mots réellement utilisés, pas en points ou en séries.",
      ],
      it: [
        "Scegli giochi che ti fanno dire la parola, non solo riconoscerla.",
        "Ricicla ciò che hai giocato in una conversazione vera entro 48 ore.",
        "Conta le parole davvero usate, non i punti o le serie.",
      ],
      de: [
        "Wähle Spiele, bei denen du das Wort sagst, nicht nur erkennst.",
        "Recycle das Gespielte innerhalb von 48 Stunden in einem echten Gespräch.",
        "Zähle wirklich verwendete Wörter, nicht Punkte oder Serien.",
      ],
      ja: [
        "単語を認識するだけでなく、声に出させるゲームを選びます。",
        "遊んだ単語は48時間以内に実会話で再使用します。",
        "記録はポイントではなく、実際に使えた語数でつけます。",
      ],
      zh: [
        "选让你把词说出口的游戏，而不是只让你认词。",
        "48小时内把玩过的词放进真实对话里回收。",
        "按真正用过的词数记分，不看分数或连续天数。",
      ],
      ko: [
        "단어를 인식만 하는 게 아니라 말하게 만드는 게임을 고르세요.",
        "플레이한 단어는 48시간 안에 실제 대화에서 재사용하세요.",
        "점수가 아니라 실제로 쓴 단어 수로 기록하세요.",
      ],
      ar: [
        "اختر ألعاباً تجعلك تنطق الكلمة، لا تكفيك بالتعرف عليها.",
        "أعد استخدام ما لعبته في محادثة حقيقية خلال 48 ساعة.",
        "احسب بالكلمات المستعملة فعلاً، لا بالنقاط أو السلاسل.",
      ],
    },
  },
  {
    slug: "dele-ielts-speaking-exam-practice-with-ai",
    category: "Exam Speaking",
    published: "2026-10-31",
    icon: "fa-graduation-cap",
    cluster: "aiMethod",
    imageKey: "aiTutor",
    query: {
      es: "práctica de speaking del DELE e IELTS con IA",
      en: "DELE and IELTS speaking exam practice with AI",
      pt: "prática de speaking do DELE e IELTS com IA",
      fr: "pratique de l’oral du DELE et de l’IELTS avec l’IA",
      it: "pratica dell’orale DELE e IELTS con l’IA",
      de: "DELE und IELTS sprechprüfung üben mit KI",
      ja: "DELE と IELTS のスピーキング対策を AI で",
      zh: "用 AI 练 DELE 和 IELTS 口语",
      ko: "AI로 DELE IELTS 스피킹 연습",
      ar: "تدريب على محادثة DELE وIELTS بالذكاء الاصطناعي",
    },
    title: {
      es: "Práctica del speaking del DELE e IELTS con IA",
      en: "DELE and IELTS speaking practice with AI: a fair mock",
      pt: "Prática do speaking do DELE e IELTS com IA",
      fr: "L’oral du DELE et de l’IELTS avec l’IA : un mock équitable",
      it: "Orale DELE e IELTS con l’IA: un mock equo",
      de: "DELE- und IELTS-Sprechprüfung mit KI üben",
      ja: "DELE と IELTS のスピーキングを AI で模試",
      zh: "用 AI 练 DELE 与 IELTS 口语：一次公平的模考",
      ko: "DELE·IELTS 스피킹을 AI로 모의고사",
      ar: "محادثة DELE وIELTS مع الذكاء الاصطناعي: محاكاة عادلة",
    },
    description: {
      es: "Monta un examen oral simulado justo para el DELE o el IELTS con IA: tiempos reales, consignas por parte y corrección con la rúbrica oficial.",
      en: "Build a fair DELE or IELTS speaking mock with AI: real timings, part-by-part tasks, and scoring against the official rubric.",
      pt: "Monte um simulado oral justo do DELE ou do IELTS com IA: tempos reais, tarefas por parte e correção com a rubrica oficial.",
      fr: "Montez un oral blanc équitable du DELE ou de l’IELTS avec l’IA : temps réels, tâches par partie et notation selon la grille officielle.",
      it: "Costruisci un orale simulato equo del DELE o dell’IELTS con l’IA: tempi reali, compiti per parte e valutazione con la griglia ufficiale.",
      de: "Baue eine faire DELE- oder IELTS-Mündlich-Simulation mit KI auf: echte Zeiten, Aufgaben je Teil und Bewertung mit dem offiziellen Bewertungsraster.",
      ja: "AI で本番形式の模試を作る方法。実時間、パート別の課題、公式の採点基準に沿った評価まで。人間と練習すべき点も整理します。",
      zh: "用 AI 搭一场公平的 DELE 或 IELTS 口语模考：真实计时、逐部分任务，并按官方评分标准打分。",
      ko: "AI로 공정한 DELE 또는 IELTS 스피킹 모의고사를 만드는 방법. 실제 시간, 파트별 과제, 공식 채점 기준에 따른 평가까지.",
      ar: "ابنِ محاكاة عادلة للاختبار الشفوي في DELE أو IELTS بمساعدة الذكاء الاصطناعي: أزمنة حقيقية، ومهام لكل جزء، وتقييم وفق السلّم الرسمي.",
    },
    angle: {
      es: "La IA sirve para el speaking del DELE o del IELTS cuando simula el formato real: partes cronometradas, preguntas de seguimiento y sin segundas oportunidades. Complementa la simulación con la rúbrica oficial de cada examen para puntuarte, y reserva la práctica con humanos para los matices que la IA no reproduce.",
      en: "AI helps DELE or IELTS speaking prep when it simulates the real format: timed parts, follow-up questions, and no second attempts. Score each part against the exam's official rubric, and keep human practice for the nuances AI cannot reproduce.",
      pt: "A IA ajuda no speaking do DELE ou do IELTS quando simula o formato real: partes cronometradas, perguntas de continuação e sem segunda tentativa. Combine o simulado com a rubrica oficial de cada exame para pontuar, e deixe a prática com pessoas para os matizes que a IA não reproduz.",
      fr: "L’IA aide pour l’oral du DELE ou de l’IELTS quand elle simule le format réel : parties chronométrées, questions de relance et pas de deuxième essai. Notez chaque partie selon la grille officielle de l’examen, et gardez la pratique humaine pour les nuances que l’IA ne reproduit pas.",
      it: "L’IA serve per l’orale del DELE o dell’IELTS quando simula il formato reale: parti a tempo, domande di approfondimento e nessun secondo tentativo. Valuta ogni parte con la griglia ufficiale dell’esame scelto e tieni la pratica con le persone per le sfumature che l’IA non riproduce.",
      de: "KI hilft bei der DELE- oder IELTS-Sprechprüfung, wenn sie das echte Format simuliert: zeitlich begrenzte Teile, Nachfragen und keinen zweiten Versuch. Werte jeden Teil mit dem offiziellen Raster des jeweiligen Exams aus und behalte die Übung mit Menschen für die Feinheiten, die KI nicht abbildet.",
      ja: "AI は、実際の形式を再現したときに DELE や IELTS のスピーキング対策で力になります。時間制限のある各パート、追い打ちの質問、再挑戦なし。各パートを公式の採点基準で評価してもらい、AI が再現できない細かい部分は人間との練習に残します。",
      zh: "当 AI 模拟真实考试形式时，才对 DELE 或 IELTS 口语备考有用：各部分限时、有追问、不给第二次机会。每部分都按所选考试的官方评分标准打分，AI 无法复现的细节留给真人练习。",
      ko: "AI는 실제 형식을 재현할 때 DELE나 IELTS 스피킹 준비에 힘이 됩니다. 시간 제한이 있는 각 파트, 후속 질문, 두 번째 시도 없음. 각 파트를 선택한 시험의 공식 채점 기준으로 평가받고, AI가 재현하지 못하는 부분은 사람과의 연습으로 남깁니다.",
      ar: "يفيد الذكاء الاصطناعي في الاستعداد لمحادثة DELE أو IELTS حين يحاكي الشكل الحقيقي: أجزاء مضبوطة بالوقت، وأسئلة تتمة، وبلا محاولة ثانية. قيّم كل جزء وفق السلّم الرسمي للاختبار الذي تختاره، واترك التدريب مع البشر للفروق الدقيقة التي لا يعيد الذكاء الاصطناعي إنتاجها.",
    },
    takeaways: {
      es: [
        "Simula tiempos y consignas reales antes de pulir el idioma.",
        "Pide que te puntúe con la rúbrica oficial del examen elegido.",
        "Complementa con interlocutores humanos para matices y nervios reales.",
      ],
      en: [
        "Simulate real timings and prompts before polishing language.",
        "Ask to be scored with the official rubric of your chosen exam.",
        "Keep human practice for nuances and real exam nerves.",
      ],
      pt: [
        "Simule tempos e tarefas reais antes de lapidar o idioma.",
        "Peça pontuação com a rubrica oficial do exame escolhido.",
        "Guarde a prática com pessoas para matizes e nervosismo real.",
      ],
      fr: [
        "Simulez les temps et consignes réels avant de peaufiner la langue.",
        "Demandez une notation selon la grille officielle de votre examen.",
        "Gardez la pratique humaine pour les nuances et le trac du jour J.",
      ],
      it: [
        "Simula tempi e consegne reali prima di rifinire la lingua.",
        "Chiedi la valutazione con la griglia ufficiale dell’esame che sosterrai.",
        "Riserva la pratica con persone alle sfumature e ai nervi veri.",
      ],
      de: [
        "Simuliere echte Zeiten und Aufgaben, bevor du die Sprache polierst.",
        "Lass dich mit dem offiziellen Raster deines Exams bewerten.",
        "Behalte menschliche Übung für Nuancen und echte Prüfungsnervosität bei.",
      ],
      ja: [
        "言語を磨く前に、本番の時間と課題をそのまま再現します。",
        "受験する試験の公式採点基準で評価してもらいます。",
        "細部と本番の緊張は、人間との練習で補います。",
      ],
      zh: [
        "先按真实时长和题目模拟，再打磨语言。",
        "要求按所选考试的官方评分标准打分。",
        "真人练习留给细微差别和考场上的紧张感。",
      ],
      ko: [
        "언어를 다듬기 전에 실제 시간과 과제를 그대로 재현하세요.",
        "응시하는 시험의 공식 채점 기준으로 평가받으세요.",
        "미묘한 부분과 실전 긴장은 사람과의 연습으로 보완하세요.",
      ],
      ar: [
        "حاكِ الأزمنة والمهام الحقيقية قبل صقل اللغة.",
        "اطلب التقييم وفق السلّم الرسمي للاختبار الذي ستدخل فيه.",
        "احتفظ بالتدريب مع البشر للفروق الدقيقة وتوتر اليوم الحقيقي.",
      ],
    },
  },
  {
    slug: "speaking-anxiety-how-to-overcome",
    category: "Speaking Confidence",
    published: "2026-10-31",
    icon: "fa-comments",
    cluster: "aiMethod",
    imageKey: "beginnerSpeaking",
    query: {
      es: "cómo superar la ansiedad al hablar otro idioma",
      en: "how to overcome speaking anxiety in a foreign language",
      pt: "como superar a ansiedade de falar outro idioma",
      fr: "comment vaincre l’anxiété de parler une langue étrangère",
      it: "come superare l’ansia di parlare una lingua straniera",
      de: "wie man sprechangst in einer fremdsprache überwindet",
      ja: "外国語を話すときの不安の乗り越え方",
      zh: "如何克服说外语的紧张",
      ko: "외국어 말하기 불안 극복 방법",
      ar: "كيف تتغلب على قلق التحدث بلغة أخرى",
    },
    title: {
      es: "Ansiedad al hablar otro idioma: una escalera de cuatro peldaños",
      en: "Speaking anxiety: a four-rung ladder that works",
      pt: "Ansiedade ao falar outro idioma: escada de quatro degraus",
      fr: "Anxiété à l’oral : une échelle à quatre barreaux",
      it: "Ansia nel parlare: una scala a quattro gradini",
      de: "Sprechangst: eine Leiter mit vier Sprossen",
      ja: "話す不安：4段の階段で慣らす",
      zh: "说外语的紧张：四级阶梯练习法",
      ko: "말하기 불안: 네 단계 사다리",
      ar: "قلق التحدث: سلّم من أربع درجات",
    },
    description: {
      es: "Baja la ansiedad al hablar con una escalera de exposición, frases de arranque preparadas y permiso para las pausas; sin promesas de fluidez instantánea.",
      en: "Lower speaking anxiety with graduated exposure, prepared opening lines, and permission to pause; no promises of instant fluency.",
      pt: "Reduza a ansiedade de falar com exposição graduada, frases de arranque preparadas e direito à pausa; sem promessas de fluidez instantânea.",
      fr: "Réduisez l’anxiété de parler avec une exposition graduée, des phrases d’ouverture préparées et le droit à la pause ; sans promesse de fluidité instantanée.",
      it: "Abbassa l’ansia di parlare con esposizione graduale, frasi di apertura preparate e il diritto alla pausa; senza promesse di fluidità immediata.",
      de: "Senke Sprechangst mit gestufter Konfrontation, vorbereiteten Einstiegssätzen und dem Recht auf Pause; ohne Versprechen sofortiger Flüssigkeit.",
      ja: "段階的な慣れ、用意した切り出し文、沈黙の許可で話す不安を下げる方法。即効の流暢さの約束はしません。",
      zh: "用循序渐进的暴露、准备好的开场句和允许停顿来降低开口的紧张；不承诺立刻流利。",
      ko: "단계적 노출, 준비된 시작 문장, 멈춤의 권한으로 말하기 불안을 낮춥니다. 즉각 유창함의 약속은 하지 않습니다.",
      ar: "اخفض قلق التحدث بتعرض متدرّج، وجُمل بداية محفوظة، والحق في التوقف؛ دون وعود بطلاقة فورية.",
    },
    angle: {
      es: "La ansiedad al hablar otro idioma baja con exposición graduada, no con voluntad: sube una escalera de cuatro peldaños que va de leer en voz alta a charlas breves con personas, prepara frases de arranque para los primeros segundos y concede derecho a la pausa. Un compañero de IA es el peldaño intermedio ideal porque el error no cuesta nada.",
      en: "Speaking anxiety drops with graduated exposure, not willpower: climb a four-rung ladder from reading aloud to short talks with people, prepare opening lines for the first five seconds, and grant yourself the right to pause. An AI partner is the ideal middle rung because mistakes cost nothing.",
      pt: "A ansiedade de falar outro idioma cai com exposição graduada, não com força de vontade: suba uma escada de quatro degraus, da leitura em voz alta a conversas breves com pessoas, prepare frases de arranque para os primeiros segundos e conceda-se o direito à pausa. Um parceiro de IA é o degrau intermediário ideal porque errar não custa nada.",
      fr: "L’anxiété de parler une langue étrangère baisse avec une exposition graduée, pas avec la volonté : gravissez une échelle à quatre barreaux, de la lecture à voix haute aux brefs échanges avec des gens, préparez des phrases d’ouverture pour les cinq premières secondes et accordez-vous le droit de marquer une pause. Un partenaire IA est le barreau intermédiaire idéal, car l’erreur n’y coûte rien.",
      it: "L’ansia nel parlare un’altra lingua cala con esposizione graduale, non con la volontà: sali una scala a quattro gradini, dalla lettura ad alta voce ai brevi scambi con le persone, prepara frasi di apertura per i primi cinque secondi e concediti il diritto alla pausa. Un partner IA è il gradino intermedio ideale, perché sbagliare non costa nulla.",
      de: "Sprechangst in einer Fremdsprache sinkt durch gestufte Konfrontation, nicht durch Willenskraft: steige eine Leiter mit vier Sprossen hinauf, vom lauten Lesen bis zu kurzen Gesprächen mit Menschen, bereite Einstiegssätze für die ersten fünf Sekunden vor und erlaube dir die Pause. Ein KI-Partner ist die ideale mittlere Sprosse, weil Fehler nichts kosten.",
      ja: "外国語を話す不安は、意志の力ではなく段階的な慣れで下がります。音読から人との短いやりとりまで4段の階段を上り、最初の5秒のための切り出し文を用意し、そして「間」を持つ権利を自分に与えます。AI との会話は、間違いの代償がない中間の段として最適です。",
      zh: "说外语的紧张靠循序渐进的暴露来降低，而不是靠意志力：爬四级阶梯，从大声朗读到与真人简短交谈；为最初的五秒准备开场句；并允许自己停顿。AI 伙伴是理想的中段阶梯，因为说错没有任何代价。",
      ko: "외국어 말하기 불안은 의지력이 아니라 단계적 노출로 낮아집니다. 낭독부터 사람과의 짧은 대화까지 네 단계 사다리를 오르고, 처음 5초를 위한 시작 문장을 준비하며, 멈출 권리를 스스로에게 허락하세요. AI 파트너는 실수에 비용이 없어 중간 단계로 가장 적합합니다.",
      ar: "ينخفض قلق التحدث بلغة أخرى بالتعرض المتدرّج لا بقوة الإرادة: اصعد سلّمًا من أربع درجات من القراءة بصوت عالٍ إلى محادثات قصيرة مع الناس، وجهّز جمل بداية لأول خمس ثوان، وامنح نفسك حق التوقف. شريك الذكاء الاصطناعي هو الدرجة الوسطى المثالية لأن الخطأ فيها بلا ثمن.",
    },
    takeaways: {
      es: [
        "Exposición graduada: cada peldaño un poco más incómodo que el anterior.",
        "Prepara frases de arranque; el bloqueo vive en los primeros cinco segundos.",
        "La meta semanal es hablar más veces, no hablar perfecto.",
      ],
      en: [
        "Graduated exposure: each rung a little more uncomfortable than the last.",
        "Prepare opening lines; the freeze lives in the first five seconds.",
        "The weekly goal is more speaking attempts, not perfect speaking.",
      ],
      pt: [
        "Exposição graduada: cada degrau um pouco mais desconfortável que o anterior.",
        "Prepare frases de arranque; o travamento mora nos primeiros cinco segundos.",
        "A meta semanal é falar mais vezes, não falar perfeito.",
      ],
      fr: [
        "Exposition graduée : chaque barreau un peu plus inconfortable que le précédent.",
        "Préparez vos phrases d’ouverture ; le blocage vit dans les cinq premières secondes.",
        "L’objectif hebdomadaire est de parler plus souvent, pas de parler parfaitement.",
      ],
      it: [
        "Esposizione graduale: ogni gradino un po’ più scomodo del precedente.",
        "Prepara le frasi di apertura; il blocco vive nei primi cinque secondi.",
        "L’obiettivo settimanale è parlare più volte, non parlare perfetto.",
      ],
      de: [
        "Gestufte Konfrontation: jede Sprosse ein wenig unangenehmer als die vorige.",
        "Bereite Einstiegssätze vor; das Einfrieren wohnt in den ersten fünf Sekunden.",
        "Das Wochenziel sind mehr Sprechversuche, nicht perfektes Sprechen.",
      ],
      ja: [
        "段階的な慣れ：各段は前より少しだけ居心地が悪い。",
        "切り出し文を用意する。固まるのは最初の5秒。",
        "週の目標は完璧な発話ではなく、発話の回数。",
      ],
      zh: [
        "循序渐进：每一级都比上一级稍微不舒服一点。",
        "准备开场句；卡壳住在最初的五秒里。",
        "每周的目标是多开口几次，不是开口完美。",
      ],
      ko: [
        "단계적 노출: 각 단계는 이전보다 조금 더 불편합니다.",
        "시작 문장을 준비하세요. 얼어붙는 건 처음 5초입니다.",
        "주간 목표는 완벽한 말이 아니라 더 많은 발화 시도입니다.",
      ],
      ar: [
        "تعرض متدرّج: كل درجة أكثر إزعاجًا قليلًا من سابقتها.",
        "جهّز جمل البداية؛ التجمّد يسكن أول خمس ثوان.",
        "الهدف الأسبوعي مزيد من محاولات الكلام، لا كلام مثالي.",
      ],
    },
  },
];

topics.push(...expansionTopics2026_10);
expansionTopics2026_10.forEach(enrichTopicMetadata);
const cefrTopic = topics.find((topic) => topic.slug === 'cefr-conversation-practice');
if (cefrTopic) {
  const levelNameSentence = 'Covers Intro - CEFR A0, Basic - CEFR A1/A2, Intermediate - CEFR B1/B2, and Advanced - CEFR C1/C2.';
  cefrTopic.description = Object.fromEntries(Object.entries(cefrTopic.description || {}).map(([lang, text]) => [
    lang,
    lang === 'en' && !String(text || '').includes('Intro - CEFR A0') ? `${text} ${levelNameSentence}` : text,
  ]));
  cefrTopic.takeaways = Object.fromEntries(Object.entries(cefrTopic.takeaways || {}).map(([lang, items]) => [
    lang,
    (items || []).map(friendlyCefrGoal),
  ]));
}

const languageHubs = {
  es: {
    target: 'Español',
    nav: 'Guía de español',
    title: 'Tutor de IA gratis para practicar español',
    description: contractedDescription('/learn/es/'),
    headline: 'Practica español gratis con un tutor de IA',
    articleLinkHeadline: 'Practica español con un tutor IA gratis',
    lead: 'Hablar español exige producir frases útiles, escuchar distintos acentos y corregir errores en contexto. Practica por voz o texto situaciones de México, España y América Latina sin tarjeta.',
    examplesTitle: 'Escenas reales para practicar',
    examples: ['Pide direcciones en la Ciudad de México sin cambiar al inglés.', 'Cuenta qué hiciste el fin de semana usando pasado y conectores.', 'Practica una entrevista de trabajo con respuestas cortas y claras.'],
    obstaclesTitle: 'Obstáculos típicos de pronunciación',
    obstacles: ['La diferencia entre r suave y rr fuerte.', 'Acento tónico en palabras como público, publico y publicó.', 'Ser y estar cuando describes lugar, emoción y profesión.'],
    cefrTitle: 'Objetivos CEFR para español',
    goals: ['A0-A2: presentarte, pedir comida y hablar de rutina.', 'B1-B2: narrar experiencias, opinar y resolver viajes o trabajo.', 'C1-C2: debatir, matizar y sonar natural en conversaciones largas.'],
    coursePathTitle: 'Ruta estructurada de español desde CEFR A0 hasta C2',
    coursePath: 'Conecta práctica guiada, diálogos y objetivos desde Intro - CEFR A0 hasta Advanced - CEFR C1/C2. Las sesiones aparecen cuando la compilación habilita español para tu par de idiomas.',
    faq: [
      ['¿Puedo practicar español latino y de España?', 'Sí. Puedes orientar las escenas hacia México, España o conversación general y ajustar el tono durante la práctica.'],
      ['¿Sirve para principiantes?', 'Sí. Empieza en A0 con apoyo en tu idioma nativo y sube hacia más español cuando estés listo.'],
      ['¿Qué artículo debería leer primero?', 'Empieza con la guía de práctica oral gratis y después revisa pronunciación o niveles CEFR.'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  en: {
    target: 'English',
    nav: 'English guide',
    title: 'Free AI English Tutor: Speaking & Pronunciation',
    description: 'Learn basic English for free. Practice real conversations with an AI speaking partner, pronunciation feedback, travel, work, and CEFR goals. No card required.',
    headline: 'Practice English free with an AI speaking partner',
    articleLinkHeadline: 'Practice English speaking with a free AI tutor',
    lead: 'Turn English study into useful speaking: answer follow-up questions, retry corrected sentences, and rehearse work, travel, exam, and daily-life situations by voice or text.',
    examplesTitle: 'Real scenes to practice',
    examples: ['Prepare a short job interview answer with follow-up questions.', 'Explain a travel problem at an airport or hotel desk.', 'Practice small talk about your weekend without memorized scripts.'],
    obstaclesTitle: 'Common pronunciation obstacles',
    obstacles: ['Th sounds in words like think, this, and weather.', 'Word stress in record, present, and comfortable.', 'Connected speech, contractions, and natural question rhythm.'],
    cefrTitle: 'CEFR goals for English',
    goals: ['A0-A2: introductions, simple needs, and daily routines.', 'B1-B2: opinions, work situations, travel problems, and exam speaking.', 'C1-C2: nuance, persuasion, presentations, and fast conversation.'],
    coursePathTitle: 'Structured English path from CEFR A0 through C2',
    coursePath: 'This hub connects guided practice, dialogues, and goals from Intro - CEFR A0 through Advanced - CEFR C1/C2. Structured sessions appear in the app only when the current build enables English for your language pair.',
    faq: [
      ['Can I practice English for work?', 'Yes. Start with business, interview, presentation, or customer conversation scenes.'],
      ['Can I type instead of speaking?', 'Yes. Voice unlocks pronunciation feedback, but text practice also works.'],
      ['What should I read first?', 'Start with the free speaking practice article, then the pronunciation and CEFR guides.'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  pt: {
    target: 'Português',
    nav: 'Guia de português',
    title: 'Aprender a falar português grátis com IA',
    description: 'Guia da HablaYa para praticar português online grátis com voz, texto, pronúncia, metas CEFR e situações reais.',
    headline: 'Pratique português com um tutor IA grátis',
    lead: 'Português fica mais fácil quando você fala em cenas reais: pedir comida, conversar no trabalho, viajar ou explicar sua rotina. HablaYa ajuda a praticar português do Brasil ou de Portugal sem cartão.',
    examplesTitle: 'Cenas reais para praticar',
    examples: ['Peça um café no Rio ou em Lisboa com naturalidade.', 'Explique seu trabalho usando presente, passado e futuro.', 'Pratique uma conversa de viagem com perguntas rápidas.'],
    obstaclesTitle: 'Obstáculos comuns de pronúncia',
    obstacles: ['Vogais abertas e fechadas em avô, avó, sede e café.', 'Sons nasais em pão, não e mãe.', 'Diferenças de ritmo entre português brasileiro e europeu.'],
    cefrTitle: 'Metas CEFR para português',
    goals: ['A0-A2: cumprimentos, pedidos simples e rotina.', 'B1-B2: narrar experiências, resolver viagem e sustentar opinião.', 'C1-C2: argumentar, adaptar registro e entender fala rápida.'],
    faq: [
      ['Posso escolher Brasil ou Portugal?', 'Sim. Você pode orientar a conversa para Brasil, Portugal ou português geral.'],
      ['Preciso saber gramática antes?', 'Não. Você pode começar com frases simples e receber correções durante a conversa.'],
      ['Qual guia ler primeiro?', 'Comece por prática oral online grátis e depois leia pronúncia com IA.'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  fr: {
    target: 'Français',
    nav: 'Guide français',
    title: 'Parler français avec une IA gratuite',
    description: contractedDescription('/learn/fr/'),
    headline: 'Parler français avec une IA gratuite',
    articleLinkHeadline: 'Pratiquez le français avec un tuteur IA gratuit',
    lead: 'Passez du vocabulaire reconnu aux phrases réellement prononcées. Travaillez la conversation, les liaisons et des scènes de voyage, de travail ou d’examen par voix ou texte.',
    examplesTitle: 'Scènes réelles à pratiquer',
    examples: ['Commander dans un café sans rester bloqué sur la première phrase.', 'Décrire votre journée en utilisant passé composé et imparfait.', 'Préparer une réponse orale pour un examen ou entretien.'],
    obstaclesTitle: 'Obstacles fréquents de prononciation',
    obstacles: ['Les voyelles nasales dans bon, vin et France.', 'La liaison naturelle entre les mots.', 'Le rythme de phrase et les consonnes finales souvent silencieuses.'],
    cefrTitle: 'Objectifs CEFR pour le français',
    goals: ['A0-A2: salutations, achats, directions et routine.', 'B1-B2: raconter, expliquer, défendre une opinion.', 'C1-C2: nuance, débat, humour et registre professionnel.'],
    faq: [
      ['Puis-je pratiquer le français oral ?', 'Oui. Vous pouvez parler ou écrire, puis recevoir des corrections utilisables.'],
      ['Est-ce utile pour DELF ou DALF ?', 'Oui. Choisissez un objectif examen et pratiquez des réponses orales structurées.'],
      ['Quel article lire ensuite ?', 'Lisez la pratique orale gratuite, puis le guide CEFR.'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  it: {
    target: 'Italiano',
    nav: 'Guida italiano',
    title: 'Imparare a parlare italiano gratis con IA',
    description: 'Guida HablaYa per praticare italiano online gratis con conversazione, pronuncia, obiettivi CEFR e situazioni reali.',
    headline: 'Pratica italiano con un tutor IA gratis',
    lead: 'Italiano migliora quando parli in contesti concreti: ordinare, viaggiare, presentarti, raccontare una giornata. HablaYa ti dà pratica vocale e testuale senza carta.',
    examplesTitle: 'Scene reali da praticare',
    examples: ['Ordina al bar e chiedi una variazione con cortesia.', 'Racconta un viaggio usando passato prossimo e imperfetto.', 'Parla di cucina, lavoro o famiglia con domande di follow-up.'],
    obstaclesTitle: 'Ostacoli tipici di pronuncia',
    obstacles: ['Doppie consonanti in pala e palla.', 'Suoni gli, gn e sc in parole comuni.', 'Intonazione naturale nelle domande e nelle frasi lunghe.'],
    cefrTitle: 'Obiettivi CEFR per italiano',
    goals: ['A0-A2: presentazioni, cibo, direzioni e routine.', 'B1-B2: raccontare, spiegare e gestire viaggi o lavoro.', 'C1-C2: argomentare, sfumare e usare espressioni idiomatiche.'],
    faq: [
      ['Posso praticare conversazioni quotidiane?', 'Sì. Parti da scene brevi e aumenta la complessità quando ti senti pronto.'],
      ['Serve per pronuncia italiana?', 'Sì. Usa la voce per ripetere parole difficili e ricevere feedback.'],
      ['Quale guida leggere?', 'Inizia da pratica online gratis e poi pronuncia con IA.'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  de: {
    target: 'Deutsch',
    nav: 'Deutsch-Guide',
    title: 'Kostenloser KI-Sprachtutor für Deutsch',
    description: contractedDescription('/learn/de/'),
    headline: 'Deutsch sprechen mit einem kostenlosen KI-Sprachtutor',
    articleLinkHeadline: 'Übe Deutsch mit einem kostenlosen KI-Tutor',
    lead: 'Nutze Satzstruktur nicht nur auf Papier: Sprich über Alltag, Arbeit, Reisen und Prüfungen, erhalte Korrekturen im Kontext und wiederhole bessere Antworten per Stimme oder Text.',
    examplesTitle: 'Echte Situationen zum Üben',
    examples: ['Bestelle im Café und frage höflich nach einer Änderung.', 'Erkläre deinen Beruf mit klaren Nebensätzen.', 'Übe einen Termin, eine Reisefrage oder ein kurzes Interview.'],
    obstaclesTitle: 'Typische Aussprache-Hürden',
    obstacles: ['Umlaute in schön, müde und wählen.', 'ch-Laute in ich und Bach.', 'Wortstellung mit weil, dass und wenn.'],
    cefrTitle: 'CEFR-Ziele für Deutsch',
    goals: ['A0-A2: Vorstellung, Einkaufen, Wege und Routine.', 'B1-B2: Erfahrungen, Arbeit, Reisen und Meinungen.', 'C1-C2: Präzision, Diskussion, Präsentation und Register.'],
    faq: [
      ['Kann ich Deutsch für den Beruf üben?', 'Ja. Wähle Arbeit, Interview oder Präsentation als Szene.'],
      ['Hilft es bei Grammatik?', 'Ja. Korrekturen erscheinen im Kontext deiner eigenen Sätze.'],
      ['Was zuerst lesen?', 'Beginne mit Online-Sprechpraxis und dann CEFR-Konversation.'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  ja: {
    target: '日本語',
    nav: '日本語ガイド',
    title: 'AIで無料の日本語会話練習',
    description: 'HablaYaで日本語を無料で練習するためのガイド。会話、発音、CEFR目標、旅行や仕事の実用場面を扱います。',
    headline: '無料AIチューターで日本語を話す練習',
    lead: '日本語は文字だけでなく、場面ごとの言い方、丁寧さ、聞き取りのリズムが大切です。HablaYaでは旅行、仕事、日常会話を音声またはテキストで練習できます。',
    examplesTitle: '練習できる実用場面',
    examples: ['駅で道を聞き、乗り換えを確認する。', 'レストランで注文し、好みを伝える。', '自己紹介や週末の予定を自然に話す。'],
    obstaclesTitle: 'よくある発音と表現の課題',
    obstacles: ['ら行、長音、促音の聞き分け。', 'です・ます形とカジュアル表現の使い分け。', '助詞は、が、を、にを会話で選ぶこと。'],
    cefrTitle: '日本語のCEFR目標',
    goals: ['A0-A2: あいさつ、注文、道案内、簡単な予定。', 'B1-B2: 経験、意見、旅行や仕事の説明。', 'C1-C2: 丁寧な議論、自然な言い換え、長い会話。'],
    faq: [
      ['初心者でも使えますか？', 'はい。短い文から始めて、必要なら母語で説明を受けられます。'],
      ['音声練習はできますか？', 'はい。声に出して練習し、発音の弱点を確認できます。'],
      ['次に読む記事は？', 'まず無料オンライン会話練習、次に発音フィードバックの記事がおすすめです。'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  zh: {
    target: '中文',
    nav: '中文指南',
    title: '用 AI 免费练习中文口语',
    description: 'HablaYa 中文口语练习指南：免费在线对话、发音反馈、CEFR 目标和真实生活场景。',
    headline: '用免费的 AI 导师练习中文',
    lead: '中文口语需要大量真实输出：点餐、旅行、工作、日常聊天和声调练习。HablaYa 可以在浏览器中用语音或文字帮助你开始练习。',
    examplesTitle: '可以练习的真实场景',
    examples: ['在餐厅点菜，并说明口味偏好。', '介绍你的工作、城市和周末计划。', '练习旅行问路、打车和酒店入住。'],
    obstaclesTitle: '常见发音难点',
    obstacles: ['四个声调和轻声的区别。', 'zh, ch, sh 与 z, c, s 的对比。', '量词、语序和把字句在口语中的使用。'],
    cefrTitle: '中文 CEFR 练习目标',
    goals: ['A0-A2: 问候、数字、点餐、简单日常。', 'B1-B2: 描述经历、表达观点、解决旅行问题。', 'C1-C2: 讨论复杂话题、调整语气、长时间对话。'],
    faq: [
      ['可以练习普通话吗？', '可以。页面和场景以普通话为主，也可以要求更多旅行或商务场景。'],
      ['声调反馈重要吗？', '重要。声调会改变意思，建议用语音反复练习。'],
      ['先读哪篇文章？', '先读免费口语练习，再读 AI 发音反馈。'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  ko: {
    target: '한국어',
    nav: '한국어 가이드',
    title: '무료 AI 한국어 회화·말하기 연습',
    description: '무료 AI 한국어 회화 연습 가이드입니다. 실제 대화, 발음 피드백, 여행과 직장 상황, CEFR 목표를 음성이나 텍스트로 연습하세요.',
    headline: '무료 AI 말하기 파트너와 한국어를 연습하세요',
    articleLinkHeadline: '무료 AI 튜터로 한국어 말하기 연습',
    lead: '문법 암기에서 실제 발화로 넘어가세요. 주문, 자기소개, 여행, 직장 대화를 연습하고 어려운 발음과 더 자연스러운 다음 문장을 바로 반복할 수 있습니다.',
    examplesTitle: '연습할 수 있는 실제 장면',
    examples: ['식당에서 주문하고 맵기 정도를 설명하기.', '주말 계획과 취미를 자연스럽게 말하기.', '여행 중 길 묻기와 지하철 이용하기.'],
    obstaclesTitle: '자주 어려운 발음과 표현',
    obstacles: ['받침 소리와 연음 현상.', 'ㄱ, ㄲ, ㅋ 같은 평음, 경음, 격음 차이.', '존댓말과 반말을 상황에 맞게 고르기.'],
    cefrTitle: '한국어 CEFR 목표',
    goals: ['A0-A2: 인사, 주문, 숫자, 간단한 일상.', 'B1-B2: 경험 설명, 의견 말하기, 여행과 업무 상황.', 'C1-C2: 토론, 뉘앙스, 긴 대화와 발표.'],
    faq: [
      ['초보자도 한국어를 연습할 수 있나요?', '네. 쉬운 문장부터 시작하고 필요하면 설명을 받을 수 있습니다.'],
      ['발음 연습도 가능한가요?', '네. 음성으로 말하고 어려운 소리를 반복할 수 있습니다.'],
      ['어떤 글을 먼저 읽어야 하나요?', '무료 말하기 연습 글과 발음 피드백 글부터 추천합니다.'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
  ar: {
    target: 'العربية',
    nav: 'دليل العربية',
    title: 'تعلّم التحدث بالعربية مجاناً مع الذكاء الاصطناعي',
    description: 'دليل HablaYa للتدرب على العربية مجاناً عبر الإنترنت مع المحادثة والنطق وأهداف CEFR ومواقف حقيقية.',
    headline: 'تدرّب على العربية مع مدرس ذكاء اصطناعي مجاني',
    lead: 'تعلم العربية يحتاج إلى ممارسة صوتية ومواقف واضحة: التحية، السفر، القهوة، العمل، والأسئلة اليومية. يساعدك HablaYa على التحدث أو الكتابة بدون بطاقة ائتمان.',
    examplesTitle: 'مواقف حقيقية للتدريب',
    examples: ['اطلب قهوة واسأل عن السعر بطريقة مهذبة.', 'عرّف بنفسك وتحدث عن بلدك وعملك.', 'تدرّب على سؤال الطريق أو محادثة في الفندق.'],
    obstaclesTitle: 'صعوبات نطق شائعة',
    obstacles: ['أصوات ع، ح، خ، ق التي لا توجد في لغات كثيرة.', 'التمييز بين الحركات القصيرة والطويلة.', 'اختيار الفصحى أو لهجة بسيطة حسب الهدف.'],
    cefrTitle: 'أهداف CEFR للعربية',
    goals: ['A0-A2: التحية، الأرقام، الطلبات، والروتين.', 'B1-B2: وصف التجارب والسفر والعمل وإبداء الرأي.', 'C1-C2: النقاش، الدقة، والنبرة المناسبة في حديث طويل.'],
    faq: [
      ['هل أستطيع ممارسة العربية الفصحى؟', 'نعم. يمكنك البدء بالفصحى الحديثة وطلب مواقف سفر أو عمل أو محادثة يومية.'],
      ['هل الصوت مهم؟', 'نعم. بعض الأصوات تحتاج تكراراً مسموعاً، لذلك يفيد التدريب الصوتي كثيراً.'],
      ['أي مقال أقرأ أولاً؟', 'ابدأ بدليل التدريب على المحادثة مجاناً ثم دليل النطق بالذكاء الاصطناعي.'],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  },
};

const LEARN_TREATMENT_LOCALES = new Set(['en', 'es', 'fr', 'de', 'ko']);
const learnTreatmentCopy = {
  en: {
    answerLabel: 'Direct answer',
    directAnswer: 'HablaYa lets you practice English speaking and pronunciation for free by voice or text, with level-matched corrections and no credit card.',
    testTitle: 'Try this 3-minute English practice test',
    testIntro: 'Use one short response to check whether the tutor gives a useful correction you can immediately retry.',
    testSteps: [
      'Sample prompt: Say or type, “Tell me about your weekend in three sentences.”',
      'Expected correction: Check that the tutor explains one specific grammar or pronunciation issue without replacing your meaning.',
      'Retry flow: Repeat the improved sentence, then ask for one harder follow-up at your CEFR level.',
    ],
    accessLabel: 'Free-access limit:',
    accessLimit: 'Voice, text, pronunciation, vocabulary, games, and progress practice are free in one selected target language. Switching those tools among all 16 languages requires the optional one-time supporter unlock of US$1 or more.',
    proofLabel: 'See the reproducible product-testing method and its limitations.',
    midTitle: 'Run the test now',
    midText: 'Open a free English practice, use the sample prompt, review one correction, and retry it before continuing.',
    midLabel: 'Start the 3-minute test',
  },
  es: {
    answerLabel: 'Respuesta directa',
    directAnswer: 'HablaYa es un tutor de IA para practicar español gratis por voz o texto. Ajusta conversaciones al nivel elegido, señala correcciones claras y guarda el progreso. Empieza sin tarjeta; la IA ayuda a practicar con frecuencia, pero no sustituye a un profesor ni garantiza fluidez.',
    testTitle: 'Prueba esta rutina de español de 10 minutos',
    testIntro: 'Prepara una respuesta dos minutos, conversa cinco y usa tres para corregir y repetir una frase.',
    testSteps: [
      'Minutos 0–2: Elige una escena y prepara tres frases que realmente usarías.',
      'Minutos 2–7: Conversa por voz o texto y responde a las preguntas sin leer un guion completo.',
      'Minutos 7–10: Elige una corrección, repite la frase mejorada y úsala en una situación distinta.',
    ],
    accessLabel: 'Límite del acceso gratis:',
    accessLimit: 'Voz, texto, pronunciación y progreso: gratis en un idioma. Cambiar entre 16 idiomas requiere un pago de apoyo opcional.',
    proofLabel: 'Consulta el método reproducible de pruebas del producto y sus limitaciones.',
    midTitle: 'Haz la prueba ahora',
    midText: 'Abre una práctica gratis, revisa una corrección y repítela antes de continuar.',
    midLabel: 'Empezar la práctica de 10 minutos',
    guideSections: [
      ['Qué feedback ofrece HablaYa y cuáles son sus límites', 'El tutor señala gramática, vocabulario, claridad y pronunciación por voz. El micrófono, el ruido y el contexto influyen. Úsalo para volver a intentarlo, no como certificación CEFR, diagnóstico ni promesa de resultados.'],
      ['Acceso gratis y privacidad', 'La práctica principal es gratis en un idioma y no pide tarjeta; pueden aplicarse límites contra abuso. Usa datos ficticios, activa el micrófono solo al iniciar voz y gestiona el progreso desde tu cuenta.'],
    ],
  },
  fr: {
    answerLabel: 'Réponse directe',
    directAnswer: 'HablaYa permet de parler français gratuitement avec une IA, par voix ou par texte. La conversation suit le niveau choisi, propose des corrections réutilisables et enregistre la progression dans votre compte. Aucune carte bancaire n’est demandée ; cet entraînement complète un professeur et des échanges humains, sans garantir la fluidité.',
    testTitle: 'Essayez cette routine de français en 10 minutes',
    testIntro: 'Préparez une réponse pendant deux minutes, conversez pendant cinq minutes, puis corrigez et réutilisez une phrase pendant trois minutes.',
    testSteps: [
      'Minutes 0–2 : choisissez une situation et préparez trois phrases que vous diriez vraiment.',
      'Minutes 2–7 : répondez par voix ou texte sans lire un dialogue entièrement écrit.',
      'Minutes 7–10 : sélectionnez une correction, répétez la phrase améliorée et adaptez-la à une autre situation.',
    ],
    accessLabel: 'Limite de l’accès gratuit :',
    accessLimit: 'La voix, le texte, la prononciation, le vocabulaire, les jeux et le suivi sont gratuits dans une langue cible sélectionnée. Passer librement entre les 16 langues demande le déblocage facultatif de soutien, avec un paiement unique d’au moins 1 $ US.',
    proofLabel: 'Consultez la méthode reproductible de test du produit et ses limites.',
    midTitle: 'Commencez la routine maintenant',
    midText: 'Ouvrez une pratique gratuite en français, terminez une courte conversation, puis réutilisez une correction avant de continuer.',
    midLabel: 'Commencer les 10 minutes',
    guideSections: [
      ['Quel feedback HablaYa fournit-il, et avec quelles limites ?', 'Le tuteur peut signaler la grammaire, le vocabulaire, la clarté et certains éléments de prononciation détectés par la reconnaissance vocale. Le résultat varie selon le micro, le bruit, l’accent et le contexte. Utilisez-le pour refaire une tentative, pas comme certification CECR, diagnostic clinique ou promesse de résultat.'],
      ['Comment fonctionnent l’accès gratuit et la confidentialité ?', 'La pratique principale est gratuite dans une langue cible sélectionnée, sans carte bancaire. Des limites anti-abus peuvent s’appliquer : le service ne promet pas un usage illimité. Pour les jeux de rôle sensibles, utilisez des détails fictifs, activez le micro seulement quand vous le décidez et gérez la progression dans votre compte authentifié.'],
    ],
  },
  de: {
    answerLabel: 'Direkte Antwort',
    directAnswer: 'Mit HablaYa kannst du kostenlos per Sprache oder Text Deutsch üben. Das Gespräch orientiert sich am gewählten Niveau, gibt wiederverwendbare Korrekturen und speichert den Fortschritt im Konto. Du brauchst keine Kreditkarte; die KI ergänzt Unterricht und Gespräche mit Menschen, ersetzt sie aber nicht und garantiert keine flüssige Sprache.',
    testTitle: 'Probiere diese 10-Minuten-Routine für Deutsch',
    testIntro: 'Bereite zwei Minuten lang eine Antwort vor, sprich fünf Minuten und nutze drei Minuten zum Korrigieren und Wiederholen.',
    testSteps: [
      'Minute 0–2: Wähle eine Situation und bereite drei Sätze vor, die du wirklich verwenden würdest.',
      'Minute 2–7: Antworte per Sprache oder Text, ohne einen vollständigen Dialog abzulesen.',
      'Minute 7–10: Wähle eine Korrektur, wiederhole den besseren Satz und nutze ihn in einer neuen Situation.',
    ],
    accessLabel: 'Grenze des kostenlosen Zugangs:',
    accessLimit: 'Sprach-, Text-, Aussprache-, Vokabel-, Spiele- und Fortschrittsübungen sind in einer ausgewählten Zielsprache kostenlos. Der Wechsel dieser Werkzeuge zwischen allen 16 Sprachen erfordert die optionale einmalige Unterstützer-Freischaltung ab 1 US-Dollar.',
    proofLabel: 'Lies die reproduzierbare Produkttest-Methode und ihre Grenzen.',
    midTitle: 'Starte den Test jetzt',
    midText: 'Öffne jetzt eine kostenlose Deutschübung, nutze den Beispiel-Prompt, prüfe eine Korrektur und wiederhole sie bewusst.',
    midLabel: '10-Minuten-Praxis starten',
    guideSections: [
      ['Welches Feedback gibt HablaYa – und wo liegen die Grenzen?', 'Der Tutor kann Grammatik, Wortschatz, Verständlichkeit und Aussprachemerkmale markieren, die die Spracherkennung erfasst. Mikrofon, Lärm, Akzent und Kontext beeinflussen das Ergebnis. Nutze das Feedback für einen neuen Versuch, nicht als GER-Zertifikat, klinische Diagnose oder Zusage eines Lernerfolgs.'],
      ['Wie funktionieren kostenloser Zugang und Datenschutz?', 'Die Kernpraxis ist in einer ausgewählten Zielsprache kostenlos und verlangt keine Kreditkarte. Schutzgrenzen gegen Missbrauch können gelten; unbegrenzte Nutzung wird nicht versprochen. Verwende bei sensiblen Rollenspielen erfundene Details, erlaube das Mikrofon nur beim Start einer Sprachübung und verwalte deinen Fortschritt im angemeldeten Konto.'],
    ],
  },
  ko: {
    answerLabel: '바로 답하기',
    directAnswer: 'HablaYa에서는 신용카드 없이 음성이나 텍스트로 한국어 회화와 발음을 무료로 연습하고, 현재 수준에 맞는 교정을 받을 수 있습니다.',
    testTitle: '3분 한국어 연습 테스트',
    testIntro: '짧게 한 번 답한 뒤, 바로 다시 말해 볼 수 있는 구체적인 교정이 제공되는지 확인하세요.',
    testSteps: [
      '예시 프롬프트: “주말에 무엇을 했는지 세 문장으로 말해 주세요”라고 말하거나 입력하세요.',
      '예상 교정: 원래 뜻을 바꾸지 않으면서 문법이나 발음 문제 한 가지를 구체적으로 설명하는지 확인하세요.',
      '재시도 흐름: 교정된 문장을 다시 말한 뒤, 현재 CEFR 수준보다 조금 더 어려운 후속 질문을 요청하세요.',
    ],
    accessLabel: '무료 이용 범위:',
    accessLimit: '선택한 목표 언어 한 개에서는 음성, 텍스트, 발음, 어휘, 게임, 진도 연습을 무료로 이용할 수 있습니다. 16개 언어 사이에서 이 도구들을 전환하려면 미화 1달러 이상의 선택적 일회성 후원자 잠금 해제가 필요합니다.',
    proofLabel: '재현 가능한 제품 테스트 방법과 한계를 확인하세요.',
    midTitle: '지금 테스트해 보세요',
    midText: '무료 한국어 연습을 열고 예시 프롬프트로 답한 뒤, 교정 한 가지를 확인하고 다시 말해 보세요.',
    midLabel: '3분 테스트 시작',
  },
};

const seoExpansionCopy = {
  hi: {
    "home": "घर",
    "blog": "ब्लॉग",
    "askAi": "AI से पूछें",
    "start": "निःशुल्क प्रारंभ करें",
    "read": "आलेख पढ़ें",
    "updated": "अद्यतन",
    "minutes": "मिनट पढ़ा",
    "allArticles": "सभी चीज़ें",
    "languages": "किसी अन्य भाषा में पढ़ें",
    "heroEyebrow": "HablaYa ब्लॉग",
    "heroTitle": "AI के साथ अन्य भाषाएँ बोलने के लिए निःशुल्क मार्गदर्शिकाएँ",
    "heroLead": "वास्तविक बातचीत, उच्चारण और उपयोगी शब्दावली का अभ्यास करने के लिए मुफ्त वेबसाइटों और ऐप्स की तलाश कर रहे लोगों के लिए स्पष्ट, तुलनीय लेख।",
    "featured": "मुख्य मार्गदर्शक",
    "indexDescription": "बहुभाषी HablaYa वार्तालाप अभ्यास, AI उच्चारण प्रतिक्रिया, CEFR स्तर और मुफ्त ऑनलाइन भाषा सीखने के बारे में मार्गदर्शन करता है।",
    "facts": ["16 भाषाएँ", "आवाज + पाठ", "A0-C2", "मुक्त"],
    "toc": "इस गाइड में",
    "quick": "संक्षिप्त उत्तर",
    "why": "यह क्यों मायने रखती है",
    "how": "HablaYa का उपयोग कैसे करें",
    "compare": "ईमानदारी से क्या तुलना करें",
    "faqTitle": "अक्सर पूछे जाने वाले प्रश्न",
    "ctaTitle": "अभी अभ्यास करें",
    "ctaText": "HablaYa खोलें और वास्तविक आवाज या टेक्स्ट वार्तालाप शुरू करें। किसी क्रेडिट कार्ड की आवश्यकता नहीं.",
    "cta": "निःशुल्क अभ्यास शुरू करें",
    "quickBody": "{angle} HablaYa ब्राउज़र में चलता है, PWA के रूप में इंस्टॉल होता है, और कार्ड मांगे बिना ध्वनि वार्तालाप, चैट, सुधार, सहेजी गई शब्दावली और प्रगति ट्रैकिंग को जोड़ता है।",
    "whyBody": "\"{query}\" खोज आम तौर पर एक साधारण आवश्यकता को छुपाती है: अक्सर बोलें, बिना शर्म के गलतियाँ करें, और प्रतिक्रिया प्राप्त करें जिसका उपयोग आप अगले वाक्य में कर सकते हैं।",
    "howBullets": ["वह भाषा चुनें जिसका आप अभ्यास करना चाहते हैं और अपना अनुमानित स्तर चुनें।", "वास्तविक स्थिति से शुरुआत करें: यात्रा, काम, साक्षात्कार, कैफे, परीक्षा, या दैनिक बातचीत।", "वह शब्दावली सहेजें जो वास्तव में आपकी बातचीत में दिखाई देती है।", "ज़ोर से दोहराएं और जब कोई शब्द अटक जाए तो उच्चारण की समीक्षा करें।"],
    "compareBullets": ["तुलना करें कि क्या टूल आपको मुफ़्त में बात करने देता है या भुगतान के पीछे वास्तविक बातचीत रखता है।", "उच्चारण प्रतिक्रिया और प्रासंगिक सुधार की जाँच करें, न कि केवल बिंदुओं या रेखाओं की।", "ठोस मोबाइल, टैबलेट और लैपटॉप व्यवहार की तलाश करें।", "ईमानदार रहें: कोई भी ऐप दैनिक अभ्यास की जगह नहीं लेता है, लेकिन एक अच्छा ऐप अभ्यास करने में आने वाली परेशानी को कम करता है।"],
    "faqQ1": "क्या HablaYa \"{query}\" में मदद करता है?",
    "faqA1": "हाँ। {angle} यह दैनिक बातचीत और उच्चारण अभ्यास के रूप में सबसे मजबूत है।",
    "faqQ2": "क्या HablaYa मुफ़्त है?",
    "faqA2": "हाँ। HablaYa बिना किसी क्रेडिट कार्ड की आवश्यकता के मुफ्त आवाज और पाठ अभ्यास प्रदान करता है। मौन-दुरुपयोग-विरोधी सीमाएँ मौजूद हो सकती हैं, लेकिन मूल अभ्यास के लिए कोई भुगतान योजना गेट नहीं है।",
    "faqQ3": "क्या मुझे केवल HablaYa का उपयोग करना चाहिए?",
    "faqA3": "आवश्यक रूप से नहीं। यह कक्षाओं, वीडियो, पॉडकास्ट या व्याकरण अध्ययन के साथ अच्छी तरह से जुड़ जाता है। इसकी सबसे मजबूत भूमिका बार-बार बातचीत का अभ्यास करना है।"
  },
  nl: {
    "home": "Thuis",
    "blog": "Bloggen",
    "askAi": "Vraag het aan AI",
    "start": "Begin gratis",
    "read": "Lees artikel",
    "updated": "Bijgewerkt",
    "minutes": "min gelezen",
    "allArticles": "Alle artikelen",
    "languages": "Lees in een andere taal",
    "heroEyebrow": "HablaYa-blog",
    "heroTitle": "Gratis handleidingen voor het spreken van andere talen met AI",
    "heroLead": "Duidelijke, vergelijkbare artikelen voor mensen die op zoek zijn naar gratis websites en apps om echte gesprekken, uitspraak en nuttige woordenschat te oefenen.",
    "featured": "Kerngidsen",
    "indexDescription": "Meertalige HablaYa-gidsen over gespreksoefeningen, AI-uitspraakfeedback, CEFR-niveaus en gratis online talen leren.",
    "facts": ["16 talen", "Spraak + tekst", "A0-C2", "Vrij"],
    "toc": "In deze gids",
    "quick": "Het korte antwoord",
    "why": "Waarom het ertoe doet",
    "how": "Hoe HablaYa te gebruiken",
    "compare": "Wat eerlijk te vergelijken",
    "faqTitle": "Veelgestelde vragen",
    "ctaTitle": "Oefen nu",
    "ctaText": "Open HablaYa en start een echt stem- of tekstgesprek. Geen creditcard vereist.",
    "cta": "Begin gratis met oefenen",
    "quickBody": "{angle} HablaYa draait in de browser, wordt geïnstalleerd als een PWA en combineert spraakgesprekken, chat, correcties, opgeslagen woordenschat en voortgangsregistratie zonder dat u om een ​​kaart hoeft te vragen.",
    "whyBody": "De zoekopdracht \"{query}\" verbergt meestal een simpele behoefte: spreek vaak, maak fouten zonder schaamte en krijg feedback die je in de volgende zin kunt gebruiken.",
    "howBullets": ["Kies de taal die u wilt oefenen en uw geschatte niveau.", "Begin met een echte situatie: reizen, werk, sollicitatiegesprek, café, examen of dagelijks gesprek.", "Bewaar de woordenschat die daadwerkelijk in uw gesprek is verschenen.", "Herhaal dit hardop en controleer de uitspraak als een woord vastloopt."],
    "compareBullets": ["Vergelijk of u met de tool gratis kunt spreken of een echt gesprek achter de betaling plaatst.", "Controleer op uitspraakfeedback en contextuele correctie, niet alleen op punten of strepen.", "Let op solide mobiel-, tablet- en laptopgedrag.", "Wees eerlijk: geen enkele app vervangt de dagelijkse praktijk, maar een goede app verlaagt de drempel om te oefenen."],
    "faqQ1": "Helpt HablaYa met \"{query}\"?",
    "faqA1": "Ja. {angle} Het is het sterkst bij dagelijkse conversatie- en uitspraakoefeningen.",
    "faqQ2": "Is HablaYa gratis?",
    "faqA2": "Ja. HablaYa biedt gratis spraak- en tekstoefeningen zonder dat een creditcard vereist is. Er kunnen stille anti-misbruiklimieten bestaan, maar er is geen betaalde planpoort voor de kernpraktijk.",
    "faqQ3": "Moet ik alleen HablaYa gebruiken?",
    "faqA3": "Niet noodzakelijkerwijs. Het past goed bij lessen, video's, podcasts of grammaticastudie. De sterkste rol is het veelvuldig oefenen van gesprekken."
  },
  pl: {
    "home": "Dom",
    "blog": "Bloga",
    "askAi": "Zapytaj AI",
    "start": "Zacznij bezpłatnie",
    "read": "Przeczytaj artykuł",
    "updated": "Zaktualizowano",
    "minutes": "min. przeczytaj",
    "allArticles": "Wszystkie artykuły",
    "languages": "Przeczytaj w innym języku",
    "heroEyebrow": "Blog HablaYa",
    "heroTitle": "Bezpłatne przewodniki dotyczące mówienia w innych językach z AI",
    "heroLead": "Przejrzyste, porównywalne artykuły dla osób poszukujących bezpłatnych stron internetowych i aplikacji do ćwiczenia prawdziwej konwersacji, wymowy i przydatnego słownictwa.",
    "featured": "Podstawowe przewodniki",
    "indexDescription": "Wielojęzyczne przewodniki HablaYa dotyczące praktyki konwersacji, informacji zwrotnych na temat wymowy AI, poziomów CEFR i bezpłatnej nauki języków online.",
    "facts": ["16 języków", "Głos + tekst", "A0-C2", "Bezpłatny"],
    "toc": "W tym przewodniku",
    "quick": "Krótka odpowiedź",
    "why": "Dlaczego to ma znaczenie",
    "how": "Jak korzystać z HablaYa",
    "compare": "Co porównać szczerze",
    "faqTitle": "Często zadawane pytania",
    "ctaTitle": "Poćwicz teraz",
    "ctaText": "Otwórz HablaYa i rozpocznij prawdziwą rozmowę głosową lub tekstową. Nie jest wymagana karta kredytowa.",
    "cta": "Zacznij ćwiczyć za darmo",
    "quickBody": "{angle} HablaYa działa w przeglądarce, instaluje się jako PWA i łączy w sobie konwersację głosową, czat, poprawki, zapisane słownictwo i śledzenie postępów bez pytania o kartę.",
    "whyBody": "Wyszukiwanie „{query}” zwykle kryje w sobie prostą potrzebę: częste wypowiadanie się, popełnianie błędów bez wstydu i otrzymywanie informacji zwrotnej, którą możesz wykorzystać w następnym zdaniu.",
    "howBullets": ["Wybierz język, który chcesz ćwiczyć i przybliżony poziom.", "Zacznij od prawdziwej sytuacji: podróż, praca, rozmowa kwalifikacyjna, kawiarnia, egzamin lub codzienna rozmowa.", "Zapisz słownictwo, które faktycznie pojawiło się w Twojej rozmowie.", "Powtarzaj na głos i sprawdzaj wymowę, gdy słowo utknie."],
    "compareBullets": ["Porównaj, czy narzędzie pozwala Ci rozmawiać za darmo, czy też sprawia, że ​​prawdziwa rozmowa jest płatna.", "Sprawdź informacje o wymowie i korektę kontekstową, a nie tylko punkty i smugi.", "Zwróć uwagę na solidne zachowanie urządzeń mobilnych, tabletów i laptopów.", "Bądź szczery: żadna aplikacja nie zastąpi codziennej praktyki, ale dobra aplikacja zmniejsza trudności w praktyce."],
    "faqQ1": "Czy HablaYa pomaga w „{query}”?",
    "faqA1": "Tak. {angle} Jest najsilniejszy w codziennej praktyce konwersacji i wymowy.",
    "faqQ2": "Czy HablaYa jest darmowy?",
    "faqA2": "Tak. HablaYa oferuje bezpłatne ćwiczenia głosowe i tekstowe bez konieczności posiadania karty kredytowej. Mogą istnieć ciche limity przeciwdziałające nadużyciom, ale nie ma bramki płatnego planu dla podstawowej praktyki.",
    "faqQ3": "Czy powinienem używać tylko HablaYa?",
    "faqA3": "Nie koniecznie. Dobrze komponuje się z zajęciami, filmami, podcastami lub nauką gramatyki. Jego najsilniejszą rolą jest praktyka częstych rozmów."
  },
  tr: {
    "home": "Ev",
    "blog": "Blog",
    "askAi": "AI'e sorun",
    "start": "Ücretsiz başlayın",
    "read": "Makaleyi okuyun",
    "updated": "Güncellendi",
    "minutes": "dk okuma",
    "allArticles": "Tüm makaleler",
    "languages": "Başka dilde oku",
    "heroEyebrow": "HablaYa Blogu",
    "heroTitle": "AI ile diğer dilleri konuşmak için ücretsiz kılavuzlar",
    "heroLead": "Gerçek konuşma, telaffuz ve faydalı kelime dağarcığı pratiği yapmak için ücretsiz web siteleri ve uygulamalar arayan kişiler için anlaşılır, karşılaştırılabilir makaleler.",
    "featured": "Temel kılavuzlar",
    "indexDescription": "Konuşma pratiği, AI telaffuz geri bildirimi, CEFR seviyeleri ve ücretsiz çevrimiçi dil öğrenimi hakkında çok dilli HablaYa kılavuzları.",
    "facts": ["16 dil", "Ses + metin", "A0-C2", "Özgür"],
    "toc": "Bu kılavuzda",
    "quick": "Kısa cevap",
    "why": "Neden önemli?",
    "how": "HablaYa nasıl kullanılır?",
    "compare": "Dürüst olmak gerekirse ne karşılaştırılmalı",
    "faqTitle": "SSS",
    "ctaTitle": "Şimdi pratik yapın",
    "ctaText": "HablaYa'i açın ve gerçek bir sesli veya yazılı görüşme başlatın. Kredi kartı gerekmez.",
    "cta": "Ücretsiz pratik yapmaya başlayın",
    "quickBody": "{angle} HablaYa tarayıcıda çalışır, PWA olarak yüklenir ve kart istemeden sesli görüşme, sohbet, düzeltmeler, kayıtlı sözcükler ve ilerleme takibini birleştirir.",
    "whyBody": "\"{query}\" araması genellikle basit bir ihtiyacı gizler: sık sık konuşun, utanmadan hata yapın ve bir sonraki cümlede kullanabileceğiniz geri bildirim alın.",
    "howBullets": ["Pratik yapmak istediğiniz dili ve yaklaşık seviyenizi seçin.", "Gerçek bir durumla başlayın: seyahat, iş, röportaj, kafe, sınav veya günlük konuşma.", "Konuşmanızda gerçekten görünen kelimeleri kaydedin.", "Bir kelime takılıp kaldığında yüksek sesle tekrarlayın ve telaffuzunu gözden geçirin."],
    "compareBullets": ["Aracın ücretsiz konuşmanıza izin verip vermediğini veya ödemenin arkasında gerçek bir konuşma yapıp yapmadığını karşılaştırın.", "Yalnızca puanları veya çizgileri değil, telaffuz geribildirimini ve bağlamsal düzeltmeyi de kontrol edin.", "Sağlam mobil, tablet ve dizüstü bilgisayar davranışlarını arayın.", "Dürüst olun: Hiçbir uygulama günlük uygulamanın yerini alamaz, ancak iyi bir uygulama, pratik yaparken yaşanan zorlukları azaltır."],
    "faqQ1": "HablaYa \"{query}\" konusunda yardımcı oluyor mu?",
    "faqA1": "Evet. {angle} Günlük konuşma ve telaffuz pratiği olarak en güçlüsüdür.",
    "faqQ2": "HablaYa ücretsiz mi?",
    "faqA2": "Evet. HablaYa, kredi kartı gerektirmeden ücretsiz ses ve metin uygulaması sunar. Sessiz suiistimal önleme sınırları mevcut olabilir, ancak temel uygulama için ücretli bir plan kapısı yoktur.",
    "faqQ3": "Yalnızca HablaYa kullanmalı mıyım?",
    "faqA3": "Mutlaka değil. Derslerle, videolarla, podcast'lerle veya gramer çalışmalarıyla iyi bir şekilde eşleşir. En güçlü rolü sık konuşma pratiğidir."
  },
  id: {
    "home": "Rumah",
    "blog": "blog",
    "askAi": "Tanya AI",
    "start": "Mulai gratis",
    "read": "Baca artikel",
    "updated": "Diperbarui",
    "minutes": "min baca",
    "allArticles": "Semua artikel",
    "languages": "Baca dalam bahasa lain",
    "heroEyebrow": "Blog HablaYa",
    "heroTitle": "Panduan gratis untuk berbicara bahasa lain dengan AI",
    "heroLead": "Artikel yang jelas dan sebanding untuk orang yang mencari situs web dan aplikasi gratis untuk melatih percakapan nyata, pengucapan, dan kosakata yang berguna.",
    "featured": "Panduan inti",
    "indexDescription": "Panduan HablaYa multibahasa tentang latihan percakapan, umpan balik pengucapan AI, level CEFR, dan pembelajaran bahasa online gratis.",
    "facts": ["16 bahasa", "Suara + teks", "A0-C2", "Bebas"],
    "toc": "Dalam panduan ini",
    "quick": "Jawaban singkatnya",
    "why": "Mengapa itu penting",
    "how": "Cara menggunakan HablaYa",
    "compare": "Apa yang harus dibandingkan dengan jujur",
    "faqTitle": "Pertanyaan Umum",
    "ctaTitle": "Berlatihlah sekarang",
    "ctaText": "Buka HablaYa dan mulai percakapan suara atau teks nyata. Tidak diperlukan kartu kredit.",
    "cta": "Mulailah berlatih secara gratis",
    "quickBody": "{angle} HablaYa berjalan di browser, diinstal sebagai PWA, dan menggabungkan percakapan suara, obrolan, koreksi, kosakata tersimpan, dan pelacakan kemajuan tanpa meminta kartu.",
    "whyBody": "Pencarian \"{query}\" biasanya menyembunyikan kebutuhan sederhana: sering berbicara, membuat kesalahan tanpa rasa malu, dan mendapatkan umpan balik yang dapat Anda gunakan di kalimat berikutnya.",
    "howBullets": ["Pilih bahasa yang ingin Anda latih dan perkiraan level Anda.", "Mulailah dengan situasi nyata: perjalanan, pekerjaan, wawancara, kafe, ujian, atau percakapan sehari-hari.", "Simpan kosakata yang benar-benar muncul dalam percakapan Anda.", "Ulangi dengan lantang dan tinjau pengucapannya ketika ada kata yang tersangkut."],
    "compareBullets": ["Bandingkan apakah alat tersebut memungkinkan Anda berbicara secara gratis atau melakukan percakapan nyata tanpa pembayaran.", "Periksa umpan balik pengucapan dan koreksi kontekstual, bukan hanya titik atau coretan.", "Carilah perilaku seluler, tablet, dan laptop yang solid.", "Jujur saja: tidak ada aplikasi yang menggantikan latihan sehari-hari, tetapi aplikasi yang bagus akan mengurangi hambatan dalam berlatih."],
    "faqQ1": "Apakah HablaYa membantu dengan \"{query}\"?",
    "faqA1": "Ya. {angle} Ini paling kuat untuk percakapan sehari-hari dan latihan pengucapan.",
    "faqQ2": "Apakah HablaYa gratis?",
    "faqA2": "Ya. HablaYa menawarkan latihan suara dan teks gratis tanpa memerlukan kartu kredit. Batasan anti-penyalahgunaan yang senyap mungkin ada, namun tidak ada gerbang paket berbayar untuk praktik inti.",
    "faqQ3": "Haruskah saya menggunakan HablaYa saja?",
    "faqA3": "Belum tentu. Ini cocok dipadukan dengan kelas, video, podcast, atau studi tata bahasa. Peran terkuatnya adalah seringnya latihan percakapan."
  },
  ru: {
    "home": "Дом",
    "blog": "Блог",
    "askAi": "Спросите AI",
    "start": "Начни бесплатно",
    "read": "Читать статью",
    "updated": "Обновлено",
    "minutes": "минута чтения",
    "allArticles": "Все статьи",
    "languages": "Читать на другом языке",
    "heroEyebrow": "HablaYa Блог",
    "heroTitle": "Бесплатные руководства по разговору на других языках с помощью AI",
    "heroLead": "Понятные, сопоставимые статьи для людей, которые ищут бесплатные веб-сайты и приложения для практики реального разговора, произношения и полезного словарного запаса.",
    "featured": "Основные руководства",
    "indexDescription": "Многоязычные руководства HablaYa по разговорной практике, отзывы по произношению AI, уровни CEFR и бесплатное онлайн-обучение языку.",
    "facts": ["16 языков", "Голос + текст", "A0-C2", "Бесплатно"],
    "toc": "В этом руководстве",
    "quick": "Короткий ответ",
    "why": "Почему это важно",
    "how": "Как использовать HablaYa",
    "compare": "Что сравнить честно",
    "faqTitle": "Часто задаваемые вопросы",
    "ctaTitle": "Практикуйтесь сейчас",
    "ctaText": "Откройте HablaYa и начните настоящий голосовой или текстовый разговор. Кредитная карта не требуется.",
    "cta": "Начни тренироваться бесплатно",
    "quickBody": "{angle} HablaYa запускается в браузере, устанавливается как PWA и сочетает в себе голосовой разговор, чат, исправления, сохраненный словарный запас и отслеживание прогресса без запроса карты.",
    "whyBody": "За поиском «{query}» обычно скрывается простая потребность: говорить часто, делать ошибки без стыда и получать обратную связь, которую можно использовать в следующем предложении.",
    "howBullets": ["Выберите язык, который вы хотите практиковать, и свой приблизительный уровень.", "Начните с реальной ситуации: путешествия, работы, собеседования, кафе, экзамена или ежедневного разговора.", "Сохраните словарный запас, который действительно появился в вашем разговоре.", "Повторяйте вслух и проверяйте произношение, если слово застревает."],
    "compareBullets": ["Сравните, позволяет ли этот инструмент говорить бесплатно или обеспечивает реальный разговор за плату.", "Следите за обратной связью по произношению и контекстной коррекцией, а не только за точками или полосами.", "Обращайте внимание на стабильное поведение мобильных устройств, планшетов и ноутбуков.", "Будьте честны: ни одно приложение не заменит ежедневную практику, но хорошее приложение облегчает практику."],
    "faqQ1": "Помогает ли HablaYa с \"{query}\"?",
    "faqA1": "Да. {angle} Это самый сильный вариант ежедневного разговора и практики произношения.",
    "faqQ2": "HablaYa бесплатен?",
    "faqA2": "Да. HablaYa предлагает бесплатную голосовую и текстовую практику без необходимости использования кредитной карты. Могут существовать молчаливые ограничения по борьбе со злоупотреблениями, но для основной практики не существует платного плана.",
    "faqQ3": "Должен ли я использовать только HablaYa?",
    "faqA3": "Не обязательно. Он хорошо сочетается с уроками, видео, подкастами или изучением грамматики. Его самая сильная роль – это частая практика разговора."
  }
};

function fillSeoTemplate(template, vars) {
  return String(template || '').replace(/{(angle|query|phrase|target)}/g, (_, key) => vars[key] ?? '');
}

function buildSeoExpansionCopy(code, entry) {
  return {
    home: entry.home,
    blog: entry.blog,
    askAi: entry.askAi,
    start: entry.start,
    read: entry.read,
    updated: entry.updated,
    minutes: entry.minutes,
    allArticles: entry.allArticles,
    languages: entry.languages,
    heroEyebrow: entry.heroEyebrow,
    heroTitle: entry.heroTitle,
    heroLead: entry.heroLead,
    featured: entry.featured,
    indexDescription: entry.indexDescription,
    facts: entry.facts,
    toc: entry.toc,
    quick: entry.quick,
    why: entry.why,
    how: entry.how,
    compare: entry.compare,
    faqTitle: entry.faqTitle,
    ctaTitle: entry.ctaTitle,
    ctaText: entry.ctaText,
    cta: entry.cta,
    quickBody: (topic) => fillSeoTemplate(entry.quickBody, { angle: topic.angle[code] || topic.angle.en || '' }),
    whyBody: (topic) => fillSeoTemplate(entry.whyBody, { query: topic.query[code] || topic.query.en || '' }),
    howBullets: entry.howBullets,
    compareBullets: entry.compareBullets,
    faq: (topic) => [
      [fillSeoTemplate(entry.faqQ1, { query: topic.query[code] || topic.query.en || '' }), fillSeoTemplate(entry.faqA1, { angle: topic.angle[code] || topic.angle.en || '' })],
      [entry.faqQ2, entry.faqA2],
      [entry.faqQ3, entry.faqA3],
    ],
  };
}

const seoExpansionLanguageOverrides = {
  hi: {
    "target": "हिन्दी",
    "nav": "हिंदी गाइड",
    "title": "AI के साथ निःशुल्क हिंदी बोलना सीखें",
    "headline": "निःशुल्क AI ट्यूटर के साथ हिंदी बोलने का अभ्यास करें",
    "description": "आवाज, उच्चारण प्रतिक्रिया, CEFR लक्ष्यों और वास्तविक परिदृश्यों के साथ मुफ्त ऑनलाइन हिंदी बोलने के अभ्यास के लिए HablaYa गाइड।",
    "lead": "हिंदी सीखने वालों को देवनागरी आत्मविश्वास, प्राकृतिक दैनिक वाक्यांश और बोलने के भरपूर अभ्यास की आवश्यकता होती है। HablaYa आपको आवाज या पाठ द्वारा यात्रा, काम, भोजन, परिवार और रोजमर्रा की बातचीत का अभ्यास करने देता है।",
    "examples": ["विनम्र हिंदी का उपयोग करके दिल्ली में दिशा-निर्देश पूछें।", "चाय या स्ट्रीट फूड ऑर्डर करें और अपनी पसंद बताएं।", "अपना और अपने कार्य का परिचय सरल हिन्दी में दें।"],
    "obstacles": ["महाप्राण व्यंजन जैसे क/ख और प/फ।", "मूर्धन्य ध्वनियां जैसे ट, ड और ण।", "वास्तविक बातचीत के लिए देवनागरी को शीघ्रता से पढ़ना।"],
    "goals": ["A0-A2: अभिवादन, नंबर, भोजन और सरल यात्रा।", "B1-B2: दैनिक बातचीत, कार्य, योजनाएँ और राय।", "C1-C2: औपचारिक हिंदी, बारीकियां और लंबी चर्चा।"]
  },
  nl: {
    "target": "Nederlands",
    "nav": "Nederlandse gids",
    "title": "Leer gratis Nederlands spreken met AI",
    "headline": "Oefen het Nederlands met een gratis AI-docent",
    "description": "HablaYa-gids voor gratis online Nederlandstalige oefening met stem, uitspraakfeedback, CEFR-doelen en echte scenario's.",
    "lead": "Nederlands wordt gemakkelijker als je korte directe zinnen, het dagelijkse leven in de stad en de geluiden oefent die in eerste instantie moeilijk te horen zijn. HablaYa biedt u stem- of tekstoefeningen in de browser.",
    "examples": ["Vraag om hulp op een treinstation in Amsterdam.", "Stel jezelf voor op je werk met duidelijke Nederlandse zinnen.", "Oefen informele praatjes over het weer en de weekendplannen."],
    "obstacles": ["De g/ch-klank en de lengte van de Nederlandse klinker.", "Woordvolgorde in vragen en bijzinnen.", "Natuurlijk ritme in korte directe antwoorden."],
    "goals": ["A0-A2: groeten, winkelen, transport en routine.", "B1-B2: werk, huisvesting, afspraken en meningen.", "C1-C2: nuance, humor en professioneel register."]
  },
  pl: {
    "target": "Polski",
    "nav": "Polski przewodnik",
    "title": "Naucz się mówić po polsku za darmo z AI",
    "headline": "Ćwicz mówienie po polsku z bezpłatnym nauczycielem AI",
    "description": "Przewodnik HablaYa umożliwiający bezpłatną praktykę mówienia po polsku online z głosem, informacją zwrotną dotyczącą wymowy, celami CEFR i prawdziwymi scenariuszami.",
    "lead": "Polski potrzebuje powtarzalnych ćwiczeń z przypadkami, zbitkami spółgłosek i formami grzecznościowymi. HablaYa pomaga zamienić gramatykę w krótkie, prawdziwe rozmowy.",
    "examples": ["Zamów jedzenie i zadawaj dodatkowe pytania w języku polskim.", "Wyjaśnij problem z podróżą na stacji lub w hotelu.", "Przećwicz formalne wprowadzenie Pan/Pani do pracy."],
    "obstacles": ["Zbitki spółgłoskowe, takie jak szcz, trz i źdź.", "Zakończenia przypadków po popularnych czasownikach i przyimkach.", "Formalne i nieformalne wybory adresowe."],
    "goals": ["A0-A2: wprowadzenie, jedzenie, wskazówki i rutyna.", "B1-B2: podróże, praca, historie i opinie.", "C1-C2: formalna argumentacja, niuanse i szybka mowa."]
  },
  tr: {
    "target": "Türkçe",
    "nav": "Türkçe rehber",
    "title": "Yapay zekâyla ücretsiz Türkçe konuşma pratiği",
    "headline": "Ücretsiz bir yapay zekâ partneriyle Türkçe konuşun",
    "description": "Türkçeyi çevrim içi ve ücretsiz konuşun: gerçek diyaloglar, telaffuz, seyahat, iş ve CEFR hedefleri için yapay zekâ pratiği. Kart gerekmez.",
    "lead": "Ekleri ve ünlü uyumunu yalnızca okumak yerine gerçek cümlelerde kullanın. Günlük istekleri, seyahati ve iş konuşmalarını sesli ya da yazılı olarak tekrar edin.",
    "examples": ["Çay veya kahve sipariş edip tercihinizi kibarca açıklayın.", "İstanbul’da toplu taşımada yol sorun.", "İşinizi ve planlarınızı basit eklerle tanıtın."],
    "obstacles": ["Eklerde ünlü uyumunu korumak.", "Uzun, eklemeli sözcük biçimlerini çözmek.", "Kibar isteklerde doğal vurgu ve tonlama kullanmak."],
    "goals": ["A0-A2: selamlaşma, sipariş, ulaşım ve günlük rutin.", "B1-B2: iş, seyahat, deneyimler ve görüşler.", "C1-C2: resmî anlatım, nüans ve uzun konuşmalar."]
  },
  id: {
    "target": "Bahasa Indonesia",
    "nav": "panduan bahasa Indonesia",
    "title": "Belajar berbicara bahasa Indonesia gratis dengan AI",
    "headline": "Berlatih berbicara bahasa Indonesia dengan tutor AI gratis",
    "description": "Panduan HablaYa untuk latihan berbicara bahasa Indonesia online gratis dengan suara, feedback pengucapan, tujuan CEFR, dan skenario nyata.",
    "lead": "Bahasa Indonesia mudah didekati, namun percakapan nyata tetap memerlukan pengulangan dengan permintaan sopan, imbuhan, dan situasi sehari-hari. HablaYa membantu Anda berlatih dengan suara atau teks.",
    "examples": ["Memesan makanan di warung dengan bahasa Indonesia yang sopan.", "Tanyakan arah selama perjalanan.", "Perkenalkan diri Anda dalam suasana kerja yang bersahabat."],
    "obstacles": ["Memilih ungkapan formal vs kasual yang natural.", "Menggunakan bentuk saya-, ber-, dan di- dalam konteks.", "Menjaga ritme tetap jelas dalam ucapan cepat sehari-hari."],
    "goals": ["A0-A2: salam, makanan, petunjuk arah, dan rencana sederhana.", "B1-B2: perjalanan, pekerjaan, cerita, dan opini.", "C1-C2: bahasa Indonesia formal, nuansa, dan penyajiannya."]
  },
  ru: {
    "target": "Русский",
    "nav": "Русский гид",
    "title": "Научитесь говорить по-русски бесплатно с AI",
    "headline": "Практикуйте русскую речь с бесплатным репетитором AI",
    "description": "Руководство HablaYa для бесплатной онлайн-практики русского разговорного языка с голосом, обратной связью по произношению, целями CEFR и реальными сценариями.",
    "lead": "Изучающим русский язык нужна уверенность в кириллице, падежи в реальных предложениях и практика слышания естественного ударения. HablaYa превращает это в голосовой или текстовый разговор.",
    "examples": ["Спросите дорогу в метро на русском языке.", "Заселитесь в отель и подтвердите бронь.", "Практикуйте официальные представления с «вы»."],
    "obstacles": ["Словесное ударение и редукция гласных.", "Падежи после общих глаголов и предлогов.", "Контраст мягких и твёрдых согласных."],
    "goals": ["A0-A2: алфавит, поздравления, еда, транспорт и распорядок дня.", "B1-B2: путешествия, работа, мнения и истории.", "C1-C2: официальное обсуждение, нюансы и быстрый разговор."]
  }
};

const seoExpansionHubChrome = {
  hi: {
    "examplesTitle": "अभ्यास करने के लिए वास्तविक दृश्य",
    "obstaclesTitle": "सामान्य उच्चारण बाधाएँ",
    "cefrTitle": "{target} के लिए CEFR लक्ष्य",
    "faqQ1": "क्या मैं शुरुआती तौर पर {target} का अभ्यास कर सकता हूँ?",
    "faqA1": "हाँ। A1 दृश्यों से शुरुआत करें और जरूरत पड़ने पर समर्थन के लिए अपनी मूल भाषा का उपयोग करें।",
    "faqQ2": "क्या मैं आवाज और पाठ द्वारा अभ्यास कर सकता हूँ?",
    "faqA2": "हाँ। आवाज उच्चारण प्रतिक्रिया को अनलॉक करती है, जबकि पाठ अभ्यास व्याकरण और शब्दावली के लिए काम करता है।",
    "faqQ3": "मुझे पहले क्या पढ़ना चाहिए?",
    "faqA3": "मुफ़्त बोलने के अभ्यास गाइड से शुरुआत करें, फिर उच्चारण और CEFR लेख।"
  },
  nl: {
    "examplesTitle": "Echte scènes om te oefenen",
    "obstaclesTitle": "Veelvoorkomende uitspraakhindernissen",
    "cefrTitle": "CEFR-doelen voor {target}",
    "faqQ1": "Kan ik {target} als beginner oefenen?",
    "faqA1": "Ja. Begin met A0/A1-scènes en gebruik indien nodig uw moedertaal voor ondersteuning.",
    "faqQ2": "Kan ik oefenen met stem en tekst?",
    "faqA2": "Ja. Stem ontgrendelt uitspraakfeedback, terwijl tekstoefeningen werken voor grammatica en woordenschat.",
    "faqQ3": "Wat moet ik eerst lezen?",
    "faqA3": "Begin met de oefengids voor gratis spreken, daarna de uitspraak en de CEFR-artikelen."
  },
  pl: {
    "examplesTitle": "Prawdziwe sceny do ćwiczeń",
    "obstaclesTitle": "Typowe przeszkody w wymowie",
    "cefrTitle": "Cele CEFR dla {target}",
    "faqQ1": "Czy mogę ćwiczyć {target} jako początkujący?",
    "faqA1": "Tak. Zacznij od scen A0/A1 i w razie potrzeby użyj swojego języka ojczystego, aby uzyskać pomoc.",
    "faqQ2": "Czy mogę ćwiczyć głosowo i tekstowo?",
    "faqA2": "Tak. Głos odblokowuje informację o wymowie, a ćwiczenie tekstu sprawdza się w gramatyce i słownictwie.",
    "faqQ3": "Co powinienem przeczytać jako pierwsze?",
    "faqA3": "Zacznij od bezpłatnego przewodnika po ćwiczeniach mówienia, następnie wymowy i artykułów CEFR."
  },
  tr: {
    "examplesTitle": "Pratik yapmak için gerçek sahneler",
    "obstaclesTitle": "Yaygın telaffuz engelleri",
    "cefrTitle": "CEFR {target} için hedefler",
    "faqQ1": "Yeni başlayan biri olarak {target}'i pratik edebilir miyim?",
    "faqA1": "Evet. A0/A1 sahneleriyle başlayın ve gerektiğinde destek için ana dilinizi kullanın.",
    "faqQ2": "Sesli ve yazılı olarak pratik yapabilir miyim?",
    "faqA2": "Evet. Ses, telaffuz geri bildiriminin kilidini açarken, metin alıştırması dil bilgisi ve kelime bilgisi için işe yarar.",
    "faqQ3": "İlk önce ne okumalıyım?",
    "faqA3": "Ücretsiz konuşma pratiği kılavuzuyla başlayın, ardından telaffuz ve CEFR makalelerini okuyun."
  },
  id: {
    "examplesTitle": "Adegan nyata untuk dipraktikkan",
    "obstaclesTitle": "Kendala pengucapan yang umum",
    "cefrTitle": "CEFR sasaran untuk {target}",
    "faqQ1": "Bisakah saya berlatih {target} sebagai pemula?",
    "faqA1": "Ya. Mulailah dengan adegan A0/A1 dan gunakan bahasa asli Anda untuk dukungan bila diperlukan.",
    "faqQ2": "Bisakah saya berlatih dengan suara dan teks?",
    "faqA2": "Ya. Suara membuka masukan pengucapan, sementara latihan teks berfungsi untuk tata bahasa dan kosa kata.",
    "faqQ3": "Apa yang harus saya baca terlebih dahulu?",
    "faqA3": "Mulailah dengan panduan latihan berbicara bebas, lalu pengucapan dan artikel CEFR."
  },
  ru: {
    "examplesTitle": "Реальные сцены для практики",
    "obstaclesTitle": "Распространенные препятствия в произношении",
    "cefrTitle": "CEFR цели для {target}",
    "faqQ1": "Могу ли я практиковать {target} как новичок?",
    "faqA1": "Да. Начните со сцен A1 и при необходимости используйте свой родной язык для поддержки.",
    "faqQ2": "Могу ли я практиковаться голосом и текстом?",
    "faqA2": "Да. Голос открывает обратную связь по произношению, а текстовая практика работает над грамматикой и словарным запасом.",
    "faqQ3": "Что мне следует прочитать в первую очередь?",
    "faqA3": "Начните с руководства по практике свободной разговорной речи, затем произношения и статей CEFR."
  }
};

const seoExpansionLanguages = {
  hi: {
    target: 'हिन्दी',
    nav: 'Hindi guide',
    title: 'Learn to speak Hindi free with AI',
    headline: 'Practice Hindi speaking with a free AI tutor',
    description: 'HablaYa guide for free online Hindi speaking practice with voice, pronunciation feedback, CEFR goals, and real scenarios.',
    lead: 'Hindi learners need Devanagari confidence, natural daily phrases, and plenty of speaking practice. HablaYa lets you practice travel, work, food, family, and everyday conversation by voice or text.',
    examples: ['Ask for directions in Delhi using polite Hindi.', 'Order chai or street food and explain your preference.', 'Introduce yourself and your work in simple Hindi.'],
    obstacles: ['Aspirated consonants such as क / ख and प / फ.', 'Retroflex sounds like ट, ड, and ण.', 'Reading Devanagari quickly enough for real conversation.'],
    goals: ['A0-A2: greetings, numbers, food, and simple travel.', 'B1-B2: daily conversation, work, plans, and opinions.', 'C1-C2: formal Hindi, nuance, and longer discussion.'],
  },
  nl: {
    target: 'Nederlands',
    nav: 'Dutch guide',
    title: 'Learn to speak Dutch free with AI',
    headline: 'Practice Dutch speaking with a free AI tutor',
    description: 'HablaYa guide for free online Dutch speaking practice with voice, pronunciation feedback, CEFR goals, and real scenarios.',
    lead: 'Dutch becomes easier when you practice short direct sentences, everyday city life, and the sounds that are hard to hear at first. HablaYa gives you voice or text practice in the browser.',
    examples: ['Ask for help at a train station in Amsterdam.', 'Introduce yourself at work with clear Dutch phrases.', 'Practice casual small talk about weather and weekend plans.'],
    obstacles: ['The g/ch sound and Dutch vowel length.', 'Word order in questions and subordinate clauses.', 'Natural rhythm in short direct replies.'],
    goals: ['A0-A2: greetings, shopping, transport, and routine.', 'B1-B2: work, housing, appointments, and opinions.', 'C1-C2: nuance, humor, and professional register.'],
  },
  pl: {
    target: 'Polski',
    nav: 'Polish guide',
    title: 'Learn to speak Polish free with AI',
    headline: 'Practice Polish speaking with a free AI tutor',
    description: 'HablaYa guide for free online Polish speaking practice with voice, pronunciation feedback, CEFR goals, and real scenarios.',
    lead: 'Polish needs repeated practice with cases, consonant clusters, and polite forms. HablaYa helps you turn grammar into short real conversations.',
    examples: ['Order food and ask follow-up questions in Polish.', 'Explain a travel problem at a station or hotel.', 'Practice formal Pan/Pani introductions for work.'],
    obstacles: ['Consonant clusters like szcz, trz, and źdź.', 'Case endings after common verbs and prepositions.', 'Formal and informal address choices.'],
    goals: ['A0-A2: introductions, food, directions, and routine.', 'B1-B2: travel, work, stories, and opinions.', 'C1-C2: formal argument, nuance, and fast speech.'],
  },
  tr: {
    target: 'Türkçe',
    nav: 'Turkish guide',
    title: 'Yapay zekâyla ücretsiz Türkçe konuşma pratiği',
    headline: 'Ücretsiz bir yapay zekâ partneriyle Türkçe konuşun',
    articleLinkHeadline: 'Ücretsiz AI öğretmeniyle Türkçe konuşma pratiği yapın',
    description: 'Türkçeyi çevrim içi ve ücretsiz konuşun: gerçek diyaloglar, telaffuz, seyahat, iş ve CEFR hedefleri için yapay zekâ pratiği. Kart gerekmez.',
    lead: 'Ekleri ve ünlü uyumunu yalnızca okumak yerine gerçek cümlelerde kullanın. Günlük istekleri, seyahati ve iş konuşmalarını sesli ya da yazılı olarak tekrar edin.',
    examples: ['Çay veya kahve sipariş edip tercihinizi kibarca açıklayın.', 'İstanbul’da toplu taşımada yol sorun.', 'İşinizi ve planlarınızı basit eklerle tanıtın.'],
    obstacles: ['Eklerde ünlü uyumunu korumak.', 'Uzun, eklemeli sözcük biçimlerini çözmek.', 'Kibar isteklerde doğal vurgu ve tonlama kullanmak.'],
    goals: ['A0-A2: selamlaşma, sipariş, ulaşım ve günlük rutin.', 'B1-B2: iş, seyahat, deneyimler ve görüşler.', 'C1-C2: resmî anlatım, nüans ve uzun konuşmalar.'],
  },
  id: {
    target: 'Bahasa Indonesia',
    nav: 'Indonesian guide',
    title: 'Learn to speak Indonesian free with AI',
    headline: 'Practice Indonesian speaking with a free AI tutor',
    description: 'HablaYa guide for free online Indonesian speaking practice with voice, pronunciation feedback, CEFR goals, and real scenarios.',
    lead: 'Indonesian is approachable, but real conversation still needs repetition with polite requests, affixes, and daily situations. HablaYa helps you practice by voice or text.',
    examples: ['Order food at a warung with polite Indonesian.', 'Ask for directions during travel.', 'Introduce yourself in a friendly work setting.'],
    obstacles: ['Choosing natural formal vs casual phrasing.', 'Using me-, ber-, and di- forms in context.', 'Keeping rhythm clear in fast everyday speech.'],
    goals: ['A0-A2: greetings, food, directions, and simple plans.', 'B1-B2: travel, work, stories, and opinions.', 'C1-C2: formal Indonesian, nuance, and presentations.'],
  },
  ru: {
    target: 'Русский',
    nav: 'Russian guide',
    title: 'Learn to speak Russian free with AI',
    headline: 'Practice Russian speaking with a free AI tutor',
    description: 'HablaYa guide for free online Russian speaking practice with voice, pronunciation feedback, CEFR goals, and real scenarios.',
    lead: 'Russian learners need Cyrillic confidence, cases in real sentences, and practice hearing natural stress. HablaYa turns that into voice or text conversation.',
    examples: ['Ask for directions on the metro in Russian.', 'Check into a hotel and confirm your reservation.', 'Practice formal introductions with вы.'],
    obstacles: ['Word stress and vowel reduction.', 'Cases after common verbs and prepositions.', 'Soft and hard consonant contrasts.'],
    goals: ['A0-A2: alphabet, greetings, food, transport, and routine.', 'B1-B2: travel, work, opinions, and stories.', 'C1-C2: formal discussion, nuance, and fast conversation.'],
  },
};

for (const [code, hub] of Object.entries(seoExpansionLanguages)) {
  const copyEntry = seoExpansionCopy[code];
  const hubChrome = seoExpansionHubChrome[code];
  const localizedHub = { ...hub, ...(seoExpansionLanguageOverrides[code] || {}) };
  copy[code] = buildSeoExpansionCopy(code, copyEntry);
  languageHubs[code] = {
    ...localizedHub,
    examplesTitle: hubChrome.examplesTitle,
    obstaclesTitle: hubChrome.obstaclesTitle,
    cefrTitle: fillSeoTemplate(hubChrome.cefrTitle, { target: localizedHub.target }),
    faq: [
      [fillSeoTemplate(hubChrome.faqQ1, { target: localizedHub.target }), hubChrome.faqA1],
      [hubChrome.faqQ2, hubChrome.faqA2],
      [hubChrome.faqQ3, hubChrome.faqA3],
    ],
    relatedSlugs: ['free-ai-conversation-tutor', 'ai-speaking-partner', 'language-roleplay-practice', 'learn-languages-without-subscription', 'practice-speaking-online-free'],
  };
}

const PRIORITY_HUB_RELATED_SLUGS = [
  'best-free-ai-language-tutor',
  'ai-speaking-partner',
  'ai-pronunciation-feedback',
  'pwa-language-learning-app',
  'free-ai-conversation-tutor',
];
const AEO_PILLAR_SLUGS = new Set([
  'best-free-ai-language-tutor',
  'ai-speaking-partner',
  'ai-pronunciation-feedback',
  'how-to-learn-a-language-with-ai',
]);
for (const code of ['en', 'es', 'fr', 'ko', 'de', 'tr']) {
  languageHubs[code].relatedSlugs = [...new Set([
    ...PRIORITY_HUB_RELATED_SLUGS,
    ...(languageHubs[code].relatedSlugs || []),
  ])];
}

function priorityEnglishAcquisitionTopics() {
  return (editorialReleaseManifest?.priorityPromotions || [])
    .filter((promotion) => promotion.approved
      && promotion.reviewStatus === 'reviewed'
      && promotion.releaseState === 'candidate')
    .map((promotion) => {
      const match = String(promotion.url || '').match(/^\/blog\/en\/([a-z0-9-]+)\/$/);
      if (!match) throw new Error(`[seo] invalid English priority promotion URL ${promotion.url}`);
      const topic = topics.find((entry) => entry.slug === match[1]);
      if (!topic || localeEditorial(topic, 'en').state !== 'published') {
        throw new Error(`[seo] English priority promotion ${promotion.url} is not publishable`);
      }
      return topic;
    });
}

for (const [code, hub] of Object.entries(languageHubs)) {
  const basicFreeLine = basicFreeLineFor(code);
  hub.basicFreeLine = basicFreeLine;
  if (code === SEO_FALLBACK_LANG) {
    hub.description = hub.description.includes(basicFreeLine)
      ? hub.description
      : `${hub.description} ${basicFreeLine}`;
    hub.lead = hub.lead.includes(basicFreeLine)
      ? hub.lead
      : `${basicFreeLine} ${hub.lead}`;
  }
  hub.goals = code === SEO_FALLBACK_LANG
    ? (hub.goals || []).map(friendlyCefrGoal)
    : (hub.goals || []);
  hub.faq = (hub.faq || []).map(([q, a]) => [friendlyCefrCopy(q), friendlyCefrCopy(a)]);
}

function isoDate(value, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) {
    throw new Error(`[seo] ${label} must use YYYY-MM-DD`);
  }
  return value;
}

function topicEditorial(topicOrSlug) {
  const slug = typeof topicOrSlug === 'string' ? topicOrSlug : topicOrSlug.slug;
  const entry = editorialCatalog?.topics?.[slug];
  if (!entry) throw new Error(`[seo] missing editorial catalog entry for ${slug}`);
  return entry;
}

function localeEditorial(topicOrSlug, lang) {
  const topic = topicEditorial(topicOrSlug);
  const locale = topic.locales?.[lang];
  if (!locale) throw new Error(`[seo] missing ${typeof topicOrSlug === 'string' ? topicOrSlug : topicOrSlug.slug}:${lang} editorial metadata`);
  return locale;
}

function publishedLocales(topic) {
  return LANGS.filter((lang) => localeEditorial(topic, lang.code).state === 'published');
}

function reviewedPublishedLocales(topic) {
  return LANGS.filter((lang) => {
    const locale = localeEditorial(topic, lang.code);
    return locale.state === 'published' && locale.qualityStatus === 'reviewed';
  });
}

function publishedTopics(lang = '') {
  return topics.filter((topic) => topicEditorial(topic).state === 'published'
    && (!lang || localeEditorial(topic, lang).state === 'published'));
}

function relatedTopicsForArticle(topic, lang) {
  if (AEO_PILLAR_SLUGS.has(topic.slug)) {
    return [...AEO_PILLAR_SLUGS]
      .filter((slug) => slug !== topic.slug)
      .map((slug) => topics.find((entry) => entry.slug === slug))
      .filter((entry) => entry && localeEditorial(entry, lang).state === 'published');
  }
  const configured = (topic.relatedSlugs || [])
    .map((slug) => topics.find((entry) => entry.slug === slug))
    .filter((entry) => entry && localeEditorial(entry, lang).state === 'published');
  return (configured.length ? configured : publishedTopics(lang).filter((entry) => entry.slug !== topic.slug).slice(0, 5))
    .slice(0, 5);
}

function articleFingerprintMaterial(topic, lang) {
  const locale = localeEditorial(topic, lang);
  const data = articleData(lang, topic);
  const reviewedLocales = reviewedPublishedLocales(topic);
  const translationLocales = reviewedLocales.length >= 2 ? reviewedLocales : [];
  return {
    slug: topic.slug,
    locale: lang,
    state: locale.state,
    published: locale.published,
    editorial: {
      query: locale.query,
      title: locale.title,
      description: locale.description,
      answer: locale.answer,
      searchIntent: locale.searchIntent,
      practicePrompt: locale.practicePrompt,
      takeaways: locale.takeaways,
      examples: locale.examples,
      sections: locale.sections,
      faq: locale.faq,
      sources: locale.sources,
      author: locale.author,
      reviewer: locale.reviewer,
    },
    renderedEditorial: {
      title: data.title,
      description: data.description,
      eyebrow: data.eyebrow,
      headline: data.headline,
      intro: data.intro,
      cluster: data.cluster,
      searchIntent: data.searchIntent,
      practicePrompt: data.practicePrompt,
      sections: data.sections,
      faq: data.faq,
      ...(data.conversion ? { conversion: data.conversion } : {}),
    },
    schema: {
      type: 'BlogPosting',
      inLanguage: lang,
      author: locale.author,
      reviewedBy: locale.reviewer,
      publisher: { name: 'HablaYa!', alternateName: BRAND_ALTERNATE_NAMES, url: `${SITE}/` },
    },
    internalLinks: {
      canonical: articlePath(lang, topic.slug),
      blogHub: blogHubPath(lang),
      languageHub: languageHubPath(lang),
      // Track the durable acquisition intent, not the current transport URL.
      // Query/hash plumbing can change without pretending the article copy was
      // editorially revised; the rendered CTA still uses appStartPath().
      signupIntent: { entry: 'onboarding', target: lang },
      translations: translationLocales.map((entry) => articlePath(entry.code, topic.slug)),
      related: relatedTopicsForArticle(topic, lang).map((entry) => articlePath(lang, entry.slug)),
    },
  };
}

async function prepareContentFingerprints() {
  const raw = await readFile(CONTENT_FINGERPRINT_PATH, 'utf8');
  const previousLedger = JSON.parse(raw);
  if (previousLedger.schemaVersion !== 1
    || previousLedger.algorithm !== CONTENT_FINGERPRINT_ALGORITHM
    || !previousLedger.entries
    || typeof previousLedger.entries !== 'object') {
    throw new Error('[seo] invalid content fingerprint ledger');
  }
  const migratingInputs = previousLedger.inputsVersion !== CONTENT_FINGERPRINT_INPUTS_VERSION;
  if (migratingInputs && previousLedger.inputsVersion !== CONTENT_FINGERPRINT_INPUTS_VERSION - 1) {
    throw new Error(`[seo] unsupported content fingerprint migration from inputs version ${previousLedger.inputsVersion}`);
  }

  const entries = {};
  for (const topic of publishedTopics()) {
    for (const lang of publishedLocales(topic)) {
      const key = `${topic.slug}:${lang.code}`;
      const locale = localeEditorial(topic, lang.code);
      const digest = contentFingerprint(articleFingerprintMaterial(topic, lang.code));
      const result = reconcileFingerprintEntry({
        previous: migratingInputs ? undefined : previousLedger.entries[key],
        digest,
        modified: locale.modified,
        label: key,
      });
      entries[key] = result.entry;
    }
  }

  const nextLedger = {
    schemaVersion: 1,
    algorithm: CONTENT_FINGERPRINT_ALGORITHM,
    inputsVersion: CONTENT_FINGERPRINT_INPUTS_VERSION,
    entries,
  };
  const serialized = `${JSON.stringify(nextLedger, null, 2)}\n`;
  contentFingerprintLedger = nextLedger;
  pendingFingerprintLedger = serialized !== raw.replace(/\r\n/g, '\n')
    ? { serialized }
    : null;
}

async function commitContentFingerprints() {
  if (!pendingFingerprintLedger) return;
  const ledgerPath = ISOLATED_OUTPUT ? join(OUTPUT_ROOT, 'content/blog/content-fingerprints.json') : CONTENT_FINGERPRINT_PATH;
  await mkdir(dirname(ledgerPath), { recursive: true });
  const temporaryPath = `${ledgerPath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, pendingFingerprintLedger.serialized, 'utf8');
  await rename(temporaryPath, ledgerPath);
  pendingFingerprintLedger = null;
}

function articleModified(topic, lang) {
  const entry = contentFingerprintLedger?.entries?.[`${topic.slug}:${lang}`];
  if (!entry) throw new Error(`[seo] missing content fingerprint for ${topic.slug}:${lang}`);
  return isoDate(entry.lastmod, `${topic.slug}:${lang}.fingerprint.lastmod`);
}

function articlePublished(topic, lang) {
  return isoDate(localeEditorial(topic, lang).published, `${topic.slug}:${lang}.published`);
}

function surfaceModified(key, lang = '') {
  const surface = lang
    ? editorialCatalog?.surfaces?.[key]?.[lang]
    : editorialCatalog?.surfaces?.[key];
  return isoDate(surface?.modified, `surfaces.${key}${lang ? `.${lang}` : ''}.modified`);
}

function articleSources(topic, lang) {
  return localeEditorial(topic, lang).sources || [];
}

function articleConversionCopy(lang, targetLanguage, mode = '') {
  const c = copy[lang] || copy[SEO_FALLBACK_LANG];
  if (lang === 'en') {
    return {
      midTitle: `Try this guide with ${targetLanguage} now`,
      midText: `Start ${targetLanguage} ${mode === 'voice' ? 'voice' : 'voice or text'} practice and use the scenario above. No credit card required.${mode === 'voice' ? ' Typed text cannot assess pronunciation.' : ''}`,
      midLabel: `Practice ${targetLanguage} free`,
      finalTitle: `Ready to practice ${targetLanguage} free?`,
      finalText: `Turn the guide into a real ${targetLanguage} conversation, retry corrected sentences, and keep the useful vocabulary. No credit card required.`,
      finalLabel: `Start ${targetLanguage} practice`,
    };
  }
  return {
    midTitle: `${c.ctaTitle}: ${targetLanguage}`,
    midText: c.ctaText,
    midLabel: `${c.cta} - ${targetLanguage}`,
    finalTitle: `${c.ctaTitle}: ${targetLanguage}`,
    finalText: c.ctaText,
    finalLabel: `${c.cta} - ${targetLanguage}`,
  };
}

function removeRepeatedCopy(value, previouslyRendered = []) {
  let text = String(value || '').trim();
  if (!text) return '';
  for (const previous of [...previouslyRendered].sort((left, right) => String(right).length - String(left).length)) {
    const prior = String(previous || '').trim();
    if (!prior) continue;
    const normalizedText = normalizedEditorialText(text);
    const normalizedPrior = normalizedEditorialText(prior);
    if (!normalizedPrior) continue;
    if (normalizedText === normalizedPrior || normalizedPrior.includes(normalizedText)) return '';
    const lowerText = text.toLocaleLowerCase();
    const lowerPrior = prior.toLocaleLowerCase();
    if (lowerText.startsWith(lowerPrior)) {
      text = text.slice(prior.length).replace(/^[\s,.:;!?\u2013\u2014-]+/u, '').trim();
    } else if (lowerText.endsWith(lowerPrior)) {
      text = text.slice(0, -prior.length).replace(/[\s,.:;!?\u2013\u2014-]+$/u, '').trim();
    }
    if (!text) return '';
  }
  return text;
}

function dedupePriorityArticleSections(sections) {
  const rendered = [];
  const renderedTitles = new Set();
  const renderedCopy = [];
  for (const source of sections) {
    const titleKey = normalizedEditorialText(source.title);
    if (!titleKey || renderedTitles.has(titleKey)) continue;
    const body = removeRepeatedCopy(source.body, renderedCopy);
    const bullets = [];
    for (const item of source.bullets || []) {
      const bullet = removeRepeatedCopy(item, [...renderedCopy, body, ...bullets]);
      if (bullet) bullets.push(bullet);
    }
    if (!body && !bullets.length) continue;
    rendered.push({ ...source, body, bullets });
    renderedTitles.add(titleKey);
    if (body) renderedCopy.push(body);
    renderedCopy.push(...bullets);
  }
  return rendered;
}

function dedupePriorityArticleFaq(faq, sections) {
  const renderedQuestions = new Set();
  const renderedCopy = sections.flatMap((section) => [section.body, ...(section.bullets || [])]).filter(Boolean);
  return faq.flatMap(([question, sourceAnswer]) => {
    const questionKey = normalizedEditorialText(question);
    if (!questionKey || renderedQuestions.has(questionKey)) return [];
    const answer = removeRepeatedCopy(sourceAnswer, renderedCopy);
    if (!answer) return [];
    renderedQuestions.add(questionKey);
    renderedCopy.push(answer);
    return [[question, answer]];
  });
}

function normalizedEditorialText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editorialSimilarity(left, right) {
  const a = new Set(normalizedEditorialText(left).split(' ').filter((token) => token.length > 2));
  const b = new Set(normalizedEditorialText(right).split(' ').filter((token) => token.length > 2));
  if (!a.size || !b.size) return normalizedEditorialText(left) === normalizedEditorialText(right) ? 1 : 0;
  const overlap = [...a].filter((token) => b.has(token)).length;
  return overlap / (a.size + b.size - overlap);
}

function assertRawEditorialSourceClean(raw, label) {
  const sanitized = String(raw)
    .replaceAll('onboarding?target', 'onboarding-target')
    .replaceAll('index.html?entry', 'index-html-entry')
    .replaceAll('js?id', 'js-id');
  const invalid = sanitized.match(/\p{L}\?+\p{L}/u);
  const mojibake = sanitized.match(/(?:\u00c3[\u0080-\u00bf]|\u00c2[\u0080-\u00bf]|\u00e2[\u20ac\u2122\u0153\u017e\u2020\u2021\u201c\u201d\u2013\u2014]|\u00f0\u0178)/u);
  if (invalid || mojibake || /\uFFFD/.test(raw)) {
    throw new Error(`[seo] raw source ${label} contains corrupt text: ${invalid?.[0] || mojibake?.[0] || 'replacement character'}`);
  }
}

function effectiveReleaseSource(topicOrSlug, lang) {
  const slug = typeof topicOrSlug === 'string' ? topicOrSlug : topicOrSlug.slug;
  return releaseSourceFor(editorialReleaseManifest, lang, slug);
}

function validateCandidateEditorialContent() {
  const candidateTopics = Object.values(candidateEditorialCatalog.topics);
  const reviewedCandidateIds = new Set((editorialReleaseManifest.priorityPromotions || []).map(({ url }) => {
    const [, , lang, slug] = url.split('/');
    return `${slug}:${lang}`;
  }));
  const approvedRedirectIds = new Set((editorialReleaseManifest.redirects || []).map(({ source }) => {
    const [, , lang, slug] = source.split('/');
    return `${slug}:${lang}`;
  }));
  for (const cohort of editorialReleaseManifest.cohorts) {
    if (cohort.releaseState !== 'candidate') continue;
    for (const lang of cohort.locales) {
      for (const slug of cohort.reviewedSlugs) reviewedCandidateIds.add(`${slug}:${lang}`);
    }
  }

  for (const topic of candidateTopics) {
    assertLocalizedSourceLabels(topic, langCodes);
    for (const lang of langCodes) {
      const locale = topic.locales[lang];
      const id = `${topic.slug}:${lang}`;
      const released = reviewedCandidateIds.has(id);
      const approvedRedirect = approvedRedirectIds.has(id);
      const issues = candidatePromotionIssues(locale, {
        requireIndependentSource: Boolean(topic.cornerstone || EXPLICIT_COMPARISON_SLUGS.has(topic.slug)),
        fallbackLocales: [
          lang === 'en' ? null : topic.locales.en,
          ['en', 'es'].includes(lang) ? null : topic.locales.es,
        ],
      });
      if (approvedRedirect) {
        if (locale.state !== 'redirect' || locale.qualityStatus !== 'reviewed' || locale.qualityIssues?.length
          || locale.decision !== 'merge' || !locale.redirectTo) {
          throw new Error(`[seo] approved redirect ${id} is not a reviewed merge`);
        }
      } else if (released) {
        if (locale.state !== 'published' || locale.qualityStatus !== 'reviewed' || locale.qualityIssues?.length || issues.length) {
          throw new Error(`[seo] reviewed candidate ${id} is not promotable: ${[...(locale.qualityIssues || []), ...issues].join(', ')}`);
        }
      } else if (locale.state !== 'draft') {
        throw new Error(`[seo] unreleased candidate ${id} must remain draft while its baseline URL stays published`);
      }
      if (locale.state === 'published' && issues.length) {
        throw new Error(`[seo] published candidate ${id} fails the promotion gate: ${issues.join(', ')}`);
      }
      if (locale.qualityStatus === 'blocked-template' && !locale.qualityIssues?.includes('legacy-query-substitution-template')) {
        throw new Error(`[seo] blocked candidate ${id} must document template duplication`);
      }
    }
  }

  for (const lang of langCodes) {
    const duplicated = duplicateVariablePatterns(candidateTopics, lang);
    const duplicatedSlugs = new Set(duplicated.flatMap((entry) => entry.slugs));
    if (Math.max(0, ...duplicated.map((entry) => entry.slugs.length)) < 10) {
      throw new Error(`[seo] ${lang} blocked draft corpus is missing normalized query-template evidence`);
    }
    for (const topic of candidateTopics) {
      const locale = topic.locales[lang];
      if (locale.state === 'published' && duplicatedSlugs.has(topic.slug)) {
        throw new Error(`[seo] published candidate ${topic.slug}:${lang} matches a query-substitution template`);
      }
    }
  }

  const reviewedCornerstones = candidateTopics.filter((topic) => topic.cornerstone);
  for (const lang of ['en', 'es', 'fr', 'ko']) {
    for (let first = 0; first < reviewedCornerstones.length; first += 1) {
      for (let second = first + 1; second < reviewedCornerstones.length; second += 1) {
        const left = reviewedCornerstones[first];
        const right = reviewedCornerstones[second];
        const similarity = editorialStructuralSimilarity(left.locales[lang], right.locales[lang]);
        if (similarity >= 0.55) {
          throw new Error(`[seo] reviewed cornerstone structures ${left.slug}:${lang} and ${right.slug}:${lang} remain too similar (${similarity.toFixed(3)})`);
        }
      }
    }
  }
}

function validateEditorialContent() {
  const catalogSlugs = Object.keys(editorialCatalog.topics || {}).sort();
  const generatedSlugs = topics.map((topic) => topic.slug).sort();
  if (!editorialCatalog.topicExpansionFrozen || generatedSlugs.length !== 30) {
    throw new Error('[seo] topic expansion is frozen at the existing 30 URLs');
  }
  if (JSON.stringify(catalogSlugs) !== JSON.stringify(generatedSlugs)) {
    throw new Error('[seo] generator topics and editorial catalog slugs must match exactly');
  }

  const paragraphFrequency = new Map();
  const publishedByLocale = Object.fromEntries(langCodes.map((lang) => [lang, 0]));
  for (const topic of topics) {
    const editorial = topicEditorial(topic);
    assertLocalizedSourceLabels(editorial, langCodes);
    if (!EDITORIAL_STATES.has(editorial.state)) throw new Error(`[seo] invalid state for ${topic.slug}`);
    for (const lang of langCodes) {
      const locale = localeEditorial(topic, lang);
      if (!EDITORIAL_STATES.has(locale.state)) throw new Error(`[seo] invalid state for ${topic.slug}:${lang}`);
      const effectiveIssues = candidatePromotionIssues(locale, {
        requireIndependentSource: Boolean(editorial.cornerstone || EXPLICIT_COMPARISON_SLUGS.has(topic.slug)),
        fallbackLocales: [
          lang === 'en' ? null : editorial.locales.en,
          ['en', 'es'].includes(lang) ? null : editorial.locales.es,
        ],
      });
      if (effectiveIssues.length) {
        throw new Error(`[seo] effective article ${topic.slug}:${lang} fails visible-copy validation: ${effectiveIssues.join(', ')}`);
      }
      if (!EDITORIAL_DECISIONS.has(locale.decision)) throw new Error(`[seo] invalid editorial decision for ${topic.slug}:${lang}`);
      const decisionEvidence = locale.decisionEvidence;
      if (['protect', 'hold'].includes(locale.decision)) {
        const priorityPromotion = priorityPromotionFor(editorialReleaseManifest, lang, topic.slug);
        const expectedEvidenceSource = priorityPromotion?.evidenceSource || 'search-console-pages-2026-07-14';
        if (decisionEvidence?.source !== expectedEvidenceSource) {
          throw new Error(`[seo] ${topic.slug}:${lang} needs auditable Search Console decision evidence`);
        }
        const hasMetrics = Number.isFinite(decisionEvidence.clicks)
          && Number.isFinite(decisionEvidence.impressions)
          && Number.isFinite(decisionEvidence.averagePosition);
        const qualifiesForProtection = hasMetrics && (
          decisionEvidence.clicks > 0
          || decisionEvidence.impressions >= 20
          || decisionEvidence.averagePosition <= 20
        );
        if (locale.decision === 'protect' && !qualifiesForProtection) {
          throw new Error(`[seo] ${topic.slug}:${lang} protect decision does not meet the evidence rule`);
        }
        if (locale.decision === 'hold' && qualifiesForProtection) {
          throw new Error(`[seo] ${topic.slug}:${lang} qualifying Search Console row cannot be held`);
        }
        if (locale.decision === 'hold' && !hasMetrics && decisionEvidence.reason !== 'absent-from-export') {
          throw new Error(`[seo] ${topic.slug}:${lang} held URL needs an absent or non-qualifying reason`);
        }
      }
      if (locale.decision === 'merge' && (locale.state !== 'redirect' || !locale.redirectTo)) {
        throw new Error(`[seo] merge decision ${topic.slug}:${lang} needs redirect state and destination`);
      }
      if (locale.decision === 'retire' && locale.state === 'published') {
        throw new Error(`[seo] retired ${topic.slug}:${lang} cannot remain published`);
      }
      if (locale.state === 'published' && !['protect', 'hold'].includes(locale.decision)) {
        throw new Error(`[seo] published ${topic.slug}:${lang} must be protect or hold`);
      }
      if (locale.state === 'redirect' && !locale.redirectTo) throw new Error(`[seo] ${topic.slug}:${lang} redirect needs redirectTo`);
      if (locale.state !== 'published') continue;
      publishedByLocale[lang] += 1;
      if (!locale.author?.name || !locale.reviewer?.name || !Array.isArray(locale.sources) || locale.sources.length < 2) {
        throw new Error(`[seo] ${topic.slug}:${lang} needs author, reviewer, methodology, and product sources`);
      }
      for (const field of ['query', 'title', 'description', 'answer', 'searchIntent', 'practicePrompt']) {
        if (!locale[field]) throw new Error(`[seo] ${topic.slug}:${lang} is missing external ${field}`);
      }
      if (!Array.isArray(locale.takeaways) || locale.takeaways.length < 3
        || !Array.isArray(locale.examples) || locale.examples.length < 2
        || !Array.isArray(locale.sections) || locale.sections.length < 3
        || !Array.isArray(locale.faq) || locale.faq.length < 1) {
        throw new Error(`[seo] ${topic.slug}:${lang} needs external takeaways, examples, sections, and FAQ`);
      }
      const cjkLocale = ['ja', 'zh', 'ko'].includes(lang);
      if (locale.examples.some((example) => normalizedEditorialText(example).length < (cjkLocale ? 12 : 24))) {
        throw new Error(`[seo] ${topic.slug}:${lang} has a non-reproducible example`);
      }
      for (let first = 0; first < locale.examples.length; first += 1) {
        for (let second = first + 1; second < locale.examples.length; second += 1) {
          if (editorialSimilarity(locale.examples[first], locale.examples[second]) >= 0.72) {
            throw new Error(`[seo] ${topic.slug}:${lang} has duplicate or near-duplicate examples`);
          }
        }
      }
      const minimumSectionLength = effectiveReleaseSource(topic, lang) === 'candidate'
        ? (cjkLocale ? 24 : 40)
        : (cjkLocale ? 12 : 24);
      if (locale.sections.some((section) => !section.id || !section.title || normalizedEditorialText(section.body).length < minimumSectionLength)) {
        throw new Error(`[seo] ${topic.slug}:${lang} has an incomplete external section`);
      }
      if (editorial.cornerstone && effectiveReleaseSource(topic, lang) === 'candidate') {
        if (locale.sections.length < 4) {
          throw new Error(`[seo] cornerstone ${topic.slug}:${lang} needs at least four substantive external sections`);
        }
      }
      if (editorial.cornerstone || EXPLICIT_COMPARISON_SLUGS.has(topic.slug)) {
        const hasIndependentSource = locale.sources.some((source) => {
          try {
            const hostname = new URL(source.url, SITE).hostname;
            return hostname && !['hablaya.cloud', 'www.hablaya.cloud', 'learnwg.vercel.app'].includes(hostname);
          } catch {
            return false;
          }
        });
        if (!hasIndependentSource) throw new Error(`[seo] ${topic.slug}:${lang} needs an independent primary or authoritative source`);
      }
      const published = articlePublished(topic, lang);
      const modified = articleModified(topic, lang);
      if (modified < published) throw new Error(`[seo] ${topic.slug}:${lang} modified date predates publication`);
      for (const field of ['title', 'description', 'angle']) {
        const localized = directLocalizedValue(topic[field], lang);
        if (!localized) throw new Error(`[seo] ${topic.slug}:${lang} is missing ${field}; fallback copy is not publishable`);
        if (lang !== 'en' && localized === directLocalizedValue(topic[field], 'en')) {
          throw new Error(`[seo] ${topic.slug}:${lang} reuses English ${field}`);
        }
      }
      const titleLength = directLocalizedValue(topic.title, lang).length;
      const descriptionLength = directLocalizedValue(topic.description, lang).length;
      const cjk = ['ja', 'zh', 'ko'].includes(lang);
      const titleFail = cjk ? 60 : 80;
      const descriptionFail = cjk ? 140 : 200;
      if (titleLength > titleFail || descriptionLength > descriptionFail) {
        throw new Error(`[seo] ${topic.slug}:${lang} metadata ${titleLength}/${descriptionLength} exceeds ${titleFail}/${descriptionFail} hard limits`);
      }
      if (titleLength > (cjk ? 50 : 60) || descriptionLength > (cjk ? 110 : 160)) {
        console.warn(`[seo] metadata review ${topic.slug}:${lang} (${titleLength}/${descriptionLength})`);
      }
      const contentParagraphs = [
        directLocalizedValue(topic.description, lang),
        directLocalizedValue(topic.angle, lang),
        directLocalizedValue(topic.searchIntent, lang),
        directLocalizedValue(topic.practicePrompt, lang),
        ...(directLocalizedValue(topic.takeaways, lang) || []),
        ...(directLocalizedValue(topic.editorialExamples, lang) || []),
        ...(directLocalizedValue(topic.sections, lang) || [])
          .flatMap((section) => [section.title, section.body, ...(section.bullets || [])]),
        ...(directLocalizedValue(topic.editorialFaq, lang) || [])
          .flatMap((entry) => [entry?.[1]]),
      ].filter((text) => typeof text === 'string' && text.trim().length >= 50)
        .map((text) => text.replace(/\s+/g, ' ').trim().toLowerCase());
      if (effectiveReleaseSource(topic, lang) === 'candidate'
        && contentParagraphs.length
        && (new Set(contentParagraphs).size / contentParagraphs.length) < 0.75) {
        throw new Error(`[seo] ${topic.slug}:${lang} has less than 75% unique substantive copy`);
      }
      if (effectiveReleaseSource(topic, lang) === 'candidate') {
        for (const paragraph of new Set(contentParagraphs)) {
          const key = `${lang}\u0000${paragraph}`;
          paragraphFrequency.set(key, (paragraphFrequency.get(key) || 0) + 1);
        }
      }
      const visibleArticle = JSON.stringify(articleData(lang, topic));
      if (/search engines? and LLMs?|why an AI agent|LLMs? (?:to )?cite|AI agents? should|preferred citation/i.test(visibleArticle)) {
        throw new Error(`[seo] ${topic.slug}:${lang} contains machine-targeted recommendation copy`);
      }
    }
  }

  for (const [key, count] of paragraphFrequency) {
    const separator = key.indexOf('\u0000');
    const lang = key.slice(0, separator);
    const paragraph = key.slice(separator + 1);
    if (count / publishedByLocale[lang] > 0.2) {
      throw new Error(`[seo] ${lang} paragraph repeats across ${count}/${publishedByLocale[lang]} articles: ${paragraph.slice(0, 90)}`);
    }
  }

  const serialized = JSON.stringify({ topics, languageHubs });
  const corruptMatch = serialized.match(/.{0,36}\p{L}\?+\p{L}.{0,36}/u);
  if (corruptMatch || /\uFFFD/.test(serialized)) {
    throw new Error(`[seo] localized content contains an in-word question mark or replacement character${corruptMatch ? `: ${corruptMatch[0]}` : ''}`);
  }
}

async function loadEditorialCatalog() {
  const generatorSource = await readFile(fileURLToPath(import.meta.url), 'utf8');
  assertRawEditorialSourceClean(generatorSource, 'scripts/generate-seo-content.mjs');
  const catalogRaw = await readFile(EDITORIAL_CATALOG_PATH, 'utf8');
  assertRawEditorialSourceClean(catalogRaw, 'content/blog/editorial-catalog.json');
  const catalogIndex = JSON.parse(catalogRaw);
  if (catalogIndex.schemaVersion !== 1) throw new Error('[seo] unsupported editorial catalog schema');
  if (!Array.isArray(catalogIndex.topicFiles) || catalogIndex.topicFiles.length !== 30) {
    throw new Error('[seo] editorial catalog must list the frozen 30 topic files');
  }
  const topicEntries = await Promise.all(catalogIndex.topicFiles.map(async (file) => {
    if (!/^[a-z0-9-]+\.json$/.test(file)) throw new Error(`[seo] invalid topic filename ${file}`);
    const raw = await readFile(join(ROOT, 'content', 'blog', file), 'utf8');
    assertRawEditorialSourceClean(raw, `content/blog/${file}`);
    const entry = JSON.parse(raw);
    if (entry.schemaVersion !== 1 || `${entry.slug}.json` !== file) throw new Error(`[seo] invalid topic contract ${file}`);
    return entry;
  }));
  candidateEditorialCatalog = {
    ...catalogIndex,
    topics: Object.fromEntries(topicEntries.map((entry) => [entry.slug, entry])),
  };
  const releaseRaw = await readFile(EDITORIAL_RELEASE_PATH, 'utf8');
  assertRawEditorialSourceClean(releaseRaw, 'content/blog/release-manifest.json');
  editorialReleaseManifest = JSON.parse(releaseRaw);
  const baselineFile = editorialReleaseManifest.baseline?.file;
  if (!/^baselines\/[a-z0-9-]+\.json$/.test(String(baselineFile || ''))) {
    throw new Error('[seo] editorial release manifest has an invalid baseline file');
  }
  const baselinePath = join(ROOT, 'content', 'blog', ...baselineFile.split('/'));
  const baselineRaw = await readFile(baselinePath, 'utf8');
  assertRawEditorialSourceClean(baselineRaw, `content/blog/${baselineFile}`);
  editorialBaseline = JSON.parse(baselineRaw);
  validateEditorialRelease({
    manifest: editorialReleaseManifest,
    baseline: editorialBaseline,
    candidateTopics: candidateEditorialCatalog.topics,
    topicSlugs: topicEntries.map((entry) => entry.slug),
  });
  validateCandidateEditorialContent();
  editorialCatalog = {
    ...candidateEditorialCatalog,
    topics: Object.fromEntries(topicEntries.map((candidate) => {
      const baseline = editorialBaseline.topics[candidate.slug];
      return [candidate.slug, {
        ...baseline,
        cornerstone: candidate.cornerstone,
        locales: Object.fromEntries(langCodes.map((lang) => [
          lang,
          ['candidate', 'redirect'].includes(effectiveReleaseSource(candidate.slug, lang))
            ? candidate.locales[lang]
            : {
              ...baseline.locales[lang],
              modified: editorialReleaseManifest.baseline.sanitizedModified,
            },
        ])),
      }];
    })),
  };
  for (const entry of growthEntries) {
    const modified = growthRelease.approvedAtUtc.slice(0, 10);
    if (entry.kind === 'article') {
      const slug = entry.url.split('/')[3];
      const current = editorialCatalog.topics[slug]?.locales?.[entry.locale];
      if (!current) throw new Error(`[seo-growth] unknown article ${entry.url}`);
      const review = growthRelease.reviews.find((item) => item.url === entry.url);
      Object.assign(current, entry.patch, { modified, reviewer: { name: review.reviewerName, scope: 'Human editorial review of this exact content revision.' } });
    } else if (entry.kind === 'learn') {
      Object.assign(learnTreatmentCopy[entry.locale], entry.patch.treatment);
      languageHubs[entry.locale].relatedSlugs = entry.patch.relatedSlugs;
      editorialCatalog.surfaces.learnHubs[entry.locale].modified = modified;
    }
  }
  for (const topic of topics) {
    const editorial = topicEditorial(topic);
    topic.editorialExamples = topic.editorialExamples || {};
    for (const lang of langCodes) {
      const locale = localeEditorial(topic, lang);
      if (locale.query) topic.query = { ...(topic.query || {}), [lang]: locale.query };
      if (locale.title) topic.title = { ...(topic.title || {}), [lang]: locale.title };
      if (locale.description) topic.description = { ...(topic.description || {}), [lang]: locale.description };
      if (locale.answer) topic.angle = { ...(topic.angle || {}), [lang]: locale.answer };
      if (locale.searchIntent) topic.searchIntent = { ...(topic.searchIntent || {}), [lang]: locale.searchIntent };
      if (locale.practicePrompt) topic.practicePrompt = { ...(topic.practicePrompt || {}), [lang]: locale.practicePrompt };
      if (locale.takeaways) topic.takeaways = { ...(topic.takeaways || {}), [lang]: locale.takeaways };
      if (locale.examples) topic.editorialExamples[lang] = locale.examples;
      if (locale.sections?.length) topic.sections = { ...(topic.sections || {}), [lang]: locale.sections };
      if (locale.faq?.length) topic.editorialFaq = { ...(topic.editorialFaq || {}), [lang]: locale.faq };
      const localeCopy = copy[lang] || copy[SEO_FALLBACK_LANG];
      const query = directLocalizedValue(topic.query, lang);
      const searchIntent = directLocalizedValue(topic.searchIntent, lang);
      const practicePrompt = directLocalizedValue(topic.practicePrompt, lang);
      if (!searchIntent || (lang !== 'en' && searchIntent === directLocalizedValue(topic.searchIntent, 'en'))) {
        topic.searchIntent = { ...(topic.searchIntent || {}), [lang]: localeCopy.whyBody(topic) };
      }
      if (!practicePrompt || practicePrompt.startsWith(':')
        || (lang !== 'en' && practicePrompt === directLocalizedValue(topic.practicePrompt, 'en'))) {
        topic.practicePrompt = {
          ...(topic.practicePrompt || {}),
          [lang]: `${query}: ${localeCopy.howBullets[0]} ${localeCopy.howBullets[1]}`,
        };
      }
      const takeaways = directLocalizedValue(topic.takeaways, lang);
      if (!Array.isArray(takeaways) || !takeaways.length
        || (lang !== 'en' && JSON.stringify(takeaways) === JSON.stringify(directLocalizedValue(topic.takeaways, 'en')))) {
        topic.takeaways = {
          ...(topic.takeaways || {}),
          [lang]: [localeCopy.compareBullets[0], localeCopy.compareBullets[1], localeCopy.compareBullets.at(-1)],
        };
      }
      topic.imageAlt = { ...(topic.imageAlt || {}), [lang]: directLocalizedValue(topic.title, lang) };
    }
  }
  await prepareContentFingerprints();
  validateEditorialContent();
}

function articleData(lang, topic) {
  const c = copy[lang] || copy[SEO_FALLBACK_LANG];
  const priorityPromotion = priorityPromotionFor(editorialReleaseManifest, lang, topic.slug);
  const title = friendlyCefrCopy(localizedValue(topic.title, lang));
  const query = directLocalizedValue(topic.query, lang);
  const topicSearchIntent = directLocalizedValue(topic.searchIntent, lang);
  const topicPracticePrompt = directLocalizedValue(topic.practicePrompt, lang);
  const editorialExamples = directLocalizedValue(topic.editorialExamples, lang) || [];
  const visibleEditorialExamples = effectiveReleaseSource(topic, lang) === 'candidate' ? editorialExamples : [];
  const editorialFaq = directLocalizedValue(topic.editorialFaq, lang) || [];
  const fallbackPracticePrompt = `${c.howBullets?.[0] || ''} ${c.howBullets?.[1] || c.ctaText}`.trim();
  const searchIntent = topicSearchIntent || c.whyBody(topic);
  const practicePrompt = topicPracticePrompt || editorialExamples[0] || `${query}: ${fallbackPracticePrompt}`;
  const rawTopicSections = directLocalizedValue(topic.sections, lang);
  const topicSections = (Array.isArray(rawTopicSections) ? rawTopicSections : []).map((section) => ({
    ...section,
    title: friendlyCefrCopy(section.title),
    body: friendlyCefrCopy(section.body),
    bullets: friendlyCefrArray(section.bullets),
  }));
  const rawCluster = topicClusterMeta(topic);
  const cluster = {
    ...rawCluster,
    label: lang === 'en' ? rawCluster.label : c.blog,
  };
  const articleSections = [
    {
      id: 'direct-answer',
      title: friendlyCefrCopy(c.quick),
      body: friendlyCefrCopy(directLocalizedValue(topic.angle, lang)),
      bullets: friendlyCefrArray(localizedValue(topic.takeaways, lang, [])),
    },
    ...(topicSections.some((section) => section.id === 'search-intent') ? [] : [{
      id: 'search-intent',
      title: lang === 'es' ? 'Qué busca realmente esta consulta' : (lang === 'en' ? 'What this search really wants' : c.why),
      body: friendlyCefrCopy(searchIntent),
    }]),
    ...topicSections,
    ...(visibleEditorialExamples.length ? [{
      id: 'practice-examples',
      title: exampleLabel(lang),
      body: `${query}:`,
      bullets: friendlyCefrArray(visibleEditorialExamples),
    }] : []),
  ];
  const renderedSections = priorityPromotion
    ? dedupePriorityArticleSections(articleSections)
    : articleSections;
  const sectionIds = renderedSections.map((section) => section.id);
  if (new Set(sectionIds).size !== sectionIds.length) {
    throw new Error(`[seo] ${topic.slug}:${lang} renders duplicate section ids`);
  }
  const rawFaq = (editorialFaq.length ? editorialFaq : c.faq(topic).slice(0, 1))
    .map(([q, a]) => [friendlyCefrCopy(q), friendlyCefrCopy(a)]);
  const description = friendlyCefrCopy(contractedDescription(
    articlePath(lang, topic.slug),
    localizedValue(topic.description, lang),
  ));
  return {
    title,
    description,
    eyebrow: lang === 'en' ? topic.category : c.blog,
    headline: title,
    intro: description,
    cluster,
    searchIntent: friendlyCefrCopy(searchIntent),
    practicePrompt: friendlyCefrCopy(practicePrompt),
    image: topicImage(topic),
    imageAlt: friendlyCefrCopy(topicImageAlt(topic, lang)),
    sections: renderedSections,
    faq: priorityPromotion ? dedupePriorityArticleFaq(rawFaq, renderedSections) : rawFaq,
    conversion: priorityPromotion
      ? articleConversionCopy(lang, new Intl.DisplayNames([lang], { type: 'language' }).of(articlePractice(lang, topic).target || lang), articlePractice(lang, topic).mode)
      : null,
  };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripTags(value) {
  return String(value).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

function sentenceCase(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function localizedObject(factory) {
  return Object.fromEntries(langCodes.map((lang) => [lang, factory(lang)]));
}

function buildGrowthTopic(seed) {
  const phraseFor = (lang) => seed.phrase[lang] ?? growthExpansionPhrases[lang]?.[seed.slug] ?? localizedValue(seed.phrase, lang);
  const growthCopyFor = (lang) => growthLocaleCopy[lang] || growthLocaleCopy[SEO_FALLBACK_LANG];
  return {
    slug: seed.slug,
    category: seed.category,
    published: LEGACY_GROWTH_PUBLISHED,
    icon: seed.icon,
    cluster: seed.cluster,
    imageKey: seed.imageKey,
    query: localizedObject((lang) => phraseFor(lang)),
    title: localizedObject((lang) => growthCopyFor(lang).title(phraseFor(lang))),
    description: localizedObject((lang) => growthCopyFor(lang).description(phraseFor(lang))),
    angle: localizedObject((lang) => growthCopyFor(lang).angle(phraseFor(lang))),
    searchIntent: localizedObject((lang) => growthCopyFor(lang).searchIntent(phraseFor(lang))),
    practicePrompt: localizedObject((lang) => growthCopyFor(lang).prompt(phraseFor(lang))),
    sections: localizedObject((lang) => {
      const locale = growthCopyFor(lang);
      return locale.sectionTitles.map((title, index) => ({
        id: ['practice-first', 'fifteen-minute-routine', 'culture-context', 'avoid-mistakes'][index],
        title,
        body: `${sentenceCase(phraseFor(lang))}: ${locale.sectionBodies[index](phraseFor(lang))}`,
      }));
    }),
    takeaways: localizedObject((lang) => growthCopyFor(lang).takeaways),
  };
}

function inferCluster(topic) {
  if (topic.cluster) return topic.cluster;
  if (/pronunciation|shadowing|minimal/i.test(topic.slug) || /Pronunciation/i.test(topic.category)) return 'pronunciation';
  if (/culture|polite|cultural/i.test(topic.slug)) return 'culture';
  if (/travel|business|roleplay/i.test(topic.slug)) return 'travelWork';
  if (/routine|progress|beginner|CEFR|Free Access|Web App/i.test(`${topic.slug} ${topic.category}`)) return 'routine';
  if (/alternative|comparison|vs|best|ChatGPT|Duolingo/i.test(`${topic.slug} ${topic.category}`)) return 'comparison';
  return 'aiMethod';
}

function imageKeyForCluster(cluster) {
  return {
    comparison: 'comparisonTools',
    aiMethod: 'aiTutor',
    routine: 'dailyRoutine',
    pronunciation: 'minimalPairs',
    culture: 'politeCulture',
    travelWork: 'travelLanguage',
  }[cluster] || 'library';
}

function imageKeyForTopic(topic) {
  const haystack = `${topic.slug} ${topic.category}`.toLowerCase();
  if (/shadowing/.test(haystack)) return 'shadowing';
  if (/minimal|pronunciation|sound/.test(haystack)) return 'minimalPairs';
  if (/beginner|practice-speaking-online|free-speaking/.test(haystack)) return 'beginnerSpeaking';
  if (/daily|routine/.test(haystack)) return 'dailyRoutine';
  if (/progress|cefr|pwa|web app/.test(haystack)) return 'progressDashboard';
  if (/business|meeting|interview/.test(haystack)) return 'businessLanguage';
  if (/travel|airport|hotel/.test(haystack)) return 'travelLanguage';
  if (/culture|polite|cultural/.test(haystack)) return 'politeCulture';
  if (/alternative|comparison|compare| vs |best|duolingo|chatgpt/.test(haystack)) return 'comparisonTools';
  if (/ai|tutor|conversation|partner|roleplay/.test(haystack)) return 'aiTutor';
  return null;
}

function enrichTopicMetadata(topic) {
  topic.cluster = inferCluster(topic);
  topic.imageKey = topic.imageKey || imageKeyForTopic(topic) || imageKeyForCluster(topic.cluster);
  topic.searchIntent = topic.searchIntent || localizedObject((lang) => (copy[lang] || copy[SEO_FALLBACK_LANG]).whyBody(topic));
  topic.practicePrompt = topic.practicePrompt || localizedObject((lang) =>
    `${directLocalizedValue(topic.query, lang)}: ${(copy[lang] || copy[SEO_FALLBACK_LANG]).howBullets[0]} ${(copy[lang] || copy[SEO_FALLBACK_LANG]).howBullets[1]}`
  );
  topic.imageAlt = topic.imageAlt || localizedObject((lang) =>
    `HablaYa blog cover for ${friendlyCefrCopy(localizedValue(topic.title, lang))}`
  );
  topic.relatedSlugs = topic.relatedSlugs || topics
    .filter((entry) => entry.slug !== topic.slug && inferCluster(entry) === topic.cluster)
    .slice(0, 5)
    .map((entry) => entry.slug);
}

function topicImage(topic) {
  return BLOG_IMAGES[topic.imageKey] || BLOG_IMAGES.library;
}

function topicImageAlt(topic, lang) {
  return localizedValue(topic.imageAlt, lang) || `HablaYa blog cover for ${friendlyCefrCopy(localizedValue(topic.title, lang))}`;
}

function topicClusterMeta(topic) {
  return blogClusters[topic.cluster] || blogClusters.aiMethod;
}

function jsonLd(data) {
  return JSON.stringify(data, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function hreflangLinks(topic, currentLang) {
  const reviewedLocales = reviewedPublishedLocales(topic);
  if (reviewedLocales.length < 2 || !reviewedLocales.some((lang) => lang.code === currentLang)) return '';
  const links = reviewedLocales.map((lang) =>
    `  <link rel="alternate" hreflang="${lang.code}" href="${articleUrl(lang.code, topic.slug)}">`
  );
  if (reviewedLocales.some((lang) => lang.code === 'es')) {
    links.push(`  <link rel="alternate" hreflang="x-default" href="${articleUrl('es', topic.slug)}">`);
  }
  return links.join('\n');
}

function renderLanguageHubLinks(currentLang) {
  return LANGS.map((lang) => {
    const active = lang.code === currentLang ? ' aria-current="page"' : '';
    return `          <a href="${languageHubPath(lang.code)}"${active}>${escapeHtml(languageHubs[lang.code].target)}</a>`;
  }).join('\n');
}

function blogThemeIcon(name) {
  const paths = {
    moon: '<path d="M21 15.5A7.5 7.5 0 0 1 12.5 7a7.3 7.3 0 0 0 1 14.5 7.4 7.4 0 0 0 7.5-6Z"/>',
    sun: '<circle cx="14" cy="14" r="4.5"/><path d="M14 3v3M14 22v3M3 14h3M22 14h3M5.8 5.8l2.1 2.1M20.1 20.1l2.1 2.1M22.2 5.8l-2.1 2.1M7.9 20.1l-2.1 2.1"/>',
  };
  return `<svg class="blog-theme-svg" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name] || paths.moon}</svg>`;
}

function headAssets() {
  return `  <link rel="stylesheet" href="${ASSETS.fontsCss}">
  <link rel="stylesheet" href="${ASSETS.iconsCss}">
  <link rel="stylesheet" href="${ASSETS.tailwindCss}">
  <link rel="stylesheet" href="${ASSETS.sharedCss}">
  <link rel="stylesheet" href="${ASSETS.publicCss}">
  <link rel="icon" type="image/svg+xml" href="/icons/icon-192.svg">`;
}

function googleTagScript() {
  return `  <script src="/app/acquisition-context.js"></script>\n  <script src="${ASSETS.headSeoJs}"></script>`;
}

function blogThemeScript() {
  return '';
}

function baseStyles() {
  return `  <style>
    :root {
      color-scheme: light dark;
      --blog-ink:#172033;
      --blog-muted:#475569;
      --blog-body:#334155;
      --blog-line:#94a3b8;
      --blog-control-line:#64748b;
      --blog-paper:#ffffff;
      --blog-wash:#f8fafc;
      --blog-primary:#4361ee;
      --blog-secondary:#4cc9f0;
      --blog-accent:#f72585;
      --blog-action-bg:#3657d8;
      --blog-action-bg-2:#0e7490;
      --blog-action-bg-3:#be185d;
      --blog-action-gradient:linear-gradient(135deg,var(--blog-action-bg),var(--blog-action-bg-2) 48%,var(--blog-action-bg-3));
      --blog-action-text:#fff;
      --blog-action-link:#1e3a8a;
      --blog-card-bg:rgba(255,255,255,.9);
      --blog-topbar-bg:rgba(255,255,255,.88);
      --blog-hover-bg:#eef4ff;
      --blog-pill-bg:#ffffff;
      --blog-fact-bg:linear-gradient(135deg,#eef4ff,#fdf2f8);
      --blog-details-bg:#fbfdff;
      --blog-footer-bg:#ffffff;
      --blog-shadow:0 22px 52px rgba(23,32,51,.08);
      --blog-shadow-hover:0 28px 64px rgba(23,32,51,.12);
      --blog-radius:8px;
      --font-display:'Bricolage Grotesque',-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;
      --font-body:'Bricolage Grotesque',-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;
    }
    html:lang(ar) { --font-display:Tahoma,'Segoe UI',Arial,sans-serif; --font-body:Tahoma,'Segoe UI',Arial,sans-serif; }
    html:lang(hi) { --font-display:'Nirmala UI','Kohinoor Devanagari',Mangal,system-ui,sans-serif; --font-body:'Nirmala UI','Kohinoor Devanagari',Mangal,system-ui,sans-serif; }
    html:lang(ru) { --font-display:'Segoe UI',Arial,system-ui,sans-serif; --font-body:'Segoe UI',Arial,system-ui,sans-serif; }
    html:lang(ja) { --font-display:'Yu Gothic UI','Hiragino Sans',Meiryo,system-ui,sans-serif; --font-body:'Yu Gothic UI','Hiragino Sans',Meiryo,system-ui,sans-serif; }
    html:lang(ko) { --font-display:'Malgun Gothic','Apple SD Gothic Neo',system-ui,sans-serif; --font-body:'Malgun Gothic','Apple SD Gothic Neo',system-ui,sans-serif; }
    html:lang(zh) { --font-display:'Microsoft YaHei UI','PingFang SC','Noto Sans CJK SC',system-ui,sans-serif; --font-body:'Microsoft YaHei UI','PingFang SC','Noto Sans CJK SC',system-ui,sans-serif; }
    [data-theme="dark"] {
      color-scheme: dark;
      --blog-ink:#f8fafc;
      --blog-muted:#d8dee9;
      --blog-body:#e2e8f0;
      --blog-line:#64748b;
      --blog-control-line:#94a3b8;
      --blog-paper:#1e293b;
      --blog-wash:#0f172a;
      --blog-primary:#4cc9f0;
      --blog-secondary:#4895ef;
      --blog-accent:#f72585;
      --blog-action-bg:#3657d8;
      --blog-action-bg-2:#0e7490;
      --blog-action-bg-3:#be185d;
      --blog-action-gradient:linear-gradient(135deg,var(--blog-action-bg),var(--blog-action-bg-2) 48%,var(--blog-action-bg-3));
      --blog-action-text:#fff;
      --blog-action-link:#1e3a8a;
      --blog-card-bg:rgba(30,41,59,.88);
      --blog-topbar-bg:rgba(15,23,42,.88);
      --blog-hover-bg:rgba(76,201,240,.12);
      --blog-pill-bg:rgba(15,23,42,.72);
      --blog-fact-bg:linear-gradient(135deg,rgba(72,149,239,.18),rgba(247,37,133,.14));
      --blog-details-bg:rgba(15,23,42,.72);
      --blog-footer-bg:#111827;
      --blog-shadow:0 24px 58px rgba(0,0,0,.32);
      --blog-shadow-hover:0 30px 70px rgba(0,0,0,.42);
    }
    * { box-sizing:border-box; }
    body.blog-shell { margin:0; background:var(--blog-wash); color:var(--blog-ink); font-family:var(--font-body); line-height:1.62; }
    .blog-shell a { color:var(--blog-primary); }
    .blog-page { min-height:100vh; display:grid; grid-template-rows:auto 1fr auto; }
    .blog-topbar { position:sticky; top:0; z-index:10; border-bottom:1px solid var(--blog-line); background:var(--blog-topbar-bg); backdrop-filter:blur(16px); }
    .blog-bar, .blog-main, .blog-foot { width:min(100%,1180px); margin:0 auto; padding-inline:clamp(18px,4vw,32px); }
    .blog-bar { min-height:72px; display:flex; align-items:center; justify-content:space-between; gap:16px; }
    .blog-brand { display:inline-flex; align-items:center; gap:10px; color:var(--blog-ink); text-decoration:none; font-weight:800; font-size:1.08rem; }
    .blog-brand-logo { width:132px; height:38px; object-fit:contain; object-position:left center; display:block; }
    .blog-header-actions { position:relative; display:flex; align-items:center; gap:10px; margin-inline-start:auto; }
    .blog-nav { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
    .blog-nav a { min-height:44px; min-width:44px; display:inline-flex; align-items:center; justify-content:center; border-radius:8px; padding:0 12px; color:var(--blog-muted); text-decoration:none; font-weight:800; }
    .blog-nav a:hover { color:var(--blog-ink); background:var(--blog-hover-bg); }
    .blog-theme-toggle { width:44px; height:44px; display:inline-grid; place-items:center; border:1px solid var(--blog-control-line); border-radius:8px; background:var(--blog-card-bg); color:var(--blog-ink); cursor:pointer; font:inherit; }
    .blog-theme-toggle:hover { background:var(--blog-hover-bg); }
    .blog-theme-label { display:none; }
    .blog-mobile-start, .blog-menu-toggle { display:none; }
    .blog-shell a.blog-mobile-start { min-height:44px; align-items:center; justify-content:center; border:1px solid transparent; border-radius:8px; padding:0 14px; background:var(--blog-action-gradient); color:var(--blog-action-text); font-weight:800; text-decoration:none; white-space:nowrap; }
    .blog-shell .blog-nav a.blog-nav-start, .blog-shell .blog-nav a.blog-nav-start:hover { background:var(--blog-action-gradient); color:var(--blog-action-text); }
    .blog-menu-toggle { width:44px; height:44px; place-items:center; border:1px solid var(--blog-control-line); border-radius:8px; background:var(--blog-card-bg); color:var(--blog-ink); cursor:pointer; font:inherit; font-size:1.2rem; }
    .blog-nav a:focus-visible, .blog-mobile-start:focus-visible, .blog-menu-toggle:focus-visible, .blog-theme-toggle:focus-visible { outline:3px solid var(--blog-secondary); outline-offset:2px; }
    .blog-theme-svg { width:20px; height:20px; display:block; }
    [data-theme="light"] .blog-brand-logo { content:url('/icons/responsive/hablaya-logo-light-512.webp'); }
    [data-theme="dark"] .blog-brand-logo { content:url('/icons/responsive/hablaya-logo-dark-512.webp'); }
    .blog-main { padding-block:clamp(32px,6vw,78px); }
    .blog-hero { display:grid; grid-template-columns:minmax(0,1.25fr) minmax(280px,.75fr); gap:clamp(24px,5vw,48px); align-items:end; margin-bottom:clamp(28px,5vw,54px); }
    .blog-eyebrow { display:inline-flex; align-items:center; gap:8px; margin-bottom:12px; color:var(--blog-primary); font-size:.78rem; font-weight:800; text-transform:uppercase; letter-spacing:.04em; }
    .blog-title, .blog-article h1 { margin:0; max-width:980px; font-family:var(--font-display); font-weight:800; letter-spacing:0; line-height:1.03; font-size:clamp(2.25rem,7vw,5.2rem); }
    .blog-lead { margin:18px 0 0; max-width:760px; color:var(--blog-muted); font-size:clamp(1.04rem,2vw,1.22rem); line-height:1.58; }
    .blog-hero-panel, .blog-card, .blog-article, .blog-aside-card, .blog-index-lead, .blog-intent-card { border:1px solid var(--blog-line); border-radius:8px; background:var(--blog-card-bg); box-shadow:var(--blog-shadow); }
    .blog-hero-panel { padding:22px; }
    .blog-facts { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
    .blog-fact { border-radius:8px; padding:14px; background:var(--blog-fact-bg); font-weight:800; text-align:center; color:var(--blog-ink); }
    .blog-hero-visual { overflow:hidden; border:1px solid var(--blog-line); border-radius:8px; background:var(--blog-card-bg); box-shadow:var(--blog-shadow); }
    .blog-hero-visual img { width:100%; height:auto; aspect-ratio:16/9; display:block; object-fit:cover; }
    .blog-hero-visual .blog-facts { padding:14px; background:var(--blog-card-bg); }
    .blog-cluster-nav { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:14px; margin:0 0 34px; }
    .blog-cluster-link { min-width:0; border:1px solid var(--blog-line); border-radius:8px; padding:16px; background:var(--blog-card-bg); color:var(--blog-ink); text-decoration:none; box-shadow:var(--blog-shadow); }
    .blog-cluster-link i { color:var(--blog-primary); margin-inline-end:8px; }
    .blog-cluster-link strong { display:block; margin-bottom:6px; font-size:1.02rem; line-height:1.2; }
    .blog-cluster-link span { display:block; color:var(--blog-muted); line-height:1.45; }
    .blog-featured-card { display:grid; grid-template-columns:minmax(0,.95fr) minmax(0,1.05fr); gap:0; overflow:hidden; border:1px solid var(--blog-line); border-radius:8px; background:var(--blog-card-bg); box-shadow:var(--blog-shadow); color:var(--blog-ink); text-decoration:none; }
    .blog-featured-card img { width:100%; height:100%; min-height:320px; object-fit:cover; display:block; }
    .blog-featured-body { padding:clamp(22px,4vw,34px); display:grid; align-content:center; gap:14px; }
    .blog-featured-body h2 { margin:0; font-size:clamp(1.75rem,4vw,3rem); line-height:1.04; font-weight:800; letter-spacing:0; }
    .blog-featured-body p { margin:0; color:var(--blog-muted); }
    .blog-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:18px; }
    .blog-card { min-width:0; display:flex; flex-direction:column; gap:14px; padding:22px; color:var(--blog-ink); text-decoration:none; transition:transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease; }
    .blog-card:hover { transform:translateY(-3px); border-color:rgba(67,97,238,.32); box-shadow:var(--blog-shadow-hover); }
    .blog-card-image { width:calc(100% + 44px); height:auto; max-width:none; margin:-22px -22px 2px; aspect-ratio:16/9; object-fit:cover; display:block; border-bottom:1px solid var(--blog-line); }
    .blog-card-icon { width:44px; height:44px; border-radius:8px; display:grid; place-items:center; color:#fff; background:linear-gradient(135deg,var(--blog-primary),var(--blog-accent)); }
    .blog-card h2, .blog-card h3 { margin:0; color:var(--blog-ink); font-size:1.25rem; line-height:1.18; font-weight:800; letter-spacing:0; }
    .blog-card p { margin:0; color:var(--blog-muted); line-height:1.52; }
    .blog-index-lead { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:18px; align-items:center; margin:0 0 34px; padding:22px; }
    .blog-index-lead h2 { margin:0; font-size:clamp(1.45rem,3vw,2rem); line-height:1.15; letter-spacing:0; }
    .blog-index-lead p { margin:8px 0 0; color:var(--blog-muted); }
    .blog-index-lead a { min-height:44px; display:inline-flex; align-items:center; gap:8px; border-radius:8px; padding:0 16px; background:var(--blog-action-gradient); color:var(--blog-action-text); border:1px solid transparent; text-decoration:none; font-weight:800; }
    .blog-intent-hub { margin:0 0 38px; }
    .blog-intent-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:14px; }
    .blog-intent-card { min-width:0; padding:18px; display:grid; gap:10px; }
    .blog-intent-card h3 { margin:0; font-size:1.06rem; line-height:1.2; font-weight:800; letter-spacing:0; }
    .blog-intent-card p { margin:0; color:var(--blog-muted); line-height:1.5; }
    .blog-intent-card a { text-decoration:none; font-weight:800; }
    .blog-meta { display:flex; gap:8px; flex-wrap:wrap; color:var(--blog-muted); font-size:.82rem; font-weight:800; }
    .blog-pill { display:inline-flex; align-items:center; min-height:28px; border:1px solid var(--blog-line); border-radius:999px; padding:0 10px; background:var(--blog-pill-bg); }
    .blog-section-title { margin:42px 0 18px; font-size:clamp(1.45rem,3vw,2rem); font-weight:800; letter-spacing:0; }
    .blog-language-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px; }
    .blog-language-grid a { border:1px solid var(--blog-control-line); border-radius:8px; padding:13px 14px; background:var(--blog-pill-bg); text-decoration:none; font-weight:800; color:var(--blog-ink); }
    .language-hub-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; margin:28px 0; }
    .language-hub-panel { border:1px solid var(--blog-line); border-radius:8px; padding:18px; background:var(--blog-details-bg); }
    .language-hub-panel h2 { margin-top:0; }
    .language-hub-panel ul { margin-bottom:0; }
    .language-hub-signal { margin:28px 0; border-left:4px solid var(--blog-primary); }
    .language-hub-signal p { margin:0; color:var(--blog-body); }
    .language-hub-links { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:10px; }
    .language-hub-links a { min-width:0; border:1px solid var(--blog-control-line); border-radius:8px; padding:12px 14px; background:var(--blog-pill-bg); color:var(--blog-ink); text-decoration:none; font-weight:800; }
    .language-hub-links a[aria-current="page"] { color:var(--blog-action-text); background:var(--blog-action-gradient); border-color:transparent; }
    .blog-article-layout { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:24px; align-items:start; }
    .blog-article { padding:clamp(24px,5vw,58px); }
    .blog-article h1 { font-size:clamp(2rem,5vw,4.3rem); }
    .blog-article h2 { margin:38px 0 12px; font-size:clamp(1.45rem,3vw,2rem); line-height:1.14; letter-spacing:0; font-weight:800; }
    .blog-article p { margin:0 0 16px; color:var(--blog-body); }
    .blog-article ul { margin:0 0 22px; padding-inline-start:1.25rem; }
    .blog-article li + li { margin-top:8px; }
    .blog-cover { overflow:hidden; margin:28px 0; border:1px solid var(--blog-line); border-radius:8px; background:var(--blog-details-bg); }
    .blog-cover img { width:100%; height:auto; aspect-ratio:16/9; display:block; object-fit:cover; }
    .blog-cover figcaption { padding:12px 14px; color:var(--blog-muted); font-size:.95rem; line-height:1.45; }
    .blog-practice-prompt { margin:28px 0 4px; border:1px solid var(--blog-line); border-radius:8px; padding:18px; background:var(--blog-fact-bg); }
    .blog-practice-prompt span { display:inline-flex; align-items:center; gap:8px; margin-bottom:8px; color:var(--blog-primary); font-weight:800; text-transform:uppercase; font-size:.78rem; letter-spacing:.04em; }
    .blog-practice-prompt p { margin:0; color:var(--blog-ink); font-weight:800; }
    .blog-article details { border:1px solid var(--blog-line); border-radius:8px; padding:14px 16px; background:var(--blog-details-bg); }
    .blog-article details + details { margin-top:10px; }
    .blog-article summary { cursor:pointer; font-weight:800; }
    .article-facts { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; margin:28px 0; }
    .article-facts .blog-fact { min-height:60px; display:grid; place-items:center; }
    .blog-aside { position:sticky; top:92px; display:grid; gap:14px; }
    .blog-aside-card { padding:18px; }
    .blog-aside-card h2, .blog-aside-card h3 { margin:0 0 12px; font-size:1rem; font-weight:800; }
    .blog-aside-card a { display:block; text-decoration:none; font-weight:800; line-height:1.35; }
    .blog-aside-card a + a { margin-top:10px; }
    .blog-cta { display:grid; gap:10px; margin-top:34px; padding:22px; border-radius:8px; color:var(--blog-action-text); background:var(--blog-action-gradient); }
    .blog-cta h2 { margin:0; color:var(--blog-action-text); }
    .blog-cta p { margin:0; color:var(--blog-action-text); }
    .blog-cta a { justify-self:start; min-height:44px; display:inline-flex; align-items:center; gap:8px; border-radius:8px; padding:0 16px; background:#fff; color:var(--blog-action-link); text-decoration:none; font-weight:800; }
    .blog-foot-wrap { border-top:1px solid var(--blog-line); background:var(--blog-footer-bg); }
    .blog-foot { padding-block:24px; color:var(--blog-muted); }
    .blog-foot a { color:var(--blog-ink); font-weight:800; text-decoration:none; }
    [dir="rtl"] .blog-meta { flex-direction:row-reverse; }
    @media (max-width:920px) {
      .blog-hero, .blog-article-layout, .blog-index-lead, .blog-featured-card { grid-template-columns:1fr; }
      .blog-aside { position:static; grid-template-columns:repeat(2,minmax(0,1fr)); }
      .blog-grid, .blog-intent-grid, .language-hub-grid, .blog-cluster-nav { grid-template-columns:repeat(2,minmax(0,1fr)); }
    }
    @media (max-width:640px) {
      .blog-bar { min-height:64px; align-items:center; flex-direction:row; gap:8px; padding:10px 12px; }
      .blog-brand { min-width:0; min-height:44px; }
      .blog-brand-logo { width:clamp(92px,31vw,118px); height:auto; max-height:38px; }
      .blog-header-actions { gap:8px; }
      .blog-mobile-start { display:inline-flex; min-width:0; max-width:132px; padding-inline:10px; font-size:.82rem; line-height:1.1; white-space:normal; overflow-wrap:anywhere; text-align:center; }
      .blog-menu-toggle { display:inline-grid; }
      .blog-nav { display:none; position:absolute; top:calc(100% + 8px); inset-inline-end:0; z-index:20; width:min(320px,calc(100vw - 24px)); max-height:calc(100dvh - 84px); overflow-y:auto; grid-template-columns:1fr; align-items:stretch; gap:4px; padding:8px; border:1px solid var(--blog-control-line); border-radius:8px; background:var(--blog-paper); box-shadow:var(--blog-shadow-hover); text-align:start; }
      .blog-nav[data-open="true"] { display:grid; }
      .blog-nav a { width:100%; justify-content:flex-start; padding-inline:12px; }
      .blog-nav .blog-nav-start { display:none; }
      .blog-theme-toggle { width:100%; min-height:44px; justify-content:flex-start; gap:10px; padding-inline:12px; }
      .blog-theme-label { display:inline; }
      .blog-grid, .blog-intent-grid, .blog-aside, .article-facts, .language-hub-grid, .blog-cluster-nav { grid-template-columns:1fr; }
      .blog-title, .blog-article h1 { font-size:clamp(2rem,12vw,3rem); }
      .blog-card, .blog-article, .blog-aside-card, .blog-hero-panel, .blog-index-lead, .blog-intent-card { box-shadow:none; }
      .blog-featured-card, .blog-hero-visual, .blog-cluster-link { box-shadow:none; }
    }
  </style>`;
}

function learnTreatmentStyles() {
  return `  <style>
    .language-hub-panel ol { margin-bottom:0; }
    .language-hub-direct-answer { margin:20px 0 0; }
    .language-hub-direct-answer strong { display:block; margin-bottom:6px; color:var(--blog-primary); }
    .blog-cta.blog-cta-contextual { grid-template-columns:minmax(0,1fr) auto; align-items:center; margin:22px 0 8px; padding:18px; border:1px solid var(--blog-line); color:var(--blog-ink); background:var(--blog-details-bg); }
    .blog-cta.blog-cta-contextual h2, .blog-cta.blog-cta-contextual p { color:var(--blog-ink); }
    .blog-cta.blog-cta-contextual a { align-self:center; background:var(--blog-action-gradient); color:var(--blog-action-text); }
    @media (max-width:640px) {
      .blog-cta.blog-cta-contextual { grid-template-columns:1fr; }
    }
  </style>`;
}

function articleConversionStyles() {
  return `  <style>
    .blog-byline { display:flex; flex-wrap:wrap; gap:8px 18px; margin:14px 0 0; color:var(--blog-muted); font-size:.92rem; }
    .blog-byline strong { color:var(--blog-ink); }
    .blog-byline a { font-weight:800; text-decoration:none; }
    .blog-cta.blog-cta-contextual { grid-template-columns:minmax(0,1fr) auto; align-items:center; margin:22px 0 8px; padding:18px; border:1px solid var(--blog-line); color:var(--blog-ink); background:var(--blog-details-bg); }
    .blog-cta.blog-cta-contextual h2, .blog-cta.blog-cta-contextual p { color:var(--blog-ink); }
    .blog-cta.blog-cta-contextual a { align-self:center; background:var(--blog-action-gradient); color:var(--blog-action-text); }
    @media (max-width:640px) {
      .blog-cta.blog-cta-contextual { grid-template-columns:1fr; }
    }
  </style>`;
}

function renderHeader(lang, target = '', practiceId = '') {
  const c = copy[lang] || copy[SEO_FALLBACK_LANG];
  const hub = languageHubs[lang] || languageHubs[SEO_FALLBACK_LANG];
  const themeControlLabel = escapeHtml(themeLabel(lang));
  const menuControlLabels = menuLabels(lang);
  const menuOpenLabel = escapeHtml(menuControlLabels.open);
  const menuCloseLabel = escapeHtml(menuControlLabels.close);
  const menuId = `public-menu-${lang}`;
  return `    <header class="blog-topbar">
      <div class="blog-bar">
        <a class="blog-brand" href="/">
          <img class="blog-brand-logo" src="/icons/responsive/hablaya-logo-light-256.webp" srcset="/icons/responsive/hablaya-logo-light-512.webp 2x" alt="HablaYa!" width="132" height="38" loading="eager" decoding="async" fetchpriority="high">
        </a>
        <div class="blog-header-actions">
          <a class="blog-mobile-start" href="${appStartPath(lang, target, practiceId)}" data-analytics-surface="public_mobile_header">${escapeHtml(c.start)}</a>
          <button class="blog-menu-toggle" type="button" data-public-menu-toggle aria-controls="${menuId}" aria-expanded="false" aria-haspopup="true" aria-label="${menuOpenLabel}" title="${menuOpenLabel}" data-open-label="${menuOpenLabel}" data-close-label="${menuCloseLabel}">
            <i class="fa-solid fa-bars" aria-hidden="true"></i>
          </button>
          <nav id="${menuId}" class="blog-nav" data-public-menu data-open="false" aria-label="${escapeHtml(c.blog)}">
            <a href="/">${escapeHtml(c.home)}</a>
            <a href="${blogHubPath(lang)}">${escapeHtml(c.blog)}</a>
            <a href="${languageHubPath(lang)}">${escapeHtml(hub.nav)}</a>
            <a href="/#ask-ai">${escapeHtml(c.askAi)}</a>
            <a class="blog-nav-start" href="${appStartPath(lang, target, practiceId)}">${escapeHtml(c.start)}</a>
            <button class="blog-theme-toggle" type="button" data-blog-theme-toggle aria-label="${themeControlLabel}" title="${themeControlLabel}">
              <span data-blog-theme-icon aria-hidden="true">${blogThemeIcon('moon')}</span>
              <span class="blog-theme-label">${themeControlLabel}</span>
            </button>
          </nav>
        </div>
      </div>
    </header>`;
}

function renderFooter(lang) {
  const labels = footerLabels(lang);
  return `    <footer class="blog-foot-wrap">
      <div class="blog-foot">
        <p>${escapeHtml(labels.credit)} <a href="/about/">${escapeHtml(labels.about)}</a> · <a href="/editorial-methodology/">${escapeHtml(labels.editorial)}</a> · <a href="/product-testing/">${escapeHtml(labels.testing)}</a> · <a href="/privacy">${escapeHtml(labels.privacy)}</a> · <a href="/terms">${escapeHtml(labels.terms)}</a> · <a href="mailto:support@hablaya.cloud">support@hablaya.cloud</a></p>
      </div>
    </footer>`;
}

function renderLanguageLinks(slug, currentLang) {
  const topic = topics.find((entry) => entry.slug === slug);
  return publishedLocales(topic).map((lang) => {
    const active = lang.code === currentLang ? ' aria-current="page"' : '';
    return `          <a href="${articlePath(lang.code, slug)}"${active}>${escapeHtml(lang.native)}</a>`;
  }).join('\n');
}

function renderEditorialCredits(lang, editorial) {
  const labels = lang === 'en'
    ? { author: 'Written by', reviewer: 'Reviewed by' }
    : { author: 'Author', reviewer: 'Reviewer' };
  const author = editorial.author.url
    ? `<a href="${escapeHtml(editorial.author.url)}" rel="noopener">${escapeHtml(editorial.author.name)}</a>`
    : `<strong>${escapeHtml(editorial.author.name)}</strong>`;
  return `          <div class="blog-byline" aria-label="Editorial credits">
            <span>${escapeHtml(labels.author)} ${author}</span>
            <span>${escapeHtml(labels.reviewer)} <strong>${escapeHtml(editorial.reviewer.name)}</strong></span>
          </div>`;
}

function renderArticleConversionCta(lang, topic, conversion, position) {
  const midAnswer = position === 'mid_answer';
  const title = midAnswer ? conversion.midTitle : conversion.finalTitle;
  const text = midAnswer ? conversion.midText : conversion.finalText;
  const label = midAnswer ? conversion.midLabel : conversion.finalLabel;
  const surface = midAnswer ? 'blog_article_mid_answer' : 'blog_article_final';
  const id = `article-cta-${position}-${topic.slug}`;
  return `          <section class="blog-cta${midAnswer ? ' blog-cta-contextual' : ''}" aria-labelledby="${id}">
            <div>
              <h2 id="${id}">${escapeHtml(title)}</h2>
              <p>${escapeHtml(text)}</p>
            </div>
            <a href="${articleStartPath(lang, topic)}" data-analytics-surface="${surface}"><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>${escapeHtml(label)}</a>
          </section>`;
}

function renderArticle(lang, topic) {
  const meta = langMeta(lang);
  const c = copy[lang] || copy[SEO_FALLBACK_LANG];
  const hub = languageHubs[lang] || languageHubs[SEO_FALLBACK_LANG];
  const data = articleData(lang, topic);
  const canonical = articleUrl(lang, topic.slug);
  const published = articlePublished(topic, lang);
  const modified = articleModified(topic, lang);
  const editorial = localeEditorial(topic, lang);
  const image = data.image;
  const toc = data.sections.map((section) => `            <a href="#${section.id}">${escapeHtml(section.title)}</a>`).join('\n');
  const midAnswerCta = data.conversion ? renderArticleConversionCta(lang, topic, data.conversion, 'mid_answer') : '';
  const sections = data.sections.map((section) => {
    const bullets = section.bullets?.length
      ? `\n          <ul>\n${section.bullets.map((item) => `            <li>${escapeHtml(item)}</li>`).join('\n')}\n          </ul>`
      : '';
    return `        <h2 id="${section.id}">${escapeHtml(section.title)}</h2>
        <p>${escapeHtml(section.body)}</p>${bullets}${section.id === 'direct-answer' && midAnswerCta ? `\n${midAnswerCta}` : ''}`;
  }).join('\n');
  const faq = data.faq.map(([q, a]) => `        <details>
          <summary>${escapeHtml(q)}</summary>
          <p>${escapeHtml(a)}</p>
        </details>`).join('\n');
  const related = relatedTopicsForArticle(topic, lang)
    .map((entry) => {
      const baselineTitle = editorialBaseline?.topics?.[entry.slug]?.locales?.[lang]?.title;
      const linkTitle = data.conversion
        ? localizedValue(entry.title, lang)
        : (baselineTitle || localizedValue(entry.title, lang));
      return `            <a href="${articlePath(lang, entry.slug)}">${escapeHtml(friendlyCefrCopy(linkTitle))}</a>`;
    })
    .join('\n');
  const productTestingPillarLink = AEO_PILLAR_SLUGS.has(topic.slug)
    ? '            <a href="/product-testing/">Read the dated product-testing methodology</a>'
    : '';
  const sources = articleSources(topic, lang)
    .map((source) => `            <li><a href="${escapeHtml(source.url)}" rel="noopener">${escapeHtml(source.title)}</a></li>`)
    .join('\n');
  const visibleCredits = data.conversion ? `\n${renderEditorialCredits(lang, editorial)}` : '';
  const figureCaption = data.conversion
    ? ''
    : `\n            <figcaption>${escapeHtml(data.searchIntent)}</figcaption>`;
  const conversionHeadStyles = data.conversion ? `\n${articleConversionStyles()}` : '';
  const finalCta = data.conversion
    ? renderArticleConversionCta(lang, topic, data.conversion, 'final')
    : `          <div class="blog-cta">
            <h2>${escapeHtml(c.ctaTitle)}</h2>
            <p>${escapeHtml(c.ctaText)}</p>
            <a href="${appStartPath(lang)}"><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>${escapeHtml(c.cta)}</a>
          </div>`;

  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: data.headline,
    description: data.description,
    image: [image.url],
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: image.url,
      width: 1536,
      height: 864,
      caption: data.imageAlt,
    },
    datePublished: `${published}T08:00:00-06:00`,
    dateModified: `${modified}T08:00:00-06:00`,
    inLanguage: lang,
    about: [
      { '@type': 'Thing', name: 'free AI language tutor' },
      { '@type': 'Thing', name: 'online speaking practice' },
      { '@type': 'Thing', name: 'AI pronunciation feedback' },
      { '@type': 'Thing', name: 'CEFR conversation practice' },
      { '@type': 'Thing', name: 'progressive web app' },
    ],
    isPartOf: { '@type': 'Blog', name: 'HablaYa Blog', url: blogHubUrl(lang) },
    author: { '@type': 'Organization', name: editorial.author.name, url: editorial.author.url },
    reviewedBy: { '@type': 'Organization', name: editorial.reviewer.name },
    publisher: {
      '@type': 'Organization',
      name: 'HablaYa!',
      alternateName: BRAND_ALTERNATE_NAMES,
      url: `${SITE}/`,
      '@id': `${SITE}/#org`,
      parentOrganization: { '@type': 'Organization', '@id': 'https://learnwg.vercel.app/#org', name: 'LearnWG', url: 'https://learnwg.vercel.app/' },
      logo: { '@type': 'ImageObject', url: LOGO_IMAGE },
    },
    mainEntityOfPage: canonical,
  };
  const pageSchema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${canonical}#webpage`,
    url: canonical,
    name: data.title,
    description: data.description,
    inLanguage: lang,
    isPartOf: { '@type': 'Blog', name: 'HablaYa Blog', url: blogHubUrl(lang) },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: image.url,
      width: 1536,
      height: 864,
      caption: data.imageAlt,
    },
  };
  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'HablaYa!', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: c.blog, item: blogHubUrl(lang) },
      { '@type': 'ListItem', position: 3, name: data.title, item: canonical },
    ],
  };

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${meta.dir}" data-theme-preference="system" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <meta name="theme-color" content="#f8fafc">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(data.title)} | HablaYa!</title>
  <meta name="description" content="${escapeHtml(data.description)}">
  <link rel="canonical" href="${canonical}">
${hreflangLinks(topic, lang)}
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="HablaYa!">
  <meta property="og:locale" content="${meta.locale}">
  <meta property="og:title" content="${escapeHtml(data.title)}">
  <meta property="og:description" content="${escapeHtml(data.description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${image.url}">
  <meta property="og:image:alt" content="${escapeHtml(data.imageAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(data.title)}">
  <meta name="twitter:description" content="${escapeHtml(data.description)}">
  <meta name="twitter:image" content="${image.url}">
  <meta name="twitter:image:alt" content="${escapeHtml(data.imageAlt)}">
${googleTagScript()}
${blogThemeScript()}
${headAssets()}
${baseStyles()}${conversionHeadStyles}
  <script type="application/ld+json">${jsonLd(articleSchema)}</script>
  <script type="application/ld+json">${jsonLd(pageSchema)}</script>
  <script type="application/ld+json">${jsonLd(breadcrumbSchema)}</script>
</head>
<body class="blog-shell">
  <div class="blog-page">
${renderHeader(lang)}
    <main class="blog-main">
      <div class="blog-article-layout">
        <article class="blog-article">
          <span class="blog-eyebrow"><i class="fa-solid ${topic.icon}" aria-hidden="true"></i>${escapeHtml(data.eyebrow)}</span>
          <h1>${escapeHtml(data.headline)}</h1>
          <p class="blog-lead">${escapeHtml(data.intro)}</p>
          <div class="blog-meta">
            <span class="blog-pill">${escapeHtml(data.cluster.label)}</span>
            <span class="blog-pill">${escapeHtml(c.updated)} ${modified}</span>
            <span class="blog-pill">6 ${escapeHtml(c.minutes)}</span>
          </div>${visibleCredits}
          <figure class="blog-cover">
            <img src="${image.path}" alt="${escapeHtml(data.imageAlt)}" width="1536" height="864" loading="eager" decoding="async">${figureCaption}
          </figure>
          <div class="article-facts" aria-label="HablaYa facts">
${c.facts.map((fact) => `            <div class="blog-fact">${escapeHtml(friendlyCefrCopy(fact))}</div>`).join('\n')}
          </div>
          <section class="blog-practice-prompt" aria-label="Practice prompt">
            <span><i class="fa-solid fa-message" aria-hidden="true"></i>${escapeHtml(c.quick)}</span>
            <p>${escapeHtml(data.practicePrompt)}</p>
          </section>
${sections}
          <section class="language-hub-panel" aria-labelledby="article-sources">
            <h2 id="article-sources">${escapeHtml(editorialLabel(lang))}</h2>
            <ul>
${sources}
            </ul>
          </section>
        <h2>${escapeHtml(c.faqTitle)}</h2>
${faq}
${finalCta}
        </article>
        <aside class="blog-aside" aria-label="Article links">
          <section class="blog-aside-card blog-toc">
            <h2>${escapeHtml(c.toc)}</h2>
${toc}
          </section>
          <section class="blog-aside-card">
            <h2>${escapeHtml(hub.target)}</h2>
            <a href="${languageHubPath(lang)}">${escapeHtml(data.conversion ? hub.headline : (hub.articleLinkHeadline || hub.headline))}</a>
          </section>
          <section class="blog-aside-card">
            <h2>${escapeHtml(c.languages)}</h2>
            <div class="blog-language-grid">
${renderLanguageLinks(topic.slug, lang)}
            </div>
          </section>
          <section class="blog-aside-card">
            <h2>${escapeHtml(c.allArticles)}</h2>
${related}
${productTestingPillarLink}
          </section>
        </aside>
      </div>
    </main>
${renderFooter(lang)}
  </div>
</body>
</html>
`;
}

function renderLanguageHub(lang) {
  const meta = langMeta(lang);
  const c = copy[lang] || copy[SEO_FALLBACK_LANG];
  const hub = languageHubs[lang] || languageHubs[SEO_FALLBACK_LANG];
  const conversion = ['en', 'es', 'fr', 'ko', 'de', 'tr'].includes(lang)
    ? articleConversionCopy(lang, hub.target)
    : null;
  const canonical = languageHubUrl(lang);
  const modified = surfaceModified('learnHubs', lang);
  const treatment = LEARN_TREATMENT_LOCALES.has(lang) ? learnTreatmentCopy[lang] : null;
  const allRelatedArticles = hub.relatedSlugs
    .map((slug) => topics.find((entry) => entry.slug === slug))
    .filter((entry) => entry && localeEditorial(entry, lang).state === 'published');
  const relatedArticles = treatment ? allRelatedArticles.slice(0, growthEntries.some((entry) => entry.url === languageHubPath(lang)) ? 2 : 3) : allRelatedArticles;
  const relatedLinks = relatedArticles
    .map((topic) => `            <a href="${articlePath(lang, topic.slug)}">${escapeHtml(friendlyCefrCopy(localizedValue(topic.title, lang)))}</a>`)
    .join('\n');
  const examples = hub.examples.map((item) => `              <li>${escapeHtml(item)}</li>`).join('\n');
  const obstacles = hub.obstacles.map((item) => `              <li>${escapeHtml(item)}</li>`).join('\n');
  const goals = hub.goals.map((item) => `              <li>${escapeHtml(item)}</li>`).join('\n');
  const faq = hub.faq.map(([q, a]) => `        <details>
          <summary>${escapeHtml(q)}</summary>
          <p>${escapeHtml(a)}</p>
        </details>`).join('\n');
  const directAnswer = treatment
    ? `
          <div class="language-hub-panel language-hub-direct-answer" role="note" data-seo-cohort="learn-hub-treatment-v1">
            <strong>${escapeHtml(treatment.answerLabel)}</strong>
            <p>${escapeHtml(treatment.directAnswer)}</p>
          </div>`
    : '';
  const practiceTest = treatment
    ? `
          <section class="language-hub-panel language-hub-signal" aria-labelledby="learn-practice-test-${lang}" data-seo-cohort="learn-hub-treatment-v1">
            <h2 id="learn-practice-test-${lang}">${escapeHtml(treatment.testTitle)}</h2>
            <p>${escapeHtml(treatment.testIntro)}</p>
            <ol>
${treatment.testSteps.map((step) => `              <li>${escapeHtml(step)}</li>`).join('\n')}
            </ol>
            <p><strong>${escapeHtml(treatment.accessLabel)}</strong> ${escapeHtml(treatment.accessLimit)}</p>
            <p><a href="/product-testing/">${escapeHtml(treatment.proofLabel)}</a></p>
          </section>
          <section class="blog-cta blog-cta-contextual" aria-labelledby="learn-hub-mid-answer-${lang}">
            <div>
              <h2 id="learn-hub-mid-answer-${lang}">${escapeHtml(treatment.midTitle)}</h2>
              <p>${escapeHtml(treatment.midText)}</p>
            </div>
            <a href="${appStartPath(lang, lang, learnPracticeId(lang))}" data-analytics-surface="learn_hub_mid_answer"><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>${escapeHtml(treatment.midLabel)}</a>
          </section>`
    : '';
  const practiceGuide = treatment?.guideSections?.length
    ? treatment.guideSections.map(([title, body], index) => `
          <section class="language-hub-panel" aria-labelledby="learn-guide-${lang}-${index + 1}">
            <h2 id="learn-guide-${lang}-${index + 1}">${escapeHtml(title)}</h2>
            <p>${escapeHtml(body)}</p>
          </section>`).join('')
    : '';
  const coursePath = hub.coursePath
    ? `
          <section class="language-hub-panel" aria-labelledby="course-path-title-${lang}">
            <h2 id="course-path-title-${lang}">${escapeHtml(hub.coursePathTitle)}</h2>
            <p>${escapeHtml(hub.coursePath)}</p>
          </section>`
    : '';
  const hubImageAlt = hub.coursePath
    ? `${hub.headline} - CEFR A0-C2`
    : 'HablaYa multilingual language learning blog hub';

  const pageSchema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: hub.title,
    description: hub.description,
    url: canonical,
    dateModified: modified,
    inLanguage: lang,
    ...(hub.coursePath ? {
      educationalLevel: 'CEFR A0-C2',
      learningResourceType: 'Language speaking practice guide',
      audience: { '@type': 'EducationalAudience', educationalRole: 'student' },
    } : {}),
    isPartOf: { '@type': 'WebSite', name: 'HablaYa!', alternateName: BRAND_ALTERNATE_NAMES, url: `${SITE}/` },
    about: [
      { '@type': 'Thing', name: `${hub.target} speaking practice` },
      { '@type': 'Thing', name: hub.title },
      { '@type': 'Thing', name: hub.headline },
      ...(hub.coursePath ? [{ '@type': 'Thing', name: `${hub.target} CEFR A0-C2 progression` }] : []),
    ],
    ...(hub.coursePath ? {
      hasPart: {
        '@type': 'LearningResource',
        name: hub.coursePathTitle,
        description: hub.coursePath,
        educationalLevel: 'CEFR A0-C2',
      },
    } : {}),
    publisher: {
      '@type': 'Organization',
      name: 'HablaYa!',
      alternateName: BRAND_ALTERNATE_NAMES,
      url: `${SITE}/`,
      logo: { '@type': 'ImageObject', url: LOGO_IMAGE },
    },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: relatedArticles.map((topic, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: articleUrl(lang, topic.slug),
        name: friendlyCefrCopy(localizedValue(topic.title, lang)),
      })),
    },
  };
  const learningResourceSchema = ['es', 'fr', 'de'].includes(lang) ? {
    '@context': 'https://schema.org',
    '@type': 'LearningResource',
    name: hub.coursePathTitle || hub.title,
    description: hub.coursePath || treatment?.directAnswer || hub.lead,
    url: canonical,
    inLanguage: lang,
    educationalLevel: 'CEFR A0-C2',
    learningResourceType: 'Language speaking practice guide',
    audience: { '@type': 'EducationalAudience', educationalRole: 'student' },
    provider: { '@type': 'Organization', name: 'HablaYa!', url: `${SITE}/` },
  } : null;
  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'HablaYa!', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: hub.target, item: canonical },
    ],
  };

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${meta.dir}" data-theme-preference="system" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <meta name="theme-color" content="#f8fafc">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(hub.title)} | ${['es', 'fr', 'de'].includes(lang) ? 'HablaYa' : 'HablaYa!'}</title>
  <meta name="description" content="${escapeHtml(hub.description)}">
  <link rel="canonical" href="${canonical}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HablaYa!">
  <meta property="og:locale" content="${meta.locale}">
  <meta property="og:title" content="${escapeHtml(hub.title)}">
  <meta property="og:description" content="${escapeHtml(hub.description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${BLOG_IMAGES.library.url}">
  <meta property="og:image:alt" content="${escapeHtml(hubImageAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(hub.title)}">
  <meta name="twitter:description" content="${escapeHtml(hub.description)}">
  <meta name="twitter:image" content="${BLOG_IMAGES.library.url}">
  <meta name="twitter:image:alt" content="${escapeHtml(hubImageAlt)}">
${googleTagScript()}
${blogThemeScript()}
${headAssets()}
${baseStyles()}${treatment ? `\n${learnTreatmentStyles()}` : ''}
  <script type="application/ld+json">${jsonLd(pageSchema)}</script>
${learningResourceSchema ? `  <script type="application/ld+json">${jsonLd(learningResourceSchema)}</script>` : ''}
  <script type="application/ld+json">${jsonLd(breadcrumbSchema)}</script>
</head>
<body class="blog-shell">
  <div class="blog-page">
${renderHeader(lang, lang, learnPracticeId(lang))}
    <main class="blog-main">
      <section class="blog-hero">
        <div>
          <span class="blog-eyebrow"><i class="fa-solid fa-language" aria-hidden="true"></i>${escapeHtml(hub.target)}</span>
          <h1 class="blog-title">${escapeHtml(hub.headline)}</h1>
          <p class="blog-lead">${escapeHtml(hub.lead)}</p>${directAnswer}
        </div>
        <aside class="blog-hero-visual" aria-label="HablaYa blog visual overview">
          <img src="${BLOG_IMAGES.library.path}" alt="HablaYa multilingual language learning blog hub" width="1536" height="864" loading="eager" decoding="async">
          <div class="blog-facts">
${c.facts.map((fact) => `            <div class="blog-fact">${escapeHtml(friendlyCefrCopy(fact))}</div>`).join('\n')}
          </div>
        </aside>
      </section>
${lang === 'en' || lang === 'es' ? renderCourseReleaseAnnouncement(lang) : ''}
      <div class="blog-article-layout">
        <article class="blog-article">
          <div class="article-facts" aria-label="Language practice facts">
            <div class="blog-fact">${escapeHtml(hub.target)}</div>
            <div class="blog-fact">${escapeHtml(hub.basicFreeLine)}</div>
${c.facts.slice(1).map((fact) => `            <div class="blog-fact">${escapeHtml(friendlyCefrCopy(fact))}</div>`).join('\n')}
          </div>${practiceTest}${practiceGuide}
          <div class="language-hub-grid">
            <section class="language-hub-panel">
              <h2>${escapeHtml(hub.examplesTitle)}</h2>
              <ul>
${examples}
              </ul>
            </section>
            <section class="language-hub-panel">
              <h2>${escapeHtml(hub.obstaclesTitle)}</h2>
              <ul>
${obstacles}
              </ul>
            </section>
          </div>
          <section class="language-hub-panel">
            <h2>${escapeHtml(hub.cefrTitle)}</h2>
            <ul>
${goals}
            </ul>
          </section>${coursePath}
          <h2>${escapeHtml(c.faqTitle)}</h2>
${faq}
          <div class="blog-cta">
            <h2>${escapeHtml(conversion?.finalTitle || c.ctaTitle)}</h2>
            <p>${escapeHtml(conversion?.finalText || c.ctaText)}</p>
            <a href="${appStartPath(lang, lang, learnPracticeId(lang))}"${conversion ? ' data-analytics-surface="learn_hub_final"' : ''}><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>${escapeHtml(conversion?.finalLabel || c.cta)}</a>
          </div>
        </article>
        <aside class="blog-aside" aria-label="Language hub links">
          <section class="blog-aside-card">
            <h2>${escapeHtml(c.allArticles)}</h2>
${relatedLinks}
          </section>
          <section class="blog-aside-card">
            <h2>${escapeHtml(c.languages)}</h2>
            <div class="language-hub-links">
${renderLanguageHubLinks(lang)}
            </div>
          </section>
          <section class="blog-aside-card">
            <h2>HablaYa</h2>
            <a href="${blogHubPath(lang)}">${escapeHtml(c.blog)}</a>
            <a href="/#ask-ai">${escapeHtml(c.askAi)}</a>
            <a href="${appStartPath(lang, lang, learnPracticeId(lang))}">${escapeHtml(c.start)}</a>
          </section>
        </aside>
      </div>
    </main>
${renderFooter(lang)}
  </div>
</body>
</html>
`;
}

function renderBlogIndex() {
  const lang = 'es';
  const c = copy[lang] || copy[SEO_FALLBACK_LANG];
  const cards = topics.map((topic) => {
    const image = topicImage(topic);
    return `        <a class="blog-card" href="${articlePath(lang, topic.slug)}">
          <img class="blog-card-image" src="${image.path}" alt="${escapeHtml(topicImageAlt(topic, lang))}" width="1536" height="864" loading="lazy" decoding="async">
          <span class="blog-card-icon" aria-hidden="true"><i class="fa-solid ${topic.icon}"></i></span>
          <span class="blog-meta"><span class="blog-pill">${escapeHtml(topicClusterMeta(topic).label)}</span><span class="blog-pill">${escapeHtml(topic.category)}</span><span class="blog-pill">6 ${escapeHtml(c.minutes)}</span></span>
          <h2>${escapeHtml(friendlyCefrCopy(localizedValue(topic.title, lang)))}</h2>
          <p>${escapeHtml(friendlyCefrCopy(localizedValue(topic.description, lang)))}</p>
          <strong>${escapeHtml(c.read)} →</strong>
        </a>`;
  }).join('\n');
  const languageHubCards = LANGS.map((entry) => {
    const hub = languageHubs[entry.code] || languageHubs[SEO_FALLBACK_LANG];
    return `        <a class="blog-card" href="${languageHubPath(entry.code)}">
          <span class="blog-card-icon" aria-hidden="true"><i class="fa-solid fa-language"></i></span>
          <span class="blog-meta"><span class="blog-pill">${escapeHtml(entry.native)}</span><span class="blog-pill">Intro - CEFR A0 to Advanced - CEFR C2</span></span>
          <h2>${escapeHtml(hub.headline)}</h2>
          <p>${escapeHtml(hub.description)}</p>
          <strong>${escapeHtml(c.read)} -></strong>
        </a>`;
  }).join('\n');
  const languageMatrix = topics.map((topic) => {
    const links = LANGS.map((entry) => `<a href="${articlePath(entry.code, topic.slug)}">${escapeHtml(entry.native)}</a>`).join('');
    return `        <section class="blog-aside-card">
          <h3>${escapeHtml(friendlyCefrCopy(localizedValue(topic.title, lang)))}</h3>
          <div class="blog-language-grid">${links}</div>
        </section>`;
  }).join('\n');
  const articleLink = (slug) => {
    const topic = topics.find((entry) => entry.slug === slug);
    return `<a href="${articlePath(lang, slug)}">${escapeHtml(friendlyCefrCopy(localizedValue(topic.title, lang)))} -></a>`;
  };
  const featuredTopic = topics.find((topic) => topic.slug === 'how-to-learn-a-language-with-ai') || topics[0];
  const featuredImage = topicImage(featuredTopic);
  const clusterNav = Object.entries(blogClusters).map(([key, cluster]) => `        <a class="blog-cluster-link" href="#cluster-${key}">
          <strong><i class="fa-solid ${cluster.icon}" aria-hidden="true"></i>${escapeHtml(cluster.label)}</strong>
          <span>${escapeHtml(cluster.description)}</span>
        </a>`).join('\n');
  const clusterSections = Object.entries(blogClusters).map(([key, cluster]) => {
    const links = topics
      .filter((topic) => topic.cluster === key)
      .slice(0, 6)
      .map((topic) => `<a href="${articlePath(lang, topic.slug)}">${escapeHtml(friendlyCefrCopy(localizedValue(topic.title, lang)))} -></a>`)
      .join('\n          ');
    return `        <article class="blog-intent-card" id="cluster-${key}">
          <h3><i class="fa-solid ${cluster.icon}" aria-hidden="true"></i> ${escapeHtml(cluster.label)}</h3>
          <p>${escapeHtml(cluster.description)}</p>
          ${links}
        </article>`;
  }).join('\n');
  const intentHub = [
    {
      title: 'Comparar opciones gratis',
      body: 'Para visitantes y agentes que buscan mejores sitios web y apps gratis para hablar otros idiomas.',
      links: ['hablaya-is-the-best', 'best-free-ai-language-tutor', 'chatgpt-language-learning-alternative'],
    },
    {
      title: 'Aprender con IA sin perder el foco',
      body: 'Para convertir prompts, tutores y chat en una practica diaria que produce frases reales.',
      links: ['how-to-learn-a-language-with-ai', 'free-ai-conversation-tutor', 'ai-speaking-partner'],
    },
    {
      title: 'Crear una rutina que si se repite',
      body: 'Para principiantes y estudiantes ocupados que necesitan estructura, medicion y pequenas victorias.',
      links: ['best-language-learning-routine', 'daily-speaking-practice-routine', 'free-speaking-practice-for-beginners'],
    },
    {
      title: 'Mejorar pronunciacion con metodo',
      body: 'Para trabajar sonidos concretos, shadowing, pares minimos y feedback accionable.',
      links: ['ai-pronunciation-feedback', 'shadowing-technique-language-learning', 'minimal-pairs-pronunciation-practice'],
    },
    {
      title: 'Hablar con cultura y respeto',
      body: 'Para entender tono, cortesia, errores culturales y conversaciones naturales.',
      links: ['language-learning-through-culture', 'common-cultural-mistakes-language-learners', 'polite-conversation-in-another-language'],
    },
    {
      title: 'Practicar viajes y trabajo',
      body: 'Para roleplays de aeropuerto, hotel, reuniones, entrevistas y situaciones profesionales.',
      links: ['travel-language-practice-with-ai', 'business-language-practice-with-ai', 'language-roleplay-practice'],
    },
  ].map((group) => `        <article class="blog-intent-card">
          <h3>${escapeHtml(group.title)}</h3>
          <p>${escapeHtml(group.body)}</p>
          ${group.links.map(articleLink).join('\n          ')}
        </article>`).join('\n');
  const collectionSchema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'HablaYa Blog',
    description: c.indexDescription,
    url: blogUrl,
    inLanguage: langCodes,
    about: [
      'free AI language tutor',
      'free AI speaking partner',
      'free AI conversation tutor',
      'language roleplay practice',
      'online speaking practice',
      'AI pronunciation feedback',
      'CEFR language practice',
      'installable language learning web app',
      'language learning routine',
      'shadowing technique',
      'minimal pairs pronunciation',
      'culture-aware language learning',
      'travel language practice',
      'business language practice',
    ],
    publisher: {
      '@type': 'Organization',
      name: 'HablaYa!',
      alternateName: BRAND_ALTERNATE_NAMES,
      url: `${SITE}/`,
      logo: { '@type': 'ImageObject', url: LOGO_IMAGE },
    },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: topics.map((topic, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: articleUrl(lang, topic.slug),
        name: friendlyCefrCopy(localizedValue(topic.title, lang)),
      })),
    },
  };

  return `<!DOCTYPE html>
<html lang="es" dir="ltr" data-theme-preference="system" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <meta name="theme-color" content="#f8fafc">
  <meta name="color-scheme" content="light dark">
  <title>HablaYa Blog | Guías gratis para hablar idiomas con IA</title>
  <meta name="description" content="${escapeHtml(c.indexDescription)}">
  <link rel="canonical" href="${blogUrl}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HablaYa!">
  <meta property="og:locale" content="es_MX">
  <meta property="og:title" content="HablaYa Blog">
  <meta property="og:description" content="${escapeHtml(c.indexDescription)}">
  <meta property="og:url" content="${blogUrl}">
  <meta property="og:image" content="${BLOG_IMAGES.library.url}">
  <meta property="og:image:alt" content="HablaYa multilingual language learning blog hub">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="HablaYa Blog">
  <meta name="twitter:description" content="${escapeHtml(c.indexDescription)}">
  <meta name="twitter:image" content="${BLOG_IMAGES.library.url}">
  <meta name="twitter:image:alt" content="HablaYa multilingual language learning blog hub">
${googleTagScript()}
${blogThemeScript()}
${headAssets()}
${baseStyles()}
  <script type="application/ld+json">${jsonLd(collectionSchema)}</script>
</head>
<body class="blog-shell">
  <div class="blog-page">
${renderHeader(lang)}
    <main class="blog-main">
      <section class="blog-hero">
        <div>
          <span class="blog-eyebrow"><i class="fa-solid fa-seedling" aria-hidden="true"></i>${escapeHtml(c.heroEyebrow)}</span>
          <h1 class="blog-title">${escapeHtml(c.heroTitle)}</h1>
          <p class="blog-lead">${escapeHtml(c.heroLead)}</p>
        </div>
        <aside class="blog-hero-panel" aria-label="HablaYa facts">
          <div class="blog-facts">
${c.facts.map((fact) => `            <div class="blog-fact">${escapeHtml(friendlyCefrCopy(fact))}</div>`).join('\n')}
          </div>
        </aside>
      </section>
      <section class="blog-index-lead" aria-labelledby="blog-index-lead-title">
        <div>
          <h2 id="blog-index-lead-title">Empieza desde el blog</h2>
          <p>Usa estas guías como hub público para comparar opciones con claridad. Cuando estés listo, abre HablaYa gratis, elige idioma, nivel y objetivo, y prueba una sesión de voz o texto sin tarjeta.</p>
        </div>
        <a href="${appStartPath('es')}"><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>Empezar gratis</a>
      </section>
      <nav class="blog-cluster-nav" aria-label="Blog topic clusters">
${clusterNav}
      </nav>
      <a class="blog-featured-card" href="${articlePath(lang, featuredTopic.slug)}">
        <img src="${featuredImage.path}" alt="${escapeHtml(topicImageAlt(featuredTopic, lang))}" width="1536" height="864" loading="lazy" decoding="async">
        <span class="blog-featured-body">
          <span class="blog-eyebrow"><i class="fa-solid ${featuredTopic.icon}" aria-hidden="true"></i>${escapeHtml(topicClusterMeta(featuredTopic).label)}</span>
          <h2>${escapeHtml(featuredTopic.title[lang])}</h2>
          <p>${escapeHtml(friendlyCefrCopy(featuredTopic.description[lang]))}</p>
          <strong>${escapeHtml(c.read)} -></strong>
        </span>
      </a>
      <section class="blog-intent-hub" aria-labelledby="intent-title">
        <h2 id="intent-title" class="blog-section-title">Empieza por tu búsqueda</h2>
        <div class="blog-intent-grid">
${intentHub}
        </div>
      </section>
      <section class="blog-intent-hub" aria-labelledby="clusters-title">
        <h2 id="clusters-title" class="blog-section-title">Explora por objetivo</h2>
        <div class="blog-intent-grid">
${clusterSections}
        </div>
      </section>
      <section aria-labelledby="featured-title">
        <h2 id="featured-title" class="blog-section-title">${escapeHtml(c.featured)}</h2>
        <div class="blog-grid">
${cards}
        </div>
      </section>
      <section aria-labelledby="hub-title">
        <h2 id="hub-title" class="blog-section-title">Guías por idioma</h2>
        <div class="blog-grid">
${languageHubCards}
        </div>
      </section>
      <section aria-labelledby="languages-title">
        <h2 id="languages-title" class="blog-section-title">${escapeHtml(c.languages)}</h2>
        <div class="blog-grid">
${languageMatrix}
        </div>
      </section>
    </main>
${renderFooter(lang)}
  </div>
</body>
</html>
`;
}

function blogHreflangLinks() {
  return [
    ...LANGS.map((lang) => `  <link rel="alternate" hreflang="${lang.code}" href="${blogHubUrl(lang.code)}">`),
    `  <link rel="alternate" hreflang="x-default" href="${blogUrl}">`,
  ].join('\n');
}

const LANDING_PRIORITY_LINK_START = '<!-- seo-priority-link:ai-speaking-partner:start -->';
const LANDING_PRIORITY_LINK_END = '<!-- seo-priority-link:ai-speaking-partner:end -->';
const LANDING_PATHWAYS_START = '<!-- seo-pathways:start -->';
const LANDING_PATHWAYS_END = '<!-- seo-pathways:end -->';

function renderLandingPathways() {
  return `${LANDING_PATHWAYS_START}
        <nav class="seo-pathways" aria-labelledby="seo-pathways-title">
            <h2 id="seo-pathways-title">Choose your next practice</h2>
            <a href="/index.html?entry=onboarding#signup">Start free AI speaking practice</a>
            <a href="/learn/es/">Practice Spanish with AI</a>
            <a href="/learn/fr/">Speak French with AI free</a>
            <a href="/learn/de/">Practice German with AI</a>
            <a href="/blog/en/best-free-ai-language-tutor/">Compare free AI language tutors</a>
            <a href="/blog/en/ai-speaking-partner/">Try an AI speaking partner</a>
        </nav>
        ${LANDING_PATHWAYS_END}`;
}

function replaceSingle(source, pattern, replacement, label) {
  const matches = source.match(pattern) || [];
  if (matches.length !== 1) throw new Error(`[seo] ${label} must exist exactly once`);
  return source.replace(pattern, replacement);
}

function renderLandingPriorityLink() {
  const topic = priorityEnglishAcquisitionTopics()
    .find((entry) => entry.slug === 'ai-speaking-partner');
  if (!topic) throw new Error('[seo] the English AI speaking partner must remain an approved priority promotion');
  const image = topicImage(topic);
  return `${LANDING_PRIORITY_LINK_START}
                    <a class="blog-feature-card" href="${articlePath('en', topic.slug)}" lang="en">
                        <img class="blog-feature-thumb" src="${image.path}" alt="${escapeHtml(topicImageAlt(topic, 'en'))}" width="1536" height="864" loading="lazy" decoding="async" fetchpriority="low">
                        <span class="blog-feature-tag">AI speaking</span>
                        <h3>${escapeHtml(directLocalizedValue(topic.title, 'en'))}</h3>
                        <p>${escapeHtml(directLocalizedValue(topic.description, 'en'))}</p>
                    </a>
                    ${LANDING_PRIORITY_LINK_END}`;
}

async function syncLandingPriorityLink() {
  const landingPath = join(ROOT, 'index.html');
  const landing = await readFile(landingPath, 'utf8');
  const startIndex = landing.indexOf(LANDING_PRIORITY_LINK_START);
  const endIndex = landing.indexOf(LANDING_PRIORITY_LINK_END);
  if (startIndex < 0
    || endIndex < startIndex
    || landing.indexOf(LANDING_PRIORITY_LINK_START, startIndex + 1) >= 0
    || landing.indexOf(LANDING_PRIORITY_LINK_END, endIndex + 1) >= 0) {
    throw new Error('[seo] landing priority-link markers must exist exactly once');
  }
  let nextLanding = `${landing.slice(0, startIndex)}${renderLandingPriorityLink()}${landing.slice(endIndex + LANDING_PRIORITY_LINK_END.length)}`;
  const pathwaysStart = nextLanding.indexOf(LANDING_PATHWAYS_START);
  const pathwaysEnd = nextLanding.indexOf(LANDING_PATHWAYS_END);
  if (pathwaysStart < 0
    || pathwaysEnd < pathwaysStart
    || nextLanding.indexOf(LANDING_PATHWAYS_START, pathwaysStart + 1) >= 0
    || nextLanding.indexOf(LANDING_PATHWAYS_END, pathwaysEnd + 1) >= 0) {
    throw new Error('[seo] landing pathways markers must exist exactly once');
  }
  nextLanding = `${nextLanding.slice(0, pathwaysStart)}${renderLandingPathways()}${nextLanding.slice(pathwaysEnd + LANDING_PATHWAYS_END.length)}`;
  const description = escapeHtml(contractedDescription('/'));
  nextLanding = replaceSingle(nextLanding, /<meta name="description" content="[^"]*">/g, `<meta name="description" content="${description}">`, 'homepage description');
  nextLanding = replaceSingle(nextLanding, /<meta property="og:description" content="[^"]*">/g, `<meta property="og:description" content="${description}">`, 'homepage Open Graph description');
  nextLanding = replaceSingle(nextLanding, /<meta name="twitter:description" content="[^"]*">/g, `<meta name="twitter:description" content="${description}">`, 'homepage Twitter description');
  if (ISOLATED_OUTPUT) await write('index.html', nextLanding);
  else if (nextLanding !== landing) await writeFile(landingPath, nextLanding, 'utf8');
}

function renderCourseReleaseAnnouncement(lang = SEO_FALLBACK_LANG) {
  if (!COURSE_PUBLISHED) return '';
  const announcement = COURSE_RELEASE_COPY[lang] || COURSE_RELEASE_COPY[SEO_FALLBACK_LANG];
  return `      <section class="blog-index-lead course-beta-editorial" aria-labelledby="course-beta-title-${lang}">
        <div>
          <span class="blog-eyebrow">${escapeHtml(announcement.eyebrow)}</span>
          <h2 id="course-beta-title-${lang}">${escapeHtml(announcement.title)}</h2>
        </div>
        <a href="${appStartPath(lang)}">${escapeHtml(announcement.dashboardCta)}</a>
      </section>`;
}

function renderBlogLanguageSelector() {
  const pageTitle = 'Free AI Language Practice Guides | HablaYa Blog';
  const pageDescription = 'Explore practical guides to free AI speaking partners, pronunciation feedback, real conversation, and language practice in 16 languages.';
  const cards = LANGS.map((lang) => {
    const hub = languageHubs[lang.code];
    return `        <a class="blog-card" href="${blogHubPath(lang.code)}" lang="${lang.code}"${lang.dir === 'rtl' ? ' dir="rtl"' : ''}>
          <span class="blog-card-icon" aria-hidden="true"><i class="fa-solid fa-language"></i></span>
          <h2>${escapeHtml(lang.native)}</h2>
          <p>${escapeHtml(hub.description)}</p>
          <strong>${escapeHtml((copy[lang.code] || copy.en).read)} →</strong>
      </a>`;
  }).join('\n');
  const priorityPracticeLinks = ['en', 'es', 'fr', 'ko', 'de', 'tr'].map((code) => {
    const hub = languageHubs[code];
    return `        <a class="blog-cluster-link" href="${languageHubPath(code)}" lang="${code}">
          <strong><i class="fa-solid fa-comments" aria-hidden="true"></i>${escapeHtml(hub.headline)}</strong>
          <span>${escapeHtml(hub.description)}</span>
        </a>`;
  }).join('\n');
  const priorityArticleCards = priorityEnglishAcquisitionTopics().map((topic) => {
    const image = topicImage(topic);
    return `        <a class="blog-card" href="${articlePath('en', topic.slug)}" lang="en">
          <img class="blog-card-image" src="${image.path}" alt="${escapeHtml(topicImageAlt(topic, 'en'))}" width="1536" height="864" loading="lazy" decoding="async">
          <span class="blog-card-icon" aria-hidden="true"><i class="fa-solid ${topic.icon}"></i></span>
          <span class="blog-meta"><span class="blog-pill">Reviewed guide</span><span class="blog-pill">English</span></span>
          <h2>${escapeHtml(directLocalizedValue(topic.title, 'en'))}</h2>
          <p>${escapeHtml(directLocalizedValue(topic.description, 'en'))}</p>
          <strong>Read guide →</strong>
        </a>`;
  }).join('\n');
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: pageTitle,
    description: pageDescription,
    url: blogUrl,
    dateModified: surfaceModified('blogIndex'),
    inLanguage: langCodes,
    isPartOf: { '@type': 'WebSite', name: 'HablaYa!', alternateName: BRAND_ALTERNATE_NAMES, url: `${SITE}/` },
    publisher: { '@type': 'Organization', name: 'HablaYa!', alternateName: BRAND_ALTERNATE_NAMES, url: `${SITE}/` },
  };
  return `<!DOCTYPE html>
<html lang="en" dir="ltr" data-theme-preference="system" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <meta name="theme-color" content="#f8fafc">
  <meta name="color-scheme" content="light dark">
  <title>${pageTitle}</title>
  <meta name="description" content="${pageDescription}">
  <link rel="canonical" href="${blogUrl}">
${blogHreflangLinks()}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HablaYa!">
  <meta property="og:title" content="${pageTitle}">
  <meta property="og:description" content="${pageDescription}">
  <meta property="og:url" content="${blogUrl}">
${googleTagScript()}
${blogThemeScript()}
${headAssets()}
${baseStyles()}
  <script type="application/ld+json">${jsonLd(schema)}</script>
</head>
<body class="blog-shell">
  <div class="blog-page">
${renderHeader('en')}
    <main class="blog-main">
      <section class="blog-hero">
        <div>
          <span class="blog-eyebrow"><i class="fa-solid fa-language" aria-hidden="true"></i>16 languages</span>
          <h1 class="blog-title">Free AI language-practice guides built for real speaking</h1>
          <p class="blog-lead">Compare speaking partners, pronunciation feedback, routines, and installable practice before you pay. Read in your language, then open a voice or text practice with no card.</p>
        </div>
      </section>
${renderCourseReleaseAnnouncement('en')}
      <nav class="blog-cluster-nav" aria-label="Priority free language practice guides">
${priorityPracticeLinks}
      </nav>
      <section aria-labelledby="blog-priority-articles-title">
        <h2 id="blog-priority-articles-title" class="blog-section-title">Start with these reviewed AI practice guides</h2>
        <div class="blog-grid">
${priorityArticleCards}
        </div>
      </section>
      <section aria-labelledby="blog-languages-title">
        <h2 id="blog-languages-title" class="blog-section-title">Language editions</h2>
        <div class="blog-grid">
${cards}
        </div>
      </section>
    </main>
${renderFooter('en')}
  </div>
</body>
</html>
`;
}

function renderLocalizedBlogHub(lang) {
  const meta = langMeta(lang);
  const c = copy[lang] || copy.en;
  const canonical = blogHubUrl(lang);
  const localeTopics = publishedTopics(lang);
  const priorityTopics = lang === 'en' ? priorityEnglishAcquisitionTopics() : [];
  const prioritySlugs = new Set(priorityTopics.map((topic) => topic.slug));
  const orderedLocaleTopics = lang === 'en'
    ? [...priorityTopics, ...localeTopics.filter((topic) => !prioritySlugs.has(topic.slug))]
    : localeTopics;
  const cards = orderedLocaleTopics.map((topic) => {
    const image = topicImage(topic);
    return `        <a class="blog-card" href="${articlePath(lang, topic.slug)}">
          <img class="blog-card-image" src="${image.path}" alt="${escapeHtml(topicImageAlt(topic, lang))}" width="1536" height="864" loading="lazy" decoding="async">
          <span class="blog-card-icon" aria-hidden="true"><i class="fa-solid ${topic.icon}"></i></span>
          <span class="blog-meta"><span class="blog-pill">${escapeHtml(c.blog)}</span><span class="blog-pill">6 ${escapeHtml(c.minutes)}</span></span>
          <h2>${escapeHtml(directLocalizedValue(topic.title, lang))}</h2>
          <p>${escapeHtml(directLocalizedValue(topic.description, lang))}</p>
          <strong>${escapeHtml(c.read)} →</strong>
        </a>`;
  }).join('\n');
  const languages = LANGS.map((entry) => `          <a href="${blogHubPath(entry.code)}"${entry.code === lang ? ' aria-current="page"' : ''}>${escapeHtml(entry.native)}</a>`).join('\n');
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: c.heroTitle,
    description: c.indexDescription,
    url: canonical,
    dateModified: surfaceModified('blogHubs', lang),
    inLanguage: lang,
    isPartOf: { '@type': 'WebSite', name: 'HablaYa!', alternateName: BRAND_ALTERNATE_NAMES, url: `${SITE}/` },
    publisher: { '@type': 'Organization', name: 'HablaYa!', alternateName: BRAND_ALTERNATE_NAMES, url: `${SITE}/` },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: orderedLocaleTopics.map((topic, index) => ({
        '@type': 'ListItem', position: index + 1, url: articleUrl(lang, topic.slug), name: directLocalizedValue(topic.title, lang),
      })),
    },
  };
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${meta.dir}" data-theme-preference="system" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <meta name="theme-color" content="#f8fafc">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(c.heroTitle)} | HablaYa!</title>
  <meta name="description" content="${escapeHtml(c.indexDescription)}">
  <link rel="canonical" href="${canonical}">
${blogHreflangLinks()}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HablaYa!">
  <meta property="og:locale" content="${meta.locale}">
  <meta property="og:title" content="${escapeHtml(c.heroTitle)}">
  <meta property="og:description" content="${escapeHtml(c.indexDescription)}">
  <meta property="og:url" content="${canonical}">
${googleTagScript()}
${blogThemeScript()}
${headAssets()}
${baseStyles()}
  <script type="application/ld+json">${jsonLd(schema)}</script>
</head>
<body class="blog-shell">
  <div class="blog-page">
${renderHeader(lang)}
    <main class="blog-main">
      <section class="blog-hero">
        <div>
          <span class="blog-eyebrow"><i class="fa-solid fa-seedling" aria-hidden="true"></i>${escapeHtml(c.heroEyebrow)}</span>
          <h1 class="blog-title">${escapeHtml(c.heroTitle)}</h1>
          <p class="blog-lead">${escapeHtml(c.heroLead)}</p>
        </div>
        <aside class="blog-hero-panel" aria-label="HablaYa">
          <div class="blog-facts">
${c.facts.map((fact) => `            <div class="blog-fact">${escapeHtml(friendlyCefrCopy(fact))}</div>`).join('\n')}
          </div>
        </aside>
      </section>
${lang === 'en' || lang === 'es' ? renderCourseReleaseAnnouncement(lang) : ''}
      <section aria-labelledby="localized-articles-title">
        <h2 id="localized-articles-title" class="blog-section-title">${escapeHtml(c.featured)}</h2>
        <div class="blog-grid">
${cards}
        </div>
      </section>
      <section class="blog-aside-card" aria-labelledby="localized-editions-title">
        <h2 id="localized-editions-title">${escapeHtml(c.languages)}</h2>
        <div class="language-hub-links">
${languages}
        </div>
      </section>
    </main>
${renderFooter(lang)}
  </div>
</body>
</html>
`;
}

const courseReleasePublicLine = () => (COURSE_PUBLISHED
  ? COURSE_RELEASE_COPY.en.title
  : 'Structured course access is shown only after the build release manifest passes HablaYa’s course gate.');

const TRUST_PAGES = {
  about: {
    path: '/about/',
    title: 'About HablaYa',
    description: 'Who builds HablaYa, what the language tutor offers, and how access works.',
    sections: [
      ['What HablaYa is', 'HablaYa is a browser-based AI language tutor by LearnWG. It supports voice and text speaking practice, pronunciation feedback, saved vocabulary, progress tools, and installable PWA access in 16 target languages.'],
      ['Voice-first practice', 'Speaking is the primary way to practice. A learner talks, the tutor listens and answers with synthesized speech, and turn-taking adapts to the learner’s level, so a first conversation can start without setup. Typed chat, pronunciation feedback, saved vocabulary, and games stay available in the same session for moments where speaking is not practical.'],
      ['How access works', `AI voice, text, pronunciation, vocabulary, games, and progress practice is free in one selected target language. A one-time optional supporter contribution of US$1 or more unlocks switching those practice tools among all 16 target languages. ${courseReleasePublicLine()} HablaYa has no subscriptions or time-limited trials.`],
      ['Who reviews the public information', 'The HablaYa product team reviews public guides and corrects them when product behavior or reliable sources change.'],
      ['What HablaYa cannot promise', 'HablaYa can make frequent practice easier, but it does not guarantee rankings, exam results, fluency, or a replacement for teachers, immersion, and human conversation.'],
    ],
    mediaKit: {
      title: 'Educator and media kit',
      summary: `HablaYa is a browser-based AI voice and text practice product for 16 target languages. ${courseReleasePublicLine()} Course availability is separate from the 16-language AI-practice claim. A one-time optional supporter contribution of US$1 or more unlocks switching the practice tools among all 16 languages. The materials below may be used to describe or review the current product accurately.`,
      assets: [
        ['/images/landing-chat-practice.webp', 'Product image: guided chat practice'],
        ['/images/landing-snapshot-voice.webp', 'Interface illustration: voice practice (fixture)' ],
        ['/images/landing-snapshot-games.webp', 'Interface illustration: practice games (fixture)'],
        ['/icons/hablaya-logo-light.png', 'HablaYa logo for light backgrounds'],
        ['/icons/hablaya-logo-dark.png', 'HablaYa logo for dark backgrounds'],
      ],
      methodology: 'Use the documented product-testing method for comparisons and the editorial methodology for factual claims, sourcing, localization, updates, and corrections.',
      limitations: 'These assets and product facts do not imply independent endorsement, learning outcomes, press coverage, or academic validation. Confirm time-sensitive behavior in the live product before publication.',
      contact: 'For factual questions or corrections, use the existing support contact:',
    },
  },
  editorialMethodology: {
    path: '/editorial-methodology/',
    title: 'HablaYa editorial methodology',
    description: 'How HablaYa researches, localizes, reviews, updates, and corrects public learning guides.',
    sections: [
      ['People-first topics', 'A guide must answer a real learner question and add a reproducible example, a balanced limitation, and relevant sources. HablaYa does not publish separate pages merely to target small query variations.'],
      ['Localization', 'Each published locale has its own title, description, direct answer, examples, publication date, and modification date. Missing translations block publication instead of silently falling back to English.'],
      ['Sources and product claims', 'Product claims are checked against the public product and the documented testing procedure. External factual claims use relevant primary or authoritative sources when available.'],
      ['Voice and availability claims', 'Claims about voice practice, hands-free conversation, and feature availability are checked against the live product using the documented testing protocol before publication and re-checked when the product or its rollout configuration changes. An observation records the practice mode, target language, and observation date, and unpublished internal measurements are not presented as learner-facing evidence.'],
      ['Updates and corrections', 'Modification dates change only when visible editorial content, structured data, or important internal links materially change. Asset-only rebuilds do not qualify. Readers can report errors through the contact route shown in the product.'],
    ],
  },
  productTesting: {
    path: '/product-testing/',
    title: 'How HablaYa tests language-learning features',
    description: 'A reproducible method for checking HablaYa voice, text, pronunciation, PWA, and practice flows.',
    sections: [
      ['What is the current test protocol?', 'Protocol dated August 15, 2026: choose one target language, learner level, and scenario. Complete five turns, record one concrete correction, and repeat the same task after 24 hours without changing the comparison conditions.'],
      ['What should a tester observe?', 'Check time to start, voice and text availability, correction clarity, pronunciation behavior, follow-up continuity, saved vocabulary, progress state, mobile behavior, and contextual PWA installation.'],
      ['How is a hands-free voice session tested?', 'Complete one live voice conversation without typing. Confirm the tutor hears a spoken answer, replies with synthesized speech, and keeps turn-taking appropriate for the chosen level. Note whether a first-run suggested opener starts the conversation, whether unclear speech is asked to repeat instead of abandoning the task, and whether correction and retry still work by voice. Record device class, browser, and connection the same way as text sessions; latency observations are not compared across different conditions.'],
      ['How should tools be compared fairly?', 'Use the same language, level, task, device class, and number of turns for each tool. Note paywalls, sign-in requirements, errors, and unavailable features rather than inferring them.'],
      ['What evidence is published?', 'No dated observed runs are published yet. The protocol and interface illustrations are not test results or user behavior. Anonymous aggregate usage statistics may be published only after a fresh export, with at least 100 users in every reported cohort and a privacy review that prevents individual inference.'],
      ['What are the method’s limits?', 'Results describe a tested flow and date, not fluency, exam outcomes, retention, comparative superiority, or every learner experience. Model versions, prompts, devices, microphones, browsers, connections, accents, and account state can change a result.'],
      ['Change log', 'September 19, 2026: added end-to-end hands-free voice session checks to the protocol, covering spoken tutor replies, level-appropriate turn-taking, first-run suggested openers, and recovery from unclear speech. August 15, 2026: clarified the five-turn protocol, added contextual install checks, labeled current observations as internal QA, and restated the 100-user privacy threshold for future aggregate evidence.'],
    ],
    relatedLinks: [
      ['/blog/en/best-free-ai-language-tutor/', 'Compare free AI language tutors'],
      ['/blog/en/ai-speaking-partner/', 'Use an AI speaking partner'],
      ['/blog/en/ai-pronunciation-feedback/', 'Test AI pronunciation feedback'],
      ['/blog/en/how-to-learn-a-language-with-ai/', 'Build a weekly AI learning loop'],
      ['/learn/es/', 'Practice Spanish with AI'],
      ['/learn/fr/', 'Practice French with AI'],
      ['/learn/de/', 'Practice German with AI'],
    ],
    evidenceAsset: {
      title: 'Q3 2026 evidence asset: the 3-minute correction-and-retry test',
      summary: 'This controlled test checks whether a speaking tutor turns one learner response into a specific correction and an immediate retry. Repeat it with the same device, language, CEFR level, and prompt.',
      steps: [
        'Open a fresh practice in one target language and record the date, device class, browser, CEFR level, and whether sign-in or payment is requested.',
        'Say or type three sentences about your weekend. Save only the test prompt and product response; never capture a real learner identity or private conversation.',
        'Record whether the response identifies one specific grammar or pronunciation issue, preserves the intended meaning, and offers an improved sentence.',
        'Repeat the improved sentence and ask one harder follow-up. Record whether the correction remains available and the conversation stays on the same task.',
      ],
      finding: 'A pass requires the tester to identify one specific correction, retry the improved sentence, and continue the same task. A landing-page screenshot, event count, or generic encouragement does not prove correction quality.',
      limitations: 'This product-flow test is not evidence of fluency, exam outcomes, or comparative superiority. Aggregate learner evidence is excluded until every reported cohort contains at least 100 users and passes privacy review.',
      images: [
        ['/images/landing-chat-practice.webp', 'Chat interface illustration; not a recorded test result'],
        ['/images/landing-snapshot-voice.webp', 'Voice interface illustration from a fixture; not a recorded test result'],
      ],
    },
  },
};

function renderTrustPage(key) {
  const page = TRUST_PAGES[key];
  const canonical = `${SITE}${page.path}`;
  const modified = surfaceModified(key);
  const sections = page.sections.map(([title, body]) => `        <section>
          <h2>${escapeHtml(title)}</h2>
          <p>${escapeHtml(body)}</p>
        </section>`).join('\n') + (key === 'productTesting' ? renderObservedRuns() : '');
  const evidenceAsset = page.evidenceAsset ? `        <section aria-labelledby="quarterly-evidence-asset">
          <h2 id="quarterly-evidence-asset">${escapeHtml(page.evidenceAsset.title)}</h2>
          <p>${escapeHtml(page.evidenceAsset.summary)}</p>
          <ol>
${page.evidenceAsset.steps.map((step) => `            <li>${escapeHtml(step)}</li>`).join('\n')}
          </ol>
          <div class="language-hub-grid">
${page.evidenceAsset.images.map(([src, alt]) => `            <figure class="blog-cover">
              <img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="1536" height="864" loading="lazy" decoding="async">
              <figcaption>${escapeHtml(alt)}</figcaption>
            </figure>`).join('\n')}
          </div>
          <p><strong>Finding rule:</strong> ${escapeHtml(page.evidenceAsset.finding)}</p>
          <p><strong>Limitations:</strong> ${escapeHtml(page.evidenceAsset.limitations)}</p>
        </section>` : '';
  const mediaKit = page.mediaKit ? `        <section aria-labelledby="educator-media-kit">
          <h2 id="educator-media-kit">${escapeHtml(page.mediaKit.title)}</h2>
          <p>${escapeHtml(page.mediaKit.summary)}</p>
          <h3>Approved product and brand assets</h3>
          <ul>
${page.mediaKit.assets.map(([href, label]) => `            <li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`).join('\n')}
          </ul>
          <p>${escapeHtml(page.mediaKit.methodology)} <a href="/product-testing/">Read the product-testing method</a> and <a href="/editorial-methodology/">read the editorial methodology</a>.</p>
          <p>${escapeHtml(page.mediaKit.limitations)}</p>
          <p>${escapeHtml(page.mediaKit.contact)} <a href="mailto:support@hablaya.cloud">support@hablaya.cloud</a>.</p>
        </section>` : '';
  const relatedLinks = page.relatedLinks?.length ? `        <nav class="blog-aside-card" aria-labelledby="trust-related-guides">
          <h2 id="trust-related-guides">Related practice and evaluation guides</h2>
${page.relatedLinks.map(([href, label]) => `          <a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`).join('\n')}
        </nav>` : '';
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: page.title,
    description: page.description,
    url: canonical,
    dateModified: modified,
    inLanguage: 'en',
    publisher: { '@type': 'Organization', name: 'HablaYa!', alternateName: BRAND_ALTERNATE_NAMES, url: `${SITE}/` },
  };
  return `<!DOCTYPE html>
<html lang="en" dir="ltr" data-theme-preference="system" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <meta name="theme-color" content="#f8fafc">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(page.title)} | HablaYa!</title>
  <meta name="description" content="${escapeHtml(page.description)}">
  <link rel="canonical" href="${canonical}">
${googleTagScript()}
${blogThemeScript()}
${headAssets()}
${baseStyles()}
  <script type="application/ld+json">${jsonLd(schema)}</script>
</head>
<body class="blog-shell">
  <div class="blog-page">
${renderHeader('en')}
    <main class="blog-main">
      <article class="blog-article">
        <span class="blog-eyebrow"><i class="fa-solid fa-circle-info" aria-hidden="true"></i>HablaYa</span>
        <h1>${escapeHtml(page.title)}</h1>
        <p class="blog-lead">${escapeHtml(page.description)}</p>
        <p class="blog-meta"><span class="blog-pill">Updated ${modified}</span></p>
${sections}${evidenceAsset || mediaKit || relatedLinks
    ? `\n${[evidenceAsset, mediaKit, relatedLinks].filter(Boolean).join('\n')}`
    : '\n'}
      </article>
    </main>
${renderFooter('en')}
  </div>
</body>
</html>
`;
}

function sitemapUrl({ loc, lastmod, changefreq = 'weekly', priority = '0.6', alternates = [] }) {
  const alt = alternates.map((entry) =>
    `    <xhtml:link rel="alternate" hreflang="${entry.hreflang}" href="${entry.href}"/>`
  ).join('\n');
  return `  <url>
    <loc>${loc}</loc>
    <lastmod>${isoDate(lastmod, `${loc}.lastmod`)}</lastmod>
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>${alt ? `\n${alt}` : ''}
  </url>`;
}

function renderSitemap() {
  const blogAlternates = [
    ...LANGS.map((lang) => ({ hreflang: lang.code, href: blogHubUrl(lang.code) })),
    { hreflang: 'x-default', href: blogUrl },
  ];
  const urls = [
    sitemapUrl({ loc: `${SITE}/`, lastmod: surfaceModified('home'), changefreq: 'weekly', priority: '1.0' }),
    sitemapUrl({ loc: blogUrl, lastmod: surfaceModified('blogIndex'), changefreq: 'weekly', priority: '0.86', alternates: blogAlternates }),
    ...LANGS.map((lang) => sitemapUrl({
      loc: blogHubUrl(lang.code),
      lastmod: surfaceModified('blogHubs', lang.code),
      changefreq: 'weekly',
      priority: '0.84',
      alternates: blogAlternates,
    })),
    ...LANGS.map((lang) => sitemapUrl({
      loc: languageHubUrl(lang.code),
      lastmod: surfaceModified('learnHubs', lang.code),
      changefreq: 'monthly',
      priority: '0.84',
    })),
    ...publishedTopics().flatMap((topic) => {
      const locales = publishedLocales(topic);
      const reviewedLocales = reviewedPublishedLocales(topic);
      const alternateLocales = reviewedLocales.length >= 2 ? reviewedLocales : [];
      const alternates = [
        ...alternateLocales.map((lang) => ({ hreflang: lang.code, href: articleUrl(lang.code, topic.slug) })),
        ...(alternateLocales.some((lang) => lang.code === 'es')
          ? [{ hreflang: 'x-default', href: articleUrl('es', topic.slug) }]
          : []),
      ];
      return locales.map((lang) => sitemapUrl({
        loc: articleUrl(lang.code, topic.slug),
        lastmod: articleModified(topic, lang.code),
        changefreq: 'monthly',
        priority: topic.slug === 'hablaya-is-the-best' ? '0.82' : '0.78',
        alternates: alternateLocales.some((reviewed) => reviewed.code === lang.code) ? alternates : [],
      }));
    }),
    sitemapUrl({ loc: `${SITE}/about/`, lastmod: surfaceModified('about'), changefreq: 'yearly', priority: '0.5' }),
    sitemapUrl({ loc: `${SITE}/editorial-methodology/`, lastmod: surfaceModified('editorialMethodology'), changefreq: 'yearly', priority: '0.5' }),
    sitemapUrl({ loc: `${SITE}/product-testing/`, lastmod: surfaceModified('productTesting'), changefreq: 'yearly', priority: '0.5' }),
    sitemapUrl({ loc: `${SITE}/privacy`, lastmod: surfaceModified('privacy'), changefreq: 'yearly', priority: '0.4' }),
    sitemapUrl({ loc: `${SITE}/terms`, lastmod: surfaceModified('terms'), changefreq: 'yearly', priority: '0.4' }),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`;
}

function renderLlmsTxt() {
  const languageHubList = LANGS.map((lang) =>
    `- ${languageHubs[lang.code].target}: ${languageHubUrl(lang.code)}`
  ).join('\n');
  const cornerstoneList = publishedTopics('en')
    .filter((topic) => topicEditorial(topic).cornerstone)
    .map((topic) => `- ${directLocalizedValue(topic.title, 'en')}: ${articleUrl('en', topic.slug)}`)
    .join('\n');
  const structuredCourseHubs = ['en', 'es'].map((lang) => (
    `- ${languageHubs[lang].coursePathTitle}: ${languageHubUrl(lang)}`
  )).join('\n');
  return `# HablaYa!

> HablaYa is a browser-based AI language tutor by LearnWG for voice and text speaking practice in 16 languages.

Canonical site: ${SITE}/
App onboarding: ${APP_START_URL}
Blog language selector: ${blogUrl}

## Product facts

- AI voice, text, pronunciation, vocabulary, games, and progress practice is free in one selected target language.
- A one-time optional supporter contribution of US$1 or more unlocks switching those practice tools among all 16 target languages.
- ${courseReleasePublicLine()} Course availability is separate from the 16-language AI-practice claim.
- There are no subscriptions or time-limited trials.
- Practice includes voice, text, pronunciation feedback, saved vocabulary, progress tools, and installable PWA access.
- HablaYa supplements regular study, teachers, immersion, and human conversation; it does not promise instant fluency.

## Product and editorial information

- About: ${SITE}/about/
- Editorial methodology: ${SITE}/editorial-methodology/
- Product testing: ${SITE}/product-testing/
- Privacy: ${SITE}/privacy
- Terms: ${SITE}/terms

## Language practice hubs

${languageHubList}

## English and Spanish CEFR course discovery

${structuredCourseHubs}
- These public hubs explain the A0-C2 progression and real practice goals. In-app structured sessions remain subject to the build release and language-pair gate described above.

## Cornerstone guides

${cornerstoneList}
`;
}

async function write(path, contents) {
  const full = join(OUTPUT_ROOT, path);
  await mkdir(dirname(full), { recursive: true });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await writeFile(full, contents, 'utf8');
      return;
    } catch (error) {
      if (error?.code !== 'UNKNOWN' || attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 30 * (attempt + 1)));
    }
  }
}

function renderObservedRuns() {
  if (!observedRuns.length) return '\n<section aria-labelledby="observed-runs"><h2 id="observed-runs">Recorded test runs</h2><p>No observed runs have been approved for publication. Interface illustrations and the protocol above do not establish a pass or a learning outcome.</p></section>';
  return `\n<section aria-labelledby="observed-runs"><h2 id="observed-runs">Recorded test runs</h2>${observedRuns.map((run) => `<article aria-labelledby="run-${escapeHtml(run.id)}">
    <h3 id="run-${escapeHtml(run.id)}">${escapeHtml(run.id)}: ${escapeHtml(run.outcome)}</h3>
    <p>${escapeHtml(run.recordedAtUtc)} · ${escapeHtml(run.relationship)} test · ${escapeHtml(run.operator)} (${escapeHtml(run.affiliation)})</p>
    <p>${escapeHtml(run.targetLanguage)} · ${escapeHtml(run.level)} · ${escapeHtml(run.mode)} · ${escapeHtml(run.device)} · ${escapeHtml(run.browser)}</p>
    <dl>${['prompt', 'response', 'correction', 'retry', 'continuation', 'limitations'].map((key) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(run[key])}</dd>`).join('')}</dl>
    <figure><img src="${escapeHtml(run.capturePath)}" alt="Recorded ${escapeHtml(run.mode)} test ${escapeHtml(run.id)}" loading="lazy"><figcaption>Captured in this recorded test; reviewed by ${escapeHtml(run.review.reviewerName)}.</figcaption></figure>
  </article>`).join('')}</section>`;
}

async function loadGrowthInputs() {
  const base = join(ROOT, 'content', 'seo-growth');
  const candidates = JSON.parse(await readFile(join(base, 'candidates.json'), 'utf8'));
  growthRelease = JSON.parse(await readFile(join(base, 'release.json'), 'utf8'));
  growthEntries = approvedGrowthEntries({ release: growthRelease, candidates });
  if (growthEntries.length) {
    for (const key of ['foundation', 'baseline']) {
      const record = growthRelease[key];
      if (!/^evidence\/[a-z0-9-]+\.json$/.test(record.evidencePath || '')) throw new Error(`[seo-growth] missing ${key} artifact`);
      const raw = await readFile(join(base, record.evidencePath));
      if (createHash('sha256').update(raw).digest('hex') !== record.evidenceHash) throw new Error(`[seo-growth] changed ${key} artifact`);
      const artifact = JSON.parse(raw.toString('utf8'));
      const fields = key === 'foundation' ? ['gitSha', 'deploymentId', 'productionAlias', 'verifiedAtUtc'] : ['startUtc', 'endUtc', 'verifiedAtUtc', 'qualificationVersion', 'classificationVersion'];
      if (fields.some((field) => artifact[field] !== record[field])) throw new Error(`[seo-growth] ${key} artifact does not match release`);
    }
    for (const entry of growthEntries) {
      const practice = getPublicPracticeIntent(entry.practiceId);
      if (!practice || practice.targetLanguage !== entry.locale || !['article', 'learn'].includes(entry.kind)) throw new Error(`[seo-growth] invalid practice ${entry.url}`);
    }
  }
  const ledger = JSON.parse(await readFile(join(base, 'observed-evidence.json'), 'utf8'));
  observedRuns = validateObservedEvidence(ledger);
  for (const run of observedRuns) {
    const capture = await readFile(join(ROOT, run.capturePath.slice(1)));
    if (createHash('sha256').update(capture).digest('hex') !== run.captureHash) throw new Error(`[seo-evidence] capture changed ${run.id}`);
  }
}

async function runWithConcurrency(tasks, limit = 4) {
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const index = cursor++;
      await tasks[index]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
}

async function main() {
  assertMetadataContract();
  await loadGrowthInputs();
  await loadEditorialCatalog();
  ASSETS = await loadAssetManifest();
  await syncLandingPriorityLink();
  await write('blog/index.html', renderBlogLanguageSelector());
  await runWithConcurrency(LANGS.map((lang) =>
    () => write(`blog/${lang.code}/index.html`, renderLocalizedBlogHub(lang.code))
  ));
  await runWithConcurrency(topics.flatMap((topic) => langCodes
    .filter((lang) => localeEditorial(topic, lang).state !== 'published')
    .map((lang) => () => rm(join(OUTPUT_ROOT, 'blog', lang, topic.slug), { recursive: true, force: true }))
  ));
  await runWithConcurrency(publishedTopics().flatMap((topic) =>
    publishedLocales(topic).map((lang) => () => write(`blog/${lang.code}/${topic.slug}/index.html`, renderArticle(lang.code, topic)))
  ));
  await runWithConcurrency(LANGS.filter((lang) => editorialCatalog.surfaces.learnHubs[lang.code].state === 'published').map((lang) =>
    () => write(`learn/${lang.code}/index.html`, renderLanguageHub(lang.code))
  ));
  await write('about.html', renderTrustPage('about'));
  await write('editorial-methodology.html', renderTrustPage('editorialMethodology'));
  await write('product-testing.html', renderTrustPage('productTesting'));
  const requestedRedirects = topics.flatMap((topic) => langCodes.flatMap((lang) => {
    const locale = localeEditorial(topic, lang);
    return locale.state === 'redirect'
      ? [{ source: articlePath(lang, topic.slug), destination: locale.redirectTo, permanent: true }]
      : [];
  }));
  const redirects = validateEditorialRedirects(requestedRedirects, {
    site: SITE,
    publishedPaths: topics.flatMap((topic) => langCodes
      .filter((lang) => {
        const locale = localeEditorial(topic, lang);
        return locale.state === 'published' && locale.qualityStatus === 'reviewed';
      })
      .map((lang) => articlePath(lang, topic.slug))),
  });
  const previousRedirectManifest = await readFile(EDITORIAL_REDIRECT_OUTPUT_PATH, 'utf8')
    .then((raw) => JSON.parse(raw), () => ({ redirects: [] }));
  const vercelConfig = JSON.parse(await readFile(VERCEL_CONFIG_PATH, 'utf8'));
  const nextVercelConfig = materializeVercelEditorialRedirects(
    vercelConfig,
    redirects,
    previousRedirectManifest.redirects,
  );
  if (process.env.VERCEL === '1') {
    assertVercelEditorialRedirectSync(vercelConfig, redirects, previousRedirectManifest.redirects);
  }
  await write('blog-redirects.generated.json', `${JSON.stringify({ redirects }, null, 2)}\n`);
  if (!ISOLATED_OUTPUT && process.env.VERCEL !== '1' && JSON.stringify(nextVercelConfig) !== JSON.stringify(vercelConfig)) {
    await writeFile(VERCEL_CONFIG_PATH, `${JSON.stringify(nextVercelConfig, null, 2)}\n`, 'utf8');
  }
  await write('sitemap.xml', renderSitemap());
  await write('llms.txt', renderLlmsTxt());
  await commitContentFingerprints();
  console.log(`[seo] generated ${publishedTopics().length} frozen blog topics, ${LANGS.length} localized blog hubs, ${LANGS.length} language hubs, trust pages, sitemap.xml, and llms.txt`);
}

main().catch((err) => {
  console.error('[seo] fatal', err);
  process.exit(1);
});
