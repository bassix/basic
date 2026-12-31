import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { contrastRatio } from '@basic/basics';

import { pairingRows, tableRows } from '../../testing/contrast-report';
import { itStarter } from '../../testing/starter-themes';

import {
  STYLEGUIDE_DATA,
  TEXTURE_LIMITS,
  presetOf,
  roleRows,
  themeVariables,
} from './styleguide-data';

const design = join(__dirname, '..', '..', '..', '..', '..', 'design');
const pairs = JSON.parse(readFileSync(join(design, 'contrast-pairs.json'), 'utf8')) as {
  foreground: string;
  background: string;
  minRatio: number;
}[];
const report = readFileSync(join(design, 'tokens.report.md'), 'utf8');

const preset = (id: string): (typeof STYLEGUIDE_DATA.presets)[number] => {
  const found = STYLEGUIDE_DATA.presets.find(item => item.id === id);

  if (!found) {
    throw new Error(`preset ${id} is missing`);
  }

  return found;
};

describe('style guide data against design/tokens.report.md', () => {
  const base = preset('basic');

  it.each(['light', 'dark'] as const)(
    'has the contrast value of every %s pairing of the report',
    scheme => {
      const { actual, expected } = pairingRows(report, base.pairings, scheme);

      expect(expected.length).toBeGreaterThan(20);
      expect(actual).toEqual(expected);
    },
  );

  it.each(['light', 'dark'] as const)(
    'has the hex value of every %s role of the report',
    scheme => {
      const expected = tableRows(report, scheme, 'Roles').map(([role, , , hex]) => [role, hex]);
      const actual = Object.entries(base.schemes[scheme]).map(([role, value]) => [role, value.hex]);

      expect(expected.length).toBeGreaterThan(50);
      expect(actual).toEqual(expected);
    },
  );

  it('shows the report ratio of every pairing at both of its roles', () => {
    const rows = new Map(roleRows(base).map(row => [row.role, row]));

    for (const pair of base.pairings) {
      // a brand colour (`brand-orange`, the logo, R-21-54) is no role: only its background shows the pairing
      const isBrand = pair.foreground.startsWith('brand-');

      for (const [role, other] of [
        [pair.foreground, pair.background],
        [pair.background, pair.foreground],
      ] as const) {
        const items = rows.get(role)?.contrast[pair.scheme] ?? [];

        expect(
          isBrand && role === pair.foreground
            ? { role, listed: rows.has(role) }
            : items.find(item => item.other === other && item.ratio === pair.ratio),
        ).toEqual(
          isBrand && role === pair.foreground
            ? { role, listed: false }
            : { other, ratio: pair.ratio, minRatio: pair.minRatio },
        );
      }
    }
  });
});

describe('themes as presets', () => {
  itStarter('offers the four themes, the default theme first', () => {
    expect(STYLEGUIDE_DATA.presets.map(item => item.id)).toEqual([
      'basic',
      'indigo',
      'terracotta',
      'sunset',
    ]);
  });

  it('gives every theme its own neutral palette next to the brand palettes', () => {
    for (const item of STYLEGUIDE_DATA.presets) {
      expect(Object.keys(item.palettes)).toEqual([
        'primary',
        'secondary',
        'tertiary',
        'neutral',
        'neutral-variant',
      ]);
    }
  });

  it.each(STYLEGUIDE_DATA.presets.map(item => item.id))(
    'preset %s passes every pair of design/contrast-pairs.json in light and dark',
    id => {
      for (const scheme of ['light', 'dark'] as const) {
        const roles = preset(id).schemes[scheme];

        for (const pair of pairs) {
          const brand = STYLEGUIDE_DATA.brand[pair.foreground.replace(/^brand-/, '')];
          const ratio = contrastRatio(
            (pair.foreground.startsWith('brand-') ? brand : roles[pair.foreground]?.hex) ?? '',
            roles[pair.background]?.hex ?? '',
          );

          const exempt = preset(id).pairings.some(
            item =>
              item.scheme === scheme && item.foreground === pair.foreground && item.exempt === true,
          );

          expect(
            `${pair.foreground} on ${pair.background} ${scheme}: ${exempt || ratio >= pair.minRatio}`,
          ).toBe(`${pair.foreground} on ${pair.background} ${scheme}: true`);
        }
      }
    },
  );

  it.each(STYLEGUIDE_DATA.presets.map(item => item.id))(
    'preset %s keeps the pairings that the page itself uses (links, secondary text) above 4.5:1',
    id => {
      for (const scheme of ['light', 'dark'] as const) {
        const roles = preset(id).schemes[scheme];

        for (const foreground of ['primary', 'on-surface-variant']) {
          const ratio = contrastRatio(roles[foreground]?.hex ?? '', roles['surface']?.hex ?? '');

          expect(ratio).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );

  it('gives every theme and scheme one variable per role, with the hex value of the role', () => {
    for (const item of STYLEGUIDE_DATA.presets) {
      for (const scheme of ['light', 'dark'] as const) {
        const variables = themeVariables(item, scheme);
        const roles = Object.entries(item.schemes[scheme]);

        expect(Object.keys(variables)).toHaveLength(roles.length);

        for (const [role, { hex }] of roles) {
          expect(variables[`--bx-${role}`]).toBe(hex);
        }
      }
    }
  });

  itStarter('has no logo role and takes the dark values for the dark scheme (R-21-54)', () => {
    const light = themeVariables(preset('terracotta'), 'light');
    const dark = themeVariables(preset('terracotta'), 'dark');

    expect(Object.keys(light).filter(name => name.includes('logo'))).toEqual([]);
    expect(dark['--bx-background']).toBe(preset('terracotta').schemes.dark['background']?.hex);
    expect(dark['--bx-background']).not.toBe(light['--bx-background']);
  });

  itStarter('finds a theme by id and throws for an unknown one', () => {
    expect(presetOf('sunset').id).toBe('sunset');
    expect(() => presetOf('missing')).toThrow('missing');
  });
});

describe('texture and glass in the style guide data (R-21-70)', () => {
  const schema = JSON.parse(readFileSync(join(design, 'tokens.schema.json'), 'utf8')) as {
    properties: {
      texture: {
        properties: Record<string, { properties: Record<string, { maximum?: number }> }>;
      };
    };
  };
  const maximum = (group: string, name: string): number | undefined =>
    schema.properties.texture.properties[group]?.properties[name]?.maximum;

  it('shows the opacities of design/tokens.json and stays within the limits', () => {
    const { glow, grain, grid } = STYLEGUIDE_DATA.texture;

    expect(glow.primary * 100).toBeLessThanOrEqual(TEXTURE_LIMITS.glow);
    expect(glow.secondary * 100).toBeLessThanOrEqual(TEXTURE_LIMITS.glow);
    expect(grain.opacity * 100).toBeLessThanOrEqual(TEXTURE_LIMITS.grain);
    expect(grid.opacity * 100).toBeLessThanOrEqual(TEXTURE_LIMITS.grid);
    // the alpha of the checkout's design/tokens.json, not the starter's 0.72: a build-out may make cards opaque (issue 1165)
    const tokens = JSON.parse(readFileSync(join(design, 'tokens.json'), 'utf8')) as {
      glass: { alpha: number };
    };

    expect(STYLEGUIDE_DATA.glass.alpha).toBe(tokens.glass.alpha);
  });

  it('lists the same limits as the token schema', () => {
    expect(TEXTURE_LIMITS.glow / 100).toBe(maximum('glow', 'primary'));
    expect(TEXTURE_LIMITS.glow / 100).toBe(maximum('glow', 'secondary'));
    expect(TEXTURE_LIMITS.grain / 100).toBe(maximum('grain', 'opacity'));
    expect(TEXTURE_LIMITS.grid / 100).toBe(maximum('grid', 'opacity'));
  });
});
