import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { rovingIndexForKey } from '../app/lib/direction.js';

const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

let normalizeCourseRoadmap;
let renderCourseRoadmap;
let renderPlanHandoff;
let roadmapTopicAction;

beforeAll(async () => {
  vi.stubGlobal('window', {
    HablaLocale: {
      SUPPORTED_LANGS: ['en'],
      DEFAULT_LANG: 'en',
    },
  });
  ({
    normalizeCourseRoadmap,
    renderCourseRoadmap,
    roadmapTopicAction,
  } = await import('../app/components/courseRoadmap.js'));
  ({ renderPlanHandoff } = await import('../app/components/planHandoff.js'));
});

describe('learner roadmap continuity', () => {
  it('prefers the additive courseState contract and keeps actionable topic states', () => {
    const model = normalizeCourseRoadmap({
      courseState: {
        schemaVersion: 1,
        status: 'in_progress',
        completionPct: 42,
        currentTopicId: 'travel',
        currentLessonId: 'travel-2',
        currentLesson: { id: 'travel-2', title: 'Ask for directions', topicId: 'travel' },
        topics: [
          { topicId: 'intro', title: 'Introductions', status: 'mastered', masteryScore: 100 },
          { topicId: 'travel', title: 'Travel', status: 'repair', masteryScore: 54 },
          { topicId: 'work', title: 'Work', status: 'mastery_ready', masteryScore: 80 },
        ],
      },
    });

    expect(model.source).toBe('courseState');
    expect(model.completionPct).toBe(42);
    expect(model.currentLessonId).toBe('travel-2');
    expect(model.currentTopic.status).toBe('repair');
    expect(model.topics.map((topic) => topic.status)).toEqual(['mastered', 'repair', 'mastery_ready']);
  });

  it('derives a useful current lesson from the saved plan for old accounts', () => {
    const model = normalizeCourseRoadmap({
      plan: {
        level: 'A1',
        units: [{
          title: 'First steps',
          lessons: [
            { id: 'hello', title: 'Say hello', curriculum: { topicId: 'intro', topicTitle: 'Introductions' } },
            { id: 'name', title: 'Share your name', curriculum: { topicId: 'intro', topicTitle: 'Introductions' } },
          ],
        }],
      },
      lessonProgress: { hello: { status: 'completed' } },
    });

    expect(model.source).toBe('plan');
    expect(model.currentLessonId).toBe('name');
    expect(model.completedLessons).toBe(1);
    expect(model.totalLessons).toBe(2);
    expect(model.completionPct).toBe(50);
  });

  it('converts the legacy 0-1 completion fraction without changing the new percent contract', () => {
    const legacy = normalizeCourseRoadmap({
      legacyPath: {
        completionPct: 0.42,
        curriculum: {
          currentTopic: { topicId: 'travel', title: 'Travel', status: 'current' },
        },
      },
    });
    const current = normalizeCourseRoadmap({
      courseState: {
        schemaVersion: 1,
        completionPct: 42,
        topics: [{ topicId: 'travel', title: 'Travel', status: 'current' }],
      },
    });

    expect(legacy.completionPct).toBe(42);
    expect(current.completionPct).toBe(42);
  });

  it('renders full topic evidence and actions while the Today variant stays concise', () => {
    const model = normalizeCourseRoadmap({
      courseState: {
        schemaVersion: 1,
        status: 'in_progress',
        currentTopicId: 'travel',
        currentLesson: { id: 'travel-1', title: 'Ask for directions', topicId: 'travel' },
        topics: [
          {
            topicId: 'intro',
            title: 'Introductions',
            status: 'mastered',
            prerequisiteMet: true,
            lessons: { completed: 4, total: 4 },
            checkpoint: { code: 'passed', ready: true },
          },
          {
            topicId: 'travel',
            title: 'Travel',
            learnerCopy: { canDo: 'Ask for directions and confirm the route' },
            canDo: ['Handle a travel delay'],
            status: 'repair',
            prerequisiteMet: true,
            prerequisites: ['intro'],
            lessons: { completed: 1, total: 4 },
            missionChecklist: [
              { key: 'lesson', label: 'Lesson', done: 1, required: 1, complete: true },
              { key: 'voice', label: 'Voice', done: 0, required: 1, complete: false },
            ],
            repair: { surface: 'practice', skill: 'listening', code: 'listening_repair' },
            review: { due: true },
            checkpoint: { code: 'needs_work', needs: ['mastery_check', 'mission_checklist'] },
          },
          {
            topicId: 'work',
            title: 'Work',
            status: 'locked',
            prerequisiteMet: false,
            prerequisites: ['travel'],
            lessons: { completed: 0, total: 4 },
            checkpoint: { code: 'needs_work', needs: ['mission_checklist'] },
          },
        ],
      },
    });

    const full = renderCourseRoadmap(model);
    const compact = renderCourseRoadmap(model, { compact: true });

    expect(full).toContain('course-roadmap-outcomes');
    expect(full).toContain('Ask for directions and confirm the route');
    expect(full).toContain('course-roadmap-missions');
    expect(full).toContain('0/1');
    expect(full).toContain('Introductions');
    expect(full).toContain('course-roadmap-topic-evidence');
    expect(full).toContain('data-roadmap-act="topic"');
    expect(full).toContain('disabled');
    expect(compact).not.toContain('course-roadmap-outcomes');
    expect(compact).not.toContain('course-roadmap-topic-cta');
    expect(roadmapTopicAction(model.topics[1], model)).toMatchObject({
      kind: 'requirement',
      requirement: {
        type: 'repair',
        surface: 'practice',
        topicId: 'travel',
        lessonId: 'travel-1',
        canDoId: 'travel:can-do:1',
        courseRunId: 'course:travel:travel-1',
        source: 'course_roadmap',
      },
    });
  });

  it('renders the placement bridge and localized weekly syllabus before entering Today', () => {
    const html = renderPlanHandoff({
      level: 'B1',
      hoursPerWeek: 5,
      placementBridge: {
        level: 'B1',
        startTopicTitle: 'Travel problems',
        explanation: 'You start at B1 with Travel problems because listening evidence aligned with B1.',
      },
      weeklySyllabus: {
        hoursPerWeek: 5,
        tasks: [
          { id: 'lesson', label: 'Course lesson', minutes: 96 },
          { id: 'voice', label: 'Voice mission', minutes: 54 },
        ],
      },
    });

    expect(html).toContain('onboarding-plan-handoff');
    expect(html).toContain('You start at B1 with Travel problems');
    expect(html).toContain('Course lesson');
    expect(html).toContain('96 min');
    expect(html).toContain('data-act="finish-plan"');
    expect(html).toContain('aria-labelledby="onboarding-plan-ready-title"');
  });

  it('exposes band-checkpoint readiness with a clear level-scoped action', () => {
    const model = normalizeCourseRoadmap({
      courseState: {
        schemaVersion: 1,
        status: 'checkpoint_ready',
        level: 'B1',
        completionPct: 100,
        masteredTopics: 6,
        totalTopics: 6,
        topics: Array.from({ length: 6 }, (_, index) => ({
          topicId: `b1-${index + 1}`,
          title: `Topic ${index + 1}`,
          status: 'mastered',
          lessons: { completed: 4, total: 4 },
        })),
        levelReadiness: {
          level: 'B1',
          coreTopicsMastered: 6,
          coreTopicCount: 6,
          allCoreTopicsMastered: true,
          readyForCheckpoint: true,
          promoted: false,
          checkpoint: { status: 'ready', passed: false, attempted: false },
        },
        nextRequirement: {
          type: 'band_checkpoint',
          surface: 'mastery_check',
          level: 'B1',
          scope: 'level',
        },
      },
    });
    const html = renderCourseRoadmap(model, { compact: true });

    expect(model.levelReadiness.readyForCheckpoint).toBe(true);
    expect(html).toContain('course-roadmap-level-checkpoint is-ready');
    expect(html).toContain('Start band checkpoint');
    expect(html).toContain('fa-flag-checkered');
  });
});

describe('RTL and responsive interaction contracts', () => {
  it('mirrors horizontal roving-key behavior in RTL without changing vertical keys', () => {
    expect(rovingIndexForKey({ key: 'ArrowRight', currentIndex: 1, itemCount: 3, rtl: false })).toBe(2);
    expect(rovingIndexForKey({ key: 'ArrowRight', currentIndex: 1, itemCount: 3, rtl: true })).toBe(0);
    expect(rovingIndexForKey({ key: 'ArrowDown', currentIndex: 1, itemCount: 3, rtl: true })).toBe(2);
    expect(rovingIndexForKey({ key: 'Home', currentIndex: 2, itemCount: 3, rtl: true })).toBe(0);
  });

  it('routes course handoffs to Learn while keeping Quest completion and secondary Vocab access', () => {
    const home = read('app/views/home.js');
    const progress = read('app/views/progress.js');
    const appHtml = read('app.html');
    const css = read('style.css');

    expect(home).toContain("href: '#learn'");
    expect(home).toContain("params?.section === 'roadmap'");
    expect(progress).toContain("params?.section === 'roadmap'");
    expect(home).toContain("session.completedStepIds");
    expect(home).not.toMatch(/completed\.add\(activeStepId\)/);
    expect(home).toContain("trackEvent('course_session_abandoned'");
    expect(appHtml).not.toContain('data-i18n="nav.vocabShort"');
    expect(appHtml).not.toContain('data-i18n-aria="nav.vocab"');
    expect(appHtml).toContain('<section class="view" data-view="vocab" hidden>');
    expect(progress).toContain("navigate('vocab')");
    expect(css).toMatch(/@media \(max-width: 360px\)[\s\S]*?\.vocab-mode-bar\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(css).toContain('.app-bottombar-2026.is-hidden:not(:focus-within)');
  });

  it('keeps the detailed roadmap and onboarding handoff localized and mobile-safe in all 16 locales', () => {
    const localeCodes = ['ar', 'de', 'en', 'es', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'tr', 'zh'];
    const onboarding = read('app/views/onboarding.js');
    const css = read('style.css');

    for (const code of localeCodes) {
      const dict = JSON.parse(read(`i18n/${code}.json`));
      expect(dict.onboarding.handoffTitle, code).toBeTruthy();
      expect(dict.onboarding.handoffPlacementBody, code).toContain('{level}');
      expect(dict.onboarding.handoffPlacementBody, code).toContain('{topic}');
      expect(dict.onboarding.handoffTask, code).toMatchObject({
        lesson: expect.any(String),
        voice: expect.any(String),
        practice: expect.any(String),
        vocab: expect.any(String),
        games: expect.any(String),
        repair: expect.any(String),
      });
      expect(dict.roadmap.unlockAfter, code).toContain('{topics}');
      expect(dict.roadmap.reviewScheduledFor, code).toContain('{date}');
      expect(dict.roadmap.statusCheckpointReady, code).toBeTruthy();
      expect(dict.roadmap.requirementBandCheckpoint, code).toBeTruthy();
      expect(dict.roadmap.requirementBandRepair, code).toBeTruthy();
      expect(dict.vocab.reviewQueued, code).toBeTruthy();
      expect(dict.vocab.pendingReviews, code).toContain('{n}');
      expect(dict.common.queueFailed, code).toContain('{n}');
      expect(dict.common.queueDeferred, code).toContain('{n}');
      expect(dict.home.skills.exposureTitle, code).toBeTruthy();
      expect(dict.home.skills.exposureRadarLabel, code).toContain('{summary}');
    }

    expect(onboarding).toContain('showPlanHandoff(root, response?.plan || {})');
    expect(onboarding).toContain("navigate('learn', { tab: 'course' })");
    expect(read('app/views/home.js')).not.toContain("scope: 'level'");
    expect(read('app/views/progress.js')).not.toContain("scope: 'level'");
    expect(css).toContain('.course-roadmap:not(.is-compact) .course-roadmap-topic');
    expect(css).toMatch(/@media \(max-width: 520px\)[\s\S]*?\.onboarding-handoff-week ul/);
    expect(css).toContain('padding-inline-start: 18px');
  });

  it('reconciles queued vocabulary saves visibly after reconnect', () => {
    const offlineQueue = read('app/lib/offlineQueue.js');
    const offline = read('app/lib/offline.js');
    const vocab = read('app/views/vocab.js');

    expect(offlineQueue).toContain("status: 'synced'");
    expect(offlineQueue).toContain("status: 'failed'");
    expect(offlineQueue).toContain('ownerUid');
    expect(offlineQueue).toContain("syncState: 'quarantined'");
    expect(offlineQueue).toContain("status: 'deferred'");
    expect(offline).toContain("'habla:offline-queue-result'");
    expect(offline).toContain("t('common.queueFailed'");
    expect(vocab).toContain("window.addEventListener('habla:offline-queue-result'");
    expect(vocab).toContain('session.pendingQueueIds.delete(queueId)');
    expect(vocab).toContain('session.syncFailures += 1');
  });
});
