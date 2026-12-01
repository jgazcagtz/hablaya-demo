import { describe, expect, it } from 'vitest';
import { ALLOWED_LANGS } from '../lib/languages.js';
import {
  __missionCatalogTest,
  listMissionManifests,
  missionManifest,
  publicMissionMetadata,
  publicMissionStep,
  validateMissionManifest,
} from '../lib/mission-catalog.js';

describe('scenario mission catalog', () => {
  it('ships three valid authored missions for every supported target language', () => {
    for (const language of ALLOWED_LANGS) {
      const manifests = listMissionManifests(language);
      expect(manifests).toHaveLength(3);
      expect(manifests.every(validateMissionManifest)).toBe(true);
      expect(new Set(manifests.map((mission) => mission.id)).size).toBe(3);
      expect(manifests.every((mission) => mission.language === language)).toBe(true);
    }
  });

  it('covers inspect, choose, order, branch, listen, speak, and typed recall', () => {
    const types = new Set(listMissionManifests('es').flatMap((mission) => mission.steps.map((step) => step.type)));
    expect([...__missionCatalogTest.supportedStepTypes()].every((type) => types.has(type))).toBe(true);
  });

  it('progresses through related phrases without repeating one answer across every modality', () => {
    for (const language of ALLOWED_LANGS) {
      for (const manifest of listMissionManifests(language)) {
        const targets = manifest.steps.flatMap((step) => {
          if (step.type === 'choose') return [step.answer];
          if (step.type === 'order') return [step.canonicalTarget];
          if (step.type === 'listen') return [step.audioText];
          if (step.type === 'speak') return [step.targetText];
          if (step.type === 'type') return [step.answer];
          return [];
        });
        const counts = targets.reduce((map, target) => {
          map.set(target, (map.get(target) || 0) + 1);
          return map;
        }, new Map());
        expect(new Set(targets).size).toBeGreaterThanOrEqual(3);
        expect(Math.max(...counts.values())).toBeLessThanOrEqual(2);
        expect(manifest.contentVariant).toBe(`${manifest.packId}:${manifest.difficulty}:v2`);
      }
    }
  });

  it('keeps Manifest V1 answer keys available for in-flight runs', () => {
    const legacy = missionManifest('inbox-investigator', 'en', 1);
    const current = missionManifest('inbox-investigator', 'en', 2);
    expect(validateMissionManifest(legacy)).toBe(true);
    expect(legacy.version).toBe(1);
    expect(current.version).toBe(2);
    expect(legacy.steps.find((step) => step.type === 'choose').answer)
      .toBe(legacy.steps.find((step) => step.type === 'type').answer);
    expect(new Set(current.steps.flatMap((step) => [
      step.answer,
      step.canonicalTarget,
      step.audioText,
      step.targetText,
    ]).filter((value) => typeof value === 'string')).size).toBeGreaterThanOrEqual(3);
    expect(missionManifest('city-quest', 'en', 1).steps.find((step) => step.type === 'order').canonicalTarget)
      .toBe('Where is platform four?');
    const cityV2 = missionManifest('city-quest', 'en', 2);
    expect(cityV2.steps.find((step) => step.type === 'order').canonicalTarget)
      .toBe('The train leaves from platform four.');
    expect(cityV2.steps.find((step) => step.type === 'listen').audioText)
      .toBe('Platform four is beside the main hall.');
  });

  it('localizes the primary inspection evidence in every target language', () => {
    for (const language of ALLOWED_LANGS) {
      const clue = missionManifest('city-quest', language).steps[0].clue;
      expect(clue).toBe(__missionCatalogTest.MISSION_CLUES[language].city);
      expect(clue.trim()).not.toBe('');
    }
    expect(missionManifest('city-quest', 'es').steps[0].clue)
      .not.toBe(missionManifest('city-quest', 'en').steps[0].clue);
  });

  it('keeps answer keys, accepted answers, and private listening text out of public step projections', () => {
    const manifest = missionManifest('city-quest', 'es');
    for (const step of manifest.steps) {
      const projection = publicMissionStep(step);
      expect(projection).not.toHaveProperty('answer');
      expect(projection).not.toHaveProperty('acceptedAnswers');
      expect(projection).not.toHaveProperty('audioText');
      expect(projection).not.toHaveProperty('nextStepId');
      expect(JSON.stringify(projection)).not.toContain('explanationKey');
    }
    expect(publicMissionStep(manifest.steps.find((step) => step.type === 'listen')))
      .toMatchObject({ type: 'listen', audioAvailable: true });
  });

  it('publishes a compact catalog card rather than the mission graph', () => {
    const metadata = publicMissionMetadata(missionManifest('inbox-investigator', 'ja'));
    expect(metadata).toMatchObject({
      schema: 'MissionManifestPublicV1',
      id: 'inbox-investigator',
      language: 'ja',
      stepCount: 6,
    });
    expect(metadata).not.toHaveProperty('steps');
    expect(metadata).not.toHaveProperty('packId');
  });
});
