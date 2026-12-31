import { contrastRatio, correctScheme, type Roles } from './contrast.ts';
import type { ContrastPair, ResolvedRole } from './types.ts';

function greyHex(tone: number): string {
  const channel = Math.round((tone * 255) / 100)
    .toString(16)
    .padStart(2, '0');

  return `#${channel.repeat(3)}`;
}

function greyRole(tone: number): ResolvedRole {
  return { palette: 'grey', tone, hex: greyHex(tone) };
}

function freshRoles(): Roles {
  return {
    text: greyRole(50),
    a: { ...greyRole(60), fixed: true },
    b: { ...greyRole(70), fixed: true },
  };
}

function pairs(secondMinimum: number): ContrastPair[] {
  return [
    { foreground: 'text', background: 'a', minRatio: 2, kind: 'text' },
    { foreground: 'text', background: 'b', minRatio: secondMinimum, kind: 'text' },
  ];
}

describe('correctScheme shared correction budget', () => {
  it('shares four moves across pairs and records the original tone and last pairing', () => {
    const roles = freshRoles();
    const hexOf = jest.fn<string, [string, number]>((_palette, tone) => greyHex(tone));

    const corrections = correctScheme('light', roles, pairs(4), hexOf);

    expect(hexOf.mock.calls).toEqual([
      ['grey', 45],
      ['grey', 40],
      ['grey', 35],
      ['grey', 30],
    ]);
    expect(roles['text']).toEqual({ palette: 'grey', tone: 30, hex: '#4d4d4d' });
    expect(roles['a']).toEqual({ palette: 'grey', tone: 60, hex: '#999999', fixed: true });
    expect(roles['b']).toEqual({ palette: 'grey', tone: 70, hex: '#b3b3b3', fixed: true });
    expect(contrastRatio(roles['text']?.hex ?? '', roles['a']?.hex ?? '')).toBeGreaterThanOrEqual(
      2,
    );
    expect(contrastRatio(roles['text']?.hex ?? '', roles['b']?.hex ?? '')).toBeGreaterThanOrEqual(
      4,
    );
    expect(corrections).toEqual([
      { scheme: 'light', role: 'text', from: 50, to: 30, pair: 'text on b' },
    ]);
  });

  it('fails when a later pair would require more than the shared four moves', () => {
    const roles = freshRoles();
    const hexOf = jest.fn<string, [string, number]>((_palette, tone) => greyHex(tone));

    expect(() => correctScheme('light', roles, pairs(5), hexOf)).toThrow(
      new Error('contrast: text on b (light) cannot reach 5:1, best achieved 4.03:1'),
    );
    expect(hexOf.mock.calls).toEqual([
      ['grey', 45],
      ['grey', 40],
      ['grey', 35],
      ['grey', 30],
    ]);
    expect(roles['text']).toEqual({ palette: 'grey', tone: 30, hex: '#4d4d4d' });
    expect(roles['a']).toEqual({ palette: 'grey', tone: 60, hex: '#999999', fixed: true });
    expect(roles['b']).toEqual({ palette: 'grey', tone: 70, hex: '#b3b3b3', fixed: true });
  });
});
