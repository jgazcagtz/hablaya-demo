import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file) => readFileSync(file, 'utf8');
const home = read('app/views/home.js');
const nextAction = read('api/next-action.js');
const cafe = read('api/cafe.js');
const voice2 = read('app/views/voice2.js');

describe('WS5 — Today as the retention engine', () => {
  it('raises the next-action alternates cap so story/cafe survive the cut', () => {
    expect(nextAction).toContain('const maxAlternatives = 3;');
    expect(nextAction).not.toContain('firstConversation ? 3 : 2');
  });

  it('persists the graded cafe next-step and serves it as a fresh tutor tip', () => {
    expect(cafe).toContain("trackSubdocPath(user.uid, language, 'tutorTip', 'current')");
    expect(cafe).toContain("source: 'cafe',");
    expect(cafe).toContain('updatedAtMs: Date.now(),');
    expect(nextAction).toContain("'tutor_tip'");
    expect(nextAction).toContain('tutorTip,');
    // Seven days of freshness, computed against a cheap ms timestamp.
    expect(nextAction).toContain('7 * 24 * 3600 * 1000');
  });

  it('promotes the tutor tip out of the collapsed More fold and prefers the server tip', () => {
    // The strip must render before the disclosure opens, not inside it.
    const stripAt = home.indexOf('data-slot="tutor-tip"');
    const moreAt = home.indexOf('<details class="home-more');
    const moreContentAt = home.indexOf('home-more-content');
    expect(stripAt).toBeGreaterThan(-1);
    expect(moreAt).toBeGreaterThan(-1);
    expect(stripAt).toBeLessThan(moreAt);
    expect(stripAt).toBeLessThan(moreContentAt);
    expect(home).toContain('function serverTutorTip()');
    expect(home).toContain('serverTutorTip() || inferTutorTip(');
    expect(home).toContain("href: '#practice?scenario=cafe'");
  });

  it('rotates one story/cafe card into Zone 3 for streak-active learners', () => {
    expect(home).toContain('function renderScenarioRotation(host, progress)');
    expect(home).toContain('Number(progress?.streak) > 0');
    expect(home).toContain('dayOfYear() % 2 === 0');
    expect(home).toContain("href: '#practice?scenario=cafe'");
    expect(home).toContain("href: '#practice?scenario=story'");
    expect(home).toContain("trackEvent('activity_recommendation_shown'");
    expect(home).toContain('data-slot="scenario-card"');
  });

  it('offers learning reminders when the learner acts on the session recap', () => {
    expect(voice2).toContain('function offerSessionEndReminders()');
    expect(voice2).toContain("valueMoment: 'activity_completed', surface: 'voice_session'");
    // Wired into both exits from the summary — never before the recap lands.
    expect(voice2).toMatch(/onContinue: \(\) => \{\s*offerSessionEndReminders\(\);/);
    expect(voice2).toMatch(/onClose: \(\) => \{\s*offerSessionEndReminders\(\);/);
  });
});
