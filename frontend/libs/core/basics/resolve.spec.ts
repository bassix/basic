import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { argbFromHex, Hct } from '@material/material-color-utilities';

import pairsJson from '../../../../design/contrast-pairs.json';
import defaultTokensJson from '../../../../design/tokens.default.json';
import tokensJson from '../../../../design/tokens.json';
import secondBrandJson from '../../../tools/tokens/fixtures/second-brand.json';

import { contrastRatio } from './contrast.ts';
import { resolveTheme, resolveThemes, resolveTokens } from './resolve.ts';
import { type ContrastPair, THEME_IDS, type Theme, type ThemeId, type TokenBase } from './types.ts';

// The resolver is tested on the starter default (tokens.default.json): its brand is the starter's. The tokens.json of the
// checkout may be any brand of a build-out (R-41-01); the last describe resolves it and a second brand.
const base = defaultTokensJson as unknown as TokenBase;
const pairs = pairsJson as ContrastPair[];
const fresh = (): TokenBase => JSON.parse(JSON.stringify(base)) as TokenBase;
/** The theme of a token base; the default tokens define every theme, so a missing one fails the test. */
const themeOf = (tokens: TokenBase, id: ThemeId): Theme => {
  const theme = tokens.themes[id];
  if (theme === undefined) throw new Error(`The tokens define no theme ${id}.`);
  return theme;
};
const pair = (foreground: string, background: string, minRatio: number): ContrastPair => ({
  foreground,
  background,
  minRatio,
  kind: 'text',
});

describe('resolveTokens without overrides', () => {
  const resolved = resolveTokens(base, {}, pairs);

  it('keeps the seeds, fonts and every tone role of the base', () => {
    expect(resolved.color.seed).toEqual(base.color.seed);
    expect(resolved.font).toEqual({
      heading: base.font.sans,
      body: base.font.sans,
      mono: base.font.mono,
    });

    for (const scheme of ['light', 'dark'] as const) {
      for (const [name, def] of Object.entries(base.roles[scheme])) {
        if ('tone' in def) {
          expect(resolved.schemes[scheme][name]).toMatchObject({
            palette: def.palette,
            tone: def.tone,
          });
        }
      }
    }
  });

  it('computes tonal palettes 0..100 for every seed and neutral-variant', () => {
    expect(Object.keys(resolved.palettes).sort()).toEqual(
      [...Object.keys(base.color.seed), 'neutral-variant'].sort(),
    );

    for (const tones of Object.values(resolved.palettes)) {
      expect(tones).toHaveLength(101);
      expect(tones[0]).toBe('#000000');
      expect(tones[100]).toBe('#ffffff');
    }
  });

  it('passes every pairing of contrast-pairs.json in both schemes without a correction', () => {
    expect(resolved.pairings).toHaveLength(pairs.length * 2);
    expect(resolved.pairings.filter(p => !p.pass)).toEqual([]);
    expect(resolved.corrections).toEqual([]);
  });

  it('is deterministic and never modifies the base', () => {
    const before = JSON.stringify(base);

    expect(JSON.stringify(resolveTokens(base, {}, pairs))).toBe(JSON.stringify(resolved));
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe('resolveTokens with overrides', () => {
  const plain = resolveTokens(base, {});

  it('changes the palette and the roles of an overridden seed only', () => {
    const resolved = resolveTokens(base, { seed: { primary: '#B91C1C' } });

    expect(resolved.color.seed['primary']).toBe('#b91c1c');
    expect(resolved.palettes['primary']).not.toEqual(plain.palettes['primary']);
    expect(resolved.schemes.light['primary']?.hex).not.toBe(plain.schemes.light['primary']?.hex);
    expect(resolved.schemes.dark['on-primary']?.hex).not.toBe(
      plain.schemes.dark['on-primary']?.hex,
    );
    expect(resolved.palettes['secondary']).toEqual(plain.palettes['secondary']);
    expect(resolved.schemes.light['secondary']).toEqual(plain.schemes.light['secondary']);
  });

  it('derives neutral-variant from the hue of the neutral seed', () => {
    const resolved = resolveTokens(base, { seed: { neutral: '#7f1d1d' } });

    expect(resolved.palettes['neutral-variant']).not.toEqual(plain.palettes['neutral-variant']);
    expect(resolved.palettes['neutral']).not.toEqual(plain.palettes['neutral']);
  });

  it('replaces the font family and keeps the fallbacks unless given', () => {
    const resolved = resolveTokens(base, { font: { heading: { family: 'Source Serif 4' } } });

    expect(resolved.font.heading.family).toBe('Source Serif 4');
    expect(resolved.font.heading.fallbacks).toEqual(base.font.sans.fallbacks);
    expect(resolved.font.body).toEqual(base.font.sans);
  });

  it('follows an alias role to the role it names, also after the contrast correction moved that role', () => {
    const plain = resolveTokens(base);

    expect(plain.schemes.light['admin-canvas']).toEqual(
      plain.schemes.light['surface-container-low'],
    );

    const dim = fresh();

    dim.roles.dark['on-surface'] = { palette: 'neutral', tone: 40 };

    const corrected = resolveTokens(dim, {}, pairs);

    expect(corrected.schemes.dark['admin-selected']).toEqual(
      corrected.schemes.dark['surface-container-highest'],
    );
    expect(corrected.pairings.length).toBeGreaterThan(0);
    expect(corrected.pairings.every(row => row.pass)).toBe(true);
  });

  it('expands the alias roles of font.sans and keeps an own definition of a role', () => {
    const plain = resolveTokens(base);

    expect(base.font.heading).toEqual({ use: 'sans' });
    expect(base.font.body).toEqual({ use: 'sans' });
    expect(plain.font.heading).toEqual(plain.font.body);
    expect(plain.font.heading.family).toBe(base.font.sans.family);

    const own = fresh();

    own.font.heading = { family: 'Own Serif', fallbacks: ['serif'] };

    const resolved = resolveTokens(own);

    expect(resolved.font.heading.family).toBe('Own Serif');
    expect(resolved.font.body.family).toBe(base.font.sans.family);
    expect('sans' in resolved.font).toBe(false);
  });

  it('rejects an alias of a missing font', () => {
    const broken = fresh();

    broken.font.body = { use: 'missing' as 'sans' };
    delete (broken.font as Record<string, unknown>)['missing'];

    expect(() => resolveTokens(broken)).toThrow(/unknown or aliased font/);
  });

  it('rejects invalid hex values, unknown seeds and font names that could break out of CSS', () => {
    expect(() => resolveTokens(base, { seed: { primary: 'blue' } })).toThrow(
      /seed override primary/,
    );
    expect(() => resolveTokens(base, { seed: { primary: '#fff' } })).toThrow(/6-digit hex/);
    expect(() => resolveTokens(base, { seed: { brand: '#112233' } })).toThrow(/not a seed/);
    expect(() =>
      resolveTokens(base, { font: { body: { family: 'x; } body { color: red' } } }),
    ).toThrow(/font override/);
  });
});

describe('contrast correction', () => {
  it('moves the on- role first, away from the background, in steps of 5', () => {
    const tokens = fresh();

    tokens.roles.light['on-primary'] = { palette: 'primary', tone: 80 };

    const resolved = resolveTokens(tokens, {}, pairs);
    const fix = resolved.corrections.find(c => c.role === 'on-primary');

    expect(fix).toEqual({
      scheme: 'light',
      role: 'on-primary',
      from: 80,
      to: 90,
      pair: 'on-primary on primary',
    });
    expect(resolved.pairings.length).toBeGreaterThan(0);
    expect(resolved.pairings.every(p => p.pass)).toBe(true);
    expect(resolved.schemes.light['on-primary']?.tone).toBe(90);
    expect(tokens.roles.light['on-primary']?.tone).toBe(80);
  });

  it('moves towards tone 100 on a dark background', () => {
    const tokens = fresh();

    tokens.roles.dark['on-surface'] = { palette: 'neutral', tone: 40 };

    const fix = resolveTokens(tokens, {}, pairs).corrections.find(c => c.role === 'on-surface');

    expect(fix?.scheme).toBe('dark');
    expect(fix?.to).toBeGreaterThan(40);
  });

  it('moves the surface when the on- role is exhausted after 4 steps', () => {
    const tokens = fresh();

    tokens.roles.light['secondary'] = { palette: 'secondary', tone: 50 };
    tokens.roles.light['on-secondary'] = { palette: 'secondary', tone: 50 };

    const resolved = resolveTokens(tokens, {}, [pair('on-secondary', 'secondary', 3)]);
    const moved = Object.fromEntries(resolved.corrections.map(c => [c.role, c]));

    expect(moved['on-secondary']).toMatchObject({ from: 50, to: 30 });
    expect(moved['secondary']?.to).toBeGreaterThan(50);
    expect(resolved.pairings.filter(p => p.scheme === 'light').every(p => p.pass)).toBe(true);
  });

  it('moves the background when the foreground is already at the end of the scale (regression)', () => {
    const tokens = fresh();

    tokens.roles.light['on-primary'] = { palette: 'neutral', tone: 100 };
    tokens.roles.light['primary'] = { palette: 'neutral', tone: 50 };

    const resolved = resolveTokens(tokens, {}, [pair('on-primary', 'primary', 4.5)]);
    const moved = resolved.corrections.find(c => c.role === 'primary');

    expect(resolved.corrections.find(c => c.role === 'on-primary')).toBeUndefined();
    expect(moved).toMatchObject({ scheme: 'light', from: 50, to: 45 });
    expect(resolved.pairings.filter(p => p.scheme === 'light').every(p => p.pass)).toBe(true);
  });

  it('moves a darker foreground further down, never towards lower contrast', () => {
    const tokens = fresh();

    tokens.roles.light['on-primary'] = { palette: 'primary', tone: 20 };
    tokens.roles.light['primary'] = { palette: 'primary', tone: 30 };

    const resolved = resolveTokens(tokens, {}, [pair('on-primary', 'primary', 3)]);

    expect(resolved.corrections.find(c => c.role === 'on-primary')?.to).toBeLessThan(20);
    expect(resolved.pairings.filter(p => p.scheme === 'light').every(p => p.pass)).toBe(true);
  });

  it('aborts with the pair, the scheme and the best ratio when a pairing cannot be fixed', () => {
    expect(() => resolveTokens(base, {}, [pair('on-surface', 'surface', 22)])).toThrow(
      /on-surface on surface \(light\) cannot reach 22:1, best achieved \d+\.\d\d:1/,
    );
  });
});

describe('a token file that declares one theme (issue 1099)', () => {
  const one = (): TokenBase => {
    const tokens = JSON.parse(JSON.stringify(base)) as TokenBase;

    tokens.themes = { basic: tokens.themes.basic };

    return tokens;
  };

  it('resolves that theme only; the others are neither resolved nor emitted', () => {
    expect(resolveThemes(one(), pairs).map(t => t.theme)).toEqual(['basic']);
    expect(() => resolveTheme(one(), 'indigo', {}, pairs)).toThrow('unknown theme "indigo"');
  });

  it('holds the declared theme to every contrast pair', () => {
    const tokens = one();

    tokens.themes.basic.heading.dark = '#2a1a10';
    expect(() => resolveThemes(tokens, pairs)).toThrow(
      /heading on background \(dark\) cannot reach/,
    );
  });

  it('carries the optional accent font and the brand labels, and nothing when they are absent', () => {
    const tokens = one();

    expect(resolveThemes(tokens, pairs)[0]?.font.accent).toBeUndefined();
    expect(resolveThemes(tokens, pairs)[0]?.color.brandLabels).toBeUndefined();

    tokens.font.accent = { family: 'Caveat Variable', fallbacks: ['cursive'] };
    tokens.color.brandLabels = { orange: 'Brand light blue' };

    const [resolved] = resolveThemes(tokens, pairs);

    expect(resolved?.font.accent).toEqual({ family: 'Caveat Variable', fallbacks: ['cursive'] });
    expect(resolved?.color.brandLabels).toEqual({ orange: 'Brand light blue' });
  });
});

describe('themes', () => {
  const themes = resolveThemes(base, pairs);
  const hue = (hex: string): Hct => Hct.fromInt(argbFromHex(hex));

  it('are exactly basic, indigo, terracotta and sunset with the seeds of R-21-61', () => {
    expect(themes.map(t => t.theme)).toEqual(['basic', 'indigo', 'terracotta', 'sunset']);
    expect(Object.keys(base.themes)).toEqual([...THEME_IDS]);

    const seeds = themes.map(t => [t.color.seed['primary'], t.color.seed['secondary']]);

    expect(seeds).toEqual([
      ['#FF7900', '#0088CC'],
      ['#4F46E5', '#8B5CF6'],
      ['#B5472F', '#7A5236'],
      ['#F97316', '#F59E0B'],
    ]);
    expect(themes[1]?.color.seed['tertiary']).toBe('#0EA5E9');
    expect(themes[2]?.color.seed['tertiary']).toBe('#e8be7d');
    expect(themes[3]?.color.seed['tertiary']).toBe('#F43F5E');
    // the state seeds are shared
    expect(themes.map(t => t.color.seed['error'])).toEqual(Array(4).fill(base.color.seed['error']));
  });

  it('have exactly the surface colour of the theme as background and surface, in both schemes', () => {
    for (const [id, expected] of [
      ['basic', ['#FAF8F5', '#15171B']],
      ['indigo', ['#F6F6FE', '#11122B']],
      ['terracotta', ['#FBF6F0', '#1E1714']],
      ['sunset', ['#FFF8F1', '#1C120B']],
    ] as const) {
      const theme = themes.find(t => t.theme === id);

      for (const [scheme, hex] of [
        ['light', expected[0]],
        ['dark', expected[1]],
      ] as const) {
        expect(theme?.schemes[scheme]['background']?.hex.toUpperCase()).toBe(hex);
        expect(theme?.schemes[scheme]['surface']?.hex.toUpperCase()).toBe(hex);
      }
    }
  });

  it('derive the other surface roles from the background: its hue family, tone plus the offset', () => {
    for (const theme of themes) {
      for (const scheme of ['light', 'dark'] as const) {
        const bg = hue(theme.schemes[scheme]['background']?.hex ?? '');
        const offsets = Object.entries(base.roles[scheme]).filter(([, def]) => 'offset' in def);

        expect(offsets.length).toBeGreaterThanOrEqual(10);

        for (const [name, def] of offsets) {
          const role = theme.schemes[scheme][name];
          const colour = hue(role?.hex ?? '');
          const offset = 'offset' in def ? def.offset : 0;
          const wanted = Math.min(100, Math.max(0, Math.round(bg.tone) + offset));

          expect(role?.palette).toBe('surface');
          expect(Math.abs(colour.tone - wanted)).toBeLessThan(1);

          // a hue of a colour with so little chroma is not defined: only compare tinted surfaces
          if (colour.chroma > 3 && bg.chroma > 3 && wanted < 98) {
            const distance = Math.abs(((colour.hue - bg.hue + 540) % 360) - 180);

            expect(distance).toBeLessThan(15);
          }
        }
      }
    }
  });

  it('steps the light containers darker and the dark containers lighter than the background', () => {
    for (const theme of themes) {
      const tone = (scheme: 'light' | 'dark', role: string): number =>
        hue(theme.schemes[scheme][role]?.hex ?? '').tone;

      for (const role of ['low', 'high', 'highest']) {
        expect(tone('light', `surface-container-${role}`)).toBeLessThan(
          tone('light', 'background'),
        );
        expect(tone('dark', `surface-container-${role}`)).toBeGreaterThan(
          tone('dark', 'background'),
        );
      }

      expect(tone('light', 'surface-container-low')).toBeGreaterThan(
        tone('light', 'surface-container-high'),
      );
      expect(tone('dark', 'surface-container-low')).toBeLessThan(
        tone('dark', 'surface-container-high'),
      );
    }
  });

  it('take heading, link and texture tint from the theme as fixed roles, and have no logo role (R-21-54)', () => {
    for (const theme of themes) {
      const source = themeOf(base, theme.theme);

      for (const scheme of ['light', 'dark'] as const) {
        const roles = theme.schemes[scheme];

        expect(roles['heading']).toMatchObject({
          hex: source.heading[scheme].toLowerCase(),
          fixed: true,
        });
        expect(roles['link']).toMatchObject({
          hex: source.link[scheme].toLowerCase(),
          fixed: true,
        });
        expect(roles['texture-tint']?.hex).toBe(source.texture.tint.toLowerCase());
        expect(Object.keys(roles).filter(name => name.includes('logo'))).toEqual([]);
      }

      expect(Object.keys(source)).toEqual([
        'name',
        'seeds',
        'surface',
        'heading',
        'link',
        'texture',
      ]);
    }
  });

  it('keep the logo in the colours of the header SVG in every theme and scheme (R-21-54)', () => {
    const svg = readFileSync(
      join(__dirname, '../../../apps/public/public/assets/brand/header/basic-header.svg'),
      'utf8',
    );
    const colours = new Set(
      [...svg.matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]{6})"/g)].map(m => m[1]?.toLowerCase()),
    );

    expect([...colours].sort()).toEqual(['#0088cc', '#ff7900']);

    for (const theme of themes) {
      expect(theme.color.brand).toEqual({ orange: '#FF7900', blue: '#0088CC' });

      for (const scheme of ['light', 'dark'] as const) {
        const rows = theme.pairings.filter(item => item.scheme === scheme && item.kind === 'logo');

        expect(rows.map(row => row.foreground)).toEqual(['brand-orange', 'brand-blue']);
        // brand orange misses 3:1 on every light background (exempt as a logotype), blue and the dark ones pass
        expect({
          theme: theme.theme,
          scheme,
          rows: rows.map(row => [row.pass, row.exempt === true, row.ratio >= 3]),
        }).toEqual({
          theme: theme.theme,
          scheme,
          rows: [
            [true, scheme === 'light', scheme === 'dark'],
            [true, false, true],
          ],
        });
      }
    }
  });

  it('aborts when a brand colour that no scheme exempts misses its ratio, without correcting anything', () => {
    const strict: ContrastPair = {
      foreground: 'brand-blue',
      background: 'background',
      minRatio: 4.2,
      kind: 'logo',
    };

    expect(() => resolveTheme(base, 'basic', {}, [strict])).toThrow(
      'contrast: brand-blue on background (light) cannot reach 4.2:1',
    );

    const exempt = resolveTheme(base, 'basic', {}, [{ ...strict, exemptIn: ['light'] }]);

    expect(exempt.corrections).toEqual([]);
    expect(exempt.pairings.map(row => [row.scheme, row.pass, row.exempt])).toEqual([
      ['light', true, true],
      ['dark', true, undefined],
    ]);
  });

  it('reaches the editor, list, view-switch and chip pairings without correction', () => {
    expect(pairs).toHaveLength(88);
    expect(pairs.at(-10)).toEqual({
      foreground: 'primary',
      background: 'surface-container',
      minRatio: 3,
      kind: 'non-text',
    });

    expect(pairs.slice(-9, -2)).toEqual([
      { foreground: 'heading', background: 'surface', minRatio: 4.5, kind: 'text' },
      { foreground: 'primary', background: 'surface-container-low', minRatio: 4.5, kind: 'text' },
      { foreground: 'on-surface', background: 'surface-variant', minRatio: 4.5, kind: 'text' },
      { foreground: 'error', background: 'surface-variant', minRatio: 4.5, kind: 'text' },
      { foreground: 'outline', background: 'surface-container-low', minRatio: 3, kind: 'non-text' },
      {
        foreground: 'focus-ring',
        background: 'surface-container-low',
        minRatio: 3,
        kind: 'non-text',
      },
      { foreground: 'primary', background: 'surface-container-high', minRatio: 4.5, kind: 'text' },
    ]);

    expect(pairs.slice(-2)).toEqual([
      {
        foreground: 'surface',
        background: 'on-surface',
        minRatio: 4.5,
        kind: 'text',
        note: 'Ink-active separate view-switch button.',
      },
      {
        foreground: 'primary',
        background: 'primary-container',
        minRatio: 3,
        kind: 'non-text',
        note: 'Hairline of the tinted current chip.',
      },
    ]);

    for (const theme of themes) {
      expect(theme.pairings).toHaveLength(176);
      expect(theme.pairings.filter(p => !p.pass)).toEqual([]);
      expect(theme.corrections).toEqual([]);
    }
  });

  it('keeps the editorial callout bar above 3:1 on the page in every theme and scheme', () => {
    const styles = readFileSync(
      join(__dirname, '../components/rich-text/rich-text-editorial.scss'),
      'utf8',
    );
    const callout = /p\.bx-content-lead\s*\{([^}]+)\}/.exec(styles)?.[1] ?? '';
    const role = /\bborder-([a-z]+(?:-[a-z]+)*)(?=[;\s])/.exec(callout)?.[1] ?? '';

    for (const background of ['background', 'surface']) {
      expect(
        pairs.some(p => p.foreground === role && p.background === background && p.minRatio >= 3),
      ).toBe(true);
      for (const theme of resolveThemes(tokensJson as unknown as TokenBase, pairs)) {
        for (const scheme of ['light', 'dark'] as const) {
          const roles = theme.schemes[scheme];

          expect(
            contrastRatio(roles[role]?.hex ?? '', roles[background]?.hex ?? ''),
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('keeps neutral image controls readable on an 80 percent surface scrim over any image', () => {
    for (const theme of themes) {
      for (const scheme of ['light', 'dark'] as const) {
        const surface = theme.schemes[scheme]['surface']?.hex ?? '';
        const foreground = theme.schemes[scheme]['on-surface']?.hex ?? '';
        for (const image of [0, 255]) {
          const scrim = [1, 3, 5]
            .map(offset =>
              Math.round(
                Number.parseInt(surface.slice(offset, offset + 2), 16) * 0.8 + image * 0.2,
              ),
            )
            .map(channel => channel.toString(16).padStart(2, '0'))
            .join('');
          expect(contrastRatio(foreground, `#${scrim}`)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('keep the link readable on every surface container, not only on the two paired roles', () => {
    for (const theme of themes) {
      for (const scheme of ['light', 'dark'] as const) {
        const roles = theme.schemes[scheme];

        for (const name of Object.keys(roles).filter(n =>
          /^(background|surface$|surface-(container|dim|bright|variant))/.test(n),
        )) {
          const ratio = contrastRatio(roles['link']?.hex ?? '', roles[name]?.hex ?? '');
          const heading = contrastRatio(roles['heading']?.hex ?? '', roles[name]?.hex ?? '');

          expect(`${theme.theme} ${scheme} heading on ${name}: ${heading >= 4.5}`).toBe(
            `${theme.theme} ${scheme} heading on ${name}: true`,
          );

          expect(`${theme.theme} ${scheme} link on ${name}: ${ratio >= 4.5}`).toBe(
            `${theme.theme} ${scheme} link on ${name}: true`,
          );
        }
      }
    }
  });

  it('never move a fixed role: a failing link or heading aborts the build, nothing is corrected', () => {
    const tokens = fresh();

    themeOf(tokens, 'indigo').link.light = '#e0e0ff';
    expect(() => resolveTheme(tokens, 'indigo', {}, pairs)).toThrow(
      /link on background \(light\) cannot reach 4\.5:1/,
    );

    const heading = fresh();

    themeOf(heading, 'sunset').heading.dark = '#2a1a10';
    expect(() => resolveTheme(heading, 'sunset', {}, pairs)).toThrow(
      /heading on background \(dark\) cannot reach 4\.5:1/,
    );
  });

  it('keep the background when a pair with the background is corrected (the other role moves)', () => {
    const tokens = fresh();

    tokens.roles.light['on-background'] = { palette: 'neutral', tone: 60 };

    const resolved = resolveTheme(tokens, 'terracotta', {}, pairs);

    expect(resolved.schemes.light['background']?.hex).toBe('#fbf6f0');
    expect(resolved.corrections.map(c => c.role)).toContain('on-background');
    expect(resolved.corrections.some(c => c.role === 'background')).toBe(false);
  });

  it('rejects an unknown theme and resolveTokens is the default theme', () => {
    expect(() => resolveTheme(base, 'forest' as 'basic', {}, pairs)).toThrow(/unknown theme/);
    expect(JSON.stringify(resolveTokens(base, {}, pairs))).toBe(JSON.stringify(themes[0]));
  });

  it('are deterministic', () => {
    expect(JSON.stringify(resolveThemes(base, pairs))).toBe(JSON.stringify(themes));
  });
});

// A build-out rebrands design/tokens.json (R-41-01, issue 1021). Whatever brand it holds must resolve in all four themes
// with every contrast pairing passing (WCAG AA), without correction of the logo colours; none of its values is pinned.
describe('the brand of design/tokens.json', () => {
  const merge = (
    target: Record<string, unknown>,
    patch: Record<string, unknown>,
  ): Record<string, unknown> => {
    for (const [key, value] of Object.entries(patch)) {
      if (key.startsWith('$')) continue;

      const plain = typeof value === 'object' && value !== null && !Array.isArray(value);

      // a font entry (it has a family) replaces the old one, other objects merge
      target[key] =
        plain && !('family' in value)
          ? merge((target[key] ?? {}) as Record<string, unknown>, value as Record<string, unknown>)
          : value;
    }

    return target;
  };
  const second = merge(
    JSON.parse(JSON.stringify(defaultTokensJson)) as Record<string, unknown>,
    secondBrandJson,
  ) as unknown as TokenBase;

  it.each([
    ['the tokens.json of this checkout', tokensJson as unknown as TokenBase],
    ['a second brand (navy #0b2239, blue #1d6fb8, Lexend and Inter)', second],
  ])('resolves %s in every theme with all pairings passing', (_name, source) => {
    const resolved = resolveThemes(source, pairs);

    // the themes the file declares, the default first (a build-out may declare `basic` alone, issue 1099)
    expect(resolved.map(t => t.theme)).toEqual(THEME_IDS.filter(id => source.themes[id]));

    for (const theme of resolved) {
      expect(theme.pairings.filter(item => !item.pass)).toEqual([]);
      // the logo colours are the ones the file defines; only a logotype on light may be exempt (R-21-54)
      expect(theme.color.brand).toEqual(source.color.brand);
      expect(theme.pairings.filter(item => item.exempt === true && item.scheme === 'dark')).toEqual(
        [],
      );
    }
  });

  it('rejects a dark logo colour: the navy seed as brand orange misses 3:1 on the dark background', () => {
    const navy = JSON.parse(JSON.stringify(second)) as TokenBase;

    navy.color.brand = { orange: '#0b2239', blue: '#2f6fd0' };
    expect(() => resolveThemes(navy, pairs)).toThrow(
      /brand-orange on background \(dark\) cannot reach 3:1/,
    );
  });

  it('puts the second brand into the generated seeds and fonts, and leaves the other themes alone', () => {
    const resolved = resolveThemes(second, pairs);

    expect(resolved[0]?.color.seed['primary']).toBe('#0b2239');
    expect(resolved[0]?.color.seed['secondary']).toBe('#1d6fb8');
    expect(resolved[0]?.font.heading.family).toBe('Lexend Variable');
    expect(resolved[0]?.font.body.family).toBe('Inter Variable');
    expect(resolved[1]?.color.seed['primary']).toBe('#4F46E5');
  });
});
