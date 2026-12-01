import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { courseAudioSourceSha256 } from '../lib/course-audio.js';
import { getCourseCatalogV3 } from '../lib/course-v3.js';
import { stageCourseAudioHostingRelease } from '../lib/course-audio-hosting.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const FORBIDDEN_FLAGS = new Set(['--apply', '--deploy', '--execute', '--upload']);

function argument(name) {
  const prefix = `--${name}=`;
  const matches = argv.filter((value) => value.startsWith(prefix));
  if (matches.length > 1) throw new Error(`duplicate_argument_${name}`);
  return matches[0]?.slice(prefix.length) || '';
}

function requiredArgument(name) {
  const value = argument(name).trim();
  if (!value) throw new Error(`missing_argument_${name}`);
  return value;
}

function repositoryPath(value) {
  return resolve(repositoryRoot, value);
}

function catalogReleaseInputs() {
  const listenings = getCourseCatalogV3()
    .filter((pack) => ['en', 'es'].includes(pack.language))
    .flatMap((pack) => pack.chapters.flatMap((chapter) => chapter.listenings));
  const expectedAssets = Object.fromEntries(listenings.map((asset) => [
    asset.id,
    { ...asset, sourceSha256: courseAudioSourceSha256(asset) },
  ]));
  const versions = [...new Set(listenings.map((asset) => asset.contentVersion).filter(Boolean))];
  // Derive the expected size from the catalog itself: the listening catalog has
  // grown before (168 → 240) and a hardcoded total here went stale. The staging
  // invariant is id uniqueness and a non-empty en+es catalog, not a magic count.
  if (!listenings.length || Object.keys(expectedAssets).length !== listenings.length) {
    throw new Error('course_audio_catalog_asset_ids_not_unique');
  }
  if (versions.length !== 1) throw new Error('course_audio_catalog_content_version_invalid');
  if (Object.values(expectedAssets).some((asset) => !asset.sourceSha256)) {
    throw new Error('course_audio_catalog_source_sha256_missing');
  }
  return { expectedAssets, contentVersion: versions[0] };
}

function report(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function main() {
  if (argv.some((value) => FORBIDDEN_FLAGS.has(value.split('=', 1)[0]))) {
    throw new Error('course_audio_hosting_network_execution_disabled');
  }
  const allowed = new Set(['manifest', 'source', 'staging', 'project', 'site']);
  for (const item of argv) {
    const match = item.match(/^--([a-z-]+)=/u);
    if (!match || !allowed.has(match[1])) throw new Error('unsupported_argument');
  }

  const manifestPath = repositoryPath(requiredArgument('manifest'));
  const sourceRoot = repositoryPath(requiredArgument('source'));
  const stagingRoot = repositoryPath(
    argument('staging') || '.course-audio-release/firebase-hosting',
  );
  const projectId = requiredArgument('project');
  const siteId = requiredArgument('site');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    throw new Error('course_audio_release_manifest_unreadable');
  }
  const catalog = catalogReleaseInputs();
  const result = await stageCourseAudioHostingRelease({
    manifest,
    sourceRoot,
    stagingRoot,
    expectedAssets: catalog.expectedAssets,
    contentVersion: catalog.contentVersion,
    projectId,
    siteId,
  });
  process.stdout.write(report({
    ...result,
    manifestPath,
    networkMutationPerformed: false,
    nextStep: 'Inspect deployment-plan.json. Deployment remains intentionally disabled.',
  }));
}

main().catch((error) => {
  const code = typeof error?.code === 'string'
    && /^[a-z0-9_-]{1,120}$/iu.test(error.code)
    ? error.code
    : (/^[a-z0-9_-]{1,120}$/iu.test(String(error?.message || ''))
      ? error.message
      : 'course_audio_hosting_staging_failed');
  process.stderr.write(report({
    schema: 'CourseAudioHostingStagingErrorV1',
    ok: false,
    code,
    networkMutationPerformed: false,
  }));
  process.exitCode = 1;
});
