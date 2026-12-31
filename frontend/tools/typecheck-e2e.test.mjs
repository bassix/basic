import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { URL, fileURLToPath } from 'node:url';

import { tempBase } from './temp-base.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

it('typecheck:e2e rejects type errors in nested project journeys with the shared strictness', () => {
  const directory = mkdtempSync(join(tempBase(), 'typecheck-e2e-'));
  try {
    mkdirSync(join(directory, 'e2e'));
    const project = join(directory, 'libs/project/e2e/nested');
    mkdirSync(project, { recursive: true });
    for (const file of [
      'package.json',
      '.yarnrc.yml',
      'yarn.lock',
      'tsconfig.json',
      'e2e/tsconfig.json',
    ]) {
      copyFileSync(join(root, file), join(directory, file));
    }
    symlinkSync(join(root, 'node_modules'), join(directory, 'node_modules'));
    writeFileSync(
      join(directory, 'e2e/shared.spec.ts'),
      `
import { test } from '@playwright/test';
test('shared journey', async ({ page }) => { await page.goto('/en'); });
`,
    );
    const journey = join(project, 'home.spec.ts');
    writeFileSync(join(project, 'route.ts'), "export const route = '/de';\n");
    const valid = `
import { test } from '@playwright/test';
import { route } from './route.ts';
test('project journey', async ({ page }) => { await page.goto(route); });
`;
    writeFileSync(journey, valid);
    const check = () =>
      spawnSync('corepack', ['yarn', 'run', 'typecheck:e2e'], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 60_000,
        env: { ...process.env, COREPACK_ENABLE_NETWORK: '0' },
      });
    const passing = check();
    assert.equal(passing.error, undefined);
    assert.equal(passing.status, 0, passing.stdout + passing.stderr);

    writeFileSync(
      journey,
      `${valid}
const wrong: string = 42;
function implicit(value) { return value; }
const unchecked: string = ['home'][1];
`,
    );
    const failing = check();
    assert.equal(failing.error, undefined);
    assert.equal(failing.status, 2, failing.stdout + failing.stderr);
    for (const code of ['TS2322', 'TS7006']) {
      assert.match(failing.stdout, new RegExp(`libs/project/e2e/nested/home.spec.ts.*${code}`));
    }
    assert.match(failing.stdout, /Type 'string \| undefined' is not assignable to type 'string'/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
