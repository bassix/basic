import { contrastRatio, luminance } from './contrast.ts';

// Independent numeric references for the WCAG contrast maths; the expectations are literals, never produced by the
// functions under test. The two dark greys straddle the transfer-function boundary at 0.04045 (10/255 stays linear,
// 11/255 takes the power branch) and the two greys on white straddle the 4.5:1 text threshold.
describe('luminance', () => {
  it.each([
    ['#000000', 0],
    ['#ffffff', 1],
    ['#ff0000', 0.2126],
    ['#00ff00', 0.7152],
    ['#0000ff', 0.0722],
    ['#0a0a0a', 0.003035269835488375],
    ['#0b0b0b', 0.0033465357638991604],
  ] as [string, number][])('computes the luminance of %s', (hex, expected) => {
    expect(luminance(hex)).toBeCloseTo(expected, 12);
  });
});

describe('contrastRatio', () => {
  it.each([
    ['#000000', '#ffffff', 21],
    ['#767676', '#ffffff', 4.542224959605253],
    ['#777777', '#ffffff', 4.478089453577214],
  ] as [string, string, number][])(
    'computes the ratio of %s on %s in both argument orders',
    (a, b, expected) => {
      expect(contrastRatio(a, b)).toBeCloseTo(expected, 10);
      expect(contrastRatio(b, a)).toBeCloseTo(expected, 10);
    },
  );

  it('passes #767676 on white at 4.5:1 and fails #777777', () => {
    expect(contrastRatio('#767676', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#777777', '#ffffff')).toBeLessThan(4.5);
  });

  it('gives an identical colour the ratio 1 against itself', () => {
    expect(contrastRatio('#123456', '#123456')).toBe(1);
  });
});
