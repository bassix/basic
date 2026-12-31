import { argbFromHex, hexFromArgb } from '@material/material-color-utilities';

import { type Roles, roleOf } from './contrast.ts';
import { toneOf } from './palette.ts';
import type { RoleDef } from './types.ts';

/** CSS color-mix uses encoded sRGB components; contrast uses the opaque result over the band. */
export function compositeHex(foreground: string, background: string, alpha: number): string {
  const fg = argbFromHex(foreground);
  const bg = argbFromHex(background);
  const channel = (shift: number): number =>
    Math.round(((fg >>> shift) & 255) * alpha + ((bg >>> shift) & 255) * (1 - alpha));

  return hexFromArgb((255 << 24) | (channel(16) << 16) | (channel(8) << 8) | channel(0));
}

// Match Tailwind's Oklab band gradient at both endpoints and every five percent between them.
export const BAND_GRADIENT_STEPS = 20;

/** Internal contrast grounds, including the solid fallback and optional deeper band. */
export function bandFillGrounds(deeper: boolean): string[] {
  return [
    'on-band-dark-fill',
    ...Array.from(
      { length: BAND_GRADIENT_STEPS },
      (_, index) => `on-band-dark-fill-gradient-${index + 1}`,
    ),
    ...(deeper ? ['on-band-dark-fill-deeper'] : []),
  ];
}

/** Interpolate opaque sRGB endpoints in the shared gradient's Oklab colour space. */
export function bandGradientHex(start: string, end: string, progress: number): string {
  const lab = (hex: string): number[] => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map(offset => {
      const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const from = lab(start);
  const [lightness = 0, a = 0, b = 0] = lab(end).map(
    (value, index) => (from[index] ?? 0) * (1 - progress) + value * progress,
  );
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channel = (value: number): string => {
    const encoded = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(1, encoded)) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${[
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
    .map(channel)
    .join('')}`;
}

/** Keep the CSS fill translucent; check its opaque composites on every shared band ground. */
export function resolveBandFill(def: RoleDef | undefined, roles: Roles): void {
  if (def === undefined || !('alpha' in def)) return;
  const foreground = roleOf(roles, 'on-band-dark').hex;
  const background = roleOf(roles, 'band-dark').hex;
  const hex = compositeHex(foreground, background, def.alpha);
  const percent = Number((def.alpha * 100).toFixed(4));

  for (const [index, name] of bandFillGrounds(roles['band-deeper'] !== undefined).entries()) {
    const ground = name.endsWith('-deeper')
      ? roleOf(roles, 'band-deeper').hex
      : bandGradientHex(
          background,
          roleOf(roles, 'band-dark-end').hex,
          index / BAND_GRADIENT_STEPS,
        );
    const composite = compositeHex(foreground, ground, def.alpha);
    roles[name] = {
      hex: composite,
      tone: Math.round(toneOf(composite)),
      palette: 'fixed',
      fixed: true,
    };
  }

  roles['on-band-dark-fill'] = {
    hex,
    tone: Math.round(toneOf(hex)),
    palette: 'fixed',
    fixed: true,
    css: `color-mix(in srgb, ${foreground} ${percent}%, transparent)`,
  };
}
