import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { URL, fileURLToPath } from 'node:url';

import { fullE2eSelection } from '../../bin/build-out-conformance/e2e-selection.mjs';

import { tempBase } from './temp-base.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = join(root, 'node_modules/@playwright/test/cli.js');

function fixture() {
  const directory = mkdtempSync(join(tempBase(), 'e2e-build-out-'));
  const frontend = join(directory, 'frontend');
  const e2e = join(frontend, 'e2e');
  const project = join(frontend, 'libs/project/e2e');
  mkdirSync(join(e2e, 'public'), { recursive: true });
  mkdirSync(join(e2e, 'native'), { recursive: true });
  mkdirSync(project, { recursive: true });
  copyFileSync(join(root, 'e2e/playwright.config.ts'), join(e2e, 'playwright.config.ts'));
  symlinkSync(join(root, 'tools'), join(frontend, 'tools'));
  symlinkSync(join(root, 'node_modules'), join(frontend, 'node_modules'));
  symlinkSync(join(root, '../bin'), join(directory, 'bin'));
  symlinkSync(join(root, 'e2e/helpers'), join(e2e, 'helpers'));
  writeFileSync(
    join(e2e, 'public/website.spec.ts'),
    `
import { test } from '@playwright/test';
test('shared website', async () => {});
test.describe('demo pages', { tag: '@starter-demo' }, () => {
  test('seeded home', async () => {});
});
`,
  );
  writeFileSync(
    join(e2e, 'native/admin.spec.ts'),
    `
import { test } from '@playwright/test';
test('shared admin', async () => {});
`,
  );
  writeFileSync(
    join(project, 'home.spec.ts'),
    `
import { test } from '@playwright/test';
test('customer home', async () => {});
`,
  );
  return { directory, frontend, e2e, project };
}

function listing(frontend, args = []) {
  return spawnSync(
    process.execPath,
    [cli, 'test', '-c', join(frontend, 'e2e/playwright.config.ts'), '--list', ...args],
    {
      cwd: frontend,
      encoding: 'utf8',
      env: {
        ...process.env,
        CI: '',
        E2E_NATIVE_MAIL: '1',
        E2E_CONTENT_MODEL: '',
        E2E_VISUAL: '',
        E2E_GROUP: '',
        E2E_SMOKE: '',
        E2E_DEMO_SET: '',
        UX_EVIDENCE_DIR: '',
      },
    },
  );
}

function cases(report) {
  return (report.suites ?? []).flatMap(suite => [
    ...(suite.specs ?? []).flatMap(spec =>
      spec.tests.map(test => `${test.projectName}: ${spec.title}`),
    ),
    ...cases(suite),
  ]);
}

it('site runs layout after a failed contact and still reports the failure with two workers', () => {
  const { directory, frontend, e2e } = fixture();
  try {
    // Use the real project graph with browser-free cases and no stack startup.
    writeFileSync(
      join(e2e, 'probe.config.ts'),
      `import config from './playwright.config';
       export default { ...config, webServer: undefined, use: {}, retries: 0, workers: 2 };`,
    );
    writeFileSync(
      join(e2e, 'native/layout-admin.setup.ts'),
      `import { test } from '@playwright/test';
       test('setup', () => {});`,
    );
    writeFileSync(
      join(e2e, 'public/contact.spec.ts'),
      `import { test } from '@playwright/test';
       import { writeFileSync } from 'node:fs';
       test.afterAll(() => writeFileSync('contact-finished', 'yes'));
       test('red', () => { throw new Error('deliberate contact failure'); });`,
    );
    writeFileSync(
      join(e2e, 'native/layout-admin.spec.ts'),
      `import { test, expect } from '@playwright/test';
       import { existsSync } from 'node:fs';
       test('layout', ({}, info) => {
         expect(info.project.dependencies).toEqual([]);
         expect(info.config.projects.find(p => p.name === 'contact').dependencies).toEqual(['layout-admin-setup']);
         expect(info.config.projects.find(p => p.name === 'layout-admin-setup').teardown).toBe('layout-admin');
         expect(existsSync('contact-finished')).toBe(true);
       });`,
    );
    const run = spawnSync(
      process.execPath,
      [cli, 'test', '-c', 'e2e/probe.config.ts', '--reporter=json'],
      {
        cwd: frontend,
        encoding: 'utf8',
        env: { ...process.env, E2E_NATIVE_MAIL: '1', E2E_GROUP: 'site', E2E_SMOKE: '', CI: '' },
      },
    );
    assert.equal(run.status, 1, run.stderr);
    const report = JSON.parse(run.stdout);
    const results = report.suites.flatMap(suite => suite.specs.flatMap(spec => spec.tests));
    assert.deepEqual(
      results
        .filter(t => ['contact', 'layout-admin'].includes(t.projectName))
        .map(t => [t.projectName, t.results[0]?.status])
        .sort(),
      [
        ['contact', 'failed'],
        ['layout-admin', 'passed'],
      ],
    );
    assert.equal(report.stats.unexpected, 1);
    assert.match(run.stdout, /deliberate contact failure/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('starter lists every case; a build-out lists shared and project cases and names the excluded demo journey', () => {
  const tree = fixture();
  try {
    const starter = listing(tree.frontend, ['--reporter=json']);
    assert.equal(starter.status, 0, starter.stderr);
    const before = cases(JSON.parse(starter.stdout));
    assert.equal(before.length, 4);
    writeFileSync(join(tree.directory, '.starter.lock'), '{}');
    const buildOut = listing(tree.frontend, ['--reporter=json']);
    assert.equal(buildOut.status, 0, buildOut.stderr);
    assert.deepEqual(
      cases(JSON.parse(buildOut.stdout)).sort(),
      before.filter(name => !name.endsWith('seeded home')).sort(),
    );
    assert.ok(buildOut.stdout.includes('customer home'));
    const notice = listing(tree.frontend);
    assert.equal(notice.status, 0, notice.stderr);
    assert.match(notice.stderr, /Build-out: skipped 1 starter-demo journeys/);
    assert.match(notice.stderr, /demo pages › seeded home/);
    assert.equal(fullE2eSelection(tree.frontend), 3);
    // Project-only smoke remains narrower than full discovery.
    assert.equal(fullE2eSelection(tree.frontend, 'project'), 1);
  } finally {
    rmSync(tree.directory, { recursive: true, force: true });
  }
});

it('a build-out with only demo-dependent cases is red in Playwright and conformance', () => {
  const tree = fixture();
  try {
    writeFileSync(join(tree.directory, '.starter.lock'), '{}');
    rmSync(tree.project, { recursive: true });
    rmSync(join(tree.e2e, 'native/admin.spec.ts'));
    writeFileSync(
      join(tree.e2e, 'public/website.spec.ts'),
      `
import { test } from '@playwright/test';
test('seeded home', { tag: '@starter-demo' }, async () => {});
`,
    );
    const result = listing(tree.frontend, ['--reporter=json']);
    assert.equal(result.status, 1);
    assert.deepEqual(cases(JSON.parse(result.stdout)), []);
    assert.throws(
      () => fullE2eSelection(tree.frontend),
      error => error.status === 1,
    );
  } finally {
    rmSync(tree.directory, { recursive: true, force: true });
  }
});

it('the customer-account journey is selected only for the starter locale and module setup', () => {
  const tree = fixture();
  try {
    const spec = 'native/customer-account.spec.ts';
    copyFileSync(join(root, 'e2e', spec), join(tree.e2e, spec));
    const journey = 'native/customer-account-area.ts';
    copyFileSync(join(root, 'e2e', journey), join(tree.e2e, journey));
    const adminJourney = 'native/customer-admin-journey.ts';
    copyFileSync(join(root, 'e2e', adminJourney), join(tree.e2e, adminJourney));
    const args = [spec, '--no-deps', '--reporter=json'];
    const starter = listing(tree.frontend, args);
    assert.equal(starter.status, 0, starter.stdout + starter.stderr);
    assert.deepEqual(cases(JSON.parse(starter.stdout)), [
      'admin: Customers can open Addresses and staff can open Customers',
      'admin: C1 customer registration, confirmation, entry, recovery and policy in en/de/pl',
    ]);
    writeFileSync(join(tree.directory, '.starter.lock'), '{}');
    const buildOut = listing(tree.frontend, args);
    assert.equal(buildOut.status, 1, buildOut.stderr);
    assert.deepEqual(cases(JSON.parse(buildOut.stdout)), []);
  } finally {
    rmSync(tree.directory, { recursive: true, force: true });
  }
});

it('admin setup uses the starter website entry and the build-out admin entry without needing a website staff link', () => {
  const tree = fixture();
  try {
    rmSync(tree.project, { recursive: true });
    rmSync(join(tree.e2e, 'native/admin.spec.ts'));
    writeFileSync(
      join(tree.e2e, 'public/website.spec.ts'),
      `
import { expect, test, type Page } from '@playwright/test';
import { REAL_ADMIN, signIn } from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';
test('admin setup entry', async ({}, info) => {
  const destinations: string[] = [];
  const page = {
    route: async () => {},
    goto: async (url: string) => {
      destinations.push(url);
      throw new Error('Entry observed before any credentials are submitted');
    },
  } as unknown as Page;
  await expect(signIn(page, { email: '', password: '' })).rejects.toThrow('Entry observed');
  expect(destinations).toEqual([
    info.config.metadata['buildOut'] ? new URL('login?lang=' + FIRST_LOCALE, REAL_ADMIN).href : '/' + FIRST_LOCALE,
  ]);
});
`,
    );
    for (const buildOut of [false, true]) {
      if (buildOut) writeFileSync(join(tree.directory, '.starter.lock'), '{}');
      const result = listing(tree.frontend, ['--reporter=json']);
      assert.equal(result.status, 0, result.stderr);
      // This contract uses a fake page and no browser fixture; execute it through Playwright's own TS loader.
      const run = spawnSync(
        process.execPath,
        [
          cli,
          'test',
          '-c',
          join(tree.e2e, 'playwright.config.ts'),
          '--project=website',
          '--workers=1',
        ],
        {
          cwd: tree.frontend,
          encoding: 'utf8',
          env: { ...process.env, CI: '', E2E_NATIVE_MAIL: '', E2E_LAYOUT: '', E2E_GROUP: '' },
        },
      );
      assert.equal(run.status, 0, run.stdout + run.stderr);
    }
  } finally {
    rmSync(tree.directory, { recursive: true, force: true });
  }
});

it('the browser of the journeys speaks the first language of the site, also where English is offered later (#3051)', () => {
  const tree = fixture();
  try {
    writeFileSync(
      join(tree.frontend, 'libs/project/site.ts'),
      "export const SITE_LOCALES = ['de', 'pl', 'en'];\nexport const SITE_DEFAULT_LOCALE = 'de';\n",
    );
    writeFileSync(
      join(tree.e2e, 'public/website.spec.ts'),
      `
import { expect, test } from '@playwright/test';
test('site language', ({ locale }) => expect(locale).toBe('de'));
test.describe('own language', () => {
  test.use({ locale: 'pl-PL' });
  test('kept', ({ locale }) => expect(locale).toBe('pl-PL'));
});
`,
    );
    const run = spawnSync(
      process.execPath,
      [cli, 'test', '-c', join(tree.e2e, 'playwright.config.ts'), '--project=website'],
      {
        cwd: tree.frontend,
        encoding: 'utf8',
        env: { ...process.env, CI: '', E2E_NATIVE_MAIL: '', E2E_LAYOUT: '', E2E_GROUP: '' },
      },
    );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /2 passed/);
  } finally {
    rmSync(tree.directory, { recursive: true, force: true });
  }
});

// Issue 2156: the language of an inherited journey is an enabled language of the installation. The tree
// below holds the real inherited website specs and the helper of the enabled languages; only
// libs/project/site.ts differs between the runs.
function languageTree(locales) {
  const tree = fixture();
  rmSync(tree.project, { recursive: true });
  rmSync(join(tree.e2e, 'native/admin.spec.ts'));
  rmSync(join(tree.e2e, 'helpers'));
  cpSync(join(root, 'e2e/helpers'), join(tree.e2e, 'helpers'), { recursive: true });
  // Copy the locale tools and the report checker so relative paths resolve inside the fixture.
  rmSync(join(tree.frontend, 'tools'));
  mkdirSync(join(tree.frontend, 'tools'));
  for (const entry of readdirSync(join(root, 'tools'))) {
    const real = ['e2e-locales.mjs', 'site-locales.mjs', 'e2e-report-check.mjs'].includes(entry);
    (real ? copyFileSync : symlinkSync)(
      join(root, 'tools', entry),
      join(tree.frontend, 'tools', entry),
    );
  }
  mkdirSync(join(tree.frontend, 'libs/project'), { recursive: true });
  symlinkSync(join(root, 'libs/core'), join(tree.frontend, 'libs/core'), 'dir');
  const list = locales.map(locale => `'${locale}'`).join(', ');
  writeFileSync(
    join(tree.frontend, 'libs/project/site.ts'),
    `export const SITE_NAME = 'Example';\nexport const SITE_LOCALES = [${list}];\nexport const SITE_DEFAULT_LOCALE = '${locales[0]}';\n`,
  );
  for (const spec of [
    'website',
    'styleguide-access',
    'styleguide-interaction',
    'styleguide-toc',
    'styleguide',
    'contact-layout',
    'contact',
    'locale-controls',
    'deferred-click',
  ]) {
    copyFileSync(
      join(root, `e2e/public/${spec}.spec.ts`),
      join(tree.e2e, `public/${spec}.spec.ts`),
    );
  }
  return tree;
}

function journeys(tree) {
  const result = listing(tree.frontend, ['--reporter=json']);
  assert.equal(result.status, 0, result.stderr || JSON.stringify(JSON.parse(result.stdout).errors));
  return cases(JSON.parse(result.stdout)).map(name => name.replace(/^website: /, ''));
}

it('a build-out with one language keeps the security journeys in that language and lists no English address', () => {
  const tree = languageTree(['de']);
  try {
    writeFileSync(join(tree.directory, '.starter.lock'), '{}');
    symlinkSync(join(root, 'apps'), join(tree.frontend, 'apps'), 'dir');
    symlinkSync(join(root, '../design'), join(tree.directory, 'design'), 'dir');
    symlinkSync(join(root, 'e2e/fixtures'), join(tree.e2e, 'fixtures'), 'dir');
    cpSync(join(root, 'e2e/native'), join(tree.e2e, 'native'), { recursive: true });
    // Exercise the same catalogue as the serial invitation journey, without a browser.
    writeFileSync(
      join(tree.e2e, 'public/header-menu.spec.ts'),
      `import assert from 'node:assert/strict';
import { adminText, messagePattern } from '../helpers/admin-text';
assert.equal(adminText('admin.users.invite.action'), 'Mitarbeiter einladen');
assert.throws(() => adminText('admin.users.missing'), /Missing admin translation/);
assert.throws(() => adminText('admin.devices.endAllFor'), /Missing name/);
const pattern = messagePattern('admin.devices.endAllFor', 'name', true);
assert.match(adminText('admin.devices.endAllFor', { name: 'Test' }), pattern);
assert.doesNotMatch('End all sessions of Test', pattern);
`,
    );
    const listed = journeys(tree);
    assert.deepEqual(
      listed.filter(name => /(^|[ :])\/en\b|reflow: (?!de )/.test(name)),
      [],
    );
    assert.ok(listed.some(name => name.startsWith('admin: A3 invitation')));
    assert.ok(listed.some(name => name.startsWith('admin: A10 security')));
    assert.ok(listed.some(name => name.startsWith('admin: A10 logs')));
    const geometry = listed.filter(name => name.includes('newsletter paging date geometry'));
    assert.equal(geometry.length, 4);
    assert.ok(geometry.every(name => name.includes('geometry de ')));
    // The security journeys stay: the content security policy, the skip link and the access rule of the style guide.
    for (const id of ['W5', 'W6', 'W7']) {
      assert.ok(
        listed.some(name => name.startsWith(`contact: ${id} `)),
        id,
      );
    }
    assert.ok(listed.some(name => name.startsWith('W12 content security policy')));
    assert.ok(listed.some(name => name.startsWith('the skip link is the first Tab stop')));
    assert.deepEqual(listed.filter(name => name.startsWith('anonymous ')).sort(), [
      'anonymous /de/styleguide returns 404 without style guide HTML',
      'anonymous /de/styleguide/build-outs returns 404 without style guide HTML',
      'anonymous /de/styleguide/components/actions returns 404 without style guide HTML',
      'anonymous /de/styleguide/forms returns 404 without style guide HTML',
      'anonymous /styleguide returns 404 without style guide HTML',
    ]);
    // The platform journeys of the style guide (dialog matrix, focus, deferred click, contents) run in the
    // one language; only the journeys bound to the demo's content are left out by the tag.
    const matrix = listed.filter(name => name.startsWith('dialog reflow: '));
    assert.equal(matrix.length, 4);
    assert.ok(matrix.every(name => name.startsWith('dialog reflow: de ')));
    assert.ok(listed.some(name => /early .* click/.test(name)));
    assert.ok(listed.some(name => name.startsWith('contents stays below')));
    assert.ok(listed.some(name => name.startsWith('pagination: ')));
    assert.ok(listed.some(name => name.startsWith('alerts and live regions: ')));
    assert.deepEqual(
      listed.filter(name => /media picker|pill tabs/.test(name)),
      [],
    );
  } finally {
    rmSync(tree.directory, { recursive: true, force: true });
  }
});

it('the report checker counts a German build-out including its project spec importing generated branding', () => {
  const tree = languageTree(['de']);
  try {
    writeFileSync(join(tree.directory, '.starter.lock'), '{}');
    mkdirSync(tree.project);
    const generated = join(tree.frontend, 'libs/project/basics-generated');
    mkdirSync(generated);
    writeFileSync(join(generated, 'brand.json'), '{"name":"Example"}');
    writeFileSync(
      join(tree.project, 'brand.spec.ts'),
      `import { test } from '@playwright/test';
import brand from '../basics-generated/brand.json';
test(brand.name, async () => {});
`,
    );
    const listed = listing(tree.frontend, ['--reporter=json']);
    assert.equal(listed.status, 0, listed.stderr);
    const selection = cases(JSON.parse(listed.stdout));
    assert.ok(selection.includes('project: Example'));
    writeFileSync(join(tree.frontend, 'merged.json'), listed.stdout);
    const check = spawnSync(process.execPath, ['tools/e2e-report-check.mjs', 'merged.json'], {
      cwd: tree.frontend,
      encoding: 'utf8',
      env: { ...process.env, E2E_CONTENT_V4_RAN: 'false' },
    });
    assert.equal(check.status, 0, check.stderr);
    assert.ok(check.stdout.includes(`suite --list: ${selection.length} tests`));
  } finally {
    rmSync(tree.directory, { recursive: true, force: true });
  }
});

it('with the starter languages the matrix and the access journeys keep their seven languages and English addresses', () => {
  const tree = languageTree(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']);
  try {
    const listed = journeys(tree);
    assert.equal(listed.filter(name => name.startsWith('dialog reflow: ')).length, 16);
    assert.ok(listed.includes('anonymous /en/styleguide returns 404 without style guide HTML'));
    assert.ok(
      listed.includes('anonymous /de/styleguide/forms returns 404 without style guide HTML'),
    );
  } finally {
    rmSync(tree.directory, { recursive: true, force: true });
  }
});
