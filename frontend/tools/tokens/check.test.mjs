// Tests of the design source check (`yarn test:tools`): the real files pass, deliberately broken ones fail.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { tempBase } from '../temp-base.mjs';

import { validate } from './check.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// Every folder a case creates goes when the file ends, also when a case fails (#1895).
const made = [];
after(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })));
const designDir = join(here, '..', '..', '..', 'design');
const read = name => JSON.parse(readFileSync(join(designDir, name), 'utf8'));
const schema = read('tokens.schema.json');
const fresh = () => ({ tokens: read('tokens.default.json'), pairs: read('contrast-pairs.json') });
const errorsOf = ({ tokens, pairs }) => validate(tokens, pairs, schema);

describe('design sources', () => {
  it('pass for the real files', () => {
    assert.deepEqual(errorsOf(fresh()), []);
  });

  it('accept the optional build-out tokens and refuse a wrong one (issues 1163, 1165)', () => {
    const data = fresh();

    data.tokens.button = { md: { minHeight: 44, paddingX: 20 } };
    data.tokens.themes.basic.shadow = { light: '#0b2239', dark: '#000000' };
    data.tokens.layout.frame = { width: 1600, elevation: 'medium' };
    data.tokens.layout.sectionGapMd = 16;
    data.tokens.type.scale.display.styles['headline-5'].stepMobile = 0.7;
    assert.deepEqual(errorsOf(data), []);

    data.tokens.layout.sectionGapMd = 15;
    assert.match(errorsOf(data).join('\n'), /layout\.sectionGapMd: must be a step of space\.scale/);

    data.tokens.layout.frame.elevation = 'huge';
    data.tokens.button.md.minHeight = 10;
    assert.match(
      errorsOf(data).join('\n'),
      /layout\.frame\.elevation: must be one of low, medium, high/,
    );
    assert.match(errorsOf(data).join('\n'), /button\.md\.minHeight: must be >= 24/);
  });

  it('contain every group of R-93-01 and the layout tokens of R-93-08', () => {
    const { tokens } = fresh();

    for (const group of [
      'color',
      'font',
      'type',
      'space',
      'radius',
      'elevation',
      'motion',
      'breakpoints',
      'z',
      'layout',
    ]) {
      assert.ok(group in tokens, group);
    }

    assert.deepEqual(Object.keys(tokens.layout).sort(), [
      'admin',
      'asideWidth',
      'contentMaxWidth',
      'contentMaxWidthLarge',
      'contentsBarHeight',
      'footerGap',
      'footerGapMobile',
      'gutter',
      'headerBlur',
      'headerHeight',
      'headerHeightPhoneCompact',
      'logoHeight',
      'pageColumnWidth',
      'pageHeadMediaStackedMaxHeight',
      'pageWideWidth',
      'readingMeasure',
      'readingWidth',
      'scale',
      'sectionGap',
      'sectionGapMobile',
      'statementGap',
      'statementWidth',
      'stickyGap',
    ]);
    assert.deepEqual(Object.keys(tokens.type.scale).sort(), ['dense', 'display']);
  });

  it('define the same roles for light and dark', () => {
    const { tokens } = fresh();

    assert.deepEqual(Object.keys(tokens.roles.light).sort(), Object.keys(tokens.roles.dark).sort());
  });
});

// A build-out rebrands design/tokens.json (R-41-01): the check validates structure and cross references of whatever
// brand the file defines, it pins none. The starter's own brand is pinned on tokens.default.json only (issue 1021).
const mergeInto = (target, patch) => {
  for (const [key, value] of Object.entries(patch)) {
    if (key.startsWith('$')) continue;
    // a font entry (it has a family) replaces the old one, other objects merge
    target[key] =
      value && typeof value === 'object' && !Array.isArray(value) && !('family' in value)
        ? mergeInto(target[key] ?? {}, value)
        : value;
  }

  return target;
};
const secondBrand = () => ({
  tokens: mergeInto(
    read('tokens.default.json'),
    JSON.parse(readFileSync(join(here, 'fixtures', 'second-brand.json'), 'utf8')),
  ),
  pairs: read('contrast-pairs.json'),
});

describe('brand colours of tokens.json', () => {
  it('are the starter brand #FF7900 and #0088CC in tokens.default.json, equal to its primary and secondary seeds', () => {
    const { color } = read('tokens.default.json');

    assert.deepEqual(color.brand, { orange: '#FF7900', blue: '#0088CC' });
    assert.equal(color.seed.primary, color.brand.orange);
    assert.equal(color.seed.secondary, color.brand.blue);
    assert.deepEqual(
      errorsOf({ tokens: read('tokens.default.json'), pairs: read('contrast-pairs.json') }),
      [],
    );
  });

  it('may be any valid colours: a second brand (navy primary, blue secondary, Lexend and Inter) passes', () => {
    const data = secondBrand();

    assert.equal(data.tokens.color.seed.primary, '#0b2239');
    assert.notEqual(data.tokens.color.seed.primary, data.tokens.color.brand.orange);
    assert.equal(data.tokens.font.heading.family, 'Lexend Variable');
    assert.deepEqual(errorsOf(data), []);
  });

  it('need logo colours that differ from a dark seed: brand = seed navy fails the logo contrast, so the seed rule is gone', () => {
    const data = secondBrand();

    assert.notEqual(data.tokens.color.brand.orange, data.tokens.color.seed.primary);
    assert.deepEqual(data.tokens.color.brand, { orange: '#c2410c', blue: '#2f6fd0' });
  });

  it('still fail the check when a seed of the second brand is not a colour or drifts from the basic theme', () => {
    const bad = secondBrand();

    bad.tokens.color.seed.primary = 'navy';
    assert.match(errorsOf(bad).join('\n'), /color\.seed\.primary: value does not match/);

    const drift = secondBrand();

    drift.tokens.color.seed.secondary = '#112233';
    assert.match(
      errorsOf(drift).join('\n'),
      /color\.seed\.secondary must equal themes\.basic\.seeds\.secondary/,
    );
  });

  it('may carry labels for the two slots; an unknown slot or an empty label is rejected (issue 1099)', () => {
    const data = fresh();

    data.tokens.color.brandLabels = { orange: 'Brand light blue', blue: 'Brand deep blue' };
    assert.deepEqual(errorsOf(data), []);

    data.tokens.color.brandLabels = { orange: '', green: 'Green' };
    assert.match(
      errorsOf(data).join('\n'),
      /brandLabels\.orange: must NOT have fewer than 1 characters/,
    );
    assert.match(errorsOf(data).join('\n'), /brandLabels: unknown property "green"/);
  });

  it('are rejected with a bad hex or an unknown name', () => {
    const data = fresh();

    data.tokens.color.brand.orange = 'orange';
    data.tokens.color.brand.green = '#00ff00';
    assert.match(errorsOf(data).join('\n'), /brand\.orange: value does not match/);
    assert.match(errorsOf(data).join('\n'), /unknown property "green"/);
  });
});

describe('themes of tokens.json (R-21-60 to R-21-62)', () => {
  it('are basic, indigo, terracotta and sunset in the starter; color.presets is gone', () => {
    const data = fresh();

    assert.deepEqual(Object.keys(data.tokens.themes), ['basic', 'indigo', 'terracotta', 'sunset']);
    assert.equal('presets' in data.tokens.color, false);
    assert.deepEqual(errorsOf(data), []);

    data.tokens.color.presets = { forest: data.tokens.themes.basic.seeds };
    assert.match(errorsOf(data).join('\n'), /color: unknown property "presets"/);
  });

  it('fail with a missing, an unknown or an incomplete theme', () => {
    const cases = [
      [data => delete data.tokens.themes.basic, /themes: missing property "basic"/],
      [
        data => (data.tokens.themes.forest = data.tokens.themes.basic),
        /themes: unknown property "forest"/,
      ],
      [
        data => delete data.tokens.themes.indigo.seeds.tertiary,
        /themes\.indigo\.seeds: missing property "tertiary"/,
      ],
      [data => delete data.tokens.themes.indigo.link, /themes\.indigo: missing property "link"/],
      [
        data => delete data.tokens.themes.terracotta.surface.dark,
        /themes\.terracotta\.surface: missing property "dark"/,
      ],
      [
        data => (data.tokens.themes.sunset.logo = { primary: data.tokens.themes.sunset.surface }),
        /themes\.sunset: unknown property "logo"/,
      ],
      [
        data => delete data.tokens.themes.basic.texture,
        /themes\.basic: missing property "texture"/,
      ],
    ];

    for (const [edit, pattern] of cases) {
      const data = fresh();

      edit(data);
      assert.match(errorsOf(data).join('\n'), pattern);
    }
  });

  it('may be declared down to basic alone: a build-out keeps its one brand and drops the other three (issue 1099)', () => {
    const one = fresh();

    for (const id of ['indigo', 'terracotta', 'sunset']) {
      delete one.tokens.themes[id];
    }

    assert.deepEqual(errorsOf(one), []);

    // the declared theme is still checked in full
    delete one.tokens.themes.basic.link;
    assert.match(errorsOf(one).join('\n'), /themes\.basic: missing property "link"/);
  });

  it('fail when a default seed drifts from the seeds of the basic theme', () => {
    for (const name of ['primary', 'secondary', 'tertiary', 'neutral']) {
      const data = fresh();

      data.tokens.themes.basic.seeds[name] = '#123456';
      assert.match(
        errorsOf(data).join('\n'),
        new RegExp(`color\\.seed\\.${name} must equal themes\\.basic\\.seeds\\.${name}`),
      );
    }
  });

  it('define fixed roles for the surface, heading and link in both schemes, offsets for the other surfaces, no logo role (R-21-54)', () => {
    const { tokens } = fresh();

    for (const scheme of ['light', 'dark']) {
      const roles = tokens.roles[scheme];

      assert.deepEqual(roles.background, { fixed: 'surface' });
      assert.deepEqual(roles.surface, { fixed: 'surface' });
      assert.deepEqual(roles.heading, { fixed: 'heading' });
      assert.deepEqual(roles.link, { fixed: 'link' });
      assert.deepEqual(
        Object.keys(roles).filter(name => name.startsWith('logo')),
        [],
      );
      assert.deepEqual(roles['texture-tint'], { fixed: 'texture.tint' });
      assert.equal(roles['surface-container-low'].palette, 'surface');
      assert.equal(typeof roles['surface-container-low'].offset, 'number');
    }
  });

  it('fail on a fixed role that names no colour of the theme, an offset out of range or a mixed role', () => {
    const cases = [
      [
        data => (data.tokens.roles.light.link = { fixed: 'nothing' }),
        /roles\.light\.link\.fixed: must be one of/,
      ],
      [
        data => (data.tokens.roles.dark['surface-container'].offset = 120),
        /roles\.dark\.surface-container\.offset: must be <= 100/,
      ],
      [
        data => (data.tokens.roles.dark.heading = { fixed: 'heading', tone: 4 }),
        /roles\.dark\.heading/,
      ],
      [
        data => delete data.tokens.roles.light['texture-tint'],
        /roles\.light: missing property "texture-tint"/,
      ],
    ];

    for (const [edit, pattern] of cases) {
      const data = fresh();

      edit(data);
      assert.match(errorsOf(data).join('\n'), pattern);
    }
  });

  it('require the heading and link pairs on the background and the first container', () => {
    for (const [foreground, background] of [
      ['heading', 'background'],
      ['heading', 'surface-container-low'],
      ['link', 'background'],
      ['link', 'surface-container-low'],
    ]) {
      const data = fresh();

      data.pairs = data.pairs.filter(
        p => !(p.foreground === foreground && p.background === background),
      );
      assert.match(
        errorsOf(data).join('\n'),
        new RegExp(`required pair ${foreground} on ${background} \\(4\\.5:1\\) is missing`),
      );
    }
  });
});

describe('broken tokens.json', () => {
  it('fails on a missing group', () => {
    const data = fresh();

    delete data.tokens.motion;
    assert.match(errorsOf(data).join('\n'), /tokens\.json \(root\): missing property "motion"/);
  });

  it('fails on a missing layout token', () => {
    const data = fresh();

    delete data.tokens.layout.readingWidth;
    assert.match(errorsOf(data).join('\n'), /layout: missing property "readingWidth"/);
  });

  it('fails on a malformed hex value', () => {
    for (const bad of ['#12345', '#12345g', '1d4ed8', '#1d4', 'blue']) {
      const data = fresh();

      data.tokens.color.seed.primary = bad;
      assert.match(errorsOf(data).join('\n'), /color\.seed\.primary: value does not match/, bad);
    }
  });

  it('fails on a typo in a group name', () => {
    const data = fresh();

    data.tokens.radiuss = data.tokens.radius;
    delete data.tokens.radius;

    const message = errorsOf(data).join('\n');

    assert.match(message, /unknown property "radiuss"/);
    assert.match(message, /missing property "radius"/);
  });

  it('fails when a role is missing in dark only', () => {
    const data = fresh();

    delete data.tokens.roles.dark['tertiary-container'];
    assert.match(errorsOf(data).join('\n'), /roles\.dark: missing property "tertiary-container"/);
  });

  it('fails on an unknown role, palette or tone out of range', () => {
    const unknownRole = fresh();
    const unknownPalette = fresh();
    const badTone = fresh();

    unknownRole.tokens.roles.light['primary-glow'] = { palette: 'primary', tone: 90 };
    unknownPalette.tokens.roles.light.primary.palette = 'pink';
    badTone.tokens.roles.dark['on-surface'].tone = 101;
    assert.match(errorsOf(unknownRole).join('\n'), /unknown property "primary-glow"/);
    assert.match(
      errorsOf(unknownPalette).join('\n'),
      /roles\.light\.primary\.palette: must be one of/,
    );
    assert.match(errorsOf(badTone).join('\n'), /roles\.dark\.on-surface\.tone: must be <= 100/);
  });

  it('fails when a motion value breaks principle 5', () => {
    const data = fresh();

    data.tokens.motion.duration.base = 400;
    assert.match(errorsOf(data).join('\n'), /motion\.duration\.base: must be <= 200/);
  });

  it('fails when a section or footer padding or the sticky gap is not a step of space.scale', () => {
    for (const name of [
      'sectionGap',
      'sectionGapMobile',
      'statementGap',
      'footerGap',
      'footerGapMobile',
      'stickyGap',
    ]) {
      const data = fresh();

      data.tokens.layout[name] = 7;
      assert.match(
        errorsOf(data).join('\n'),
        new RegExp(`layout\\.${name}: must be a step of space\\.scale`),
      );
    }
  });

  it('accepts every step of space.scale as a section padding', () => {
    const data = fresh();

    data.tokens.layout.sectionGap = 24;
    data.tokens.layout.footerGapMobile = 1;
    assert.deepEqual(errorsOf(data), []);
  });

  it('fails when the logo is not lower than the header (issue 425)', () => {
    const data = fresh();

    data.tokens.layout.logoHeight = data.tokens.layout.headerHeight;
    assert.match(
      errorsOf(data).join('\n'),
      /layout\.logoHeight: must be below layout\.headerHeight/,
    );
  });

  it('fails when a padding is below 1', () => {
    const data = fresh();

    data.tokens.layout.sectionGapMobile = 0;
    assert.match(errorsOf(data).join('\n'), /layout\.sectionGapMobile: must be >= 1/);
  });
});

describe('broken contrast-pairs.json', () => {
  it('fails on a role that does not exist', () => {
    const data = fresh();

    data.pairs.push({
      foreground: 'on-nothing',
      background: 'surface',
      minRatio: 4.5,
      kind: 'text',
    });

    const message = errorsOf(data).join('\n');

    assert.match(message, /role "on-nothing" does not exist in tokens\.json roles\.light/);
    assert.match(message, /role "on-nothing" does not exist in tokens\.json roles\.dark/);
  });

  it('does not accept inherited object properties as role names', () => {
    const data = fresh();

    data.pairs.push({
      foreground: 'constructor',
      background: 'surface',
      minRatio: 4.5,
      kind: 'text',
    });

    assert.match(
      errorsOf(data).join('\n'),
      /role "constructor" does not exist in tokens\.json roles\.light/,
    );
  });

  it('lists the logo as the brand colours on the background, brand orange exempt on light only (R-21-54)', () => {
    const { tokens, pairs } = fresh();
    const logo = pairs.filter(p => p.kind === 'logo');

    assert.deepEqual(
      logo.map(p => [p.foreground, p.background, p.exemptIn]),
      [
        ['brand-orange', 'background', ['light']],
        ['brand-blue', 'background', undefined],
      ],
    );
    assert.ok(
      logo.every(p => Object.hasOwn(tokens.color.brand, p.foreground.slice('brand-'.length))),
    );
  });

  it('fails for a brand colour that color.brand does not define and for exemptIn on a role', () => {
    const unknown = fresh();
    const exempt = fresh();

    unknown.pairs.find(p => p.foreground === 'brand-blue').foreground = 'brand-green';
    exempt.pairs.find(p => p.foreground === 'on-primary').exemptIn = ['light'];
    assert.match(
      errorsOf(unknown).join('\n'),
      /brand colour "green" does not exist in tokens\.json color\.brand/,
    );
    assert.match(
      errorsOf(exempt).join('\n'),
      /exemptIn is only allowed for a brand colour, not for "on-primary"/,
    );
  });

  it('fails when a required pair is removed or weakened', () => {
    const removed = fresh();
    const weakened = fresh();

    removed.pairs = removed.pairs.filter(p => p.foreground !== 'on-error');
    weakened.pairs.find(p => p.foreground === 'on-primary').minRatio = 3;
    assert.match(
      errorsOf(removed).join('\n'),
      /required pair on-error on error \(4\.5:1\) is missing/,
    );
    assert.match(
      errorsOf(weakened).join('\n'),
      /minRatio: must be >= 4\.5|on-primary on primary needs at least 4\.5:1/,
    );
  });

  it('fails on a duplicate pair, an unknown kind or a missing field', () => {
    const duplicate = fresh();
    const kind = fresh();
    const field = fresh();

    duplicate.pairs.push({ ...duplicate.pairs[0] });
    kind.pairs[0].kind = 'decoration';
    delete field.pairs[0].minRatio;
    assert.match(errorsOf(duplicate).join('\n'), /pair on-primary\/primary is listed twice/);
    assert.match(
      errorsOf(kind).join('\n'),
      /0\.kind: must be one of text, large-text, non-text, logo/,
    );
    assert.match(errorsOf(field).join('\n'), /0: missing property "minRatio"/);
  });
});

describe('command line', () => {
  const script = join(here, 'check.mjs');
  const run = args => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  it('exits 0 for the real files', () => {
    const result = run([]);

    assert.equal(result.status, 0, result.stderr);
  });

  it('exits 1 with the path and the problem for a broken copy', () => {
    const dir = mkdtempSync(join(tempBase(), 'tokens-check-'));

    made.push(dir);
    const { tokens } = fresh();

    delete tokens.space;
    tokens.color.seed.info = '#0369a';
    writeFileSync(join(dir, 'tokens.json'), JSON.stringify(tokens));

    const result = run(['--tokens', join(dir, 'tokens.json')]);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /tokens: schema check failed \(2\)/);
    assert.match(result.stderr, /tokens\.json \(root\): missing property "space"/);
    assert.match(result.stderr, /tokens\.json color\.seed\.info: value does not match/);
  });

  it('exits 1 when a file cannot be read', () => {
    const result = run(['--tokens', join(tmpdir(), 'does-not-exist-tokens.json')]);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /cannot read the design sources/);
  });
});

describe('texture and glass tokens (R-21-70, R-21-71)', () => {
  it('stay within the limits of the requirement in the real file', () => {
    const { texture, glass } = fresh().tokens;

    assert.ok(Object.values(texture.glow).every(opacity => opacity <= 0.06));
    assert.ok(texture.grain.opacity <= 0.03);
    assert.ok(texture.grid.opacity <= 0.02);
    assert.ok(glass.alpha > 0 && glass.alpha <= 1);
  });

  it('fail the check when an opacity exceeds its limit', () => {
    const cases = [
      [
        data => (data.tokens.texture.glow.primary = 0.07),
        /texture\.glow\.primary: must be <= 0\.06/,
      ],
      [
        data => (data.tokens.texture.glow.secondary = 0.2),
        /texture\.glow\.secondary: must be <= 0\.06/,
      ],
      [
        data => (data.tokens.texture.grain.opacity = 0.04),
        /texture\.grain\.opacity: must be <= 0\.03/,
      ],
      [
        data => (data.tokens.texture.grid.opacity = 0.03),
        /texture\.grid\.opacity: must be <= 0\.02/,
      ],
      [data => delete data.tokens.texture.grid, /texture: missing property "grid"/],
      [data => delete data.tokens.glass, /\(root\): missing property "glass"/],
    ];

    for (const [edit, pattern] of cases) {
      const data = fresh();

      edit(data);
      assert.match(errorsOf(data).join('\n'), pattern);
    }
  });

  it('define the solid fallback role glass in both schemes, with the four pairs that evaluate it', () => {
    const { tokens, pairs } = fresh();

    for (const scheme of ['light', 'dark']) {
      assert.equal(tokens.roles[scheme].glass.palette, 'surface');
    }

    const onGlass = pairs.filter(p => p.background === 'glass').map(p => p.foreground);

    assert.deepEqual(onGlass.sort(), ['heading', 'link', 'on-surface', 'on-surface-variant']);
    assert.ok(
      pairs
        .filter(p => p.background === 'glass')
        .every(p => p.minRatio >= 4.5 && p.kind === 'text'),
    );
  });
});

describe('optional stacked head picture cap', () => {
  it('accepts older token files and positive custom caps but rejects zero and nonnumeric caps', () => {
    const data = fresh();
    delete data.tokens.layout.pageHeadMediaStackedMaxHeight;
    assert.deepEqual(errorsOf(data), []);
    data.tokens.layout.pageHeadMediaStackedMaxHeight = 320;
    assert.deepEqual(errorsOf(data), []);
    for (const value of [0, '288']) {
      data.tokens.layout.pageHeadMediaStackedMaxHeight = value;
      assert.match(errorsOf(data).join('\n'), /pageHeadMediaStackedMaxHeight/);
    }
  });
});

describe('optional compact phone header height', () => {
  it('accepts older files and custom rem-backed heights while rejecting clipped controls and logos', () => {
    const data = fresh();
    delete data.tokens.layout.headerHeightPhoneCompact;
    assert.deepEqual(errorsOf(data), []);
    data.tokens.layout.headerHeightPhoneCompact = 72;
    assert.deepEqual(errorsOf(data), []);
    for (const value of [0, 47, '64']) {
      data.tokens.layout.headerHeightPhoneCompact = value;
      assert.match(errorsOf(data).join('\n'), /headerHeightPhoneCompact/);
    }
    data.tokens.layout.headerHeightPhoneCompact = 48;
    data.tokens.layout.logoHeight = 48;
    assert.match(
      errorsOf(data).join('\n'),
      /logoHeight: must be below layout.headerHeightPhoneCompact/,
    );
  });
});
