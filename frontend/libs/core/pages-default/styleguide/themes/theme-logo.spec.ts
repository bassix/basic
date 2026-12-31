import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import defaults from '../../../../../../design/tokens.default.json';
import tokens from '../../../../../../design/tokens.json';
import { STYLEGUIDE_DATA, presetOf, themeVariables } from '../styleguide-data';

// The logo is corporate identity, not part of a theme (R-21-54): it keeps the brand colours of the original artwork in
// every theme and scheme. The theme panels of the style guide set the variables of their theme on the panel
// (`themeVariables`), so none of them may carry a logo variable or a brand variable that could recolour the logo.
const frontend = join(__dirname, '..', '..', '..', '..', '..');
const svg = readFileSync(
  join(frontend, 'apps', 'public', 'public', 'assets', 'brand', 'header', 'basic-header.svg'),
  'utf8',
);
// the wordmark of the original SVG: fill is the primary role (orange), stroke the secondary role (blue)
const wordmark = /<g id="wordmark" fill="(#[0-9A-Fa-f]{6})" stroke="(#[0-9A-Fa-f]{6})"/.exec(svg);

describe('logo colours in the themes', () => {
  it('reads the original colours from the SVG of the brand asset', () => {
    expect(wordmark?.slice(1)).toEqual(['#FF7900', '#0088CC']);
    expect(
      [...svg.matchAll(/#[0-9A-Fa-f]{6}/g)].every(([hex]) => ['#FF7900', '#0088CC'].includes(hex)),
    ).toBe(true);
  });

  it('keeps the starter brand tokens exactly the colours of the original SVG, and the style guide the tokens of tokens.json', () => {
    expect([defaults.color.brand.orange, defaults.color.brand.blue]).toEqual(wordmark?.slice(1));
    // a build-out may give design/tokens.json other brand colours (issue 1021)
    expect([STYLEGUIDE_DATA.brand['orange'], STYLEGUIDE_DATA.brand['blue']]).toEqual([
      tokens.color.brand.orange,
      tokens.color.brand.blue,
    ]);
  });

  it.each(
    STYLEGUIDE_DATA.presets.flatMap(preset =>
      (['light', 'dark'] as const).map(scheme => [preset.id, scheme] as const),
    ),
  )(
    'gives the %s panel in the %s scheme no variable that could recolour the logo',
    (theme, scheme) => {
      const names = Object.keys(themeVariables(presetOf(theme), scheme));

      expect(names.filter(name => /logo|brand/.test(name))).toEqual([]);
      expect(names).toContain('--bx-background');
    },
  );

  it('lists brand orange and brand blue on the background of every theme and scheme', () => {
    for (const preset of STYLEGUIDE_DATA.presets) {
      const logos = preset.pairings.filter(pair => pair.kind === 'logo');

      expect(
        logos.map(pair => `${pair.scheme}:${pair.foreground}:${pair.background}`).sort(),
      ).toEqual([
        'dark:brand-blue:background',
        'dark:brand-orange:background',
        'light:brand-blue:background',
        'light:brand-orange:background',
      ]);
    }
  });

  it('reaches 3:1 on the page background for the logo, except the exempt brand orange on the light schemes', () => {
    for (const preset of STYLEGUIDE_DATA.presets) {
      for (const pair of preset.pairings.filter(item => item.kind === 'logo')) {
        // exempt only where the colour misses 3:1, and only brand orange on light (the colours are the build-out's)
        const exempt =
          pair.scheme === 'light' &&
          pair.foreground === 'brand-orange' &&
          Number.parseFloat(pair.ratio) < 3;

        expect({
          theme: preset.id,
          pair: `${pair.scheme}:${pair.foreground}`,
          ok: Number.parseFloat(pair.ratio) >= 3 || pair.exempt === true,
          exempt: pair.exempt === true,
        }).toEqual({
          theme: preset.id,
          pair: `${pair.scheme}:${pair.foreground}`,
          ok: true,
          exempt,
        });
      }
    }
  });
});
