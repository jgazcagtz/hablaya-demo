import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function read(path) {
  return readFileSync(join(ROOT, path), 'utf8');
}

describe('published-only course release messaging', () => {
  it('keeps public product surfaces free of course-beta promotion', () => {
    const landing = read('index.html');
    const runtime = read('script.js');
    const publicCopy = [
      landing,
      read('app.html'),
      read('terms.html'),
      read('manifest.json'),
    ].join('\n');

    expect(landing).not.toContain('data-course-beta-announcement');
    expect(runtime).not.toContain('initializeLandingCourseBetaAnnouncement');
    expect(runtime).not.toContain('data-course-beta-announcement');
    expect(publicCopy).not.toMatch(/course betas?|beta courses?|curso beta|betas de los cursos/i);
  });

  it('promotes structured courses in discovery output only for a published release', () => {
    const generator = read('scripts/generate-seo-content.mjs');

    expect(generator).toContain("COURSE_RELEASE_POLICY.releaseTier === 'published'");
    expect(generator).toContain('COURSE_PUBLISHED');
    expect(generator).toContain('COURSE_RELEASE_COPY');
    expect(generator).toContain('renderCourseReleaseAnnouncement');
    expect(generator).toContain('Structured course access is shown only after the build release manifest passes');
    expect(generator).not.toContain('COURSE_BETA_RELEASED');
    expect(generator).not.toContain('renderCourseBetaAnnouncement');
  });

  it('shows an honest learner-only beta notice for ai_beta without changing the unpublished fallback', () => {
    const learn = read('app/views/learn.js');
    const css = read('course-v3.css');
    const english = JSON.parse(read('i18n/en.json'));
    const spanish = JSON.parse(read('i18n/es.json'));

    expect(learn).toContain("state?.catalog?.aiAuthoredBeta !== true");
    expect(learn).toContain('data-course-beta-announcement');
    expect(learn).toContain("tr('learn.beta.label', 'Free beta')");
    expect(learn).toContain("'learn.beta.body'");
    expect(learn).toContain("tr('learn.beta.report', 'Report a problem')");
    expect(learn).toContain('mailto:support@hablaya.cloud?subject=HablaYa%20course%20beta%20report');
    expect(learn).toContain("errorCode === 'course_v3_content_unpublished'");
    expect(learn).toContain("'learn.contentUnavailableBody'");
    expect(css).toContain('.learn-course-beta');
    expect(english.learn.beta).toEqual({
      label: 'Free beta',
      body: 'This course is free. Its content and audio are still under human review. Your progress is saved as usual.',
      report: 'Report a problem',
    });
    expect(spanish.learn.beta).toEqual({
      label: 'Beta gratuita',
      body: 'Este curso es gratuito. Su contenido y audio aún están en revisión humana. Tu progreso se guarda con normalidad.',
      report: 'Informar de un problema',
    });
  });

  it('labels direct lesson headers only from the normalized ai_beta catalog signal', () => {
    const lesson = read('app/views/lesson.js');
    const css = read('course-v3.css');
    const conditionalStart = lesson.indexOf('const betaBadge = state.catalog.aiAuthoredBeta === true');
    const breadcrumbStart = lesson.indexOf("root.querySelector('[data-slot=\"breadcrumb\"]')", conditionalStart);
    const conditional = lesson.slice(conditionalStart, breadcrumbStart);

    expect(conditionalStart).toBeGreaterThan(-1);
    expect(conditional).toContain('data-course-beta-badge');
    expect(conditional).toContain("tr('learn.beta.label', 'Free beta')");
    expect(conditional).toContain(": '';");
    expect(lesson).not.toContain("releaseTier === 'ai_beta'");
    expect(css).toContain('.lesson-course-beta-badge');
    expect(css).toContain('.lesson-v3-title-line');
  });
});
