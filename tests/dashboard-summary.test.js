import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  courseCompletionPercent,
  dueCourseReviewCount,
} from '../app/lib/dashboardSummary.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('Today compact course summary', () => {
  it('uses the server-owned Course V3 percentage when available', () => {
    expect(courseCompletionPercent({
      courseState: { completionPct: 42.4 },
      path: { completionPct: 0.9 },
    })).toBe(42);
  });

  it('normalizes the legacy path ratio and clamps malformed bounds', () => {
    expect(courseCompletionPercent({ path: { completionPct: 0.375 } })).toBe(38);
    expect(courseCompletionPercent({ courseState: { completionPct: 140 } })).toBe(100);
    expect(courseCompletionPercent({ courseState: { completionPct: -10 } })).toBe(0);
  });

  it('counts unique due topics from the existing review schedule', () => {
    expect(dueCourseReviewCount({
      courseState: {
        reviewDue: [
          { topicId: 'a0-greetings' },
          { topicId: 'a0-greetings' },
          { chapterId: 'a0-sounds' },
          'a0-numbers',
        ],
      },
    })).toBe(3);
    expect(dueCourseReviewCount({})).toBe(0);
  });
});

describe('dashboard information architecture', () => {
  it('renders the three approved Today metrics in order without duplicate streak or vocab slots', () => {
    const home = read('app/views/home.js');
    const goal = home.indexOf('data-slot="loop-goal"');
    const reviews = home.indexOf('data-slot="loop-reviews"');
    const course = home.indexOf('data-slot="loop-course"');

    expect(goal).toBeGreaterThan(-1);
    expect(reviews).toBeGreaterThan(goal);
    expect(course).toBeGreaterThan(reviews);
    expect(home).not.toContain('data-slot="loop-streak"');
    expect(home).not.toContain('data-slot="loop-vocab"');
    expect(home).toContain("dueCourseReviewCount(progress)");
    expect(home).toContain("courseCompletionPercent(progress)");
  });

  it('keeps Leagues nested under Achievements while resolving the legacy query route', () => {
    const you = read('app/views/you.js');
    const progress = read('app/views/progress.js');
    const fixture = read('tests/you-progress-dashboard-fixture.html');
    const primaryTabs = you.match(/const TABS = \[([\s\S]*?)\n\];/)?.[1] || '';

    expect(primaryTabs).toContain("id: 'progress'");
    expect(primaryTabs).toContain("id: 'settings'");
    expect(primaryTabs).not.toContain("id: 'leagues'");
    expect(you).toContain("{ id: 'leagues'");
    expect(you).toContain("ROUTES.find((tb) => tb.id === requested)");
    expect(progress).toContain('class="btn btn-ghost btn-sm progress-leagues-link" href="#you?tab=leagues"');
    expect((fixture.match(/class="you-tab(?:\s|")/g) || []).length).toBe(2);
  });
});
