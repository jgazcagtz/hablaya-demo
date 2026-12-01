import { createHash } from 'node:crypto';

// A marker candidate must start the transcript, follow a complete sentence,
// or begin a new line. The candidate is classified separately: a colon alone
// is never enough evidence that the preceding words are a speaker label.
// This matters for ordinary speech such as `It is 5:45` and `My claim is:
// ...`, both of which the former permissive expression truncated.
const DIALOGUE_MARKER = /(^|(?:[.!?\u2026]["'\u201d\u00bb]?[ \t]+)|\r?\n+)([^:.!?\u00a1\u00bf\u2026\r\n]{1,80}):[ \t]*/gu;

const SPEAKER_LABEL_MAX_CHARS = 48;
const SPEAKER_LABEL_MAX_WORDS = 6;
const NUMBERED_SPEAKER_LABEL = /^(?:friend|volunteer|amistad|voluntari[oa]) [12]$/iu;
const SPEAKER_HONORIFIC = /\b(?:dr|dra|mr|mrs|ms|sr|sra|prof)\.(?=\s+\p{Lu})/giu;
const PROTECTED_LABEL_PERIOD = '\u2024';
const SPEECH_CLAUSE_PREFIX_WORDS = new Set([
  'i', 'my', 'your', 'his', 'her', 'our', 'their', 'we', 'you', 'he', 'she', 'it',
  'they', 'the', 'this', 'that', 'these', 'those', 'now', 'before', 'after', 'still',
  'let', 'look',
  'yo', 'mi', 'mis', 'tu', 'tus', 'su', 'sus', 'nuestro', 'nuestra', 'ella', 'él',
  'ahora', 'antes', 'después', 'si', 'el', 'la', 'los', 'las', 'dos', 'varias',
]);
const SPEECH_CLAUSE_VERBS = new Set([
  'is', 'are', 'was', 'were', 'has', 'have', 'had', 'can', 'could', 'will', 'would',
  'should', 'must', 'might', 'may', 'say', 'says', 'said', 'ask', 'asks', 'asked',
  'reply', 'replies', 'replied', 'respond', 'responds', 'responded', 'add', 'adds',
  'added', 'explain', 'explains', 'explained', 'maintain', 'maintains', 'maintained',
  'remain', 'remains', 'remained', 'retain', 'retains', 'retained', 'combine',
  'combines', 'combined', 'change', 'changes', 'changed', 'repair', 'repairs',
  'repaired', 'arrive', 'arrives', 'arrived', 'start', 'starts', 'started', 'follow',
  'follows', 'followed', 'place', 'places', 'placed', 'write', 'writes', 'wrote',
  'need', 'needs', 'needed', 'mean', 'means', 'meant', 'use', 'uses', 'used',
  'present', 'presents', 'presented', 'anchor', 'anchors', 'anchored', 'pair', 'pairs',
  'paired', 'stay', 'stays', 'stayed', 'qualify', 'qualifies', 'qualified',
  'es', 'son', 'está', 'están', 'fue', 'eran', 'hay', 'puedo', 'puede', 'podemos',
  'podría', 'debe', 'debemos', 'dice', 'dijo', 'diga', 'pregunta', 'responde',
  'respondió', 'añade', 'explica', 'mantiene', 'mantendrá', 'queda', 'quedan',
  'cambia', 'cambió', 'sostiene', 'aclara', 'daré', 'llega', 'llegará', 'empiezo',
  'empieza', 'necesitamos', 'necesita', 'quiero', 'voy', 'usa', 'usan', 'une',
  'presenta', 'combina', 'repara', 'retiene', 'sigue', 'mire',
]);

export const COURSE_AUDIO_SCHEMA = 'CourseAudioPlanV1';
export const COURSE_AUDIO_PROVIDER_MAX_CHARS = 2000;
export const COURSE_DIALOGUE_RECOMMENDED_SPEAKERS = 2;
export const COURSE_DIALOGUE_MAX_SPEAKERS = 10;

export const COURSE_VOICE_PROFILE_ENV = Object.freeze({
  en: Object.freeze({
    a: 'ELEVENLABS_COURSE_VOICE_EN_A',
    b: 'ELEVENLABS_COURSE_VOICE_EN_B',
  }),
  es: Object.freeze({
    a: 'ELEVENLABS_COURSE_VOICE_ES_A',
    b: 'ELEVENLABS_COURSE_VOICE_ES_B',
  }),
});

function cleanSpeech(value) {
  return String(value || '').replace(/\s+/gu, ' ').trim();
}

function speechWords(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .match(/[\p{L}\p{M}]+|\p{N}+/gu) || [];
}

function startsWithUppercaseLetter(value) {
  const [letter = ''] = String(value || '').match(/\p{L}/u) || [];
  return Boolean(
    letter
    && letter === letter.toLocaleUpperCase()
    && letter !== letter.toLocaleLowerCase(),
  );
}

function classifySpeakerLabel(value) {
  const label = cleanSpeech(value);
  const words = speechWords(label);
  if (!label || !words.length) return { accepted: false, suspicious: false, label };

  // Sentence-like candidates are speech, not labels. Classify them before the
  // length/character checks so long clauses remain intact instead of becoming
  // false "unresolved marker" failures.
  if (SPEECH_CLAUSE_PREFIX_WORDS.has(words[0])
    || words.some((word) => SPEECH_CLAUSE_VERBS.has(word))) {
    return { accepted: false, suspicious: false, label };
  }
  if (words.some((word) => /^\d+$/u.test(word)) && !NUMBERED_SPEAKER_LABEL.test(label)) {
    return { accepted: false, suspicious: false, label };
  }

  const labelLike = startsWithUppercaseLetter(label);
  if (label.length > SPEAKER_LABEL_MAX_CHARS || words.length > SPEAKER_LABEL_MAX_WORDS) {
    return { accepted: false, suspicious: labelLike, label };
  }
  if (!/^[\p{L}\p{M}][\p{L}\p{M}\p{N} .,'\u2019\-]*$/u.test(label)) {
    return { accepted: false, suspicious: labelLike, label };
  }
  if (!labelLike) return { accepted: false, suspicious: true, label };
  return { accepted: true, suspicious: false, label };
}

function dialogueMarkers(source) {
  const issues = [];
  const markers = [];
  const markerSource = String(source || '').replace(
    SPEAKER_HONORIFIC,
    (value) => `${value.slice(0, -1)}${PROTECTED_LABEL_PERIOD}`,
  );
  for (const match of markerSource.matchAll(DIALOGUE_MARKER)) {
    const boundary = String(match[1] || '');
    const classified = classifySpeakerLabel(
      String(match[2] || '').replaceAll(PROTECTED_LABEL_PERIOD, '.'),
    );
    if (!classified.accepted) {
      if (classified.suspicious) issues.push({
        code: 'unresolved_speaker_marker',
        label: classified.label,
      });
      continue;
    }
    markers.push({
      label: classified.label,
      labelStart: Number(match.index) + boundary.length,
      speechStart: Number(match.index) + match[0].length,
    });
  }
  return { markers, issues };
}

function speakerId(index) {
  return `speaker-${String(index + 1).padStart(2, '0')}`;
}

function turnId(index) {
  return `turn-${String(index + 1).padStart(3, '0')}`;
}

/**
 * Convert the authored "Label: speech. Label: speech." scripts into a stable
 * dialogue contract. Labels remain available for the visible transcript but
 * are intentionally excluded from turn text so a speech engine cannot read
 * them aloud.
 */
export function structuredDialogueFromTranscript(transcript, { language = 'en' } = {}) {
  const source = String(transcript || '').trim();
  if (!source) return { mode: 'narration', speakers: [], turns: [] };

  const { markers, issues } = dialogueMarkers(source);

  if (markers.length < 2 || markers[0]?.labelStart !== 0 || issues.length) {
    return {
      mode: 'narration',
      speakers: [{ id: 'narrator', label: language === 'es' ? 'Narración' : 'Narration' }],
      turns: [{ id: turnId(0), speakerId: 'narrator', text: cleanSpeech(source) }],
    };
  }

  const labels = [];
  const ids = new Map();
  const turns = [];
  for (let index = 0; index < markers.length; index += 1) {
    const marker = markers[index];
    const label = marker.label;
    if (!ids.has(label)) {
      ids.set(label, speakerId(labels.length));
      labels.push(label);
    }
    const next = markers[index + 1];
    const contentEnd = next ? next.labelStart : source.length;
    const text = cleanSpeech(source.slice(marker.speechStart, contentEnd));
    if (!text) continue;
    turns.push({
      id: turnId(turns.length),
      speakerId: ids.get(label),
      text,
    });
  }

  if (turns.length < 2 || ids.size < 2) {
    return {
      mode: 'narration',
      speakers: [{ id: 'narrator', label: language === 'es' ? 'Narración' : 'Narration' }],
      turns: [{ id: turnId(0), speakerId: 'narrator', text: cleanSpeech(source) }],
    };
  }

  return {
    mode: 'dialogue',
    speakers: labels.map((label, index) => ({ id: speakerId(index), label })),
    turns,
  };
}

export function courseDialogueTranscriptPreflight(transcript, { language = 'en' } = {}) {
  const source = String(transcript || '').trim();
  const { markers, issues: markerIssues } = dialogueMarkers(source);
  const dialogue = structuredDialogueFromTranscript(source, { language });
  const issues = markerIssues.map((issue) => `${issue.code}:${issue.label}`);
  if (!source) issues.push('transcript_required');
  if (markers.length < 2 || markers[0]?.labelStart !== 0) {
    issues.push('dialogue_markers_unresolved');
  }
  if (dialogue.mode !== 'dialogue' || dialogue.speakers.length < 2 || dialogue.turns.length < 2) {
    issues.push('dialogue_structure_unresolved');
  }
  return {
    schema: 'CourseDialoguePreflightV1',
    ok: issues.length === 0,
    issues: [...new Set(issues)],
    recognizedLabels: markers.map((marker) => marker.label),
    speakerCount: dialogue.speakers.length,
    turnCount: dialogue.turns.length,
    spokenText: spokenTextFromTurns(dialogue.turns),
  };
}

export function spokenTextFromTurns(turns = []) {
  return (Array.isArray(turns) ? turns : [])
    .map((turn) => cleanSpeech(turn?.text))
    .filter(Boolean)
    .join(' ');
}

/**
 * Cryptographically bind generated course audio to the exact provider-neutral
 * source that is spoken. The legacy transcriptHash remains useful for catalog
 * compatibility, but it is intentionally not used as release evidence.
 *
 * Speaker labels from a presentation transcript are not hashed. Ordered turn
 * IDs, speaker IDs, normalized spoken text, and public A/B profile aliases are
 * hashed instead, so a text, order, or voice-assignment change invalidates all
 * existing audio review evidence.
 */
export function courseAudioSourceSha256(listening = {}) {
  const assetId = String(listening?.id || listening?.assetId || '').trim();
  const language = String(listening?.language || '').trim().toLowerCase();
  const contentVersion = String(listening?.contentVersion || '').trim();
  const dialogue = listening?.audioProduction?.dialogue || listening;
  const turns = Array.isArray(dialogue?.turns) ? dialogue.turns : [];
  const speakers = Array.isArray(listening?.speakers)
    ? listening.speakers
    : (Array.isArray(dialogue?.speakers) ? dialogue.speakers : []);
  const speakerProfiles = listening?.audioProduction?.speakerProfiles;
  const voiceProfileKeys = Array.isArray(listening?.voicePolicy?.voiceProfileKeys)
    ? listening.voicePolicy.voiceProfileKeys
    : [];

  if (!assetId || !language || !contentVersion || !turns.length) return '';
  const canonicalTurns = turns.map((turn, index) => {
    const speakerId = String(turn?.speakerId || '').trim();
    const speakerIndex = speakers.findIndex((speaker) => (
      String(speaker?.id || '').trim() === speakerId
    ));
    const profile = String(
      (Array.isArray(speakerProfiles)
        ? speakerProfiles[speakerIndex]
        : speakerProfiles?.[speakerId])
      || voiceProfileKeys[speakerIndex]
      || '',
    ).trim();
    return {
      index,
      speakerIndex,
      turnId: String(turn?.id || '').trim(),
      speakerId,
      voiceProfile: profile,
      text: cleanSpeech(turn?.text),
    };
  });
  if (canonicalTurns.some((turn) => (
    turn.speakerIndex < 0
    || !turn.turnId
    || !turn.speakerId
    || !turn.text
    || !new Set([`course_${language}_a`, `course_${language}_b`]).has(turn.voiceProfile)
  ))) return '';

  const canonical = JSON.stringify({
    schema: 'CourseAudioSourceV1',
    assetId,
    language,
    contentVersion,
    turns: canonicalTurns,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function courseVoiceProfileKeys(language, speakerCount = 2) {
  const code = String(language || '').trim().toLowerCase();
  const count = Math.max(1, Math.min(COURSE_DIALOGUE_MAX_SPEAKERS, Number(speakerCount) || 1));
  const aliases = [`course_${code}_a`, `course_${code}_b`];
  return Array.from({ length: count }, (_, index) => aliases[index % aliases.length]);
}

export function buildCourseAudioPlan({ id, language, dialogue, transcriptHash = '' } = {}) {
  const speakers = Array.isArray(dialogue?.speakers) ? dialogue.speakers : [];
  const profileKeys = courseVoiceProfileKeys(language, Math.max(1, speakers.length));
  return {
    schema: COURSE_AUDIO_SCHEMA,
    assetId: String(id || ''),
    status: 'pending_generation',
    mode: dialogue?.mode === 'dialogue' ? 'dialogue' : 'narration',
    transcriptHash: String(transcriptHash || ''),
    maxChunkChars: COURSE_AUDIO_PROVIDER_MAX_CHARS,
    speakerProfiles: Object.fromEntries(speakers.map((speaker, index) => [
      speaker.id,
      profileKeys[index] || profileKeys[index % profileKeys.length],
    ])),
    audioReview: {
      status: 'pending',
      scriptReviewed: false,
      alignmentVerified: false,
      audioQaPassed: false,
      reviewedBy: null,
      reviewedAt: null,
    },
  };
}

export function courseAudioAssetPreflight(asset = {}) {
  const assetId = String(asset?.id || 'unknown-audio-asset');
  const language = String(asset?.language || '').trim().toLowerCase();
  const issues = [];
  const transcriptPreflight = courseDialogueTranscriptPreflight(asset?.transcript, { language });
  issues.push(...transcriptPreflight.issues.map((issue) => `transcript:${issue}`));

  const speakers = Array.isArray(asset?.speakers) ? asset.speakers : [];
  const turns = Array.isArray(asset?.turns) ? asset.turns : [];
  const speakerIds = new Set(speakers.map((speaker) => String(speaker?.id || '')).filter(Boolean));
  if (asset?.mode !== 'dialogue' || speakers.length < 2 || turns.length < 2) {
    issues.push('dialogue_structure_invalid');
  }
  if (speakerIds.size !== speakers.length) issues.push('speaker_ids_invalid');
  if (turns.some((turn) => (
    !speakerIds.has(String(turn?.speakerId || '')) || !cleanSpeech(turn?.text)
  ))) {
    issues.push('dialogue_turn_invalid');
  }

  const spokenText = spokenTextFromTurns(turns);
  if (!spokenText || spokenText !== transcriptPreflight.spokenText) {
    issues.push('spoken_text_not_preserved');
  }
  if (String(asset?.spokenText || '').trim() !== spokenText) {
    issues.push('spoken_text_contract_mismatch');
  }
  if (String(asset?.audioText || '').trim() !== spokenText) {
    issues.push('audio_text_contract_mismatch');
  }

  const aliases = courseVoiceProfileKeys(language, 2);
  const allowedAliases = new Set(aliases);
  const speakerProfiles = asset?.audioProduction?.speakerProfiles;
  const profileMap = speakerProfiles && typeof speakerProfiles === 'object'
    && !Array.isArray(speakerProfiles)
    ? speakerProfiles
    : {};
  for (const [index, speaker] of speakers.entries()) {
    const id = String(speaker?.id || '');
    const profile = String(profileMap[id] || '');
    if (!profile) issues.push(`voice_profile_missing:${id || index + 1}`);
    else if (!allowedAliases.has(profile)) issues.push(`voice_profile_unresolved:${id || index + 1}`);
    else if (profile !== aliases[index % aliases.length]) {
      issues.push(`voice_profile_assignment_mismatch:${id || index + 1}`);
    }
  }
  if (Object.keys(profileMap).some((id) => !speakerIds.has(id))) {
    issues.push('unexpected_voice_profile_assignment');
  }
  const usedAliases = [...new Set(Object.values(profileMap).map((value) => String(value || '')))]
    .filter((value) => allowedAliases.has(value))
    .sort();
  if (speakers.length >= 2 && (
    usedAliases.length !== 2 || aliases.some((alias) => !usedAliases.includes(alias))
  )) {
    issues.push('two_voice_profiles_required');
  }

  return {
    schema: 'CourseAudioAssetPreflightV1',
    assetId,
    language,
    ok: issues.length === 0,
    speakerCount: speakers.length,
    turnCount: turns.length,
    spokenChars: spokenText.length,
    voiceProfileAliases: aliases,
    issues: [...new Set(issues)],
  };
}

export function courseAudioCatalogPreflight({ catalog = [] } = {}) {
  const listenings = (Array.isArray(catalog) ? catalog : []).flatMap((pack) => (
    (pack?.chapters || []).flatMap((chapter) => chapter?.listenings || [])
  ));
  const assets = listenings.map((asset) => courseAudioAssetPreflight(asset));
  const issues = assets.flatMap((asset) => asset.issues.map((issue) => `${asset.assetId}:${issue}`));
  return {
    schema: 'CourseAudioCatalogPreflightV1',
    ok: issues.length === 0,
    assetCount: assets.length,
    dialogueTurns: assets.reduce((sum, asset) => sum + asset.turnCount, 0),
    spokenChars: assets.reduce((sum, asset) => sum + asset.spokenChars, 0),
    voiceProfileAliases: [...new Set(assets.flatMap((asset) => asset.voiceProfileAliases))].sort(),
    issues,
    assets,
  };
}

export function planCourseAudioChunks(dialogue, {
  maxChars = COURSE_AUDIO_PROVIDER_MAX_CHARS,
} = {}) {
  const limit = Math.max(1, Number(maxChars) || COURSE_AUDIO_PROVIDER_MAX_CHARS);
  const turns = Array.isArray(dialogue?.turns) ? dialogue.turns : [];
  const chunks = [];
  const issues = [];
  let current = [];
  let currentChars = 0;

  for (const turn of turns) {
    const text = cleanSpeech(turn?.text);
    if (!text) continue;
    if (text.length > limit) {
      issues.push({
        code: 'turn_too_long',
        turnId: String(turn?.id || ''),
        chars: text.length,
        maxChars: limit,
      });
      continue;
    }
    const nextChars = currentChars + (current.length ? 1 : 0) + text.length;
    if (current.length && nextChars > limit) {
      chunks.push({
        id: `chunk-${String(chunks.length + 1).padStart(3, '0')}`,
        chars: currentChars,
        turns: current,
      });
      current = [];
      currentChars = 0;
    }
    current.push({ ...turn, text });
    currentChars += (current.length > 1 ? 1 : 0) + text.length;
  }
  if (current.length) {
    chunks.push({
      id: `chunk-${String(chunks.length + 1).padStart(3, '0')}`,
      chars: currentChars,
      turns: current,
    });
  }
  return { ok: issues.length === 0, maxChars: limit, chunks, issues };
}

function configuredVoice(value) {
  return String(value || '').trim();
}

/**
 * Server-only release readiness check. It returns booleans and issue codes,
 * never the configured provider voice identifiers.
 */
export function courseVoiceReadiness({ env = process.env, languages = ['en', 'es'] } = {}) {
  const normalized = [...new Set((Array.isArray(languages) ? languages : [])
    .map((language) => String(language || '').trim().toLowerCase())
    .filter((language) => COURSE_VOICE_PROFILE_ENV[language]))];
  const issues = [];
  const configuredByLanguage = new Map();
  const summary = {};

  for (const language of normalized) {
    const names = COURSE_VOICE_PROFILE_ENV[language];
    const a = configuredVoice(env?.[names.a]);
    const b = configuredVoice(env?.[names.b]);
    const configured = Boolean(a && b);
    const distinct = Boolean(configured && a !== b);
    if (!a) issues.push(`missing_${language}_voice_a`);
    if (!b) issues.push(`missing_${language}_voice_b`);
    if (configured && !distinct) issues.push(`duplicate_${language}_dialogue_voices`);
    configuredByLanguage.set(language, [a, b].filter(Boolean));
    summary[language] = { configured, distinct };
  }

  for (let left = 0; left < normalized.length; left += 1) {
    for (let right = left + 1; right < normalized.length; right += 1) {
      const leftValues = new Set(configuredByLanguage.get(normalized[left]) || []);
      if ((configuredByLanguage.get(normalized[right]) || []).some((value) => leftValues.has(value))) {
        issues.push(`shared_${normalized[left]}_${normalized[right]}_voice`);
      }
    }
  }

  if (/^(?:1|true|yes|on)$/iu.test(String(env?.ELEVENLABS_ALLOW_PUBLIC_FALLBACK || '').trim())) {
    issues.push('public_voice_fallback_enabled');
  }

  return { ok: issues.length === 0, languages: summary, issues };
}

export function courseAudioReleaseReadiness({
  catalog = [],
  audioManifest = null,
  voiceReadiness = { ok: false },
} = {}) {
  const packs = Array.isArray(catalog) ? catalog : [];
  const preflight = courseAudioCatalogPreflight({ catalog: packs });
  const listenings = packs.flatMap((pack) => (
    (pack?.chapters || []).flatMap((chapter) => chapter?.listenings || [])
  ));
  const expectedIds = new Set(listenings.map((asset) => String(asset?.id || '')).filter(Boolean));
  const manifestAssets = audioManifest?.assets && typeof audioManifest.assets === 'object'
    ? audioManifest.assets
    : {};
  const issues = [];
  let generatedAssets = 0;
  let reviewedAssets = 0;

  for (const issue of preflight.issues) issues.push(`audio_preflight:${issue}`);

  if (audioManifest?.schema !== 'CourseAudioManifestV1') {
    issues.push('invalid_audio_manifest_schema');
  }
  const contentVersions = [...new Set(packs.map((pack) => String(pack?.contentVersion || '')).filter(Boolean))];
  if (contentVersions.length !== 1
    || String(audioManifest?.contentVersion || '') !== contentVersions[0]) {
    issues.push('audio_manifest_content_version_mismatch');
  }

  for (const asset of listenings) {
    const entry = manifestAssets[asset.id];
    if (!entry) {
      issues.push(`missing_audio_asset:${asset.id}`);
      continue;
    }
    if (entry.status === 'generated' || entry.status === 'audio_reviewed') generatedAssets += 1;
    const sourceHash = String(asset?.transcriptAlignment?.transcriptHash || '');
    if (!sourceHash || String(entry.sourceHash || '') !== sourceHash) {
      issues.push(`audio_source_hash_mismatch:${asset.id}`);
    }
    const reviewed = entry.status === 'audio_reviewed'
      && String(entry.reviewedBy || '').trim()
      && String(entry.reviewedAt || '').trim()
      && String(entry.assetVersion || '').trim()
      && String(entry.url || '').trim()
      && String(entry.sha256 || '').trim()
      && Number(entry.durationMs) > 0;
    if (reviewed) reviewedAssets += 1;
    else issues.push(`audio_review_pending:${asset.id}`);
  }

  for (const id of Object.keys(manifestAssets)) {
    if (!expectedIds.has(id)) issues.push(`unexpected_audio_asset:${id}`);
  }
  if (voiceReadiness?.ok !== true) issues.push('course_voice_profiles_not_ready');

  return {
    ok: issues.length === 0,
    schema: 'CourseAudioReadinessV1',
    status: issues.length ? 'not_ready' : 'ready',
    expectedAssets: expectedIds.size,
    generatedAssets,
    reviewedAssets,
    preflightReady: preflight.ok,
    voiceProfilesReady: voiceReadiness?.ok === true,
    issues,
  };
}
