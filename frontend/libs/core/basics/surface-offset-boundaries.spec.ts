import defaultTokensJson from '../../../../design/tokens.default.json';

import { resolveTheme } from './resolve.ts';
import type { TokenBase } from './types.ts';

interface SurfaceOffsetCase {
  surface: string;
  offset: number;
  expectedTone: number;
}

const cases: SurfaceOffsetCase[] = [
  { surface: '#000000', offset: -1, expectedTone: 0 },
  { surface: '#000000', offset: 1, expectedTone: 1 },
  { surface: '#808080', offset: -100, expectedTone: 0 },
  { surface: '#808080', offset: 0, expectedTone: 54 },
  { surface: '#808080', offset: 100, expectedTone: 100 },
  { surface: '#ffffff', offset: -1, expectedTone: 99 },
  { surface: '#ffffff', offset: 1, expectedTone: 100 },
];

describe('surface offset boundaries', () => {
  it.each(cases)(
    'resolves $surface with offset $offset to tone $expectedTone in both schemes',
    ({ surface, offset, expectedTone }) => {
      const fixture = JSON.parse(JSON.stringify(defaultTokensJson)) as TokenBase;
      const theme = fixture.themes.basic;

      if (theme === undefined) throw new Error('The default tokens define no Basic theme.');

      for (const scheme of ['light', 'dark'] as const) {
        theme.surface[scheme] = surface;
        fixture.roles[scheme]['surface-container-low'] = { palette: 'surface', offset };
      }

      const resolved = resolveTheme(fixture, 'basic', {}, []);

      for (const scheme of ['light', 'dark'] as const) {
        const container = resolved.schemes[scheme]['surface-container-low'];
        const fixedSurface = resolved.schemes[scheme]['surface'];

        if (container === undefined || fixedSurface === undefined) {
          throw new Error(`Missing surface-container-low or surface role in ${scheme}.`);
        }

        expect(container.tone).toBe(expectedTone);
        expect(container.palette).toBe('surface');
        if (expectedTone === 0) expect(container.hex).toBe('#000000');
        if (expectedTone === 100) expect(container.hex).toBe('#ffffff');
        expect(fixedSurface.hex).toBe(surface);
      }
    },
  );
});
