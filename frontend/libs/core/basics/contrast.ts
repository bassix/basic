// WCAG 2.x contrast and the contrast correction of the roles (R-21-03, R-93-02).
import type { ContrastPair, Correction, ResolvedRole, SchemeName } from './types.ts';

const STEP = 5;
const MAX_STEPS = 4;
const MAX_PASSES = 12;

function channel(value: number): number {
  const v = value / 255;

  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

const channelAt = (hex: string, start: number): number =>
  channel(Number.parseInt(hex.slice(start, start + 2), 16));

export function luminance(hex: string): number {
  return 0.2126 * channelAt(hex, 1) + 0.7152 * channelAt(hex, 3) + 0.0722 * channelAt(hex, 5);
}

export function contrastRatio(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];

  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export type Roles = Record<string, ResolvedRole>;

export function roleOf(roles: Roles, name: string): ResolvedRole {
  const role = roles[name];

  if (role === undefined) {
    throw new Error(`unknown role "${name}"`);
  }

  return role;
}

// Direction (+1 lighter, -1 darker) that increases the tone distance of `tone` to `other`; on equal tones towards the
// farther end of the scale.
const away = (tone: number, other: number): number => {
  if (tone === other) {
    return other < 50 ? 1 : -1;
  }

  return tone > other ? 1 : -1;
};

const clamp = (tone: number): number => Math.min(100, Math.max(0, tone));

/**
 * Corrects the roles of ONE scheme in place so that every pair reaches its minimum ratio; returns the corrections.
 *
 * Rule (deterministic, bounded): the pairs are checked in file order. A failing pair first moves the foreground
 * (`on-`) role away from the background's tone (up when it is lighter, down when it is darker; on equal tones towards
 * the farther end) in steps of 5, at most 4 steps per role in total, so every step raises the contrast. If that is
 * not enough, the foreground stays at its best (last) tone and the background role moves away from the corrected
 * foreground tone under the same budget; if the pair still fails, the build aborts with an Error. A fixed role (a
 * colour of the theme: surface, heading, link) never moves, so a pair of fixed colours that fails aborts.
 * A moved background changes other pairs, so all pairs are re-checked in further passes until a pass
 * changes nothing (at most 12 passes). `hexOf` returns the colour of a palette tone.
 */
export function correctScheme(
  scheme: SchemeName,
  roles: Roles,
  pairs: readonly ContrastPair[],
  hexOf: (palette: string, tone: number) => string,
): Correction[] {
  const original: Record<string, number> = Object.fromEntries(
    Object.entries(roles).map(([n, role]) => [n, role.tone]),
  );
  const used: Record<string, number> = {};
  const log = new Map<string, Correction>();

  const ratio = (pair: ContrastPair): number =>
    contrastRatio(roleOf(roles, pair.foreground).hex, roleOf(roles, pair.background).hex);

  const move = (name: string, direction: number, pair: ContrastPair): boolean => {
    const role = roleOf(roles, name);
    const tone = clamp(role.tone + direction * STEP);

    if (role.fixed || tone === role.tone || (used[name] ?? 0) >= MAX_STEPS) {
      return false;
    }

    used[name] = (used[name] ?? 0) + 1;
    roles[name] = { palette: role.palette, tone, hex: hexOf(role.palette, tone) };
    log.set(name, {
      scheme,
      role: name,
      from: original[name] ?? role.tone,
      to: tone,
      pair: `${pair.foreground} on ${pair.background}`,
    });

    return true;
  };

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false;

    for (const pair of pairs) {
      const tone = (name: string): number => roleOf(roles, name).tone;

      while (
        ratio(pair) < pair.minRatio &&
        move(pair.foreground, away(tone(pair.foreground), tone(pair.background)), pair)
      ) {
        changed = true;
      }

      while (
        ratio(pair) < pair.minRatio &&
        move(pair.background, away(tone(pair.background), tone(pair.foreground)), pair)
      ) {
        changed = true;
      }

      if (ratio(pair) < pair.minRatio) {
        throw new Error(
          `contrast: ${pair.foreground} on ${pair.background} (${scheme}) cannot reach ${pair.minRatio}:1, ` +
            `best achieved ${ratio(pair).toFixed(2)}:1`,
        );
      }
    }

    if (!changed) {
      break;
    }
  }

  const failing = pairs.find(pair => ratio(pair) < pair.minRatio);

  if (failing) {
    throw new Error(
      `contrast: ${failing.foreground} on ${failing.background} (${scheme}) is not stable after correction`,
    );
  }

  return [...log.values()].filter(c => c.from !== c.to);
}
