import { readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  atomicWritePrivateJson,
  rebaseCourseReviewWorkbenchState,
} from '../lib/course-review-workbench.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argumentsList = process.argv.slice(2);
const CURRICULUM_PACKET_FILE = /^review-(a0-a2|b1-b2|c1-c2|final)\.private\.json$/u;

function option(name, fallback) {
  const prefix = '--' + name + '=';
  const value = argumentsList.find((argument) => argument.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

function repositoryPath(value, code) {
  const target = resolve(repositoryRoot, String(value || ''));
  const relation = relative(repositoryRoot, target);
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new TypeError(code);
  }
  return target;
}

async function readJson(path, code) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new TypeError(code);
  }
}

async function curriculumPackets(directory, code) {
  let names;
  try {
    names = (await readdir(directory))
      .filter((name) => CURRICULUM_PACKET_FILE.test(name))
      .sort();
  } catch {
    throw new TypeError(code);
  }
  if (names.length !== 4) throw new TypeError(code);
  return Promise.all(names.map((name) => (
    readJson(resolve(directory, name), code + ':' + name)
  )));
}

async function main() {
  const draftPath = repositoryPath(
    option('draft', '.course-review-workbench/draft.private.json'),
    'course_review_rebase_draft_path_invalid',
  );
  const audioPacketPath = repositoryPath(
    option(
      'audio-packet',
      '.course-audio-work/audio-review/course-audio-review-packet.private.json',
    ),
    'course_review_rebase_audio_packet_path_invalid',
  );
  const previousCurriculumDirectory = repositoryPath(
    option('old-packets', '.course-v3-review-packets'),
    'course_review_rebase_old_packets_path_invalid',
  );
  const nextCurriculumDirectory = repositoryPath(
    option('new-packets', '.course-v3-review-packets.next'),
    'course_review_rebase_new_packets_path_invalid',
  );
  const outputPath = repositoryPath(
    option('output', '.course-review-workbench/draft.rebased.private.json'),
    'course_review_rebase_output_path_invalid',
  );

  const [state, audioPacket, previousCurriculumPackets, nextCurriculumPackets] =
    await Promise.all([
      readJson(draftPath, 'course_review_rebase_draft_unreadable'),
      readJson(audioPacketPath, 'course_review_rebase_audio_packet_unreadable'),
      curriculumPackets(
        previousCurriculumDirectory,
        'course_review_rebase_old_packets_unreadable',
      ),
      curriculumPackets(
        nextCurriculumDirectory,
        'course_review_rebase_new_packets_unreadable',
      ),
    ]);

  const result = rebaseCourseReviewWorkbenchState({
    state,
    audioPacket,
    previousCurriculumPackets,
    nextCurriculumPackets,
  });
  const apply = argumentsList.includes('--apply');
  if (apply && option('acknowledge', '') !== 'RESET_CHANGED_CURRICULUM_SCOPES') {
    throw new TypeError('course_review_rebase_acknowledgement_required');
  }
  if (apply) await atomicWritePrivateJson(outputPath, result.state);
  process.stdout.write(JSON.stringify({
    ...result.report,
    applied: apply,
    output: apply ? outputPath : null,
  }, null, 2) + '\n');
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({
    schema: 'CourseReviewWorkbenchRebaseErrorV1',
    ok: false,
    code: String(error?.message || 'course_review_rebase_failed'),
    issues: Array.isArray(error?.issues) ? error.issues : [],
  }, null, 2) + '\n');
  process.exitCode = 1;
});
