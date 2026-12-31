import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ESLint, Linter } from 'eslint';
import prettier from 'prettier';
import tseslint from 'typescript-eslint';

import { componentLayoutRule } from './eslint/component-layout.mjs';
import { legacyEntryApplies } from './eslint/legacy-entries.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const angular = "import { Component } from '@angular/core';\n";
const component = name => `@Component({ template: '' }) export class ${name} {}`;

it('enforces context indexes and keeps context imports out of the shell', async () => {
  const eslint = new ESLint({ cwd: root, overrideConfig: [tseslint.configs.disableTypeChecked] });
  async function errors(file, source) {
    const [result] = await eslint.lintText(source, { filePath: join(root, file) });
    return result.messages
      .filter(message => message.ruleId === 'basic/context-zone')
      .map(message => message.messageId);
  }
  const consumer = 'libs/core/features/admin-dashboard/admin-kpis.ts';
  const shell = 'libs/core/templates/public-shell/header.ts';
  for (const id of ['newsletter', 'comments', 'customers', 'statistics', 'email']) {
    assert.deepEqual(await errors(consumer, "void import('@basic/contexts/" + id + "/admin');"), [
      'entry',
    ]);
    assert.deepEqual(await errors(consumer, "void import('@basic/contexts/" + id + "');"), []);
  }
  assert.deepEqual(
    await errors(shell, "import { ProfileEditing } from '@basic/contexts/accounts/session';"),
    [],
  );
  assert.deepEqual(await errors(shell, "void import('@basic/contexts/accounts/admin/users');"), [
    'shell',
  ]);
  assert.deepEqual(
    await errors(consumer, "void import('@basic/contexts/media/admin/media/media-detail');"),
    ['entry'],
  );
  const entry = "import { ContactApi } from '@basic/contexts/contact';";
  assert.deepEqual(await errors(consumer, entry), []);
  assert.deepEqual(await errors(shell, entry), ['shell']);
  // kpi-data imports the Email status helper. The shell must not reach it via an intermediary.
  assert.deepEqual(
    await errors(shell, "export * from '../../features/admin-dashboard/kpi-data';"),
    ['shell'],
  );
  assert.deepEqual(await errors(shell, "void import('../../contexts/other');"), ['shell']);
  assert.deepEqual(await errors(consumer, "export * from '../../contexts/contact/api';"), [
    'entry',
  ]);
  assert.deepEqual(await errors(consumer, "void import('@basic/contexts/contact/admin');"), [
    'entry',
  ]);
  assert.deepEqual(
    await errors('libs/core/contexts/contact/module.ts', "void import('./admin');"),
    [],
  );
});

it('rejects imports outside the shipped frontend and design trees in the ordinary ESLint config', async () => {
  const eslint = new ESLint({
    cwd: root,
    overrideConfig: [tseslint.configs.disableTypeChecked],
  });
  const filePath = join(root, 'libs/core/api/fake/fake-settings.ts');
  const boundaryErrors = async source => {
    const results = await eslint.lintText(source, { filePath });
    return results
      .flatMap(result => result.messages)
      .filter(message => message.ruleId === 'import/no-restricted-paths');
  };

  for (const source of [
    "import privacy from '../../../../../content/insights-privacy.json';",
    "export { default } from '../../../../../content/insights-privacy.json';",
    "void import('../../../../../content/insights-privacy.json');",
    "import type { ContactReveal } from '../../../../../bin/build-out-conformance/contact-reveal';",
  ]) {
    assert.equal((await boundaryErrors(source)).length, 1, source);
  }
  for (const source of [
    "import tokens from '../../../../../design/tokens.json';",
    "import samples from '../../i18n/en/core.json';",
    "import { of } from 'rxjs';",
  ]) {
    assert.deepEqual(await boundaryErrors(source), [], source);
  }
});

function lint(source, filename = 'card/card.ts', legacy = {}) {
  return new Linter().verify(
    source,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser },
        plugins: { basic: { rules: { 'component-layout': componentLayoutRule(root, legacy) } } },
        rules: { 'basic/component-layout': 'error' },
      },
    ],
    { filename: join(root, filename) },
  );
}

describe('component ownership in the existing ESLint path', () => {
  it('accepts co-located resources and auxiliary owned styles', () => {
    const code = `${angular}@Component({ templateUrl: './card.html', styleUrls: ['./card.scss', './card-layout.scss'] }) export class Card {}`;
    assert.deepEqual(lint(code), []);
  });
  it('rejects the wrong directory, escaped resources and several components', () => {
    assert.deepEqual(
      lint(angular + component('Card'), 'feature/card.ts').map(m => m.messageId),
      ['directory'],
    );
    assert.deepEqual(
      lint(
        `${angular}@Component({ templateUrl: '../card.html', styleUrl: './other.scss' }) export class Card {}`,
      ).map(m => m.messageId),
      ['resource', 'resource'],
    );
    assert.deepEqual(
      lint(angular + component('Card') + component('Other')).map(m => m.messageId),
      ['multiple', 'multiple'],
    );
  });
  it('recognizes Angular aliases and namespace imports without confusing local decorators', () => {
    assert.equal(
      lint(
        "import { Component as View } from '@angular/core'; @View({}) class Card {}",
        'feature/card.ts',
      )[0]?.messageId,
      'directory',
    );
    assert.equal(
      lint(
        "import * as ng from '@angular/core'; @ng.Component({}) class Card {}",
        'feature/card.ts',
      )[0]?.messageId,
      'directory',
    );
    assert.equal(
      lint(
        "import * as ng from '@angular/core'; @(ng['Component'])({}) class Card {}",
        'feature/card.ts',
      )[0]?.messageId,
      'directory',
    );
    assert.deepEqual(
      lint("import { Component } from './local'; @Component({}) class Card {}", 'feature/card.ts'),
      [],
    );
  });
  it('exempts test fixtures and only the explicitly recorded existing component names', () => {
    assert.deepEqual(
      lint(angular + component('Host') + component('Other'), 'feature/card.spec.ts'),
      [],
    );
    const legacy = { 'feature/card.ts': ['Existing'] };
    assert.deepEqual(lint(angular + component('Existing'), 'feature/card.ts', legacy), []);
    assert.deepEqual(
      lint(angular + component('Existing') + component('New'), 'feature/card.ts', legacy).map(
        m => m.messageId,
      ),
      ['directory', 'multiple'],
    );
  });
  it('keeps legacy ownership exceptions explicit and removes them when their files move', () => {
    const legacy = JSON.parse(
      readFileSync(join(root, 'tools/eslint/component-layout-legacy.json'), 'utf8'),
    );
    const repository = join(root, '..');
    const { buildOutPaths } = JSON.parse(readFileSync(join(repository, '.starter.json'), 'utf8'));
    for (const [file, names] of Object.entries(legacy)) {
      assert.ok(!file.includes('*') && !file.includes('..'), file);
      if (!legacyEntryApplies(repository, `frontend/${file}`, buildOutPaths)) continue;
      assert.ok(
        existsSync(join(root, file)),
        `Remove the stale component-layout exception: ${file}`,
      );
      const source = readFileSync(join(root, file), 'utf8');
      for (const name of names)
        assert.match(source, new RegExp(`class\\s+${name}\\b`), `${file}: ${name}`);
    }
  });
});

it('skips missing project exceptions only in an identified build-out', () => {
  const { buildOutPaths } = JSON.parse(readFileSync(join(root, '..', '.starter.json'), 'utf8'));
  const repository = mkdtempSync(join(tmpdir(), 'legacy-entries-'));
  const missingProject = 'frontend/libs/project/blocks/removed.ts';
  const existingProject = 'frontend/libs/project/blocks/index.ts';
  try {
    mkdirSync(join(repository, 'frontend/libs/project/blocks'), { recursive: true });
    writeFileSync(join(repository, existingProject), 'export {};');
    for (const buildOut of [false, true]) {
      if (buildOut) writeFileSync(join(repository, '.starter.lock'), '{}');
      assert.equal(legacyEntryApplies(repository, missingProject, buildOutPaths), !buildOut);
      assert.equal(
        legacyEntryApplies(repository, 'frontend/libs/core/removed.ts', buildOutPaths),
        true,
      );
      assert.equal(legacyEntryApplies(repository, existingProject, buildOutPaths), true);
    }
  } finally {
    rmSync(repository, { recursive: true, force: true });
  }
});

it('checks Angular control-flow formatting while leaving entry HTML on its own parser', async () => {
  const filepath = join(root, 'libs/core/templates/public-shell/public-footer/public-footer.html');
  const config = await prettier.resolveConfig(filepath);
  const source = '<div>\n@if (ready) {\n<span>{{ name }}</span>\n}\n</div>\n';
  assert.equal(await prettier.check(source, { ...config, filepath }), false);
  const formatted = await prettier.format(source, { ...config, filepath });
  assert.match(formatted, /@if \(ready\) \{\n {4}<span>/);
  assert.equal(await prettier.check(formatted, { ...config, filepath }), true);
  const entry = await prettier.resolveConfig(join(root, 'apps/public/src/index.html'));
  assert.notEqual(entry.parser, 'angular');
});

it('formats valid Twig macro defaults and conditional HTML attributes without changing the syntax', async () => {
  const filepath = join(root, 'example.html.twig');
  const config = await prettier.resolveConfig(filepath);
  const source =
    '{% macro label(name, args = {}) %}<label><input type="text"{% if args.required %} required{% endif %}>{{ name }}</label>{% endmacro %}';
  const formatted = await prettier.format(source, { ...config, filepath });
  assert.match(formatted, /args\s*=\s*\{\s*\}/);
  assert.match(formatted, /if args.required/);
  assert.equal(await prettier.check(formatted, { ...config, filepath }), true);
  const signature =
    '<p style="white-space:pre-line;margin:24px 0 0;overflow-wrap:anywhere;color:{{ mail.colors.on_surface }}">{{ signature }}</p>';
  const signatureFormatted = await prettier.format(signature, { ...config, filepath });
  assert.match(signatureFormatted, /\{\{-\s*signature\s*-\}\}/);
  assert.match(signatureFormatted, /<p style="/);
});

it('preserves plain-text mail and the single runtime-balanced HTML exception, not ordinary Twig files', async () => {
  const ignorePath = join(root, '..', '.prettierignore');
  const info = file =>
    prettier.getFileInfo(join(root, '..', 'backend/templates', file), { ignorePath });
  assert.equal((await info('core/mail/_partials/contact-reply.html.twig')).ignored, true);
  assert.equal((await info('core/mail/base.txt.twig')).ignored, true);
  assert.equal((await info('core/mail/base.html.twig')).ignored, false);
});
