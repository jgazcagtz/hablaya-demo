import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const learn = readFileSync(new URL('../app/views/learn.js', import.meta.url), 'utf8');
const boot = readFileSync(new URL('../app/boot.js', import.meta.url), 'utf8');

describe('Learn view dormant-component wiring and staged course ramp', () => {
  it('mounts the roadmap and skill tree from the catalog response', () => {
    expect(learn).toContain("import { createCourseRoadmap } from '../components/courseRoadmap.js'");
    expect(learn).toContain("import { createSkillTree } from '../components/skillTree.js'");
    expect(learn).toContain('state.courseState = response?.courseState || null');
    expect(learn).toContain('function mountCourseExtras(root)');
    expect(learn).toContain('courseState: state.courseState,');
    // Both components ride the same openLesson contract as the chapter list.
    expect(learn).toContain('function openLessonSelection(selection, entry)');
    // The skill tree stays progressive disclosure around the chapter list.
    expect(learn).toContain('data-skill-tree-fold');
  });

  it('applies the staged ramp after manifest attestation and re-evaluates once auth resolves', () => {
    expect(boot).toContain('courseV3RampAssigned(currentUser()?.uid, rolloutPercent)');
    expect(boot).toContain('window.__habla.c3RampPending = !enabled && !currentUser()');
    expect(boot).toContain('if (window.__habla?.c3RampPending)');
    expect(boot).toContain('applyCourseV3Availability(window.__habla.config || {})');
    // Only a sub-100 percent engages the ramp; the full release is untouched.
    expect(boot).toContain('rolloutPercent < 100');
  });
});
