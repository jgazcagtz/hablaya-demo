import {
  courseAudioReleaseReadiness,
  courseVoiceReadiness,
  planCourseAudioChunks,
  spokenTextFromTurns,
} from '../lib/course-audio.js';
import { getCourseCatalogV3 } from '../lib/course-v3.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';

const strictRelease = process.argv.includes('--strict-release');
const catalog = getCourseCatalogV3().filter((pack) => ['en', 'es'].includes(pack.language));
const listenings = catalog.flatMap((pack) => (
  pack.chapters.flatMap((chapter) => chapter.listenings)
));
const structuralIssues = [];
const invalidAssets = new Set();
let dialogueTurns = 0;

function recordStructuralIssue(listening, code) {
  structuralIssues.push(`${listening.id}:${code}`);
  invalidAssets.add(listening.id);
}

for (const listening of listenings) {
  const speakerIds = new Set((listening.speakers || []).map((speaker) => speaker.id));
  const turns = listening.turns || [];
  dialogueTurns += turns.length;
  if (listening.mode !== 'dialogue' || speakerIds.size < 2 || turns.length < 2) {
    recordStructuralIssue(listening, 'invalid_dialogue');
    continue;
  }
  if (turns.some((turn) => !speakerIds.has(turn.speakerId))) {
    recordStructuralIssue(listening, 'unknown_speaker');
  }
  if (listening.spokenText !== spokenTextFromTurns(turns)) {
    recordStructuralIssue(listening, 'spoken_text_mismatch');
  }
  const chunkPlan = planCourseAudioChunks(listening.audioProduction?.dialogue || listening);
  if (!chunkPlan.ok) {
    recordStructuralIssue(listening, 'invalid_chunk_plan');
  }
}

const voiceReadiness = courseVoiceReadiness();
const releaseReadiness = courseAudioReleaseReadiness({
  catalog,
  audioManifest: COURSE_V3_AUDIO_MANIFEST,
  voiceReadiness,
});
const { issues: releaseIssues, ...releaseSummary } = releaseReadiness;
const releaseIssueCategories = [...new Set(releaseIssues.map((issue) => (
  issue.startsWith('missing_audio_asset:') ? 'missing_audio_asset' : issue
)))];
const report = {
  schema: 'CourseAudioAuditV1',
  strictRelease,
  authoredAssets: listenings.length,
  structuredDialogueAssets: listenings.length - invalidAssets.size,
  dialogueTurns,
  structuralIssues,
  voiceReadiness,
  releaseReadiness: {
    ...releaseSummary,
    issueCount: releaseIssues.length,
    issueCategories: releaseIssueCategories,
  },
  pass: structuralIssues.length === 0 && (!strictRelease || releaseReadiness.ok),
};

console.log(JSON.stringify(report, null, 2));
if (!report.pass) process.exitCode = 1;
