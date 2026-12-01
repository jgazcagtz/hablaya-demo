import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const visibleText = (html) => String(html || '')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(?:[a-z]+|#\d+);/gi, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const descriptions = new Map([
  ['index.html', 'Free AI language tutor for voice and text practice in your chosen language, with level-matched feedback and no credit card. Start speaking free.'],
  ['blog/en/free-ai-conversation-tutor/index.html', 'AI language tutor free: practice voice and text in your chosen language. Compare level fit, feedback, privacy and access before you start.'],
  ['learn/fr/index.html', 'Parler français avec une IA gratuite : pratiquez la conversation et la prononciation avec un feedback adapté à votre niveau. Commencez gratuitement.'],
  ['blog/en/best-free-ai-language-tutor/index.html', 'Best free AI language tutor? Compare speaking, corrections, privacy and access with a repeatable 15-minute test. Read the guide and try it free.'],
  ['blog/en/ai-speaking-partner/index.html', 'AI speaking partner for level-matched roleplays, useful corrections and private practice with no credit card. Start a real conversation free.'],
  ['blog/en/ai-pronunciation-feedback/index.html', 'Check pronunciation with AI using sound-level feedback, accent-aware retries and real sentences. Test the method, then practice free.'],
  ['learn/es/index.html', 'Tutor de idiomas con IA gratis para practicar conversación y pronunciación en español, con feedback por nivel y sin tarjeta. Empieza a hablar gratis.'],
  ['learn/de/index.html', 'Kostenloser KI-Sprachtutor für echte Gespräche und Aussprache auf deinem Niveau – ohne Kreditkarte. Jetzt Deutsch sprechen und üben.'],
  ['blog/es/best-free-ai-language-tutor/index.html', 'Mejor tutor de idiomas con IA gratis: compara conversación, correcciones, privacidad y acceso con una prueba de 15 minutos. Lee la guía.'],
  ['blog/de/ai-speaking-partner/index.html', 'KI-Gesprächspartner kostenlos für Rollenspiele auf deinem Niveau, hilfreiche Korrekturen und privates Üben. Starte jetzt dein erstes Gespräch.'],
]);

describe('SEO growth replacement contract', () => {
  it('renders the exact ten-route metadata cohort with unique truthful descriptions', () => {
    const rendered = [];
    for (const [path, expected] of descriptions) {
      const html = read(path);
      const description = html.match(/<meta name="description" content="([^"]*)">/)?.[1];
      expect(description, path).toBe(expected);
      expect(description.length, path).toBeLessThanOrEqual(155);
      expect(description.toLowerCase(), path).not.toContain('unlimited');
      expect(description.toLowerCase(), path).not.toContain('illimité');
      expect(description.toLowerCase(), path).not.toContain('unbegrenzt');
      rendered.push(description);
    }
    expect(new Set(rendered).size).toBe(descriptions.size);

    const generator = read('scripts/generate-seo-content.mjs');
    expect(generator).toContain('const METADATA_CONTRACT = Object.freeze({');
    expect(generator).toContain('assertMetadataContract();');
    expect(/\bunlimited\b/i.test(generator)).toBe(true);
    expect(generator).toMatch(/description\.slice\(0, 60\)/);
    expect(generator).toMatch(/replace\(\/&\/g, '&amp;'\)/);
  });

  it('keeps the three native Learn hubs within their visible editorial and schema budgets', () => {
    const expected = {
      es: ['Tutor de IA gratis para practicar español | HablaYa', 'Practica español gratis con un tutor de IA'],
      fr: ['Parler français avec une IA gratuite | HablaYa', 'Parler français avec une IA gratuite'],
      de: ['Kostenloser KI-Sprachtutor für Deutsch | HablaYa', 'Deutsch sprechen mit einem kostenlosen KI-Sprachtutor'],
    };

    for (const [lang, [title, h1]] of Object.entries(expected)) {
      const html = read(`learn/${lang}/index.html`);
      const article = html.match(/<article class="blog-article"[\s\S]*?<\/article>/i)?.[0] || '';
      const direct = html.match(/class="language-hub-panel language-hub-direct-answer"[\s\S]*?<p>([\s\S]*?)<\/p>/i)?.[1] || '';
      const wordCount = visibleText(article).split(/\s+/).filter(Boolean).length;
      const directCount = visibleText(direct).split(/\s+/).filter(Boolean).length;

      expect(html).toContain(`<title>${title}</title>`);
      expect(visibleText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1])).toBe(h1);
      expect((html.match(/<h1\b/g) || [])).toHaveLength(1);
      expect(wordCount, lang).toBeGreaterThanOrEqual(360);
      expect(wordCount, lang).toBeLessThanOrEqual(440);
      expect(directCount, `${lang} direct answer`).toBeGreaterThanOrEqual(45);
      expect(directCount, `${lang} direct answer`).toBeLessThanOrEqual(60);
      expect((html.match(/data-analytics-surface="learn_hub_(?:mid_answer|final)"/g) || [])).toHaveLength(2);
      for (const slug of ['best-free-ai-language-tutor', 'ai-speaking-partner', 'ai-pronunciation-feedback']) {
        expect(html).toContain(`/blog/${lang}/${slug}/`);
      }
      for (const type of ['WebPage', 'LearningResource', 'BreadcrumbList']) {
        expect(html).toContain(`"@type": "${type}"`);
      }
      expect(html).not.toContain('LanguageLearningPlatform');
      expect(html).not.toContain('"@type": "FAQPage"');
      expect(html).toContain(`<link rel="canonical" href="https://hablaya.cloud/learn/${lang}/">`);
      expect(html).not.toContain('rel="alternate" hreflang=');
    }
  });

  it('keeps the app out of search and routes public acquisition through the safe signup intent', () => {
    const landing = read('index.html');
    const app = read('app.html');
    const sitemap = read('sitemap.xml');
    const landingScript = read('script.js');
    const appBoot = read('app/boot.js');

    expect(app).toContain('<meta name="robots" content="noindex,follow">');
    expect(sitemap).not.toContain('https://hablaya.cloud/app.html');
    expect(landing).toContain('<nav class="seo-pathways" aria-labelledby="seo-pathways-title">');
    expect(landing.indexOf('id="how-title"')).toBeLessThan(landing.indexOf('class="seo-pathways"'));
    expect(landing).toContain('/index.html?entry=onboarding#signup');
    expect(landingScript).toContain("if (params.get('entry') !== 'onboarding') return null;");
    expect(landingScript).toContain("supported.has(requestedTarget) ? requestedTarget : ''");
    const destination = landingScript.slice(
      landingScript.indexOf('function authenticatedDestination()'),
      landingScript.indexOf('function redirectToDashboard('),
    );
    expect(destination).toContain('const displayLocale = window.HablaLocale.resolveLanguage();');
    expect(destination).toContain("const displaySearch = '?lang=' + encodeURIComponent(displayLocale);");
    expect(destination).toContain("if (!intent) return '/app.html' + displaySearch + '#today';");
    expect(destination).toContain("if (intent.target) params.set('target', intent.target);");
    expect(destination).not.toContain("params.set('lang'");
    expect(destination).toContain("if (practice) params.set('practice', practice);");
    expect(destination).toContain("return '/app.html' + displaySearch + '#onboarding' + (params.size ? '?' + params.toString() : '');");
    expect(appBoot).toContain('location.replace(signedOutLandingUrl());');
    expect(appBoot).toContain("const query = new URLSearchParams({ entry: 'onboarding' });");
    expect(landingScript).not.toMatch(/return_url|returnUrl|redirect_uri/i);
  });

  it('links the five AEO pillars together without FAQ schema or unsupported evidence claims', () => {
    const blogPillars = [
      'best-free-ai-language-tutor',
      'ai-speaking-partner',
      'ai-pronunciation-feedback',
      'how-to-learn-a-language-with-ai',
    ];
    for (const slug of blogPillars) {
      const html = read(`blog/en/${slug}/index.html`);
      expect(html).toContain('id="direct-answer"');
      expect(html).toContain('/product-testing/');
      expect(html).toContain('/learn/en/');
      expect(html).toMatch(/href="\/index\.html\?entry=onboarding&target=(?:en|es)&lang=en/);
      expect(html).not.toContain('"@type": "FAQPage"');
      for (const adjacent of blogPillars.filter((entry) => entry !== slug)) {
        expect(html).toContain(`/blog/en/${adjacent}/`);
      }
    }

    const testing = read('product-testing.html');
    expect(testing).toContain('Updated 2026-09-19');
    expect(testing).toContain('No observed runs have been approved for publication.');
    expect(testing).toContain('at least 100 users');
    expect(testing).toContain('Change log');
    expect(testing).not.toContain('"@type": "FAQPage"');
  });

  it('preserves the prior cohort as superseded and records the replacement deployment baseline', () => {
    const manifest = JSON.parse(read('content/blog/release-manifest.json'));
    const baseline = JSON.parse(read('seo-growth-baseline.json'));
    expect(manifest.experiment).toMatchObject({
      priorCohort: 'seo-recovery-2026-08-01-v2',
      priorStatus: 'superseded',
      replacementCohort: 'seo-growth-2026-08-15-v1',
      replacementStatus: 'superseded',
    });
    expect(baseline.status).toBe('superseded');
    expect(baseline.deployment).toMatchObject({
      gitSha: 'b64ec47b8ac3a93a0afb7276aa089068cba297d4',
      vercelDeploymentId: 'dpl_BhjCzbjpMCCdncVJAT8WAmKDYHzz',
      productionAlias: 'https://hablaya.cloud',
      buildId: 'build-af1091ec7bfe',
    });
  });

  it('keeps required Vercel function and cron overrides explicit', () => {
    const config = JSON.parse(read('vercel.json'));
    expect(Object.keys(config.functions).length).toBeLessThanOrEqual(50);
    expect(config.functions['api/voice/*token.js']).toEqual({ maxDuration: 10 });
    expect(config.functions['api/webhooks/*.js']).toEqual({ maxDuration: 10 });
    expect(config.functions['api/mastery/*.js']).toEqual({ maxDuration: 60 });
    expect(config.functions['api/{vocab-audio,practice-audio}.js']).toEqual({ maxDuration: 60 });
    expect(config.functions['api/media/{sound-effect,transcribe}.js']).toEqual({ maxDuration: 30 });
    expect(config.functions['api/{illustrate,story}.js']).toEqual({ maxDuration: 60 });
    expect(config.functions['api/{cafe,karaoke}.js']).toEqual({ maxDuration: 30 });
    expect(config.functions['api/retention-dispatch.js']).toEqual({ maxDuration: 60 });
    expect(config.functions['api/newsletter-reconcile.js']).toEqual({ maxDuration: 60 });
    expect(config.crons).toContainEqual({ path: '/api/retention-dispatch', schedule: '0 * * * *' });
    expect(config.crons).toContainEqual({ path: '/api/newsletter-reconcile', schedule: '30 * * * *' });
  });
});
