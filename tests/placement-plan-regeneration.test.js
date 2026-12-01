import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import {
  placementPlanRegenerationRequest,
  regeneratePlacementPlan,
} from '../app/lib/placementPlan.js';

describe('placement retake plan regeneration', () => {
  it('uses the preserve-on-omission plan contract for the confirmed track', async () => {
    const api = vi.fn(async () => ({ plan: { level: 'B1' } }));

    const result = await regeneratePlacementPlan(api, 'pt');

    expect(result).toEqual({ plan: { level: 'B1' } });
    expect(api).toHaveBeenCalledWith('/api/plan', {
      method: 'POST',
      body: { targetLanguage: 'pt' },
      timeoutMs: 60_000,
    });
    const [, request] = api.mock.calls[0];
    expect(request.body).not.toHaveProperty('level');
    expect(request.body).not.toHaveProperty('goals');
    expect(request.body).not.toHaveProperty('hoursPerWeek');
    expect(request.body).not.toHaveProperty('dialectChoice');
    expect(request.body).not.toHaveProperty('nativeLanguage');
    expect(request.body).not.toHaveProperty('replaceGoals');
  });

  it('propagates regeneration failure so the placement UI can retain retry', async () => {
    const failure = Object.assign(new Error('plan_generation_failed'), {
      status: 503,
      code: 'plan_generation_failed',
    });
    const api = vi.fn(async () => { throw failure; });

    await expect(regeneratePlacementPlan(api, 'pt')).rejects.toBe(failure);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('wires automatic regeneration into established-learner retake surfaces only', () => {
    const placementSource = readFileSync('app/views/placement.js', 'utf8');
    const settingsSource = readFileSync('app/views/settings.js', 'utf8');
    const homeSource = readFileSync('app/views/home.js', 'utf8');
    const onboardingSource = readFileSync('app/views/onboarding.js', 'utf8');

    expect(placementSource).toMatch(/regeneratePlanOnConfirm\s*=\s*false/);
    expect(placementSource).toMatch(/regeneratePlacementPlan\(api,\s*targetLanguage\)/);
    expect(placementSource).toMatch(/renderPlanRegenerationError\(\{[\s\S]*?onRetry:\s*confirmResult/);
    expect(placementSource).toMatch(/if\s*\(planRegenerationInFlight\)\s*return/);
    expect(settingsSource).toMatch(/mountPlacement\(\{[\s\S]*?regeneratePlanOnConfirm:\s*true/);
    expect(homeSource).toMatch(/mountPlacement\(\{[\s\S]*?regeneratePlanOnConfirm:\s*true/);
    expect(onboardingSource).not.toContain('regeneratePlanOnConfirm: true');
  });

  it('rejects an unidentified language track before calling the API', () => {
    expect(() => placementPlanRegenerationRequest('')).toThrow('target_language_required');
  });
});
