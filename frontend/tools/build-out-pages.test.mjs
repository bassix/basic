import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

import { ESLint } from 'eslint';

import eslintConfig from '../eslint.config.mjs';

import { siteLocales } from './site-locales.mjs';

const frontend = join(import.meta.dirname, '..');
const root = join(frontend, '..');

function fixtureDirectory(prefix) {
  const tmp = join(frontend, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const work = mkdtempSync(join(tmp, prefix));
  writeFileSync(
    join(work, 'tsconfig.json'),
    JSON.stringify({
      extends: join(frontend, 'tsconfig.spec.json'),
      include: ['frontend/libs/project/**/*.ts'],
    }),
  );
  return work;
}

function fixtureLinter(work) {
  // Apply every starter rule relative to the fixture frontend, hidden from concurrent Jest discovery.
  return new ESLint({
    cwd: frontend,
    overrideConfigFile: true,
    overrideConfig: eslintConfig.map(config => ({ ...config, basePath: join(work, 'frontend') })),
  });
}

it('reads locale subsets with either quote style and rejects an unavailable default', () => {
  for (const quote of ["'", '"']) {
    const source = `export const SITE_LOCALES = [${quote}de${quote}, ${quote}fr${quote}];
export const SITE_DEFAULT_LOCALE = ${quote}de${quote};`;
    assert.deepEqual(siteLocales(source), { locales: ['de', 'fr'], defaultLocale: 'de' });
    assert.throws(() => siteLocales(source.replace(/de(?=['"];)/, 'en')), /default among them/);
  }
});

const seedUnavailable = existsSync(join(root, '.starter.lock'))
  ? 'A build-out owns its routes; pristine seed routes are checked in the starter and before conformance customisation.'
  : false;

it('seeds project pages that pass the ordinary starter ESLint rules', {
  skip: seedUnavailable,
}, async () => {
  const work = fixtureDirectory('page-seed-');
  try {
    const pages = join(work, 'frontend/libs/project/pages');
    mkdirSync(pages, { recursive: true });
    for (const file of ['routes.ts', 'routes.spec.ts', 'contact.ts', 'page-slugs.ts']) {
      cpSync(join(frontend, 'libs/project/pages', file), join(pages, file));
    }
    // routes.ts reads the starter presentation switch from the site constants
    cpSync(join(frontend, 'libs/project/site.ts'), join(work, 'frontend/libs/project/site.ts'));
    execFileSync(
      'bash',
      ['-eu', '-c', '. "$1/bin/lib/build-out-pages.sh"; seed_build_out_pages "$1"', '_', root],
      {
        cwd: work,
      },
    );
    const eslint = fixtureLinter(work);
    const results = [];
    for (const file of globSync('**/*.{ts,html}', { cwd: pages })) {
      results.push(...(await eslint.lintFiles([join(pages, file)])));
      if (file.endsWith('.ts')) {
        const source = readFileSync(join(pages, file), 'utf8');
        const formatted = execFileSync(
          join(frontend, 'node_modules/.bin/biome'),
          ['format', '--stdin-file-path', join(frontend, 'libs/project/pages', file)],
          { cwd: frontend, input: source, encoding: 'utf8' },
        );
        assert.equal(source, formatted, `${file} must already be formatted when seeded`);
      }
    }
    const errors = results.flatMap(result =>
      result.messages.map(message => ({
        file: result.filePath.replace(work, ''),
        rule: message.ruleId,
        message: message.message,
      })),
    );
    assert.deepEqual(errors, []);
    execFileSync('bash', ['-eu', '-c', '. "$CONF/contact.sh"; customise_contact', '_'], {
      cwd: work,
      env: { ...process.env, CONF: join(root, 'bin/build-out-conformance') },
    });
    const customized = [];
    for (const file of globSync('**/*.{ts,html}', { cwd: pages })) {
      customized.push(...(await eslint.lintFiles([join(pages, file)])));
    }
    assert.deepEqual(
      customized.flatMap(result => result.messages),
      [],
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

it('seeds the release export as the project API contract without requiring installed backend dependencies', () => {
  const tmp = join(frontend, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const work = mkdtempSync(join(tmp, 'openapi-seed-'));
  try {
    execFileSync(
      'bash',
      ['-eu', '-c', '. "$1/bin/lib/build-out-openapi.sh"; seed_build_out_openapi "$1"', '_', root],
      {
        cwd: work,
      },
    );
    const exported = readFileSync(join(root, 'docs/api/openapi.json'), 'utf8');
    assert.equal(readFileSync(join(work, 'docs/project/api/openapi.json'), 'utf8'), exported);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

async function checkProjectSpec(work) {
  const spec = join(work, 'frontend/libs/project/i18n/pages.spec.ts');
  const eslint = fixtureLinter(work);
  const results = await eslint.lintFiles([spec]);
  assert.deepEqual(
    results.flatMap(result => result.messages),
    [],
  );
  execFileSync(
    join(frontend, 'node_modules/.bin/jest'),
    [
      '--runInBand',
      '--runTestsByPath',
      spec,
      '--testMatch=**/*.spec.ts',
      '--testPathIgnorePatterns=/node_modules/',
    ],
    {
      cwd: frontend,
      stdio: 'pipe',
    },
  );
}

async function checkGermanLegalProfile(sourceRoot, secondLocale = '') {
  const locales = secondLocale ? ['de', secondLocale] : ['de'];
  const work = fixtureDirectory('german-profile-');
  try {
    const project = join(work, 'frontend/libs/project');
    mkdirSync(join(project, 'shell/header-claim'), { recursive: true });
    writeFileSync(
      join(project, 'shell/header-claim/header-claim.ts'),
      'export class HeaderClaim {}\n',
    );
    writeFileSync(
      join(project, 'site.ts'),
      `import { HeaderClaim } from './shell/header-claim/header-claim';
export const SITE_HEADER = { claim: HeaderClaim };
export const SITE_LOCALES: readonly string[] = ['en', 'de'];
export const SITE_DEFAULT_LOCALE: string = 'en';
`,
    );
    cpSync(join(sourceRoot, 'frontend/libs/project/i18n'), join(project, 'i18n'), {
      recursive: true,
    });
    // The simulated site offers both languages, whatever the project that runs this test offers.
    for (const locale of ['de', 'en']) {
      mkdirSync(join(project, 'i18n', locale), { recursive: true });
    }
    mkdirSync(join(work, 'backend/config/project'), { recursive: true });
    writeFileSync(
      join(work, 'backend/config/project/services.yaml'),
      "parameters:\n    app.locales: ['de', 'en']\n",
    );
    const set = join(work, 'fixtures/project/acme-shop');
    mkdirSync(join(set, 'content'), { recursive: true });
    writeFileSync(join(set, 'content/page.en.md'), '# English');
    writeFileSync(join(set, 'content/page.de.md'), '# Deutsch');
    writeFileSync(
      join(set, 'set.json'),
      JSON.stringify({ header: [{ labels: { de: 'Start', en: 'Home' } }] }),
    );
    execFileSync(
      'bash',
      [
        '-eu',
        '-c',
        '. "$1/german-legal.sh"; customise_german_legal',
        '_',
        join(root, 'bin/build-out-conformance'),
      ],
      {
        cwd: work,
        env: {
          ...process.env,
          CONF: join(root, 'bin/build-out-conformance'),
          CONFORMANCE_SECOND_LOCALE: secondLocale,
        },
      },
    );
    assert.deepEqual(siteLocales(readFileSync(join(project, 'site.ts'), 'utf8')), {
      locales,
      defaultLocale: 'de',
    });
    assert.match(
      readFileSync(join(work, 'backend/config/project/services.yaml'), 'utf8'),
      new RegExp(`app\\.locales: \\['${locales.join("', '")}'\\]`),
    );
    assert.deepEqual(
      readdirSync(join(project, 'i18n'), { withFileTypes: true })
        .filter(file => file.isDirectory())
        .map(file => file.name),
      locales,
    );
    assert.equal(existsSync(join(set, 'content/page.en.md')), secondLocale === 'en');
    assert.equal(existsSync(join(set, 'content/page.de.md')), true);
    assert.deepEqual(JSON.parse(readFileSync(join(set, 'set.json'), 'utf8')), {
      header: [{ labels: { de: 'Start', ...(secondLocale === 'en' ? { en: 'Home' } : {}) } }],
    });
    assert.equal(existsSync(join(work, 'content/project/legal/de/privacy.md')), true);
    assert.equal(
      existsSync(join(work, 'backend/tests/Project/Conformance/ProjectLegalTest.php')),
      true,
    );
    // Only the starter owns this simulated configuration; build-out specs belong to their real language set.
    if (!existsSync(join(sourceRoot, '.starter.lock'))) {
      await checkProjectSpec(work);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

it('the German legal profile offers one language with a local component import and keeps only that project translation', async () => {
  await checkGermanLegalProfile(root);
});

it('the German legal profile offers English behind German for the admin journeys (#3051)', async () => {
  await checkGermanLegalProfile(root, 'en');
});

it('keeps a build-out language-iteration spec out of the simulated German-only profile', async () => {
  const work = fixtureDirectory('build-out-i18n-');
  try {
    const project = join(work, 'frontend/libs/project');
    for (const locale of ['de', 'en']) {
      mkdirSync(join(project, 'i18n', locale), { recursive: true });
      writeFileSync(join(project, 'i18n', locale, 'pages.json'), JSON.stringify({ title: locale }));
    }
    writeFileSync(join(work, '.starter.lock'), '{}');
    writeFileSync(
      join(project, 'site.ts'),
      `export const SITE_LOCALES = ['de', 'en'] as const;
export const SITE_DEFAULT_LOCALE = 'de';
`,
    );
    cpSync(
      join(frontend, 'tools/fixtures/build-out-i18n/pages.spec.ts'),
      join(project, 'i18n/pages.spec.ts'),
    );
    // The project's spec must pass with its own configured languages before the starter simulates another profile.
    await checkProjectSpec(work);
    await checkGermanLegalProfile(work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
