import { type Roles, roleOf } from './contrast.ts';
import { toneOf } from './palette.ts';
import { compositeHex } from './surface-effects.ts';
import type { ContrastPair, ResolvedRole, TokenBase } from './types.ts';

const TEXT_RATIO = 4.5;
const EDGE_RATIO = 3;
const LAYER_COMBINATIONS = 8;
const BAND_GROUNDS = ['band-dark', 'band-dark-end'] as const;
const TEXT_ROLES = ['on-band-dark', 'on-band-dark-variant', 'on-band-dark-link'];

const fixed = (hex: string): ResolvedRole => ({
  hex,
  tone: Math.round(toneOf(hex)),
  palette: 'fixed',
  fixed: true,
});

/** Evaluate every overlap of the two fading glows and the grid, on both ends of a band gradient. */
export function resolveBandEffects(base: TokenBase, roles: Roles): void {
  const band = base.texture.bandDark;
  if (band !== undefined) {
    const layers: [string, number][] = [
      ['on-band-dark-accent', band.glow.secondary],
      ['on-band-dark-link', band.glow.primary],
      ['on-band-dark', band.grid.opacity],
    ];
    for (const ground of BAND_GROUNDS) {
      for (let mask = 1; mask < LAYER_COMBINATIONS; mask++) {
        let hex = roleOf(roles, ground).hex;
        layers.forEach(([foreground, alpha], index) => {
          if ((mask & (1 << index)) !== 0)
            hex = compositeHex(roleOf(roles, foreground).hex, hex, alpha);
        });
        roles[`${ground}-texture-${mask}`] = fixed(hex);
      }
    }
  }

  if (base.glass.bandDark !== undefined) {
    roles['band-glass'] = fixed(
      compositeHex(
        roleOf(roles, 'on-band-dark').hex,
        roleOf(roles, 'band-dark').hex,
        base.glass.bandDark.alpha,
      ),
    );
  }
}

/** Generated effect grounds cannot bypass the text contrast checks by omitting a pair from JSON. */
export function bandEffectPairs(base: TokenBase): ContrastPair[] {
  const grounds: string[] = [];
  if (base.texture.bandDark !== undefined) {
    for (const ground of BAND_GROUNDS) {
      for (let mask = 1; mask < LAYER_COMBINATIONS; mask++)
        grounds.push(`${ground}-texture-${mask}`);
    }
  }
  if (base.glass.bandDark !== undefined) grounds.push('band-glass');
  const foregrounds = [
    ...TEXT_ROLES,
    ...(base.roles.light['on-band-dark-accent'] !== undefined ? ['on-band-dark-accent'] : []),
  ];

  const pairs: ContrastPair[] = grounds.flatMap(background =>
    foregrounds.map(foreground => ({
      foreground,
      background,
      kind: 'text',
      minRatio: TEXT_RATIO,
    })),
  );
  if (base.glass.bandDark !== undefined) {
    pairs.push({
      foreground: 'on-band-dark-line',
      background: 'band-glass',
      kind: 'non-text',
      minRatio: EDGE_RATIO,
    });
  }

  return pairs;
}
