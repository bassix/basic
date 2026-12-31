// Tests of the token pipeline (`yarn test:tools`): deterministic output, abort on an unfixable pairing, and the
// Tailwind contract of R-93-03 (only the generated variables exist), compiled through the real Tailwind PostCSS plugin.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

import { getSupportedBrowsers, transformSupportedBrowsersToTargets } from '@angular/build/private';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { compileString } from 'sass';

import { contrastRatio } from '../../libs/core/basics/contrast.ts';
import { tempBase } from '../temp-base.mjs';

import { generate } from './build.mjs';
import { validate } from './check.mjs';
import { darkMailContrastProblem, emailTokenProblem } from './email-rules.mjs';
import { emitEmail, pngSize } from './emit-email.mjs';
import { assertUnambiguousThemeNames } from './theme-names.mjs';

// Every folder a case creates in the temporary directory goes when the file ends, also when a case fails (#1895).
const made = [];
after(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })));

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const designDir = join(root, '..', 'design');
const generatedDir = join(root, 'libs', 'project', 'basics-generated');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
// the starter's own tokens: these tests assert the starter's themes, fonts and labels (issue 1126); the
// tokens.json of a build-out is checked for what it declares in 'the tokens.json of this checkout' below
const base = read(join(designDir, 'tokens.default.json'));
const checkout = read(join(designDir, 'tokens.json'));
const pairs = read(join(designDir, 'contrast-pairs.json'));
const { transform: minifyCss } = createRequire(import.meta.resolve('@angular/build'))('esbuild');

// Starter contract assertions compile starter values, independently of the build-out's generated Basics.
// Keep fixtures under frontend so Tailwind can resolve the workspace dependencies.
const tokenFixture = tokens => {
  const dir = mkdtempSync(join(root, 'tmp', 'tools-test', 'token-contract-'));
  made.push(dir);
  writeFileSync(join(dir, 'tokens.json'), JSON.stringify(tokens));
  for (const [file, content] of Object.entries(
    generate(read(join(dir, 'tokens.json')), pairs).files,
  )) {
    if (file.startsWith(`${generatedDir}/`)) writeFileSync(join(dir, basename(file)), content);
  }
  return dir;
};
mkdirSync(join(root, 'tmp', 'tools-test'), { recursive: true });
const starterDir = tokenFixture(base);

// Compiles `css` as if it were a component stylesheet next to the fixture's generated Basics.
const compile = (css, dir = starterDir) =>
  postcss([tailwind()])
    .process(`@reference "${join(dir, 'base.css')}";\n${css}`, { from: join(dir, 'component.css') })
    .then(result => result.css);

describe('the tokens.json of this checkout (the starter or a build-out)', () => {
  it('builds, every pairing passes in every declared theme and the default theme is declared', () => {
    const { resolved } = generate(checkout, pairs);

    assert.ok(checkout.themes.basic, 'basic is required');
    assert.equal(resolved.pairings.filter(p => !p.pass).length, 0);
  });
});

describe('generate', () => {
  it('keeps superscripts and subscripts inline with opposite alignment and no extra line height', async () => {
    const entry = fileOf(generate(base, pairs).files, 'base.css');
    const css = await compile(entry.slice(entry.indexOf('@layer base {')));
    const preflight = readFileSync(join(root, 'node_modules/tailwindcss/preflight.css'), 'utf8');
    const declarations = tag => {
      const values = {};
      postcss.parse(`${preflight}\n${css}`).walkRules(rule => {
        if (rule.selectors.includes(tag)) {
          rule.walkDecls(declaration => {
            values[declaration.prop] = declaration.value;
          });
        }
      });
      return values;
    };
    for (const [tag, alignment] of [
      ['sup', 'super'],
      ['sub', 'sub'],
    ]) {
      const values = declarations(tag);
      assert.equal(values['vertical-align'], alignment);
      assert.equal(values.position, 'static');
      assert.equal(values['line-height'], '0px');
    }
    const specimen = readFileSync(
      join(root, 'libs/core/pages-default/styleguide/typography/styleguide-typography.html'),
      'utf8',
    );
    assert.match(specimen, /<span>m<sup>2<\/sup>, H<sub>2<\/sub>O<\/span>/);
  });

  it('is byte-identical for two runs and reports the pairings', () => {
    const first = generate(base, pairs);
    const second = generate(base, pairs);

    assert.deepEqual(first.files, second.files);
    assert.equal(first.resolved.pairings.length, pairs.length * 2);
    assert.equal(first.resolved.pairings.filter(p => !p.pass).length, 0);

    for (const content of Object.values(first.files)) {
      assert.ok(content.endsWith('\n') && !content.endsWith('\n\n') && !content.includes('\r'));
    }
  });

  it('writes material-theme.scss with every Material system variable set to a --bx-* variable', () => {
    const { files } = generate(base, pairs);
    const [file, scss] = Object.entries(files).find(([name]) =>
      name.endsWith('material-theme.scss'),
    );

    assert.ok(file.includes('basics-generated'));
    assert.match(scss, /^\/\/ Generated by frontend\/tools\/tokens\/build\.mjs/);
    assert.match(scss, /@use '@angular\/material' as mat;/);
    assert.match(scss, /@include mat\.theme\(\(density: 0\)\);/);
    assert.match(scss, /@include mat\.theme-overrides\(\(/);
    assert.match(scss, / {4}surface-container-lowest: var\(--bx-surface-container-lowest\),/);
    assert.match(scss, / {4}body-large-size: var\(--bx-type-body-1-size\),/);
    assert.match(scss, / {4}corner-large: var\(--bx-radius-lg\),/);
    assert.doesNotMatch(scss, /#[0-9a-fA-F]{3,8}\b/);
  });

  it('expands the font aliases: heading and body get the stack of font.sans, mono its own', () => {
    const { files, resolved } = generate(base, pairs);
    const [, css] = Object.entries(files).find(([name]) => name.endsWith('tokens.css'));
    const stack = name => new RegExp(`--bx-font-${name}: ([^;]+);`).exec(css)[1];

    // the brand of tokens.json is the build-out's (issue 1021): the stacks start with the families it names
    const own = entry => entry.family ?? base.font[entry.use].family;

    assert.equal(
      stack('heading') === stack('body'),
      own(base.font.heading) === own(base.font.body),
    );
    assert.match(stack('heading'), new RegExp(`^"?${own(base.font.heading)}"?, `));
    assert.match(stack('body'), new RegExp(`^"?${own(base.font.body)}"?, `));
    assert.match(stack('mono'), new RegExp(`^"?${base.font.mono.family}"?, `));
    assert.doesNotMatch(stack('mono'), new RegExp(base.font.sans.family));
    assert.deepEqual(Object.keys(resolved.font).sort(), ['body', 'heading', 'mono']);
  });

  it('writes the dense scale of the admin area as --bx-dense-* variables in rem', () => {
    const { files } = generate(base, pairs);
    const [, css] = Object.entries(files).find(([name]) => name.endsWith('tokens.css'));

    assert.match(css, /--bx-dense-base-size: 0\.9375rem;/);
    assert.match(css, /--bx-dense-line-height: 1\.5;/);
    assert.match(css, /--bx-dense-h1-size: 2rem;/);
    assert.match(css, /--bx-dense-h1-weight: 600;/);
    assert.match(css, /--bx-dense-h1-tracking: -0\.01em;/);
    assert.match(css, /--bx-dense-eyebrow-size: 0\.6875rem;/);
    assert.match(css, /--bx-dense-eyebrow-tracking: 0\.12em;/);

    for (const name of Object.keys(base.type.scale.dense.styles)) {
      assert.match(css, new RegExp(`--bx-dense-${name}-line-height: 1\\.\\d+;`));
    }

    const [, utilities] = Object.entries(files).find(([name]) => name.endsWith('utilities.css'));

    assert.match(
      utilities,
      /@utility text-dense \{\n {2}font-family: var\(--bx-font-body\);\n {2}font-size: var\(--bx-dense-base-size\);/,
    );
    assert.match(
      utilities,
      /@utility text-dense-h1 \{\n {2}font-family: var\(--bx-font-heading\);\n {2}font-size: var\(--bx-dense-h1-size\);/,
    );
    assert.match(utilities, /@utility text-dense-mono \{\n {2}font-family: var\(--bx-font-mono\);/);
  });

  it('aborts when a role that Material needs is missing from the tokens', () => {
    const tokens = structuredClone(base);

    delete tokens.roles.light['surface-tint'];
    delete tokens.roles.dark['surface-tint'];

    assert.throws(() => generate(tokens, pairs), /Material needs the colour roles surface-tint/);
  });

  it('writes no date or time into the report', () => {
    const report = Object.entries(generate(base, pairs).files).find(([file]) =>
      file.endsWith('tokens.report.md'),
    );

    assert.doesNotMatch(report[1], /\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}/);
  });

  it('aborts when a pairing cannot be corrected', () => {
    const impossible = [
      ...pairs,
      { foreground: 'on-surface', background: 'surface', minRatio: 22, kind: 'text' },
    ];

    assert.throws(
      () => generate(base, impossible),
      /on-surface on surface \((light|dark)\) cannot reach 22:1, best achieved/,
    );
  });

  it('corrects a failing tone and marks it in the report without touching the input', () => {
    const tokens = structuredClone(base);

    tokens.roles.light['on-primary'] = { palette: 'primary', tone: 80 };

    const edited = JSON.stringify(tokens);

    const { files, resolved } = generate(tokens, pairs);
    const report = Object.entries(files).find(([file]) => file.endsWith('tokens.report.md'))[1];

    assert.equal(resolved.corrections.length, 1);
    assert.match(report, /\*\*90\*\* \(was 80\)/);
    assert.match(report, /\| Basic \| light \| `on-primary` \| 80 \| 90 \|/);
    assert.ok(report.includes(`## Basic\n\nPairings ${pairs.length * 2}, corrected 1, red 0.`));
    // the roles are shared by the themes, so every theme gets the same correction
    assert.ok(report.includes(`## Indigo\n\nPairings ${pairs.length * 2}, corrected 1, red 0.`));
    assert.ok(report.includes(`Themes 4, pairings ${pairs.length * 8}, corrected 4, red 0.`));
    assert.equal(JSON.stringify(tokens), edited);
  });
});

describe('optional build-out tokens (issues 1163, 1165)', () => {
  const cssOf = tokens => {
    const { files } = generate(tokens, pairs);

    return Object.entries(files).find(([file]) => file.endsWith('tokens.css'))[1];
  };
  const utilitiesOf = tokens =>
    Object.entries(generate(tokens, pairs).files).find(([file]) =>
      file.endsWith('utilities.css'),
    )[1];

  it('write the starter values while the keys are absent, exactly as when they are set to those values', () => {
    const explicit = structuredClone(base);

    explicit.button = {
      sm: { minHeight: 32, paddingX: 12 },
      md: { minHeight: 40, paddingX: 16 },
      lg: { minHeight: 48, paddingX: 24 },
    };
    explicit.layout.sectionGapMd = base.layout.sectionGap;

    const css = cssOf(base);

    assert.match(css, /--bx-button-md-min-height: 2\.5rem;\n {2}--bx-button-md-padding-x: 1rem;/);
    assert.match(css, /--bx-layout-section-gap-md: 5rem;/);
    assert.match(
      css,
      /--bx-layout-frame-width: none;\n {2}--bx-layout-frame-shadow: none;\n {2}--bx-layout-frame-fill: transparent;/,
    );
    assert.equal(cssOf(explicit), css);
    assert.equal(utilitiesOf(explicit), utilitiesOf(base));
  });

  it('emits the compact phone height in rem with an optional fallback and excludes preview offsets', () => {
    const tokens = structuredClone(base);
    delete tokens.layout.headerHeightPhoneCompact;
    assert.match(cssOf(tokens), /--bx-layout-header-height-phone-compact: 4rem;/);
    tokens.layout.headerHeightPhoneCompact = 72;
    tokens.breakpoints.sm = 720;
    const css = cssOf(tokens);
    assert.match(css, /--bx-layout-header-height-phone-compact: 4\.5rem;/);
    assert.match(
      css,
      /@media \(width < 45rem\) \{\n {2}:root:has\(bx-public-header\[data-bar="responsive"\]\[data-phone-height="compact"\]\)/,
    );
    assert.match(css, /--bx-layout-header-height: var\(--bx-layout-header-height-phone-compact\);/);
  });

  it('emits the stacked head cap in rem, falling back for older project files', () => {
    const tokens = structuredClone(base);
    delete tokens.layout.pageHeadMediaStackedMaxHeight;
    assert.match(cssOf(tokens), /--bx-layout-page-head-media-stacked-max-height: 18rem;/);
    assert.match(
      cssOf(tokens),
      /--spacing-page-head-stacked: var\(--bx-layout-page-head-media-stacked-max-height\);/,
    );
    tokens.layout.pageHeadMediaStackedMaxHeight = 320;
    assert.match(cssOf(tokens), /--bx-layout-page-head-media-stacked-max-height: 20rem;/);
  });

  it('provide the regular lead and the font-weight utilities without a token decision, and honour a lead style of the file', () => {
    const utilities = utilitiesOf(base);

    // step 0.5 of 16 px x 1.25 = 1.118rem, body face, regular weight, body line height, never smaller on a phone
    assert.match(
      utilities,
      /@utility text-lead \{\n {2}font-family: var\(--bx-font-body\);\n {2}font-size: 1\.118rem;[^}]*font-weight: 400;/,
    );
    assert.match(utilities, /@utility text-lead-m \{[^}]*font-size: 1\.118rem;/);

    for (const [name, weight] of Object.entries({
      regular: 400,
      medium: 500,
      semibold: 600,
      bold: 700,
    })) {
      assert.match(
        utilities,
        new RegExp(`@utility weight-${name} \\{\\n {2}font-weight: ${weight};\\n\\}`),
      );
    }

    const own = structuredClone(base);

    own.type.scale.display.styles.lead = { step: 1, weight: 300, line: 'body', letterSpacing: 0 };
    assert.match(
      utilitiesOf(own),
      /@utility text-lead \{[^}]*font-size: 1\.25rem;[^}]*font-weight: 300;/,
    );
  });

  it('set the button sizes, the frame, the section padding at md and a mobile step', () => {
    const tokens = structuredClone(base);

    tokens.button = { md: { minHeight: 44, paddingX: 20 } };
    tokens.layout.sectionGapMd = 16;
    tokens.layout.frame = { width: 1600, elevation: 'medium' };
    tokens.type.scale.display.styles['headline-5'].stepMobile = 0.7;

    const css = cssOf(tokens);

    assert.match(
      css,
      /--bx-button-md-min-height: 2\.75rem;\n {2}--bx-button-md-padding-x: 1\.25rem;/,
    );
    assert.match(css, /--bx-button-sm-min-height: 2rem;/);
    assert.match(css, /--bx-layout-section-gap-md: 4rem;/);
    assert.match(css, /--bx-layout-frame-width: 100rem;/);
    assert.match(
      css,
      /--bx-layout-frame-shadow: 0 6px 24px 0px color-mix\(in srgb, var\(--bx-shadow\) 12%, transparent\);/,
    );
    assert.match(css, /--bx-layout-frame-fill: var\(--bx-surface\);/);
    // 16 px x 1.25^0.7 = 18.7 px below md, where the mobile rule gives step 0.5 (17.9 px)
    assert.match(utilitiesOf(tokens), /@utility text-headline-5-m \{[^}]*font-size: 1\.1691rem;/);
    assert.match(utilitiesOf(base), /@utility text-headline-5-m \{[^}]*font-size: 1\.118rem;/);
  });

  it('replace the shadow role by a tinted colour of the theme in both schemes', () => {
    const tokens = structuredClone(base);

    tokens.themes.basic.shadow = { light: '#0b2239', dark: '#050b14' };

    const { resolved } = generate(tokens, pairs);

    assert.equal(resolved.schemes.light.shadow.hex, '#0b2239');
    assert.equal(resolved.schemes.dark.shadow.hex, '#050b14');
    assert.equal(generate(base, pairs).resolved.schemes.light.shadow.hex, '#000000');
  });

  it('resolve the band roles with AA contrast and fill them for a token file written before they existed', () => {
    const old = structuredClone(base);

    for (const scheme of ['light', 'dark']) {
      for (const role of Object.keys(old.roles[scheme]).filter(name => name.includes('band-'))) {
        delete old.roles[scheme][role];
      }
    }

    const historic = generate(old, pairs).resolved;
    const current = generate(base, pairs).resolved;
    for (const scheme of ['light', 'dark']) {
      // Existing band roles keep their defaults; the new end falls back to the historical band.
      const withoutEnd = roles =>
        Object.fromEntries(Object.entries(roles).filter(([name]) => name !== 'band-dark-end'));
      assert.deepEqual(withoutEnd(historic.schemes[scheme]), withoutEnd(current.schemes[scheme]));
      assert.deepEqual(
        historic.schemes[scheme]['band-dark-end'],
        historic.schemes[scheme]['band-dark'],
      );
    }
    // the shape of a build-out written before the roles: the check passes and the shared band pairs resolve
    // to the defaults
    assert.deepEqual(validate(old, pairs, read(join(designDir, 'tokens.schema.json'))), []);
    assert.equal(
      generate(old, pairs).resolved.schemes.light['band-dark'].hex,
      generate(base, pairs).resolved.schemes.light['band-dark'].hex,
    );

    const { resolved } = generate(base, pairs);
    const bands = resolved.pairings.filter(p => /band-/.test(p.foreground + p.background));

    assert.equal(bands.length, 20);
    assert.ok(bands.every(p => p.pass && p.ratio >= 4.5));
  });
});

describe('Tailwind theme namespace collisions (#216)', () => {
  for (const [left, right, utility] of [
    ['--spacing-statement', '--container-statement', 'w-statement'],
    ['--text-heading', '--color-heading', 'text-heading'],
    ['--font-heading', '--font-weight-heading', 'font-heading'],
    ['--shadow-low', '--color-low', 'shadow-low'],
    ['--inset-shadow-low', '--box-shadow-color-low', 'inset-shadow-low'],
    ['--background-image-brand', '--color-brand', 'bg-brand'],
  ]) {
    it(`rejects ${left} and ${right} in either emission order`, () => {
      for (const names of [
        [left, right],
        [right, left],
      ]) {
        assert.throws(
          () => assertUnambiguousThemeNames(names.map(name => `  ${name}: var(--fixture);`)),
          error =>
            error.message.includes(utility) &&
            error.message.includes(left) &&
            error.message.includes(right),
        );
      }
    });
  }

  it('allows shared suffixes that belong to different utility families and distinct suffixes', () => {
    assert.doesNotThrow(() =>
      assertUnambiguousThemeNames([
        '  --color-heading: red;',
        '  --font-heading: sans-serif;',
        '  --spacing-statement: 2rem;',
        '  --container-statement-text: 60ch;',
        '  --font-feature-settings-heading: normal;',
      ]),
    );
  });

  it('rejects a collision introduced by an emitted elevation name before returning generated files', () => {
    const tokens = structuredClone(base);

    tokens.elevation.heading = tokens.elevation.low;

    assert.throws(
      () => generate(tokens, pairs),
      /shadow-heading: --color-heading and --shadow-heading/,
    );
  });
});

describe('styleguide-data.json (issue #78)', () => {
  const dataOf = files =>
    JSON.parse(Object.entries(files).find(([file]) => file.endsWith('styleguide-data.json'))[1]);

  it('holds the four themes of tokens.json as presets, the default first, each with all pairings passing', () => {
    const { presets } = dataOf(generate(base, pairs).files);

    assert.deepEqual(
      presets.map(preset => preset.id),
      ['basic', 'indigo', 'terracotta', 'sunset'],
    );
    assert.deepEqual(
      presets.map(preset => preset.id),
      Object.keys(base.themes),
    );
    assert.equal(
      presets.some(preset => preset.id === 'default'),
      false,
    );

    for (const preset of presets) {
      assert.equal(preset.pairings.length, pairs.length * 2, preset.id);
      assert.equal(Object.keys(preset.schemes.light).length, Object.keys(base.roles.light).length);
    }

    assert.notEqual(presets[1].schemes.light.primary.hex, presets[0].schemes.light.primary.hex);
  });

  it('carries the breakpoints and the frame measures of tokens.json for the Basics page of the style guide', () => {
    const data = dataOf(generate(base, pairs).files);

    assert.deepEqual(data.breakpoints, base.breakpoints);
    assert.deepEqual(data.layout, {
      ...base.layout,
      breakpoints: { md: 768, lg: 1024 },
      gap: 32,
      scale: base.layout.scale,
    });
  });

  it('exports custom head layout measures consistently for managed Pages and the style guide', () => {
    const tokens = structuredClone(base);

    tokens.breakpoints.md = 1024;
    tokens.breakpoints.lg = 1440;
    tokens.space.unit = 6;
    tokens.layout.gutter = { min: 64, fluid: 4, max: 64 };

    const { files } = generate(tokens, pairs);
    const layout = JSON.parse(
      Object.entries(files).find(([file]) => file.endsWith('layout-tokens.json'))[1],
    );

    assert.deepEqual(layout, {
      pageWideWidth: 1088,
      gutter: { min: 64, fluid: 4, max: 64 },
      breakpoints: { md: 1024, lg: 1440 },
      gap: 48,
      scale: base.layout.scale,
    });
    assert.deepEqual(dataOf(files).layout, { ...tokens.layout, ...layout });
  });

  it('uses the contrast strings of the report for the default', () => {
    const { files } = generate(base, pairs);
    const report = Object.entries(files).find(([file]) => file.endsWith('tokens.report.md'))[1];

    for (const pair of dataOf(files).presets[0].pairings) {
      assert.ok(
        report.includes(
          `| \`${pair.foreground}\` | \`${pair.background}\` | ${pair.kind} | ${pair.minRatio}:1 | ${pair.ratio} | ${pair.exempt ? 'exempt (brand)' : 'pass'} |`,
        ),
        `${pair.foreground} on ${pair.background}`,
      );
    }
  });

  it('lists brand orange and brand blue on the background of every theme and scheme, orange exempt on light (R-21-54)', () => {
    const { themes, files } = generate(base, pairs);
    const report = Object.entries(files).find(([file]) => file.endsWith('tokens.report.md'))[1];

    for (const theme of themes) {
      for (const scheme of ['light', 'dark']) {
        const background = theme.schemes[scheme].background.hex;

        for (const colour of ['orange', 'blue']) {
          const value = contrastRatio(base.color.brand[colour], background);
          // an exemption only applies when the colour misses 3:1 (the brand of tokens.json is the
          // build-out's, issue 1021)
          const exempt = colour === 'orange' && scheme === 'light' && value < 3;
          const row = `| \`brand-${colour}\` | \`background\` | logo | 3:1 | ${(Math.floor(value * 100) / 100).toFixed(2)}:1 | ${exempt ? 'exempt (brand)' : 'pass'} |`;

          assert.ok(
            exempt || value >= 3,
            `${theme.theme} ${scheme} brand-${colour} is ${value.toFixed(2)}:1`,
          );
          assert.ok(report.includes(row), row);
        }
      }
    }

    const exemptThemes = themes.filter(
      theme => contrastRatio(base.color.brand.orange, theme.schemes.light.background.hex) < 3,
    );

    assert.equal(report.match(/\| exempt \(brand\) \|/g)?.length ?? 0, exemptThemes.length);
  });

  it('has no logo role or logo variable and keeps the brand colours of the original SVG, whatever the theme', () => {
    const { themes, files } = generate(base, pairs);
    const css = Object.entries(files).find(([file]) => file.endsWith('tokens.css'))[1];

    // the one logo token is the height in the page header (issue 425), never a colour
    assert.doesNotMatch(css.replace(/--(bx-layout-logo-height|spacing-logo)\b/g, ''), /logo/);

    for (const theme of themes) {
      for (const scheme of ['light', 'dark']) {
        assert.equal(
          Object.keys(theme.schemes[scheme]).filter(role => role.startsWith('logo')).length,
          0,
        );
      }

      assert.deepEqual(theme.color.brand, base.color.brand);
    }
  });

  it('aborts when a brand colour that is not exempt misses its ratio and reports it as exempt (brand) when listed', () => {
    const blue = change =>
      pairs.map(pair =>
        pair.foreground === 'brand-blue' ? { ...pair, minRatio: 4.2, ...change } : pair,
      );

    // the mechanism, on the starter's blue (a build-out's brand is its own, issue 1021): 3.67:1 to 3.9:1 on the light
    // backgrounds and more than 4.4:1 on the dark ones
    const starter = structuredClone(base);

    starter.color.brand.blue = '#0088CC';
    assert.throws(
      () => generate(starter, blue({})),
      /brand-blue on background \(light\) cannot reach 4\.2:1/,
    );

    const rows = generate(starter, blue({ exemptIn: ['light'] })).themes.flatMap(theme =>
      theme.pairings.filter(pair => pair.foreground === 'brand-blue'),
    );

    assert.equal(rows.length, 8);
    assert.ok(rows.every(row => row.pass));
    assert.deepEqual(
      rows.filter(row => row.exempt).map(row => row.scheme),
      ['light', 'light', 'light', 'light'],
    );
  });

  it('aborts the build when a theme cannot reach a contrast pair', () => {
    const tokens = structuredClone(base);

    tokens.themes.terracotta.link.dark = '#2a1a10';

    assert.throws(() => generate(tokens, pairs), /link on background \(dark\) cannot reach 4\.5:1/);
  });

  it('lists the palettes of a theme and keeps the state palettes shared', () => {
    const data = dataOf(generate(base, pairs).files);

    assert.deepEqual(Object.keys(data.presets[0].palettes), [
      'primary',
      'secondary',
      'tertiary',
      'neutral',
      'neutral-variant',
    ]);
    assert.deepEqual(Object.keys(data.palettes), ['error', 'info', 'success', 'warning']);
    assert.notDeepEqual(data.presets[1].palettes.neutral, data.presets[0].palettes.neutral);
  });

  it('is byte-identical for two runs', () => {
    const [first, second] = [generate(base, pairs), generate(base, pairs)].map(
      result =>
        Object.entries(result.files).find(([file]) => file.endsWith('styleguide-data.json'))[1],
    );

    assert.equal(first, second);
  });
});

describe('theme-swatches.json (issue #167)', () => {
  it('lists the primary and the secondary seed of every theme, the default first', () => {
    const { files, themes } = generate(base, pairs);
    const swatches = JSON.parse(
      Object.entries(files).find(([file]) => file.endsWith('theme-swatches.json'))[1],
    );

    assert.deepEqual(
      swatches.map(swatch => swatch.id),
      Object.keys(base.themes),
    );
    assert.equal(swatches[0].id, 'basic');

    swatches.forEach((swatch, index) => {
      assert.match(swatch.primary, /^#[0-9a-fA-F]{6}$/);
      assert.match(swatch.secondary, /^#[0-9a-fA-F]{6}$/);
      assert.equal(swatch.primary, themes[index].color.seed.primary);
      assert.equal(swatch.secondary, themes[index].color.seed.secondary);
    });
  });
});

// A build-out with one brand (issue 1099): `basic` is the brand, light and dark; the other three themes are
// not declared.
function oneBrand() {
  const tokens = structuredClone(base);

  tokens.themes = { basic: { ...tokens.themes.basic, name: 'Acme' } };

  return tokens;
}
const fileOf = (files, name) => Object.entries(files).find(([file]) => file.endsWith(name))[1];

describe('a build-out that declares one theme (issue 1099)', () => {
  it('builds that theme only: no CSS, swatch, preset or report section for an undeclared theme', () => {
    const { files, themes } = generate(oneBrand(), pairs);
    const css = fileOf(files, 'tokens.css');
    const everything = Object.values(files).join('\n');

    assert.deepEqual(
      themes.map(theme => theme.theme),
      ['basic'],
    );
    assert.equal(
      css.match(/^html\[data-theme="[a-z]+"\]\[data-scheme="(light|dark)"\] \{$/gm).length,
      2,
    );
    assert.deepEqual(
      JSON.parse(fileOf(files, 'theme-swatches.json')).map(swatch => swatch.id),
      ['basic'],
    );
    assert.deepEqual(
      JSON.parse(fileOf(files, 'styleguide-data.json')).presets.map(preset => preset.id),
      ['basic'],
    );
    assert.ok(
      fileOf(files, 'tokens.report.md').includes(
        `Themes 1, pairings ${pairs.length * 2}, corrected 0, red 0.`,
      ),
    );
    assert.doesNotMatch(everything, /indigo|terracotta|sunset|Indigo|Terracotta|Sunset/i);
  });

  it('keeps every guard: the declared theme fails the build when it cannot reach a contrast pair', () => {
    const tokens = oneBrand();

    tokens.themes.basic.link.dark = '#2a1a10';

    assert.throws(() => generate(tokens, pairs), /link on background \(dark\) cannot reach 4\.5:1/);
    assert.throws(
      () =>
        generate(oneBrand(), [
          ...pairs,
          { foreground: 'on-surface', background: 'surface', minRatio: 22, kind: 'text' },
        ]),
      /cannot reach 22:1/,
    );
  });

  it('leaves the starter as it is: four themes, the same default, no explicit accent font and no labels', () => {
    const { files, themes } = generate(base, pairs);
    const css = fileOf(files, 'tokens.css');

    assert.deepEqual(
      themes.map(theme => theme.theme),
      ['basic', 'indigo', 'terracotta', 'sunset'],
    );
    assert.equal(generate(base, pairs).resolved.font.accent, undefined);
    assert.match(css, /--font-accent: var\(--bx-font-accent\);/);
    assert.equal('brandLabels' in JSON.parse(fileOf(files, 'styleguide-data.json')), false);
  });
});

describe('the optional accent font (issue 1099)', () => {
  const withAccent = () => {
    const tokens = oneBrand();

    tokens.font.accent = {
      family: 'Caveat Variable',
      fallbacks: ['cursive'],
      source: 'Caveat (SIL OFL 1.1)',
    };

    return tokens;
  };

  it('becomes --bx-font-accent and the Tailwind utility font-accent, next to the three roles', async () => {
    const { files, resolved } = generate(withAccent(), pairs);
    const css = fileOf(files, 'tokens.css');

    assert.match(css, /--bx-font-accent: "Caveat Variable", cursive;/);
    assert.match(css, /--font-accent: var\(--bx-font-accent\);/);
    assert.deepEqual(Object.keys(resolved.font).sort(), ['accent', 'body', 'heading', 'mono']);

    // compiled against its own generated files: the checked-in set is the starter's and has no accent
    // (inside the frontend folder, so that tailwindcss resolves)
    const dir = mkdtempSync(join(root, 'libs', 'project', 'accent-'));

    try {
      for (const [file, content] of Object.entries(files)) {
        if (file.includes('basics-generated'))
          writeFileSync(join(dir, file.slice(file.lastIndexOf('/') + 1)), content);
      }

      const out = await postcss([tailwind()]).process(
        `@reference "${join(dir, 'base.css')}";\n.a { @apply font-accent; }`,
        { from: join(dir, 'component.css') },
      );

      assert.match(out.css, /font-family: var\(--bx-font-accent\)/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    assert.match(
      await compile('.a { @apply font-accent; }'),
      /font-family: var\(--bx-font-accent\)/,
    );
  });
});

describe('page frame token fallbacks', () => {
  it('uses each token file’s own dark band when the gradient end is absent', () => {
    const tokens = oneBrand();
    for (const scheme of ['light', 'dark']) {
      delete tokens.roles[scheme]['band-dark-end'];
      tokens.roles[scheme]['band-dark'] = { palette: 'primary', tone: scheme === 'light' ? 12 : 6 };
    }
    const schema = read(join(designDir, 'tokens.schema.json'));
    assert.deepEqual(validate(tokens, pairs, schema), []);
    const { resolved } = generate(tokens, pairs);
    for (const scheme of ['light', 'dark']) {
      assert.deepEqual(
        resolved.schemes[scheme]['band-dark-end'],
        resolved.schemes[scheme]['band-dark'],
      );
    }
  });

  it('emits an accent utility using the heading face without an accent declaration', () => {
    const tokens = oneBrand();
    delete tokens.font.accent;
    const css = fileOf(generate(tokens, pairs).files, 'tokens.css');
    const stack = name => new RegExp('--bx-font-' + name + ': ([^;]+);').exec(css)[1];
    assert.equal(stack('accent'), stack('heading'));
    assert.match(css, /--font-accent: var\(--bx-font-accent\);/);
  });
});

it('leaves 1 kB of build-out headroom in every core component stylesheet with starter tokens', async t => {
  // Use the starter independently of this checkout's build-out tokens; keep imports under frontend for resolution.
  const dir = mkdtempSync(join(root, 'libs/project/style-budget-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(generate(base, pairs).files)) {
    if (file.startsWith(`${generatedDir}/`)) writeFileSync(join(dir, basename(file)), content);
  }

  const core = join(root, 'libs/core');
  // Include features, pages and templates as well as reusable components; Basics are global, outside this budget.
  const stylesheets = readdirSync(core, { recursive: true })
    .filter(file => file.endsWith('.scss') && !file.startsWith('basics/'))
    .sort();
  assert.ok(stylesheets.length > 0, 'core component stylesheets must be discovered');
  const target = transformSupportedBrowsersToTargets(
    getSupportedBrowsers(root, { warn: message => t.diagnostic(message) }),
  );
  const overBudget = [];
  for (const file of stylesheets) {
    const path = join(core, file);
    // Resolve local Sass mixins, then replace references (including those imported by mixins) with starter Basics.
    const css = compileString(readFileSync(path, 'utf8'), { url: pathToFileURL(path) }).css.replace(
      /@reference[^;]+;/g,
      '',
    );
    const result = await postcss([tailwind({ optimize: false })]).process(
      `@reference "${join(dir, 'base.css')}";\n${css}`,
      { from: join(dir, 'component.css') },
    );
    // Match Angular's production CSS bundler, including browser fallbacks and flattened nesting for encapsulation.
    const minified = await minifyCss(result.css, {
      loader: 'css',
      minify: true,
      target,
      supported: { nesting: false },
    });
    const bytes = Buffer.byteLength(minified.code);
    t.diagnostic(`${file}: ${bytes} bytes (maximum 7000)`);
    if (bytes > 7000) overBudget.push(`${file}: ${bytes} bytes`);
  }
  assert.deepEqual(
    overBudget,
    [],
    `core component CSS exceeds 7000 bytes:\n${overBudget.join('\n')}`,
  );
});

it('keeps the scoped stylesheet splits registered after their base rules', () => {
  for (const [directory, name, ...suffixes] of [
    ['components/table', 'table', 'controls', 'cards'],
    ['components/contact-cta', 'contact-cta', 'closing'],
    ['components/navigation', 'navigation', 'menu'],
    ['contexts/content/admin/navigation', 'navigation', 'workspace'],
    ['contexts/blog/public', 'managed-page', 'listing'],
    ['templates/public-shell/public-header', 'public-header', 'layout'],
    ['templates/public-shell/operator-block', 'operator-block', 'columns'],
    ['templates/admin-layout', 'admin-nav', 'rail'],
    ['templates/admin-layout', 'admin-layout', 'header'],
  ]) {
    const component = readFileSync(join(root, 'libs/core', directory, `${name}.ts`), 'utf8');
    const files = /styleUrls:\s*\[([^\]]+)\]/.exec(component)?.[1].match(/'[^']+'/g);
    assert.deepEqual(
      files,
      [`'./${name}.scss'`, ...suffixes.map(suffix => `'./${name}-${suffix}.scss'`)],
      name,
    );
  }
});

it('loads scoped rich-text tables in both apps with alignment, wrapping and focus rules intact', async () => {
  for (const app of ['public', 'admin']) {
    const styles = readFileSync(join(root, `apps/${app}/src/styles.scss`), 'utf8');
    assert.match(
      styles,
      /rich-text-code'\);\s*@include meta\.load-css\('\.\.\/\.\.\/\.\.\/libs\/core\/basics\/rich-text-tables'\);/,
    );
  }
  const scss = readFileSync(join(root, 'libs/core/basics/_rich-text-tables.scss'), 'utf8');
  const expanded = compileString(scss).css;
  const selectors = [];
  postcss.parse(expanded).walkRules(rule => selectors.push(...rule.selectors));
  assert.deepEqual(selectors, [
    'bx-rich-text .body .table-scroll',
    'bx-rich-text .body table',
    'bx-rich-text .body table :is(th, td)',
    'bx-rich-text .body table :is(th, td)[align=left]',
    'bx-rich-text .body table :is(th, td)[align=center]',
    'bx-rich-text .body table :is(th, td)[align=right]',
    'bx-rich-text .body table :is(th, td) a',
    'bx-rich-text .body table :is(th, td) code',
    'bx-rich-text .body table th',
    'bx-rich-text .body table :is(th, td):first-child:nth-last-child(2)',
    'bx-rich-text .body table th a',
    'bx-rich-text .body table :is(th, td):first-child:nth-last-child(2) a',
  ]);
  const css = postcss.parse(await compile(expanded));
  const declarations = selector => {
    const values = {};
    css.walkRules(rule => {
      if (rule.selectors.includes(`bx-rich-text .body ${selector}`)) {
        rule.walkDecls(declaration => {
          values[declaration.prop] = declaration.value;
        });
      }
    });
    return values;
  };
  for (const alignment of ['left', 'center', 'right']) {
    assert.equal(declarations(`table :is(th, td)[align=${alignment}]`)['text-align'], alignment);
  }
  assert.equal(declarations('.table-scroll')['overflow-x'], 'auto');
  assert.equal(declarations('table :is(th, td) a')['overflow-wrap'], 'anywhere');
  assert.equal(declarations('table th a')['overflow-wrap'], 'break-word');
  assert.equal(
    declarations('table :is(th, td):first-child:nth-last-child(2) a')['overflow-wrap'],
    'break-word',
  );
  assert.equal(declarations('table :is(th, td) code')['white-space'], 'nowrap');
  assert.equal(declarations('table :is(th, td) code')['overflow-wrap'], 'normal');
  assert.equal(declarations('table :is(th, td)')['hyphens'], 'auto');
  assert.equal(
    declarations('table :is(th, td):first-child:nth-last-child(2)').width,
    'calc(2 / 5 * 100%)',
  );
  assert.match(css.toString(), /:focus-visible/);
});

it('loads scoped rich-text code styles in both apps with the same theme variable aliases', async () => {
  for (const app of ['public', 'admin']) {
    const styles = readFileSync(join(root, `apps/${app}/src/styles.scss`), 'utf8');
    assert.match(
      styles,
      /@include meta\.load-css\('\.\.\/\.\.\/\.\.\/libs\/core\/basics\/rich-text-code'\);/,
    );
  }
  const scss = readFileSync(join(root, 'libs/core/basics/_rich-text-code.scss'), 'utf8');
  const expanded = compileString(scss).css;
  postcss.parse(expanded).walkRules(rule => {
    assert.ok(
      rule.selectors.every(selector => selector.startsWith('bx-rich-text .body ')),
      rule.selector,
    );
  });
  const css = postcss.parse(await compile(expanded));
  const colors = new Map();
  css.walkRules(rule => {
    for (const selector of rule.selectors) {
      rule.walkDecls('color', declaration =>
        colors.set(selector.replace(/["']/g, ''), declaration.value),
      );
    }
  });
  for (const [role, selectors] of [
    ['code-primary', ['.hljs-keyword', '[class~=hljs-built_in]', '.hljs-selector-tag']],
    ['code-tertiary', ['.hljs-string', '.hljs-attr-value', '.hljs-addition']],
    [
      'code-secondary',
      ['.hljs-number', '.hljs-literal', '.hljs-variable', '.hljs-attr', '.hljs-property'],
    ],
    ['on-surface-variant', ['.hljs-comment']],
    ['on-surface', ['.hljs-title', '.hljs-function', '.hljs-class']],
    ['code-outline', ['.hljs-meta', '.hljs-doctag']],
    ['code-error', ['.hljs-deletion']],
  ]) {
    for (const selector of selectors) {
      assert.equal(colors.get(`bx-rich-text .body pre > code ${selector}`), `var(--bx-${role})`);
    }
  }
  const declarations = selector => {
    const values = {};
    css.walkRules(rule => {
      if (rule.selectors.includes(`bx-rich-text .body ${selector}`)) {
        rule.walkDecls(declaration => {
          values[declaration.prop] = declaration.value;
        });
      }
    });
    return values;
  };
  assert.equal(declarations('pre > code .hljs-comment')['font-style'], 'italic');
  assert.equal(declarations('pre > code .hljs-title')['font-weight'], '600');
  assert.equal(declarations('code')['font-family'], 'var(--bx-font-mono)');
  assert.equal(declarations('pre')['background-color'], 'var(--bx-surface-container-low)');
  assert.equal(declarations('pre code')['background-color'], 'transparent');
  assert.equal(declarations('.code-language').color, 'var(--bx-on-surface-variant)');
});

it('keeps the accent text face independent of the responsive type size', async () => {
  const scss = ['contact-cta.scss', 'contact-cta-closing.scss']
    .map(file =>
      readFileSync(join(root, 'libs/core/components/contact-cta', file), 'utf8').replace(
        /@reference[^;]+;/,
        '',
      ),
    )
    .join('\n');
  const css = await compile(compileString(scss).css);
  const faces = new Map();
  postcss.parse(css).walkRules(rule => {
    if (!rule.selector.endsWith('.accent span')) return;
    rule.walkDecls('font-family', declaration => {
      let parent = declaration.parent;
      let media = 'base';
      while (parent) {
        if (parent.type === 'atrule' && parent.name === 'media') media = parent.params;
        parent = parent.parent;
      }
      faces.set(media, declaration.value);
    });
  });
  assert.equal(faces.size, 1);
  assert.deepEqual([...new Set(faces.values())], ['var(--bx-font-accent)']);
});

it("guards today's Oklab dark page-head gradient and both responsive media layouts", async () => {
  const scss = ['page-head.scss', 'page-head-tone.scss']
    .map(file =>
      readFileSync(join(root, 'libs/core/components/page-head', file), 'utf8').replace(
        /@reference[^;]+;/,
        '',
      ),
    )
    .join('\n');
  const css = await compile(compileString(scss).css);
  assert.match(css, /--tw-gradient-position: 120deg in oklab/);
  assert.match(css, /background-image: linear-gradient\(var\(--tw-gradient-stops\)\)/);
  assert.match(css, /--tw-gradient-from: var\(--bx-band-dark\)/);
  assert.match(css, /--tw-gradient-to: var\(--bx-band-dark-end\)/);
  assert.match(css, /outline-color: var\(--bx-focus-ring\)/);
  assert.match(css, /@media \(width >= 48rem\)/);
  assert.match(css, /@media \(width < 64rem\)[\s\S]*data-media-breakpoint=lg/);
});

describe('labels of the brand slots (issue 1099)', () => {
  it('reach styleguide-data.json as brandLabels when tokens.json names them', () => {
    const tokens = oneBrand();

    tokens.color.brandLabels = { orange: 'Brand light blue', blue: 'Brand deep blue' };

    const data = JSON.parse(fileOf(generate(tokens, pairs).files, 'styleguide-data.json'));

    assert.deepEqual(data.brandLabels, { orange: 'Brand light blue', blue: 'Brand deep blue' });
    assert.deepEqual(data.brand, tokens.color.brand);
  });
});

describe('tokens.css of the themes (R-21-62)', () => {
  const css = () =>
    Object.entries(generate(base, pairs).files).find(([file]) => file.endsWith('tokens.css'))[1];
  const rule = (text, selector) => {
    const start = text.indexOf(`${selector} {\n`);

    assert.notEqual(start, -1, selector);

    return text.slice(start, text.indexOf('\n}', start));
  };

  it('emits the variables of all 8 theme and scheme combinations', () => {
    const text = css();

    for (const id of Object.keys(base.themes)) {
      for (const scheme of ['light', 'dark']) {
        const block = rule(text, `html[data-theme="${id}"][data-scheme="${scheme}"]`);

        assert.match(block, new RegExp(`color-scheme: ${scheme};`));
        assert.match(block, /--bx-primary: #[0-9a-f]{6};/);
        assert.match(block, /--bx-heading: #[0-9a-f]{6};/);
        assert.match(block, /--bx-link: #[0-9a-f]{6};/);
        assert.match(block, /--bx-texture-tint: #[0-9a-f]{6};/);
      }
    }

    assert.equal(
      text.match(/^html\[data-theme="[a-z]+"\]\[data-scheme="(light|dark)"\] \{$/gm).length,
      8,
    );
  });

  it('uses the exact background of the theme and keeps :root as the light Basic theme, without a dark class rule', () => {
    const text = css();

    assert.match(
      rule(text, 'html[data-theme="indigo"][data-scheme="dark"]'),
      /--bx-background: #11122b;/,
    );
    assert.match(
      rule(text, 'html[data-theme="sunset"][data-scheme="light"]'),
      /--bx-surface: #fff8f1;/,
    );

    const fallback = rule(text, ':root')
      .split('\n')
      .filter(line => line.startsWith('  --bx-') && !line.includes('palette'));
    const basic = rule(text, 'html[data-theme="basic"][data-scheme="light"]')
      .split('\n')
      .filter(line => line.startsWith('  --bx-'));
    const same = line => /^ {2}--bx-(background|surface|primary|link|heading): /.test(line);

    assert.deepEqual(fallback.filter(same), basic.filter(same));
    assert.doesNotMatch(text, /\.dark\b/);
  });

  it('writes the brand palettes for the default theme only and the consumed neutral palettes for every theme', () => {
    const text = css();

    assert.equal(text.match(/--bx-palette-primary-40:/g).length, 1);
    assert.doesNotMatch(
      rule(text, 'html[data-theme="indigo"][data-scheme="light"]'),
      /--bx-palette/,
    );

    for (const id of Object.keys(base.themes).slice(1)) {
      const block = rule(text, `html[data-theme="${id}"]`);

      assert.equal(block.match(/--bx-palette-neutral-\d+:/g).length, 101, id);
      assert.equal(block.match(/--bx-palette-neutral-variant-\d+:/g).length, 101, id);
      assert.doesNotMatch(block, /--bx-palette-(primary|secondary|tertiary|error)/);
    }
  });

  it('gives every theme the palette variables that Material and the utilities consume', () => {
    const { files, themes } = generate(base, pairs);
    const text = Object.entries(files).find(([file]) => file.endsWith('tokens.css'))[1];
    const scss = Object.entries(files).find(([file]) => file.endsWith('material-theme.scss'))[1];
    const consumed = [...scss.matchAll(/var\(--bx-(palette-[a-z-]+-\d+)\)/g)].map(m => m[1]);
    const basic = themes[0];

    assert.deepEqual(consumed.sort(), ['palette-neutral-10', 'palette-neutral-variant-20']);

    for (const tokens of themes) {
      const block =
        tokens === basic ? rule(text, ':root') : rule(text, `html[data-theme="${tokens.theme}"]`);

      for (const variable of consumed) {
        const [, name, tone] = /^palette-([a-z-]+)-(\d+)$/.exec(variable);
        const hex = tokens.palettes[name][Number(tone)];

        assert.ok(block.includes(`--bx-${variable}: ${hex};`), `${tokens.theme} ${variable}`);

        if (tokens.color.seed.neutral !== basic.color.seed.neutral) {
          assert.notEqual(
            hex,
            basic.palettes[name][Number(tone)],
            `${tokens.theme} ${variable} differs from Basic`,
          );
        }
      }
    }
  });

  it('stays below 25 kB gzipped', () => {
    assert.ok(gzipSync(css()).length < 25_000, `${gzipSync(css()).length} bytes`);
  });
});

describe('build.mjs', () => {
  it('writes files that its own --check accepts, twice in a row', () => {
    for (const args of [[], ['--check'], [], ['--check']]) {
      const result = spawnSync(
        process.execPath,
        [join(root, 'tools', 'tokens', 'build.mjs'), ...args],
        { encoding: 'utf8' },
      );

      assert.equal(result.status, 0, result.stderr);
    }
  });
});

describe('build.mjs validates the sources first', () => {
  const sandbox = edit => {
    const dir = mkdtempSync(join(tempBase(), 'tokens-'));

    made.push(dir);
    const design = join(dir, 'design');

    mkdirSync(design);

    for (const name of ['tokens.json', 'contrast-pairs.json', 'tokens.schema.json']) {
      cpSync(join(designDir, name), join(design, name));
    }

    writeFileSync(join(design, 'tokens.report.md'), 'untouched\n');
    edit(design);

    const result = spawnSync(
      process.execPath,
      [join(root, 'tools', 'tokens', 'build.mjs'), '--design', design, '--out', join(dir, 'out')],
      { encoding: 'utf8' },
    );

    return {
      result,
      report: readFileSync(join(design, 'tokens.report.md'), 'utf8'),
      out: join(dir, 'out'),
    };
  };
  const change = (design, name, edit) => {
    const file = join(design, name);

    writeFileSync(file, JSON.stringify(edit(JSON.parse(readFileSync(file, 'utf8')))));
  };

  it('builds a valid copy into the redirected folders', () => {
    const { result, report, out } = sandbox(() => {});

    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(report, 'untouched\n');
    assert.ok(existsSync(join(out, 'tokens.css')));
  });

  it('rejects a negative space.unit without writing anything', () => {
    const { result, report, out } = sandbox(design =>
      change(design, 'tokens.json', tokens => ({
        ...tokens,
        space: { ...tokens.space, unit: -4 },
      })),
    );

    assert.equal(result.status, 1);
    assert.match(result.stderr, /space\.unit/);
    assert.equal(report, 'untouched\n');
    assert.equal(existsSync(out), false);
  });

  it('rejects an empty pairing matrix without writing anything', () => {
    const { result, report, out } = sandbox(design =>
      change(design, 'contrast-pairs.json', () => []),
    );

    assert.equal(result.status, 1);
    assert.match(result.stderr, /required pair|minItems|fewer than/);
    assert.equal(report, 'untouched\n');
    assert.equal(existsSync(out), false);
  });

  it('rejects an ambiguous emitted theme name without creating outputs or replacing the report', () => {
    const { result, report, out } = sandbox(design => {
      change(design, 'tokens.json', tokens => ({
        ...tokens,
        elevation: { ...tokens.elevation, heading: tokens.elevation.low },
      }));
      // A build-out may extend the schema; the emitted Tailwind contract still applies.
      change(design, 'tokens.schema.json', schema => {
        schema.properties.elevation.properties.heading = { $ref: '#/$defs/elevationLevel' };

        return schema;
      });
    });

    assert.equal(result.status, 1, result.stdout);
    assert.match(
      result.stderr,
      /ambiguous Tailwind utility shadow-heading: --color-heading and --shadow-heading/,
    );
    assert.equal(report, 'untouched\n');
    assert.equal(existsSync(out), false);
  });
});

describe('e-mail token set (R-93-21, issue #86)', () => {
  const emit = tokens =>
    Object.entries(generate(tokens, pairs).files).find(([file]) =>
      file.endsWith('tokens.email.json'),
    );
  const email = () => emit(base);

  // the in-sync guarantee belongs to the checkout: its tokens.json against its committed tokens.email.json (issue 1132)
  it('is emitted as design/tokens.email.json from the tokens.json of this checkout, deterministic and committed in sync', () => {
    const [file, content] = emit(checkout);

    assert.ok(file.endsWith(join('design', 'tokens.email.json')));
    assert.equal(content, emit(checkout)[1]);
    assert.equal(content, readFileSync(file, 'utf8'));
  });

  it('derives the Outlook logo width from the PNG size of the effective logo: 240 for a 480 x 96 logo', () => {
    const header = (w, h) => {
      const buffer = Buffer.alloc(24);

      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
      buffer.writeUInt32BE(w, 16);
      buffer.writeUInt32BE(h, 20);

      return buffer;
    };
    const widthOf = size => JSON.parse(emitEmail(generate(base, pairs).resolved, size)).logoWidth;

    assert.deepEqual(pngSize(header(480, 96)), [480, 96]);
    assert.equal(pngSize(Buffer.from('nope')), null);
    assert.equal(widthOf(pngSize(header(480, 96))), 240);
    // the starter has no brand logo: its own file counts, 161 at 48 px high
    const starterLogo = join(
      root,
      'apps',
      'public',
      'public',
      'assets',
      'brand',
      'mail',
      'logo.png',
    );
    const effective = [
      join(generatedDir, 'brand', 'public', 'assets', 'brand', 'mail', 'logo.png'),
      starterLogo,
    ].find(existsSync);
    const [width, height] = pngSize(readFileSync(effective));

    assert.equal(JSON.parse(email()[1]).logoWidth, Math.round((width * 48) / height));
    assert.equal(widthOf(null), undefined);
  });

  // the generated mail logo of an SVG-only brand feeds the logoWidth token (needs vips, like the brand build)
  it('writes logoWidth from the mail logo the brand build generated for an SVG-only logo', {
    skip: spawnSync('vips', ['--version']).status !== 0 && 'vips is not installed',
  }, t => {
    const dir = mkdtempSync(join(tempBase(), 'tokens-logo-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const design = join(dir, 'design');
    const brand = join(dir, 'brand');
    const out = join(dir, 'out');

    mkdirSync(design);
    mkdirSync(join(brand, 'assets', 'header'), { recursive: true });

    // The synthetic SVG brand uses starter fonts, independently of a build-out's project fonts.
    writeFileSync(join(design, 'tokens.json'), JSON.stringify(base));
    for (const name of ['contrast-pairs.json', 'tokens.schema.json']) {
      cpSync(join(designDir, name), join(design, name));
    }

    writeFileSync(
      join(brand, 'assets', 'header', 'logo.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="140"><rect width="600" height="140" fill="#0b2239"/></svg>',
    );
    writeFileSync(
      join(brand, 'brand.json'),
      JSON.stringify({ logo: { full: { light: 'header/logo.svg', width: 600, height: 140 } } }),
    );

    const run = (tool, args) =>
      spawnSync(process.execPath, [join(root, 'tools', tool, 'build.mjs'), ...args], {
        encoding: 'utf8',
      });
    const brandRun = run('brand', ['--design', design, '--brand', brand, '--out', out]);

    assert.equal(brandRun.status, 0, brandRun.stderr);

    const tokensRun = run('tokens', ['--design', design, '--out', out]);

    assert.equal(tokensRun.status, 0, tokensRun.stderr);

    const [width, height] = pngSize(
      readFileSync(join(out, 'brand', 'public', 'assets', 'brand', 'mail', 'logo.png')),
    );

    assert.equal(height, 96);
    assert.equal(
      JSON.parse(readFileSync(join(design, 'tokens.email.json'), 'utf8')).logoWidth,
      Math.round((width * 48) / height),
    );
  });

  it('holds fixed values only: no variables, 6-digit hex colors, a system font stack', () => {
    const data = JSON.parse(email()[1]);

    assert.doesNotMatch(email()[1], /var\(/);
    assert.equal(data.width, 680);
    assert.equal(data.logoHeight, 48);
    assert.deepEqual(data.space, { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 });
    const dark = generate(base, pairs).resolved.schemes.dark;

    assert.deepEqual(
      data.colorsDark,
      Object.fromEntries(
        [
          'background',
          'surface-container-low',
          'surface-container',
          'on-surface',
          'on-surface-variant',
          'outline-variant',
        ].map(role => [role, dark[role].hex]),
      ),
    );
    assert.ok(Object.keys(data.colors).length >= 8);

    // mail-only contrast pairs: kept out of design/contrast-pairs.json so the website theme resolution is unchanged
    assert.equal(darkMailContrastProblem(data), null);
    assert.match(
      darkMailContrastProblem({
        colorsDark: {
          ...data.colorsDark,
          'on-surface-variant': data.colorsDark['surface-container'],
        },
      }) ?? '',
      /below 4\.5:1/,
    );

    for (const color of Object.values(data.colors)) {
      assert.match(color, /^#[0-9a-f]{6}$/);
    }

    assert.doesNotMatch(data.fontFamily, /Jost|system-ui/);
    assert.match(data.fontFamily, /sans-serif$/);
    assert.equal(data.type['body-1'].size, 16);
  });

  // drift guard: the mail runtime runs the same cases (OperatorMailFooterTemplatesTest), so the two copies
  // cannot diverge
  it('judges the shared cases of email-rules.cases.json like the mail runtime', () => {
    const { base: valid, cases } = read(join(root, 'tools', 'tokens', 'email-rules.cases.json'));

    for (const { name, valid: expected, set = {}, dropColours = [] } of cases) {
      const data = { ...structuredClone(valid), ...set };
      dropColours.forEach(role => delete data.colors[role]);

      assert.equal(emailTokenProblem(data) === null, expected, name);
    }
  });

  // one rule for build and runtime: the build refuses what MailMessageBuilder would reject at render time (issue 1137)
  it('refuses a font name or a radius that the mail runtime would reject, and does not write', () => {
    const font = structuredClone(base);
    font.font.sans.fallbacks = [
      ...font.font.sans.fallbacks.slice(0, -1),
      'Evil;}</style>',
      'sans-serif',
    ];
    const radius = structuredClone(base);
    radius.radius.md = 40;

    assert.throws(() => emit(font), /fontFamily/);
    assert.throws(() => emit(radius), /radius/);
  });
});

describe('brand colour tokens', () => {
  it('become --bx-brand-* variables and the Tailwind colours brand-orange and brand-blue', async () => {
    const { files } = generate(base, pairs);
    const tokensCss = Object.entries(files).find(([file]) => file.endsWith('tokens.css'))[1];
    const css = await compile('.a { @apply bg-brand-orange text-brand-blue; }');

    assert.match(tokensCss, new RegExp(`--bx-brand-orange: ${base.color.brand.orange};`));
    assert.match(tokensCss, new RegExp(`--bx-brand-blue: ${base.color.brand.blue};`));
    assert.match(tokensCss, /--color-brand-orange: var\(--bx-brand-orange\);/);
    assert.match(css, /background-color: var\(--bx-brand-orange\)/);
    assert.match(css, /color: var\(--bx-brand-blue\)/);
  });

  it('paint the logo: fill and stroke utilities read the brand variables, which no theme rule overrides (R-21-54)', async () => {
    const { files } = generate(base, pairs);
    const tokensCss = Object.entries(files).find(([file]) => file.endsWith('tokens.css'))[1];
    const css = await compile(
      '.a { @apply fill-brand-orange; } .b { @apply fill-brand-blue; } .c { @apply stroke-brand-blue; }',
    );

    assert.match(css, /fill: var\(--bx-brand-orange\)/);
    assert.match(css, /fill: var\(--bx-brand-blue\)/);
    assert.match(css, /stroke: var\(--bx-brand-blue\)/);
    assert.equal(tokensCss.match(/--bx-brand-(orange|blue):/g).length, 2);
  });

  it('are listed in styleguide-data.json', () => {
    const { files } = generate(base, pairs);
    const data = JSON.parse(
      Object.entries(files).find(([file]) => file.endsWith('styleguide-data.json'))[1],
    );

    assert.deepEqual(data.brand, base.color.brand);
  });
});

describe('Tailwind sees only the generated variables', () => {
  it('compiles customized project type, rhythm, radii and colour without asserting starter values (issue 2003)', async () => {
    const tokens = structuredClone(base);
    tokens.type.scale.display.styles['headline-1'].step = 5.451;
    tokens.type.scale.display.styles['body-1'].step = 0.75;
    tokens.space.scale.push(17);
    Object.assign(tokens.layout, {
      sectionGap: 17,
      sectionGapMobile: 8,
      sectionGapMd: 16,
      statementGap: 6,
      footerGap: 12,
      footerGapMobile: 4,
    });
    Object.assign(tokens.radius, { sm: 3, md: 10, lg: 22 });
    tokens.color.brand.orange = '#e95f00';
    const dir = tokenFixture(tokens);
    assert.deepEqual(
      validate(read(join(dir, 'tokens.json')), pairs, read(join(designDir, 'tokens.schema.json'))),
      [],
    );
    const emitted = readFileSync(join(dir, 'tokens.css'), 'utf8');
    for (const [name, value] of Object.entries({
      'layout-section-gap': '4.25rem',
      'layout-section-gap-mobile': '2rem',
      'layout-section-gap-md': '4rem',
      'layout-statement-gap': '1.5rem',
      'layout-footer-gap': '3rem',
      'layout-footer-gap-mobile': '1rem',
      'radius-sm': '0.1875rem',
      'radius-md': '0.625rem',
      'radius-lg': '1.375rem',
      'brand-orange': '#e95f00',
    })) {
      assert.ok(emitted.includes(`--bx-${name}: ${value};`), `${name}: ${value}`);
    }
    const css = postcss.parse(
      await compile(
        `
      .heading { @apply text-headline-1; } .body { @apply text-body-1; }
      .section { @apply py-section-mobile md:py-section-md lg:py-section; }
      .footer { @apply py-footer-mobile md:py-footer; }
      .statement { @apply gap-statement rounded-md bg-brand-orange; }
    `,
        dir,
      ),
    );
    const sizes = {};
    css.walkRules(rule =>
      rule.walkDecls('font-size', declaration => {
        sizes[rule.selector] = declaration.value;
      }),
    );
    assert.deepEqual(sizes, { '.heading': '3.3749rem', '.body': '1.1822rem' });
    const values = property => {
      const found = [];
      css.walkDecls(property, declaration => found.push(declaration.value));
      return found;
    };
    assert.deepEqual(values('padding-block'), [
      'var(--bx-layout-section-gap-mobile)',
      'var(--bx-layout-section-gap-md)',
      'var(--bx-layout-section-gap)',
      'var(--bx-layout-footer-gap-mobile)',
      'var(--bx-layout-footer-gap)',
    ]);
    assert.deepEqual(values('gap'), ['var(--bx-layout-statement-gap)']);
    assert.deepEqual(values('border-radius'), ['var(--bx-radius-md)']);
    assert.deepEqual(values('background-color'), ['var(--bx-brand-orange)']);
  });

  it('generates bg-primary, text-on-primary, font-heading, gap-4 and the palette colours from var(--bx-*)', async () => {
    const css = await compile(
      '.a { @apply bg-primary text-on-primary font-heading gap-4 bg-success-98 shadow-low text-headline-1 text-body-1-m z-header; }',
    );

    assert.match(css, /background-color: var\(--bx-primary\)/);
    assert.match(css, /color: var\(--bx-on-primary\)/);
    assert.match(css, /font-family: var\(--bx-font-heading\)/);
    assert.match(css, /gap: calc\(var\(--bx-space-unit\) \* 4\)/);
    assert.match(css, /background-color: var\(--bx-palette-success-98\)/);
    assert.match(css, /font-size: 3\.0518rem/);
  });

  it('generates text-heading and text-link from the theme roles', async () => {
    const css = await compile('.a { @apply text-heading; } .b { @apply text-link; }');

    assert.match(css, /color: var\(--bx-heading\)/);
    assert.match(css, /color: var\(--bx-link\)/);
  });

  it('writes the section paddings as layout variables and as py-section, py-section-mobile, py-footer and gap-statement', async () => {
    const css = readFileSync(join(generatedDir, 'tokens.css'), 'utf8');

    assert.doesNotMatch(css, /hero/);
    for (const [token, variable] of [
      ['sectionGap', 'section-gap'],
      ['sectionGapMobile', 'section-gap-mobile'],
      ['sectionGapMd', 'section-gap-md'],
      ['statementGap', 'statement-gap'],
      ['footerGap', 'footer-gap'],
      ['footerGapMobile', 'footer-gap-mobile'],
    ]) {
      const step = checkout.layout[token] ?? checkout.layout.sectionGap;
      const rem = Number(((step * checkout.space.unit) / 16).toFixed(4));
      assert.ok(css.includes(`--bx-layout-${variable}: ${rem}rem;`), token);
    }
    assert.doesNotMatch(css, /statement-min-height/);

    const utilities = await compile(
      '.a { @apply py-section-mobile md:py-section py-footer-mobile md:py-footer gap-statement; }',
      tokenFixture(checkout),
    );

    assert.match(utilities, /padding-block: var\(--bx-layout-section-gap-mobile\)/);
    assert.match(utilities, /padding-block: var\(--bx-layout-section-gap\)/);
    assert.match(utilities, /padding-block: var\(--bx-layout-footer-gap-mobile\)/);
    assert.match(utilities, /padding-block: var\(--bx-layout-footer-gap\)/);
    assert.match(utilities, /gap: var\(--bx-layout-statement-gap\)/);
  });

  it('compiles independent default and phone preview heights from layout tokens', async () => {
    const utilities = await compile(
      '.desktop { @apply h-header-default scroll-mt-header-offset; } .phone { @apply h-header-phone-compact; }',
    );
    assert.match(utilities, /height: var\(--bx-layout-header-height-default\)/);
    assert.match(
      utilities,
      /scroll-margin-top: calc\(var\(--bx-layout-header-height\) \+ var\(--bx-header-extra, 0px\)\)/,
    );
    assert.match(utilities, /height: var\(--bx-layout-header-height-phone-compact\)/);
  });

  it('writes the Contents bar height and offers h-contents-bar and scroll-mt-header-bar (header plus bar, R-22-24)', async () => {
    const css = readFileSync(join(generatedDir, 'tokens.css'), 'utf8');

    assert.ok(
      css.includes(
        `--bx-layout-contents-bar-height: ${checkout.layout.contentsBarHeight / 16}rem;`,
      ),
    );

    const utilities = await compile(
      '.a { @apply h-contents-bar scroll-mt-header-bar top-header-bar max-h-below-header; }',
      tokenFixture(checkout),
    );

    assert.match(utilities, /height: var\(--bx-layout-contents-bar-height\)/);
    assert.match(
      utilities,
      /scroll-margin-top: calc\(var\(--bx-layout-header-height\) \+ var\(--bx-header-extra, 0px\) \+ var\(--bx-layout-contents-bar-height\)\)/,
    );
    assert.match(
      utilities,
      /max-height: calc\(100dvh - var\(--bx-layout-header-height\) - var\(--bx-header-extra, 0px\)\)/,
    );
    assert.match(
      utilities,
      /top: calc\(var\(--bx-layout-header-height\) \+ var\(--bx-header-extra, 0px\) \+ var\(--bx-layout-contents-bar-height\)\)/,
    );
  });

  // #209: `max-w-statement` resolved to `--spacing-statement` (the 32 px gap), not to the text width
  it('limits a statement text by layout.statementWidth with max-w-statement-text, never by the statement gap', async () => {
    const css = await compile('.a { @apply max-w-statement-text; }');

    assert.match(css, /max-width: var\(--bx-layout-statement-width\)/);
    assert.doesNotMatch(css, /statement-gap/);
  });

  it('offers grid-cols-aside, top-sticky-offset and max-h-below-sticky-offset from layout.asideWidth and stickyGap (issue 409)', async () => {
    const [, css] = Object.entries(generate(base, pairs).files).find(([name]) =>
      name.endsWith('tokens.css'),
    );

    assert.match(css, /--bx-layout-aside-width: 15rem;/);
    assert.match(css, /--bx-layout-sticky-gap: 3rem;/);

    const utilities = await compile(
      '.a { @apply grid-cols-aside top-sticky-offset max-h-below-sticky-offset; }',
    );

    assert.match(
      utilities,
      /grid-template-columns: var\(--bx-layout-aside-width\) minmax\(0, 1fr\)/,
    );
    assert.match(
      utilities,
      /top: calc\(var\(--bx-layout-header-height\) \+ var\(--bx-header-extra, 0px\) \+ var\(--bx-layout-sticky-gap\)\)/,
    );
    assert.match(
      utilities,
      /max-height: calc\(100dvh - var\(--bx-layout-header-height\) - var\(--bx-header-extra, 0px\) - 2 \* var\(--bx-layout-sticky-gap\)\)/,
    );
  });

  it('keeps navigator columns at least the aside width and otherwise a quarter of the workspace', async () => {
    const [, css] = Object.entries(generate(base, pairs).files).find(([name]) =>
      name.endsWith('tokens.css'),
    );
    assert.match(
      css,
      /--grid-template-columns-navigator: max\(var\(--bx-layout-aside-width\), 25%\) minmax\(0, 1fr\);/,
    );
    const utilities = await compile(
      '.explorer { @apply grid grid-cols-1 lg:grid-cols-navigator; }',
    );
    assert.match(
      utilities,
      /grid-template-columns: max\(var\(--bx-layout-aside-width\), 25%\) minmax\(0, 1fr\)/,
    );
    assert.match(utilities, new RegExp(`width >= ${base.breakpoints.lg / 16}rem`));
  });

  it('emits side panels with local page formulas, scrollport overrides and split breakpoint prefixes', async () => {
    const emitted = fileOf(generate(base, pairs).files, 'utilities.css');
    assert.match(emitted, /@utility side-panel \{/);
    const css = postcss.parse(
      await compile(`
      .page { @apply side-panel; }
      .large { @apply lg:side-panel; }
      .wide { @apply xl:side-panel; }
      .frame { @apply side-panel-scrollport; }
      .dialog { @apply side-panel-dialog-scrollport; }
    `),
    );
    const rules = {};
    css.walkRules(rule => {
      rules[rule.selector] = rule;
    });
    const declarations = selector =>
      Object.fromEntries(
        rules[selector].nodes
          .filter(node => node.type === 'decl')
          .map(node => [node.prop, node.value]),
      );
    const panel = declarations('.page');
    const top =
      'calc(var(--bx-layout-header-height) + var(--bx-header-extra, 0px) + var(--bx-layout-sticky-gap))';
    const height =
      'calc(100dvh - var(--bx-layout-header-height) - var(--bx-header-extra, 0px) - 2 * var(--bx-layout-sticky-gap))';
    assert.deepEqual(panel, {
      '--spacing-sticky-offset': top,
      '--spacing-below-sticky-offset': height,
      position: 'sticky',
      'align-self': 'start',
      'min-width': '0',
      top: 'var(--bx-side-panel-top, var(--spacing-sticky-offset))',
      'max-height': 'var(--bx-side-panel-height, var(--spacing-below-sticky-offset))',
      'overflow-y': 'auto',
      'overscroll-behavior': 'contain',
    });
    for (const [selector, breakpoint] of [
      ['.large', 'lg'],
      ['.wide', 'xl'],
    ]) {
      const media = rules[selector].parent;
      assert.equal(media.name, 'media');
      assert.equal(media.params, `(width >= ${base.breakpoints[breakpoint] / 16}rem)`);
      assert.deepEqual(declarations(selector), panel);
    }
    assert.deepEqual(declarations('.frame'), {
      'container-type': 'size',
      '--bx-side-panel-top': 'var(--bx-layout-sticky-gap)',
      '--bx-side-panel-height': 'calc(100cqb - 2 * var(--bx-layout-sticky-gap))',
    });
    assert.deepEqual(declarations('.dialog'), {
      'container-type': 'size',
      '--bx-side-panel-top': 'calc(0 * var(--bx-space-unit))',
      '--bx-side-panel-height': '100cqb',
    });
  });

  it('compiles all screen panels at their split with one scroller and shared dialog-content clearance', async () => {
    const sources = [
      'components/dialog/dialog.scss',
      'contexts/media/admin/media/media-navigator.scss',
      'contexts/contact/admin/admin-contact-detail/admin-contact-detail.scss',
      'contexts/newsletter/admin/newsletter-campaign-editor.scss',
      'contexts/website/admin/operator/operator.scss',
    ];
    const scss = sources
      .map(path => readFileSync(join(root, 'libs/core', path), 'utf8'))
      .join('\n');
    assert.doesNotMatch(
      scss,
      /sticky-fits|(?:lg|xl):(?:sticky|top-sticky-offset|max-h-below-sticky-offset|overflow-y-auto)/,
    );
    const styles = sources
      .map((path, index) => {
        const css = compileString(readFileSync(join(root, 'libs/core', path), 'utf8'), {
          url: pathToFileURL(join(root, 'libs/core', path)),
        }).css;
        // Angular scopes these components separately; keep their host rules distinct in this compilation too.
        return index < 2 ? css : css.replaceAll(':host', `:host(.adopter-${index})`);
      })
      .join('\n');
    const compiled = await compile(styles.replace(/@reference[^;]+;/g, ''));
    const flattened = await minifyCss(compiled, { loader: 'css', supported: { nesting: false } });
    const css = postcss.parse(flattened.code);
    const declarations = (selector, media = false) => {
      const values = {};
      css.walkRules(selector, rule => {
        if ((rule.parent.type === 'atrule') !== media) return;
        rule.walkDecls(decl => {
          values[decl.prop] = decl.value;
        });
      });
      return values;
    };
    const fullscreen = ':host dialog[data-placement=fullscreen] > .panel > .scroll-region';
    const overrides = {
      'container-type': 'size',
      '--bx-side-panel-top': 'calc(0 * var(--bx-space-unit))',
      '--bx-side-panel-height': '100cqb',
    };
    assert.deepEqual(declarations(fullscreen), overrides);
    // Ordinary dialogs, headers and footers must never establish this size container or its offsets. An
    // inline-size container (the operator form and the lists measure their own width in rem) is another
    // thing than the size container of the full-screen dialog content, whose block size
    // the side panels read.
    css.walkDecls(decl => {
      if (decl.prop === 'container-type' && decl.value !== 'size') return;
      if (Object.hasOwn(overrides, decl.prop)) assert.equal(decl.parent.selector, fullscreen);
    });
    const scroll = declarations(':host .scroll-region');
    assert.equal(scroll.overflow, 'auto');
    assert.equal(scroll['min-height'], '0px');
    assert.ok(scroll.flex);
    assert.ok(scroll['padding-inline']);
    assert.ok(scroll['padding-block']);
    assert.equal(declarations(':host .body').overflow, undefined);
    assert.equal(declarations(':host footer')['flex-shrink'], '0');
    // Narrow titles must wrap email addresses without inserting misleading hyphens.
    assert.equal(declarations(':host header h2').hyphens, 'none');
    assert.equal(declarations(':host header h2')['overflow-wrap'], 'break-word');
    assert.equal(declarations(':host').display, 'contents');
    assert.equal(declarations(':host .navigator').position, undefined);
    assert.equal(declarations(':host .navigator')['max-height'], undefined);
    const panel = declarations(':host .navigator', true);
    assert.equal(panel.position, 'sticky');
    assert.equal(panel.top, 'var(--bx-side-panel-top, var(--spacing-sticky-offset))');
    assert.equal(
      panel['max-height'],
      'var(--bx-side-panel-height, var(--spacing-below-sticky-offset))',
    );
    assert.equal(panel['overflow-y'], 'auto');
    assert.equal(panel['overscroll-behavior'], 'contain');
    css.walkRules(':host .navigator', rule => {
      if (rule.nodes.some(node => node.prop === 'position')) {
        assert.equal(rule.parent.params, `(width >= ${base.breakpoints.lg / 16}rem)`);
      }
    });
    for (const [selector, split] of [
      [':host(.adopter-2) .details', `(width >= ${base.breakpoints.lg / 16}rem)`],
      [':host(.adopter-3) .inline-preview', `(width >= ${base.breakpoints.lg / 16}rem)`],
    ]) {
      const flowing = declarations(selector);
      for (const prop of ['position', 'top', 'max-height', 'overflow-y', 'overscroll-behavior']) {
        assert.equal(flowing[prop], undefined, `${selector} flows below its split: ${prop}`);
      }
      const bounded = declarations(selector, true);
      for (const prop of [
        'position',
        'align-self',
        'min-width',
        'top',
        'max-height',
        'overflow-y',
        'overscroll-behavior',
      ]) {
        assert.equal(bounded[prop], panel[prop], `${selector} shares the panel policy: ${prop}`);
      }
      css.walkRules(selector, rule => {
        if (rule.nodes.some(node => node.prop === 'position')) {
          assert.equal(rule.parent.params, split);
        }
      });
    }
    // Contact scrolls its grid item, never the card inside it.
    assert.equal(
      declarations(':host(.adopter-2) .details', true)['grid-column'],
      'span 4 / span 4',
    );
    for (const media of [false, true]) {
      const card = declarations(':host(.adopter-2) .contact-metadata', media);
      for (const prop of ['position', 'top', 'max-height', 'overflow', 'overflow-y']) {
        assert.equal(
          card[prop],
          undefined,
          `The inner Contact card has no scrolling policy: ${prop}`,
        );
      }
    }
    assert.equal(declarations(':host(.adopter-2) .contact-metadata').display, 'block');
    assert.equal(declarations(':host(.adopter-3) .inline-preview').display, 'none');
    assert.equal(declarations(':host(.adopter-3) .inline-preview', true).display, 'flex');
    assert.equal(
      declarations(':host(.adopter-3) .inline-preview', true)['grid-column'],
      'span 2 / span 2',
    );
    assert.equal(
      declarations(':host(.adopter-3) .inline-preview', true)['max-width'],
      'calc(var(--bx-space-unit) * 190)',
    );
    // Operator section links wrap above the form at every width.
    const sections = ':host(.adopter-4) .sections';
    const links = declarations(`${sections} ul`);
    assert.equal(links.display, 'flex');
    assert.equal(links['flex-wrap'], 'wrap');
    for (const media of [false, true]) {
      const nav = declarations(sections, media);
      for (const prop of ['position', 'top', 'max-height', 'overflow-y', 'width']) {
        assert.equal(nav[prop], undefined, `Operator navigation stays in flow: ${prop}`);
      }
    }
    assert.equal(declarations(':host .navigator-heading')['justify-content'], undefined);
    assert.equal(declarations(':host .navigator-heading').gap, 'calc(var(--bx-space-unit) * 2)');
    assert.equal(declarations(':host .navigator-content').display, 'none');
    assert.equal(declarations(':host .navigator-content.expanded').display, 'flex');
    assert.equal(declarations(':host .navigator-content', true).display, 'flex');
  });

  it('compiles fully visible sticky reference panels with a flowing narrow stage', async () => {
    const demo = readFileSync(
      join(root, 'libs/core/pages-default/styleguide/admin/styleguide-admin-panel.scss'),
      'utf8',
    );
    const compiled = await compile(compileString(demo).css.replace(/@reference[^;]+;/g, ''));
    const flattened = await minifyCss(compiled, { loader: 'css', supported: { nesting: false } });
    const demoRules = {};
    postcss.parse(flattened.code).walkRules(rule => {
      if (
        [
          ':host .panel-workspace',
          ':host .panel-workspace.narrow-workspace',
          ':host .panel-inspector',
          ':host .narrow-workspace .panel-inspector',
          ':host .panel-frame',
          ':host .panel-dialog',
          ':host .panel-dialog .dialog-body',
        ].includes(rule.selector)
      ) {
        demoRules[rule.selector] = rule;
      }
    });
    assert.equal(Object.keys(demoRules).length, 7);
    for (const rule of Object.values(demoRules)) {
      assert.equal(rule.parent.type, 'root');
    }
    const columns = selector =>
      demoRules[selector].nodes.find(node => node.prop === 'grid-template-columns').value;
    assert.equal(columns(':host .panel-workspace'), 'repeat(2, minmax(0, 1fr))');
    assert.equal(columns(':host .panel-workspace.narrow-workspace'), 'repeat(1, minmax(0, 1fr))');
    // Later declarations override the utility; overflow also resets overflow-y.
    const value = (selector, prop) =>
      demoRules[selector].nodes.findLast(
        node => node.prop === prop || (prop === 'overflow-y' && node.prop === 'overflow'),
      )?.value;
    assert.equal(value(':host .panel-inspector', 'position'), 'sticky');
    assert.equal(value(':host .narrow-workspace .panel-inspector', 'position'), 'static');
    for (const selector of [':host .panel-inspector', ':host .panel-dialog']) {
      assert.equal(value(selector, 'max-height'), 'none');
      assert.equal(value(selector, 'overflow'), 'visible');
    }
    for (const selector of Object.keys(demoRules)) {
      assert.equal(value(selector, 'height'), undefined);
      assert.equal(value(selector, 'container-type'), undefined);
      assert.equal(value(selector, '--bx-side-panel-top'), undefined);
      assert.equal(value(selector, '--bx-side-panel-height'), undefined);
      assert.notEqual(value(selector, 'overflow-y'), 'auto');
    }
  });

  it('keeps the tools of a header with a centred navigation in their own column (issue 2683)', async () => {
    assert.match(
      await compile('.bar { @apply grid grid-cols-header-center; }'),
      /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\) minmax\(max-content, 1fr\)/,
    );
  });

  it('offers grid-cols-page-index and max-w-aside for the section index beside the page column', async () => {
    const utilities = await compile('.a { @apply grid-cols-page-index max-w-aside; }');

    assert.match(
      utilities,
      /grid-template-columns: minmax\(0, 1fr\) min\(var\(--bx-layout-page-column-width\), 100%\) minmax\(0, 1fr\)/,
    );
    assert.match(utilities, /max-width: var\(--bx-layout-aside-width\)/);
  });

  it('sizes the logo of the page header from layout.logoHeight with h-logo (issue 425)', async () => {
    const [, css] = Object.entries(generate(base, pairs).files).find(([name]) =>
      name.endsWith('tokens.css'),
    );

    assert.match(css, /--bx-layout-logo-height: 1\.75rem;/);
    assert.match(await compile('.a { @apply h-logo; }'), /height: var\(--bx-layout-logo-height\)/);
  });

  it('takes the gap between a statement text and its illustration from layout.statementGap', () => {
    const changed = structuredClone(base);

    changed.layout.statementGap = 6;

    const [, css] = Object.entries(generate(changed, pairs).files).find(([name]) =>
      name.endsWith('tokens.css'),
    );

    assert.match(css, /--bx-layout-statement-gap: 1\.5rem;/);
    assert.match(css, /--spacing-statement: var\(--bx-layout-statement-gap\);/);
  });

  it('rejects Tailwind defaults of every namespace (colors, text, radius, shadow, container, blur, animate, ...)', async () => {
    const { error } = console;

    console.error = () => {}; // Tailwind logs every invalid candidate before it throws

    try {
      for (const utility of [
        'bg-blue-500',
        'text-lg',
        'rounded-xl',
        'shadow-md',
        'bg-white',
        'max-w-3xl',
        'blur-sm',
        'animate-spin',
        'inset-shadow-sm',
        'font-bold',
        'leading-tight',
        'tracking-wide',
        'ease-in',
        'drop-shadow-md',
      ]) {
        await assert.rejects(
          compile(`.b { @apply ${utility}; }`),
          /Cannot apply unknown utility class/,
          utility,
        );
      }
    } finally {
      console.error = error;
    }
  });

  it('keeps the dark variables on the attribute selector so that utilities follow the switch', () => {
    const css = readFileSync(join(generatedDir, 'tokens.css'), 'utf8');

    assert.match(css, /:root \{\n {2}color-scheme: light;/);
    assert.match(
      css,
      /html\[data-theme="basic"\]\[data-scheme="dark"\] \{\n {2}color-scheme: dark;/,
    );
    assert.doesNotMatch(css, /\.dark\b/);
    assert.match(css, /@theme inline \{/);
    assert.match(css, / {2}--\*: initial;/);
  });

  it('makes the dark: variant follow data-scheme on <html>, not a class', async () => {
    const base = readFileSync(join(generatedDir, 'base.css'), 'utf8');
    const css = await compile('.a { @apply bg-surface dark:bg-primary; }');

    assert.match(
      base,
      /@custom-variant dark \(&:where\(\[data-scheme="dark"\], \[data-scheme="dark"\] \*\)\);/,
    );
    assert.match(css, /\[data-scheme="dark"\]/);
    assert.doesNotMatch(css, /\.dark\b/);
  });
});

describe('texture and glass utilities (R-21-70 to R-21-72)', () => {
  const { files } = generate(base, pairs);
  const generated = suffix => Object.entries(files).find(([name]) => name.endsWith(suffix))[1];
  const utilities = generated('utilities.css');
  const block = name => new RegExp(`@utility ${name} \\{[\\s\\S]*?\\n\\}`).exec(utilities)[0];

  it('writes the opacities as variables that match the tokens and stay within the limits', () => {
    const css = generated('tokens.css');
    const value = name =>
      Number.parseFloat(new RegExp(`--bx-texture-${name}: ([\\d.]+)%;`).exec(css)[1]) / 100;

    assert.equal(value('glow-primary'), base.texture.glow.primary);
    assert.equal(value('glow-secondary'), base.texture.glow.secondary);
    assert.equal(value('grain-opacity'), base.texture.grain.opacity);
    assert.equal(value('grid-opacity'), base.texture.grid.opacity);
    assert.ok(value('glow-primary') <= 0.06 && value('glow-secondary') <= 0.06);
    assert.ok(value('grain-opacity') <= 0.03);
    assert.ok(value('grid-opacity') <= 0.02);
    assert.match(css, /--bx-glass-alpha: 72%;/);
  });

  it('makes bg-texture of a dot grid, a baked-in grain and two glows in the tint and the secondary role, without motion', () => {
    const texture = block('bg-texture');

    assert.match(
      texture,
      /radial-gradient\(circle, color-mix\(in srgb, var\(--bx-texture-tint\) var\(--bx-texture-grid-opacity\)/,
    );
    assert.match(texture, /var\(--bx-texture-tint\) var\(--bx-texture-glow-primary\)/);
    assert.match(texture, /var\(--bx-secondary\) var\(--bx-texture-glow-secondary\)/);
    assert.match(texture, /feTurbulence/);
    assert.match(texture, /opacity='0\.03'/);
    assert.doesNotMatch(texture, /animation|transition|@keyframes/);
    assert.doesNotMatch(texture, /\.(png|jpe?g|webp|gif)/);
  });

  it('keeps the grain a single small data URI', () => {
    const uri = /url\("(data:image\/svg\+xml,[^"]+)"\)/.exec(block('bg-texture'))[1];

    assert.ok(uri.length < 2048, `${uri.length} bytes`);
    assert.doesNotMatch(uri, /[<>#"]/);
  });

  it('makes glass solid by default, translucent with backdrop-filter and solid again under reduced transparency', () => {
    const glass = block('glass');
    const [solid, ...rest] = glass.split('@supports');
    const [supported, reduced] = rest
      .join('@supports')
      .split('@media (prefers-reduced-transparency: reduce)');

    assert.match(solid, /background-color: var\(--bx-glass\);/);
    assert.match(
      solid,
      /border-width: 1px;[\s\S]*border-style: solid;[\s\S]*border-color: var\(--bx-outline-variant\);/,
    );
    assert.match(solid, /box-shadow: var\(--bx-shadow-low\);/);
    assert.doesNotMatch(solid, /backdrop-filter/);
    assert.match(
      glass,
      /\(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/,
    );
    assert.match(
      supported,
      /background-color: color-mix\(in srgb, var\(--bx-glass\) var\(--bx-glass-alpha\), transparent\);/,
    );
    assert.match(
      supported,
      /backdrop-filter: blur\(var\(--bx-layout-header-blur\)\) saturate\(1\.2\);/,
    );
    assert.match(supported, /-webkit-backdrop-filter: blur/);
    assert.match(reduced, /background-color: var\(--bx-glass\);/);
    assert.match(reduced, /backdrop-filter: none;/);
    assert.doesNotMatch(glass, /no-preference/);
  });

  it('makes glass-solid the forced fallback', () => {
    const solid = block('glass-solid');

    assert.match(solid, /background-color: var\(--bx-glass\);/);
    assert.match(solid, /backdrop-filter: none;/);
    assert.doesNotMatch(solid, /@supports|color-mix/);
  });

  it('compiles through the Tailwind plugin, nested at-rules included', async () => {
    const css = await compile(
      '.a { @apply bg-texture; } .b { @apply glass; } .c { @apply glass-solid; }',
    );

    assert.match(css, /\.a \{[^}]*background-image: radial-gradient/);
    assert.match(css, /\.b \{[^}]*background-color: var\(--bx-glass\);[^}]*border-style: solid;/);
    assert.match(css, /@supports \(\(backdrop-filter: blur\(1px\)\) or/);
    assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
    assert.match(css, /\.c \{[^}]*backdrop-filter: none;/);
  });

  it('adds little to the generated CSS', () => {
    const surfaces = utilities.slice(utilities.indexOf('@utility bg-texture'));

    assert.ok(gzipSync(surfaces).length < 1_500, `${gzipSync(surfaces).length} bytes gzipped`);
  });
});

describe('no colour literal outside tokens.json and the generated files', () => {
  const hex = /#[0-9a-fA-F]{3,8}\b/;
  const sources = dir =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter(
        e => e.isFile() && /\.(ts|mjs|scss|html)$/.test(e.name) && !/\.(spec|test)\./.test(e.name),
      )
      .map(e => join(e.parentPath, e.name))
      .filter(file => !file.includes('basics-generated') && !file.includes('node_modules'));

  it('holds for apps, libs and the token tools', () => {
    const offenders = ['apps', 'libs', 'tools/tokens']
      .flatMap(dir => sources(join(root, dir)))
      .flatMap(file =>
        readFileSync(file, 'utf8')
          .split('\n')
          .flatMap((text, i) => (hex.test(text) ? [`${file}:${i + 1}: ${text.trim()}`] : [])),
      );

    assert.deepEqual(offenders, []);
  });
});

describe('the compact head cap follows the project breakpoints (#1429)', () => {
  const capQueries = async tokens => {
    const { files } = generate(tokens, pairs);
    const dir = mkdtempSync(join(root, 'libs', 'project', 'head-cap-'));

    try {
      for (const [file, content] of Object.entries(files)) {
        if (file.includes('basics-generated'))
          writeFileSync(join(dir, file.slice(file.lastIndexOf('/') + 1)), content);
      }

      const scss = readFileSync(
        join(root, 'libs/core/components/page-head/page-head-media.scss'),
        'utf8',
      ).replace(/@reference[^;]+;/, '');
      const out = await postcss([tailwind()]).process(
        `@reference "${join(dir, 'base.css')}";\n${compileString(scss).css}`,
        { from: join(dir, 'component.css') },
      );
      const queries = new Map();

      postcss.parse(out.css).walkAtRules('media', rule => {
        rule.walkRules(inner =>
          queries.set(inner.selector.includes('data-media-breakpoint') ? 'lg' : 'md', rule.params),
        );
      });

      return queries;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('uses the starter md and lg of tokens.json', async () => {
    const queries = await capQueries(structuredClone(base));

    assert.equal(queries.get('md'), `(width < ${base.breakpoints.md / 16}rem)`);
    assert.equal(queries.get('lg'), `(width < ${base.breakpoints.lg / 16}rem)`);
  });

  it('uses a project lg of 1440 and md of 900, not the starter values', async () => {
    const tokens = structuredClone(base);

    tokens.breakpoints.md = 900;
    tokens.breakpoints.lg = 1440;
    const queries = await capQueries(tokens);

    assert.equal(queries.get('md'), '(width < 56.25rem)');
    assert.equal(queries.get('lg'), '(width < 90rem)');
  });
});

describe('outbox stripe variant', () => {
  it('keeps stripes distinct and text, links and focus readable in light and dark', async () => {
    const source = ['table.scss', 'table-controls.scss']
      .map(file =>
        readFileSync(join(root, 'libs/core/components/table', file), 'utf8').replace(
          '@reference "#basic.css";',
          '',
        ),
      )
      .join('\n');
    const css = await compile(compileString(source).css);
    assert.match(css, /data-striped[^{}]*nth-child\(even\)/);
    assert.match(css, /focus-within/);
    assert.match(css, /:hover/);
    const { themes } = generate(checkout, pairs);
    for (const theme of themes) {
      for (const scheme of ['light', 'dark']) {
        const roles = theme.schemes[scheme];
        assert.notEqual(roles.surface.hex, roles['surface-container'].hex);
        assert.notEqual(roles['surface-container'].hex, roles['surface-container-high'].hex);
        for (const background of ['surface-container', 'surface-container-high']) {
          for (const foreground of ['on-surface', 'on-surface-variant', 'primary', 'focus-ring']) {
            assert.ok(
              contrastRatio(roles[foreground].hex, roles[background].hex) >=
                (foreground === 'focus-ring' ? 3 : 4.5),
              `${theme.theme} ${scheme} ${foreground} on ${background}`,
            );
          }
        }
      }
    }
  });
});
