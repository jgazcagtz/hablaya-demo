import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ANALYTICS_EVENT_TYPES,
  GA4_EVENT_TYPES,
} from '../lib/analytics-events.js';

const read = (file) => readFileSync(file, 'utf8');
const boot = read('app/boot.js');

describe('WS7 — measurement', () => {
  it('registers the new events in both analytics lists', () => {
    for (const type of ['app_open', 'experiment_exposure', 'streak_break_detected', 'streak_freeze_auto_burned']) {
      expect(ANALYTICS_EVENT_TYPES).toContain(type);
    }
    // Client-emitted events join the GA4 forwarding list too.
    expect(GA4_EVENT_TYPES.has('app_open')).toBe(true);
    expect(GA4_EVENT_TYPES.has('experiment_exposure')).toBe(true);
    expect(GA4_EVENT_TYPES.has('streak_freeze_auto_burned')).toBe(true);
  });

  it('emits app_open with device-local days since the previous open', () => {
    const metrics = read('app/lib/bootMetrics.js');
    expect(metrics).toContain('export function trackAppOpen()');
    expect(metrics).toContain("'habla.appOpen.lastTs'");
    expect(metrics).toContain("trackEvent('app_open'");
    // Fired once per successful boot, outside the critical-JS graph.
    expect(boot).toContain("import('./lib/bootMetrics.js').then((m) => m.trackAppOpen())");
  });

  it('records exposure wherever a rollout bucket resolves', () => {
    const metrics = read('app/lib/bootMetrics.js');
    expect(metrics).toContain("name: 'experience_v3',");
    expect(metrics).toContain("name: 'course_v3_rollout',");
    // Once per boot for the experience flag (module-level guard); the course
    // ramp fires only while the staged percent is engaged.
    expect(metrics).toContain('experienceExposureTracked = true;');
    expect(boot).toMatch(/if \(rampActive\) \{[\s\S]*?trackCourseRampExposure/);
    expect(boot).toContain('trackExperienceExposure(experienceOn)');
  });

  it('keeps an active baseline with the deployment record filled and evidence gaps explicit', () => {
    const baseline = JSON.parse(read('retention-ramp-baseline.json'));
    expect(baseline.status).toBe('active');
    expect(baseline.cohort).toBe('retention-ramp-2026-11-15-v1');
    expect(baseline.deployment.gitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(baseline.deployment.vercelDeploymentId).toMatch(/^dpl_/);
    expect(baseline.deployment.buildId).toMatch(/^build-/);
    expect(baseline.evidence.productionSmokeAtUtc).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // The course exposure reality is recorded, not assumed.
    expect(baseline.courseExposureReality.liveSince).toBe('2026-07-28');
    expect(baseline.rampPlan.startingState).toContain('100%');
    expect(baseline.evidence.ownerActionsRemaining.length).toBeGreaterThan(0);
    expect(baseline.measurement.newEvents).toContain('app_open');
    expect(baseline.rampPlan.flag).toBe('HABLAYA_COURSE_RELEASE_ROLLOUT_PERCENT');
    expect(baseline.rampPlan.stages[0]).toBe(5);
    expect(baseline.rampPlan.stages.at(-1)).toBe(100);
    // Analytics exports remain an explicit gap — never silently "done".
    const seoBaseline = JSON.parse(read('seo-growth-baseline.json'));
    expect(seoBaseline.status).toBe('superseded');
    expect(baseline.evidence.analyticsExportedAtUtc).toBeNull();
  });
});
