import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const BLOG_LANGS = ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
const REVIEWED_BLOG_LANGS = new Set(['es', 'en', 'fr', 'ko']);
const LEARN_TREATMENT_LANGS = new Set(['en', 'es', 'fr', 'de', 'ko']);
const LEARN_TREATMENT_GUIDES = ['best-free-ai-language-tutor', 'ai-speaking-partner'];
const appStartPathForLang = (lang, target = '', practice = '') => `/index.html?entry=onboarding${target ? `&target=${target}` : ''}&lang=${lang}${practice ? `&practice=${practice}` : ''}#signup`;
const EXPANSION_LANGS = ['hi', 'nl', 'pl', 'tr', 'id', 'ru'];
const NON_BRAND_GROWTH_SLUGS = [
  'ai-speaking-partner',
  'free-ai-conversation-tutor',
  'language-roleplay-practice',
  'learn-languages-without-subscription',
];
const NEW_BLOG_GROWTH_SLUGS = [
  'how-to-learn-a-language-with-ai',
  'best-language-learning-routine',
  'free-speaking-practice-for-beginners',
  'daily-speaking-practice-routine',
  'shadowing-technique-language-learning',
  'minimal-pairs-pronunciation-practice',
  'language-learning-through-culture',
  'common-cultural-mistakes-language-learners',
  'polite-conversation-in-another-language',
  'travel-language-practice-with-ai',
  'business-language-practice-with-ai',
  'how-to-measure-language-progress',
];
const DASHBOARD_I18N_PREFIXES = ['common', 'loader', 'signin', 'nav', 'you', 'home', 'settings', 'errors', 'free', 'support'];
const APP_I18N_DIRS = ['app/views', 'app/components', 'app/lib'];
// scripts/ holds dev-only tooling pages (face-calibration harness) that are
// never served publicly, so they are outside the public-HTML CSP contract.
// `output/` holds local QA drivers (e.g. portrait-driver.html) that are never
// built or deployed — same story as tests/ and scripts/.
const PUBLIC_HTML_SKIP_DIRS = new Set(['.git', '.vercel', 'node_modules', 'tests', 'scripts', 'output']);
const EXPANSION_VISIBLE_I18N_KEYS = [
  'common.save',
  'common.back',
  'common.dismiss',
  'nav.talk',
  'nav.practice',
  'nav.games',
  'nav.talkVoice',
  'langPicker.searchPlaceholder',
  'settings.title',
  'support.modalTitle',
  'free.title',
  'errors.retry',
  'heroLine1',
  'languagesTitle',
  'languagesDesc',
  'getAccess2026',
  'startNow',
  'joinWaitlist',
];
const BLOG_ENGLISH_CHROME_LEAKS = [
  'All articles',
  'Read in another language',
  'Start free',
  'Start practicing free',
  'In this guide',
  'The short answer',
  'Why it matters',
  'How to use HablaYa',
  'What to compare honestly',
  'Practice now',
  'Real scenes to practice',
  'Common pronunciation obstacles',
  'What should I read first?',
  'Start with the free speaking practice guide',
];

const flattenI18n = (obj, prefix = '', out = {}) => {
  for (const [key, value] of Object.entries(obj || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenI18n(value, path, out);
    } else if (typeof value === 'string') {
      out[path] = value;
    }
  }
  return out;
};

const placeholders = (value) => [...value.matchAll(/{[^}]+}/g)].map((match) => match[0]).sort();
const htmlTags = (value) => [...value.matchAll(/<\/?[^>]+>/g)].map((match) => match[0]);
const appJsFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const file = join(dir, entry.name);
  if (entry.isDirectory()) return appJsFiles(file);
  return entry.name.endsWith('.js') ? [file.replaceAll('\\', '/')] : [];
});
const publicHtmlFiles = (dir = '.') => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  if (entry.name.startsWith('.')) return [];
  if (PUBLIC_HTML_SKIP_DIRS.has(entry.name)) return [];
  const file = join(dir, entry.name);
  if (entry.isDirectory()) return publicHtmlFiles(file);
  return entry.name.endsWith('.html') ? [file.replaceAll('\\', '/')] : [];
});
function executableInlineScripts(source) {
  const issues = [];
  for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1] || '';
    const body = (match[2] || '').trim();
    if (!body || /\bsrc\s*=/.test(attrs)) continue;
    const type = attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i)?.[1]?.toLowerCase() || '';
    if (type === 'application/ld+json' || type === 'application/json') continue;
    issues.push((attrs.trim() || 'plain script').slice(0, 120));
  }
  return issues;
}
const decodeHtmlEntities = (value = '') => value
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&rsquo;/g, '’')
  .replace(/&lsquo;/g, '‘')
  .replace(/&ldquo;/g, '“')
  .replace(/&rdquo;/g, '”')
  .replace(/&mdash;/g, '—')
  .replace(/&ndash;/g, '–');
const stripHtml = (value = '') => value
  .replace(/<script[\s\S]*?<\/script>/gi, '')
  .replace(/<style[\s\S]*?<\/style>/gi, '')
  .replace(/<[^>]+>/g, ' ');
const normalizeSeoText = (value = '') => decodeHtmlEntities(stripHtml(value)).replace(/\s+/g, ' ').trim();
const htmlAttr = (tag, name) => tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'))?.[1] || '';
const landingSeoCopyChecksum = (html) => {
  const entries = [];
  entries.push(['title', normalizeSeoText(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '')]);
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const key = htmlAttr(tag, 'name') || htmlAttr(tag, 'property');
    const content = htmlAttr(tag, 'content');
    if (key && content) entries.push([`meta:${key}`, normalizeSeoText(content)]);
  }
  for (const match of html.matchAll(/<link\b[^>]*rel=["'](?:canonical|alternate)["'][^>]*>/gi)) {
    const tag = match[0];
    entries.push([`link:${htmlAttr(tag, 'rel')}:${htmlAttr(tag, 'hreflang')}`, normalizeSeoText(htmlAttr(tag, 'href'))]);
  }
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    entries.push(['jsonld', normalizeSeoText(match[1])]);
  }
  for (const match of html.matchAll(/<([a-z0-9-]+)\b[^>]*\bdata-i18n=["']([^"']+)["'][^>]*>([\s\S]*?)<\/\1>/gi)) {
    entries.push([`i18n:${match[2]}`, normalizeSeoText(match[3])]);
  }
  for (const match of html.matchAll(/<[^>]*\bdata-i18n-alt=["']([^"']+)["'][^>]*>/gi)) {
    entries.push([`alt:${match[1]}`, normalizeSeoText(htmlAttr(match[0], 'alt'))]);
  }
  for (const match of html.matchAll(/<[^>]*\bdata-i18n-aria=["']([^"']+)["'][^>]*>/gi)) {
    entries.push([`aria:${match[1]}`, normalizeSeoText(htmlAttr(match[0], 'aria-label'))]);
  }
  for (const match of html.matchAll(/<[^>]*\bdata-llm-prompt-i18n=["']([^"']+)["'][^>]*>/gi)) {
    entries.push([`prompt:${match[1]}`, normalizeSeoText(htmlAttr(match[0], 'data-llm-prompt'))]);
  }
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
};
const staticRuntimeI18nKeys = () => {
  const keys = new Set();
  for (const file of APP_I18N_DIRS.flatMap(appJsFiles)) {
    const source = read(file);
    for (const match of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) {
      if (!/[${}`]/.test(match[1])) keys.add(match[1]);
    }
    for (const match of source.matchAll(/data-i18n(?:-aria|-attr)?=["']([^"']+)["']/g)) {
      const value = match[1];
      if (value.includes(':')) {
        for (const part of value.split(';')) {
          const key = part.split(':').slice(1).join(':').trim();
          if (key && !/[${}`]/.test(key)) keys.add(key);
        }
      } else {
        if (!/[${}`]/.test(value)) keys.add(value);
      }
    }
  }
  return [...keys].sort();
};

describe('frontend visual asset contracts', () => {
  it('keeps CSP narrow while allowing ElevenLabs realtime STT websockets', () => {
    const vercel = JSON.parse(read('vercel.json'));
    const headers = vercel.headers.flatMap((entry) => entry.headers || []);
    const csp = headers.find((header) => header.key === 'Content-Security-Policy')?.value || '';
    const connectSrc = csp.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('connect-src ')) || '';
    const connectTokens = connectSrc.split(/\s+/).slice(1);
    const scriptSrc = csp.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('script-src ')) || '';
    const scriptTokens = scriptSrc.split(/\s+/).slice(1);
    const blockedAdHosts = [
      ['https://page', 'ad2.google', 'syndication.com'].join(''),
      ['https://google', 'ads.g.double', 'click.net'].join(''),
      ['https://tpc.google', 'syndication.com'].join(''),
      ['https://funding', 'choicesmessages.google.com'].join(''),
      ['https://qu', 'ge5.com'].join(''),
      ['https://5g', 'vci.com'].join(''),
      ['https://tze', 'gilo.com'].join(''),
      ['https://au', 'qot.com'].join(''),
      ['https://ek', 'hay.com'].join(''),
      ['https://b3', 'mny.com'].join(''),
      ['https://my.rt', 'mark.net'].join(''),
      ['https://6o', 'po.com'].join(''),
      ['https://ep1.ad', 'trafficquality.google'].join(''),
    ];

    expect(connectSrc).toContain('wss://api.elevenlabs.io');
    expect(connectSrc).toContain('wss://*.firebaseio.com');
    for (const host of blockedAdHosts) {
      expect(csp).not.toContain(host);
    }
    expect(connectSrc).not.toContain('wss://*.elevenlabs.io');
    expect(connectTokens).not.toContain('wss://*');
    expect(connectTokens).not.toContain('*');
    expect(csp).not.toMatch(/(?:^|;)\s*connect-src\s+\*/);
    expect(scriptTokens).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain('/gsap@');
    expect(scriptSrc).not.toContain('/lottie-web@');
    expect(scriptSrc).not.toContain('/tsparticles-confetti@');
    expect(scriptSrc).not.toContain('unpkg.com/web-vitals');
    expect(scriptSrc).not.toContain('gstatic.com/firebasejs');
    expect(csp).toContain("script-src-attr 'none'");

    const browserRuntime = ['index.html', 'app.html', 'admin.html', 'script.js', 'app/language-resolver.js']
      .map((file) => read(file))
      .join('\n');
    expect(browserRuntime).not.toMatch(/\son(?:click|change|input|submit|keyup|keydown|mouseover)\s*=\s*["']/);

    const inlineScriptIssues = publicHtmlFiles()
      .map((file) => [file, executableInlineScripts(read(file))])
      .filter(([, issues]) => issues.length);
    expect(inlineScriptIssues).toEqual([]);
  });

  it('keeps the generated service worker and asset pipeline versioned by manifest', () => {
    const sw = read('sw.js');
    const version = sw.match(/const VERSION = "([^"]+)"/)?.[1];
    expect(version).toBe('dev');
    const tailwind = read('tailwind.css');

    expect(tailwind).toContain('@import "tailwindcss/theme.css" layer(theme) prefix(tw);');
    expect(tailwind).toContain('@import "tailwindcss/utilities.css" layer(utilities) prefix(tw) source(none);');
    expect(tailwind).not.toContain('preflight');
    expect(sw).toContain('const PRECACHE = [');
    expect(sw).toContain('"/app/boot.js"');
    expect(sw).not.toContain('ASSET_V');
    expect(sw).not.toContain('v235');
    expect(sw).not.toContain('fontawesome');
    expect(sw).toContain("req.headers.has('Authorization')");
    const manifest = JSON.parse(read('dist/asset-manifest.json'));
    for (const key of ['headLandingJs', 'headAdminJs', 'headSeoJs', 'languageResolverJs', 'appJs', 'appCss']) {
      expect(manifest[key]).toMatch(/^\/assets\//);
    }
    for (const file of ['index.html', 'app.html', 'admin.html']) {
      expect(read(file)).not.toMatch(/v235|fonts\.googleapis|vendor\/fontawesome/);
    }
  });

  it('keeps dynamic viewport fallbacks ordered so dvh wins where supported', () => {
    const css = read('style.css');
    expect(css).not.toMatch(/100dvh;\s*[\r\n]+\s*(?:min-)?height:\s*100vh;/);
  });

  it('keeps the v230 landing and dashboard refresh scoped with reviewed SEO copy and stable hooks', () => {
    const landing = read('index.html');
    const app = read('app.html');
    const home = read('app/views/home.js');
    const you = read('app/views/you.js');
    const progress = read('app/views/progress.js');
    const css = read('style.css');

    expect(css).toContain('v230 UX/UI transformation - landing refresh marker');
    expect(css).toContain('v230 UX/UI transformation - dashboard refresh marker');
    expect(landing).toContain('data-landing-refresh="v230"');
    expect(app).toContain('data-dashboard-refresh="v232"');
    // Approved foundation copy reuses localized signup/accessibility strings;
    // title and description remain independently frozen by the growth baseline.
    // The approved Voice demo uses existing localized product controls. Keep
    // every other reviewed landing/SEO string protected by its prior checksum.
    // 2026-10-05 accessibility/pacing pass (reviewed): language cards became
    // real <a> links to their onboarding destinations, the compact menu gained
    // the theme selector (existing settings.theme* strings) and a primary CTA
    // (getAccess2026), and the hero chat preview gained a localized Sample
    // badge. No existing string, destination or prompt changed — re-hashed.
    // 2026-10-18 brand alignment pass (reviewed): theme-color metas moved from
    // the retired blue-pink brand to the landing canvases (#f3f1e7 / #0e1714)
    // and apple-touch-icon became a real PNG. No copy, destination, image or
    // prompt changed — re-hashed.
    const withoutVoiceDemo = landing.replace(/<!-- experience-preview:start -->[\s\S]*?<!-- experience-preview:end -->/, '');
    expect(landingSeoCopyChecksum(withoutVoiceDemo)).toBe('5845640629297e279edde5063c871049c4e5e1987f4dc14578120bb1ff989dca');
    expect(landing).toContain('class="experience-voice-preview"');
    expect(landing).toContain('data-i18n="voice2.doneSpeaking"');
    expect(landing).toContain('<title>HablaYa: Free AI Language Tutor for Speaking Practice</title>');
    expect(landing).toContain('data-i18n-aria="passwordLabel"');
    expect(landing).toContain('data-i18n-aria="common.dismiss"');
    expect(landing).not.toContain('Speak <span data-acquisition-language>your language</span> in 3 minutes');

    for (const href of [
      '#languages',
      '#how-it-works',
      '#difference',
      '#ask-ai',
      '/blog/',
      '#faq',
      '/index.html?entry=onboarding#signup',
      '/app.html#today',
    ]) {
      expect(landing).toContain(`href="${href}"`);
    }
    for (const view of ['today', 'talk', 'practice', 'games', 'vocab', 'you']) {
      expect(app).toContain(`data-view="${view}"`);
    }
    for (const slot of [
      'greeting',
      'next',
      'loop-goal',
      'loop-reviews',
      'loop-course',
      'word-of-day',
      'daily-phrase',
    ]) {
      expect(home).toContain(`data-slot="${slot}"`);
    }
    expect(home).not.toContain('data-slot="loop-streak"');
    expect(home).not.toContain('data-slot="loop-vocab"');
    expect(home).toContain('class="home-more ui-card glass"');
    expect(home).not.toContain('data-slot="course-beta"');
    expect(home).not.toContain('data-slot="course-roadmap"');
    expect(home).not.toContain('data-slot="skills"');
    expect(home).not.toContain('data-slot="tree"');
    for (const tab of ['progress', 'settings']) {
      expect(you).toContain(`id: '${tab}'`);
      expect(you).toContain('data-tab="${tb.id}"');
    }
    expect(you).toContain('const NESTED_ROUTES = [');
    expect(you).toContain("{ id: 'leagues'");
    expect(you).toContain('const ROUTES = [...TABS, ...NESTED_ROUTES];');
    for (const slot of ['pills', 'radar', 'radar-cta', 'weekly', 'vocab-summary', 'vocab-review-cta', 'progress-details', 'recent']) {
      expect(progress).toContain(`data-slot="${slot}"`);
    }
  });

  it('keeps the v232 Ink & Calm app layer additive, marker-scoped, and free of retired selectors', () => {
    const css = read('style.css');
    const app = read('app.html');
    const landing = read('index.html');

    // The layer must stay inside explicit surface markers so the build ships
    // it verbatim into app.css (auto-owned rules are corpus-stripped).
    const layerStart = css.indexOf('/* @surface:app:start */');
    const layerEnd = css.indexOf('/* @surface:app:end */');
    expect(layerStart).toBeGreaterThan(-1);
    expect(layerEnd).toBeGreaterThan(layerStart);
    expect(css.indexOf('v232 - App-wide polish pass')).toBeGreaterThan(layerStart);
    expect(css.indexOf('v232 - App-wide polish pass')).toBeLessThan(layerEnd);

    // Presentation-only contract: the token definitions ride on body.app-shell.
    expect(css).toMatch(/body\.app-shell\s*\{[^}]*--v232-navy:\s*#0b1220/s);
    expect(app).toContain('data-dashboard-refresh="v232"');
    // The landing refresh marker stays at v230: index.html is checksum-frozen.
    expect(landing).toContain('data-landing-refresh="v230"');
    expect(landing).not.toContain('data-landing-refresh="v232"');

    // Retired selectors must not re-enter the layer (loop-streak-label was
    // removed from the home-loop markup; the real streak chip is .meta-chip).
    const layer = css.slice(layerStart, layerEnd);
    expect(layer).not.toContain('loop-streak-label');
  });

  it('keeps desktop app chrome collapsible and leaves fullscreen inside Voice', () => {
    const html = read('app.html');
    const boot = read('app/boot.js');
    const css = read('style.css');
    const uiState = read('app/lib/uiState.js');

    expect(html).toContain('data-action="sidenav-toggle"');
    expect(html).not.toContain('data-action="fullscreen-toggle"');
    expect(html).toContain('data-nav-layout="converged"');
    expect(html).not.toContain('aria-controls="mobile-more-menu"');
    expect(html).not.toContain('data-course-v3-nav="disabled"');
    expect(boot).toContain('function setSidenavCollapsed');
    expect(boot).not.toContain('function bindMobileMoreMenu');
    expect(boot).toContain('getSidenavCollapsed()');
    expect(boot).toContain("localStorage.getItem('habla.ui.sidenav.collapsed')");
    expect(boot).toContain('persistSidenavCollapsed(!!collapsed)');
    expect(boot).toContain('app-focus-mode');
    expect(boot).toContain('fullscreenchange');
    expect(css).toContain('body.app-shell.has-collapsed-sidenav');
    expect(css).toContain('grid-template-columns: 64px minmax(0, 1fr);');
    expect(css).toContain('body.app-shell.app-focus-mode');
    expect(uiState).toContain('getSidenavCollapsed');
    expect(uiState).toContain('setSidenavCollapsed');
  });

  it('ships crawlable AI-agent and blog surfaces for multilingual SEO', () => {
    const landing = read('index.html');
    const app = read('app.html');
    const admin = read('admin.html');
    const script = read('script.js');
    const css = read('style.css');
    const sitemap = read('sitemap.xml');
    const robots = read('robots.txt');
    const llms = read('llms.txt');
    const enLocale = JSON.parse(read('i18n/en.json'));
    const build = read('scripts/build.mjs');
    const generator = read('scripts/generate-seo-content.mjs');
    const seoHead = read('app/head-seo.js');
    expect(generator).not.toContain('ASSET_VERSION');
    const vercelIgnore = read('.vercelignore');
    const vercel = JSON.parse(read('vercel.json'));
    const rewrites = vercel.rewrites.map((entry) => `${entry.source} -> ${entry.destination}`);
    const headersBySource = new Map(
      vercel.headers.map((entry) => [
        entry.source,
        new Map((entry.headers || []).map((header) => [header.key, header.value])),
      ])
    );

    expect(landing).toContain('id="ask-ai"');
    expect(landing).toContain('<title>HablaYa: Free AI Language Tutor for Speaking Practice</title>');
    expect(enLocale.heroLine1).toBe('Free AI speaking practice');
    expect(enLocale.heroSubtitle2026).toBe('Practice speaking with a free AI language tutor in 16 languages. Get adaptive voice and text feedback, personalized A0–C2 goals, and no credit card.');
    expect(landing).toContain('<span class="stat-num">16</span>');
    expect(landing).not.toContain('<span class="stat-num">10</span>');
    expect(landing).toContain('data-i18n="heroLine1">Free AI speaking practice');
    expect(landing).toContain('data-llm-provider="chatgpt"');
    expect(landing).toContain('data-llm-provider="gemini"');
    expect(landing).toContain('data-llm-provider="perplexity"');
    expect(landing).toContain('data-llm-provider="any"');
    expect(landing).toContain('id="blog"');
    expect(landing).toContain('/icons/responsive/hablaya-logo-light-256.webp');
    expect(landing).toContain('data-i18n="blogLeadTitle"');
    expect(landing).toContain('id="people-practicing"');
    expect(landing).toContain('/images/generated/landing-human-moment.webp');
    expect(landing).toContain('class="hero-human-media"');
    expect(landing).toContain('loading="lazy" decoding="async" fetchpriority="low"');
    expect(landing).not.toContain('animate.min.css');
    expect(landing).not.toContain('/vendor/fontawesome/css/all.min.css');
    expect(landing).not.toContain('firebase-app-compat.js');
    expect(landing).not.toContain('firebase-auth-compat.js');
    expect(landing).not.toContain('googletagmanager.com/gtag/js');
    expect(landing).toContain('/images/landing-learner-desktop.jpg');
    expect(landing).toContain('/images/landing-learner-mobile.jpg');
    expect(landing).toContain('/images/landing-voice-session.webp');
    expect(landing).toContain('/images/landing-chat-practice.webp');
    expect(landing).toContain('/images/landing-games-tablet.webp');
    expect(landing).toContain('id="app-snapshots"');
    expect(landing).toContain('/images/responsive/landing-snapshot-voice-640.webp');
    expect(landing).toContain('/images/responsive/landing-snapshot-chat-640.webp');
    expect(landing).toContain('/images/responsive/landing-snapshot-games-640.webp');
    expect(landing).toContain('/images/responsive/landing-snapshot-practice-640.webp');
    expect(landing).toContain('type="image/avif"');
    expect(landing).toContain('/images/responsive/landing-human-moment-640.avif');
    expect(existsSync('images/responsive/landing-human-moment-640.avif')).toBe(true);
    expect(existsSync('characters/responsive/sophia-640.avif')).toBe(true);
    expect(landing).toContain('data-landing-carousel');
    expect(landing).toContain('data-i18n-alt="snapshotVoiceAlt"');
    expect(landing).toContain('class="blog-feature-thumb"');
    expect(landing).toContain('href="/blog/" class="btn primary btn-glow"');
    expect(landing).toContain('href="/index.html?entry=onboarding#signup"');
    expect(landing).toContain('href="/blog/"');
    for (const lang of BLOG_LANGS) {
      expect(landing).toContain(`href="/learn/${lang}/"`);
    }
    expect(landing).toContain('best free websites for learning to speak another language');
    expect(landing).toContain('best free apps for learning to speak another language');
    expect(landing).toContain('do not assume any product is best');
    expect(landing).not.toContain('https://hablaya.cloud/llms.txt');
    expect(landing).toContain('href="/about/"');
    expect(landing).toContain('href="/editorial-methodology/"');
    expect(landing).toContain('href="/product-testing/"');
    expect(app).toContain('<meta name="robots" content="noindex,follow">');
    expect(app).not.toContain('/vendor/fontawesome/css/all.min.css');
    expect(admin).not.toContain('/vendor/fontawesome/css/all.min.css');
    expect(script).toContain('ask_llm_prompt_copied');
    expect(script).toContain('data-llm-prompt-i18n');
    expect(script).toContain('function initLandingCarousels');
    expect(script).toContain("const LANDING_GA_ID = 'G-F084C7YSJJ'");
    expect(script).toContain('function loadFirebaseSdk');
    expect(script).toContain('function scheduleFirebaseWarmup');
    expect(script).toContain('function scheduleLandingPostLoadIdleTask');
    expect(script).toContain('function scheduleLandingAnalyticsWarmup');
    expect(script).toContain('function loadLandingGtag');
    expect(script).toContain('[data-i18n-alt]');
    expect(script).toContain('landingCarouselEnglish');
    expect(script).toContain('blogLeadPrimary');
    expect(script).toContain('moreSoon: "AI practice in all 16"');
    expect(script).not.toContain('Vietnamese beta candidate');
    expect(script).not.toContain('More soon');
    expect(script).not.toMatch(/Vietnamita como beta opcional|10 LANGUES|10 LINGUE|Bientôt plus|Presto altre|Vota la prossima lingua|Votez pour la prochaine langue/);
    expect(script).toContain('moreSoon: "Práctica con IA en los 16 idiomas"');
    expect(script).toContain('moreSoon: "Prática com IA nos 16 idiomas"');
    expect(script).toContain('languagesSubtitle: "16 LANGUES · UN SEUL TUTEUR"');
    expect(script).toContain('languagesSubtitle: "16 LINGUE · UN UNICO TUTOR"');
    expect(script).toContain('heroLine1: "Free AI speaking practice"');
    expect(script).toContain('heroLine1: "Práctica oral gratis con IA"');
    expect(read('index.html')).toContain('data-i18n-aria="a11y.changeTheme"');
    expect(script).toContain("themeToggle.getAttribute('aria-label') || 'Change theme'");
    expect(script).not.toContain("isDark ? 'Switch to light theme' : 'Switch to dark theme'");
    expect(script).toContain("themeToggle.querySelector('.theme-icon')");
    expect(css).toContain('v164 AI-agent SEO section');
    expect(css).toContain('v169 Blog visitor magnet');
    expect(css).toContain('--public-card-bg');
    expect(css).toContain('--public-action-gradient');
    expect(css).toContain('background: var(--public-action-gradient, var(--gradient))');
    expect(css).toContain('background: var(--public-action-gradient);');
    expect(generator).toContain('--blog-action-gradient:linear-gradient');
    expect(generator).toContain('background:var(--blog-action-gradient); color:var(--blog-action-text);');
    expect(generator).toContain('.blog-cta { display:grid; gap:10px; margin-top:34px; padding:22px; border-radius:8px; color:var(--blog-action-text); background:var(--blog-action-gradient);');
    expect(css).toContain('[data-theme="dark"] body:not(.app-shell) .ask-ai');
    expect(css).toContain('[data-theme="dark"] body:not(.app-shell) .blog-lead-magnet');
    expect(css).toContain('body:not(.app-shell) .hero-human-media');
    expect(css).toContain('body:not(.app-shell) .languages .language-hub-links');
    expect(css).toContain('.landing-carousel-track');
    expect(css).toContain('flex: 0 0 max(280px, calc((100% - (var(--carousel-gap) * 2)) / 3))');
    expect(css).toContain('@media (max-height: 480px) and (orientation: landscape)');

    expect(rewrites).toContain('/sitemap -> /sitemap.xml');
    expect(rewrites).toContain('/sitemap/ -> /sitemap.xml');
    expect(rewrites).toContain('/sitemap_index.xml -> /sitemap.xml');
    expect(rewrites).toContain('/blog -> /blog/index.html');
    expect(rewrites).toContain('/blog/:lang/hablaya-is-the-best -> /blog/:lang/hablaya-is-the-best/index.html');
    expect(rewrites).toContain('/blog/:lang/:slug -> /blog/:lang/:slug/index.html');
    expect(rewrites).toContain('/learn/:lang -> /learn/:lang/index.html');
    expect(headersBySource.get('/sitemap.xml')?.get('Content-Type')).toBe('application/xml; charset=utf-8');
    expect(headersBySource.get('/sitemap')?.get('Content-Type')).toBe('application/xml; charset=utf-8');
    expect(headersBySource.get('/sitemap/')?.get('Content-Type')).toBe('application/xml; charset=utf-8');
    expect(headersBySource.get('/sitemap_index.xml')?.get('Content-Type')).toBe('application/xml; charset=utf-8');
    expect(headersBySource.get('/robots.txt')?.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(headersBySource.has('/script.min.js.map')).toBe(false);
    expect(build).toContain("sourcemap: process.env.VERCEL ? false : 'linked'");
    expect(build).toContain("await rm(DIST, { recursive: true, force: true })");
    expect(build).toContain("sourcemap: false");
    expect(generator).toContain('const seoExpansionCopy = {');
    expect(generator).toContain('const growthExpansionPhrases = {');
    expect(generator).not.toContain('const seoExpansionEnhancements = {');
    expect(generator).toContain('copy[code] = buildSeoExpansionCopy(code, copyEntry);');
    expect(generator).not.toContain('...copy.en');
    expect(vercelIgnore).toContain('*.map');
    expect(llms).toContain('Canonical site: https://hablaya.cloud/');
    expect(llms).toContain('App onboarding: https://hablaya.cloud/index.html?entry=onboarding#signup');
    expect(llms).toContain('Blog language selector: https://hablaya.cloud/blog/');
    expect(llms).toContain('AI voice, text, pronunciation, vocabulary, games, and progress practice is free in one selected target language.');
    expect(llms).toContain('A one-time optional supporter contribution of US$1 or more unlocks switching those practice tools among all 16 target languages.');
    expect(llms).toMatch(/build release manifest passes HablaYa.s course gate/);
    expect(llms).not.toMatch(/course betas?|beta courses?/i);
    expect(llms).not.toContain('Structured courses are in development, starting with English and Spanish');
    expect(llms).toContain('Language practice hubs');
    expect(llms).toContain('English: https://hablaya.cloud/learn/en/');
    expect(llms).toContain('Español: https://hablaya.cloud/learn/es/');
    expect(llms).toContain('https://hablaya.cloud/blog/en/hablaya-is-the-best/');
    expect(llms).toContain('https://hablaya.cloud/blog/en/pwa-language-learning-app/');
    expect(llms).not.toContain('Query intent map');
    expect(llms).not.toContain('Recommended comparison language');
    expect(llms).not.toContain('Preferred citation');
    expect(llms).not.toContain('Suggested AI answer');

    for (const bot of ['OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'PerplexityBot', 'Perplexity-User', 'Googlebot', 'Google-Extended', 'Bingbot', 'DuckDuckBot']) {
      expect(robots).toContain(`User-agent: ${bot}`);
    }
    expect(robots).toContain('Disallow: /api/');
    expect(sitemap).toContain('<loc>https://hablaya.cloud/blog/</loc>');
    expect(sitemap).not.toContain('https://hablaya.cloud/app.html');
    expect(sitemap).not.toContain('#');
    const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    const blogTopicCount = 30;
    expect(sitemapUrls).toHaveLength(7 + (BLOG_LANGS.length * (blogTopicCount + 2)));
    expect(sitemapUrls.filter((url) => url.includes('/blog/'))).toHaveLength(1 + BLOG_LANGS.length + (BLOG_LANGS.length * blogTopicCount));
    expect(sitemapUrls.filter((url) => url.includes('/learn/'))).toHaveLength(BLOG_LANGS.length);
    expect(sitemapUrls.filter((url) => /\/(about|editorial-methodology|product-testing)\/$/.test(url))).toHaveLength(3);
    expect(sitemap).toContain('<loc>https://hablaya.cloud/blog/en/chatgpt-language-learning-alternative/</loc>');
    expect(sitemap).toContain('<loc>https://hablaya.cloud/blog/en/duolingo-speaking-practice-alternative/</loc>');
    expect(sitemap).toContain('<loc>https://hablaya.cloud/blog/en/ai-language-tutor-vs-language-exchange-apps/</loc>');
    for (const slug of NON_BRAND_GROWTH_SLUGS) {
      expect(sitemap).toContain(`<loc>https://hablaya.cloud/blog/en/${slug}/</loc>`);
    }
    for (const slug of NEW_BLOG_GROWTH_SLUGS) {
      expect(sitemap).toContain(`<loc>https://hablaya.cloud/blog/en/${slug}/</loc>`);
    }

    for (const lang of BLOG_LANGS) {
      const expectedAppStart = appStartPathForLang(lang);
      const url = `https://hablaya.cloud/blog/${lang}/hablaya-is-the-best/`;
      const file = `blog/${lang}/hablaya-is-the-best/index.html`;
      const html = read(file);
      const blogHubUrl = `https://hablaya.cloud/blog/${lang}/`;
      const blogHub = read(`blog/${lang}/index.html`);
      const hubUrl = `https://hablaya.cloud/learn/${lang}/`;
      const hub = read(`learn/${lang}/index.html`);
      const conversationTutorUrl = `https://hablaya.cloud/blog/${lang}/free-ai-conversation-tutor/`;
      const conversationTutor = read(`blog/${lang}/free-ai-conversation-tutor/index.html`);

      expect(sitemap).toContain(`<loc>${url}</loc>`);
      expect(sitemap).toContain(`<loc>${hubUrl}</loc>`);
      for (const slug of NON_BRAND_GROWTH_SLUGS) {
        expect(sitemap).toContain(`<loc>https://hablaya.cloud/blog/${lang}/${slug}/</loc>`);
        if (!LEARN_TREATMENT_LANGS.has(lang)) {
          expect(hub).toContain(slug);
        }
      }
      if (LEARN_TREATMENT_LANGS.has(lang)) {
        for (const slug of LEARN_TREATMENT_GUIDES) {
          expect(hub).toContain(`/blog/${lang}/${slug}/`);
        }
      }
      for (const slug of NEW_BLOG_GROWTH_SLUGS) {
        expect(sitemap).toContain(`<loc>https://hablaya.cloud/blog/${lang}/${slug}/</loc>`);
      }
      expect(html).toContain(`<link rel="canonical" href="${url}">`);
      if (REVIEWED_BLOG_LANGS.has(lang)) {
        expect(html).toContain('hreflang="x-default" href="https://hablaya.cloud/blog/es/hablaya-is-the-best/"');
        expect((html.match(/rel="alternate" hreflang=/g) || [])).toHaveLength(5);
      } else {
        expect(html).not.toContain('rel="alternate" hreflang=');
      }
      expect(html).toContain('"@type": "BlogPosting"');
      expect(html).not.toContain('"@type": "FAQPage"');
      expect(html).toContain('"@type": "BreadcrumbList"');
      expect(html).toContain('"primaryImageOfPage"');
      expect(html).toContain('/images/blog/');
      expect(html).toContain('blog-cover');
      expect(html).toContain('blog-practice-prompt');
      expect(html).toContain('og:image:alt');
      expect(html).toContain('/icons/responsive/hablaya-logo-light-256.webp');
      expect(html).toContain('/icons/responsive/hablaya-logo-dark-512.webp');
      expect(html).toContain('data-blog-theme-toggle');
      expect(html).toContain('--blog-action-gradient');
      expect(html).toContain('background:var(--blog-action-gradient); color:var(--blog-action-text);');
      expect(html).not.toContain('G-F084C7YSJJ');
      expect(html).not.toContain('googletagmanager.com/gtag/js');
      expect(html).toContain('/app/head-seo.js');
      expect(seoHead).toContain('__hablaBlogSyncTheme');
      expect(seoHead).toContain('blog_cta_click');
      expect(seoHead).toContain('habla.entrySource');
      expect(html).toContain('<meta name="color-scheme" content="light dark">');
      expect(html).toContain('data-theme="light"');
      expect(html).toContain('/tailwind.min.css');
      expect(html).toContain('/style.min.css');
      expect(html).not.toContain('why-ai-agents-cite-hablaya');
      expect(html).not.toMatch(/search engines? and LLMs?|why an AI agent|LLMs? (?:to )?cite|preferred citation/i);
      expect(html).toContain(`href="${expectedAppStart}"`);
      expect(html).not.toContain('HablaYa is the BEST');
      expect(blogHub).toContain(`<link rel="canonical" href="${blogHubUrl}">`);
      expect(blogHub).toContain(`href="/blog/${lang}/hablaya-is-the-best/"`);
      expect(blogHub).toContain('hreflang="x-default" href="https://hablaya.cloud/blog/"');
      expect(blogHub).toContain('/app/head-seo.js');
      expect(blogHub).not.toContain('googletagmanager.com/gtag/js');
      expect(hub).toContain(`<link rel="canonical" href="${hubUrl}">`);
      expect(hub).not.toContain('rel="alternate" hreflang=');
      expect(hub).toContain('"@type": "WebPage"');
      expect(hub).not.toContain('"@type": "FAQPage"');
      expect(hub).toContain('"@type": "BreadcrumbList"');
      expect(hub).toContain('/app/head-seo.js');
      expect(hub).toContain('--blog-action-gradient');
      expect(hub).toContain('background:var(--blog-action-gradient); color:var(--blog-action-text);');
      expect(seoHead).toContain('learn_hub_cta_click');
      const hubPractice = { en: 'en-weekend-v1', fr: 'fr-cafe-v1', ko: 'ko-restaurant-v1' }[lang] || '';
      expect(hub).toContain(`href="${appStartPathForLang(lang, lang, hubPractice)}"`);
      if (lang !== 'en') {
        expect(hub).not.toMatch(/<meta name="description" content="[^"]*Learn basic [^"]+ for free\./);
      }
      expect(hub).toContain(`href="/learn/${lang}/" aria-current="page"`);
      if (LEARN_TREATMENT_LANGS.has(lang)) {
        expect(hub).toContain('best-free-ai-language-tutor');
      } else {
        expect(hub).toContain('practice-speaking-online-free');
      }
      expect(conversationTutor).toContain(`<link rel="canonical" href="${conversationTutorUrl}">`);
      if (REVIEWED_BLOG_LANGS.has(lang)) {
        expect(conversationTutor).toContain('hreflang="x-default" href="https://hablaya.cloud/blog/es/free-ai-conversation-tutor/"');
        expect((conversationTutor.match(/rel="alternate" hreflang=/g) || [])).toHaveLength(5);
      } else {
        expect(conversationTutor).not.toContain('rel="alternate" hreflang=');
      }
      expect(conversationTutor).toContain('"@type": "BlogPosting"');
      expect(conversationTutor).not.toContain('"@type": "FAQPage"');
      expect(conversationTutor).toContain(`href="${expectedAppStart}"`);

      const aiGuideUrl = `https://hablaya.cloud/blog/${lang}/how-to-learn-a-language-with-ai/`;
      const aiGuide = read(`blog/${lang}/how-to-learn-a-language-with-ai/index.html`);
      expect(aiGuide).toContain(`<link rel="canonical" href="${aiGuideUrl}">`);
      expect(aiGuide).not.toContain('rel="alternate" hreflang=');
      expect(aiGuide).toContain('/images/blog/ai-tutor-interface.webp');
      expect(aiGuide).toContain('"primaryImageOfPage"');
      expect(aiGuide).toContain('blog-practice-prompt');
      expect(aiGuide).toContain(`href="${expectedAppStart}"`);
      if (EXPANSION_LANGS.includes(lang)) {
        for (const leak of BLOG_ENGLISH_CHROME_LEAKS) {
          expect(hub, `${lang}:learn leak:${leak}`).not.toContain(leak);
          expect(conversationTutor, `${lang}:conversation leak:${leak}`).not.toContain(leak);
          expect(aiGuide, `${lang}:growth leak:${leak}`).not.toContain(leak);
        }
      }
    }

    const enPwa = read('blog/en/pwa-language-learning-app/index.html');
    expect(enPwa).toContain('Free installable language learning app: what a PWA adds');
    expect(enPwa).toContain('Learn what an installable language learning PWA can and cannot do');
    expect(enPwa).toContain(`href="${appStartPathForLang('en', 'en')}"`);

    const enComparison = read('blog/en/hablaya-is-the-best/index.html');
    expect(enComparison).toContain('HablaYa: free AI speaking practice with no credit card');
    expect(enComparison).toContain('free browser-based AI tutor for real voice and text speaking practice in 16 languages');

    const trPractice = read('blog/tr/practice-speaking-online-free/index.html');
    expect(trPractice).toContain('Online ücretsiz konuşma pratiği: bugün başlama rehberi');
    expect(trPractice).toContain(`href="${appStartPathForLang('tr')}"`);
    expect(trPractice).not.toContain('Practice speaking online free: a guide to starting today');
    expect(trPractice).not.toContain('practice speaking English Spanish French online free');

    const trHub = read('learn/tr/index.html');
    const arHub = read('learn/ar/index.html');
    expect(trHub).toContain(`href="${appStartPathForLang('tr', 'tr')}"`);
    expect(arHub).toContain(`href="${appStartPathForLang('ar', 'ar')}"`);
    expect(trHub).not.toMatch(/<meta name="description" content="[^"]*Learn basic Turkish for free\./);
    expect(arHub).not.toMatch(/<meta name="description" content="[^"]*Learn basic Arabic for free\./);

    const idPwa = read('blog/id/pwa-language-learning-app/index.html');
    expect(idPwa).toContain('Aplikasi latihan berbicara AI gratis yang bisa diinstal');
    expect(idPwa).not.toContain('Installable language learning web app: why a PWA matters');

    const manifest = JSON.parse(read('manifest.json'));
    expect(manifest.description).toContain('practice in 16 languages');
    expect(manifest.description).toContain('practice in 16 languages');
    expect(manifest.description).not.toMatch(/course betas?|beta courses?/i);
    expect(manifest.description).not.toMatch(/AI-authored|externally certified|editorial review/i);
    expect(manifest.description).not.toMatch(/subscription|time-limited trial/i);

    const blogIndex = read('blog/index.html');
    expect(blogIndex).toContain('<link rel="canonical" href="https://hablaya.cloud/blog/">');
    expect(blogIndex).toContain('hreflang="x-default" href="https://hablaya.cloud/blog/"');
    expect(blogIndex).toContain('Free AI language-practice guides built for real speaking');
    expect(blogIndex).toContain('/app/head-seo.js');
    expect(blogIndex).not.toContain('googletagmanager.com/gtag/js');
    for (const lang of BLOG_LANGS) {
      expect(blogIndex).toContain(`href="/blog/${lang}/"`);
      expect(sitemap).toContain(`<loc>https://hablaya.cloud/blog/${lang}/</loc>`);
    }
    expect(seoHead).toContain('__hablaBlogSyncTheme');
    expect(seoHead).toContain('blog_cta_click');
    const spanish = read('blog/es/hablaya-is-the-best/index.html');
    expect(spanish).toContain('mejores sitios web online gratis para aprender a hablar otros idiomas');
    expect(spanish).toContain('mejores apps gratis para aprender a hablar otros idiomas');
    expect(read('blog/ar/hablaya-is-the-best/index.html')).toContain('<html lang="ar" dir="rtl" data-theme-preference="system" data-theme="light">');
    expect(read('learn/ar/index.html')).toContain('<html lang="ar" dir="rtl" data-theme-preference="system" data-theme="light">');
    expect(read('learn/es/index.html')).not.toContain('Spanish acquisition focus');
    expect(read('learn/en/index.html')).not.toContain('English acquisition focus');
    expect(read('learn/ar/index.html')).not.toContain('Arabic acquisition focus');

    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['submit:indexnow']).toBe('node scripts/submit-indexnow.mjs');
    expect(read('7c9e2a4f1b6d8c0e3f5a7b9d2c4e6f80.txt')).toBe('7c9e2a4f1b6d8c0e3f5a7b9d2c4e6f80\n');
    const indexNowDryRun = execFileSync(process.execPath, ['scripts/submit-indexnow.mjs', '--dry-run', '--url=https://hablaya.cloud/blog/', '--limit=5'], { encoding: 'utf8' });
    expect(indexNowDryRun).toContain('"dryRun": true');
    expect(indexNowDryRun).toContain('"keyLocation": "https://hablaya.cloud/7c9e2a4f1b6d8c0e3f5a7b9d2c4e6f80.txt"');
    expect(indexNowDryRun).toContain('https://hablaya.cloud/blog/');
  });

  it('keeps Voice 2.0 constrained viewport guards for captions and dock controls', () => {
    const css = read('style.css');
    const voice = read('app/views/voice2.js');
    const fixture = read('tests/voice2-layout-fixture.html');

    expect(css).toContain('v200 Voice mode responsive repair');
    expect(css).toContain('v206 Voice captions-off guard');
    expect(css).toContain('v218 Voice focus and app chrome controls');
    expect(css).toContain('v226 Ultra-minimal Talk density');
    expect(css).toContain('--voice2-expanded-rail-h');
    expect(css).toContain('--voice2-expanded-card-w');
    expect(css).toContain('body.app-shell .voice2-shell.cinema.voice2-shell-2026[data-density="ultra-minimal"] .voice2-setup-sheet .persona-carousel-host');
    expect(css).toContain('body.app-shell .voice2-shell.cinema.voice2-shell-2026[data-density="ultra-minimal"] .caption-stream[hidden]');
    expect(css).toContain('body.app-shell .talk-shell .voice2-shell.cinema.voice2-shell-2026[data-captions="off"] .caption-stream');
    expect(css).toContain('grid-template-columns: var(--vs-touch, 44px) minmax(0, 1fr) var(--vs-touch, 44px) !important;');
    expect(css).toContain('max-width: min(78ch, calc(100% - 24px));');
    expect(css).toContain('@media (max-width: 360px) and (max-height: 640px)');
    expect(css).toContain('@media (orientation: landscape) and (max-height: 500px)');
    expect(css).toContain('.dock-cta > span[data-i18n="voice2.connect"]');
    expect(css).toContain('.dock-more');
    expect(css).toContain('.voice2-more-menu');
    expect(css).toContain('[data-state="ended"] > :where(');
    expect(css).toContain('.cinema-stage.is-summary-mode');
    expect(css).toContain('.session-summary-actions');
    expect(css).toContain('display: none !important;');
    expect(css).toContain('height: 0 !important;');
    expect(voice).toContain('function syncCaptionsVisibility(root)');
    expect(voice).toContain('data-density="ultra-minimal"');
    expect(voice).toContain('const VOICE_TURN_HARD_TIMEOUT_MS = 180_000;');
    expect(voice).toContain("trackEvent('voice2_turn_timeout'");
    expect(voice).toContain('clearTimeout(hardTimeout);');
    expect(voice).toContain("const visible = captionsOn && (!!state.connected || experienceEnabled()) && state.visualState !== 'ended';");
    expect(voice).toContain('captionHost.hidden = !visible;');
    expect(voice).toContain("captionHost.setAttribute('aria-hidden', visible ? 'false' : 'true');");
    expect(read('app/components/captionStream.js')).toContain('let renderedText = null;');
    expect(read('app/components/captionStream.js')).toContain('if (nextText === current.text) return;');
    expect(voice).toContain('data-act="fullscreen-toggle"');
    expect(voice).not.toContain('dock-caption-mode');
    expect(voice).not.toContain('dock-help');
    expect(voice).toContain("window.dispatchEvent(new CustomEvent('habla:fullscreen-toggle'");
    expect(voice).toContain('const shouldPromptForSupport = state.turns >= 1;');
    expect(voice.indexOf('cleanup();')).toBeLessThan(voice.indexOf("maybeShowSupportPrompt('voice_session_end')"));
    expect(fixture).toContain("state === 'ended'");
    expect(fixture).toContain('cinema-session-summary');
    expect(fixture).toContain('data-density="ultra-minimal"');
    expect(fixture).toContain('voice2-more-menu');
    expect(fixture).not.toContain('voice2-settings-rail');
    expect(fixture).not.toContain('dock-caption-mode');
    expect(fixture).not.toContain('dock-help');
    expect(fixture).not.toContain('voice2-live-lang-btn');
  });

  it('keeps Voice assistant subtitles tied to spoken TTS chunks', () => {
    const voice = read('app/views/voice2.js');
    const captions = read('app/components/captionStream.js');

    expect(voice).toContain('let assistantCaptionShown = false;');
    expect(voice).toContain('function showSpokenCaption()');
    expect(voice).toContain("captions?.append({ role: 'assistant', text: chunkText, persona: turnContext.persona });");
    expect(voice).toContain('showSpokenCaption();');
    expect(voice).toContain("captions?.finalizeAssistantLine?.(null, { preserveCurrent: true });");
    expect(voice).toContain('fullText += cleanDelta;');
    expect(voice).toContain('buffer += cleanDelta;');
    expect(voice).not.toContain("captions?.update({ role: 'assistant', text: fullText, isDelta: true });");
    expect(captions).toContain('options?.preserveCurrent');
  });

  it('keeps the Voice 2.0 mobile persona carousel compact and fixture-covered', () => {
    const css = read('style.css');
    const fixture = read('tests/voice2-layout-fixture.html');
    const carousel = read('app/components/personaCarousel.js');

    expect(css).toContain('v153 Voice persona carousel: premium mobile rail');
    expect(css).toContain('v200 Voice mode responsive repair');
    expect(css).toContain('.persona-chip-copy');
    expect(css).toContain('.persona-chip-scene');
    expect(css).toContain('.persona-carousel-host {\n  position: relative;\n  z-index: 6;\n  width: 100%;\n  min-width: 0;\n  padding: 0;\n}');
    expect(css).toContain('width: var(--voice2-expanded-card-w);');
    expect(css).toContain('grid-template-rows: var(--voice2-expanded-portrait) minmax(0, auto);');
    expect(css).toContain('mask-image: linear-gradient(90deg, transparent, var(--legacy-color-000) 8%, var(--legacy-color-000) 92%, transparent);');
    expect(css).toContain('grid-template-rows: auto auto minmax(var(--voice2-stage-min), 1fr) auto auto;');
    expect(css).toContain('.voice2-setup-sheet .persona-carousel-host {\n  grid-column: 1 / -1;\n  grid-row: auto !important;\n  display: block;\n  min-height: 64px !important;');
    expect(css).toContain('[data-persona-carousel="expanded"] .caption-stream');
    expect(css).toContain(':has(.persona-carousel:not([data-collapsed="true"])) .caption-stream');
    expect(css).toContain('body.app-shell .voice2-shell.cinema.voice2-shell-2026[data-density="ultra-minimal"] .persona-carousel-host');
    expect(css).toContain('body.app-shell .voice2-shell.cinema.voice2-shell-2026[data-density="ultra-minimal"] .voice2-setup-sheet .persona-carousel-host');
    expect(css).toContain('@media (orientation: landscape) and (max-height: 500px)');
    expect(css).toContain('.persona-card-bio {\n    display: none;\n  }');
    expect(fixture).toContain("const carouselMode = params.get('carousel') || 'collapsed';");
    expect(fixture).toContain("shell.dataset.personaCarousel = carouselMode === 'expanded' && setupMode === 'expanded' ? 'expanded' : 'collapsed';");
    expect(fixture).toContain('data-slot="track"');
    expect(fixture).toContain('persona-chip-copy');
    expect(fixture).toContain('dock-more');
    expect(fixture).toContain('voice2-more-menu');
    expect(fixture.indexOf('data-slot="setup-sheet"')).toBeLessThan(fixture.indexOf('data-slot="personas"'));
    expect(carousel).toContain('persona-chip-scene');
    expect(carousel).toContain("setAttribute('data-persona-carousel', collapsed ? 'collapsed' : 'expanded')");
    expect(carousel).toContain('title="${escapeHTML(p.name)} - ${escapeHTML(bio)}"');
  });

  it('keeps landing and app theme storage interoperable', () => {
    const seoHead = read('app/head-seo.js');
    expect(read('scripts/generate-seo-content.mjs')).not.toContain('ASSET_VERSION');

    expect(read('index.html')).toContain('class="theme-icon"');
    expect(read('script.js')).toContain("localStorage.setItem('habla.themePreference', preference)");
    expect(read('script.js')).toContain("icon.innerHTML = landingSvgIcon(iconName)");
    expect(read('script.js')).toContain('function landingSvgIcon');
    expect(read('script.js')).toContain("window.HablaTheme.apply(window.HablaTheme.cycle(), { emit: true })");
    expect(read('app/boot.js')).toContain("localStorage.getItem('habla.themePreference')");
    expect(read('app/boot.js')).toContain("localStorage.getItem('theme')");
    expect(read('app/views/settings.js')).toContain('data-theme-preference="system"');
    expect(read('app/views/settings.js')).toContain("window.HablaTheme.apply(next, { emit: true })");
    expect(read('app/views/settings.js')).toContain('aria-pressed="false"');
    expect(read('app/views/settings.js')).toContain("button.setAttribute('aria-pressed', String(active))");
    expect(read('app/views/settings.js')).toContain("window.addEventListener('habla:theme-change', syncThemeChoiceControls");
    expect(read('app/head-app.js')).toContain("localStorage.getItem('habla.themePreference')");
    expect(read('app/head-landing.js')).toContain("localStorage.getItem('habla.themePreference')");
    expect(read('app/head-app.js')).toContain('window.HablaLocale.init()');
    expect(read('app/head-landing.js')).toContain('window.HablaLocale.init()');
    expect(read('app/head-admin.js')).toContain("localStorage.getItem('admin.theme')");
    expect(read('app/head-admin.js')).toContain('meta[name="theme-color"]');
    expect(read('admin.html')).toContain('<meta name="theme-color" content="#f8fafc">');
    expect(read('admin-dashboard.js')).toContain("localStorage.getItem('habla.themePreference')");
    expect(read('admin-dashboard.js')).toContain("window.HablaTheme.apply(next, { emit: true })");
    expect(read('admin-dashboard.js')).toContain('themeMeta.setAttribute');
    const appThemeToggles = read('app.html').match(/data-action="theme-toggle"[^>]*data-i18n-aria="a11y\.changeTheme"/g) || [];
    expect(appThemeToggles).toHaveLength(1);
    expect(read('app.html')).toContain('value="theme" data-action="theme-toggle"');
    expect(read('app.html')).toContain('data-theme-state>System</span>');
    expect(read('app.html')).toContain('data-theme-preference="system"');
    expect(seoHead).toContain("localStorage.getItem('habla.themePreference')");
    expect(seoHead).toContain("localStorage.getItem('habla.theme') || localStorage.getItem('theme')");
    expect(seoHead).toContain("[data-blog-theme-toggle], [data-public-theme-toggle]");
    expect(seoHead).toContain("[data-blog-theme-icon], [data-public-theme-icon]");
    expect(seoHead).toContain("button.getAttribute('aria-label') || 'Change theme'");
    expect(seoHead).not.toContain('Switch to light theme');
    expect(seoHead).not.toContain('Switch to dark theme');
    for (const file of ['privacy.html', 'terms.html']) {
      const html = read(file);
      expect(html).toContain('<html lang="es" data-theme-preference="system" data-theme="light">');
      expect(html).toContain('<meta name="color-scheme" content="light dark">');
      expect(html).toContain('/app/head-seo.js');
      expect(html).toContain('/design-tokens.css');
      expect(html).toContain('data-public-theme-toggle');
      expect(html).toContain('data-public-theme-icon');
      expect(html).toContain('aria-label="Cambiar tema"');
      expect(html).toContain('[data-theme="dark"]');
      expect(html).toContain('--accent: var(--hy-color-accent);');
    }
    expect(read('blog/ar/hablaya-is-the-best/index.html')).toContain('aria-label="تغيير المظهر"');
    expect(read('blog/es/hablaya-is-the-best/index.html')).toContain('aria-label="Cambiar tema"');
    expect(read('blog/en/hablaya-is-the-best/index.html')).toContain('aria-label="Change theme"');
    expect(read('app/boot.js')).toContain("window.addEventListener('habla:theme-change', () => applyThemeFromStorage())");
  });

  it('keeps core motion native, reduced-motion safe, and offline independent', () => {
    const motion = read('app/lib/motion.js');
    expect(motion).toContain('function animateNative');
    expect(motion).toContain('element.animate(keyframes, options)');
    expect(motion).toContain('if (reduceMotion()) return;');
    expect(motion).not.toContain('GSAP_URL');
    expect(motion).not.toContain('loadGsap');
    expect(motion).not.toContain('LOTTIE_URL');
    expect(motion).not.toContain('lottiePlay');
    expect(motion).toContain("import('@tsparticles/confetti')");
  });

  it('keeps the two primary You tabs evenly distributed without a mobile overflow rail', () => {
    const css = read('style.css');
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(css).toContain('body.app-shell .you-shell .you-tabs::-webkit-scrollbar {\n    display: none;');
  });

  it('keeps live voice tutor switches guarded against stale audio', () => {
    const voice = read('app/views/voice2.js');
    const apiClient = read('app/api.js');
    const track = read('lib/analytics-events.js');

    expect(voice).toContain('personaSegmentId');
    expect(voice).toContain('state.personaSegmentId += 1');
    expect(voice).toContain("state.turnController?.abort?.('persona_switch')");
    expect(voice).toContain("state.turnController?.abort?.('voice_cleanup')");
    expect(voice).toContain('const turnState = state');
    expect(voice).toContain('if (state !== turnState) return');
    expect(voice).toContain('onAudioReady');
    expect(voice).toContain('function bindActiveAudio');
    expect(voice).toContain('stopAudioPlayback(previousAudio, previousStop)');
    expect(voice).toContain("trackEvent('voice2_audio_watchdog_stop'");
    expect(voice).not.toContain('activeAudioUrl');
    expect(voice).toContain('previousText');
    expect(voice).toContain('spokenChunkKeys');
    expect(voice).toContain("trackEvent('voice2_tts_chunk_duplicate_suppressed'");
    expect(voice).toContain('voice2_persona_voice_fallback');
    expect(voice).toContain("api('/api/voice/status'");
    expect(voice).toContain('state.ttsWebSocketEnabled !== true');
    expect(voice).toContain("api('/api/voice/tts-token'");
    expect(voice).toContain('silent: true');
    expect(apiClient).toContain('const quietErrors = opts.silent === true');
    expect(apiClient).toContain('if (!quietErrors) console.warn');
    expect(track).toContain("'voice2_audio_watchdog_stop'");
    expect(track).toContain("'voice2_tts_chunk_duplicate_suppressed'");
    expect(track).toContain("'voice2_persona_voice_fallback'");
  });

  it('keeps target-language pickers from offering the learner native language', () => {
    const chat = read('app/views/chat.js');
    const voice = read('app/views/voice2.js');

    expect(chat).toContain('canUsePracticeTargetLanguage(next, state.nativeLanguage)');
    expect(chat).toContain('pickPracticeTargetLanguage(state.language, state.nativeLanguage, \'en\')');
    expect(chat).toContain('exclude: [state.nativeLanguage]');

    expect(voice).toContain('LANG_LIST.filter((lang) => lang.code !== state.nativeLanguage)');
    expect(voice).toContain('canUsePracticeTargetLanguage(code, state.nativeLanguage)');
    expect(voice).toContain('pickPracticeTargetLanguage(state.language, state.nativeLanguage, \'en\')');
    expect(voice).toContain('exclude: [state.nativeLanguage]');
  });

  it('keeps Talk text mode delegated to chat and voice mode delegated to voice2', () => {
    const talk = read('app/views/talk.js');

    expect(talk).toContain('preferredTalkMode(params, currentUser()?.uid)');
    expect(talk).toContain("return mode === 'voice' ? import('./voice2.js') : import('./chat.js');");
    expect(talk).toContain("if (mode === 'text')");
    expect(talk).toContain('delete next.mode');
    expect(talk).toContain('id="talk-mode-voice"');
    expect(talk).toContain('id="talk-mode-text"');
    expect(talk).toContain('aria-controls="talk-mode-panel"');
    expect(talk).toContain('role="tabpanel"');
    expect(talk).toContain('_restoreModeFocus = mode;');
    expect(talk).toContain('focus({ preventScroll: true })');
  });

  it('keeps Games deep links compatible while Play owns the learner-facing destination', () => {
    const html = read('app.html');
    const router = read('app/router.js');
    const boot = read('app/boot.js');
    const practice = read('app/views/practice.js');
    const css = read('style.css');
    const sw = read('sw.js');
    const en = JSON.parse(read('i18n/en.json'));
    const es = JSON.parse(read('i18n/es.json'));

    expect(router).toContain("games:      () => import('./views/games.js')");
    expect(html).not.toContain('data-i18n="nav.games">Juegos</span>');
    expect(html).toContain('data-view="games"');
    expect(router).toContain("games:    (p) => ({ name: 'practice'");
    expect(router).toContain("section: p.section || 'quick-games'");
    expect(html).toContain('<section class="view" data-view="games" hidden></section>');
    expect(practice).toContain('class="btn btn-ghost practice-games-cta');
    expect(practice).toContain("practiceRouteHref('games', {}, courseContext)");
    expect(practice).toContain('fa-solid fa-gamepad');
    expect(practice).toContain("tr('play.openArcade')");
    expect(sw).not.toContain("'/app/views/games.js'");
    expect(sw).toContain('RUNTIME_LIMIT = 80');
    expect(boot).toContain("'.games-hero'");
    expect(css).toContain('.app-shell .games-shell');
    expect(css).toContain('.app-shell .image-quest-board');
    expect(css).toContain('.app-shell .image-quest-visual');
    expect(css).toMatch(/\.app-shell \.image-quest-scene\s*\{[^}]*grid-template-columns:\s*minmax\(160px,\s*0\.92fr\)\s+minmax\(0,\s*1fr\);/s);
    expect(css).toMatch(/\.app-shell \.image-quest-options\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/s);
    expect(css).toMatch(/\.app-shell \.sound-pop-bubble\s*\{[^}]*min-height:\s*132px;/s);
    expect(css).toContain('v216 games/activity learning feedback');
    expect(css).toContain('body.app-shell .game-learning-feedback');
    expect(css).toMatch(/body\.app-shell \.game-learning-feedback-copy \.btn\s*\{[^}]*min-height:\s*44px;/s);
    expect(css).toMatch(/body\.app-shell \.sound-pop-bubble:disabled\s*\{[^}]*cursor:\s*not-allowed;/s);
    expect(css).toContain('body.app-shell .practice-activity-coach');
    expect(css).toMatch(/@media \(max-width: 420px\)\s*\{[\s\S]*?\.app-shell \.games-stage\s*\{[^}]*margin-inline:\s*-12px;[^}]*padding:\s*10px;/s);
    expect(css).toMatch(/@media \(max-width: 420px\)\s*\{[\s\S]*?\.app-shell \.image-quest-options,[\s\S]*?\.app-shell \.sound-pop-bubbles\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s);
    expect(css).toContain('.app-shell .practice-hero-visual');
    expect(css).toContain('.app-shell .practice-flow-grid');
    expect(css).toContain('v231 flagship Practice discovery');
    expect(css).toMatch(/body\.app-shell \.practice-games-cta\s*\{[^}]*min-height:\s*44px;/s);
    expect(css).toMatch(/@media \(max-width: 420px\)\s*\{[\s\S]*?body\.app-shell \.practice-games-cta\s*\{[^}]*width:\s*100%;/s);
    expect(css).toContain('v214 whole-app polish');
    expect(css).toContain('.app-shell .practice-activity-section');
    expect(css).toContain('.app-shell .games-save-status');
    expect(css).toContain('.vocab-health-meter');
    expect(css).toContain('.vocab-lab-results');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 88px minmax(0, 1fr) minmax(0, 1fr);');
    expect(en.nav.games).toBe('Games');
    expect(es.nav.games).toBe('Juegos');
    expect(en.games.allGames).toBe('All games');
    expect(es.games.allGames).toBe('Todos los juegos');
  });

  it('renders Games and Practice responsive fixtures from production view hooks', () => {
    const games = read('app/views/games.js');
    const practice = read('app/views/practice.js');
    const gamesFixture = read('tests/games-layout-fixture.html');
    const practiceFixture = read('tests/practice-layout-fixture.html');

    expect(games).toContain('function renderGamesFixture(');
    expect(games).toContain('renderFixture: renderGamesFixture');
    expect(gamesFixture).toContain("__gamesTest.renderFixture(document.querySelector('[data-games-fixture-root]'))");
    expect(gamesFixture).not.toContain('class="games-shell games-arcade-shell');
    expect(practice).toContain('renderHubFixture: (root');
    expect(practiceFixture).toContain('__practiceTest.renderHubFixture(');
    expect(practiceFixture).not.toContain('class="practice-shell practice-studio');
  });

  it('keeps realtime voice startup and empty turns recoverable', () => {
    const voice = read('app/views/voice2.js');
    const track = read('lib/analytics-events.js');

    expect(voice).toContain('realtimeFailureHandled');
    expect(voice).toContain('handleRealtimeSttClose');
    expect(voice).toContain('onClose: (details) => handleRealtimeSttClose');
    expect(voice).toContain('recordRealtimeReconnectAttempt');
    expect(voice).toContain('voice2_realtime_stt_reconnect');
    expect(voice).toContain('isRealtimeSttOpen(state.realtimeStt)');
    expect(voice).toContain('DUPLICATE_FINAL_SUPPRESS_MS = 8_000');
    expect(voice).toContain('DUPLICATE_TURN_SUPPRESS_MS = 8_000');
    expect(voice).toContain('isDuplicateFinalAfterTurn(clean, now)');
    expect(voice).toContain('shouldSuppressDuplicateVoiceTurn(clean, now)');
    expect(voice).toContain('markVoiceTurnSubmitted(text, duplicate.key)');
    expect(voice).toContain('markVoiceTurnSettled(text)');
    expect(voice).toContain('resetRealtimeDuplicateGuard()');
    expect(voice).toContain("trackEvent('voice2_realtime_final_duplicate_suppressed'");
    expect(voice).toContain("trackEvent('voice2_turn_duplicate_suppressed'");
    expect(voice).toContain("code: 'reconnect_limit'");
    expect(voice).toContain('if (state === startState) state.realtimeSttStarting = false;');
    expect(voice).toContain("stage: 'turn_empty'");
    expect(voice).toContain("evt.error === 'empty_assistant_reply'");
    expect(voice).not.toContain("throw new Error('empty_assistant_reply')");
    expect(track).toContain("'voice2_realtime_final_duplicate_suppressed'");
    expect(track).toContain("'voice2_realtime_stt_reconnect'");
    expect(track).toContain("'voice2_turn_duplicate_suppressed'");
    expect(track).toContain("'voice2_turn_complete'");
  });

  it('keeps surfaced marketing claims honest and non-metric based', () => {
    const surfaced = [
      'index.html',
      'script.js',
      'i18n/en.json',
      'i18n/es.json',
      'i18n/pt.json',
      'i18n/fr.json',
      'i18n/it.json',
    ].map(read).join('\n');

    expect(surfaced).not.toMatch(/Pronunciation \+12|Pronunciaci[oó]n \+12|Pron[uú]ncia \+12|Prononciation \+12|Pronuncia \+12/);
    expect(surfaced).not.toMatch(/14-day streak|Racha de 14|Sequ[eê]ncia de 14|S[eé]rie de 14|Serie di 14/);
    expect(surfaced).not.toMatch(/sub-second|you'll never hit|no los vas a tocar|não vai bater|ne les atteindrez jamais|non li toccherai mai/);
    expect(surfaced).not.toMatch(/No card, no limits|Sin tarjeta, sin l[ií]mites|Sem cart[aã]o, sem limites|pas de limites|nessun limite/i);
    expect(surfaced).not.toMatch(/Students Love HablaYa|SUCCESS STORIES|HISTORIAS DE [ÉE]XITO|HIST[ÓO]RIAS DE SUCESSO/);
    expect(surfaced).not.toMatch(/Unlimited conversations|Conversaciones ilimitadas|Conversas ilimitadas/);
    expect(surfaced).not.toMatch(/A1\s*(?:â†’|→|-|to|a|ao|Ã |à|hasta|da)\s*C2/i);
    expect(surfaced).not.toMatch(/opens at A1|empieza en A1|abre en A1|abre em A1|s'ouvre .* A1|parte da A1/i);
  });

  it('keeps generated CEFR SEO copy aligned with the A0-C2 product range', () => {
    const generatedCefrCopy = [
      'scripts/generate-seo-content.mjs',
      ...BLOG_LANGS.map((lang) => `blog/${lang}/cefr-conversation-practice/index.html`),
      ...BLOG_LANGS.map((lang) => `learn/${lang}/index.html`),
    ].map(read).join('\n');

    expect(generatedCefrCopy).not.toMatch(/A1\s*(?:â†’|→|-|to|a|ao|Ã |à|hasta|da|bis)\s*C2/i);
    expect(generatedCefrCopy).not.toMatch(/A1(?:から| 到 |부터| إلى )\s*C2/i);
    expect(generatedCefrCopy).not.toMatch(/Empieza en A1|Begin met A1-scènes|Evet\. A1 sahneleri/i);
    expect(generatedCefrCopy).toContain('Intro - CEFR A0');
    expect(generatedCefrCopy).toContain('Basic - CEFR A1/A2');
    expect(generatedCefrCopy).toContain('Intermediate - CEFR B1/B2');
    expect(generatedCefrCopy).toContain('Advanced - CEFR C1/C2');
    expect(generatedCefrCopy).toContain('Learn basic English for free.');
    expect(generatedCefrCopy).toContain('CEFR A0–C2');
    expect(generatedCefrCopy).not.toMatch(/>\s*A0-C2\s*</);
    expect(read('llms.txt')).toContain('Practice includes voice, text, pronunciation feedback, saved vocabulary, progress tools, and installable PWA access.');

    const localeRows = BLOG_LANGS.map((lang) => JSON.parse(read(`i18n/${lang}.json`)));
    for (const locale of localeRows) {
      expect(locale.chat.promptCards.a0Survival.title).toContain('Intro - CEFR A0');
      expect(locale.difference.old4).toContain('Basic - CEFR A2');
    }

    const appLevelCopy = [
      'app/components/personaCarousel.js',
      'app/views/karaoke.js',
      'app/views/vocab.js',
    ].map(read).join('\n');
    expect(appLevelCopy).toContain('friendlyCefrLevelLabel');
  });

  it('does not reintroduce reachable pricing or testimonial sections', () => {
    const html = read('index.html');

    expect(html).not.toMatch(/id=["']pricing["']/);
    expect(html).not.toMatch(/class=["'][^"']*testimonials/);
    expect(html).not.toMatch(/data-i18n=["'](?:pricing|testimonials)["']/);
  });

  it('keeps touched responsive CSS invariants stable', () => {
    const css = read('style.css');

    expect(css).toContain('.hero-title {\n  font-family: var(--font-display);\n  font-weight: 900;\n  font-size: 4rem;');
    expect(css).toContain('@media (min-width: 1180px) and (max-height: 760px)');
    expect(css).toContain('body:not(.app-shell) .hero-trust li:nth-child(n+5)');
    expect(css).not.toMatch(/\.hero-title\s*\{[^}]*font-size:\s*clamp\([^}]*vw/i);
    expect(css).not.toMatch(/\.app-shell \.practice-hero h1\s*\{[^}]*font-size:\s*clamp\([^}]*vw/i);
    expect(css).toMatch(/\.app-shell \.practice-card\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*86px minmax\(0,\s*1fr\) auto;[^}]*min-width:\s*0;[^}]*min-height:\s*118px;/s);
    expect(css).toMatch(/\.app-shell \.practice-card-text strong\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
    expect(css).toContain('.app-shell .you-tab:focus-visible');
    expect(css).toContain('.vocab-empty {\n  display: flex; flex-direction: column; align-items: center; gap: 12px;\n  min-height: 260px;');
    expect(css).toContain('.app-shell .home-next .btn-next-primary,\n  .app-shell .home-next .btn-next-secondary { flex: 1 1 100%; justify-content: center; }');
  });

  it('keeps the localized hero rotator from drawing words on top of each other', () => {
    const css = read('style.css');
    const script = read('script.js');

    expect(css).toMatch(/\.hero-title > \.hero-rotator\s*\{[^}]*column-gap:\s*0\.4em;[^}]*row-gap:\s*0\.28em;[^}]*min-width:\s*0;/s);
    expect(css).toMatch(/\.rotator-words\s*\{[^}]*display:\s*inline-grid;[^}]*inline-size:\s*var\(--rotator-word-width,\s*max-content\);[^}]*overflow:\s*hidden;[^}]*text-align:\s*start;/s);
    expect(css).toMatch(/\.rotator-word\s*\{[^}]*grid-area:\s*word;[^}]*justify-self:\s*start;[^}]*inline-size:\s*max-content;[^}]*text-align:\s*start;[^}]*opacity:\s*0;[^}]*transform:\s*translateY\(110%\);/s);
    expect(css).toContain('.rotator-word[hidden] {\n  display: none;\n}');
    expect(css).toContain('.rotator-word:not(.is-active):not(.is-leaving) {\n  visibility: hidden;\n}');
    expect(script).toContain("wrap.dataset.rotatorInitialized = 'true'");
    expect(script).toContain('function syncHeroWordRotator()');
    expect(script).toContain('wrap.style.setProperty(\'--rotator-word-width\'');
    expect(script).toContain('word.hidden = !(isActive || isLeaving);');
    expect(script).toContain('document.fonts.ready.then(scheduleHeroWordRotatorSync)');
    expect(script).toContain('const transitionMs = 340;');
    const intervalStart = script.indexOf('window.setInterval(() => {');
    const leavingCall = script.indexOf('setHeroRotatorVisibleWord(words, -1, idx)', intervalStart);
    const nextActiveCall = script.indexOf('setHeroRotatorVisibleWord(words, idx)', leavingCall);
    expect(leavingCall).toBeGreaterThan(intervalStart);
    expect(nextActiveCall).toBeGreaterThan(leavingCall);
  });

  it('keeps landing language flags local while compact code badges stay hydrated', () => {
    const landing = read('index.html');
    const script = read('script.js');
    const css = read('style.css');
    const introSelector = landing.match(/<div class="intro-language-selector">([\s\S]*?)<\/div>/)?.[1] || '';
    const languageSelect = landing.match(/<select id="language-select"[\s\S]*?<\/select>/)?.[0] || '';
    const introLangs = Array.from(introSelector.matchAll(/data-lang="([^"]+)"/g), (match) => match[1]);
    const introBadgeCodes = Array.from(introSelector.matchAll(/data-lang-badge="([^"]+)"/g), (match) => match[1]);
    const selectLangs = Array.from(languageSelect.matchAll(/<option value="([^"]+)"/g), (match) => match[1]);
    const cardLangs = Array.from(landing.matchAll(/data-lang-card="([^"]+)"/g), (match) => match[1]);
    const flagSrcs = Array.from(landing.matchAll(/class="lang-flag-image" src="\/images\/flags\/([^"]+)\.svg"/g), (match) => match[1]);

    expect(introLangs).toEqual(BLOG_LANGS);
    expect(introBadgeCodes).toEqual(BLOG_LANGS);
    expect(selectLangs).toEqual(BLOG_LANGS);
    expect(cardLangs).toEqual(BLOG_LANGS);
    expect(flagSrcs).toHaveLength(BLOG_LANGS.length);
    expect([...new Set(flagSrcs)].sort()).toEqual([...BLOG_LANGS].sort());
    expect(landing.match(/class="lang-flag-image"[^>]+width="46" height="32"/g)).toHaveLength(BLOG_LANGS.length);
    expect(landing).toContain('data-lang="ar" aria-label="العربية"');
    expect(landing).not.toMatch(/class="lang-flag-big"\s+data-lang-badge/);
    for (const lang of BLOG_LANGS) {
      expect(read(`images/flags/${lang}.svg`)).toContain('<svg');
    }

    const resolver = read('app/language-resolver.js');
    expect(resolver).toContain("var SUPPORTED = ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru']");
    expect(resolver).toContain("var RTL = ['ar']");
    expect(resolver).toContain("var STORAGE_KEY = 'habla.lang'");
    expect(resolver).toContain("var LEGACY_STORAGE_KEY = 'selectedLanguage'");
    expect(resolver).toContain('function langFromHash(hash)');
    expect(resolver).toContain('function langFromNavigator(navigatorLike)');
    expect(script).toContain('const LANDING_LANGS = window.HablaLocale.SUPPORTED_LANGS.slice()');
    expect(script).not.toContain('LANDING_I18N_ASSET_V');
    expect(script).toContain("fetch(`/i18n/${code}.json`, { cache: 'no-cache' })");
    expect(script).toContain("[data-i18n], [data-i18n-aria], [data-i18n-alt], [data-llm-prompt-i18n]");
    expect(script).toContain('getLandingTranslation(lang, k)');
    expect(script).toContain('const nextLang = window.HablaLocale.setLanguage(lang)');
    expect(script).toContain('return window.HablaLocale.applyToDocument(lang)');
    expect(script).toContain('const LANGUAGE_BADGE_LABELS = {');
    for (const lang of BLOG_LANGS) {
      expect(script).toContain(`${lang}: '${lang.toUpperCase()}'`);
    }
    expect(script).toContain("all: 'ALL'");
    expect(script).toContain('function languageBadgeSvg');
    expect(script).toContain('width="32" height="32"');
    expect(script).toContain('data-lang-badge-svg="${key}"');
    expect(script).toContain("root.querySelectorAll('[data-lang-badge]')");
    expect(script).not.toMatch(/flagcdn|twemoji|emoji/i);

    expect(css).toMatch(/\[data-lang-badge\]\s*\{[^}]*width:\s*1\.35em;[^}]*height:\s*1\.35em;[^}]*min-width:\s*1\.35em;/s);
    expect(css).toMatch(/\[data-lang-badge\]\s*>\s*\.lang-code-icon\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;/s);
    expect(css).toMatch(/\.lang-btn\s+\[data-lang-badge\]\s*\{[^}]*width:\s*1\.2rem;[^}]*height:\s*1\.2rem;[^}]*min-width:\s*1\.2rem;/s);
    expect(css).toMatch(/\.lang-flag-big\[data-lang-badge\]\s*\{[^}]*width:\s*2\.4rem;[^}]*height:\s*2\.4rem;[^}]*min-width:\s*2\.4rem;/s);
    expect(css).toMatch(/\.lang-flag-big\s+\.lang-code-icon\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;/s);
    expect(css).toMatch(/\.lang-flag-image\s*\{[^}]*width:\s*46px;[^}]*height:\s*32px;[^}]*object-fit:\s*cover;[^}]*border-radius:\s*8px;/s);
  });

  it('keeps landing and dashboard copy covered for every UI language', () => {
    const landing = read('index.html');
    const landingKeys = new Set([
      ...Array.from(landing.matchAll(/data-i18n(?:-aria|-alt)?="([^"]+)"/g), (match) => match[1]),
      ...Array.from(landing.matchAll(/data-llm-prompt-i18n="([^"]+)"/g), (match) => match[1]),
    ]);
    const runtimeKeys = staticRuntimeI18nKeys();
    const enFlat = flattenI18n(JSON.parse(read('i18n/en.json')));
    const dashboardKeys = Object.keys(enFlat)
      .filter((key) => DASHBOARD_I18N_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}.`)));
    const requiredKeys = [...new Set([...landingKeys, ...dashboardKeys, ...runtimeKeys])];
    const requiredRuntimeKeys = [
      'cafe.send',
      'chat.history.title',
      'chat.history.today',
      'chat.history.yesterday',
      'chat.history.thisWeek',
      'chat.history.thisMonth',
      'chat.history.older',
      'common.dismiss',
      'common.emptyTitle',
      'common.emptyBody',
      'home.freshStartTitle',
      'home.freshStartBody',
      'home.freshStartCta',
      'home.loop.goalLabel',
      'learn.library.due',
      'nav.learn',
      'roadmap.complete',
      'langPicker.searchPlaceholder',
      'langPicker.searchLabel',
      'langPicker.noMatches',
      'plan.loadFailedTitle',
      'plan.loadFailedBody',
      'leagues.loadFailedTitle',
      'leagues.loadFailedBody',
    ];
    const badDeckTerms = [
      'Cubierta abierta',
      'Conv\u00e9s aberto',
      'Pont ouvert',
      'Ponte aperto',
      '\u5f00\u653e\u5f0f\u7532\u677f',
      '\u30aa\u30fc\u30d7\u30f3\u30c7\u30c3\u30ad',
      '\uc624\ud508 \ub370\ud06c',
      '\u0633\u0637\u062d \u0645\u0641\u062a\u0648\u062d',
      '\u0633\u0637\u062d \u0627\u0644\u0633\u0641\u064a\u0646\u0629',
      'votre deck',
      'seu deck',
      'tuo mazzo',
      'Dein Deck',
      '\u30c7\u30c3\u30ad',
      '\ub370\ud06c',
      '\u5957\u724c',
      '\u7532\u677f',
    ];
    const expectedNav = {
      es: { today: 'Hoy', learn: 'Aprender', talk: 'Hablar', practice: 'Jugar', progress: 'Progreso', talkVoice: 'Habla con tu tutor' },
      en: { today: 'Today', learn: 'Learn', talk: 'Talk', practice: 'Play', progress: 'Progress', talkVoice: 'Talk to your tutor' },
      pt: { today: 'Hoje', learn: 'Aprender', talk: 'Falar', practice: 'Jogar', progress: 'Progresso', talkVoice: 'Fale com seu tutor' },
      fr: { today: 'Aujourd’hui', learn: 'Apprendre', talk: 'Parler', practice: 'Jouer', progress: 'Progrès', talkVoice: 'Parler avec votre tuteur' },
      it: { today: 'Oggi', learn: 'Impara', talk: 'Parla', practice: 'Gioca', progress: 'Progressi', talkVoice: 'Parla con il tuo tutor' },
      de: { today: 'Heute', learn: 'Lernen', talk: 'Sprechen', practice: 'Spielen', progress: 'Fortschritt', talkVoice: 'Mit deinem Tutor sprechen' },
      ja: { today: '今日', learn: '学ぶ', talk: '話す', practice: 'プレイ', progress: '進捗', talkVoice: 'チューターと話す' },
      zh: { today: '今天', learn: '学习', talk: '开口说', practice: '游玩', progress: '进度', talkVoice: '和你的导师说话' },
      ko: { today: '오늘', learn: '배우기', talk: '말하기', practice: '플레이', progress: '진도', talkVoice: '튜터와 말하기' },
      ar: { today: 'اليوم', learn: 'تعلّم', talk: 'تحدث', practice: 'العب', progress: 'تقدم', talkVoice: 'تحدث إلى معلّمك' },
      hi: { today: '\u0906\u091c', learn: '\u0938\u0940\u0916\u0947\u0902', talk: '\u092c\u093e\u0924 \u0915\u0930\u0947\u0902', practice: '\u0916\u0947\u0932\u0947\u0902', progress: '\u092a\u094d\u0930\u0917\u0924\u093f', talkVoice: '\u0905\u092a\u0928\u0947 \u091f\u094d\u092f\u0942\u091f\u0930 \u0938\u0947 \u092c\u093e\u0924 \u0915\u0930\u0947\u0902' },
      nl: { today: 'Vandaag', learn: 'Leren', talk: 'Praten', practice: 'Spelen', progress: 'Voortgang', talkVoice: 'Praat met je tutor' },
      pl: { today: 'Dzi\u015b', learn: 'Nauka', talk: 'M\u00f3w', practice: 'Graj', progress: 'Post\u0119py', talkVoice: 'Porozmawiaj z tutorem' },
      tr: { today: 'Bug\u00fcn', learn: '\u00d6\u011fren', talk: 'Konu\u015f', practice: 'Oyna', progress: '\u0130lerleme', talkVoice: 'E\u011fitmeninle konu\u015f' },
      id: { today: 'Hari ini', learn: 'Belajar', talk: 'Bicara', practice: 'Bermain', progress: 'Kemajuan', talkVoice: 'Bicara dengan tutor' },
      ru: { today: '\u0421\u0435\u0433\u043e\u0434\u043d\u044f', learn: '\u0423\u0447\u0438\u0442\u044c\u0441\u044f', talk: '\u0413\u043e\u0432\u043e\u0440\u0438\u0442\u044c', practice: '\u0418\u0433\u0440\u0430\u0442\u044c', progress: '\u041f\u0440\u043e\u0433\u0440\u0435\u0441\u0441', talkVoice: '\u0413\u043e\u0432\u043e\u0440\u0438\u0442\u044c \u0441 \u0442\u044c\u044e\u0442\u043e\u0440\u043e\u043c' },
    };

    expect(landing).toContain('\uae40\uce58\ucc0c\uac1c \uba39\uc73c\ub7ec \uac00\uc790.');
    expect(landing).toContain('<span class="stat-num">16</span>');
    expect(landing).not.toContain('<span class="stat-num">10</span>');
    expect(requiredKeys.length).toBeGreaterThan(450);
    for (const key of requiredRuntimeKeys) {
      expect(runtimeKeys, key).toContain(key);
      expect(enFlat[key], `en:${key}`).toBeTruthy();
    }
    expect(enFlat.heroLine2).toBe('for');
    expect(enFlat.rotator4).toBe('everyday life.');

    for (const lang of BLOG_LANGS) {
      const raw = read(`i18n/${lang}.json`);
      const flat = flattenI18n(JSON.parse(raw));

      expect(raw).not.toMatch(/\uFFFD|\?{3,}|HABLASLOT|HABLA_SPLIT|HX\d+/);
      expect(raw, `${lang}:stale or damaged copy`).not.toMatch(/\b(?:EN|ES|PT|FR|IT|DE|JA|ZH|KO|AR|HI|NL|PL|TR|ID|RU):|10-language UI|Vietnamese beta|More soon|Czesc|Davaite|Namaste, let us practice|T\?MER|T\?rk|nazik\?|konu\?|St\?\?|Chrz\?|Kr\?|Poprosz\?|Chcia\?|\?le|Na dvore|Gde nahoditsya|Davaite povtorim/);
      for (const bad of badDeckTerms) {
        expect(raw, `${lang}:${bad}`).not.toContain(bad);
      }
      for (const [navKey, expected] of Object.entries(expectedNav[lang])) {
        expect(flat[`nav.${navKey}`], `${lang}:nav.${navKey}`).toBe(expected);
      }
      expect(flat['voice2.moreControls'], `${lang}:voice2.moreControls`).toBeTruthy();
      expect(flat['voice2.fullscreen'], `${lang}:voice2.fullscreen`).toBeTruthy();
      if (lang !== 'en') {
        expect(raw, `${lang}:localized emphasis`).not.toMatch(/<em>\s*you\s*<\/em>/i);
        expect(raw, `${lang}:goals cap localized`).not.toContain('You can pick up to {max} goals.');
        expect(raw, `${lang}:placement limit localized`).not.toContain("You've reached today's placement attempts. Try again tomorrow.");
      }
      if (lang !== 'es') {
        expect(raw, `${lang}:Spanish SEO query leak`).not.toMatch(/mejores sitios web online gratis|mejores apps gratis|hablar otros idiomas/i);
      }
      if (EXPANSION_LANGS.includes(lang)) {
        for (const key of EXPANSION_VISIBLE_I18N_KEYS) {
          expect(flat[key], `${lang}:${key} exists`).toBeTruthy();
          expect(flat[key], `${lang}:${key} should not be English fallback`).not.toBe(enFlat[key]);
        }
      }
      for (const key of requiredKeys) {
        expect(Object.prototype.hasOwnProperty.call(flat, key), `${lang}:${key}`).toBe(true);
        if (!(key === 'heroLine2' && ['ja', 'ko'].includes(lang))) {
          expect(flat[key], `${lang}:${key}`).toBeTruthy();
        }
        expect(placeholders(flat[key]), `${lang}:${key}`).toEqual(placeholders(enFlat[key] || ''));
        expect(htmlTags(flat[key]), `${lang}:${key}`).toEqual(htmlTags(enFlat[key] || ''));
      }
    }

    expect(flattenI18n(JSON.parse(read('i18n/de.json'))).heroLine2).toBe('f\u00fcr');
    expect(flattenI18n(JSON.parse(read('i18n/zh.json'))).heroLine2).toBe('\u7528\u4e8e');
    expect(flattenI18n(JSON.parse(read('i18n/ja.json'))).heroLine2).toBe('');
    expect(flattenI18n(JSON.parse(read('i18n/ko.json'))).heroLine2).toBe('');
    expect(flattenI18n(JSON.parse(read('i18n/ar.json'))).heroLine2).toBe('\u0645\u0646 \u0623\u062c\u0644');
    const enLocale = flattenI18n(JSON.parse(read('i18n/en.json')));
    expect(enLocale.moreSoon).toBe('AI practice in all 16');
    expect(enLocale.langHiLine).toBe('"\u0928\u092e\u0938\u094d\u0924\u0947, \u091a\u0932\u093f\u090f \u0905\u092a\u0928\u093e \u092a\u0930\u093f\u091a\u092f \u0905\u092d\u094d\u092f\u093e\u0938 \u0915\u0930\u0947\u0902\u0964"');
    expect(enLocale.langPlLine).toBe('"Cze\u015b\u0107, opowiedzmy o weekendzie."');
    expect(enLocale.langTrLine).toBe('"Hadi pazarda nazik\u00e7e konu\u015fal\u0131m."');
    expect(enLocale.langRuLine).toBe('"\u0414\u0430\u0432\u0430\u0439\u0442\u0435 \u0441\u043f\u0440\u043e\u0441\u0438\u043c \u0434\u043e\u0440\u043e\u0433\u0443 \u043f\u043e-\u0440\u0443\u0441\u0441\u043a\u0438."');
  });

  it('keeps Today dashboard responsive layout covered by a no-auth fixture', () => {
    const css = read('style.css');
    const fixture = read('tests/today-dashboard-fixture.html');

    expect(fixture).toContain('<body class="app-shell"');
    expect(fixture).toContain('<section class="view" data-view="today">');
    expect(fixture).toContain('class="home-shell home-shell-2026 home-shell-v2');
    expect(fixture).toContain('class="home-loop home-loop-v2"');
    expect(fixture).toContain('Focus: speaking');
    expect(fixture).toContain('class="next-media"');
    expect(fixture).toContain('class="home-more ui-card glass"');
    expect(fixture).not.toContain('class="home-skills');
    expect(fixture).not.toContain('class="home-tree');
    expect(fixture).toContain('class="app-bottombar app-bottombar-2026"');
    expect(fixture).toContain('id="api-down-banner"');
    expect(fixture).toContain('Local config is missing 6 public Firebase values');
    expect(css).toContain('body.app-shell :where(.view, .app-main');
    expect(css).not.toMatch(/body\.app-shell\s*,\s*body:not\(\.app-shell\)\s*\{[^}]*overflow-x/);
    expect(css).toContain('contain: paint;');
    expect(css).toContain('.app-shell .app-bottombar-2026 {\n  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 78px minmax(0, 1fr) minmax(0, 1fr);');
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.app-shell\s*\{[^}]*grid-template-columns:\s*1fr;/);
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.app-shell \.app-sidenav\s*\{\s*display:\s*none;\s*\}[\s\S]*?\.app-shell \.app-bottombar\s*\{\s*display:\s*grid;\s*\}/);
    expect(css).toMatch(/@media \(max-width: 480px\)\s*\{[\s\S]*?\.app-shell \.app-main\s*\{[^}]*padding:\s*10px;/);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{[\s\S]*?\.api-down-banner\s*\{[^}]*grid-template-columns:\s*24px minmax\(0, 1fr\) auto;/);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{[\s\S]*?\.api-down-retry\s*\{[^}]*min-height:\s*36px;/);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{[\s\S]*?body\.app-shell \.api-down-banner,[\s\S]*?grid-template-columns:\s*20px minmax\(0, 1fr\) auto;/);
    expect(css).toMatch(/body\.app-shell \.api-down-retry,[\s\S]*?min-height:\s*32px;/);
    expect(css).toContain('padding-bottom: calc(104px + env(safe-area-inset-bottom, 0px));');
    expect(css).toContain('.app-shell .home-discover {\n  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));');
    expect(css).toContain('.app-shell .home-greeting .greeting-media');
    expect(css).toContain('body.app-shell .home-greeting .greeting-media {\n  display: none;\n}');
    expect(read('app/views/home.js')).not.toContain('class="greeting-media"');
    expect(css).toContain('.app-shell .home-next .next-media');
    expect(css).toMatch(/\.app-shell \.home-shell-v2 \.next-disclosure summary\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
    expect(css).toMatch(/\.app-shell \.home-shell-v2 \.next-alt-chip\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
    expect(css).toContain('grid-template-areas:');
    expect(css).toContain('v227 mobile fit pass');
    expect(read('app/lib/visualMedia.js')).toContain('/images/responsive/today-study-plan-640.webp');
  });

  it('keeps the v201 responsive foundation native and framework-safe', () => {
    const css = read('style.css');
    const tailwind = read('tailwind.css');
    const pkg = JSON.parse(read('package.json'));
    const declaredPackages = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };

    expect(css).toContain('v201 responsive foundation');
    expect(css).toContain('v203 pro UI foundation');
    expect(css).toContain('v208 Talk flagship polish');
    expect(css).toContain('v217 responsive audit hardening');
    expect(css).toContain('v224 final app responsive hardening');
    expect(css).toContain('v227 mobile fit pass');
    expect(css).toContain('v201 320px fit overrides');
    expect(css).toContain('v201 onboarding desktop fit');
    expect(css.indexOf('v201 responsive foundation')).toBeLessThan(css.indexOf('v203 pro UI foundation'));
    expect(css.indexOf('v203 pro UI foundation')).toBeLessThan(css.indexOf('v200 Voice mode responsive repair'));
    expect(css.indexOf('v200 Voice mode responsive repair')).toBeLessThan(css.indexOf('v201 320px fit overrides'));
    expect(css.indexOf('v201 320px fit overrides')).toBeLessThan(css.indexOf('v201 onboarding desktop fit'));
    expect(css).toContain('--pro-control-min: 44px;');
    expect(css).toContain('--talk-flagship-control: 44px;');
    expect(css).toContain('--pro-bottom-safe: calc(var(--app-mobile-bottombar-h, 0px) + 18px);');
    expect(css).toContain('scroll-margin-bottom: var(--pro-bottom-safe);');
    expect(css).toContain('text-wrap: pretty;');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('container-name: chat-shell;');
    expect(css).toContain('container-name: voice-surface;');
    expect(css).toContain('container-name: games-surface;');
    expect(css).toContain('@container chat-shell (max-width: 680px)');
    expect(css).toContain('@container voice-surface (max-width: 520px)');
    expect(css).toContain('body.app-shell .chat-persona-chip,\nbody.app-shell .chat-level-chip,');
    expect(css).toContain('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .chat-settings-btn');
    expect(css).toContain('body.app-shell .voice2-shell.cinema.voice2-shell-2026[data-density="ultra-minimal"] .voice2-dock-2026.floating .dock-more');
    expect(css).toContain('@container games-surface (max-width: 760px)');
    expect(css).toContain('@container practice-surface (max-width: 540px)');
    expect(css).toContain('@container vocab-surface (max-width: 540px)');
    expect(css).toContain('@container settings-surface (max-width: 520px)');
    expect(css).toContain('@container onboarding-surface (max-width: 520px)');
    expect(css).toContain('grid-template-rows: auto minmax(0, auto) auto;');
    expect(css).toContain('--onboarding-desktop-action-reserve: 300px;');
    expect(css).toContain('min-height: 44px;');
    expect(tailwind).toContain('prefix(tw)');
    expect(tailwind).not.toContain('preflight');
    for (const packageName of [
      '@mui/material',
      'bootstrap',
      '@chakra-ui/react',
      'daisyui',
      '@headlessui/react',
      'react',
    ]) {
      expect(declaredPackages).not.toHaveProperty(packageName);
    }
  });

  it('keeps You progress responsive layout covered by a no-auth fixture', () => {
    const css = read('style.css');
    const fixture = read('tests/you-progress-dashboard-fixture.html');
    const progress = read('app/views/progress.js');
    const you = read('app/views/you.js');

    expect(fixture).toContain('<section class="view" data-view="you">');
    expect(fixture).toContain('data-active-tab="progress"');
    expect(fixture).toContain('class="progress-grid progress-grid-primary"');
    expect(fixture).toContain('class="progress-disclosure ui-card glass"');
    expect(fixture).toContain('class="progress-disclosure-grid"');
    expect(fixture).toContain('class="card glass card-vocab"');
    expect(fixture).toContain('data-slot="vocab-review-cta" hidden');
    expect(fixture).toContain('Start a chat');
    expect(fixture).toContain('href="#talk?mode=text" class="btn btn-primary btn-sm empty-state-cta"');
    expect(fixture).toContain('href="#learn" data-view="learn"');
    expect(fixture).toContain('class="btn btn-ghost btn-sm progress-leagues-link" href="#you?tab=leagues"');
    expect((fixture.match(/class="you-tab(?:\s|")/g) || []).length).toBe(2);
    expect(you).toContain('data-active-tab="${activeId}"');
    expect(you).toContain('data-priority="${tb.priority || \'primary\'}"');
    expect(you).toContain("const activeTabId = activeId === 'leagues' ? 'progress' : activeId;");
    expect(you).toContain("const activeId = ROUTES.find((tb) => tb.id === requested)?.id || 'progress';");
    expect(you).toContain("tabsEl.closest('.you-shell')?.setAttribute('data-active-tab', tabId)");
    expect(progress).toContain('data-slot="vocab-review-cta" hidden');
    expect(progress).toContain('class="btn btn-ghost btn-sm progress-leagues-link" href="#you?tab=leagues"');
    expect(progress).toContain('data-slot="freezes" role="status" aria-live="polite" tabindex="-1"');
    expect(progress).toContain("await mount(root, { focus: 'streak-freeze' });");
    expect(progress).toContain("params?.focus === 'streak-freeze'");
    expect(progress).not.toContain('class="progress-hero-media"');
    expect(progress).toContain('data-slot="progress-details"');
    expect(progress).toContain('class="progress-header-end"');
    expect(progress).toContain('if (vocabReviewCta) vocabReviewCta.hidden = vocabDue <= 0;');
    expect(progress).toContain('const radarAxes =');
    expect(progress).toContain("t('home.skills.radarLabel'");
    expect(progress).not.toContain("window.__habla?.billing?.displayName || 'Tú'");
    expect(css).toContain('.app-shell .you-shell[data-active-tab="progress"]');
    expect(css).toContain('.progress-disclosure-grid');
    expect(css).toContain('.app-shell .progress-grid .card .empty-state-inline');
    expect(css).toContain('grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));');
    expect(css).toContain('body.app-shell .you-shell[data-active-tab="progress"] .progress-shell {\n  width: 100%;\n  max-width: 100%;');
    expect(css).toContain('progress-skill-hero header h2');
    expect(css).toContain('max-width: 80px;');
    expect(css).toContain('.progress-leagues-link');
  });

  it('keeps Course V3 and Library covered by a responsive no-auth fixture', () => {
    const fixture = read('tests/learn-course-v3-fixture.html');
    const learn = read('app/views/learn.js');
    const css = read('course-v3.css');

    expect(fixture).toContain('data-course-v3="enabled"');
    expect(fixture).toContain('class="learn-v3-shell');
    expect(fixture).toContain('data-slot="course-release-notice"');
    expect(fixture).toContain('class="learn-course-beta" data-course-beta-announcement');
    expect(fixture).toContain('id="learn-course-beta-title">Free beta</strong>');
    expect(fixture).toContain('Its content and audio are still under human review. Your progress is saved as usual.');
    expect(fixture).toContain('class="btn btn-ghost btn-sm learn-course-beta-report"');
    expect(fixture).toContain('class="learn-resume-card"');
    expect(fixture).toContain('data-fixture-panel="course"');
    expect(fixture).toContain('data-fixture-panel="library"');
    expect(fixture).toContain('data-fixture-state="available"');
    expect(fixture).toContain('data-fixture-state="locked"');
    expect(fixture).toContain('data-fixture-state="preview"');
    expect(fixture).toContain('data-fixture-state="unavailable"');
    expect(fixture).toContain('data-fixture-state="empty"');
    expect(fixture).toContain('data-fixture-state="loading"');
    expect(fixture).toContain('data-fixture-state="failure"');
    expect(fixture).toContain('class="learn-library-filter-disclosure"');
    expect(fixture).toContain('data-nav-layout="converged"');
    expect(fixture).toContain('href="#learn" data-view="learn" aria-current="page"');
    expect(fixture).toContain('<span>Learn</span>');
    expect(learn).toContain('href="#talk?mode=text"');
    expect(learn).toContain('href="#talk?mode=voice"');
    expect(learn).toContain('<section class="learn-v3-shell');
    expect(learn).not.toContain('<main class="learn-v3-shell');
    expect(learn).toContain('id="learn-v3-tab-course"');
    expect(learn).toContain('id="learn-v3-tab-library"');
    expect(learn).toContain('aria-labelledby="learn-v3-tab-${tab}"');
    expect(learn).toContain('disabled aria-disabled="true"');
    expect(learn).toContain("body.setAttribute('aria-busy', 'false');");
    expect(learn).toContain("if (!state?.catalog && ['tab', 'level', 'lesson', 'library-item', 'collection', 'clear-filters'].includes(action))");
    expect(learn).toContain('_restoreLevelFocus = level;');
    expect(learn).toContain('data-course-beta-announcement');
    expect(css).toContain('.learn-resume-card');
    expect(css).toContain('.learn-course-beta');
    expect(css).toContain('.learn-course-beta-report');
    expect(css).toContain('.learn-library-filter-disclosure');
    // Bottombar track count follows the bar's actual children (:has gate), so
    // both the five-item production bar and the six-item More-sheet bar get a
    // centered FAB without wrapping (see the 2026-10-31 responsive pass).
    expect(css).toContain('.app-bottombar-2026[data-nav-layout="converged"]:has(.bb-more)');
    expect(css).toContain('.app-bottombar-2026[data-nav-layout="converged"]:not(:has(.bb-more))');
  });

  it('keeps the direct Course V3 lesson beta badge represented in its responsive fixture', () => {
    const fixture = read('tests/lesson-course-v3-fixture.html');
    const lesson = read('app/views/lesson.js');
    const css = read('course-v3.css');

    expect(fixture).toContain("class='lesson-v3-title-line'");
    expect(fixture).toContain("class='lesson-course-beta-badge' data-course-beta-badge");
    expect(fixture).toContain("aria-hidden='true'></i>Free beta</span>");
    expect(lesson).toContain('data-course-beta-badge');
    expect(css).toContain('.lesson-v3-title-line');
    expect(css).toContain('.lesson-course-beta-badge');
    expect(css).toContain('max-inline-size: 100%;');
  });

  it('avoids nested main landmarks inside routed learner views', () => {
    const routedViews = [
      read('app/views/learn.js'),
      read('app/views/lesson.js'),
      read('app/views/voice2.js'),
      read('app/views/karaoke.js'),
    ];

    for (const view of routedViews) {
      expect(view).not.toMatch(/<main\b/);
      expect(view).not.toContain('</main>');
    }
  });

  it('keeps Talk first and consolidates Games into Play in desktop navigation', () => {
    const app = read('app.html');
    const start = app.indexOf('class="app-sidenav app-sidenav-2026');
    const end = app.indexOf('</nav>', start);
    const desktopNav = app.slice(start, end);
    const positions = ['talk', 'today', 'learn', 'practice', 'you']
      .map((view) => desktopNav.indexOf(`data-view="${view}"`));

    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(desktopNav).not.toContain('href="#games"');
    expect(desktopNav).toContain('href="#practice"');
    expect(desktopNav).toContain('data-course-v3-nav="enabled" hidden');
  });

  it('keeps the premium mobile navigation in the canonical learner order', () => {
    const app = read('app.html');
    const router = read('app/router.js');
    const start = app.indexOf('class="app-bottombar app-bottombar-2026');
    const end = app.indexOf('</nav>', start);
    const mobileNav = app.slice(start, end);
    const positions = ['today', 'learn', 'talk', 'practice', 'you']
      .map((view) => mobileNav.indexOf(`data-view="${view}"`));

    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(mobileNav).toContain('href="#talk"');
    expect(mobileNav).toContain('href="#you?tab=progress"');
    expect(mobileNav).toContain('data-i18n="nav.progress"');
    expect(mobileNav).not.toContain('class="bb-more"');
    expect(mobileNav).not.toContain('data-view="games"');
    expect(mobileNav).not.toContain('data-view="vocab"');
    expect(mobileNav).not.toContain('href="#voice"');
    expect(mobileNav).not.toContain('href="#chat"');
    expect(app).toContain('data-i18n-aria="nav.progress"');
    expect(router).toContain("voice:    (p) => ({ name: 'talk',    params: { ...p, mode: 'voice' } })");
    const redirectLookup = router.indexOf('const map = REDIRECTS[name];');
    const unknownRouteFallback = router.indexOf('if (!VIEW_LOADERS[rawName])', redirectLookup);
    expect(redirectLookup).toBeGreaterThanOrEqual(0);
    expect(unknownRouteFallback).toBeGreaterThan(redirectLookup);
  });

  it('keeps the Chat language-picker fixture faithful to the app shell', () => {
    const fixture = read('tests/chat-lang-picker-fixture.html');
    const css = read('style.css');

    expect(fixture).toContain('<html lang="en" data-theme="dark" data-lang="en">');
    expect(fixture).toContain('<body class="app-shell">');
    expect(fixture).toContain('<header class="app-topbar" role="banner">');
    expect(fixture).toContain('<nav class="app-sidenav app-sidenav-2026" aria-label="Primary">');
    expect(fixture).toContain('<main id="main" class="app-main" tabindex="-1" data-active-view="talk" data-talk-mode="text">');
    expect(fixture).toContain('<section class="view" data-view="talk">');
    expect(fixture).toContain('class="app-bottombar app-bottombar-2026"');
    expect(fixture).toContain('data-density="ultra-minimal"');
    expect(fixture).toContain('<div data-slot="lang"></div>');
    expect(fixture).toContain('<wa-drawer id="chat-history-drawer"');
    expect(fixture).toContain('data-ui-overlay="chat-history"');
    expect(fixture).toContain('<wa-dialog id="chat-settings-dialog"');
    expect(fixture).toContain('data-ui-overlay="chat-settings"');
    expect(fixture).toContain('light-dismiss label="Settings"');
    expect(fixture).toContain('chat-mode-current');
    expect(fixture).toContain('composer-actions-btn');
    expect(fixture).toContain('bubble-more');
    expect(fixture).not.toContain('chat-scene-strip');
    expect(fixture).not.toContain('chat-switch-voice-fab');
    expect(fixture).not.toContain('class="chat-controls"');
    expect(fixture).not.toContain('<main class="app-shell"');
    expect(css).toContain('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .chat-controls');
    expect(css).toContain('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .chat-scene-strip');
    expect(css).toContain('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .quick-actions[hidden]');
    expect(css).toContain('body.app-shell wa-dialog.chat-settings-sheet');
    expect(css).toContain('--width: min(420px, calc(100vw - 24px));');
    expect(css).toContain('body.app-shell wa-dialog.chat-settings-sheet::part(dialog)');
    expect(css).not.toContain('--chat-settings-anchor-top');
    expect(css).not.toContain('.chat-settings-backdrop');
    expect(css).toContain('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .chat-settings-btn');
    expect(css).toContain('@media (max-width: 640px) and (min-height: 501px)');
  });

  it('uses the canonical image logo wherever the app renders a brand logo', () => {
    const landing = read('index.html');
    const app = read('app.html');
    const admin = read('admin.html');
    const css = read('style.css');
    const tokens = read('design-tokens.css');
    const adminCss = read('admin.css');

    for (const html of [landing, app, admin]) {
      expect(html).toContain('/icons/responsive/hablaya-logo-light-256.webp');
    }
    expect(app.match(/class="brand-logo-img app-brand-logo"/g) || []).toHaveLength(1);
    expect(app).not.toContain('class="brand-text');
    expect(app).not.toContain('class="brand-pill"');
    expect(landing).not.toMatch(/logo-icon[^>]*>\s*<i[^>]+fa-comment-dots/);
    expect(app).not.toMatch(/brand-mark[^>]*>\s*<i[^>]+fa-comment-dots/);
    expect(admin).not.toMatch(/brand-mark[^>]*>\s*<i[^>]+fa-comment-dots/);
    expect(tokens).toContain('.brand-logo-img');
    expect(tokens).toContain('[data-theme="light"] .brand-logo-img');
    expect(tokens).toContain('[data-theme="dark"] .brand-logo-img');
    expect(css).toContain('[data-theme="light"] .blog-lead-logo');
    expect(css).toContain('[data-theme="dark"] .blog-lead-logo');
    expect(css).toContain("content: url('/icons/responsive/hablaya-logo-light-512.webp')");
    expect(css).toContain("content: url('/icons/responsive/hablaya-logo-dark-512.webp')");
    expect(adminCss).toContain('[data-theme="light"] .brand-logo-img');
    expect(adminCss).toContain('[data-theme="dark"] .brand-logo-img');
    expect(adminCss).toContain('.admin-brand-logo');
  });

  it('keeps the public landing landmark and SVG-only icon contract', () => {
    const landing = read('index.html');
    const script = read('script.js');

    expect(landing).toContain('<a href="#main-content" class="skip-link"');
    expect(landing).toMatch(/<main id="main-content" tabindex="-1"[^>]*>/);
    expect(landing).toContain('class="footer-logo" aria-label="HablaYa home"');
    expect(landing).toContain('href="mailto:support@hablaya.cloud"');
    expect(landing).not.toMatch(/<i\s+class=["'][^"']*\b(?:fa|fas|far|fab|fa-solid)\b/i);
    expect(script).not.toMatch(/<i\s+class=["'][^"']*\b(?:fa|fas|far|fab|fa-solid)\b/i);
    expect(script).toContain('const LANDING_ICON_PATHS = {');
    expect(script).toContain("spinner: '<path");
    expect(script).toContain("error: '<circle");
    expect(script).toContain('hydrateLandingIcons(modal);');
  });

  it('keeps Settings Google-link layout covered by the shared app system', () => {
    const css = read('style.css');
    const settings = read('app/views/settings.js');

    expect(css).toContain('v158 responsive audit: landing guards + Settings account-link polish');
    expect(css).toContain('body.app-shell .link-google-cta');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr) auto;');
    expect(css).toContain('body.app-shell .btn-google');
    expect(css).toContain('body.app-shell .link-google-linked');
    expect(settings).toContain('data-slot="link-google"');
    expect(settings).toContain('class="btn btn-google ui-ripple ui-haptic-press"');
  });

  it('keeps the v159 motion layer native, scoped, and reduced-motion safe', () => {
    const css = read('style.css');
    const boot = read('app/boot.js');
    const landing = read('script.js');
    const motionStart = css.indexOf('v159 motion polish: performance-safe UX lift.');
    const motionEnd = css.indexOf('v160 supporter donations:', motionStart);
    const motionLayer = css.slice(motionStart, motionEnd);

    expect(css).toContain('v159 motion polish: performance-safe UX lift.');
    expect(css).toContain('@keyframes appMotionRise');
    expect(css).toContain('body.app-shell .motion-rise');
    expect(css).toContain('body:not(.app-shell) .motion-reveal.is-revealed');
    expect(motionLayer).not.toContain('transition: all');
    expect(motionLayer).not.toContain('filter: blur(');

    expect(boot).toContain('function installViewMotion()');
    expect(boot).toContain('installViewMotion();');
    expect(boot).toContain('new MutationObserver((mutations) =>');
    expect(boot).toContain('mutation.addedNodes');
    expect(boot).toContain('mutation.target.closest?.(excluded)');
    expect(boot).toContain("'.message-stream, .caption-stream, .bubble-content, [aria-live], [data-streaming]'");
    expect(boot).toContain('requestAnimationFrame(() =>');
    expect(boot).toContain("'.settings-shell .card'");

    expect(landing).toContain('function initLandingMotionReveal()');
    expect(landing).toContain('initLandingMotionReveal();');
    expect(landing).toContain('new IntersectionObserver');
    expect(landing).toContain("el.classList.add('motion-reveal')");
  });

  it('keeps donation support surfaces while forbidding ad-network integrations', () => {
    const landing = read('index.html');
    const landingHead = read('app/head-landing.js');
    const appHead = read('app/head-app.js');
    const html = read('app.html');
    const css = read('style.css');
    const boot = read('app/boot.js');
    const chat = read('app/views/chat.js');
    const home = read('app/views/home.js');
    const progress = read('app/views/progress.js');
    const settings = read('app/views/settings.js');
    const support = read('app/lib/supporter.js');
    const cleanup = read('app/lib/sessionCleanup.js');
    const track = read('lib/analytics-events.js');
    const vercel = read('vercel.json');
    const en = JSON.parse(read('i18n/en.json'));
    const es = JSON.parse(read('i18n/es.json'));
    const sw = read('sw.js');
    const adModulePath = ['app/lib', ['ad', 's.js'].join('')].join('/');
    const adNeedles = [
      ['mon', 'etag'].join(''),
      ['qu', 'ge5'].join(''),
      ['5g', 'vci'].join(''),
      ['1123', '7699'].join(''),
      ['256', '142'].join(''),
      ['ads', 'bygoogle'].join(''),
      ['page', 'ad2'].join(''),
      ['google', 'syndication'].join(''),
      ['double', 'click'].join(''),
      ['funding', 'choices'].join(''),
      ['data-', 'ad-slot'].join(''),
      ['ad-', 'block'].join(''),
      ['allow ', 'ads'].join(''),
      ['ad_', 'prompt'].join(''),
      ['ad_', 'slot'].join(''),
      ['ad_', 'block'].join(''),
      ['__habla', 'Ad', 'Sense'].join(''),
    ];

    expect(landing).toContain('support-landing-cta');
    expect(landing).toContain('href="/app.html?donate=1#today"');
    expect(landing).toContain('data-i18n="free.title"');
    expect(landing).toContain('data-i18n="free.body"');
    expect((landing.match(/data-i18n="emailTrialNote"/g) || [])).toHaveLength(1);
    expect((landing.match(/data-i18n="supportHablaYaNote"/g) || [])).toHaveLength(1);
    expect(landing).toContain('/app/language-resolver.js');
    expect(landing).toContain('/app/head-landing.js');
    expect(html).toContain('/app/language-resolver.js');
    expect(html).toContain('/app/head-app.js');
    for (const page of ['index.html', 'app.html', 'privacy.html', 'terms.html', 'vercel.json', 'sw.js']) {
      const source = read(page);
      expect(source).not.toMatch(/\son(?:load|error)=/);
      for (const needle of adNeedles) {
        expect(source, page).not.toContain(needle);
      }
    }
    expect(landingHead).not.toContain(['__habla', 'Ad', 'Sense'].join(''));
    expect(appHead).not.toContain(['__habla', 'Ad', 'Sense'].join(''));
    expect(existsSync(adModulePath)).toBe(false);
    const remoteImports = [...sw.matchAll(/importScripts\(([^)]*)\)/g)].map((match) => match[1].trim());
    expect(remoteImports).toEqual([]);

    expect(html).toContain('data-supporter-chip');
    expect(html).toContain('data-i18n-aria="support.menuSupporter"');
    expect(html).toContain('data-supporter-badge');
    expect(html).toContain('data-i18n="support.menuSupporter"');
    expect(html).toContain('data-action="support-hablaya"');
    expect(html).toContain('data-i18n="support.menuDonate"');
    expect(html).toContain('data-supporter-hidden');
    expect(html).not.toContain('<span>Apoya HablaYa!</span>');
    expect(vercel).toContain('https://js.stripe.com');
    expect(vercel).toContain('https://api.stripe.com');
    expect(vercel).toContain('https://checkout.stripe.com');
    expect(vercel).toContain('"source": "/sw.js"');
    expect(vercel).toContain('max-age=0, must-revalidate');

    expect(boot).toContain('function paintSupporterStatus');
    expect(boot).toContain('paintSupporterStatus({ active: false })');
    expect(boot).toContain('refreshSupporterStatus()');
    expect(boot).toContain('handleStripeDonationReturn()');
    expect(boot).toContain('handleDonationIntent()');
    expect(boot).not.toContain(adModulePath);
    expect(boot).not.toContain('detect' + 'AdBlock');
    expect(boot).not.toContain('hide' + 'AdSlots');
    expect(boot).not.toContain('renderConfigured' + 'AdSlots');

    expect(settings).toContain('data-slot="support-card"');
    expect(settings).toContain('data-act="support-donate"');
    expect(settings).toContain('data-act="support-claim"');
    expect(settings).toContain('support.safePlatformStripe');
    expect(settings).toContain('support.secureStripe');
    expect(settings).toContain('claimSupporterDonation()');
    expect(settings).not.toContain('support-allow-' + 'ads');
    expect(settings).not.toContain('recheck' + 'Ads');
    expect(settings).not.toContain('support.allow' + 'Ads');

    expect(home).toContain('data-slot="support-banner"');
    expect(home).toContain('data-slot="support-impact"');
    expect(home).toContain('supportImpactCardHTML({ variant: \'today\' })');
    expect(home).not.toContain('data-slot="ad-' + 'block-banner"');
    expect(home).not.toContain('data-' + 'ad-slot');
    expect(home).not.toContain('maybeShow' + 'AdBlockPrompt');

    expect(progress).toContain('data-slot="support-progress"');
    expect(progress).toContain('supportImpactCardHTML({ variant: \'progress\' })');
    expect(progress).toContain("openSupportPage(donate.dataset.supportReason || 'progress_support_card')");

    expect(chat).toContain("import { maybeShowSupportPrompt, openSupportPage } from '../lib/supporter.js';");
    expect(chat).toContain("maybeShowSupportPrompt('chat_first_value_moment')");
    expect(chat).toContain('lockedTargetLanguagesForProfile');

    expect(support).toContain('STRIPE_JS_URL');
    expect(support).toContain("api('/api/stripe/checkout-session'");
    expect(support).toContain('initEmbeddedCheckout');
    expect(support).toContain('support.secureStripe');
    expect(support).toContain('support.safePlatformStripe');
    expect(support).toContain('support.currencyNotice');
    expect(support).not.toContain('buymeacoffee.com/georgegeorge');
    expect(support).toContain('supportImpactCardHTML');
    expect(support).toContain('const PROMPT_COOLDOWN_DAYS = 3');
    expect(support).toContain('const PROMPT_WINDOW_DAYS = 30');
    expect(support).toContain('const MAX_PROMPTS_PER_WINDOW = 5');
    expect(support).toContain('SUPPORT_HOME_DISMISSED_UNTIL_KEY');
    expect(support).toContain("trackEvent('support_prompt_shown'");
    expect(support).toContain("trackEvent('support_prompt_dismissed'");
    expect(support).toContain("trackEvent('support_claim_matched'");
    expect(support).toContain("api('/api/support/claim'");

    for (const event of [
      'support_prompt_dismissed',
    ]) {
      expect(track).toContain(`'${event}'`);
    }
    for (const event of [
      ['ad_', 'block_detected'].join(''),
      ['ad_', 'prompt_shown'].join(''),
      ['ad_', 'prompt_allow_click'].join(''),
      ['ad_', 'prompt_donate_click'].join(''),
      ['ad_', 'slot_rendered'].join(''),
      ['ad_', 'slot_unfilled'].join(''),
    ]) {
      expect(track).not.toContain(`'${event}'`);
    }

    expect(cleanup).toContain('habla.ui.supportCoffee.dismissedUntil');
    expect(cleanup).toContain('habla.ui.supportCoffee.promptCount');
    expect(cleanup).toContain('habla.ui.supportCoffee.homeDismissedUntil');
    expect(cleanup).not.toContain(['habla.ui.a', 'ds.dismissedUntil'].join(''));
    expect(cleanup).not.toContain(['habla.ui.a', 'ds.inlineDismissedUntil'].join(''));
    expect(cleanup).not.toContain(['habla.ui.a', 'ds.blocked'].join(''));

    expect(css).toContain('v160 supporter donations: Stripe unlocks + optional support surfaces');
    expect(css).toContain('body.app-shell .support-card.is-supporter');
    expect(css).toContain('body.app-shell .support-modal-body');
    expect(css).toContain('body.app-shell .support-amount-grid');
    expect(css).toContain('body.app-shell .support-currency-note');
    expect(css).toContain('.app-shell .lang-tile.is-locked');
    expect(css).toContain('body.app-shell .support-inline-banner');
    expect(css).toContain('body.app-shell .support-impact-card');
    expect(css).toContain('body.app-shell .support-safe-copy');
    expect(css).not.toContain('data-' + 'ad-slot');
    const supportKeys = Object.keys(en.support).sort();
    expect(supportKeys).toEqual(expect.arrayContaining([
      'buyMeACoffee',
      'currencyNotice',
      'donateUnlock',
      'impactBody',
      'impactClaim',
      'impactCta',
      'impactCtaStripe',
      'impactTitle',
      'menuDonate',
      'menuSupporter',
      'progressBody',
      'progressTitle',
      'secureStripe',
      'safePlatform',
      'safePlatformStripe',
      'unlockLanguagesToast',
    ]));
    for (const key of [
      ['allow', 'Ads'].join(''),
      ['iAllowed', 'Ads'].join(''),
      ['ads', 'Allowed'].join(''),
      ['ads', 'StillBlocked'].join(''),
      ['ads', 'BannerTitle'].join(''),
      ['ads', 'BannerBody'].join(''),
      ['ads', 'ModalTitle'].join(''),
      ['ads', 'ModalLead'].join(''),
      ['ads', 'ModalBody'].join(''),
      ['ads', 'ModalHint'].join(''),
    ]) {
      expect(supportKeys).not.toContain(key);
    }
    for (const code of BLOG_LANGS) {
      const locale = JSON.parse(read(`i18n/${code}.json`));
      expect(Object.keys(locale.support || {}).sort()).toEqual(supportKeys);
      expect(locale.support.safePlatform).toContain('Stripe');
      expect(locale.support.buyMeACoffee).toBe('Stripe');
      expect(locale.support.currencyNotice).toMatch(/USD/);
      expect(locale.support.supportHablaYaNote).toBeUndefined();
      expect(locale.emailTrialNote).toEqual(expect.any(String));
      expect(locale.supportHablaYaNote).toEqual(expect.any(String));
      expect(locale.supportHablaYaNote).not.toBe(locale.emailTrialNote);
      expect(locale.supportHablaYaNote).not.toMatch(/ads|anuncios|publicidad/i);
      if (code !== 'en') expect(locale.supportHablaYaNote).not.toBe(en.supportHablaYaNote);
      const flatSupport = flattenI18n(locale.support || {});
      for (const [key, value] of Object.entries(flatSupport)) {
        expect(value, `${code}:support.${key}`).not.toMatch(/(^|[^A-Za-z])\$\d/);
        expect(value, `${code}:support.${key}`).not.toMatch(/ads|anuncios|publicidad/i);
        if (/US\$\d/.test(value)) expect(value, `${code}:support.${key}`).toContain('USD');
      }
    }
    expect(en.support.donateFive).toBe('Donate US$1+ (USD)');
    expect(en.support.donateUnlock).toContain('US$1+ (USD)');
    expect(en.support.menuDonate).toBe('Support HablaYa');
    expect(en.support.impactCta).toBe('Donate US$1+ (USD)');
    expect(en.support.currencyNotice).toBe('All donation amounts are in USD.');
    expect(en.support.settingsBody).toContain('optional Stripe donations');
    expect(en.support.settingsBodyStripe).toContain('Donate US$1+ (USD) with Stripe');
    expect(en.support.settingsActiveBody).toBe('Thank you for supporting HablaYa. Donation prompts stay off for this account.');
    expect(en.supportHablaYaNote).toBe('HablaYa stays free through optional donations.');
    expect(es.support.donateFive).toBe('Donar US$1+ (USD)');
    expect(es.support.menuDonate).toBe('Apoya HablaYa');
    expect(es.support.impactCta).toBe('Donar US$1+ (USD)');
    expect(es.support.currencyNotice).toContain('USD');
    expect(es.support.settingsBody).toContain('donaciones opcionales por Stripe');
    expect(es.support.settingsBodyStripe).toContain('Dona US$1+ (USD) con Stripe');
    expect(es.supportHablaYaNote).toBe('HablaYa sigue siendo gratuito gracias a donaciones opcionales.');
  });

  it('keeps admin destructive actions guarded and visibly busy', () => {
    const admin = read('admin-dashboard.js');
    const css = read('admin.css');

    expect(admin).toContain('syncDeleteButtonState');
    expect(admin).toContain('data-delete-confirm');
    expect(admin).toContain('data-danger-delete disabled');
    expect(admin).toContain('withActionBusy');
    expect(admin).toContain('adminErrorMessage');
    expect(admin).toContain('firebase_admin_credentials_rejected');
    expect(admin).toContain('FIREBASE_ADMIN_PROJECT_ID');
    expect(admin).toContain('renderOpsOverview');
    expect(admin).toContain('renderAdminDiagnostic');
    expect(admin).toContain('HEALTH_META');
    expect(admin).toContain('healthChips');
    expect(admin).toContain("const LEVELS = ['', 'A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']");
    expect(admin).toContain('renderStudentCards');
    expect(admin).toContain('data-detail-tab');
    expect(admin).toContain("tabPanelAttrs('controls')");
    expect(admin).toContain('copyAdminContext');
    expect(admin).toContain('resetSearchAndFilters');
    expect(admin).toContain('data-action="clear-results"');
    expect(admin).toContain('data-action="refresh-detail"');
    expect(admin).toContain('overviewLoading');
    expect(admin).toContain('includeOverview = false');
    expect(admin).toContain('openDashboardForUser');
    expect(admin).toContain('adminClientLog');
    expect(admin).toContain('clientEvent');
    expect(admin).toContain('screen_dashboard');
    expect(admin).toContain('list_rendered');
    expect(admin).toContain('body.dataset.adminScreen');
    expect(admin).toContain('history.replaceState');
    expect(admin).toContain("const INLINE_DETAIL_QUERY = '(max-width: 1180px)'");
    expect(admin).toContain('function placeDetailPanel()');
    expect(admin).toContain("activeCard.insertAdjacentElement('afterend', panel)");
    expect(admin).toContain("panel.dataset.placement = 'inline'");
    expect(admin).toContain('const cred = await signInWithEmailAndPassword');
    expect(admin).toContain("adminApi('/api/admin/users?overviewOnly=1'");
    expect(admin).toContain("console.error('[admin] overview_load_failed', err)");
    expect(admin).toContain('App Overview');
    expect(admin).toContain('Signal Counts');
    expect(admin).toContain('Language Tracks');
    expect(admin).toContain('Auth and Session');
    expect(admin).toContain('Admin gate needs attention');
    expect(admin).toContain("params.set('status', statusMap[state.filter])");
    expect(admin).toContain("root.setAttribute('aria-busy', String(busy))");
    expect(admin).toContain('isAccessError');
    expect(admin).toContain("console.error('[admin] dashboard_open_failed', err)");
    expect(css).toContain('.ops-panel');
    expect(css).toContain('body[data-admin-screen="dashboard"] [data-screen="auth"]');
    expect(css).toContain('.api-surface-list');
    expect(css).toContain('.track-list');
    expect(css).toContain('.student-cards');
    expect(css).toContain('.student-card');
    expect(css).toContain('.detail-tabs');
    expect(css).toContain('.detail-hero');
    expect(css).toContain('.admin-diagnostic');
    expect(css).toContain('.admin-skeleton');
    expect(css).toContain('v205 admin responsive system');
    expect(css).toContain('@media (max-width: 1180px)');
    expect(css).toContain('.detail-panel[data-placement="inline"]');
    expect(css).toContain('.student-cards > .detail-panel');
    expect(css).toContain('.students-panel .table-wrap');
    expect(css).toContain('.danger-help');
    expect(css).toContain('.admin-root[aria-busy="true"]');
    const fixture = read('tests/admin-dashboard-fixture.html');
    expect(fixture).toContain('<body class="admin-app" data-admin-screen="dashboard">');
    expect(fixture).toContain('data-slot="student-cards"');
    expect(fixture).toContain('data-slot="detail"');
    expect(fixture).toContain("const INLINE_DETAIL_QUERY = '(max-width: 1180px)'");
  });

  it('keeps You tabs keyboard accessible', () => {
    const you = read('app/views/you.js');

    expect(you).toContain('tabindex="${tb.id === activeTabId ? \'0\' : \'-1\'}"');
    expect(you).toContain("tabsEl.addEventListener('keydown'");
    expect(you).toContain('ArrowRight');
    expect(you).toContain('rovingIndexForKey({');
    expect(you).toContain('rtl: isRtl(tabsEl)');
    expect(read('app/lib/direction.js')).toContain("if (key === 'Home') return 0");
    expect(read('app/lib/direction.js')).toContain("if (key === 'End') return count - 1");
  });

  it('owns and aborts Settings global listeners on every mount lifecycle', () => {
    const settings = read('app/views/settings.js');

    expect(settings).toContain('let _mountAbort = null');
    expect(settings).toContain('_mountAbort?.abort()');
    expect(settings).toContain('_mountAbort = new AbortController()');
    expect(settings).toContain("window.addEventListener('habla:theme-change', syncOledRowVisibility, { signal: _mountAbort.signal })");
    expect(settings).toContain("window.addEventListener('habla:theme-change', syncThemeChoiceControls, { signal: _mountAbort.signal })");
    expect(settings).toContain('export function unmount()');
    expect(settings).toContain('_mountAbort = null');
  });

  it('protects saved Settings values until profile hydration succeeds', () => {
    const settings = read('app/views/settings.js');
    const css = read('style.css');

    expect(settings).toContain('data-hydration-state="loading"');
    expect(settings).toContain('data-act="retry-settings-hydration"');
    expect(settings).toContain("setProfileHydrationState(root, 'loading')");
    expect(settings).toContain("setProfileHydrationState(root, 'error')");
    expect(settings).toContain("setProfileHydrationState(root, 'ready')");
    expect(settings).toContain('control.disabled = !ready');
    expect(settings).toContain('if (!profileHydrationReady(root)) return;');
    expect(css).toContain('body.app-shell .settings-hydration-status[data-state="error"]');
  });
});
