import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../app/views/lesson.js', import.meta.url), 'utf8');

describe('Course V3 lesson completion next action', () => {
  it('refreshes a server-owned action after verified completion', () => {
    expect(source).toContain('/api/next-action?');
    expect(source).toContain('state.nextAction = localizedNextAction(response)');
    expect(source).toContain("data-act=\"${nextAction ? 'next-action' : 'return-learn'}\"");
  });

  it('keeps the final lesson footer actionable after completion', () => {
    expect(source).toContain("state.completion ? 'return-learn' : 'next'");
    expect(source).toContain("tr('lesson.returnToLearn', 'Return to Learn')");
  });

  it('allows only known in-app next-action routes', () => {
    expect(source).toContain('const NEXT_ACTION_ROUTES = new Set([');
    expect(source).toContain('if (!NEXT_ACTION_ROUTES.has(name))');
  });

  it('falls back to safe learner copy instead of exposing an unknown localization key', () => {
    expect(source).toContain("const localizedLabel = cta?.labelKey");
    expect(source).toContain("localizedLabel || cta?.label");
    expect(source).not.toContain("tr(cta.labelKey, '', cta.labelVars || {})");
  });

  it('surfaces SRS state on the completion card from one bounded due fetch', () => {
    expect(source).toContain("status: 'due',");
    expect(source).toContain("limit: '1',");
    expect(source).toContain('state.reviewSignal = {');
    expect(source).toContain('state.reviewSignal?.due > 0');
    expect(source).toContain("tr('lesson.reviewsDue', '{count} vocabulary reviews are due', {");
    // The fetch never blocks or breaks completion: failures stay silent.
    expect(source).toMatch(/\}\)\.catch\(\(\) => \{\}\);/);
    // A retried completion replaces the previous signal instead of stacking.
    expect(source).toContain('state.completion !== result');
  });
});
