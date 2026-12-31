import pairsJson from '../../../../design/contrast-pairs.json';
import tokensJson from '../../../../design/tokens.json';

import { CODE_COLOR_ROLES, codeColorRole } from './code-colors.ts';
import { contrastRatio, roleOf } from './contrast.ts';
import { resolveThemes } from './resolve.ts';
import { schemeDeclarations } from './theme-css.ts';
import type { ContrastPair, ResolvedRole, ResolvedTokens, SchemeName, TokenBase } from './types.ts';

const exampleRole = (hex: string): ResolvedRole => ({ palette: 'neutral', tone: 50, hex });

const fixture = (
  overrides: Partial<Record<SchemeName, Record<string, ResolvedRole>>>,
): ResolvedTokens => {
  const basic = resolveThemes(tokensJson as unknown as TokenBase, []).find(
    tokens => tokens.theme === 'basic',
  );

  if (basic === undefined) {
    throw new Error('the token file declares no basic theme');
  }

  return {
    ...basic,
    schemes: {
      light: {
        ...basic.schemes.light,
        'on-surface-variant': exampleRole('#000000'),
        ...overrides.light,
      },
      dark: {
        ...basic.schemes.dark,
        'on-surface-variant': exampleRole('#000000'),
        ...overrides.dark,
      },
    },
  };
};

describe('code colours', () => {
  it('maps each syntax colour to its token or the AA fallback for every theme and scheme', () => {
    for (const tokens of resolveThemes(
      tokensJson as unknown as TokenBase,
      pairsJson as ContrastPair[],
    )) {
      for (const scheme of ['light', 'dark'] as const) {
        const roles = tokens.schemes[scheme];
        const background = roleOf(roles, 'surface-container-low').hex;
        for (const role of CODE_COLOR_ROLES) {
          const expected =
            contrastRatio(roleOf(roles, role).hex, background) >= 4.5 ? role : 'on-surface-variant';
          expect(codeColorRole(tokens, scheme, role)).toBe(expected);
          expect(schemeDeclarations(tokens, scheme)).toContainEqual([
            `--bx-code-${role}`,
            `var(--bx-${expected})`,
          ]);
          expect(contrastRatio(roleOf(roles, expected).hex, background)).toBeGreaterThanOrEqual(
            4.5,
          );
        }
        for (const role of ['on-surface', 'on-surface-variant']) {
          expect(contrastRatio(roleOf(roles, role).hex, background)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  describe.each(['light', 'dark'] as const)('fixed examples in the %s scheme', scheme => {
    it.each([
      ['#767676', 'primary'],
      ['#777777', 'on-surface-variant'],
    ])('maps primary %s on a white surface-container-low to %s', (hex, expected) => {
      const roles: Record<string, ResolvedRole> = {
        primary: exampleRole(hex),
        surface: exampleRole('#000000'),
        'surface-container-low': exampleRole('#ffffff'),
      };
      const tokens = fixture({ light: roles, dark: roles });

      expect(codeColorRole(tokens, scheme, 'primary')).toBe(expected);
    });
  });

  it('uses the surface-container-low of its own scheme', () => {
    const tokens = fixture({
      light: {
        primary: exampleRole('#767676'),
        surface: exampleRole('#000000'),
        'surface-container-low': exampleRole('#ffffff'),
      },
      dark: {
        primary: exampleRole('#767676'),
        surface: exampleRole('#000000'),
        'surface-container-low': exampleRole('#777777'),
      },
    });

    expect(codeColorRole(tokens, 'light', 'primary')).toBe('primary');
    expect(codeColorRole(tokens, 'dark', 'primary')).toBe('on-surface-variant');
    expect(schemeDeclarations(tokens, 'light')).toContainEqual([
      '--bx-code-primary',
      'var(--bx-primary)',
    ]);
    expect(schemeDeclarations(tokens, 'dark')).toContainEqual([
      '--bx-code-primary',
      'var(--bx-on-surface-variant)',
    ]);
  });
});
