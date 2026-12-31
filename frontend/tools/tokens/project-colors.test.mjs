import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { it } from 'node:test';
import { URL } from 'node:url';

import { resolveTheme, resolveThemes } from '../../libs/core/basics/resolve.ts';
import { schemeRule } from '../../libs/core/basics/theme-css.ts';

import { generate } from './build.mjs';
import { validate } from './check.mjs';
import { compileFixture } from './compile-fixture.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const base = read('../../../design/tokens.default.json');
const pairs = read('../../../design/contrast-pairs.json');
const schema = read('../../../design/tokens.schema.json');
const fixture = read('./fixtures/project-colors.json');
const project = () => ({ ...structuredClone(base), project: structuredClone(fixture) });
const output = (files, name) => Object.entries(files).find(([path]) => basename(path) === name)[1];

it('validates two project roles and refuses unsafe names, missing schemes, typos and invalid colours', () => {
  assert.deepEqual(validate(project(), pairs, schema), []);
  for (const change of [
    tokens => {
      delete tokens.project.colors['soft-tint'].dark;
    },
    tokens => {
      tokens.project.colors['soft-tint'].light = 'red';
    },
    tokens => {
      tokens.project.colors['soft-tint'].on = { light: '#ffffff' };
    },
    tokens => {
      tokens.project.colors['soft-tint'].on = '#fff';
    },
    tokens => {
      tokens.project.colors['soft-tint'].use = 'decoration';
    },
    tokens => {
      tokens.project.colors['soft-tint'].typo = true;
    },
    tokens => {
      tokens.project.colors['Bad Name'] = fixture.colors['soft-tint'];
    },
    tokens => {
      tokens.project.colors['bad--name'] = fixture.colors['soft-tint'];
    },
    tokens => {
      tokens.project.typo = {};
    },
  ]) {
    const tokens = project();
    change(tokens);
    assert.ok(validate(tokens, pairs, schema).length > 0);
  }
});

it('emits fixed roles per scheme, CSS variables, report and style guide rows in every theme', () => {
  const { files, themes } = generate(project(), pairs);
  const data = JSON.parse(output(files, 'styleguide-data.json'));
  const report = output(files, 'tokens.report.md');

  assert.match(report, /## Project colours/);
  assert.match(report, /`project-soft-tint` \| ground/);
  assert.match(report, /`project-diagram-line` \| graphic/);
  assert.match(report, /information \(ground\)/);
  for (const theme of themes) {
    const preset = data.presets.find(item => item.id === theme.theme);
    for (const scheme of ['light', 'dark']) {
      const roles = theme.schemes[scheme];
      for (const [name, color] of Object.entries(fixture.colors)) {
        const role = `project-${name}`;
        assert.equal(roles[role].hex, color[scheme]);
        assert.equal(roles[role].fixed, true);
        assert.equal(preset.schemes[scheme][role].hex, color[scheme]);
        assert.ok(schemeRule(theme, scheme).includes(`--bx-${role}:${color[scheme]}`));
      }
      assert.equal(roles['on-project-soft-tint'].hex, fixture.colors['soft-tint'].on[scheme]);
      const text = theme.pairings.find(
        pair => pair.scheme === scheme && pair.foreground === 'on-project-soft-tint',
      );
      assert.equal(text.minRatio, 4.5);
      assert.ok(text.ratio >= text.minRatio);
      const graphic = theme.pairings.find(
        pair => pair.scheme === scheme && pair.foreground === 'project-diagram-line',
      );
      assert.equal(graphic.minRatio, 3);
      assert.ok(graphic.ratio >= graphic.minRatio);
      const ground = theme.pairings.find(
        pair => pair.scheme === scheme && pair.foreground === 'project-soft-tint',
      );
      assert.equal(ground.informational, true);
    }
  }
});

it('preserves project roles alongside the shared font-smoothing configuration', () => {
  for (const smoothing of ['auto', 'antialiased']) {
    const tokens = { ...project(), typography: { smoothing } };
    assert.deepEqual(validate(tokens, pairs, schema), []);
    const { files, themes } = generate(tokens, pairs);
    const css = output(files, 'tokens.css');
    assert.equal(css.includes('-webkit-font-smoothing: antialiased'), smoothing === 'antialiased');
    assert.equal(css.includes('-moz-osx-font-smoothing: grayscale'), smoothing === 'antialiased');
    for (const theme of themes) {
      for (const scheme of ['light', 'dark']) {
        assert.equal(
          theme.schemes[scheme]['project-soft-tint'].hex,
          fixture.colors['soft-tint'][scheme],
        );
        assert.equal(
          theme.schemes[scheme]['on-project-soft-tint'].hex,
          fixture.colors['soft-tint'].on[scheme],
        );
      }
    }
  }
});

it('compiles all five colour utilities and on-colour text through Sass and Tailwind', async () => {
  const css = await compileFixture(
    project(),
    pairs,
    `
.sample { @apply bg-project-soft-tint text-on-project-soft-tint border-project-soft-tint; }
.graphic { @apply text-project-diagram-line fill-project-diagram-line stroke-project-diagram-line; }
.sample::before { @apply bg-project-soft-tint; }
details { @apply border-project-soft-tint; }
`,
  );

  for (const [property, role] of [
    ['background-color', 'project-soft-tint'],
    ['color', 'on-project-soft-tint'],
    ['border-color', 'project-soft-tint'],
    ['color', 'project-diagram-line'],
    ['fill', 'project-diagram-line'],
    ['stroke', 'project-diagram-line'],
  ]) {
    assert.ok(css.includes(`${property}: var(--bx-${role})`), property);
  }
  assert.doesNotMatch(css, /:where\(/);
});

it('enforces declared on-colours and graphic contrast while ground contrast stays informational', () => {
  const tokens = project();
  tokens.project.colors['soft-tint'] = { light: '#ffffff', dark: '#ffffff', on: '#000000' };
  assert.doesNotThrow(() => resolveThemes(tokens, pairs));
  tokens.project.colors['soft-tint'].on = '#ffffff';
  assert.throws(() => resolveThemes(tokens, pairs), /contrast: on-project-soft-tint/);
  delete tokens.project.colors['soft-tint'].on;
  tokens.project.colors['soft-tint'].use = 'graphic';
  assert.throws(() => resolveThemes(tokens, pairs), /contrast: project-soft-tint on surface/);
  for (const scheme of ['light', 'dark']) {
    const unsafe = project();
    unsafe.project.colors['diagram-line'][scheme] = unsafe.themes.basic.surface[scheme];
    const problem = new RegExp(`contrast: project-diagram-line on surface \\(${scheme}\\)`);
    assert.throws(() => resolveThemes(unsafe, pairs), problem);
  }
});

it('checks explicit pairs on project grounds and cannot weaken the automatic text contract', () => {
  const tokens = project();
  const explicit = [
    ...pairs,
    {
      foreground: 'on-project-soft-tint',
      background: 'project-soft-tint',
      kind: 'non-text',
      minRatio: 3,
    },
    { foreground: 'heading', background: 'project-soft-tint', kind: 'text', minRatio: 4.5 },
  ];
  assert.deepEqual(validate(tokens, explicit, schema), []);
  const { resolved } = generate(tokens, explicit);
  const text = resolved.pairings.filter(pair => pair.foreground === 'on-project-soft-tint');
  assert.ok(text.every(pair => pair.minRatio === 4.5));
  const unknown = [
    ...pairs,
    { foreground: 'project-missing', background: 'surface', kind: 'non-text', minRatio: 3 },
  ];
  assert.ok(validate(tokens, unknown, schema).some(error => error.includes('project-missing')));
});

it('keeps every generated file byte-identical with no project namespace or no declared project roles', () => {
  const absent = generate(base, pairs).files;
  const empty = generate({ ...base, project: { colors: {} } }, pairs).files;
  assert.deepEqual(empty, absent);
});

it('retains project scheme values with runtime seed overrides and checks contrast without a supplied matrix', () => {
  const tokens = project();
  const theme = resolveTheme(tokens, 'basic', { seed: { primary: '#0062ff' } });
  assert.equal(theme.schemes.light['project-soft-tint'].hex, fixture.colors['soft-tint'].light);
  assert.equal(theme.schemes.dark['project-soft-tint'].hex, fixture.colors['soft-tint'].dark);
  assert.equal(theme.pairings.length, 6);
  assert.ok(theme.pairings.every(pair => pair.pass));
  tokens.project.colors['soft-tint'].on.dark = tokens.project.colors['soft-tint'].dark;
  assert.throws(() => resolveThemes(tokens), /contrast: on-project-soft-tint.*dark/);
});
