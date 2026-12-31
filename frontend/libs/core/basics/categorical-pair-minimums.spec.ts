import defaultTokensJson from '../../../../design/tokens.default.json';

import { resolveTheme } from './resolve.ts';
import type { ContrastPair, Pairing, TokenBase } from './types.ts';

it('retains category contrast floors and supplied metadata without duplicates or input mutation', () => {
  const fixture = JSON.parse(JSON.stringify(defaultTokensJson)) as TokenBase;
  const theme = fixture.themes.basic;

  if (theme === undefined) throw new Error('The default tokens define no Basic theme.');

  theme.surface.light = '#ffffff';
  theme.surface.dark = '#000000';
  fixture.categorical = [
    { name: 'contrast-fixture', light: '#000000', dark: '#ffffff', use: 'graphic' },
  ];

  const suppliedPairs: ContrastPair[] = [
    {
      foreground: 'on-cat-1',
      background: 'cat-1',
      kind: 'text',
      minRatio: 1,
      note: 'supplied text metadata',
    },
    {
      foreground: 'cat-1',
      background: 'surface',
      kind: 'non-text',
      minRatio: 1,
      note: 'supplied graphic metadata',
    },
  ];
  const fixtureSnapshot = JSON.parse(JSON.stringify(fixture)) as TokenBase;
  const suppliedSnapshot = JSON.parse(JSON.stringify(suppliedPairs)) as ContrastPair[];
  const resolved = resolveTheme(fixture, 'basic', {}, suppliedPairs);
  const expected: Pairing[] = (['light', 'dark'] as const).flatMap(scheme => [
    {
      scheme,
      foreground: 'on-cat-1',
      background: 'cat-1',
      minRatio: 4.5,
      kind: 'text',
      note: 'supplied text metadata',
      ratio: 21,
      pass: true,
    },
    {
      scheme,
      foreground: 'cat-1',
      background: 'surface',
      minRatio: 3,
      kind: 'non-text',
      note: 'supplied graphic metadata',
      ratio: 21,
      pass: true,
    },
  ]);

  expect(resolved.pairings).toStrictEqual(expected);
  expect(fixture).toStrictEqual(fixtureSnapshot);
  expect(suppliedPairs).toStrictEqual(suppliedSnapshot);
});
