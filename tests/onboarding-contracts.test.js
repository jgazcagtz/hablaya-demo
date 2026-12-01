import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file) => readFileSync(file, 'utf8');

describe('required onboarding placement contracts', () => {
  it('distinguishes confirmed no-plan accounts from plan-check failures', () => {
    const boot = read('app/boot.js');

    expect(boot).toContain("const needsOnboarding = planResp.plan === null;");
    expect(boot).toContain("const currentRoute = (location.hash || '#').slice(1).split('?')[0] || '';");
    expect(boot).toContain("if (needsOnboarding && currentRoute !== 'onboarding')");
    expect(boot).toContain("location.hash = '#onboarding'");
    expect(boot).toContain('showPlanCheckRecovery(error);');
    expect(boot).toContain('renderCurrentAuthenticatedRoute();');
    expect(boot).not.toContain(".catch(() => ({ plan: null }))");
  });

  it('consumes the landing pendingSession marker into a talk deep-link post-login', () => {
    const boot = read('app/boot.js');

    expect(boot).toContain("localStorage.getItem('habla.pendingSession')");
    expect(boot).toContain("localStorage.removeItem('habla.pendingSession')");
    expect(boot).toContain('function consumePendingSessionIntent()');
    // A fresh intent routes to talk; a stale one never hijacks the route.
    expect(boot).toContain('Date.now() - 9e5');
    expect(boot).toContain("location.hash = `#talk?mode=text&lang=");
    // Onboarding always wins over a stashed session intent.
    expect(boot).toMatch(/needsOnboarding[\s\S]*?localStorage\.removeItem\('habla\.pendingSession'\)/);
  });

  it('requires inline placement before objectives and plan generation', () => {
    const onboarding = read('app/views/onboarding.js');

    expect(onboarding).toContain('placementCompleted: false');
    expect(onboarding).toContain('placementCheckOpen: false');
    expect(onboarding).toContain('data-act="start-a0"');
    expect(onboarding).toContain('data-act="check-placement"');
    // Placement stays required, but the mic-free self-rate fallback now sits
    // beside the A0 starter so a denied microphone can never dead-end setup.
    expect(onboarding).toContain('allowSkipToSelfRate: true');
    expect(onboarding).toContain('data-act="self-rate"');
    expect(onboarding).toContain('data-act="self-rate-level"');
    expect(onboarding).toContain('async function applyLevelChoice');
    expect(onboarding).toContain("if (_state.step === 2) return hasCurrentPlacement();");
    expect(onboarding).toMatch(/if \(_state\.step === 3\)[\s\S]*?_state\.goals\.length >= 1[\s\S]*?_state\.hoursPerWeek <= 14/);
    expect(onboarding).toContain("if (!hasCurrentPlacement())");
    expect(onboarding).not.toContain('data-act="quiz"');
    expect(onboarding).not.toContain('openPlacementModal');
  });

  it('adopts the placement result into generated plan input', () => {
    const onboarding = read('app/views/onboarding.js');

    expect(onboarding).toContain('_state.level = result.cefrLevel;');
    expect(onboarding).toContain('_state.placementCompleted = true;');
    expect(onboarding).toContain("source: 'placement'");
    expect(onboarding).toMatch(/body:\s*{[\s\S]*level:\s*_state\.level,[\s\S]*goals:\s*_state\.goals,/);
  });

  it('writes the explicit A0 starter path through /api/me before plan generation', () => {
    const onboarding = read('app/views/onboarding.js');

    expect(onboarding).toContain('async function startAtA0');
    expect(onboarding).toContain("cefrLevel: level");
    expect(onboarding).toContain('a0_self_start');
    // The self-rate chips share the same /api/me path with their own source.
    expect(onboarding).toContain("'self_rated'");
  });
});
