import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(path, 'utf8');

describe('Settings production-renderer fixture', () => {
  it('renders through the production Settings test hook instead of duplicating cards', () => {
    const fixture = read('tests/settings-layout-fixture.html');
    const settings = read('app/views/settings.js');

    expect(settings).toContain('export const __settingsTest');
    expect(settings).toContain("renderShell: (section = 'learning') => shellHTML(section)");
    expect(fixture).toContain('__settingsTest.renderShell(section)');
    expect(fixture).toContain("dataset.fixtureReady = 'true'");
    expect(fixture).not.toContain('data-slot="profile-card"');
    expect(fixture).not.toContain('data-slot="newsletter-card"');
  });

  it('keeps current Settings sections and support contact in the production renderer', () => {
    const settings = read('app/views/settings.js');
    for (const section of ['learning', 'tutor', 'comfort', 'account']) {
      expect(settings).toContain(`data-settings-section="${section}"`);
    }
    expect(settings).toContain('data-slot="settings-hydration-status"');
    expect(settings).toContain('data-slot="voice-lab-card"');
    expect(settings).toContain('class="settings-contact-row"');
    expect(settings).toContain("t('settings.contactSupportTitle')");
    expect(settings).toContain("t('settings.contactSupportBody')");
  });
});
