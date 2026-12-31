import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { compileString } from 'sass';

import {
  ADMIN_DENSE_DEFAULTS,
  ADMIN_LAYOUT_DEFAULTS,
  ADMIN_PAIR_DEFAULTS,
  ADMIN_ROLE_DEFAULTS,
  withAdminPairs,
} from '../../libs/core/basics/admin-defaults.ts';
import { contrastRatio } from '../../libs/core/basics/contrast.ts';
import { resolveThemes } from '../../libs/core/basics/resolve.ts';
import {
  BAND_GRADIENT_STEPS,
  bandFillGrounds,
  bandGradientHex,
  compositeHex,
} from '../../libs/core/basics/surface-effects.ts';
import { tempBase } from '../temp-base.mjs';

import { generate } from './build.mjs';
import { validate } from './check.mjs';
import { typeStyle } from './emit-utilities.mjs';

const design = new URL('../../../design/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, design), 'utf8'));
const base = read('tokens.default.json');
const pairs = read('contrast-pairs.json');
const schema = read('tokens.schema.json');
const file = (files, name) => Object.entries(files).find(([path]) => basename(path) === name)?.[1];

function project() {
  const tokens = structuredClone(base);
  for (const theme of Object.values(tokens.themes)) {
    theme['text-variant'] = { light: '#333333', dark: '#dddddd' };
    theme.card = { ...theme.surface };
    theme.line = { light: '#666666', dark: '#aaaaaa' };
  }
  for (const scheme of ['light', 'dark']) {
    for (const name of ['text-variant', 'card', 'line']) {
      tokens.roles[scheme][name] = { fixed: name };
    }
    Object.assign(tokens.roles[scheme], {
      'on-band-dark-accent': { palette: 'tertiary', tone: 85 },
      'on-band-dark-line': { palette: 'neutral', tone: 65 },
      'on-band-dark-fill': { alpha: 0.06 },
      'band-deeper': { palette: 'neutral', tone: 2 },
    });
  }
  return tokens;
}

function effects() {
  const tokens = project();
  tokens.blur = { sm: 4, md: 8, lg: 16, xl: 32, xxl: 64 };
  tokens.effects = { coloredShadows: true, dropShadows: true };
  tokens.texture.bandDark = {
    glow: { primary: 0.1, secondary: 0.08 },
    grid: { opacity: 0.03, size: 24 },
  };
  tokens.glass.bandDark = { alpha: 0.06, blur: 'lg' };
  tokens.headingAccent = {
    roles: ['on-band-dark-link', 'on-band-dark-accent'],
    backgrounds: ['band-dark'],
  };
  return tokens;
}

async function compile(tokens, rules) {
  const dir = mkdtempSync(join(tempBase(), 'project-effects-'));
  try {
    const { files } = generate(tokens, pairs);
    for (const name of ['tokens.css', 'utilities.css'])
      writeFileSync(join(dir, name), file(files, name));
    const css = [
      '@import "tailwindcss/theme.css" layer(theme);',
      `@import "${join(dir, 'tokens.css')}";`,
      `@import "${join(dir, 'utilities.css')}";`,
      rules,
    ].join('\n');
    return await postcss([tailwind()]).process(css, { from: join(process.cwd(), 'effects.css') });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it('preserves the starter CSS apart from the new typography utilities when optional project tokens are absent', () => {
  const { files } = generate(base, pairs);
  const digests = {
    'tokens.css': '66ae1cd398e290568414ffe3c87565f9ac3b47196673e452237f6cb6133fe0a3', // gitleaks:allow (generated CSS SHA-256)
    'utilities.css': '6a12a484b36c1200b7d6d973d0be71bf726bfbfc68fb6e66f15cfce2ce7ec188',
    'base.css': '66481654781fdf414450fecab5f29717bc2c164d6b00e2a0b6c13c857bcf65ac',
  };
  for (const [name, digest] of Object.entries(digests)) {
    const output =
      name === 'utilities.css'
        ? file(files, name).replace(/@utility (?:type-[\w-]+|hyphens-label) \{[^}]*\}\n\n/g, '')
        : file(files, name);
    assert.equal(createHash('sha256').update(output).digest('hex'), digest, name);
  }
});

// a token file of a build-out that predates the admin layer (issue 2070)
function withoutAdminLayer(tokens) {
  const old = structuredClone(tokens);
  for (const key of Object.keys(old.layout.admin)) {
    if (!['formWidth', 'workspaceWidth', 'insetMax'].includes(key)) delete old.layout.admin[key];
  }
  for (const name of Object.keys(ADMIN_DENSE_DEFAULTS)) delete old.type.scale.dense.styles[name];
  for (const scheme of ['light', 'dark']) {
    for (const name of Object.keys(ADMIN_ROLE_DEFAULTS[scheme])) delete old.roles[scheme][name];
  }
  return old;
}

const lines = css => css.split('\n').sort();

// A build-out owns `tokens.json` and may leave out or change the layer (issue 2599); `tokens.default.json` stays the
// starter's in every tree.
const isBuildOut = existsSync(new URL('../.starter.lock', design));

for (const name of isBuildOut ? ['tokens.default.json'] : ['tokens.default.json', 'tokens.json'])
  it(`keeps the values of the admin layer in ${name} equal to the defaults of a token file without the layer`, () => {
    const starter = read(name);
    assert.deepEqual(ADMIN_LAYOUT_DEFAULTS, starter.layout.admin);
    assert.deepEqual(
      ADMIN_DENSE_DEFAULTS,
      Object.fromEntries(
        Object.keys(ADMIN_DENSE_DEFAULTS).map(name => [
          name,
          starter.type.scale.dense.styles[name],
        ]),
      ),
    );
    for (const scheme of ['light', 'dark']) {
      const named = Object.fromEntries(
        Object.keys(ADMIN_ROLE_DEFAULTS[scheme]).map(name => [name, starter.roles[scheme][name]]),
      );
      assert.deepEqual(ADMIN_ROLE_DEFAULTS[scheme], named, scheme);
    }
    const stated = pairs.filter(pair =>
      ADMIN_PAIR_DEFAULTS.some(
        known => known.foreground === pair.foreground && known.background === pair.background,
      ),
    );
    const key = ({ foreground, background, minRatio }) => ({ foreground, background, minRatio });
    assert.deepEqual(stated.map(key), ADMIN_PAIR_DEFAULTS.map(key));
  });

it('adds only the pairs of the roles a token file lacks: one that states the admin surfaces keeps its own pairs', () => {
  const v37 = structuredClone(base);
  for (const scheme of ['light', 'dark'])
    for (const name of ['chart-1', 'chart-2']) delete v37.roles[scheme][name];
  const own = pairs.filter(({ background }) => background !== 'admin-card');
  const added = withAdminPairs(v37, own).slice(own.length);

  assert.deepEqual(
    added.map(({ foreground, background, minRatio }) => [foreground, background, minRatio]),
    [
      ['chart-1', 'admin-card', 3],
      ['chart-2', 'admin-card', 3],
    ],
  );
  assert.deepEqual(withAdminPairs(base, own), own);
});

it('builds a token file without the admin layer to the same CSS as the starter file that states it', () => {
  const old = withoutAdminLayer(base);
  const isDefault = pair =>
    ADMIN_PAIR_DEFAULTS.some(
      known =>
        known.foreground === pair.foreground &&
        known.background === pair.background &&
        pair.note === known.note,
    );
  const oldPairs = pairs.filter(pair => !isDefault(pair));
  assert.ok(oldPairs.length < pairs.length, 'the admin pairs are left out of the old pair file');
  assert.deepEqual(validate(old, oldPairs, schema), []);
  const older = generate(old, oldPairs).files;
  const starter = generate(base, pairs).files;
  for (const name of ['tokens.css', 'utilities.css']) {
    assert.deepEqual(lines(file(older, name)), lines(file(starter, name)), name);
  }
});

it('checks and builds a token file without the admin layer against the pair file of the release', () => {
  const old = withoutAdminLayer(base);
  assert.deepEqual(validate(old, pairs, schema), []);
  const older = generate(old, pairs).files;
  const starter = generate(base, pairs).files;
  for (const name of ['tokens.css', 'utilities.css']) {
    assert.deepEqual(lines(file(older, name)), lines(file(starter, name)), name);
  }
});

// A project that adopted v3.8.0 with its own token file stopped here (issue 2716).
it('fills in the diagram roles that a project file lacks, one by one, and checks their contrast on its own surface', () => {
  const roles = ['diagram-line', 'diagram-accent', 'diagram-step', 'on-diagram-step'];
  const pairsOf = theme =>
    theme.pairings.filter(({ foreground }) => foreground.includes('diagram'));
  for (const lacking of [roles, ...roles.map(name => [name])]) {
    const tokens = structuredClone(base);
    for (const theme of Object.values(tokens.themes)) theme.surface.light = '#e8e4dc';
    for (const scheme of ['light', 'dark'])
      for (const name of lacking) delete tokens.roles[scheme][name];
    assert.deepEqual(validate(tokens, pairs, schema), [], lacking.join(', '));
    for (const theme of generate(tokens, pairs).themes) {
      assert.equal(pairsOf(theme).length, 6, theme.theme);
      assert.ok(
        pairsOf(theme).every(({ pass }) => pass),
        `${theme.theme}: ${lacking.join(', ')}`,
      );
    }
  }
});

it('names the roles it fills in and the upgrade note in one line, and says nothing about a complete file', () => {
  const dir = mkdtempSync(join(tempBase(), 'project-roles-'));
  const script = fileURLToPath(new URL('build.mjs', import.meta.url));
  const filled = (roles, ...flags) => {
    const tokens = structuredClone(base);
    for (const [scheme, name] of roles) delete tokens.roles[scheme][name];
    writeFileSync(join(dir, 'tokens.json'), JSON.stringify(tokens));
    const run = spawnSync(
      process.execPath,
      [script, '--design', dir, '--out', join(dir, 'out'), ...flags],
      { encoding: 'utf8' },
    );
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.split('\n').filter(line => line.includes('leaves out'));
  };
  const line = names =>
    `tokens: tokens.json leaves out ${names}; the build takes the values of the starter for them (upgrade notes, section 3.8.1, "Diagram roles")`;
  try {
    writeFileSync(join(dir, 'contrast-pairs.json'), JSON.stringify(pairs));
    writeFileSync(join(dir, 'tokens.schema.json'), JSON.stringify(schema));
    const all = ['diagram-line', 'diagram-accent', 'diagram-step', 'on-diagram-step'];
    const everywhere = all.flatMap(name => [
      ['light', name],
      ['dark', name],
    ]);
    assert.deepEqual(filled(everywhere), [line(all.join(', '))]);
    assert.deepEqual(filled(everywhere, '--check'), [line(all.join(', '))]);
    assert.deepEqual(filled([['dark', 'diagram-step']]), [line('diagram-step')]);
    assert.deepEqual(filled([]), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('keeps the diagram colours that a project states', () => {
  const tokens = structuredClone(base);
  tokens.roles.light['diagram-line'] = { palette: 'tertiary', tone: 30 };
  delete tokens.roles.light['diagram-accent'];
  delete tokens.roles.dark['diagram-accent'];
  const [theme] = generate(tokens, pairs).themes;
  const { light } = theme.schemes;
  assert.equal(light['diagram-line'].hex, light['on-tertiary-fixed-variant'].hex);
});

it('takes the compact size of the dense title below md', () => {
  const utilities = file(generate(base, pairs).files, 'utilities.css');
  assert.match(
    utilities,
    /@utility text-dense-title-compact \{\n {2}font-size: var\(--bx-dense-title-size-compact\);/,
  );
  const css = file(generate(base, pairs).files, 'tokens.css');
  assert.match(css, /--bx-dense-title-size: 1\.375rem;/);
  const below = css.slice(css.indexOf('@media (width < 48rem)'));
  assert.match(below.slice(0, below.indexOf('\n}')), /--bx-dense-title-size: 1\.25rem;/);
});

it('accepts the project roles, preserves fixed colours and checks all new grounds in both schemes', () => {
  const tokens = project();
  assert.deepEqual(validate(tokens, pairs, schema), []);
  const { files, themes } = generate(tokens, pairs);
  for (const theme of themes) {
    for (const scheme of ['light', 'dark']) {
      const roles = theme.schemes[scheme];
      assert.equal(roles.card.hex, tokens.themes[theme.theme].card[scheme].toLowerCase());
      const checked = theme.pairings.filter(pair => pair.scheme === scheme);
      for (const role of [
        'text-variant',
        'card',
        'line',
        'on-band-dark-accent',
        'on-band-dark-line',
        'band-deeper',
      ]) {
        assert.ok(
          checked.some(pair => pair.foreground === role || pair.background === role),
          role,
        );
      }
      assert.equal(checked.filter(pair => !pair.pass).length, 0);
      assert.equal(
        roles['on-band-dark-fill'].hex,
        compositeHex(roles['on-band-dark'].hex, roles['band-dark'].hex, 0.06),
      );
    }
  }
  const data = JSON.parse(file(files, 'styleguide-data.json'));
  assert.equal(data.presets[0].schemes.light.card.hex, themes[0].schemes.light.card.hex);
  assert.match(file(files, 'tokens.css'), /--bx-on-band-dark-fill: color-mix\(in srgb,/);
  assert.match(file(files, 'tokens.css'), /--bx-on-band-dark-fill-solid: #[0-9a-f]{6};/);
});

it('refuses incomplete schemes, missing fixed colours and unsafe opacity', () => {
  const missingScheme = project();
  delete missingScheme.roles.dark.card;
  assert.match(validate(missingScheme, pairs, schema).join('\n'), /card.*both schemes/);
  const missingTheme = project();
  delete missingTheme.themes.basic.card;
  assert.match(validate(missingTheme, pairs, schema).join('\n'), /themes.basic.card.*missing/);
  const opacity = project();
  opacity.roles.light['on-band-dark-fill'].alpha = 2;
  assert.notDeepEqual(validate(opacity, pairs, schema), []);
  const translucentText = project();
  translucentText.headingAccent = { roles: ['on-band-dark-fill'], backgrounds: ['surface'] };
  assert.match(validate(translucentText, pairs, schema).join('\n'), /translucent surface/);
  const fillTextPair = {
    foreground: 'on-band-dark-fill',
    background: 'surface',
    minRatio: 4.5,
    kind: 'text',
  };
  assert.match(
    validate(project(), [...pairs, fillTextPair], schema).join('\n'),
    /may only be a background/,
  );
});

it('fails a new fixed text pair instead of silently moving a build-out colour', () => {
  const tokens = project();
  tokens.themes.basic['text-variant'].light = tokens.themes.basic.surface.light;
  assert.throws(() => resolveThemes(tokens, pairs), /text-variant on surface.*cannot reach/);
});

it('checks every accent stop, reports the weakest one and refuses unknown stops', () => {
  const tokens = project();
  tokens.categorical = [
    { name: 'paper', light: '#ffffff', dark: '#ffffff' },
    { name: 'silver', light: '#dddddd', dark: '#dddddd' },
  ];
  tokens.headingAccent = { roles: ['cat-1', 'cat-2'], backgrounds: ['band-dark'] };
  assert.deepEqual(validate(tokens, pairs, schema), []);
  const { resolved, files } = generate(tokens, pairs);
  const stops = resolved.pairings.filter(
    pair => pair.background === 'band-dark' && /^cat-/.test(pair.foreground),
  );
  assert.equal(stops.length, 4);
  assert.ok(stops.every(pair => pair.pass));
  assert.ok(
    stops.find(pair => pair.foreground === 'cat-2').ratio <
      stops.find(pair => pair.foreground === 'cat-1').ratio,
  );
  assert.match(
    file(files, 'utilities.css'),
    /linear-gradient\(to right, var\(--bx-cat-1\), var\(--bx-cat-2\)\)/,
  );
  tokens.categorical[1].light = tokens.themes.basic.surface.dark;
  tokens.categorical[1].dark = '#000000';
  assert.throws(() => generate(tokens, pairs), /cat-2 on band-dark/);
  tokens.headingAccent.roles = ['cat-8'];
  assert.match(validate(tokens, pairs, schema).join('\n'), /unknown role "cat-8"/);
});

it('emits optional elevation and blur scales and respects each type role line height and phone step', () => {
  const tokens = project();
  tokens.elevation['1'] = { y: 1, blur: 4, spread: 0, opacity: 0.1 };
  tokens.blur = { sm: 4, md: 8, lg: 16, xl: 32, xxl: 64 };
  tokens.type.scale.display.styles.reading = {
    step: 0.7,
    stepMobile: 0.2,
    weight: 400,
    line: 'body',
    lineHeight: 1.7,
    letterSpacing: 0,
  };
  assert.deepEqual(validate(tokens, pairs, schema), []);
  const { files, resolved } = generate(tokens, pairs);
  assert.equal(typeStyle(resolved, 'reading').lineHeight, '1.7');
  assert.equal(typeStyle(resolved, 'reading', true).size, '1.0456rem');
  assert.equal(
    typeStyle(resolved, 'body-1').lineHeight,
    String(tokens.type.scale.display.lineHeight),
  );
  assert.match(file(files, 'tokens.css'), /--bx-blur-xxl: 4rem;/);
  assert.match(file(files, 'tokens.css'), /--shadow-1: var\(--bx-shadow-1\);/);
  const data = JSON.parse(file(files, 'styleguide-data.json'));
  assert.equal(data.type.find(row => row.name === 'reading').lineHeight, '1.7');
});

it('combines the categorical object form with project accent and band contracts', () => {
  const tokens = effects();
  tokens.categorical = {
    use: 'ground',
    colors: [{ name: 'paper', light: '#ffffff', dark: '#ffffff' }],
  };
  tokens.headingAccent = { roles: ['cat-1'], backgrounds: ['band-dark'] };
  assert.deepEqual(validate(tokens, pairs, schema), []);
  const { themes, files } = generate(tokens, pairs);
  for (const theme of themes) {
    assert.equal(theme.categorical[0].use, 'ground');
    for (const scheme of ['light', 'dark']) {
      const checked = theme.pairings.filter(pair => pair.scheme === scheme);
      assert.equal(
        checked.find(pair => pair.foreground === 'cat-1' && pair.background === 'surface')
          .informational,
        true,
      );
      assert.ok(
        checked.some(
          pair => pair.foreground === 'cat-1' && pair.background === 'band-dark' && pair.pass,
        ),
      );
      assert.ok(checked.some(pair => pair.background === 'band-glass' && pair.pass));
      assert.equal(
        new Set(checked.map(pair => `${pair.foreground}/${pair.background}`)).size,
        checked.length,
      );
    }
  }
  assert.match(file(files, 'tokens.report.md'), /paper/);
  assert.doesNotMatch(file(files, 'tokens.report.md'), /FAIL/);
});

it('allows explicit categorical text and fill pairs on additional grounds', () => {
  const tokens = project();
  tokens.categorical = [{ name: 'paper', light: '#ffffff', dark: '#ffffff' }];
  const extra = [
    ...pairs,
    { foreground: 'cat-1', background: 'band-dark', minRatio: 4.5, kind: 'text' },
    { foreground: 'on-band-dark', background: 'cat-1', minRatio: 4.5, kind: 'text' },
  ];
  assert.deepEqual(validate(tokens, extra, schema), []);
  // The text pair passes, but the fill pair is deliberately illegible and must fail.
  assert.throws(() => generate(tokens, extra), /on-band-dark on cat-1/);
  extra.pop();
  assert.equal(generate(tokens, extra).resolved.pairings.filter(pair => !pair.pass).length, 0);
});

it('checks every band texture overlap and the glass fallback, refusing excessive brightness', () => {
  const tokens = effects();
  assert.deepEqual(validate(tokens, pairs, schema), []);
  const { themes, files } = generate(tokens, pairs);
  for (const theme of themes) {
    const checked = theme.pairings.filter(pair => /texture-\d+$/.test(pair.background));
    assert.equal(checked.length, 112);
    assert.ok(checked.every(pair => pair.pass));
    const hairlines = theme.pairings.filter(
      pair => pair.foreground === 'on-band-dark-line' && pair.background === 'band-glass',
    );
    assert.equal(hairlines.length, 2);
    assert.ok(hairlines.every(pair => pair.pass));
    for (const scheme of ['light', 'dark']) {
      const roles = theme.schemes[scheme];
      assert.equal(
        roles['band-glass'].hex,
        compositeHex(
          roles['on-band-dark'].hex,
          roles['band-dark'].hex,
          tokens.glass.bandDark.alpha,
        ),
      );
    }
  }
  const data = JSON.parse(file(files, 'styleguide-data.json'));
  assert.deepEqual(data.texture.bandDark, tokens.texture.bandDark);
  assert.deepEqual(data.glass.bandDark, tokens.glass.bandDark);
  assert.deepEqual(data.blur, tokens.blur);
  tokens.texture.bandDark.glow = { primary: 0.5, secondary: 0.5 };
  tokens.texture.bandDark.grid.opacity = 0.5;
  assert.throws(() => generate(tokens, pairs), /on-band-dark.*texture/);
});

it('compiles heading accents, colourable shadows, blur and band effects with accessible fallbacks', async () => {
  const result = await compile(
    effects(),
    [
      '.accent { @apply heading-accent; }',
      '.box { @apply shadow-low shadow-primary; }',
      '.filter { @apply drop-shadow-low drop-shadow-primary blur-sm; }',
      '.band { @apply bg-band-texture; }',
      '.glass { @apply glass-band-dark; }',
      '.solid { @apply glass-band-dark-solid; }',
    ].join('\n'),
  );
  const declarations = selector => {
    const values = [];
    result.root.walkRules(selector, rule =>
      rule.walkDecls(declaration => {
        values.push([declaration.prop, declaration.value]);
      }),
    );
    return values;
  };
  const values = (selector, property) =>
    declarations(selector)
      .filter(([name]) => name === property)
      .map(([, value]) => value);
  assert.ok(values('.box', '--tw-shadow-color').some(value => value.includes('--bx-primary')));
  assert.ok(
    values('.box', '--tw-shadow').some(value => value.includes('--bx-shadow-low-geometry')),
  );
  assert.ok(values('.box', '--tw-shadow').some(value => value.includes('--tw-shadow-color')));
  assert.ok(
    values('.filter', '--tw-drop-shadow-color').some(value => value.includes('--bx-primary')),
  );
  assert.ok(values('.filter', '--tw-blur').some(value => value.includes('--bx-blur-sm')));
  assert.ok(values('.accent', 'background-image').some(value => value.includes('linear-gradient')));
  assert.ok(values('.accent', 'color').includes('CanvasText'));
  assert.ok(
    values('.band', 'background-image').some(value => value.includes('--bx-on-band-dark-accent')),
  );
  assert.ok(values('.glass', 'background-color').includes('var(--bx-band-glass)'));
  assert.ok(values('.glass', 'backdrop-filter').includes('none'));
  assert.deepEqual(values('.solid', 'background-color'), ['var(--bx-band-glass)']);
  assert.ok(!result.css.includes('[object Object]'));
});

it('compiles the page head lead with the configured phone step below md and its regular size above', async () => {
  const tokens = structuredClone(base);
  tokens.type.scale.display.styles.lead = {
    step: 2,
    stepMobile: 0.2,
    weight: 400,
    line: 'body',
    letterSpacing: 0,
  };
  const source = readFileSync(
    new URL('../../libs/core/components/page-head/page-head.scss', import.meta.url),
    'utf8',
  );
  const scss = compileString(source.replace('@reference "#basic.css";', '')).css;
  const result = await compile(tokens, scss);
  const sizes = [];
  result.root.walkRules(rule => {
    if (!rule.selector.includes('data-lead=regular')) return;
    rule.walkDecls('font-size', declaration => sizes.push(declaration.value));
  });
  assert.deepEqual(sizes, [typeStyle(tokens, 'lead', true).size, typeStyle(tokens, 'lead').size]);
});

it('compiles the opt-in closing gradient with band endpoints and preserves the primary-container default', async () => {
  const source = ['contact-cta.scss', 'contact-cta-closing.scss']
    .map(name =>
      readFileSync(
        new URL(`../../libs/core/components/contact-cta/${name}`, import.meta.url),
        'utf8',
      ).replace('@reference "#basic.css";', ''),
    )
    .join('\n');
  const result = await compile(base, compileString(source).css);
  const values = selector => {
    const declarations = {};
    result.root.walkRules(selector, rule =>
      rule.walkDecls(declaration => {
        declarations[declaration.prop] = declaration.value;
      }),
    );
    return declarations;
  };
  const gradient = values(':host([data-closing=dark-gradient]) .closing');
  assert.equal(gradient['--tw-gradient-position'], '120deg in oklab');
  assert.equal(gradient['--tw-gradient-from'], 'var(--bx-band-dark)');
  assert.equal(gradient['--tw-gradient-to'], 'var(--bx-band-dark-end)');
  assert.equal(gradient['background-image'], 'linear-gradient(var(--tw-gradient-stops))');
  assert.equal(values('.closing')['background-color'], 'var(--bx-primary-container)');
});

it('connects optional type roles to compiled core consumers and preserves fallback composites', async () => {
  const tokens = project();
  Object.assign(tokens.type.scale.display.styles, {
    reading: {
      step: 1.5,
      stepMobile: 0.25,
      weight: 400,
      line: 'body',
      letterSpacing: 0,
      lineHeight: 1.75,
    },
    'reading-quote': { step: 2, stepMobile: 1, weight: 500, line: 'body', letterSpacing: 0 },
    'band-heading': { step: 4, stepMobile: 2, weight: 600, line: 'heading', letterSpacing: 0 },
    mark: { step: -0.5, weight: 500, line: 'body', letterSpacing: 0.1 },
  });
  const paths = [
    'components/rich-text/rich-text.scss',
    'components/rich-text/rich-text-editorial.scss',
    'components/contact-cta/contact-cta-closing.scss',
    'components/breadcrumbs/breadcrumbs.scss',
    'components/chip/chip.scss',
    'templates/public-shell/public-footer/public-footer.scss',
    'templates/public-shell/operator-block/operator-block-columns.scss',
    'contexts/blog/public/managed-page-listing.scss',
  ];
  const source = paths.map(path => {
    const url = new URL(`../../libs/core/${path}`, import.meta.url);
    // Compile each component with its own Sass module scope and relative imports, as Angular does.
    const css = compileString(readFileSync(url, 'utf8'), { url }).css.replace(
      /@reference[^;]+;/g,
      '',
    );
    return path.endsWith('managed-page-listing.scss')
      ? css.replaceAll(':host', ':host(.listing)')
      : css;
  });
  const rules = source.join('\n');
  for (const [input, optional] of [
    [base, false],
    [tokens, true],
  ]) {
    const output = await compile(input, rules);
    const declarations = selector => {
      const values = {};
      output.root.walkRules(rule => {
        if (rule.selector !== selector || rule.parent.type === 'atrule') return;
        for (const declaration of rule.nodes.filter(node => node.type === 'decl')) {
          values[declaration.prop] = declaration.value;
        }
      });
      return values;
    };
    assert.equal(
      declarations('bx-rich-text')['font-size'],
      typeStyle(input, optional ? 'reading' : 'body-1', optional).size,
    );
    assert.equal(
      declarations('.closing h2')['font-size'],
      typeStyle(input, optional ? 'band-heading' : 'headline-3', true).size,
    );
    assert.equal(
      declarations(':host ol')['font-size'],
      typeStyle(input, optional ? 'mark' : 'body-2').size,
    );
    assert.equal(
      declarations(':host .chip')['font-size'],
      typeStyle(input, optional ? 'mark' : 'label').size,
    );
    assert.equal(
      declarations(':host h2')['font-family'],
      `var(--bx-font-${optional ? 'mono' : 'heading'})`,
    );
    assert.equal(
      declarations(':host(.listing) time')['font-size'],
      typeStyle(input, optional ? 'mark' : 'body-2').size,
    );
    assert.equal(
      declarations('bx-rich-text .body a.bx-button')['font-size'],
      typeStyle(input, optional ? 'reading' : 'label', optional).size,
    );
    assert.equal(
      declarations('bx-rich-text .body blockquote')['font-size'],
      optional ? typeStyle(input, 'reading-quote', true).size : 'inherit',
    );
  }
});

it('checks all on-band surface foregrounds on both endpoints in every theme and scheme', () => {
  for (const theme of generate(project(), pairs).themes) {
    for (const scheme of ['light', 'dark']) {
      for (const role of [
        'on-band-dark',
        'on-band-dark-variant',
        'on-band-dark-link',
        'on-band-dark-accent',
        'on-band-dark-line',
      ]) {
        for (const background of ['band-dark', 'band-dark-end']) {
          const checked = theme.pairings.find(
            pair =>
              pair.scheme === scheme && pair.foreground === role && pair.background === background,
          );
          assert.equal(checked?.pass, true, `${theme.theme}/${scheme}/${role}/${background}`);
        }
      }
    }
  }
});

it('checks text and borders on every translucent fill composite in both schemes and every theme', () => {
  for (const alpha of [0.06, 0.25]) {
    const tokens = project();
    tokens.roles.light['on-band-dark-fill'].alpha = alpha;
    tokens.roles.dark['on-band-dark-fill'].alpha = alpha;
    for (const theme of generate(tokens, pairs).themes) {
      for (const scheme of ['light', 'dark']) {
        const roles = theme.schemes[scheme];
        const grounds = bandFillGrounds(true);
        assert.equal(grounds.length, BAND_GRADIENT_STEPS + 2);
        for (const [index, background] of grounds.entries()) {
          const ground = background.endsWith('-deeper')
            ? roles['band-deeper'].hex
            : bandGradientHex(
                roles['band-dark'].hex,
                roles['band-dark-end'].hex,
                index / BAND_GRADIENT_STEPS,
              );
          assert.equal(
            roles[background].hex,
            compositeHex(roles['on-band-dark'].hex, ground, alpha),
          );
          const foregrounds = [
            'on-band-dark',
            'on-band-dark-variant',
            'on-band-dark-link',
            'on-band-dark-accent',
            'on-band-dark-line',
          ];
          for (const foreground of foregrounds) {
            const pair = theme.pairings.find(
              pair =>
                pair.scheme === scheme &&
                pair.foreground === foreground &&
                pair.background === background,
            );
            assert.equal(pair?.minRatio, foreground.endsWith('-line') ? 3 : 4.5);
            assert.equal(pair?.pass, true, `${theme.theme}/${scheme}/${foreground}/${background}`);
          }
        }
      }
    }
  }
  assert.equal(bandGradientHex('#000000', '#ffffff', 0.5), '#636363');
  assert.equal(bandGradientHex('#ff0000', '#0000ff', 0), '#ff0000');
  assert.equal(bandGradientHex('#ff0000', '#0000ff', 1), '#0000ff');
});

it('refuses fixed secondary text or borders that pass on the band fill but fail over the gradient end', () => {
  const baseline = generate(project(), pairs).resolved;
  for (const foreground of ['on-band-dark-variant', 'on-band-dark-line']) {
    const tokens = project();
    const unsafe = foreground.endsWith('-line')
      ? baseline.palettes.neutral[70]
      : baseline.schemes.light[foreground].hex;
    for (const scheme of ['light', 'dark']) {
      tokens.roles[scheme]['on-band-dark-fill'].alpha = 0.25;
      tokens.roles[scheme][foreground] = { fixed: 'texture.tint' };
      // Isolate each failing contract: all other fill foregrounds have ample contrast.
      for (const role of [
        'on-band-dark',
        'on-band-dark-variant',
        'on-band-dark-link',
        'on-band-dark-accent',
      ]) {
        if (role !== foreground) tokens.roles[scheme][role] = { palette: 'neutral', tone: 95 };
      }
    }
    for (const theme of Object.values(tokens.themes)) {
      theme.texture.tint = unsafe;
    }
    const roles = baseline.schemes.light;
    const minRatio = foreground.endsWith('-line') ? 3 : 4.5;
    const fill = ground => compositeHex(roles['on-band-dark'].hex, roles[ground].hex, 0.25);
    assert.ok(contrastRatio(unsafe, fill('band-dark')) >= minRatio);
    assert.ok(contrastRatio(unsafe, fill('band-dark-end')) < minRatio);
    assert.deepEqual(validate(tokens, pairs, schema), []);
    assert.throws(
      () => generate(tokens, pairs),
      new RegExp(`${foreground} on on-band-dark-fill-gradient-`),
    );
  }
});

it('compiles contact form token gaps and viewport identity rows without changing the intrinsic default', async () => {
  const scss = readFileSync(
    new URL(
      '../../libs/core/contexts/contact/public/contact-form/contact-form.scss',
      import.meta.url,
    ),
    'utf8',
  );
  const output = await compile(base, compileString(scss.replace(/@reference[^;]+;/, '')).css);
  const values = selector => {
    const result = {};
    output.root.walkRules(rule => {
      if (rule.selector !== selector) return;
      rule.walkDecls(declaration => {
        result[declaration.prop] = declaration.value;
      });
    });
    return result;
  };
  assert.equal(values(':host .form').gap, 'calc(var(--bx-space-unit) * 6)');
  assert.equal(values(':host .identity')['flex-basis'], 'calc(var(--bx-space-unit) * 64)');
  assert.equal(values(':host .form[data-field-gap=compact]').gap, 'calc(var(--bx-space-unit) * 4)');
  assert.equal(values(':host .form[data-field-gap=roomy]').gap, 'calc(var(--bx-space-unit) * 8)');
  assert.equal(values(':host .form[data-name-email-row] .identity')['flex-basis'], '100%');
  for (const [breakpoint, width] of [
    ['sm', '40rem'],
    ['md', '48rem'],
    ['lg', '64rem'],
  ]) {
    const selector = `:host .form[data-name-email-row=${breakpoint}] .identity`;
    assert.equal(values(selector)['flex-basis'], '0px');
    const media = [];
    output.root.walkAtRules('media', rule => {
      rule.walkRules(child => {
        if (child.selector === selector) media.push(rule.params);
      });
    });
    assert.deepEqual(media, [`(width >= ${width})`]);
  }
});
