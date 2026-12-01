import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import { serializeCourseAudioSourceManifest } from './course-audio-review.js';

export const COURSE_AUDIO_FAIL_CLOSED_SOURCE_MANIFEST = `import { COURSE_V3_CONTENT_VERSION } from './catalog-blueprints.js';

// Source-controlled publication ledger. Generated audio must be immutable and
// content-hash addressed; this file remains intentionally empty until paid
// generation and human listening review have actually happened.
export const COURSE_V3_AUDIO_MANIFEST = Object.freeze({
  schema: 'CourseAudioManifestV1',
  version: 1,
  contentVersion: COURSE_V3_CONTENT_VERSION,
  status: 'not_generated',
  expectedAssets: 168,
  generatedAssets: 0,
  reviewedAssets: 0,
  assets: Object.freeze({}),
});
`;

async function pathExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function renameWithRetry(source, destination) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      const transient = ['EACCES', 'EBUSY', 'EEXIST', 'EPERM']
        .includes(String(error?.code || ''));
      if (!transient || attempt === 6) throw error;
      await wait(25 * (2 ** (attempt - 1)));
    }
  }
}

async function removeWithRetry(path) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      await rm(path, { force: true });
      return;
    } catch (error) {
      const transient = ['EACCES', 'EBUSY', 'EPERM'].includes(String(error?.code || ''));
      if (!transient || attempt === 6) throw error;
      await wait(25 * (2 ** (attempt - 1)));
    }
  }
}

function normalizedSource(value) {
  return String(value || '').replaceAll('\r\n', '\n');
}

/**
 * Commit the review outputs and, when requested, replace the canonical
 * fail-closed source manifest. Source serialization rebuilds and verifies all
 * 168 signatures inside this operation; callers cannot supply source text or
 * redirect the target outside content/course-v3/audio-manifest.js.
 */
export async function writeCourseAudioImportTransaction({
  outputs = [],
  sourcePromotion = null,
  repositoryRoot = null,
} = {}) {
  const sourceReplacement = sourcePromotion ? {
    path: resolve(String(repositoryRoot || ''), 'content/course-v3/audio-manifest.js'),
    serialized: serializeCourseAudioSourceManifest(sourcePromotion),
  } : null;
  const paths = [
    ...outputs.map((output) => output.path),
    ...(sourceReplacement ? [sourceReplacement.path] : []),
  ];
  if (new Set(paths.map((path) => resolve(path).toLocaleLowerCase())).size !== paths.length) {
    throw new Error('duplicate_course_audio_output_path');
  }
  if ((await Promise.all(outputs.map((output) => pathExists(output.path)))).some(Boolean)) {
    throw new Error('course_audio_output_already_exists');
  }
  if (sourceReplacement) {
    if (!repositoryRoot || !(await pathExists(sourceReplacement.path))) {
      throw new Error('invalid_course_audio_source_manifest_target');
    }
    const currentSource = await readFile(sourceReplacement.path, 'utf8');
    if (normalizedSource(currentSource)
      !== normalizedSource(COURSE_AUDIO_FAIL_CLOSED_SOURCE_MANIFEST)) {
      throw new Error('course_audio_source_manifest_not_fail_closed_placeholder');
    }
  }

  const nonce = `${process.pid}-${Date.now()}`;
  const pending = [];
  const committed = [];
  let sourcePending = null;
  let sourceRollback = null;
  let sourceDisplaced = false;
  let sourceApplied = false;
  try {
    for (const [index, output] of outputs.entries()) {
      await mkdir(dirname(output.path), { recursive: true });
      const temporaryPath = `${output.path}.tmp-${nonce}-${index}`;
      await writeFile(temporaryPath, output.serialized, { flag: 'wx' });
      pending.push({ temporaryPath, path: output.path });
    }
    if (sourceReplacement) {
      sourcePending = `${sourceReplacement.path}.tmp-${nonce}`;
      sourceRollback = `${sourceReplacement.path}.rollback-${nonce}`;
      await writeFile(sourcePending, sourceReplacement.serialized, { flag: 'wx' });
    }
    for (const output of pending) {
      await renameWithRetry(output.temporaryPath, output.path);
      committed.push(output.path);
    }
    if (sourceReplacement) {
      const currentSource = await readFile(sourceReplacement.path, 'utf8');
      if (normalizedSource(currentSource)
        !== normalizedSource(COURSE_AUDIO_FAIL_CLOSED_SOURCE_MANIFEST)) {
        throw new Error('course_audio_source_manifest_changed_during_import');
      }
      // Moving the existing file away first is reliable on Windows, where a
      // rename over an existing target may fail with EPERM or EEXIST.
      await renameWithRetry(sourceReplacement.path, sourceRollback);
      sourceDisplaced = true;
      if (normalizedSource(await readFile(sourceRollback, 'utf8'))
        !== normalizedSource(COURSE_AUDIO_FAIL_CLOSED_SOURCE_MANIFEST)) {
        throw new Error('course_audio_source_manifest_changed_during_import');
      }
      await renameWithRetry(sourcePending, sourceReplacement.path);
      sourceApplied = true;
      if (await readFile(sourceReplacement.path, 'utf8') !== sourceReplacement.serialized) {
        throw new Error('course_audio_source_manifest_write_verification_failed');
      }
      await removeWithRetry(sourceRollback);
      sourceRollback = null;
      sourceDisplaced = false;
    }
  } catch (error) {
    let rollbackFailed = false;
    if (sourceDisplaced && sourceRollback) {
      try {
        if (sourceApplied) await removeWithRetry(sourceReplacement.path);
        await renameWithRetry(sourceRollback, sourceReplacement.path);
        sourceDisplaced = false;
        sourceApplied = false;
      } catch {
        rollbackFailed = true;
      }
    }
    const cleanup = await Promise.allSettled([
      ...pending.map((output) => removeWithRetry(output.temporaryPath)),
      ...committed.map((path) => removeWithRetry(path)),
      ...(sourcePending ? [removeWithRetry(sourcePending)] : []),
      ...(!sourceDisplaced && sourceRollback ? [removeWithRetry(sourceRollback)] : []),
    ]);
    if (rollbackFailed || cleanup.some((result) => result.status === 'rejected')) {
      throw new Error('course_audio_import_transaction_rollback_failed', { cause: error });
    }
    throw error;
  }
}
