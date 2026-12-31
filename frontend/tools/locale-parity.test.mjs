import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';

import { DEFAULT_SCHEMA, Type, load } from 'js-yaml';

import { siteLocales } from './site-locales.mjs';

// Keep YAML merge keys active. PHP-tagged values are opaque to this source-configuration check.
const schema = DEFAULT_SCHEMA.extend(
  ['!php/const', '!php/enum'].map(
    tag => new Type(tag, { kind: 'scalar', construct: value => ({ value }) }),
  ),
);

const backend = name => new URL(`../../backend/config/${name}`, import.meta.url);

function projectConfiguration() {
  try {
    return readFileSync(backend('project/services.yaml'), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }
}

function parameters(file, source) {
  try {
    return load(source, { schema, filename: file })?.parameters ?? {};
  } catch (error) {
    throw new Error(`Cannot read locale configuration in ${file}: ${error.message}`, {
      cause: error,
    });
  }
}

function configuredBackendLocales(starterSource, projectSource) {
  const project = parameters('config/project/services.yaml', projectSource);
  const starter = parameters('config/services.yaml', starterSource);
  const merged = { ...starter, ...project };
  const declared = merged['app.locales'];
  const configured =
    declared === '%env(json:APP_LOCALES)%'
      ? JSON.parse(merged['env(APP_LOCALES)'] ?? 'null')
      : declared;

  assert.ok(
    Array.isArray(configured) &&
      configured.length > 0 &&
      configured.every(locale => typeof locale === 'string' && /^[a-z]{2}$/.test(locale)),
    'Backend app.locales must resolve to a non-empty list of two-letter language codes',
  );
  return configured;
}

function assertSameLocales(frontend, backend) {
  assert.deepEqual(
    new Set(backend),
    new Set(frontend),
    `Backend app.locales [${backend}] must match SITE_LOCALES [${frontend}]`,
  );
}

test('the frontend and backend declare the same languages', () => {
  const frontend = readFileSync(new URL('../libs/project/site.ts', import.meta.url), 'utf8');
  const starter = readFileSync(backend('services.yaml'), 'utf8');
  assertSameLocales(
    siteLocales(frontend).locales,
    configuredBackendLocales(starter, projectConfiguration()),
  );
});

const starter = `
parameters:
  env(APP_LOCALES): '["en","de"]'
  app.locales: '%env(json:APP_LOCALES)%'
  unrelated: !php/const App\\Something::VALUE
`;

test('locale order does not affect parity, and unrelated project overrides preserve the defaults', () => {
  assertSameLocales(
    ['de', 'en'],
    configuredBackendLocales(starter, 'parameters: { app.site_name: Example }'),
  );
});

for (const project of [
  'parameters: { <<: { "app.locales": [de] } }',
  'parameters:\n  defaults: &languages { app.locales: [de] }\n  <<: *languages\n',
  'parameters:\n  "app.locales":\n    - de # Only German\n',
]) {
  test(`one-language override is applied: ${JSON.stringify(project)}`, () => {
    const locales = configuredBackendLocales(starter, project);
    assertSameLocales(['de'], locales);
    assert.throws(
      () => assertSameLocales(['en', 'de'], locales),
      /Backend app\.locales \[de\] must match SITE_LOCALES \[en,de\]/,
    );
  });
}

test('a project-only backend language causes a mismatch', () => {
  const locales = configuredBackendLocales(starter, 'parameters: { app.locales: [de, fr] }');
  assert.throws(
    () => assertSameLocales(['de'], locales),
    /Backend app\.locales \[de,fr\] must match SITE_LOCALES \[de\]/,
  );
});

test('invalid overrides cannot fall back to the starter', () => {
  for (const invalid of ['null', '[]', 'de', '[de, 12]']) {
    assert.throws(
      () => configuredBackendLocales(starter, `parameters: { app.locales: ${invalid} }`),
      /Backend app\.locales must resolve to a non-empty list/,
    );
  }
  assert.throws(
    () => configuredBackendLocales(starter, 'parameters: { app.locales: ['),
    /config\/project\/services\.yaml/,
  );
});
