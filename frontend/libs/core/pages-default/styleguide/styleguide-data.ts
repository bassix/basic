import { type ResolvedRole, type SchemeName } from '@basic/basics';
import { type HeadSizesTokens } from '@basic/components';

import raw from '#styleguide-data';

// The data of the style guide. `yarn tokens:build` writes styleguide-data.json from design/tokens.json (all values
// resolved, every contrast value the string of design/tokens.report.md), so the page never recomputes a contrast and
// the browser does not ship the token resolver.

export const SCHEMES: readonly SchemeName[] = ['light', 'dark'];

export interface RolePairing {
  scheme: SchemeName;
  foreground: string;
  background: string;
  kind: string;
  minRatio: number;
  /** Formatted like the report, for example "6.45:1". */
  ratio: string;
  /** True for an exempt brand logo colour (reported, not enforced). */
  exempt?: boolean;
}

export interface Preset {
  id: string;
  seed: Record<string, string>;
  schemes: Record<SchemeName, Record<string, ResolvedRole>>;
  pairings: RolePairing[];
  /** Tonal palettes of the theme: primary, secondary, tertiary, neutral and neutral-variant. */
  palettes: Record<string, string[]>;
}

export interface TypeRow {
  name: string;
  size: string;
  mobileSize: string;
  lineHeight: string;
  weight: string;
  letterSpacing: string;
  family: 'heading' | 'body' | 'mono';
}

export interface StyleguideData {
  typography?: { smoothing: 'auto' | 'antialiased' };
  /** Ordered category names; roles and pairings live in each preset. */
  categorical?: string[];
  /** The two brand colours (design/tokens.json color.brand), the same in every theme. */
  brand: Record<string, string>;
  /** Names of the brand slots (tokens.json color.brandLabels); absent for the starter, which has its own texts. */
  brandLabels?: Record<string, string>;
  /** The themes of design/tokens.json (R-21-61), the style guide offers them as presets; `basic` first. */
  presets: Preset[];
  /** Tonal palettes that no theme changes (the state colors). */
  palettes: Record<string, string[]>;
  space: { unit: number; scale: number[] };
  radius: Record<string, number>;
  elevation: Record<string, string>;
  blur?: Record<string, number>;
  effects?: { coloredShadows?: boolean; dropShadows?: boolean };
  headingAccent?: { roles: string[]; backgrounds: string[] };
  duration: Record<string, number>;
  /** Texture opacities (R-21-70) and the glass alpha (R-21-71) of design/tokens.json. */
  texture: {
    glow: { primary: number; secondary: number };
    grain: { opacity: number };
    grid: { opacity: number };
    bandDark?: {
      glow: { primary: number; secondary: number };
      grid: { opacity: number; size: number };
    };
  };
  glass: { alpha: number; bandDark?: { alpha: number; blur: string } };
  /** Breakpoints in px, from `sm` on. */
  breakpoints: Record<string, number>;
  /** The frame and the other layout measures of design/tokens.json (px, ch or a multiple of `space.unit`). */
  layout: LayoutTokens;
  type: TypeRow[];
}

export interface LayoutTokens extends HeadSizesTokens {
  headerHeight: number;
  logoHeight: number;
  contentMaxWidth: number;
  contentMaxWidthLarge: number;
  readingMeasure: number;
  scale: { from: number; to: number; max: number };
}

export const STYLEGUIDE_DATA = raw as unknown as StyleguideData;

/** The limits of R-21-70 in percent; design/tokens.schema.json enforces the same maxima (checked in the spec). */
export const TEXTURE_LIMITS = { glow: 6, grain: 3, grid: 2 } as const;

/** The default preset: the theme `basic` of design/tokens.json (the base of `:root`). */
export const DEFAULT_PRESET: Preset = (() => {
  const basic = STYLEGUIDE_DATA.presets.find(preset => preset.id === 'basic');

  if (basic === undefined) {
    throw new Error('styleguide-data.json has no theme "basic" (run yarn tokens:build)');
  }

  return basic;
})();

/** The tones shown per palette. */
export const TONES = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 99, 100] as const;

/** One pairing of a role from the point of view of that role. */
export interface RoleContrast {
  other: string;
  ratio: string;
  minRatio: number;
}

export interface RoleRow {
  role: string;
  category?: string;
  variable: string;
  light: ResolvedRole;
  dark: ResolvedRole;
  contrast: Record<SchemeName, RoleContrast[]>;
}

function roleOf(preset: Preset, scheme: SchemeName, role: string): ResolvedRole {
  const found = preset.schemes[scheme][role];

  if (found === undefined) {
    throw new Error(`role ${role} is missing in the ${scheme} scheme`);
  }

  return found;
}

/** All roles of a preset with their value and contrast in both schemes (light and dark side by side). */
export function roleRows(preset: Preset): RoleRow[] {
  return Object.keys(preset.schemes.light).map(role => {
    const contrast = { light: [] as RoleContrast[], dark: [] as RoleContrast[] };

    for (const pair of preset.pairings) {
      if (pair.foreground === role || pair.background === role) {
        contrast[pair.scheme].push({
          other: pair.foreground === role ? pair.background : pair.foreground,
          ratio: pair.ratio,
          minRatio: pair.minRatio,
        });
      }
    }

    return {
      role,
      ...(/^cat-\d+$/.test(role) && {
        category: STYLEGUIDE_DATA.categorical?.[Number(role.slice('cat-'.length)) - 1],
      }),
      variable: `--bx-${role}`,
      light: roleOf(preset, 'light', role),
      dark: roleOf(preset, 'dark', role),
      contrast,
    };
  });
}

/** The tonal palettes of a preset: its own brand palettes and the shared ones, brand first. */
export function paletteRows(preset: Preset): { name: string; seed: string; tones: string[] }[] {
  const all = { ...preset.palettes, ...STYLEGUIDE_DATA.palettes };

  return Object.entries(all).map(([name, tones]) => ({
    name,
    seed: preset.seed[name] ?? '',
    tones: TONES.map(tone => tones[tone] ?? ''),
  }));
}

/**
 * All role variables (`--bx-primary`, `--bx-on-primary`, `--bx-heading`, ...) of a preset in ONE scheme. The token
 * CSS is scoped to `html[data-theme][data-scheme]`, so an element below `<html>` can only show another theme by
 * setting these variables itself (the theme panels and the logo grid of the style guide do).
 */
export function themeVariables(preset: Preset, scheme: SchemeName): Record<string, string> {
  return Object.fromEntries(
    Object.entries(preset.schemes[scheme]).map(([role, { hex }]) => [`--bx-${role}`, hex]),
  );
}

/** The preset with this theme id; throws for an id that the token data does not know. */
export function presetOf(id: string): Preset {
  const found = STYLEGUIDE_DATA.presets.find(preset => preset.id === id);

  if (found === undefined) {
    throw new Error(`styleguide-data.json has no theme "${id}"`);
  }

  return found;
}
