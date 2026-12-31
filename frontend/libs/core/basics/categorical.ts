import { argbFromLstar, hexFromArgb } from '@material/material-color-utilities';

import { contrastRatio, type Roles } from './contrast.ts';
import { normalizeHex, toneOf } from './palette.ts';
import type {
  CategoricalColor,
  CategoricalGroup,
  ContrastPair,
  ResolvedRole,
  SchemeName,
} from './types.ts';

const BLACK = hexFromArgb(argbFromLstar(0));
const WHITE = hexFromArgb(argbFromLstar(100));
const TEXT_CONTRAST = 4.5;
const NON_TEXT_CONTRAST = 3;

/** Normalize the group default once, before resolving themes or validating names. */
export function categoricalColors(group?: CategoricalGroup): CategoricalColor[] {
  if (group === undefined) return [];
  return Array.isArray(group)
    ? group
    : group.colors.map(color => ({ ...color, use: color.use ?? group.use ?? 'ground' }));
}

/** Text pairs are always required; ground-to-surface ratios are informational (WCAG 1.4.11). */
export function categoricalPairs(colors: readonly CategoricalColor[]): ContrastPair[] {
  return colors.flatMap((color, index) => [
    {
      foreground: `on-cat-${index + 1}`,
      background: `cat-${index + 1}`,
      kind: 'text',
      minRatio: TEXT_CONTRAST,
    },
    {
      foreground: `cat-${index + 1}`,
      background: 'surface',
      kind: 'non-text',
      minRatio: NON_TEXT_CONTRAST,
      ...(color.use !== 'graphic' && { informational: true as const }),
    },
  ]);
}

/** Keep category hues fixed; black or white always supplies at least AA text contrast. */
export function categoricalRoles(colors: readonly CategoricalColor[], scheme: SchemeName): Roles {
  const fixed = (hex: string): ResolvedRole => ({
    palette: 'fixed',
    tone: Math.round(toneOf(hex)),
    hex,
    fixed: true,
  });

  return Object.fromEntries(
    colors.flatMap((color, index) => {
      const background = normalizeHex(color[scheme], `categorical ${color.name} ${scheme}`);
      const foreground =
        contrastRatio(BLACK, background) >= contrastRatio(WHITE, background) ? BLACK : WHITE;

      return [
        [`cat-${index + 1}`, fixed(background)],
        [`on-cat-${index + 1}`, fixed(foreground)],
      ];
    }),
  );
}
