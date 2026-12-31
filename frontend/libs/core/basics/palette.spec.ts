import { buildSurfacePalette } from './palette.ts';

describe('buildSurfacePalette', () => {
  it.each([
    {
      background: '#ff0000',
      samples: ['#000000', '#59302a', '#9e6a62', '#e7aaa1', '#ffffff'],
      intent:
        'the strongly coloured red protects the chroma cap, which without it would reach #ef0000 at tone 50',
    },
    {
      background: '#808080',
      samples: ['#000000', '#3b3b3c', '#777777', '#b9b8b8', '#ffffff'],
      intent:
        'the grey below the cap protects preserving its chroma, which forcing to 24 would turn into #527e85 at tone 50',
    },
  ])('builds tones 0..100 of $background: $intent', ({ background, samples }) => {
    const tones = buildSurfacePalette(background);

    expect(tones).toHaveLength(101);
    expect([0, 25, 50, 75, 100].map(tone => tones[tone])).toEqual(samples);
  });
});
