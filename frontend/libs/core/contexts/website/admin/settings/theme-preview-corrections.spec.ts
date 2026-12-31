import { type ThemeSource, type TokenBase } from '@basic/basics';

import defaultTokens from '../../../../../../../design/tokens.default.json';

import { themePreview } from './theme-preview';

const NO_SEEDS = { primary: '', secondary: '', tertiary: '' };

function source(): ThemeSource {
  const base = JSON.parse(JSON.stringify(defaultTokens)) as TokenBase;

  base.roles.light['primary'] = { palette: 'primary', tone: 40 };
  base.roles.light['on-primary'] = { palette: 'primary', tone: 80 };
  base.roles.dark['primary'] = { palette: 'primary', tone: 80 };
  base.roles.dark['on-primary'] = { palette: 'primary', tone: 50 };

  return {
    base,
    pairs: [{ foreground: 'on-primary', background: 'primary', minRatio: 4.5, kind: 'text' }],
  };
}

describe('themePreview corrections', () => {
  it('reports each scheme its own before and after ratio for the same role and pair', () => {
    const preview = themePreview(source(), 'basic', NO_SEEDS, null);

    if (preview === null) {
      throw new Error('themePreview returned null for the two-scheme fixture');
    }

    const corrections = preview.corrections;

    expect(corrections).toHaveLength(2);

    const [light, dark] = corrections;

    if (light === undefined || dark === undefined) {
      throw new Error('expected a light and a dark correction row');
    }

    expect(light).toMatchObject({
      scheme: 'light',
      role: 'on-primary',
      pair: 'on-primary on primary',
    });
    expect(light.before).toBeCloseTo(3.791264530699972, 6);
    expect(light.after).toBeCloseTo(4.993130596021289, 6);

    expect(dark).toMatchObject({
      scheme: 'dark',
      role: 'on-primary',
      pair: 'on-primary on primary',
    });
    expect(dark.before).toBeCloseTo(2.6383775522051964, 6);
    expect(dark.after).toBeCloseTo(4.567585597859738, 6);
  });
});
