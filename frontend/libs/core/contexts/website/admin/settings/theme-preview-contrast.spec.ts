import { type ThemeSource, type TokenBase } from '@basic/basics';

import defaultTokens from '../../../../../../../design/tokens.default.json';

import { themePreview } from './theme-preview';

function fixture(): ThemeSource {
  const base = JSON.parse(JSON.stringify(defaultTokens)) as TokenBase;

  base.themes.basic.surface = { light: '#ffffff', dark: '#000000' };
  base.themes.basic.heading = { light: '#767676', dark: '#757575' };
  base.themes.basic.link = { light: '#777777', dark: '#747474' };

  for (const scheme of ['light', 'dark'] as const) {
    base.roles[scheme]['primary'] = { fixed: 'heading' };
    base.roles[scheme]['secondary'] = { fixed: 'link' };
    base.roles[scheme]['tertiary'] = { fixed: 'surface' };
    base.roles[scheme]['surface-container-low'] = { fixed: 'heading' };
  }

  return { base, pairs: [] };
}

describe('themePreview seed contrast', () => {
  it('reports the 4.5 boundary against the page surface in both schemes', () => {
    const preview = themePreview(
      fixture(),
      'basic',
      { primary: '', secondary: '', tertiary: '' },
      null,
    );

    if (preview === null) {
      throw new Error('themePreview returned no preview for the contrast boundary fixture');
    }

    expect(preview.seeds).toHaveLength(6);
    expect(preview.seeds.map(({ scheme, seed, pass }) => [scheme, seed, pass])).toEqual([
      ['light', 'primary', true],
      ['light', 'secondary', false],
      ['light', 'tertiary', false],
      ['dark', 'primary', true],
      ['dark', 'secondary', false],
      ['dark', 'tertiary', false],
    ]);

    const expectedRatios = [
      4.542224959605253, 4.478089453577214, 1, 4.557768319672582, 4.492948073111701, 1,
    ];

    expectedRatios.forEach((expected, index) => {
      const row = preview.seeds[index];

      if (row === undefined) {
        throw new Error(`themePreview returned no seed row at index ${index}`);
      }

      expect(row.ratio).toBeCloseTo(expected, 6);
    });
  });
});
