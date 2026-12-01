import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = fileURLToPath(new URL('..', import.meta.url));

const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

const EXPECTED = {
  tailwindcss: '4.3.2',
  '@tailwindcss/cli': '4.3.2',
  lightningcss: '1.32.0',
  postcss: '8.5.25',
};

function declared(name) {
  return packageJson.devDependencies?.[name] || packageJson.dependencies?.[name] || null;
}

async function installed(name) {
  const path = new URL(`../node_modules/${name}/package.json`, import.meta.url);
  try {
    return JSON.parse(await readFile(path, 'utf8')).version;
  } catch {
    return null;
  }
}

const rows = [];
for (const [name, expected] of Object.entries(EXPECTED)) {
  const declaredVersion = declared(name);
  const installedVersion = await installed(name);
  rows.push({
    name,
    expected,
    declared: declaredVersion,
    installed: installedVersion,
    pass: declaredVersion === expected && installedVersion === expected,
  });
}

const tailwindOutput = await readFile(new URL('../tailwind.min.css', import.meta.url), 'utf8').catch(() => '');
const outputPass = /tailwindcss v4\.3\.2/i.test(tailwindOutput);
let generatedTailwindFresh = false;
let generatedTailwindError = null;
const tempDirectory = await mkdtemp(join(ROOT, '.tailwind-audit-'));
try {
  const generatedPath = join(tempDirectory, 'tailwind.min.css');
  await execFileAsync(process.execPath, [
    join(ROOT, 'node_modules', '@tailwindcss', 'cli', 'dist', 'index.mjs'),
    '-i', join(ROOT, 'tailwind.css'),
    '-o', generatedPath,
    '--minify',
  ], { cwd: ROOT, windowsHide: true });
  const generated = await readFile(generatedPath);
  const tracked = await readFile(join(ROOT, 'tailwind.min.css'));
  generatedTailwindFresh = generated.equals(tracked);
} catch (error) {
  generatedTailwindError = error instanceof Error ? error.message : String(error);
} finally {
  await rm(tempDirectory, { recursive: true, force: true });
}

const pass = rows.every((row) => row.pass) && outputPass && generatedTailwindFresh;

console.log(JSON.stringify({
  rows,
  generatedTailwindHeader: outputPass,
  generatedTailwindFresh,
  generatedTailwindError,
  pass,
}, null, 2));
if (!pass) process.exitCode = 1;
