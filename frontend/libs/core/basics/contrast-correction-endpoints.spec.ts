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

interface CorrectionCase {
  name: string;
  initialTextTone: number;
  groundTone: number;
  minRatio: number;
  expectedTextTone: number;
  expectedTextHex: string;
}

describe('correctScheme endpoints and equal-tone direction', () => {
  it.each<CorrectionCase>([
    {
      name: 'lower endpoint',
      initialTextTone: 2,
      groundTone: 3,
      minRatio: 1.04,
      expectedTextTone: 0,
      expectedTextHex: '#000000',
    },
    {
      name: 'upper endpoint',
      initialTextTone: 98,
      groundTone: 97,
      minRatio: 1.05,
      expectedTextTone: 100,
      expectedTextHex: '#ffffff',
    },
    {
      name: 'equal below midpoint',
      initialTextTone: 40,
      groundTone: 40,
      minRatio: 1.2,
      expectedTextTone: 45,
      expectedTextHex: '#737373',
    },
    {
      name: 'equal at midpoint',
      initialTextTone: 50,
      groundTone: 50,
      minRatio: 1.2,
      expectedTextTone: 45,
      expectedTextHex: '#737373',
    },
  ])(
    'corrects $name in one move',
    ({ initialTextTone, groundTone, minRatio, expectedTextTone, expectedTextHex }) => {
      const ground: ResolvedRole = { ...greyRole(groundTone), fixed: true };
      const roles: Roles = {
        text: greyRole(initialTextTone),
        ground: { ...ground },
      };
      const pairs: ContrastPair[] = [
        { foreground: 'text', background: 'ground', minRatio, kind: 'text' },
      ];
      const hexOf = jest.fn<string, [string, number]>((_palette, tone) => greyHex(tone));

      const corrections = correctScheme('light', roles, pairs, hexOf);

      expect(hexOf.mock.calls).toEqual([['grey', expectedTextTone]]);
      expect(roles['text']).toEqual({
        palette: 'grey',
        tone: expectedTextTone,
        hex: expectedTextHex,
      });
      expect(roles['ground']).toEqual(ground);
      expect(
        contrastRatio(roles['text']?.hex ?? '', roles['ground']?.hex ?? ''),
      ).toBeGreaterThanOrEqual(minRatio);
      expect(corrections).toEqual([
        {
          scheme: 'light',
          role: 'text',
          from: initialTextTone,
          to: expectedTextTone,
          pair: 'text on ground',
        },
      ]);
    },
  );
});
