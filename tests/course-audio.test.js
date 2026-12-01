import { describe, expect, it } from 'vitest';

import {
  buildCourseAudioPlan,
  courseAudioAssetPreflight,
  courseAudioCatalogPreflight,
  courseAudioReleaseReadiness,
  courseDialogueTranscriptPreflight,
  courseVoiceProfileKeys,
  courseVoiceReadiness,
  planCourseAudioChunks,
  spokenTextFromTurns,
  structuredDialogueFromTranscript,
} from '../lib/course-audio.js';
import {
  getCourseCatalogV3,
  publicCoursePackV3,
} from '../lib/course-v3.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';

function bilingualCatalog() {
  return getCourseCatalogV3().filter((pack) => ['en', 'es'].includes(pack.language));
}

function bilingualListenings() {
  return bilingualCatalog().flatMap((pack) => (
    pack.chapters.flatMap((chapter) => chapter.listenings)
  ));
}

describe('Course V3 authored audio contract', () => {
  it('materializes structured, referential dialogue for every EN/ES listening', () => {
    const listenings = bilingualListenings();
    expect(listenings).toHaveLength(240);

    for (const asset of listenings) {
      expect(asset.mode).toBe('dialogue');
      expect(asset.speakers.length).toBeGreaterThanOrEqual(2);
      expect(asset.turns.length).toBeGreaterThanOrEqual(2);
      const speakerIds = new Set(asset.speakers.map((speaker) => speaker.id));
      expect(asset.turns.every((turn) => speakerIds.has(turn.speakerId))).toBe(true);
      expect(asset.spokenText).toBe(spokenTextFromTurns(asset.turns));
      expect(asset.audioText).toBe(asset.spokenText);
      for (const speaker of asset.speakers) {
        expect(asset.spokenText).not.toContain(`${speaker.label}:`);
      }
    }
  });

  it('parses visible role labels without placing them in speech turns', () => {
    const dialogue = structuredDialogueFromTranscript(
      'Speaker A: Welcome. Speaker B: Thank you. Speaker A: Shall we begin?',
      { language: 'en' },
    );
    expect(dialogue).toEqual({
      mode: 'dialogue',
      speakers: [
        { id: 'speaker-01', label: 'Speaker A' },
        { id: 'speaker-02', label: 'Speaker B' },
      ],
      turns: [
        { id: 'turn-001', speakerId: 'speaker-01', text: 'Welcome.' },
        { id: 'turn-002', speakerId: 'speaker-02', text: 'Thank you.' },
        { id: 'turn-003', speakerId: 'speaker-01', text: 'Shall we begin?' },
      ],
    });
    expect(spokenTextFromTurns(dialogue.turns)).toBe('Welcome. Thank you. Shall we begin?');
  });

  it('preserves spoken times and clause colons while recognizing only conservative labels', () => {
    const english = structuredDialogueFromTranscript(
      'Speaker A: Look at the clock. It is 5:45 in the afternoon. '
      + 'Speaker B: Agreed. My claim is restrained: transparency can help. '
      + 'Speaker A: Good. Keep the evidence visible.',
      { language: 'en' },
    );
    expect(english.speakers.map((speaker) => speaker.label)).toEqual(['Speaker A', 'Speaker B']);
    expect(english.turns).toEqual([
      {
        id: 'turn-001',
        speakerId: 'speaker-01',
        text: 'Look at the clock. It is 5:45 in the afternoon.',
      },
      {
        id: 'turn-002',
        speakerId: 'speaker-02',
        text: 'Agreed. My claim is restrained: transparency can help.',
      },
      {
        id: 'turn-003',
        speakerId: 'speaker-01',
        text: 'Good. Keep the evidence visible.',
      },
    ]);

    const spanish = structuredDialogueFromTranscript(
      'Agente: Su llegada cambia a las 19:30. '
      + 'Lucía: De acuerdo. Mi condición es clara: conservar la habitación. '
      + 'Agente: Queda confirmado.',
      { language: 'es' },
    );
    expect(spanish.speakers.map((speaker) => speaker.label)).toEqual(['Agente', 'Lucía']);
    expect(spokenTextFromTurns(spanish.turns)).toContain('19:30');
    expect(spokenTextFromTurns(spanish.turns)).toContain(
      'Mi condición es clara: conservar la habitación.',
    );
    expect(english.speakers.map((speaker) => speaker.label)).not.toContain('It is 5');
    expect(spanish.speakers.map((speaker) => speaker.label)).not.toContain(
      'Mi condición es clara',
    );
  });

  it('fails closed on unresolved marker syntax instead of deleting ambiguous speech', () => {
    const transcript = 'speaker a: Keep this colon: it matters. Speaker B: Understood.';
    const dialogue = structuredDialogueFromTranscript(transcript, { language: 'en' });
    const preflight = courseDialogueTranscriptPreflight(transcript, { language: 'en' });

    expect(dialogue).toEqual({
      mode: 'narration',
      speakers: [{ id: 'narrator', label: 'Narration' }],
      turns: [{ id: 'turn-001', speakerId: 'narrator', text: transcript }],
    });
    expect(preflight.ok).toBe(false);
    expect(preflight.issues).toEqual(expect.arrayContaining([
      'unresolved_speaker_marker:speaker a',
      'dialogue_markers_unresolved',
      'dialogue_structure_unresolved',
    ]));
    expect(preflight.spokenText).toContain('Keep this colon: it matters.');
  });

  it('maps any authored cast to the two private language aliases only', () => {
    expect(courseVoiceProfileKeys('en', 6)).toEqual([
      'course_en_a',
      'course_en_b',
      'course_en_a',
      'course_en_b',
      'course_en_a',
      'course_en_b',
    ]);
    expect(courseVoiceProfileKeys('es', 3)).toEqual([
      'course_es_a',
      'course_es_b',
      'course_es_a',
    ]);
  });

  it('strictly preflights every EN/ES listening for preservation and resolvable aliases', () => {
    const report = courseAudioCatalogPreflight({ catalog: bilingualCatalog() });

    expect(report).toMatchObject({
      schema: 'CourseAudioCatalogPreflightV1',
      ok: true,
      assetCount: 240,
      dialogueTurns: 2593,
      spokenChars: 203922,
      voiceProfileAliases: [
        'course_en_a',
        'course_en_b',
        'course_es_a',
        'course_es_b',
      ],
      issues: [],
    });
    for (const asset of report.assets) {
      expect(asset.ok, `${asset.assetId}: ${asset.issues.join(', ')}`).toBe(true);
      expect(asset.voiceProfileAliases).toEqual([
        `course_${asset.language}_a`,
        `course_${asset.language}_b`,
      ]);
      expect(asset.speakerCount).toBeGreaterThanOrEqual(2);
      expect(asset.turnCount).toBeGreaterThanOrEqual(2);
    }
  });

  it('rejects lost speech and provider-like or unresolved voice assignments', () => {
    const source = bilingualListenings()[0];
    const dialogue = {
      mode: source.mode,
      speakers: source.speakers.map((speaker) => ({ ...speaker })),
      turns: source.turns.map((turn) => ({ ...turn })),
    };
    const broken = {
      ...source,
      speakers: dialogue.speakers,
      turns: dialogue.turns.map((turn, index) => (
        index === 0 ? { ...turn, text: turn.text.slice(1) } : turn
      )),
      audioProduction: buildCourseAudioPlan({
        id: source.id,
        language: source.language,
        dialogue,
        transcriptHash: source.transcriptAlignment.transcriptHash,
      }),
    };
    broken.audioProduction.speakerProfiles[broken.speakers[0].id] = 'provider-secret-id';

    const report = courseAudioAssetPreflight(broken);
    expect(report.ok).toBe(false);
    expect(report.issues).toEqual(expect.arrayContaining([
      'spoken_text_not_preserved',
      'spoken_text_contract_mismatch',
      'audio_text_contract_mismatch',
      `voice_profile_unresolved:${broken.speakers[0].id}`,
      'two_voice_profiles_required',
    ]));
    expect(JSON.stringify(report)).not.toContain('provider-secret-id');

    const release = courseAudioReleaseReadiness({
      catalog: [{
        contentVersion: source.contentVersion,
        chapters: [{ listenings: [broken] }],
      }],
      audioManifest: {
        schema: 'CourseAudioManifestV1',
        contentVersion: source.contentVersion,
        assets: {},
      },
      voiceReadiness: { ok: true },
    });
    expect(release.preflightReady).toBe(false);
    expect(release.issues).toContain(
      `audio_preflight:${broken.id}:spoken_text_not_preserved`,
    );
  });

  it('plans provider requests only at whole-turn boundaries', () => {
    const dialogue = {
      turns: [
        { id: 'turn-001', speakerId: 'speaker-01', text: 'a'.repeat(700) },
        { id: 'turn-002', speakerId: 'speaker-02', text: 'b'.repeat(700) },
        { id: 'turn-003', speakerId: 'speaker-01', text: 'c'.repeat(700) },
      ],
    };
    const plan = planCourseAudioChunks(dialogue, { maxChars: 1500 });
    expect(plan.ok).toBe(true);
    expect(plan.chunks.map((chunk) => chunk.turns.map((turn) => turn.id))).toEqual([
      ['turn-001', 'turn-002'],
      ['turn-003'],
    ]);
    expect(plan.chunks.every((chunk) => chunk.chars <= 1500)).toBe(true);

    const invalid = planCourseAudioChunks({
      turns: [{ id: 'too-long', speakerId: 'speaker-01', text: 'x'.repeat(2001) }],
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.issues).toEqual([{
      code: 'turn_too_long',
      turnId: 'too-long',
      chars: 2001,
      maxChars: 2000,
    }]);
  });

  it('requires distinct, language-specific server voice profiles without leaking IDs', () => {
    const ready = courseVoiceReadiness({
      env: {
        ELEVENLABS_COURSE_VOICE_EN_A: 'en-secret-a',
        ELEVENLABS_COURSE_VOICE_EN_B: 'en-secret-b',
        ELEVENLABS_COURSE_VOICE_ES_A: 'es-secret-a',
        ELEVENLABS_COURSE_VOICE_ES_B: 'es-secret-b',
        ELEVENLABS_ALLOW_PUBLIC_FALLBACK: 'false',
      },
    });
    expect(ready).toEqual({
      ok: true,
      languages: {
        en: { configured: true, distinct: true },
        es: { configured: true, distinct: true },
      },
      issues: [],
    });
    expect(JSON.stringify(ready)).not.toContain('secret');

    const collision = courseVoiceReadiness({
      env: {
        ELEVENLABS_COURSE_VOICE_EN_A: 'same',
        ELEVENLABS_COURSE_VOICE_EN_B: 'same',
        ELEVENLABS_COURSE_VOICE_ES_A: 'same',
        ELEVENLABS_COURSE_VOICE_ES_B: 'es-b',
        ELEVENLABS_ALLOW_PUBLIC_FALLBACK: 'true',
      },
    });
    expect(collision.ok).toBe(false);
    expect(collision.issues).toEqual(expect.arrayContaining([
      'duplicate_en_dialogue_voices',
      'shared_en_es_voice',
      'public_voice_fallback_enabled',
    ]));
    expect(JSON.stringify(collision)).not.toContain('same');
  });

  it('keeps provider profiles and audio review evidence out of public packs', () => {
    const source = bilingualCatalog()[0];
    const publicPack = publicCoursePackV3(source);
    const serialized = JSON.stringify(publicPack);
    expect(serialized).not.toMatch(
      /audioProduction|audioReview|voiceProfileKey|voiceProfileKeys|providerVoice|providerMetadata/,
    );
    expect(serialized).toContain('turns');
    expect(serialized).toContain('spokenText');
  });

  it('reports the source-controlled audio ledger honestly and can validate a reviewed fixture', () => {
    const catalog = bilingualCatalog();
    const voiceReadiness = { ok: true };
    const current = courseAudioReleaseReadiness({
      catalog,
      audioManifest: COURSE_V3_AUDIO_MANIFEST,
      voiceReadiness,
    });
    expect(current).toMatchObject({
      ok: false,
      expectedAssets: 240,
      generatedAssets: 0,
      reviewedAssets: 0,
      voiceProfilesReady: true,
    });

    const assets = Object.fromEntries(bilingualListenings().map((asset) => [asset.id, {
      status: 'audio_reviewed',
      sourceHash: asset.transcriptAlignment.transcriptHash,
      assetVersion: 'fixture-v1',
      url: `https://cdn.example/${asset.id}.mp3`,
      sha256: `sha256-${asset.id}`,
      durationMs: 1000,
      reviewedBy: 'native-reviewer',
      reviewedAt: '2026-07-31T00:00:00.000Z',
    }]));
    const reviewed = courseAudioReleaseReadiness({
      catalog,
      audioManifest: {
        schema: 'CourseAudioManifestV1',
        contentVersion: '3.3.0',
        assets,
      },
      voiceReadiness,
    });
    expect(reviewed).toMatchObject({
      ok: true,
      expectedAssets: 240,
      generatedAssets: 240,
      reviewedAssets: 240,
      issues: [],
    });
  });
});
