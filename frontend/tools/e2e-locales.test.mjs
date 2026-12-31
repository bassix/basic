import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, it } from 'node:test';
import { URL, fileURLToPath } from 'node:url';

import { STARTER_LOCALES, enabledLocales } from './e2e-locales.mjs';
import { siteLocales } from './site-locales.mjs';
import { tempBase } from './temp-base.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const directories = [];
after(() => directories.forEach(directory => rmSync(directory, { recursive: true, force: true })));

function installation(site) {
  const directory = mkdtempSync(join(tempBase(), 'e2e-locales-'));
  directories.push(directory);
  if (site !== undefined) {
    mkdirSync(join(directory, 'libs/project'), { recursive: true });
    writeFileSync(join(directory, 'libs/project/site.ts'), site);
  }
  return directory;
}

it("this project's run uses the languages of its own site.ts, in its order, the first of them first (issue 2156)", () => {
  // No literal list here: a build-out narrows site.ts and runs this test too.
  const configured = siteLocales(readFileSync(join(root, 'libs/project/site.ts'), 'utf8'));
  assert.deepEqual(enabledLocales(root), {
    locales: configured.locales,
    first: configured.locales[0],
    defaultLocale: configured.defaultLocale,
  });
});

it('the starter languages are the seven shipped ones, English first', () => {
  assert.deepEqual(STARTER_LOCALES, ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']);
});

it('one enabled language is the only one and the first', () => {
  const site = `export const SITE_LOCALES: readonly Locale[] = ['de'];\nexport const SITE_DEFAULT_LOCALE: Locale = 'de';\n`;
  assert.deepEqual(enabledLocales(installation(site)), {
    locales: ['de'],
    first: 'de',
    defaultLocale: 'de',
  });
});

it('the first enabled language is the first of the list, not English and not the default', () => {
  const site = `export const SITE_LOCALES: readonly Locale[] = ['fr', 'en'];\nexport const SITE_DEFAULT_LOCALE: Locale = 'en';\n`;
  assert.deepEqual(enabledLocales(installation(site)), {
    locales: ['fr', 'en'],
    first: 'fr',
    defaultLocale: 'en',
  });
});

it('a tree without site.ts has the seven languages of the starter', () => {
  assert.deepEqual(enabledLocales(installation()).locales, STARTER_LOCALES);
});

it('an empty list or a default outside the list is a clear error, never a silent default', () => {
  const empty = `export const SITE_LOCALES: readonly Locale[] = [];\nexport const SITE_DEFAULT_LOCALE: Locale = 'de';\n`;
  const outside = `export const SITE_LOCALES: readonly Locale[] = ['de'];\nexport const SITE_DEFAULT_LOCALE: Locale = 'en';\n`;
  for (const site of [empty, outside, 'export const NOTHING = 1;\n'])
    assert.throws(
      () => enabledLocales(installation(site)),
      /site\.ts must offer languages and a default among them/,
    );
});

const workflow = join(root, '../.gitea/workflows/ci.yml');
const text = existsSync(workflow) ? readFileSync(workflow, 'utf8') : '';
const check = text.indexOf('e2e-report-check.mjs');
const tokens = check < 0 ? -1 : text.lastIndexOf('yarn tokens:build', check);

it('the generated project files are built before the report check lists the suite (issue 2156)', {
  skip: check < 0 && 'this project has no workflow that runs e2e-report-check.mjs',
}, () => {
  assert.ok(tokens >= 0, 'a tokens:build run line before the report check');
  assert.doesNotMatch(text.slice(tokens, check), /^ {2}\S+:\s*$/m, 'in the same job');
});

it('a list with a spread or a bracket inside a comment is refused, not read short', () => {
  const tail = "export const SITE_DEFAULT_LOCALE: Locale = 'de';\n";
  const spread = `export const SITE_LOCALES: readonly Locale[] = ['de', ...EXTRA];\n${tail}`;
  const bracket = `export const SITE_LOCALES: readonly Locale[] = ['de' /* [x] */, 'fr'];\n${tail}`;
  assert.throws(() => enabledLocales(installation(spread)), /a spread \(\.\.\.\) cannot be read/);
  assert.throws(() => enabledLocales(installation(bracket)), /a bracket inside a comment/);
  const commented = `export const SITE_LOCALES: readonly Locale[] = [\n  'de', // the first\n  /* then */ 'fr',\n];\n${tail}`;
  assert.deepEqual(enabledLocales(installation(commented)).locales, ['de', 'fr']);
});
