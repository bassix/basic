import { buildPalettes } from './palette.ts';

function paletteOf(palettes: Record<string, string[]>, name: string): string[] {
  const palette = palettes[name];

  if (palette === undefined) {
    throw new Error(`Missing palette: ${name}`);
  }

  return palette;
}

describe('buildPalettes seed contracts', () => {
  it('returns exactly an empty object without seeds', () => {
    expect(buildPalettes({})).toStrictEqual({});
  });

  it('sorts seeds without adding a neutral variant when neutral is absent', () => {
    const palettes = buildPalettes({ zeta: '#ff0000', alpha: '#0000ff' });

    expect(Object.keys(palettes)).toStrictEqual(['alpha', 'zeta']);
    for (const palette of Object.values(palettes)) {
      expect(palette).toHaveLength(101);
      expect(palette[0]).toBe('#000000');
      expect(palette[100]).toBe('#ffffff');
    }
  });

  it('sorts frozen seeds and appends the neutral variant independently of insertion order', () => {
    const seeds = Object.freeze({ zeta: '#ff0000', neutral: '#808080', alpha: '#0000ff' });
    const palettes = buildPalettes(seeds);
    const reordered = buildPalettes({ alpha: '#0000ff', zeta: '#ff0000', neutral: '#808080' });

    expect(Object.keys(palettes)).toStrictEqual(['alpha', 'neutral', 'zeta', 'neutral-variant']);
    expect(Object.keys(reordered)).toStrictEqual(Object.keys(palettes));
    expect(reordered).toStrictEqual(palettes);
    expect(seeds).toStrictEqual({ zeta: '#ff0000', neutral: '#808080', alpha: '#0000ff' });

    for (const palette of Object.values(palettes)) {
      expect(palette).toHaveLength(101);
      expect(palette[0]).toBe('#000000');
      expect(palette[100]).toBe('#ffffff');
    }

    const neutral = paletteOf(palettes, 'neutral');
    const variant = paletteOf(palettes, 'neutral-variant');

    expect([0, 25, 50, 75, 100].map(tone => neutral[tone])).toStrictEqual([
      '#000000',
      '#3b3b3c',
      '#777777',
      '#b9b8b8',
      '#ffffff',
    ]);
    expect([0, 25, 50, 75, 100].map(tone => variant[tone])).toStrictEqual([
      '#000000',
      '#343d3f',
      '#6f797a',
      '#b1babc',
      '#ffffff',
    ]);
  });

  it('changes only the palette of the changed seed', () => {
    const seeds = { zeta: '#ff0000', neutral: '#808080', alpha: '#0000ff' };
    const original = buildPalettes(seeds);
    const changed = buildPalettes({ ...seeds, zeta: '#00ff00' });

    for (const name of ['alpha', 'neutral', 'neutral-variant']) {
      expect(paletteOf(changed, name)).toStrictEqual(paletteOf(original, name));
    }
    expect(paletteOf(changed, 'zeta')).not.toStrictEqual(paletteOf(original, 'zeta'));
  });

  it('keeps returned arrays independent across palettes and repeated generations', () => {
    const seeds = { zeta: '#ff0000', neutral: '#808080', alpha: '#0000ff' };
    const first = buildPalettes(seeds);
    const second = buildPalettes(seeds);
    const secondBefore = Object.fromEntries(
      Object.entries(second).map(([name, tones]) => [name, [...tones]]),
    );
    const original = paletteOf(second, 'alpha')[50];

    if (original === undefined) {
      throw new Error('Missing alpha tone 50');
    }

    expect(original).not.toBe('#123456');
    paletteOf(first, 'alpha')[50] = '#123456';

    const third = buildPalettes(seeds);

    expect(paletteOf(first, 'alpha')[50]).toBe('#123456');
    expect(paletteOf(second, 'alpha')[50]).toBe(original);
    expect(paletteOf(third, 'alpha')[50]).toBe(original);
    expect(second).toStrictEqual(secondBefore);
    expect(third).toStrictEqual(secondBefore);
    for (const name of ['neutral', 'zeta', 'neutral-variant']) {
      expect(paletteOf(first, name)).toStrictEqual(paletteOf(secondBefore, name));
    }
  });
});
