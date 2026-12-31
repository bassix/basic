import pairsJson from '../../../../design/contrast-pairs.json';
import tokensJson from '../../../../design/tokens.json';

import { resolveTokens } from './resolve.ts';
import { fontDeclarations, schemeDeclarations, schemeRule, themeSelector } from './theme-css.ts';
import type { ContrastPair, ResolvedTokens, TokenBase } from './types.ts';

const tokens = resolveTokens(tokensJson as unknown as TokenBase, {}, pairsJson as ContrastPair[]);

describe('theme CSS of a scheme', () => {
  it('starts with color-scheme and emits resolved roles plus five accessible syntax aliases', () => {
    const light = schemeDeclarations(tokens, 'light');
    const roles = Object.entries(tokens.schemes.light);

    expect(light[0]).toEqual(['color-scheme', 'light']);
    expect(light).toHaveLength(roles.length + 6);
    expect(light).toContainEqual(['--bx-primary', tokens.schemes.light['primary']?.hex]);
    expect(schemeDeclarations(tokens, 'dark')).toContainEqual([
      '--bx-primary',
      tokens.schemes.dark['primary']?.hex,
    ]);
    expect(light.find(([name]) => name === '--bx-surface-container-lowest')?.[1]).toMatch(
      /^#[0-9a-f]{6}$/,
    );
  });

  it('selects a theme and scheme by the attributes of <html>', () => {
    expect(themeSelector('indigo', 'dark')).toBe('html[data-theme="indigo"][data-scheme="dark"]');
  });

  it('writes a compact rule', () => {
    const rule = schemeRule(tokens, 'dark');

    expect(
      rule.startsWith(
        'html[data-theme="basic"][data-scheme="dark"]{color-scheme:dark;--bx-primary:',
      ),
    ).toBe(true);
    expect(rule.endsWith('}')).toBe(true);
    expect(rule).not.toMatch(/\s/);
  });
});

describe('a translucent role emits its CSS value and a solid fallback', () => {
  const fixture: ResolvedTokens = {
    ...tokens,
    theme: 'indigo',
    schemes: {
      light: {
        ...tokens.schemes.light,
        'fixture-glass': {
          palette: 'primary',
          tone: 40,
          hex: '#336699',
          css: 'color-mix(in srgb, #336699 55%, transparent)',
        },
        'fixture-solid': { palette: 'primary', tone: 50, hex: '#224466' },
      },
      dark: {
        ...tokens.schemes.dark,
        'fixture-glass': {
          palette: 'primary',
          tone: 80,
          hex: '#99ccff',
          css: 'color-mix(in srgb, #99ccff 45%, transparent)',
        },
        'fixture-solid': { palette: 'primary', tone: 70, hex: '#6699cc' },
      },
    },
  };

  it.each([
    {
      scheme: 'light',
      css: 'color-mix(in srgb, #336699 55%, transparent)',
      glassHex: '#336699',
      solidHex: '#224466',
    },
    {
      scheme: 'dark',
      css: 'color-mix(in srgb, #99ccff 45%, transparent)',
      glassHex: '#99ccff',
      solidHex: '#6699cc',
    },
  ] as const)(
    'preserves translucent and solid declarations in the $scheme rule without mutation',
    ({ scheme, css, glassHex, solidHex }) => {
      const before = JSON.stringify(fixture);
      const declarations = schemeDeclarations(fixture, scheme);

      expect(declarations[0]).toEqual(['color-scheme', scheme]);
      expect(declarations.filter(([name]) => name === '--bx-fixture-glass')).toEqual([
        ['--bx-fixture-glass', css],
      ]);
      expect(declarations.filter(([name]) => name === '--bx-fixture-glass-solid')).toEqual([
        ['--bx-fixture-glass-solid', glassHex],
      ]);
      expect(declarations.filter(([name]) => name === '--bx-fixture-solid')).toEqual([
        ['--bx-fixture-solid', solidHex],
      ]);
      expect(declarations.some(([name]) => name === '--bx-fixture-solid-solid')).toBe(false);
      expect(JSON.stringify(fixture)).toBe(before);

      const rule = schemeRule(fixture, scheme);

      expect(
        rule.startsWith(
          `html[data-theme="indigo"][data-scheme="${scheme}"]{color-scheme:${scheme};`,
        ),
      ).toBe(true);
      expect(rule).toContain(`--bx-fixture-glass:${css};`);
      expect(rule).toContain(`--bx-fixture-glass-solid:${glassHex};`);
      expect(rule).toContain(`--bx-fixture-solid:${solidHex};`);
      expect(rule).not.toContain('--bx-fixture-solid-solid:');
      expect(JSON.stringify(fixture)).toBe(before);
    },
  );
});

describe('the font declarations of a theme', () => {
  it('emits one variable per role: the heading face backs an absent accent, an explicit accent keeps its own stack', () => {
    const noAccent: ResolvedTokens = {
      ...tokens,
      font: {
        heading: { family: 'Heading Face', fallbacks: ['serif'] },
        body: { family: 'system-ui', fallbacks: ['Arial'] },
        mono: { family: 'Mono Face', fallbacks: ['monospace'] },
      },
    };
    const explicitAccent: ResolvedTokens = {
      ...noAccent,
      font: {
        ...noAccent.font,
        accent: { family: 'Accent Face', fallbacks: ['Hand Written', 'cursive'] },
      },
    };
    const before = JSON.stringify([noAccent, explicitAccent]);

    expect(Object.fromEntries(fontDeclarations(noAccent))).toEqual({
      '--bx-font-heading': '"Heading Face", serif',
      '--bx-font-body': 'system-ui, Arial',
      '--bx-font-mono': '"Mono Face", monospace',
      '--bx-font-accent': '"Heading Face", serif',
    });
    expect(Object.fromEntries(fontDeclarations(explicitAccent))).toEqual({
      '--bx-font-heading': '"Heading Face", serif',
      '--bx-font-body': 'system-ui, Arial',
      '--bx-font-mono': '"Mono Face", monospace',
      '--bx-font-accent': '"Accent Face", "Hand Written", cursive',
    });
    expect(JSON.stringify([noAccent, explicitAccent])).toBe(before);
  });
});
