import { bandFillGrounds } from './surface-effects.ts';
import type { AliasRole, ContrastPair, RoleDef, TokenBase } from './types.ts';

const TEXT_RATIO = 4.5;
const EDGE_RATIO = 3;

/** Additional project roles bring their contrast contracts with them, including at runtime. */
export function projectPairs(base: TokenBase): ContrastPair[] {
  const roles = base.roles.light;
  const pairs: ContrastPair[] = [];
  const has = (name: string): boolean => Object.hasOwn(roles, name);
  const add = (foreground: string, background: string, minRatio = TEXT_RATIO): void => {
    pairs.push({
      foreground,
      background,
      minRatio,
      kind: minRatio === TEXT_RATIO ? 'text' : 'non-text',
    });
  };

  if (has('text-variant')) {
    for (const ground of ['surface', 'background', 'surface-container-low', 'glass']) {
      add('text-variant', ground);
    }
  }

  if (has('card')) {
    for (const foreground of ['on-surface', 'on-surface-variant', 'heading', 'link']) {
      add(foreground, 'card');
    }
    if (has('text-variant')) add('text-variant', 'card');
    add('focus-ring', 'card', EDGE_RATIO);
  }

  if (has('line')) {
    for (const ground of ['surface', ...(has('card') ? ['card'] : [])]) {
      add('line', ground, EDGE_RATIO);
    }
  }

  const bandGrounds = [
    'band-dark',
    'band-dark-end',
    ...(has('band-deeper') ? ['band-deeper'] : []),
  ];

  for (const ground of bandGrounds) {
    if (has('on-band-dark-accent')) add('on-band-dark-accent', ground);
    if (has('on-band-dark-line')) add('on-band-dark-line', ground, EDGE_RATIO);
    if (ground === 'band-deeper') {
      for (const foreground of ['on-band-dark', 'on-band-dark-variant', 'on-band-dark-link']) {
        add(foreground, ground);
      }
    }
  }

  if (has('on-band-dark-fill')) {
    for (const ground of bandFillGrounds(has('band-deeper'))) {
      for (const foreground of ['on-band-dark', 'on-band-dark-variant', 'on-band-dark-link']) {
        add(foreground, ground);
      }
      if (has('on-band-dark-accent')) add('on-band-dark-accent', ground);
      // The surface contract falls back to secondary text without a dedicated line role.
      add(
        has('on-band-dark-line') ? 'on-band-dark-line' : 'on-band-dark-variant',
        ground,
        EDGE_RATIO,
      );
    }
  }

  for (const foreground of base.headingAccent?.roles ?? []) {
    for (const background of base.headingAccent?.backgrounds ?? []) {
      add(foreground, background);
    }
  }

  return pairs;
}

/** Keep user pairs and strengthen them when an optional role requires a higher threshold. */
export function mergePairs(pairs: readonly ContrastPair[]): ContrastPair[] {
  const merged = new Map<string, ContrastPair>();

  for (const pair of pairs) {
    const key = `${pair.foreground}/${pair.background}`;
    const previous = merged.get(key);
    if (previous === undefined || previous.minRatio < pair.minRatio) merged.set(key, pair);
  }

  return [...merged.values()];
}

/** Whether a role is another role under a second name. */
export function isAlias(def: RoleDef): def is AliasRole {
  return 'alias' in def;
}

/** Type guard shared by the resolver and its band-fill extension. */
export function isBandFill(def: RoleDef): def is { alpha: number } {
  return 'alpha' in def;
}
