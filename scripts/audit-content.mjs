import { buildLocaleOverlaysV3, buildCourseCatalogV3 } from '../lib/course-v3.js';
import { auditCourseCatalogV3 } from '../lib/course-v3-audit.js';
import {
  courseAudioReleaseReadiness,
  courseVoiceReadiness,
} from '../lib/course-audio.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';
import { COURSE_V3_REVIEW_LEDGER } from '../lib/course-v3-review-ledger.js';
import { materializeCourseV3PublishedRelease } from '../lib/course-v3-release-materializer.js';
import { courseV3PublishedMaterialAudit } from '../lib/course-v3-runtime.js';
import {
  parseCourseV3OverlayPairs,
  parseCourseV3ReleaseTier,
  parseCourseV3TargetLanguages,
} from '../lib/course-v3-access.js';

const args = new Set(process.argv.slice(2));
const strictRelease = args.has('--strict')
  || args.has('--strict-release')
  || process.env.HABLAYA_COURSE_RELEASE === '1';
const json = args.has('--json');
const languageArgument = [...args].find((argument) => argument.startsWith('--languages='));
const releaseLanguageValue = languageArgument
  ? languageArgument.slice('--languages='.length)
  : process.env.HABLAYA_COURSE_RELEASE_LANGUAGES;
const releaseLanguageSelection = parseCourseV3TargetLanguages(releaseLanguageValue);
const overlayPairArgument = [...args].find((argument) => argument.startsWith('--overlay-pairs='));
const releaseOverlayPairValue = overlayPairArgument
  ? overlayPairArgument.slice('--overlay-pairs='.length)
  : process.env.HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS;
const releaseOverlayPairSelection = parseCourseV3OverlayPairs(releaseOverlayPairValue);
const releaseTierArgument = [...args].find((argument) => argument.startsWith('--release-tier='));
const releaseTierValue = releaseTierArgument
  ? releaseTierArgument.slice('--release-tier='.length)
  : process.env.HABLAYA_COURSE_RELEASE_TIER;
const releaseTierSelection = parseCourseV3ReleaseTier(releaseTierValue);
const releaseTier = releaseTierSelection.releaseTier || 'published';
const targetLanguages = strictRelease
  ? releaseLanguageSelection.targetLanguages
  : undefined;
const overlayPairs = strictRelease
  ? releaseOverlayPairSelection.overlayPairs
  : undefined;
const allPacks = buildCourseCatalogV3();
const allOverlays = buildLocaleOverlaysV3();
const catalog = targetLanguages
  ? allPacks.filter((pack) => targetLanguages.includes(pack.language))
  : allPacks;
const overlayPairIds = new Set((overlayPairs || []).map(
  ({ targetLanguage, nativeLanguage }) => `${targetLanguage}:${nativeLanguage}`,
));
const overlays = targetLanguages
  ? allOverlays.filter((overlay) => overlayPairIds.has(
    `${overlay.targetLanguage}:${overlay.nativeLanguage}`,
  ))
  : allOverlays;
let result;
if (strictRelease && (
  !releaseLanguageSelection.configured
  || !releaseLanguageSelection.targetLanguages.length
  || releaseLanguageSelection.invalidLanguages.length
  || !releaseOverlayPairSelection.configured
  || !releaseOverlayPairSelection.overlayPairs.length
  || releaseOverlayPairSelection.invalidPairs.length
  || releaseTierSelection.invalidTier
  || releaseOverlayPairSelection.overlayPairs.some(
    (pair) => !releaseLanguageSelection.targetLanguages.includes(pair.targetLanguage),
  )
  || releaseLanguageSelection.targetLanguages.some(
    (language) => !releaseOverlayPairSelection.overlayPairs.some(
      (pair) => pair.targetLanguage === language,
    ),
  )
)) {
  const configurationIssues = [];
  if (!releaseLanguageSelection.configured || !releaseLanguageSelection.targetLanguages.length) {
    configurationIssues.push('release:course_v3_release_languages_required');
  }
  releaseLanguageSelection.invalidLanguages.forEach((language) => {
    configurationIssues.push(`release:invalid_target_language_${language}`);
  });
  if (!releaseOverlayPairSelection.configured || !releaseOverlayPairSelection.overlayPairs.length) {
    configurationIssues.push('release:course_v3_release_overlay_pairs_required');
  }
  releaseOverlayPairSelection.invalidPairs.forEach((pair) => {
    configurationIssues.push(`release:invalid_overlay_pair_${pair}`);
  });
  if (releaseTierSelection.invalidTier) {
    configurationIssues.push(`release:invalid_release_tier_${releaseTierSelection.invalidTier}`);
  }
  releaseOverlayPairSelection.overlayPairs
    .filter((pair) => !releaseLanguageSelection.targetLanguages.includes(pair.targetLanguage))
    .forEach(({ targetLanguage, nativeLanguage }) => {
      configurationIssues.push(`release:unreleased_target_overlay_pair_${targetLanguage}:${nativeLanguage}`);
    });
  releaseLanguageSelection.targetLanguages
    .filter((language) => !releaseOverlayPairSelection.overlayPairs.some(
      (pair) => pair.targetLanguage === language,
    ))
    .forEach((language) => {
      configurationIssues.push(`release:target_without_overlay_pair_${language}`);
    });
  result = {
    ok: false,
    mode: 'strict-release',
    summary: {
      packs: 0,
      chapters: 0,
      lessons: 0,
      readings: 0,
      listenings: 0,
      localeOverlays: 0,
      vocabularyItems: 0,
    },
    expected: {},
    targetLanguages: [],
    releaseTier,
    issueCount: configurationIssues.length,
    issueCounts: Object.fromEntries(configurationIssues.map((issue) => [issue.split(':').at(-1), 1])),
    issues: configurationIssues,
    truncated: false,
  };
} else {
  const voiceReadiness = courseVoiceReadiness({
    languages: targetLanguages || ['en', 'es'],
  });
  if (strictRelease && releaseTier === 'published') {
    const material = materializeCourseV3PublishedRelease({
      catalog,
      overlays,
      audioManifest: COURSE_V3_AUDIO_MANIFEST,
      reviewLedger: COURSE_V3_REVIEW_LEDGER,
      voiceReadiness,
      targetLanguages,
      overlayPairs,
      releaseTier,
    });
    result = courseV3PublishedMaterialAudit(material, {
      catalog,
      overlays,
      access: {
        targetLanguages,
        overlayPairs,
        releaseTier,
      },
      maxIssues: 5000,
    });
  } else {
    const audioReadiness = courseAudioReleaseReadiness({
      catalog,
      audioManifest: COURSE_V3_AUDIO_MANIFEST,
      voiceReadiness,
    });
    result = auditCourseCatalogV3(catalog, {
      overlays,
      strictRelease,
      targetLanguages,
      overlayPairs,
      releaseTier,
      audioReadiness,
    });
  }
}

if (json) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} else {
  const s = result.summary;
  console.log(`Course V3 ${result.mode} audit`);
  if (result.releaseTier) console.log(`releaseTier=${result.releaseTier}`);
  console.log(
    `packs=${s.packs} chapters=${s.chapters} lessons=${s.lessons} `
      + `readings=${s.readings} listenings=${s.listenings} overlays=${s.localeOverlays} `
      + `vocabulary=${s.vocabularyItems}`,
  );
  if (result.ok) {
    console.log('PASS');
  } else {
    console.error(`FAIL (${result.issueCount} issues; showing ${result.issues.length})`);
    const categories = Object.entries(result.issueCounts || {}).slice(0, 12);
    if (categories.length) {
      console.error(`Top categories: ${categories.map(([name, count]) => `${name}=${count}`).join(', ')}`);
    }
    result.issues.slice(0, 50).forEach((issue) => console.error(`- ${issue}`));
  }
}

if (!result.ok) process.exitCode = 1;
