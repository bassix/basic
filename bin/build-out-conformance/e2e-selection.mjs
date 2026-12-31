import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { countTests } from '../../frontend/tools/e2e-report-check.mjs';

// The customised tree must select real cases, rather than merely declare a project in its configuration.
// Playwright fails a --list with no cases; count the JSON as well so --pass-with-no-tests cannot mask it.
export function fullE2eSelection(frontend, scope = 'full') {
  if (!['full', 'project'].includes(scope)) throw new Error(`Unknown E2E selection scope: ${scope}`);
  const projectOnly = scope === 'project';
  const output = execFileSync(process.execPath, [
    join(frontend, 'node_modules/@playwright/test/cli.js'),
    'test', '-c', join(frontend, 'e2e/playwright.config.ts'), '--list', '--reporter=json',
    ...(projectOnly ? ['--project=project'] : []),
  ], {
    cwd: frontend,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_NATIVE_MAIL: '1',
      E2E_GROUP: '',
      E2E_SMOKE: projectOnly ? '1' : '',
      E2E_SMOKE_SCOPE: projectOnly ? 'project' : '',
      E2E_VISUAL: '',
      E2E_DEMO_SET: '',
      E2E_CONTENT_MODEL: '',
      E2E_LIST_STARTER_DEMO: '',
    },
  });
  const count = countTests(JSON.parse(output));
  if (count === 0) throw new Error(`Build-out ${scope} E2E selection is empty.`);
  console.log(`Build-out ${scope} E2E selection: ${count} cases (--list).`);
  return count;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fullE2eSelection(process.argv[2], process.argv[3]);
}
