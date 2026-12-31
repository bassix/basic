// Delivery check (issue #185): the accessibility engine axe (MPL-2.0) is a test dependency and must not be delivered;
// neither may a fake admin API (R-32-23, `libs/core/api/fake`), which only specs and the development build use.
// Walks the given directories (the production build output) and fails when a file carries an axe marker, when a
// directory is missing or holds no file (nothing checked is no pass). Never prints file content.
// Run: `yarn delivery:check` (build output) or `node tools/delivery-check.mjs <dir>...`; no dependencies.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARKERS = [
  'axe-core',
  '@axe-core/',
  'Deque Systems',
  'axe.min.js',
  'axe.run(',
  'axe.configure(',
  'axe.runPartial',
];

/** The text every fake API class carries (`FAKE_API_MARKER` in libs/core/api/fake/fake-api.ts). */
export const FAKE_MARKERS = ['bx-fake-api:never-in-production'];

/** All files below `dir` (empty when `dir` does not exist). */
export function filesOf(dir) {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);

    return entry.isDirectory() ? filesOf(path) : [path];
  });
}

/** Checks the directories: `problems` (strings without file content) and the number of `files` read. */
export function check(dirs) {
  const problems = [];
  let files = 0;

  for (const dir of dirs) {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      problems.push(`${dir}: directory does not exist`);
      continue;
    }

    const list = filesOf(dir);

    files += list.length;

    if (list.length === 0) {
      problems.push(`${dir}: no file found, nothing was checked`);
    }

    for (const file of list) {
      // latin1 keeps every byte, so that binary and very long minified files are scanned without decoding errors
      const content = readFileSync(file, 'latin1');

      for (const marker of MARKERS.filter(marker => content.includes(marker))) {
        problems.push(`${file}: axe marker "${marker}"`);
      }

      for (const marker of FAKE_MARKERS.filter(marker => content.includes(marker))) {
        problems.push(`${file}: fake API marker "${marker}"`);
      }
    }
  }

  return { problems, files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dirs = process.argv.slice(2);
  const { problems, files } =
    dirs.length > 0 ? check(dirs) : { problems: ['usage: delivery-check.mjs <dir>...'], files: 0 };

  process.stdout.write(`delivery: ${files} files checked in ${dirs.length} directories\n`);

  for (const problem of problems) {
    process.stderr.write(`${problem}\n`);
  }

  process.exit(problems.length > 0 ? 1 : 0);
}
