import { type FontPreset, type SettingsSeed } from '@basic/api';
import {
  contrastRatio,
  type ResolvedTokens,
  resolveSiteTheme,
  type SchemeName,
  type ThemeId,
  type ThemeSource,
  themeBlock,
} from '@basic/basics';

export const PREVIEW_SCHEMES: readonly SchemeName[] = ['light', 'dark'];

/** WCAG AA for body text: a seed colour used for links and text buttons on the page surface (contrast-pairs.json). */
export const SEED_MIN_RATIO = 4.5;

/** The contrast of a seed role against the page surface of one scheme. */
export interface SeedContrast {
  readonly scheme: SchemeName;
  readonly seed: SettingsSeed;
  readonly ratio: number;
  readonly pass: boolean;
}

/** A role the contrast correction moved (AK-32-02), with the ratio of its pair before and after. */
export interface PreviewCorrection {
  readonly scheme: SchemeName;
  readonly role: string;
  readonly pair: string;
  readonly before: number;
  readonly after: number;
}

export interface ThemePreview {
  /** One rule per scheme for `[data-settings-preview="<scheme>"]`: the role and font variables. */
  readonly css: string;
  readonly seeds: readonly SeedContrast[];
  readonly corrections: readonly PreviewCorrection[];
}

/** The contrast of two role colours; 0 when a role is missing (every role of the token file is present). */
const ratioOf = (a: string | undefined, b: string | undefined): number =>
  a === undefined || b === undefined ? 0 : contrastRatio(a, b);

/**
 * The effective theme of the draft (R-93-07): the shared resolver of website and admin (`resolveSiteTheme`) turns the
 * seeds and the typeface into tokens, contrast correction included. Incomplete seeds (while typing) keep the theme's
 * colour. Null when the colours cannot reach the contrast of every pair.
 */
export function themePreview(
  source: ThemeSource,
  theme: ThemeId,
  seeds: Readonly<Record<SettingsSeed, string>>,
  font: FontPreset | null,
): ThemePreview | null {
  let tokens: ResolvedTokens;

  try {
    tokens = resolveSiteTheme(source.base, theme, { seeds, fontPreset: font }, source.pairs);
  } catch {
    return null;
  }

  // without pairs nothing is corrected: the roles as the seeds alone would give them
  const plain = resolveSiteTheme(source.base, theme, { seeds });
  const corrections = tokens.corrections.map(({ scheme, role, pair }): PreviewCorrection => {
    const [foreground = '', background = ''] = pair.split(' on ');
    const roles = plain.schemes[scheme];
    const after = tokens.pairings.find(
      p => p.scheme === scheme && p.foreground === foreground && p.background === background,
    );

    return {
      scheme,
      role,
      pair,
      before: ratioOf(roles[foreground]?.hex, roles[background]?.hex),
      after: after?.ratio ?? 0,
    };
  });
  const contrasts = PREVIEW_SCHEMES.flatMap(scheme => {
    const roles = tokens.schemes[scheme];

    return (['primary', 'secondary', 'tertiary'] as const).map((name): SeedContrast => {
      const ratio = ratioOf(roles[name]?.hex, roles['surface']?.hex);

      return { scheme, seed: name, ratio, pass: ratio >= SEED_MIN_RATIO };
    });
  });

  return {
    css: PREVIEW_SCHEMES.map(scheme =>
      themeBlock(`[data-settings-preview="${scheme}"]`, tokens, scheme),
    ).join(''),
    seeds: contrasts,
    corrections,
  };
}
