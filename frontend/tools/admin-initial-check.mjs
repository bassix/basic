// Follow emitted static imports: a lazy route must not also reach the frame through a barrel, and the pages of a
// build-out's own modules (R-42-13) stay behind their descriptors.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LAZY_FEATURE =
  /(?:^|\/)libs\/core\/(?:features\/admin-layout\/admin-frame\.ts$|contexts\/media\/admin\/)/;
const LAZY_AUTH_PART =
  /(?:^|\/)libs\/core\/contexts\/accounts\/shared\/(?:email-change-form|signed-in-devices|password-confirmation-dialog)\//;
const PROJECT_ADMIN = /(?:^|\/)libs\/project\/admin\//;
const PROJECT_DESCRIPTORS = /(?:^|\/)libs\/project\/admin\/index\.ts$/;

export function checkInitial(stats) {
  const outputs = stats.outputs ?? {};
  const entries = Object.keys(outputs).filter(
    file => /(?:^|\/)main-[^/]+\.js$/.test(file) && outputs[file].entryPoint,
  );

  if (entries.length !== 1) return ['expected one admin main entry in browser stats'];

  const pending = [...entries];
  const seen = new Set();
  const problems = new Set();

  while (pending.length > 0) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const output = outputs[file];

    if (!output?.inputs) {
      problems.add(`missing chunk or source inputs: ${file}`);
      continue;
    }

    for (const [source, contribution] of Object.entries(output.inputs)) {
      if (!(contribution.bytesInOutput > 0)) continue;

      if (LAZY_FEATURE.test(source)) {
        const remedy =
          'import route guards and metadata directly instead of the admin-layout barrel';

        problems.add(`lazy admin feature in initial chunk: ${source}; ${remedy}`);
      }
      if (LAZY_AUTH_PART.test(source)) {
        problems.add(
          `lazy auth feature in initial chunk: ${source}; import eager auth services and helpers directly instead of the auth barrel`,
        );
      }
      if (PROJECT_ADMIN.test(source) && !PROJECT_DESCRIPTORS.test(source)) {
        const remedy =
          'keep its import inside loadComponent of libs/project/admin/index.ts, see docs/extension-points.md';

        problems.add(`project module page in initial chunk: ${source}; ${remedy}`);
      }
    }
    for (const imported of output.imports ?? []) {
      if (imported.kind === 'import-statement' && !imported.external) pending.push(imported.path);
    }
  }

  return [...problems];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const problems = file
    ? checkInitial(JSON.parse(readFileSync(file, 'utf8')))
    : ['usage: admin-initial-check.mjs <browser-stats.json>'];

  for (const problem of problems) process.stderr.write(`${problem}\n`);
  process.stdout.write(`admin initial: ${problems.length === 0 ? 'ok' : 'failed'}\n`);
  process.exitCode = problems.length > 0 ? 1 : 0;
}
