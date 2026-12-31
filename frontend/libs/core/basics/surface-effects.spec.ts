import { bandGradientHex, compositeHex } from './surface-effects.ts';

const composites: [string, string, number, string][] = [
  // the odd channels round at half a channel; white over black separates encoded mixing from linear light
  ['#e02080', '#204060', 0, '#204060'],
  ['#e02080', '#204060', 0.25, '#503868'],
  ['#e02080', '#204060', 0.5, '#803070'],
  ['#e02080', '#204060', 0.75, '#b02878'],
  ['#e02080', '#204060', 1, '#e02080'],
  ['#010305', '#000000', 0.5, '#010203'],
  ['#ffffff', '#000000', 0.5, '#808080'],
];

const bands: [string, string, number, string][] = [
  ['#ff0000', '#0000ff', 0.25, '#c6496d'],
  ['#ff0000', '#0000ff', 0.5, '#8c53a2'],
  ['#ff0000', '#0000ff', 0.75, '#5147d2'],
];

const transferAndGamutCases: [string, string, string, number, string][] = [
  ['near-black output using the linear transfer branch', '#000000', '#ffffff', 0.1, '#030303'],
  ['near-black output using the power transfer branch', '#000000', '#ffffff', 0.15, '#0b0b0b'],
  ['negative red channel clipped to zero', '#0000ff', '#00ff00', 0.5, '#00aabf'],
  ['excessive red channel clipped to one', '#ff0000', '#ffff00', 0.5, '#ffa000'],
];

describe('surface effects', () => {
  it.each(composites)(
    'mixes %s over %s at alpha %s to %s',
    (foreground, background, alpha, expected) => {
      expect(compositeHex(foreground, background, alpha)).toBe(expected);
    },
  );

  it.each(bands)(
    'interpolates %s to %s in Oklab at %s, reversed at 1 - progress',
    (start, end, progress, expected) => {
      expect(bandGradientHex(start, end, progress)).toBe(expected);
      expect(bandGradientHex(end, start, 1 - progress)).toBe(expected);
    },
  );

  it.each(transferAndGamutCases)('%s', (_name, start, end, progress, expected) => {
    expect(bandGradientHex(start, end, progress)).toBe(expected);
  });
});
