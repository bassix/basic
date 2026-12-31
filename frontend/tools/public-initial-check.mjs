// Page rendering, project blocks and syntax highlighting belong in lazy chunks. Follow static browser imports only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { MOTION_LIMITS } from '../libs/core/components/motion/motion-score.ts';

export function checkInitial(stats) {
  const outputs = stats.outputs ?? {};
  const entries = Object.keys(outputs).filter(
    file => /(?:^|\/)main-[^/]+\.js$/.test(file) && outputs[file].entryPoint,
  );

  if (entries.length !== 1) return ['expected one public main entry in browser stats'];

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
      if (
        /(?:^|\/)libs\/core\/contexts\/[^/]+\/admin\//.test(source) &&
        contribution.bytesInOutput > 0
      ) {
        problems.add(`context admin code in public initial chunk: ${source}`);
      }
      if (
        /(?:^|\/)libs\/core\/components\/motion\//.test(source) &&
        contribution.bytesInOutput > 0
      ) {
        problems.add(
          `motion in public initial chunk: ${source}; import the scene only in a lazy block or page`,
        );
      }
      if (
        /(?:^|\/)libs\/core\/contexts\/blog\/public\/managed-page\.ts$/.test(source) &&
        contribution.bytesInOutput > 0
      ) {
        problems.add(
          `managed page renderer in public initial chunk: ${source}; import loadManagedPage from @basic/contexts/blog for the home route`,
        );
      }
      if (/(?:^|\/)node_modules\/highlight\.js\//.test(source) && contribution.bytesInOutput > 0) {
        problems.add(
          `highlight.js in public initial chunk: ${source}; load rich-text highlighting with import()`,
        );
      }
      if (
        /(?:^|\/)libs\/project\/blocks\//.test(source) &&
        !/(?:^|\/)index\.ts$|\.spec\.[^/]+$/.test(source) &&
        contribution.bytesInOutput > 0
      ) {
        problems.add(
          `project block in public initial chunk: ${source}; register the block lazily: provideBlockComponents({ 'x-name': { loadComponent: () => import(...) } }), see docs/extension-points.md`,
        );
      }
    }
    for (const imported of output.imports ?? []) {
      if (imported.kind === 'import-statement' && !imported.external) pending.push(imported.path);
    }
  }

  for (const [file, output] of Object.entries(outputs)) {
    const runtime = Object.entries(output.inputs ?? {}).some(
      ([source, contribution]) =>
        contribution.bytesInOutput > 0 && /(?:^|\/)motion\/motion-runtime\.ts$/.test(source),
    );
    if (runtime && !Number.isFinite(output.bytes))
      problems.add(`missing motion runtime byte size: ${file}`);
    if (runtime && output.bytes > MOTION_LIMITS.runtimeBytes) {
      problems.add(
        `motion runtime exceeds ${MOTION_LIMITS.runtimeBytes} bytes: ${file} (${output.bytes})`,
      );
    }
  }
  return [...problems];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const problems = file
    ? checkInitial(JSON.parse(readFileSync(file, 'utf8')))
    : ['usage: public-initial-check.mjs <browser-stats.json>'];

  for (const problem of problems) process.stderr.write(`${problem}\n`);
  process.stdout.write(`public initial: ${problems.length === 0 ? 'ok' : 'failed'}\n`);
  process.exitCode = problems.length > 0 ? 1 : 0;
}
