import {
  mkdir,
  readFile,
  rename,
  writeFile,
} from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getCoursePackV3 } from '../lib/course-v3.js';
import { planJSON } from '../lib/providers.js';
import {
  COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
  createCourseAuthoringState,
  resolveCourseAuthoringOutputPath,
  runCourseAuthoringJob,
  serializeCourseAuthoringState,
} from '../lib/course-v3-authoring.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

function argument(name) {
  const prefix = `--${name}=`;
  return argv.find((item) => item.startsWith(prefix))?.slice(prefix.length);
}

function positiveInteger(value) {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : Number.NaN;
}

const language = String(argument('language') || '').trim().toLowerCase();
const level = String(argument('level') || '').trim().toUpperCase();
const execute = argv.includes('--execute') || argv.includes('--apply');
const acknowledgement =
  argument('ack') || argument('acknowledge-costs');
const maxChapters = positiveInteger(argument('max-chapters'));

const pack = getCoursePackV3(language, level);
if (!pack) {
  throw new Error(
    'Provide a supported --language and --level, for example --language=es --level=A0',
  );
}

const output = resolveCourseAuthoringOutputPath(
  repositoryRoot,
  argument('output'),
  { language, level },
);

let state;
try {
  state = JSON.parse(await readFile(output, 'utf8'));
  if (
    state?.schema !== 'hablaya-course-v3-authoring-state' ||
    state.language !== language ||
    state.level !== level ||
    state.contentVersion !== pack.contentVersion
  ) {
    throw new Error(
      'Existing draft state does not match the requested language, level, or content version',
    );
  }
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
  state = createCourseAuthoringState({
    contentVersion: pack.contentVersion,
    language,
    level,
    chapters: pack.chapters,
  });
}

const blueprints = Object.fromEntries(
  pack.chapters.map((chapter) => [
    chapter.id,
    {
      id: chapter.id,
      topicId: chapter.topicId,
      title: chapter.title,
      canDo: chapter.canDo,
      dialect: pack.defaultDialect,
      scripts: pack.scripts,
      languageFocus: pack.languageFocus,
      grammarFocus: chapter.grammarFocus,
      pronunciationFocus: chapter.pronunciationFocus,
      cultureFocus: chapter.cultureFocus,
      provenance: chapter.provenance,
    },
  ]),
);

const persist = async (nextState) => {
  await mkdir(dirname(output), { recursive: true });
  const temporary = `${output}.${process.pid}.tmp`;
  await writeFile(
    temporary,
    serializeCourseAuthoringState(nextState),
    'utf8',
  );
  await rename(temporary, output);
};

const result = await runCourseAuthoringJob({
  state,
  blueprints,
  dryRun: !execute,
  acknowledgement,
  maxChapters,
  onCheckpoint: persist,
  generate: async ({ schema, messages, stage }) => {
    const response = await planJSON({
      schema,
      messages,
      temperature: 0.2,
      maxTokens:
        stage === 'assessment' || stage === 'listening' ? 12000 : 8000,
      timeoutMs: 90000,
    });
    return response.plan;
  },
});

if (!execute) {
  console.log(
    JSON.stringify(
      {
        mode: 'dry-run',
        language,
        level,
        selectedChapters: result.selectedChapterIds,
        plannedProviderCalls: result.pending.length,
        output,
        executeGuard:
          `--execute --max-chapters=1 --ack=${COURSE_V3_AUTHORING_ACKNOWLEDGEMENT}`,
        note: 'Dry-run performs no provider calls and writes no files.',
      },
      null,
      2,
    ),
  );
} else {
  if (result.generationCalls === 0) await persist(result.state);
  console.log(
    JSON.stringify(
      {
        mode: 'executed',
        providerCalls: result.generationCalls,
        output,
        chapters: Object.fromEntries(
          Object.entries(result.state.chapters).map(([id, chapter]) => [
            id,
            {
              status: chapter.status,
              completedStages: chapter.completedStages.length,
              validationIssues: chapter.validationIssues.length,
            },
          ]),
        ),
        editorialCeiling: 'automated_pass',
        humanGatesRemaining: [
          'native_linguist_review',
          'lead_editor_publish',
        ],
      },
      null,
      2,
    ),
  );
}
