// The stored theme contract and validation, without the token resolver or palette dependencies.
import type { ContrastPair, FontToken, Overrides, TokenBase } from './types.ts';

/** The typefaces the settings offer besides the font of the token file (`null`). */
export const FONT_PRESETS = ['system', 'serif'] as const;
export type FontPreset = (typeof FONT_PRESETS)[number];

/** The font of a preset for the heading and body roles; mono stays. System fonts only, nothing is loaded. */
const PRESET_FONTS: Readonly<Record<FontPreset, FontToken>> = {
  system: { family: 'system-ui', fallbacks: ['-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'] },
  serif: { family: 'Georgia', fallbacks: ['Times New Roman', 'serif'] },
};

/** The seeds of the token file that the settings may replace. */
const SITE_SEEDS = ['primary', 'secondary', 'tertiary'] as const;

/** The stored theme as `/api/site` and the settings form carry it; a malformed or unknown value is ignored. */
export interface SiteTheme {
  readonly seeds?: Readonly<Partial<Record<(typeof SITE_SEEDS)[number], string | null>>> | null;
  readonly fontPreset?: string | null;
}

/** The token file and contrast pairs of the build that the stored theme is resolved against. */
export interface ThemeSource {
  readonly base: TokenBase;
  readonly pairs: readonly ContrastPair[];
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export const presetOf = (site: SiteTheme): FontPreset | null =>
  FONT_PRESETS.find(preset => preset === site.fontPreset) ?? null;

/**
 * The runtime override of the stored theme: the well-formed values of the three site seeds and the font of a known
 * preset. Everything else (another key, a malformed colour, an unknown preset, a missing or null object) is left out.
 */
export function siteOverrides(site: SiteTheme): Overrides {
  const seed = Object.fromEntries(
    SITE_SEEDS.map(name => [name, site.seeds?.[name] ?? ''] as const).filter(([, hex]) =>
      HEX.test(hex),
    ),
  );
  const preset = presetOf(site);

  if (preset === null) {
    return { seed, font: {} };
  }

  const font = PRESET_FONTS[preset];

  return { seed, font: { heading: font, body: font } };
}

/** True when the stored theme changes something against the token file. */
export function hasSiteTheme(site: SiteTheme): boolean {
  const { seed = {} } = siteOverrides(site);

  return Object.keys(seed).length > 0 || presetOf(site) !== null;
}
