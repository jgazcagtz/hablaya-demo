import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createServiceWorker } from '../scripts/service-worker.mjs';

const read = (file) => readFileSync(file, 'utf8');
const leaguesView = read('app/views/leagues.js');
const gamesView = read('app/views/games.js');
const gamesApi = read('api/games.js');
const voice2 = read('app/views/voice2.js');

describe('WS6 — trust and consistency', () => {
  it('restores the demotion zone the server actually enforces', () => {
    expect(leaguesView).toContain("idx >= demoteCutoff ? 'demote'");
    expect(leaguesView).toContain("t('leagues.demoteZone', { n: 7 })");
    // The promotion zone stays intact.
    expect(leaguesView).toContain("idx < promoteCutoff ? 'promote'");
  });

  it('rolls daily missions at the learner-local midnight with a visible countdown', () => {
    expect(gamesApi).toContain('const today = localDayKey(tzOffset);');
    expect(gamesApi).toContain('summary.daily = emptyDailyStats(today);');
    expect(gamesView).toContain('function missionResetCountdown()');
    expect(gamesView).toContain("tr('games.missions.resetsIn', 'Resets in')");
  });

  it('scores pronunciation in every structured mode, exempting free conversation', () => {
    expect(voice2).toContain("const PRONUNCIATION_SKIP_MODES = new Set(['free_talk']);");
    expect(voice2).toContain('!PRONUNCIATION_SKIP_MODES.has(String(target.mode || \'\'))');
    expect(voice2).toContain('PRONUNCIATION_SKIP_MODES.has(mode) && !activePromptScoresPronunciation(prompt)');
    expect(voice2).not.toContain('PRONUNCIATION_SCORE_MODES');
  });

  it('precaries woff2 fonts and serves an offline Today from cached reads', () => {
    const sw = createServiceWorker({ manifest: {}, mode: 'local' });
    for (const font of [
      '/fonts/bricolage-grotesque-latin-var.woff2',
      '/fonts/hablaya-icons-regular.woff2',
      '/fonts/hablaya-icons-solid.woff2',
      '/fonts/jetbrains-mono-latin.woff2',
    ]) {
      expect(sw).toContain(`"${font}"`);
    }
    // Authenticated profile/plan reads go network-first with a cached
    // fallback, and auth_changed still drops the whole API cache.
    expect(sw).toContain("url.pathname === '/api/me' || url.pathname === '/api/plan'");
    expect(sw).toContain("req.headers.has('Authorization')");
    expect(sw).toContain("event.data?.type === 'auth_changed'");
  });
});
