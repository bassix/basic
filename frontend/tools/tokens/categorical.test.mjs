import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { it } from 'node:test';
import { URL, fileURLToPath } from 'node:url';

import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';

import { contrastRatio } from '../../libs/core/basics/contrast.ts';
import { resolveThemes } from '../../libs/core/basics/resolve.ts';
import { tempBase } from '../temp-base.mjs';

import { generate } from './build.mjs';
import { validate } from './check.mjs';
import { ratio } from './report.mjs';

const design = new URL('../../../design/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, design), 'utf8'));
const base = read('tokens.default.json');
const pairs = read('contrast-pairs.json');
const schema = read('tokens.schema.json');
const colors = read('examples/categorical.json');
const tokens = categorical => ({ ...structuredClone(base), categorical });
const file = (files, name) => Object.entries(files).find(([path]) => basename(path) === name)?.[1];

it('accepts eight named colours and rejects malformed, duplicate or unbounded categories', () => {
  const eight = [...colors, { ...colors[0], name: 'seventh' }, { ...colors[0], name: 'eighth' }];

  assert.deepEqual(validate(tokens(eight), pairs, schema), []);
  for (const invalid of [
    [...eight, { ...colors[0], name: 'ninth' }],
    [colors[0], colors[0]],
    [{ name: 'missing-dark', light: '#123456' }],
    [{ ...colors[0], light: 'blue' }],
    [{ ...colors[0], name: 'unsafe;}' }],
    [{ ...colors[0], name: '' }],
    [{ ...colors[0], extra: true }],
    [{ ...colors[0], use: 'decorative' }],
    { use: 'graphic', colors: eight.concat({ ...colors[0], name: 'ninth' }) },
    { use: 'invalid', colors },
    { use: 'ground' },
    { use: 'ground', colors: [colors[0], colors[0]] },
  ]) {
    assert.notDeepEqual(validate(tokens(invalid), pairs, schema), [], JSON.stringify(invalid));
  }
  const reserved = tokens(colors);

  reserved.roles.light['cat-1'] = { palette: 'primary', tone: 40 };
  assert.match(validate(reserved, pairs, schema).join('\n'), /unknown property "cat-1"/);
});

it('keeps every hue fixed and generates passing text pairs for every theme and scheme', () => {
  const generated = generate(tokens(colors), pairs);
  const data = JSON.parse(file(generated.files, 'styleguide-data.json'));

  for (const theme of generated.themes) {
    const preset = data.presets.find(item => item.id === theme.theme);

    assert.deepEqual(preset.schemes, theme.schemes);
    for (const scheme of ['light', 'dark']) {
      colors.forEach((color, index) => {
        const role = `cat-${index + 1}`;
        const foreground = `on-${role}`;
        const background = theme.schemes[scheme][role].hex;
        const on = theme.schemes[scheme][foreground].hex;
        const pairing = theme.pairings.find(
          p => p.scheme === scheme && p.foreground === foreground,
        );

        assert.equal(background, color[scheme]);
        assert.ok(contrastRatio(on, background) >= 4.5);
        assert.equal(pairing.background, role);
        assert.equal(pairing.minRatio, 4.5);
        assert.equal(pairing.pass, true);
        assert.deepEqual(
          preset.pairings.find(pair => pair.scheme === scheme && pair.foreground === foreground),
          {
            scheme,
            foreground,
            background: role,
            kind: 'text',
            minRatio: 4.5,
            ratio: ratio(pairing.ratio),
          },
        );
        const ground = theme.pairings.find(
          p => p.scheme === scheme && p.foreground === role && p.background === 'surface',
        );

        assert.equal(ground.kind, 'non-text');
        assert.equal(ground.informational, true);
        assert.equal(ground.pass, true);
      });
      assert.equal(
        theme.pairings.filter(p => p.scheme === scheme).length,
        pairs.length + colors.length * 2,
      );
    }
  }

  assert.deepEqual(
    data.categorical,
    colors.map(color => color.name),
  );
  assert.ok(
    data.presets.every(preset =>
      preset.pairings.every(pair => pair.foreground.startsWith('cat-') === false),
    ),
  );
  assert.match(file(generated.files, 'tokens.report.md'), /on-cat-6.*cat-6.*pass/);
  assert.match(file(generated.files, 'tokens.report.md'), /## Categorical colours/);
  colors.forEach((color, index) => {
    assert.ok(
      file(generated.files, 'tokens.report.md').includes(
        `| \`cat-${index + 1}\` | ${color.name} |`,
      ),
    );
  });
  assert.deepEqual(generate(tokens(colors), pairs).files, generated.files);
});

it('checks categories even without a supplied contrast matrix and chooses both black and white', () => {
  const input = tokens([{ name: 'ink', light: '#000000', dark: '#ffffff' }]);
  const theme = resolveThemes(input)[0];

  assert.equal(theme.pairings.length, 4);
  assert.equal(theme.schemes.light['on-cat-1'].hex, '#ffffff');
  assert.equal(theme.schemes.dark['on-cat-1'].hex, '#000000');
});

it('rejects low graphic contrast in either scheme without changing category hues', () => {
  for (const scheme of ['light', 'dark']) {
    const color = { name: 'low', light: '#000000', dark: '#ffffff', use: 'graphic' };

    color[scheme] = scheme === 'light' ? '#ffffff' : '#000000';
    assert.throws(
      () => generate(tokens([color]), pairs),
      new RegExp(`cat-1 on surface \\(${scheme}\\).*3:1`),
    );
  }
});

it('reports six pastel grounds at 1.3:1 to 2:1, but refuses each as a standalone graphic', () => {
  const pastels = ['#d0c8ff', '#c0dcf0', '#f8c5c8', '#eacba8', '#ded68e', '#aae0c5'].map(
    (light, index) => ({
      name: `pastel-${index + 1}`,
      light,
      dark: '#aabbcc',
    }),
  );
  for (const categorical of [pastels, { colors: pastels }, { use: 'ground', colors: pastels }]) {
    const input = tokens(categorical);
    assert.deepEqual(validate(input, pairs, schema), []);
    const { themes, files } = generate(input, pairs);
    for (const theme of themes) {
      for (const [index, color] of pastels.entries()) {
        const role = `cat-${index + 1}`;
        const ratio = contrastRatio(color.light, theme.schemes.light.surface.hex);
        assert.ok(ratio >= 1.3 && ratio <= 2, `${theme.theme} ${role}: ${ratio}`);
        assert.equal(theme.schemes.light[role].hex, color.light);
        for (const scheme of ['light', 'dark']) {
          const text = theme.pairings.find(
            p => p.scheme === scheme && p.foreground === `on-${role}`,
          );
          assert.ok(text.ratio >= 4.5 && text.pass);
          const ground = theme.pairings.find(p => p.scheme === scheme && p.foreground === role);
          assert.equal(ground.informational, true);
          assert.equal(ground.pass, true);
        }
      }
    }
    const report = file(files, 'tokens.report.md');
    assert.match(report, /cat-6.*surface.*information \(ground\)/);
    assert.doesNotMatch(report, /FAIL/);
    assert.deepEqual(generate(input, pairs).files, files);
  }
  for (const [index, color] of pastels.entries()) {
    for (const categorical of [
      pastels.map((entry, i) => (i === index ? { ...entry, use: 'graphic' } : entry)),
      { use: 'graphic', colors: [color] },
    ]) {
      assert.deepEqual(validate(tokens(categorical), pairs, schema), []);
      assert.throws(() => generate(tokens(categorical), pairs), /cat-\d on surface \(light\).*3:1/);
    }
  }
  const dir = mkdtempSync(join(tempBase(), 'pastel-contrast-'));
  try {
    const source = join(dir, 'tokens.json');
    writeFileSync(source, JSON.stringify(tokens({ use: 'ground', colors: pastels })));
    writeFileSync(join(dir, 'contrast-pairs.json'), JSON.stringify(pairs));
    writeFileSync(join(dir, 'tokens.schema.json'), JSON.stringify(schema));
    const build = check =>
      spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL('./build.mjs', import.meta.url)),
          '--design',
          dir,
          '--out',
          join(dir, 'out'),
          ...check,
        ],
        { encoding: 'utf8' },
      );
    const ground = build([]);
    assert.equal(ground.status, 0, ground.stderr);
    const current = build(['--check']);
    assert.equal(current.status, 0, current.stderr);
    writeFileSync(source, JSON.stringify(tokens({ use: 'graphic', colors: pastels })));
    const graphic = build(['--check']);
    assert.equal(graphic.status, 1);
    assert.match(graphic.stderr, /cat-1 on surface \(light\).*3:1/);
    assert.match(graphic.stderr, /nothing written/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('lets entries override the group use and preserves strict graphic and on-colour pairs', () => {
  const low = { name: 'low', light: '#ffffff', dark: '#000000', use: 'ground' };
  const input = tokens({ use: 'graphic', colors: [low, { ...colors[0], use: 'graphic' }] });
  assert.deepEqual(validate(input, pairs, schema), []);
  for (const theme of resolveThemes(input, pairs)) {
    const graphics = theme.pairings.filter(p => p.foreground === 'cat-2');
    assert.equal(graphics.length, 2);
    assert.ok(graphics.every(pair => !pair.informational && pair.ratio >= 3 && pair.pass));
  }
  const strict = { foreground: 'on-cat-1', background: 'cat-1', kind: 'text', minRatio: 22 };
  assert.throws(() => generate(input, [...pairs, strict]), /on-cat-1 on cat-1.*22:1/);
});

it('validates and checks additional category surfaces from the pairing matrix', () => {
  const extra = {
    foreground: 'cat-1',
    background: 'surface-variant',
    kind: 'non-text',
    minRatio: 3,
  };
  const matrix = [...pairs, extra];

  assert.deepEqual(validate(tokens(colors), matrix, schema), []);
  for (const theme of resolveThemes(tokens(colors), matrix)) {
    assert.equal(
      theme.pairings.filter(p => p.foreground === 'cat-1' && p.background === extra.background)
        .length,
      2,
    );
  }
  for (const invalid of [
    { ...extra, minRatio: 2 },
    { ...extra, kind: 'text' },
    { ...extra, foreground: 'cat-8' },
  ]) {
    assert.notDeepEqual(validate(tokens(colors), [...pairs, invalid], schema), []);
  }
});

it('rejects a failing declared category surface and preserves a stricter supplied text threshold', () => {
  const baseline = resolveThemes(base, pairs)[0];
  const input = tokens([
    {
      name: 'heading',
      light: baseline.schemes.light.heading.hex,
      dark: baseline.schemes.dark.heading.hex,
    },
  ]);
  const extra = { foreground: 'cat-1', background: 'heading', kind: 'non-text', minRatio: 3 };

  assert.throws(() => generate(input, [...pairs, extra]), /cat-1 on heading.*3:1/);
  const stronger = { foreground: 'cat-1', background: 'surface', kind: 'text', minRatio: 4.5 };

  assert.deepEqual(validate(input, [...pairs, stronger], schema), []);
  for (const theme of resolveThemes(input, [...pairs, stronger])) {
    const effective = theme.pairings.filter(
      p => p.foreground === 'cat-1' && p.background === 'surface',
    );

    assert.equal(effective.length, 2);
    assert.ok(effective.every(pair => pair.kind === 'text' && pair.minRatio === 4.5 && pair.pass));
  }
});

it('emits no new bytes when the optional group is absent or empty', () => {
  const withoutGroup = structuredClone(base);

  delete withoutGroup.categorical;
  const baseline = generate(withoutGroup, pairs).files;

  assert.deepEqual(generate({ ...withoutGroup, categorical: [] }, pairs).files, baseline);
  assert.doesNotMatch(file(baseline, 'tokens.css'), /--bx-(?:on-)?cat-/);
});

it('compiles categorical utility pairs through Tailwind with scheme variables', async () => {
  const dir = mkdtempSync(join(tempBase(), 'categorical-'));

  try {
    const { files } = generate(tokens(colors), pairs);

    for (const name of ['tokens.css', 'utilities.css']) {
      writeFileSync(join(dir, name), file(files, name));
    }
    const css = [
      '@import "tailwindcss/theme.css" layer(theme);',
      `@import "${join(dir, 'tokens.css')}";`,
      `@import "${join(dir, 'utilities.css')}";`,
      '.category { @apply bg-cat-6 text-on-cat-6; }',
      '.mark { @apply fill-cat-6 stroke-cat-6 border-cat-6 text-cat-6; }',
    ].join('\n');
    const result = await postcss([tailwind()]).process(css, {
      from: join(process.cwd(), 'category.css'),
    });
    const declarations = {};

    result.root.walkRules('.category', rule => {
      rule.walkDecls(declaration => {
        declarations[declaration.prop] = declaration.value;
      });
    });
    assert.equal(declarations['background-color'], 'var(--bx-cat-6)');
    assert.equal(declarations.color, 'var(--bx-on-cat-6)');
    const mark = {};

    result.root.walkRules('.mark', rule => {
      rule.walkDecls(declaration => {
        mark[declaration.prop] = declaration.value;
      });
    });
    for (const property of ['fill', 'stroke', 'border-color', 'color']) {
      assert.equal(mark[property], 'var(--bx-cat-6)');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
