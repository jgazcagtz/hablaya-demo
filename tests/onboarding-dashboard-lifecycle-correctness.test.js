import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { skeletonHTML } from '../app/components/skeleton.js';

const read = (file) => readFileSync(file, 'utf8');

describe('learner dashboard lifecycle correctness', () => {
  it('publishes one authoritative active route and clears Talk mode on exit', () => {
    const router = read('app/router.js');
    const boot = read('app/boot.js');

    expect(router).toContain('main.dataset.activeView = name;');
    expect(router).toContain("if (name !== 'talk') delete main.dataset.talkMode;");
    expect(router).toMatch(/setActiveViewState\(name\);\s*_show\(name\);/);
    expect(boot).toMatch(/name === 'loader' \|\| name === 'signin'[\s\S]*?main\.dataset\.activeView = name;[\s\S]*?delete main\.dataset\.talkMode;/);
  });

  it('keeps route-heading focus after a successful route change', () => {
    const router = read('app/router.js');

    expect(router).toContain("heading.setAttribute('tabindex', '-1');");
    expect(router).toContain('heading.focus({ preventScroll: true });');
    expect(router).toContain('announceRoute(name, root)');
  });

  it('keeps plan lookup failure separate from confirmed onboarding', () => {
    const boot = read('app/boot.js');

    expect(boot).toContain("const needsOnboarding = planResp.plan === null;");
    expect(boot).toContain("banner.dataset.recovery = 'plan-check';");
    expect(boot).toContain('const recovered = await checkPlanAndRoute();');
    expect(boot).toMatch(/catch \(error\) \{[\s\S]*?showPlanCheckRecovery\(error\);[\s\S]*?renderCurrentAuthenticatedRoute\(\);/);
    expect(boot).not.toContain(".catch(() => ({ plan: null }))");
  });

  it('restores Retry and Back after onboarding generation fails', () => {
    const onboarding = read('app/views/onboarding.js');
    const generateStart = onboarding.indexOf('async function generatePlan');
    const failureStart = onboarding.indexOf('} catch (e) {', generateStart);
    const failureEnd = onboarding.indexOf('\n  }\n}', failureStart);
    const failureBlock = onboarding.slice(failureStart, failureEnd);

    expect(onboarding).toContain("setGenerationState(root, 'generating');");
    expect(onboarding).toContain("setGenerationState(root, 'success');");
    expect(onboarding).toContain("setGenerationState(root, 'error');");
    expect(onboarding).toMatch(/state === 'error'[\s\S]*?next\.hidden = false;[\s\S]*?next\.disabled = false;[\s\S]*?back\.hidden = false;/);
    expect(onboarding).toMatch(/_state\.step === 4 && _generationState === 'error'[\s\S]*?generatePlan\(root\);/);
    expect(failureBlock).not.toContain('clearState()');
    expect(failureBlock).not.toContain('_state = defaultState()');
  });

  it('keeps skeletons decorative under a single busy owner', () => {
    const skeleton = skeletonHTML({ kind: 'block', count: 2, height: '80px' });
    const ownedLoadingState = `<section role="status" aria-busy="true">${skeleton}</section>`;

    expect(skeleton).toContain('aria-hidden="true"');
    expect(skeleton).not.toContain('aria-live');
    expect(skeleton).not.toContain('aria-busy');
    expect(ownedLoadingState.match(/aria-busy=/g)).toHaveLength(1);
    expect(read('app/components/skeleton.js')).toContain("wrap.setAttribute('aria-hidden', 'true');");
  });
});
