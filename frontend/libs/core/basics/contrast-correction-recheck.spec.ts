import { contrastRatio, correctScheme, type Roles } from './contrast.ts';
import type { ContrastPair, ResolvedRole, SchemeName } from './types.ts';

function greyHex(tone: number): string {
  const channel = Math.round((tone * 255) / 100)
    .toString(16)
    .padStart(2, '0');

  return `#${channel.repeat(3)}`;
}

function greyRole(tone: number): ResolvedRole {
  return { palette: 'grey', tone, hex: greyHex(tone) };
}

const schemes: SchemeName[] = ['light', 'dark'];

describe('correctScheme shared-role convergence', () => {
  it.each(schemes)('rechecks earlier pairs and then makes no further changes in %s', scheme => {
    const roles: Roles = {
      a: greyRole(70),
      b: greyRole(50),
      c: { ...greyRole(40), fixed: true },
    };
    const pairs: ContrastPair[] = [
      { foreground: 'a', background: 'b', minRatio: 2, kind: 'text' },
      { foreground: 'b', background: 'c', minRatio: 2, kind: 'text' },
    ];
    const hexOf = jest.fn<string, [string, number]>((_palette, tone) => greyHex(tone));

    const corrections = correctScheme(scheme, roles, pairs, hexOf);

    expect(hexOf.mock.calls).toEqual([
      ['grey', 75],
      ['grey', 55],
      ['grey', 60],
      ['grey', 80],
      ['grey', 85],
    ]);
    const converged: Roles = {
      a: { palette: 'grey', tone: 85, hex: '#d9d9d9' },
      b: { palette: 'grey', tone: 60, hex: '#999999' },
      c: { palette: 'grey', tone: 40, hex: '#666666', fixed: true },
    };

    expect(roles).toEqual(converged);
    expect(contrastRatio(roles['a']?.hex ?? '', roles['b']?.hex ?? '')).toBeGreaterThanOrEqual(2);
    expect(contrastRatio(roles['b']?.hex ?? '', roles['c']?.hex ?? '')).toBeGreaterThanOrEqual(2);
    expect(corrections).toEqual([
      { scheme, role: 'a', from: 70, to: 85, pair: 'a on b' },
      { scheme, role: 'b', from: 50, to: 60, pair: 'b on c' },
    ]);

    hexOf.mockClear();

    expect(correctScheme(scheme, roles, pairs, hexOf)).toEqual([]);
    expect(hexOf).not.toHaveBeenCalled();
    expect(roles).toEqual(converged);
  });
});
