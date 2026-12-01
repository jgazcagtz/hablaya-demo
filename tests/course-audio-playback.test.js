import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { getCoursePackV3, publicCoursePackV3 } from '../lib/course-v3.js';

describe('Course V3 reviewed audio delivery', () => {
  it('rejects legacy metadata that lacks authoritative QA and signed review evidence', () => {
    const source = getCoursePackV3('en', 'A0');
    const listening = source.chapters[0].listenings[0];
    const weakEntry = {
      status: 'audio_reviewed',
      sourceHash: listening.transcriptAlignment.transcriptHash,
      assetVersion: '3.2.0-fixture',
      url: `/course-v3/audio/${listening.id}/fixture.mp3`,
      alignmentUrl: `/course-v3/audio/${listening.id}/fixture.alignment.json`,
      sha256: 'a'.repeat(64),
      durationMs: 12_345,
      outputFormat: 'mp3_44100_128',
      reviewedBy: 'reviewer-en-01',
      reviewedAt: '2026-07-31T00:00:00.000Z',
    };

    const released = publicCoursePackV3(source, {
      audioManifest: { assets: { [listening.id]: weakEntry } },
    });
    expect(released.chapters[0].listenings[0]).not.toHaveProperty('audio');
    expect(JSON.stringify(released)).not.toContain('reviewer-en-01');

    const stale = publicCoursePackV3(source, {
      audioManifest: {
        assets: { [listening.id]: { ...weakEntry, sourceHash: 'stale-source' } },
      },
    });
    expect(stale.chapters[0].listenings[0]).not.toHaveProperty('audio');
  });

  it('plays a reviewed listening URL instead of sending its transcript to generic TTS', () => {
    const component = readFileSync('app/components/courseCatalogV3.js', 'utf8');
    const lesson = readFileSync('app/views/lesson.js', 'utf8');
    expect(component).toContain('audioUrl: text(reviewedAudio.url || value.audioUrl)');
    expect(lesson).toContain('audioUrl: listening?.audioUrl');
    expect(lesson).toContain('const reviewedAudioUrl = clean(exercise.audioUrl)');
    expect(lesson).toContain("method: 'GET'");
    expect(lesson).toContain("await apiBinary('/api/tts'");
  });
});
