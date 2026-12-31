import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv, env, execPath, exit } from 'node:process';
import { URL, fileURLToPath } from 'node:url';

// The report job merges the blob reports of the E2E jobs. A merge that silently holds only some of them
// stays green (two groups once wrote the same blob name, #1838), so it must hold exactly the cases of the
// suite: the number of tests of the merged JSON report against the `--list` total of the whole suite in the
// environment of the CI jobs.
const root = fileURLToPath(new URL('..', import.meta.url));

/** Selects the suite's content model, dropping V4 cases only when E2E_CONTENT_V4_RAN=false. */
export function listedContentModel(environment) {
  return environment.E2E_CONTENT_V4_RAN === 'false' ? '' : 'v4';
}

export function suiteTotal() {
  const out = execFileSync(
    execPath,
    [
      join(root, 'node_modules/@playwright/test/cli.js'),
      'test',
      '-c',
      join(root, 'e2e/playwright.config.ts'),
      '--list',
      '--reporter=json',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        E2E_NATIVE_MAIL: '1',
        E2E_VISUAL: '',
        E2E_LAYOUT: '',
        E2E_DEMO_SET: '',
        E2E_CONTENT_MODEL: listedContentModel(env),
        CI: '1',
        E2E_GROUP: '',
      },
    },
  );
  return countTests(JSON.parse(out));
}

/** Every registered test, one per case however often it was retried. */
export function countTests(report) {
  let n = 0;
  const walk = suite => {
    for (const spec of suite.specs ?? []) n += spec.tests.length;
    (suite.suites ?? []).forEach(walk);
  };
  (report.suites ?? []).forEach(walk);
  return n;
}

export function mergeProblems(merged, suite) {
  return merged === suite
    ? []
    : [
        `the merged report holds ${merged} tests, the suite lists ${suite}: a job report is missing or overwritten`,
      ];
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  const merged = countTests(JSON.parse(readFileSync(argv[2], 'utf8')));
  const suite = suiteTotal();
  if (listedContentModel(env) === '') {
    console.log(
      '::notice title=E2E content-v4 not run::content-v4: NOT RUN (job skipped in this repository);',
    );
    console.log('its cases are neither counted nor proven.');
  }
  console.log(`merged report: ${merged} tests; suite --list: ${suite} tests`);
  const problems = mergeProblems(merged, suite);
  if (problems.length > 0) {
    console.error(`RED e2e report: ${problems.join('; ')}`);
    exit(1);
  }
}
