import { COURSE_V3_CONTENT_VERSION } from './catalog-blueprints.js';

// Source-controlled publication ledger. Generated audio must be immutable and
// content-hash addressed; this file remains intentionally empty until paid
// generation and human listening review have actually happened. expectedAssets
// mirrors the dry-run of scripts/generate-course-audio.mjs: 240 chapter
// dialogue listenings plus 996 single-voice exercise stimulus assets.
export const COURSE_V3_AUDIO_MANIFEST = Object.freeze({
  schema: 'CourseAudioManifestV1',
  version: 1,
  contentVersion: COURSE_V3_CONTENT_VERSION,
  status: 'not_generated',
  expectedAssets: 1236,
  generatedAssets: 0,
  reviewedAssets: 0,
  assets: Object.freeze({}),
});
